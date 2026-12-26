'use strict';

// Run the real controller, reserveSlice, audit and transaction wrapper
// against mock pg and a fake Stripe object. No real lender, wallet or
// provider transaction is used.
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
jest.unmock('../utils/transaction');
const mockStripe = { paymentIntents: { create: jest.fn(), retrieve: jest.fn() } };
jest.mock('stripe', () => jest.fn(() => mockStripe));

const { fundRaise } = require('../controllers/lenderController');
const funding = require('../services/lender/fundingService');
const { errorHandler } = require('../middleware/errorHandler');

const USER = '10000000-0000-4000-8000-000000000001';
const OTHER = '10000000-0000-4000-8000-000000000002';
const RAISE = '20000000-0000-4000-8000-000000000001';
const RAISE_B = '20000000-0000-4000-8000-000000000002';
const key = 'fund-request-fixture';
function makeRaise(id = RAISE, override = {}) {
  return { id, status: 'open', goal_cents: '1000', funded_cents: '0', reserved_cents: '0',
    annual_rate_bps: 800, term_months: 12, minimum_slice_cents: '100', deadline_at: '2099-01-01T00:00:00.000Z', ...override };
}
function makeCommitment(override = {}) {
  return { id: 'commit-fixture', raise_id: RAISE, lender_user_id: USER, amount_cents: '1000',
    payout_interval_months: 1, payment_method: 'card', idempotency_key: USER + ':' + key,
    status: 'reserved', stripe_payment_intent_id: 'pi_existing', ...override };
}

function app(user = USER) {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => { req.user = { id: user, role: 'customer' }; next(); });
  a.post('/raises/:id/fund', fundRaise);
  a.use(errorHandler);
  return a;
}
function post({ raiseId = RAISE, user = USER, amountCents = 1000, payoutIntervalMonths = 1,
  paymentMethod = 'proof', requestKey = key } = {}) {
  return request(app(user)).post(`/raises/${raiseId}/fund`).set('Idempotency-Key', requestKey)
    .send({ amountCents, payoutIntervalMonths, paymentMethod });
}

const calls = () => mockQuery.mock.calls.map(([sql]) => String(sql).trim().replace(/\s+/g, ' '));
const noReserveWrites = () => {
  expect(calls().some(s => /INSERT INTO lender_commitments|UPDATE lender_raises|INSERT INTO lender_audit_events/.test(s))).toBe(false);
};

