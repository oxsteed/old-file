'use strict';
// Fix12 slice C LOWs. Quality and long-term stability over speed;
// money fails closed.
//
// Pinned here: capture replay never creates a bonus top-up beside
// a cancelled/no-show job (both entry points, live control still
// tops up); refund-share rounding floors like the executor;
// the gift-card generic-refund guard and the second same-kind
// POS tender capture guards refuse with clear 409s; refund
// breakdown fields ride the queued dual-approval response and
// the refund notification data without relabeling cash as total.
// Allocated agent/kitchen/customer refunds are proven against
// the real schema in creditWiringFix12C.db.test.js.
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/bonusTenderService', () => ({
  ...jest.requireActual('../services/bonusTenderService'),
  stripeTopUp: jest.fn(),
}));
jest.mock('../services/jobBonusNet', () => ({
  bindNetJobBonus: jest.fn(async (client, { capMinor }) => ({ boundMinor: capMinor })),
  markerTrue: jest.fn((value) => value === true || value === 'true'),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));

const {
  captureAuthorizedPayment,
  captureAuthorizedPaymentWithClient,
} = require('../services/paymentCaptureService');
const { stripeTopUp } = require('../services/bonusTenderService');
const {
  computeFoodOrderPayable,
  assertNoUnrefundedGiftCardTender,
  assertPosWalletTenderCaptureAllowed,
  assertPosCreditTenderCaptureAllowed,
} = require('../services/restaurantPosPaymentLedgerService');
const { sanitizeApproval, sendMoneyMovementGateResult } = require('../utils/dualApprovalHttp');
const { notifyRefundIssued } = require('../services/refundNotification');
const { sendNotification } = require('../services/notificationService');
const { notifyMarketplaceRefundSucceeded } = require('../services/marketplaceRefundService');

const JOB_ID = '00000000-0000-4000-8000-000000000777';
const CLIENT_ID = '00000000-0000-4000-8000-000000000123';

function capturedPayment() {
  return {
    id: 7,
    job_id: JOB_ID,
    payer_id: CLIENT_ID,
    status: 'captured',
    amount: 92,
    currency: 'usd',
    charge_model: 'direct',
    stripe_account_id: 'acct_test',
    destination_account_id: null,
    stripe_payment_intent_id: 'pi_fix12c',
    stripe_charge_id: 'ch_fix12c',
    stripe_transfer_id: null,
    payment_hold_status: 'released',
    refunded_amount: 0,
    capture_amount_cents: null,
    pending_increase_cents: 0,
    metadata: { bonus_paid_minor: 800 },
  };
}

function captureQueryRouter(jobStatus, seen) {
  return async (sql, params) => {
    const text = String(sql);
    seen.push({ text, params });
    if (text.includes('SELECT id, job_id FROM payments')) {
      return { rows: [{ id: 7, job_id: JOB_ID }], rowCount: 1 };
    }
    if (text.includes('FROM jobs') && text.includes('status::text')) {
      return { rows: [{ status: jobStatus }], rowCount: 1 };
    }
    if (text.includes('SELECT * FROM payments WHERE id = $1 FOR UPDATE')) {
      return { rows: [capturedPayment()], rowCount: 1 };
    }
    if (text.includes('SELECT id, client_id, bonus_paid_minor FROM jobs')) {
      return { rows: [{ id: JOB_ID, client_id: CLIENT_ID, bonus_paid_minor: 800 }], rowCount: 1 };
    }
    if (text.includes('bonusTopupAttemptAt')) {
      return { rows: [{ attempt_at: '2026-12-16T00:00:00.000Z' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  };
}

describe('capture replay top-up beside cancelled/no-show (fix12 C item 1)', () => {
  beforeEach(() => {
    resetMocks();
    stripeTopUp.mockReset();
    stripeTopUp.mockResolvedValue({ id: 'tr_fix12c' });
  });

  test.each(['cancelled', 'no_show'])(
    'standalone capture replay on a %s job skips the top-up, stamps ops, still succeeds',
    async (jobStatus) => {
      const seen = [];
      mockQuery.mockImplementation(captureQueryRouter(jobStatus, seen));
      const result = await captureAuthorizedPayment({ paymentId: 7, jobId: JOB_ID, amount: 92 });
      expect(result).toMatchObject({ success: true, replay: true, chargeId: 'ch_fix12c' });
      expect(stripeTopUp).not.toHaveBeenCalled();
      const stamp = seen.find((q) => q.text.includes('bonusTopupSkippedReason'));
      expect(stamp).toBeTruthy();
      expect(stamp.params[1]).toBe(jobStatus === 'no_show' ? 'job_no_show' : 'job_cancelled');
    });

  test.each(['cancelled', 'no_show'])(
    'with-client capture replay on a %s job skips the top-up and still succeeds',
    async (jobStatus) => {
      const seen = [];
      const client = { query: captureQueryRouter(jobStatus, seen) };
      const result = await captureAuthorizedPaymentWithClient(client, { id: 7 });
      expect(result).toMatchObject({ paymentId: 7, replay: true, chargeId: 'ch_fix12c' });
      expect(stripeTopUp).not.toHaveBeenCalled();
      expect(seen.some((q) => q.text.includes('bonusTopupSkippedReason'))).toBe(true);
    });

  test('live job control: both entry points still finish the missing top-up', async () => {
    const seen = [];
    mockQuery.mockImplementation(captureQueryRouter('completed', seen));
    const standalone = await captureAuthorizedPayment({ paymentId: 7, jobId: JOB_ID, amount: 92 });
    expect(standalone.success).toBe(true);
    expect(stripeTopUp).toHaveBeenCalledTimes(1);
    expect(stripeTopUp.mock.calls[0][0]).toMatchObject({
      amountMinor: 800,
      idempotencyKey: `bonus-topup:job:${JOB_ID}:payment:7`,
    });
    expect(seen.some((q) => q.text.includes('bonusTopupTransferId'))).toBe(true);
    expect(seen.some((q) => q.text.includes('bonusTopupSkippedReason'))).toBe(false);

    stripeTopUp.mockClear();
    const clientSeen = [];
    const client = { query: captureQueryRouter('in_progress', clientSeen) };
    const withClient = await captureAuthorizedPaymentWithClient(client, { id: 7 });
    expect(withClient.replay).toBe(true);
    expect(stripeTopUp).toHaveBeenCalledTimes(1);
  });
});

describe('refund-share rounding floors (fix12 C item 3)', () => {
  test('.5+ fraction: nonPosSettledCashCents uses the executor floor', () => {
    // Total 10000, bonus 3333, cash due 6667. Gross refunded
    // 5000 has cash share 3333.5: round returned 3334 cash
    // refunded (nonPos settled 3333), the executor floor returns
    // 3333 (nonPos settled 3334).
    const payable = computeFoodOrderPayable({
      order: {
        total_cents: 10000,
        bonus_paid_minor: 3333,
        payment_status: 'partially_refunded',
        metadata: {
          restaurantPaymentMode: 'oxsteed_credit',
          refunded_cents: 5000,
        },
      },
      posTotals: {},
    });
    expect(payable.nonPosSettledCashCents).toBe(3334);
    const { cashPortionOfGrossRefund } = jest.requireActual('../services/bonusTenderService');
    expect(cashPortionOfGrossRefund({
      totalMinor: 10000, bonusMinor: 3333, refundGrossMinor: 5000,
    })).toBe(3333);
  });

  test('gross POS refund rows convert at the floor, settled gross stays exact', () => {
    const payable = computeFoodOrderPayable({
      order: {
        total_cents: 10000,
        bonus_paid_minor: 3333,
        payment_status: 'paid',
        metadata: { restaurantPaymentMode: 'restaurant_credit' },
      },
      posTotals: {
        settledCents: 10000,
        grossWalletSettledCents: 10000,
        refundedCents: 5000,
        grossRefundCents: 5000,
        cashRefundCents: 0,
      },
    });
    expect(payable.posSettledCashCents).toBe(6667);
    expect(payable.posRefundedCashCents).toBe(3333);
    expect(payable.posCashNetCents).toBe(3334);
  });
});

describe('gift-card generic refund guard (fix12 C item 4)', () => {
  const giftRow = (over = {}) => ({
    id: 11, amount_cents: 5000, refunded_amount_cents: 0,
    gift_card_id: '21', gift_card_ledger_id: '31', gift_refunded_cents: 0,
    ...over,
  });
  const clientWith = (rows) => ({ query: jest.fn().mockResolvedValue({ rows }) });

  test('unrefunded gift tender refuses 409 and routes to the gift-card endpoint', async () => {
    await expect(assertNoUnrefundedGiftCardTender(
      clientWith([giftRow()]), { restaurantId: 3, orderId: 44 }))
      .rejects.toMatchObject({
        statusCode: 409,
        code: 'gift_card_payment_requires_gift_card_refund',
      });
  });

  test('cash-only order (no gift tender rows) passes', async () => {
    await expect(assertNoUnrefundedGiftCardTender(
      clientWith([]), { restaurantId: 3, orderId: 44 })).resolves.toEqual([]);
  });

  test('mixed tender refuses while the gift leg is unrefunded, passes after gift refund', async () => {
    // Mixed cash + gift: the guard query returns the gift leg.
    await expect(assertNoUnrefundedGiftCardTender(
      clientWith([giftRow({ amount_cents: 3000 })]), { restaurantId: 3, orderId: 44 }))
      .rejects.toMatchObject({ code: 'gift_card_payment_requires_gift_card_refund' });
    // Gift leg restored through the gift-card endpoint (ledger
    // refund linked by originalLedgerId, no POS row): the cash
    // leg may exit through the generic refund.
    await expect(assertNoUnrefundedGiftCardTender(
      clientWith([giftRow({ amount_cents: 3000, gift_refunded_cents: 3000 })]),
      { restaurantId: 3, orderId: 44 })).resolves.toEqual([]);
  });
});

describe('second same-kind POS tender capture guards (fix12 C item 6)', () => {
  const clientWith = (rows) => ({ query: jest.fn().mockResolvedValue({ rows }) });

  test('second same-customer wallet tender fails closed 409', async () => {
    await expect(assertPosWalletTenderCaptureAllowed(
      clientWith([{ id: 5 }]),
      { restaurantId: 3, orderId: 44, customerId: CLIENT_ID }))
      .rejects.toMatchObject({
        statusCode: 409, code: 'pos_wallet_second_tender_unsupported',
      });
    await expect(assertPosWalletTenderCaptureAllowed(
      clientWith([]),
      { restaurantId: 3, orderId: 44, customerId: CLIENT_ID })).resolves.toBeUndefined();
  });

  test('second Credit tender fails closed 409 before capture collision', async () => {
    await expect(assertPosCreditTenderCaptureAllowed(
      clientWith([{ id: 'txn-1' }]), { orderId: 44 }))
      .rejects.toMatchObject({
        statusCode: 409, code: 'pos_credit_second_tender_unsupported',
      });
    await expect(assertPosCreditTenderCaptureAllowed(
      clientWith([]), { orderId: 44 })).resolves.toBeUndefined();
  });
});

describe('refund breakdown fields (fix12 C item 5)', () => {
  beforeEach(() => {
    sendNotification.mockClear();
  });

  test('queued dual-approval response carries cash/bonus/total breakdown', () => {
    const approval = {
      id: 9,
      movement_type: 'marketplace_refund',
      reference_key: 'order:44',
      amount_cents: 8000,
      currency_code: 'USD',
      status: 'pending',
      requested_by: CLIENT_ID,
      payload: {
        orderId: 44, cashAmountCents: 6000, bonusShareMinor: 2000,
        totalApprovalCents: 8000,
      },
    };
    expect(sanitizeApproval(approval)).toMatchObject({
      amountCents: 8000,
      cashAmountCents: 6000,
      bonusShareMinor: 2000,
      totalApprovalCents: 8000,
    });
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    };
    sendMoneyMovementGateResult(res, { approval, replay: false });
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json.mock.calls[0][0].approval).toMatchObject({
      cashAmountCents: 6000, bonusShareMinor: 2000, totalApprovalCents: 8000,
    });
    // Payloads without a breakdown gain no invented fields.
    const plain = sanitizeApproval({ ...approval, payload: { orderId: 44 } });
    expect(plain.cashAmountCents).toBeUndefined();
    expect(plain.bonusShareMinor).toBeUndefined();
  });

  test('notifyRefundIssued passes breakdown through, cash stays cash', async () => {
    await notifyRefundIssued({
      userId: CLIENT_ID,
      idempotencyKey: 'fix12c-breakdown',
      amountCents: 6000,
      currency: 'USD',
      surface: 'marketplace_order',
      referenceId: 44,
      cashAmountCents: 6000,
      bonusShareMinor: 2000,
      totalApprovalCents: 8000,
    });
    const data = sendNotification.mock.calls[0][0].data;
    expect(data.amount_cents).toBe(6000);
    expect(data.cashAmountCents).toBe(6000);
    expect(data.bonusShareMinor).toBe(2000);
    expect(data.totalApprovalCents).toBe(8000);
  });

  test('marketplace refund notification carries the breakdown', async () => {
    await notifyMarketplaceRefundSucceeded({
      refund: {
        id: 12, status: 'succeeded', amount_cents: 6000,
        provider_refund_id: 're_fix12c',
      },
      order: { id: 44, customer_id: CLIENT_ID },
      transaction: { currency: 'USD' },
      replay: false,
    }, { cashAmountCents: 6000, bonusShareMinor: 2000, totalApprovalCents: 8000 });
    // Fire-and-forget inside the helper; let it land.
    await new Promise((resolve) => setImmediate(resolve));
    const data = sendNotification.mock.calls[0][0].data;
    expect(data.amount_cents).toBe(6000);
    expect(data.cashAmountCents).toBe(6000);
    expect(data.bonusShareMinor).toBe(2000);
    expect(data.totalApprovalCents).toBe(8000);
  });
});
