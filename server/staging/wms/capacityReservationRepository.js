'use strict';

// Staged PostgreSQL adapter for capacityReservationContracts.js. It is not
// mounted by the API and assumes the staged capacity-reservations.sql contract
// has been reviewed and installed by the caller. Every write is transactional:
// the resource row is locked before expiry, overlap accounting or insertion.
const AppError = require('../../utils/appError');
const { createHash }=require('node:crypto');
const {readApprovedCapacityTerms}=require('./capacityRateTerms');
const { fingerprint } = require('./capacityReservationContracts');

const REQUIRED = ['reservationId', 'idempotencyKey', 'tenantId', 'warehouseId', 'custodyId', 'clientId','rateDraftId', 'resourceId',
  'resourceKind', 'units', 'startsAt', 'endsAt', 'currency', 'priceMinor', 'pricingVersion'];
const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const CANCEL_REASONS=new Set(['customer_request','operator_unavailable','duplicate','capacity_error']);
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
  const validated=reserveCapacity({
    resource: { id: request.resourceId, tenantId: request.tenantId, warehouseId: request.warehouseId,
      kind: request.resourceKind, totalUnits: request.units, currency: request.currency,
      priceMinor: request.priceMinor, pricingVersion: request.pricingVersion },
    request, reservations: [], now: request.startsAt,
  });
  return Object.fromEntries(REQUIRED.map(key=>[key,key==='reservationId'?validated.id:validated[key]]));
}

function text(value) {
  return typeof value === 'string' ? value : String(value);
}

function rowToReservation(row, replayed = false) {
  if (!row || !STATUSES.has(row.status)) fail('reservation');
  return Object.freeze({
    id: text(row.id),
    tenantId: text(row.tenant_id), warehouseId: Number(row.warehouse_id), custodyId:text(row.custody_id),clientId:text(row.client_id),rateDraftId:text(row.rate_draft_id),resourceId: text(row.resource_id),
    resourceKind: row.resource_kind, units: text(row.units),
    startsAt: new Date(row.starts_at).toISOString(), endsAt: new Date(row.ends_at).toISOString(),
    currency: text(row.currency), priceMinor: text(row.price_minor),
    pricingVersion: Number(row.pricing_version), status: row.status,
    expiresAt: new Date(row.expires_at).toISOString(),
    cancellationReason: row.cancellation_reason || null,
    lockKey: `${row.tenant_id}:${row.warehouse_id}:${row.resource_id}`,
    replayed,
  });
}

function sameRequest(row, request) {
  return fingerprint({
    tenantId: text(row.tenant_id), warehouseId: Number(row.warehouse_id), custodyId:text(row.custody_id),clientId:text(row.client_id),rateDraftId:text(row.rate_draft_id),resourceId: text(row.resource_id),
    resourceKind: row.resource_kind, units: text(row.units),
    startsAt: new Date(row.starts_at).toISOString(), endsAt: new Date(row.ends_at).toISOString(),
    currency: text(row.currency), priceMinor: text(row.price_minor),
    pricingVersion: Number(row.pricing_version),
  }) === fingerprint(request);
}

function actorInput(input){
  if(!UUID.test(input.actorId||'') || !/^[A-Z]{2}$/.test(input.country||''))fail('actor');
  return {userId:input.actorId.toLowerCase(),country:input.country};
}

function requestDigest(request){
  return createHash('sha256').update('wms-capacity-v1|'+request.custodyId+'|'+request.idempotencyKey).digest('hex');
}

