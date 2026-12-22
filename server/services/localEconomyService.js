'use strict';

/**
 * Local Economy Backbone P1 (D-2496..D-2500).
 *
 * One registry for towns, operators, facilities and service offerings,
 * composing the shared primitives CapacitySlot, Appointment, Ticket,
 * MeterAccount, Tariff, ConsentRecord and Subsidy. P2/P3 modules compose
 * these same tables; no module invents identity, money or visibility.
 *
 * Rules enforced here, server-side:
 * - Orderable-only + page honesty: a service is shown/bookable only when
 *   the town is active/emergency, the operator is active with a verified,
 *   unexpired credential, the facility is open/emergency, the offering is
 *   active, and (pharmacy) stock is on hand and unexpired. Draft, paused,
 *   closed and unverified rows never project to residents.
 * - Money fails closed: charges snapshot the tariff/price and subsidy at
 *   creation; no live rail moves in P1. Settlement is exact-amount cash
 *   attested by the owning operator or an admin, or zero-due subsidy.
 * - Wrong-person: every resident read/write is scoped by user_id; every
 *   operator read/write is scoped by le_operators.user_id.
 * - Sensitive free text is field-encrypted (purpose 'identity', the
 *   existing keyring purpose for person-bound sensitive detail; a new
 *   purpose would require a new DEK in every environment keyring).
 */

const crypto = require('crypto');
const pool = require('../db');
const { encrypt, decrypt } = require('../utils/encryption');
const { isValidCurrencyCode } = require('../utils/currencyPrecision');

const FACILITY_KINDS = Object.freeze([
  'service_center', 'clinic', 'pharmacy', 'lab', 'dental', 'maternal',
  'school', 'childcare', 'library', 'computer_center', 'utility_office',
  'water_point', 'power_station',
]);
const OFFERING_KINDS = Object.freeze([
  'utility_account', 'utility_ticket', 'health_appointment',
  'pharmacy_order', 'education_fee', 'childcare_booking',
]);
const UTILITY_KINDS = Object.freeze(['water', 'power', 'internet', 'fuel', 'waste']);
const TICKET_KINDS = Object.freeze(['outage', 'leak', 'meter_fault', 'billing', 'connection', 'other']);
const CHARGE_KIND_BY_OFFERING = Object.freeze({
  utility_account: 'utility_bill',
  health_appointment: 'health_fee',
  pharmacy_order: 'pharmacy',
  education_fee: 'education_fee',
  childcare_booking: 'childcare_fee',
});
const CONSENT_KIND_BY_OFFERING = Object.freeze({
  utility_account: 'utility',
  utility_ticket: 'utility',
  health_appointment: 'health_care',
  pharmacy_order: 'pharmacy',
  education_fee: 'education',
  childcare_booking: 'childcare',
});

class LocalEconomyError extends Error {
  constructor(code, status = 400, message = code) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
const fail = (code, status, message) => { throw new LocalEconomyError(code, status, message); };

function cleanText(value, max = 200) {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : null;
}
function requireText(value, field, max = 200) {
  const text = cleanText(value, max);
  if (!text) fail('validation_error', 400, `${field} is required`);
  return text;
}
function requireEnum(value, allowed, field) {
  if (!allowed.includes(value)) fail('validation_error', 400, `${field} is invalid`);
  return value;
}
function requireUuid(value, field) {
  const text = String(value || '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) {
    fail('validation_error', 400, `${field} is invalid`);
  }
  return text;
}
function optionalMinor(value, field) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0) fail('validation_error', 400, `${field} must be a non-negative integer minor amount`);
  return n;
}
function requireCurrency(value, field = 'currencyCode') {
  const code = String(value || '').trim().toUpperCase();
  if (!isValidCurrencyCode(code)) fail('validation_error', 400, `${field} must be a real ISO 4217 currency code`);
  return code;
}
function idempotencyKey(value) {
  const key = cleanText(value, 120);
  return key || null;
}

/** Subsidy share of an amount: percent in bps, capped, never above amount. */
function subsidyMinorFor(amountMinor, subsidy) {
  const amount = Number(amountMinor);
  if (!Number.isSafeInteger(amount) || amount < 0) fail('validation_error', 400, 'amountMinor is invalid');
  if (!subsidy) return 0;
  const bps = Number(subsidy.percent_bps ?? subsidy.percentBps);
  if (!Number.isSafeInteger(bps) || bps < 0 || bps > 10000) fail('validation_error', 400, 'subsidy percent is invalid');
  let share = Math.floor((amount * bps) / 10000);
  const cap = subsidy.cap_minor ?? subsidy.capMinor;
  if (cap !== null && cap !== undefined) share = Math.min(share, Number(cap));
  return Math.max(0, Math.min(share, amount));
}

