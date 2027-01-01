'use strict';

// Money-flows audit item 44: commission math must be exact integer-cent
// math, not float math. The old formula
// Math.round(sale_amount * (commission_rate / 100)) mis-rounds real
// cases: 5000 cents at 99.99% is exactly 4999.5 (half-up 5000), but
// float64 computes 4999.499999999999 and rounds down to 4999.
const { commissionCentsForSale, fulfilledSaleCents, runAffiliateCommissionBatch } = require('../jobs/affiliateCommissionBatch');

// Affiliate auto-confirm must never confirm a commission whose order was
// refunded after the commission was created (Oct 29 money-flows item 4,
// repeated in the Oct 30 background-jobs audit). These tests pin the
// confirm-time guard in the executed UPDATE.
const { mockQuery, resetMocks } = require('./setup');

describe('commissionCentsForSale (item 44)', () => {
  test('float trap: 5000 cents at 99.99% rounds half-up to 5000, not 4999', () => {
    expect(Math.round(5000 * (99.99 / 100))).toBe(4999);
    expect(commissionCentsForSale(5000, 99.99)).toBe(5000);
  });

  test('ordinary cases agree with the old formula', () => {
    expect(commissionCentsForSale(1005, 10)).toBe(101);
    expect(commissionCentsForSale(10000, 7.5)).toBe(750);
    expect(commissionCentsForSale(999, 33.33)).toBe(333);
  });

  test('accepts pg string inputs (BIGINT sale cents, NUMERIC rate)', () => {
    expect(commissionCentsForSale('5000', '99.99')).toBe(5000);
    expect(commissionCentsForSale('10000', '7.50')).toBe(750);
  });

  test('boundary rates', () => {
    expect(commissionCentsForSale(12345, 0)).toBe(0);
    expect(commissionCentsForSale(12345, 100)).toBe(12345);
  });

  test('fails closed on inputs the DECIMAL(5,2) column cannot produce', () => {
    expect(() => commissionCentsForSale(1000, 7.555)).toThrow();
    expect(() => commissionCentsForSale('10.5', 10)).toThrow();
    expect(() => commissionCentsForSale(-5, 10)).toThrow();
    expect(() => commissionCentsForSale(1000, -1)).toThrow();
    expect(() => commissionCentsForSale(1000, 'abc')).toThrow();
  });
});

describe('fulfilledSaleCents (G15-B1, D-901)', () => {
  test('full fulfillment is the whole line total', () => {
    expect(fulfilledSaleCents(30000, 10, 10)).toBe(30000);
    expect(fulfilledSaleCents(10000, 1, 1)).toBe(10000);
  });

  test('partial fulfillment is the half-up proportional share', () => {
    // The audit scenario: $300 for 10 units, 1 fulfilled -> $30.
    expect(fulfilledSaleCents(30000, 1, 10)).toBe(3000);
    // 10001 cents over 3 units, 1 fulfilled: 3333.67 half-up 3334.
    expect(fulfilledSaleCents(10001, 1, 3)).toBe(3334);
    // Exact half: 5 cents over 2 units, 1 fulfilled -> 2.5 half-up 3.
    expect(fulfilledSaleCents(5, 1, 2)).toBe(3);
  });

  test('nothing fulfilled is zero, and over-fulfillment clamps to the total', () => {
    expect(fulfilledSaleCents(30000, 0, 10)).toBe(0);
    expect(fulfilledSaleCents(30000, 12, 10)).toBe(30000);
  });

  test('accepts pg string inputs', () => {
    expect(fulfilledSaleCents('30000', '1', '10')).toBe(3000);
  });

  test('fails closed on bad inputs', () => {
    expect(() => fulfilledSaleCents(30000, 1, 0)).toThrow();
    expect(() => fulfilledSaleCents(30000, -1, 10)).toThrow();
    expect(() => fulfilledSaleCents('10.5', 1, 10)).toThrow();
    expect(() => fulfilledSaleCents(30000, 1, 'abc')).toThrow();
  });
});

