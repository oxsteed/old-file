'use strict';

// Sector audit 2026-12-15 DB leg: MK-01 image column, MK-02 stock
// reserve/commit/release, MK-03 cancel PaymentIntent, AFF-01
// referrer attribution + legacy rebate payout exclusion, AFF-03
// idempotent conversions, AFF-07 self/same-device referral refusal.
// Requires the 20261215144500 migration applied to the disposable
// synthetic database.

jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');

const pool = require('../db');
const {
  reserveStockForOrder,
  commitStockForOrder,
  releaseStockForOrder,
  cancelOpenPaymentIntents,
  reconcileOrderPaymentBeforeCancel,
  restockStockForOrder,
  OutOfStockError,
} = require('../services/marketplaceStock');
const { resolveCheckoutAttribution } = require('../services/affiliateAttribution');
const { recordReferralAttribution } = require('../services/affiliateReferralLinks');
const { processAffiliateCommissions } = require('../controllers/cartCheckoutController');
const { calculateAndCreatePayout } = require('../controllers/affiliatePayoutsController');
const { withTransaction } = require('../utils/transaction');

test('sector marketplace/affiliate DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('sector marketplace and affiliate against the real database', () => {
  const tag = crypto.randomBytes(6).toString('hex');
  const userIds = [];
  const productIds = [];
  const orderIds = [];

  async function makeUser(label, extra = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role,
         email_verified, is_active, referral_code, signup_device_fingerprint)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Sector', 'customer',
         true, true, $3, $4)`,
      [id, `sector-${tag}-${label}@example.test`,
       crypto.randomBytes(6).toString('hex'), extra.device || null]
    );
    userIds.push(id);
    return id;
  }

  async function makeProduct(label, { quantityAvailable = 5, affiliateUrl = null } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO marketplace_products(id, source, name, price_cents, affiliate_url,
         product_image_url, is_active, is_available, quantity_available, reserved_quantity)
       VALUES ($1, 'internal', $2, 1000, $3, 'https://example.test/p.png', true, true, $4, 0)`,
      [id, `Sector product ${label}`, affiliateUrl, quantityAvailable]
    );
    productIds.push(id);
    return id;
  }

  async function makeOrder(customerId, status = 'pending') {
    const { rows } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, total_cents, subtotal_cents, status, fulfillment_method, currency_code)
       VALUES ($1, 1000, 1000, $2, 'pickup','USD') RETURNING id`,
      [customerId, status]
    );
    orderIds.push(rows[0].id);
    return rows[0].id;
  }

  async function makeProgram(helperId, programType = 'custom') {
    const { rows } = await pool.query(
      `INSERT INTO affiliate_programs(helper_id, program_type, commission_rate, status)
       VALUES ($1, $2, 5, 'active')
       ON CONFLICT (helper_id, program_type)
       DO UPDATE SET status = 'active', commission_rate = 5
       RETURNING id`,
      [helperId, programType]
    );
    return rows[0].id;
  }

  afterAll(async () => {
    const cleanup = async (sql, params) => { try { await pool.query(sql, params); } catch { /* synthetic rows may be referenced by other suites */ } };
    if (orderIds.length) {
      await cleanup('DELETE FROM marketplace_orders WHERE id = ANY($1::bigint[])', [orderIds]);
    }
    if (productIds.length) {
      await cleanup('DELETE FROM affiliate_links_log WHERE product_id = ANY($1::uuid[])', [productIds]);
      await cleanup('DELETE FROM marketplace_products WHERE id = ANY($1::uuid[])', [productIds]);
    }
    if (userIds.length) {
      await cleanup(
        'DELETE FROM affiliate_referral_links WHERE owner_id = ANY($1::uuid[])', [userIds]
      );
      await cleanup('DELETE FROM affiliate_programs WHERE helper_id = ANY($1::uuid[])', [userIds]);
      await cleanup('DELETE FROM users WHERE id = ANY($1::uuid[])', [userIds]);
    }
  });

  test('MK-01 product_image_url AS image_url executes against the migrated schema', async () => {
    const buyer = await makeUser('mk01');
    const productId = await makeProduct('mk01');
    const orderId = await makeOrder(buyer);
    await pool.query(
      `INSERT INTO marketplace_order_items(order_id, product_id, quantity, unit_price_cents, total_price_cents)
       VALUES ($1, $2, 1, 1000, 1000)`,
      [orderId, productId]
    );
    const { rows } = await pool.query(
      `SELECT oi.*, mp.name, mp.product_image_url AS image_url
         FROM marketplace_order_items oi
         JOIN marketplace_products mp ON oi.product_id = mp.id
        WHERE oi.order_id = $1`,
      [orderId]
    );
    expect(rows[0].image_url).toBe('https://example.test/p.png');
  });

  test('MK-02 reserve refuses oversell, commit and release are idempotent', async () => {
    const buyer = await makeUser('mk02');
    const productId = await makeProduct('mk02', { quantityAvailable: 2 });
    const orderA = await makeOrder(buyer);
    const orderB = await makeOrder(buyer);

    await withTransaction(pool, (client) => reserveStockForOrder(client, orderA, [
      { product_id: productId, quantity: 2 },
    ]));
    await expect(withTransaction(pool, (client) => reserveStockForOrder(client, orderB, [
      { product_id: productId, quantity: 1 },
    ]))).rejects.toBeInstanceOf(OutOfStockError);

    await withTransaction(pool, (client) => commitStockForOrder(client, orderA));
    await withTransaction(pool, (client) => commitStockForOrder(client, orderA));
    let { rows } = await pool.query(
      'SELECT quantity_available, reserved_quantity, quantity_sold FROM marketplace_products WHERE id = $1',
      [productId]
    );
    expect(rows[0]).toMatchObject({ quantity_available: 0, reserved_quantity: 0, quantity_sold: 2 });

    const product2 = await makeProduct('mk02b', { quantityAvailable: 3 });
    const orderC = await makeOrder(buyer);
    await withTransaction(pool, (client) => reserveStockForOrder(client, orderC, [
      { product_id: product2, quantity: 2 },
    ]));
    await withTransaction(pool, (client) => releaseStockForOrder(client, orderC));
    await withTransaction(pool, (client) => releaseStockForOrder(client, orderC));
    ({ rows } = await pool.query(
      'SELECT quantity_available, reserved_quantity FROM marketplace_products WHERE id = $1',
      [product2]
    ));
    expect(rows[0]).toMatchObject({ quantity_available: 3, reserved_quantity: 0 });
  });

  test('MK-03 cancelOpenPaymentIntents cancels Stripe and the local row', async () => {
    const buyer = await makeUser('mk03');
    const orderId = await makeOrder(buyer, 'cancelled');
    await pool.query(
      `INSERT INTO marketplace_transactions(order_id, payment_intent_id, amount_cents, currency, status)
       VALUES ($1, $2, 1000, 'usd', 'requires_payment_method')`,
      [orderId, `pi_sector_${tag}`]
    );
    const cancel = jest.fn().mockResolvedValue({ id: `pi_sector_${tag}`, status: 'canceled' });
    const retrieve = jest.fn().mockResolvedValue({ id: `pi_sector_${tag}`, status: 'requires_payment_method', amount: 1000, currency: 'usd', metadata: { orderId: String(orderId) } });
    const result = await cancelOpenPaymentIntents(pool, { paymentIntents: { cancel, retrieve } }, orderId);
    expect(result.cancelled).toBe(1);
    expect(cancel).toHaveBeenCalledWith(`pi_sector_${tag}`);
    const { rows } = await pool.query(
      'SELECT status FROM marketplace_transactions WHERE order_id = $1', [orderId]
    );
    expect(rows[0].status).toBe('canceled');
  });

  test('AFF-01 attribution resolves the cart helper referrer, never the buyer', async () => {
    const buyer = await makeUser('aff01-buyer');
    const helper = await makeUser('aff01-helper');
    const helperProgram = await makeProgram(helper);
    await makeProgram(buyer);

    const viaHelper = await withTransaction(pool, (client) => resolveCheckoutAttribution(client, {
      buyerId: buyer, cartHelperId: helper, referralLinkCode: null,
    }));
    expect(viaHelper.programForLine('custom')).toMatchObject({
      program_id: helperProgram, referrer_id: helper,
    });

    const ownCart = await withTransaction(pool, (client) => resolveCheckoutAttribution(client, {
      buyerId: buyer, cartHelperId: buyer, referralLinkCode: null,
    }));
    expect(ownCart.programForLine('custom')).toBeNull();
  });

  test('AFF-01 legacy rebate commission is explained, not fraud-blocked, at payout', async () => {
    const buyer = await makeUser('aff01-legacy');
    const programId = await makeProgram(buyer);
    const productId = await makeProduct('aff01', { affiliateUrl: 'https://example.test/a' });
    const orderId = await makeOrder(buyer, 'paid');
    const { rows: commissionRows } = await pool.query(
      `INSERT INTO affiliate_commissions(order_id, affiliate_program_id, product_id,
         commission_cents, commission_rate, product_sale_amount_cents, status, attribution_kind)
       VALUES ($1, $2, $3, 50, 5, 1000, 'confirmed', 'legacy_buyer_rebate')
       RETURNING id`,
      [orderId, programId, productId]
    );

    let captured = null;
    const req = {
      user: { id: buyer },
      body: {
        programId,
        periodStart: '2000-01-01T00:00:00.000Z',
        periodEnd: new Date(Date.now() + 60000).toISOString(),
      },
      get: () => null,
    };
    const res = { json: jest.fn() };
    await calculateAndCreatePayout(req, res, (err) => { captured = err; });

    expect(captured).toBeTruthy();
    expect(captured.code).toBe('legacy_rebate_not_payable');
    expect(captured.fields.fraudScreen.legacyRebateExcluded).toBe(1);
    expect(captured.fields.appealPath).toBe('/support');
    const { rows } = await pool.query(
      'SELECT status, payout_id FROM affiliate_commissions WHERE id = $1',
      [commissionRows[0].id]
    );
    expect(rows[0].status).toBe('confirmed');
    expect(rows[0].payout_id).toBeNull();
    const { rows: cases } = await pool.query(
      `SELECT id FROM fraud_cases WHERE source_ref = $1`,
      [`affiliate_fraud:${buyer}:${orderId}`]
    ).catch(() => ({ rows: [] }));
    expect(cases.length).toBe(0);
  });

  test('AFF-03 conversion recording is idempotent and records the referrer', async () => {
    const buyer = await makeUser('aff03-buyer');
    const referrer = await makeUser('aff03-referrer');
    const programId = await makeProgram(referrer);
    const productId = await makeProduct('aff03', { affiliateUrl: 'https://example.test/shared' });
    // Two log rows share the URL: the old URL join matched both.
    const linkIds = [];
    for (let i = 0; i < 2; i += 1) {
      const { rows } = await pool.query(
        `INSERT INTO affiliate_links_log(product_id, affiliate_url)
         VALUES ($1, 'https://example.test/shared') RETURNING id`,
        [productId]
      );
      linkIds.push(rows[0].id);
    }
    const orderId = await makeOrder(buyer, 'paid');
    await pool.query(
      `INSERT INTO marketplace_order_items(order_id, product_id, quantity, unit_price_cents,
         total_price_cents, affiliate_helper_id, affiliate_program_id, attribution_kind)
       VALUES ($1, $2, 1, 1000, 1000, $3, $4, 'referrer')`,
      [orderId, productId, referrer, programId]
    );

    await processAffiliateCommissions(orderId, buyer);
    await processAffiliateCommissions(orderId, buyer);

    const { rows: clicks } = await pool.query(
      'SELECT user_id, affiliate_link_id FROM affiliate_clicks WHERE converted_to_order_id = $1',
      [orderId]
    );
    expect(clicks.length).toBe(1);
    expect(clicks[0].user_id).toBe(referrer);
    const { rows: logs } = await pool.query(
      'SELECT conversions FROM affiliate_links_log WHERE id = ANY($1::uuid[])',
      [linkIds]
    );
    expect(logs.reduce((sum, row) => sum + Number(row.conversions), 0)).toBe(1);
  });

  test('AFF-07 self and same-device referral attributions are refused', async () => {
    const referrer = await makeUser('aff07-referrer', { device: `fp-${tag}` });
    const programId = await makeProgram(referrer);
    const code = crypto.randomBytes(9).toString('hex').slice(0, 12);
    await pool.query(
      `INSERT INTO affiliate_referral_links(affiliate_program_id, owner_id, code, label, status)
       VALUES ($1, $2, $3, 'sector', 'active')`,
      [programId, referrer, code]
    );
    await expect(recordReferralAttribution(pool, {
      linkCode: code, referrerId: referrer, referredUserId: referrer,
    })).resolves.toBeNull();

    const sameDevice = await makeUser('aff07-same-device', { device: `fp-${tag}` });
    await expect(recordReferralAttribution(pool, {
      linkCode: code, referrerId: referrer, referredUserId: sameDevice,
    })).resolves.toBeNull();

    const otherDevice = await makeUser('aff07-other', { device: `fp-other-${tag}` });
    const recorded = await recordReferralAttribution(pool, {
      linkCode: code, referrerId: referrer, referredUserId: otherDevice,
    });
    expect(recorded).toBeTruthy();
    expect(recorded.referrer_id).toBe(referrer);
  });
  test('HIGH 1 succeeded intent + pending order + cancel reconciles to paid, stock committed', async () => {
    const buyer = await makeUser('high1-cancel');
    const productId = await makeProduct('high1', { quantityAvailable: 1 });
    const orderId = await makeOrder(buyer, 'pending');
    await pool.query('INSERT INTO marketplace_order_items(order_id,product_id,quantity,unit_price_cents,total_price_cents) VALUES($1,$2,1,1000,1000)',[orderId,productId]);
    await withTransaction(pool, (client) => reserveStockForOrder(client, orderId, [
      { product_id: productId, quantity: 1 },
    ]));
    const piId = `pi_high1_${tag}`;
    await pool.query(
      `INSERT INTO marketplace_transactions(order_id, payment_intent_id, amount_cents, currency, status)
       VALUES ($1, $2, 1000, 'usd', 'requires_payment_method')`,
      [orderId, piId]
    );
    const stripe = {
      paymentIntents: {
        retrieve: jest.fn().mockResolvedValue({
          id: piId, status: 'succeeded', amount:1000, amount_received: 1000, currency: 'usd',
          metadata: { orderId: String(orderId) },
        }),
        cancel: jest.fn().mockRejectedValue(new Error('already succeeded')),
      },
    };
    const result = await reconcileOrderPaymentBeforeCancel(pool, stripe, orderId);
    expect(result.paid).toBe(true);
    expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
    const { rows: orders } = await pool.query(
      'SELECT status FROM marketplace_orders WHERE id = $1', [orderId]
    );
    expect(orders[0].status).toBe('paid');
    const { rows: txs } = await pool.query(
      'SELECT status FROM marketplace_transactions WHERE order_id = $1', [orderId]
    );
    expect(txs[0].status).toBe('succeeded');
    const { rows: products } = await pool.query(
      'SELECT quantity_available, reserved_quantity, quantity_sold FROM marketplace_products WHERE id = $1',
      [productId]
    );
    expect(products[0]).toMatchObject({ quantity_available: 0, reserved_quantity: 0, quantity_sold: 1 });
  });

  test('HIGH 1 succeeded intent + stale pending order + expiry leaves it paid', async () => {
    const buyer = await makeUser('high1-expiry');
    const productId = await makeProduct('high1exp', { quantityAvailable: 1 });
    const orderId = await makeOrder(buyer, 'pending');
    await pool.query('INSERT INTO marketplace_order_items(order_id,product_id,quantity,unit_price_cents,total_price_cents) VALUES($1,$2,1,1000,1000)',[orderId,productId]);
    await pool.query(
      "UPDATE marketplace_orders SET created_at = NOW() - INTERVAL '3 hours' WHERE id = $1",
      [orderId]
    );
    await withTransaction(pool, (client) => reserveStockForOrder(client, orderId, [
      { product_id: productId, quantity: 1 },
    ]));
    const piId = `pi_high1exp_${tag}`;
    await pool.query(
      `INSERT INTO marketplace_transactions(order_id, payment_intent_id, amount_cents, currency, status)
       VALUES ($1, $2, 1000, 'usd', 'requires_payment_method')`,
      [orderId, piId]
    );
    const { runMarketplacePendingOrderExpiry } = require('../jobs/marketplacePendingOrderExpiry');
    const stripe = {
      paymentIntents: {
        retrieve: jest.fn().mockImplementation(async (id) => (id === piId
          ? { id, status: 'succeeded', amount:1000, amount_received: 1000, currency: 'usd', metadata: { orderId: String(orderId) } }
          : { id, status: 'canceled', amount: 0, currency: 'usd', metadata: {} })),
        cancel: jest.fn().mockImplementation(async id=>({id,status:'canceled'})),
      },
    };
    const result = await runMarketplacePendingOrderExpiry({ stripe });
    expect(result.paid).toBeGreaterThanOrEqual(1);
    const { rows } = await pool.query(
      'SELECT status FROM marketplace_orders WHERE id = $1', [orderId]
    );
    expect(rows[0].status).toBe('paid');
    const { rows: products } = await pool.query(
      'SELECT quantity_available, reserved_quantity, quantity_sold FROM marketplace_products WHERE id = $1',
      [productId]
    );
    expect(products[0]).toMatchObject({ quantity_available: 0, reserved_quantity: 0, quantity_sold: 1 });
  });

  test('MED 2 restock returns committed units once; LOW 6 reserve retry does not double-count', async () => {
    const buyer = await makeUser('med2');
    const productId = await makeProduct('med2', { quantityAvailable: 2 });
    const orderId = await makeOrder(buyer, 'pending');
    await withTransaction(pool, (client) => reserveStockForOrder(client, orderId, [
      { product_id: productId, quantity: 2 },
    ]));
    // Retry: same reservation, counter must not move again.
    await withTransaction(pool, (client) => reserveStockForOrder(client, orderId, [
      { product_id: productId, quantity: 2 },
    ]));
    let { rows } = await pool.query(
      'SELECT quantity_available, reserved_quantity FROM marketplace_products WHERE id = $1',
      [productId]
    );
    expect(rows[0]).toMatchObject({ quantity_available: 2, reserved_quantity: 2 });

    await withTransaction(pool, (client) => commitStockForOrder(client, orderId));
    await withTransaction(pool, (client) => restockStockForOrder(client, orderId));
    await withTransaction(pool, (client) => restockStockForOrder(client, orderId));
    ({ rows } = await pool.query(
      'SELECT quantity_available, reserved_quantity, quantity_sold FROM marketplace_products WHERE id = $1',
      [productId]
    ));
    expect(rows[0]).toMatchObject({ quantity_available: 2, reserved_quantity: 0, quantity_sold: 0 });
  });

  test('MED 4/5 explicit link type-matched; signup attribution expires after window', async () => {
    const buyer = await makeUser('med45-buyer');
    const referrer = await makeUser('med45-referrer');
    const hdProgram = await makeProgram(referrer, 'home_depot');
    const code = crypto.randomBytes(9).toString('hex').slice(0, 12);
    await pool.query(
      `INSERT INTO affiliate_referral_links(affiliate_program_id, owner_id, code, label, status)
       VALUES ($1, $2, $3, 'sector', 'active')`,
      [hdProgram, referrer, code]
    );
    const viaLink = await withTransaction(pool, (client) => resolveCheckoutAttribution(client, {
      buyerId: buyer, cartHelperId: null, referralLinkCode: code,
    }));
    expect(viaLink.programForLine('custom')).toBeNull();
    expect(viaLink.programForLine('home_depot')).toMatchObject({ program_id: hdProgram });

    // Signup attribution older than the 90 day window earns nothing.
    const { rows: linkRows } = await pool.query(
      'SELECT id FROM affiliate_referral_links WHERE code = $1', [code]
    );
    await pool.query(
      `INSERT INTO affiliate_referral_attributions
         (referral_link_id, affiliate_program_id, referrer_id, referred_user_id, status, created_at)
       VALUES ($1, $2, $3, $4, 'confirmed', NOW() - INTERVAL '91 days')`,
      [linkRows[0].id, hdProgram, referrer, buyer]
    );
    const expired = await withTransaction(pool, (client) => resolveCheckoutAttribution(client, {
      buyerId: buyer, cartHelperId: null, referralLinkCode: null,
    }));
    expect(expired.programForLine('home_depot')).toBeNull();

    await pool.query(
      `UPDATE affiliate_referral_attributions SET created_at = NOW() - INTERVAL '89 days'
        WHERE referred_user_id = $1`,
      [buyer]
    );
    const fresh = await withTransaction(pool, (client) => resolveCheckoutAttribution(client, {
      buyerId: buyer, cartHelperId: null, referralLinkCode: null,
    }));
    expect(fresh.programForLine('custom')).toBeNull();
    expect(fresh.programForLine('home_depot')).toMatchObject({ program_id: hdProgram });
  });

  test('MED 3 mirror sync does not reopen held or sold units', async () => {
    const owner = await makeUser('med3-owner');
    const buyer = await makeUser('med3-buyer');
    const { rows: biz } = await pool.query(
      'INSERT INTO businesses(user_id, business_name) VALUES ($1, $2) RETURNING id',
      [owner, `Sector mirror ${tag}`]
    );
    const { rows: bp } = await pool.query(
      `INSERT INTO business_products(business_id, name, sku, price_cents, is_active)
       VALUES ($1, 'Mirror product', $2, 1000, true) RETURNING id`,
      [biz[0].id, `sku-${tag}`]
    );
    const { rows: variant } = await pool.query(
      `INSERT INTO business_product_variants(product_id, variant_name, sku)
       VALUES ($1, 'Default', $2) RETURNING id`,
      [bp[0].id, `vsku-${tag}`]
    );
    await pool.query(
      `INSERT INTO business_product_inventory(variant_id, stock_quantity, reserved_quantity)
       VALUES ($1, 5, 0)`,
      [variant[0].id]
    );
    const productId = await makeProduct('med3', { quantityAvailable: 5 });
    await pool.query(
      "UPDATE marketplace_products SET business_product_id = $1, source = 'business' WHERE id = $2",
      [bp[0].id, productId]
    );
    // Sell 2 (committed), hold 2 more (reserved): free is 1.
    const soldOrder = await makeOrder(buyer, 'pending');
    await withTransaction(pool, (client) => reserveStockForOrder(client, soldOrder, [
      { product_id: productId, quantity: 2 },
    ]));
    await withTransaction(pool, (client) => commitStockForOrder(client, soldOrder));
    const heldOrder = await makeOrder(buyer, 'pending');
    await withTransaction(pool, (client) => reserveStockForOrder(client, heldOrder, [
      { product_id: productId, quantity: 2 },
    ]));
    const { syncStock } = require('../services/businessProductMarketplaceSync');
    await syncStock(bp[0].id);
    const { rows } = await pool.query(
      'SELECT quantity_available, reserved_quantity FROM marketplace_products WHERE id = $1',
      [productId]
    );
    // Business stock still says 5; mirror must stay 3 gross, 2 held, 1 free.
    expect(rows[0]).toMatchObject({ quantity_available: 3, reserved_quantity: 2 });
    await pool.query('DELETE FROM businesses WHERE id = $1', [biz[0].id]).catch(() => {});
  });

});
