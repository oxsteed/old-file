'use strict';

// G10-1 manual settlement leg (D-1449, Emile's call 2026-12-07): session
// completion creates a real payable record, but nothing moves
// automatically. Settlement is a two-approver mark-paid mirroring G10-7
// (two distinct admins, reference required, UPDATE predicate requires
// both approvers). Fail closed: no completed payment, no payable; no
// payable, no mark-paid.

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../utils/email', () => ({
  sendEmail: jest.fn().mockResolvedValue({}),
}));
jest.mock('../utils/emailTemplate', () => ({
  renderOxSteedEmail: jest.fn().mockReturnValue({ html: '<p>hi</p>', text: 'hi' }),
}));

const { logAdminAction } = require('../services/auditService');
const { sendNotification } = require('../services/notificationService');
const {
  createPayoutForCompletedSession,
  getSettlementTotals,
  formatPayoutAmount,
} = require('../services/consultantSessionPayoutService');
const {
  approveSessionPayoutMarkPaid,
  markSessionPayoutPaid,
  listSessionPayouts,
} = require('../controllers/adminConsultingController');

const ADMIN_A = '11111111-1111-4111-8111-111111111111';
const ADMIN_B = '22222222-2222-4222-8222-222222222222';
const CONSULTANT_ID = '33333333-3333-4333-8333-333333333333';
const PAYOUT_ID = '44444444-4444-4444-8444-444444444444';

