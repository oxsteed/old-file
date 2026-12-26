'use strict';

// No real DB, payment, or external identity operation. The real controllers,
// domain services and transaction wrapper run against synthetic pg rows.
const express = require('express');
const request = require('supertest');
const crypto = require('crypto');
const { mockQuery, resetMocks } = require('./setup');
jest.unmock('../utils/transaction');
jest.mock('../services/oxsteedCreditService', () => ({
  ...jest.requireActual('../services/oxsteedCreditService'),
  assertCreditRailEnabled: jest.fn().mockResolvedValue(true),
}));
jest.mock('../services/invest/creditLots', () => ({
  ...jest.requireActual('../services/invest/creditLots'),
  allocateEligibleLots: jest.fn(),
}));
jest.mock('../services/oxsteedCreditReservationService', () => ({
  ...jest.requireActual('../services/oxsteedCreditReservationService'),
  reserveFunds: jest.fn(),
}));
jest.mock('../services/invest/investmentSubledger', () => ({
  ...jest.requireActual('../services/invest/investmentSubledger'),
  appendEntry: jest.fn(),
}));

const ctrl = require('../controllers/investController');
const { createCommitment } = require('../services/invest/settlementService');
const { allocateEligibleLots } = require('../services/invest/creditLots');
const { assertCreditRailEnabled } = require('../services/oxsteedCreditService');
const { reserveFunds } = require('../services/oxsteedCreditReservationService');
const { appendEntry } = require('../services/invest/investmentSubledger');
const { errorHandler } = require('../middleware/errorHandler');

const USER = '10000000-0000-4000-8000-000000000001';
const OTHER = '10000000-0000-4000-8000-000000000002';
const OPP = '20000000-0000-4000-8000-000000000001';
const OTHER_OPP = '20000000-0000-4000-8000-000000000002';
const APP = '30000000-0000-4000-8000-000000000001';
const V1 = 'abcdef00-0000-4000-8000-000000000001';
const V2 = 'abcdef00-0000-4000-8000-000000000002';
const BODY = 'Synthetic legal text fixture only.\n\nExact whitespace and language: مثال.\n';
const HASH = crypto.createHash('sha256').update(BODY, 'utf8').digest('hex');
const stamp = '2026-12-25T10:01:02.000Z';

const opportunity = { id: OPP, business_id: 71, created_by: OTHER, status: 'published', target_cents: '10000', current_agreement_version_id: V1 };
const draft = { id: APP, user_id: USER, opportunity_id: OPP, status: 'draft', agreement_version_id: V1, agreement_accepted_at: null, expected_version: 1 };
const version = { id: V1, opportunity_id: OPP, version_number: 1, content_hash: HASH, body: BODY, created_by: OTHER, created_at: stamp };
const approved = { ...draft, status: 'approved', identity_verified: true, authority_verified: true };

function app({ user = USER, role = 'customer' } = {}) {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => { req.user = { id: user, role }; next(); });
  a.get('/opportunities/:id/agreement-versions', ctrl.listAgreementVersions);
  a.post('/applications/:id/accept-agreement', ctrl.acceptAgreement);
  a.use(errorHandler);
  return a;
}

function query(req) {
  const text = String(req);
  return text.trim().replace(/\s+/g, ' ');
}
const sqlCalls = () => mockQuery.mock.calls.map(([sql]) => query(sql));

function installRoutes(handlers) {
  mockQuery.mockImplementation(async (sql, params) => {
    const q = query(sql);
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(q)) return { rows: [], rowCount: 0 };
    for (const [pattern, result] of handlers) {
      if (pattern.test(q)) return typeof result === 'function' ? result(params, q) : result;
    }
    throw Error('Unexpected mocked query: ' + q);
  });
}

