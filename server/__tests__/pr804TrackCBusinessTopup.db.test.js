// PR804 Track C — G-22: business-funded Credit.
// An owner/manager names a member, funds from the business payment method,
// with an explicit reason and an audit record. Settlement still credits
// the named member. Slice D (D-1317): the business payment method is
// required — the funder's own personal card is not acceptable as
// "business-funded". A request naming no method, a foreign business's
// method, a disabled method, or a non-Stripe method is refused with a
// clear error, and the method id is stored on the top-up and in the
// audit event. The self-service path is untouched: no funding columns,
// plain key.
// DB-backed; runs only against credit_statement_test_pr804_c.
'use strict';

const TEST_DB_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';
if (!TEST_DB_URL.includes('/credit_statement_test_pr804_c')) {
  throw new Error('pr804TrackCBusinessTopup requires STATEMENT_TEST_DATABASE_URL for credit_statement_test_pr804_c');
}
process.env.DATABASE_URL = TEST_DB_URL;

jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');
jest.mock('stripe', () => jest.fn(() => ({
  paymentIntents: {
    create: jest.fn(async () => ({ id: 'pi_g22_fake', client_secret: 'cs_g22_fake' })),
    retrieve: jest.fn(async () => ({ id: 'pi_g22_fake', client_secret: 'cs_g22_fake' })),
  },
})));
// The fiat compliance gate (identity tier, sanctions) is not what this
// suite proves; the controller wiring is. Fresh test users hold no
// verification tier, so the real gate would refuse every funding.
jest.mock('../services/fiatComplianceService', () => ({
  evaluateFundingCompliance: jest.fn().mockResolvedValue({ allowed: true }),
}));

const pool = require('../db');
const topupService = require('../services/oxsteedCreditTopupService');
const topupController = require('../controllers/oxsteedCreditTopupController');

const suffix = () => `${Date.now()}${Math.floor(Math.random() * 1e6)}`;

let owner;
let manager;
let member;
let rep;
let outsider;
let businessId;
let otherBusinessId;
let paymentMethodId;
let disabledPaymentMethodId;
let otherBusinessPaymentMethodId;
let railWasEnabled = false;

function fakeStripe() {
  return {
    paymentIntents: {
      create: jest.fn(async () => ({ id: `pi_g22_${suffix()}`, client_secret: 'cs_g22_fake' })),
      retrieve: jest.fn(async () => ({ id: 'pi_g22_fake', client_secret: 'cs_g22_fake' })),
    },
  };
}

function mockRes() {
  const res = { _status: null, _body: null };
  res.status = (code) => { res._status = code; return res; };
  res.json = (body) => { res._body = body; return res; };
  return res;
}

async function call(handler, { user, params = {}, body = {} }) {
  const req = { user, params, body, get: () => null, ip: '127.0.0.1' };
  const res = mockRes();
  let nextError = null;
  await handler(req, res, (err) => { nextError = err; });
  return { res, nextError };
}

async function makeUser(role) {
  const s = suffix();
  const { rows: [row] } = await pool.query(
    `INSERT INTO users (email, password_hash, first_name, last_name, role)
     VALUES ($1, 'x', 'Track', 'C', $2) RETURNING id`,
    [`g22-${role}-${s}@example.test`, role]);
  return row;
}

