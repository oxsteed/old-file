'use strict';

/**
 * Runner Phase 3 offline checkpoint (D-2337..D-2340) unit tests:
 * canonical signing, ECDSA verify, tamper/shape rejection, timing
 * classification. DB apply/conflict behavior is in the .db.test.js.
 */

const crypto = require('crypto');
const offline = require('../services/runnerOffline');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const publicJwk = publicKey.export({ format: 'jwk' });
const DEVICE_ID = crypto.randomUUID();

function makeEvent(overrides = {}) {
  const event = {
    event_id: crypto.randomUUID(),
    device_id: DEVICE_ID,
    restaurant_id: 2,
    task_id: 11,
    action: 'status',
    payload: { to_status: 'Picked up', expected_status: 'Ready' },
    prev_hash: null,
    sequence: 1,
    client_ts: new Date().toISOString(),
    ...overrides,
  };
  event.payload_hash = offline.payloadHash(event.payload);
  event.signature = crypto.sign(
    'sha256', Buffer.from(offline.signingPayload(event)),
    { key: privateKey, dsaEncoding: 'ieee-p1363' }
  ).toString('base64url');
  return event;
}

describe('runner Phase 3 signed events', () => {
  test('valid ECDSA signature verifies; key order does not matter', () => {
    const event = makeEvent();
    expect(offline.isValidPublicKeyJwk(publicJwk)).toBe(true);
    expect(offline.verifyEventSignature(publicJwk, event)).toBe(true);
    const reordered = {
      ...event,
      payload: { expected_status: 'Ready', to_status: 'Picked up' },
    };
    expect(offline.payloadHash(reordered.payload)).toBe(event.payload_hash);
    expect(offline.verifyEventSignature(publicJwk, reordered)).toBe(true);
  });

  test('tampered payload, sequence, or task fails verification', () => {
    const event = makeEvent();
    expect(offline.verifyEventSignature(publicJwk, {
      ...event, payload: { to_status: 'En route', expected_status: 'Ready' },
    })).toBe(false);
    expect(offline.verifyEventSignature(publicJwk, { ...event, sequence: 2 })).toBe(false);
    expect(offline.verifyEventSignature(publicJwk, { ...event, task_id: 12 })).toBe(false);
    expect(offline.verifyEventSignature(publicJwk, { ...event, signature: 'AAAA' })).toBe(false);
  });

  test('shape validation fails closed on money/manager actions offline', () => {
    const base = { restaurantId: 2, deviceId: DEVICE_ID };
    expect(offline.validateEventShape(makeEvent(), base)).toBeNull();
    expect(offline.validateEventShape(
      makeEvent({ action: 'status', payload: { to_status: 'Cancelled' } }), base
    )).toBe('unsupported_action');
    expect(offline.validateEventShape(
      makeEvent({ action: 'status', payload: { to_status: 'Completed' } }), base
    )).toBe('unsupported_action');
    expect(offline.validateEventShape(
      makeEvent({ action: 'settlement', payload: { cash: 100 } }), base
    )).toBe('unsupported_action');
    expect(offline.validateEventShape(
      makeEvent({ action: 'proof', payload: { method: 'whatever', note: 'x' } }), base
    )).toBe('invalid_proof');
    expect(offline.validateEventShape(
      makeEvent({ action: 'proof', payload: { method: 'delivery', note: '  ' } }), base
    )).toBe('invalid_proof');
    expect(offline.validateEventShape(makeEvent(), { restaurantId: 3, deviceId: DEVICE_ID }))
      .toBe('restaurant_mismatch');
    expect(offline.validateEventShape(makeEvent(), { restaurantId: 2, deviceId: crypto.randomUUID() }))
      .toBe('device_mismatch');
  });

  test('timing: 72h auto-apply window, 5m future skew (D-2339)', () => {
    const now = new Date('2026-12-19T12:00:00Z');
    expect(offline.timingConflict('2026-12-19T11:59:00Z', now)).toBeNull();
    expect(offline.timingConflict('2026-12-16T12:00:01Z', now)).toBeNull();
    expect(offline.timingConflict('2026-12-16T11:59:59Z', now)).toBe('late_sync');
    expect(offline.timingConflict('2026-12-19T12:04:59Z', now)).toBeNull();
    expect(offline.timingConflict('2026-12-19T12:05:01Z', now)).toBe('clock_skew');
    expect(offline.timingConflict('not-a-date', now)).toBe('invalid_event');
  });

  test('event hash chains deterministically from the signing payload', () => {
    const first = makeEvent();
    const second = makeEvent({ sequence: 2, prev_hash: offline.eventHash(first) });
    expect(second.prev_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(offline.eventHash(first)).not.toBe(offline.eventHash(second));
  });
});
