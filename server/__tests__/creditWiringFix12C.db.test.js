'use strict';
// Fix12 slice C DB proof: agent/kitchen/customer-cancel refunds
// allocate against the original POS tenders with NO provider
// mocks. Mixed wallet+cash agent refund exits the wallet leg
// allocated (tender refunded_amount_cents increments, refund row
// carries originalPaymentId) and leaves exactly the cash leg
// refundable at the POS; kitchen-shape allocation increments the
// tender; customer cancel allocates; an uncoverable legacy order
// still cancels through the lump fallback.
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const TEST_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';
if (!TEST_URL && process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
  throw new Error('STATEMENT_TEST_DATABASE_URL is required when STATEMENT_REQUIRE_DB_TESTS=true');
}
const valid = (() => {
  try {
    const u = new URL(TEST_URL);
    return u.protocol.startsWith('postgres')
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (TEST_URL && !valid && process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
  throw new Error('STATEMENT_TEST_DATABASE_URL must be the loopback credit_statement_test database');
}
const describeDb = valid ? describe : describe.skip;
if (valid) { process.env.DATABASE_URL = TEST_URL; }

describeDb('allocated agent/kitchen/customer refunds (fix12 C)', () => {
  jest.setTimeout(60000);
  let pool; let withTransaction; let executeAgentFoodRefund;
  let executeAllocatedTenderRefund; let loadFoodOrderPayable;
  let assertNoUnrefundedGiftCardTender;
  let assertPosWalletTenderCaptureAllowed;
  let assertPosCreditTenderCaptureAllowed;
  let creditFoodWallet; let debitFoodWallet; let cancelMyFoodOrder;
  const tag = `fx12c${Date.now()}`;
  let seq = 0;

  const mkUser = async (role = 'customer') => {
    seq += 1;
    const { rows: [user] } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role, is_active)
       VALUES ($1,'x','Fix','Twelve',$2,TRUE) RETURNING id`,
      [`${tag}-${seq}@example.invalid`, role]);
    return user.id;
  };

  const mkOrder = async ({
    customerId, totalCents, mode, status = 'completed',
    paymentStatus = 'paid', metadata = {},
  }) => {
    seq += 1;
    const ownerId = await mkUser();
    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id',
      [ownerId, `${tag} biz ${seq}`]);
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, status)
       VALUES ($1,$2,$3,'active') RETURNING id`,
      [biz.id, ownerId, `${tag} grill ${seq}`]);
    const { rows: [order] } = await pool.query(
      `INSERT INTO food_orders
         (restaurant_id, business_id, customer_id, status, payment_status,
          pos_ticket_state, fulfillment_type, subtotal_cents, discount_cents,
          total_cents, bonus_paid_minor, currency_code, metadata, queue_number)
       VALUES ($1,$2,$3,$4,$5,'closed','pickup',$6,0,$6,0,'USD',$7::jsonb,$8)
       RETURNING *`,
      [rest.id, biz.id, customerId, status, paymentStatus, totalCents,
        JSON.stringify({ restaurantPaymentMode: mode, ...metadata }), 9300 + seq]);
    return { ownerId, restaurantId: rest.id, businessId: biz.id, order };
  };

  const mkTender = async ({
    restaurantId, orderId, type, provider, amount, metadata,
    refundedAmount = 0,
  }) => {
    seq += 1;
    const { rows: [row] } = await pool.query(
      `INSERT INTO restaurant_pos_payments
         (restaurant_id, food_order_id, payment_type, amount_cents, status,
          provider, metadata, idempotency_key, refunded_amount_cents)
       VALUES ($1,$2,$3,$4,'captured',$5,$6::jsonb,$7,$8) RETURNING *`,
      [restaurantId, orderId, type, amount, provider,
        JSON.stringify(metadata), `${tag}-${seq}-${type}-${amount}`,
        refundedAmount]);
    return row;
  };

  // Fund a wallet and debit one POS tender leg for the order.
  const seedWalletTender = async ({
    restaurantId, order, customerId, amount, adminId,
  }) => {
    const debit = await withTransaction(pool, async (client) => {
      await creditFoodWallet(client, {
        restaurantId, customerId, currencyCode: 'USD',
        amountCents: amount, description: 'fix12c seed credit',
        referenceType: 'merchant_load', referenceId: `${tag}-seed-${order.id}-${customerId}`,
        idempotencyKey: `${tag}-seed-${order.id}-${customerId}`,
        createdByUserId: adminId, actorType: 'admin', metadata: {},
      });
      return debitFoodWallet(client, {
        restaurantId, customerId, currencyCode: 'USD',
        amountCents: amount, description: 'fix12c POS tender',
        referenceType: 'food_order', referenceId: `${order.id}-${customerId}`,
        idempotencyKey: `${tag}-debit-${order.id}-${customerId}`,
        createdByUserId: customerId, actorType: 'restaurant_pos',
        metadata: { source: 'pos_restaurant_credit' },
      });
    }, 'fix12c_wallet_seed');
    const tender = await mkTender({
      restaurantId, orderId: order.id, type: 'wallet_credit',
      provider: 'food_wallet', amount,
      metadata: {
        source: 'pos_restaurant_credit', amountBasis: 'cash',
        customerId, walletAccountId: String(debit.account.id),
        walletLedgerEntryId: String(debit.entry.id),
      },
    });
    return { debit, tender };
  };

  const tenderState = async (orderId) => {
    const { rows } = await pool.query(
      `SELECT * FROM restaurant_pos_payments
        WHERE food_order_id = $1 ORDER BY id`, [orderId]);
    return rows;
  };

  beforeAll(() => {
    pool = require('../db');
    ({ withTransaction } = require('../utils/transaction'));
    ({ executeAgentFoodRefund } = require('../controllers/agentFoodRefundActions'));
    ({
      executeAllocatedTenderRefund, loadFoodOrderPayable,
      assertNoUnrefundedGiftCardTender,
      assertPosWalletTenderCaptureAllowed,
      assertPosCreditTenderCaptureAllowed,
    } = require('../services/restaurantPosPaymentLedgerService'));
    ({ creditFoodWallet, debitFoodWallet } = require('../services/foodWalletService'));
    ({ cancelMyFoodOrder } = require('../controllers/foodController'));
  });

  test('mixed tender agent refund exits wallet leg allocated, POS cash leg remains', async () => {
    const adminId = await mkUser('admin');
    const customerA = await mkUser();
    const customerB = await mkUser();
    const { restaurantId, order } = await mkOrder({
      customerId: customerA, totalCents: 10000, mode: 'restaurant_credit',
    });
    const { tender: walletTender } = await seedWalletTender({
      restaurantId, order, customerId: customerB, amount: 5000, adminId,
    });
    const cashTender = await mkTender({
      restaurantId, orderId: order.id, type: 'cash', provider: null,
      amount: 5000, metadata: {},
    });

    const result = await withTransaction(pool, (client) => executeAgentFoodRefund(client, {
      req: { user: { id: adminId }, ip: '127.0.0.1' },
      orderId: order.id,
      reason: 'fix12c mixed tender',
      skipDualApproval: true,
      expectedAmountCents: 10000,
    }), 'fix12c_agent_refund');

    // Leg-scoped: only the wallet leg moved, to tendering customer B.
    expect(result.money).toMatchObject({
      kind: 'restaurant_credit', amountCents: 5000,
      allocated: true, legScoped: true,
    });
    const { rows: [accountB] } = await pool.query(
      `SELECT balance_cents FROM food_customer_wallet_accounts
        WHERE restaurant_id = $1 AND customer_id = $2`,
      [restaurantId, customerB]);
    expect(Number(accountB.balance_cents)).toBe(5000);

    const rows = await tenderState(order.id);
    const walletAfter = rows.find((r) => Number(r.id) === Number(walletTender.id));
    const cashAfter = rows.find((r) => Number(r.id) === Number(cashTender.id));
    expect(Number(walletAfter.refunded_amount_cents)).toBe(5000);
    expect(Number(cashAfter.refunded_amount_cents)).toBe(0);
    const refundRows = rows.filter((r) => r.payment_type === 'refund');
    expect(refundRows).toHaveLength(1);
    expect(refundRows[0].metadata.originalPaymentId).toBe(String(walletTender.id));
    expect(refundRows[0].idempotency_key)
      .toBe(`food-order:${order.id}:wallet-credit-refund`);

    // Exactly the cash leg remains refundable at the POS; the
    // wallet leg cannot exit a second time.
    const { rows: [orderAfter] } = await pool.query(
      'SELECT * FROM food_orders WHERE id = $1', [order.id]);
    const payable = await loadFoodOrderPayable(pool, orderAfter);
    expect(payable.refundAvailableCents).toBe(5000);
  });

  test('kitchen-shape allocation increments refunded_amount_cents', async () => {
    const adminId = await mkUser('admin');
    const customerA = await mkUser();
    const { restaurantId, order } = await mkOrder({
      customerId: customerA, totalCents: 10000, mode: 'restaurant_credit',
      status: 'preparing',
    });
    const { tender: walletTender } = await seedWalletTender({
      restaurantId, order, customerId: customerA, amount: 6000, adminId,
    });
    await mkTender({
      restaurantId, orderId: order.id, type: 'cash', provider: null,
      amount: 4000, metadata: {},
    });

    const allocated = await withTransaction(pool, (client) => executeAllocatedTenderRefund(client, {
      order,
      kind: 'wallet',
      amountCents: 10000,
      currencyCode: 'USD',
      baseIdempotencyKey: `food-order:${order.id}:wallet-credit-refund`,
      actorType: 'restaurant_staff',
      source: 'kitchen_restaurant_credit_refund',
      description: 'fix12c kitchen cancel',
      createdByUserId: adminId,
      reason: 'order_status_transition',
      metadata: { orderStatus: 'cancelled' },
      fallback: async () => { throw new Error('fallback must not run'); },
    }), 'fix12c_kitchen_alloc');

    expect(allocated).toMatchObject({
      allocated: true, legScoped: true, amountCents: 6000,
    });
    const rows = await tenderState(order.id);
    const walletAfter = rows.find((r) => Number(r.id) === Number(walletTender.id));
    expect(Number(walletAfter.refunded_amount_cents)).toBe(6000);
    const refundRows = rows.filter((r) => r.payment_type === 'refund');
    expect(refundRows).toHaveLength(1);
    expect(Number(refundRows[0].amount_cents)).toBe(6000);
    expect(refundRows[0].metadata.originalPaymentId).toBe(String(walletTender.id));
  });

  test('customer cancel allocates the wallet leg', async () => {
    const adminId = await mkUser('admin');
    const customerA = await mkUser();
    const { restaurantId, order } = await mkOrder({
      customerId: customerA, totalCents: 10000, mode: 'wallet_credit',
      status: 'received',
      metadata: { paymentMode: 'wallet_credit' },
    });
    const { tender: walletTender } = await seedWalletTender({
      restaurantId, order, customerId: customerA, amount: 5000, adminId,
    });
    await mkTender({
      restaurantId, orderId: order.id, type: 'cash', provider: null,
      amount: 5000, metadata: {},
    });

    const req = {
      params: { orderId: String(order.id) },
      body: {}, query: {}, user: { id: customerA }, ip: '127.0.0.1',
      get: () => null,
    };
    const res = {
      statusCode: 200, body: null,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
    };
    await cancelMyFoodOrder(req, res, (err) => { throw err; });
    expect(res.body.refundMethod).toBe('wallet_credit');
    expect(res.body.order.status).toBe('cancelled');
    const rows = await tenderState(order.id);
    const walletAfter = rows.find((r) => Number(r.id) === Number(walletTender.id));
    expect(Number(walletAfter.refunded_amount_cents)).toBe(5000);
    expect(rows.filter((r) => r.payment_type === 'refund')).toHaveLength(1);
  });

  test('uncoverable legacy wallet order still cancels through the fallback', async () => {
    const customerA = await mkUser();
    const { restaurantId, order } = await mkOrder({
      customerId: customerA, totalCents: 10000, mode: 'wallet_credit',
      status: 'received',
      metadata: { paymentMode: 'wallet_credit' },
    });
    // Tender already fully exited at the POS and no wallet debit
    // exists for the lump fallback: allocation cannot cover, the
    // fallback reports debit_not_found, and the cancel proceeds
    // exactly as before fix12 C (no admin fail-closed 409).
    await mkTender({
      restaurantId, orderId: order.id, type: 'wallet_credit',
      provider: 'food_wallet', amount: 10000, refundedAmount: 10000,
      metadata: {
        source: 'pos_restaurant_credit', amountBasis: 'cash',
        customerId: customerA,
      },
    });

    const req = {
      params: { orderId: String(order.id) },
      body: {}, query: {}, user: { id: customerA }, ip: '127.0.0.1',
      get: () => null,
    };
    const res = {
      statusCode: 200, body: null,
      status(code) { this.statusCode = code; return this; },
      json(body) { this.body = body; return this; },
    };
    await cancelMyFoodOrder(req, res, (err) => { throw err; });
    expect(res.body.order.status).toBe('cancelled');
    expect(res.body.refundMethod).toBeNull();
    const rows = await tenderState(order.id);
    expect(rows.filter((r) => r.payment_type === 'refund')).toHaveLength(0);
  });

  test('gift-card guard and second-tender guards run against real SQL', async () => {
    const adminId = await mkUser('admin');
    const customerA = await mkUser();
    const customerB = await mkUser();
    const { restaurantId, order } = await mkOrder({
      customerId: customerA, totalCents: 10000, mode: 'pay_at_restaurant',
      status: 'preparing', paymentStatus: 'partially_refunded',
    });
    await mkTender({
      restaurantId, orderId: order.id, type: 'gift_card', provider: null,
      amount: 4000,
      metadata: { giftCardId: '21', giftCardLedgerId: '31' },
    });
    await expect(assertNoUnrefundedGiftCardTender(pool, {
      restaurantId, orderId: order.id,
    })).rejects.toMatchObject({
      code: 'gift_card_payment_requires_gift_card_refund',
    });
    await pool.query(
      `UPDATE restaurant_pos_payments SET refunded_amount_cents = amount_cents
        WHERE food_order_id = $1 AND payment_type = 'gift_card'`, [order.id]);
    await expect(assertNoUnrefundedGiftCardTender(pool, {
      restaurantId, orderId: order.id,
    })).resolves.toEqual([]);

    // Second same-customer wallet tender: first debit carries the
    // food_order reference, so capture must fail closed; another
    // customer is a different account and passes.
    await withTransaction(pool, async (client) => {
      await creditFoodWallet(client, {
        restaurantId, customerId: customerA, currencyCode: 'USD',
        amountCents: 3000, description: 'fix12c guard seed',
        referenceType: 'merchant_load', referenceId: `${tag}-guard-seed-${order.id}`,
        idempotencyKey: `${tag}-guard-seed-${order.id}`,
        createdByUserId: adminId, actorType: 'admin', metadata: {},
      });
      await debitFoodWallet(client, {
        restaurantId, customerId: customerA, currencyCode: 'USD',
        amountCents: 3000, description: 'fix12c first wallet tender',
        referenceType: 'food_order', referenceId: String(order.id),
        idempotencyKey: `${tag}-guard-debit-${order.id}`,
        createdByUserId: customerA, actorType: 'restaurant_pos',
        metadata: { source: 'pos_restaurant_credit' },
      });
    }, 'fix12c_guard_seed');
    await expect(assertPosWalletTenderCaptureAllowed(pool, {
      restaurantId, orderId: order.id, customerId: customerA,
    })).rejects.toMatchObject({ code: 'pos_wallet_second_tender_unsupported' });
    await expect(assertPosWalletTenderCaptureAllowed(pool, {
      restaurantId, orderId: order.id, customerId: customerB,
    })).resolves.toBeUndefined();
    // No Credit purchase on this order: second-tender guard passes.
    await expect(assertPosCreditTenderCaptureAllowed(pool, {
      orderId: order.id,
    })).resolves.toBeUndefined();
  });
});
