'use strict';
// Fix14. Quality and long-term stability over speed; money fails
// closed.
//
// Gift race ordering: a gift-card refund committing between the
// generic POS refund's payable load and its gift guard made the
// guard pass while the amount still counted the gift leg, so the
// leg exited twice. The gift refund now serializes on the order
// and tender locks before the card lock, and the generic refund
// revalidates its amount after the guard.
// Fallback allocated recording: the leg-scoped fallback recorded
// one unallocated row, leaving refunded_amount_cents at zero so
// the POS cap could re-credit the returned leg. It now records
// allocated against the planned portions.
// Zero-leg align: a leg that already exited at the POS reports
// legAlreadyExited so agent/kitchen/customer paths proceed and
// stamp zero instead of stranding or claiming the whole total.
const {
  computeFoodOrderPayable,
  executeAllocatedTenderRefund,
  revalidateGenericPosRefundAmount,
} = require('../services/restaurantPosPaymentLedgerService');
const giftCardValue = require('../services/restaurantGiftCardService');

describe('fallback allocated recording (fix14)', () => {
  const order = {
    id: 44, restaurant_id: 3, total_cents: 10000,
    bonus_paid_minor: 0, currency_code: 'USD', customer_id: null,
    metadata: { restaurantPaymentMode: 'oxsteed_credit' },
  };
  const creditTender = (over = {}) => ({
    id: 11, restaurant_id: 3, food_order_id: 44,
    payment_type: 'oxsteed_credit', provider: 'oxsteed_credit',
    amount_cents: 4000, refunded_amount_cents: 0,
    status: 'captured', metadata: {},
    ...over,
  });
  const clientWithTenders = (tenders) => {
    const inserts = [];
    const tenderUpdates = [];
    const client = {
      query: jest.fn(async (sql, params) => {
        const text = String(sql);
        if (text.includes('p.payment_type = $3')) return { rows: tenders };
        if (text.includes('INSERT INTO restaurant_pos_payments')) {
          inserts.push(params);
          return {
            rows: [{
              id: 90 + inserts.length, restaurant_id: 3, food_order_id: 44,
              payment_type: 'refund', amount_cents: params[2],
              status: 'refunded', provider: 'oxsteed_credit',
              metadata: JSON.parse(params[5]),
            }],
          };
        }
        if (text.includes('SET refunded_amount_cents')) {
          tenderUpdates.push(params);
          return { rows: [] };
        }
        return { rows: [] };
      }),
    };
    return { client, inserts, tenderUpdates };
  };
  const run = (client, fallback) => executeAllocatedTenderRefund(client, {
    order,
    kind: 'oxsteed_credit',
    amountCents: 10000,
    grossAmountCents: 10000,
    currencyCode: 'USD',
    baseIdempotencyKey: 'food-order:44:oxsteed-credit-refund',
    actorType: 'restaurant_staff',
    source: 'kitchen_oxsteed_credit_refund',
    reason: 'Order cancelled',
    fallback,
  });

  test('metadata-missing fallback records allocated against the tender', async () => {
    const { client, inserts, tenderUpdates } = clientWithTenders([creditTender()]);
    const fallback = jest.fn(async (amountCents) => ({
      refunded: true, amountCents, creditTransactionId: 'txn-refund-1',
      refundId: 'txn-refund-1',
    }));
    const result = await run(client, fallback);
    expect(result).toMatchObject({
      allocated: true, legScoped: true, legAlreadyExited: false,
      refunded: true, amountCents: 4000,
      fallbackReason: 'credit_pos_payment_metadata_missing',
    });
    expect(result.recordedPortions).toEqual([
      { original: expect.objectContaining({ id: 11 }), portionCents: 4000 },
    ]);
    // The refund row carries the original tender and the tender
    // cap increments, so a later POS exit cannot re-credit it.
    expect(inserts).toHaveLength(1);
    expect(JSON.parse(inserts[0][5])).toMatchObject({
      originalPaymentId: '11',
      allocationFallback: 'credit_pos_payment_metadata_missing',
    });
    expect(tenderUpdates).toEqual([[4000, 11]]);
  });

  test('partial fallback allocates FIFO across planned portions', async () => {
    const { client, inserts, tenderUpdates } = clientWithTenders([
      creditTender({ id: 11, amount_cents: 2500 }),
      creditTender({ id: 12, amount_cents: 2500 }),
    ]);
    const fallback = jest.fn(async () => ({
      refunded: true, amountCents: 3000, creditTransactionId: 'txn-refund-2',
      refundId: 'txn-refund-2',
    }));
    const result = await run(client, fallback);
    expect(fallback).toHaveBeenCalledWith(5000);
    expect(result.amountCents).toBe(3000);
    expect(result.recordedPortions.map((p) => [p.original.id, p.portionCents]))
      .toEqual([[11, 2500], [12, 500]]);
    expect(inserts.map((params) => params[2])).toEqual([2500, 500]);
    expect(inserts.map((params) => params[6])).toEqual([
      'food-order:44:oxsteed-credit-refund:11',
      'food-order:44:oxsteed-credit-refund:12',
    ]);
    expect(tenderUpdates).toEqual([[2500, 11], [500, 12]]);
  });

  test('zero leg reports legAlreadyExited and moves nothing', async () => {
    const { client, inserts } = clientWithTenders([
      creditTender({ refunded_amount_cents: 4000 }),
    ]);
    const fallback = jest.fn(async () => { throw new Error('must not run'); });
    const result = await run(client, fallback);
    expect(fallback).not.toHaveBeenCalled();
    expect(inserts).toHaveLength(0);
    expect(result).toMatchObject({
      allocated: false, legScoped: true, legAlreadyExited: true,
      refunded: false, amountCents: 0, grossLegCents: 0,
      recordedPortions: [],
    });
  });
});

