'use strict';

// Review P3-787: affiliate payouts are admin-only Connect transfers that end
// completed or failed (with commissions re-queued), never stuck processing.
const { mockQuery, resetMocks } = require('./setup');

const mockTransfers = { create: jest.fn() };
jest.mock('stripe', () => () => ({ transfers: mockTransfers }));
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue({}) }));
jest.mock('../services/sanctionsScreeningService', () => ({ assertSanctionsClear: jest.fn().mockResolvedValue({ cleared: false }) }));

const { processPayout, runAffiliatePayout } = require('../controllers/affiliatePayoutsController');

function route(handlers) {
  mockQuery.mockImplementation(async (sql, params) => {
    const t = String(sql);
    for (const [re, v] of handlers) if (re.test(t)) return typeof v === 'function' ? v(params) : v;
    return { rows: [] };
  });
}

const base = [
  [/FROM affiliate_payouts ap\s+JOIN affiliate_programs/, { rows: [{ id: 7, affiliate_program_id: 3, owner_id: 'owner', status: 'pending', total_commission_cents: 1500 }] }],
  [/FROM users\s+WHERE id =/, { rows: [{ w9_completed: true, didit_status: 'verified', didit_verified_at: new Date().toISOString() }] }],
  [/FROM connect_accounts/, { rows: [{ stripe_account_id: 'acct_owner', payouts_enabled: true }] }],
  [/SET status = 'processing'/, { rows: [{ id: 7, total_commission_cents: 1500 }] }],
  // Money-flows audit: the affiliate payout entry honors the credit-rail
  // kill switch. The rail reads as enabled and unfrozen here.
  [/FROM feature_flags/, { rows: [{ is_enabled: true }] }],
  [/FROM oxsteed_credit_rail_freezes/, { rows: [] }],
];

beforeEach(() => { resetMocks(); mockTransfers.create.mockReset(); });

// A3 (D-1002): affiliate payouts force-queue for dual approval. The
// maker path (processPayout) returns 202 with the pending approval and
// moves no money; the second admin's executor runs runAffiliatePayout
// with skipDualApproval. Execution assertions therefore call the core
// directly, exactly as the dual-approval executor does.
const pendingApproval = {
  id: 'approval-1',
  movement_type: 'affiliate_payout',
  reference_key: 'affiliate-payout:7',
  amount_cents: 1500,
  currency_code: 'USD',
  status: 'pending',
  requested_by: 'admin',
  requested_at: '2026-12-01T00:00:00.000Z',
  decided_by: null,
  decided_at: null,
  executed_at: null,
};
const queueHandlers = [
  [/FROM money_movement_approvals WHERE idempotency_key/, { rows: [] }],
  [/INSERT INTO money_movement_approvals/, { rows: [pendingApproval] }],
];

function gateRes() {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}

test('maker queues the payout for dual approval and moves no money', async () => {
  route([...base, ...queueHandlers, [/SET status = 'completed'/, { rows: [{ id: 7, status: 'completed' }] }]]);
  mockTransfers.create.mockResolvedValue({ id: 'tr_1' });
  const res = gateRes(); const next = jest.fn();
  await processPayout({ user: { id: 'admin' }, params: { payoutId: 7 } }, res, next);
  expect(next).not.toHaveBeenCalled();
  expect(res.status).toHaveBeenCalledWith(202);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
    code: 'money_movement_pending_approval',
    approval: expect.objectContaining({
      movementType: 'affiliate_payout', status: 'pending', amountCents: 1500,
    }),
  }));
  // The queue call carries the execution context for the checker.
  const approvalInsert = mockQuery.mock.calls.find(([s]) =>
    /INSERT INTO money_movement_approvals/.test(s));
  expect(approvalInsert).toBeDefined();
  expect(approvalInsert[1][0]).toBe('affiliate_payout');
  expect(approvalInsert[1][1]).toBe('affiliate-payout:7');
  expect(approvalInsert[1][2]).toBe(1500);
  expect(JSON.parse(approvalInsert[1][6])).toMatchObject({
    payoutId: 7, makerAdminId: 'admin', expectedAmountCents: 1500,
  });
  // No money moved: no transfer, no completion.
  expect(mockTransfers.create).not.toHaveBeenCalled();
  expect(mockQuery.mock.calls.some(([s]) => /SET status = 'completed'/.test(s))).toBe(false);
});

test('the dual-approved executor transfers to the owner Connect account and completes the payout', async () => {
  route([...base, [/SET status = 'completed'/, { rows: [{ id: 7, status: 'completed' }] }]]);
  mockTransfers.create.mockResolvedValue({ id: 'tr_1' });
  const updated = await runAffiliatePayout({
    payoutId: 7, adminId: 'checker', skipDualApproval: true, expectedAmountCents: 1500,
  });
  expect(updated).toEqual({ id: 7, status: 'completed' });
  expect(mockTransfers.create).toHaveBeenCalledWith(
    expect.objectContaining({ amount: 1500, destination: 'acct_owner' }),
    // Money-flows audit: canonical per-payout Stripe idempotency key shared
    // with the legacy admin payout route, so a crash-after-accept
    // re-claimed by the other route dedupes at Stripe.
    { idempotencyKey: 'affiliate-payout:7' }
  );
  expect(mockQuery.mock.calls.some(([s]) => /affiliate_commissions SET status = 'paid'/.test(s))).toBe(true);
  // Money-flows audit: the transfer is recorded in payout_transactions like
  // the legacy admin route, keyed on the canonical idempotency key.
  const txnInsert = mockQuery.mock.calls.find(([s]) => /INSERT INTO payout_transactions/.test(s));
  expect(txnInsert).toBeDefined();
  expect(txnInsert[1]).toEqual([7, 'affiliate-payout:7', 'tr_1']);
});

