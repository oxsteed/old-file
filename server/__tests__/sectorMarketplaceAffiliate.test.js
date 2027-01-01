'use strict';

// Sector audit 2026-12-15, marketplace MK-01..09 and affiliate
// AFF-01..07 (unit leg). The DB leg lives in
// sectorMarketplaceAffiliate.db.test.js.

const fs = require('fs');
const path = require('path');

function readSource(rel) {
  return fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
}

describe('MK-01/AFF-02 product image column', () => {
  const files = [
    'controllers/ordersController.js',
    'controllers/adminOrdersController.js',
    'controllers/AffiliateAnalyticsController.js',
    'services/orderNotificationService.js',
    'controllers/adminProductsController.js',
  ];
  test.each(files)('%s never reads mp.image_url or a bare image_url column', (file) => {
    const src = readSource(file);
    expect(src).not.toMatch(/mp\.image_url/);
    expect(src).not.toMatch(/description, image_url,/);
    expect(src).not.toMatch(/\(name, description, category, price_cents, image_url,/);
    expect(src).toMatch(/product_image_url/);
  });
});

describe('MK-08 cart quantity validation', () => {
  const { parseCartQuantity, MAX_CART_QUANTITY } = require('../controllers/shoppingCartsController');

  test('whole numbers in range pass', () => {
    expect(parseCartQuantity(1)).toBe(1);
    expect(parseCartQuantity(999)).toBe(999);
    expect(parseCartQuantity('3')).toBe(3);
    expect(MAX_CART_QUANTITY).toBe(999);
  });
  test('fractional, zero, negative, huge, and garbage fail', () => {
    for (const bad of [0, -1, 1.5, '2.5', 1000, 100000, 'abc', null, undefined, NaN]) {
      expect(parseCartQuantity(bad)).toBeNull();
    }
  });
});

describe('MK-04 fulfillment parsing', () => {
  const { parseFulfillment } = require('../controllers/cartCheckoutController');

  test('shipping requires a complete address', () => {
    expect(parseFulfillment({ fulfillmentMethod: 'shipping' }).error).toBeTruthy();
    expect(parseFulfillment({
      fulfillmentMethod: 'shipping',
      shippingAddress: { street: '1 Main St', city: 'Springfield', state: 'OH', zip: '45503', country: 'us' },
    })).toMatchObject({ method: 'shipping', shippingAddress: { country: 'US' } });
    expect(parseFulfillment({
      fulfillmentMethod: 'shipping',
      shippingAddress: { street: '1 Main St', city: 'Springfield', zip: '45503', country: 'US' },
    }).error).toBeTruthy();
  });
  test('pickup needs no address and validates the window', () => {
    expect(parseFulfillment({ fulfillmentMethod: 'pickup' })).toMatchObject({ method: 'pickup' });
    expect(parseFulfillment({
      fulfillmentMethod: 'pickup',
      pickupWindowStart: '2026-12-16T10:00:00Z',
      pickupWindowEnd: '2026-12-16T09:00:00Z',
    }).error).toBeTruthy();
  });
  test('no choice fails closed', () => {
    expect(parseFulfillment({}).error).toBeTruthy();
    expect(parseFulfillment({ fulfillmentMethod: 'drone' }).error).toBeTruthy();
  });
});

describe('MK-02/MK-03 stock and confirm guards in source', () => {
  test('confirm transitions only from pending and commits stock', () => {
    const src = readSource('controllers/cartCheckoutController.js');
    expect(src).toMatch(/settlement\.settleCard/);
    const canonical=readSource('services/marketplacePaymentSettlement.js');
    expect(canonical).toMatch(/WHERE id=\$1 AND status='pending'/);
    expect(canonical).toMatch(/commitStockForOrder\(client,order.id\)/);
    expect(src).toMatch(/reserveStockForOrder\(client, orderId, lineItems\)/);
    expect(src).not.toMatch(/status IS DISTINCT FROM \$1/);
  });
  test('webhook transitions only from pending and commits stock', () => {
    const src = readSource('controllers/webhookController.js');
    expect(src).toMatch(/settleCard/);
    const canonical=readSource('services/marketplacePaymentSettlement.js');
    expect(canonical).toMatch(/WHERE id=\$1 AND status='pending'/);
    expect(canonical).toMatch(/commitStockForOrder\(client,order.id\)/);
  });
  test('buyer and admin cancel reconcile payment before cancelling and release stock', () => {
    for (const file of ['controllers/ordersController.js', 'controllers/adminOrdersController.js']) {
      const src = readSource(file);
      expect(src).toMatch(/reconcileOrderPaymentBeforeCancel/);
      expect(src).toMatch(/releaseStockForOrder/);
    }
  });
  test('reservation is an atomic conditional update', () => {
    const src = readSource('services/marketplaceStock.js');
    expect(src).toMatch(/quantity_available, 0\) - COALESCE\(reserved_quantity, 0\) >= \$2/);
  });
});

