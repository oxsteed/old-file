'use strict';

/**
 * R-2 / R-3 / R-5: the queued approvals run through the REAL dual-approval
 * service. Queueing writes nothing; only a DIFFERENT admin who holds
 * manage_financials (or is a super-admin) can execute, and the executor
 * re-validates at execution time.
 */

const { mockQuery, resetMocks } = require('./setup');
const dualApproval = require('../services/dualApprovalService');
require('../services/moneyMovementExecutors').registerMoneyMovementExecutors();

const MAKER = '11111111-1111-4111-8111-111111111111';
const CHECKER = '22222222-2222-4222-8222-222222222222';
const OWNER = '33333333-3333-4333-8333-333333333333';

const stripeMock = require('stripe')();
if (!stripeMock.accounts.del) stripeMock.accounts.del = jest.fn();

const FUNDING_PAYLOAD = {
  countryCode: 'HT', currencyCode: 'HTG', instructions: 'Wire to account 123 at Bank X',
  qrUrl: null, referenceHint: 'Use restaurant id', isActive: true, reason: 'Bank changed', makerAdminId: MAKER,
};

const approvalRow = (movementType, payload, overrides = {}) => ({
  id: 900,
  movement_type: movementType,
  reference_key: `ref:${movementType}`,
  amount_cents: 1,
  currency_code: 'USD',
  status: 'pending',
  requested_by: MAKER,
  payload,
  ...overrides,
});

function installDb({
  approval,
  checkerRole = 'admin',
  checkerHasManageFinancials = true,
  connectAccount = null,
  restaurant = { id: 7, owner_user_id: OWNER, owner_email: 'owner@example.com' },
  existingInstructions = null,
} = {}) {
  mockQuery.mockImplementation(async (sql, params = []) => {
    const text = String(sql);
    if (text.includes('FROM money_movement_approvals WHERE id')) return { rows: [approval] };
    if (text.includes("SET status = 'executed'")) return { rows: [{ ...approval, status: 'executed' }] };
    if (text.includes("SET status = 'rejected'")) return { rows: [{ ...approval, status: 'rejected' }] };
    if (text.includes('SELECT role FROM users WHERE id')) return { rows: [{ role: checkerRole }] };
    if (Array.isArray(params) && params.includes('manage_financials')) {
      return { rows: checkerHasManageFinancials ? [{ region_id: null, grant_source: 'direct' }] : [] };
    }
    if (text.includes('FROM oxsteed_funding_instructions') && text.includes('LIMIT 1')) {
      return { rows: existingInstructions ? [existingInstructions] : [] };
    }
    if (text.includes('INSERT INTO oxsteed_funding_instructions')) {
      return {
        rows: [{
          id: 5, country_code: params[0], currency_code: params[1], instructions: params[2], qr_url: params[3],
          reference_hint: params[4], is_active: params[5], updated_at: new Date().toISOString(),
        }],
      };
    }
    if (text.includes('FROM food_restaurants fr') && text.includes('owner_email')) return { rows: restaurant ? [restaurant] : [] };
    if (text.includes('FROM restaurant_connect_accounts WHERE restaurant_id = $1')) {
      return { rows: connectAccount ? [connectAccount] : [] };
    }
    if (text.includes('INSERT INTO restaurant_connect_accounts')) {
      return { rows: [{ stripe_account_id: params[1] }] };
    }
    if (text.includes('UPDATE restaurant_payouts')) return { rows: [], rowCount: 2 };
    return { rows: [], rowCount: 0 };
  });
}

const sqlLog = () => mockQuery.mock.calls.map(([sql]) => String(sql));
const sqlText = () => sqlLog().join('\n');
const auditCalls = () => mockQuery.mock.calls.filter(([sql]) => String(sql).includes('INSERT INTO admin_audit_log'));

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  stripeMock.accounts.create.mockReset();
  stripeMock.accounts.del.mockReset();
  stripeMock.accounts.create.mockResolvedValue({ id: 'acct_new_7' });
  stripeMock.accounts.del.mockResolvedValue({});
});

