'use strict';

// Money-flows audit item 42: period payout calculation must not claim
// commissions on fully refunded orders. The per-row selection carries the
// refund exclusion and the uncomputable guard, and the claim update
// touches only the ids the selection chose, so the row set cannot drift
// between selection and claim the way a duplicated predicate could.
// G15-A3 + G15-A4 (D-902): the claim stamps each row's kept share into
// claimed_kept_cents, claims only rows with kept > 0, and throws
// no_commissions (before writing any payout row) when nothing is
// claimable — node-pg returns the kept share as a numeric string, so the
// code coerces with Number() instead of comparing the raw string.
const { mockQuery, resetMocks } = require('./setup');

jest.mock('stripe', () => () => ({ transfers: { create: jest.fn() } }));
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue({}) }));
jest.mock('../services/sanctionsScreeningService', () => ({ assertSanctionsClear: jest.fn().mockResolvedValue({ cleared: false }) }));
// G15-A8 (D-907): the claim screens each row through the fraud service;
// the mock suite stubs it clean by default and overrides per test.
jest.mock('../services/affiliateAntiFraudService', () => ({ detectAffiliateeFraud: jest.fn().mockResolvedValue({ fraud_risk: 'LOW', flags: [], should_block: false }) }));

const { calculateAndCreatePayout, listReferralLinks, getAffiliateCommissions } = require('../controllers/affiliatePayoutsController');

function route(handlers) {
  mockQuery.mockImplementation(async (sql, params) => {
    const t = String(sql);
    for (const [re, v] of handlers) if (re.test(t)) return typeof v === 'function' ? v(params) : v;
    return { rows: [], rowCount: 0 };
  });
}

beforeEach(() => { resetMocks(); });

async function calculate() {
  const res = { json: jest.fn() };
  const next = jest.fn();
  await calculateAndCreatePayout(
    { user: { id: 'owner' }, body: { programId: 3, periodStart: '2026-10-01', periodEnd: '2026-11-01' } },
    res,
    next
  );
  return { res, next };
}

function selectionSql() {
  return mockQuery.mock.calls.map(([s]) => String(s)).find((s) => /SELECT affiliate_commissions\.id,/.test(s));
}

function claimSql() {
  return mockQuery.mock.calls.map(([s]) => String(s)).find((s) => /UPDATE affiliate_commissions ac\s+SET payout_id/.test(s));
}

test('calculate excludes fully refunded orders from both the total and the claim', async () => {
  route([
    [/FROM affiliate_programs WHERE id/, { rows: [{ id: 3, helper_id: 'owner' }] }],
    [/FROM affiliate_payouts WHERE idempotency_key/, { rows: [] }],
    [/SELECT affiliate_commissions\.id,/, { rows: [
      { id: 11, kept_cents: '1500' },
      { id: 12, kept_cents: '600' },
    ] }],
    [/INSERT INTO affiliate_payouts/, { rows: [{ id: 9, affiliate_program_id: 3, total_commission_cents: 2100 }] }],
    [/UPDATE affiliate_commissions ac/, { rows: [], rowCount: 2 }],
  ]);
  const { res, next } = await calculate();
  expect(next).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));

  const select = selectionSql();
  const claim = claimSql();
  expect(select).toBeDefined();
  expect(claim).toBeDefined();
  // The selection carries the refunded-order exclusion (item 42).
  expect(select).toMatch(/FROM marketplace_orders mo/);
  expect(select).toMatch(/mo\.id = affiliate_commissions\.order_id AND mo\.status = 'refunded'/);
  // The claim update touches only the selected ids and stamps the kept
  // share; it carries no predicate of its own to drift from.
  expect(claim).toMatch(/claimed_kept_cents/);
  expect(claim).toMatch(/FROM \(VALUES/);
  expect(claim).not.toMatch(/FROM marketplace_orders mo/);
  // The payout total is the numeric sum of the kept shares, not a string.
  const insert = mockQuery.mock.calls.find(([s]) => /INSERT INTO affiliate_payouts/.test(String(s)));
  expect(insert[1][3]).toBe(2100);
  expect(insert[1][4]).toBe(2);
  // The claim stamps each row's kept share as a param pair.
  const claimCall = mockQuery.mock.calls.find(([s]) => /UPDATE affiliate_commissions ac/.test(String(s)));
  expect(claimCall[1]).toEqual([9, 11, 1500, 12, 600]);
});