describe('gift race ordering (fix14)', () => {
  const order = {
    id: 44, restaurant_id: 3, total_cents: 10000,
    bonus_paid_minor: 0, payment_status: 'paid',
    metadata: { restaurantPaymentMode: 'pay_at_restaurant' },
  };
  // State after the gift leg (4000) was restored through the
  // gift-card endpoint: guard row shows it refunded, payable
  // aggregates subtract it from refund availability.
  const clientAfterGiftRefund = () => ({
    query: jest.fn(async (sql) => {
      const text = String(sql);
      if (text.includes('gift_card_id')) {
        return {
          rows: [{
            id: 12, amount_cents: 4000, refunded_amount_cents: 0,
            gift_card_id: '21', gift_card_ledger_id: '31',
            gift_refunded_cents: 4000,
          }],
        };
      }
      return {
        rows: [{
          settled_cents: 10000, refunded_cents: 0, pending_cents: 0,
          pending_refund_cents: 0, gross_refund_cents: 0,
          cash_refund_cents: 0, gross_wallet_settled_cents: 0,
          comp_settled_cents: 0, gift_refunded_cents: 4000,
        }],
      };
    }),
  });

  test('interleaved gift refund: explicit amount counting the gift leg refuses', async () => {
    // Payable loaded before the gift refund committed counted
    // the whole 10000; the amount was capped against that.
    const stale = computeFoodOrderPayable({
      order, posTotals: { settledCents: 10000 },
    });
    expect(stale.refundAvailableCents).toBe(10000);
    // Revalidation after the guard sees the restored leg.
    await expect(revalidateGenericPosRefundAmount(clientAfterGiftRefund(), {
      order, restaurantId: 3, orderId: 44, amountCents: 10000,
    })).rejects.toMatchObject({
      code: 'refund_exceeds_payment',
      fields: { availableCents: 6000 },
    });
  });

  test('interleaved gift refund: blank amount shrinks to the cash leg', async () => {
    const result = await revalidateGenericPosRefundAmount(
      clientAfterGiftRefund(), {
        order, restaurantId: 3, orderId: 44,
        amountCents: 10000, blankAmount: true,
      });
    expect(result.amountCents).toBe(6000);
    expect(result.payable.giftRefundedCents).toBe(4000);
  });

  test('cash leg amount passes revalidation (control)', async () => {
    const result = await revalidateGenericPosRefundAmount(
      clientAfterGiftRefund(), {
        order, restaurantId: 3, orderId: 44, amountCents: 6000,
      });
    expect(result.amountCents).toBe(6000);
  });

  test('gift refund locks order, then tender, then card', async () => {
    const calls = [];
    const client = {
      query: jest.fn(async (sql) => {
        const text = String(sql);
        calls.push(text);
        if (/SELECT id, delta_cents/.test(text)) {
          return { rows: [{ id: 31, delta_cents: -4000, food_order_id: 44 }] };
        }
        if (/FROM food_orders/.test(text)) return { rows: [{ id: 44 }] };
        if (/FROM restaurant_pos_payments/.test(text)) return { rows: [{ id: 12 }] };
        if (/SELECT l\.\*, c\.\*/.test(text)) return { rows: [] };
        if (/SELECT \* FROM restaurant_gift_cards/.test(text)) {
          return {
            rows: [{
              id: 5, restaurant_id: 3, product_id: 9, code_last4: '6789',
              delivery_type: 'e_gift', currency_code: 'USD',
              balance_cents: 0, initial_balance_cents: 4000,
              status: 'depleted', expires_at: null,
            }],
          };
        }
        if (/SELECT COALESCE/.test(text)) return { rows: [{ refunded_cents: '0' }] };
        if (/UPDATE restaurant_gift_cards/.test(text)) {
          return {
            rows: [{
              id: 5, restaurant_id: 3, product_id: 9, code_last4: '6789',
              delivery_type: 'e_gift', currency_code: 'USD',
              balance_cents: 4000, initial_balance_cents: 4000,
              status: 'active', expires_at: null,
            }],
          };
        }
        if (/INSERT INTO restaurant_gift_card_ledger/.test(text)) {
          return { rows: [{ id: 32, event_type: 'refund', delta_cents: 4000 }] };
        }
        throw new Error(`unexpected query: ${text}`);
      }),
    };
    const result = await giftCardValue.redeemGiftCard(client, {
      restaurantId: 3, code: 'ABCD2345EFGH6789', amountCents: 4000,
      currencyCode: 'USD', actorUserId: 'user-1',
      idempotencyKey: 'gift-refund-fix14',
      eventType: 'refund', originalLedgerId: 31, foodOrderId: 44,
    });
    expect(result.card.balanceCents).toBe(4000);
    const lockIndex = (pattern) => calls.findIndex(
      (sql) => pattern.test(sql) && /FOR UPDATE/.test(sql));
    const orderLock = lockIndex(/FROM food_orders/);
    const tenderLock = lockIndex(/FROM restaurant_pos_payments/);
    const cardLock = lockIndex(/FROM restaurant_gift_cards/);
    expect(orderLock).toBeGreaterThanOrEqual(0);
    expect(tenderLock).toBeGreaterThan(orderLock);
    expect(cardLock).toBeGreaterThan(tenderLock);
  });
});
