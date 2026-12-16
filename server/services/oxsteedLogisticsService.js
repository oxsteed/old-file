'use strict';
/**
 * OxSteed Logistics parcel network (approved spec 2026-12-15,
 * section 17; build decisions D-2274 onward in
 * persona-roadmap-decisions.md).
 *
 * Station plus person is the address. Drivers never carry cash:
 * payment is Credit escrow held at creation, Credit debited from the
 * recipient at proof of delivery, or a prepaid partner leg with a
 * named partner reference. Any cash mode is refused outright.
 * Escrow releases only on proof of delivery (single-use pickup code
 * presented to the destination station agent or the assigned
 * driver). Every handoff writes a chain-of-custody event; a shipment
 * always has a named custodian state. Money fails closed: wallet
 * legs post through the Credit journal in the same transaction as
 * the state change, and a replayed journal leg aborts.
 */
const crypto = require('crypto');
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const cashback = require('./creditCashbackService');
const { minorUnitsPerMajor } = require('../utils/currencyPrecision');

const DEFAULTS = Object.freeze({
  enabled: true,
  station_parcels_enabled: true,
  last_mile_enabled: true,
  diaspora_enabled: true,
  merchant_enabled: true,
  base_minor_usd: 300,
  per_km_minor_usd: 12,
  per_kg_minor_usd: 150,
  urgent_multiplier_bps: 15000,
  handling_fee_minor_usd: 75,
  insurance_rate_bps: 300,
  insurance_pool_cap_minor_usd: 10000000,
  driver_share_bps: 7000,
  storage_free_days: 7,
  storage_fee_per_day_minor_usd: 50,
  storage_hold_days: 30,
  cold_chain_max_hours: 12,
  no_bond_declared_cap_minor_usd: 20000,
  prohibited_categories: ['weapons', 'explosives', 'illegal_drugs',
    'live_animals', 'hazardous_chemicals', 'counterfeit_goods'],
});
const SERVICE_TYPES = ['station_station', 'last_mile', 'diaspora_barrel',
  'merchant', 'document', 'cold_chain'];
const PAYMENT_MODES = ['credit_escrow', 'recipient_credit', 'prepaid_partner'];
// Custody state machine. delivered/cancelled/returned are terminal
// for the happy path; exception can re-enter at the stage it left.
const TRANSITIONS = Object.freeze({
  created: ['dropped_off', 'cancelled', 'exception'],
  dropped_off: ['in_transit', 'exception', 'returned'],
  in_transit: ['at_dest_station', 'out_for_delivery', 'exception', 'returned'],
  at_dest_station: ['out_for_delivery', 'delivered', 'exception', 'returned'],
  out_for_delivery: ['delivered', 'at_dest_station', 'exception', 'returned'],
  exception: ['dropped_off', 'in_transit', 'at_dest_station', 'out_for_delivery', 'returned', 'cancelled'],
  delivered: [],
  returned: [],
  cancelled: [],
});

function fail(message, code, status = 400) {
  throw new AppError(message, status, code);
}
function isUuid(v) {
  return typeof v === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}
function haversineKm(a, b) {
  if (!a || !b || a.latitude == null || b.latitude == null
    || a.longitude == null || b.longitude == null) return null;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}
// Config money values are USD minor units; scale by currency exponent
// so HTG/USD and zero/three-decimal currencies stay exponent-correct.
// No FX conversion is invented here: admin-posted FX (Credit spec)
// prices cross-currency quotes; same-currency quotes use these bands.
function scaleMinor(usdMinor, currency) {
  return Math.round(usdMinor * (minorUnitsPerMajor(currency) / 100));
}

function computeQuote(cfg, {
  distanceKm = null, weightGrams, urgency = 'standard',
  declaredValueMinor = 0, currency = 'USD', serviceType = 'station_station',
  insurance = true,
}) {
  if (!Number.isSafeInteger(weightGrams) || weightGrams <= 0 || weightGrams > 500000) {
    fail('Weight must be between 1 gram and 500 kg', 'parcel_weight_invalid');
  }
  if (!SERVICE_TYPES.includes(serviceType)) fail('Unknown service type', 'parcel_service_invalid');
  if (!['standard', 'urgent'].includes(urgency)) fail('Unknown urgency', 'parcel_urgency_invalid');
  if (!Number.isSafeInteger(declaredValueMinor) || declaredValueMinor < 0) {
    fail('Declared value must be a non-negative integer', 'parcel_declared_invalid');
  }
  const cur = String(currency || 'USD').toUpperCase();
  if (!/^[A-Z]{3}$/.test(cur)) fail('Currency must be an ISO code', 'parcel_currency_invalid');
  const km = distanceKm == null ? 0 : Math.max(0, distanceKm);
  const base = scaleMinor(cfg.base_minor_usd, cur);
  const distance = Math.ceil(km) * scaleMinor(cfg.per_km_minor_usd, cur);
  const weight = Math.ceil(weightGrams / 1000) * scaleMinor(cfg.per_kg_minor_usd, cur);
  const transport = base + distance + weight;
  const urgencyFee = urgency === 'urgent'
    ? Math.round(transport * (cfg.urgent_multiplier_bps - 10000) / 10000) : 0;
  const handlingOrigin = scaleMinor(cfg.handling_fee_minor_usd, cur);
  const handlingDest = serviceType === 'last_mile' ? 0
    : scaleMinor(cfg.handling_fee_minor_usd, cur);
  const insuranceMinor = insurance && declaredValueMinor > 0
    ? Math.ceil(declaredValueMinor * cfg.insurance_rate_bps / 10000) : 0;
  const total = transport + urgencyFee + handlingOrigin + handlingDest + insuranceMinor;
  return {
    currency: cur, distanceKm: distanceKm == null ? null : Math.round(km * 10) / 10,
    distanceKnown: distanceKm != null,
    baseMinor: base, distanceMinor: distance, weightMinor: weight,
    urgencyMinor: urgencyFee, handlingOriginMinor: handlingOrigin,
    handlingDestMinor: handlingDest, insuranceMinor, totalMinor: total,
    storageFreeDays: cfg.storage_free_days,
    storageFeePerDayMinor: scaleMinor(cfg.storage_fee_per_day_minor_usd, cur),
    storageHoldDays: cfg.storage_hold_days,
    driverNeverCash: true,
  };
}

