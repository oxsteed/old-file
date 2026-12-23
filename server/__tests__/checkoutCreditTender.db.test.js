'use strict';

// D-3167/D-3168 terminal paths on real migrated PostgreSQL:
// hold does not credit the seller, capture debits buyer/credits
// seller, cumulative restore returns partial then full, release
// frees a pre-payment hold, and a Credit-only zero-charge order
// refunds in full through marketplaceRefundService.

jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');
const { isDisposableDatabase } = require('./helpers/statementTestDatabase');

const database = process.env.CHECKOUT_CREDIT_TEST_DATABASE_URL || '';
if (database && !isDisposableDatabase(database)) {
  throw new Error('Checkout credit requires its own explicit disposable database URL');
}
if (database) {
  process.env.DATABASE_URL = database;
  process.env.OXSTEED_CREDIT_MAX_TOTAL_ISSUANCE_CENTS = String(50_000_000_000);
}

const describeDatabase = database ? describe : describe.skip;

const crypto = require('crypto');
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const creditService = require('../services/oxsteedCreditService');
const tender = require('../services/marketplaceCreditTender');

jest.setTimeout(180000);

test('checkout credit DB tests require an explicit disposable database opt-in', () => {
  expect(database === '' || database.includes('/credit_statement_test')).toBe(true);
});

