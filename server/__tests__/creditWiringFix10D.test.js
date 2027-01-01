'use strict';
// PR #1042 fix round 10 slice D (MED5): retail mixed refund dual
// approval refile after rejection. Refiling reuses the payload
// requestId (dualApprovalService suffixes only the approval
// idempotency key), so one reservation can match a rejected
// approval AND the executed refile. The fix9 sweep cancelled /
// excluded the pending reservation if ANY rejected or
// non-executed approval matched, and assertNoPendingDualApproval
// refused the same way: an approved-executed refile whose
// executor crashed before the provider refund ID landed was
// stranded with the approval consumed, buyer paid 0 cash and
// bonus unrestored. The latest matching approval (highest id;
// a refile is inserted after the rejection it supersedes) must
// win over rejected history, while a genuinely pending or
// rejected latest approval still blocks. Money fails closed.
const { mockQuery, resetMocks } = require('./setup');
const stripe = require('stripe');
const stripeMock = stripe.__mockInstance;

jest.mock('../jobs/jobLockingService', () => ({
  withFencedJobLock: jest.fn(),
}));
jest.mock('../services/reconciliationExceptions', () => ({
  recordException: jest.fn(async () => ({ persisted: true })),
}));
jest.mock('../services/refundNotification', () => ({
  notifyRefundIssued: jest.fn(async () => true),
}));
jest.mock('../services/retailCashbackService', () => ({
  hookRetailCashback: jest.fn(),
}));

const { withFencedJobLock } = require('../jobs/jobLockingService');

const USER = '00000000-0000-4000-8000-000000000123';
const refundRow = {
  id: 9, order_id: 77, transaction_id: 5, amount_cents: 1000,
  status: 'pending', provider_refund_id: null, reason: 'admin refund', created_at:new Date(Date.now()-1000),
  actor_user_id: USER, idempotency_key: 'marketplace:77:refund-77',
};
const txRow = {
  id: 5, order_id: 77, amount_cents: 10000, refunded_amount_cents: 0,
  payment_intent_id: 'pi_77', currency: 'usd', status: 'succeeded',
};

// Faithful miniature of the approvals table for the assert query:
// honor the status filter, ordering, and limit the SQL actually
// carries, so the pre-fix ANY-non-executed query returns the old
// rejected row even when a newer executed refile exists.
function approvalResult(sql, history) {
  let rows = [...history];
  if (/status\s*<>\s*'executed'/.test(sql)) rows = rows.filter((r) => r.status !== 'executed');
  if (/status\s*=\s*'rejected'/.test(sql)) rows = rows.filter((r) => r.status === 'rejected');
  if (/ORDER BY id DESC/i.test(sql)) rows.sort((a, b) => b.id - a.id);
  if (/LIMIT 1/i.test(sql)) rows = rows.slice(0, 1);
  return { rows, rowCount: rows.length };
}

