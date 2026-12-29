'use strict';

const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID: id } = require('node:crypto');
const { Pool } = require('pg');
const { reserveCapacity, transitionReservation } = require('../staging/wms/capacityReservationRepository');

const socket = process.env.WMS_CAPACITY_TEST_SOCKET;
assert.match(socket || '', /^\/tmp\/oxsteed-wms-capacity\.[a-zA-Z0-9]+$/);
const pool = new Pool({ host: socket, port: 5432, user: 'synthetic', database: 'postgres', max: 4 });
const tenant = id();
const facility = id();
const foreignTenant = id();
const resourceId = id();
const base = (overrides = {}) => ({
  reservationId: id(), idempotencyKey: `capacity-${id()}`, tenantId: tenant, facilityId: facility,
  resourceId, resourceKind: 'pallet', units: '1', startsAt: '2027-01-01T10:00:00.000Z',
  endsAt: '2027-01-02T10:00:00.000Z', currency: 'HTG', priceMinor: '13000', pricingVersion: 7,
  holdSeconds: 60, ...overrides,
});

before(async () => {
  await pool.query(`
    INSERT INTO wms_capacity_resources
      (id, tenant_id, facility_id, kind, total_units, currency, price_minor, pricing_version)
    VALUES ($1,$2,$3,'pallet',1,'HTG',13000,7)`, [resourceId, tenant, facility]);
});

beforeEach(async () => {
  await pool.query('TRUNCATE wms_capacity_reservations');
});

after(async () => pool.end());

test('two independent connections cannot reserve the last unit concurrently', async () => {
  const locker = await pool.connect();
  await locker.query('BEGIN');
  await locker.query('SELECT id FROM wms_capacity_resources WHERE id=$1 FOR UPDATE', [resourceId]);
  let settled = false;
  const waiting = reserveCapacity(pool, base()).then(row => { settled = true; return row; });
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(settled, false, 'adapter must wait behind the resource row lock');
  await locker.query('COMMIT');
  locker.release();
  const first = await waiting;
  assert.equal(first.status, 'held');

  await assert.rejects(reserveCapacity(pool, base()), error => error.code === 'wms_capacity_unavailable');
});

test('same idempotency key replays exactly, but a changed fingerprint conflicts', async () => {
  const input = base();
  const first = await reserveCapacity(pool, input);
  const replay = await reserveCapacity(pool, input);
  assert.equal(replay.id, first.id);
  assert.equal(replay.replayed, true);
  await assert.rejects(reserveCapacity(pool, { ...input, priceMinor: '14000' }),
    error => error.code === 'wms_idempotency_conflict');
});

test('tenant and facility scope are fail-closed and bad pricing rolls back', async () => {
  await assert.rejects(reserveCapacity(pool, base({ tenantId: foreignTenant })),
    error => error.code === 'wms_capacity_scope' && error.status === 404);
  const bad = base({ pricingVersion: 8 });
  await assert.rejects(reserveCapacity(pool, bad), error => error.code === 'wms_pricing_changed');
  const { rows } = await pool.query('SELECT count(*)::int AS count FROM wms_capacity_reservations WHERE id=$1', [bad.reservationId]);
  assert.equal(rows[0].count, 0, 'failed pricing attempt must leave no reservation row');
});

test('expiry and guarded lifecycle transitions are persisted atomically', async () => {
  const input = base();
  const held = await reserveCapacity(pool, input);
  await pool.query(`UPDATE wms_capacity_reservations
      SET created_at=clock_timestamp() - interval '2 seconds',
          expires_at=clock_timestamp() - interval '1 second'
    WHERE id=$1`, [held.id]);
  const now = new Date().toISOString();
  const expired = await transitionReservation(pool, {
    reservationId: held.id, tenantId: tenant, facilityId: facility, resourceId, action: 'expire', at: now,
  });
  assert.equal(expired.status, 'expired');
  const replay = await transitionReservation(pool, {
    reservationId: held.id, tenantId: tenant, facilityId: facility, resourceId, action: 'expire', at: now,
  });
  assert.equal(replay.replayed, true);
  await assert.rejects(transitionReservation(pool, {
    reservationId: held.id, tenantId: tenant, facilityId: facility, resourceId, action: 'occupy', at: now,
  }), error => error.code === 'wms_state');
});

test('confirmed and occupied rows can be released, but cancellation is guarded', async () => {
  const held = await reserveCapacity(pool, base());
  const now = new Date().toISOString();
  const later = new Date(Date.now() + 1000).toISOString();
  const confirmed = await transitionReservation(pool, {
    reservationId: held.id, tenantId: tenant, facilityId: facility, resourceId, action: 'confirm', at: now,
  });
  assert.equal(confirmed.status, 'confirmed');
  const occupied = await transitionReservation(pool, {
    reservationId: held.id, tenantId: tenant, facilityId: facility, resourceId, action: 'occupy', at: later,
  });
  assert.equal(occupied.status, 'occupied');
  const released = await transitionReservation(pool, {
    reservationId: held.id, tenantId: tenant, facilityId: facility, resourceId, action: 'release', at: later,
  });
  assert.equal(released.status, 'released');
  await assert.rejects(transitionReservation(pool, {
    reservationId: held.id, tenantId: tenant, facilityId: facility, resourceId, action: 'cancel', at: later,
  }), error => error.code === 'wms_state');

  const cancellable = await reserveCapacity(pool, base());
  const cancelled = await transitionReservation(pool, {
    reservationId: cancellable.id, tenantId: tenant, facilityId: facility, resourceId, action: 'cancel', at: now,
    reason: 'customer_request',
  });
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.cancellationReason, 'customer_request');
  assert.equal((await transitionReservation(pool, {
    reservationId: cancellable.id, tenantId: tenant, facilityId: facility, resourceId, action: 'cancel', at: later,
  })).replayed, true);
});