function agreementListFixture({ representative = false, relationship = false, position = false, user = USER } = {}) {
  installRoutes([
    [/SELECT \* FROM investment_opportunities WHERE id = \$1$/, (params) => {
      expect(params).toEqual([OPP]); return { rows: [opportunity] };
    }],
    [/SELECT 1 FROM businesses WHERE id/, (params) => {
      expect(params).toEqual([71, user]); return { rows: representative ? [{ '?column?': 1 }] : [] };
    }],
    [/SELECT id, status FROM investment_participation_applications WHERE user_id/, (params, sql) => {
      expect(params).toEqual([user, OPP]);
      expect(sql).toContain("status IN ('draft', 'submitted', 'under_review', 'needs_information', 'approved')");
      return { rows: relationship ? [{ id: APP, status: 'draft' }] : [] };
    }],
    [/SELECT 1 FROM investment_commitments WHERE user_id/, (params, sql) => {
      expect(params).toEqual([user, OPP]);
      expect(sql).toContain("status IN ('reserved', 'completed')");
      expect(sql).toContain("FROM investment_positions");
      return { rows: position ? [{ '?column?': 1 }] : [] };
    }],
    [/FROM investment_agreement_versions WHERE opportunity_id/, (params, sql) => {
      expect(params).toEqual([OPP]);
      expect(sql).toMatch(/content_hash, body, created_by, created_at/);
      expect(sql).toContain('ORDER BY version_number DESC');
      return { rows: [version] };
    }],
  ]);
}

function acceptFixture({ before = draft, after = draft, currentVersionId = V1, versionExists = true } = {}) {
  installRoutes([
    [/SELECT user_id, opportunity_id FROM investment_participation_applications WHERE id = \$1$/, (params) => {
      expect(params).toEqual([APP]);
      return { rows: before ? [{ user_id: before.user_id, opportunity_id: before.opportunity_id }] : [] };
    }],
    [/SELECT current_agreement_version_id FROM investment_opportunities WHERE id = \$1 FOR UPDATE$/, (params) => {
      expect(params).toEqual([OPP]);
      return { rows: [{ current_agreement_version_id: currentVersionId }] };
    }],
    [/SELECT \* FROM investment_participation_applications WHERE id = \$1 FOR UPDATE$/, (params) => {
      expect(params).toEqual([APP]); return { rows: after ? [after] : [] };
    }],
    [/SELECT id FROM investment_agreement_versions WHERE id = \$1 AND opportunity_id = \$2$/, (params) => {
      expect(params).toEqual([currentVersionId, OPP]);
      return { rows: versionExists ? [{ id: currentVersionId }] : [] };
    }],
    [/UPDATE investment_participation_applications SET agreement_version_id = \$2, agreement_accepted_at = NOW\(\)/, (params, sql) => {
      expect(params).toEqual([APP, currentVersionId]);
      expect(sql).toContain('expected_version = expected_version + 1');
      return { rows: [{ ...after, agreement_version_id: currentVersionId, agreement_accepted_at: stamp, expected_version: after.expected_version + 1 }] };
    }],
  ]);
}

function expectNoAcceptance() {
  expect(sqlCalls().some(q => q.startsWith('UPDATE investment_participation_applications'))).toBe(false);
  expect(sqlCalls()).not.toContain('COMMIT');
}

const input = { userId: USER, opportunityId: OPP, applicationId: APP, agreementVersionId: V1, amountCents: 1234, currencyCode: 'USD', idempotencyKey: 'commit-fixture' };