// Lock the existing custody and its live owner/operator authorization before
// taking the shared physical resource lock. Never treat a caller's tenant,
// client, warehouse or actor mode as evidence of permission.
async function lockAuthority(client,request,actor,mode,action){
  try{
    const locked=mode==='merchant'
      ? await client.query('SELECT wms_lock_portal($1,$2,$3) allowed',[request.custodyId,actor.userId,actor.country])
      : await client.query('SELECT wms_lock_scope($1,$2,$3) allowed',[actor.userId,actor.country,request.custodyId]);
    if(locked.rows[0]?.allowed!==true)fail('capacity_scope',404);
    const grant=await client.query(`SELECT e.can_reserve,e.can_cancel
      FROM wms_capacity_entitlements e WHERE e.resource_id=$1 AND e.custody_id=$2
      AND e.tenant_id=$3 AND e.client_id=$4 AND e.warehouse_id=$5 AND e.active FOR SHARE`,
      [request.resourceId,request.custodyId,request.tenantId,request.clientId,request.warehouseId]);
    if(!grant.rows[0])fail('capacity_scope',404);
    if(mode==='merchant'){
      if(action==='reserve'&&!grant.rows[0].can_reserve || action==='cancel'&&!grant.rows[0].can_cancel
        || !['reserve','cancel'].includes(action))fail('capacity_permission',403);
    }else{
      const permission=await client.query(`SELECT can_confirm,can_occupy,can_cancel,can_release,can_expire
        FROM wms_capacity_operator_grants WHERE custody_id=$1 AND user_id=$2 FOR SHARE`,[request.custodyId,actor.userId]);
      if(permission.rows[0]?.['can_'+action]!==true)fail('capacity_permission',403);
    }
  }catch(error){
    if(error.constraint==='wms_client_denied')fail('capacity_scope',404);
    throw error;
  }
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
  const actor=actorInput(rawInput),digest=requestDigest(request);
  const holdSeconds = rawInput.holdSeconds === undefined ? 900 : Number(rawInput.holdSeconds);
  if (!Number.isSafeInteger(holdSeconds) || holdSeconds < 30 || holdSeconds > 86400) fail('expiry');
  return withTransaction(db, async (client) => {
    await lockAuthority(client,request,actor,'merchant','reserve');
    const resourceResult = await client.query(
      `SELECT id, tenant_id, warehouse_id, kind, total_units, active
         FROM wms_capacity_resources
        WHERE id=$1 AND tenant_id=$2 AND warehouse_id=$3
        FOR UPDATE`,
      [request.resourceId, request.tenantId, request.warehouseId]);
    if (!resourceResult.rows.length || !resourceResult.rows[0].active) fail('capacity_scope', 404);
    const resource = resourceResult.rows[0];

    await client.query(
      `UPDATE wms_capacity_reservations
          SET status='expired', updated_at=clock_timestamp()
        WHERE tenant_id=$1 AND warehouse_id=$2 AND resource_id=$3
          AND status='held' AND expires_at <= clock_timestamp()`,
      [request.tenantId, request.warehouseId, request.resourceId]);
    const priorResult = await client.query(
      `SELECT * FROM wms_capacity_reservations
        WHERE custody_id=$1 AND request_digest=$2`, [request.custodyId,digest]);
    if (priorResult.rows.length) {
      const prior = priorResult.rows[0];
      if (prior.resource_id !== request.resourceId || Number(prior.warehouse_id) !== request.warehouseId
          || !sameRequest(prior, request)) fail('idempotency_conflict', 409);
      return rowToReservation(prior, true);
    }

    const period=await client.query('SELECT $1::timestamptz > clock_timestamp() AS valid',[request.endsAt]);
    if(period.rows[0]?.valid!==true)fail('date',409);
    const terms=await readApprovedCapacityTerms(client,{...request,country:actor.country});
    if (resource.kind !== request.resourceKind || terms.currency !== request.currency
        || terms.rateDraftId !== request.rateDraftId || terms.priceMinor !== request.priceMinor
        || terms.pricingVersion !== request.pricingVersion) {
      fail('pricing_changed', 409);
    }
    const units = Number(request.units);
    if (units > Number(resource.total_units)) fail('capacity_unavailable', 409);
    const overlap = await client.query(
      `WITH relevant AS (
          SELECT greatest(starts_at,$4::timestamptz) AS lo,
            least(ends_at,$5::timestamptz) AS hi,units::bigint AS units
          FROM wms_capacity_reservations
          WHERE tenant_id=$1 AND warehouse_id=$2 AND resource_id=$3
            AND status IN ('held','confirmed','occupied')
            AND slot && tstzrange($4::timestamptz,$5::timestamptz,'[)')
        ), edges AS (
          SELECT lo AS at,units AS delta FROM relevant
          UNION ALL SELECT hi AS at,-units AS delta FROM relevant
        ), net AS (
          SELECT at,sum(delta) AS delta FROM edges GROUP BY at
        ), levels AS (
          SELECT sum(delta) OVER (ORDER BY at ROWS UNBOUNDED PRECEDING) AS committed FROM net
        )
        SELECT COALESCE(max(committed),0)::bigint AS committed FROM levels`,
      [request.tenantId, request.warehouseId, request.resourceId, request.startsAt, request.endsAt]);
    if (BigInt(overlap.rows[0].committed) + BigInt(request.units) > BigInt(resource.total_units)) {
      fail('capacity_unavailable', 409);
    }
    await client.query('SAVEPOINT capacity_insert');
    try {
      const inserted = await client.query(
        `INSERT INTO wms_capacity_reservations
          (id, tenant_id, warehouse_id, resource_id, resource_kind, request_digest,
           units, starts_at, ends_at, currency, price_minor, pricing_version, status, expires_at,custody_id,client_id,actor_id,rate_draft_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::timestamptz,$9::timestamptz,$10,$11,$12,'held',
                 LEAST(clock_timestamp() + ($13 * interval '1 second'),$9::timestamptz),$14,$15,$16,$17)
         RETURNING *`,
        [request.reservationId, request.tenantId, request.warehouseId, request.resourceId,
          request.resourceKind, digest, request.units, request.startsAt, request.endsAt,
          request.currency, request.priceMinor, request.pricingVersion, holdSeconds,request.custodyId,request.clientId,actor.userId,request.rateDraftId]);
      await client.query('RELEASE SAVEPOINT capacity_insert');
      return rowToReservation(inserted.rows[0]);
    } catch (error) {
      await client.query('ROLLBACK TO SAVEPOINT capacity_insert');
      await client.query('RELEASE SAVEPOINT capacity_insert');
      if (error?.code !== '23505') throw error;
      const concurrent = await client.query(
        `SELECT * FROM wms_capacity_reservations
          WHERE custody_id=$1 AND (id=$2 OR request_digest=$3)`, [request.custodyId, request.reservationId,digest]);
      const prior = concurrent.rows[0];
      if (prior && prior.request_digest === digest && sameRequest(prior, request)) {
        return rowToReservation(prior, true);
      }
      fail('idempotency_conflict', 409);
    }
  });
}