function chargeMath(amountMinor, subsidy) {
  const subsidyMinor = subsidyMinorFor(amountMinor, subsidy);
  return { amountMinor, subsidyMinor, dueMinor: amountMinor - subsidyMinor };
}

/** Utility bill from a tariff snapshot: usage units x unit price, exact. */
function utilityBillMinor(usageQuantity, unitPriceMinor) {
  const usage = Number(usageQuantity);
  const price = Number(unitPriceMinor);
  if (!Number.isSafeInteger(usage) || usage < 0) fail('validation_error', 400, 'usageQuantity must be a non-negative integer');
  if (!Number.isSafeInteger(price) || price < 0) fail('validation_error', 400, 'tariff price is invalid');
  const total = usage * price;
  if (!Number.isSafeInteger(total)) fail('validation_error', 400, 'bill amount is too large');
  return total;
}

function meterRefParts(meterRef) {
  const ref = cleanText(meterRef, 80);
  if (!ref) return { hash: null, last4: null };
  return {
    hash: crypto.createHash('sha256').update(ref).digest('hex'),
    last4: ref.slice(-4),
  };
}

/**
 * The one orderable projection. `row` carries town/operator/facility/
 * offering/stock state; anything not provably completable is not shown.
 */
function isOrderable(row, now = new Date()) {
  if (!row) return false;
  if (!['active', 'emergency'].includes(row.town_status)) return false;
  if (row.operator_status !== 'active') return false;
  if (row.credential_status !== 'verified') return false;
  if (row.credential_expires_at && new Date(row.credential_expires_at) <= now) return false;
  if (!['open', 'emergency'].includes(row.facility_status)) return false;
  if (row.offering_status !== 'active') return false;
  if (row.offering_kind === 'pharmacy_order' && row.stock_item_id) {
    if (row.stock_status !== 'active') return false;
    if (!(Number(row.quantity_on_hand) > 0)) return false;
    if (row.stock_expires_on && new Date(row.stock_expires_on) < now) return false;
  }
  return true;
}

const ORDERABLE_SQL = `
  t.status IN ('active', 'emergency')
  AND o.status = 'active'
  AND o.credential_status = 'verified'
  AND (o.credential_expires_at IS NULL OR o.credential_expires_at > NOW())
  AND f.status IN ('open', 'emergency')
  AND s.status = 'active'
  AND (s.kind <> 'pharmacy_order' OR s.stock_item_id IS NULL OR (
    st.status = 'active' AND st.quantity_on_hand > 0
    AND (st.expires_on IS NULL OR st.expires_on >= CURRENT_DATE)))`;

const DIRECTORY_SELECT = `
  SELECT s.id AS offering_id, s.name AS offering_name, s.kind AS offering_kind,
         s.price_minor, s.currency_code, s.requires_consent, s.requires_appointment,
         s.stock_item_id,
         f.id AS facility_id, f.name AS facility_name, f.kind AS facility_kind,
         f.status AS facility_status, f.opens_minute, f.closes_minute,
         f.emergency_mode, f.capacity,
         o.id AS operator_id, o.name AS operator_name, o.kind AS operator_kind,
         t.id AS town_id, t.name AS town_name, t.slug AS town_slug,
         t.country_code, t.region_code, t.timezone, t.currency_code AS town_currency_code,
         t.status AS town_status,
         st.quantity_on_hand, st.status AS stock_status, st.expires_on AS stock_expires_on
    FROM le_service_offerings s
    JOIN le_facilities f ON f.id = s.facility_id
    JOIN le_operators o ON o.id = f.operator_id
    JOIN le_towns t ON t.id = f.town_id
    LEFT JOIN le_stock_items st ON st.id = s.stock_item_id`;