describe('AFF-01 referrer attribution, never the buyer program', () => {
  test('checkout resolves attribution server-side from a referrer', () => {
    const src = readSource('controllers/cartCheckoutController.js');
    expect(src).toMatch(/resolveCheckoutAttribution/);
    expect(src).not.toMatch(/buyerPrograms/);
    expect(src).toMatch(/attribution_kind/);
  });
  test('batch enforces buyer != partner and labels referrer commissions', () => {
    const src = readSource('jobs/affiliateCommissionBatch.js');
    expect(src).toMatch(/ap\.helper_id <> mo\.customer_id/);
    expect(src).toMatch(/legacy_buyer_rebate/);
    expect(src).not.toMatch(/al ON mp\.affiliate_url = al\.affiliate_url/);
  });
  test('payout claim excludes legacy rebate before the fraud screen and explains counts', () => {
    const src = readSource('controllers/affiliatePayoutsController.js');
    expect(src).toMatch(/legacyRebateExcluded/);
    expect(src).toMatch(/legacy_rebate_not_payable/);
    expect(src).toMatch(/appealPath: '\/support'/);
  });
});

describe('AFF-03 idempotent click tracking', () => {
  test('confirm-time tracking joins on product, records referrer, guards duplicates', () => {
    const src = readSource('controllers/cartCheckoutController.js');
    expect(src).not.toMatch(/affiliate_url = al\.affiliate_url/);
    expect(src).toMatch(/al\.product_id = oi\.product_id/);
    expect(src).toMatch(/item\.affiliate_helper_id, orderId/);
    expect(src).toMatch(/NOT EXISTS \(\s+SELECT 1 FROM affiliate_clicks/);
  });
});

describe('AFF-07 self-referral rejection', () => {
  const { recordReferralAttribution } = require('../services/affiliateReferralLinks');

  test('same person is refused without touching the link', async () => {
    const pool = { query: jest.fn() };
    await expect(recordReferralAttribution(pool, {
      linkCode: 'AbCdEfGh1234', referrerId: 'user-1', referredUserId: 'user-1',
    })).resolves.toBeNull();
    expect(pool.query).not.toHaveBeenCalled();
  });

  test('same signup device fingerprint is refused', async () => {
    const pool = {
      query: jest.fn().mockResolvedValue({
        rows: [{ referrer_device: 'fp-1', referred_device: 'fp-1' }],
      }),
    };
    await expect(recordReferralAttribution(pool, {
      linkCode: 'AbCdEfGh1234', referrerId: 'user-1', referredUserId: 'user-2',
    })).resolves.toBeNull();
    expect(pool.query).toHaveBeenCalledTimes(1);
  });
});

describe('MK-09 order email layout and money', () => {
  const {
    buildOrderConfirmationEmail,
    buildOrderShippedEmail,
  } = require('../services/orderNotificationService');

  const order = {
    id: 42,
    first_name: 'Ana',
    preferred_language: 'es',
    currency: 'JPY',
    created_at: '2026-12-15T12:00:00Z',
    subtotal_cents: 1200,
    tax_cents: 0,
    shipping_cents: 0,
    discount_cents: 0,
    total_cents: 1200,
    fulfillment_method: 'pickup',
    pickup_code: '123456',
  };

  test('confirmation uses the shared layout, buyer language, exponent money', () => {
    const rendered = buildOrderConfirmationEmail(order, [
      { name: 'Drill', quantity: 1, total_price_cents: 1200 },
    ]);
    expect(rendered.html).toMatch(/OxSteed/);
    expect(rendered.html).toMatch(/Pedido confirmado/);
    expect(rendered.html).toMatch(/123456/);
    // JPY has exponent 0: 1200 minor units render as 1,200 yen, not 12.00.
    expect(rendered.text).toMatch(/1,200|1200/);
    expect(rendered.text).not.toMatch(/12\.00/);
    expect(rendered.language).toBe('es');
  });

  test('pickup shipped email is a ready notice with the code', () => {
    const rendered = buildOrderShippedEmail(order);
    expect(rendered.html).toMatch(/listo para recoger/);
    expect(rendered.html).toMatch(/123456/);
  });
});

describe('sector review fix round (HIGH 1, MED 2-5, LOW 6/9)', () => {
  test('cancel path never marks local transaction canceled on Stripe refusal', () => {
    const src = readSource('services/marketplaceStock.js');
    expect(src).toMatch(/reconcileOrderPaymentBeforeCancel/);
    expect(src).toMatch(/order_already_paid/);
    expect(src).toMatch(/settleCard/);
    expect(src).not.toMatch(/already-succeeded or already-canceled intent rejects/);
  });
  test('only proven prefulfillment cancellation or physical receipt restocks (D-2211)', () => {
    const src = readSource('services/marketplaceRefundService.js');
    expect(src).toMatch(/if \(fullRefund && refund\.cancellation_requested===true && lockedOrder\.status==='paid' && !lockedOrder\.shipped_at && !lockedOrder\.delivered_at\) \{\s+const \{ restockStockForOrder \}/);
    expect(src).toMatch(/marketplace_order_items WHERE order_id=\$1 AND fulfilled_quantity>0/);
    expect(src).toMatch(/if\(progress\?\.fulfilled===false\)await restockStockForOrder/);
    expect(src).not.toMatch(/if \(fullRefund\) \{\s+const \{ restockStockForOrder \}/);
    const returns = readSource('services/affiliateSupplierReturns.js');
    expect(returns).toMatch(/if\(locked\.status!=='return_shipped'\)fail/);
    expect(returns).toMatch(/sum\+Number\(target\.received\)>Number\(target\.quantity\)/);
    expect(returns).toMatch(/if\(line\.disposition==='restock'\)await restockPhysicalReturnUnits/);
    const stock = readSource('services/marketplaceStock.js');
    expect(stock).toMatch(/status = 'restocked'/);
  });
  test('mirror sync subtracts committed and floors at reserved (D-2213)', () => {
    const src = readSource('services/businessProductMarketplaceSync.js');
    expect(src.match(/status = 'committed'/g).length).toBeGreaterThanOrEqual(2);
    expect(src).toMatch(/GREATEST\(\s+COALESCE\(mp\.reserved_quantity, 0\)/);
  });
  test('attribution type-matched with 90 day signup window (D-2212)', () => {
    const src = readSource('services/affiliateAttribution.js');
    expect(src).toMatch(/SIGNUP_ATTRIBUTION_WINDOW_DAYS = 90/);
    expect(src).toMatch(/program\.program_type === programType/);
  });
  test('expiry drains batches with cap and fence (LOW 9)', () => {
    const src = readSource('jobs/marketplacePendingOrderExpiry.js');
    expect(src).toMatch(/MAX_BATCHES = 20/);
    expect(src).toMatch(/reconcileOrderPaymentBeforeCancel/);
    expect(src.match(/fence\.assertActive\(\)/g).length).toBeGreaterThanOrEqual(2);
  });
  test('reserve inserts idempotency row before counter (LOW 6)', () => {
    const src = readSource('services/marketplaceStock.js');
    const insertAt = src.indexOf("INSERT INTO marketplace_stock_reservations (order_id, product_id, quantity, status)\n       VALUES ($1, $2, $3, 'reserved')");
    const counterAt = src.indexOf('SET reserved_quantity = COALESCE(reserved_quantity, 0) + $2');
    expect(insertAt).toBeGreaterThan(-1);
    expect(counterAt).toBeGreaterThan(insertAt);
  });
});