function mockFixture({ rows = [makeRaise(), makeRaise(RAISE_B)], existing = [], lockRace = null, insertRace = null, refuseAttach = false } = {}) {
  const raises = new Map(rows.map(r => [r.id, { ...r }]));
  const commitments = new Map(existing.map(c => [c.idempotency_key, { ...c }]));
  const audit = [];
  let sequence = 0;
  mockQuery.mockImplementation(async (raw, params) => {
    const sql = String(raw).trim().replace(/\s+/g, ' ');
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql)) return { rows: [], rowCount: 0 };
    if (/FROM lender_raises WHERE id = \$1 AND status IN/.test(sql)) {
      const r = raises.get(params[0]);
      return { rows: r && ['open','fully_funded','closed'].includes(r.status) ? [{ ...r }] : [] };
    }
    if (/SELECT \* FROM lender_commitments WHERE idempotency_key = \$1 AND lender_user_id = \$2/.test(sql)) {
      const row = commitments.get(params[0]);
      return { rows: row && row.lender_user_id === params[1] ? [{ ...row }] : [] };
    }
    if (/SELECT \* FROM lender_raises WHERE id = \$1 FOR UPDATE/.test(sql)) {
      if (lockRace) {
        commitments.set(lockRace.idempotency_key, { ...lockRace });
        raises.get(params[0]).reserved_cents = lockRace.amount_cents;
        lockRace = null;
      }
      const r = raises.get(params[0]); return { rows: r ? [{ ...r }] : [] };
    }
    if (/^INSERT INTO lender_commitments /.test(sql)) {
      expect(sql).toContain('ON CONFLICT (idempotency_key) DO NOTHING');
      if (insertRace) {
        commitments.set(insertRace.idempotency_key, { ...insertRace });
        insertRace = null;
      }
      if (commitments.has(params[6])) return { rows: [], rowCount: 0 };
      expect(params[4]).toBe('reserved');
      const c = {
        id: 'synthetic-commit-' + (++sequence), raise_id: params[0], lender_user_id: params[1],
        amount_cents: String(params[2]), payout_interval_months: params[3], status: params[4],
        payment_method: params[5], idempotency_key: params[6], stripe_payment_intent_id: null,
      };
      commitments.set(c.idempotency_key, c);
      return { rows: [{ ...c }], rowCount: 1 };
    }
    if (/^UPDATE lender_raises SET reserved_cents = reserved_cents \+ \$2/.test(sql)) {
      const r = raises.get(params[0]);
      r.reserved_cents = String(Number(r.reserved_cents) + params[1]);
      return { rows: [], rowCount: 1 };
    }
    if (/^INSERT INTO lender_audit_events/.test(sql)) {
      audit.push(params); return { rows: [], rowCount: 1 };
    }
    if (/^UPDATE lender_commitments SET stripe_payment_intent_id/.test(sql)) {
      expect(sql).toContain("status IN ('reserved', 'pending_payment')");
      expect(sql).toContain('(stripe_payment_intent_id IS NULL OR stripe_payment_intent_id = $3)');
      const c = [...commitments.values()].find(x => x.id === params[0] && x.lender_user_id === params[1]);
      if (refuseAttach || !c || !['reserved','pending_payment'].includes(c.status) || (c.stripe_payment_intent_id && c.stripe_payment_intent_id !== params[2])) {
        return { rows: [] };
      }
      c.stripe_payment_intent_id = params[2]; return { rows: [{ ...c }] };
    }
    throw Error('Unexpected mocked SQL: ' + sql);
  });
  return { raises, commitments, audit };
}
function providerIntent(c, override = {}) {
  return {
    id: c.stripe_payment_intent_id, amount: Number(c.amount_cents), currency: 'usd',
    status: 'requires_payment_method', client_secret: 'synthetic-secret',
    metadata: { lender_commitment_id: c.id, lender_user_id: c.lender_user_id, lender_payment_method: c.payment_method },
    ...override,
  };
}

beforeEach(() => {
  resetMocks();
  process.env.STRIPE_SECRET_KEY = 'sk_test_synthetic';
  mockStripe.paymentIntents.create.mockReset().mockResolvedValue({ id: 'pi_new', client_secret: 'synthetic-secret' });
  mockStripe.paymentIntents.retrieve.mockReset();
});

test('proof claim filling its raise can replay exactly without another reservation or audit', async () => {
  const f = mockFixture();
  const first = await post();
  expect(first.status).toBe(201);
  expect(f.raises.get(RAISE).reserved_cents).toBe('1000');
  expect(f.audit).toHaveLength(1);
  expect(f.commitments.size).toBe(1);
  mockQuery.mockClear();
  const again = await post();
  expect(again.status).toBe(201);
  expect(again.body.commitment).toEqual(first.body.commitment);
  expect(again.body.payment).toBeNull();
  expect(f.raises.get(RAISE).reserved_cents).toBe('1000');
  expect(f.audit).toHaveLength(1);
  noReserveWrites();
});

test.each(['card','ach'])('a full-capacity %s reservation retrieves the same attached provider intent, never creates another', async method => {
  const f = mockFixture();
  const first = await post({ paymentMethod: method });
  expect(first.status).toBe(201);
  const c = first.body.commitment;
  expect(c.stripe_payment_intent_id).toBe('pi_new');
  expect(first.body.payment).toEqual({ clientSecret: 'synthetic-secret', paymentIntentId: 'pi_new' });
  const [params, options] = mockStripe.paymentIntents.create.mock.calls[0];
  expect(params.amount).toBe(1000);
  expect(params.currency).toBe('usd');
  expect(params.metadata).toEqual({ lender_commitment_id: c.id, lender_user_id: USER, lender_payment_method: method });
  expect(options.idempotencyKey).toBe(`lender-pi:${c.id}:${method}`);
  mockStripe.paymentIntents.retrieve.mockResolvedValue(providerIntent(c));
  mockQuery.mockClear();
  const again = await post({ paymentMethod: method });
  expect(again.status).toBe(201);
  expect(again.body.commitment.id).toBe(c.id);
  expect(again.body.payment).toEqual(first.body.payment);
  expect(mockStripe.paymentIntents.create).toHaveBeenCalledTimes(1);
  expect(mockStripe.paymentIntents.retrieve).toHaveBeenCalledWith('pi_new');
  expect(f.audit).toHaveLength(1);
  noReserveWrites();
});

