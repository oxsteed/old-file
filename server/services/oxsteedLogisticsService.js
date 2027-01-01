'use strict';
/**
 * OxSteed Logistics parcel network (approved spec 2026-12-15,
 * section 17; build decisions D-2274 onward, fix round D-2280).
 *
 * Station plus person is the address. Drivers never carry cash.
 * Money fails closed, and every release leg is funded before it can
 * post:
 * - credit_escrow: the sender wallet is debited into treasury at
 *   creation for the full total.
 * - recipient_credit: the sender escrows everything except named
 *   recipient fees (destination handling and/or insurance) that the
 *   recipient consents to, at the exact amount, before intake. The
 *   recipient wallet is debited only that consented amount at proof
 *   of delivery.
 * - prepaid_partner: a partner reference alone funds nothing. An
 *   admin who is not a party must verify the partner payment was
 *   received for the exact total before intake; only then may
 *   release legs post against that verified external funding.
 *   Cancellation refunds the partner (recorded as owed), never the
 *   sender, so no Credit is minted to someone who never paid.
 * The pickup code is issued only to the authenticated recipient
 * (rotated on each issue, hash stored); the sender never sees it.
 * Driver bonds are real wallet holds, reserved per parcel while the
 * driver holds custody, so one bond cannot cover many parcels. A
 * paid loss slashes the reserved bond into the insurance pool only
 * when the deciding admin explicitly attributes the loss to driver
 * custody and the custody record supports that attribution (D-2292);
 * station, unattributed, and exculpated losses free the bond, and
 * bond reduction is blocked while a loss claim is open or
 * decided-unpaid so the slash cannot be dodged by withdrawing.
 * Claims pay only from premiums actually collected into the pool
 * for an insured parcel, under a per-currency lock, and no party
 * may decide their own claim. The premium inside the originally
 * funded total reaches the pool at intake even when a reweigh
 * top-up is still unpaid, so a prepaid parcel in custody is insured
 * and a cancel that retains its premium credits the pool exactly
 * once. A reweigh increase is never debited
 * on the station's say-so: the sender consents to the exact top-up
 * (or a non-party admin verifies the prepaid top-up) before
 * dispatch, and an unfunded reweigh can still cancel at origin.
 * Returned and paid-loss parcels exit escrow only through a
 * non-party admin resolution that refunds the funder of record,
 * premium retained by the pool that bore the risk.
 * Custody handoffs are two-sided: the receiver confirms. Exception
 * resumes only to the stage it left. Escrow releases only on proof
 * of delivery.
 */
const crypto = require('crypto');
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { AppError } = require('../middleware/errorHandler');
const cashback = require('./creditCashbackService');
const mail = require('./oxsteedMailService');
const mailDelivery = require('./oxsteedMailDeliveryService');
const claimOutcome = require('./parcelClaimOutcomeGuard');
const coldContainment = require('./parcelColdChainContainment');
const stationQuoteRevisionActivation=require('../security/parcelStationQuoteRevisionActivation');
const stationQuoteRevision=require('../security/parcelStationQuoteRevision');
const { minorUnitDecimals } = require('../utils/currencyPrecision');