test('calculate pro-rates partially refunded orders on the kept share only', async () => {
  route([
    [/FROM affiliate_programs WHERE id/, { rows: [{ id: 3, helper_id: 'owner' }] }],
    [/FROM affiliate_payouts WHERE idempotency_key/, { rows: [] }],
    [/SELECT affiliate_commissions\.id,/, { rows: [
      { id: 11, kept_cents: '1600' },
      { id: 12, kept_cents: '1000' },
    ] }],
    [/INSERT INTO affiliate_payouts/, { rows: [{ id: 9, affiliate_program_id: 3, total_commission_cents: 2600 }] }],
    [/UPDATE affiliate_commissions ac/, { rows: [], rowCount: 2 }],
  ]);
  const { res, next } = await calculate();
  expect(next).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));

  const select = selectionSql();
  expect(select).toBeDefined();
  // Pro-rate expression: kept base = sale minus succeeded refunds, same
  // half-up shape as the batch math (rate_bps + 5000) / 10000.
  expect(select).toMatch(/FROM marketplace_transaction_refunds r/);
  expect(select).toMatch(/r\.status = 'succeeded'/);
  expect(select).toMatch(/GREATEST\(/);
  expect(select).toMatch(/product_sale_amount_cents/);
  expect(select).toMatch(/commission_rate \* 100/);
  expect(select).toMatch(/\+ 5000\s*\) \/ 10000/);
  // Rows with no succeeded refund still contribute stored commission_cents.
  expect(select).toMatch(/ELSE affiliate_commissions\.commission_cents/);
  // Uncomputable rows (refunds exist but rate or sale unknown) stay
  // unclaimed in both queries, never guessed.
  expect(select).toMatch(/marketplace_transaction_refunds r/);
  expect(select).toMatch(/commission_rate IS NULL/);
  expect(select).toMatch(/product_sale_amount_cents IS NULL/);
});

test('calculate excludes zero-kept rows from the claim (G15-A4, D-902)', async () => {
  route([
    [/FROM affiliate_programs WHERE id/, { rows: [{ id: 3, helper_id: 'owner' }] }],
    [/FROM affiliate_payouts WHERE idempotency_key/, { rows: [] }],
    [/SELECT affiliate_commissions\.id,/, { rows: [
      { id: 11, kept_cents: '1500' },
      { id: 12, kept_cents: '0' },
    ] }],
    [/INSERT INTO affiliate_payouts/, { rows: [{ id: 9, affiliate_program_id: 3, total_commission_cents: 1500 }] }],
    [/UPDATE affiliate_commissions ac/, { rows: [], rowCount: 1 }],
  ]);
  const { res, next } = await calculate();
  expect(next).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));

  // Only the kept row is counted and stamped; the zero row is never
  // mentioned in the claim update.
  const insert = mockQuery.mock.calls.find(([s]) => /INSERT INTO affiliate_payouts/.test(String(s)));
  expect(insert[1][3]).toBe(1500);
  expect(insert[1][4]).toBe(1);
  const claimCall = mockQuery.mock.calls.find(([s]) => /UPDATE affiliate_commissions ac/.test(String(s)));
  expect(claimCall[1]).toEqual([9, 11, 1500]);
});

test('calculate throws no_commissions when every kept share is zero (G15-A4, D-902)', async () => {
  route([
    [/FROM affiliate_programs WHERE id/, { rows: [{ id: 3, helper_id: 'owner' }] }],
    [/FROM affiliate_payouts WHERE idempotency_key/, { rows: [] }],
    // Numeric strings, as node-pg returns them: the old `=== 0` guard
    // treated "0" as truthy and inserted a zero payout that processPayout
    // then 422d into a pending-forever stranding.
    [/SELECT affiliate_commissions\.id,/, { rows: [{ id: 11, kept_cents: '0' }] }],
  ]);
  const { res, next } = await calculate();
  expect(res.json).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'no_commissions' }));
  expect(mockQuery.mock.calls.some(([s]) => /INSERT INTO affiliate_payouts/.test(String(s)))).toBe(false);
  expect(mockQuery.mock.calls.some(([s]) => /UPDATE affiliate_commissions ac/.test(String(s)))).toBe(false);
});

// G15-A8 (D-907): the fraud screen gates the claim. A critical flag
// disputes the row and excludes it from the payout; a screen error
// holds the row instead of claiming unscreened money.
const { detectAffiliateeFraud } = require('../services/affiliateAntiFraudService');

test('calculate disputes a critically flagged row and pays only the clean rows (G15-A8, D-907)', async () => {
  detectAffiliateeFraud.mockImplementation(async (orderId) => (
    orderId === 42
      ? { fraud_risk: 'HIGH', flags: [{ flag: 'self_purchase', severity: 'critical' }], should_block: true }
      : { fraud_risk: 'LOW', flags: [], should_block: false }
  ));
  route([
    [/FROM affiliate_programs WHERE id/, { rows: [{ id: 3, helper_id: 'owner' }] }],
    [/FROM affiliate_payouts WHERE idempotency_key/, { rows: [] }],
    [/SELECT affiliate_commissions\.id,/, { rows: [
      { id: 11, order_id: 42, kept_cents: '1500' },
      { id: 12, order_id: 43, kept_cents: '600' },
    ] }],
    [/INSERT INTO affiliate_payouts/, { rows: [{ id: 9, affiliate_program_id: 3, total_commission_cents: 600 }] }],
    [/UPDATE affiliate_commissions ac/, { rows: [], rowCount: 1 }],
  ]);
  const { res, next } = await calculate();
  expect(next).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  const body = res.json.mock.calls[0][0];
  expect(body.fraudScreen).toEqual({
    blocked: [11],
    held: [],
    legacyRebateExcluded: 0,
    counts: { blocked: 1, held: 0, legacyRebateExcluded: 0 },
    appealPath: '/support',
  });
  const insert = mockQuery.mock.calls.find(([s]) => /INSERT INTO affiliate_payouts/.test(String(s)));
  expect(insert[1][3]).toBe(600);
  expect(insert[1][4]).toBe(1);
  const dispute = mockQuery.mock.calls.find(([s]) => /SET status = 'disputed'/.test(String(s)));
  expect(dispute).toBeDefined();
  expect(dispute[1]).toEqual([11]);
  const claimCall = mockQuery.mock.calls.find(([s]) => /UPDATE affiliate_commissions ac/.test(String(s)));
  expect(claimCall[1]).toEqual([9, 12, 600]);
});