beforeAll(async () => {
  const { rows } = await pool.query(`SELECT is_enabled FROM feature_flags WHERE key = 'oxsteed_credit_enabled'`);
  railWasEnabled = rows[0]?.is_enabled === true;
  await pool.query(`UPDATE feature_flags SET is_enabled = TRUE WHERE key = 'oxsteed_credit_enabled'`);
  owner = await makeUser('customer');
  manager = await makeUser('customer');
  member = await makeUser('customer');
  rep = await makeUser('customer');
  outsider = await makeUser('customer');
  // Global capabilities batch (D-1581): business top-ups resolve their
  // currency from the recipient member's verified country, so the fixture
  // member is Didit-verified in the US. Without this the controller fails
  // closed with credit_currency_unresolved before the D-1317 method check
  // below can run. Same pattern as the slice-A fixture updates in the
  // group13 4f/4j suites.
  await pool.query(
    `UPDATE users SET didit_status = 'verified', didit_document_country = 'US' WHERE id = $1`,
    [member.id],
  );
  const { rows: [biz] } = await pool.query(
    `INSERT INTO businesses (business_name, user_id, is_active) VALUES ($1, $2, TRUE) RETURNING id`,
    [`G22 Biz ${suffix()}`, owner.id]);
  businessId = biz.id;
  const { rows: [otherBiz] } = await pool.query(
    `INSERT INTO businesses (business_name, user_id, is_active) VALUES ($1, $2, TRUE) RETURNING id`,
    [`G22 Other Biz ${suffix()}`, owner.id]);
  otherBusinessId = otherBiz.id;
  for (const [user, role] of [[manager, 'manager'], [member, 'representative'], [rep, 'representative']]) {
    await pool.query(
      `INSERT INTO business_members (business_id, member_id, role, status, owner_id, invite_email)
       VALUES ($1, $2, $3, 'active', $4, $5)`,
      [businessId, user.id, role, owner.id, `g22-${suffix()}@example.test`]);
  }
  // D-1317: the business's registered, enabled Stripe payment method,
  // plus a disabled one and another business's method for the refusal
  // cases below.
  const { rows: [method] } = await pool.query(
    `INSERT INTO business_payment_methods (business_id, payment_provider, provider_account_id, display_name, is_primary, is_enabled)
     VALUES ($1, 'stripe', $2, 'Business card', TRUE, TRUE) RETURNING id`,
    [businessId, `acct_g22_${suffix()}`]);
  paymentMethodId = String(method.id);
  const { rows: [disabled] } = await pool.query(
    `INSERT INTO business_payment_methods (business_id, payment_provider, provider_account_id, display_name, is_enabled)
     VALUES ($1, 'stripe', $2, 'Old card', FALSE) RETURNING id`,
    [businessId, `acct_g22_disabled_${suffix()}`]);
  disabledPaymentMethodId = String(disabled.id);
  const { rows: [otherMethod] } = await pool.query(
    `INSERT INTO business_payment_methods (business_id, payment_provider, provider_account_id, display_name, is_primary, is_enabled)
     VALUES ($1, 'stripe', $2, 'Other business card', TRUE, TRUE) RETURNING id`,
    [otherBusinessId, `acct_g22_other_${suffix()}`]);
  otherBusinessPaymentMethodId = String(otherMethod.id);
});

afterAll(async () => {
  const clean = async (sql, params) => { try { await pool.query(sql, params); } catch (_) {} };
  await clean(`DELETE FROM oxsteed_credit_audit_events WHERE action_type = 'credit.topup.business_funded' AND resource_id IN (SELECT id::text FROM oxsteed_credit_topups WHERE funded_by_business_id = $1)`, [businessId]);
  await clean(`DELETE FROM oxsteed_credit_topups WHERE funded_by_business_id = $1 OR customer_id = ANY($2::uuid[])`, [businessId, [member.id, owner.id]]);
  await clean(`DELETE FROM business_payment_methods WHERE business_id = ANY($1::int[])`, [[businessId, otherBusinessId]]);
  await clean(`DELETE FROM business_members WHERE business_id = $1`, [businessId]);
  await clean(`DELETE FROM businesses WHERE id = ANY($1::int[])`, [[businessId, otherBusinessId]]);
  await clean(`DELETE FROM users WHERE id = ANY($1::bigint[])`, [[owner.id, manager.id, member.id, rep.id, outsider.id]]);
  await pool.query(`UPDATE feature_flags SET is_enabled = $1 WHERE key = 'oxsteed_credit_enabled'`, [railWasEnabled]);
  await pool.end();
});