function storageFeeMinor(cfg, shipment, now = new Date()) {
  if (!shipment.arrived_dest_at || shipment.status === 'delivered') return 0;
  const arrived = new Date(shipment.arrived_dest_at).getTime();
  const days = Math.floor((now.getTime() - arrived) / 86400000);
  const billable = Math.max(0, days - cfg.storage_free_days);
  return billable * scaleMinor(cfg.storage_fee_per_day_minor_usd, shipment.currency);
}
function driverBondOk(cfg, profile, declaredValueMinor, currency) {
  const cap = scaleMinor(cfg.no_bond_declared_cap_minor_usd, currency);
  if (declaredValueMinor <= cap) return true;
  if (!profile || profile.bond_currency !== currency) return false;
  return Number(profile.bond_minor) >= declaredValueMinor - cap;
}
function pickupCodeHash(shipmentId, code) {
  return crypto.createHash('sha256').update(`${shipmentId}:${code}`).digest('hex');
}
function newTrackingCode() {
  return `OXL-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

async function getConfig(client = pool) {
  const { rows } = await client.query(
    'SELECT key, value FROM logistics_parcel_config').catch(() => ({ rows: [] }));
  const cfg = { ...DEFAULTS };
  for (const r of rows) cfg[r.key] = r.value;
  return cfg;
}
async function assertServiceEnabled(cfg, serviceType) {
  if (!cfg.enabled) fail('OxSteed Logistics is paused', 'parcel_disabled', 503);
  const gate = {
    station_station: 'station_parcels_enabled', document: 'station_parcels_enabled',
    cold_chain: 'station_parcels_enabled', last_mile: 'last_mile_enabled',
    diaspora_barrel: 'diaspora_enabled', merchant: 'merchant_enabled',
  }[serviceType];
  if (gate && !cfg[gate]) fail('This logistics service is paused', 'parcel_service_disabled', 503);
}
async function setConfig({ key, value, actorUserId }) {
  if (!(key in DEFAULTS)) fail('Unknown logistics config key', 'parcel_config_invalid');
  const expected = typeof DEFAULTS[key];
  if (Array.isArray(DEFAULTS[key])) {
    if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) {
      fail('Config value must be a list of strings', 'parcel_config_invalid');
    }
  } else if (typeof value !== expected
    || (expected === 'number' && (!Number.isSafeInteger(value) || value < 0))) {
    fail('Config value has the wrong type or range', 'parcel_config_invalid');
  }
  await pool.query(
    `INSERT INTO logistics_parcel_config (key, value, updated_by)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
       updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [key, JSON.stringify(value), actorUserId || null]);
  return getConfig();
}

async function stationRow(client, id) {
  if (!id) return null;
  if (!isUuid(id)) fail('Station id is invalid', 'parcel_station_invalid');
  const { rows } = await client.query(
    `SELECT id, owner_user_id, name, country_code, latitude, longitude, status
       FROM credit_stations WHERE id = $1`, [id]);
  if (!rows[0]) fail('Station not found', 'parcel_station_not_found', 404);
  return rows[0];
}
async function listStations({ countryCode = null } = {}) {
  const { rows } = await pool.query(
    `SELECT id, name, country_code, territory, latitude, longitude
       FROM credit_stations
      WHERE status = 'active' AND ($1::text IS NULL OR country_code = $1)
      ORDER BY name LIMIT 200`,
    [countryCode ? String(countryCode).toUpperCase() : null]);
  return { stations: rows };
}
async function quote(input) {
  const cfg = await getConfig();
  await assertServiceEnabled(cfg, input.serviceType || 'station_station');
  const origin = await stationRow(pool, input.originStationId || null);
  const dest = await stationRow(pool, input.destStationId || null);
  return computeQuote(cfg, {
    ...input, distanceKm: haversineKm(origin, dest),
  });
}

