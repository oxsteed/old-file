'use strict';
// Fix11 slice A DB proof: admin POS refund allocation and the
// verified OxSteed Credit refund insert against the real migrated
// schema (allocation SQL, ON CONFLICT target, refunded_amount_cents
// increments). Mixed tender wallet 5000 + cash 5000 on a 10000
// order; the admin wallet refund of 5000 must allocate against the
// wallet tender so the POS cap cannot credit it again.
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

describeDb('admin POS refund allocation (fix11 A)', () => {
  jest.setTimeout(60000);
  let pool; let ledger;
  const tag = `fx11a${Date.now()}`;
  let seq = 0;

  const mkOrderWithTenders = async () => {
    seq += 1;
    const { rows: [owner] } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x','Fix','Eleven','customer') RETURNING id`,
      [`${tag}-${seq}@example.invalid`]);
    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id',
      [owner.id, `${tag} biz ${seq}`]);
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name)
       VALUES ($1,$2,$3) RETURNING id`,
      [biz.id, owner.id, `${tag} grill ${seq}`]);
    const { rows: [order] } = await pool.query(
      `INSERT INTO food_orders
         (restaurant_id, business_id, status, payment_status, pos_ticket_state,
          subtotal_cents, discount_cents, total_cents, bonus_paid_minor,
          currency_code, metadata, queue_number)
       VALUES ($1,$2,'completed','paid','closed',10000,0,10000,0,'USD',$3::jsonb,$4)
       RETURNING *`,
      [rest.id, biz.id,
        JSON.stringify({ restaurantPaymentMode: 'restaurant_credit', paymentMode: 'wallet_credit' }),
        9100 + seq]);
    const tender = async (type, provider, amount, metadata) => {
      const { rows: [row] } = await pool.query(
        `INSERT INTO restaurant_pos_payments
           (restaurant_id, food_order_id, payment_type, amount_cents, status,
            provider, metadata, idempotency_key)
         VALUES ($1,$2,$3,$4,'captured',$5,$6::jsonb,$7) RETURNING *`,
        [rest.id, order.id, type, amount, provider,
          JSON.stringify(metadata), `${tag}-${seq}-${type}-${amount}`]);
      return row;
    };
    const walletTender = await tender('wallet_credit', 'food_wallet', 5000,
      { source: 'pos_restaurant_credit', amountBasis: 'cash' });
    const cashTender = await tender('cash', null, 5000, {});
    return { ownerId: owner.id, order, walletTender, cashTender };
  };

  beforeAll(() => {
    pool = require('../db');
    ledger = require('../services/restaurantPosPaymentLedgerService');
  });

  test('plan and record allocate the admin wallet refund against the tender', async () => {
    const { order, walletTender } = await mkOrderWithTenders();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [locked] } = await client.query(
        'SELECT * FROM food_orders WHERE id = $1 FOR UPDATE', [order.id]);
      const plan = await ledger.planAdminPosRefundAllocation(client, {
        order: locked, kind: 'wallet', amountCents: 5000,
      });
      expect(plan.portions).toHaveLength(1);
      expect(Number(plan.portions[0].original.id)).toBe(Number(walletTender.id));
      expect(plan.portions[0].portionCents).toBe(5000);
      const { payments } = await ledger.recordAdminPosRefund(client, {
        order: locked,
        kind: 'wallet',
        amountCents: 5000,
        plan,
        idempotencyKey: `${tag}-admin-wallet-${order.id}`,
        metadata: { adminRefund: true },
        wallet: { accountId: null, refundLedgerEntryId: null },
      });
      expect(payments).toHaveLength(1);
      expect(payments[0].metadata.originalPaymentId).toBe(String(walletTender.id));
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => null);
      throw err;
    } finally {
      client.release();
    }
    const { rows: [tenderAfter] } = await pool.query(
      'SELECT refunded_amount_cents FROM restaurant_pos_payments WHERE id = $1',
      [walletTender.id]);
    expect(Number(tenderAfter.refunded_amount_cents)).toBe(5000);
    // A second allocation of any amount now fails closed: the
    // wallet tender is fully allocated and only the cash leg remains.
    const client2 = await pool.connect();
    try {
      await client2.query('BEGIN');
      await expect(ledger.planAdminPosRefundAllocation(client2, {
        order, kind: 'wallet', amountCents: 1,
      })).rejects.toMatchObject({
        statusCode: 409, code: 'admin_pos_refund_allocation_failed',
      });
      await client2.query('ROLLBACK');
    } finally {
      client2.release();
    }
  });

  test('verified Credit insert rejects a planted conflicting key', async () => {
    const { order } = await mkOrderWithTenders();
    const key = `${tag}-planted-${order.id}`;
    await pool.query(
      `INSERT INTO restaurant_pos_payments
         (restaurant_id, food_order_id, payment_type, amount_cents, status,
          provider, metadata, idempotency_key)
       VALUES ($1,$2,'refund',1,'refunded','oxsteed_credit',$3::jsonb,$4)`,
      [order.restaurant_id, order.id,
        JSON.stringify({ source: 'oxsteed_credit', amountBasis: 'cash', creditTransactionId: 'txn-planted' }),
        key]);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await expect(ledger.insertOrReplayOxsteedCreditPosRefund(client, {
        restaurantId: order.restaurant_id,
        orderId: order.id,
        amountCents: 5000,
        creditTransactionId: 'txn-real',
        idempotencyKey: key,
        metadata: { adminRefund: true, currencyCode: 'USD' },
      })).rejects.toMatchObject({
        statusCode: 409, code: 'pos_payment_idempotency_conflict',
      });
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});
