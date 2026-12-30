'use strict';
jest.mock('../utils/businessInvoicePaymentReview', () => ({
  ...jest.requireActual('../utils/businessInvoicePaymentReview'),
  assertUnusedProof: jest.fn().mockResolvedValue(undefined),
  appendProofUse: jest.fn().mockResolvedValue('00000000-0000-4000-8000-000000000001'),
}));

const { mockQuery, resetMocks } = require('./setup');
const ctrl = require('../controllers/businessInvoiceController');
const mobile = require('../controllers/mobileController');
const { processBusinessInvoiceOverdue } = require('../services/businessInvoiceOverdueWorker');
const {
  resolvePaymentDelta,
  isInvoicePayer,
  validateInvoiceEdit,
  validateInvoiceUpdate,
} = require('../utils/businessInvoiceHelpers');

function mockResponse() {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}

function mockNext() {
  return jest.fn();
}

beforeEach(() => resetMocks());

describe('business invoice flow fixes', () => {
  test('invoice delivery excludes soft-deleted internal recipients', () => {
    const fs = require('fs');
    const src = fs.readFileSync(require.resolve('../controllers/businessInvoiceController'), 'utf8');
    expect(src).toMatch(/SELECT id FROM users WHERE email = \$1 AND is_active = TRUE AND deleted_at IS NULL/);
    expect((src.match(/await invoiceRecipient\(client,inv\.client_email\)/g) || []).length).toBe(2);
    expect(src).toContain('FROM users WHERE ${lookup.where} AND is_active=TRUE LIMIT 2');
    const strict=require('../security/userContactRead').createUserContactReader({encrypted:true}).emailLookup('fixture@example.test');
    expect(strict.where).toContain('email_blind_index = $1');
    expect(strict.where).toContain('deleted_at IS NULL');
    expect(strict.where).not.toMatch(/\bemail\b/);
  });

  test('resolvePaymentDelta accumulates partial payments', () => {
    expect(resolvePaymentDelta('10', 100, 0)).toEqual({ value: 10 });
    expect(resolvePaymentDelta('15', 100, 10)).toEqual({ value: 15 });
    expect(resolvePaymentDelta(undefined, 100, 90)).toEqual({ value: 10 });
    expect(resolvePaymentDelta(undefined, 100, 100).error).toMatch(/fully paid/);
    expect(resolvePaymentDelta('60', 100, 100)).toEqual({ value: -40, targetPaid: 60 });
    expect(resolvePaymentDelta('60', 100, 70)).toEqual({ value: -10, targetPaid: 60 });
    expect(resolvePaymentDelta('100', 100, 60)).toEqual({ value: 40 });
  });

  test('isInvoicePayer rejects issuer and accepts client email match', () => {
    const invoice = { user_id: 'issuer', client_email: 'client@example.com' };
    expect(isInvoicePayer(invoice, { id: 'issuer', email: 'client@example.com' })).toBe(false);
    expect(isInvoicePayer(invoice, { id: 'payer', email: 'client@example.com' })).toBe(true);
  });

  test.each(['draft', 'sent', 'overdue', 'partial'])('ordinary %s edits accept only unchanged status', status => {
    const existing = { status };
    expect(validateInvoiceEdit(existing, { notes: 'Metadata' })).toBeNull();
    expect(validateInvoiceEdit(existing, { status, notes: 'Metadata' })).toBeNull();
    for (const target of ['draft', 'sent', 'overdue', 'partial', 'paid', 'cancelled', [status], false]) {
      if (target !== status) expect(validateInvoiceEdit(existing, { status: target })).toBeTruthy();
    }
  });

  test('prior send evidence locks draft money, and dedicated admin transitions remain separate', () => {
    const existing = { status: 'draft', sent_at: '2026-12-28T00:00:00Z' };
    for (const field of ['line_items', 'invoice_tax_rate', 'subtotal', 'tax_amount', 'total']) {
      expect(validateInvoiceEdit(existing, { [field]: 0 })).toBeTruthy();
    }
    expect(validateInvoiceEdit(existing, { status: 'draft', notes: 'Retained' })).toBeNull();
    expect(validateInvoiceUpdate({ status: 'sent' }, { status: 'cancelled' })).toBeNull();
    expect(validateInvoiceUpdate({ status: 'draft' }, { status: 'sent' })).toBeNull();
    for (const status of ['paid', 'cancelled']) {
      expect(validateInvoiceEdit({ status }, { status, notes: 'Edited' })).toBeTruthy();
    }
  });

  test('validateInvoiceUpdate blocks line item edits after sent', () => {
    const err = validateInvoiceUpdate({ status: 'sent' }, { line_items: [{ description: 'x' }] });
    expect(err).toMatch(/cannot be changed/);
  });

  test('createInvoice returns 400 without leaving an open transaction', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 8, effective_role: 'owner', owner_id: '00000000-0000-4000-8000-000000000008' }],
    });

    const req = {
      user: { id: '00000000-0000-4000-8000-000000000008' },
      params: { id: '8' },
      body: { client_name: 'Client', line_items: [], status: 'paid' },
    };
    const res = mockResponse();

    await ctrl.createInvoice(req, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('BEGIN'))).toBe(false);
  });

  test('getPublicInvoice hides draft invoices', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ id: 1, status: 'draft', public_token: 'tok', business_id: 1 }],
    });

    const req = { params: { token: 'tok' } };
    const res = mockResponse();
    await ctrl.getPublicInvoice(req, res);
    expect(res.status).toHaveBeenCalledWith(404);
  });

  test('markInvoicePaid accumulates amount_paid', async () => {
    const ownerId = '00000000-0000-4000-8000-000000000008';
    mockQuery
      .mockResolvedValueOnce({
        rows: [{ id: 8, effective_role: 'owner', owner_id: ownerId }],
      })
      .mockResolvedValueOnce({
        rows: [{
          id: 99,
          business_id: 8,
          total: '100.00',
          amount_paid: '25.00',
          status: 'partial',
          currency_code: 'USD',
          payment_review_version: '99.123',
          payment_proof_binding_id: '00000000-0000-4000-8000-000000000001',
          payment_proof_submitted_at: '2026-12-29T00:00:00Z',
          payment_proof_amount_minor: '1500', payment_proof_total_minor: '10000',
          payment_proof_previous_paid_minor: '2500', payment_proof_currency_code: 'USD',
          payment_proof_currency_minor_units: 2,
          payment_proof_reference: 'CHK-1',
          payment_proof_submitted_by: '00000000-0000-4000-8000-000000000001',
          mark_paid_confirmed_by: null,
        }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: 99, amount_paid: '40.00', status: 'partial' }],
      });

    const req = {
      user: { id: ownerId },
      params: { id: '8', invoiceId: '99' },
      body: { expectedPaymentVersion: '99.123', amount: '15', paymentProofReference: 'CHK-1' },
    };
    const res = mockResponse();
    await ctrl.markInvoicePaid(req, res);

    const updateCall = mockQuery.mock.calls.find(([sql]) => sql.includes('UPDATE business_invoices SET'));
    expect(updateCall[1][0]).toBe('40.00');
  });

  test('createInvoicePaymentIntent is gated until Connect is enabled', async () => {
    const prev = process.env.BUSINESS_INVOICE_STRIPE_CONNECT_ENABLED;
    delete process.env.BUSINESS_INVOICE_STRIPE_CONNECT_ENABLED;
    process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test';

    const req = { params: { invoiceId: '1' }, user: { id: 'u1', email: 'a@b.com' } };
    const res = { json: jest.fn() };
    const next = mockNext();

    await mobile.createInvoicePaymentIntent(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      code: 'invoice_online_payment_unavailable',
      statusCode: 503,
    }));

    if (prev !== undefined) process.env.BUSINESS_INVOICE_STRIPE_CONNECT_ENABLED = prev;
  });

  test('processBusinessInvoiceOverdue delegates to payment reminder worker', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ locked: true }] })
      .mockResolvedValueOnce({ rowCount: 0 })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    await expect(processBusinessInvoiceOverdue()).resolves.toEqual({ locked: true, updated: 0, reminded: 0 });
  });
});