function projectOffering(row) {
  return {
    offeringId: row.offering_id,
    name: row.offering_name,
    kind: row.offering_kind,
    priceMinor: row.price_minor === null ? null : Number(row.price_minor),
    currencyCode: row.currency_code,
    requiresConsent: Boolean(row.requires_consent),
    requiresAppointment: Boolean(row.requires_appointment),
    facility: {
      id: row.facility_id, name: row.facility_name, kind: row.facility_kind,
      status: row.facility_status, opensMinute: row.opens_minute,
      closesMinute: row.closes_minute, emergencyMode: Boolean(row.emergency_mode),
      capacity: row.capacity,
    },
    operator: { id: row.operator_id, name: row.operator_name, kind: row.operator_kind },
    town: {
      id: row.town_id, name: row.town_name, slug: row.town_slug,
      countryCode: row.country_code, regionCode: row.region_code,
      timezone: row.timezone, currencyCode: row.town_currency_code,
      status: row.town_status,
    },
  };
}

async function listDirectory({ townId = null, kind = null, countryCode = null } = {}, db = pool) {
  const params = [];
  const where = [ORDERABLE_SQL];
  if (townId) { params.push(requireUuid(townId, 'townId')); where.push(`t.id = $${params.length}`); }
  if (kind) { params.push(requireEnum(kind, OFFERING_KINDS, 'kind')); where.push(`s.kind = $${params.length}`); }
  if (countryCode) {
    const code = String(countryCode).trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) fail('validation_error', 400, 'countryCode is invalid');
    params.push(code); where.push(`t.country_code = $${params.length}`);
  }
  const { rows } = await db.query(
    `${DIRECTORY_SELECT} WHERE ${where.join(' AND ')}
      ORDER BY t.name, f.name, s.name LIMIT 200`,
    params,
  );
  return rows.filter((row) => isOrderable({
    ...row,
    operator_status: 'active', credential_status: 'verified',
    offering_status: 'active',
  })).map(projectOffering);
}

async function listTowns(db = pool) {
  // Page honesty: a town is listed only when it has at least one
  // orderable service right now. An empty registry renders an honest
  // empty state, never invented towns.
  const { rows } = await db.query(
    `SELECT DISTINCT t.id, t.name, t.slug, t.country_code, t.region_code,
            t.timezone, t.currency_code, t.status
       FROM le_towns t
       JOIN le_facilities f ON f.town_id = t.id
       JOIN le_operators o ON o.id = f.operator_id
       JOIN le_service_offerings s ON s.facility_id = f.id
       LEFT JOIN le_stock_items st ON st.id = s.stock_item_id
      WHERE ${ORDERABLE_SQL}
      ORDER BY t.name LIMIT 200`,
  );
  return rows.map((r) => ({
    id: r.id, name: r.name, slug: r.slug, countryCode: r.country_code,
    regionCode: r.region_code, timezone: r.timezone,
    currencyCode: r.currency_code, status: r.status,
  }));
}

async function getOrderableOffering(client, offeringId) {
  const { rows } = await client.query(
    `${DIRECTORY_SELECT} WHERE s.id = $1 AND ${ORDERABLE_SQL} FOR UPDATE OF s`,
    [requireUuid(offeringId, 'offeringId')],
  );
  if (!rows[0]) fail('not_orderable', 404, 'This service is not available right now');
  return rows[0];
}

function encryptDetail(table, column, userId, text) {
  const value = cleanText(text, 2000);
  if (!value) return null;
  return encrypt(value, { purpose: 'identity', table, column, rowId: userId });
}
function decryptDetail(table, column, userId, ciphertext) {
  if (!ciphertext) return null;
  try {
    return decrypt(ciphertext, { purpose: 'identity', table, column, rowId: userId });
  } catch {
    return null;
  }
}

