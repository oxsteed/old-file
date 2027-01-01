'use strict';

/**
 * R-1: the restaurant_credit_funding_verify movement runs through the real
 * dual-approval service. Queueing never touches restaurant_credit_reserves;
 * only a DIFFERENT admin deciding the approval executes
 * verifyManualFunding, which credits the reserve exactly once.
 */

const { mockQuery, resetMocks } = require('./setup');
const dualApproval = require('../services/dualApprovalService');
require('../services/moneyMovementExecutors').registerMoneyMovementExecutors();

const MAKER = '11111111-1111-4111-8111-111111111111';
const CHECKER = '22222222-2222-4222-8222-222222222222';

const PAYLOAD = {
  submissionId: 42, restaurantId: 7, amountCents: 100000, currencyCode: 'HTG', makerAdminId: MAKER,
};
const approvalRow = (overrides = {}) => ({
  id: 900,
  movement_type: 'restaurant_credit_funding_verify',
  reference_key: 'restaurant-credit-funding:42',
  amount_cents: 100000,
  currency_code: 'HTG',
  status: 'pending',
  requested_by: MAKER,
  payload: PAYLOAD,
  ...overrides,
});
const submissionRow = (overrides = {}) => ({
  id: 42, restaurant_id: 7, amount_cents: 100000, currency_code: 'HTG', status: 'pending', ...overrides,
});

function sqlLog() {
  return mockQuery.mock.calls.map(([sql]) => String(sql));
}

function installDb({ approval = approvalRow(), submission = submissionRow() } = {}) {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (text.includes('FROM money_movement_approvals WHERE id')) return { rows: [approval] };
    if (text.includes('FROM restaurant_credit_funding_submissions WHERE id = $1 FOR UPDATE')) return { rows: [submission] };
    if (text.includes('INSERT INTO restaurant_credit_reserves')) {
      return { rows: [{ restaurant_id: 7, balance_cents: 97500, currency_code: 'HTG' }] };
    }
    if (text.includes('UPDATE restaurant_credit_funding_submissions')) {
      return { rows: [{ ...submission, status: 'verified' }] };
    }
    if (text.includes("SET status = 'executed'")) return { rows: [{ ...approval, status: 'executed' }] };
    if (text.includes("SET status = 'rejected'")) return { rows: [{ ...approval, status: 'rejected' }] };
    return { rows: [], rowCount: 0 };
  });
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('queueing (maker step)', () => {
  test('forceQueue queues even below the dual-approval threshold and moves no money', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('INSERT INTO money_movement_approvals')) return { rows: [approvalRow()] };
      return { rows: [], rowCount: 0 };
    });
    const gate = await dualApproval.requestMoneyMovementApproval({
      movementType: 'restaurant_credit_funding_verify',
      forceQueue: true,
      referenceKey: 'restaurant-credit-funding:42',
      amountCents: 100, // far below the $500 default threshold
      currencyCode: 'HTG',
      requestedBy: MAKER,
      idempotencyKey: 'restaurant-credit-funding-verify:42',
      payload: PAYLOAD,
    });
    expect(gate.queued).toBe(true);
    expect(sqlLog().join('\n')).not.toContain('restaurant_credit_reserves');
  });
});

