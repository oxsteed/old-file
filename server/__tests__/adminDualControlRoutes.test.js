'use strict';

/**
 * R-2 / R-3 route gates on /food/admin.
 *
 *  R-2 POST /admin/funding-instructions: not single-admin. Financial grant +
 *      non-impersonated session + validated input + fresh step-up, then a
 *      queued Money Approvals item (never an inline write). Audited.
 *  R-3 POST /admin/restaurants/:id/credit-approval: financial grant and a
 *      real session (the approve/Didit behavior is covered in
 *      foodCreditRevocation.test.js).
 */

const { mockQuery, resetMocks } = require('./setup');
const express = require('express');
const request = require('supertest');

const MAKER_ID = '11111111-1111-4111-8111-111111111111';

jest.mock('../middleware/adminAuth', () => ({
  requireAdmin: (req, res, next) => {
    if (req.headers['x-no-admin']) return res.status(403).json({ error: 'Admin required' });
    req.user = { id: MAKER_ID, email: 'maker@example.com', role: 'admin' };
    req.isImpersonated = req.headers['x-impersonated'] === '1';
    next();
  },
  requirePermission: (permission) => (req, res, next) => {
    if (req.headers['x-deny-grant']) {
      return res.status(403).json({ error: `Permission '${permission}' required.`, required: permission });
    }
    return next();
  },
  requireSuperAdmin: (_req, _res, next) => next(),
  requireSuperAdminOrPermission: () => (_req, _res, next) => next(),
}));
jest.mock('../middleware/rateLimiter', () => {
  const pass = (_req, _res, next) => next();
  return new Proxy({}, { get: () => pass });
});
jest.mock('../services/stepupChallengeService', () => ({
  verifyStepupChallenge: jest.fn(),
  issueStepupChallenge: jest.fn(),
  STEPUP_ACTION_TYPES: [],
  TOTP_STEPUP_ACTION_TYPES: [],
}));
jest.mock('../services/dualApprovalService', () => ({
  requestMoneyMovementApproval: jest.fn(),
  getLatestDecidedApprovalId: jest.fn(),
}));
jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
}));

const stepup = require('../services/stepupChallengeService');
const dualApproval = require('../services/dualApprovalService');
const { logAdminAction } = require('../services/auditService');
const AppError = require('../utils/appError');

const STEPUP_REQUIRED = new AppError(
  'A step-up verification code is required for this action',
  403,
  'credit_stepup_challenge_required',
);

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/food', require('../routes/food'));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => res.status(err.statusCode || err.status || 500).json({ error: err.message, code: err.code }));
  return app;
}

const instructionsUrl = '/api/food/admin/funding-instructions';
const challengeUrl = '/api/food/admin/funding-instructions/stepup-challenges';
const creditApprovalUrl = '/api/food/admin/restaurants/7/credit-approval';
const body = {
  countryCode: 'ht',
  currencyCode: 'htg',
  instructions: '  Wire to account 123 at Bank X  ',
  referenceHint: 'Use your restaurant id',
  reason: 'Bank changed',
  stepupChallengeId: 'ch-1',
  stepupCode: '123456',
};

let app;
beforeAll(() => { app = buildApp(); });

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  mockQuery.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
  stepup.verifyStepupChallenge.mockResolvedValue({ verified: true });
  stepup.issueStepupChallenge.mockResolvedValue({
    challenge: { id: 'ch-new', method: 'totp', expiresAt: '2026-12-03T03:00:00Z' },
    delivery: 'totp',
  });
  dualApproval.getLatestDecidedApprovalId.mockResolvedValue('12');
  dualApproval.requestMoneyMovementApproval.mockResolvedValue({
    queued: true,
    replay: false,
    approval: {
      id: 910, movement_type: 'funding_instructions_change', reference_key: 'funding-instructions:HT:HTG',
      amount_cents: 1, currency_code: 'USD', status: 'pending', requested_by: MAKER_ID,
    },
  });
});