describe('queueing never executes', () => {
  test.each([
    ['funding_instructions_change', 'funding-instructions:HT:HTG'],
    ['restaurant_credit_approval', 'restaurant-credit-approval:7'],
    ['restaurant_payout_connect', 'restaurant-payout-connect:7'],
    ['restaurant_payout_disconnect', 'restaurant-payout-disconnect:7'],
  ])('%s force-queues below the dual-approval threshold and touches no business table', async (movementType, referenceKey) => {
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('INSERT INTO money_movement_approvals')) {
        return { rows: [approvalRow(movementType, {}, { reference_key: referenceKey })] };
      }
      return { rows: [], rowCount: 0 };
    });
    const gate = await dualApproval.requestMoneyMovementApproval({
      movementType, forceQueue: true, referenceKey, amountCents: 1, requestedBy: MAKER,
      idempotencyKey: `${referenceKey}:0`, payload: {},
    });
    expect(gate.queued).toBe(true);
    const text = sqlText();
    for (const table of ['oxsteed_funding_instructions', 'restaurant_credit_approvals', 'restaurant_connect_accounts']) {
      expect(text).not.toContain(table);
    }
  });
});

describe('R-2 funding_instructions_change executor', () => {
  const approval = () => approvalRow('funding_instructions_change', FUNDING_PAYLOAD);

  test('the maker cannot approve their own change', async () => {
    installDb({ approval: approval() });
    await expect(dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: MAKER, decision: 'approve' }))
      .rejects.toMatchObject({ code: 'money_movement_self_approval' });
    expect(sqlText()).not.toContain('INSERT INTO oxsteed_funding_instructions');
  });

  test('a different admin with manage_financials publishes exactly once and audits both admins', async () => {
    installDb({ approval: approval() });
    const outcome = await dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: CHECKER, decision: 'approve' });
    expect(outcome.executed).toBe(true);
    expect(outcome.result).toMatchObject({ countryCode: 'HT', currencyCode: 'HTG', isActive: true });
    const inserts = mockQuery.mock.calls.filter(([sql]) => String(sql).includes('INSERT INTO oxsteed_funding_instructions'));
    expect(inserts).toHaveLength(1);
    expect(inserts[0][1]).toEqual(['HT', 'HTG', 'Wire to account 123 at Bank X', null, 'Use restaurant id', true, MAKER]);
    const audit = auditCalls().find(([, params]) => params[1] === 'funding_instructions_dual_approved');
    expect(audit).toBeTruthy();
    expect(audit[1][0]).toBe(CHECKER);
  });

  test('a super-admin checker passes without a grant lookup', async () => {
    installDb({ approval: approval(), checkerRole: 'super_admin', checkerHasManageFinancials: false });
    const outcome = await dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: CHECKER, decision: 'approve' });
    expect(outcome.executed).toBe(true);
  });

  test('a checker holding only issue_refunds (no manage_financials) is refused and nothing is published', async () => {
    installDb({ approval: approval(), checkerHasManageFinancials: false });
    await expect(dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: CHECKER, decision: 'approve' }))
      .rejects.toMatchObject({ code: 'checker_financial_grant_required', statusCode: 403 });
    expect(sqlText()).not.toContain('INSERT INTO oxsteed_funding_instructions');
    expect(sqlText()).not.toContain("SET status = 'executed'");
  });

  test('a non-admin checker role is refused', async () => {
    installDb({ approval: approval(), checkerRole: 'customer' });
    await expect(dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: CHECKER, decision: 'approve' }))
      .rejects.toMatchObject({ code: 'checker_financial_grant_required' });
    expect(sqlText()).not.toContain('INSERT INTO oxsteed_funding_instructions');
  });

  test('execution re-validates the payload (a tampered country fails closed)', async () => {
    installDb({ approval: approvalRow('funding_instructions_change', { ...FUNDING_PAYLOAD, countryCode: 'HAITI' }) });
    await expect(dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: CHECKER, decision: 'approve' }))
      .rejects.toMatchObject({ code: 'funding_instructions_country_invalid' });
    expect(sqlText()).not.toContain('INSERT INTO oxsteed_funding_instructions');
  });

  test('rejecting never publishes', async () => {
    installDb({ approval: approval() });
    const outcome = await dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: CHECKER, decision: 'reject', reason: 'wrong bank' });
    expect(outcome.executed).toBe(false);
    expect(sqlText()).not.toContain('INSERT INTO oxsteed_funding_instructions');
  });
});

describe('R-3 restaurant_credit_approval executor', () => {
  const approval = () => approvalRow('restaurant_credit_approval', { restaurantId: 7, makerAdminId: MAKER, previousStatus: 'revoked' });

  test('a checker without manage_financials is refused before any approval is written', async () => {
    installDb({ approval: approval(), checkerHasManageFinancials: false });
    await expect(dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: CHECKER, decision: 'approve' }))
      .rejects.toMatchObject({ code: 'checker_financial_grant_required' });
    expect(sqlText()).not.toContain('INSERT INTO restaurant_credit_approvals');
  });

  test('the maker cannot approve their own credit approval', async () => {
    installDb({ approval: approval() });
    await expect(dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: MAKER, decision: 'approve' }))
      .rejects.toMatchObject({ code: 'money_movement_self_approval' });
    expect(sqlText()).not.toContain('INSERT INTO restaurant_credit_approvals');
  });
});