function res() {
  const r = { statusCode: 200 };
  r.status = jest.fn((c) => { r.statusCode = c; return r; });
  r.json = jest.fn((b) => { r.body = b; return r; });
  return r;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

// Route the payable-creation queries. paymentRows: completed payments for
// the session; profile: the consultant's cut profile (null = no profile).
function routeCreatePayout({ paymentRows, profile }) {
  mockQuery.mockImplementation(async (sql, params) => {
    const t = String(sql);
    if (t === 'BEGIN' || t === 'COMMIT' || t === 'ROLLBACK') return { rows: [] };
    if (t.includes('FROM consulting_payments cp')) {
      return { rows: paymentRows };
    }
    if (t.includes('FROM consultant_contractor_profiles')) {
      return { rows: profile ? [profile] : [] };
    }
    if (t.includes("SELECT value FROM platform_settings WHERE key = 'consultant_oxsteed_cut_floor_bps'")) {
      return { rows: [] };
    }
    if (t.includes('INSERT INTO consulting_session_payouts')) {
      // Echo the bound values: the cut/share assertions check the
      // service's computation, not a canned row.
      return { rows: [{ id: PAYOUT_ID, session_id: params[0], consulting_payment_id: params[1], consultant_user_id: params[2], gross_cents: params[3], oxsteed_cut_bps: params[4], consultant_share_cents: params[5], currency_code: params[6], status: 'pending', settlement_type: 'manual', mark_paid_first_approver: null, mark_paid_second_approver: null, created_by: params[7], created_at: new Date(), updated_at: new Date() }] };
    }
    return { rows: [] };
  });
}

describe('createPayoutForCompletedSession (D-1449)', () => {
  test('creates the payable at the floored cut: gross 50000, cut 20%, share 40000', async () => {
    routeCreatePayout({
      paymentRows: [{ id: 7, amount_cents: 50000, currency_code: 'USD' }],
      profile: { default_oxsteed_cut_bps: 2000, cut_below_floor_approved_bps: null },
    });
    const payout = await createPayoutForCompletedSession({ query: mockQuery }, {
      session: { id: 55, consultant_assigned_id: CONSULTANT_ID },
      adminUserId: ADMIN_A,
    });
    expect(payout).toMatchObject({
      session_id: 55,
      consultant_user_id: CONSULTANT_ID,
      gross_cents: 50000,
      oxsteed_cut_bps: 2000,
      consultant_share_cents: 40000,
      currency_code: 'USD',
      status: 'pending',
      settlement_type: 'manual',
      approvals: 0,
    });
    expect(mockQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('credit_transaction_id'),
      expect.anything(),
    );
  });

  test('no consultant assigned creates no payable', async () => {
    routeCreatePayout({ paymentRows: [{ id: 7, amount_cents: 50000, currency_code: 'USD' }], profile: null });
    const payout = await createPayoutForCompletedSession({ query: mockQuery }, {
      session: { id: 55, consultant_assigned_id: null },
      adminUserId: ADMIN_A,
    });
    expect(payout).toBeNull();
    expect(mockQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO consulting_session_payouts'),
      expect.anything(),
    );
  });

  test('a consultant set only on the scheduled row is still paid', async () => {
    routeCreatePayout({
      paymentRows: [{ id: 7, amount_cents: 50000, currency_code: 'USD' }],
      profile: { default_oxsteed_cut_bps: 2000, cut_below_floor_approved_bps: null },
    });
    const base = mockQuery.getMockImplementation();
    mockQuery.mockImplementation(async (sql, params) => {
      if (String(sql).includes('FROM consulting_sessions_scheduled')) {
        return { rows: [{ consultant_assigned_id: CONSULTANT_ID }] };
      }
      return base(sql, params);
    });
    const payout = await createPayoutForCompletedSession({ query: mockQuery }, {
      session: { id: 55, consultant_assigned_id: null },
      adminUserId: ADMIN_A,
    });
    expect(payout).toMatchObject({ consultant_user_id: CONSULTANT_ID, consultant_share_cents: 40000 });
  });

  test('payments in more than one currency create no payable (never summed across currencies)', async () => {
    routeCreatePayout({
      paymentRows: [
        { id: 8, amount_cents: 20000, currency_code: 'EUR' },
        { id: 7, amount_cents: 50000, currency_code: 'USD' },
      ],
      profile: null,
    });
    const payout = await createPayoutForCompletedSession({ query: mockQuery }, {
      session: { id: 55, consultant_assigned_id: CONSULTANT_ID },
      adminUserId: ADMIN_A,
    });
    expect(payout).toBeNull();
    expect(mockQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO consulting_session_payouts'),
      expect.anything(),
    );
  });

  test('the paid notice formats the amount in the payout currency', () => {
    expect(formatPayoutAmount(40000, 'USD')).toBe('$400.00');
    expect(formatPayoutAmount(40000, 'EUR')).toBe('€400.00');
    // Zero-decimal currency: 40000 minor units are 40,000 yen, not 400.
    expect(formatPayoutAmount(40000, 'JPY')).toBe('¥40,000');
    // Locale-aware: French formatting for a French-speaking consultant.
    expect(formatPayoutAmount(40000, 'EUR', 'fr')).toMatch(/^400,00\s€$/);
  });

  test('no completed payment creates no payable', async () => {
    routeCreatePayout({ paymentRows: [], profile: null });
    const payout = await createPayoutForCompletedSession({ query: mockQuery }, {
      session: { id: 55, consultant_assigned_id: CONSULTANT_ID },
      adminUserId: ADMIN_A,
    });
    expect(payout).toBeNull();
    expect(mockQuery).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO consulting_session_payouts'),
      expect.anything(),
    );
  });

  test('a below-floor stored cut pays the floor unless admin-approved', async () => {
    routeCreatePayout({
      paymentRows: [{ id: 7, amount_cents: 10000, currency_code: 'USD' }],
      profile: { default_oxsteed_cut_bps: 0, cut_below_floor_approved_bps: null },
    });
    const payout = await createPayoutForCompletedSession({ query: mockQuery }, {
      session: { id: 55, consultant_assigned_id: CONSULTANT_ID },
      adminUserId: ADMIN_A,
    });
    // Floor defaults to 1000 bps (10%); a stored 0 cut pays the floor.
    expect(payout.oxsteed_cut_bps).toBe(1000);
    expect(payout.consultant_share_cents).toBe(9000);
  });

  test('missing admin user id throws: the payable always records its creator', async () => {
    routeCreatePayout({ paymentRows: [{ id: 7, amount_cents: 50000, currency_code: 'USD' }], profile: null });
    await expect(createPayoutForCompletedSession({ query: mockQuery }, {
      session: { id: 55, consultant_assigned_id: CONSULTANT_ID },
      adminUserId: null,
    })).rejects.toThrow(/requires the completing admin user id/);
  });
});