async function audit(client, { actorUserId, entityKind, entityId, action, amountMinor = null, currencyCode = null }) {
  await client.query(
    `INSERT INTO le_audit_events (actor_user_id, entity_kind, entity_id, action, amount_minor, currency_code)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [actorUserId || null, entityKind, entityId, action, amountMinor, currencyCode],
  );
}

async function withTx(fn, db = pool) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Book an appointment (health, pharmacy pickup, education/childcare
 * intake). Consent is recorded in the same transaction when the offering
 * requires it; a slot is claimed atomically; pharmacy stock is reserved
 * atomically; a priced offering creates its charge obligation. Replay
 * with the same idempotency key returns the original booking.
 */
async function bookAppointment(user, input = {}, db = pool) {
  const key = idempotencyKey(input.idempotencyKey);
  return withTx(async (client) => {
    if (key) {
      const { rows } = await client.query(
        'SELECT * FROM le_appointments WHERE user_id = $1 AND idempotency_key = $2',
        [user.id, key],
      );
      if (rows[0]) return { appointment: rows[0], replayed: true };
    }
    const offering = await getOrderableOffering(client, input.offeringId);
    let slot = null;
    if (input.slotId || offering.requires_appointment) {
      if (!input.slotId) fail('slot_required', 400, 'Choose an available time slot');
      const { rows } = await client.query(
        `UPDATE le_capacity_slots
            SET booked_count = booked_count + 1, updated_at = NOW()
          WHERE id = $1 AND offering_id = $2 AND status = 'open'
            AND starts_at > NOW() AND booked_count < capacity
          RETURNING *`,
        [requireUuid(input.slotId, 'slotId'), offering.offering_id],
      );
      if (!rows[0]) fail('slot_unavailable', 409, 'That time slot is no longer available');
      slot = rows[0];
    }
    if (offering.offering_kind === 'pharmacy_order' && offering.stock_item_id) {
      const { rows } = await client.query(
        `UPDATE le_stock_items
            SET quantity_on_hand = quantity_on_hand - 1, updated_at = NOW()
          WHERE id = $1 AND status = 'active' AND quantity_on_hand > 0
            AND (expires_on IS NULL OR expires_on >= CURRENT_DATE)
          RETURNING id`,
        [offering.stock_item_id],
      );
      if (!rows[0]) fail('out_of_stock', 409, 'This item is out of stock');
    }
    let consentId = null;
    if (offering.requires_consent) {
      if (input.consent !== true) fail('consent_required', 400, 'Consent is required for this service');
      const { rows } = await client.query(
        `INSERT INTO le_consent_records
           (user_id, offering_id, consent_kind, consent_version_code, detail_ciphertext)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [user.id, offering.offering_id,
          CONSENT_KIND_BY_OFFERING[offering.offering_kind] || 'health_care',
          cleanText(input.consentVersion, 40) || 'v1',
          encryptDetail('le_consent_records', 'detail_ciphertext', user.id, input.consentDetail)],
      );
      consentId = rows[0].id;
    }
    const { rows } = await client.query(
      `INSERT INTO le_appointments
         (user_id, offering_id, facility_id, slot_id, consent_id, reason_ciphertext, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [user.id, offering.offering_id, offering.facility_id, slot?.id || null, consentId,
        encryptDetail('le_appointments', 'reason_ciphertext', user.id, input.reason), key],
    );
    const appointment = rows[0];
    let charge = null;
    const chargeKind = CHARGE_KIND_BY_OFFERING[offering.offering_kind];
    if (chargeKind && offering.price_minor !== null) {
      charge = await insertCharge(client, {
        userId: user.id, offering, kind: chargeKind,
        amountMinor: Number(offering.price_minor),
        currencyCode: offering.currency_code,
        appointmentId: appointment.id,
        subsidyId: input.subsidyId || null,
        idempotencyKey: key ? `appt:${key}` : null,
      });
    }
    await audit(client, {
      actorUserId: user.id, entityKind: 'appointment',
      entityId: appointment.id, action: 'booked',
    });
    return { appointment, charge, replayed: false };
  }, db);
}

async function cancelAppointment(user, appointmentId, db = pool) {
  return withTx(async (client) => {
    const { rows } = await client.query(
      `UPDATE le_appointments SET status = 'cancelled', updated_at = NOW()
        WHERE id = $1 AND user_id = $2 AND status = 'booked' RETURNING *`,
      [requireUuid(appointmentId, 'appointmentId'), user.id],
    );
    if (!rows[0]) fail('not_found', 404, 'Appointment not found or already closed');
    const appointment = rows[0];
    if (appointment.slot_id) {
      await client.query(
        `UPDATE le_capacity_slots
            SET booked_count = GREATEST(booked_count - 1, 0), updated_at = NOW()
          WHERE id = $1`,
        [appointment.slot_id],
      );
    }
    const { rows: offeringRows } = await client.query(
      'SELECT kind, stock_item_id FROM le_service_offerings WHERE id = $1',
      [appointment.offering_id],
    );
    if (offeringRows[0]?.kind === 'pharmacy_order' && offeringRows[0].stock_item_id) {
      await client.query(
        'UPDATE le_stock_items SET quantity_on_hand = quantity_on_hand + 1, updated_at = NOW() WHERE id = $1',
        [offeringRows[0].stock_item_id],
      );
    }
    await client.query(
      `UPDATE le_charges SET status = 'cancelled', updated_at = NOW()
        WHERE appointment_id = $1 AND status = 'due'`,
      [appointment.id],
    );
    await audit(client, {
      actorUserId: user.id, entityKind: 'appointment',
      entityId: appointment.id, action: 'cancelled',
    });
    return appointment;
  }, db);
}

async function createTicket(user, input = {}, db = pool) {
  const key = idempotencyKey(input.idempotencyKey);
  return withTx(async (client) => {
    if (key) {
      const { rows } = await client.query(
        'SELECT * FROM le_tickets WHERE user_id = $1 AND idempotency_key = $2',
        [user.id, key],
      );
      if (rows[0]) return { ticket: rows[0], replayed: true };
    }
    const facilityId = requireUuid(input.facilityId, 'facilityId');
    const { rows: facilities } = await client.query(
      `SELECT f.id FROM le_facilities f
         JOIN le_operators o ON o.id = f.operator_id
         JOIN le_towns t ON t.id = f.town_id
        WHERE f.id = $1 AND t.status IN ('active', 'emergency')
          AND o.status = 'active' AND o.credential_status = 'verified'
          AND (o.credential_expires_at IS NULL OR o.credential_expires_at > NOW())
          AND f.status IN ('open', 'emergency')`,
      [facilityId],
    );
    if (!facilities[0]) fail('not_orderable', 404, 'This facility is not available right now');
    let meterAccountId = null;
    if (input.meterAccountId) {
      const { rows } = await client.query(
        'SELECT id FROM le_meter_accounts WHERE id = $1 AND user_id = $2 AND facility_id = $3',
        [requireUuid(input.meterAccountId, 'meterAccountId'), user.id, facilityId],
      );
      if (!rows[0]) fail('not_found', 404, 'Meter account not found');
      meterAccountId = rows[0].id;
    }
    const { rows } = await client.query(
      `INSERT INTO le_tickets
         (user_id, facility_id, offering_id, meter_account_id, kind, priority, detail_ciphertext, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [user.id, facilityId,
        input.offeringId ? requireUuid(input.offeringId, 'offeringId') : null,
        meterAccountId,
        requireEnum(input.kind || 'other', TICKET_KINDS, 'kind'),
        requireEnum(input.priority || 'normal', ['low', 'normal', 'high', 'urgent'], 'priority'),
        encryptDetail('le_tickets', 'detail_ciphertext', user.id, input.detail), key],
    );
    await audit(client, {
      actorUserId: user.id, entityKind: 'ticket', entityId: rows[0].id, action: 'opened',
    });
    return { ticket: rows[0], replayed: false };
  }, db);
}