function routes(history) {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (/FROM money_movement_approvals/.test(text)) return approvalResult(text, history);
    if (/SELECT id FROM marketplace_transaction_refunds/.test(text)) {
      return { rows: [{ id: refundRow.id }], rowCount: 1 };
    }
    if (/SELECT \* FROM marketplace_transaction_refunds WHERE id/.test(text)) {
      return { rows: [refundRow], rowCount: 1 };
    }
    if (/SELECT \* FROM marketplace_transactions WHERE id/.test(text)) {
      return { rows: [txRow], rowCount: 1 };
    }
    if (/UPDATE marketplace_transaction_refunds/.test(text)) {
      return { rows: [{ ...refundRow, status: 'succeeded', provider_refund_id: 're_1' }], rowCount: 1 };
    }
    if (/UPDATE marketplace_transactions/.test(text)) {
      return { rows: [{ ...txRow, refunded_amount_cents: 1000 }], rowCount: 1 };
    }
    if (/SELECT \* FROM marketplace_orders WHERE id=\$1 FOR UPDATE/.test(text)) return {rows:[{id:77,customer_id:USER,status:'paid',total_cents:10000,currency_code:'USD'}]};
    if (/UPDATE marketplace_orders/.test(text)) {
      return { rows: [{ id: 77, customer_id: USER, status: 'paid' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
}

function reservation() {
  return {
    order: { id: 77, status: 'paid' },
    transaction: { ...txRow },
    refund: { ...refundRow },
  };
}

beforeEach(() => {
  resetMocks();
  stripeMock.refunds.create.mockReset();
  stripeMock.refunds.create.mockResolvedValue({
    id: 're_1', status: 'succeeded', amount: 1000,
    currency: 'usd', payment_intent: 'pi_77',
  });
  stripeMock.refunds.retrieve.mockReset();
});

describe('MED5: latest matching approval wins over rejected history', () => {
  test('rejected then executed refile reconciles instead of stranding', async () => {
    routes([{ id: 1, status: 'rejected' }, { id: 2, status: 'executed' }]);
    const { reconcileMarketplaceRefundReservation } = require('../services/marketplaceRefundService');
    const result = await reconcileMarketplaceRefundReservation(reservation());
    expect(stripeMock.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: 'pi_77', amount: 1000 }),
      { idempotencyKey: 'marketplace:77:refund-77' });
    expect(result.refund.status).toBe('succeeded');
    expect(result.refund.provider_refund_id).toBe('re_1');
  });

  test.each([
    ['rejected only', [{ id: 1, status: 'rejected' }]],
    ['pending only', [{ id: 1, status: 'pending' }]],
    ['rejected then pending refile', [{ id: 1, status: 'rejected' }, { id: 2, status: 'pending' }]],
    ['executed then genuinely pending newer', [{ id: 1, status: 'executed' }, { id: 2, status: 'pending' }]],
    ['rejected then rejected refile', [{ id: 1, status: 'rejected' }, { id: 2, status: 'rejected' }]],
    ['rejected then approved-not-executed refile', [{ id: 1, status: 'rejected' }, { id: 2, status: 'approved' }]],
    ['rejected then failed refile', [{ id: 1, status: 'rejected' }, { id: 2, status: 'failed' }]],
  ])('%s still refuses reconciliation', async (_label, history) => {
    routes(history);
    const { reconcileMarketplaceRefundReservation } = require('../services/marketplaceRefundService');
    await expect(reconcileMarketplaceRefundReservation(reservation()))
      .rejects.toMatchObject({ code: 'refund_dual_approval_pending' });
    expect(stripeMock.refunds.create).not.toHaveBeenCalled();
  });

  test('no matching approval still reconciles (non-dual reservation)', async () => {
    routes([]);
    const { reconcileMarketplaceRefundReservation } = require('../services/marketplaceRefundService');
    const result = await reconcileMarketplaceRefundReservation(reservation());
    expect(result.refund.status).toBe('succeeded');
  });
});

describe('MED5: reconciliation sweep uses latest-approval semantics', () => {
  async function sweepQueries() {
    const queries = [];
    const db = {
      query: jest.fn(async (sql, params) => {
        queries.push([String(sql), params]);
        return { rows: [], rowCount: 0 };
      }),
    };
    withFencedJobLock.mockImplementation(async (_name, handler) => {
      await handler({ assertActive: jest.fn(), db });
      return { completed: true };
    });
    const { runMarketplaceRefundReconciliation } = require('../jobs/marketplaceRefundReconciliation');
    await runMarketplaceRefundReconciliation();
    return queries.map(([sql]) => sql.replace(/\s+/g, ' '));
  }

  // A matching approval only decides the reservation when no
  // newer matching approval supersedes it: the guard is a
  // NOT EXISTS over a newer (higher id) approval carrying the
  // same orderId/requestId linkage.
  const newerGuard = /NOT EXISTS \( SELECT 1 FROM money_movement_approvals n WHERE n\.movement_type = 'marketplace_refund' AND n\.payload->>'orderId' = r\.order_id::text AND r\.idempotency_key = 'marketplace:' \|\| r\.order_id::text \|\| ':' \|\| \(n\.payload->>'requestId'\) AND n\.id > a\.id\s*\)/;

  test('cancel query cancels only when the latest matching approval is rejected', async () => {
    const queries = await sweepQueries();
    const cancel = queries.find((sql) => /UPDATE marketplace_transaction_refunds r SET status = 'canceled'/.test(sql));
    expect(cancel).toBeTruthy();
    expect(cancel).toMatch(/r\.status = 'pending' AND r\.provider_refund_id IS NULL/);
    expect(cancel).toMatch(/a\.status = 'rejected'/);
    expect(cancel).toMatch(newerGuard);
  });

  test('exclusion query excludes only when the latest matching approval is non-executed', async () => {
    const queries = await sweepQueries();
    const select = queries.find((sql) => /FROM marketplace_transaction_refunds r JOIN marketplace_orders/.test(sql));
    expect(select).toBeTruthy();
    expect(select).toMatch(/a\.status <> 'executed'/);
    expect(select).toMatch(newerGuard);
  });
});