// Route the approve / mark-paid transaction queries. The controller uses
// db.connect(); the pg mock's client.query is the same mockQuery.
function routeMarkPaid({ payoutRow }) {
  mockQuery.mockImplementation(async (sql) => {
    const t = String(sql);
    if (t === 'BEGIN' || t === 'COMMIT' || t === 'ROLLBACK') return { rows: [] };
    if (t.includes('FROM consulting_session_payouts WHERE id = $1 FOR UPDATE')) {
      return { rows: payoutRow ? [payoutRow] : [] };
    }
    if (t.includes('UPDATE consulting_session_payouts SET mark_paid_first_approver')) {
      return { rows: [] };
    }
    if (t.includes('UPDATE consulting_session_payouts SET mark_paid_second_approver')) {
      return { rows: [] };
    }
    if (t.includes('UPDATE consulting_session_payouts') && t.includes("SET status = 'paid'")) {
      if (!payoutRow || !payoutRow.mark_paid_first_approver || !payoutRow.mark_paid_second_approver
        || payoutRow.mark_paid_first_approver === payoutRow.mark_paid_second_approver
        || payoutRow.status !== 'pending') {
        return { rows: [] };
      }
      return { rows: [{ ...payoutRow, status: 'paid', paid_method: 'bank_transfer', paid_reference: 'REF-1', paid_by: ADMIN_B, paid_at: new Date() }] };
    }
    if (t.includes('SELECT * FROM consulting_session_payouts WHERE id = $1')) {
      return { rows: payoutRow ? [payoutRow] : [] };
    }
    // D-2066 payability recheck: the session is completed and the
    // linked payment (when one is set) is still completed.
    if (t.includes('FROM consulting_sessions WHERE id = $1')) {
      return { rows: [{ id: 55, status: 'completed', status_before_archive: null }] };
    }
    if (t.includes('FROM consulting_payments WHERE id = $1')) {
      return { rows: [{ id: 7, status: 'completed' }] };
    }
    return { rows: [] };
  });
}

const pendingPayout = {
  id: PAYOUT_ID, session_id: 55, consultant_user_id: CONSULTANT_ID,
  gross_cents: 50000, oxsteed_cut_bps: 2000, consultant_share_cents: 40000,
  currency_code: 'USD', status: 'pending', settlement_type: 'manual',
  mark_paid_first_approver: null, mark_paid_second_approver: null,
  created_by: ADMIN_A, created_at: new Date(), updated_at: new Date(),
};

describe('approveSessionPayoutMarkPaid (D-1449, G10-7 discipline)', () => {
  test('first approval records one approver and audits', async () => {
    routeMarkPaid({ payoutRow: pendingPayout });
    const r = res();
    await approveSessionPayoutMarkPaid({ params: { payoutId: PAYOUT_ID }, user: { id: ADMIN_A } }, r);
    expect(r.statusCode).toBe(200);
    expect(r.body).toMatchObject({ payoutId: PAYOUT_ID, approvals: 1 });
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      adminId: ADMIN_A,
      action: 'consulting_session_payout_mark_paid_approved',
      targetType: 'consulting_session_payout',
      targetId: PAYOUT_ID,
    }));
  });

  test('the same admin cannot be the second approver', async () => {
    routeMarkPaid({ payoutRow: { ...pendingPayout, mark_paid_first_approver: ADMIN_A } });
    const r = res();
    await approveSessionPayoutMarkPaid({ params: { payoutId: PAYOUT_ID }, user: { id: ADMIN_A } }, r);
    expect(r.statusCode).toBe(409);
    expect(r.body).toMatchObject({ code: 'second_approver_required', approvals: 1 });
  });

  test('a different second admin completes the approval', async () => {
    routeMarkPaid({ payoutRow: { ...pendingPayout, mark_paid_first_approver: ADMIN_A } });
    const r = res();
    await approveSessionPayoutMarkPaid({ params: { payoutId: PAYOUT_ID }, user: { id: ADMIN_B } }, r);
    expect(r.statusCode).toBe(200);
    expect(r.body).toMatchObject({ payoutId: PAYOUT_ID, approvals: 2 });
  });

  test('404s on an unknown payout', async () => {
    routeMarkPaid({ payoutRow: null });
    const r = res();
    await approveSessionPayoutMarkPaid({ params: { payoutId: PAYOUT_ID }, user: { id: ADMIN_A } }, r);
    expect(r.statusCode).toBe(404);
  });
});