function allSql() {
  return mockQuery.mock.calls.map(([sql]) => String(sql)).join('\n');
}

describe('R-2 POST /admin/funding-instructions gates', () => {
  test('requires the manage_financials grant before anything runs', async () => {
    const res = await request(app).post(instructionsUrl).set('x-deny-grant', '1').send(body);
    expect(res.status).toBe(403);
    expect(res.body.required).toBe('manage_financials');
    expect(stepup.verifyStepupChallenge).not.toHaveBeenCalled();
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
  });

  test('rejects impersonated admin sessions', async () => {
    const res = await request(app).post(instructionsUrl).set('x-impersonated', '1').send(body);
    expect(res.status).toBe(403);
    expect(stepup.verifyStepupChallenge).not.toHaveBeenCalled();
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
  });

  test('invalid input 400s before a step-up challenge is consumed', async () => {
    const badCountry = await request(app).post(instructionsUrl).send({ ...body, countryCode: 'Haiti' });
    expect(badCountry.status).toBe(400);
    expect(badCountry.body.code).toBe('funding_instructions_country_invalid');
    const noText = await request(app).post(instructionsUrl).send({ ...body, instructions: '   ' });
    expect(noText.status).toBe(400);
    expect(noText.body.code).toBe('funding_instructions_text_required');
    expect(stepup.verifyStepupChallenge).not.toHaveBeenCalled();
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
  });

  test('fails closed without a valid step-up: nothing is queued or written', async () => {
    stepup.verifyStepupChallenge.mockRejectedValue(STEPUP_REQUIRED);
    const res = await request(app).post(instructionsUrl).send({ ...body, stepupChallengeId: undefined, stepupCode: undefined });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('credit_stepup_challenge_required');
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
    expect(allSql()).not.toContain('INSERT INTO oxsteed_funding_instructions');
    expect(logAdminAction).not.toHaveBeenCalled();
  });
});

describe('R-2 maker step (all gates passed)', () => {
  test('verifies the maker step-up and force-queues a second-admin approval with normalized content', async () => {
    const res = await request(app).post(instructionsUrl).set('Idempotency-Key', 'fund-instr-ht-a').send(body);
    expect(res.status).toBe(202);
    expect(res.body.code).toBe('money_movement_pending_approval');
    expect(res.body.approval).toMatchObject({ id: 910, status: 'pending', movementType: 'funding_instructions_change' });

    expect(stepup.verifyStepupChallenge).toHaveBeenCalledWith(expect.objectContaining({
      challengeId: 'ch-1',
      actorUserId: MAKER_ID,
      actionType: 'restaurant_funding_instructions_update',
      code: '123456',
    }));
    const call = dualApproval.requestMoneyMovementApproval.mock.calls[0][0];
    expect(call).toMatchObject({
      movementType: 'funding_instructions_change',
      forceQueue: true,
      referenceKey: 'funding-instructions:HT:HTG',
      amountCents: 1,
      requestedBy: MAKER_ID,
      payload: {
        countryCode: 'HT',
        currencyCode: 'HTG',
        instructions: 'Wire to account 123 at Bank X',
        referenceHint: 'Use your restaurant id',
        isActive: true,
        reason: 'Bank changed',
        makerAdminId: MAKER_ID,
      },
    });
    expect(call.idempotencyKey).toMatch(/^fund-instr-ht-a:[0-9a-f]{32}$/);
  });

  test('never writes the instructions inline and writes an audit row', async () => {
    await request(app).post(instructionsUrl).send(body);
    expect(allSql()).not.toContain('INSERT INTO oxsteed_funding_instructions');
    expect(allSql()).not.toContain('UPDATE oxsteed_funding_instructions');
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      adminId: MAKER_ID,
      action: 'funding_instructions_change_requested',
      targetType: 'oxsteed_funding_instructions',
      targetId: 'HT:HTG',
      throwOnError: true,
    }));
  });

  test('the default idempotency key binds content and the latest decided approval', async () => {
    await request(app).post(instructionsUrl).send(body);
    await request(app).post(instructionsUrl).send({ ...body, instructions: 'Different account 999' });
    const [first, second] = dualApproval.requestMoneyMovementApproval.mock.calls.map(([a]) => a.idempotencyKey);
    expect(first).toMatch(/^funding-instructions:HT:HTG:12:[0-9a-f]{32}$/);
    expect(second).toMatch(/^funding-instructions:HT:HTG:12:[0-9a-f]{32}$/);
    expect(first).not.toBe(second);
    dualApproval.getLatestDecidedApprovalId.mockResolvedValue('13');
    await request(app).post(instructionsUrl).send(body);
    const third = dualApproval.requestMoneyMovementApproval.mock.calls[2][0].idempotencyKey;
    expect(third).toMatch(/^funding-instructions:HT:HTG:13:/);
    expect(third.split(':').pop()).toBe(first.split(':').pop());
  });

  test('a replayed queue request does not write a second audit row', async () => {
    dualApproval.requestMoneyMovementApproval.mockResolvedValue({
      queued: true,
      replay: true,
      approval: { id: 910, movement_type: 'funding_instructions_change', amount_cents: 1, currency_code: 'USD', status: 'pending', requested_by: MAKER_ID },
    });
    const res = await request(app).post(instructionsUrl).send(body);
    expect(res.status).toBe(202);
    expect(res.body.replay).toBe(true);
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  test('fails closed when the approval was not queued', async () => {
    dualApproval.requestMoneyMovementApproval.mockResolvedValue({ queued: false });
    const res = await request(app).post(instructionsUrl).send(body);
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('funding_instructions_not_queued');
    expect(allSql()).not.toContain('INSERT INTO oxsteed_funding_instructions');
  });
});