const DEFAULTS = Object.freeze({
  enabled: true,
  station_parcels_enabled: true,
  mail_boxes_enabled: false,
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
// Admin config is bounded per key: an out-of-range value (a driver
// share above 100%, a negative urgency fee, a storage window longer
// than the hold procedure) is refused at write and ignored at read.
const CONFIG_BOUNDS = Object.freeze({
  base_minor_usd: [0, 1000000],
  per_km_minor_usd: [0, 100000],
  per_kg_minor_usd: [0, 1000000],
  urgent_multiplier_bps: [10000, 50000],
  handling_fee_minor_usd: [0, 100000],
  insurance_rate_bps: [0, 10000],
  insurance_pool_cap_minor_usd: [0, 1000000000],
  driver_share_bps: [0, 10000],
  storage_free_days: [0, 90],
  storage_fee_per_day_minor_usd: [0, 100000],
  storage_hold_days: [1, 365],
  cold_chain_max_hours: [1, 720],
  no_bond_declared_cap_minor_usd: [0, 100000000],
});
const SERVICE_TYPES = ['station_station', 'last_mile', 'diaspora_barrel',
  'merchant', 'document', 'cold_chain'];
const PAYMENT_MODES = ['credit_escrow', 'recipient_credit', 'prepaid_partner'];
// The only fees a recipient may be asked to pay, named before the
// sender confirms and consented to by the recipient (spec 13.5).
const RECIPIENT_FEE_KEYS = Object.freeze({
  handling_dest: 'handlingDestMinor',
  insurance: 'insuranceMinor',
});
// Custody state machine. Exception is deliberately absent as a
// shortcut: it resumes only to exception_from_status (see
// resumeException), never forward to a later stage. Handoff-pending
// parcels stay in their current status until the receiver confirms.
const TRANSITIONS = Object.freeze({
  created: ['dropped_off', 'cancelled'],
  dropped_off: ['in_transit', 'exception', 'returned'],
  in_transit: ['at_dest_station', 'out_for_delivery', 'exception', 'returned'],
  at_dest_station: ['out_for_delivery', 'delivered', 'exception', 'returned'],
  out_for_delivery: ['delivered', 'at_dest_station', 'exception', 'returned'],
  exception: ['returned', 'cancelled'],
  delivered: [],
  returned: [],
  cancelled: [],
  lost: [],
});
const TERMINAL = ['delivered', 'returned', 'cancelled', 'lost'];
// Core prohibited categories can never be configured away, and
// spelling variants (firearms, guns, ammo, narcotics, ...) map onto
// them so a renamed category cannot ship.
const CORE_PROHIBITED = DEFAULTS.prohibited_categories;
const PROHIBITED_TOKENS = new Set([
  'weapon', 'weapons', 'firearm', 'firearms', 'gun', 'guns', 'rifle',
  'pistol', 'ammunition', 'ammo', 'explosive', 'explosives', 'bomb',
  'bombs', 'grenade', 'grenades', 'drug', 'drugs', 'narcotic',
  'narcotics', 'cocaine', 'heroin', 'methamphetamine', 'opium',
  'animal', 'animals', 'livestock', 'hazardous', 'toxic', 'poison',
  'poisons', 'flammable', 'counterfeit', 'counterfeits',
]);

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
function normalizeCategory(value) {
  return String(value || '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '').slice(0, 60);
}
function isProhibitedCategory(category, cfg) {
  const normalized = normalizeCategory(category);
  if (!normalized) return true;
  const configured = new Set([
    ...CORE_PROHIBITED,
    ...((cfg && cfg.prohibited_categories) || []).map(normalizeCategory),
  ]);
  if (configured.has(normalized)) return true;
  return normalized.split('_').some((token) => PROHIBITED_TOKENS.has(token));
}
// Config money bands are USD minor units. A quote in another
// currency converts at the admin-posted FX rate (credit station FX
// table) and fails closed when no rate is posted: exponent scaling
// alone would price a parcel in HTG as if 1 HTG were 1 USD.
function convertUsdMinor(usdMinor, currency, rateMicros, { ceil = true } = {}) {
  const cur = String(currency || 'USD').toUpperCase();
  if (cur === 'USD') return usdMinor;
  if (!Number.isSafeInteger(rateMicros) || rateMicros <= 0) {
    fail(`No posted FX rate for USD/${cur}. An admin must post a rate before this can proceed.`,
      'parcel_fx_rate_missing', 409);
  }
  const expDiff = minorUnitDecimals(cur) - 2;
  let numerator = BigInt(usdMinor) * BigInt(rateMicros);
  let denominator = 1000000n;
  if (expDiff >= 0) numerator *= 10n ** BigInt(expDiff);
  else denominator *= 10n ** BigInt(-expDiff);
  const q = numerator / denominator;
  const r = numerator % denominator;
  return Number(ceil && r > 0n ? q + 1n : q);
}
function assertSupportedCurrency(currency) {
  const credit = require('./oxsteedCreditService');
  if (!credit.SUPPORTED_CREDIT_CURRENCIES.includes(currency)) {
    fail('Currency is not supported for OxSteed Credit', 'parcel_currency_invalid');
  }
}
async function fxRateMicros(client, currency, {lock=false}={}) {
  const cur = String(currency || 'USD').toUpperCase();
  if (cur === 'USD') return 1000000;
  let rows;
  try {
    ({ rows } = await client.query(
      `SELECT rate_micros FROM credit_station_fx_rates
        WHERE base_currency = 'USD' AND quote_currency = $1${lock?' FOR SHARE':''}`, [cur]));
  }catch{
    if(lock)fail('Parcel exchange rate is unavailable','parcel_fx_rate_unavailable',503);
    return null;
  }
  return rows[0] ? Number(rows[0].rate_micros) : null;
}

function computeQuote(cfg, {
  distanceKm = null, weightGrams, urgency = 'standard',
  declaredValueMinor = 0, currency = 'USD', serviceType = 'station_station',
  insurance = true, fxRateMicros: rateMicros = null,
}) {
  if (!Number.isSafeInteger(weightGrams) || weightGrams <= 0 || weightGrams > 500000) {
    fail('Weight must be between 1 gram and 500 kg', 'parcel_weight_invalid');
  }
  if (!SERVICE_TYPES.includes(serviceType)) fail('Unknown service type', 'parcel_service_invalid');
  if (!['standard', 'urgent'].includes(urgency)) fail('Unknown urgency', 'parcel_urgency_invalid');
  if (!Number.isSafeInteger(declaredValueMinor) || declaredValueMinor < 0
    || declaredValueMinor > 1000000000) {
    fail('Declared value must be a non-negative integer', 'parcel_declared_invalid');
  }
  const cur = String(currency || 'USD').toUpperCase();
  if (!/^[A-Z]{3}$/.test(cur)) fail('Currency must be an ISO code', 'parcel_currency_invalid');
  const conv = (usdMinor) => convertUsdMinor(usdMinor, cur, rateMicros);
  const km = distanceKm == null ? 0 : Math.max(0, distanceKm);
  const perKmMinor = conv(cfg.per_km_minor_usd);
  const perKgMinor = conv(cfg.per_kg_minor_usd);
  const base = conv(cfg.base_minor_usd);
  const distance = Math.ceil(km) * perKmMinor;
  const weight = Math.ceil(weightGrams / 1000) * perKgMinor;
  const transport = base + distance + weight;
  const urgencyFee = urgency === 'urgent'
    ? Math.round(transport * (cfg.urgent_multiplier_bps - 10000) / 10000) : 0;
  const handlingOrigin = conv(cfg.handling_fee_minor_usd);
  const handlingDest = serviceType === 'last_mile' ? 0
    : conv(cfg.handling_fee_minor_usd);
  const insuranceMinor = insurance && declaredValueMinor > 0
    ? Math.ceil(declaredValueMinor * cfg.insurance_rate_bps / 10000) : 0;
  const total = transport + urgencyFee + handlingOrigin + handlingDest + insuranceMinor;
  return {
    currency: cur, distanceKm: distanceKm == null ? null : Math.round(km * 10) / 10,
    distanceKnown: distanceKm != null,
    fxBaseCurrency: 'USD',
    fxRateMicros: cur === 'USD' ? 1000000 : rateMicros,
    perKmMinor, perKgMinor,
    baseMinor: base, distanceMinor: distance, weightMinor: weight,
    urgencyMinor: urgencyFee, handlingOriginMinor: handlingOrigin,
    handlingDestMinor: handlingDest, insuranceMinor, totalMinor: total,
    storageFreeDays: cfg.storage_free_days,
    storageFeePerDayMinor: conv(cfg.storage_fee_per_day_minor_usd),
    storageHoldDays: cfg.storage_hold_days,
    namedRecipientFees: Object.entries(RECIPIENT_FEE_KEYS)
      .map(([key, field]) => ({
        key,
        amountMinor: { handlingDestMinor: handlingDest, insuranceMinor }[field],
      })),
    driverNeverCash: true,
  };
}
function recipientFeeTotal(quote, keys) {
  const byKey = Object.fromEntries(
    (quote.namedRecipientFees || []).map((f) => [f.key, f.amountMinor]));
  return keys.reduce((sum, key) => sum + (byKey[key] || 0), 0);
}
function storageAccruedMinor(cfg, shipment, now = new Date()) {
  if (!shipment.arrived_dest_at) return 0;
  const arrived = new Date(shipment.arrived_dest_at).getTime();
  const days = Math.floor((now.getTime() - arrived) / 86400000);
  const freeDays=shipment.mail_box_id&&Number.isSafeInteger(shipment.price_breakdown?.storageFreeDays)?shipment.price_breakdown.storageFreeDays:cfg.storage_free_days;
  const billable = Math.max(0, days - freeDays);
  // Posted fee snapshot from the quote; config changes never
  // retroactively reprice storage already promised.
  const snapshot = shipment.price_breakdown
    && shipment.price_breakdown.storageFeePerDayMinor;
  if (Number.isSafeInteger(snapshot)) return billable * snapshot;
  const rate = shipment.price_breakdown && shipment.price_breakdown.fxRateMicros;
  if (shipment.currency !== 'USD' && !rate) return billable
    * cfg.storage_fee_per_day_minor_usd;
  return billable * convertUsdMinor(
    cfg.storage_fee_per_day_minor_usd, shipment.currency, rate);
}
// Storage is cumulative: paying day 10 does not make day 20 free.
function storageFeeMinor(cfg, shipment, now = new Date()) {
  // Terminal parcels owe no further storage: delivered, returned,
  // cancelled, and lost all close the storage clock.
  if (TERMINAL.includes(shipment.status)) return 0;
  const paid = Number(shipment.storage_fee_paid_minor || 0);
  return Math.max(0, storageAccruedMinor(cfg, shipment, now) - paid);
}
function storageHoldExpired(cfg, shipment, now = new Date()) {
  if (!shipment.arrived_dest_at || TERMINAL.includes(shipment.status)) return false;
  const days = Math.floor(
    (now.getTime() - new Date(shipment.arrived_dest_at).getTime()) / 86400000);
  const holdDays=shipment.mail_box_id&&Number.isSafeInteger(shipment.price_breakdown?.storageHoldDays)?shipment.price_breakdown.storageHoldDays:cfg.storage_hold_days;
  return days > holdDays;
}
function requiredBondMinor(cfg, declaredValueMinor, currency, rateMicros) {
  // No FX snapshot (legacy row): require bond for the full declared
  // value rather than guessing a conversion or crashing offers.
  if (currency !== 'USD' && !rateMicros) return declaredValueMinor;
  const cap = convertUsdMinor(
    cfg.no_bond_declared_cap_minor_usd, currency, rateMicros, { ceil: false });
  return Math.max(0, declaredValueMinor - cap);
}
function driverBondOk(cfg, profile, declaredValueMinor, currency,
  rateMicros = null, availableBondMinor = null) {
  const required = requiredBondMinor(cfg, declaredValueMinor, currency, rateMicros);
  if (required <= 0) return true;
  if (!profile || profile.bond_currency !== currency) return false;
  const available = availableBondMinor == null
    ? Number(profile.bond_minor) : availableBondMinor;
  return available >= required;
}
// Loss attribution recorded on every paid loss decision (D-2292).
// Only driver_custody can slash, and only when bondCustodyEvidence
// puts the parcel in the driver's leg; every other attribution
// frees the reservation exactly as before.
const LOSS_ATTRIBUTIONS = Object.freeze([
  'driver_custody', 'station_custody', 'unattributed', 'exculpated',
]);
// Which custodian the record puts the parcel with. Status is the
// custody state; events cross-check it, so a driver leg with no
// dispatch or last-mile scan is unknown, never assumed. A pending
// handoff still belongs to the sender of that handoff: dispatch
// pending is the origin station, dest receipt pending is the
// driver, last-mile release pending is the destination station.
// Terminal custody (delivered, returned, cancelled, lost) supports
// no driver attribution: an exculpating scan closed the leg.
function bondCustodyEvidence(shipment, events = []) {
  const unknown = (basis) => ({
    custodian: 'unknown', basis, driverCustodySupported: false,
  });
  if (!shipment || !shipment.driver_user_id) return unknown('no_driver');
  const status = shipment.status === 'exception'
    ? (shipment.exception_from_status || 'exception') : shipment.status;
  const types = (events || []).map((e) => e && e.event_type);
  const last = (type) => types.lastIndexOf(type);
  if (TERMINAL.includes(shipment.status)) return unknown('terminal_custody');
  if (['created', 'dropped_off'].includes(status)) {
    return {
      custodian: 'station', basis: 'origin_station_custody',
      driverCustodySupported: false,
    };
  }
  if (status === 'at_dest_station') {
    return {
      custodian: 'station', basis: 'dest_station_custody',
      driverCustodySupported: false,
    };
  }
  if (status === 'in_transit') {
    if (last('dispatched') < 0) return unknown('no_dispatch_scan');
    if (last('arrived_dest') > last('dispatched')) {
      return {
        custodian: 'station', basis: 'dest_station_custody',
        driverCustodySupported: false,
      };
    }
    return {
      custodian: 'driver', basis: 'dispatched_driver_custody',
      driverCustodySupported: true,
    };
  }
  if (status === 'out_for_delivery') {
    if (last('out_for_delivery') < 0) return unknown('no_last_mile_scan');
    if (last('arrived_dest') > last('out_for_delivery')) {
      return {
        custodian: 'station', basis: 'dest_station_custody',
        driverCustodySupported: false,
      };
    }
    return {
      custodian: 'driver', basis: 'last_mile_driver_custody',
      driverCustodySupported: true,
    };
  }
  return unknown('unattributed_custody');
}
// Slash is capped at the bond reserved for this parcel and at the
// claim amount, and never above the bond actually held.
function bondSlashMinor({
  kind, attribution, claimAmountMinor, reservedMinor, bondMinor,
}) {
  if (kind !== 'loss' || attribution !== 'driver_custody') return 0;
  return Math.max(0, Math.min(
    Number(claimAmountMinor) || 0,
    Number(reservedMinor) || 0,
    Number(bondMinor) || 0));
}
// A currency change releases the whole prior bond, so it counts as
// a reduction whenever a prior bond is held.
function isBondReduction(prior, bondMinor, currency) {
  if (!prior) return false;
  if (prior.bond_currency !== currency) return Number(prior.bond_minor) > 0;
  return bondMinor < Number(prior.bond_minor);
}
function pickupCodeHash(shipmentId, code) {
  return crypto.createHash('sha256').update(`${shipmentId}:${code}`).digest('hex');
}
function newTrackingCode() {
  return `OXL-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;
}

function sanitizeConfig(raw) {
  const cfg = { ...DEFAULTS };
  for (const [key, value] of Object.entries(raw || {})) {
    if (!Object.hasOwn(DEFAULTS, key)) continue;
    if (Array.isArray(DEFAULTS[key])) {
      if (Array.isArray(value) && value.every((v) => typeof v === 'string')) {
        cfg[key] = [...new Set([...CORE_PROHIBITED,
          ...value.map(normalizeCategory).filter(Boolean)])];
      }
    } else if (typeof DEFAULTS[key] === 'boolean') {
      if (typeof value === 'boolean') cfg[key] = value;
    } else if (Number.isSafeInteger(value)) {
      const [min, max] = CONFIG_BOUNDS[key] || [0, Number.MAX_SAFE_INTEGER];
      if (value >= min && value <= max) cfg[key] = value;
    }
  }
  if (cfg.storage_hold_days < cfg.storage_free_days) {
    cfg.storage_hold_days = DEFAULTS.storage_hold_days;
  }
  return cfg;
}
function configUnavailable() {
  fail('Parcel settings are unavailable', 'parcel_config_unavailable', 503);
}
function requireStoredBookingPolicy(raw) {
  // Every price/custody policy value below is seeded in the existing
  // migration. A new quote/booking must not invent a fee, cap or window
  // from fallback defaults when authoritative configuration is missing.
  for (const [key, [min, max]] of Object.entries(CONFIG_BOUNDS)) {
    if (!Object.hasOwn(raw, key) || !Number.isSafeInteger(raw[key])
        || raw[key] < min || raw[key] > max) configUnavailable();
  }
  const categories = raw.prohibited_categories;
  if (!Array.isArray(categories) || categories.length > 100
      || categories.some(value => typeof value !== 'string' || !normalizeCategory(value))
      || raw.storage_hold_days < raw.storage_free_days) configUnavailable();
}
async function getConfig(client = pool, { bookingService = null, lockForBooking = false } = {}) {
  let rows;
  try {
    if (lockForBooking) {
      // The first reads in the new booking transaction: writer-first
      // ordering sees the committed setting, and SHARE conflicts with
      // the existing setter's INSERT/UPDATE (including a first row).
      await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await client.query('LOCK TABLE logistics_parcel_config IN SHARE MODE');
    }
    ({ rows } = await client.query('SELECT key, value FROM logistics_parcel_config'));
  } catch {
    configUnavailable();
  }
  if (!Array.isArray(rows)) configUnavailable();
  const raw = Object.create(null);
  for (const row of rows) {
    if (!row || typeof row.key !== 'string' || !Object.hasOwn(row, 'value')
        || Object.hasOwn(raw, row.key)) configUnavailable();
    raw[row.key] = row.value;
  }
  const cfg = sanitizeConfig(raw);
  // Missing or malformed availability cannot become an enabled decision.
  // Preserve a valid unrelated lane and existing custody/admin repair
  // reads rather than treating every incomplete lane as a global pause.
  for (const [key, value] of Object.entries(DEFAULTS)) {
    if (typeof value === 'boolean') cfg[key] = raw[key] === true;
  }
  if (bookingService !== null) {
    assertServiceEnabled(cfg, bookingService);
    requireStoredBookingPolicy(raw);
  }
  return cfg;
}
function assertServiceEnabled(cfg, serviceType) {
  if (!cfg.enabled) fail('OxSteed Logistics is paused', 'parcel_disabled', 503);
  const gate = {
    station_station: 'station_parcels_enabled', document: 'station_parcels_enabled',
    cold_chain: 'station_parcels_enabled', last_mile: 'last_mile_enabled',
    diaspora_barrel: 'diaspora_enabled', merchant: 'merchant_enabled',
  }[serviceType];
  if (gate && !cfg[gate]) fail('This logistics service is paused', 'parcel_service_disabled', 503);
}
async function setConfig({ key, value, actorUserId }) {
  if (!Object.hasOwn(DEFAULTS, key)) fail('Unknown logistics config key', 'parcel_config_invalid');
  if (Array.isArray(DEFAULTS[key])) {
    if (!Array.isArray(value) || value.length > 100
      || value.some((v) => typeof v !== 'string' || !normalizeCategory(v))) {
      fail('Config value must be a list of category names', 'parcel_config_invalid');
    }
    value = [...new Set([...CORE_PROHIBITED,
      ...value.map(normalizeCategory)])];
  } else if (typeof DEFAULTS[key] === 'boolean') {
    if (typeof value !== 'boolean') fail('Config value must be true or false', 'parcel_config_invalid');
  } else {
    const [min, max] = CONFIG_BOUNDS[key];
    if (!Number.isSafeInteger(value) || value < min || value > max) {
      fail(`Config value must be between ${min} and ${max}`, 'parcel_config_invalid');
    }
  }
  const merged = sanitizeConfig({ ...(await getConfig()), [key]: value });
  if (merged[key] !== value && !Array.isArray(value)) {
    fail('Config value conflicts with the storage window', 'parcel_config_invalid');
  }
  await pool.query(
    `INSERT INTO logistics_parcel_config (key, value, updated_by)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
       updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [key, JSON.stringify(value), actorUserId || null]);
  return getConfig();
}

async function stationRow(client, id, {lock=false}={}) {
  if (!id) return null;
  if (!isUuid(id)) fail('Station id is invalid', 'parcel_station_invalid');
  const { rows } = await client.query(
    `SELECT id, owner_user_id, name, country_code, latitude, longitude, status
       FROM credit_stations WHERE id = $1${lock?' FOR SHARE':''}`, [id]);
  if (!rows[0]) fail('Station not found', 'parcel_station_not_found', 404);
  if(rows[0].status!=='active')fail('Station is not active','parcel_station_inactive',409);
  return rows[0];
}
async function lockStationPair(client, originId, destId) {
  if(!originId||!destId)fail('Choose a drop-off station and a pickup station','parcel_station_required');
  if(!isUuid(originId)||!isUuid(destId))fail('Station id is invalid','parcel_station_invalid');
  // The same physical Station may serve both ends. Canonical UUID order
  // avoids reverse-direction lock inversion and reads a same-site once.
  const ids=[...new Set([originId.toLowerCase(),destId.toLowerCase()])].sort(),byId=new Map();
  for(const id of ids)byId.set(id,await stationRow(client,id,{lock:true}));
  return [byId.get(originId.toLowerCase()),byId.get(destId.toLowerCase())];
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
function mailQuoteHash(q, box, input) {
  const terms={originStationId:input.originStationId,weightGrams:input.weightGrams,declaredValueMinor:input.declaredValueMinor||0,
    contentsCategory:normalizeCategory(input.contentsCategory||'general'),urgency:input.urgency||'standard',
    paymentMode:input.paymentMode||'credit_escrow',recipientFeeKeys:[...new Set(input.recipientFeeKeys||[])].sort(),
    fragile:Boolean(input.fragile),insurance:input.insurance!==false};
  if(input.mailProduct==='letter')Object.assign(terms,{mailProduct:'letter',sealedAttested:true});
  if(input.mailDeliveryMode&&input.mailDeliveryMode!=='station')terms.mailDeliveryMode=input.mailDeliveryMode;
  return crypto.createHash('sha256').update(JSON.stringify({q,terms,boxId:box.id,revision:box.revision,station:box.station_id})).digest('hex');
}
function applyMailQuote(q,input,booking,approvals,cfg){
  if(input.mailProduct==='letter')q.mailProduct='letter';
  if(Object.keys(approvals).length)q.mailApprovals=approvals;
  if(approvals.express)q.mailUrgencyMultiplierBps=cfg.urgent_multiplier_bps;
  if(booking)q.mailDriverShareBps=cfg.driver_share_bps;
  if(booking){
    const fee=convertUsdMinor(booking.route.fee_usd_minor,q.currency,q.fxRateMicros);
    q.mailDelivery=mailDelivery.bookingTerms(booking);
    if(!Number.isSafeInteger(fee)||fee<1||!Number.isSafeInteger(q.totalMinor+fee))fail('Delivery tariff cannot be priced safely','mail_route_price_unavailable',409);
    q.mailDeliveryMinor=fee;q.totalMinor+=fee;
  }
  return q;
}
function requireColdReleaseEvidence(shipment) {
  if(coldContainment.blocked(shipment))fail('Refrigerated custody requires independently verified continuity; keep the parcel in controlled custody for review',coldContainment.reason,409);
}
function requireColdBookingEvidence(input) {
  if(coldContainment.bookingBlocked(input))fail('Refrigerated parcel service is unavailable pending verified handling arrangements',coldContainment.reason,409);
}
async function quote(input, senderUserId = null) {
  requireColdBookingEvidence(input);
  const cfg = await getConfig(pool, { bookingService: input.serviceType || 'station_station' });
  let mailbox = null, booking=null, approvals={};
  let origin, dest;
  if (input.mailBoxCode != null) {
    mail.requireDomestic(input);
    mailbox = await mail.resolve(pool,{code:input.mailBoxCode,senderUserId});
    origin = await mail.getStation(pool,input.originStationId);
    dest = mailbox.station;
    approvals=await mail.requirePhysicalCapabilities(pool,input);
    if(input.mailDeliveryMode&&input.mailDeliveryMode!=='station')assertServiceEnabled(cfg,'last_mile');
    booking=await mailDelivery.resolveBooking(pool,mailbox,input);
  } else {
    origin = await stationRow(pool, input.originStationId || null);
    dest = await stationRow(pool, input.destStationId || null);
  }
  const currency = String(input.currency || 'USD').toUpperCase();
  assertSupportedCurrency(currency);
  const q = computeQuote(cfg, {
    ...input, currency,
    distanceKm: haversineKm(origin, dest),
    fxRateMicros: await fxRateMicros(pool, currency),
  });
  if(mailbox) applyMailQuote(q,input,booking,approvals,cfg);
  if(stationQuoteRevisionActivation.enabled&&stationQuoteRevision.scope(input)&&origin&&dest&&q.distanceKnown)
    q.stationQuoteRevision=stationQuoteRevision.revision({senderUserId,input,origin,dest,config:cfg,configKeys:Object.keys(CONFIG_BOUNDS),quote:q});
  return mailbox ? {...q, mailBox:{station:mail.stationView(dest),revision:mailbox.revision,quoteHash:mailQuoteHash(q,mailbox,input)}} : q;
}

async function custody(client, shipmentId, eventType, actorUserId, actorRole, stationId, note) {
  await client.query(
    `INSERT INTO logistics_custody_events
       (shipment_id, event_type, actor_user_id, actor_role, station_id, note)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [shipmentId, eventType, actorUserId || null, actorRole, stationId || null, note || null]);
}
async function escrowEntry(client, shipment, kind, amountMinor, payeeUserId, keySuffix) {
  if (amountMinor <= 0) return false;
  const { rowCount } = await client.query(
    `INSERT INTO logistics_escrow_entries
       (shipment_id, kind, amount_minor, currency, payee_user_id, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (idempotency_key) DO NOTHING`,
    [shipment.id, kind, amountMinor, shipment.currency, payeeUserId || null,
      `parcel:${shipment.id}:${keySuffix}`]);
  return rowCount > 0;
}
async function move(client, shipment, { fromUserId = null, toUserId = null, amountMinor, key, reason }) {
  if (amountMinor <= 0) return;
  cashback.assertJournalPosted(await cashback.walletMove(client, {
    fromUserId, toUserId, amountMinor, currencyCode: shipment.currency,
    idempotencyKey: `parcel:${shipment.id}:${key}`,
    referenceType: 'logistics_shipment', referenceId: shipment.id, reason,
  }));
}

// Exact reweigh top-up still owed by the sender. Prepaid parcels
// owe it through the partner, never the sender.
function senderReweighDueMinor(row) {
  if (!row || row.payment_mode === 'prepaid_partner') return 0;
  return Math.max(0, Number(row.total_minor)
    - Number(row.recipient_fee_minor || 0)
    - Number(row.sender_paid_minor || 0));
}
// Custody-stage privacy: sender, recipient, and admin see the whole
// parcel. A custodian (driver or station owner) sees only what
// their current stage needs: no phone, partner reference, price,
// escrow, or party account ids ever; recipient name and landmark
// only at the delivery stage; declared value only for the assigned
// driver who bonded against it. A custodian whose stage has passed
// (origin after dispatch, destination before arrival) sees a
// minimal tracking stub.
function custodianStage(shipment, roles) {
  const status = shipment.status === 'exception'
    ? shipment.exception_from_status : shipment.status;
  const pending = shipment.pending_handoff;
  return {
    origin: roles.includes('origin_station')
      && ['created', 'dropped_off'].includes(status),
    driver: roles.includes('driver')
      && ['dropped_off', 'in_transit', 'out_for_delivery'].includes(status),
    dest: roles.includes('dest_station')
      && (['at_dest_station', 'out_for_delivery'].includes(status)
        || pending === 'dest_receipt'),
    delivery: ['at_dest_station', 'out_for_delivery'].includes(status),
  };
}
function presentShipment(row, cfg, roles = null, viewerUserId = null) {
  if (!row) return null;
  const {
    pickup_code_hash, idempotency_key, idempotency_fingerprint,
    pending_handoff_by, mail_box_id, mail_cursor_created, mail_delivery_route_id, mail_destination_ciphertext,
    mail_split_linehaul_driver_id,mail_split_linehaul_pay_minor,mail_split_last_mile_pay_minor,...rest
  } = row;
  const privileged = !roles
    || roles.some((r) => ['admin', 'sender', 'recipient'].includes(r));
  const presented = {
    ...rest,
    mail_box_shipment: Boolean(mail_box_id),
    mail_delivery_mode: row.price_breakdown?.mailDelivery?.mode||'station',
    mail_product: row.price_breakdown?.mailProduct||'parcel',
    mail_delivery_window:mailDelivery.effectiveBooking(row)?{startsAt:mailDelivery.effectiveBooking(row).startsAt,endsAt:mailDelivery.effectiveBooking(row).endsAt}:null,
    station_pickup_only:Boolean(row.hub_marketplace_order_id||row.hub_marketplace_return_order_id||(mail_box_id&&!mail_delivery_route_id)),
    mail_rebook_available:Boolean(roles?.includes('recipient')&&mailDelivery.canRebook(row)),
    mail_current_route_id:roles?.includes('recipient')?mail_delivery_route_id:null,
    mail_driver_release_token:(reliefStage(row)==='origin'&&roles?.some(r=>r==='driver'||r==='origin_station')
      ||reliefStage(row)==='replacement'&&roles?.some(r=>r==='driver'||r==='dest_station')
      ||reliefStage(row)==='split'&&roles?.includes('driver'))?releaseAssignmentToken(row):null,
    mail_driver_release_stage:reliefStage(row),
    mail_driver_split_preview:reliefStage(row)==='split'&&roles?.includes('driver')?mailSplitAmounts(row):null,
    total_minor: Number(row.total_minor),
    declared_value_minor: Number(row.declared_value_minor),
    insurance_minor: Number(row.insurance_minor),
    sender_paid_minor: Number(row.sender_paid_minor || 0),
    sender_reweigh_due_minor: senderReweighDueMinor(row),
    recipient_fee_minor: Number(row.recipient_fee_minor || 0),
    prepaid_funded_minor: Number(row.prepaid_funded_minor || 0),
    driver_bond_hold_minor: Number(row.driver_bond_hold_minor || 0),
    storage_fee_paid_minor: Number(row.storage_fee_paid_minor || 0),
    storage_fee_paid: storageFeeMinor(cfg, row) <= 0
      && Number(row.storage_fee_paid_minor || 0) > 0,
    storage_fee_due_minor: storageFeeMinor(cfg, row),
    storage_hold_expired: storageHoldExpired(cfg, row),
    // Privacy: who initiated a pending handoff is never exposed as
    // an account id. The viewer only learns whether it was them,
    // which is all the confirm action needs.
    pending_handoff_by_me: Boolean(row.pending_handoff
      && viewerUserId && pending_handoff_by === viewerUserId),
    driver_never_cash: true,
  };
  const destination=mailDelivery.revealDestination(row,roles,viewerUserId);
  if(destination)presented.mail_destination=destination;
  if (privileged) {
    if (mail_box_id && roles?.includes('sender') && !roles.includes('admin')) {
      delete presented.recipient_user_id;
      delete presented.recipient_phone;
      delete presented.origin_owner_id;
      delete presented.dest_owner_id;
    }
    return presented;
  }
  const stage = custodianStage(row, roles);
  const current = stage.origin || stage.driver || stage.dest;
  const keep = new Set(['id', 'tracking_code', 'status', 'service_type',
    'currency', 'weight_grams', 'actual_weight_grams', 'origin_station_id',
    'dest_station_id', 'origin_station_name', 'dest_station_name', 'pending_handoff', 'pending_handoff_by_me',
    'arrived_dest_at', 'delivered_at', 'created_at', 'updated_at', 'station_pickup_only','mail_driver_release_token','mail_driver_release_stage','mail_driver_split_preview',
    'escrow_state', 'driver_never_cash', 'mail_box_shipment','mail_delivery_mode','mail_product','mail_delivery_window','mail_destination']);
  if (current) {
    for (const k of ['contents_category', 'fragile', 'cold_chain',
      'exception_from_status']) keep.add(k);
  }
  if (stage.driver) {
    keep.add('declared_value_minor');
    keep.add('driver_bond_hold_minor');
  }
  if (stage.delivery && (stage.driver || stage.dest)) {
    keep.add('recipient_name');
    keep.add('landmark_note');
    keep.add('storage_fee_due_minor');
    keep.add('storage_hold_expired');
  }
  for (const key of Object.keys(presented)) {
    if (!keep.has(key)) delete presented[key];
  }
  return presented;
}

function createFingerprint(senderUserId, input, category, recipientFeeKeys) {
  const canonical = {
    senderUserId,
    recipientUserId: input.recipientUserId || null,
    recipientName: String(input.recipientName || '').trim(),
    recipientPhone: input.recipientPhone || null,
    originStationId: input.originStationId || null,
    destStationId: input.destStationId || null,
    serviceType: input.serviceType || 'station_station',
    paymentMode: input.paymentMode || 'credit_escrow',
    partnerReference: input.partnerReference || null,
    recipientFeeKeys,
    contentsCategory: category,
    weightGrams: input.weightGrams,
    declaredValueMinor: input.declaredValueMinor || 0,
    currency: String(input.currency || 'USD').toUpperCase(),
    urgency: input.urgency || 'standard',
    insurance: input.insurance !== false,
    fragile: Boolean(input.fragile),
    coldChain: Boolean(input.coldChain),
    landmarkNote: input.landmarkNote || null,
  };
  if (input.mailBoxCode != null) Object.assign(canonical,{mailBoxCode:input.mailBoxCode,mailBoxRevision:input.mailBoxRevision,mailQuoteHash:input.mailQuoteHash});
  if(input.businessMailItemId!=null)canonical.businessMailItemId=input.businessMailItemId;
  if(input.mailBoxCode!=null&&input.mailProduct==='letter')Object.assign(canonical,{mailProduct:'letter',sealedAttested:true});
  if(input.mailBoxCode!=null&&input.mailDeliveryMode&&input.mailDeliveryMode!=='station')canonical.mailDeliveryMode=input.mailDeliveryMode;
  if(input.hubOrderId!=null)Object.assign(canonical,{hubOrderId:input.hubOrderId,hubReturn:input.hubReturn===true,hubExpectedMinor:input.hubExpectedMinor});
  if(stationQuoteRevisionActivation.enabled&&stationQuoteRevision.scope(input)&&input.stationQuoteRevision!=null)canonical.stationQuoteRevision=input.stationQuoteRevision;
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

async function createShipment({ senderUserId, ...input }) {
  if (!senderUserId) fail('Sign in to send a parcel', 'parcel_auth_required', 401);
  const addressed = input.mailBoxCode != null;
  if (addressed) {
    mail.requireDomestic(input);
    input.mailBoxCode = mail.codeFor(mail.idFor(input.mailBoxCode));
    if (!Number.isInteger(input.mailBoxRevision) || input.mailBoxRevision < 1 || !/^[a-f0-9]{64}$/.test(String(input.mailQuoteHash||'')))
      fail('Obtain a fresh OxSteed Mail quote','mail_quote_required',409);
    // Ignore forged recipient and destination fields. Resolve internally after idempotency check.
    input.recipientName = 'OxSteed Box'; input.recipientPhone = null; input.recipientUserId = null; input.destStationId = null;
  }
  if((input.hubOrderId!=null)!==(/^hub-(ship|return):/.test(String(input.idempotencyKey||''))))fail('Hub shipment reference required','hub_commerce_shipment',400);
  const paymentMode = input.paymentMode || 'credit_escrow';
  if (paymentMode === 'cash' || input.cashOnDelivery) {
    fail('Drivers never carry cash. Pay in Credit or prepaid.', 'parcel_cash_refused');
  }
  if (!PAYMENT_MODES.includes(paymentMode)) fail('Unknown payment mode', 'parcel_payment_invalid');
  if (!input.idempotencyKey || typeof input.idempotencyKey !== 'string'
    || input.idempotencyKey.length < 8 || input.idempotencyKey.length > 160) {
    fail('Idempotency key is required', 'parcel_idempotency_required');
  }
  if(input.idempotencyKey.startsWith('mail-business-')&&!input.businessMailItemId)fail('Business Mail approval is required','mail_business_approval',403);
  if (!input.recipientName || !String(input.recipientName).trim()
    || String(input.recipientName).trim().length > 160) {
    fail('Recipient name is required', 'parcel_recipient_required');
  }
  // The pickup code is issued only to the authenticated recipient,
  // so every parcel names a recipient account; the sender can never
  // be their own recipient and collect with their own code.
  if (!addressed && !isUuid(input.recipientUserId || '')) {
    fail('The recipient OxSteed account is required so only they can receive the pickup code',
      'parcel_recipient_account_required');
  }
  if (input.recipientUserId === senderUserId) {
    fail('Sender and recipient must be different people', 'parcel_recipient_is_sender');
  }
  const recipientFeeKeys = [...new Set(input.recipientFeeKeys || [])];
  if (paymentMode === 'recipient_credit') {
    if (!recipientFeeKeys.length
      || recipientFeeKeys.some((k) => !(k in RECIPIENT_FEE_KEYS))) {
      fail('Recipient-pays needs named fees: handling_dest and/or insurance',
        'parcel_recipient_fees_required');
    }
  } else if (recipientFeeKeys.length) {
    fail('Named recipient fees only apply to recipient-pays', 'parcel_recipient_fees_invalid');
  }
  if (paymentMode === 'prepaid_partner'
    && (!input.partnerReference || !String(input.partnerReference).trim()
      || String(input.partnerReference).trim().length > 160)) {
    fail('Prepaid partner shipments need a partner reference', 'parcel_partner_reference_required');
  }
  if (!input.prohibitedAttested) {
    fail('Attest the parcel holds no prohibited items', 'parcel_attestation_required');
  }
  const category = normalizeCategory(input.contentsCategory || 'general');
  const fingerprint = createFingerprint(senderUserId, input, category, recipientFeeKeys);
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client, { bookingService: input.serviceType || 'station_station', lockForBooking: true });
    if (isProhibitedCategory(category, cfg)) {
      fail('This contents category cannot ship', 'parcel_prohibited_category');
    }
    // Serialize concurrent retries of the same creation intent so a
    // double submit replays instead of double-holding or 500ing on
    // the unique index.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
      [`parcel-create:${senderUserId}:${input.idempotencyKey}`]);
    const existing = await client.query(
      `SELECT * FROM logistics_shipments
        WHERE sender_user_id = $1 AND idempotency_key = $2 FOR UPDATE`,
      [senderUserId, input.idempotencyKey]);
    if(input.businessMailItemId!=null)await require('./oxsteedMailBusinessService').assertApprovedItem(client,{itemId:input.businessMailItemId,senderUserId,input,alreadyCreated:Boolean(existing.rows[0])});
    if (existing.rows[0]) {
      if(input.hubOrderId!=null)await require('./hubCommerceService').assertParcelInTransaction(client,{senderUserId,input,existing:existing.rows[0]});
      if (existing.rows[0].idempotency_fingerprint
        && existing.rows[0].idempotency_fingerprint !== fingerprint) {
        fail('Idempotency key was already used for a different parcel',
          'parcel_idempotency_conflict', 409);
      }
      return {
        shipment: presentShipment(existing.rows[0], cfg, ['sender'], senderUserId),
        replayed: true, pickupCodeRecipientOnly: true,
      };
    }
    requireColdBookingEvidence(input);
    // FX setters lock their rate before affected Station rows. Match that
    // order; hold the exact rate through booking rather than create a
    // station→rate inversion against the existing float-margin updater.
    const currency = String(input.currency || 'USD').toUpperCase();
    assertSupportedCurrency(currency);
    const bookingRate=await fxRateMicros(client,currency,{lock:true});
    let mailbox = null, origin, dest, booking=null, approvals={};
    if (addressed) {
      mailbox = await mail.resolve(client,{code:input.mailBoxCode,senderUserId,lock:true});
      if (mailbox.revision !== input.mailBoxRevision) fail('Recipient changed Station; obtain a new quote','mail_box_changed',409);
      input.recipientUserId=mailbox.user_id;
      origin=await mail.getStation(client,input.originStationId,{lock:true});
      dest=mailbox.station;
      approvals=await mail.requirePhysicalCapabilities(client,input);
      if(input.mailDeliveryMode&&input.mailDeliveryMode!=='station')assertServiceEnabled(cfg,'last_mile');
      booking=await mailDelivery.resolveBooking(client,mailbox,input,{lock:true});
    } else {
      const recipient = await client.query('SELECT id FROM users WHERE id = $1', [input.recipientUserId]);
      if (!recipient.rows[0]) fail('Recipient account not found', 'parcel_recipient_not_found', 404);
      [origin,dest]=await lockStationPair(client,input.originStationId,input.destStationId);
    }
    if (!origin || !dest) {
      fail('Choose a drop-off station and a pickup station', 'parcel_station_required');
    }
    for (const st of [origin, dest]) {
      if (st.status !== 'active') fail('Station is not active', 'parcel_station_inactive', 409);
    }
    const distanceKm = haversineKm(origin, dest);
    if (distanceKm == null) {
      fail('Station distance is unknown, so no honest price can be posted',
        'parcel_distance_unknown', 409);
    }
    const q = computeQuote(cfg, {
      distanceKm,
      weightGrams: input.weightGrams, urgency: input.urgency,
      declaredValueMinor: input.declaredValueMinor || 0,
      currency,
      serviceType: input.serviceType || 'station_station',
      insurance: input.insurance !== false,
      fxRateMicros: bookingRate,
    });
    if(addressed)applyMailQuote(q,input,booking,approvals,cfg);
    if (addressed && input.mailQuoteHash !== mailQuoteHash(q,mailbox,input))
      fail('OxSteed Mail quote changed; confirm a new quote','mail_quote_changed',409);
    if(stationQuoteRevisionActivation.enabled&&stationQuoteRevision.scope(input))stationQuoteRevision.verify(input.stationQuoteRevision,{senderUserId,input,origin,dest,config:cfg,configKeys:Object.keys(CONFIG_BOUNDS),quote:q});
    if(input.hubOrderId!=null)await require('./hubCommerceService').assertParcelInTransaction(client,{senderUserId,input,quote:q});
    const recipientFeeMinor = paymentMode === 'recipient_credit'
      ? recipientFeeTotal(q, recipientFeeKeys) : 0;
    if (paymentMode === 'recipient_credit' && recipientFeeMinor <= 0) {
      fail('The named recipient fees total zero; the sender pays instead',
        'parcel_recipient_fees_zero');
    }
    const senderPaidMinor = paymentMode === 'credit_escrow' ? q.totalMinor
      : paymentMode === 'recipient_credit' ? q.totalMinor - recipientFeeMinor : 0;
    const id = crypto.randomUUID();
    // Placeholder hash: no code exists until the recipient asks for
    // one, so nobody (sender included) can know it in advance.
    const placeholder = pickupCodeHash(id, crypto.randomBytes(32).toString('hex'));
    const escrowState = paymentMode === 'credit_escrow' ? 'held'
      : paymentMode === 'recipient_credit' ? 'pending_recipient' : 'pending_funding';
    const { rows } = await client.query(
      `INSERT INTO logistics_shipments
         (id, tracking_code, sender_user_id, recipient_user_id, recipient_name,
          recipient_phone, origin_station_id, dest_station_id, service_type,
          contents_category, weight_grams, declared_value_minor, currency,
          price_breakdown, total_minor, insurance_minor, payment_mode,
          partner_reference, escrow_state, pickup_code_hash,
          prohibited_attested, fragile, cold_chain, landmark_note, idempotency_key,
          idempotency_fingerprint, recipient_fee_keys, recipient_fee_minor,
          sender_paid_minor, mail_box_id, mail_delivery_route_id, mail_destination_ciphertext)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26, $27::jsonb,$28,$29,$30,$31,$32)
       RETURNING *`,
      [id, newTrackingCode(), senderUserId, input.recipientUserId,
        String(input.recipientName).trim(),
        input.recipientPhone ? String(input.recipientPhone).slice(0, 40) : null,
        origin.id, dest.id,
        input.serviceType || 'station_station', category, input.weightGrams,
        input.declaredValueMinor || 0, q.currency, JSON.stringify(q),
        q.totalMinor, q.insuranceMinor, paymentMode,
        input.partnerReference ? String(input.partnerReference).trim() : null,
        escrowState, placeholder, true, Boolean(input.fragile),
        Boolean(input.coldChain) || input.serviceType === 'cold_chain',
        input.landmarkNote ? String(input.landmarkNote).slice(0, 500) : null,
        input.idempotencyKey, fingerprint, JSON.stringify(recipientFeeKeys),
        recipientFeeMinor, senderPaidMinor, mailbox?.id || null,booking?.route.id||null,mailDelivery.encryptForShipment(booking,id)]);
    const shipment = rows[0];
    if(input.hubOrderId!=null){
      await client.query(input.hubReturn===true?'UPDATE logistics_shipments SET hub_marketplace_return_order_id=$2 WHERE id=$1':'UPDATE logistics_shipments SET hub_marketplace_order_id=$2 WHERE id=$1',[shipment.id,input.hubOrderId]);
      await require('./hubCommerceService').linkParcelInTransaction(client,{orderId:input.hubOrderId,shipmentId:shipment.id,reverse:input.hubReturn===true});
    }
    if (senderPaidMinor > 0) {
      await move(client, shipment, {
        fromUserId: senderUserId, amountMinor: senderPaidMinor,
        key: 'hold', reason: 'Logistics parcel escrow hold',
      });
      await escrowEntry(client, shipment, 'hold', senderPaidMinor, senderUserId, 'hold');
    }
    await custody(client, shipment.id, 'created', senderUserId, 'sender',
      origin.id, null);
    return {
      shipment: presentShipment(shipment, cfg, ['sender'], senderUserId), quote: q,
      recipientNamedFees: q.namedRecipientFees
        .filter((f) => recipientFeeKeys.includes(f.key)),
      pickupCodeRecipientOnly: true,
    };
  });
}

async function loadShipment(client, id, { forUpdate = false } = {}) {
  if (!isUuid(id || '')) fail('Shipment not found', 'parcel_not_found', 404);
  const { rows } = await client.query(
    `SELECT s.*,
            os.owner_user_id AS origin_owner_id, ds.owner_user_id AS dest_owner_id,
            os.name AS origin_station_name, ds.name AS dest_station_name,
            split.linehaul_driver_user_id AS mail_split_linehaul_driver_id,
            split.linehaul_pay_minor AS mail_split_linehaul_pay_minor, split.last_mile_pay_minor AS mail_split_last_mile_pay_minor
       FROM logistics_shipments s
       LEFT JOIN credit_stations os ON os.id = s.origin_station_id
       LEFT JOIN credit_stations ds ON ds.id = s.dest_station_id
       LEFT JOIN logistics_mail_driver_splits split ON split.shipment_id=s.id
      WHERE s.id = $1 ${forUpdate ? 'FOR UPDATE OF s' : ''}`, [id]);
  if (!rows[0]) fail('Shipment not found', 'parcel_not_found', 404);
  return rows[0];
}
function partyRoles(shipment, userId, isAdmin) {
  const roles = [];
  if (isAdmin) roles.push('admin');
  if (shipment.sender_user_id === userId) roles.push('sender');
  if (shipment.recipient_user_id === userId) roles.push('recipient');
  if (shipment.driver_user_id === userId) roles.push('driver');
  if (shipment.origin_owner_id === userId) roles.push('origin_station');
  if (shipment.dest_owner_id === userId) roles.push('dest_station');
  return roles;
}
function hasParcelFinancialInterest(shipment, userId) {
  // Releasing custody ends driver access, but the first driver still has
  // a share of the delivery pay and cannot act as an independent reviewer.
  return partyRoles(shipment, userId, false).length > 0
    || (shipment.mail_split_linehaul_driver_id != null
      && shipment.mail_split_linehaul_driver_id === userId);
}
function partyRole(shipment, userId, isAdmin) {
  return partyRoles(shipment, userId, isAdmin)[0] || null;
}
// D-2289: a station owner cannot also drive a parcel touching their
// own station. Every custody handoff is two-sided (the receiver
// confirms, never the initiator), so the same person on both sides
// strands the parcel at dispatch or destination receipt until an
// admin intervenes. Block at offer and accept time instead of
// weakening the confirm rule.
function isStationOwnerDriver(shipment, userId) {
  return Boolean(userId) && (shipment.origin_owner_id === userId
    || shipment.dest_owner_id === userId);
}
async function getShipment({ shipmentId, userId, isAdmin = false }) {
  const cfg = await getConfig();
  const shipment = await loadShipment(pool, shipmentId);
  const roles = partyRoles(shipment, userId, isAdmin);
  if (!roles.length) fail('Shipment not found', 'parcel_not_found', 404);
  const events = await pool.query(
    `SELECT event_type, actor_role, station_id, note, created_at
       FROM logistics_custody_events WHERE shipment_id = $1 ORDER BY created_at`,
    [shipmentId]);
  const entries = await pool.query(
    `SELECT kind, amount_minor, currency, payee_user_id, created_at
       FROM logistics_escrow_entries WHERE shipment_id = $1 ORDER BY created_at`,
    [shipmentId]);
  const privileged = roles.some(
    (r) => ['admin', 'sender', 'recipient'].includes(r));
  return {
    shipment: presentShipment(shipment, cfg, roles, userId), userId, role: roles[0], roles,
    // Custodians get the timeline shape, not customer notes, and
    // never the money ledger.
    custody: privileged ? events.rows : events.rows.map((e) => ({
      event_type: e.event_type, actor_role: e.actor_role,
      station_id: e.station_id, created_at: e.created_at,
      note: ['exception', 'returned'].includes(e.event_type) ? e.note : null,
    })),
    escrow: privileged
      ? entries.rows.map((e) => ({ ...e, payee_user_id: shipment.mail_box_id && roles.includes('sender') && !roles.includes('admin') && e.payee_user_id === shipment.recipient_user_id ? null : e.payee_user_id, amount_minor: Number(e.amount_minor) }))
      : [],
  };
}
async function listMine({ userId, mailRole=null, cursor=null }) {
  const cfg = await getConfig();
  const allowed=['mail','sender','recipient','station'];
  if(mailRole!=null&&!allowed.includes(mailRole)) fail('Mail filter is invalid','mail_filter_invalid');
  let before=null;
  if(cursor!=null){
    if(!mailRole||typeof cursor!=='string'||cursor.length>220)fail('Mail cursor is invalid','mail_cursor_invalid');
    try{
      before=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));
      if(!Array.isArray(before)||before.length!==2||typeof before[0]!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(before[0])||!Number.isFinite(Date.parse(before[0]))||new Date(before[0]).toISOString().slice(0,19)!==before[0].slice(0,19)||!isUuid(before[1]))throw Error();
    }catch{fail('Mail cursor is invalid','mail_cursor_invalid');}
  }
  const rolesSql={
    mail:"",
    sender:" AND s.sender_user_id=$1",
    recipient:" AND s.recipient_user_id=$1",
    station:" AND (os.owner_user_id=$1 OR ds.owner_user_id=$1)",
  };
  const params=[userId];
  let condition=mailRole?" AND s.mail_box_id IS NOT NULL"+rolesSql[mailRole]:"";
  if(before){params.push(...before);condition+=" AND (s.created_at,s.id)<($2::timestamptz,$3::uuid)";}
  const { rows } = await pool.query(
    `SELECT s.*, os.owner_user_id AS origin_owner_id, ds.owner_user_id AS dest_owner_id,
            os.name AS origin_station_name, ds.name AS dest_station_name,
            split.linehaul_driver_user_id AS mail_split_linehaul_driver_id,
            split.linehaul_pay_minor AS mail_split_linehaul_pay_minor, split.last_mile_pay_minor AS mail_split_last_mile_pay_minor,to_char(s.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS mail_cursor_created
       FROM logistics_shipments s
       LEFT JOIN credit_stations os ON os.id = s.origin_station_id
       LEFT JOIN credit_stations ds ON ds.id = s.dest_station_id
       LEFT JOIN logistics_mail_driver_splits split ON split.shipment_id=s.id
      WHERE (s.sender_user_id = $1 OR s.recipient_user_id = $1
         OR s.driver_user_id = $1 OR os.owner_user_id = $1 OR ds.owner_user_id = $1)
         ${condition}
      ORDER BY s.created_at DESC,s.id DESC LIMIT ${mailRole?101:100}`, params);
  const visible=rows.slice(0,100);
  const last=visible[visible.length-1];
  const nextMailCursor=mailRole&&rows.length>100?Buffer.from(JSON.stringify([last.mail_cursor_created,last.id])).toString('base64url'):null;
  return {
    userId, nextMailCursor,
    shipments: visible.map((r) => ({
      ...presentShipment(r, cfg, partyRoles(r, userId, false), userId),
      roles: partyRoles(r, userId, false),
    })),
  };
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
  return { ...shipment, ...rows[0] };
}
// Funding gate shared by intake, dispatch, and delivery: a parcel
// never enters custody, and escrow never releases, against money
// that has not actually been held or verified.
function assertFunded(shipment) {
  if (shipment.payment_mode === 'prepaid_partner'
    && Number(shipment.prepaid_funded_minor || 0) < Number(shipment.total_minor)) {
    fail('Prepaid partner funding has not been verified for this parcel',
      'parcel_prepaid_unfunded', 402);
  }
  if (shipment.payment_mode === 'recipient_credit'
    && (!shipment.recipient_consent_at
      || Number(shipment.recipient_consent_minor) !== Number(shipment.recipient_fee_minor))) {
    fail('The recipient has not consented to the named fees yet',
      'parcel_recipient_consent_required', 409);
  }
  const funded = Number(shipment.sender_paid_minor || 0)
    + Number(shipment.prepaid_funded_minor || 0)
    + Number(shipment.recipient_fee_minor || 0);
  if (funded !== Number(shipment.total_minor)) {
    if (senderReweighDueMinor(shipment) > 0) {
      fail('The sender has not consented to the exact reweigh top-up yet',
        'parcel_sender_consent_required', 409);
    }
    fail('Parcel escrow is not fully funded', 'parcel_escrow_unfunded', 402);
  }
}
async function assertNoOpenClaim(client, shipmentId) {
  const { rows } = await client.query(
    `SELECT id FROM logistics_parcel_claims
      WHERE shipment_id = $1 AND ${claimOutcome.pendingPredicate()} LIMIT 1`, [shipmentId]);
  if (rows[0]) {
    fail('An open claim holds this parcel until it is decided',
      'parcel_claim_open', 409);
  }
}

// Recipient consents to the exact named-fee amount, before intake.
async function recipientConsent({ shipmentId, userId, expectedAmountMinor }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    if (shipment.recipient_user_id !== userId) {
      fail('Only the recipient can consent to recipient fees', 'parcel_forbidden', 403);
    }
    if (shipment.payment_mode !== 'recipient_credit') {
      fail('This parcel has no recipient fees', 'parcel_recipient_fees_invalid', 409);
    }
    if (TERMINAL.includes(shipment.status)) {
      fail('This parcel is closed', 'parcel_transition_invalid', 409);
    }
    if (expectedAmountMinor != null
      && Number(expectedAmountMinor) !== Number(shipment.recipient_fee_minor)) {
      fail('The named fee amount changed; review the current amount before consenting',
        'parcel_recipient_consent_amount_mismatch', 409);
    }
    if (shipment.recipient_consent_at
      && Number(shipment.recipient_consent_minor) === Number(shipment.recipient_fee_minor)) {
      return { shipment: presentShipment(shipment, cfg, ['recipient'], userId), replayed: true };
    }
    const updated = await setStatus(client, shipment, shipment.status, {
      recipient_consent_at: new Date(),
      recipient_consent_minor: Number(shipment.recipient_fee_minor),
      escrow_state: shipment.escrow_state === 'disputed' ? 'disputed' : 'held',
    });
    await custody(client, shipment.id, 'recipient_consent', userId, 'recipient',
      shipment.dest_station_id, null);
    return { shipment: presentShipment(updated, cfg, ['recipient'], userId) };
  });
}
// Sender consents to the exact reweigh top-up, and only then is
// their wallet debited. Dispatch stays blocked until this lands.
async function senderConsent({ shipmentId, userId, expectedAmountMinor }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    if (shipment.sender_user_id !== userId) {
      fail('Only the sender can consent to the reweigh top-up',
        'parcel_forbidden', 403);
    }
    if (shipment.payment_mode === 'prepaid_partner') {
      fail('Prepaid top-ups are verified with the partner, not the sender',
        'parcel_sender_consent_invalid', 409);
    }
    const due = senderReweighDueMinor(shipment);
    if (due <= 0) {
      if (shipment.sender_consent_at
        && Number(expectedAmountMinor) === Number(shipment.sender_consent_minor)) {
        return { shipment: presentShipment(shipment, cfg, ['sender'], userId), replayed: true };
      }
      fail('No reweigh top-up is due on this parcel',
        'parcel_sender_consent_invalid', 409);
    }
    if (shipment.status !== 'dropped_off' || shipment.driver_user_id) {
      fail('The reweigh top-up can only be consented at origin before dispatch',
        'parcel_transition_invalid', 409);
    }
    if (Number(expectedAmountMinor) !== due) {
      fail('Consent must name the exact reweigh top-up amount',
        'parcel_sender_consent_amount_mismatch', 409);
    }
    await move(client, shipment, {
      fromUserId: shipment.sender_user_id, amountMinor: due,
      key: `reweigh-hold-${shipment.weight_grams}-${shipment.total_minor}`,
      reason: 'Logistics reweigh escrow top-up',
    });
    await escrowEntry(client, shipment, 'hold', due,
      shipment.sender_user_id,
      `reweigh-hold-${shipment.weight_grams}-${shipment.total_minor}`);
    const updated = await setStatus(client, shipment, shipment.status, {
      sender_paid_minor: Number(shipment.sender_paid_minor || 0) + due,
      sender_consent_at: new Date(),
      sender_consent_minor: due,
    });
    await custody(client, shipment.id, 'sender_consent', userId, 'sender',
      shipment.origin_station_id, null);
    return { shipment: presentShipment(updated, cfg, ['sender'], userId) };
  });
}
// The pickup code exists only when the recipient asks for it, is
// shown only to them, and rotates on every issue.
async function issuePickupCode({ shipmentId, userId }) {
  return withTransaction(pool, async (client) => {
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    if (shipment.recipient_user_id !== userId) {
      fail('Only the recipient can receive the pickup code', 'parcel_forbidden', 403);
    }
    if (TERMINAL.includes(shipment.status)) {
      fail('This parcel is closed', 'parcel_transition_invalid', 409);
    }
    const pickupCode = String(crypto.randomInt(100000, 1000000));
    await client.query(
      `UPDATE logistics_shipments
          SET pickup_code_hash = $2, pickup_attempts = 0,
              pickup_locked_until = NULL, updated_at = NOW()
        WHERE id = $1`,
      [shipment.id, pickupCodeHash(shipment.id, pickupCode)]);
    return { pickupCode, trackingCode: shipment.tracking_code };
  });
}
// Verified prepaid funding: an admin who is not a party confirms the
// partner payment arrived for the exact outstanding total. A
// reference typed by the sender funds nothing by itself.
async function confirmPrepaidFunding({ shipmentId, adminUserId, partnerReference, amountMinor }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    if (shipment.payment_mode !== 'prepaid_partner') {
      fail('This parcel is not prepaid through a partner', 'parcel_prepaid_invalid', 409);
    }
    if (hasParcelFinancialInterest(shipment, adminUserId)) {
      fail('A party to this parcel cannot verify its prepaid funding',
        'parcel_self_approve_forbidden', 403);
    }
    if (!partnerReference
      || String(partnerReference).trim() !== shipment.partner_reference) {
      fail('Partner reference does not match this parcel', 'parcel_partner_reference_mismatch');
    }
    const shortfall = Number(shipment.total_minor)
      - Number(shipment.prepaid_funded_minor || 0);
    if (shortfall <= 0) {
      return { shipment: presentShipment(shipment, cfg, ['admin'], adminUserId), replayed: true };
    }
    if (TERMINAL.includes(shipment.status)) {
      fail('This parcel is closed', 'parcel_transition_invalid', 409);
    }
    if (Number(amountMinor) !== shortfall) {
      fail('Verified funding must equal the exact outstanding total',
        'parcel_prepaid_amount_mismatch');
    }
    await escrowEntry(client, shipment, 'prepaid_funding', shortfall, null,
      `prepaid-funding-${Number(shipment.total_minor)}`);
    const updated = await setStatus(client, shipment, shipment.status, {
      prepaid_funded_minor: Number(shipment.total_minor),
      prepaid_funded_at: new Date(),
      prepaid_funded_by: adminUserId,
      escrow_state: shipment.escrow_state === 'disputed' ? 'disputed' : 'prepaid',
    });
    if (Number(shipment.insurance_minor) > 0
      && !['created'].includes(shipment.status)) {
      await escrowEntry(client, updated, 'insurance_pool',
        Number(shipment.insurance_minor), null, 'insurance-pool');
    }
    await custody(client, shipment.id, 'prepaid_funded', adminUserId, 'admin',
      shipment.origin_station_id, null);
    return { shipment: presentShipment(updated, cfg, ['admin'], adminUserId) };
  });
}

// Station intake: origin agent reweighs and inspects. A heavier
// parcel records the exact top-up due but debits nobody: the sender
// consents to that exact amount (senderConsent) or a non-party
// admin verifies the prepaid top-up, and dispatch stays blocked
// until funded. A lighter one refunds the difference to whoever
// funded it. Named recipient fees do not change on reweigh, so
// recipient consent stays valid.
async function intake({ shipmentId, userId, isAdmin = false, note,
  actualWeightGrams, contentsCategory, sealedIntact }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    if(shipment.hub_marketplace_order_id)await require('./hubCommerceService').assertHubIntakeInTransaction(client,shipment);
    const roles = partyRoles(shipment, userId, isAdmin);
    if (!roles.includes('origin_station') && !roles.includes('admin')) {
      fail('Only the origin station can intake this parcel', 'parcel_forbidden', 403);
    }
    requireColdReleaseEvidence(shipment);
    assertTransition(shipment, 'dropped_off');
    if(shipment.price_breakdown?.mailProduct==='letter'&&(sealedIntact!==true||(contentsCategory!=null&&normalizeCategory(contentsCategory)!=='documents')))fail('Verify the sealed envelope exterior before intake','mail_seal_required');
    assertFunded(shipment);
    if (contentsCategory != null
      && isProhibitedCategory(contentsCategory, cfg)) {
      fail('Inspection found a prohibited contents category',
        'parcel_prohibited_category');
    }
    const actual = actualWeightGrams == null
      ? shipment.weight_grams : actualWeightGrams;
    if (!Number.isSafeInteger(actual) || actual <= 0 || actual > 500000) {
      fail('Actual weight must be between 1 gram and 500 kg', 'parcel_weight_invalid');
    }
    const q = { ...(shipment.price_breakdown || {}) };
    if(shipment.price_breakdown?.mailProduct==='letter'&&actual>500)fail('Measured envelope exceeds sealed letter limit','mail_letter_invalid');
    if(shipment.mail_delivery_route_id){const {rows:[r]}=await client.query('SELECT max_weight_grams FROM oxsteed_mail_delivery_routes WHERE id=$1',[shipment.mail_delivery_route_id]);if(!r||actual>r.max_weight_grams)fail('Measured parcel exceeds booked route weight limit','mail_route_weight');}
    const kgDelta = Math.ceil(actual / 1000) - Math.ceil(shipment.weight_grams / 1000);
    const weightDelta = kgDelta * Number(q.perKgMinor || 0);
    const urgencyDelta = q.urgencyMinor > 0
      ? Math.round(weightDelta * ((q.mailUrgencyMultiplierBps??cfg.urgent_multiplier_bps) - 10000) / 10000) : 0;
    const totalDelta = weightDelta + urgencyDelta;
    const newTotal = Number(shipment.total_minor) + totalDelta;
    if (newTotal < Number(shipment.recipient_fee_minor || 0)) {
      fail('Reweighed total is below the consented recipient fees',
        'parcel_reweigh_invalid', 409);
    }
    const extra = {
      actual_weight_grams: actual,
      weight_grams: actual,
      total_minor: newTotal,
      price_breakdown: JSON.stringify({
        ...q,
        weightMinor: Number(q.weightMinor || 0) + weightDelta,
        urgencyMinor: Number(q.urgencyMinor || 0) + urgencyDelta,
        totalMinor: newTotal,
      }),
    };
    if (shipment.payment_mode === 'prepaid_partner') {
      if (totalDelta < 0) {
        // Overfunded by the reweigh: the excess is owed back to the
        // partner, recorded, never paid to the sender.
        await escrowEntry(client, shipment, 'partner_refund', -totalDelta, null,
          `partner-refund-reweigh-${newTotal}`);
        extra.prepaid_funded_minor = newTotal;
      }
      // Heavier: funded stays short and dispatch blocks until an
      // admin verifies the top-up.
    } else {
      const targetSenderPaid = newTotal - Number(shipment.recipient_fee_minor || 0);
      const senderDelta = targetSenderPaid - Number(shipment.sender_paid_minor || 0);
      if (senderDelta > 0) {
        // No debit without the sender consenting to this exact
        // amount. sender_paid stays short, so assertFunded blocks
        // driver offers, acceptance, and dispatch until consent.
        extra.sender_consent_at = null;
        extra.sender_consent_minor = null;
      } else if (senderDelta < 0) {
        await move(client, shipment, {
          toUserId: shipment.sender_user_id, amountMinor: -senderDelta,
          key: `reweigh-refund-${actual}-${newTotal}`,
          reason: 'Logistics reweigh escrow refund',
        });
        await escrowEntry(client, shipment, 'refund', -senderDelta,
          shipment.sender_user_id, `reweigh-refund-${actual}-${newTotal}`);
      }
      if (senderDelta <= 0) extra.sender_paid_minor = targetSenderPaid;
    }
    const updated = await setStatus(client, shipment, 'dropped_off', extra);
    // The insurance premium reaches the pool when custody starts.
    // Intake required the original total fully funded, and that
    // total already included the premium, so a heavier reweigh
    // whose transport top-up is still unpaid (sender consent or
    // prepaid partner verification pending) does not withhold the
    // pool entry: the parcel in custody is insured, and a cancel
    // that retains the premium has already credited the pool. A
    // recipient-paid premium reaches the pool at proof of delivery.
    const recipientPaysInsurance = (shipment.recipient_fee_keys || [])
      .includes('insurance');
    if (Number(shipment.insurance_minor) > 0 && !recipientPaysInsurance) {
      await escrowEntry(client, updated, 'insurance_pool',
        Number(shipment.insurance_minor), null, 'insurance-pool');
    }
    await custody(client, shipment.id, 'intake', userId, roles[0],
      shipment.origin_station_id, shipment.price_breakdown?.mailProduct==='letter'?'sealed_exterior_verified':note);
    if (actual !== shipment.weight_grams) {
      await custody(client, shipment.id, 'reweighed', userId, roles[0],
        shipment.origin_station_id,
        `declared ${shipment.weight_grams}g actual ${actual}g`);
    }
    return { shipment: presentShipment(updated, cfg, roles, userId) };
  });
}

// Driver bond is a real Credit hold: registering or raising a bond
// debits the driver wallet into treasury, lowering refunds the
// difference, and no reduction may cut below bond reserved by
// parcels the driver currently holds.
async function activeBondReservations(client, userId) {
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(driver_bond_hold_minor),0) AS reserved
       FROM logistics_shipments
      WHERE driver_user_id = $1
        AND status IN ('dropped_off','in_transit','at_dest_station',
                       'out_for_delivery','exception')`, [userId]);
  return Number(rows[0].reserved);
}
// Loss claims that hold the driver's bond: open, or decided but
// not yet paid (approved). Reduction is blocked while any exist,
// even above the active reservation, because a return can free the
// reservation before the claim is decided and the slash must still
// find the bond there (D-2292).
async function openLossClaimCount(client, userId) {
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS count
       FROM logistics_parcel_claims c
       JOIN logistics_shipments s ON s.id = c.shipment_id
      WHERE s.driver_user_id = $1 AND c.kind = 'loss'
        AND c.status IN ('open','approved')`, [userId]);
  return Number(rows[0].count);
}
async function registerDriver({ userId, vehicleType, serviceArea,
  bondMinor = 0, bondCurrency = 'USD', idempotencyKey = null }) {
  if (!['moto', 'car', 'truck', 'bicycle', 'foot'].includes(vehicleType || 'moto')) {
    fail('Unknown vehicle type', 'parcel_vehicle_invalid');
  }
  if (!Number.isSafeInteger(bondMinor) || bondMinor < 0 || bondMinor > 1000000000) {
    fail('Bond is invalid', 'parcel_bond_invalid');
  }
  const currency = String(bondCurrency || 'USD').toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) fail('Bond currency is invalid', 'parcel_bond_invalid');
  assertSupportedCurrency(currency);
  if (idempotencyKey != null && (typeof idempotencyKey !== 'string'
    || idempotencyKey.length < 8 || idempotencyKey.length > 160)) {
    fail('Bond idempotency key is invalid', 'parcel_idempotency_invalid');
  }
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify({
    vehicleType: vehicleType || 'moto', serviceArea: serviceArea || null,
    bondMinor, currency,
  })).digest('hex');
  return withTransaction(pool, async (client) => {
    // Serialize registration per driver before reading the profile:
    // SELECT ... FOR UPDATE locks nothing when no profile row exists
    // yet, so concurrent first registrations would each debit the
    // bond. The advisory lock makes the target-state update atomic,
    // and replaying the same target (or the same idempotency key)
    // moves no money twice.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
      [`parcel-bond-register:${userId}`]);
    const existing = await client.query(
      'SELECT * FROM logistics_driver_profiles WHERE user_id = $1 FOR UPDATE',
      [userId]);
    const prior = existing.rows[0] || null;
    const reserved = prior ? await activeBondReservations(client, userId) : 0;
    if (idempotencyKey && prior
      && prior.bond_idempotency_key === idempotencyKey) {
      if (prior.bond_idempotency_fingerprint !== fingerprint) {
        fail('Bond idempotency key was already used for a different bond',
          'parcel_idempotency_conflict', 409);
      }
      const { bond_idempotency_key: _k, bond_idempotency_fingerprint: _f,
        ...priorProfile } = prior;
      const openLossClaims = await openLossClaimCount(client, userId);
      return {
        driver: {
          ...priorProfile, bond_minor: Number(prior.bond_minor),
          bond_reserved_minor: reserved,
          bond_available_minor: Number(prior.bond_minor) - reserved,
          bond_reduction_blocked: openLossClaims > 0,
          open_loss_claims: openLossClaims,
        },
        replayed: true,
      };
    }
    const openLossClaims = await openLossClaimCount(client, userId);
    if (openLossClaims > 0 && isBondReduction(prior, bondMinor, currency)) {
      fail('Bond cannot be reduced while a loss claim on your parcels '
        + 'is open or decided but unpaid',
      'parcel_bond_reduction_blocked_claim', 409);
    }
    let moveSeq = 0;
    const bondMove = async (fromUserId, toUserId, amountMinor, cur, reason) => {
      if (amountMinor <= 0) return;
      moveSeq += 1;
      cashback.assertJournalPosted(await cashback.walletMove(client, {
        fromUserId, toUserId, amountMinor, currencyCode: cur,
        idempotencyKey: idempotencyKey
          ? `parcel-bond:${userId}:${idempotencyKey}:${moveSeq}`
          : `parcel-bond:${userId}:${crypto.randomUUID()}`,
        referenceType: 'logistics_driver_bond', referenceId: userId, reason,
      }));
    };
    if (prior && prior.bond_currency === currency) {
      if (bondMinor < reserved) {
        fail('Bond cannot drop below the amount reserved by parcels in custody',
          'parcel_bond_reserved', 409);
      }
      const diff = bondMinor - Number(prior.bond_minor);
      if (diff > 0) await bondMove(userId, null, diff, currency, 'Logistics driver bond hold');
      if (diff < 0) await bondMove(null, userId, -diff, currency, 'Logistics driver bond release');
    } else {
      if (reserved > 0) {
        fail('Bond currency cannot change while parcels reserve the bond',
          'parcel_bond_reserved', 409);
      }
      if (prior && Number(prior.bond_minor) > 0) {
        await bondMove(null, userId, Number(prior.bond_minor),
          prior.bond_currency, 'Logistics driver bond release');
      }
      if (bondMinor > 0) {
        await bondMove(userId, null, bondMinor, currency, 'Logistics driver bond hold');
      }
    }
    const { rows } = await client.query(
      `INSERT INTO logistics_driver_profiles
         (user_id, vehicle_type, service_area, bond_minor, bond_currency,
          bond_idempotency_key, bond_idempotency_fingerprint)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (user_id) DO UPDATE SET vehicle_type = EXCLUDED.vehicle_type,
         service_area = EXCLUDED.service_area, bond_minor = EXCLUDED.bond_minor,
         bond_currency = EXCLUDED.bond_currency,
         bond_idempotency_key = EXCLUDED.bond_idempotency_key,
         bond_idempotency_fingerprint = EXCLUDED.bond_idempotency_fingerprint,
         updated_at = NOW()
       RETURNING *`,
      [userId, vehicleType || 'moto', serviceArea || null, bondMinor, currency,
        idempotencyKey, idempotencyKey ? fingerprint : null]);
    const { bond_idempotency_key, bond_idempotency_fingerprint, ...profile }
      = rows[0];
    return {
      driver: {
        ...profile, bond_minor: Number(rows[0].bond_minor),
        bond_reserved_minor: reserved,
        bond_available_minor: Number(rows[0].bond_minor) - reserved,
        bond_reduction_blocked: openLossClaims > 0,
        open_loss_claims: openLossClaims,
      },
    };
  });
}
async function driverOffers({ userId }) {
  const cfg = await getConfig();
  const prof = await pool.query(
    'SELECT * FROM logistics_driver_profiles WHERE user_id = $1', [userId]);
  if (!prof.rows[0] || prof.rows[0].status !== 'active') {
    fail('Register as a driver first', 'parcel_driver_required', 403);
  }
  const reserved = await activeBondReservations(pool, userId);
  const available = Number(prof.rows[0].bond_minor) - reserved;
  const openLossClaims = await openLossClaimCount(pool, userId);
  const slashes = await pool.query(
    `SELECT c.id AS claim_id, c.bond_slash_minor, c.bond_slash_currency,
            c.decided_at, s.tracking_code
       FROM logistics_parcel_claims c
       JOIN logistics_shipments s ON s.id = c.shipment_id
      WHERE c.attributed_driver_user_id = $1 AND c.bond_slash_minor > 0
      ORDER BY c.decided_at DESC LIMIT 5`, [userId])
    .catch(() => ({ rows: [] }));
  const { rows } = await pool.query(
    `SELECT s.*, os.name AS origin_station_name, ds.name AS dest_station_name,
            os.owner_user_id AS origin_owner_id, ds.owner_user_id AS dest_owner_id,
            split.linehaul_driver_user_id AS mail_split_linehaul_driver_id,
            split.linehaul_pay_minor AS mail_split_linehaul_pay_minor, split.last_mile_pay_minor AS mail_split_last_mile_pay_minor
       FROM logistics_shipments s
       LEFT JOIN credit_stations os ON os.id = s.origin_station_id
       LEFT JOIN credit_stations ds ON ds.id = s.dest_station_id
       LEFT JOIN logistics_mail_driver_splits split ON split.shipment_id=s.id
      WHERE (s.status = 'dropped_off' OR (s.status='at_dest_station' AND s.mail_delivery_route_id IS NOT NULL AND split.shipment_id IS NOT NULL))
        AND s.driver_user_id IS NULL
        AND s.pending_handoff IS NULL
        AND s.sender_user_id <> $1 AND s.recipient_user_id <> $1
        AND (os.owner_user_id IS NULL OR os.owner_user_id <> $1)
        AND (ds.owner_user_id IS NULL OR ds.owner_user_id <> $1)
      ORDER BY s.created_at LIMIT 50`, [userId]);
  return {
    bondMinor: Number(prof.rows[0].bond_minor),
    bondReservedMinor: reserved,
    bondAvailableMinor: available,
    bondCurrency: prof.rows[0].bond_currency,
    bondReductionBlocked: openLossClaims > 0,
    openLossClaims,
    // Never summed across currencies: forfeitures group by the
    // currency they were slashed in.
    bondSlashedByCurrency: slashes.rows.reduce((acc, r) => {
      acc[r.bond_slash_currency] = (acc[r.bond_slash_currency] || 0)
        + Number(r.bond_slash_minor);
      return acc;
    }, {}),
    recentBondSlashes: slashes.rows.map((r) => ({
      claim_id: r.claim_id, tracking_code: r.tracking_code,
      amount_minor: Number(r.bond_slash_minor),
      currency: r.bond_slash_currency, decided_at: r.decided_at,
    })),
    offers: rows
      .filter((r) => {
        if(coldContainment.blocked(r))return false;
        if(mailDelivery.windowExpired(r))return false;
        try { assertFunded(r); } catch { return false; }
        return driverBondOk(cfg, prof.rows[0],
          Number(r.declared_value_minor), r.currency,
          r.price_breakdown && r.price_breakdown.fxRateMicros, available);
      })
      .map((r) => ({
        id: r.id, tracking_code: r.tracking_code, service_type: r.service_type,
        weight_grams: r.weight_grams, currency: r.currency,
        declared_value_minor: Number(r.declared_value_minor),
        required_bond_minor: requiredBondMinor(cfg,
          Number(r.declared_value_minor), r.currency,
          r.price_breakdown && r.price_breakdown.fxRateMicros),
        origin_station_name: r.mail_split_linehaul_driver_id?r.dest_station_name:r.origin_station_name,
        dest_station_name: r.dest_station_name,
        driver_pay_minor: r.mail_split_last_mile_pay_minor!=null?Number(r.mail_split_last_mile_pay_minor):Math.round(
          (Number(r.price_breakdown.baseMinor || 0)
            + Number(r.price_breakdown.distanceMinor || 0)
            + Number(r.price_breakdown.weightMinor || 0)
            + Number(r.price_breakdown.urgencyMinor || 0) + Number(r.price_breakdown.mailDeliveryMinor||0))
          * (r.price_breakdown.mailDriverShareBps??cfg.driver_share_bps) / 10000),
        mail_last_mile_only:r.mail_split_linehaul_driver_id!=null,
        mail_delivery_mode:r.price_breakdown?.mailDelivery?.mode||'station',
        mail_delivery_window:mailDelivery.effectiveBooking(r)?{startsAt:mailDelivery.effectiveBooking(r).startsAt,endsAt:mailDelivery.effectiveBooking(r).endsAt}:null,
        driver_never_cash: true,
      })),
  };
}
// Accepting an offer reserves bond and asks the origin station to
// confirm the handoff; custody moves only on that confirmation.
async function driverAccept({ shipmentId, userId }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const prof = await client.query(
      'SELECT * FROM logistics_driver_profiles WHERE user_id = $1 FOR UPDATE', [userId]);
    if (!prof.rows[0] || prof.rows[0].status !== 'active') {
      fail('Register as an active driver first', 'parcel_driver_required', 403);
    }
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    if (shipment.sender_user_id === userId || shipment.recipient_user_id === userId) {
      fail('Sender and recipient cannot drive their own parcel', 'parcel_forbidden', 403);
    }
    if (isStationOwnerDriver(shipment, userId)) {
      fail('A station owner cannot drive a parcel for their own station. '
        + 'Another driver must carry it so the station handoff can be '
        + 'confirmed by the other custodian.',
      'parcel_station_owner_driver', 403);
    }
    if (shipment.driver_user_id === userId
      && ['dispatch','last_mile_release'].includes(shipment.pending_handoff)) {
      requireColdReleaseEvidence(shipment);
      return { shipment: presentShipment(shipment, cfg, ['driver'], userId), replayed: true };
    }
    if(mailDelivery.windowExpired(shipment))fail('The delivery window ended; Station exception handling is required','mail_route_not_active');
    if (shipment.driver_user_id && shipment.driver_user_id !== userId) {
      fail('Another driver holds this parcel', 'parcel_driver_taken', 409);
    }
    const replacement=Boolean(shipment.status==='at_dest_station'&&shipment.mail_delivery_route_id&&shipment.mail_split_linehaul_driver_id);
    if ((!replacement&&shipment.status !== 'dropped_off') || shipment.pending_handoff) {
      fail('This parcel is not awaiting a driver', 'parcel_transition_invalid', 409);
    }
    requireColdReleaseEvidence(shipment);
    assertFunded(shipment);
    if(shipment.mail_box_id){
      if(!['held','prepaid'].includes(shipment.escrow_state))fail('Parcel escrow is not available','parcel_escrow_unfunded',409);
      await assertNoOpenClaim(client,shipment.id);
    }
    const required = requiredBondMinor(cfg,
      Number(shipment.declared_value_minor), shipment.currency,
      shipment.price_breakdown && shipment.price_breakdown.fxRateMicros);
    const reservedElsewhere = await activeBondReservations(client, userId)
      - (shipment.driver_user_id === userId
        ? Number(shipment.driver_bond_hold_minor || 0) : 0);
    const available = Number(prof.rows[0].bond_minor) - reservedElsewhere;
    if (!driverBondOk(cfg, prof.rows[0],
      Number(shipment.declared_value_minor), shipment.currency,
      shipment.price_breakdown && shipment.price_breakdown.fxRateMicros,
      available)) {
      fail('Declared value needs a higher available driver bond',
        'parcel_bond_insufficient', 403);
    }
    const updated = await setStatus(client, shipment, replacement?'at_dest_station':'dropped_off', {
      driver_user_id: userId,
      driver_bond_hold_minor: required,
      pending_handoff: replacement?'last_mile_release':'dispatch',
      pending_handoff_by: userId,
      pending_handoff_at: new Date(),
    });
    await custody(client, shipment.id, 'driver_accepted', userId, 'driver',
      replacement?shipment.dest_station_id:shipment.origin_station_id, replacement?'mail_last_mile_replacement':null);
    return { shipment: presentShipment(updated, cfg, ['driver'], userId) };
  });
}
async function arriveDest({ shipmentId, userId, isAdmin = false, note }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    const roles = partyRoles(shipment, userId, isAdmin);
    if (!roles.includes('driver') && !roles.includes('admin')) {
      fail('Only the assigned driver can record arrival for confirmation',
        'parcel_forbidden', 403);
    }
    const recoveryReturn=Boolean(shipment.mail_delivery_route_id&&shipment.status==='exception'&&shipment.exception_from_status==='out_for_delivery');
    if(recoveryReturn&&shipment.driver_user_id!==userId)fail('Only the assigned driver can return the parcel to Station custody','parcel_forbidden',403);
    if(!recoveryReturn)assertTransition(shipment, 'at_dest_station');
    if (shipment.pending_handoff) {
      fail('A handoff is already awaiting confirmation', 'parcel_handoff_pending', 409);
    }
    if (!shipment.dest_station_id) {
      fail('No destination station; start last mile instead', 'parcel_station_required');
    }
    const updated = await setStatus(client, shipment, shipment.status, {
      pending_handoff: 'dest_receipt',
      pending_handoff_by: userId,
      pending_handoff_at: new Date(),
    });
    await custody(client, shipment.id, 'handoff_pending', userId, roles[0],
      shipment.dest_station_id, note || 'dest_receipt');
    return { shipment: presentShipment(updated, cfg, roles, userId) };
  });
}
function assertAuthorizedLastMile(shipment,cfg){
  // Both Hub shipment legs are created on the Station-only purchase contract.
  // Neither a driver nor a generic parcel endpoint can change it to home delivery.
  if(shipment.hub_marketplace_order_id||shipment.hub_marketplace_return_order_id)
    fail('Hub shipment is reserved for Station collection','hub_station_pickup_required',409);
  if(shipment.mail_box_id&&!shipment.mail_delivery_route_id)
    fail('This Mail parcel is for Station pickup','mail_delivery_not_booked',409);
  assertFunded(shipment);
  if(!['held','prepaid'].includes(shipment.escrow_state))
    fail('Parcel escrow is not available for last-mile release','parcel_escrow_unfunded',409);
}
async function assertMailReleaseCustody(client,shipment,{requireActiveDriver=false}={}){
  if(!shipment.mail_delivery_route_id)return;
  if(shipment.status!=='at_dest_station'||!shipment.dest_station_id||!shipment.driver_user_id)
    fail('The destination Station and assigned driver must confirm custody','mail_delivery_driver_required',409);
  const {rows}=await client.query(`SELECT 1 FROM logistics_custody_events
    WHERE shipment_id=$1 AND station_id=$2 AND event_type='arrived_dest' LIMIT 1`,[shipment.id,shipment.dest_station_id]);
  if(!rows[0])fail('Confirmed destination receipt is required','parcel_dest_receipt_required',409);
  if(requireActiveDriver){
    const active=await client.query(`SELECT 1 FROM logistics_driver_profiles p JOIN users u ON u.id=p.user_id
      WHERE p.user_id=$1 AND p.status='active' AND u.is_active IS TRUE AND u.deleted_at IS NULL AND NOT COALESCE(u.is_banned,FALSE)`,[shipment.driver_user_id]);
    if(!active.rows[0])fail('Assigned driver is not currently eligible','parcel_driver_required',403);
  }
}
function mailSplitAmounts(shipment){
  const q=shipment.price_breakdown||{};
  const parts=[q.baseMinor,q.distanceMinor,q.weightMinor,q.urgencyMinor,q.mailDeliveryMinor].map(n=>Number(n??0));
  const share=q.mailDriverShareBps;
  if(!shipment.mail_delivery_route_id||!parts.every(n=>Number.isSafeInteger(n)&&n>=0)
    ||!Number.isSafeInteger(share)||share<1||share>10000||parts[4]<=0)return null;
  const linehaul=parts.slice(0,4).reduce((sum,n)=>sum+n,0),total=linehaul+parts[4];
  if(!Number.isSafeInteger(total)||!Number.isSafeInteger(total*share))return null;
  const linehaulPayMinor=Math.round(linehaul*share/10000);
  const lastMilePayMinor=Math.round(total*share/10000)-linehaulPayMinor;
  return linehaulPayMinor>0&&lastMilePayMinor>0?{linehaulPayMinor,lastMilePayMinor}:null;
}
function reliefStage(shipment){
  const state=shipment.status==='exception'?shipment.exception_from_status:shipment.status;
  if(!shipment.mail_box_id||!shipment.driver_user_id)return null;
  if(state==='dropped_off'&&(!shipment.pending_handoff||shipment.pending_handoff==='dispatch'))return 'origin';
  if(shipment.status==='at_dest_station'&&shipment.mail_delivery_route_id
    &&(!shipment.pending_handoff||shipment.pending_handoff==='last_mile_release')){
    if(shipment.mail_split_linehaul_driver_id)return 'replacement';
    if(!shipment.pending_handoff&&mailSplitAmounts(shipment))return 'split';
  }
  return null;
}
function releaseAssignmentToken(shipment){
  if(!shipment.driver_user_id)return null;
  return crypto.createHash('sha256').update(JSON.stringify([shipment.id,shipment.driver_user_id,
    shipment.pending_handoff_at,shipment.updated_at])).digest('hex');
}
async function releaseMailDriver({shipmentId,userId,expectedAssignment,confirmSplit,
 expectedLinehaulMinor,expectedLastMileMinor}){
 return withTransaction(pool,async client=>{
  const cfg=await getConfig(client);
  const shipment=await loadShipment(client,shipmentId,{forUpdate:true});
  const roles=partyRoles(shipment,userId,false),stage=reliefStage(shipment);
  if(!roles.some(r=>['driver','origin_station','dest_station'].includes(r)))fail('Shipment not found','parcel_not_found',404);
  if(!stage||stage==='origin'&&!roles.some(r=>['driver','origin_station'].includes(r))
     ||stage==='replacement'&&!roles.some(r=>['driver','dest_station'].includes(r))
     ||stage==='split'&&!roles.includes('driver'))
    fail('Driver custody cannot be reassigned from this stage','mail_driver_release_unavailable',409);
  if(expectedAssignment!==releaseAssignmentToken(shipment))fail('Assignment changed; reload shipment','mail_driver_assignment_changed',409);
  await assertNoOpenClaim(client,shipment.id);
  const unpaid=await client.query("SELECT id FROM logistics_parcel_claims WHERE shipment_id=$1 AND status='approved' LIMIT 1",[shipment.id]);
  if(unpaid.rows[0])fail('An approved unpaid claim holds this parcel','parcel_claim_open',409);
  if(stage!=='origin'){
    assertFunded(shipment);
    if(!['held','prepaid'].includes(shipment.escrow_state))fail('Parcel escrow is not available','parcel_escrow_unfunded',409);
    // Destination receipt means physical custody returned to Station.
    // Neither an exception while in the driver's hands nor an unconfirmed
    // release can authorize a split.
    if(shipment.status!=='at_dest_station')fail('Confirm Station custody first','parcel_dest_receipt_required',409);
    await assertMailReleaseCustody(client,shipment);
  }
  if(stage==='split'){
    const amounts=mailSplitAmounts(shipment);
    if(confirmSplit!==true||!amounts||expectedLinehaulMinor!==amounts.linehaulPayMinor||expectedLastMileMinor!==amounts.lastMilePayMinor)
      fail('Review and affirm the exact existing compensation split','mail_driver_split_consent_required',409);
    // Share and fee are frozen in the paid quote. No actor can choose
    // a new fee or change the previous driver's entitlement.
    await client.query(`INSERT INTO logistics_mail_driver_splits
      (shipment_id,linehaul_driver_user_id,linehaul_pay_minor,last_mile_pay_minor) VALUES($1,$2,$3,$4)`,
      [shipment.id,userId,amounts.linehaulPayMinor,amounts.lastMilePayMinor]);
  }
  const updated=await setStatus(client,shipment,shipment.status,{driver_user_id:null,driver_bond_hold_minor:0,
   pending_handoff:null,pending_handoff_by:null,pending_handoff_at:null});
  await custody(client,shipment.id,'driver_released',userId,roles.includes('driver')?'driver':stage==='origin'?'origin_station':'dest_station',
    stage==='origin'?shipment.origin_station_id:shipment.dest_station_id,
    stage==='origin'?'released_before_dispatch':stage==='split'?'voluntary_linehaul_split':'released_before_last_mile');
  // Old driver's view is reduced after they release assignment.
  return {shipment:presentShipment(updated,cfg,partyRoles(updated,userId,false),userId)};
 },'mail_release_driver');
}
async function rebookMailShipment({shipmentId,userId,...input}){
 return withTransaction(pool,async client=>{
  const cfg=await getConfig(client);
  const shipment=await loadShipment(client,shipmentId,{forUpdate:true});
  if(shipment.recipient_user_id!==userId)fail('Shipment not found','parcel_not_found',404);
  const previousRecovery=shipment.price_breakdown?.mailDeliveryRecovery;
  if(input.consent===true&&previousRecovery?.routeId===input.routeId&&previousRecovery?.fromRouteId===input.expectedRouteId
    &&shipment.mail_delivery_route_id===input.routeId)return {shipment:presentShipment(shipment,cfg,['recipient'],userId),replayed:true};
  assertFunded(shipment);
  if(!['held','prepaid'].includes(shipment.escrow_state))fail('Parcel escrow is not available','parcel_escrow_unfunded',409);
  await assertNoOpenClaim(client,shipment.id);
  const unpaid=await client.query("SELECT id FROM logistics_parcel_claims WHERE shipment_id=$1 AND status='approved' LIMIT 1",[shipment.id]);
  if(unpaid.rows[0])fail('An approved unpaid claim holds this parcel','parcel_claim_open',409);
  const recovered=await mailDelivery.rebook(client,shipment,userId,input);
  const updated=await setStatus(client,shipment,shipment.status,{
   mail_delivery_route_id:recovered.routeId,mail_destination_ciphertext:recovered.encryptedDestination,
   price_breakdown:JSON.stringify({...shipment.price_breakdown,mailDeliveryRecovery:recovered.terms})
  });
  await custody(client,shipment.id,'mail_rebooked',userId,'recipient',shipment.dest_station_id,recovered.evidence);
  return {shipment:presentShipment(updated,cfg,['recipient'],userId)};
 },'mail_rebook_delivery');
}
async function outForDelivery({ shipmentId, userId, isAdmin = false }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    const roles = partyRoles(shipment, userId, isAdmin);
    if(shipment.mail_box_id&&!roles.some(r=>['driver','dest_station','admin'].includes(r)))fail('Shipment not found','parcel_not_found',404);
    if(!roles.some(r=>['driver','dest_station','admin'].includes(r)))fail('Only a custodian can start last mile','parcel_forbidden',403);
    assertAuthorizedLastMile(shipment,cfg);
    await assertNoOpenClaim(client,shipment.id);
    if(shipment.mail_delivery_route_id){
      await assertMailReleaseCustody(client,shipment,{requireActiveDriver:true});
      await mailDelivery.checkRelease(client,shipment);
    }
    if (shipment.status === 'in_transit') {
      // Driver already holds custody; a destination station parcel
      // must be received by that station first.
      if (shipment.dest_station_id) {
        fail('Destination station must confirm receipt first',
          'parcel_dest_receipt_required', 409);
      }
      if (!roles.includes('driver') && !roles.includes('admin')) {
        fail('Only the assigned driver can start last mile', 'parcel_forbidden', 403);
      }
      requireColdReleaseEvidence(shipment);
      const updated = await setStatus(client, shipment, 'out_for_delivery');
      await custody(client, shipment.id, 'out_for_delivery', userId, roles[0],
        shipment.dest_station_id, null);
      return { shipment: presentShipment(updated, cfg, roles, userId) };
    }
    assertTransition(shipment, 'out_for_delivery');
    if (!roles.includes('driver') && !roles.includes('dest_station')
      && !roles.includes('admin')) {
      fail('Only the driver or destination station can start last mile',
        'parcel_forbidden', 403);
    }
    if (shipment.pending_handoff) {
      fail('A handoff is already awaiting confirmation', 'parcel_handoff_pending', 409);
    }
    requireColdReleaseEvidence(shipment);
    const updated = await setStatus(client, shipment, shipment.status, {
      pending_handoff: 'last_mile_release',
      pending_handoff_by: userId,
      pending_handoff_at: new Date(),
    });
    await custody(client, shipment.id, 'handoff_pending', userId, roles[0],
      shipment.dest_station_id, 'last_mile_release');
    return { shipment: presentShipment(updated, cfg, roles, userId) };
  });
}
// Two-sided handoff: the receiver confirms, never the initiator.
async function confirmHandoff({ shipmentId, userId, isAdmin = false, sealedIntact }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    const roles = partyRoles(shipment, userId, isAdmin);
    if(shipment.mail_box_id&&!roles.some(r=>['driver','origin_station','dest_station','admin'].includes(r)))fail('Shipment not found','parcel_not_found',404);
    const pending = shipment.pending_handoff;
    if (!pending) fail('No handoff is awaiting confirmation', 'parcel_handoff_none', 409);
    if(shipment.price_breakdown?.mailProduct==='letter'&&sealedIntact!==true)fail('Verify the sealed envelope exterior before handoff','mail_seal_required');
    if (shipment.pending_handoff_by === userId) {
      fail('The other custodian must confirm this handoff. If you are '
        + 'both the station owner and the driver, contact support so '
        + 'an admin can confirm it.',
      'parcel_handoff_self_confirm', 403);
    }
    const clear = {
      pending_handoff: null, pending_handoff_by: null, pending_handoff_at: null,
    };
    let updated;
    if (pending === 'dispatch') {
      if (!roles.includes('origin_station') && !roles.includes('admin')) {
        fail('Only the origin station can confirm dispatch', 'parcel_forbidden', 403);
      }
      requireColdReleaseEvidence(shipment);
      assertTransition(shipment, 'in_transit');
      if(mailDelivery.windowExpired(shipment))fail('The delivery window ended; recover the booking before dispatch','mail_route_not_active',409);
      assertFunded(shipment);
      updated = await setStatus(client, shipment, 'in_transit', clear);
      await custody(client, shipment.id, 'dispatched', userId, roles[0],
        shipment.origin_station_id, null);
    } else if (pending === 'dest_receipt') {
      if (!roles.includes('dest_station') && !roles.includes('admin')) {
        fail('Only the destination station can confirm receipt', 'parcel_forbidden', 403);
      }
      const recoveryReturn=Boolean(shipment.mail_delivery_route_id&&shipment.status==='exception'&&shipment.exception_from_status==='out_for_delivery');
      if(recoveryReturn){
        if(!roles.includes('dest_station')||shipment.pending_handoff_by!==shipment.driver_user_id)fail('The destination Station must confirm physical return','parcel_forbidden',403);
      }else assertTransition(shipment, 'at_dest_station');
      updated = await setStatus(client, shipment, 'at_dest_station', {
        ...clear, arrived_dest_at:shipment.arrived_dest_at||new Date(),exception_from_status:null,
      });
      await custody(client, shipment.id, 'arrived_dest', userId, roles[0],
        shipment.dest_station_id, null);
      if(coldContainment.blocked(shipment)){
        // Record the actual receiving custodian before containment.
        // No delivery, settlement, disposal or invented quality clearance.
        updated=await setStatus(client,updated,'exception',{exception_from_status:'at_dest_station'});
        await custody(client,shipment.id,'exception',userId,'system',shipment.dest_station_id,coldContainment.reason);
      } else if (shipment.cold_chain) {
        const hours = (Date.now() - new Date(shipment.created_at).getTime()) / 3600000;
        if (hours > cfg.cold_chain_max_hours) {
          updated = await setStatus(client, updated, 'exception', {
            exception_from_status: 'at_dest_station',
          });
          await custody(client, shipment.id, 'exception', userId, 'system',
            shipment.dest_station_id, 'cold_chain_time_exceeded');
        }
      }
    } else if (pending === 'last_mile_release') {
      assertAuthorizedLastMile(shipment,cfg);
      await assertNoOpenClaim(client,shipment.id);
      if(shipment.mail_delivery_route_id){
        await assertMailReleaseCustody(client,shipment,{requireActiveDriver:true});
        await mailDelivery.checkRelease(client,shipment);
      }
      const initiatorWasDriver = shipment.pending_handoff_by === shipment.driver_user_id;
      const initiatorWasDest = shipment.pending_handoff_by === shipment.dest_owner_id;
      const ok = roles.includes('admin')
        || (initiatorWasDriver ? roles.includes('dest_station')
          : initiatorWasDest ? roles.includes('driver')
            : roles.includes('driver') || roles.includes('dest_station'));
      const mailCustodianOk=!shipment.mail_delivery_route_id||(initiatorWasDriver&&roles.includes('dest_station'))||(initiatorWasDest&&roles.includes('driver'));
      if (!ok||!mailCustodianOk) {
        fail('The other custodian must confirm last-mile release',
          'parcel_forbidden', 403);
      }
      requireColdReleaseEvidence(shipment);
      assertTransition(shipment, 'out_for_delivery');
      updated = await setStatus(client, shipment, 'out_for_delivery', clear);
      await custody(client, shipment.id, 'out_for_delivery', userId, roles[0],
        shipment.dest_station_id, null);
    } else {
      fail('Unknown pending handoff', 'parcel_handoff_none', 409);
    }
    await custody(client, shipment.id, 'handoff_confirmed', userId, roles[0],
      null, pending);
    return { shipment: presentShipment(updated, cfg, roles, userId) };
  });
}
async function markException({ shipmentId, userId, isAdmin = false, note }) {
  if (!note) fail('An exception needs a reason the customer can read', 'parcel_exception_reason_required');
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    const roles = partyRoles(shipment, userId, isAdmin);
    const custodian = roles.some((r) => ['driver', 'origin_station',
      'dest_station', 'admin'].includes(r));
    if (!custodian) fail('Only a custodian can flag an exception', 'parcel_forbidden', 403);
    if (!['dropped_off', 'in_transit', 'at_dest_station', 'out_for_delivery']
      .includes(shipment.status)) {
      fail(`A ${shipment.status} parcel cannot enter exception`,
        'parcel_transition_invalid', 409);
    }
    const updated = await setStatus(client, shipment, 'exception', {
      exception_from_status: shipment.status,
      pending_handoff: null, pending_handoff_by: null, pending_handoff_at: null,
    });
    await custody(client, shipment.id, 'exception', userId, roles[0], null, shipment.price_breakdown?.mailProduct==='letter'?'sealed_envelope_exception':shipment.mail_delivery_route_id?'scheduled_delivery_exception':note);
    return { shipment: presentShipment(updated, cfg, roles, userId) };
  });
}
// Exception resumes only to the stage it left: no shortcut forward.
async function resumeException({ shipmentId, userId, isAdmin = false }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    const roles = partyRoles(shipment, userId, isAdmin);
    const custodian = roles.some((r) => ['driver', 'origin_station',
      'dest_station', 'admin'].includes(r));
    if (!custodian) fail('Only a custodian can resume this parcel', 'parcel_forbidden', 403);
    if (shipment.status !== 'exception' || !shipment.exception_from_status) {
      fail('This parcel is not in exception', 'parcel_transition_invalid', 409);
    }
    requireColdReleaseEvidence(shipment);
    if(mailDelivery.windowExpired(shipment))fail('Choose a new approved window or confirm return to Station custody','mail_route_not_active',409);
    const updated = await setStatus(client, shipment,
      shipment.exception_from_status, { exception_from_status: null });
    await custody(client, shipment.id, 'exception_resolved', userId, roles[0],
      null, shipment.exception_from_status);
    return { shipment: presentShipment(updated, cfg, roles, userId) };
  });
}
// Return to sender: custody closes, escrow stays held/disputed for
// the claim or admin refund decision, never a silent auto-refund.
async function returnShipment({ shipmentId, userId, isAdmin = false, note }) {
  if (!note) fail('A return needs a reason the customer can read', 'parcel_return_reason_required');
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    const roles = partyRoles(shipment, userId, isAdmin);
    const custodian = roles.some((r) => ['driver', 'origin_station',
      'dest_station', 'admin'].includes(r));
    if (!custodian) fail('Only a custodian can return this parcel', 'parcel_forbidden', 403);
    requireColdReleaseEvidence(shipment);
    assertTransition(shipment, 'returned');
    const updated = await setStatus(client, shipment, 'returned', {
      pending_handoff: null, pending_handoff_by: null, pending_handoff_at: null,
      exception_from_status: null, escrow_state: 'disputed',
    });
    await custody(client, shipment.id, 'returned', userId, roles[0],
      shipment.dest_station_id, shipment.price_breakdown?.mailProduct==='letter'?'sealed_envelope_return':shipment.mail_delivery_route_id?'scheduled_delivery_return':note);
    return { shipment: presentShipment(updated, cfg, roles, userId) };
  });
}

async function releaseEscrow(client, cfg, shipment) {
  const q = shipment.price_breakdown || {};
  const transport = Number(q.baseMinor || 0) + Number(q.distanceMinor || 0)
    + Number(q.weightMinor || 0) + Number(q.urgencyMinor || 0) + Number(q.mailDeliveryMinor||0);
  const driverPay = shipment.driver_user_id
    ? Math.round(transport * (q.mailDriverShareBps??cfg.driver_share_bps) / 10000) : 0;
  const platformFee = transport - driverPay;
  let driverLegs=[['release_driver',driverPay,shipment.driver_user_id,'release-driver','Logistics driver pay on proof of delivery']];
  if(shipment.mail_split_linehaul_driver_id){
    const amounts=mailSplitAmounts(shipment);
    const linehaul=Number(shipment.mail_split_linehaul_pay_minor),lastMile=Number(shipment.mail_split_last_mile_pay_minor);
    if(!shipment.driver_user_id||!amounts||linehaul!==amounts.linehaulPayMinor||lastMile!==amounts.lastMilePayMinor||linehaul+lastMile!==driverPay)
      fail('Mail split entitlement does not match the funded quote','mail_driver_split_invalid',409);
    driverLegs=[
      ['release_driver',linehaul,shipment.mail_split_linehaul_driver_id,'release-driver-linehaul','Voluntary Mail linehaul entitlement on proof of delivery'],
      ['release_driver',lastMile,shipment.driver_user_id,'release-driver-last-mile','Accepted Mail last-mile entitlement on proof of delivery']
    ];
  }
  const legs = [
    ...driverLegs,
    ['release_origin_station', Number(q.handlingOriginMinor || 0), shipment.origin_owner_id, 'release-origin', 'Logistics origin station handling fee'],
    ['release_dest_station', Number(q.handlingDestMinor || 0), shipment.dest_owner_id, 'release-dest', 'Logistics destination station handling fee'],
  ];
  for (const [kind, amount, payee, key, reason] of legs) {
    if (amount > 0 && payee) {
      await move(client, shipment, { toUserId: payee, amountMinor: amount, key, reason });
      await escrowEntry(client, shipment, kind, amount, payee, key);
    } else if (amount > 0) {
      await escrowEntry(client, shipment, 'platform_fee', amount, null, `${key}-platform`);
    }
  }
  await escrowEntry(client, shipment, 'platform_fee', platformFee, null, 'platform-fee');
  // Premium entry is idempotent: sender/prepaid premiums landed at
  // intake, a recipient-paid premium lands here.
  await escrowEntry(client, shipment, 'insurance_pool',
    Number(shipment.insurance_minor), null, 'insurance-pool');
}

// Proof of delivery: destination agent or assigned driver presents
// the recipient-issued single-use pickup code. Escrow releases here
// and nowhere else, only against funded escrow.
async function deliver(args) {
  const out = await deliverInTransaction(args);
  if (out && out.pickupCodeInvalid) {
    fail('Pickup code does not match', 'parcel_pickup_code_invalid', 403);
  }
  return out;
}
async function deliverInTransaction({ shipmentId, userId, isAdmin = false, pickupCode, sealedIntact }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    const roles = partyRoles(shipment, userId, isAdmin);
    // Authorization before replay: a delivered parcel's details are
    // never returned to a non-party who knows the shipment id.
    if (!roles.length) fail('Shipment not found', 'parcel_not_found', 404);
    if (shipment.status === 'delivered') {
      return { shipment: presentShipment(shipment, cfg, roles, userId), replayed: true };
    }
    if (!roles.includes('driver') && !roles.includes('dest_station')
      && !roles.includes('admin')) {
      fail('Only the destination station or assigned driver can complete delivery',
        'parcel_forbidden', 403);
    }
    if((shipment.hub_marketplace_order_id||shipment.hub_marketplace_return_order_id||(shipment.mail_box_id&&!shipment.mail_delivery_route_id))
      &&(shipment.status!=='at_dest_station'||shipment.dest_owner_id!==userId))
      fail('Station pickup requires destination Station custody and operator','parcel_station_pickup_required',403);
    if(shipment.price_breakdown?.mailProduct==='letter'&&sealedIntact!==true)fail('Verify the sealed envelope exterior before delivery','mail_seal_required');
    if(shipment.mail_delivery_route_id&&(!roles.includes('driver')||shipment.driver_user_id!==userId||shipment.status!=='out_for_delivery'))fail('Scheduled Mail requires confirmed assigned-driver delivery','mail_delivery_driver_required',403);
    requireColdReleaseEvidence(shipment);
    assertTransition(shipment, 'delivered');
    if (shipment.pending_handoff) {
      fail('A handoff is awaiting confirmation', 'parcel_handoff_pending', 409);
    }
    assertFunded(shipment);
    await assertNoOpenClaim(client, shipment.id);
    const paidLoss = await client.query(
      `SELECT id FROM logistics_parcel_claims
        WHERE shipment_id = $1 AND kind = 'loss' AND status = 'paid' LIMIT 1`,
      [shipment.id]);
    if (paidLoss.rows[0]) {
      fail('A paid loss claim closed this parcel; delivery cannot also release escrow',
        'parcel_claim_paid_loss', 409);
    }
    if (storageHoldExpired(cfg, shipment)) {
      fail('Storage hold period ended; the return procedure applies',
        'parcel_storage_hold_expired', 409);
    }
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
    const storageDue = storageFeeMinor(cfg, shipment);
    if (storageDue > 0) {
      fail('Storage fee is due before pickup', 'parcel_storage_fee_due', 402);
    }
    if (shipment.payment_mode === 'recipient_credit'
      && Number(shipment.recipient_fee_minor) > 0) {
      await move(client, shipment, {
        fromUserId: shipment.recipient_user_id,
        amountMinor: Number(shipment.recipient_fee_minor),
        key: 'recipient-hold', reason: 'Logistics named recipient fees at pickup',
      });
      await escrowEntry(client, shipment, 'recipient_hold',
        Number(shipment.recipient_fee_minor), shipment.recipient_user_id,
        'recipient-hold');
    }
    if(shipment.hub_marketplace_order_id)await require('./hubCommerceService').confirmHubCollectionInTransaction(client,shipment,userId);
    if(shipment.hub_marketplace_return_order_id)await require('./hubCommerceService').confirmHubReturnDeliveryInTransaction(client,shipment,userId);
    await releaseEscrow(client, cfg, shipment);
    const updated = await setStatus(client, shipment, 'delivered', {
      delivered_at: new Date(), escrow_state: 'released',
      pickup_attempts: 0, pickup_locked_until: null,
    });
    if (shipment.driver_user_id) {
      await client.query(
        `UPDATE logistics_driver_profiles
            SET completed_runs = completed_runs + 1, updated_at = NOW()
          WHERE user_id = $1`, [shipment.driver_user_id]);
    }
    await custody(client, shipment.id, 'delivered', userId, roles[0],
      shipment.dest_station_id, null);
    return { shipment: presentShipment(updated, cfg, roles, userId) };
  });
}
async function payStorageFee({ shipmentId, userId }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    if (![shipment.sender_user_id, shipment.recipient_user_id].includes(userId)) {
      fail('Only the sender or recipient can pay the storage fee', 'parcel_forbidden', 403);
    }
    if (TERMINAL.includes(shipment.status)) {
      fail('This parcel is closed; no storage fee can be charged',
        'parcel_transition_invalid', 409);
    }
    const due = storageFeeMinor(cfg, shipment);
    if (due <= 0) {
      return {
        shipment: presentShipment(shipment, cfg, partyRoles(shipment, userId, false), userId),
        storageFeeMinor: 0,
      };
    }
    const paidAfter = Number(shipment.storage_fee_paid_minor || 0) + due;
    const destPayee = shipment.dest_owner_id && shipment.dest_owner_id !== userId
      ? shipment.dest_owner_id : null;
    await move(client, shipment, {
      fromUserId: userId, toUserId: destPayee, amountMinor: due,
      key: `storage-${paidAfter}`, reason: 'Logistics storage fee',
    });
    await escrowEntry(client, shipment, 'storage_fee', due,
      destPayee, `storage-${paidAfter}`);
    const updated = await setStatus(client, shipment, shipment.status, {
      storage_fee_minor: paidAfter, storage_fee_paid_minor: paidAfter,
      storage_fee_paid: true,
    });
    await custody(client, shipment.id, 'storage_fee_paid', userId, 'payer',
      shipment.dest_station_id, null);
    return {
      shipment: presentShipment(updated, cfg, partyRoles(shipment, userId, false), userId),
      storageFeeMinor: due,
    };
  });
}
// Premium actually collected into the pool stays there on every
// escrow exit: the pool bore the risk, and refunding it while the
// insurance_pool entry still counts as collected would let claims
// pay out money already handed back. A recipient-paid premium was
// never in the sender's escrow, so it is not deducted from them.
function premiumRetainedMinor(shipment) {
  const recipientPaysInsurance = (shipment.recipient_fee_keys || [])
    .includes('insurance');
  if (recipientPaysInsurance) return 0;
  return Math.min(Number(shipment.insurance_minor || 0),
    Number(shipment.sender_paid_minor || 0)
      + Number(shipment.prepaid_funded_minor || 0));
}
// Cancel before intake: refund exactly who funded what. Sender
// escrow returns to the sender; verified prepaid funding is owed
// back to the partner (recorded, no wallet mint); unpaid recipient
// fees were never collected. The one in-custody exception is an
// unfunded reweigh still at origin with no driver: consent or
// partner top-up never came, so the parcel exits instead of
// stranding at the station. Other custody uses return/claim.
async function cancel({ shipmentId, userId, isAdmin = false }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    const roles = partyRoles(shipment, userId, isAdmin);
    if (!roles.includes('sender') && !roles.includes('admin')) {
      fail('Only the sender can cancel', 'parcel_forbidden', 403);
    }
    if(shipment.status!=='created')requireColdReleaseEvidence(shipment);
    const funded = Number(shipment.sender_paid_minor || 0)
      + Number(shipment.prepaid_funded_minor || 0)
      + Number(shipment.recipient_fee_minor || 0);
    const unfundedReweighAtOrigin = shipment.status === 'dropped_off'
      && !shipment.driver_user_id && !shipment.pending_handoff
      && funded < Number(shipment.total_minor);
    if (shipment.status !== 'created' && !unfundedReweighAtOrigin) {
      fail('Parcel is already in custody; use the return or claim path',
        'parcel_cancel_in_custody', 409);
    }
    await assertNoOpenClaim(client, shipment.id);
    const premium = shipment.status === 'created'
      ? 0 : premiumRetainedMinor(shipment);
    // Retained premium must be pool-credited exactly once. Intake
    // posts it; this idempotent entry closes any row that reached
    // cancel without one, so the pool balance always matches the
    // premium withheld from the refund.
    if (premium > 0) {
      await escrowEntry(client, shipment, 'insurance_pool', premium,
        null, 'insurance-pool');
    }
    const senderPaid = Math.max(0,
      Number(shipment.sender_paid_minor || 0) - premium);
    if (senderPaid > 0) {
      await move(client, shipment, {
        toUserId: shipment.sender_user_id, amountMinor: senderPaid,
        key: 'refund', reason: 'Logistics parcel cancellation refund',
      });
      await escrowEntry(client, shipment, 'refund', senderPaid,
        shipment.sender_user_id, 'refund');
    }
    const prepaidFunded = Math.max(0,
      Number(shipment.prepaid_funded_minor || 0)
        - (Number(shipment.sender_paid_minor || 0) > 0 ? 0 : premium));
    if (prepaidFunded > 0) {
      await escrowEntry(client, shipment, 'partner_refund', prepaidFunded, null,
        'partner-refund-cancel');
    }
    const updated = await setStatus(client, shipment, 'cancelled', {
      escrow_state: 'refunded', sender_paid_minor: 0, prepaid_funded_minor: 0,
    });
    await custody(client, shipment.id, 'cancelled', userId, roles[0], null, null);
    return { shipment: presentShipment(updated, cfg, roles, userId) };
  });
}

const CLAIM_STATUSES = Object.freeze({
  loss: ['dropped_off', 'in_transit', 'at_dest_station', 'out_for_delivery', 'exception'],
  damage: ['dropped_off', 'in_transit', 'at_dest_station', 'out_for_delivery',
    'exception', 'delivered', 'returned'],
  delay: ['in_transit', 'at_dest_station', 'out_for_delivery', 'exception', 'delivered'],
});
// Insurance is a paid product: a parcel shipped without insurance,
// or whose premium was never collected (a recipient-paid premium
// on a parcel lost before pickup), has no claim on the pool other
// senders funded. A prepaid premium was inside the verified
// original total and reaches the pool at intake, so an unpaid
// reweigh transport top-up does not strip cover in custody.
async function assertInsured(client, shipment) {
  const premium = Number(shipment.insurance_minor || 0);
  if (premium <= 0) {
    fail('This parcel was shipped without insurance, so no claim can open',
      'parcel_claim_uninsured', 409);
  }
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(amount_minor),0) AS collected
       FROM logistics_escrow_entries
      WHERE shipment_id = $1 AND kind = 'insurance_pool'`, [shipment.id]);
  if (Number(rows[0].collected) < premium) {
    fail('The insurance premium for this parcel was never collected',
      'parcel_claim_uninsured', 409);
  }
}
async function openClaim({ shipmentId, userId, kind, amountMinor, evidence }) {
  if (!['loss', 'damage', 'delay'].includes(kind)) fail('Unknown claim kind', 'parcel_claim_kind_invalid');
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) fail('Claim amount is invalid', 'parcel_claim_amount_invalid');
  if (!evidence || !String(evidence).trim()) {
    fail('A claim needs evidence the reviewer can check', 'parcel_claim_evidence_required');
  }
  return withTransaction(pool, async (client) => {
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    if (![shipment.sender_user_id, shipment.recipient_user_id].includes(userId)) {
      fail('Only the sender or recipient can claim', 'parcel_forbidden', 403);
    }
    if (!CLAIM_STATUSES[kind].includes(shipment.status)) {
      fail(`A ${kind} claim cannot open while the parcel is ${shipment.status}`,
        'parcel_claim_status_invalid', 409);
    }
    await assertInsured(client, shipment);
    // Serialize against bond reduction for the assigned driver, so
    // a loss claim and a bond withdrawal cannot race past each
    // other (D-2292). Same lock registerDriver and decideClaim take.
    if (shipment.driver_user_id) {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
        [`parcel-bond-register:${shipment.driver_user_id}`]);
    }
    const cap = Number(shipment.declared_value_minor) + Number(shipment.total_minor);
    const existing = await client.query(
      `SELECT COALESCE(SUM(amount_minor) FILTER
                (WHERE status IN ('open','approved','paid')),0) AS committed,
              COUNT(*) FILTER (WHERE ${claimOutcome.pendingPredicate()} AND kind = $2) AS open_same
         FROM logistics_parcel_claims WHERE shipment_id = $1`,
      [shipmentId, kind]);
    if (Number(existing.rows[0].open_same) > 0) {
      fail('An open claim of this kind already exists for this parcel',
        'parcel_claim_duplicate', 409);
    }
    if (Number(existing.rows[0].committed) + amountMinor > cap) {
      fail('Claims exceed declared value plus shipping paid', 'parcel_claim_too_large');
    }
    let rows;
    try {
      ({ rows } = await client.query(
        `INSERT INTO logistics_parcel_claims
           (shipment_id, claimant_user_id, kind, amount_minor, currency, evidence)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [shipmentId, userId, kind, amountMinor, shipment.currency,
          String(evidence).trim().slice(0, 2000)]));
    } catch (err) {
      if (err && err.code === '23505') {
        fail('An open claim of this kind already exists for this parcel',
          'parcel_claim_duplicate', 409);
      }
      throw err;
    }
    if (!TERMINAL.includes(shipment.status)) {
      await client.query(
        `UPDATE logistics_shipments SET escrow_state = 'disputed', updated_at = NOW()
          WHERE id = $1 AND escrow_state IN
            ('held','prepaid','pending_recipient','pending_funding')`,
        [shipmentId]);
    }
    await custody(client, shipmentId, 'claim_opened', userId, 'claimant', null, kind);
    return { claim: presentClaim(rows[0]) };
  });
}
function restoredEscrowState(shipment) {
  if (shipment.status === 'delivered') return 'released';
  if (shipment.status === 'cancelled') return 'refunded';
  if (['returned', 'lost'].includes(shipment.status)) return 'disputed';
  if (shipment.payment_mode === 'prepaid_partner') {
    return Number(shipment.prepaid_funded_minor || 0)
      >= Number(shipment.total_minor) ? 'prepaid' : 'pending_funding';
  }
  if (shipment.payment_mode === 'recipient_credit'
    && !shipment.recipient_consent_at) return 'pending_recipient';
  return 'held';
}
async function restoredEscrowAfterClaim(client, shipment) {
  if (claimOutcome.enabled() && shipment.escrow_state === 'refunded'
      && shipment.status !== 'cancelled') {
    if (!(await claimOutcome.closedReturnEscrow(client, shipment))) {
      fail('Final escrow resolution evidence is inconsistent; independent review is required',
        'parcel_claim_outcome_conflict', 409);
    }
    return 'refunded';
  }
  return restoredEscrowState(shipment);
}
// Claims pay only from premiums actually collected into the pool
// plus bond forfeitures credited to it, never above the pool cap
// on the pool-funded remainder, under a per-currency lock so
// concurrent decisions cannot both spend the same pool balance.
// No party to the parcel may decide its claim. A paid loss records
// an explicit attribution (D-2292): driver_custody slashes the
// reserved bond, capped at the claim, into the pool before the
// reservation frees, and only when the custody record supports it;
// station, unattributed, and exculpated losses free the bond.
async function decideClaim({ claimId, adminUserId, approve, note, attribution }) {
  if (claimOutcome.enabled() && typeof approve !== 'boolean') {
    fail('Select an explicit claim decision', 'parcel_claim_decision_invalid');
  }
  if (!isUuid(claimId || '')) fail('Claim not found', 'parcel_claim_not_found', 404);
  if (attribution != null && !LOSS_ATTRIBUTIONS.includes(attribution)) {
    fail('Unknown loss attribution', 'parcel_claim_attribution_invalid');
  }
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    // Strict candidate takes the same shipment-first lock ordering as
    // claim intake, return and escrow resolution. Recheck the exact claim
    // binding after acquiring that lock; the initial lookup is not evidence.
    let shipment;
    if (claimOutcome.enabled()) {
      const located = await client.query('SELECT shipment_id FROM logistics_parcel_claims WHERE id = $1', [claimId]);
      if (located.rows.length !== 1) fail('Claim not found', 'parcel_claim_not_found', 404);
      shipment = await loadShipment(client, located.rows[0].shipment_id, { forUpdate: true });
    }
    const { rows } = await client.query(
      'SELECT * FROM logistics_parcel_claims WHERE id = $1 FOR UPDATE', [claimId]);
    const claim = rows[0];
    if (!claim) fail('Claim not found', 'parcel_claim_not_found', 404);
    if (claim.status !== 'open') fail('Claim is already decided', 'parcel_claim_decided', 409);
    if (claimOutcome.enabled() && claim.shipment_id !== shipment.id) {
      fail('Claim custody changed; independent review is required', 'parcel_claim_outcome_conflict', 409);
    }
    if (!shipment) shipment = await loadShipment(client, claim.shipment_id, { forUpdate: true });
    if (hasParcelFinancialInterest(shipment, adminUserId)
      || claim.claimant_user_id === adminUserId) {
      fail('A party to this parcel cannot decide its claim',
        'parcel_self_approve_forbidden', 403);
    }
    if (attribution === 'driver_custody' && claim.kind !== 'loss') {
      fail('Only a loss claim can be attributed to driver custody; '
        + 'bond is never slashed for damage or delay',
      'parcel_claim_attribution_invalid');
    }
    if (claimOutcome.enabled() && (shipment.escrow_state === 'refunded' && shipment.status !== 'cancelled')) {
      // Validate final closure before any payout/bond changes, not only the
      // later state restoration after the final pending claim is decided.
      await restoredEscrowAfterClaim(client, shipment);
    }
    if (claimOutcome.enabled() && approve && !claimOutcome.currentPayableClaim(claim, shipment, CLAIM_STATUSES)) {
      fail('Claim conflicts with the current custody or financial record; independent review is required',
        'parcel_claim_outcome_conflict', 409);
    }
    if (!approve) {
      const upd = await client.query(
        `UPDATE logistics_parcel_claims SET status = 'denied', decided_by = $2,
           decision_note = $3, decided_at = NOW(), loss_attribution = $4
         WHERE id = $1 RETURNING *`,
        [claimId, adminUserId, note || null, attribution || null]);
      const stillOpen = await client.query(
        `SELECT id FROM logistics_parcel_claims
          WHERE shipment_id = $1 AND ${claimOutcome.pendingPredicate()} LIMIT 1`,
        [claim.shipment_id]);
      if (!stillOpen.rows[0]) {
        await client.query(
          `UPDATE logistics_shipments SET escrow_state = $2, updated_at = NOW()
            WHERE id = $1`,
          [claim.shipment_id, await restoredEscrowAfterClaim(client, shipment)]);
      }
      return { claim: presentClaim(upd.rows[0]) };
    }
    if (claim.kind === 'loss' && !attribution) {
      fail('A paid loss needs an explicit attribution: driver custody, '
        + 'station custody, unattributed, or exculpated',
      'parcel_claim_attribution_required');
    }
    await assertInsured(client, shipment);
    const amount = Number(claim.amount_minor);
    let slash = 0;
    let evidence = null;
    if (attribution === 'driver_custody') {
      if (!shipment.driver_user_id) {
        fail('No driver holds this parcel, so the loss cannot be '
          + 'attributed to driver custody',
        'parcel_bond_attribution_unsupported', 409);
      }
      // Same per-driver lock as bond registration: a reduction and
      // a slash serialize, so the bond cannot be withdrawn between
      // the evidence check and the forfeiture.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
        [`parcel-bond-register:${shipment.driver_user_id}`]);
      const events = await client.query(
        `SELECT event_type, actor_user_id, actor_role, created_at
           FROM logistics_custody_events
          WHERE shipment_id = $1 ORDER BY created_at, id`,
        [shipment.id]);
      evidence = bondCustodyEvidence(shipment, events.rows);
      if (!evidence.driverCustodySupported) {
        fail('The custody record does not put this parcel in the '
          + 'driver leg, so the bond cannot be slashed. Decide with '
          + 'the attribution the record supports.',
        'parcel_bond_attribution_unsupported', 409);
      }
      const prof = await client.query(
        'SELECT * FROM logistics_driver_profiles WHERE user_id = $1 FOR UPDATE',
        [shipment.driver_user_id]);
      if (!prof.rows[0]) {
        fail('The assigned driver has no bond profile to slash',
          'parcel_bond_profile_missing', 409);
      }
      // The held bond is treasury money in the bond currency and
      // the pool ledger is in the claim currency. Converting a
      // forfeiture across currencies at a posted rate would credit
      // the pool money the treasury does not hold in that currency,
      // so a mismatch fails closed instead of converting (D-2292).
      if (prof.rows[0].bond_currency !== claim.currency
        || shipment.currency !== claim.currency) {
        fail('Driver bond currency does not match the claim currency; '
          + 'the bond cannot be slashed into this pool',
        'parcel_bond_currency_mismatch', 409);
      }
      slash = bondSlashMinor({
        kind: claim.kind, attribution, claimAmountMinor: amount,
        reservedMinor: Number(shipment.driver_bond_hold_minor || 0),
        bondMinor: Number(prof.rows[0].bond_minor),
      });
    }
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',
      [`parcel-insurance-pool:${claim.currency}`]);
    const poolRows = await client.query(
      `SELECT COALESCE(SUM(amount_minor) FILTER
                (WHERE kind = 'insurance_pool'),0) AS premiums,
              COALESCE(SUM(amount_minor) FILTER
                (WHERE kind = 'bond_forfeiture'),0) AS forfeitures,
              COALESCE(SUM(amount_minor) FILTER
                (WHERE kind = 'claim_payout'),0) AS payouts
         FROM logistics_escrow_entries WHERE currency = $1`, [claim.currency]);
    const premiums = Number(poolRows.rows[0].premiums);
    const forfeitures = Number(poolRows.rows[0].forfeitures);
    const payouts = Number(poolRows.rows[0].payouts);
    // The slash funds part of this payout; the pool bears only the
    // remainder, and the cap and funded checks apply to that
    // remainder against the pool balance including forfeitures.
    const remainder = amount - slash;
    const cap = convertUsdMinor(cfg.insurance_pool_cap_minor_usd,
      claim.currency, await fxRateMicros(client, claim.currency),
      { ceil: false });
    if ((payouts - forfeitures) + remainder > cap) {
      fail('Claim exceeds the self-funded pool cap; partner underwriting decides above it',
        'parcel_claim_over_pool_cap', 409);
    }
    if (remainder > premiums + forfeitures - payouts) {
      fail('Claim exceeds premiums collected into the insurance pool',
        'parcel_claim_pool_unfunded', 409);
    }
    if (slash > 0) {
      // Credit the pool exactly once: the unique escrow key is
      // per claim, and a pre-existing entry aborts the whole
      // decision rather than debiting the bond a second time. The
      // bond money already sits in treasury from registration, so
      // slashing reduces the driver bond and credits the pool
      // ledger; the payout below is the only wallet move.
      const credited = await escrowEntry(client, shipment,
        'bond_forfeiture', slash, null, `bond-forfeiture-claim-${claim.id}`);
      if (!credited) {
        fail('This bond forfeiture was already credited to the pool',
          'parcel_bond_slash_replay', 409);
      }
      const debited = await client.query(
        `UPDATE logistics_driver_profiles
            SET bond_minor = bond_minor - $2,
                custody_breaks = custody_breaks + 1, updated_at = NOW()
          WHERE user_id = $1 AND bond_minor >= $2`,
        [shipment.driver_user_id, slash]);
      if (debited.rowCount !== 1) {
        fail('Driver bond no longer covers the forfeiture',
          'parcel_bond_insufficient', 409);
      }
      await custody(client, shipment.id, 'bond_slashed', adminUserId,
        'admin', null, `claim:${claim.id} ${slash} ${claim.currency}`);
    }
    await move(client, shipment, {
      toUserId: claim.claimant_user_id, amountMinor: amount,
      key: `claim-${claim.id}`, reason: 'Logistics insurance claim payout',
    });
    await escrowEntry(client, shipment, 'claim_payout', amount,
      claim.claimant_user_id, `claim-${claim.id}`);
    const upd = await client.query(
      `UPDATE logistics_parcel_claims SET status = 'paid', decided_by = $2,
         decision_note = $3, decided_at = NOW(), loss_attribution = $4,
         bond_slash_minor = $5, bond_slash_currency = $6,
         attributed_driver_user_id = $7
       WHERE id = $1 RETURNING *`,
      [claimId, adminUserId, note || null, attribution || null, slash,
        slash > 0 ? claim.currency : null,
        attribution === 'driver_custody' ? shipment.driver_user_id : null]);
    if (claim.kind === 'loss' && !TERMINAL.includes(shipment.status)) {
      // A paid loss closes custody honestly as lost: the driver bond
      // reservation frees (after any slash above), delivery can
      // never also release escrow, and escrow waits disputed for
      // admin resolution.
      await setStatus(client, shipment, 'lost', {
        pending_handoff: null, pending_handoff_by: null,
        pending_handoff_at: null, exception_from_status: null,
        escrow_state: 'disputed', driver_bond_hold_minor: 0,
      });
      await custody(client, shipment.id, 'lost', adminUserId, 'admin',
        null, 'paid_loss_claim');
    } else {
      const stillOpen = await client.query(
        `SELECT id FROM logistics_parcel_claims
          WHERE shipment_id = $1 AND ${claimOutcome.pendingPredicate()} LIMIT 1`,
        [claim.shipment_id]);
      if (!stillOpen.rows[0]) {
        await client.query(
          `UPDATE logistics_shipments SET escrow_state = $2, updated_at = NOW()
            WHERE id = $1`,
          [claim.shipment_id, await restoredEscrowAfterClaim(client, shipment)]);
      }
      if (claim.kind === 'loss') {
        // Already-terminal parcel (for example returned after the
        // claim opened): the reservation is freed or slashed, never
        // left recorded as still held.
        await client.query(
          `UPDATE logistics_shipments SET driver_bond_hold_minor = 0,
             updated_at = NOW() WHERE id = $1`, [claim.shipment_id]);
      }
    }
    return {
      claim: presentClaim(upd.rows[0]),
      bondSlashMinor: slash, poolRemainderMinor: remainder,
      bondEvidence: evidence,
    };
  });
}
function presentClaim(row) {
  return {
    ...row,
    amount_minor: Number(row.amount_minor),
    bond_slash_minor: Number(row.bond_slash_minor || 0),
  };
}
// Escrow exit for returned and paid-loss parcels: a non-party admin
// resolves the held escrow back to whoever funded it. Sender escrow
// returns to the sender, verified prepaid funding is owed back to
// the partner (recorded, never minted to the sender), unpaid
// recipient fees were never collected, and the collected premium
// stays in the pool. Idempotent: a resolved parcel replays.
async function resolveEscrow({ shipmentId, adminUserId, note }) {
  return withTransaction(pool, async (client) => {
    const cfg = await getConfig(client);
    const shipment = await loadShipment(client, shipmentId, { forUpdate: true });
    if (hasParcelFinancialInterest(shipment, adminUserId)) {
      fail('A party to this parcel cannot resolve its escrow',
        'parcel_self_approve_forbidden', 403);
    }
    if (shipment.escrow_state === 'refunded') {
      if (claimOutcome.enabled() && !(await claimOutcome.closedReturnEscrow(client, shipment))) {
        fail('Final escrow resolution evidence is inconsistent; independent review is required',
          'parcel_claim_outcome_conflict', 409);
      }
      return { shipment: presentShipment(shipment, cfg, ['admin'], adminUserId), replayed: true };
    }
    if (!['returned', 'lost'].includes(shipment.status)) {
      fail('Escrow resolves only for a returned or paid-loss parcel',
        'parcel_escrow_exit_invalid', 409);
    }
    await assertNoOpenClaim(client, shipment.id);
    const premium = premiumRetainedMinor(shipment);
    if (premium > 0) {
      await escrowEntry(client, shipment, 'insurance_pool', premium,
        null, 'insurance-pool');
    }
    const senderRefund = Math.max(0,
      Number(shipment.sender_paid_minor || 0) - premium);
    if (senderRefund > 0) {
      await move(client, shipment, {
        toUserId: shipment.sender_user_id, amountMinor: senderRefund,
        key: 'escrow-exit-refund',
        reason: 'Logistics escrow resolution refund',
      });
      await escrowEntry(client, shipment, 'refund', senderRefund,
        shipment.sender_user_id, 'escrow-exit-refund');
    }
    const partnerRefund = Math.max(0,
      Number(shipment.prepaid_funded_minor || 0)
        - (Number(shipment.sender_paid_minor || 0) > 0 ? 0 : premium));
    if (partnerRefund > 0) {
      await escrowEntry(client, shipment, 'partner_refund', partnerRefund,
        null, 'escrow-exit-partner-refund');
    }
    const updated = await setStatus(client, shipment, shipment.status, {
      escrow_state: 'refunded', sender_paid_minor: 0,
      prepaid_funded_minor: 0,
    });
    await custody(client, shipment.id, 'escrow_resolved', adminUserId,
      'admin', null, note ? String(note).slice(0, 500) : null);
    return {
      shipment: presentShipment(updated, cfg, ['admin'], adminUserId),
      senderRefundMinor: senderRefund, partnerRefundMinor: partnerRefund,
      premiumRetainedMinor: premium,
    };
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
    `SELECT c.*, s.tracking_code, s.status AS shipment_status,
            s.driver_user_id, s.driver_bond_hold_minor,
            s.pending_handoff, s.exception_from_status,
            s.origin_station_id, s.dest_station_id,
            p.bond_minor AS driver_bond_minor,
            p.bond_currency AS driver_bond_currency
       FROM logistics_parcel_claims c
       JOIN logistics_shipments s ON s.id = c.shipment_id
       LEFT JOIN logistics_driver_profiles p ON p.user_id = s.driver_user_id
      WHERE c.status = 'open' ORDER BY c.created_at LIMIT 50`);
  const claimEvents = claims.rows.length ? await pool.query(
    `SELECT shipment_id, event_type, actor_role, created_at
       FROM logistics_custody_events
      WHERE shipment_id = ANY($1::uuid[]) ORDER BY created_at, id`,
    [[...new Set(claims.rows.map((c) => c.shipment_id))]])
    : { rows: [] };
  const eventsByShipment = new Map();
  for (const e of claimEvents.rows) {
    if (!eventsByShipment.has(e.shipment_id)) {
      eventsByShipment.set(e.shipment_id, []);
    }
    eventsByShipment.get(e.shipment_id).push(e);
  }
  const poolRows = await pool.query(
    `SELECT currency,
            COALESCE(SUM(amount_minor) FILTER (WHERE kind = 'insurance_pool'),0) AS premiums,
            COALESCE(SUM(amount_minor) FILTER (WHERE kind = 'claim_payout'),0) AS payouts,
            COALESCE(SUM(amount_minor) FILTER (WHERE kind = 'bond_forfeiture'),0) AS forfeitures,
            COALESCE(SUM(amount_minor) FILTER (WHERE kind = 'partner_refund'),0) AS partner_refunds
       FROM logistics_escrow_entries GROUP BY currency`);
  const held = await pool.query(
    `SELECT currency,
            COALESCE(SUM(sender_paid_minor + prepaid_funded_minor),0) AS held_minor,
            COUNT(*)::int AS count
       FROM logistics_shipments
      WHERE escrow_state IN ('held','prepaid','disputed','pending_recipient','pending_funding')
      GROUP BY currency`);
  const awaitingFunding = await pool.query(
    `SELECT id, tracking_code, partner_reference, total_minor,
            prepaid_funded_minor, currency, status, created_at
       FROM logistics_shipments
      WHERE payment_mode = 'prepaid_partner'
        AND prepaid_funded_minor < total_minor
        AND status NOT IN ('delivered','returned','cancelled','lost')
      ORDER BY created_at LIMIT 50`);
  const escrowExit = await pool.query(
    `SELECT id, tracking_code, status, payment_mode, currency,
            sender_paid_minor, prepaid_funded_minor, insurance_minor,
            recipient_fee_keys,
            created_at, updated_at
       FROM logistics_shipments
      WHERE status IN ('returned','lost') AND escrow_state = 'disputed'
      ORDER BY updated_at LIMIT 50`);
  const insurancePool = [];
  for (const r of poolRows.rows) {
    const rate = await fxRateMicros(pool, r.currency);
    insurancePool.push({
      currency: r.currency, premiumsMinor: Number(r.premiums),
      payoutsMinor: Number(r.payouts),
      bondForfeituresMinor: Number(r.forfeitures || 0),
      balanceMinor: Number(r.premiums) + Number(r.forfeitures || 0)
        - Number(r.payouts),
      partnerRefundsOwedMinor: Number(r.partner_refunds),
      capMinor: rate == null ? null : convertUsdMinor(
        cfg.insurance_pool_cap_minor_usd, r.currency, rate, { ceil: false }),
    });
  }
  return {
    config: cfg,
    byStatus: byStatus.rows,
    exceptions: exceptions.rows,
    openClaims: claims.rows.map((c) => {
      const evidence = bondCustodyEvidence(
        { ...c, status: c.shipment_status },
        eventsByShipment.get(c.shipment_id) || []);
      const currencyMismatch = Boolean(c.driver_user_id
        && c.driver_bond_currency && c.driver_bond_currency !== c.currency);
      return {
        ...presentClaim(c),
        driver_bond_hold_minor: Number(c.driver_bond_hold_minor || 0),
        driver_bond_minor: c.driver_bond_minor == null
          ? null : Number(c.driver_bond_minor),
        bond_evidence: evidence,
        bond_currency_mismatch: currencyMismatch,
        bond_slash_preview_minor: currencyMismatch ? 0 : bondSlashMinor({
          kind: c.kind, attribution: 'driver_custody',
          claimAmountMinor: Number(c.amount_minor),
          reservedMinor: Number(c.driver_bond_hold_minor || 0),
          bondMinor: Number(c.driver_bond_minor || 0),
        }),
      };
    }),
    insurancePool,
    escrowHeld: held.rows.map((r) => ({ ...r, held_minor: Number(r.held_minor) })),
    awaitingPrepaidFunding: awaitingFunding.rows.map((r) => ({
      ...r, total_minor: Number(r.total_minor),
      prepaid_funded_minor: Number(r.prepaid_funded_minor),
      shortfall_minor: Number(r.total_minor) - Number(r.prepaid_funded_minor),
    })),
    escrowExitQueue: escrowExit.rows.map((r) => ({
      id: r.id, tracking_code: r.tracking_code, status: r.status,
      payment_mode: r.payment_mode, currency: r.currency,
      sender_paid_minor: Number(r.sender_paid_minor),
      prepaid_funded_minor: Number(r.prepaid_funded_minor),
      insurance_minor: Number(r.insurance_minor),
      refundable_minor: Math.max(0, Number(r.sender_paid_minor)
        + Number(r.prepaid_funded_minor) - premiumRetainedMinor(r)),
      created_at: r.created_at, updated_at: r.updated_at,
    })),
  };
}

const releaseFence = require('./stationParcelReleaseFence');
module.exports = {
  DEFAULTS, CONFIG_BOUNDS, TRANSITIONS, RECIPIENT_FEE_KEYS,
  computeQuote, storageFeeMinor, storageAccruedMinor, driverBondOk,
  senderReweighDueMinor, presentShipment, isStationOwnerDriver,
  requiredBondMinor, isProhibitedCategory, normalizeCategory,
  LOSS_ATTRIBUTIONS, bondCustodyEvidence, bondSlashMinor, isBondReduction,
  convertUsdMinor, sanitizeConfig, haversineKm, getConfig, setConfig: releaseFence.wrap('parcelConfigWrite', setConfig),
  listStations, quote: releaseFence.wrap('parcelQuote', quote), createShipment: releaseFence.wrap('parcelCreate', createShipment), getShipment, listMine, trackPublic,
  recipientConsent, senderConsent, issuePickupCode, confirmPrepaidFunding, intake,
  registerDriver, driverOffers, driverAccept, releaseMailDriver, rebookMailShipment, arriveDest, outForDelivery,
  confirmHandoff, markException, resumeException, returnShipment, deliver,
  payStorageFee, cancel, openClaim, decideClaim, resolveEscrow, adminOverview,
};