test.each([
  { raiseId: RAISE_B }, { amountCents: 900 }, { payoutIntervalMonths: 2 }, { paymentMethod: 'ach' }, { paymentMethod: 'proof' },
])('same scoped key with changed details (%j) rejects before any additional reserve/provider action', async changes => {
  const existing = makeCommitment();
  const f = mockFixture({ rows: [makeRaise(RAISE, { reserved_cents: '1000' }), makeRaise(RAISE_B)], existing: [existing] });
  const res = await post({ paymentMethod: 'card', ...changes });
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('lender_funding_idempotency_conflict');
  expect(res.body).not.toHaveProperty('commitment');
  expect(res.body).not.toHaveProperty('payment');
  expect(f.audit).toHaveLength(0);
  expect(calls()).toContain('ROLLBACK');
  expect(calls().some(s => /lender_raises WHERE id = \$1 FOR UPDATE/.test(s))).toBe(false);
  expect(mockStripe.paymentIntents.create).not.toHaveBeenCalled();
  expect(mockStripe.paymentIntents.retrieve).not.toHaveBeenCalled();
  noReserveWrites();
});

test('another lender with the same client key owns only their separately scoped commitment', async () => {
  const f = mockFixture({ rows: [makeRaise(RAISE, { goal_cents: '2000', reserved_cents: '1000' })],
    existing: [makeCommitment()] });
  const res = await post({ user: OTHER });
  expect(res.status).toBe(201);
  expect(res.body.commitment.lender_user_id).toBe(OTHER);
  expect(res.body.commitment.idempotency_key).toBe(OTHER + ':' + key);
  expect(res.body.commitment.id).not.toBe('commit-fixture');
  expect(f.commitments.size).toBe(2);
  expect(f.raises.get(RAISE).reserved_cents).toBe('2000');
  expect(mockStripe.paymentIntents.retrieve).not.toHaveBeenCalled();
});

test('concurrent exact retry sees the first commitment after acquiring the raise lock, before full-capacity validation', async () => {
  const c = makeCommitment({ payment_method: 'proof', stripe_payment_intent_id: null });
  const f = mockFixture({ lockRace: c });
  const res = await post();
  expect(res.status).toBe(201);
  expect(res.body.commitment).toEqual(c);
  expect(f.raises.get(RAISE).reserved_cents).toBe('1000');
  expect(calls().filter(s => /FROM lender_commitments WHERE idempotency_key/.test(s))).toHaveLength(2);
  noReserveWrites();
});

test('cross-raise concurrent same-key insert conflict rechecks actual scoped payload, rolls back and does not increment capacity', async () => {
  const c = makeCommitment({ raise_id: RAISE_B, payment_method: 'proof', stripe_payment_intent_id: null });
  const f = mockFixture({ insertRace: c });
  const res = await post();
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('lender_funding_idempotency_conflict');
  expect(res.body).not.toHaveProperty('commitment');
  expect(f.raises.get(RAISE).reserved_cents).toBe('0');
  expect(f.audit).toHaveLength(0);
  expect(calls().filter(s => /FROM lender_commitments WHERE idempotency_key/.test(s))).toHaveLength(3);
  expect(calls()).toContain('ROLLBACK');
  expect(calls().some(s => /UPDATE lender_raises|INSERT INTO lender_audit_events/.test(s))).toBe(false);
});

test('unexpected global key collision with a foreign owner row cannot be replayed or leaked', async () => {
  const privateOther = makeCommitment({ lender_user_id: OTHER, proof_reference: 'private-other-proof' });
  const f = mockFixture({ existing: [privateOther] });
  const res = await post();
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('lender_funding_idempotency_conflict');
  expect(JSON.stringify(res.body)).not.toContain('private-other-proof');
  expect(f.audit).toHaveLength(0);
  expect(f.raises.get(RAISE).reserved_cents).toBe('0');
});

