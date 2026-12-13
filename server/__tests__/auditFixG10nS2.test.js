'use strict';

// Audit auto-fix 2026-12-12 g10n-s2: B-1/B-2 approved additional fee
// invoice collectible in its own currency, B-4 per-currency earnings,
// B-5 participant export scoping. Non-DB unit tests over mocked pg.

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../utils/emailTemplate', () => ({
  renderOxSteedEmail: jest.fn().mockReturnValue({ html: '<p>hi</p>', text: 'hi' }),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
}));

const { decideChangeRequest, createChangeRequest } = require('../controllers/consultantChangeController');
const { getEarnings } = require('../controllers/consultantPracticeController');
const { exportEngagementRecord } = require('../controllers/consultantConfidentialityController');
const adminConsulting = require('../controllers/adminConsultingController');

const CLIENT_ID = '11111111-1111-4111-8111-111111111111';
const CONSULTANT_ID = '22222222-2222-4222-8222-222222222222';
const OBSERVER_ID = '33333333-3333-4333-8333-333333333333';
const REQUEST_ID = '44444444-4444-4444-8444-444444444444';

function res() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
    set: jest.fn(),
  };
}

const sessionRow = {
  id: 7, user_id: CLIENT_ID, email: 'client@example.com',
  first_name: 'Cli', last_name: 'Ent', business_name: 'Biz',
  consultant_assigned_id: CONSULTANT_ID, status: 'scheduled',
  description: 'desc', referral_id: null,
};

function feeRequestRow(overrides = {}) {
  return {
    id: REQUEST_ID, session_id: 7, deliverable_id: null,
    requested_by: CONSULTANT_ID, request_type: 'additional_fee',
    status: 'pending', title: null, reason: 'extra work needed here',
    amount_cents: 50000, currency: 'EUR', invoice_id: null,
    session_user_id: CLIENT_ID, session_consultant_id: CONSULTANT_ID,
    deliverable_name: null, ...overrides,
  };
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('B-1/B-2: approving an additional fee', () => {
  function routeApprove({ scheduled }) {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [] };
      if (text.includes('FROM consulting_sessions WHERE id')) return { rows: [sessionRow] };
      if (text.includes('FROM consulting_change_requests cr')) return { rows: [feeRequestRow()] };
      if (text.includes('FROM consulting_sessions_scheduled')) {
        return { rows: scheduled ? [{ id: 99 }] : [] };
      }
      if (text.includes('nextval')) return { rows: [{ n: 42 }] };
      if (text.includes('INSERT INTO consulting_invoices')) {
        return { rows: [{ id: 555, status: scheduled ? 'sent' : 'draft', currency: 'EUR' }] };
      }
      if (text.includes('UPDATE consulting_change_requests')) {
        return { rows: [feeRequestRow({ status: 'approved', invoice_id: 555 })] };
      }
      if (text.includes('SELECT email FROM users')) return { rows: [{ email: 'consultant@example.com' }] };
      return { rows: [] };
    });
  }

  test('creates a sent invoice linked to the scheduled row in the fee currency', async () => {
    routeApprove({ scheduled: true });
    const r = res();
    await decideChangeRequest('approved')(
      { params: { sessionId: '7', requestId: REQUEST_ID }, body: {}, user: { id: CLIENT_ID } }, r,
    );
    expect(r.status).toHaveBeenCalledWith(200);
    const insert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO consulting_invoices'));
    expect(insert).toBeDefined();
    expect(String(insert[0])).toContain('session_scheduled_id');
    expect(String(insert[0])).toContain('currency');
    expect(insert[1]).toContain('sent');
    expect(insert[1]).toContain('EUR');
    expect(insert[1]).toContain(99);
    expect(insert[1]).toContain(50000);
    const body = r.json.mock.calls[0][0];
    expect(body.changeRequest.invoiceStatus).toBe('sent');
    expect(body.changeRequest.currency).toBe('EUR');
  });

  test('with no scheduled row the invoice stays an honest draft, never sent unlinked', async () => {
    routeApprove({ scheduled: false });
    const r = res();
    await decideChangeRequest('approved')(
      { params: { sessionId: '7', requestId: REQUEST_ID }, body: {}, user: { id: CLIENT_ID } }, r,
    );
    expect(r.status).toHaveBeenCalledWith(200);
    const insert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO consulting_invoices'));
    expect(insert[1]).toContain('draft');
    expect(insert[1]).toContain('EUR');
    expect(insert[1]).not.toContain('sent');
    const body = r.json.mock.calls[0][0];
    expect(body.changeRequest.invoiceStatus).toBe('draft');
  });

  test('rejects a fee in a non-chargeable currency at create time', async () => {
    const r = res();
    await createChangeRequest(
      {
        params: { sessionId: '7' },
        body: { request_type: 'additional_fee', reason: 'extra work needed here', amount_cents: 1000, currency: 'XXX' },
        user: { id: CONSULTANT_ID },
      }, r,
    );
    expect(r.status).toHaveBeenCalledWith(400);
    expect(r.json.mock.calls[0][0].code).toBe('invalid_currency');
  });
});