describe('affiliate auto-confirm refund guard', () => {
  beforeEach(() => {
    resetMocks();
  });

  async function runBatchAndGetUpdate() {
    await runAffiliateCommissionBatch();
    const update = mockQuery.mock.calls.find(([sql]) => String(sql).includes('UPDATE affiliate_commissions'));
    expect(update).toBeTruthy();
    return String(update[0]);
  }

  test('auto-confirm skips refunded and cancelled orders', async () => {
    const sql = await runBatchAndGetUpdate();
    expect(sql).toMatch(/FROM marketplace_orders/);
    expect(sql).toMatch(/mo\.status IN \('refunded', 'cancelled'\)/);
  });

  test('auto-confirm uses exact kept resolver, which holds unallocated refunds', async () => {
    const sql = await runBatchAndGetUpdate();
    expect(sql).toMatch(/marketplace_affiliate_kept_minor\(affiliate_commissions.id\)>0/);
  });

  test('auto-confirm still requires pending status and the 30-day age', async () => {
    const sql = await runBatchAndGetUpdate();
    expect(sql).toMatch(/status = 'pending'/);
    expect(sql).toMatch(/INTERVAL '30 days'/);
  });

  // Group 15 Slice 6f (D-838): creation used to require status 'paid'
  // only, so any order shipped before the 01:00 UTC run lost its
  // commission forever. A shipped or delivered order is still a paid
  // order (completed_at is the payment time, stamped at checkout), so
  // creation now covers paid, processing, and completed — and still
  // excludes refunded, cancelled, and pending orders.
  test('creation picks paid, shipped, and delivered orders — never refunded, cancelled, or pending', async () => {
    await runAffiliateCommissionBatch();
    const select = mockQuery.mock.calls.find(([sql]) => String(sql).includes('FROM marketplace_order_items'));
    expect(select).toBeTruthy();
    expect(String(select[0])).toMatch(/mo\.status IN \('paid', 'processing', 'completed'\)/);
    expect(String(select[0])).toMatch(/mo\.completed_at IS NOT NULL/);
    expect(String(select[0])).not.toMatch(/'refunded'/);
    expect(String(select[0])).not.toMatch(/'cancelled'/);
    expect(String(select[0])).not.toMatch(/mo\.status IN \([^)]*'pending'/);
    expect(String(select[0])).toContain('marketplace_refund_item_allocations');
  });
});

describe('affiliate auto-confirm chargeback guard (Oct 30 item 4)', () => {
  beforeEach(() => {
    resetMocks();
  });

  async function runBatchAndGetUpdate() {
    await runAffiliateCommissionBatch();
    const update = mockQuery.mock.calls.find(([sql]) => String(sql).includes('UPDATE affiliate_commissions'));
    expect(update).toBeTruthy();
    return String(update[0]);
  }

  test('auto-confirm skips orders with an open or lost chargeback', async () => {
    const sql = await runBatchAndGetUpdate();
    expect(sql).toMatch(/JOIN stripe_chargebacks/);
    expect(sql).toMatch(/sc\.stripe_payment_intent_id = mt\.payment_intent_id/);
    expect(sql).toMatch(/'needs_response'/);
    expect(sql).toMatch(/'under_review'/);
    expect(sql).toMatch(/'lost'/);
    expect(sql).toMatch(/'charge_refunded'/);
  });

  test('a won dispute does not block auto-confirm', async () => {
    const sql = await runBatchAndGetUpdate();
    // The blocking list names only money-back states; 'won' keeps the
    // money, so it must not appear as a blocking status.
    expect(sql).not.toMatch(/'won'/);
  });
});

