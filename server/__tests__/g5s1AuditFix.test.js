'use strict';
// G5 audit-fix slice S1 (2026-12-14): BO-B4, G5R-B1, G5R-A1, G5R-B2.
// Mock/unit only; no shared DB.
const { mockQuery, resetMocks } = require('./setup');

const expenses = require('../controllers/businessExpensesController');

const OWNER = '00000000-0000-4000-8000-000000000101';
const MANAGER = '00000000-0000-4000-8000-000000000102';

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}

beforeEach(() => { resetMocks(); jest.clearAllMocks(); });

describe('BO-B4 expense edit/delete re-runs approval threshold', () => {
  function route({ existing, threshold = 10000 }) {
    const calls = [];
    mockQuery.mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      if (/business_operating_policies/.test(sql)) return { rows: [{ expense_approval_cents: threshold }] };
      if (/SELECT \* FROM business_expenses/.test(sql)) return { rows: existing ? [existing] : [] };
      if (/UPDATE business_expenses/.test(sql)) return { rows: [{ ...existing, amount_cents: params[2] }], rowCount: 1 };
      if (/DELETE FROM business_expenses/.test(sql)) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
    return calls;
  }
  const base = {
    id: 7, business_id: 3, category: 'materials', description: 'nails',
    amount_cents: 500, expense_date: '2026-12-01', approval_status: 'approved',
    approved_by: OWNER, created_by: MANAGER,
  };
  const editReq = (over = {}) => ({
    params: { businessId: '3', expenseId: '7' },
    body: { category: 'materials', description: 'nails', amount_cents: 50000, expense_date: '2026-12-01' },
    user: { id: MANAGER }, businessRole: 'manager', permissions: new Set(),
    ...over,
  });

  test('editing a small approved expense above threshold flips it to pending, stamps cleared', async () => {
    const calls = route({ existing: base });
    const res = mockRes(); const next = jest.fn();
    await expenses.updateExpense(editReq(), res, next);
    expect(next).not.toHaveBeenCalled();
    const upd = calls.find((c) => /UPDATE business_expenses/.test(c.sql));
    expect(upd.sql).toMatch(/approval_status/);
    expect(upd.params).toContain('pending');
    // Approval stamps cleared: approved_by assigned NULL or a null param.
    expect(/approved_by\s*=\s*NULL/.test(upd.sql) || upd.params.includes(null)).toBe(true);
    expect(upd.params).not.toContain(OWNER);
  });

  test('approver editing above threshold re-earns approval stamped to the editor', async () => {
    const calls = route({ existing: base });
    const res = mockRes(); const next = jest.fn();
    await expenses.updateExpense(
      editReq({ user: { id: OWNER }, businessRole: 'owner' }), res, next);
    expect(next).not.toHaveBeenCalled();
    const upd = calls.find((c) => /UPDATE business_expenses/.test(c.sql));
    expect(upd.params).toContain('approved');
    expect(upd.params).toContain(OWNER);
  });

  test('editing down below threshold is approved with stale stamps cleared', async () => {
    const calls = route({ existing: { ...base, amount_cents: 50000 } });
    const res = mockRes(); const next = jest.fn();
    await expenses.updateExpense(
      editReq({ body: { category: 'materials', description: 'nails', amount_cents: 500, expense_date: '2026-12-01' } }),
      res, next);
    expect(next).not.toHaveBeenCalled();
    const upd = calls.find((c) => /UPDATE business_expenses/.test(c.sql));
    expect(upd.params).toContain('approved');
    expect(upd.params).not.toContain(OWNER);
  });

  test('non-approver cannot delete an approved expense', async () => {
    const calls = route({ existing: base });
    const res = mockRes(); const next = jest.fn();
    await expenses.deleteExpense(
      { params: { businessId: '3', expenseId: '7' }, user: { id: MANAGER }, businessRole: 'manager', permissions: new Set() },
      res, next);
    expect(res.statusCode).toBe(403);
    expect(calls.some((c) => /DELETE FROM business_expenses/.test(c.sql))).toBe(false);
  });

  test('approver deleting an approved expense succeeds and writes an audit row', async () => {
    const calls = route({ existing: base });
    const res = mockRes(); const next = jest.fn();
    await expenses.deleteExpense(
      { params: { businessId: '3', expenseId: '7' }, user: { id: OWNER }, businessRole: 'owner', permissions: new Set() },
      res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.body).toMatchObject({ success: true });
    expect(calls.some((c) => /DELETE FROM business_expenses/.test(c.sql))).toBe(true);
    const audit = calls.find((c) => /INSERT INTO business_audit_log/.test(c.sql));
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit.params)).toMatch(/expense/);
  });

  test('member can still delete a pending expense', async () => {
    const calls = route({ existing: { ...base, approval_status: 'pending', approved_by: null } });
    const res = mockRes(); const next = jest.fn();
    await expenses.deleteExpense(
      { params: { businessId: '3', expenseId: '7' }, user: { id: MANAGER }, businessRole: 'manager', permissions: new Set() },
      res, next);
    expect(res.body).toMatchObject({ success: true });
    expect(calls.some((c) => /DELETE FROM business_expenses/.test(c.sql))).toBe(true);
  });
});