test.each([
  [{ status: 'closed' }, {}, 'lender_raise_not_open'],
  [{ deadline_at: '2000-01-01T00:00:00.000Z' }, {}, 'lender_raise_deadline_passed'],
  [{ goal_cents: '500' }, {}, 'lender_oversubscribe'],
  [{ minimum_slice_cents: '500' }, { amountCents: 400 }, 'lender_below_minimum_slice'],
  [{}, { payoutIntervalMonths: 13 }, 'validation_failed'],
  [{ term_months: 600 }, { payoutIntervalMonths: 121 }, 'validation_failed'],
  [{ goal_cents: '2000000000000' }, { amountCents: 1000000000001 }, 'validation_failed'],
])('new funding still refuses invalid live constraints (%j / %j)', async (raiseOverrides, options, code) => {
  const f = mockFixture({ rows: [makeRaise(RAISE, raiseOverrides)] });
  const res = await post(options);
  expect(res.body.code).toBe(code);
  expect(f.commitments.size).toBe(0);
  expect(f.audit).toHaveLength(0);
  expect(mockStripe.paymentIntents.create).not.toHaveBeenCalled();
  noReserveWrites();
});

test.each(['active','matured','cancelled','refunded','disputed','awaiting_proof_review'])('terminal/non-payable commitment %s returns recorded state without re-opening Stripe', async status => {
  const c = makeCommitment({ status, stripe_payment_intent_id: null });
  mockFixture({ rows: [makeRaise(RAISE, { status:'fully_funded', funded_cents: '1000' })], existing: [c] });
  const res = await post({ paymentMethod: 'card' });
  expect(res.status).toBe(201);
  expect(res.body.commitment.status).toBe(status);
  expect(res.body.payment).toBeNull();
  expect(mockStripe.paymentIntents.create).not.toHaveBeenCalled();
  expect(mockStripe.paymentIntents.retrieve).not.toHaveBeenCalled();
  noReserveWrites();
});

test.each([
  { status: 'closed' }, { deadline_at: '2000-01-01T00:00:00.000Z' },
])('an existing reserved commitment can be read but never starts another provider operation after the raise closes/expires (%j)', async overrides => {
  const c = makeCommitment();
  mockFixture({ rows: [makeRaise(RAISE, { reserved_cents: '1000', ...overrides })], existing: [c] });
  const res = await post({ paymentMethod: 'card' });
  expect(res.status).toBe(201);
  expect(res.body.commitment.id).toBe(c.id);
  expect(res.body.payment).toBeNull();
  expect(mockStripe.paymentIntents.create).not.toHaveBeenCalled();
  expect(mockStripe.paymentIntents.retrieve).not.toHaveBeenCalled();
});

test('a legacy failed commitment with no current remaining capacity or no prior payment returns no payment action', async () => {
  for (const [raise, stripePI] of [
    [makeRaise(RAISE, { reserved_cents:'1000' }), 'pi_existing'],
    [makeRaise(), null],
  ]) {
    resetMocks();
    const c = makeCommitment({ status:'failed', stripe_payment_intent_id:stripePI });
    mockFixture({ rows:[raise], existing:[c] });
    const res = await post({ paymentMethod:'card' });
    expect(res.status).toBe(201);
    expect(res.body.payment).toBeNull();
    expect(mockStripe.paymentIntents.create).not.toHaveBeenCalled();
    expect(mockStripe.paymentIntents.retrieve).not.toHaveBeenCalled();
  }
});

test('unattached reserved retry uses original provider idempotency key and never reserves another slice', async () => {
  const c = makeCommitment({ stripe_payment_intent_id: null, status:'pending_payment' });
  const f = mockFixture({ rows:[makeRaise(RAISE, { reserved_cents:'1000' })], existing:[c] });
  const res = await post({ paymentMethod:'card' });
  expect(res.status).toBe(201);
  expect(res.body.commitment.id).toBe(c.id);
  expect(res.body.commitment.stripe_payment_intent_id).toBe('pi_new');
  expect(mockStripe.paymentIntents.create.mock.calls[0][1].idempotencyKey).toBe(`lender-pi:${c.id}:card`);
  expect(f.audit).toHaveLength(0);
  noReserveWrites();
});