async function requestMeterAccount(user, input = {}, db = pool) {
  const key = idempotencyKey(input.idempotencyKey);
  return withTx(async (client) => {
    if (key) {
      const { rows } = await client.query(
        'SELECT * FROM le_meter_accounts WHERE user_id = $1 AND idempotency_key = $2',
        [user.id, key],
      );
      if (rows[0]) return { account: rows[0], replayed: true };
    }
    const offering = await getOrderableOffering(client, input.offeringId);
    if (offering.offering_kind !== 'utility_account') {
      fail('validation_error', 400, 'This service does not open utility accounts');
    }
    const utilityKind = requireEnum(input.utilityKind, UTILITY_KINDS, 'utilityKind');
    const { rows: tariffs } = await client.query(
      `SELECT * FROM le_tariffs
        WHERE offering_id = $1 AND status = 'active'
          AND (utility_kind IS NULL OR utility_kind = $2)
          AND effective_from <= NOW()
          AND (effective_to IS NULL OR effective_to > NOW())
        ORDER BY effective_from DESC LIMIT 1`,
      [offering.offering_id, utilityKind],
    );
    if (!tariffs[0]) fail('tariff_unavailable', 409, 'No current tariff is published for this utility');
    const meter = meterRefParts(input.meterRef);
    const { rows } = await client.query(
      `INSERT INTO le_meter_accounts
         (user_id, facility_id, offering_id, tariff_id, utility_kind,
          meter_ref_hash, meter_ref_last4, currency_code, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [user.id, offering.facility_id, offering.offering_id, tariffs[0].id,
        utilityKind, meter.hash, meter.last4, tariffs[0].currency_code, key],
    );
    await audit(client, {
      actorUserId: user.id, entityKind: 'meter_account',
      entityId: rows[0].id, action: 'requested',
    });
    return { account: rows[0], tariff: tariffs[0], replayed: false };
  }, db);
}

async function loadActiveSubsidy(client, subsidyId, townId, currencyCode) {
  if (!subsidyId) return null;
  const { rows } = await client.query(
    `SELECT * FROM le_subsidies
      WHERE id = $1 AND town_id = $2 AND status = 'active'
        AND currency_code = $3
        AND (starts_at IS NULL OR starts_at <= NOW())
        AND (ends_at IS NULL OR ends_at > NOW())`,
    [requireUuid(subsidyId, 'subsidyId'), townId, currencyCode],
  );
  if (!rows[0]) fail('subsidy_unavailable', 409, 'That subsidy is not active for this service');
  return rows[0];
}

async function insertCharge(client, {
  userId, offering, kind, amountMinor, currencyCode, appointmentId = null,
  meterAccountId = null, subsidyId = null, tariffSnapshotMinor = null,
  usageQuantity = null, idempotencyKey: key = null,
}) {
  const subsidy = await loadActiveSubsidy(client, subsidyId, offering.town_id, currencyCode);
  const math = chargeMath(amountMinor, subsidy);
  const { rows } = await client.query(
    `INSERT INTO le_charges
       (user_id, offering_id, facility_id, meter_account_id, appointment_id,
        subsidy_id, kind, amount_minor, subsidy_minor, due_minor, currency_code,
        tariff_snapshot_minor, usage_quantity, status, settlement_kind,
        settled_at, idempotency_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
             $14, $15, $16, $17)
     ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL
     DO NOTHING
     RETURNING *`,
    [userId, offering.offering_id, offering.facility_id, meterAccountId,
      appointmentId, subsidy?.id || null, kind, math.amountMinor,
      math.subsidyMinor, math.dueMinor, currencyCode, tariffSnapshotMinor,
      usageQuantity,
      math.dueMinor === 0 ? 'paid' : 'due',
      math.dueMinor === 0 ? 'subsidy_zero_due' : null,
      math.dueMinor === 0 ? new Date() : null, key],
  );
  if (rows[0]) return rows[0];
  const { rows: existing } = await client.query(
    'SELECT * FROM le_charges WHERE user_id = $1 AND idempotency_key = $2',
    [userId, key],
  );
  return existing[0] || null;
}

/**
 * Operator/admin creates an obligation: a utility bill from the meter
 * account tariff snapshot, or an education/health/pharmacy fee from the
 * offering price (or an explicit operator amount for a fee schedule).
 */
async function createCharge(actor, input = {}, { admin = false } = {}, db = pool) {
  return withTx(async (client) => {
    const offeringId = requireUuid(input.offeringId, 'offeringId');
    const { rows } = await client.query(
      `${DIRECTORY_SELECT} WHERE s.id = $1`,
      [offeringId],
    );
    const offering = rows[0];
    if (!offering) fail('not_found', 404, 'Service not found');
    if (!admin) await assertOperatorOwnsFacility(client, actor.id, offering.facility_id);
    const userId = requireUuid(input.userId, 'userId');
    const kind = CHARGE_KIND_BY_OFFERING[offering.offering_kind];
    if (!kind) fail('validation_error', 400, 'This service does not create charges');
    let amountMinor;
    let currencyCode;
    let tariffSnapshotMinor = null;
    let usageQuantity = null;
    let meterAccountId = null;
    if (kind === 'utility_bill') {
      meterAccountId = requireUuid(input.meterAccountId, 'meterAccountId');
      const { rows: accounts } = await client.query(
        `SELECT m.*, t.unit_price_minor, t.currency_code AS tariff_currency
           FROM le_meter_accounts m
           LEFT JOIN le_tariffs t ON t.id = m.tariff_id
          WHERE m.id = $1 AND m.user_id = $2 AND m.offering_id = $3
            AND m.status = 'active'`,
        [meterAccountId, userId, offeringId],
      );
      if (!accounts[0]) fail('not_found', 404, 'Active meter account not found');
      if (accounts[0].unit_price_minor === null) fail('tariff_unavailable', 409, 'No tariff is attached to this account');
      usageQuantity = Number(input.usageQuantity);
      tariffSnapshotMinor = Number(accounts[0].unit_price_minor);
      amountMinor = utilityBillMinor(usageQuantity, tariffSnapshotMinor);
      currencyCode = accounts[0].tariff_currency;
    } else {
      amountMinor = optionalMinor(input.amountMinor, 'amountMinor')
        ?? (offering.price_minor === null ? null : Number(offering.price_minor));
      if (amountMinor === null) fail('validation_error', 400, 'amountMinor is required when the service has no published price');
      currencyCode = requireCurrency(input.currencyCode || offering.currency_code);
    }
    const charge = await insertCharge(client, {
      userId, offering, kind, amountMinor, currencyCode, meterAccountId,
      subsidyId: input.subsidyId || null, tariffSnapshotMinor, usageQuantity,
      idempotencyKey: idempotencyKey(input.idempotencyKey),
    });
    await audit(client, {
      actorUserId: actor.id, entityKind: 'charge', entityId: charge.id,
      action: 'created', amountMinor: charge.due_minor, currencyCode,
    });
    return charge;
  }, db);
}

/**
 * Cash settlement attestation. Exact amount, due status only, owning
 * operator or admin, receipt reference required, audited. Replay of an
 * already-paid charge returns it unchanged; a different amount fails
 * closed and never partially settles.
 */
async function settleChargeCash(actor, chargeId, input = {}, { admin = false } = {}, db = pool) {
  return withTx(async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM le_charges WHERE id = $1 FOR UPDATE',
      [requireUuid(chargeId, 'chargeId')],
    );
    const charge = rows[0];
    if (!charge) fail('not_found', 404, 'Charge not found');
    if (!admin) await assertOperatorOwnsFacility(client, actor.id, charge.facility_id);
    if (charge.status === 'paid') return { charge, replayed: true };
    if (charge.status !== 'due') fail('charge_not_due', 409, 'This charge is not due');
    const amount = optionalMinor(input.amountMinor, 'amountMinor');
    if (amount === null || amount !== Number(charge.due_minor)) {
      fail('amount_mismatch', 409, 'Payment must equal the exact amount due');
    }
    const receiptRef = requireText(input.receiptRef, 'receiptRef', 120);
    const { rows: updated } = await client.query(
      `UPDATE le_charges
          SET status = 'paid', settlement_kind = 'cash_attested',
              receipt_ref = $2, settled_by = $3, settled_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND status = 'due' RETURNING *`,
      [charge.id, receiptRef, actor.id],
    );
    if (!updated[0]) fail('charge_not_due', 409, 'This charge is not due');
    await audit(client, {
      actorUserId: actor.id, entityKind: 'charge', entityId: charge.id,
      action: 'cash_attested', amountMinor: amount, currencyCode: charge.currency_code,
    });
    return { charge: updated[0], replayed: false };
  }, db);
}

async function assertOperatorOwnsFacility(client, userId, facilityId) {
  const { rows } = await client.query(
    `SELECT f.id FROM le_facilities f
       JOIN le_operators o ON o.id = f.operator_id
      WHERE f.id = $1 AND o.user_id = $2 AND o.status = 'active'`,
    [facilityId, userId],
  );
  if (!rows[0]) fail('forbidden', 403, 'You do not operate this facility');
  return true;
}

module.exports = {
  FACILITY_KINDS,
  OFFERING_KINDS,
  UTILITY_KINDS,
  TICKET_KINDS,
  CHARGE_KIND_BY_OFFERING,
  CONSENT_KIND_BY_OFFERING,
  LocalEconomyError,
  fail,
  cleanText,
  requireText,
  requireEnum,
  requireUuid,
  optionalMinor,
  requireCurrency,
  idempotencyKey,
  subsidyMinorFor,
  chargeMath,
  utilityBillMinor,
  meterRefParts,
  isOrderable,
  ORDERABLE_SQL,
  DIRECTORY_SELECT,
  projectOffering,
  listDirectory,
  listTowns,
  encryptDetail,
  decryptDetail,
  audit,
  withTx,
  bookAppointment,
  cancelAppointment,
  createTicket,
  requestMeterAccount,
  createCharge,
  settleChargeCash,
  assertOperatorOwnsFacility,
};