describeDatabase('marketplace credit tender lifecycle', () => {
  const tag = () => crypto.randomBytes(6).toString('hex');
  let railAdminId = null;

  beforeAll(async () => {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, is_active)
       VALUES ($1, $2, 'synthetic-unusable', 'Rail', 'Admin', 'admin', TRUE)
       ON CONFLICT (id) DO NOTHING`,
      [id, `checkout-credit-railadmin-${id}@example.invalid`]);
    railAdminId = id;
    try {
      await creditService.unfreezeCreditRail({ reason: 'test suite start', actorUserId: railAdminId });
    } catch { /* already unfrozen */ }
    await pool.query(`UPDATE feature_flags SET is_enabled = TRUE WHERE key = 'oxsteed_credit_enabled'`);
  });

  afterAll(async () => {
    await pool.query(`UPDATE feature_flags SET is_enabled = FALSE WHERE key = 'oxsteed_credit_enabled'`);
  });

  async function createUser(role, suffix) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, is_active, didit_status, didit_verified_at)
       VALUES ($1, $2, 'synthetic-unusable', 'Checkout', $3, $4, TRUE, 'verified', NOW())`,
      [id, `checkout-credit-${suffix}-${id}@example.invalid`, suffix, role]);
    return id;
  }

  async function fixture() {
    const s = tag();
    const buyerId = await createUser('customer', `buyer-${s}`);
    const ownerId = await createUser('customer', `owner-${s}`);
    const adminId = await createUser('admin', `admin-${s}`);
    const { rows: [business] } = await pool.query(
      `INSERT INTO businesses (user_id, business_name, address_street, address_city, address_state, address_zip, address_country)
       VALUES ($1, $2, '1 Seller Way', 'Springfield', 'OH', '45501', 'US') RETURNING id`,
      [ownerId, `Checkout Seller ${s}`]);
    const { rows: [partner] } = await pool.query(
      `INSERT INTO oxsteed_credit_partners (restaurant_id, business_id, status, settlement_currency_code, created_by)
       VALUES (NULL, $1, 'active', 'USD', $2) RETURNING id`,
      [business.id, adminId]);
    await pool.query(
      `INSERT INTO oxsteed_credit_partner_agreements
         (partner_id, version, status, starts_at, allowed_order_types, allowed_categories, created_by, approved_by)
       VALUES ($1, 1, 'active', NOW() - INTERVAL '1 day', '{products}', '{}', $2, $2)`,
      [partner.id, adminId]);
    await pool.query(
      `INSERT INTO credit_participants
         (partner_id, participant_type, business_id, status,
          didit_verified, didit_verified_at, allowed_surfaces)
       VALUES ($1, 'product_seller', $2, 'active', TRUE, NOW(), '{products}')`,
      [partner.id, business.id]);
    await creditService.adjustCustomerCredit({
      customerId: buyerId, amountCents: 100000, currencyCode: 'USD',
      direction: 'credit', idempotencyKey: `checkout-credit-fund-${s}`,
      actorType: 'admin', actorUserId: adminId, reason: 'test funding',
      referenceId: `test-fund-${s}`,
    });
    return { buyerId, ownerId, businessId: business.id, partnerId: partner.id, suffix: s };
  }

  async function wallet(customerId) {
    const { rows } = await pool.query(
      `SELECT balance_cents, reserved_cents FROM oxsteed_credit_accounts
        WHERE account_type = 'customer_wallet' AND customer_id = $1 AND currency_code = 'USD'`,
      [customerId]);
    return rows[0]
      ? { balance: Number(rows[0].balance_cents), reserved: Number(rows[0].reserved_cents) }
      : { balance: 0, reserved: 0 };
  }

  async function partnerBalance(partnerId) {
    const { rows } = await pool.query(
      `SELECT COALESCE(SUM(balance_cents), 0)::bigint AS balance
         FROM oxsteed_credit_accounts WHERE partner_id = $1 AND currency_code = 'USD'`,
      [partnerId]);
    return Number(rows[0].balance);
  }

  async function createOrder(buyerId, creditMinor, status = 'pending') {
    const { rows: [order] } = await pool.query(
      `INSERT INTO marketplace_orders
         (customer_id, total_cents, subtotal_cents, tax_cents, shipping_cents,
          discount_cents, status, shipping_address, fulfillment_method,
          currency_code, credit_paid_minor)
       VALUES ($1, $2, $2, 0, 0, 0, $3, '{}'::jsonb, 'pickup', 'USD', $2)
       RETURNING id`,
      [buyerId, creditMinor, status]);
    return order.id;
  }

  test('hold reserves without crediting seller; capture settles; cumulative restore returns partial then full', async () => {
    const f = await fixture();
    const orderId = await createOrder(f.buyerId, 40000);
    const sellerBefore = await partnerBalance(f.partnerId);

    await tender.holdCreditTender({
      userId: f.buyerId, sellerBusinessId: f.businessId,
      amountMinor: 40000, orderId,
    });
    let w = await wallet(f.buyerId);
    expect(w.balance).toBe(100000);
    expect(w.reserved).toBe(40000);
    expect(await partnerBalance(f.partnerId)).toBe(sellerBefore);

    await withTransaction(pool, (client) => tender.captureCreditTenderInTransaction(client, {
      orderId, amountMinor: 40000,
    }));
    w = await wallet(f.buyerId);
    expect(w.balance).toBe(60000);
    expect(w.reserved).toBe(0);
    expect(await partnerBalance(f.partnerId)).toBe(sellerBefore + 40000);

    // Partial (40%) then full cumulative restore; replay is a no-op.
    await tender.restoreCreditTender({
      orderId, creditPaidMinor: 40000, targetMinor: 16000, reason: 'test_partial_refund',
    });
    expect((await wallet(f.buyerId)).balance).toBe(76000);
    await tender.restoreCreditTender({
      orderId, creditPaidMinor: 40000, targetMinor: 16000, reason: 'test_partial_refund',
    });
    expect((await wallet(f.buyerId)).balance).toBe(76000);
    await tender.restoreCreditTender({
      orderId, creditPaidMinor: 40000, reason: 'test_full_refund',
    });
    expect((await wallet(f.buyerId)).balance).toBe(100000);
    expect(await partnerBalance(f.partnerId)).toBe(sellerBefore);
  });

  test('release frees a pre-payment hold in full', async () => {
    const f = await fixture();
    const orderId = await createOrder(f.buyerId, 25000);
    await tender.holdCreditTender({
      userId: f.buyerId, sellerBusinessId: f.businessId,
      amountMinor: 25000, orderId,
    });
    expect((await wallet(f.buyerId)).reserved).toBe(25000);
    await tender.restoreCreditTender({
      orderId, creditPaidMinor: 25000, reason: 'checkout_expired',
    });
    const w = await wallet(f.buyerId);
    expect(w.balance).toBe(100000);
    expect(w.reserved).toBe(0);
    // Replay does not double-release.
    await tender.restoreCreditTender({
      orderId, creditPaidMinor: 25000, reason: 'checkout_expired',
    });
    expect((await wallet(f.buyerId)).reserved).toBe(0);
  });

  test('credit-only zero-charge order refunds in full', async () => {
    const f = await fixture();
    const orderId = await createOrder(f.buyerId, 30000, 'pending');
    await tender.holdCreditTender({
      userId: f.buyerId, sellerBusinessId: f.businessId,
      amountMinor: 30000, orderId,
    });
    await withTransaction(pool, async (client) => {
      await client.query(
        `INSERT INTO marketplace_transactions
           (order_id, payment_intent_id, amount_cents, currency, status, completed_at)
         VALUES ($1, $2, 0, 'usd', 'succeeded', CURRENT_TIMESTAMP)`,
        [orderId, `credit:${orderId}`]);
      await client.query(
        `UPDATE marketplace_orders SET status = 'paid', completed_at = CURRENT_TIMESTAMP
          WHERE id = $1`, [orderId]);
      await tender.captureCreditTenderInTransaction(client, {
        orderId, amountMinor: 30000,
      });
    });
    expect((await wallet(f.buyerId)).balance).toBe(70000);

    const { processMarketplaceRefund } = require('../services/marketplaceRefundService');
    const result = await processMarketplaceRefund({
      orderId, fullRefund: true, reason: 'test zero-charge refund',
      actorUserId: f.buyerId, requestId: `checkout-credit-refund-${f.suffix}`,
    });
    expect(result.refund.status).toBe('succeeded');
    const { rows: [order] } = await pool.query(
      'SELECT status FROM marketplace_orders WHERE id = $1', [orderId]);
    expect(order.status).toBe('refunded');
    expect((await wallet(f.buyerId)).balance).toBe(100000);
  });
});