describe('markSessionPayoutPaid (D-1449)', () => {
  test('refuses without two distinct approvals', async () => {
    routeMarkPaid({ payoutRow: { ...pendingPayout, mark_paid_first_approver: ADMIN_A } });
    const r = res();
    await markSessionPayoutPaid(
      { params: { payoutId: PAYOUT_ID }, body: { method: 'bank_transfer', reference: 'REF-1' }, user: { id: ADMIN_B } },
      r,
    );
    expect(r.statusCode).toBe(409);
    expect(r.body).toMatchObject({ code: 'mark_paid_not_approved', approvals: 1 });
  });

  test('refuses without a reference', async () => {
    const r = res();
    await markSessionPayoutPaid(
      { params: { payoutId: PAYOUT_ID }, body: { method: 'bank_transfer', reference: '  ' }, user: { id: ADMIN_B } },
      r,
    );
    expect(r.statusCode).toBe(400);
    expect(r.body).toMatchObject({ code: 'reference_required' });
  });

  test('refuses an invalid method', async () => {
    const r = res();
    await markSessionPayoutPaid(
      { params: { payoutId: PAYOUT_ID }, body: { method: 'venmo', reference: 'REF-1' }, user: { id: ADMIN_B } },
      r,
    );
    expect(r.statusCode).toBe(400);
    expect(r.body).toMatchObject({ code: 'invalid_method' });
  });

  test('marks paid with two approvals, audits, and notifies the consultant', async () => {
    routeMarkPaid({ payoutRow: { ...pendingPayout, mark_paid_first_approver: ADMIN_A, mark_paid_second_approver: ADMIN_B } });
    const r = res();
    await markSessionPayoutPaid(
      { params: { payoutId: PAYOUT_ID }, body: { method: 'bank_transfer', reference: 'REF-1' }, user: { id: ADMIN_B } },
      r,
    );
    expect(r.statusCode).toBe(200);
    expect(r.body).toMatchObject({ id: PAYOUT_ID, status: 'paid' });
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'consulting_session_payout_marked_paid',
      targetType: 'consulting_session_payout',
      targetId: PAYOUT_ID,
    }));
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: CONSULTANT_ID,
      type: 'consultant_session_payout_paid',
    }));
  });
});

describe('listSessionPayouts / getSettlementTotals', () => {
  test('list returns the formatted rows', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const t = String(sql);
      if (t.includes('FROM consulting_session_payouts p')) {
        return { rows: [{ ...pendingPayout, consultant_first_name: 'Carmen', consultant_last_name: 'Reyes', consultant_email: 'carmen@example.invalid', client_first_name: 'Dana', client_last_name: 'Lee', client_email: 'dana@example.invalid', session_service_tier: 'initial' }] };
      }
      return { rows: [] };
    });
    const r = res();
    await listSessionPayouts({ query: {} }, r);
    expect(r.statusCode).toBe(200);
    expect(r.body).toHaveLength(1);
    expect(r.body[0]).toMatchObject({ id: PAYOUT_ID, consultant_name: 'Carmen Reyes', status: 'pending' });
  });

  test('settlement totals split settled from computed-but-unsettled', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const t = String(sql);
      if (t.includes('FROM consulting_session_payouts')) {
        return { rows: [{ currency_code: 'USD', settled_count: 1, settled_cents: '40000', pending_count: 2, pending_cents: '90000' }] };
      }
      return { rows: [] };
    });
    const totals = await getSettlementTotals({});
    expect(totals).toEqual({
      settled_count: 1, settled_cents: 40000, pending_count: 2, pending_cents: 90000, currency: 'USD',
      by_currency: [{ currency: 'USD', settled_count: 1, settled_cents: 40000, pending_count: 2, pending_cents: 90000 }],
    });
  });

  test('settlement totals are never summed across currencies (D-1450)', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('FROM consulting_session_payouts')) {
        return { rows: [
          { currency_code: 'EUR', settled_count: 1, settled_cents: '9000', pending_count: 0, pending_cents: '0' },
          { currency_code: 'USD', settled_count: 1, settled_cents: '40000', pending_count: 1, pending_cents: '5000' },
        ] };
      }
      return { rows: [] };
    });
    const totals = await getSettlementTotals({});
    expect(totals.currency).toBeNull();
    expect(totals.settled_cents).toBeNull();
    expect(totals.pending_cents).toBeNull();
    expect(totals.settled_count).toBe(2);
    expect(totals.by_currency.map((r) => [r.currency, r.settled_cents])).toEqual([['EUR', 9000], ['USD', 40000]]);
  });
});