test('a failed transfer marks the payout failed and re-queues commissions', async () => {
  route(base);
  mockTransfers.create.mockRejectedValue(new Error('insufficient funds'));
  await expect(runAffiliatePayout({
    payoutId: 7, adminId: 'checker', skipDualApproval: true, expectedAmountCents: 1500,
  })).rejects.toMatchObject({ code: 'stripe_error' });
  expect(mockQuery.mock.calls.some(([s]) => /SET status = 'failed'/.test(s))).toBe(true);
  expect(mockQuery.mock.calls.some(([s]) => /affiliate_commissions SET status = 'pending', payout_id = NULL/.test(s))).toBe(true);
});

test('a transfer response without an id fails closed and re-queues commissions', async () => {
  route(base);
  mockTransfers.create.mockResolvedValue({});
  await expect(runAffiliatePayout({
    payoutId: 7, adminId: 'checker', skipDualApproval: true, expectedAmountCents: 1500,
  })).rejects.toMatchObject({ code: 'stripe_error' });
  expect(mockQuery.mock.calls.some(([s]) => /SET status = 'failed'/.test(s))).toBe(true);
  expect(mockQuery.mock.calls.some(([s]) => /affiliate_commissions SET status = 'pending', payout_id = NULL/.test(s))).toBe(true);
});

test('no payout-ready account: refuses before claiming', async () => {
  route([base[0], [/FROM connect_accounts/, { rows: [] }]]);
  await expect(runAffiliatePayout({
    payoutId: 7, adminId: 'checker', skipDualApproval: true, expectedAmountCents: 1500,
  })).rejects.toMatchObject({ code: 'no_payout_account' });
  expect(mockTransfers.create).not.toHaveBeenCalled();
});

test('requires fresh identity before claiming an affiliate payout', async () => {
  route([
    base[0],
    [/FROM connect_accounts/, { rows: [{ stripe_account_id: 'acct_owner', payouts_enabled: true }] }],
    [/FROM users/, { rows: [{ w9_completed: true, didit_status: 'verified', didit_verified_at: '2020-01-01T00:00:00.000Z' }] }],
  ]);
  await expect(runAffiliatePayout({
    payoutId: 7, adminId: 'checker', skipDualApproval: true, expectedAmountCents: 1500,
  })).rejects.toMatchObject({ code: 'affiliate_tax_identity_required' });
  expect(mockTransfers.create).not.toHaveBeenCalled();
});

test('the payout entry fails closed when the credit rail is off', async () => {
  route([
    base[0],
    base[1],
    base[2],
    base[3],
    [/FROM feature_flags/, { rows: [{ is_enabled: false }] }],
    [/FROM oxsteed_credit_rail_freezes/, { rows: [] }],
  ]);
  await expect(runAffiliatePayout({
    payoutId: 7, adminId: 'checker', skipDualApproval: true, expectedAmountCents: 1500,
  })).rejects.toMatchObject({ code: 'credit_rail_suspended' });
  expect(mockTransfers.create).not.toHaveBeenCalled();
});

const netPayout = {
  id: 7,
  affiliate_program_id: 3,
  owner_id: 'owner',
  status: 'pending',
  total_commission_cents: 1500,
  processor_fee_cents: 100,
  net_payout_cents: 1400,
};

function routeNet(extra = []) {
  route([
    [/FROM affiliate_payouts ap\s+JOIN affiliate_programs/, { rows: [netPayout] }],
    base[1],
    base[2],
    [/SET status = 'processing'/, { rows: [{ ...netPayout, status: 'processing' }] }],
    [/SET status = 'completed'/, { rows: [{ id: 7, status: 'completed' }] }],
    base[4],
    base[5],
    ...extra,
  ]);
}

test('transfers the payable net when it differs from gross commission', async () => {
  routeNet();
  mockTransfers.create.mockResolvedValue({ id: 'tr_net' });
  const updated = await runAffiliatePayout({
    payoutId: 7,
    adminId: 'checker',
    skipDualApproval: true,
    expectedAmountCents: 1400,
  });
  expect(updated).toEqual({ id: 7, status: 'completed' });
  expect(mockTransfers.create).toHaveBeenCalledWith(
    expect.objectContaining({ amount: 1400, destination: 'acct_owner' }),
    { idempotencyKey: 'affiliate-payout:7' },
  );
});

test('checker rejects a queued amount that is no longer the payable net', async () => {
  routeNet();
  await expect(runAffiliatePayout({
    payoutId: 7,
    adminId: 'checker',
    skipDualApproval: true,
    expectedAmountCents: 1500,
  })).rejects.toMatchObject({ code: 'affiliate_payout_state_changed', statusCode: 409 });
  expect(mockTransfers.create).not.toHaveBeenCalled();
});

test('the route requires a super-admin or the manage financials grant', () => {
  const src = require('fs').readFileSync(require.resolve('../routes/affiliatePayouts.js'), 'utf8');
  expect(src).toMatch(/'\/:payoutId\/process',\s*requireAdmin,\s*rejectImpersonated,\s*requireSuperAdminOrPermission\('manage_financials'\)/);
});

test('ADM-040: the process route blocks impersonated sessions', () => {
  const src = require('fs').readFileSync(require.resolve('../routes/affiliatePayouts.js'), 'utf8');
  expect(src).toMatch(/'\/:payoutId\/process',[^;]*rejectImpersonated/);
});
