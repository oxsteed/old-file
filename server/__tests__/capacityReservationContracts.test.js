'use strict';

const { reserveCapacity, transitionReservation } = require('../staging/wms/capacityReservationContracts');

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const resource = () => ({
  id: U(1), tenantId: U(2), facilityId: U(3), kind: 'pallet', totalUnits: '2',
  currency: 'HTG', priceMinor: '13000', pricingVersion: 7,
});
const request = (n = 4, overrides = {}) => ({
  reservationId: U(n), idempotencyKey: `capacity-request-${n}`, tenantId: U(2), facilityId: U(3),
  resourceId: U(1), resourceKind: 'pallet', units: '1',
  startsAt: '2027-01-01T10:00:00.000Z', endsAt: '2027-01-02T10:00:00.000Z',
  currency: 'HTG', priceMinor: '13000', pricingVersion: 7, ...overrides,
});

test('reservation lifecycle is scoped, price-pinned and replay-safe', () => {
  const first = reserveCapacity({ resource: resource(), request: request(), reservations: [],
    now: '2026-12-28T10:00:00.000Z', holdSeconds: 900 });
  expect(first).toMatchObject({ status: 'held', expiresAt: '2026-12-28T10:15:00.000Z', replayed: false });
  const replay = reserveCapacity({ resource: resource(), request: request(), reservations: [first],
    now: '2026-12-28T10:01:00.000Z' });
  expect(replay).toMatchObject({ id: first.id, replayed: true, status: 'held' });
  expect(reserveCapacity({ resource: resource(), request: request(7, {
    startsAt: '2027-01-02T10:00:00.000Z', endsAt: '2027-01-03T10:00:00.000Z', units: '2',
  }), reservations: [first], now: '2026-12-28T10:01:00.000Z' })).toMatchObject({ status: 'held' });
  expect(() => reserveCapacity({ resource: resource(), request: request(5, { units: '2' }), reservations: [first],
    now: '2026-12-28T10:01:00.000Z' })).toThrow(expect.objectContaining({ code: 'wms_capacity_unavailable' }));
  expect(() => reserveCapacity({ resource: resource(), request: request(6, { priceMinor: '14000' }), reservations: [first],
    now: '2026-12-28T10:01:00.000Z' })).toThrow(expect.objectContaining({ code: 'wms_pricing_changed' }));
  expect(reserveCapacity({ resource: { ...resource(), priceMinor: '14000', pricingVersion: 8 }, request: request(), reservations: [first],
    now: '2026-12-28T10:01:00.000Z' })).toMatchObject({ id: first.id, replayed: true });
  expect(() => reserveCapacity({ resource: resource(), request: request(4, { tenantId: U(99) }), reservations: [first],
    now: '2026-12-28T10:01:00.000Z' })).toThrow(expect.objectContaining({ code: 'wms_capacity_scope' }));
});

test('status transitions are guarded and repeated commands are idempotent', () => {
  const held = reserveCapacity({ resource: resource(), request: request(), reservations: [],
    now: '2026-12-28T10:00:00.000Z' });
  const confirmed = transitionReservation(held, { action: 'confirm', now: '2026-12-28T10:01:00.000Z' });
  expect(confirmed.status).toBe('confirmed');
  expect(transitionReservation(confirmed, { action: 'confirm', now: '2026-12-28T10:02:00.000Z' }))
    .toMatchObject({ status: 'confirmed', replayed: true });
  const occupied = transitionReservation(confirmed, { action: 'occupy', now: '2027-01-01T10:00:00.000Z' });
  const released = transitionReservation(occupied, { action: 'release', now: '2027-01-02T10:00:00.000Z' });
  expect(released.status).toBe('released');
  expect(() => transitionReservation(released, { action: 'cancel', now: '2027-01-02T10:01:00.000Z' }))
    .toThrow(expect.objectContaining({ code: 'wms_state' }));
});

test('a held reservation expires only after its deadline', () => {
  const held = reserveCapacity({ resource: resource(), request: request(), reservations: [],
    now: '2026-12-28T10:00:00.000Z' });
  expect(() => transitionReservation(held, { action: 'expire', now: '2026-12-28T10:14:59.999Z' }))
    .toThrow(expect.objectContaining({ code: 'wms_not_expired' }));
  const expired = transitionReservation(held, { action: 'expire', now: '2026-12-28T10:15:00.000Z' });
  expect(expired.status).toBe('expired');
  expect(transitionReservation(expired, { action: 'expire', now: '2026-12-28T10:16:00.000Z' }))
    .toMatchObject({ status: 'expired', replayed: true });
});

test('a serialized adapter allows only one customer to take the last unit', async () => {
  const state = { rows: [], tail: Promise.resolve() };
  const attempt = (candidate) => {
    const prior = state.tail;
    let release;
    state.tail = new Promise(resolve => { release = resolve; });
    return prior.then(() => {
      try {
        const row = reserveCapacity({ resource: { ...resource(), totalUnits: '1' }, request: candidate,
          reservations: state.rows, now: '2026-12-28T10:00:00.000Z' });
        state.rows.push(row);
        return row;
      } finally {
        release();
      }
    });
  };
  const results = await Promise.allSettled([attempt(request(10)), attempt(request(11))]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter(result => result.status === 'rejected')[0].reason)
    .toEqual(expect.objectContaining({ code: 'wms_capacity_unavailable' }));
  // The lock is an adapter concern; the pure contract exposes the stable key
  // that a durable implementation must lock with the tenant and facility scope.
  expect(state.rows[0].lockKey).toBe(`${U(2)}:${U(3)}:${U(1)}`);
});