describe('affiliate batch failure visibility (Oct 30 item 8)', () => {
  beforeEach(() => {
    resetMocks();
  });

  test('a failed batch records a deduped incident and rethrows instead of logging only', async () => {
    mockQuery.mockRejectedValueOnce(new Error('db down'));
    await expect(runAffiliateCommissionBatch()).rejects.toThrow('db down');
    const incident = mockQuery.mock.calls.find(
      ([sql, params]) => String(sql).includes('INSERT INTO incident_log')
        && Array.isArray(params) && params.includes('affiliate-commission-batch-failed')
    );
    expect(incident).toBeTruthy();
    expect(incident[1][0]).toBe('affiliate_commission_batch_failed');
    expect(incident[1][1]).toBe('high');
  });
});

describe('affiliate null-rate skip (Oct 30 item 17)', () => {
  beforeEach(() => {
    resetMocks();
  });

  test('a program with a NULL rate records a deduped incident and skips the row instead of throwing nightly', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('FROM marketplace_order_items')) {
        return { rows: [{
          order_id: 'ord-1', item_id: 'it-1', sale_amount: '10000', sale_currency: 'USD',
          helper_user_id: 'helper-1', affiliate_program_id: 'prog-1', commission_rate: null,
        }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    await runAffiliateCommissionBatch();
    const commissionInsert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO affiliate_commissions'));
    expect(commissionInsert).toBeFalsy();
    const incident = mockQuery.mock.calls.find(
      ([sql, params]) => String(sql).includes('INSERT INTO incident_log')
        && Array.isArray(params) && params.includes('affiliate-program-null-rate:prog-1')
    );
    expect(incident).toBeTruthy();
    expect(incident[1][0]).toBe('affiliate_program_missing_commission_rate');
  });

  test('a NULL-rate skip persists a marker on the program (cost audit 2026-11-13 item 15)', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('FROM marketplace_order_items')) {
        return { rows: [{
          order_id: 'ord-1', item_id: 'it-1', sale_amount: '10000', sale_currency: 'USD',
          helper_user_id: 'helper-1', affiliate_program_id: 'prog-1', commission_rate: null,
        }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    await runAffiliateCommissionBatch();
    const marker = mockQuery.mock.calls.find(
      ([sql, params]) => String(sql).includes('UPDATE affiliate_programs')
        && String(sql).includes('commission_rate_missing_at')
        && Array.isArray(params) && params.includes('prog-1')
    );
    expect(marker).toBeTruthy();
    expect(String(marker[0])).toMatch(/commission_rate IS NULL/);
    expect(String(marker[0])).toMatch(/commission_rate_missing_at IS NULL/);
  });

  test('the selection excludes programs already flagged as missing a rate', async () => {
    await runAffiliateCommissionBatch();
    const select = mockQuery.mock.calls.find(([sql]) => String(sql).includes('FROM marketplace_order_items'));
    expect(select).toBeTruthy();
    expect(String(select[0])).toMatch(/commission_rate_missing_at IS NOT NULL/);
    expect(String(select[0])).toMatch(/ap_flagged\.commission_rate IS NULL/);
  });
});

describe('affiliate commission selection order (G15-A14, D-915)', () => {
  beforeEach(() => {
    resetMocks();
  });

  function selectionQuery() {
    const select = mockQuery.mock.calls.find(([sql]) => String(sql).includes('FROM marketplace_order_items'));
    expect(select).toBeTruthy();
    return String(select[0]);
  }

  test('selection orders oldest first so a backlog drains in order', async () => {
    await runAffiliateCommissionBatch();
    const sql = selectionQuery();
    expect(sql).toMatch(/ORDER BY mo\.created_at ASC/);
    expect(sql).toMatch(/LIMIT 1000/);
  });

  test('the ordering clause is ASC, not DESC', async () => {
    await runAffiliateCommissionBatch();
    const sql = selectionQuery();
    const ordering = sql.match(/ORDER BY mo\.created_at \w+/);
    expect(ordering).toBeTruthy();
    expect(ordering[0]).toBe('ORDER BY mo.created_at ASC');
    expect(ordering[0]).not.toContain('DESC');
    expect(sql).not.toMatch(/ORDER BY mo\.created_at DESC/);
  });
});
