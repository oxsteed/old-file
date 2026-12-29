'use strict';

// Staged PostgreSQL adapter for capacityReservationContracts.js. It is not
// mounted by the API and assumes the staged capacity-reservations.sql contract
// has been reviewed and installed by the caller. Every write is transactional:
// the resource row is locked before expiry, overlap accounting or insertion.
const AppError = require('../../utils/appError');
const { fingerprint } = require('./capacityReservationContracts');

const REQUIRED = ['reservationId', 'idempotencyKey', 'tenantId', 'facilityId', 'resourceId',
  'resourceKind', 'units', 'startsAt', 'endsAt', 'currency', 'priceMinor', 'pricingVersion'];
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const STATUSES = new Set(['held', 'confirmed', 'occupied', 'cancelled', 'expired', 'released']);
const TARGETS = Object.freeze({
  confirm: { held: 'confirmed' },
  occupy: { confirmed: 'occupied' },
  cancel: { held: 'cancelled', confirmed: 'cancelled' },
  expire: { held: 'expired' },
  release: { confirmed: 'released', occupied: 'released' },
});

function fail(code, status = 400) {
  throw new AppError('Capacity reservation persistence refused', status, `wms_${code}`);
}

function asRequest(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('request');
  const request = Object.fromEntries(REQUIRED.map(key => [key, input[key]]));
  // The pure contract remains the canonical validation boundary. It is called
  // with exactly the immutable request fields, excluding adapter-only options.
  const { reserveCapacity } = require('./capacityReservationContracts');
  try {
    reserveCapacity({
      resource: { id: request.resourceId, tenantId: request.tenantId, facilityId: request.facilityId,
        kind: request.resourceKind, totalUnits: request.units, currency: request.currency,
        priceMinor: request.priceMinor, pricingVersion: request.pricingVersion },
      request, reservations: [], now: request.startsAt,
    });
  } catch (error) {
    // The pure preflight deliberately checks capacity against a synthetic
    // resource. Ignore only that expected capacity result; all shape/scope,
    // currency and date errors remain refusals here.
    if (error?.code !== 'wms_capacity_unavailable') throw error;
  }
  return request;
}

function text(value) {
  return typeof value === 'string' ? value : String(value);
}

function rowToReservation(row, replayed = false) {
  if (!row || !STATUSES.has(row.status)) fail('reservation');
  return Object.freeze({
    id: text(row.id), idempotencyKey: text(row.idempotency_key),
    tenantId: text(row.tenant_id), facilityId: text(row.facility_id), resourceId: text(row.resource_id),
    resourceKind: row.resource_kind, units: text(row.units),
    startsAt: new Date(row.starts_at).toISOString(), endsAt: new Date(row.ends_at).toISOString(),
    currency: text(row.currency), priceMinor: text(row.price_minor),
    pricingVersion: Number(row.pricing_version), status: row.status,
    expiresAt: new Date(row.expires_at).toISOString(),
    cancellationReason: row.cancellation_reason || null,
    lockKey: `${row.tenant_id}:${row.facility_id}:${row.resource_id}`,
    replayed,
  });
}

function sameRequest(row, request) {
  return fingerprint({
    tenantId: text(row.tenant_id), facilityId: text(row.facility_id), resourceId: text(row.resource_id),
    resourceKind: row.resource_kind, units: text(row.units),
    startsAt: new Date(row.starts_at).toISOString(), endsAt: new Date(row.ends_at).toISOString(),
    currency: text(row.currency), priceMinor: text(row.price_minor),
    pricingVersion: Number(row.pricing_version),
  }) === fingerprint(request);
}

async function withTransaction(db, work) {
  if (!db || typeof db.connect !== 'function') fail('database');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch {}
    throw error;
  } finally {
    client.release();
  }
}

