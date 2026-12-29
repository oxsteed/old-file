'use strict';

// Read-only integration evidence for the existing WMS ownership and pricing
// contracts. It deliberately does not create a rental entitlement, capacity
// resource, price, reservation or grant. A future writer must consume these
// canonical rows rather than creating a second ownership or pricing engine.
const AppError = require('../../utils/appError');

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const COUNTRY = /^[A-Z]{2}$/;
const CURRENCY = /^[A-Z]{3}$/;
const CAPACITY_CHANNELS = new Set(['pallet_rental', 'workstation_rental']);

function fail(code, status = 400) {
  throw new AppError('Capacity integration refused', status, `wms_${code}`);
}

function id(value, code = 'id') {
  if (typeof value !== 'string' || !UUID.test(value)) fail(code);
  return value.toLowerCase();
}

function contextInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('request');
  const mode = input.mode;
  if (!['operator', 'merchant'].includes(mode)) fail('mode');
  const actorId = id(input.actorId, 'actor');
  const custodyId = id(input.custodyId, 'custody');
  const country = typeof input.country === 'string' ? input.country.trim().toUpperCase() : '';
  if (!COUNTRY.test(country)) fail('country');
  return { mode, actorId, custodyId, country };
}

function project(row, mode) {
  return Object.freeze({
    mode,
    custodyId: row.custody_id,
    tenantId: row.tenant_id,
    clientId: row.client_id,
    warehouseId: Number(row.warehouse_id),
    warehouseCode: row.warehouse_code,
    country: row.country,
    ownerKind: row.owner_kind,
    businessId: row.business_id == null ? null : Number(row.business_id),
    operatorBusinessId: Number(row.operator_business_id),
    capacityEntitlement: 'not_defined',
  });
}

async function readCapacityAuthority(db, input) {
  if (!db || typeof db.query !== 'function') fail('database');
  const { mode, actorId, custodyId, country } = contextInput(input);
  const query = mode === 'operator'
    ? `SELECT c.id AS custody_id,c.tenant_id,c.client_id,c.warehouse_id,
          cl.owner_kind,cl.business_id,t.operator_business_id,
          w.code AS warehouse_code,w.country::text AS country
         FROM wms_assignments a
         JOIN wms_custodies c ON c.id=a.custody_id AND c.active
         JOIN wms_clients cl ON cl.id=c.client_id AND cl.tenant_id=c.tenant_id AND cl.active
         JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
         JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
         JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active
         JOIN users u ON u.id=a.user_id AND u.is_active AND u.deleted_at IS NULL
         LEFT JOIN businesses b ON b.id=cl.business_id AND b.is_active AND b.deleted_at IS NULL
        WHERE a.user_id=$1 AND c.id=$2 AND w.country::text=$3
          AND upper(trim(u.country))=$3 AND (cl.owner_kind='oxsteed' OR b.id IS NOT NULL)`
    : `SELECT c.id AS custody_id,c.tenant_id,c.client_id,c.warehouse_id,
          cl.owner_kind,cl.business_id,t.operator_business_id,
          w.code AS warehouse_code,w.country::text AS country
         FROM wms_custodies c
         JOIN wms_clients cl ON cl.id=c.client_id AND cl.tenant_id=c.tenant_id
            AND cl.active AND cl.owner_kind='merchant'
         JOIN businesses b ON b.id=cl.business_id AND b.is_active AND b.deleted_at IS NULL
         JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
         JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
         JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active
         JOIN wms_portal_grants g ON g.custody_id=c.id AND g.user_id=b.user_id AND g.can_request
         JOIN users u ON u.id=g.user_id AND u.is_active AND u.deleted_at IS NULL
        WHERE c.id=$1 AND b.user_id=$2 AND w.country::text=$3 AND upper(trim(u.country))=$3`;
  const params = mode === 'operator' ? [actorId, custodyId, country] : [custodyId, actorId, country];
  const { rows } = await db.query(query, params);
  if (!rows.length) fail('capacity_scope', 404);
  if (rows[0].country !== country) fail('capacity_scope', 404);
  return project(rows[0], mode);
}

async function readPricingAnchor(db, { channel, country, currency, at }) {
  if (!db || typeof db.query !== 'function') fail('database');
  if (!CAPACITY_CHANNELS.has(channel)) fail('capacity_channel', 400);
  if (typeof country !== 'string' || !COUNTRY.test(country)) fail('country');
  if (typeof currency !== 'string' || !CURRENCY.test(currency)) fail('currency');
  if (typeof at !== 'string' || !Number.isFinite(Date.parse(at))) fail('date');
  const { rows } = await db.query(
    `SELECT id,channel,version,status,country,currency,effective_from,effective_to,
            fee_type,rate_bps,max_rate_bps,flat_minor_usd,min_minor_usd,max_minor_usd
       FROM pricing_rules
      WHERE channel=$1 AND status IN ('active','superseded')
        AND (country IS NULL OR country=$2)
        AND (currency IS NULL OR currency=$3)
        AND effective_from <= $4::timestamptz
        AND (effective_to IS NULL OR effective_to > $4::timestamptz)
      ORDER BY (country IS NOT NULL) DESC,(currency IS NOT NULL) DESC,version DESC,id DESC
      LIMIT 1`, [channel, country, currency, at]);
  if (!rows.length) fail('capacity_pricing_unavailable', 409);
  // The existing registry row is an anchor only. It does not define a
  // capacity-unit price or rental entitlement, so callers may not turn it
  // into a price by convention.
  return Object.freeze({
    pricingRuleId: String(rows[0].id), pricingRuleVersion: Number(rows[0].version),
    channel: rows[0].channel, country: rows[0].country || null, currency: rows[0].currency || null,
    effectiveFrom: new Date(rows[0].effective_from).toISOString(),
    effectiveTo: rows[0].effective_to ? new Date(rows[0].effective_to).toISOString() : null,
    capacityAmountMinor: null, requiresCapacityRateContract: true,
  });
}

module.exports = { readCapacityAuthority, readPricingAnchor };