describe('R-5 restaurant_payout_connect executor', () => {
  const approval = () => approvalRow('restaurant_payout_connect', { restaurantId: 7, action: 'connect', makerAdminId: MAKER });

  test('the maker cannot approve their own connect request', async () => {
    installDb({ approval: approval() });
    await expect(dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: MAKER, decision: 'approve' }))
      .rejects.toMatchObject({ code: 'money_movement_self_approval' });
    expect(stripeMock.accounts.create).not.toHaveBeenCalled();
  });

  test('a checker without manage_financials is refused and Stripe is never called', async () => {
    installDb({ approval: approval(), checkerHasManageFinancials: false });
    await expect(dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: CHECKER, decision: 'approve' }))
      .rejects.toMatchObject({ code: 'checker_financial_grant_required' });
    expect(stripeMock.accounts.create).not.toHaveBeenCalled();
    expect(sqlText()).not.toContain('INSERT INTO restaurant_connect_accounts');
  });

  test('a different admin approving creates the account for the OWNER (not an admin) and links it', async () => {
    installDb({ approval: approval() });
    const outcome = await dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: CHECKER, decision: 'approve' });
    expect(outcome.executed).toBe(true);
    expect(outcome.result).toMatchObject({ restaurantId: 7, connected: true, alreadyConnected: false, accountId: 'acct_new_7' });
    expect(stripeMock.accounts.create).toHaveBeenCalledTimes(1);
    const [params, options] = stripeMock.accounts.create.mock.calls[0];
    expect(params.email).toBe('owner@example.com');
    expect(params.metadata).toEqual({ oxsteed_restaurant_id: '7', oxsteed_owner_user_id: OWNER });
    expect(options.idempotencyKey).toBe('oxsteed-restaurant-connect-account:7:approval:900');
    expect(sqlLog().filter((s) => s.includes('INSERT INTO restaurant_connect_accounts'))).toHaveLength(1);
    const audit = auditCalls().find(([, p]) => p[1] === 'restaurant_payout_connect_dual_approved');
    expect(audit[1][0]).toBe(CHECKER);
  });

  test('an already linked account is left alone (no second Stripe account)', async () => {
    installDb({ approval: approval(), connectAccount: { stripe_account_id: 'acct_existing' } });
    const outcome = await dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: CHECKER, decision: 'approve' });
    expect(outcome.result).toMatchObject({ alreadyConnected: true });
    expect(stripeMock.accounts.create).not.toHaveBeenCalled();
  });

  test('rejecting never touches Stripe or the link', async () => {
    installDb({ approval: approval() });
    const outcome = await dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: CHECKER, decision: 'reject', reason: 'not verified' });
    expect(outcome.executed).toBe(false);
    expect(stripeMock.accounts.create).not.toHaveBeenCalled();
    expect(sqlText()).not.toContain('INSERT INTO restaurant_connect_accounts');
  });
});

