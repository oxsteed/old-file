'use strict';
jest.mock('../utils/businessInvoicePaymentReview', () => ({
  ...jest.requireActual('../utils/businessInvoicePaymentReview'),
  assertUnusedProof: jest.fn().mockResolvedValue(undefined),
  appendProofUse: jest.fn().mockResolvedValue('00000000-0000-4000-8000-000000000001'),
}));

const { mockQuery, resetMocks } = require('./setup');
const ctrl = require('../controllers/businessInvoiceController');

function mockResponse() {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}

beforeEach(() => resetMocks());

describe('business invoice currency contract', () => {
  test('creates business invoices using the business currency code', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 8, effective_role: 'owner', owner_id: '00000000-0000-4000-8000-000000000008' }] })
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [{ invoice_seq: 12 }] })
      .mockResolvedValueOnce({ rows: [{ currency_code: 'GHS' }] })
      .mockResolvedValueOnce({
        rows: [{
          id: 99,
          business_id: 8,
          invoice_number: 'INV-2026-0012',
          client_name: 'Bon Pate Client',
          status: 'draft',
          subtotal: 25,
          total: 25,
          amount_paid: 0,
          currency_code: 'GHS',
        }],
      })
      .mockResolvedValueOnce({ rows: [] }); // COMMIT

    const req = {
      user: { id: '00000000-0000-4000-8000-000000000008' },
      params: { id: '8' },
      body: {
        client_name: 'Bon Pate Client',
        line_items: [{ description: 'Service', quantity: '1', unit_price: '25' }],
      },
    };
    const res = mockResponse();

    await ctrl.createInvoice(req, res);

    const insertCall = mockQuery.mock.calls.find(([sql]) => sql.includes('INSERT INTO business_invoices'));
    expect(insertCall).toBeTruthy();
    expect(insertCall[1][12]).toBe('GHS');
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({
      invoice: expect.objectContaining({ currency_code: 'GHS', publicTokenOnFile: true }),
      publicToken: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(res.json.mock.calls[0][0].invoice).not.toHaveProperty('public_token');
  });

  test('marks an invoice paid with explicitly typed PostgreSQL parameters', async () => {
    const confirmerId = '00000000-0000-4000-8000-000000000008';
    const proofSubmitterId = '00000000-0000-4000-8000-000000000099';
    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          id: 8,
          effective_role: 'owner', owner_id: confirmerId,
        }],
      }) // canWriteBusinessFinance / resolveBusinessAccess
      .mockResolvedValueOnce({
        rows: [{
          id: 99,
          business_id: 8,
          user_id: confirmerId,
          total: '25.00',
          amount_paid: '0.00',
          status: 'sent',
          paid_at: null,
          currency_code: 'GHS',
          payment_review_version: '99.123',
          payment_proof_binding_id: '00000000-0000-4000-8000-000000000001',
          payment_proof_submitted_at: '2026-12-29T00:00:00Z',
          payment_proof_amount_minor: '2500', payment_proof_total_minor: '2500',
          payment_proof_previous_paid_minor: '0', payment_proof_currency_code: 'GHS',
          payment_proof_currency_minor_units: 2,
          payment_proof_reference: 'WIRE-25',
          payment_proof_submitted_by: proofSubmitterId,
          mark_paid_confirmed_by: null,
        }],
      }) // SELECT ... FOR UPDATE
      .mockResolvedValueOnce({
        rows: [{
          id: 99,
          business_id: 8,
          amount_paid: '25.00',
          status: 'paid',
        }],
      }) // settlement UPDATE
      .mockResolvedValue({ rows: [] }); // audit, COMMIT, notify

    const req = {
      user: { id: confirmerId },
      params: { id: '8', invoiceId: '99' },
      body: { expectedPaymentVersion: '99.123', amount: '25' },
    };
    const res = mockResponse();

    await ctrl.markInvoicePaid(req, res);

    const updateCall = mockQuery.mock.calls.find(([sql]) =>
      typeof sql === 'string' && sql.includes('UPDATE business_invoices SET') && sql.includes('amount_paid'));
    expect(updateCall).toBeTruthy();
    expect(updateCall[0]).toMatch(/amount_paid\s*=\s*\$1::numeric\(12,2\)/);
    expect(updateCall[0]).toMatch(/status\s*=\s*\$2::varchar\(20\)/);
    expect(updateCall[0]).toMatch(/CASE WHEN \$2::varchar\(20\) = 'paid'/);
    expect(updateCall[0]).toMatch(/id\s*=\s*\$3::bigint/);
    expect(updateCall[0]).toMatch(/business_id\s*=\s*\$4::integer/);
    expect(updateCall[0]).toMatch(/mark_paid_confirmed_by\s*=\s*\$5/);
    expect(updateCall[1]).toEqual(['25.00', 'paid', '99', 8, confirmerId]);
    expect(res.json).toHaveBeenCalledWith({
      invoice: expect.objectContaining({ id: 99, status: 'paid' }),
    });
  });
});
