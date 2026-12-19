'use strict';

/**
 * Portal Phase 2 offline clock checkpoint (D-2345..D-2348) unit
 * tests: canonical signing on the shared runner primitives, shape
 * fail-closed (PIN never queued, corrections/time-off online-only),
 * timing classification, and source scans pinning the finalize
 * blocker, route permissions, and queued-state honesty. DB
 * apply/conflict behavior is in portalOfflinePunch.db.test.js.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const offline = require('../services/portalOfflinePunch');
const runnerOffline = require('../services/runnerOffline');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const publicJwk = publicKey.export({ format: 'jwk' });
const DEVICE_ID = crypto.randomUUID();

function makeEvent(overrides = {}) {
  const event = {
    event_id: crypto.randomUUID(),
    device_id: DEVICE_ID,
    business_id: 7,
    action: 'clock_in',
    payload: { location_id: 3 },
    prev_hash: null,
    sequence: 1,
    client_ts: new Date().toISOString(),
    ...overrides,
  };
  event.payload_hash = runnerOffline.payloadHash(event.payload);
  event.signature = crypto.sign(
    'sha256', Buffer.from(offline.signingPayload(event)),
    { key: privateKey, dsaEncoding: 'ieee-p1363' }
  ).toString('base64url');
  return event;
}

describe('portal Phase 2 signed punch events', () => {
  test('valid ECDSA signature verifies on the shared signing core', () => {
    const event = makeEvent();
    expect(offline.verifyEventSignature(publicJwk, event)).toBe(true);
    // Same canonical bytes the client queue signs (scope fields only).
    expect(offline.signingPayload(event)).toBe(runnerOffline.canonicalSigningPayload(event, {
      business_id: 7,
    }));
    const reordered = { ...event, payload: { location_id: 3 } };
    expect(offline.verifyEventSignature(publicJwk, reordered)).toBe(true);
  });

  test('tampered payload, sequence, business, or action fails verification', () => {
    const event = makeEvent();
    expect(offline.verifyEventSignature(publicJwk, {
      ...event, payload: { location_id: 4 },
    })).toBe(false);
    expect(offline.verifyEventSignature(publicJwk, { ...event, sequence: 2 })).toBe(false);
    expect(offline.verifyEventSignature(publicJwk, { ...event, business_id: 8 })).toBe(false);
    expect(offline.verifyEventSignature(publicJwk, { ...event, action: 'clock_out' })).toBe(false);
    expect(offline.verifyEventSignature(publicJwk, { ...event, signature: 'AAAA' })).toBe(false);
  });

  test('shape validation fails closed: PIN never queued, online-only actions refused', () => {
    const base = { businessId: 7, deviceId: DEVICE_ID };
    expect(offline.validateEventShape(makeEvent(), base)).toBeNull();
    for (const action of ['clock_out', 'break_start', 'break_end']) {
      expect(offline.validateEventShape(makeEvent({ action }), base)).toBeNull();
    }
    expect(offline.validateEventShape(
      makeEvent({ payload: { location_id: 3, staff_pin: '1234' } }), base
    )).toBe('pin_not_allowed_offline');
    expect(offline.validateEventShape(
      makeEvent({ action: 'correction', payload: { reason: 'x' } }), base
    )).toBe('unsupported_action');
    expect(offline.validateEventShape(
      makeEvent({ action: 'time_off', payload: {} }), base
    )).toBe('unsupported_action');
    expect(offline.validateEventShape(makeEvent(), { businessId: 8, deviceId: DEVICE_ID }))
      .toBe('business_mismatch');
    expect(offline.validateEventShape(makeEvent(), { businessId: 7, deviceId: crypto.randomUUID() }))
      .toBe('device_mismatch');
  });

  test('timing: 72h auto-apply window, 5m future skew (D-2346)', () => {
    const now = new Date('2026-12-19T12:00:00Z');
    expect(runnerOffline.timingConflict('2026-12-16T12:00:01Z', now)).toBeNull();
    expect(runnerOffline.timingConflict('2026-12-16T11:59:59Z', now)).toBe('late_sync');
    expect(runnerOffline.timingConflict('2026-12-19T12:05:01Z', now)).toBe('clock_skew');
  });

  test('event hash chains deterministically from the signing payload', () => {
    const first = makeEvent();
    const second = makeEvent({
      action: 'clock_out', sequence: 2, prev_hash: offline.eventHash(first),
    });
    expect(second.prev_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(offline.eventHash(first)).not.toBe(offline.eventHash(second));
  });
});

describe('portal Phase 2 wiring scans', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

  test('pay-run finalize blocks on unresolved offline conflicts (D-2347)', () => {
    const ctrl = read('server/controllers/restaurantPayrollController.js');
    expect(ctrl).toContain('pay_run_finalize_offline_punch_conflicts');
    expect(ctrl).toContain('business_staff_offline_punch_resolutions');
  });

  test('routes: own-punch sync, manager-only acknowledgement', () => {
    const routes = read('server/routes/businessStaff.js');
    expect(routes).toContain("/staff/offline-punch/sync'");
    expect(routes).toContain('ctrl.syncOfflinePunches');
    expect(routes).toMatch(/offline-punch\/conflicts\/:eventId\/acknowledge'.*minRole: 'manager'/);
    expect(routes).toContain('rejectImpersonated');
  });

  test('client queue strips PIN and card labels queued-not-confirmed', () => {
    const queue = read('client/src/lib/portalOfflineQueue.js');
    expect(queue).toContain('delete clean.staff_pin');
    const card = read('client/src/pages/food/RestaurantTimeClockCard.jsx');
    expect(card).toContain('offlineQueued');
    expect(card).toContain('queueOffline');
    expect(card).not.toContain('defaultValue');
    const manager = read('client/src/components/businessHub/StaffScheduler.jsx');
    expect(manager).toContain('offline-punch/conflicts');
    expect(manager).not.toContain('defaultValue');
  });

  test('runner queue composes the shared core, storage key unchanged', () => {
    const runner = read('client/src/lib/runnerOfflineQueue.js');
    expect(runner).toContain("from './signedOfflineQueue.js'");
    expect(runner).toContain('oxsteed.runnerOffline.v1');
    const service = read('server/services/portalOfflinePunch.js');
    expect(service).toContain("require('./runnerOffline')");
    expect(service).toContain('pin_required_offline');
    expect(service).toContain('minor_review_required');
    expect(service).toContain('geofence_unverified');
  });
});
