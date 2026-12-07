'use strict';

// Control-state slice 2 (D-1237/D-1238): the Didit identity gate.
// Pure evaluation + the standalone per-user gate. No database needed
// except through an injected fake client.

const {
  evaluateIdentityGate,
  identityGateForContext,
  requireVerifiedIdentityForInviteFeature,
} = require('../services/access/inviteIdentityGate');

const NOW = new Date('2026-12-05T12:00:00.000Z');
// Freshness boundary, verified firsthand in server/utils/diditGate.js:
// verifiedDate > now - 2 years. Exactly 2 years old is stale.
const TWO_YEARS_AGO = new Date('2024-12-05T12:00:00.000Z').toISOString();
const JUST_FRESH = new Date('2024-12-05T12:00:01.000Z').toISOString();
const JUST_STALE = new Date('2024-12-05T11:59:59.000Z').toISOString();
const FRESH = new Date('2026-11-01T00:00:00.000Z').toISOString();

describe('evaluateIdentityGate', () => {
  test('missing Didit denies with identity_verification_required', () => {
    expect(evaluateIdentityGate({}, NOW)).toEqual({ allowed: false, reason: 'identity_verification_required' });
    expect(evaluateIdentityGate({ didit_status: 'pending' }, NOW)).toEqual({ allowed: false, reason: 'identity_verification_required' });
    expect(evaluateIdentityGate({ didit_status: 'skipped' }, NOW)).toEqual({ allowed: false, reason: 'identity_verification_required' });
    expect(evaluateIdentityGate({ didit_status: 'failed' }, NOW)).toEqual({ allowed: false, reason: 'identity_verification_required' });
    expect(evaluateIdentityGate({ didit_status: 'duplicate' }, NOW)).toEqual({ allowed: false, reason: 'identity_verification_required' });
  });

  test('verified and fresh allows without re-verification', () => {
    expect(evaluateIdentityGate({ didit_status: 'verified', didit_verified_at: FRESH }, NOW))
      .toEqual({ allowed: true, reason: 'ok' });
  });

  test('freshness boundary: one second inside 2 years is fresh, exactly 2 years is stale', () => {
    expect(evaluateIdentityGate({ didit_status: 'verified', didit_verified_at: JUST_FRESH }, NOW))
      .toEqual({ allowed: true, reason: 'ok' });
    expect(evaluateIdentityGate({ didit_status: 'verified', didit_verified_at: TWO_YEARS_AGO }, NOW))
      .toEqual({ allowed: false, reason: 'identity_verification_stale' });
    expect(evaluateIdentityGate({ didit_status: 'verified', didit_verified_at: JUST_STALE }, NOW))
      .toEqual({ allowed: false, reason: 'identity_verification_stale' });
  });

  test('verified with a missing or malformed timestamp denies as stale', () => {
    expect(evaluateIdentityGate({ didit_status: 'verified', didit_verified_at: null }, NOW))
      .toEqual({ allowed: false, reason: 'identity_verification_stale' });
    expect(evaluateIdentityGate({ didit_status: 'verified', didit_verified_at: 'not-a-date' }, NOW))
      .toEqual({ allowed: false, reason: 'identity_verification_stale' });
  });

  test('identityGateForContext reads the registry user context fields', () => {
    expect(identityGateForContext({ diditStatus: 'verified', diditVerifiedAt: FRESH }, NOW))
      .toEqual({ allowed: true, reason: 'ok' });
    expect(identityGateForContext({ diditStatus: null, diditVerifiedAt: null }, NOW))
      .toEqual({ allowed: false, reason: 'identity_verification_required' });
  });
});

describe('requireVerifiedIdentityForInviteFeature', () => {
  test('allows a stored verified status without re-verification', async () => {
    const client = { query: jest.fn(async () => ({ rows: [{ didit_status: 'verified', didit_verified_at: FRESH }] })) };
    const result = await requireVerifiedIdentityForInviteFeature('u1', 'franchise', { client });
    expect(result).toEqual({ allowed: true, reason: 'ok', feature: 'franchise' });
  });

  test('denies an unknown user and a failed read, both fail closed', async () => {
    const empty = { query: jest.fn(async () => ({ rows: [] })) };
    expect(await requireVerifiedIdentityForInviteFeature('u1', 'franchise', { client: empty }))
      .toEqual({ allowed: false, reason: 'identity_verification_required', feature: 'franchise' });
    const broken = { query: jest.fn(async () => { throw new Error('db down'); }) };
    expect(await requireVerifiedIdentityForInviteFeature('u1', 'franchise', { client: broken }))
      .toEqual({ allowed: false, reason: 'identity_check_unavailable', feature: 'franchise' });
  });
});