describe('R-2 POST /admin/funding-instructions/stepup-challenges', () => {
  test('requires the financial grant and rejects impersonation', async () => {
    const denied = await request(app).post(challengeUrl).set('x-deny-grant', '1').send({});
    expect(denied.status).toBe(403);
    const impersonated = await request(app).post(challengeUrl).set('x-impersonated', '1').send({});
    expect(impersonated.status).toBe(403);
    expect(stepup.issueStepupChallenge).not.toHaveBeenCalled();
  });

  test('issues a TOTP challenge for the maker action', async () => {
    const res = await request(app).post(challengeUrl).send({});
    expect(res.status).toBe(201);
    expect(res.body.challenge).toMatchObject({ id: 'ch-new', method: 'totp' });
    expect(stepup.issueStepupChallenge).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: MAKER_ID,
      actionType: 'restaurant_funding_instructions_update',
      amountCents: 1,
    }));
  });
});

describe('R-3 POST /admin/restaurants/:id/credit-approval gates', () => {
  test('requires the manage_financials grant', async () => {
    const res = await request(app).post(creditApprovalUrl).set('x-deny-grant', '1').send({ status: 'approved' });
    expect(res.status).toBe(403);
    expect(res.body.required).toBe('manage_financials');
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
    expect(allSql()).not.toContain('restaurant_credit_approvals');
  });

  test('rejects impersonated admin sessions, including suspend/revoke', async () => {
    const approved = await request(app).post(creditApprovalUrl).set('x-impersonated', '1').send({ status: 'approved' });
    expect(approved.status).toBe(403);
    const revoked = await request(app).post(creditApprovalUrl).set('x-impersonated', '1').send({ status: 'revoked', reason: 'x' });
    expect(revoked.status).toBe(403);
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
    expect(allSql()).not.toContain('restaurant_credit_approvals');
  });

  test('requires an admin session', async () => {
    const res = await request(app).post(creditApprovalUrl).set('x-no-admin', '1').send({ status: 'approved' });
    expect(res.status).toBe(403);
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
  });
});
