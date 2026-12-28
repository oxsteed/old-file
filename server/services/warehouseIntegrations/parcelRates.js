'use strict';

// Internal, read-only adapter contract. The composition root must pass the
// same authorized warehouse.manage principal as the Logistics room. Only
// measured package inputs come from the operator. No addresses or quotes.
const {createHash} = require('node:crypto');
const {uuid, shape, units, code, choice, fail} = require('../warehouseCustodyInput');
const {denomination} = require('../warehouseClientInput');
const {PLATFORM_CURRENCY_MINOR_UNITS} = require('../../utils/platformCurrencies');
const parcel = require('../oxsteedLogisticsService');

function valid(ok) {
  if (!ok) fail('rate');
}
function positive(n) {
  valid(Number.isSafeInteger(n) && n > 0);
  return n;
}

const fingerprint = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
function checkRequest(input) {
  const {requestId,...data} = input;
  valid(data.version === 1 && requestId === fingerprint(data) && data.decimals === denomination(data.currency)
    && PLATFORM_CURRENCY_MINOR_UNITS[data.currency] === data.decimals);
}
async function request(pool,actor,custodyId,measurements) {
  shape(measurements,['orderId','packageCode','originStationId','destinationStationId','lengthMm','widthMm',
    'heightMm','weightGrams','category','urgency','declaredValueMinor','insurance','currency']);
  const m = measurements;
  const {rows} = await pool.query(`SELECT s.id,s.country,o.id AS order_id,o.package_code
    FROM wms_merchant_scopes s JOIN wms_dispatch_grants a ON a.custody_id=s.id AND a.can_ship
    JOIN users u ON u.id=a.user_id AND u.is_active AND u.deleted_at IS NULL AND upper(trim(u.country))=s.country
    JOIN wms_out_status o ON o.custody_id=s.id AND o.state IN ('packed','staged')
    WHERE s.id=$1 AND u.id=$2 AND s.country=$3 AND o.id=$4 AND o.package_code=$5`,
  [uuid(custodyId),uuid(actor.userId),actor.country,uuid(m.orderId),code(m.packageCode)]);
  if (rows.length !== 1) fail('scope',404);
  const row = rows[0];
  const decimals = denomination(m.currency);
  valid(PLATFORM_CURRENCY_MINOR_UNITS[m.currency] === decimals && typeof m.insurance === 'boolean'
    && Number.isSafeInteger(m.declaredValueMinor) && m.declaredValueMinor >= 0 && m.declaredValueMinor <= 1e9
    && m.weightGrams <= 500000 && uuid(m.originStationId) !== uuid(m.destinationStationId)
    && !parcel.isProhibitedCategory(code(m.category)));
  const data = {version:1,custodyId:row.id,country:row.country,orderId:row.order_id,packageCode:row.package_code,
    originStationId:uuid(m.originStationId),destinationStationId:uuid(m.destinationStationId),
    lengthMm:positive(m.lengthMm),widthMm:positive(m.widthMm),heightMm:positive(m.heightMm),
    weightGrams:positive(m.weightGrams),category:code(m.category),urgency:choice(m.urgency,['standard','urgent']),
    insurance:m.insurance,declaredValueMinor:m.declaredValueMinor,currency:m.currency,decimals};
  return Object.freeze({...data,requestId:fingerprint(data)});
}

function current(offer,now) {
  const parse = iso => {
    valid(typeof iso === 'string' && Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString() === iso);
    return Date.parse(iso);
  };
  valid(parse(offer.quotedAt) <= now && now < parse(offer.expiresAt));
}

// Trusted adapter snapshots only, never an HTTP body. A carrier must supply
// an all-in total, a native currency and precision, provenance and expiry.
function compare(input,offers) {
  checkRequest(input);
  valid(Array.isArray(offers) && offers.length <= 50);
  const now = Date.now(), seen = new Set();
  return offers.map(o => {
    shape(o,['requestId','carrier','service','quoteId','rateVersion','currency','decimals','amountMinor',
      'quotedAt','expiresAt','allIn']);
    valid(o.requestId === input.requestId && o.currency === input.currency && o.decimals === input.decimals
      && o.allIn === true && denomination(o.currency) === o.decimals);
    for (const key of ['carrier','service','quoteId','rateVersion']) valid(code(o[key]) === o[key]);
    current(o,now);
    units(o.amountMinor);
    const identity = o.carrier+':'+o.quoteId;
    valid(!seen.has(identity));
    seen.add(identity);
    return Object.freeze({...o});
  }).sort((a,b) => {
    const difference = BigInt(a.amountMinor)-BigInt(b.amountMinor);
    const x = a.carrier+':'+a.quoteId, y = b.carrier+':'+b.quoteId;
    return difference === 0n ? (x < y ? -1 : 1) : difference < 0n ? -1 : 1;
  });
}

// Local merchant parcel adapter. No fallback if the trusted posted snapshot
// is incomplete. Delegate calculations and category policy to Logistics.
function oxsteedOffer(input,snapshot) {
  checkRequest(input);
  shape(snapshot,['requestId','quoteId','rateVersion','quotedAt','expiresAt','config','fxRateMicros',
    'origin','destination','currency']);
  const s = snapshot, cfg = s.config;
  valid(s.requestId === input.requestId && s.currency === input.currency && cfg?.enabled === true
    && cfg.merchant_enabled === true && Array.isArray(cfg.prohibited_categories)
    && cfg.prohibited_categories.every(v => typeof v === 'string')
    && !parcel.isProhibitedCategory(input.category,cfg)
    && require('../oxsteedCreditService').SUPPORTED_CREDIT_CURRENCIES.includes(input.currency));
  for (const [field,[min,max]] of Object.entries(parcel.CONFIG_BOUNDS)) {
    valid(Number.isSafeInteger(cfg[field]) && cfg[field] >= min && cfg[field] <= max);
  }
  valid(cfg.storage_hold_days >= cfg.storage_free_days);
  for (const [station,expected] of [[s.origin,input.originStationId],[s.destination,input.destinationStationId]]) {
    valid(station?.id === expected && station.status === 'active' && station.country === input.country
      && Number.isFinite(station.latitude) && Math.abs(station.latitude) <= 90
      && Number.isFinite(station.longitude) && Math.abs(station.longitude) <= 180);
  }
  valid(input.currency === 'USD' ? s.fxRateMicros === 1000000 : positive(s.fxRateMicros));
  const distanceKm = parcel.haversineKm(s.origin,s.destination);
  valid(Number.isFinite(distanceKm));
  const q = parcel.computeQuote(cfg,{...input,serviceType:'merchant',distanceKm,fxRateMicros:s.fxRateMicros});
  valid(Number.isSafeInteger(q.totalMinor) && q.totalMinor >= 0);
  return compare(input,[{requestId:input.requestId,carrier:'OXSTEED',service:'MERCHANT',
    quoteId:s.quoteId,rateVersion:s.rateVersion,currency:q.currency,decimals:input.decimals,
    amountMinor:String(q.totalMinor),quotedAt:s.quotedAt,expiresAt:s.expiresAt,allIn:true}])[0];
}
module.exports = {request,compare,oxsteedOffer};