describe('B-1: admin send/link for a draft fee invoice', () => {
  test('links the scheduled row, restores the agreed currency, and sends', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [] };
      if (text.includes('FROM consulting_invoices') && text.includes('FOR UPDATE')) {
        return { rows: [{ id: 555, status: 'draft', currency: 'USD', amount_cents: 50000, session_scheduled_id: null }] };
      }
      if (text.includes('consulting_change_requests')) {
        return { rows: [{ session_id: 7, currency: 'EUR', scheduled_id: 99 }] };
      }
      if (text.includes('UPDATE consulting_invoices')) {
        return { rows: [{ id: 555, status: 'sent', currency: 'EUR', session_scheduled_id: 99 }] };
      }
      return { rows: [] };
    });
    const r = res();
    await adminConsulting.sendDraftInvoice(
      { params: { invoiceId: '555' }, body: {}, user: { id: 'admin-1' } }, r,
    );
    expect(r.json).toHaveBeenCalledWith(expect.objectContaining({
      status: 'sent', currency: 'EUR', session_scheduled_id: 99,
    }));
    const update = mockQuery.mock.calls.find(([sql]) => String(sql).includes('UPDATE consulting_invoices'));
    expect(update[1]).toEqual(expect.arrayContaining([99, 'EUR']));
  });

  test('refuses to send a fee invoice with no scheduled row to link', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [] };
      if (text.includes('FROM consulting_invoices') && text.includes('FOR UPDATE')) {
        return { rows: [{ id: 555, status: 'draft', currency: 'EUR', amount_cents: 50000, session_scheduled_id: null }] };
      }
      if (text.includes('consulting_change_requests')) {
        return { rows: [{ session_id: 7, currency: 'EUR', scheduled_id: null }] };
      }
      return { rows: [] };
    });
    const r = res();
    await adminConsulting.sendDraftInvoice(
      { params: { invoiceId: '555' }, body: {}, user: { id: 'admin-1' } }, r,
    );
    expect(r.status).toHaveBeenCalledWith(409);
    expect(r.json.mock.calls[0][0].code).toBe('invoice_session_not_scheduled');
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes("status = 'sent'"))).toBe(false);
  });
});

