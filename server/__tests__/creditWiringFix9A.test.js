'use strict';
// Fix9 slice A (POS phantom): the online restaurant-credit POS row
// records the GROSS order total while the wallet debit carried only
// the cash remainder (total minus bonus tender). Payable math treated
// that gross row as cash, so a blank/full POS refund credited the
// wallet the gross total and the bonus restore then returned the
// bonus share a second time: phantom money created from the bonus
// share. The mirror leg (a POS wallet tender row is cash, and its
// refund row is cash) was treated as gross, under-restoring bonus.
// Money fails closed: refund availability is cash-basis, comp tender
// is coverage but never refundable cash, and wallet rows carry an
// explicit amountBasis so gross and cash rows cannot be confused.
const { mockQuery, resetMocks } = require('./setup');

const {
  computeFoodOrderPayable,
  loadFoodOrderPayable,
  assertPosCollectable,
} = require('../services/restaurantPosPaymentLedgerService');
const { foodEarnInputs } = require('../services/foodCashbackService');

const USER = '00000000-0000-4000-8000-000000000123';

function order(over = {}) {
  return {
    id: 44,
    restaurant_id: 3,
    customer_id: USER,
    status: 'received',
    payment_status: 'paid',
    pos_ticket_state: 'closed',
    total_cents: 10000,
    subtotal_cents: 10000,
    discount_cents: 0,
    bonus_paid_minor: 2000,
    currency_code: 'USD',
    metadata: { paymentMode: 'restaurant_credit' },
    created_at: new Date(),
    ...over,
  };
}
const alloc = (netMinor, restoredMinor) => ({
  count: 1, netMinor, amountMinor: 2000, restoredMinor,
});
function payableFor(ord, pos = {}, allocations = alloc(2000, 0)) {
  return computeFoodOrderPayable({ order: ord, posTotals: pos, bonusAllocations: allocations });
}

beforeEach(() => resetMocks());

describe('online wallet gross row is not refundable cash', () => {
  // Wallet debited 8000 cash, bonus tender 2000, POS row 10000 gross.
  const grossWalletPos = {
    settledCents: 10000,
    grossWalletSettledCents: 10000,
    refundedCents: 0,
    cashRefundCents: 0,
    grossRefundCents: 0,
  };

  test('full refund availability is the cash debit, never the gross row', () => {
    const payable = payableFor(order(), grossWalletPos);
    expect(payable.posCashNetCents).toBe(8000);
    expect(payable.refundAvailableCents).toBe(8000);
    expect(payable.availableCents).toBe(0);
  });

  test('partial cash refund then restore: re-collect is the gross share once', () => {
    const ord = order({ payment_status: 'partially_refunded' });
    // Refunded 4000 cash (basis cash): that is a 5000 gross refund,
    // so 1000 of bonus is owed back and collection waits for it.
    const pos = {
      ...grossWalletPos,
      refundedCents: 4000,
      cashRefundCents: 4000,
      grossRefundCents: 0,
    };
    const pending = payableFor(ord, pos, alloc(2000, 0));
    expect(pending.refundedGrossCents).toBe(5000);
    expect(pending.restorePendingMinor).toBe(1000);
    expect(pending.refundAvailableCents).toBe(4000);
    expect(() => assertPosCollectable(ord, pending, 5000))
      .toThrow(expect.objectContaining({ code: 'bonus_restore_pending', status: 409 }));

    // Restore lands: cash due 9000, cash net 4000, re-pay 5000.
    // Customer net cash 8000 - 4000 + 5000 = 9000 plus 1000 net
    // bonus tender equals the 10000 total exactly once.
    const settled = payableFor(ord, pos, alloc(1000, 1000));
    expect(settled.restorePendingMinor).toBe(0);
    expect(settled.availableCents).toBe(5000);
    expect(assertPosCollectable(ord, settled, 5000).availableCents).toBe(5000);
    expect(() => assertPosCollectable(ord, settled, 5001))
      .toThrow(expect.objectContaining({ code: 'payment_exceeds_balance' }));
  });

  test('full cash refund restores the full bonus fraction', () => {
    const ord = order({ payment_status: 'partially_refunded' });
    const pos = {
      ...grossWalletPos,
      refundedCents: 8000,
      cashRefundCents: 8000,
      grossRefundCents: 0,
    };
    const payable = payableFor(ord, pos, alloc(2000, 0));
    expect(payable.refundedGrossCents).toBe(10000);
    expect(payable.restorePendingMinor).toBe(2000);
    expect(payable.refundAvailableCents).toBe(0);
  });

  test('legacy gross refund row converts to its cash share', () => {
    const ord = order({ payment_status: 'partially_refunded' });
    // Pre-basis row: refunded 5000 recorded gross. Cash share 4000,
    // so only 4000 of cash refund availability remains.
    const pos = {
      ...grossWalletPos,
      refundedCents: 5000,
      cashRefundCents: 0,
      grossRefundCents: 5000,
    };
    const payable = payableFor(ord, pos, alloc(1000, 1000));
    expect(payable.refundedGrossCents).toBe(5000);
    expect(payable.refundAvailableCents).toBe(4000);
    expect(payable.availableCents).toBe(5000);
  });

  test('load aggregates classify wallet rows by amountBasis', async () => {
    const client = {
      query: jest.fn(async (sql) => {
        if (/AS settled_cents/.test(String(sql))) {
          return { rows: [{
            settled_cents: 10000, refunded_cents: 0, pending_cents: 0,
            pending_refund_cents: 0, gross_refund_cents: 0, cash_refund_cents: 0,
            gross_wallet_settled_cents: 10000, comp_settled_cents: 0,
          }] };
        }
        return { rows: [{ n: 1, net_minor: 2000, amount_minor: 2000, restored_minor: 0 }] };
      }),
    };
    const payable = await loadFoodOrderPayable(client, order());
    expect(payable.refundAvailableCents).toBe(8000);
    const aggregateSql = String(client.query.mock.calls[0][0]);
    expect(aggregateSql).toMatch(/amountBasis/);
    expect(aggregateSql).toMatch(/gross_wallet_settled_cents/);
    expect(aggregateSql).toMatch(/comp_settled_cents/);
  });
});