async function custody(client, shipmentId, eventType, actorUserId, actorRole, stationId, note) {
  await client.query(
    `INSERT INTO logistics_custody_events
       (shipment_id, event_type, actor_user_id, actor_role, station_id, note)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [shipmentId, eventType, actorUserId || null, actorRole, stationId || null, note || null]);
}
async function escrowEntry(client, shipment, kind, amountMinor, payeeUserId, keySuffix) {
  if (amountMinor <= 0) return;
  await client.query(
    `INSERT INTO logistics_escrow_entries
       (shipment_id, kind, amount_minor, currency, payee_user_id, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (idempotency_key) DO NOTHING`,
    [shipment.id, kind, amountMinor, shipment.currency, payeeUserId || null,
      `parcel:${shipment.id}:${keySuffix}`]);
}
async function move(client, shipment, { fromUserId = null, toUserId = null, amountMinor, key, reason }) {
  if (amountMinor <= 0) return;
  cashback.assertJournalPosted(await cashback.walletMove(client, {
    fromUserId, toUserId, amountMinor, currencyCode: shipment.currency,
    idempotencyKey: `parcel:${shipment.id}:${key}`,
    referenceType: 'logistics_shipment', referenceId: shipment.id, reason,
  }));
}

function presentShipment(row, cfg) {
  if (!row) return null;
  const { pickup_code_hash, ...rest } = row;
  return {
    ...rest,
    total_minor: Number(row.total_minor),
    declared_value_minor: Number(row.declared_value_minor),
    insurance_minor: Number(row.insurance_minor),
    storage_fee_due_minor: row.storage_fee_paid ? 0
      : storageFeeMinor(cfg, row),
    driver_never_cash: true,
  };
}

async function createShipment({ senderUserId, ...input }) {
  if (!senderUserId) fail('Sign in to send a parcel', 'parcel_auth_required', 401);
  const paymentMode = input.paymentMode || 'credit_escrow';
  if (paymentMode === 'cash' || input.cashOnDelivery) {
    fail('Drivers never carry cash. Pay in Credit or prepaid.', 'parcel_cash_refused');
  }
  if (!PAYMENT_MODES.includes(paymentMode)) fail('Unknown payment mode', 'parcel_payment_invalid');
  if (!input.idempotencyKey) fail('Idempotency key is required', 'parcel_idempotency_required');
  if (!input.recipientName || !String(input.recipientName).trim()) {
    fail('Recipient name is required', 'parcel_recipient_required');
  }
  if (paymentMode === 'recipient_credit' && !isUuid(input.recipientUserId || '')) {
    fail('Recipient-pays in Credit needs the recipient OxSteed account', 'parcel_recipient_account_required');
  }
  if (paymentMode === 'prepaid_partner' && !input.partnerReference) {
    fail('Prepaid partner shipments need a partner reference', 'parcel_partner_reference_required');
  }
  if (!input.prohibitedAttested) {
    fail('Attest the parcel holds no prohibited items', 'parcel_attestation_required');
  }
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    await assertServiceEnabled(cfg, input.serviceType || 'station_station');
    const category = String(input.contentsCategory || 'general').toLowerCase();
    if ((cfg.prohibited_categories || []).includes(category)) {
      fail('This contents category cannot ship', 'parcel_prohibited_category');
    }
    const existing = await client.query(
      `SELECT * FROM logistics_shipments
        WHERE sender_user_id = $1 AND idempotency_key = $2 FOR UPDATE`,
      [senderUserId, input.idempotencyKey]);
    if (existing.rows[0]) {
      return { shipment: presentShipment(existing.rows[0], cfg), replayed: true };
    }
    const origin = await stationRow(client, input.originStationId || null);
    const dest = await stationRow(client, input.destStationId || null);
    if (!origin && !dest) fail('Choose an origin or destination station', 'parcel_station_required');
    for (const st of [origin, dest]) {
      if (st && st.status !== 'active') fail('Station is not active', 'parcel_station_inactive', 409);
    }
    const q = computeQuote(cfg, {
      distanceKm: haversineKm(origin, dest),
      weightGrams: input.weightGrams, urgency: input.urgency,
      declaredValueMinor: input.declaredValueMinor || 0,
      currency: input.currency || 'USD',
      serviceType: input.serviceType || 'station_station',
      insurance: input.insurance !== false,
    });
    const pickupCode = String(crypto.randomInt(100000, 1000000));
    const id = crypto.randomUUID();
    const escrowState = paymentMode === 'credit_escrow' ? 'held'
      : paymentMode === 'recipient_credit' ? 'pending_recipient' : 'prepaid';
    const { rows } = await client.query(
      `INSERT INTO logistics_shipments
         (id, tracking_code, sender_user_id, recipient_user_id, recipient_name,
          recipient_phone, origin_station_id, dest_station_id, service_type,
          contents_category, weight_grams, declared_value_minor, currency,
          price_breakdown, total_minor, insurance_minor, payment_mode,
          partner_reference, escrow_state, pickup_code_hash,
          prohibited_attested, fragile, cold_chain, landmark_note, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
       RETURNING *`,
      [id, newTrackingCode(), senderUserId,
        isUuid(input.recipientUserId || '') ? input.recipientUserId : null,
        String(input.recipientName).trim(), input.recipientPhone || null,
        origin && origin.id, dest && dest.id,
        input.serviceType || 'station_station', category, input.weightGrams,
        input.declaredValueMinor || 0, q.currency, JSON.stringify(q),
        q.totalMinor, q.insuranceMinor, paymentMode,
        input.partnerReference || null, escrowState,
        pickupCodeHash(id, pickupCode), true, Boolean(input.fragile),
        Boolean(input.coldChain) || input.serviceType === 'cold_chain',
        input.landmarkNote || null, input.idempotencyKey]);
    const shipment = rows[0];
    if (paymentMode === 'credit_escrow') {
      await move(client, shipment, {
        fromUserId: senderUserId, amountMinor: q.totalMinor,
        key: 'hold', reason: 'Logistics parcel escrow hold',
      });
      await escrowEntry(client, shipment, 'hold', q.totalMinor, null, 'hold');
    }
    await custody(client, shipment.id, 'created', senderUserId, 'sender',
      origin && origin.id, null);
    // The pickup code is shown once, to the sender, to share with the
    // recipient. Only its hash is stored.
    return { shipment: presentShipment(shipment, cfg), pickupCode, quote: q };
  });
}

async function loadShipment(client, id, { forUpdate = false } = {}) {
  if (!isUuid(id || '')) fail('Shipment not found', 'parcel_not_found', 404);
  const { rows } = await client.query(
    `SELECT s.*,
            os.owner_user_id AS origin_owner_id, ds.owner_user_id AS dest_owner_id
       FROM logistics_shipments s
       LEFT JOIN credit_stations os ON os.id = s.origin_station_id
       LEFT JOIN credit_stations ds ON ds.id = s.dest_station_id
      WHERE s.id = $1 ${forUpdate ? 'FOR UPDATE OF s' : ''}`, [id]);
  if (!rows[0]) fail('Shipment not found', 'parcel_not_found', 404);
  return rows[0];
}
function partyRole(shipment, userId, isAdmin) {
  if (isAdmin) return 'admin';
  if (shipment.sender_user_id === userId) return 'sender';
  if (shipment.recipient_user_id === userId) return 'recipient';
  if (shipment.driver_user_id === userId) return 'driver';
  if (shipment.origin_owner_id === userId) return 'origin_station';
  if (shipment.dest_owner_id === userId) return 'dest_station';
  return null;
}
async function getShipment({ shipmentId, userId, isAdmin = false }) {
  const cfg = await getConfig();
  const shipment = await loadShipment(pool, shipmentId);
  const role = partyRole(shipment, userId, isAdmin);
  if (!role) fail('Shipment not found', 'parcel_not_found', 404);
  const events = await pool.query(
    `SELECT event_type, actor_role, station_id, note, created_at
       FROM logistics_custody_events WHERE shipment_id = $1 ORDER BY created_at`,
    [shipmentId]);
  const entries = await pool.query(
    `SELECT kind, amount_minor, currency, payee_user_id, created_at
       FROM logistics_escrow_entries WHERE shipment_id = $1 ORDER BY created_at`,
    [shipmentId]);
  return {
    shipment: presentShipment(shipment, cfg), role,
    custody: events.rows,
    escrow: entries.rows.map((e) => ({ ...e, amount_minor: Number(e.amount_minor) })),
  };
}
async function listMine({ userId }) {
  const cfg = await getConfig();
  const { rows } = await pool.query(
    `SELECT s.*, os.owner_user_id AS origin_owner_id, ds.owner_user_id AS dest_owner_id
       FROM logistics_shipments s
       LEFT JOIN credit_stations os ON os.id = s.origin_station_id
       LEFT JOIN credit_stations ds ON ds.id = s.dest_station_id
      WHERE s.sender_user_id = $1 OR s.recipient_user_id = $1
         OR s.driver_user_id = $1 OR os.owner_user_id = $1 OR ds.owner_user_id = $1
      ORDER BY s.created_at DESC LIMIT 100`, [userId]);
  return { shipments: rows.map((r) => presentShipment(r, cfg)) };
}
// Data-light public tracking: status and custody timeline only, no
// names, phone, value, or custodian identity.
async function trackPublic({ trackingCode }) {
  const { rows } = await pool.query(
    `SELECT id, tracking_code, status, service_type, created_at, delivered_at
       FROM logistics_shipments WHERE tracking_code = $1`,
    [String(trackingCode || '').trim().toUpperCase()]);
  if (!rows[0]) fail('Tracking code not found', 'parcel_tracking_not_found', 404);
  const events = await pool.query(
    `SELECT event_type, created_at FROM logistics_custody_events
      WHERE shipment_id = $1 ORDER BY created_at`, [rows[0].id]);
  const { id, ...pub } = rows[0];
  return { shipment: pub, custody: events.rows };
}

function assertTransition(shipment, to) {
  if (!(TRANSITIONS[shipment.status] || []).includes(to)) {
    fail(`Cannot move a ${shipment.status} parcel to ${to}`, 'parcel_transition_invalid', 409);
  }
}
async function setStatus(client, shipment, to, extra = {}) {
  const sets = ['status = $2', 'updated_at = NOW()'];
  const params = [shipment.id, to];
  for (const [col, val] of Object.entries(extra)) {
    params.push(val);
    sets.push(`${col} = $${params.length}`);
  }
  const { rows } = await client.query(
    `UPDATE logistics_shipments SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
    params);
  return rows[0];
}

// Station intake: origin agent weighs, labels, scans custody in.
async function intake({ shipmentId, userId, isAdmin = false, note }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    const role = partyRole(shipment, userId, isAdmin);
    if (!['origin_station', 'admin'].includes(role)) {
      fail('Only the origin station can intake this parcel', 'parcel_forbidden', 403);
    }
    assertTransition(shipment, 'dropped_off');
    const updated = await setStatus(client, shipment, 'dropped_off');
    await custody(client, shipment.id, 'intake', userId, role,
      shipment.origin_station_id, note);
    return { shipment: presentShipment(updated, cfg) };
  });
}
async function registerDriver({ userId, vehicleType, serviceArea, bondMinor = 0, bondCurrency = 'USD' }) {
  if (!['moto', 'car', 'truck', 'bicycle', 'foot'].includes(vehicleType || 'moto')) {
    fail('Unknown vehicle type', 'parcel_vehicle_invalid');
  }
  if (!Number.isSafeInteger(bondMinor) || bondMinor < 0) fail('Bond is invalid', 'parcel_bond_invalid');
  const { rows } = await pool.query(
    `INSERT INTO logistics_driver_profiles
       (user_id, vehicle_type, service_area, bond_minor, bond_currency)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (user_id) DO UPDATE SET vehicle_type = EXCLUDED.vehicle_type,
       service_area = EXCLUDED.service_area, bond_minor = EXCLUDED.bond_minor,
       bond_currency = EXCLUDED.bond_currency, updated_at = NOW()
     RETURNING *`,
    [userId, vehicleType || 'moto', serviceArea || null, bondMinor,
      String(bondCurrency).toUpperCase()]);
  return { driver: rows[0] };
}
async function driverOffers({ userId }) {
  const cfg = await getConfig();
  const prof = await pool.query(
    'SELECT * FROM logistics_driver_profiles WHERE user_id = $1', [userId]);
  if (!prof.rows[0] || prof.rows[0].status !== 'active') {
    fail('Register as a driver first', 'parcel_driver_required', 403);
  }
  const { rows } = await pool.query(
    `SELECT s.*, os.name AS origin_station_name, ds.name AS dest_station_name
       FROM logistics_shipments s
       LEFT JOIN credit_stations os ON os.id = s.origin_station_id
       LEFT JOIN credit_stations ds ON ds.id = s.dest_station_id
      WHERE s.status = 'dropped_off' AND s.driver_user_id IS NULL
      ORDER BY s.created_at LIMIT 50`);
  return {
    offers: rows
      .filter((r) => driverBondOk(cfg, prof.rows[0], Number(r.declared_value_minor), r.currency))
      .map((r) => ({
        id: r.id, tracking_code: r.tracking_code, service_type: r.service_type,
        weight_grams: r.weight_grams, currency: r.currency,
        origin_station_name: r.origin_station_name,
        dest_station_name: r.dest_station_name,
        driver_pay_minor: Math.round(
          (Number(r.price_breakdown.baseMinor || 0)
            + Number(r.price_breakdown.distanceMinor || 0)
            + Number(r.price_breakdown.weightMinor || 0)
            + Number(r.price_breakdown.urgencyMinor || 0))
          * cfg.driver_share_bps / 10000),
        driver_never_cash: true,
      })),
  };
}
// Accepting an offer locks custody responsibility and dispatches.
async function driverAccept({ shipmentId, userId }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const prof = await client.query(
      'SELECT * FROM logistics_driver_profiles WHERE user_id = $1 FOR UPDATE', [userId]);
    if (!prof.rows[0] || prof.rows[0].status !== 'active') {
      fail('Register as an active driver first', 'parcel_driver_required', 403);
    }
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    if (shipment.driver_user_id) fail('Another driver holds this parcel', 'parcel_driver_taken', 409);
    assertTransition(shipment, 'in_transit');
    if (!driverBondOk(cfg, prof.rows[0], Number(shipment.declared_value_minor), shipment.currency)) {
      fail('Declared value needs a higher driver bond', 'parcel_bond_insufficient', 403);
    }
    const updated = await setStatus(client, shipment, 'in_transit',
      { driver_user_id: userId });
    await custody(client, shipment.id, 'driver_accepted', userId, 'driver',
      shipment.origin_station_id, null);
    await custody(client, shipment.id, 'dispatched', userId, 'driver',
      shipment.origin_station_id, null);
    return { shipment: presentShipment(updated, cfg) };
  });
}
async function arriveDest({ shipmentId, userId, isAdmin = false, note }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    const role = partyRole(shipment, userId, isAdmin);
    if (!['driver', 'dest_station', 'admin'].includes(role)) {
      fail('Only the driver or destination station can record arrival', 'parcel_forbidden', 403);
    }
    assertTransition(shipment, 'at_dest_station');
    const updated = await setStatus(client, shipment, 'at_dest_station',
      { arrived_dest_at: new Date() });
    await custody(client, shipment.id, 'arrived_dest', userId, role,
      shipment.dest_station_id, note);
    if (shipment.cold_chain) {
      const hours = (Date.now() - new Date(shipment.created_at).getTime()) / 3600000;
      if (hours > cfg.cold_chain_max_hours) {
        await custody(client, shipment.id, 'exception', userId, 'system',
          shipment.dest_station_id, 'cold_chain_time_exceeded');
      }
    }
    return { shipment: presentShipment(updated, cfg) };
  });
}
async function outForDelivery({ shipmentId, userId, isAdmin = false }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    const role = partyRole(shipment, userId, isAdmin);
    if (!['driver', 'dest_station', 'admin'].includes(role)) {
      fail('Only the driver or destination station can start last mile', 'parcel_forbidden', 403);
    }
    assertTransition(shipment, 'out_for_delivery');
    const updated = await setStatus(client, shipment, 'out_for_delivery');
    await custody(client, shipment.id, 'out_for_delivery', userId, role,
      shipment.dest_station_id, null);
    return { shipment: presentShipment(updated, cfg) };
  });
}
async function markException({ shipmentId, userId, isAdmin = false, note }) {
  if (!note) fail('An exception needs a reason the customer can read', 'parcel_exception_reason_required');
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    const role = partyRole(shipment, userId, isAdmin);
    if (!role || role === 'recipient') fail('Not your parcel to flag', 'parcel_forbidden', 403);
    assertTransition(shipment, 'exception');
    const updated = await setStatus(client, shipment, 'exception');
    await custody(client, shipment.id, 'exception', userId, role, null, note);
    return { shipment: presentShipment(updated, cfg) };
  });
}

