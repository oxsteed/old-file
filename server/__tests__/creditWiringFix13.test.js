'use strict';
// Fix13. Quality and long-term stability over speed; money fails
// closed.
//
// Gift double exit: a gift-card refund restores the card balance
// but writes no POS refund row, so refund availability still
// counted the gift leg and the generic POS refund could hand it
// back in cash a second time. Availability now subtracts
// gift-ledger refunds linked to the order's gift tenders.
// Credit fallback leg scope: beside a mixed tender the allocated
// refund fallback refunded the whole remainder through one
// provider leg, stranding the cancel on the provider cap. The
// fallback now receives this kind's leg balance only; a leg that
// already exited makes no provider call; the no-tender online
// shape keeps the whole amount.
const {
  computeFoodOrderPayable,
  executeAllocatedTenderRefund,
} = require('../services/restaurantPosPaymentLedgerService');

describe('gift double-exit cap (fix13)', () => {
  const order = {
    total_cents: 10000,
    bonus_paid_minor: 0,
    payment_status: 'paid',
    metadata: { restaurantPaymentMode: 'pay_at_restaurant' },
  };

  test('gift leg restored via gift endpoint leaves only cash refundable', () => {
    // Cash 6000 + gift 4000 settled; gift refunded to the card
    // (no POS row). Generic POS refund may exit 6000, not 10000.
    const payable = computeFoodOrderPayable({
      order,
      posTotals: { settledCents: 10000, giftRefundedCents: 4000 },
    });
    expect(payable.giftRefundedCents).toBe(4000);
    expect(payable.refundAvailableCents).toBe(6000);
  });

  test('after the cash leg exits nothing remains refundable', () => {
    const payable = computeFoodOrderPayable({
      order: { ...order, payment_status: 'partially_refunded' },
      posTotals: {
        settledCents: 10000, refundedCents: 6000,
        cashRefundCents: 6000, giftRefundedCents: 4000,
      },
    });
    expect(payable.refundAvailableCents).toBe(0);
  });

  test('no gift refund keeps full availability (control)', () => {
    const payable = computeFoodOrderPayable({
      order,
      posTotals: { settledCents: 10000 },
    });
    expect(payable.giftRefundedCents).toBe(0);
    expect(payable.refundAvailableCents).toBe(10000);
  });
});

describe('credit fallback leg scope (fix13)', () => {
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
  const clientWithTenders = (tenders) => ({
    query: jest.fn(async (sql) => {
      const text = String(sql);
      if (text.includes('p.payment_type = $3')) return { rows: tenders };
      if (text.includes('INSERT INTO restaurant_pos_payments')) {
        return {
          rows: [{
            id: 99, restaurant_id: 3, food_order_id: 44,
            payment_type: 'refund', amount_cents: 4000,
            status: 'refunded', provider: 'oxsteed_credit',
            metadata: {},
          }],
        };
      }
      return { rows: [] };
    }),
  });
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

  test('mixed tender, missing Credit metadata: fallback refunds the Credit leg only', async () => {
    // Credit 4000 + cash 6000. Executor pre-validation refuses
    // (no purchase transaction in tender metadata); the lump
    // fallback must scope to 4000, not the 10000 remainder the
    // Credit purchase cap would strand the cancel on.
    const fallback = jest.fn(async (amountCents) => ({
      refunded: true, amountCents, creditTransactionId: 'txn-refund-1',
      refundId: 'txn-refund-1',
    }));
    const result = await run(clientWithTenders([creditTender()]), fallback);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(fallback).toHaveBeenCalledWith(4000);
    expect(result).toMatchObject({
      allocated: false, legScoped: true, refunded: true,
      amountCents: 4000, grossLegCents: 4000,
      fallbackReason: 'credit_pos_payment_metadata_missing',
    });
  });

  test('leg already exited at the POS: no provider call, cash leg remains', async () => {
    const fallback = jest.fn(async () => { throw new Error('must not run'); });
    const result = await run(
      clientWithTenders([creditTender({ refunded_amount_cents: 4000 })]),
      fallback);
    expect(fallback).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      allocated: false, legScoped: true, refunded: false,
      amountCents: 0, grossLegCents: 0,
    });
    expect(result.fallbackResult.reason).toBe('leg_already_exited');
  });

  test('no-tender online shape keeps the whole amount (control)', async () => {
    const fallback = jest.fn(async (amountCents) => ({
      refunded: true, amountCents, creditTransactionId: 'txn-refund-2',
      refundId: 'txn-refund-2',
    }));
    const result = await run(clientWithTenders([]), fallback);
    expect(fallback).toHaveBeenCalledWith(10000);
    expect(result).toMatchObject({
      allocated: false, legScoped: false, refunded: true,
      amountCents: 10000, grossLegCents: 10000,
      fallbackReason: 'no_pos_tender',
    });
  });

  test('fallback returning more than the leg fails closed', async () => {
    const fallback = jest.fn(async () => ({
      refunded: true, amountCents: 10000, creditTransactionId: 'txn-x',
    }));
    await expect(run(clientWithTenders([creditTender()]), fallback))
      .rejects.toMatchObject({ code: 'admin_pos_refund_allocation_failed' });
  });
});
