'use strict';

/**
 * R-1: POST /food/admin/credit-funding/submissions/:id/verify credits
 * restaurant_credit_reserves, so it must be a maker-checker money movement:
 * financial grant + non-impersonated session + fresh amount-bound step-up,
 * then a queued approval (never an inline credit) that a different admin
 * executes. Rejecting moves no money and keeps the grant/audit gate.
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
}));
jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/restaurantCreditFundingService', () => ({
  verifyManualFunding: jest.fn(),
  determineFundingPath: jest.fn(),
  submitManualFundingProof: jest.fn(),
  listPendingFundingSubmissions: jest.fn(),
  getFundingProofDownload: jest.fn(),
}));

const stepup = require('../services/stepupChallengeService');
const dualApproval = require('../services/dualApprovalService');
const { logAdminAction } = require('../services/auditService');
const fundingService = require('../services/restaurantCreditFundingService');
const AppError = require('../utils/appError');

const SUBMISSION = {
  id: 42, restaurant_id: 7, amount_cents: 125000, currency_code: 'HTG', status: 'pending',
};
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

const verifyUrl = '/api/food/admin/credit-funding/submissions/42/verify';
const challengeUrl = '/api/food/admin/credit-funding/stepup-challenges';
const approveBody = { approve: true, stepupChallengeId: 'ch-1', stepupCode: '123456' };

let app;
beforeAll(() => { app = buildApp(); });

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  mockQuery.mockImplementation(async (sql) => {
    if (String(sql).includes('FROM restaurant_credit_funding_submissions')) {
      return { rows: [SUBMISSION] };
    }
    return { rows: [], rowCount: 0 };
  });
  stepup.verifyStepupChallenge.mockResolvedValue({ verified: true });
  stepup.issueStepupChallenge.mockResolvedValue({
    challenge: { id: 'ch-new', method: 'totp', expiresAt: '2026-12-03T03:00:00Z' },
    delivery: 'totp',
  });
  dualApproval.requestMoneyMovementApproval.mockResolvedValue({
    queued: true,
    replay: false,
    approval: {
      id: 900, movement_type: 'restaurant_credit_funding_verify', reference_key: 'restaurant-credit-funding:42',
      amount_cents: 125000, currency_code: 'HTG', status: 'pending', requested_by: MAKER_ID,
    },
  });
});

describe('verify route gates (approve=true)', () => {
  test('requires the manage_financials grant before anything else runs', async () => {
    const res = await request(app).post(verifyUrl).set('x-deny-grant', '1').send(approveBody);
    expect(res.status).toBe(403);
    expect(res.body.required).toBe('manage_financials');
    expect(stepup.verifyStepupChallenge).not.toHaveBeenCalled();
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
    expect(fundingService.verifyManualFunding).not.toHaveBeenCalled();
  });

  test('rejects impersonated admin sessions', async () => {
    const res = await request(app).post(verifyUrl).set('x-impersonated', '1').send(approveBody);
    expect(res.status).toBe(403);
    expect(stepup.verifyStepupChallenge).not.toHaveBeenCalled();
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
    expect(fundingService.verifyManualFunding).not.toHaveBeenCalled();
  });

  test('fails closed without a valid step-up: nothing is queued or credited', async () => {
    stepup.verifyStepupChallenge.mockRejectedValue(STEPUP_REQUIRED);
    const res = await request(app).post(verifyUrl).send({ approve: true });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('credit_stepup_challenge_required');
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
    expect(fundingService.verifyManualFunding).not.toHaveBeenCalled();
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  test('unknown submission 404s before consuming a step-up challenge', async () => {
    mockQuery.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    const res = await request(app).post(verifyUrl).send(approveBody);
    expect(res.status).toBe(404);
    expect(stepup.verifyStepupChallenge).not.toHaveBeenCalled();
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
  });
});

describe('verify route maker step (approve=true, all gates passed)', () => {
  test('binds the step-up to the submission amount and force-queues a second-admin approval', async () => {
    const res = await request(app).post(verifyUrl).set('Idempotency-Key', 'fund-verify-42-a').send(approveBody);
    expect(res.status).toBe(202);
    expect(res.body.code).toBe('money_movement_pending_approval');
    expect(res.body.approval).toMatchObject({ id: 900, status: 'pending', movementType: 'restaurant_credit_funding_verify' });

    expect(stepup.verifyStepupChallenge).toHaveBeenCalledWith(expect.objectContaining({
      challengeId: 'ch-1',
      actorUserId: MAKER_ID,
      actionType: 'restaurant_credit_funding_verify',
      code: '123456',
      expectedAmountCents: 125000,
    }));
    expect(dualApproval.requestMoneyMovementApproval).toHaveBeenCalledWith(expect.objectContaining({
      movementType: 'restaurant_credit_funding_verify',
      forceQueue: true,
      referenceKey: 'restaurant-credit-funding:42',
      amountCents: 125000,
      currencyCode: 'HTG',
      requestedBy: MAKER_ID,
      idempotencyKey: 'fund-verify-42-a',
      payload: expect.objectContaining({
        submissionId: 42, restaurantId: 7, amountCents: 125000, makerAdminId: MAKER_ID,
      }),
    }));
  });

  test('never credits the reserve inline and writes an audit row', async () => {
    await request(app).post(verifyUrl).send(approveBody);
    expect(fundingService.verifyManualFunding).not.toHaveBeenCalled();
    const sqlText = mockQuery.mock.calls.map(([sql]) => String(sql)).join('\n');
    expect(sqlText).not.toContain('restaurant_credit_reserves');
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      adminId: MAKER_ID,
      action: 'restaurant_credit_funding_verify_requested',
      targetType: 'restaurant_credit_funding_submission',
      throwOnError: true,
    }));
  });

  test('replayed queue request does not write a second audit row', async () => {
    dualApproval.requestMoneyMovementApproval.mockResolvedValue({
      queued: true,
      replay: true,
      approval: { id: 900, movement_type: 'restaurant_credit_funding_verify', amount_cents: 125000, currency_code: 'HTG', status: 'pending', requested_by: MAKER_ID },
    });
    const res = await request(app).post(verifyUrl).send(approveBody);
    expect(res.status).toBe(202);
    expect(res.body.replay).toBe(true);
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  test('fails closed when the approval was not queued', async () => {
    dualApproval.requestMoneyMovementApproval.mockResolvedValue({ queued: false });
    const res = await request(app).post(verifyUrl).send(approveBody);
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('credit_funding_not_queued');
    expect(fundingService.verifyManualFunding).not.toHaveBeenCalled();
  });

  test('an already-decided submission replays without queueing or step-up', async () => {
    mockQuery.mockImplementation(async () => ({ rows: [{ ...SUBMISSION, status: 'verified' }] }));
    fundingService.verifyManualFunding.mockResolvedValue({ submission: { id: 42, status: 'verified' }, replayed: true, reserve: null });
    const res = await request(app).post(verifyUrl).send(approveBody);
    expect(res.status).toBe(200);
    expect(res.body.replayed).toBe(true);
    expect(stepup.verifyStepupChallenge).not.toHaveBeenCalled();
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
    expect(fundingService.verifyManualFunding).toHaveBeenCalledWith(expect.objectContaining({ approve: false }));
  });
});

describe('verify route rejection (approve=false)', () => {
  test('still needs the financial grant', async () => {
    const res = await request(app).post(verifyUrl).set('x-deny-grant', '1').send({ approve: false, rejectionReason: 'bad proof' });
    expect(res.status).toBe(403);
    expect(fundingService.verifyManualFunding).not.toHaveBeenCalled();
  });

  test('requires a reason', async () => {
    const res = await request(app).post(verifyUrl).send({ approve: false });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('credit_funding_rejection_reason_required');
  });

  test('rejects directly (no money moves), without queueing, and audits', async () => {
    fundingService.verifyManualFunding.mockResolvedValue({
      submission: { id: 42, status: 'rejected' }, replayed: false, rejected: true, reserve: null,
    });
    const res = await request(app).post(verifyUrl).send({ approve: false, rejectionReason: 'bad proof' });
    expect(res.status).toBe(200);
    expect(res.body.rejected).toBe(true);
    expect(fundingService.verifyManualFunding).toHaveBeenCalledWith(expect.objectContaining({
      submissionId: 42,
      adminUserId: MAKER_ID,
      approve: false,
      rejectionReason: 'bad proof',
    }));
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
    // R-1: rejection audit runs inside verifyManualFunding's transaction now.
  });
});

describe('POST /admin/credit-funding/stepup-challenges', () => {
  test('requires the financial grant and rejects impersonation', async () => {
    const denied = await request(app).post(challengeUrl).set('x-deny-grant', '1').send({ submissionId: 42 });
    expect(denied.status).toBe(403);
    const impersonated = await request(app).post(challengeUrl).set('x-impersonated', '1').send({ submissionId: 42 });
    expect(impersonated.status).toBe(403);
    expect(stepup.issueStepupChallenge).not.toHaveBeenCalled();
  });

  test('issues a challenge bound to the submission amount', async () => {
    const res = await request(app).post(challengeUrl).send({ submissionId: 42 });
    expect(res.status).toBe(201);
    expect(res.body.challenge).toMatchObject({ id: 'ch-new', method: 'totp' });
    expect(stepup.issueStepupChallenge).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: MAKER_ID,
      actionType: 'restaurant_credit_funding_verify',
      amountCents: 125000,
      currencyCode: 'HTG',
    }));
  });

  test('fails closed without a submission id or for an unknown submission', async () => {
    const missing = await request(app).post(challengeUrl).send({});
    expect(missing.status).toBe(400);
    expect(missing.body.code).toBe('credit_funding_submission_id_required');
    mockQuery.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
    const unknown = await request(app).post(challengeUrl).send({ submissionId: 999 });
    expect(unknown.status).toBe(404);
    expect(stepup.issueStepupChallenge).not.toHaveBeenCalled();
  });
});


describe('GET private funding proof — authorized fresh reviewer link',()=>{
  const url='/api/food/admin/credit-funding/submissions/42/proof';
  test.each([['x-no-admin','1'],['x-deny-grant','1'],['x-impersonated','1']])('denied by %s never signs',async(header,value)=>{
    const res=await request(app).get(url).set(header,value);
    expect(res.status).toBe(403);
    expect(fundingService.getFundingProofDownload).not.toHaveBeenCalled();
  });
  test('reviewer read is no-store and exact submission scoped',async()=>{
    fundingService.getFundingProofDownload.mockResolvedValue({url:'/api/storage/files/private/proof?exp=900&sig=fixture'});
    const res=await request(app).get(url);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(fundingService.getFundingProofDownload).toHaveBeenCalledWith({submissionId:'42'});
  });
});
