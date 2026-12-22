'use strict';

/**
 * Local Economy Backbone P1 (D-2496..D-2500) + P2 (D-2501..D-2505:
 * housing/construction, agriculture, safety/emergency, social/civic) +
 * P3 (D-2520..D-2524: elder/disability/funeral, partner portal,
 * disaster/offline depth, Android parity on the same API).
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

const OPERATOR_KINDS = Object.freeze([
  'utility', 'health', 'education', 'municipal', 'cooperative', 'private',
  'housing', 'agriculture', 'safety', 'civic',
  'elder_care', 'funeral', 'ngo',
]);
const FACILITY_KINDS = Object.freeze([
  'service_center', 'clinic', 'pharmacy', 'lab', 'dental', 'maternal',
  'school', 'childcare', 'library', 'computer_center', 'utility_office',
  'water_point', 'power_station',
  'housing_office', 'construction_yard', 'materials_depot',
  'farm', 'cooperative_store', 'cold_storage', 'market',
  'shelter', 'emergency_station',
  'community_hall', 'plaza', 'sports_field', 'faith_center',
  'elder_center', 'care_home', 'funeral_home', 'cemetery',
  'partner_office', 'relief_center',
]);
const OFFERING_KINDS = Object.freeze([
  'utility_account', 'utility_ticket', 'health_appointment',
  'pharmacy_order', 'education_fee', 'childcare_booking',
  'housing_rent', 'housing_maintenance', 'construction_project',
  'materials_order',
  'farm_input', 'produce_contract', 'storage_booking', 'group_buy',
  'shelter_booking', 'incident_report',
  'civic_event', 'hall_booking', 'volunteer_shift', 'permit_application',
  'elder_care_plan', 'caregiver_visit', 'accessibility_support',
  'funeral_service', 'funeral_savings', 'cemetery_plot',
  'disaster_relief',
]);
const UTILITY_KINDS = Object.freeze(['water', 'power', 'internet', 'fuel', 'waste']);
const TICKET_KINDS = Object.freeze([
  'outage', 'leak', 'meter_fault', 'billing', 'connection',
  'maintenance', 'inspection', 'safety_hazard', 'incident',
  'missing_person', 'permit', 'accessibility', 'caregiver', 'funeral',
  'disaster_need', 'welfare_check', 'relief', 'other',
]);
// P2 (D-2501): stock-backed orders reserve quantity atomically, exactly
// like pharmacy; safety/shelter/volunteer kinds never create a charge.
const STOCK_OFFERING_KINDS = Object.freeze([
  'pharmacy_order', 'materials_order', 'farm_input', 'group_buy',
  'cemetery_plot',
]);
// P3 (D-2520): ticket-flow kinds open a ticket, plan-flow kinds open a
// care/savings plan; neither is bookable as an appointment, so consent,
// activation and savings rules cannot be bypassed by booking directly.
const TICKET_OFFERING_KINDS = Object.freeze([
  'utility_ticket', 'housing_maintenance', 'incident_report',
  'accessibility_support',
]);
const PLAN_OFFERING_KINDS = Object.freeze(['elder_care_plan', 'funeral_savings']);
const PARTNER_SCOPES = Object.freeze([
  'permits_review', 'subsidies_manage', 'reports_read', 'records_read',
]);
const OFFLINE_KINDS = Object.freeze(['ticket', 'appointment', 'alert_ack']);
const MILESTONE_OFFERING_KINDS = Object.freeze([
  'construction_project', 'produce_contract',
]);
const ALERT_KINDS = Object.freeze([
  'weather', 'fire', 'flood', 'security', 'health', 'outage',
  'missing_person', 'shelter_open', 'other',
]);
const ALERT_SEVERITIES = Object.freeze(['info', 'warning', 'critical']);
const DOMAIN_BY_OFFERING = Object.freeze({
  utility_account: 'utility', utility_ticket: 'utility',
  health_appointment: 'health', pharmacy_order: 'health',
  education_fee: 'education', childcare_booking: 'education',
  housing_rent: 'housing', housing_maintenance: 'housing',
  construction_project: 'housing', materials_order: 'housing',
  farm_input: 'agriculture', produce_contract: 'agriculture',
  storage_booking: 'agriculture', group_buy: 'agriculture',
  shelter_booking: 'safety', incident_report: 'safety',
  civic_event: 'civic', hall_booking: 'civic',
  volunteer_shift: 'civic', permit_application: 'civic',
  elder_care_plan: 'elder', caregiver_visit: 'elder',
  accessibility_support: 'elder',
  funeral_service: 'funeral', funeral_savings: 'funeral',
  cemetery_plot: 'funeral',
  disaster_relief: 'safety',
});
const CHARGE_KIND_BY_OFFERING = Object.freeze({
  utility_account: 'utility_bill',
  health_appointment: 'health_fee',
  pharmacy_order: 'pharmacy',
  education_fee: 'education_fee',
  childcare_booking: 'childcare_fee',
  housing_rent: 'rent',
  construction_project: 'construction_milestone',
  materials_order: 'materials',
  farm_input: 'farm_input',
  produce_contract: 'produce',
  storage_booking: 'storage_fee',
  group_buy: 'group_buy',
  civic_event: 'civic_ticket',
  hall_booking: 'hall_fee',
  permit_application: 'permit_fee',
  elder_care_plan: 'elder_care_fee',
  caregiver_visit: 'caregiver_fee',
  funeral_service: 'funeral_fee',
  cemetery_plot: 'cemetery_fee',
});
const CONSENT_KIND_BY_OFFERING = Object.freeze({
  utility_account: 'utility',
  utility_ticket: 'utility',
  health_appointment: 'health_care',
  pharmacy_order: 'pharmacy',
  education_fee: 'education',
  childcare_booking: 'childcare',
  housing_rent: 'housing',
  housing_maintenance: 'housing',
  construction_project: 'housing',
  materials_order: 'housing',
  farm_input: 'agriculture',
  produce_contract: 'agriculture',
  storage_booking: 'agriculture',
  group_buy: 'agriculture',
  shelter_booking: 'safety',
  incident_report: 'safety',
  civic_event: 'civic',
  hall_booking: 'civic',
  volunteer_shift: 'civic',
  permit_application: 'civic',
  elder_care_plan: 'elder_care',
  caregiver_visit: 'elder_care',
  accessibility_support: 'elder_care',
  funeral_service: 'funeral',
  funeral_savings: 'funeral',
  cemetery_plot: 'funeral',
  disaster_relief: 'safety',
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
function optionalDate(value, field) {
  if (value === undefined || value === null || value === '') return null;
  const text = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(text))) {
    fail('validation_error', 400, `${field} must be a YYYY-MM-DD date`);
  }
  return text;
}
function optionalDateTime(value, field) {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) fail('validation_error', 400, `${field} is invalid`);
  return date;
}
function requireWindow(startsAt, endsAt) {
  if (startsAt && endsAt && endsAt <= startsAt) {
    fail('validation_error', 400, 'endsAt must be after startsAt');
  }
}
async function requireTown(client, townId) {
  const { rows } = await client.query('SELECT id FROM le_towns WHERE id = $1', [townId]);
  if (!rows[0]) fail('not_found', 404, 'Town not found');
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

/** Stock order total: quantity x published price, exact, fail closed. */
function quantityMinor(quantity, priceMinor) {
  const qty = Number(quantity);
  const price = Number(priceMinor);
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 1000) {
    fail('validation_error', 400, 'quantity must be an integer between 1 and 1000');
  }
  if (!Number.isSafeInteger(price) || price < 0) fail('validation_error', 400, 'price is invalid');
  const total = qty * price;
  if (!Number.isSafeInteger(total)) fail('validation_error', 400, 'order amount is too large');
  return total;
}
function requireQuantity(value) {
  if (value === undefined || value === null || value === '') return 1;
  const qty = Number(value);
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 1000) {
    fail('validation_error', 400, 'quantity must be an integer between 1 and 1000');
  }
  return qty;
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
  if (STOCK_OFFERING_KINDS.includes(row.offering_kind) && row.stock_item_id) {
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
  AND (s.kind NOT IN ('pharmacy_order', 'materials_order', 'farm_input', 'group_buy', 'cemetery_plot')
    OR s.stock_item_id IS NULL OR (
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
    domain: DOMAIN_BY_OFFERING[row.offering_kind] || null,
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
    // Ticket-flow and milestone-flow kinds have their own primitives;
    // booking them as appointments would bypass ticket triage and the
    // milestone confirm-before-charge rule (D-2502).
    if (TICKET_OFFERING_KINDS.includes(offering.offering_kind)) {
      fail('validation_error', 400, 'This service opens a ticket, not a booking');
    }
    if (PLAN_OFFERING_KINDS.includes(offering.offering_kind)) {
      fail('validation_error', 400, 'This service opens a plan, not a booking');
    }
    if (MILESTONE_OFFERING_KINDS.includes(offering.offering_kind)) {
      fail('validation_error', 400, 'This service takes contract milestones, not bookings');
    }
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
    const quantity = requireQuantity(input.quantity);
    if (quantity > 1 && !STOCK_OFFERING_KINDS.includes(offering.offering_kind)) {
      fail('validation_error', 400, 'quantity applies only to stock-backed orders');
    }
    if (STOCK_OFFERING_KINDS.includes(offering.offering_kind) && offering.stock_item_id) {
      const { rows } = await client.query(
        `UPDATE le_stock_items
            SET quantity_on_hand = quantity_on_hand - $2, updated_at = NOW()
          WHERE id = $1 AND status = 'active' AND quantity_on_hand >= $2
            AND (expires_on IS NULL OR expires_on >= CURRENT_DATE)
          RETURNING id`,
        [offering.stock_item_id, quantity],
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
         (user_id, offering_id, facility_id, slot_id, consent_id, reason_ciphertext, quantity, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [user.id, offering.offering_id, offering.facility_id, slot?.id || null, consentId,
        encryptDetail('le_appointments', 'reason_ciphertext', user.id, input.reason), quantity, key],
    );
    const appointment = rows[0];
    let charge = null;
    const chargeKind = CHARGE_KIND_BY_OFFERING[offering.offering_kind];
    if (input.savingsPlanId
      && !['funeral_service', 'cemetery_plot'].includes(offering.offering_kind)) {
      fail('validation_error', 400, 'Funeral savings apply only to funeral and cemetery charges');
    }
    if (chargeKind && offering.price_minor !== null) {
      charge = await insertCharge(client, {
        userId: user.id, offering, kind: chargeKind,
        amountMinor: quantityMinor(quantity, Number(offering.price_minor)),
        currencyCode: offering.currency_code,
        appointmentId: appointment.id,
        subsidyId: input.subsidyId || null,
        savingsPlanId: input.savingsPlanId || null, drawSavings: true,
        idempotencyKey: key ? `appt:${key}` : null,
      });
    } else if (input.savingsPlanId) {
      fail('validation_error', 400, 'This service has no priced charge to apply savings to');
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
    if (STOCK_OFFERING_KINDS.includes(offeringRows[0]?.kind) && offeringRows[0].stock_item_id) {
      await client.query(
        'UPDATE le_stock_items SET quantity_on_hand = quantity_on_hand + $2, updated_at = NOW() WHERE id = $1',
        [offeringRows[0].stock_item_id, Number(appointment.quantity) || 1],
      );
    }
    const { rows: cancelledCharges } = await client.query(
      `UPDATE le_charges SET status = 'cancelled', updated_at = NOW()
        WHERE appointment_id = $1 AND status = 'due' RETURNING *`,
      [appointment.id],
    );
    // Savings snapshot returns to the plan only when the still-due charge
    // was cancelled here; a paid charge keeps its snapshot (money already
    // attested, never auto-corrected).
    for (const cancelled of cancelledCharges) {
      if (cancelled.savings_plan_id && Number(cancelled.savings_minor) > 0) {
        await client.query(
          `UPDATE le_savings_plans
              SET saved_minor = saved_minor + $2, updated_at = NOW()
            WHERE id = $1`,
          [cancelled.savings_plan_id, Number(cancelled.savings_minor)],
        );
      }
    }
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
    let offeringId = null;
    if (input.offeringId) {
      const { rows: offerings } = await client.query(
        `SELECT id FROM le_service_offerings
          WHERE id = $1 AND facility_id = $2
            AND kind IN ('utility_ticket', 'housing_maintenance', 'incident_report',
                         'accessibility_support')`,
        [requireUuid(input.offeringId, 'offeringId'), facilityId],
      );
      if (!offerings[0]) fail('not_found', 404, 'Ticket service not found at this facility');
      offeringId = offerings[0].id;
    }
    const { rows } = await client.query(
      `INSERT INTO le_tickets
         (user_id, facility_id, offering_id, meter_account_id, kind, priority, detail_ciphertext, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [user.id, facilityId,
        offeringId,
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
  usageQuantity = null, idempotencyKey: key = null, milestoneId = null,
  savingsPlanId = null, drawSavings = false,
}) {
  if (key) {
    // Replay safety before any savings deduction: an existing charge for
    // this key is returned unchanged, so savings can never deduct twice.
    const { rows: existing } = await client.query(
      'SELECT * FROM le_charges WHERE user_id = $1 AND idempotency_key = $2',
      [userId, key],
    );
    if (existing[0]) return existing[0];
  }
  const subsidy = await loadActiveSubsidy(client, subsidyId, offering.town_id, currencyCode);
  const math = chargeMath(amountMinor, subsidy);
  // Funeral savings draw (D-2520): subsidy first, then the resident's own
  // attested savings at the same facility, snapshotted on the charge and
  // deducted atomically. Any mismatch fails closed before money moves.
  let savingsMinor = 0;
  let savingsPlan = null;
  if (savingsPlanId && drawSavings) {
    const { rows: plans } = await client.query(
      `SELECT * FROM le_savings_plans
        WHERE id = $1 AND user_id = $2 AND facility_id = $3
          AND status = 'active' AND currency_code = $4 FOR UPDATE`,
      [requireUuid(savingsPlanId, 'savingsPlanId'), userId,
        offering.facility_id, currencyCode],
    );
    if (!plans[0]) fail('savings_unavailable', 409, 'That savings plan cannot pay this charge');
    savingsPlan = plans[0];
    savingsMinor = Math.min(Number(savingsPlan.saved_minor), math.dueMinor);
    if (savingsMinor > 0) {
      await client.query(
        `UPDATE le_savings_plans
            SET saved_minor = saved_minor - $2, updated_at = NOW()
          WHERE id = $1 AND saved_minor >= $2`,
        [savingsPlan.id, savingsMinor],
      );
    }
  }
  const dueMinor = math.dueMinor - savingsMinor;
  const { rows } = await client.query(
    `INSERT INTO le_charges
       (user_id, offering_id, facility_id, meter_account_id, appointment_id,
        subsidy_id, milestone_id, savings_plan_id, savings_minor, kind,
        amount_minor, subsidy_minor, due_minor,
        currency_code, tariff_snapshot_minor, usage_quantity, status,
        settlement_kind, settled_at, idempotency_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
             $15, $16, $17, $18, $19, $20)
     ON CONFLICT (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL
     DO NOTHING
     RETURNING *`,
    [userId, offering.offering_id, offering.facility_id, meterAccountId,
      appointmentId, subsidy?.id || null, milestoneId,
      savingsPlan?.id || savingsPlanId || null, savingsMinor, kind, math.amountMinor,
      math.subsidyMinor, dueMinor, currencyCode, tariffSnapshotMinor,
      usageQuantity,
      dueMinor === 0 ? 'paid' : 'due',
      dueMinor === 0
        ? (savingsMinor > 0 ? 'savings_zero_due' : 'subsidy_zero_due') : null,
      dueMinor === 0 ? new Date() : null, key],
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
    if (MILESTONE_OFFERING_KINDS.includes(offering.offering_kind)) {
      fail('validation_error', 400, 'Milestone charges are created only when the resident confirms completed work');
    }
    if (PLAN_OFFERING_KINDS.includes(offering.offering_kind)) {
      fail('validation_error', 400, 'Plan charges are created only by care-plan activation or a savings contribution');
    }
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
    // A settled funeral-savings contribution is the only way a savings
    // balance grows (D-2520); the target cap fails closed, never clamps.
    if (charge.kind === 'funeral_savings_contribution' && charge.savings_plan_id) {
      const { rows: plans } = await client.query(
        `UPDATE le_savings_plans
            SET saved_minor = saved_minor + $2, updated_at = NOW()
          WHERE id = $1 AND status = 'active'
            AND saved_minor + $2 <= target_minor
          RETURNING id`,
        [charge.savings_plan_id, amount],
      );
      if (!plans[0]) fail('savings_target_exceeded', 409, 'That contribution would pass the savings target');
    }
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


// ── P2: contract milestones (construction + produce buyer contracts) ──
// Money fails closed (D-2502): proposing/approving/completing a milestone
// moves nothing and creates no obligation. Only the resident confirming
// operator-completed work creates the charge, snapshotting amount and
// subsidy; settlement then follows the P1 exact-amount cash attestation.
async function createMilestone(user, input = {}, db = pool) {
  const key = idempotencyKey(input.idempotencyKey);
  return withTx(async (client) => {
    if (key) {
      const { rows } = await client.query(
        'SELECT * FROM le_contract_milestones WHERE user_id = $1 AND idempotency_key = $2',
        [user.id, key],
      );
      if (rows[0]) return { milestone: rows[0], replayed: true };
    }
    const offering = await getOrderableOffering(client, input.offeringId);
    if (!MILESTONE_OFFERING_KINDS.includes(offering.offering_kind)) {
      fail('validation_error', 400, 'This service does not take contract milestones');
    }
    const amountMinor = optionalMinor(input.amountMinor, 'amountMinor');
    if (amountMinor === null || amountMinor === 0) {
      fail('validation_error', 400, 'amountMinor must be a positive integer minor amount');
    }
    const currencyCode = requireCurrency(input.currencyCode || offering.currency_code
      || offering.town_currency_code);
    let subsidyId = null;
    if (input.subsidyId) {
      const subsidy = await loadActiveSubsidy(client, input.subsidyId, offering.town_id, currencyCode);
      subsidyId = subsidy.id;
    }
    const { rows } = await client.query(
      `INSERT INTO le_contract_milestones
         (user_id, offering_id, facility_id, subsidy_id, amount_minor,
          currency_code, detail_ciphertext, due_on, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [user.id, offering.offering_id, offering.facility_id, subsidyId,
        amountMinor, currencyCode,
        encryptDetail('le_contract_milestones', 'detail_ciphertext', user.id, input.detail),
        optionalDate(input.dueOn, 'dueOn'), key],
    );
    await audit(client, {
      actorUserId: user.id, entityKind: 'milestone',
      entityId: rows[0].id, action: 'proposed',
      amountMinor, currencyCode,
    });
    return { milestone: rows[0], replayed: false };
  }, db);
}

const MILESTONE_OPERATOR_TRANSITIONS = Object.freeze({
  proposed: ['approved', 'rejected'],
  approved: ['in_progress', 'rejected'],
  in_progress: ['completed'],
  completed: [],
  confirmed: [],
  rejected: [],
  cancelled: [],
});

async function transitionMilestoneOperator(actor, milestoneId, status, db = pool) {
  requireEnum(status, ['approved', 'in_progress', 'completed', 'rejected'], 'status');
  return withTx(async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM le_contract_milestones WHERE id = $1 FOR UPDATE',
      [requireUuid(milestoneId, 'milestoneId')],
    );
    if (!rows[0]) fail('not_found', 404, 'Milestone not found');
    await assertOperatorOwnsFacility(client, actor.id, rows[0].facility_id);
    if (!MILESTONE_OPERATOR_TRANSITIONS[rows[0].status]?.includes(status)) {
      fail('milestone_state', 409, 'That milestone change is not allowed from its current state');
    }
    const { rows: updated } = await client.query(
      'UPDATE le_contract_milestones SET status = $2, updated_at = NOW() WHERE id = $1 RETURNING *',
      [rows[0].id, status],
    );
    await audit(client, {
      actorUserId: actor.id, entityKind: 'milestone',
      entityId: rows[0].id, action: `status_${status}`,
    });
    return updated[0];
  }, db);
}

async function confirmMilestone(user, milestoneId, db = pool) {
  return withTx(async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM le_contract_milestones WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [requireUuid(milestoneId, 'milestoneId'), user.id],
    );
    if (!rows[0]) fail('not_found', 404, 'Milestone not found');
    const milestone = rows[0];
    if (milestone.status === 'confirmed') return { milestone, charge: null, replayed: true };
    if (milestone.status !== 'completed') {
      fail('milestone_state', 409, 'Only completed work can be confirmed');
    }
    const { rows: offerings } = await client.query(
      `${DIRECTORY_SELECT} WHERE s.id = $1`, [milestone.offering_id],
    );
    if (!offerings[0]) fail('not_found', 404, 'Service not found');
    const charge = await insertCharge(client, {
      userId: user.id, offering: offerings[0],
      kind: CHARGE_KIND_BY_OFFERING[offerings[0].offering_kind],
      amountMinor: Number(milestone.amount_minor),
      currencyCode: milestone.currency_code,
      subsidyId: milestone.subsidy_id,
      milestoneId: milestone.id,
      idempotencyKey: `milestone:${milestone.id}`,
    });
    const { rows: updated } = await client.query(
      `UPDATE le_contract_milestones
          SET status = 'confirmed', charge_id = $2, confirmed_at = NOW(),
              updated_at = NOW()
        WHERE id = $1 RETURNING *`,
      [milestone.id, charge.id],
    );
    await audit(client, {
      actorUserId: user.id, entityKind: 'milestone',
      entityId: milestone.id, action: 'confirmed',
      amountMinor: charge.due_minor, currencyCode: charge.currency_code,
    });
    return { milestone: updated[0], charge, replayed: false };
  }, db);
}

async function cancelMilestone(user, milestoneId, db = pool) {
  return withTx(async (client) => {
    const { rows } = await client.query(
      `UPDATE le_contract_milestones SET status = 'cancelled', updated_at = NOW()
        WHERE id = $1 AND user_id = $2 AND status IN ('proposed', 'approved')
        RETURNING *`,
      [requireUuid(milestoneId, 'milestoneId'), user.id],
    );
    if (!rows[0]) fail('not_found', 404, 'Milestone not found or already in progress');
    await audit(client, {
      actorUserId: user.id, entityKind: 'milestone',
      entityId: rows[0].id, action: 'cancelled',
    });
    return rows[0];
  }, db);
}

// ── P2: emergency alerts ───────────────────────────────────────────────
// No vigilante workflow (D-2503): alerts are published only by the
// verified operator of a facility or an admin, project only while the
// town is active/emergency and the window is current, and carry a
// public title; narrative detail stays encrypted to its creator.
async function createAlert(actor, input = {}, { admin = false } = {}, db = pool) {
  return withTx(async (client) => {
    let townId; let facilityId = null; let operatorId = null;
    if (admin) {
      townId = requireUuid(input.townId, 'townId');
      await requireTown(client, townId);
      if (input.facilityId) {
        const { rows } = await client.query(
          'SELECT id, town_id, operator_id FROM le_facilities WHERE id = $1 AND town_id = $2',
          [requireUuid(input.facilityId, 'facilityId'), townId],
        );
        if (!rows[0]) fail('not_found', 404, 'Facility not found in this town');
        facilityId = rows[0].id; operatorId = rows[0].operator_id;
      }
    } else {
      facilityId = requireUuid(input.facilityId, 'facilityId');
      await assertOperatorOwnsFacility(client, actor.id, facilityId);
      const { rows } = await client.query(
        `SELECT f.town_id, f.operator_id FROM le_facilities f
           JOIN le_operators o ON o.id = f.operator_id
          WHERE f.id = $1 AND o.credential_status = 'verified'
            AND (o.credential_expires_at IS NULL OR o.credential_expires_at > NOW())`,
        [facilityId],
      );
      if (!rows[0]) fail('forbidden', 403, 'A verified operator credential is required to publish alerts');
      townId = rows[0].town_id; operatorId = rows[0].operator_id;
    }
    const status = requireEnum(input.status || 'draft',
      ['draft', 'active', 'resolved', 'archived'], 'status');
    const startsAt = optionalDateTime(input.startsAt, 'startsAt');
    const endsAt = optionalDateTime(input.endsAt, 'endsAt');
    requireWindow(startsAt, endsAt);
    const { rows } = await client.query(
      `INSERT INTO le_emergency_alerts
         (town_id, facility_id, operator_id, kind, severity, status, title,
          detail_ciphertext, starts_at, ends_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [townId, facilityId, operatorId,
        requireEnum(input.kind, ALERT_KINDS, 'kind'),
        requireEnum(input.severity || 'info', ALERT_SEVERITIES, 'severity'),
        status, requireText(input.title, 'title'),
        encryptDetail('le_emergency_alerts', 'detail_ciphertext', actor.id, input.detail),
        startsAt, endsAt, actor.id],
    );
    await audit(client, {
      actorUserId: actor.id, entityKind: 'alert',
      entityId: rows[0].id, action: `created_${status}`,
    });
    return rows[0];
  }, db);
}

async function listAlerts({ townId = null } = {}, db = pool) {
  const params = [];
  const where = [
    "a.status = 'active'",
    "t.status IN ('active', 'emergency')",
    '(a.starts_at IS NULL OR a.starts_at <= NOW())',
    '(a.ends_at IS NULL OR a.ends_at > NOW())',
    `(a.facility_id IS NULL OR (f.status IN ('open', 'emergency')
      AND o.status = 'active' AND o.credential_status = 'verified'
      AND (o.credential_expires_at IS NULL OR o.credential_expires_at > NOW())))`,
  ];
  if (townId) { params.push(requireUuid(townId, 'townId')); where.push(`a.town_id = $${params.length}`); }
  const { rows } = await db.query(
    `SELECT a.id, a.town_id, a.facility_id, a.kind, a.severity, a.title,
            a.starts_at, a.ends_at, a.created_at,
            t.name AS town_name, f.name AS facility_name,
            o.name AS operator_name
       FROM le_emergency_alerts a
       JOIN le_towns t ON t.id = a.town_id
       LEFT JOIN le_facilities f ON f.id = a.facility_id
       LEFT JOIN le_operators o ON o.id = a.operator_id
      WHERE ${where.join(' AND ')}
      ORDER BY CASE a.severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END,
               a.created_at DESC
      LIMIT 100`,
    params,
  );
  return rows.map((r) => ({
    id: r.id, townId: r.town_id, townName: r.town_name,
    facilityId: r.facility_id, facilityName: r.facility_name,
    operatorName: r.operator_name, kind: r.kind, severity: r.severity,
    title: r.title, startsAt: r.starts_at, endsAt: r.ends_at,
    createdAt: r.created_at,
  }));
}

async function resolveAlert(actor, alertId, { admin = false } = {}, db = pool) {
  return withTx(async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM le_emergency_alerts WHERE id = $1 FOR UPDATE',
      [requireUuid(alertId, 'alertId')],
    );
    if (!rows[0]) fail('not_found', 404, 'Alert not found');
    if (!admin) {
      if (!rows[0].facility_id) fail('forbidden', 403, 'You do not operate this alert');
      await assertOperatorOwnsFacility(client, actor.id, rows[0].facility_id);
    }
    if (rows[0].status === 'resolved') return { alert: rows[0], replayed: true };
    if (rows[0].status !== 'active') fail('alert_state', 409, 'Only an active alert can be resolved');
    const { rows: updated } = await client.query(
      `UPDATE le_emergency_alerts SET status = 'resolved', updated_at = NOW()
        WHERE id = $1 RETURNING *`,
      [rows[0].id],
    );
    await audit(client, {
      actorUserId: actor.id, entityKind: 'alert',
      entityId: rows[0].id, action: 'resolved',
    });
    return { alert: updated[0], replayed: false };
  }, db);
}

// ── P2: agriculture market prices ──────────────────────────────────────
// Published prices only (D-2504): active, in-window, town
// active/emergency, and facility-backed prices only from an open
// facility with a verified operator. Nothing invents a price.
async function createMarketPrice(actor, input = {}, { admin = false } = {}, db = pool) {
  return withTx(async (client) => {
    let townId; let facilityId = null;
    if (admin) {
      townId = requireUuid(input.townId, 'townId');
      await requireTown(client, townId);
      if (input.facilityId) {
        const { rows } = await client.query(
          'SELECT id FROM le_facilities WHERE id = $1 AND town_id = $2',
          [requireUuid(input.facilityId, 'facilityId'), townId],
        );
        if (!rows[0]) fail('not_found', 404, 'Facility not found in this town');
        facilityId = rows[0].id;
      }
    } else {
      facilityId = requireUuid(input.facilityId, 'facilityId');
      await assertOperatorOwnsFacility(client, actor.id, facilityId);
      const { rows } = await client.query(
        `SELECT f.town_id FROM le_facilities f
           JOIN le_operators o ON o.id = f.operator_id
          WHERE f.id = $1 AND o.credential_status = 'verified'
            AND (o.credential_expires_at IS NULL OR o.credential_expires_at > NOW())`,
        [facilityId],
      );
      if (!rows[0]) fail('forbidden', 403, 'A verified operator credential is required to publish market prices');
      townId = rows[0].town_id;
    }
    const priceMinor = optionalMinor(input.priceMinor, 'priceMinor');
    if (priceMinor === null) fail('validation_error', 400, 'priceMinor is required');
    const effectiveFrom = optionalDateTime(input.effectiveFrom, 'effectiveFrom') || new Date();
    const effectiveTo = optionalDateTime(input.effectiveTo, 'effectiveTo');
    requireWindow(effectiveFrom, effectiveTo);
    const { rows } = await client.query(
      `INSERT INTO le_market_prices
         (town_id, facility_id, item_code, name, unit_kind, price_minor,
          currency_code, status, effective_from, effective_to, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
      [townId, facilityId, requireText(input.itemCode, 'itemCode', 80),
        requireText(input.name, 'name'), cleanText(input.unitKind, 40) || 'item',
        priceMinor, requireCurrency(input.currencyCode),
        requireEnum(input.status || 'draft', ['draft', 'active', 'paused', 'archived'], 'status'),
        effectiveFrom, effectiveTo, actor.id],
    );
    await audit(client, {
      actorUserId: actor.id, entityKind: 'market_price',
      entityId: rows[0].id, action: 'created',
      amountMinor: priceMinor, currencyCode: rows[0].currency_code,
    });
    return rows[0];
  }, db);
}

async function listMarketPrices({ townId = null } = {}, db = pool) {
  const params = [];
  const where = [
    "p.status = 'active'",
    "t.status IN ('active', 'emergency')",
    'p.effective_from <= NOW()',
    '(p.effective_to IS NULL OR p.effective_to > NOW())',
    `(p.facility_id IS NULL OR (f.status IN ('open', 'emergency')
      AND o.status = 'active' AND o.credential_status = 'verified'
      AND (o.credential_expires_at IS NULL OR o.credential_expires_at > NOW())))`,
  ];
  if (townId) { params.push(requireUuid(townId, 'townId')); where.push(`p.town_id = $${params.length}`); }
  const { rows } = await db.query(
    `SELECT p.id, p.town_id, p.facility_id, p.item_code, p.name, p.unit_kind,
            p.price_minor, p.currency_code, p.effective_from,
            t.name AS town_name, f.name AS facility_name
       FROM le_market_prices p
       JOIN le_towns t ON t.id = p.town_id
       LEFT JOIN le_facilities f ON f.id = p.facility_id
       LEFT JOIN le_operators o ON o.id = f.operator_id
      WHERE ${where.join(' AND ')}
      ORDER BY t.name, p.name LIMIT 200`,
    params,
  );
  return rows.map((r) => ({
    id: r.id, townId: r.town_id, townName: r.town_name,
    facilityId: r.facility_id, facilityName: r.facility_name,
    itemCode: r.item_code, name: r.name, unitKind: r.unit_kind,
    priceMinor: Number(r.price_minor), currencyCode: r.currency_code,
    effectiveFrom: r.effective_from,
  }));
}

// ── P3: elder/disability care plans + funeral savings (D-2520) ─────────
// Care plans compose offering + consent; the resident proposes with
// encrypted accessibility/care needs, the facility operator activates,
// and only activation of a priced plan creates its charge. Funeral
// savings compose offering + charge: contributions are due charges the
// operator cash-attests (the only way the balance grows), applied to a
// funeral/cemetery charge as a snapshot in insertCharge. No withdrawal
// rail and no ledger auto-correct exist in P3; a closed plan with a
// balance is an operator/admin settlement conversation, never silent.
async function createCarePlan(user, input = {}, db = pool) {
  const key = idempotencyKey(input.idempotencyKey);
  return withTx(async (client) => {
    if (key) {
      const { rows } = await client.query(
        'SELECT * FROM le_care_plans WHERE user_id = $1 AND idempotency_key = $2',
        [user.id, key],
      );
      if (rows[0]) return { carePlan: rows[0], replayed: true };
    }
    const offering = await getOrderableOffering(client, input.offeringId);
    if (offering.offering_kind !== 'elder_care_plan') {
      fail('validation_error', 400, 'This service does not open care plans');
    }
    // Safeguarding: elder/disability care always requires consent, even
    // when the offering row forgot to flag it.
    if (input.consent !== true) fail('consent_required', 400, 'Consent is required for a care plan');
    const { rows: consents } = await client.query(
      `INSERT INTO le_consent_records
         (user_id, offering_id, consent_kind, consent_version_code, detail_ciphertext)
       VALUES ($1, $2, 'elder_care', $3, $4) RETURNING id`,
      [user.id, offering.offering_id,
        cleanText(input.consentVersion, 40) || 'v1',
        encryptDetail('le_consent_records', 'detail_ciphertext', user.id, input.consentDetail)],
    );
    const { rows } = await client.query(
      `INSERT INTO le_care_plans
         (user_id, offering_id, facility_id, consent_id, needs_ciphertext,
          review_on, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [user.id, offering.offering_id, offering.facility_id, consents[0].id,
        encryptDetail('le_care_plans', 'needs_ciphertext', user.id, input.needs),
        optionalDate(input.reviewOn, 'reviewOn'), key],
    );
    await audit(client, {
      actorUserId: user.id, entityKind: 'care_plan',
      entityId: rows[0].id, action: 'proposed',
    });
    return { carePlan: rows[0], replayed: false };
  }, db);
}

const CARE_PLAN_OPERATOR_TRANSITIONS = Object.freeze({
  pending: ['active', 'closed'],
  active: ['paused', 'closed'],
  paused: ['active', 'closed'],
  closed: [],
  cancelled: [],
});

async function transitionCarePlanOperator(actor, carePlanId, status, db = pool) {
  requireEnum(status, ['active', 'paused', 'closed'], 'status');
  return withTx(async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM le_care_plans WHERE id = $1 FOR UPDATE',
      [requireUuid(carePlanId, 'carePlanId')],
    );
    if (!rows[0]) fail('not_found', 404, 'Care plan not found');
    await assertOperatorOwnsFacility(client, actor.id, rows[0].facility_id);
    const plan = rows[0];
    if (!CARE_PLAN_OPERATOR_TRANSITIONS[plan.status]?.includes(status)) {
      fail('care_plan_state', 409, 'That care plan change is not allowed from its current state');
    }
    let charge = null;
    if (status === 'active' && plan.status === 'pending' && !plan.charge_id) {
      const { rows: offerings } = await client.query(
        `${DIRECTORY_SELECT} WHERE s.id = $1`, [plan.offering_id],
      );
      if (offerings[0] && offerings[0].price_minor !== null) {
        charge = await insertCharge(client, {
          userId: plan.user_id, offering: offerings[0],
          kind: 'elder_care_fee',
          amountMinor: Number(offerings[0].price_minor),
          currencyCode: offerings[0].currency_code,
          idempotencyKey: `careplan:${plan.id}`,
        });
      }
    }
    const { rows: updated } = await client.query(
      `UPDATE le_care_plans
          SET status = $2, charge_id = COALESCE($3, charge_id), updated_at = NOW()
        WHERE id = $1 RETURNING *`,
      [plan.id, status, charge?.id || null],
    );
    await audit(client, {
      actorUserId: actor.id, entityKind: 'care_plan',
      entityId: plan.id, action: `status_${status}`,
      amountMinor: charge ? Number(charge.due_minor) : null,
      currencyCode: charge?.currency_code || null,
    });
    return { carePlan: updated[0], charge };
  }, db);
}

async function cancelCarePlan(user, carePlanId, db = pool) {
  return withTx(async (client) => {
    const { rows } = await client.query(
      `UPDATE le_care_plans SET status = 'cancelled', updated_at = NOW()
        WHERE id = $1 AND user_id = $2 AND status IN ('pending', 'paused')
        RETURNING *`,
      [requireUuid(carePlanId, 'carePlanId'), user.id],
    );
    if (!rows[0]) fail('not_found', 404, 'Care plan not found or already active');
    await audit(client, {
      actorUserId: user.id, entityKind: 'care_plan',
      entityId: rows[0].id, action: 'cancelled',
    });
    return rows[0];
  }, db);
}

async function createSavingsPlan(user, input = {}, db = pool) {
  const key = idempotencyKey(input.idempotencyKey);
  return withTx(async (client) => {
    if (key) {
      const { rows } = await client.query(
        'SELECT * FROM le_savings_plans WHERE user_id = $1 AND idempotency_key = $2',
        [user.id, key],
      );
      if (rows[0]) return { savingsPlan: rows[0], replayed: true };
    }
    const offering = await getOrderableOffering(client, input.offeringId);
    if (offering.offering_kind !== 'funeral_savings') {
      fail('validation_error', 400, 'This service does not open funeral savings');
    }
    const targetMinor = optionalMinor(input.targetMinor, 'targetMinor');
    if (targetMinor === null || targetMinor === 0) {
      fail('validation_error', 400, 'targetMinor must be a positive integer minor amount');
    }
    const currencyCode = requireCurrency(input.currencyCode || offering.currency_code
      || offering.town_currency_code);
    const { rows } = await client.query(
      `INSERT INTO le_savings_plans
         (user_id, offering_id, facility_id, target_minor, currency_code,
          idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [user.id, offering.offering_id, offering.facility_id, targetMinor,
        currencyCode, key],
    );
    await audit(client, {
      actorUserId: user.id, entityKind: 'savings_plan',
      entityId: rows[0].id, action: 'opened',
      amountMinor: targetMinor, currencyCode,
    });
    return { savingsPlan: rows[0], replayed: false };
  }, db);
}

async function contributeSavings(user, savingsPlanId, input = {}, db = pool) {
  const key = idempotencyKey(input.idempotencyKey);
  return withTx(async (client) => {
    if (key) {
      const { rows } = await client.query(
        'SELECT * FROM le_charges WHERE user_id = $1 AND idempotency_key = $2',
        [user.id, `savings:${key}`],
      );
      if (rows[0]) return { charge: rows[0], replayed: true };
    }
    const { rows: plans } = await client.query(
      `SELECT * FROM le_savings_plans
        WHERE id = $1 AND user_id = $2 AND status = 'active' FOR UPDATE`,
      [requireUuid(savingsPlanId, 'savingsPlanId'), user.id],
    );
    if (!plans[0]) fail('not_found', 404, 'Active savings plan not found');
    const plan = plans[0];
    const amountMinor = optionalMinor(input.amountMinor, 'amountMinor');
    if (amountMinor === null || amountMinor === 0) {
      fail('validation_error', 400, 'amountMinor must be a positive integer minor amount');
    }
    // Remaining room counts due contributions too, so two pending
    // contributions cannot together promise past the target.
    const { rows: due } = await client.query(
      `SELECT COALESCE(SUM(due_minor), 0)::bigint AS due_minor
         FROM le_charges
        WHERE savings_plan_id = $1
          AND kind = 'funeral_savings_contribution' AND status = 'due'`,
      [plan.id],
    );
    const room = Number(plan.target_minor) - Number(plan.saved_minor)
      - Number(due[0].due_minor);
    if (amountMinor > room) {
      fail('savings_target_exceeded', 409, 'That contribution would pass the savings target');
    }
    // Orderable-only: contributions stop when the facility/operator is no
    // longer completable, instead of taking money into a closed plan.
    const offering = await getOrderableOffering(client, plan.offering_id);
    const charge = await insertCharge(client, {
      userId: user.id, offering,
      kind: 'funeral_savings_contribution',
      amountMinor, currencyCode: plan.currency_code,
      savingsPlanId: plan.id,
      idempotencyKey: key ? `savings:${key}` : null,
    });
    await audit(client, {
      actorUserId: user.id, entityKind: 'savings_plan',
      entityId: plan.id, action: 'contribution_due',
      amountMinor, currencyCode: plan.currency_code,
    });
    return { charge, replayed: false };
  }, db);
}

/** Resident cancels a still-due charge; savings snapshot returns (above). */
async function cancelDueCharge(user, chargeId, db = pool) {
  return withTx(async (client) => {
    const { rows } = await client.query(
      `UPDATE le_charges SET status = 'cancelled', updated_at = NOW()
        WHERE id = $1 AND user_id = $2 AND status = 'due' RETURNING *`,
      [requireUuid(chargeId, 'chargeId'), user.id],
    );
    if (!rows[0]) fail('not_found', 404, 'Due charge not found');
    const charge = rows[0];
    if (charge.kind !== 'funeral_savings_contribution'
      && charge.savings_plan_id && Number(charge.savings_minor) > 0) {
      await client.query(
        `UPDATE le_savings_plans
            SET saved_minor = saved_minor + $2, updated_at = NOW()
          WHERE id = $1`,
        [charge.savings_plan_id, Number(charge.savings_minor)],
      );
    }
    await audit(client, {
      actorUserId: user.id, entityKind: 'charge',
      entityId: charge.id, action: 'cancelled_by_resident',
    });
    return charge;
  }, db);
}

// ── P3: partner portal (D-2521) ────────────────────────────────────────
// A partner (municipal/NGO) works only inside an admin-granted town +
// scope, until expiry or revocation. Data minimization is structural:
// reports are aggregate counts, the permit queue carries no resident
// narrative, and no partner read returns another resident's charges,
// care needs or check-in detail. Every partner action is audited.
async function requirePartnerGrant(client, userId, townId, scope) {
  const { rows } = await client.query(
    `SELECT g.*, t.name AS town_name, o.name AS operator_name
       FROM le_partner_grants g
       JOIN le_towns t ON t.id = g.town_id
       LEFT JOIN le_operators o ON o.id = g.operator_id
      WHERE g.user_id = $1 AND g.town_id = $2 AND g.scope = $3
        AND g.status = 'active'
        AND (g.expires_at IS NULL OR g.expires_at > NOW())`,
    [userId, requireUuid(townId, 'townId'), requireEnum(scope, PARTNER_SCOPES, 'scope')],
  );
  if (!rows[0]) fail('forbidden', 403, 'No active partner grant for this town and scope');
  return rows[0];
}

async function listPartnerGrants(user, db = pool) {
  const { rows } = await db.query(
    `SELECT g.id, g.town_id, g.operator_id, g.scope, g.status, g.expires_at,
            t.name AS town_name, t.country_code, o.name AS operator_name
       FROM le_partner_grants g
       JOIN le_towns t ON t.id = g.town_id
       LEFT JOIN le_operators o ON o.id = g.operator_id
      WHERE g.user_id = $1 AND g.status = 'active'
        AND (g.expires_at IS NULL OR g.expires_at > NOW())
      ORDER BY t.name, g.scope`,
    [user.id],
  );
  return rows.map((r) => ({
    id: r.id, townId: r.town_id, townName: r.town_name,
    countryCode: r.country_code, operatorId: r.operator_id,
    operatorName: r.operator_name, scope: r.scope, status: r.status,
    expiresAt: r.expires_at,
  }));
}

async function partnerTownAggregates(client, townId) {
  // Sequential: one pg client cannot run concurrent queries.
  const facilities = await client.query(
      `SELECT status, COUNT(*)::int AS n FROM le_facilities
        WHERE town_id = $1 GROUP BY status`, [townId]);
  const tickets = await client.query(
      `SELECT tk.kind, tk.status, COUNT(*)::int AS n
         FROM le_tickets tk JOIN le_facilities f ON f.id = tk.facility_id
        WHERE f.town_id = $1 GROUP BY tk.kind, tk.status`, [townId]);
  const appointments = await client.query(
      `SELECT s.kind, a.status, COUNT(*)::int AS n
         FROM le_appointments a
         JOIN le_facilities f ON f.id = a.facility_id
         JOIN le_service_offerings s ON s.id = a.offering_id
        WHERE f.town_id = $1 GROUP BY s.kind, a.status`, [townId]);
  const charges = await client.query(
      `SELECT c.status, c.currency_code, COUNT(*)::int AS n,
              COALESCE(SUM(c.due_minor), 0)::bigint AS due_minor,
              COALESCE(SUM(c.subsidy_minor), 0)::bigint AS subsidy_minor
         FROM le_charges c JOIN le_facilities f ON f.id = c.facility_id
        WHERE f.town_id = $1 GROUP BY c.status, c.currency_code`, [townId]);
  const alerts = await client.query(
      `SELECT status, severity, COUNT(*)::int AS n
         FROM le_emergency_alerts WHERE town_id = $1
        GROUP BY status, severity`, [townId]);
  const acks = await client.query(
      `SELECT COUNT(*)::int AS n FROM le_alert_acks ack
         JOIN le_emergency_alerts a ON a.id = ack.alert_id
        WHERE a.town_id = $1`, [townId]);
  const checkins = await client.query(
      `SELECT status, COUNT(*)::int AS n FROM le_safety_checkins
        WHERE town_id = $1 GROUP BY status`, [townId]);
  const milestones = await client.query(
      `SELECT m.status, COUNT(*)::int AS n
         FROM le_contract_milestones m
         JOIN le_facilities f ON f.id = m.facility_id
        WHERE f.town_id = $1 GROUP BY m.status`, [townId]);
  const carePlans = await client.query(
      `SELECT cp.status, COUNT(*)::int AS n
         FROM le_care_plans cp
         JOIN le_facilities f ON f.id = cp.facility_id
        WHERE f.town_id = $1 GROUP BY cp.status`, [townId]);
  return {
    facilities: facilities.rows,
    tickets: tickets.rows,
    appointments: appointments.rows,
    charges: charges.rows.map((r) => ({
      ...r, due_minor: Number(r.due_minor), subsidy_minor: Number(r.subsidy_minor),
    })),
    alerts: alerts.rows,
    alertAcks: acks.rows[0].n,
    safetyCheckins: checkins.rows,
    milestones: milestones.rows,
    carePlans: carePlans.rows,
  };
}

async function partnerOverview(user, townId, db = pool) {
  return withTx(async (client) => {
    const grants = await listPartnerGrants(user, client);
    const townGrants = grants.filter((g) => g.townId === townId);
    if (!townGrants.length) fail('forbidden', 403, 'No active partner grant for this town');
    const scopes = townGrants.map((g) => g.scope);
    const result = {
      townId, townName: townGrants[0].townName,
      operatorName: townGrants.find((g) => g.operatorName)?.operatorName || null,
      scopes, aggregates: null, permits: [], subsidies: [],
    };
    if (scopes.includes('reports_read') || scopes.includes('records_read')) {
      result.aggregates = await partnerTownAggregates(client, townId);
    }
    if (scopes.includes('permits_review')) {
      const { rows } = await client.query(
        `SELECT a.id, a.status, a.created_at, s.name AS offering_name,
                f.name AS facility_name, o.name AS operator_name
           FROM le_appointments a
           JOIN le_service_offerings s ON s.id = a.offering_id
           JOIN le_facilities f ON f.id = a.facility_id
           JOIN le_operators o ON o.id = f.operator_id
           LEFT JOIN le_partner_reviews r ON r.appointment_id = a.id
          WHERE f.town_id = $1 AND s.kind = 'permit_application'
            AND a.status = 'booked' AND r.id IS NULL
          ORDER BY a.created_at LIMIT 100`,
        [townId],
      );
      result.permits = rows.map((r) => ({
        id: r.id, status: r.status, createdAt: r.created_at,
        offeringName: r.offering_name, facilityName: r.facility_name,
        operatorName: r.operator_name,
      }));
    }
    if (scopes.includes('subsidies_manage') || scopes.includes('records_read')) {
      const { rows } = await client.query(
        `SELECT id, name, funder_kind, percent_bps, cap_minor, currency_code,
                status, starts_at, ends_at
           FROM le_subsidies WHERE town_id = $1
          ORDER BY created_at DESC LIMIT 100`,
        [townId],
      );
      result.subsidies = rows.map((r) => ({
        id: r.id, name: r.name, funderKind: r.funder_kind,
        percentBps: r.percent_bps,
        capMinor: r.cap_minor === null ? null : Number(r.cap_minor),
        currencyCode: r.currency_code, status: r.status,
        startsAt: r.starts_at, endsAt: r.ends_at,
      }));
    }
    await audit(client, {
      actorUserId: user.id, entityKind: 'partner_town',
      entityId: townId, action: 'overview_read',
    });
    return result;
  }, db);
}

async function partnerReviewPermit(user, appointmentId, input = {}, db = pool) {
  const decision = requireEnum(input.decision, ['approved', 'rejected'], 'decision');
  return withTx(async (client) => {
    const { rows } = await client.query(
      `SELECT a.*, f.town_id, s.kind AS offering_kind
         FROM le_appointments a
         JOIN le_facilities f ON f.id = a.facility_id
         JOIN le_service_offerings s ON s.id = a.offering_id
        WHERE a.id = $1 FOR UPDATE OF a`,
      [requireUuid(appointmentId, 'appointmentId')],
    );
    if (!rows[0] || rows[0].offering_kind !== 'permit_application') {
      fail('not_found', 404, 'Permit application not found');
    }
    const appointment = rows[0];
    const grant = await requirePartnerGrant(
      client, user.id, appointment.town_id, 'permits_review',
    );
    if (appointment.status !== 'booked') {
      fail('permit_state', 409, 'That permit application is already decided or closed');
    }
    const { rows: charges } = await client.query(
      'SELECT * FROM le_charges WHERE appointment_id = $1 FOR UPDATE',
      [appointment.id],
    );
    if (decision === 'rejected' && charges.some((c) => c.status === 'paid')) {
      // Money already attested cannot be silently unwound by a partner;
      // an admin owns the refund conversation.
      fail('permit_paid', 409, 'A paid permit fee needs an admin before rejection');
    }
    const { rows: reviews } = await client.query(
      `INSERT INTO le_partner_reviews
         (appointment_id, grant_id, partner_user_id, decision, detail_ciphertext)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [appointment.id, grant.id, user.id, decision,
        encryptDetail('le_partner_reviews', 'detail_ciphertext', user.id, input.detail)],
    );
    await client.query(
      'UPDATE le_appointments SET status = $2, updated_at = NOW() WHERE id = $1',
      [appointment.id, decision === 'approved' ? 'completed' : 'cancelled'],
    );
    if (decision === 'rejected') {
      if (appointment.slot_id) {
        await client.query(
          `UPDATE le_capacity_slots
              SET booked_count = GREATEST(booked_count - 1, 0), updated_at = NOW()
            WHERE id = $1`,
          [appointment.slot_id],
        );
      }
      await client.query(
        `UPDATE le_charges SET status = 'cancelled', updated_at = NOW()
          WHERE appointment_id = $1 AND status = 'due'`,
        [appointment.id],
      );
    }
    await audit(client, {
      actorUserId: user.id, entityKind: 'partner_review',
      entityId: reviews[0].id, action: `permit_${decision}`,
    });
    return { review: reviews[0], decision };
  }, db);
}

async function partnerCreateSubsidy(user, input = {}, db = pool) {
  return withTx(async (client) => {
    const townId = requireUuid(input.townId, 'townId');
    const grant = await requirePartnerGrant(client, user.id, townId, 'subsidies_manage');
    const percentBps = Number(input.percentBps);
    if (!Number.isSafeInteger(percentBps) || percentBps < 0 || percentBps > 10000) {
      fail('validation_error', 400, 'percentBps must be between 0 and 10000');
    }
    const startsAt = optionalDateTime(input.startsAt, 'startsAt');
    const endsAt = optionalDateTime(input.endsAt, 'endsAt');
    requireWindow(startsAt, endsAt);
    const { rows } = await client.query(
      `INSERT INTO le_subsidies
         (town_id, name, funder_kind, percent_bps, cap_minor, currency_code,
          status, starts_at, ends_at, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [townId, requireText(input.name, 'name'),
        requireEnum(input.funderKind || 'ngo', ['municipal', 'ngo'], 'funderKind'),
        percentBps, optionalMinor(input.capMinor, 'capMinor'),
        requireCurrency(input.currencyCode),
        requireEnum(input.status || 'draft', ['draft', 'active', 'paused'], 'status'),
        startsAt, endsAt, user.id],
    );
    await audit(client, {
      actorUserId: user.id, entityKind: 'partner_grant',
      entityId: grant.id, action: 'subsidy_created',
    });
    return rows[0];
  }, db);
}

// ── P3: disaster depth + offline sync (D-2522) ─────────────────────────
// Alert acknowledgement and safety check-in are resident signals;
// operators/partners read aggregates only. The offline queue syncs
// ticket/appointment/alert-ack intents through the same primitives with
// a deterministic idempotency key, and the stored submission outcome
// makes a double sync replay instead of double-booking. Nothing here
// fakes success: a rejected item stays rejected with its error code.
async function ackAlert(user, alertId, db = pool) {
  return withTx(async (client) => {
    const { rows: alerts } = await client.query(
      `SELECT a.id FROM le_emergency_alerts a
         JOIN le_towns t ON t.id = a.town_id
        WHERE a.id = $1 AND a.status = 'active'
          AND t.status IN ('active', 'emergency')
          AND (a.starts_at IS NULL OR a.starts_at <= NOW())
          AND (a.ends_at IS NULL OR a.ends_at > NOW())`,
      [requireUuid(alertId, 'alertId')],
    );
    if (!alerts[0]) fail('not_found', 404, 'Active alert not found');
    const { rows } = await client.query(
      `INSERT INTO le_alert_acks (user_id, alert_id) VALUES ($1, $2)
       ON CONFLICT (user_id, alert_id) DO NOTHING RETURNING *`,
      [user.id, alerts[0].id],
    );
    return { ack: rows[0] || null, replayed: !rows[0] };
  }, db);
}

async function safetyCheckin(user, input = {}, db = pool) {
  const key = idempotencyKey(input.idempotencyKey);
  return withTx(async (client) => {
    if (key) {
      const { rows } = await client.query(
        'SELECT * FROM le_safety_checkins WHERE user_id = $1 AND idempotency_key = $2',
        [user.id, key],
      );
      if (rows[0]) return { checkin: rows[0], replayed: true };
    }
    const townId = requireUuid(input.townId, 'townId');
    const { rows: towns } = await client.query(
      `SELECT id FROM le_towns
        WHERE id = $1 AND status IN ('active', 'emergency')`,
      [townId],
    );
    if (!towns[0]) fail('not_orderable', 404, 'This town is not available right now');
    let alertId = null;
    if (input.alertId) {
      const { rows: alerts } = await client.query(
        `SELECT id FROM le_emergency_alerts
          WHERE id = $1 AND town_id = $2 AND status = 'active'`,
        [requireUuid(input.alertId, 'alertId'), townId],
      );
      if (!alerts[0]) fail('not_found', 404, 'Active alert not found in this town');
      alertId = alerts[0].id;
    }
    const { rows } = await client.query(
      `INSERT INTO le_safety_checkins
         (user_id, town_id, alert_id, status, detail_ciphertext, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [user.id, townId, alertId,
        requireEnum(input.status, ['safe', 'needs_help'], 'status'),
        encryptDetail('le_safety_checkins', 'detail_ciphertext', user.id, input.detail),
        key],
    );
    await audit(client, {
      actorUserId: user.id, entityKind: 'safety_checkin',
      entityId: rows[0].id, action: `checkin_${rows[0].status}`,
    });
    return { checkin: rows[0], replayed: false };
  }, db);
}

async function syncOffline(user, input = {}, db = pool) {
  const items = Array.isArray(input.items) ? input.items : null;
  if (!items || items.length === 0 || items.length > 20) {
    fail('validation_error', 400, 'items must contain between 1 and 20 queued submissions');
  }
  const results = [];
  for (const item of items) {
    const clientSubmissionId = cleanText(item?.clientSubmissionId, 120);
    const kind = item?.kind;
    if (!clientSubmissionId || !OFFLINE_KINDS.includes(kind)) {
      results.push({
        clientSubmissionId: clientSubmissionId || null, kind: kind || null,
        status: 'rejected', errorCode: 'validation_error', replayed: false,
      });
      continue;
    }
    const { rows: existing } = await db.query(
      `SELECT * FROM le_offline_submissions
        WHERE user_id = $1 AND client_submission_id = $2`,
      [user.id, clientSubmissionId],
    );
    if (existing[0]) {
      results.push({
        clientSubmissionId, kind: existing[0].kind,
        status: existing[0].status, entityId: existing[0].entity_id,
        errorCode: existing[0].error_code, replayed: true,
      });
      continue;
    }
    let outcome;
    try {
      const payload = (item.payload && typeof item.payload === 'object')
        ? item.payload : {};
      const idempotencyKey = `offline:${clientSubmissionId}`;
      let entityId = null;
      if (kind === 'ticket') {
        const result = await createTicket(user, { ...payload, idempotencyKey }, db);
        entityId = result.ticket.id;
      } else if (kind === 'appointment') {
        const result = await bookAppointment(user, { ...payload, idempotencyKey }, db);
        entityId = result.appointment.id;
      } else {
        await ackAlert(user, payload.alertId, db);
        entityId = requireUuid(payload.alertId, 'alertId');
      }
      outcome = { status: 'accepted', entityId, errorCode: null };
    } catch (err) {
      if (!(err instanceof LocalEconomyError)) throw err;
      outcome = { status: 'rejected', entityId: null, errorCode: err.code };
    }
    const { rows: stored } = await db.query(
      `INSERT INTO le_offline_submissions
         (user_id, client_submission_id, kind, status, entity_id, error_code)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, client_submission_id) DO NOTHING
       RETURNING *`,
      [user.id, clientSubmissionId, kind, outcome.status,
        outcome.entityId, outcome.errorCode],
    );
    if (stored[0]) {
      results.push({ clientSubmissionId, kind, ...outcome, replayed: false });
    } else {
      const { rows: raced } = await db.query(
        `SELECT * FROM le_offline_submissions
          WHERE user_id = $1 AND client_submission_id = $2`,
        [user.id, clientSubmissionId],
      );
      results.push({
        clientSubmissionId, kind: raced[0].kind, status: raced[0].status,
        entityId: raced[0].entity_id, errorCode: raced[0].error_code,
        replayed: true,
      });
    }
  }
  return { results };
}

/** One data-light snapshot for offline/disaster clients (D-2522). */
async function offlineSnapshot({ townId = null } = {}, db = pool) {
  const [towns, directory, alerts, marketPrices] = await Promise.all([
    listTowns(db),
    listDirectory({ townId }, db),
    listAlerts({ townId }, db),
    listMarketPrices({ townId }, db),
  ]);
  return {
    generatedAt: new Date().toISOString(),
    towns, directory, alerts, marketPrices,
  };
}

module.exports = {
  OPERATOR_KINDS,
  FACILITY_KINDS,
  OFFERING_KINDS,
  UTILITY_KINDS,
  TICKET_KINDS,
  STOCK_OFFERING_KINDS,
  MILESTONE_OFFERING_KINDS,
  TICKET_OFFERING_KINDS,
  PLAN_OFFERING_KINDS,
  PARTNER_SCOPES,
  OFFLINE_KINDS,
  CARE_PLAN_OPERATOR_TRANSITIONS,
  ALERT_KINDS,
  ALERT_SEVERITIES,
  DOMAIN_BY_OFFERING,
  MILESTONE_OPERATOR_TRANSITIONS,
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
  quantityMinor,
  requireQuantity,
  optionalDate,
  optionalDateTime,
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
  createMilestone,
  transitionMilestoneOperator,
  confirmMilestone,
  cancelMilestone,
  createAlert,
  listAlerts,
  resolveAlert,
  createMarketPrice,
  listMarketPrices,
  createCarePlan,
  transitionCarePlanOperator,
  cancelCarePlan,
  createSavingsPlan,
  contributeSavings,
  cancelDueCharge,
  requirePartnerGrant,
  listPartnerGrants,
  partnerOverview,
  partnerReviewPermit,
  partnerCreateSubsidy,
  ackAlert,
  safetyCheckin,
  syncOffline,
  offlineSnapshot,
  assertOperatorOwnsFacility,
};