async function releaseEscrow(client, cfg, shipment) {
  const q = shipment.price_breakdown || {};
  const transport = Number(q.baseMinor || 0) + Number(q.distanceMinor || 0)
    + Number(q.weightMinor || 0) + Number(q.urgencyMinor || 0);
  const driverPay = shipment.driver_user_id
    ? Math.round(transport * cfg.driver_share_bps / 10000) : 0;
  const platformFee = transport - driverPay;
  const legs = [
    ['release_driver', driverPay, shipment.driver_user_id, 'release-driver', 'Logistics driver pay on proof of delivery'],
    ['release_origin_station', Number(q.handlingOriginMinor || 0), shipment.origin_owner_id, 'release-origin', 'Logistics origin station handling fee'],
    ['release_dest_station', Number(q.handlingDestMinor || 0), shipment.dest_owner_id, 'release-dest', 'Logistics destination station handling fee'],
  ];
  for (const [kind, amount, payee, key, reason] of legs) {
    if (amount > 0 && payee) {
      await move(client, shipment, { toUserId: payee, amountMinor: amount, key, reason });
      await escrowEntry(client, shipment, kind, amount, payee, key);
    } else if (amount > 0) {
      // No named payee (for example no destination station): the fee
      // stays in treasury as platform revenue, recorded, never lost.
      await escrowEntry(client, shipment, 'platform_fee', amount, null, `${key}-platform`);
    }
  }
  await escrowEntry(client, shipment, 'platform_fee', platformFee, null, 'platform-fee');
  await escrowEntry(client, shipment, 'insurance_pool',
    Number(shipment.insurance_minor), null, 'insurance-pool');
}

