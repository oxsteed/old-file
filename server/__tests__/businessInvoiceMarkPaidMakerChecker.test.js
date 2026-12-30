'use strict';
jest.mock('../utils/businessInvoicePaymentReview', () => ({
  ...jest.requireActual('../utils/businessInvoicePaymentReview'),
  assertUnusedProof: jest.fn().mockResolvedValue(undefined),
  appendProofUse: jest.fn().mockResolvedValue('00000000-0000-4000-8000-000000000001'),
}));

jest.mock('../utils/businessOwnership', () => ({
  canWriteBusinessFinance: jest.fn(),
}));
jest.mock('../services/businessAuditLog', () => ({ logBusinessAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../utils/transaction', () => ({
  withTransaction: jest.fn(async (mockPool, fn) => fn(mockPool)),
}));

const businessOwnership = require('../utils/businessOwnership');
const { markInvoicePaid, submitBusinessInvoicePaymentProof } = require('../controllers/businessInvoiceController');
const pool = require('../db');

const makeRes = () => {
  const res = { statusCode: 200, body: null };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
};

describe('BO-1/BO-2 business invoice mark-paid maker-checker', () => {
  const access = { id: 9, owner_id: 'owner-1' };
  const reqBase = { params: { id: '9', invoiceId: '101' }, user: { id: 'maker-1' }, headers: {}, body: { expectedPaymentVersion: '101.123', amount: '100' } };

  beforeEach(() => {
    jest.clearAllMocks();
    businessOwnership.canWriteBusinessFinance.mockResolvedValue(access);
  });

  test('mark paid without proof is rejected', async () => {
    jest.spyOn(pool, 'query').mockImplementation(async (sql) => {
      if (/FOR UPDATE/.test(sql)) {
        return { rows: [{ id: 101, payment_review_version: '101.123', total: '100.00', amount_paid: '0', status: 'sent', payment_proof_reference: null, payment_proof_submitted_by: null, mark_paid_confirmed_by: null }] };
      }
      return { rows: [] };
    });
    const res = makeRes();
    await markInvoicePaid(reqBase, res);
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('invoice_mark_paid_second_approver_required');
  });

  test('maker cannot confirm their own proof', async () => {
    jest.spyOn(pool, 'query').mockImplementation(async (sql) => {
      if (/FOR UPDATE/.test(sql)) {
        return { rows: [{ id: 101, business_id: 9, payment_review_version: '101.123', total: '100.00', amount_paid: '0', status: 'sent', payment_proof_reference: 'WIRE-1', payment_proof_submitted_by: 'maker-1', mark_paid_confirmed_by: null }] };
      }
      if (/UPDATE business_invoices SET/.test(sql) && /payment_proof_reference/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
    const res = makeRes();
    await markInvoicePaid({ ...reqBase, body: { ...reqBase.body, paymentProofReference: 'WIRE-1' } }, res);
    expect(res.statusCode).toBe(403);
    expect(res.body.code).toBe('invoice_mark_paid_second_approver_required');
  });

  test('submit proof stores reference', async () => {
    pool.query = jest.fn(async sql => /FOR UPDATE/.test(sql)
      ? { rows: [{ id: 101,business_id:9,payment_review_version:'101.123',status:'sent',total:'100.00',amount_paid:'0.00',currency_code:'USD' }] }
      : { rows: [{ id: 101, payment_proof_reference: 'CHK-9', status: 'sent' }] });
    const res = makeRes();
    await submitBusinessInvoicePaymentProof({ ...reqBase, body: { ...reqBase.body, paymentProofReference: 'CHK-9' } }, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.pendingApproval).toBe(true);
  });
});