async function transitionReservation(db, input) {
  const {reservationId,tenantId,warehouseId,custodyId,clientId,resourceId,actorMode,action,at=null,reason=null}=input;
  const actor=actorInput(input);
  if (!TARGETS[action]) fail('action');
  const request={reservationId,tenantId,warehouseId,custodyId,clientId,resourceId};
  for(const key of ['reservationId','tenantId','custodyId','clientId','resourceId']){
    if(typeof request[key]!=='string'||!UUID.test(request[key]))fail('request');
    request[key]=request[key].toLowerCase();
  }
  if(!Number.isSafeInteger(warehouseId)||warehouseId<1||warehouseId>2147483647||!['merchant','operator'].includes(actorMode))fail('request');
  // Only the database clock may authorize a persisted lifecycle transition.
  if (at !== null) fail('client_clock');
  if (reason !== null && (action !== 'cancel' || !CANCEL_REASONS.has(reason))) fail('reason');
  return withTransaction(db, async (client) => {
    await lockAuthority(client,request,actor,actorMode,action);
    const resource = await client.query(
      `SELECT id FROM wms_capacity_resources
        WHERE id=$1 AND tenant_id=$2 AND warehouse_id=$3
        FOR UPDATE`, [resourceId, tenantId, warehouseId]);
    if (!resource.rows.length) fail('capacity_scope', 404);
    const found = await client.query(
      `SELECT *, expires_at<=clock_timestamp() AS hold_expired FROM wms_capacity_reservations
        WHERE id=$1 AND tenant_id=$2 AND warehouse_id=$3 AND resource_id=$4 AND custody_id=$5 AND client_id=$6
        FOR UPDATE`, [reservationId, tenantId, warehouseId, resourceId,custodyId,clientId]);
    if (!found.rows.length) fail('reservation_scope', 404);
    const current = found.rows[0];
    if (TARGETS[action][current.status] === undefined) {
      const replayStatus = Object.values(TARGETS[action])[0];
      if (current.status === replayStatus) {
        if(action==='cancel' && reason!==null && reason!==current.cancellation_reason)fail('idempotency_conflict',409);
        return rowToReservation(current, true);
      }
      fail('state', 409);
    }
    if (action === 'expire' && !current.hold_expired) {
      fail('not_expired', 409);
    }
    if (action !== 'expire' && current.status === 'held'
        && current.hold_expired) fail('expired', 409);
    const next = TARGETS[action][current.status];
    const updated = await client.query(
      `UPDATE wms_capacity_reservations
          SET status=$5, cancellation_reason=CASE WHEN $5='cancelled' THEN $6 ELSE cancellation_reason END,
              updated_at=clock_timestamp()
        WHERE id=$1 AND tenant_id=$2 AND warehouse_id=$3 AND resource_id=$4 AND status=$7 AND custody_id=$9 AND client_id=$10
          AND (status<>'held' OR (CASE WHEN $8::boolean THEN expires_at<=clock_timestamp() ELSE expires_at>clock_timestamp() END))
        RETURNING *`,
      [reservationId, tenantId, warehouseId, resourceId, next, reason, current.status, action==='expire',custodyId,clientId]);
    if (!updated.rows.length) fail('state', 409);
    return rowToReservation(updated.rows[0]);
  });
}

module.exports = { reserveCapacity, transitionReservation };