// Proof of delivery: destination agent or assigned driver presents
// the recipient single-use pickup code. Escrow releases here and
// nowhere else. Recipient-pays debits the recipient wallet first;
// insufficient Credit blocks release, the parcel stays held.
async function deliver(args) {
  const out = await deliverInTransaction(args);
  // A wrong pickup code must commit its attempt counter and lock,
  // so it returns a marker instead of throwing inside the transaction
  // (a throw would roll the counter back and never lock).
  if (out && out.pickupCodeInvalid) {
    fail('Pickup code does not match', 'parcel_pickup_code_invalid', 403);
  }
  return out;
}
async function deliverInTransaction({ shipmentId, userId, isAdmin = false, pickupCode }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    if (shipment.status === 'delivered') {
      return { shipment: presentShipment(shipment, cfg), replayed: true };
    }
    const role = partyRole(shipment, userId, isAdmin);
    if (!['driver', 'dest_station', 'admin'].includes(role)) {
      fail('Only the destination station or assigned driver can complete delivery', 'parcel_forbidden', 403);
    }
    assertTransition(shipment, 'delivered');
    if (shipment.pickup_locked_until
      && new Date(shipment.pickup_locked_until) > new Date()) {
      fail('Pickup code is locked after failed attempts', 'parcel_pickup_locked', 423);
    }
    const given = pickupCodeHash(shipment.id, String(pickupCode || ''));
    const ok = crypto.timingSafeEqual(
      Buffer.from(given), Buffer.from(shipment.pickup_code_hash));
    if (!ok) {
      const attempts = shipment.pickup_attempts + 1;
      await client.query(
        `UPDATE logistics_shipments SET pickup_attempts = $2,
           pickup_locked_until = CASE WHEN $2 >= 5
             THEN NOW() + INTERVAL '1 hour' ELSE pickup_locked_until END
         WHERE id = $1`, [shipment.id, attempts]);
      return { pickupCodeInvalid: true };
    }
    const storageDue = shipment.storage_fee_paid ? 0 : storageFeeMinor(cfg, shipment);
    if (storageDue > 0) {
      fail('Storage fee is due before pickup', 'parcel_storage_fee_due', 402);
    }
    if (shipment.payment_mode === 'recipient_credit') {
      await move(client, shipment, {
        fromUserId: shipment.recipient_user_id,
        amountMinor: Number(shipment.total_minor),
        key: 'recipient-hold', reason: 'Logistics recipient-pays at pickup',
      });
      await escrowEntry(client, shipment, 'recipient_hold',
        Number(shipment.total_minor), null, 'recipient-hold');
    }
    await releaseEscrow(client, cfg, shipment);
    const updated = await setStatus(client, shipment, 'delivered', {
      delivered_at: new Date(), escrow_state: 'released',
    });
    if (shipment.driver_user_id) {
      await client.query(
        `UPDATE logistics_driver_profiles
            SET completed_runs = completed_runs + 1, updated_at = NOW()
          WHERE user_id = $1`, [shipment.driver_user_id]);
    }
    await custody(client, shipment.id, 'delivered', userId, role,
      shipment.dest_station_id, null);
    return { shipment: presentShipment(updated, cfg) };
  });
}
async function payStorageFee({ shipmentId, userId }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    if (![shipment.sender_user_id, shipment.recipient_user_id].includes(userId)) {
      fail('Only the sender or recipient can pay the storage fee', 'parcel_forbidden', 403);
    }
    const due = shipment.storage_fee_paid ? 0 : storageFeeMinor(cfg, shipment);
    if (due <= 0) return { shipment: presentShipment(shipment, cfg), storageFeeMinor: 0 };
    await move(client, shipment, {
      fromUserId: userId, amountMinor: due,
      key: `storage-${due}`, reason: 'Logistics storage fee',
    });
    await escrowEntry(client, shipment, 'storage_fee', due,
      shipment.dest_owner_id, `storage-${due}`);
    const updated = await setStatus(client, shipment, shipment.status, {
      storage_fee_minor: due, storage_fee_paid: true,
    });
    await custody(client, shipment.id, 'storage_fee_paid', userId, 'payer',
      shipment.dest_station_id, null);
    return { shipment: presentShipment(updated, cfg), storageFeeMinor: due };
  });
}
// Cancel before intake refunds in full. After intake the parcel is
// in custody: return and refund follow the claim/admin path, never a
// silent auto-refund.
async function cancel({ shipmentId, userId, isAdmin = false }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    const role = partyRole(shipment, userId, isAdmin);
    if (!['sender', 'admin'].includes(role)) fail('Only the sender can cancel', 'parcel_forbidden', 403);
    if (shipment.status !== 'created' && !isAdmin) {
      fail('Parcel is already in custody; use the return or claim path', 'parcel_cancel_in_custody', 409);
    }
    assertTransition(shipment, 'cancelled');
    let escrowState = shipment.escrow_state;
    if (['held', 'prepaid'].includes(shipment.escrow_state)) {
      await move(client, shipment, {
        toUserId: shipment.sender_user_id,
        amountMinor: Number(shipment.total_minor),
        key: 'refund', reason: 'Logistics parcel cancellation refund',
      });
      await escrowEntry(client, shipment, 'refund',
        Number(shipment.total_minor), shipment.sender_user_id, 'refund');
      escrowState = 'refunded';
    }
    const updated = await setStatus(client, shipment, 'cancelled',
      { escrow_state: escrowState });
    await custody(client, shipment.id, 'cancelled', userId, role, null, null);
    return { shipment: presentShipment(updated, cfg) };
  });
}
async function openClaim({ shipmentId, userId, kind, amountMinor, evidence }) {
  if (!['loss', 'damage', 'delay'].includes(kind)) fail('Unknown claim kind', 'parcel_claim_kind_invalid');
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) fail('Claim amount is invalid', 'parcel_claim_amount_invalid');
  return withTransaction(pool, async (client) => {
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    if (![shipment.sender_user_id, shipment.recipient_user_id].includes(userId)) {
      fail('Only the sender or recipient can claim', 'parcel_forbidden', 403);
    }
    if (amountMinor > Number(shipment.declared_value_minor) + Number(shipment.total_minor)) {
      fail('Claim exceeds declared value plus shipping paid', 'parcel_claim_too_large');
    }
    const { rows } = await client.query(
      `INSERT INTO logistics_parcel_claims
         (shipment_id, claimant_user_id, kind, amount_minor, currency, evidence)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [shipmentId, userId, kind, amountMinor, shipment.currency, evidence || null]);
    await client.query(
      `UPDATE logistics_shipments SET escrow_state = 'disputed', updated_at = NOW()
        WHERE id = $1 AND escrow_state IN ('held','prepaid','pending_recipient')`,
      [shipmentId]);
    await custody(client, shipmentId, 'claim_opened', userId, 'claimant', null, kind);
    return { claim: { ...rows[0], amount_minor: Number(rows[0].amount_minor) } };
  });
}
// Claims pay from the self-funded insurance pool to its cap; above
// the cap a partner underwriter decides (spec section 17), so the
// admin decision refuses rather than minting uncovered money.
async function decideClaim({ claimId, adminUserId, approve, note }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const { rows } = await client.query(
      'SELECT * FROM logistics_parcel_claims WHERE id = $1 FOR UPDATE', [claimId]);
    const claim = rows[0];
    if (!claim) fail('Claim not found', 'parcel_claim_not_found', 404);
    if (claim.status !== 'open') fail('Claim is already decided', 'parcel_claim_decided', 409);
    if (!approve) {
      const upd = await client.query(
        `UPDATE logistics_parcel_claims SET status = 'denied', decided_by = $2,
           decision_note = $3, decided_at = NOW() WHERE id = $1 RETURNING *`,
        [claimId, adminUserId, note || null]);
      return { claim: upd.rows[0] };
    }
    const poolPaid = await client.query(
      `SELECT COALESCE(SUM(amount_minor),0) AS paid FROM logistics_escrow_entries
        WHERE kind = 'claim_payout' AND currency = $1`, [claim.currency]);
    const cap = scaleMinor(cfg.insurance_pool_cap_minor_usd, claim.currency);
    if (Number(poolPaid.rows[0].paid) + Number(claim.amount_minor) > cap) {
      fail('Claim exceeds the self-funded pool cap; partner underwriting decides above it',
        'parcel_claim_over_pool_cap', 409);
    }
    const shipment = await loadShipment(client, claim.shipment_id, { forUpdate: true });
    await move(client, shipment, {
      toUserId: claim.claimant_user_id, amountMinor: Number(claim.amount_minor),
      key: `claim-${claim.id}`, reason: 'Logistics insurance claim payout',
    });
    await escrowEntry(client, shipment, 'claim_payout',
      Number(claim.amount_minor), claim.claimant_user_id, `claim-${claim.id}`);
    const upd = await client.query(
      `UPDATE logistics_parcel_claims SET status = 'paid', decided_by = $2,
         decision_note = $3, decided_at = NOW() WHERE id = $1 RETURNING *`,
      [claimId, adminUserId, note || null]);
    return { claim: { ...upd.rows[0], amount_minor: Number(upd.rows[0].amount_minor) } };
  });
}
async function adminOverview() {
  const cfg = await getConfig();
  const byStatus = await pool.query(
    'SELECT status, COUNT(*)::int AS count FROM logistics_shipments GROUP BY status');
  const exceptions = await pool.query(
    `SELECT id, tracking_code, status, service_type, created_at, updated_at
       FROM logistics_shipments WHERE status = 'exception'
      ORDER BY updated_at DESC LIMIT 50`);
  const claims = await pool.query(
    `SELECT c.*, s.tracking_code FROM logistics_parcel_claims c
       JOIN logistics_shipments s ON s.id = c.shipment_id
      WHERE c.status = 'open' ORDER BY c.created_at LIMIT 50`);
  const poolRows = await pool.query(
    `SELECT currency,
            COALESCE(SUM(amount_minor) FILTER (WHERE kind = 'insurance_pool'),0) AS premiums,
            COALESCE(SUM(amount_minor) FILTER (WHERE kind = 'claim_payout'),0) AS payouts
       FROM logistics_escrow_entries GROUP BY currency`);
  const held = await pool.query(
    `SELECT currency, COALESCE(SUM(total_minor),0) AS held_minor, COUNT(*)::int AS count
       FROM logistics_shipments WHERE escrow_state IN ('held','prepaid','disputed')
      GROUP BY currency`);
  return {
    config: cfg,
    byStatus: byStatus.rows,
    exceptions: exceptions.rows,
    openClaims: claims.rows.map((c) => ({ ...c, amount_minor: Number(c.amount_minor) })),
    insurancePool: poolRows.rows.map((r) => ({
      currency: r.currency, premiumsMinor: Number(r.premiums),
      payoutsMinor: Number(r.payouts),
      capMinor: scaleMinor(cfg.insurance_pool_cap_minor_usd, r.currency),
    })),
    escrowHeld: held.rows.map((r) => ({ ...r, held_minor: Number(r.held_minor) })),
  };
}

module.exports = {
  DEFAULTS, TRANSITIONS, computeQuote, storageFeeMinor, driverBondOk,
  haversineKm, getConfig, setConfig, listStations, quote, createShipment,
  getShipment, listMine, trackPublic, intake, registerDriver, driverOffers,
  driverAccept, arriveDest, outForDelivery, markException, deliver,
  payStorageFee, cancel, openClaim, decideClaim, adminOverview,
};
