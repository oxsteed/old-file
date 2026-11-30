'use strict';

// G15-A8 (D-907): the fraud service was dead code with wrong columns.
// These tests pin the corrected schema: orders carry total_cents and
// refunded_at (no amount_cents, no ip_address, no refund_date);
// commissions carry commission_cents and affiliate_program_id (no
// amount_cents, no affiliate_id); the same-IP flag compares the stored
// last_login_ip of buyer and affiliate.
jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../services/fraudCaseService', () => ({ createFraudCase: jest.fn().mockResolvedValue({ id: 'case-1' }) }));

const pool = require('../db');
const { createFraudCase } = require('../services/fraudCaseService');
const { detectAffiliateeFraud, blockSuspiciousCommissions } = require('../services/affiliateAntiFraudService');

const ORDER_ID = 42;
const AFFILIATE_ID = 'helper-1';
const BUYER_ID = 'buyer-1';

function route(handlers) {
  pool.query.mockImplementation(async (sql) => {
    const t = String(sql);
    for (const [re, v] of handlers) if (re.test(t)) return typeof v === 'function' ? v() : v;
    throw new Error(`unexpected fraud query: ${t}`);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  // Clean baseline: a normal order, no velocity, distinct IPs, no
  // commissions, no refund, no paid commission.
  route([
    [/FROM marketplace_orders WHERE id/, { rows: [{ id: ORDER_ID, customer_id: BUYER_ID, total_cents: 10000, created_at: new Date(), refunded_at: null }] }],
    [/COUNT\(\*\) as count FROM marketplace_orders/, { rows: [{ count: '1' }] }],
    [/last_login_ip/, { rows: [{ buyer_ip: '10.0.0.1', affiliate_ip: '10.0.0.2' }] }],
    [/SUM\(commission_cents\)/, { rows: [{ total: '1000' }] }],
    [/status = 'paid' LIMIT 1/, { rows: [] }],
  ]);
});

test('a clean order screens LOW with no flags and no fraud case', async () => {
  const result = await detectAffiliateeFraud(ORDER_ID, AFFILIATE_ID);
  expect(result.fraud_risk).toBe('LOW');
  expect(result.flags).toEqual([]);
  expect(result.should_block).toBe(false);
  expect(createFraudCase).not.toHaveBeenCalled();
  // The queries read the real columns and never the dead ones.
  const sql = pool.query.mock.calls.map(([s]) => String(s)).join('\n');
  expect(sql).toMatch(/total_cents/);
  expect(sql).toMatch(/refunded_at/);
  expect(sql).toMatch(/SUM\(commission_cents\)/);
  expect(sql).not.toMatch(/amount_cents/);
  expect(sql).not.toMatch(/ip_address/);
  expect(sql).not.toMatch(/refund_date/);
  expect(sql).not.toMatch(/affiliate_id/);
});

test('self-purchase is a critical flag that blocks and opens a case', async () => {
  route([
    [/FROM marketplace_orders WHERE id/, { rows: [{ id: ORDER_ID, customer_id: AFFILIATE_ID, total_cents: 10000, created_at: new Date(), refunded_at: null }] }],
    [/COUNT\(\*\) as count FROM marketplace_orders/, { rows: [{ count: '1' }] }],
    [/last_login_ip/, { rows: [{ buyer_ip: '10.0.0.9', affiliate_ip: '10.0.0.2' }] }],
    [/SUM\(commission_cents\)/, { rows: [{ total: '1000' }] }],
    [/status = 'paid' LIMIT 1/, { rows: [] }],
  ]);
  const result = await detectAffiliateeFraud(ORDER_ID, AFFILIATE_ID);
  expect(result.should_block).toBe(true);
  expect(result.flags.map((f) => f.flag)).toContain('self_purchase');
  expect(result.flags.find((f) => f.flag === 'self_purchase').severity).toBe('critical');
  expect(createFraudCase).toHaveBeenCalledWith(expect.objectContaining({
    subjectId: AFFILIATE_ID,
    category: 'affiliate_fraud',
    severity: 'critical',
    sourceRef: `affiliate_fraud:${AFFILIATE_ID}:${ORDER_ID}`,
  }));
});

test('buyer and affiliate sharing a last-login IP is a critical flag', async () => {
  route([
    [/FROM marketplace_orders WHERE id/, { rows: [{ id: ORDER_ID, customer_id: BUYER_ID, total_cents: 10000, created_at: new Date(), refunded_at: null }] }],
    [/COUNT\(\*\) as count FROM marketplace_orders/, { rows: [{ count: '1' }] }],
    [/last_login_ip/, { rows: [{ buyer_ip: '10.0.0.7', affiliate_ip: '10.0.0.7' }] }],
    [/SUM\(commission_cents\)/, { rows: [{ total: '1000' }] }],
    [/status = 'paid' LIMIT 1/, { rows: [] }],
  ]);
  const result = await detectAffiliateeFraud(ORDER_ID, AFFILIATE_ID);
  expect(result.should_block).toBe(true);
  expect(result.flags.map((f) => f.flag)).toContain('same_ip_as_affiliate');
});

test('a null last-login IP on either side is not a same-IP flag', async () => {
  route([
    [/FROM marketplace_orders WHERE id/, { rows: [{ id: ORDER_ID, customer_id: BUYER_ID, total_cents: 10000, created_at: new Date(), refunded_at: null }] }],
    [/COUNT\(\*\) as count FROM marketplace_orders/, { rows: [{ count: '1' }] }],
    [/last_login_ip/, { rows: [{ buyer_ip: null, affiliate_ip: '10.0.0.2' }] }],
    [/SUM\(commission_cents\)/, { rows: [{ total: '1000' }] }],
    [/status = 'paid' LIMIT 1/, { rows: [] }],
  ]);
  const result = await detectAffiliateeFraud(ORDER_ID, AFFILIATE_ID);
  expect(result.flags).toEqual([]);
  expect(result.should_block).toBe(false);
});

test('commission over half the order value flags high but does not block', async () => {
  route([
    [/FROM marketplace_orders WHERE id/, { rows: [{ id: ORDER_ID, customer_id: BUYER_ID, total_cents: 10000, created_at: new Date(), refunded_at: null }] }],
    [/COUNT\(\*\) as count FROM marketplace_orders/, { rows: [{ count: '1' }] }],
    [/last_login_ip/, { rows: [{ buyer_ip: '10.0.0.1', affiliate_ip: '10.0.0.2' }] }],
    [/SUM\(commission_cents\)/, { rows: [{ total: '6000' }] }],
    [/status = 'paid' LIMIT 1/, { rows: [] }],
  ]);
  const result = await detectAffiliateeFraud(ORDER_ID, AFFILIATE_ID);
  expect(result.flags.map((f) => f.flag)).toContain('excessive_commission');
  expect(result.should_block).toBe(false);
});

test('a refunded order with a paid commission flags refund-after-payout; without a paid commission it does not', async () => {
  const refundedOrder = { id: ORDER_ID, customer_id: BUYER_ID, total_cents: 10000, created_at: new Date(), refunded_at: new Date() };
  const base = [
    [/FROM marketplace_orders WHERE id/, { rows: [refundedOrder] }],
    [/COUNT\(\*\) as count FROM marketplace_orders/, { rows: [{ count: '1' }] }],
    [/last_login_ip/, { rows: [{ buyer_ip: '10.0.0.1', affiliate_ip: '10.0.0.2' }] }],
    [/SUM\(commission_cents\)/, { rows: [{ total: '1000' }] }],
  ];
  route([...base, [/status = 'paid' LIMIT 1/, { rows: [{ id: 5 }] }]]);
  const flagged = await detectAffiliateeFraud(ORDER_ID, AFFILIATE_ID);
  expect(flagged.flags.map((f) => f.flag)).toContain('refund_after_payout');

  route([...base, [/status = 'paid' LIMIT 1/, { rows: [] }]]);
  const clean = await detectAffiliateeFraud(ORDER_ID, AFFILIATE_ID);
  expect(clean.flags.map((f) => f.flag)).not.toContain('refund_after_payout');
});

test('an unknown order returns null and a query error returns null', async () => {
  route([
    [/FROM marketplace_orders WHERE id/, { rows: [] }],
  ]);
  expect(await detectAffiliateeFraud(999, AFFILIATE_ID)).toBeNull();

  pool.query.mockRejectedValueOnce(new Error('db down'));
  expect(await detectAffiliateeFraud(ORDER_ID, AFFILIATE_ID)).toBeNull();
});

test('blockSuspiciousCommissions joins through the program owner and marks blocked rows disputed', async () => {
  pool.query.mockImplementation(async (sql, params) => {
    const t = String(sql);
    if (/FROM affiliate_commissions ac/.test(t)) {
      expect(t).toMatch(/JOIN affiliate_programs ap ON ap\.id = ac\.affiliate_program_id/);
      expect(t).toMatch(/ap\.helper_id = \$1/);
      return { rows: [{ id: 11, order_id: ORDER_ID }, { id: 12, order_id: 43 }] };
    }
    if (/FROM marketplace_orders WHERE id/.test(t)) {
      // Order 42 is a self-purchase; order 43 is clean.
      const self = params && params[0] === ORDER_ID;
      return { rows: [{ id: self ? ORDER_ID : 43, customer_id: self ? AFFILIATE_ID : BUYER_ID, total_cents: 10000, created_at: new Date(), refunded_at: null }] };
    }
    if (/COUNT\(\*\) as count/.test(t)) return { rows: [{ count: '1' }] };
    if (/last_login_ip/.test(t)) return { rows: [{ buyer_ip: '10.0.0.1', affiliate_ip: '10.0.0.2' }] };
    if (/SUM\(commission_cents\)/.test(t)) return { rows: [{ total: '1000' }] };
    if (/status = 'paid' LIMIT 1/.test(t)) return { rows: [] };
    if (/SET status = 'disputed'/.test(t)) {
      expect(t).toMatch(/id = ANY\(\$1::bigint\[\]\)/);
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`unexpected block query: ${t}`);
  });
  const result = await blockSuspiciousCommissions(AFFILIATE_ID, '2026-10-01', '2026-11-01');
  expect(result.total_commissions).toBe(2);
  expect(result.suspicious_commissions).toBe(1);
  expect(result.blocked_commissions).toEqual([11]);
});
