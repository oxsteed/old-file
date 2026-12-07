'use strict';

// consulting_purchases has no package_name column; the invoice CSV must take
// the package name from consulting_packages.

const { mockQuery, resetMocks } = require('./setup');
const { downloadInvoice, updatePackage } = require('../controllers/adminConsultingController');

function res() {
  const r = { statusCode: 200, headers: {} };
  r.status = jest.fn((c) => { r.statusCode = c; return r; });
  r.json = jest.fn((b) => { r.body = b; return r; });
  r.set = jest.fn((h) => { Object.assign(r.headers, h); return r; });
  r.send = jest.fn((b) => { r.body = b; return r; });
  return r;
}

beforeEach(() => resetMocks());

test('invoice CSV reads the package name from consulting_packages', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'i1', invoice_number: 'INV-1', amount_cents: 5000, status: 'paid',
    package_name: 'Growth Plan', email: 'a@b.co', first_name: 'Ada', last_name: 'L',
    created_at: new Date('2026-12-01T00:00:00Z'), issued_date: null, due_date: null, notes: null,
  }] });
  const r = res();
  await downloadInvoice({ params: { invoiceId: 'i1' } }, r);
  const sql = mockQuery.mock.calls[0][0];
  expect(sql).toMatch(/JOIN consulting_packages pkg ON pkg\.id = cp\.package_id/);
  expect(sql).not.toMatch(/cp\.package_name/);
  expect(r.statusCode).toBe(200);
  expect(r.body).toContain('Growth Plan');
});

test('renaming a package updates both name columns', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{ id: 3, name: 'New' }] });
  const r = res();
  await updatePackage({ params: { id: '3' }, body: { name: 'New' }, user: { id: 'a1' } }, r);
  const sql = mockQuery.mock.calls[0][0];
  expect(sql).toMatch(/name = \$1, package_name = \$1/);
});