async function reserveCapacity(db, rawInput) {
  const request = asRequest(rawInput);
  const holdSeconds = rawInput.holdSeconds === undefined ? 900 : Number(rawInput.holdSeconds);
  if (!Number.isSafeInteger(holdSeconds) || holdSeconds < 30 || holdSeconds > 86400) fail('expiry');
  return withTransaction(db, async (client) => {
    const resourceResult = await client.query(
      `SELECT id, tenant_id, facility_id, kind, total_units, currency, price_minor, pricing_version, active
         FROM wms_capacity_resources
        WHERE id=$1 AND tenant_id=$2 AND facility_id=$3
        FOR UPDATE`,
      [request.resourceId, request.tenantId, request.facilityId]);
    if (!resourceResult.rows.length || !resourceResult.rows[0].active) fail('capacity_scope', 404);
    const resource = resourceResult.rows[0];

    const priorResult = await client.query(
      `SELECT * FROM wms_capacity_reservations
        WHERE tenant_id=$1 AND idempotency_key=$2
        FOR UPDATE`, [request.tenantId, request.idempotencyKey]);
    if (priorResult.rows.length) {
      const prior = priorResult.rows[0];
      if (prior.resource_id !== request.resourceId || prior.facility_id !== request.facilityId
          || !sameRequest(prior, request)) fail('idempotency_conflict', 409);
      return rowToReservation(prior, true);
    }

    if (resource.kind !== request.resourceKind || resource.currency !== request.currency
        || text(resource.price_minor) !== request.priceMinor
        || Number(resource.pricing_version) !== request.pricingVersion) {
      fail('pricing_changed', 409);
    }
    const units = Number(request.units);
    if (units > Number(resource.total_units)) fail('capacity_unavailable', 409);
    await client.query(
      `UPDATE wms_capacity_reservations
          SET status='expired', updated_at=clock_timestamp()
        WHERE tenant_id=$1 AND facility_id=$2 AND resource_id=$3
          AND status='held' AND expires_at <= clock_timestamp()`,
      [request.tenantId, request.facilityId, request.resourceId]);
    const overlap = await client.query(
      `SELECT COALESCE(sum(units), 0)::bigint AS committed
         FROM wms_capacity_reservations
        WHERE tenant_id=$1 AND facility_id=$2 AND resource_id=$3
          AND status IN ('held','confirmed','occupied')
          AND slot && tstzrange($4::timestamptz, $5::timestamptz, '[)')`,
      [request.tenantId, request.facilityId, request.resourceId, request.startsAt, request.endsAt]);
    if (BigInt(overlap.rows[0].committed) + BigInt(request.units) > BigInt(resource.total_units)) {
      fail('capacity_unavailable', 409);
    }
    await client.query('SAVEPOINT capacity_insert');
    try {
      const inserted = await client.query(
        `INSERT INTO wms_capacity_reservations
          (id, tenant_id, facility_id, resource_id, resource_kind, idempotency_key,
           units, starts_at, ends_at, currency, price_minor, pricing_version, status, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::timestamptz,$9::timestamptz,$10,$11,$12,'held',
                 clock_timestamp() + ($13 * interval '1 second'))
         RETURNING *`,
        [request.reservationId, request.tenantId, request.facilityId, request.resourceId,
          request.resourceKind, request.idempotencyKey, request.units, request.startsAt, request.endsAt,
          request.currency, request.priceMinor, request.pricingVersion, holdSeconds]);
      await client.query('RELEASE SAVEPOINT capacity_insert');
      return rowToReservation(inserted.rows[0]);
    } catch (error) {
      await client.query('ROLLBACK TO SAVEPOINT capacity_insert');
      await client.query('RELEASE SAVEPOINT capacity_insert');
      if (error?.code !== '23505') throw error;
      const concurrent = await client.query(
        `SELECT * FROM wms_capacity_reservations
          WHERE tenant_id=$1 AND (id=$2 OR idempotency_key=$3)
          FOR UPDATE`, [request.tenantId, request.reservationId, request.idempotencyKey]);
      const prior = concurrent.rows[0];
      if (prior && prior.idempotency_key === request.idempotencyKey && sameRequest(prior, request)) {
        return rowToReservation(prior, true);
      }
      fail('idempotency_conflict', 409);
    }
  });
}

async function transitionReservation(db, { reservationId, tenantId, facilityId, resourceId, action, at = null, reason = null }) {
  if (!TARGETS[action]) fail('action');
  const request = { reservationId, tenantId, facilityId, resourceId };
  for (const key of Object.keys(request)) {
    if (typeof request[key] !== 'string' || !UUID.test(request[key])) fail('request');
  }
  if (at !== null && (typeof at !== 'string' || !Number.isFinite(Date.parse(at)))) fail('date');
  if (reason !== null && (typeof reason !== 'string' || reason.length > 500)) fail('reason');
  return withTransaction(db, async (client) => {
    const resource = await client.query(
      `SELECT id FROM wms_capacity_resources
        WHERE id=$1 AND tenant_id=$2 AND facility_id=$3
        FOR UPDATE`, [resourceId, tenantId, facilityId]);
    if (!resource.rows.length) fail('capacity_scope', 404);
    const found = await client.query(
      `SELECT * FROM wms_capacity_reservations
        WHERE id=$1 AND tenant_id=$2 AND facility_id=$3 AND resource_id=$4
        FOR UPDATE`, [reservationId, tenantId, facilityId, resourceId]);
    if (!found.rows.length) fail('reservation_scope', 404);
    const current = found.rows[0];
    if (TARGETS[action][current.status] === undefined) {
      const replayStatus = Object.values(TARGETS[action])[0];
      if (current.status === replayStatus) return rowToReservation(current, true);
      fail('state', 409);
    }
    const effective = at || new Date().toISOString();
    if (action === 'expire' && new Date(current.expires_at).getTime() > Date.parse(effective)) {
      fail('not_expired', 409);
    }
    if (action !== 'expire' && current.status === 'held'
        && new Date(current.expires_at).getTime() <= Date.parse(effective)) fail('expired', 409);
    const next = TARGETS[action][current.status];
    const updated = await client.query(
      `UPDATE wms_capacity_reservations
          SET status=$5, cancellation_reason=CASE WHEN $5='cancelled' THEN $6 ELSE cancellation_reason END,
              updated_at=clock_timestamp()
        WHERE id=$1 AND tenant_id=$2 AND facility_id=$3 AND resource_id=$4 AND status=$7
        RETURNING *`,
      [reservationId, tenantId, facilityId, resourceId, next, reason, current.status]);
    if (!updated.rows.length) fail('state', 409);
    return rowToReservation(updated.rows[0]);
  });
}

module.exports = { reserveCapacity, transitionReservation };