test.each(['succeeded','processing','canceled'])('provider %s is not a second payable action', async status => {
  const c = makeCommitment();
  mockFixture({ rows:[makeRaise(RAISE,{ reserved_cents:'1000' })], existing:[c] });
  mockStripe.paymentIntents.retrieve.mockResolvedValue(providerIntent(c,{ status }));
  const res = await post({ paymentMethod:'card' });
  expect(res.status).toBe(201);
  expect(res.body.payment).toBeNull();
  expect(mockStripe.paymentIntents.create).not.toHaveBeenCalled();
});

test('a provider intent with wrong metadata or amount does not disclose any payment secret', async () => {
  const c = makeCommitment();
  for (const override of [{ amount:5000 }, { metadata:{ lender_commitment_id:c.id, lender_user_id:OTHER, lender_payment_method:'card' } }]) {
    resetMocks();
    mockFixture({ rows:[makeRaise(RAISE,{ reserved_cents:'1000' })], existing:[c] });
    mockStripe.paymentIntents.retrieve.mockResolvedValue(providerIntent(c,{ ...override, client_secret:'wrong-scope-secret' }));
    const res = await post({ paymentMethod:'card' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('lender_funding_payment_mismatch');
    expect(JSON.stringify(res.body)).not.toContain('wrong-scope-secret');
    expect(mockStripe.paymentIntents.create).not.toHaveBeenCalled();
  }
});

test('an attachment race must not overwrite an existing payment intent or return the unattached secret', async () => {
  const c = makeCommitment({ stripe_payment_intent_id:null });
  mockFixture({ rows:[makeRaise(RAISE,{ reserved_cents:'1000' })], existing:[c], refuseAttach:true });
  const res = await post({ paymentMethod:'card' });
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('lender_funding_state_changed');
  expect(res.body).not.toHaveProperty('payment');
  noReserveWrites();
});

test('terminal commitment with an attached PI still returns no client secret or provider operations', async () => {
  const c = makeCommitment({ status:'active' });
  mockFixture({ rows:[makeRaise(RAISE,{status:'fully_funded',funded_cents:'1000'})], existing:[c] });
  const res = await post({ paymentMethod:'card' });
  expect(res.status).toBe(201);
  expect(res.body.commitment.stripe_payment_intent_id).toBe(c.stripe_payment_intent_id);
  expect(res.body.payment).toBeNull();
  expect(mockStripe.paymentIntents.create).not.toHaveBeenCalled();
  expect(mockStripe.paymentIntents.retrieve).not.toHaveBeenCalled();
});

test('legacy failed row with current valid capacity can only resume its existing attached matched intent', async () => {
  const c = makeCommitment({ status:'failed' });
  mockFixture({ existing:[c] });
  mockStripe.paymentIntents.retrieve.mockResolvedValue(providerIntent(c));
  const res = await post({ paymentMethod:'card' });
  expect(res.status).toBe(201);
  expect(res.body.payment.paymentIntentId).toBe(c.stripe_payment_intent_id);
  expect(mockStripe.paymentIntents.retrieve).toHaveBeenCalledWith(c.stripe_payment_intent_id);
  expect(mockStripe.paymentIntents.create).not.toHaveBeenCalled();
  noReserveWrites();
});

test('unattached provider creation without an actual provider id cannot attach or return its secret', async () => {
  const c = makeCommitment({ stripe_payment_intent_id:null });
  mockFixture({ rows:[makeRaise(RAISE,{ reserved_cents:'1000' })], existing:[c] });
  mockStripe.paymentIntents.create.mockResolvedValue({ client_secret:'unverified-secret' });
  const res = await post({ paymentMethod:'card' });
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('lender_funding_payment_mismatch');
  expect(JSON.stringify(res.body)).not.toContain('unverified-secret');
  expect(calls().some(q=>q.startsWith('UPDATE lender_commitments SET stripe_payment_intent_id'))).toBe(false);
  noReserveWrites();
});
