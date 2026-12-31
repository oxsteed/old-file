'use strict';

jest.mock('../utils/businessOwnership', () => ({
  canAccessBusinessTeam: jest.fn().mockResolvedValue({ id: 5 }),
  canWriteBusinessFinance: jest.fn(),
  canEditProfile: jest.fn(),
  canReadBusinessFinance: jest.fn(),
  canManageBusinessFinance: jest.fn(),
  FINANCE_READ_CODES: [],
  FINANCE_WRITE_CODE: 'invoices.create',
}));
jest.mock('../services/businessAuditLog', () => ({ logBusinessAction: jest.fn().mockResolvedValue(undefined) }));

const fs = require('fs');
const path = require('path');
const { mockQuery, resetMocks } = require('./setup');
const businessOwnership = require('../utils/businessOwnership');
const { logBusinessAction } = require('../services/businessAuditLog');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const makeRes = () => {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (body) => { res.body = body; return res; };
  res.set = () => res;
  return res;
};

const fixtureKek='73'.repeat(32);
const fixtureRing=JSON.stringify(require('../utils/encryptionKeyring').generateExplicitKeyring({newKekHex:fixtureKek,version:'crmroutepins'}));
beforeEach(() => {
  process.env.OXSTEED_KEK=fixtureKek;process.env.OXSTEED_DEK_KEYRING=fixtureRing;
  resetMocks();
  jest.clearAllMocks();
});

describe('BT-3: the client book is scoped by customers.view_all', () => {
  const { listBusinessClients } = require('../controllers/businessClientsController');

  test('a view_assigned member only sees their own and assigned clients', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: 0 }] });
    await listBusinessClients({
      params: { id: '5' }, query: {}, user: { id: 'employee-1' },
      permissions: new Set(['customers.view_assigned']),
    }, makeRes());
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('ba.staff_id');
    expect(sql).toContain('bc.created_by');
    expect(params).toContain('employee-1');
  });

  test('a view_all member sees the whole book', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: 0 }] });
    await listBusinessClients({
      params: { id: '5' }, query: {}, user: { id: 'manager-1' },
      permissions: new Set(['customers.view_all', 'customers.view_assigned']),
    }, makeRes());
    expect(mockQuery.mock.calls[0][0]).not.toContain('ba.staff_id');
  });
});

describe('BO-8: sent and cancelled invoices are retained', () => {
  const { deleteInvoice } = require('../controllers/businessInvoiceController');
  const req = (overrides = {}) => ({ params: { id: '5', invoiceId: 'inv-1' }, user: { id: 'owner-1' }, headers: {}, ...overrides });

  test('a cancelled invoice cannot be deleted', async () => {
    businessOwnership.canWriteBusinessFinance.mockResolvedValue({ id: 5, owner_id: 'owner-1' });
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'inv-1', status: 'cancelled', sent_at: null }] });
    const res = makeRes();
    await deleteInvoice(req(), res);
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('invoice_retained');
    expect(mockQuery.mock.calls.some(([sql]) => /DELETE FROM business_invoices/.test(sql))).toBe(false);
  });

  test('an unsent draft is deleted and the removal is audited with a snapshot', async () => {
    businessOwnership.canWriteBusinessFinance.mockResolvedValue({ id: 5, owner_id: 'owner-1' });
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'inv-1', status: 'draft', sent_at: null, invoice_number: 'INV-9', total: '10.00', client_email: 'c@example.test' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'inv-1' }] });
    const res = makeRes();
    await deleteInvoice(req(), res);
    expect(res.body).toEqual({ ok: true });
    expect(logBusinessAction).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      action: 'business.invoice.deleted',
      before_state: expect.objectContaining({ invoice_number: 'INV-9' }),
    }));
  });
});

describe('route-level pins', () => {
  test('BO-3: every non-GET business integration route rejects impersonated sessions', () => {
    const src = read('routes/businessIntegrations.js');
    const blocks = src.split(/\nrouter\./).slice(1);
    const writes = blocks.filter((block) => /^(post|patch|delete|put)\(/.test(block));
    expect(writes.length).toBeGreaterThanOrEqual(6);
    for (const block of writes) expect(block).toContain('rejectImpersonated');
  });

  test('BT-5: role and override edits reject impersonation and need team.assign_roles', () => {
    const src = read('routes/businessTeam.js');
    for (const route of ['/memberships/:membershipId/role', '/memberships/:membershipId/overrides']) {
      const start = src.indexOf(route);
      const block = src.slice(start, src.indexOf(');', start));
      expect(block).toContain('rejectImpersonated');
      expect(block).toContain("requirePermission('team.assign_roles')");
    }
  });

  test('BO-7: invoice resend carries per-sender and per-invoice limits and admits finance members', () => {
    const src = read('routes/invoices.js');
    expect(src).toMatch(/resend-email', authenticate, generalLimiter, invoiceResendPerSenderLimiter, invoiceResendPerInvoiceLimiter/);
    expect(src).toContain('canWriteBusinessFinance(req.user.id, full.business_id)');
  });

  test('BO-1/BO-2: business mark-paid routes require proof submission and maker-checker pay', () => {
    const src = read('routes/businesses.js');
    expect(src).toContain('/invoices/:invoiceId/pay/proof');
    expect(src).toContain('submitBusinessInvoicePaymentProof');
    const ctrl = read('controllers/businessInvoiceController.js');
    const review = read('utils/businessInvoicePaymentReview.js');
    expect(review).toContain('invoice_payment_proof_required');
    expect(ctrl).toContain('canonicalProofReference(req.body?.paymentProofReference');
    expect(ctrl).toContain('requireBoundProof(existing, balance, amount)');
    expect(ctrl).toContain('await appendProofUse(client, existing, balance, amount, confirmerId)');
    expect(ctrl).toContain('invoice_mark_paid_second_approver_required');
  });

  test('BO-12: the admin status endpoint cannot set paid or move a draft to a paid-like state', () => {
    const src = read('routes/invoices.js');
    const status = src.slice(src.indexOf("router.patch('/:id/status'"));
    expect(status).toContain("status === 'paid'");
    expect(status).toContain("before.status === 'draft'");
  });

  test('RC-15: every admin Credit mutation route rejects impersonated sessions', () => {
    const src = read('routes/admin.js');
    const lines = src.split('\n').filter((line) => /^router\.(post|put|patch|delete)\('[^']*(oxsteed-credit|restaurant-credit)/.test(line));
    expect(lines.length).toBeGreaterThan(20);
    const missing = lines.filter((line) => !line.includes('rejectImpersonated'));
    expect(missing).toEqual([]);
  });

  test('C-13: the recent-bids feed requires a signed-in user', () => {
    expect(read('routes/bids.js')).toMatch(/router\.get\('\/recent', authenticate,/);
    expect(read('controllers/bidController.js')).not.toMatch(/hp\.is_verified/);
  });

  test('H-9: helper-only work routes carry the helper capability gate', () => {
    const src = read('routes/helperWork.js');
    for (const route of ["'/discovery'", "'/capacity'", "'/work-board'", "'/work-templates'", "'/reviews'", "'/quality-summary'"]) {
      expect(src).toContain(`${route},requireHelperCapability`);
    }
  });

  test('LB-3: token quote view joins issuing business name and logo', () => {
    const src = read('controllers/businessQuotesController.js');
    expect(src).toContain('b.business_name');
    expect(src).toContain('business_logo_url');
    const page = fs.readFileSync(path.join(__dirname, '../../client/src/pages/SharedBusinessQuotePage.jsx'), 'utf8');
    expect(page).toContain('business_name');
  });
});