test('calculate holds an unscreenable row and throws commissions_held_for_review when it was the only row (G15-A8, AFF-04)', async () => {
  detectAffiliateeFraud.mockResolvedValueOnce(null);
  route([
    [/FROM affiliate_programs WHERE id/, { rows: [{ id: 3, helper_id: 'owner' }] }],
    [/FROM affiliate_payouts WHERE idempotency_key/, { rows: [] }],
    [/SELECT affiliate_commissions\.id,/, { rows: [{ id: 11, order_id: 42, kept_cents: '1500' }] }],
  ]);
  const { res, next } = await calculate();
  expect(res.json).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'commissions_held_for_review' }));
  expect(mockQuery.mock.calls.some(([s]) => /INSERT INTO affiliate_payouts/.test(String(s)))).toBe(false);
  expect(mockQuery.mock.calls.some(([s]) => /SET status = 'disputed'/.test(String(s)))).toBe(false);
});

// G15-A15 (D-916): owner lists share the statements list's page shape
// (parseOwnerListPage: default 50, max 200), and getAffiliateCommissions
// strictly validates limit/skip (400 on non-integer, limit < 1, or
// skip < 0) and clamps limit to 200. The limit/offset travel as query
// params ($3/$4 for links, $2/$3 for commissions), never interpolated.
describe('owner list pagination (G15-A15, D-916)', () => {
  function mockRes() {
    const res = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
  }

  function linkRow() {
    return {
      id: 5,
      affiliate_program_id: '7',
      label: 'Spring campaign',
      code: 'LINKCODE1',
      status: 'active',
      archived_at: null,
      created_at: '2026-11-01T00:00:00.000Z',
      updated_at: '2026-11-01T00:00:00.000Z',
    };
  }

  function routeLinks() {
    route([
      [/FROM affiliate_programs WHERE id/, { rows: [{ id: '7', helper_id: 'owner', status: 'active' }] }],
      [/FROM affiliate_referral_links/, { rows: [linkRow()] }],
      [/SELECT referral_code FROM users/, { rows: [{ referral_code: 'REF123' }] }],
    ]);
  }

  function linksQueryCall() {
    const call = mockQuery.mock.calls.find(([s]) => /FROM affiliate_referral_links/.test(String(s)));
    expect(call).toBeDefined();
    return call;
  }

  test('listReferralLinks with no pagination query uses LIMIT 50', async () => {
    routeLinks();
    const res = mockRes();
    await listReferralLinks(
      { user: { id: 'owner' }, params: { programId: '7' }, query: {} },
      res
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(res.json.mock.calls[0][0].data).toHaveLength(1);
    expect(linksQueryCall()[1]).toEqual(['7', false, 50, 0]);
  });

  test('listReferralLinks with limit=1000000 caps at LIMIT 200', async () => {
    routeLinks();
    const res = mockRes();
    await listReferralLinks(
      { user: { id: 'owner' }, params: { programId: '7' }, query: { limit: '1000000' } },
      res
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(linksQueryCall()[1]).toEqual(['7', false, 200, 0]);
  });

  test('getAffiliateCommissions with limit=abc answers 400 and never queries', async () => {
    const res = mockRes();
    await getAffiliateCommissions(
      { user: { id: 'owner' }, params: { programId: '7' }, query: { limit: 'abc' } },
      res
    );
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      error: 'Validation failed',
      code: 'validation_failed',
      fields: expect.objectContaining({ limit: expect.any(String) }),
    }));
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('getAffiliateCommissions with limit=1000000 caps the query at 200', async () => {
    route([
      [/FROM affiliate_programs WHERE id/, { rows: [{ id: '7', helper_id: 'owner', status: 'active' }] }],
      [/FROM affiliate_commissions/, { rows: [] }],
    ]);
    const res = mockRes();
    await getAffiliateCommissions(
      { user: { id: 'owner' }, params: { programId: '7' }, query: { limit: '1000000' } },
      res
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, data: [] }));
    const call = mockQuery.mock.calls.find(([s]) => /FROM affiliate_commissions/.test(String(s)));
    expect(call).toBeDefined();
    expect(call[1]).toEqual(['7', 200, 0]);
  });
});