const quotes = require('../controllers/businessQuotesController');

describe('G5R-B1 quote approval binds content, sent content locked', () => {
  const items = [{ description: 'Labor', quantity: 1, unit_price_cents: 50000 }];
  const base = {
    id: 11, business_id: 3, client_name: 'Ana', client_email: 'a@x.io', title: 'Job',
    line_items: items, tax_rate: 0, total_cents: 50000, subtotal_cents: 50000,
    valid_until: null, standard_terms: '', status: 'draft',
    approved_by: OWNER, approved_at: new Date(), approved_total_cents: 50000,
    created_by: MANAGER,
  };
  function route(existing) {
    const calls = [];
    mockQuery.mockImplementation(async (sql, params) => {
      calls.push({ sql, params });
      if (/SELECT \* FROM business_quotes/.test(sql)) return { rows: [existing] };
      if (/business_operating_policies/.test(sql)) return { rows: [{ quote_approval_cents: 10000 }] };
      if (/UPDATE business_quotes/.test(sql)) return { rows: [{ ...existing }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    });
    return calls;
  }
  const req = (body) => ({
    params: { businessId: '3', quoteId: '11' }, body,
    user: { id: MANAGER }, businessRole: 'manager', permissions: new Set(),
  });

  test('same-total line-item swap on an approved draft clears approval stamps', async () => {
    const calls = route(base);
    const res = mockRes(); const next = jest.fn();
    await quotes.updateQuote(req({
      line_items: [{ description: 'Materials instead', quantity: 1, unit_price_cents: 50000 }],
    }), res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(200);
    const upd = calls.find((c) => /UPDATE business_quotes/.test(c.sql));
    expect(upd.sql).toMatch(/approved_by\s*=\s*NULL/);
    expect(upd.sql).toMatch(/approved_total_cents\s*=\s*NULL/);
  });

  test('client/title change on an approved draft also clears approval', async () => {
    const calls = route(base);
    const res = mockRes(); const next = jest.fn();
    await quotes.updateQuote(req({ client_name: 'Someone Else' }), res, next);
    const upd = calls.find((c) => /UPDATE business_quotes/.test(c.sql));
    expect(upd.sql).toMatch(/approved_by\s*=\s*NULL/);
  });

  test('no-op echo update on an approved draft keeps approval', async () => {
    const calls = route(base);
    const res = mockRes(); const next = jest.fn();
    await quotes.updateQuote(req({ client_name: 'Ana', title: 'Job', line_items: items, tax_rate: 0 }), res, next);
    expect(res.statusCode).toBe(200);
    const upd = calls.find((c) => /UPDATE business_quotes/.test(c.sql));
    expect(upd.sql).not.toMatch(/approved_by\s*=\s*NULL/);
  });

  test('content edit on a sent quote is refused 409, nothing written', async () => {
    const calls = route({ ...base, status: 'sent' });
    const res = mockRes(); const next = jest.fn();
    await quotes.updateQuote(req({
      line_items: [{ description: 'Cheaper scope', quantity: 1, unit_price_cents: 100 }],
    }), res, next);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('quote_content_locked');
    expect(calls.some((c) => /UPDATE business_quotes/.test(c.sql))).toBe(false);
  });

  test('same-total swap on a sent quote is refused too', async () => {
    const calls = route({ ...base, status: 'sent' });
    const res = mockRes(); const next = jest.fn();
    await quotes.updateQuote(req({
      line_items: [{ description: 'Other work', quantity: 1, unit_price_cents: 50000 }],
    }), res, next);
    expect(res.statusCode).toBe(409);
    expect(calls.some((c) => /UPDATE business_quotes/.test(c.sql))).toBe(false);
  });
});
