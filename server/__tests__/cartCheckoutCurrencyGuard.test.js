'use strict';

// All real checkout entry handlers and manual pricing service; DB and
// payment/promo/tender/pricing boundaries mocked. No live provider calls.
const { mockQuery, resetMocks } = require('./setup');
jest.mock('../services/checkoutPricing', () => ({ applyDynamicPricingToCartItems: jest.fn() }));
jest.mock('../services/bonusTenderService', () => ({ quoteBonusTender: jest.fn(), restoreBonusTenderFull: jest.fn() }));
jest.mock('../services/marketplaceCreditTender', () => ({ quoteCreditTender: jest.fn(), restoreCreditTender: jest.fn() }));
jest.mock('../services/retailCashbackService', () => ({ previewForCheckout: jest.fn() }));
jest.mock('../services/promoRedemptionService', () => ({ evaluatePromo: jest.fn(), reservePromo: jest.fn(), reversePromo: jest.fn() }));
jest.mock('../services/checkoutTaxEngine', () => ({
  ...jest.requireActual('../services/checkoutTaxEngine'),
  quoteCheckoutTax: jest.fn(),
}));
jest.mock('../services/shippingService', () => ({ ...jest.requireActual('../services/shippingService'), quoteCheckoutShipping: jest.fn() }));

const pricing = require('../services/checkoutPricing').applyDynamicPricingToCartItems;
const bonus = require('../services/bonusTenderService');
const credit = require('../services/marketplaceCreditTender');
const cashback = require('../services/retailCashbackService');
const promo = require('../services/promoRedemptionService');
const tax = require('../services/checkoutTaxEngine').quoteCheckoutTax;
const shipping = require('../services/shippingService').quoteCheckoutShipping;
const stripe = require('stripe').__mockInstance;
const controller = require('../controllers/cartCheckoutController');
const manual = require('../services/manualProofPromoService');
const pool = require('../db');

const BODY = {
  cartId: 'cart-1', email: 'customer@example.invalid', fulfillmentMethod: 'shipping',
  shippingAddress: { street: '1 Main St', city: 'Springfield', state: 'OH', zip: '45501', country: 'US' },
  discountCode: 'PROMO',
};
function item(currency, more = {}) {
  return { id: 'line', product_id: 'product', name: 'Item', quantity: 1, price_cents: 2500,
    product_currency: currency, is_active: true, is_available: true,
    quantity_available: 10, reserved_quantity: 0, ...more };
}
function response() {
  return { statusCode: 200, status(n) { this.statusCode = n; return this; }, json(body) { this.body = body; return this; } };
}
function fixture(cart, items) {
  mockQuery.mockImplementation(async (sql) => {
    if (/shopping_carts WHERE id = \$1 AND helper_id = \$2/.test(sql)) return { rows: cart ? [cart] : [] };
    if (sql.includes('FROM shopping_cart_items sci')) return { rows: items };
    if (/^(SET lock_timeout|SELECT pg_advisory_|RESET lock_timeout)/.test(sql)) return { rows: [] };
    if (sql.includes('FROM main_app_payment_requests')) return { rows: [] };
    if (sql.includes('FROM marketplace_shared_cart_checkouts WHERE payer_cart_id=$1') ||
        sql.includes('FROM shared_carts WHERE cart_id=$1 AND customer_id IS NOT NULL')) return { rows: [] };
    throw new Error('Unexpected side effect in checkout fixture: ' + sql);
  });
}
const req = () => ({ params: { cartId: 'cart-1' }, query: { fulfillmentMethod: 'shipping', state: 'OH', country: 'US' }, user: { id: 'customer-1' }, body: BODY });

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  // If invalid currency reaches pricing on the unfixed source, stop
  // there, so even a failing regression never creates a payment intent.
  pricing.mockRejectedValue(new Error('Currency must be validated before pricing'));
});

function assertNoMoneyWork() {
  for (const fn of [pricing, bonus.quoteBonusTender, credit.quoteCreditTender, cashback.previewForCheckout,
    promo.evaluatePromo, promo.reservePromo, promo.reversePromo, tax, shipping,
    stripe.paymentIntents.create, stripe.paymentIntents.retrieve, stripe.paymentIntents.update]) {
    expect(fn).not.toHaveBeenCalled();
  }
  expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO marketplace_|UPDATE marketplace_|FROM marketplace_orders|FROM main_app_payment_requests/.test(sql)&&!sql.includes('pr.requester_id=$1 AND pr.idempotency_key=$2'))).toBe(false);
}

const invalidCases = [
  ['non-USD cart', 'JPY', [item('JPY')]],
  ['unknown cart', null, [item('USD')]],
  ['missing cart currency', undefined, [item('USD')]],
  ['blank cart', '', [item('USD')]],
  ['mixed cart USD + JPY', 'USD', [item('USD'), item('JPY')]],
  ['unknown line', 'USD', [item(null)]],
  ['missing line alias even if other currency field USD', 'USD', [item(undefined, { currency: 'USD' })]],
  ['unsupported line', 'USD', [item('ZZZ')]],
  ['unavailable nonUSD line', 'USD', [item('USD'), item('KWD', { is_available: false })]],
];

