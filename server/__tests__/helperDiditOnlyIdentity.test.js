'use strict';

// Audit H-1: Didit is the ONLY identity that satisfies helper work
// eligibility. A Stripe Identity result must not write the users flags or the
// helper badge that the Didit-derived gates read, and the status endpoint must
// not report a Stripe-only check as verified.
const { mockQuery, resetMocks } = require('./setup');
const stripeMock = require('stripe').__mockInstance;
const controller = require('../controllers/verificationController');
const { isIdentityVerified, loadHelperOnboarding } = require('../services/helperOnboarding');
const { readinessFor } = require('../services/access/evidence');

function res() {
  const r = {};
  r.status = jest.fn(() => r);
  r.json = jest.fn((b) => { r.body = b; return r; });
  return r;
}

function stripeVerifiedEvent(id = 'evt-verified-1') {
  return {
    id,
    type: 'identity.verification_session.verified',
    created: Math.floor(Date.now() / 1000),
    data: { object: { id: 'vs_123', verified_outputs: { first_name: 'Ada', last_name: 'Lovelace' } } },
  };
}

beforeEach(() => {
  resetMocks();
  process.env.STRIPE_IDENTITY_WEBHOOK_SECRET = 'whsec-test';
});

describe('Stripe Identity webhook does not satisfy Didit gates (H-1)', () => {
  test('a verified session updates identity_verifications only', async () => {
    stripeMock.webhooks.constructEvent.mockReturnValue(stripeVerifiedEvent());
    mockQuery.mockImplementation(async (sql) => {
      if (/INSERT INTO webhook_event_receipts/.test(sql)) return { rows: [{ id: 1 }] };
      if (/UPDATE identity_verifications/.test(sql)) return { rows: [{ user_id: 'u1' }], rowCount: 1 };
      return { rows: [] };
    });
    const r = res();
    const next = jest.fn();
    await controller.identityWebhook({ headers: { 'stripe-signature': 'sig' }, body: Buffer.from('{}') }, r, next);

    expect(next).not.toHaveBeenCalled();
    expect(r.json).toHaveBeenCalledWith({ received: true });
    const sqls = mockQuery.mock.calls.map(([sql]) => String(sql));
    expect(sqls.some((s) => /UPDATE identity_verifications/.test(s) && /status = 'verified'/.test(s))).toBe(true);
    expect(sqls.some((s) => /UPDATE\s+users\b/i.test(s))).toBe(false);
    expect(sqls.some((s) => /UPDATE\s+helper_profiles\b/i.test(s))).toBe(false);
    expect(sqls.some((s) => /\b(id_verified|identity_verified|is_identity_verified|didit_status)\b/.test(s))).toBe(false);
  });

  test('a user whose only identity is Stripe stays ineligible after the webhook', async () => {
    const user = { id: 'u1', role: 'helper', id_verified: false, identity_verified: false, didit_status: null };
    stripeMock.webhooks.constructEvent.mockReturnValue(stripeVerifiedEvent('evt-verified-2'));
    mockQuery.mockImplementation(async (sql) => {
      if (/INSERT INTO webhook_event_receipts/.test(sql)) return { rows: [{ id: 2 }] };
      if (/UPDATE identity_verifications/.test(sql)) return { rows: [{ user_id: 'u1' }], rowCount: 1 };
      if (/UPDATE users/.test(sql)) Object.assign(user, { id_verified: true, identity_verified: true });
      if (/FROM users WHERE id/.test(sql)) return { rows: [user] };
      return { rows: [] };
    });
    await controller.identityWebhook({ headers: { 'stripe-signature': 'sig' }, body: Buffer.from('{}') }, res(), jest.fn());
    const onboarding = await loadHelperOnboarding('u1');
    expect(onboarding.steps.identityVerified).toBe(false);
    expect(onboarding.missing).toContain('identity');
    expect(isIdentityVerified(onboarding.user)).toBe(false);
  });
});

describe('getIdentityStatus (H-1)', () => {
  function stubStatus(stripeRow, userRow) {
    mockQuery.mockImplementation(async (sql) => {
      if (/FROM identity_verifications/.test(sql)) return { rows: stripeRow ? [stripeRow] : [] };
      if (/FROM users/.test(sql)) return { rows: [userRow] };
      return { rows: [] };
    });
  }

  test('a Stripe-verified row without Didit reads as unverified', async () => {
    stubStatus({ status: 'verified', verified_name: 'Ada Lovelace' }, { didit_status: null });
    const r = res();
    await controller.getIdentityStatus({ user: { id: 'u1' } }, r, jest.fn());
    expect(r.body).toMatchObject({ verified: false, submitted: false, source: null });
    expect(r.body.identity).toMatchObject({ status: 'verified' });
  });

  test('Didit verified reads as verified with source didit', async () => {
    stubStatus({ status: 'verified', verified_name: 'Ada Lovelace' }, { didit_status: 'verified' });
    const r = res();
    await controller.getIdentityStatus({ user: { id: 'u1' } }, r, jest.fn());
    expect(r.body).toMatchObject({ verified: true, source: 'didit', didit_status: 'verified' });
  });
});

describe('reviewer readiness is Didit-only (H-1)', () => {
  test('legacy flags do not read as verified', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ didit_status: null, didit_verified_at: null }] });
    expect(await readinessFor('u1')).toMatchObject({ identity_verified: false, identityStatus: 'not_started' });
    mockQuery.mockResolvedValueOnce({ rows: [{ didit_status: 'verified', didit_verified_at: new Date() }] });
    expect(await readinessFor('u1')).toMatchObject({ identity_verified: true, identityStatus: 'verified' });
  });
});