describe('deciding (checker step)', () => {
  test('the maker cannot approve their own funding verification', async () => {
    installDb();
    await expect(dualApproval.decideMoneyMovementApproval({
      approvalId: 900, approverId: MAKER, decision: 'approve',
    })).rejects.toMatchObject({ code: 'money_movement_self_approval' });
    expect(sqlLog().join('\n')).not.toContain('restaurant_credit_reserves');
  });

  test('a different admin approving credits the reserve exactly once and records the checker', async () => {
    installDb();
    const outcome = await dualApproval.decideMoneyMovementApproval({
      approvalId: 900, approverId: CHECKER, decision: 'approve',
    });
    expect(outcome.executed).toBe(true);
    expect(outcome.result).toMatchObject({ submissionId: 42, restaurantId: 7, status: 'verified', issuableCents: 97500, feeCents: 2500 });
    const log = sqlLog();
    expect(log.filter((s) => s.includes('INSERT INTO restaurant_credit_reserves'))).toHaveLength(1);
    expect(log.filter((s) => s.includes('INSERT INTO restaurant_credit_reserve_ledger'))).toHaveLength(1);
    const verifiedUpdate = mockQuery.mock.calls.find(([sql]) => String(sql).includes('UPDATE restaurant_credit_funding_submissions'));
    expect(verifiedUpdate[1]).toEqual([42, CHECKER, null]); // historical submission has no timed quote
    const auditInsert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO admin_audit_log'));
    expect(auditInsert[1][0]).toBe(CHECKER);
    expect(auditInsert[1][1]).toBe('restaurant_credit_funding_dual_approved');
  });

  test('timed reviewed quote cannot reach the monetary executor without independent exact checker attestation',async()=>{
    const payload={...PAYLOAD,fundingQuoteId:'00000000-0000-4000-8000-000000000001',reviewedTransferAt:'2027-01-01T12:00:00.000Z',feeCents:3000,issuableCents:97000};
    installDb({approval:approvalRow({payload})});
    for(const reviewedTransferAt of [undefined,'2027-01-01T13:00:00Z','not-time']){
      await expect(dualApproval.decideMoneyMovementApproval({approvalId:900,approverId:CHECKER,decision:'approve',reviewedTransferAt})).rejects.toMatchObject({code:'credit_funding_transfer_evidence_required'});
    }
    expect(sqlLog().join('\n')).not.toContain('restaurant_credit_reserves');
    expect(sqlLog().join('\n')).not.toContain("SET status = 'executed'");
    const summary=require('../utils/dualApprovalHttp').sanitizeApproval(approvalRow({payload}));
    expect(summary.fundingQuoteEvidence).toMatchObject({quoteId:payload.fundingQuoteId,feeCents:3000,issuableCents:97000,reviewedTransferAt:payload.reviewedTransferAt});
  });

  test('rejecting the approval never credits the reserve', async () => {
    installDb();
    const outcome = await dualApproval.decideMoneyMovementApproval({
      approvalId: 900, approverId: CHECKER, decision: 'reject', reason: 'proof does not match',
    });
    expect(outcome.executed).toBe(false);
    expect(sqlLog().join('\n')).not.toContain('restaurant_credit_reserves');
  });

  test('a submission rejected after queueing cannot be credited; the approval stays pending', async () => {
    installDb({ submission: submissionRow({ status: 'rejected' }) });
    await expect(dualApproval.decideMoneyMovementApproval({
      approvalId: 900, approverId: CHECKER, decision: 'approve',
    })).rejects.toMatchObject({ code: 'credit_funding_submission_not_pending' });
    const log = sqlLog().join('\n');
    expect(log).not.toContain('INSERT INTO restaurant_credit_reserves');
    expect(log).not.toContain("SET status = 'executed'");
  });

  test('a changed submission amount fails closed at execution', async () => {
    installDb({ submission: submissionRow({ amount_cents: 999999 }) });
    await expect(dualApproval.decideMoneyMovementApproval({
      approvalId: 900, approverId: CHECKER, decision: 'approve',
    })).rejects.toMatchObject({ code: 'credit_funding_amount_changed' });
    expect(sqlLog().join('\n')).not.toContain('INSERT INTO restaurant_credit_reserves');
  });

  test('a duplicate approval for an already-verified submission replays without a second credit', async () => {
    installDb({ submission: submissionRow({ status: 'verified' }) });
    const outcome = await dualApproval.decideMoneyMovementApproval({
      approvalId: 900, approverId: CHECKER, decision: 'approve',
    });
    expect(outcome.executed).toBe(true);
    expect(outcome.result.replayed).toBe(true);
    expect(sqlLog().join('\n')).not.toContain('INSERT INTO restaurant_credit_reserves');
  });
});

describe('step-up action registration', () => {
  test('restaurant_credit_funding_verify is a TOTP-only step-up action allowed by the migration CHECK', () => {
    const fs = require('fs');
    const path = require('path');
    const { STEPUP_ACTION_TYPES, TOTP_STEPUP_ACTION_TYPES } = require('../services/stepupChallengeService');
    expect(STEPUP_ACTION_TYPES).toContain('restaurant_credit_funding_verify');
    expect(TOTP_STEPUP_ACTION_TYPES).toContain('restaurant_credit_funding_verify');
    const migrationDir = path.join(__dirname, '..', 'migrations');
    // The historical funding CHECK is immutable. Marketplace SLA extends that
    // exact installed expression, rather than rewriting the prior migration.
    const original = fs.readFileSync(path.join(migrationDir, '20261203040000_credit_stepup_funding_instructions_action.sql'), 'utf8');
    const extension = fs.readFileSync(path.join(migrationDir, '20270101113023_marketplace_retail_sla.sql'), 'utf8');
    const base = original.match(/CHECK\s*\(action_type IN\s*\(([\s\S]*?)\)\)/i);
    expect(base).not.toBeNull();
    const baseActions = [...base[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
    expect(baseActions).toContain('restaurant_credit_funding_verify');
    expect(extension).toContain("ADD CONSTRAINT oxsteed_credit_stepup_challenges_action_type_check CHECK ((%s) OR action_type = %L)',previous_expression,'marketplace_sla_policy_approve'");
    expect([...baseActions, 'marketplace_sla_policy_approve'].sort()).toEqual([...STEPUP_ACTION_TYPES].sort());
  });
});