describe('R-5 restaurant_payout_disconnect executor', () => {
  const approval = (stripeAccountId = 'acct_rest_7') => approvalRow('restaurant_payout_disconnect', {
    restaurantId: 7, action: 'disconnect', stripeAccountId, makerAdminId: MAKER,
  });
  const linked = { restaurant_id: 7, stripe_account_id: 'acct_rest_7' };

  test('the maker cannot approve their own disconnect request', async () => {
    installDb({ approval: approval(), connectAccount: linked });
    await expect(dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: MAKER, decision: 'approve' }))
      .rejects.toMatchObject({ code: 'money_movement_self_approval' });
    expect(stripeMock.accounts.del).not.toHaveBeenCalled();
    expect(sqlText()).not.toContain('DELETE FROM restaurant_connect_accounts');
  });

  test('a checker without manage_financials is refused and the link survives', async () => {
    installDb({ approval: approval(), connectAccount: linked, checkerHasManageFinancials: false });
    await expect(dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: CHECKER, decision: 'approve' }))
      .rejects.toMatchObject({ code: 'checker_financial_grant_required' });
    expect(stripeMock.accounts.del).not.toHaveBeenCalled();
    expect(sqlText()).not.toContain('DELETE FROM restaurant_connect_accounts');
  });

  test('a different admin approving disconnects, fails requested payouts, and audits', async () => {
    installDb({ approval: approval(), connectAccount: linked });
    const outcome = await dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: CHECKER, decision: 'approve' });
    expect(outcome.executed).toBe(true);
    expect(outcome.result).toMatchObject({ restaurantId: 7, disconnected: true, failedRequestedPayouts: 2 });
    expect(stripeMock.accounts.del).toHaveBeenCalledWith('acct_rest_7');
    expect(sqlLog().filter((s) => s.includes('DELETE FROM restaurant_connect_accounts'))).toHaveLength(1);
    expect(sqlLog().filter((s) => s.includes('UPDATE restaurant_payouts'))).toHaveLength(1);
    const audit = auditCalls().find(([, p]) => p[1] === 'restaurant_payout_disconnect_dual_approved');
    expect(audit[1][0]).toBe(CHECKER);
  });

  test('a different linked account than the maker saw fails closed; the approval stays pending', async () => {
    installDb({ approval: approval('acct_old'), connectAccount: linked });
    await expect(dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: CHECKER, decision: 'approve' }))
      .rejects.toMatchObject({ code: 'payout_connection_changed', statusCode: 409 });
    expect(stripeMock.accounts.del).not.toHaveBeenCalled();
    expect(sqlText()).not.toContain('DELETE FROM restaurant_connect_accounts');
    expect(sqlText()).not.toContain("SET status = 'executed'");
  });

  test('an already disconnected restaurant executes as a no-op', async () => {
    installDb({ approval: approval(), connectAccount: null });
    const outcome = await dualApproval.decideMoneyMovementApproval({ approvalId: 900, approverId: CHECKER, decision: 'approve' });
    expect(outcome.result).toMatchObject({ disconnected: false, noAccount: true });
    expect(stripeMock.accounts.del).not.toHaveBeenCalled();
  });
});

describe('Money Approvals queue presentation and idempotency helper', () => {
  test('pending list resolves a readable subject for each new rail instead of a bare placeholder amount', async () => {
    const rows = [
      approvalRow('funding_instructions_change', FUNDING_PAYLOAD, { id: 1 }),
      approvalRow('restaurant_credit_approval', { restaurantId: 7, restaurantName: 'Ox Burger Lab', previousStatus: 'revoked', reason: 'cleared' }, { id: 2 }),
      approvalRow('restaurant_payout_connect', { restaurantId: 7, action: 'connect' }, { id: 3 }),
      approvalRow('restaurant_payout_disconnect', { restaurantId: 7, action: 'disconnect' }, { id: 4 }),
    ];
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM money_movement_approvals a')) return { rows };
      if (text.includes('COUNT(*)::int AS total')) return { rows: [{ total: 4 }] };
      if (text.includes('SELECT display_name FROM food_restaurants')) return { rows: [{ display_name: 'Ox Burger Lab' }] };
      return { rows: [], rowCount: 0 };
    });
    const page = await dualApproval.listPendingMoneyMovementApprovals({});
    const byId = Object.fromEntries(page.approvals.map((a) => [a.id, a]));
    expect(byId[1].resolvedSubject).toBe('Funding instructions HT/HTG (active): Wire to account 123 at Bank X');
    expect(byId[2].resolvedSubject).toContain('Ox Burger Lab');
    expect(byId[2].subjectStatus).toBe('revoked');
    expect(byId[3].resolvedSubject).toBe('Ox Burger Lab - connect Stripe payout account (restaurant 7)');
    expect(byId[4].resolvedSubject).toBe('Ox Burger Lab - disconnect Stripe payout account (restaurant 7)');
  });

  test('getLatestDecidedApprovalId reads only non-pending rows for the movement and reference', async () => {
    mockQuery.mockImplementation(async () => ({ rows: [{ id: '41' }] }));
    await expect(dualApproval.getLatestDecidedApprovalId('restaurant_payout_connect', 'restaurant-payout-connect:7')).resolves.toBe('41');
    const [sql, params] = mockQuery.mock.calls[0];
    expect(String(sql)).toContain("status <> 'pending'");
    expect(params).toEqual(['restaurant_payout_connect', 'restaurant-payout-connect:7']);
    mockQuery.mockImplementation(async () => ({ rows: [] }));
    await expect(dualApproval.getLatestDecidedApprovalId('x', 'y')).resolves.toBe('0');
  });
});