describe('G-22 business-funded Credit', () => {
  test('funded top-up stores the funder, business, reason, payment method, namespaced key, and audit event', async () => {
    const stripe = fakeStripe();
    const key = `g22-key-${suffix()}`;
    const { topup, clientSecret, replayed } = await topupService.createTopup({
      customerId: member.id,
      amountCents: 5000,
      currencyCode: 'USD',
      idempotencyKey: key,
      getStripe: () => stripe,
      fundedBy: { userId: owner.id, businessId, reason: 'Quarterly tools allowance.', businessPaymentMethodId: paymentMethodId },
    });
    expect(replayed).toBe(false);
    expect(clientSecret).toBeTruthy();
    expect(String(topup.funded_by_user_id)).toBe(String(owner.id));
    expect(String(topup.funded_by_business_id)).toBe(String(businessId));
    expect(topup.funding_reason).toBe('Quarterly tools allowance.');
    expect(String(topup.business_payment_method_id)).toBe(paymentMethodId);
    expect(topup.idempotency_key.startsWith('business-funded:')).toBe(true);
    expect(stripe.paymentIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          funded_by_business_id: String(businessId),
          funded_by_user_id: String(owner.id),
        }),
      }),
      expect.anything()
    );
    const { rows: audits } = await pool.query(
      `SELECT actor_user_id, customer_id, reason, after_state FROM oxsteed_credit_audit_events
        WHERE action_type = 'credit.topup.business_funded' AND resource_id = $1`,
      [String(topup.id)]);
    expect(audits.length).toBe(1);
    expect(String(audits[0].actor_user_id)).toBe(String(owner.id));
    expect(String(audits[0].customer_id)).toBe(String(member.id));
    expect(audits[0].reason).toBe('Quarterly tools allowance.');
    expect(audits[0].after_state.businessPaymentMethodId).toBe(paymentMethodId);
  });

  test('D-1317: funding without a business payment method is refused, so a personal card cannot fund it', async () => {
    const stripe = fakeStripe();
    await expect(topupService.createTopup({
      customerId: member.id, amountCents: 5000, currencyCode: 'USD', idempotencyKey: `g22-nomethod-${suffix()}`,
      getStripe: () => stripe,
      fundedBy: { userId: owner.id, businessId, reason: 'No method.' },
    })).rejects.toMatchObject({ code: 'credit_topup_business_payment_method_required', status: 400 });
  });

  test('D-1317: a foreign, disabled, or unknown business payment method is refused', async () => {
    const stripe = fakeStripe();
    for (const [label, methodId] of [
      ['foreign', otherBusinessPaymentMethodId],
      ['disabled', disabledPaymentMethodId],
      ['unknown', '00000000-0000-4000-8000-000000000000'],
    ]) {
      await expect(topupService.createTopup({
        customerId: member.id, amountCents: 5000, currencyCode: 'USD', idempotencyKey: `g22-badmethod-${label}-${suffix()}`,
        getStripe: () => stripe,
        fundedBy: { userId: owner.id, businessId, reason: `${label} method.`, businessPaymentMethodId: methodId },
      })).rejects.toMatchObject({ code: 'credit_topup_business_payment_method_required', status: 400 });
    }
  });

  test('replaying the same funded key returns the same top-up without a second audit event', async () => {
    const stripe = fakeStripe();
    const key = `g22-replay-${suffix()}`;
    const first = await topupService.createTopup({
      customerId: member.id, amountCents: 2500, currencyCode: 'USD', idempotencyKey: key,
      getStripe: () => stripe,
      fundedBy: { userId: manager.id, businessId, reason: 'Replay check.', businessPaymentMethodId: paymentMethodId },
    });
    const second = await topupService.createTopup({
      customerId: member.id, amountCents: 2500, currencyCode: 'USD', idempotencyKey: key,
      getStripe: () => stripe,
      fundedBy: { userId: manager.id, businessId, reason: 'Replay check.', businessPaymentMethodId: paymentMethodId },
    });
    expect(second.replayed).toBe(true);
    expect(second.topup.id).toBe(first.topup.id);
    const { rows } = await pool.query(
      `SELECT 1 FROM oxsteed_credit_audit_events WHERE action_type = 'credit.topup.business_funded' AND resource_id = $1`,
      [String(first.topup.id)]);
    expect(rows.length).toBe(1);
  });

  test('self-service top-up stores no funding columns and a plain key', async () => {
    const stripe = fakeStripe();
    const key = `g22-self-${suffix()}`;
    const { topup } = await topupService.createTopup({
      customerId: owner.id, amountCents: 1000, currencyCode: 'USD', idempotencyKey: key,
      getStripe: () => stripe,
    });
    expect(topup.funded_by_user_id).toBeNull();
    expect(topup.funded_by_business_id).toBeNull();
    expect(topup.funding_reason).toBeNull();
    expect(topup.idempotency_key).toBe(key);
    expect(stripe.paymentIntents.create).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { oxsteed_credit_topup_id: String(topup.id) } }),
      expect.anything()
    );
  });

  test('business read helpers return only that business funded top-ups', async () => {
    const rows = await topupService.listBusinessTopups({ businessId });
    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(rows.every((r) => String(r.funded_by_business_id) === String(businessId))).toBe(true);
    expect(await topupService.getBusinessTopup({ businessId, topupId: rows[0].id })).not.toBeNull();
    expect(await topupService.getBusinessTopup({ businessId: businessId + 999999, topupId: rows[0].id })).toBeNull();
  });

  test('controller refuses a representative, an unknown member, and a missing reason', async () => {
    const asRep = await call(topupController.createBusinessTopup, {
      user: { id: rep.id }, params: { businessId },
      body: { memberId: member.id, amountCents: 1000, currencyCode: 'USD', reason: 'Rep funding.', idempotencyKey: `g22-${suffix()}` },
    });
    expect(asRep.nextError).toMatchObject({ status: 403 });
    const unknownMember = await call(topupController.createBusinessTopup, {
      user: { id: owner.id }, params: { businessId },
      body: { memberId: outsider.id, amountCents: 1000, currencyCode: 'USD', reason: 'Stranger.', idempotencyKey: `g22-${suffix()}` },
    });
    expect(unknownMember.nextError).toMatchObject({ status: 404 });
    const noReason = await call(topupController.createBusinessTopup, {
      user: { id: owner.id }, params: { businessId },
      body: { memberId: member.id, amountCents: 1000, currencyCode: 'USD', idempotencyKey: `g22-${suffix()}` },
    });
    expect(noReason.nextError).toMatchObject({ status: 400 });
  });

  test('D-1317: controller refuses funding with no business payment method, and funds with a registered one', async () => {
    const noMethod = await call(topupController.createBusinessTopup, {
      user: { id: owner.id }, params: { businessId },
      body: { memberId: member.id, amountCents: 1000, currencyCode: 'USD', reason: 'Personal card.', idempotencyKey: `g22-${suffix()}` },
    });
    expect(noMethod.nextError).toMatchObject({ status: 400, code: 'credit_topup_business_payment_method_required' });
    const foreignMethod = await call(topupController.createBusinessTopup, {
      user: { id: owner.id }, params: { businessId },
      body: { memberId: member.id, amountCents: 1000, currencyCode: 'USD', reason: 'Foreign method.', businessPaymentMethodId: otherBusinessPaymentMethodId, idempotencyKey: `g22-${suffix()}` },
    });
    expect(foreignMethod.nextError).toMatchObject({ status: 400, code: 'credit_topup_business_payment_method_required' });
    const funded = await call(topupController.createBusinessTopup, {
      user: { id: owner.id }, params: { businessId },
      body: { memberId: member.id, amountCents: 1000, currencyCode: 'USD', reason: 'Funded with the business method.', businessPaymentMethodId: paymentMethodId, idempotencyKey: `g22-ctrl-${suffix()}` },
    });
    expect(funded.nextError).toBeNull();
    expect(funded.res._status).toBe(201);
    expect(String(funded.res._body.topup.businessPaymentMethodId)).toBe(paymentMethodId);
    expect(funded.res._body.topup.fundedByBusinessId).toBe(String(businessId));
  });

  test('D-1317: the business payment methods list returns only this business enabled Stripe methods', async () => {
    const { res, nextError } = await call(topupController.listBusinessPaymentMethods, {
      user: { id: owner.id }, params: { businessId }, body: {},
    });
    expect(nextError).toBeNull();
    expect(res._body.paymentMethods.map((m) => m.id)).toContain(paymentMethodId);
    expect(res._body.paymentMethods.map((m) => m.id)).not.toContain(disabledPaymentMethodId);
    expect(res._body.paymentMethods.map((m) => m.id)).not.toContain(otherBusinessPaymentMethodId);
    expect(res._body.paymentMethods.every((m) => m.paymentProvider === 'stripe')).toBe(true);
    const asOutsider = await call(topupController.listBusinessPaymentMethods, {
      user: { id: outsider.id }, params: { businessId }, body: {},
    });
    expect(asOutsider.nextError).toMatchObject({ status: 403 });
  });
});