function commitmentFixture({ application = { ...approved, agreement_accepted_at: stamp }, currentVersionId = V1, existing = null, reserved = 0 } = {}) {
  let committed;
  installRoutes([
    [/SELECT \* FROM investment_commitments WHERE idempotency_key = \$1$/, (params) => {
      expect(params).toEqual([input.idempotencyKey]); return { rows: existing ? [existing] : [] };
    }],
    [/SELECT \* FROM investment_opportunities WHERE id = \$1 FOR UPDATE$/, (params) => {
      expect(params).toEqual([OPP]); return { rows: [{ ...opportunity, current_agreement_version_id: currentVersionId }] };
    }],
    [/SELECT deadline_at IS NOT NULL/, (params) => {
      expect(params).toEqual([OPP]); return { rows: [{ past_deadline: false }] };
    }],
    [/SELECT \* FROM investment_participation_applications WHERE id = \$1 FOR UPDATE$/, (params) => {
      expect(params).toEqual([APP]); return { rows: [application] };
    }],
    [/SELECT \* FROM investment_agreement_versions WHERE id = \$1$/, (params) => {
      expect(params).toEqual([V1]); return { rows: [version] };
    }],
    [/SELECT COALESCE\(SUM\(amount_cents\)/, (params) => {
      expect(params).toEqual([OPP, currentVersionId]); return { rows: [{ reserved_total: String(reserved) }] };
    }],
    [/^INSERT INTO investment_commitments/, (params) => {
      expect(params.slice(1)).toEqual([USER, OPP, APP, 1234, 'USD', V1, 1, 1, input.idempotencyKey]);
      committed = {
        id: params[0], user_id: USER, opportunity_id: OPP, application_id: APP,
        agreement_version_id: V1, agreement_version_number: 1, amount_cents: '1234',
        currency_code: 'USD', status: 'reserved', idempotency_key: input.idempotencyKey,
      };
      return { rows: [committed] };
    }],
    [/^INSERT INTO investment_commitment_lots/, (params) => {
      expect(params).toEqual([committed.id, 501, 1234]); return { rows: [] };
    }],
    [/^UPDATE investment_commitments SET credit_reservation_id/, (params) => {
      expect(params).toEqual([committed.id, 'synthetic-reservation']);
      committed.credit_reservation_id = params[1]; return { rows: [] };
    }],
    [/^INSERT INTO investment_settlements/, (params, sql) => {
      expect(params).toEqual([OPP, committed.id, 1234, 'USD', 1, USER]);
      expect(sql).toContain("'escrow_expectation', 'pending_partner_confirmation'");
      return { rows: [] };
    }],
    [/SELECT \* FROM investment_commitments WHERE id = \$1$/, (params) => {
      expect(params).toEqual([committed.id]); return { rows: [committed] };
    }],
  ]);
}

function expectNoReservation() {
  expect(allocateEligibleLots).not.toHaveBeenCalled();
  expect(reserveFunds).not.toHaveBeenCalled();
  expect(appendEntry).not.toHaveBeenCalled();
  expect(sqlCalls().some(q => q.startsWith('INSERT INTO investment_') || q.startsWith('UPDATE investment_'))).toBe(false);
}

beforeEach(() => {
  resetMocks();
  process.env.INVEST_ENABLED = 'true';
  process.env.INVEST_COMMITMENTS_ENABLED = 'true';
  assertCreditRailEnabled.mockClear();
  allocateEligibleLots.mockReset().mockResolvedValue({ allocations: [{ lotId: 501, amountCents: 1234 }], eligibleBalance: { accountId: 56 } });
  reserveFunds.mockReset().mockResolvedValue({ reservation: { id: 'synthetic-reservation' } });
  appendEntry.mockReset().mockResolvedValue({});
});

test.each([
  ['related draft applicant', { relationship: true }, 'customer'],
  ['related investor with position or commitment', { position: true }, 'customer'],
  ['entity representative', { representative: true }, 'customer'],
  ['reviewer', {}, 'admin'],
])('the %s sees exact stored body and hash only via the scoped agreement-version DTO', async (_name, opts, role) => {
  agreementListFixture(opts);
  const res = await request(app({ role })).get(`/opportunities/${OPP}/agreement-versions`);
  expect(res.status).toBe(200);
  expect(res.body).toEqual({
    acceptanceVersionBound: true,
    agreementVersions: [{
      id: V1, opportunityId: OPP, versionNumber: 1, contentHash: HASH,
      body: BODY, acceptanceVersionBound: true, createdBy: OTHER, createdAt: stamp,
    }],
  });
  expect(crypto.createHash('sha256').update(res.body.agreementVersions[0].body).digest('hex')).toBe(HASH);
});

test('unrelated customer cannot read any agreement text or acceptance marker', async () => {
  agreementListFixture({ user: OTHER });
  const res = await request(app({ user: OTHER })).get(`/opportunities/${OPP}/agreement-versions`);
  expect(res.status).toBe(404);
  expect(res.body).not.toHaveProperty('agreementVersions');
  expect(res.body).not.toHaveProperty('acceptanceVersionBound');
  expect(JSON.stringify(res.body)).not.toContain(BODY);
  expect(sqlCalls().some(q => q.includes('FROM investment_agreement_versions'))).toBe(false);
});

test.each([
  [{}, 'invest_application_agreement_required'],
  [{ agreementVersionId: 'not-a-version' }, 'invest_application_agreement_invalid'],
  [{ agreementVersionId: [V1] }, 'invest_application_agreement_invalid'],
])('unbound/malformed acceptance (%j) is refused before any read or write', async (payload, code) => {
  const res = await request(app()).post(`/applications/${APP}/accept-agreement`).send(payload);
  expect(res.status).toBe(400);
  expect(res.body.code).toBe(code);
  expect(mockQuery).not.toHaveBeenCalled();
});

test('a different applicant cannot accept or inspect the opportunity agreement through this write endpoint', async () => {
  acceptFixture({ before: { ...draft, user_id: OTHER } });
  const res = await request(app()).post(`/applications/${APP}/accept-agreement`).send({ agreementVersionId: V1 });
  expect(res.status).toBe(403);
  expect(res.body.code).toBe('invest_application_not_owner');
  expect(sqlCalls().some(q => q.includes('FROM investment_opportunities'))).toBe(false);
  expectNoAcceptance();
});

test('if app ownership or opportunity scope changes between discovery and its lock, fail closed', async () => {
  for (const [after, code] of [
    [{ ...draft, user_id: OTHER }, 'invest_application_not_owner'],
    [{ ...draft, opportunity_id: OTHER_OPP }, 'invest_application_version_conflict'],
  ]) {
    resetMocks();
    acceptFixture({ after });
    const res = await request(app()).post(`/applications/${APP}/accept-agreement`).send({ agreementVersionId: V1 });
    expect(res.body.code).toBe(code);
    expect(sqlCalls()).toContain('ROLLBACK');
    expectNoAcceptance();
  }
});

test('a new current agreement returned under the opportunity lock rejects a previous version without stamping acceptance', async () => {
  acceptFixture({ currentVersionId: V2 });
  const res = await request(app()).post(`/applications/${APP}/accept-agreement`).send({ agreementVersionId: V1 });
  expect(res.status).toBe(409);
  expect(res.body.code).toBe('invest_application_agreement_stale');
  expect(sqlCalls()).toContain('ROLLBACK');
  const lockOpp = sqlCalls().findIndex(q => q.includes('investment_opportunities') && q.endsWith('FOR UPDATE'));
  const lockApp = sqlCalls().findIndex(q => q.includes('investment_participation_applications') && q.endsWith('FOR UPDATE'));
  expect(lockOpp).toBeGreaterThan(0);
  expect(lockApp).toBeGreaterThan(lockOpp);
  expectNoAcceptance();
});

test('missing or foreign controlling version and approved applications do not gain acceptance', async () => {
  for (const [opts, code] of [
    [{ currentVersionId: null }, 'invest_agreement_not_found'],
    [{ versionExists: false }, 'invest_agreement_not_found'],
    [{ after: approved }, 'invest_application_accept_invalid'],
  ]) {
    resetMocks();
    acceptFixture(opts);
    const res = await request(app()).post(`/applications/${APP}/accept-agreement`).send({ agreementVersionId: V1 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe(code);
    expectNoAcceptance();
  }
});

test.each(['draft', 'submitted', 'under_review', 'needs_information'])(
  'explicit current version acceptance records actual version and timestamp for %s',
  async (status) => {
    acceptFixture({ after: { ...draft, status } });
    const res = await request(app()).post(`/applications/${APP}/accept-agreement`).send({ agreementVersionId: V1.toUpperCase() });
    expect(res.status).toBe(200);
    expect(res.body.application).toEqual(expect.objectContaining({
      id: APP, status, agreementVersionId: V1, agreementAcceptedAt: stamp, expectedVersion: 2,
    }));
    const writes = sqlCalls().filter(q => q.startsWith('UPDATE investment_participation_applications'));
    expect(writes).toHaveLength(1);
    expect(sqlCalls()).toContain('COMMIT');
  },
);

test('approved application with matching seeded version ID but no acceptance timestamp cannot reserve Credit', async () => {
  commitmentFixture({ application: approved });
  await expect(createCommitment(input)).rejects.toMatchObject({ code: 'invest_commitment_application_agreement_not_accepted', status: 409 });
  expect(sqlCalls()).toContain('ROLLBACK');
  expect(sqlCalls()).not.toContain('COMMIT');
  expectNoReservation();
});

test('current agreement and application ownership/approval mismatch checks still run before any reserve', async () => {
  for (const [opts, code] of [
    [{ currentVersionId: V2 }, 'invest_commitment_agreement_stale'],
    [{ application: { ...approved, agreement_accepted_at: stamp, agreement_version_id: V2 } }, 'invest_commitment_application_agreement_mismatch'],
    [{ application: { ...approved, agreement_accepted_at: stamp, status: 'draft' } }, 'invest_commitment_application_not_approved'],
    [{ application: { ...approved, agreement_accepted_at: stamp, user_id: OTHER } }, 'invest_commitment_application_mismatch'],
  ]) {
    resetMocks();
    commitmentFixture(opts);
    await expect(createCommitment(input)).rejects.toMatchObject({ code });
    expectNoReservation();
  }
});

test('a valid accepted agreement preserves exact amount/currency, scoped allocation, reservation, and pending-only settlement', async () => {
  commitmentFixture();
  const result = await createCommitment(input);
  expect(result.replayed).toBe(false);
  expect(result.commitment).toEqual(expect.objectContaining({
    userId: USER, opportunityId: OPP, applicationId: APP, agreementVersionId: V1,
    agreementVersionNumber: 1, amountCents: 1234, currencyCode: 'USD',
    status: 'reserved', creditReservationId: 'synthetic-reservation',
  }));
  expect(allocateEligibleLots).toHaveBeenCalledWith(expect.any(Object), { customerId: USER, currencyCode: 'USD', amountCents: 1234 });
  expect(reserveFunds).toHaveBeenCalledWith(expect.any(Object), {
    accountId: 56, reservationType: 'investment_commitment', referenceType: 'investment_commitment',
    referenceId: result.commitment.id, amountCents: 1234,
  });
  expect(appendEntry).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({
    entryType: 'reservation', category: 'pending_reservations', amountCents: 1234, currencyCode: 'USD',
  }));
  expect(sqlCalls()).toContain('COMMIT');
});

test('existing idempotent commitment replay returns historical record without a new reservation', async () => {
  commitmentFixture({ existing: {
    id: 'existing-commit', user_id: USER, opportunity_id: OPP, application_id: APP,
    agreement_version_id: V1, amount_cents: '1234', currency_code: 'USD', status: 'reserved',
    idempotency_key: input.idempotencyKey,
  } });
  const result = await createCommitment(input);
  expect(result.replayed).toBe(true);
  expect(result.commitment.amountCents).toBe(1234);
  expectNoReservation();
});