describe('B-4: earnings are per currency, never cross-summed', () => {
  test('mixed currencies return byCurrency totals and monthly rows, null headline sums', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('consultant_contractor_profiles')) return { rows: [{ default_oxsteed_cut_bps: 2000 }] };
      if (text.includes('GROUP BY cp.currency')) {
        expect(text).toContain('refunded');
        return {
          rows: [
            { currency: 'EUR', completed_payments: 1, gross_cents: '50000', consultant_share_cents: '40000', oxsteed_share_cents: '10000', refunded_count: 1, refunded_cents: '7000' },
            { currency: 'JPY', completed_payments: 2, gross_cents: '90000', consultant_share_cents: '72000', oxsteed_share_cents: '18000', refunded_count: 0, refunded_cents: '0' },
          ],
        };
      }
      if (text.includes('GROUP BY cp.status')) return { rows: [{ status: 'completed', count: 3 }] };
      if (text.includes("DATE_TRUNC('month'")) {
        expect(text).toContain('cp.currency');
        return {
          rows: [
            { month: '2026-12', currency: 'EUR', payments: 1, gross_cents: '50000', consultant_share_cents: '40000', oxsteed_share_cents: '10000' },
            { month: '2026-12', currency: 'JPY', payments: 2, gross_cents: '90000', consultant_share_cents: '72000', oxsteed_share_cents: '18000' },
          ],
        };
      }
      return { rows: [] };
    });
    const r = res();
    await getEarnings({ user: { id: CONSULTANT_ID } }, r);
    const body = r.json.mock.calls[0][0];
    expect(body.totals.completedPayments).toBe(3);
    expect(body.totals.currency).toBeNull();
    expect(body.totals.grossCents).toBeNull();
    expect(body.totals.consultantShareCents).toBeNull();
    expect(body.totals.refundedCents).toBeNull();
    expect(body.totals.byCurrency).toEqual([
      expect.objectContaining({ currency: 'EUR', grossCents: 50000, refundedCents: 7000, refundedCount: 1 }),
      expect.objectContaining({ currency: 'JPY', grossCents: 90000, refundedCents: 0 }),
    ]);
    expect(body.monthly).toHaveLength(2);
    expect(body.monthly.map((m) => m.currency).sort()).toEqual(['EUR', 'JPY']);
  });
});

describe('B-5: participant export is scoped', () => {
  function routeExport() {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM consulting_sessions WHERE id')) return { rows: [sessionRow] };
      if (text.includes('consulting_session_participants') && text.includes('user_id = $2')) {
        return { rows: [{ id: 1, session_id: 7, user_id: OBSERVER_ID, role: 'observer', removed_at: null }] };
      }
      if (text.includes('FROM consulting_deliverables')) return { rows: [] };
      if (text.includes('FROM consulting_session_participants p')) {
        return {
          rows: [{
            id: 1, session_id: 7, user_id: OBSERVER_ID, first_name: 'Obs', last_name: 'Erver',
            email: 'observer@example.com', role: 'observer', note: 'internal note',
            added_by: CLIENT_ID, added_at: '2026-12-01', removed_at: null, removed_by: null,
          }],
        };
      }
      if (text.includes('consulting_confidentiality_acknowledgments')) return { rows: [] };
      if (text.includes('consulting_session_feedback')) {
        return { rows: [{ id: 1, user_id: CLIENT_ID, session_quality_rating: 5, feedback_text: 'great', deliverable_id: null, created_at: '2026-12-02' }] };
      }
      if (text.includes('FROM consulting_change_requests')) {
        return { rows: [{ ...feeRequestRow({ status: 'approved' }), reason: 'fee reason', decision_reason: null }] };
      }
      if (text.includes('consulting_engagement_events')) return { rows: [] };
      return { rows: [] };
    });
  }

  test('observer export strips emails, notes, feedback and fee amounts', async () => {
    routeExport();
    const r = res();
    await exportEngagementRecord(
      { params: { sessionId: '7' }, user: { id: OBSERVER_ID } }, r,
    );
    const body = r.json.mock.calls[0][0];
    expect(body.session.clientEmail).toBeNull();
    expect(body.participants[0].email).toBeNull();
    expect(body.participants[0].note).toBeNull();
    expect(body.feedback).toEqual([]);
    expect(body.changeRequests[0].amountCents).toBeNull();
    expect(body.changeRequests[0].currency).toBeNull();
    expect(body.invoices).toBeNull();
    expect(JSON.stringify(body)).not.toContain('observer@example.com');
    expect(JSON.stringify(body)).not.toContain('client@example.com');
  });

  test('client party export keeps the full record', async () => {
    routeExport();
    const r = res();
    await exportEngagementRecord(
      { params: { sessionId: '7' }, user: { id: CLIENT_ID } }, r,
    );
    const body = r.json.mock.calls[0][0];
    expect(body.session.clientEmail).toBe('client@example.com');
    expect(body.participants[0].email).toBe('observer@example.com');
    expect(body.feedback).toHaveLength(1);
    expect(body.changeRequests[0].amountCents).toBe(50000);
  });
});