describe('POS wallet cash tender and comp coverage', () => {
  test('POS wallet tender row is cash: full refund is gross-equivalent', () => {
    const ord = order({
      payment_status: 'partially_refunded',
      pos_ticket_state: 'open',
      metadata: { paymentMode: 'pay_at_counter' },
    });
    // Collected 8000 cash by wallet QR, refunded 8000 cash. The
    // whole order was refunded, so the full 2000 bonus is owed back.
    const pos = {
      settledCents: 8000,
      grossWalletSettledCents: 0,
      refundedCents: 8000,
      cashRefundCents: 8000,
      grossRefundCents: 0,
    };
    const payable = payableFor(ord, pos, alloc(2000, 0));
    expect(payable.refundedGrossCents).toBe(10000);
    expect(payable.restorePendingMinor).toBe(2000);
    expect(payable.refundAvailableCents).toBe(0);
  });

  test('comp tender covers the ticket but is never refundable cash', () => {
    const ord = order({
      bonus_paid_minor: 0,
      metadata: { paymentMode: 'pay_at_counter' },
    });
    const payable = payableFor(ord, {
      settledCents: 10000,
      compSettledCents: 10000,
      refundedCents: 0,
      cashRefundCents: 0,
      grossRefundCents: 0,
    }, null);
    expect(payable.availableCents).toBe(0);
    expect(payable.refundAvailableCents).toBe(0);
  });

  test('mixed cash and comp: only the cash leg is refundable', () => {
    const ord = order({
      bonus_paid_minor: 0,
      metadata: { paymentMode: 'pay_at_counter' },
    });
    const payable = payableFor(ord, {
      settledCents: 10000,
      compSettledCents: 4000,
      refundedCents: 0,
      cashRefundCents: 0,
      grossRefundCents: 0,
    }, null);
    expect(payable.availableCents).toBe(0);
    expect(payable.refundAvailableCents).toBe(6000);
  });

  test('pending card refund reserves cash refund availability', () => {
    const ord = order({
      bonus_paid_minor: 0,
      metadata: { paymentMode: 'pay_at_counter' },
    });
    const payable = payableFor(ord, {
      settledCents: 10000,
      refundedCents: 0,
      cashRefundCents: 0,
      grossRefundCents: 0,
      pendingRefundCents: 3000,
    }, null);
    expect(payable.refundAvailableCents).toBe(7000);
  });
});

describe('terminal capture never marks unsettled money captured', () => {
  test('capture returning processing fails closed', async () => {
    const stripeMock = require('stripe').__mockInstance;
    stripeMock.paymentIntents.retrieve.mockReset();
    stripeMock.paymentIntents.capture.mockReset();
    stripeMock.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_terminal_1', status: 'requires_capture', amount: 8000, currency: 'usd',
    });
    stripeMock.paymentIntents.capture.mockResolvedValueOnce({
      id: 'pi_terminal_1', status: 'processing', amount: 8000, amount_received: 0, currency: 'usd',
    });
    const posTerminal = require('../services/restaurantPosTerminalService');
    await expect(posTerminal.capturePaymentIntent('pi_terminal_1', 'pos-capture:fix9'))
      .rejects.toMatchObject({ code: 'payment_capture_verification_failed' });
  });
});

describe('partial comp earns nothing on the comp share', () => {
  test('comp share leaves the eligible base like the cash share', () => {
    const ord = order({
      bonus_paid_minor: 0,
      metadata: { paymentMode: 'pay_now' },
      platform_fee_cents: 1000,
    });
    const inputs = foodEarnInputs({
      order: ord, netBonusMinor: 0, cashPaidCents: 0, compPaidCents: 5000,
    });
    expect(inputs.zeroReason).toBeNull();
    expect(inputs.eligibleBaseMinor).toBe(5000);
  });
});