describe.each([
  ['session', controller.getCheckoutSession],
  ['intent', controller.createPaymentIntent],
  ['promo', controller.quotePromo],
])('%s currency guard', (_route, handler) => {
  test.each(invalidCases)('%s fails before pricing/effects', async (_name, cartCurrency, lines) => {
    fixture({ id: 'cart-1', currency: cartCurrency }, lines);
    const res = response();
    await handler(req(), res);
    expect(res.statusCode).toBe(409);
    expect(res.body.code).toBe('checkout_currency_unsupported');
    assertNoMoneyWork();
    const cartRead = mockQuery.mock.calls.find(([sql]) => sql.includes('FROM shopping_carts'));
    expect(cartRead[1]).toEqual(['cart-1', 'customer-1']);
    if (cartCurrency === 'USD') {
      const lineRead = mockQuery.mock.calls.find(([sql]) => sql.includes('FROM shopping_cart_items sci'));
      expect(lineRead[0]).toContain('mp.currency AS product_currency');
    } else {
      expect(mockQuery.mock.calls.some(([sql]) => sql.includes('FROM shopping_cart_items sci'))).toBe(false);
    }
  });
});

describe('manual outside-payment pricing currency guard', () => {
  test.each(invalidCases)('%s fails before pricing/effects', async (_name, cartCurrency, lines) => {
    fixture({ id: 'cart-1', currency: cartCurrency }, lines);
    await expect(manual.priceManualProofCart(pool, { userId: 'customer-1', cartId: 'cart-1', body: BODY }))
      .rejects.toMatchObject({ status: 409, code: 'checkout_currency_unsupported' });
    assertNoMoneyWork();
  });
});

test('valid USD session still prices actual available item and preserves unavailable item semantics', async () => {
  fixture({ id: 'cart-1', currency: 'USD' }, [item('USD'), item('USD', { id: 'unavailable', is_active: false })]);
  pricing.mockImplementation(async ({ items }) => items);
  tax.mockReturnValue({ taxCents: 144, collectible: true });
  shipping.mockResolvedValue({amountCents:500,policyVersion:0});
  bonus.quoteBonusTender.mockResolvedValue({ enabled: false });
  credit.quoteCreditTender.mockResolvedValue({ availableMinor: 0, eligible: false, sellerBusinessIds: [], allocations: [] });
  cashback.previewForCheckout.mockResolvedValue(null);
  const res = response();
  await controller.getCheckoutSession(req(), res);
  expect(res.statusCode).toBe(200);
  expect(res.body.data).toMatchObject({ currency: 'USD', subtotal: 2500, tax: 144, shipping: 500, total: 3144 });
  expect(res.body.data.unavailableItems).toHaveLength(1);
  expect(pricing.mock.calls[0][0].items).toHaveLength(1);
  expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
});

test('valid USD owned cart promo quote keeps exact existing total and does not reserve', async () => {
  fixture({ id: 'cart-1', currency: 'USD' }, [item('usd')]);
  pricing.mockImplementation(async ({ items }) => items);
  tax.mockReturnValue({ taxCents: 144, collectible: true });
  shipping.mockResolvedValue({amountCents:500,policyVersion:0});
  promo.evaluatePromo.mockResolvedValue({ code: 'PROMO', discountCents: 200, eligibleGrossCents: 2500, fundedBy: 'platform' });
  const res = response();
  await controller.quotePromo(req(), res);
  expect(res.statusCode).toBe(200);
  expect(res.body.data).toMatchObject({ currency: 'USD', subtotal: 2500, total: 3144, discount: 200, discountedTotal: 2944 });
  expect(promo.evaluatePromo).toHaveBeenCalledWith(pool, expect.objectContaining({ currency: 'USD', grossCents: 2500 }));
  expect(promo.reservePromo).not.toHaveBeenCalled();
});

test('foreign or missing cart is still 404, before retrieving lines or money work', async () => {
  for (const handler of [controller.getCheckoutSession, controller.createPaymentIntent, controller.quotePromo]) {
    fixture(null, [item('USD')]);
    const res = response();
    await handler(req(), res);
    // Promo quote previously presents missing cart as discount validation;
    // preserve its preexisting shape/status instead of leaking existence.
    expect(res.statusCode).toBe(handler === controller.quotePromo ? 400 : 404);
    assertNoMoneyWork();
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes('FROM shopping_cart_items sci'))).toBe(false);
    resetMocks(); jest.clearAllMocks();
  }
});


test.each([false, true])('outside-payment record with promo=%p rejects invalid cart currency before payment request writes', async (withPromo) => {
  const mainApp = require('../controllers/mainAppController');
  fixture({ id: 'cart-1', currency: 'USD' }, [item('JPY')]);
  const res = response();
  const next = jest.fn();
  await mainApp.createPaymentRequest({
    user: { id: 'customer-1' }, get: () => 'test-idem-1',
    body: {
      ...BODY, checkoutCart: true, sourceType: 'other', sourceId: 'cart-1',
      amountCents: 3144, currencyCode: 'USD', settlementMode: 'manual_direct',
      payerId: 'customer-1', payeeId: 'customer-1',
      metadata: { confirmationCode: 'test-proof' },
      ...(withPromo ? { promoCode: 'PROMO' } : {}),
    },
  }, res, next);
  expect(res.statusCode).toBe(409);
  expect(res.body.error).toMatchObject({ code: 'checkout_currency_unsupported' });
  expect(next).not.toHaveBeenCalled();
  assertNoMoneyWork();
  expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO main_app_payment_requests/.test(sql))).toBe(false);
});
