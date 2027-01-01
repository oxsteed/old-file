'use strict';

require('./setup');

const { mockQuery, resetMocks } = require('./setup');
const stripeMock = require('stripe').__mockInstance;
const controller = require('../controllers/cartCheckoutController');
const { quoteCheckoutTax } = require('../services/checkoutTaxEngine');

function res() {
  const response = { statusCode: 200 };
  response.status = jest.fn((code) => { response.statusCode = code; return response; });
  response.json = jest.fn((body) => { response.body = body; return response; });
  return response;
}

const SHIPPING_BODY = {
  cartId: 'cart-1',
  email: 'customer@example.com',
  fulfillmentMethod: 'shipping',
  shippingAddress: {
    street: '1 Main St', city: 'Springfield', state: 'OH', zip: '45501', country: 'US',
  },
};

function itemRow(extra = {}) {
  return {
    product_id: 'product-1', product_currency: 'USD', price_cents: 2500, quantity: 1, quantity_available: 3,
    is_active: true, is_available: true,
    affiliate_url: null, business_product_id: null, source_business_id: null,
    ...extra,
  };
}

// D-3170 query sequence: cart lock, cart, items, open manual check,
// pending orders, bonus quote (3), credit balance, then order tx.
function queueThroughPendings({ cart = { id: 'cart-1', currency: 'USD' }, item = itemRow(), pendings = [], pendingLineRows = null, policyRows=null } = {}) {
  mockQuery
    .mockResolvedValueOnce({ rows: [] }) // SET lock_timeout
    .mockResolvedValueOnce({ rows: [] }) // advisory lock
    .mockResolvedValueOnce({ rows: [cart] }) // cart
    .mockResolvedValueOnce({ rows: [item] }) // items
    .mockResolvedValueOnce({ rows: [] }) // open manual record
    .mockResolvedValueOnce({ rows: pendings }); // pending orders
  if(pendingLineRows)mockQuery.mockResolvedValueOnce({rows:pendingLineRows});
  if(policyRows)mockQuery.mockResolvedValueOnce({rows:policyRows});
  mockQuery.mockResolvedValueOnce({ rows: [{ key: 'enabled', value: true }] }) // bonus config
    .mockResolvedValueOnce({ rows: [{ vested: 0, pending: 0 }] }) // bonus lots
    .mockResolvedValueOnce({ rows: [] }) // bonus account
    .mockResolvedValueOnce({ rows: [] }); // credit balance
}

beforeEach(() => {
  resetMocks();
  stripeMock.paymentIntents.create.mockReset();
  stripeMock.paymentIntents.update.mockReset();
  stripeMock.paymentIntents.retrieve.mockReset();
});

test('cancels the intent and order when order recording fails after PI creation', async () => {
  const cancel = jest.fn().mockResolvedValue({ id: 'pi-market-1', status: 'canceled' });
  const previousCancel = stripeMock.paymentIntents.cancel;
  stripeMock.paymentIntents.cancel = cancel;
  try {
    queueThroughPendings();
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 77, cart_id: 'cart-1', status: 'pending' }] }) // order
      .mockResolvedValueOnce({ rows: [{ id: 900, status: 'pending' }] }) // suborder
      .mockResolvedValueOnce({ rows: [] }) // attribution
      .mockResolvedValueOnce({ rows: [] }) // order item
      .mockResolvedValueOnce({ rows: [{ order_id: 1 }] }) // stock row
      .mockRejectedValueOnce(new Error('stock reserve unavailable'))
      .mockResolvedValueOnce({ rows: [{ id: 77 }] }); // cancel local order
    stripeMock.paymentIntents.create.mockResolvedValueOnce({
      id: 'pi-market-1', client_secret: 'secret', status: 'requires_payment_method', amount: 3144,
    });

    const response = res();
    await controller.createPaymentIntent({ user: { id: 'customer-1' }, body: SHIPPING_BODY }, response);

    expect(response.statusCode).toBe(500);
    expect(cancel).toHaveBeenCalledWith('pi-market-1');
    // Atomic order+tx insert rolled back: no order row exists.
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO marketplace_transactions/.test(sql))).toBe(false);
  } finally {
    if (previousCancel) stripeMock.paymentIntents.cancel = previousCancel;
    else delete stripeMock.paymentIntents.cancel;
  }
});

test('fails closed and cancels the intent when Stripe omits the client secret', async () => {
  const cancel = jest.fn().mockResolvedValue({ id: 'pi-market-missing-secret', status: 'canceled' });
  const previousCancel = stripeMock.paymentIntents.cancel;
  stripeMock.paymentIntents.cancel = cancel;
  try {
    queueThroughPendings();
    stripeMock.paymentIntents.create.mockResolvedValueOnce({
      id: 'pi-market-missing-secret', client_secret: null, status: 'requires_payment_method',
    });

    const response = res();
    await controller.createPaymentIntent({ user: { id: 'customer-1' }, body: SHIPPING_BODY }, response);

    expect(response.statusCode).toBe(503);
    expect(response.body).toEqual(expect.objectContaining({ code: 'payment_intent_unavailable' }));
    expect(cancel).toHaveBeenCalledWith('pi-market-missing-secret');
    // PI-first: no order or transaction row exists to strand.
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO marketplace_orders/.test(sql))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO marketplace_transactions/.test(sql))).toBe(false);
  } finally {
    if (previousCancel) stripeMock.paymentIntents.cancel = previousCancel;
    else delete stripeMock.paymentIntents.cancel;
  }
});

test('retires a pending order whose intent is unusable instead of resuming it', async () => {
  const cancel = jest.fn().mockResolvedValue({ id: 'pi-replay', status: 'canceled' });
  const previousCancel = stripeMock.paymentIntents.cancel;
  stripeMock.paymentIntents.cancel = cancel;
  try {
    // Total: 2500 + OH tax 144 + shipping 500 = 3144.
    queueThroughPendings({
      pendings: [{
        id: 79, total_cents: 3144, discount_cents: 0, bonus_paid_minor: 0,
        tax_cents: 144,
        tax_snapshot: quoteCheckoutTax({
          lines: [{ amountCents: 2500, sellerCountry: null }],
          destination: { country: 'US', state: 'OH' },
        }),
        credit_paid_minor: 0, fulfillment_method: 'shipping',
        shipping_address: {
          street: '1 Main St', unit: null, city: 'Springfield',
          state: 'OH', zip: '45501', country: 'US',
        },
        pickup_window_start: null, pickup_window_end: null,
        created_at: new Date().toISOString(),
        payment_intent_id: 'pi-replay', transaction_status: 'requires_payment_method',
        promo_code: null,
      }],
    });
    mockQuery
      .mockResolvedValueOnce({ rows: [{ product_id: 'product-1', quantity: 1, unit_price_cents: 2500 }] }) // pending lines
      .mockResolvedValueOnce({ rows: [{ id: 79, customer_id: 'customer-1' }] }) // retire order
      .mockResolvedValueOnce({ rows: [] }) // retire transaction
      .mockResolvedValueOnce({ rows: [] }); // release stock
    stripeMock.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi-replay', status: 'requires_payment_method', client_secret: null, amount: 3144,
    });

    const response = res();
    await controller.createPaymentIntent({ user: { id: 'customer-1' }, body: SHIPPING_BODY }, response);

    expect(response.statusCode).toBe(503);
    expect(response.body).toEqual(expect.objectContaining({ code: 'payment_intent_unavailable' }));
    expect(cancel).toHaveBeenCalledWith('pi-replay');
    expect(stripeMock.paymentIntents.create).not.toHaveBeenCalled();
  } finally {
    if (previousCancel) stripeMock.paymentIntents.cancel = previousCancel;
    else delete stripeMock.paymentIntents.cancel;
  }
});

test('snapshots the cart-helper referrer program onto the order line at checkout', async () => {
  queueThroughPendings({
    cart: { id: 'cart-1', currency: 'USD', helper_id: 'helper-1' },
    item: itemRow({ source: 'homedepot', affiliate_url: 'https://homedepot.example/widget' }),
  });
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: 80, cart_id: 'cart-1', status: 'pending' }] }) // order
      .mockResolvedValueOnce({ rows: [{ id: 900, status: 'pending' }] }) // suborder
    .mockResolvedValueOnce({ rows: [{ program_id: 55, referrer_id: 'helper-1', program_type: 'home_depot' }] })
    .mockResolvedValueOnce({ rows: [] }) // signup attribution lookup
    .mockResolvedValueOnce({ rows: [] }) // order item
    .mockResolvedValueOnce({ rows: [{ order_id: 1 }] }) // stock row
    .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // stock reserve
    .mockResolvedValueOnce({ rows: [] }); // transaction record
  const pi = { id: 'pi-snap-1', client_secret: 'secret', status: 'requires_payment_method', amount: 3144 };
  stripeMock.paymentIntents.create.mockResolvedValueOnce(pi);
  stripeMock.paymentIntents.update.mockResolvedValueOnce(pi);

  const response = res();
  await controller.createPaymentIntent({ user: { id: 'customer-1' }, body: SHIPPING_BODY }, response);

  expect(response.statusCode).toBe(200);
  expect(response.body.data.pickupCode).toBeUndefined();
  const itemInsert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO marketplace_order_items/.test(sql));
  expect(itemInsert).toBeTruthy();
  expect(itemInsert[1]).toEqual([80, 'product-1', 1, 2500, 2500, 'helper-1', 55, 'referrer', null, 900]);
});

test('snapshots NULL when no referrer attribution exists', async () => {
  queueThroughPendings({
    item: itemRow({ source: 'homedepot', affiliate_url: 'https://homedepot.example/widget' }),
  });
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: 81, cart_id: 'cart-1', status: 'pending' }] }) // order
      .mockResolvedValueOnce({ rows: [{ id: 900, status: 'pending' }] }) // suborder
    .mockResolvedValueOnce({ rows: [] }) // signup attribution: none
    .mockResolvedValueOnce({ rows: [] }) // order item
    .mockResolvedValueOnce({ rows: [{ order_id: 1 }] }) // stock row
    .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // stock reserve
    .mockResolvedValueOnce({ rows: [] }); // transaction record
  const pi = { id: 'pi-snap-2', client_secret: 'secret', status: 'requires_payment_method', amount: 3144 };
  stripeMock.paymentIntents.create.mockResolvedValueOnce(pi);
  stripeMock.paymentIntents.update.mockResolvedValueOnce(pi);

  const response = res();
  await controller.createPaymentIntent({ user: { id: 'customer-1' }, body: SHIPPING_BODY }, response);

  expect(response.statusCode).toBe(200);
  const itemInsert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO marketplace_order_items/.test(sql));
  expect(itemInsert).toBeTruthy();
  expect(itemInsert[1]).toEqual([81, 'product-1', 1, 2500, 2500, null, null, null, null, 900]);
});

test('retires every other pending order before minting a replacement intent', async () => {
  const cancel = jest.fn().mockResolvedValue({ id: 'pi-old', status: 'canceled' });
  const previousCancel = stripeMock.paymentIntents.cancel;
  stripeMock.paymentIntents.cancel = cancel;
  try {
    queueThroughPendings({
      pendings: [{
        id: 90, total_cents: 9999, discount_cents: 0, bonus_paid_minor: 0,
        credit_paid_minor: 0, fulfillment_method: 'shipping',
        shipping_address: {}, pickup_window_start: null, pickup_window_end: null,
        created_at: new Date().toISOString(),
        payment_intent_id: 'pi-old', transaction_status: 'requires_payment_method',
        promo_code: null,
      }],
    });
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 90, customer_id: 'customer-1' }] }) // retire order
      .mockResolvedValueOnce({ rows: [] }) // retire transaction
      .mockResolvedValueOnce({ rows: [] }) // release stock
      .mockResolvedValueOnce({ rows: [] }) // reverse promo
      .mockResolvedValueOnce({ rows: [{ id: 91, cart_id: 'cart-1', status: 'pending' }] }) // new order
      .mockResolvedValueOnce({ rows: [{ id: 900, status: 'pending' }] }) // suborder
      .mockResolvedValueOnce({ rows: [] }) // attribution
      .mockResolvedValueOnce({ rows: [] }) // order item
      .mockResolvedValueOnce({ rows: [{ order_id: 1 }] }) // stock row
      .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // stock reserve
      .mockResolvedValueOnce({ rows: [] }); // transaction record
    const pi = { id: 'pi-new', client_secret: 'secret', status: 'requires_payment_method', amount: 3144 };
    stripeMock.paymentIntents.create.mockResolvedValueOnce(pi);
    stripeMock.paymentIntents.update.mockResolvedValueOnce(pi);

    const response = res();
    await controller.createPaymentIntent({ user: { id: 'customer-1' }, body: SHIPPING_BODY }, response);

    expect(response.statusCode).toBe(200);
    expect(cancel).toHaveBeenCalledWith('pi-old');
    expect(response.body.data.orderId).toBe(91);
  } finally {
    if (previousCancel) stripeMock.paymentIntents.cancel = previousCancel;
    else delete stripeMock.paymentIntents.cancel;
  }
});

test('resumes a valid same-terms USD pending order without creating a second tender', async () => {
  queueThroughPendings({
    pendings: [{
      id: 92, total_cents: 3144, discount_cents: 0, bonus_paid_minor: 0,
      tax_cents: 144,
      tax_snapshot: quoteCheckoutTax({
        lines: [{ amountCents: 2500, sellerCountry: null }],
        destination: { country: 'US', state: 'OH' },
      }),
      credit_paid_minor: 0, fulfillment_method: 'shipping',
      shipping_address: { street: '1 Main St', unit: null, city: 'Springfield',
        state: 'OH', zip: '45501', country: 'US' },
      pickup_window_start: null, pickup_window_end: null,
      created_at: new Date().toISOString(),
      payment_intent_id: 'pi-usd-existing', transaction_status: 'requires_payment_method', promo_code: null,
    }],
  });
  mockQuery.mockResolvedValueOnce({ rows: [{ product_id: 'product-1', quantity: 1, unit_price_cents: 2500 }] });
  stripeMock.paymentIntents.retrieve.mockResolvedValueOnce({
    id: 'pi-usd-existing', status: 'requires_payment_method', client_secret: 'test-secret', amount: 3144, currency: 'usd',
  });
  const response = res();
  await controller.createPaymentIntent({ user: { id: 'customer-1' }, body: SHIPPING_BODY }, response);
  expect(response.statusCode).toBe(200);
  expect(response.body.data).toMatchObject({ orderId: 92, resumed: true, total: 3144, paymentIntentId: 'pi-usd-existing' });
  expect(stripeMock.paymentIntents.create).not.toHaveBeenCalled();
  expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO marketplace_orders|UPDATE marketplace_orders/.test(sql))).toBe(false);
});

test('existing accepted shipping snapshot resumes unchanged even when reviewed pricing is enabled',async()=>{
 const old=process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED='true';
 try{
  const lines=[{product_id:'product-1',quantity:1,unit_price_cents:2500}];
  queueThroughPendings({pendingLineRows:lines,pendings:[{
   id:93,total_cents:3144,shipping_cents:500,shipping_policy_version:0,discount_cents:0,bonus_paid_minor:0,
   tax_cents:144,tax_snapshot:quoteCheckoutTax({lines:[{amountCents:2500,sellerCountry:null}],destination:{country:'US',state:'OH'}}),
   credit_paid_minor:0,fulfillment_method:'shipping',shipping_address:{city:'Springfield',state:'OH',zip:'45501',country:'US',street:'1 Main St',unit:null},
   created_at:new Date().toISOString(),payment_intent_id:'pi-locked',transaction_status:'requires_payment_method',promo_code:null
  }]});
  stripeMock.paymentIntents.retrieve.mockResolvedValueOnce({id:'pi-locked',status:'requires_payment_method',client_secret:'fixture',amount:3144,currency:'usd'});
  const response=res();await controller.createPaymentIntent({user:{id:'customer-1'},body:SHIPPING_BODY},response);
  expect(response.body.data).toMatchObject({orderId:93,resumed:true,shipping:500,total:3144});
  expect(mockQuery.mock.calls.some(([sql])=>sql.includes('pricing_operational_policies'))).toBe(false);
  expect(stripeMock.paymentIntents.create).not.toHaveBeenCalled();
 }finally{if(old===undefined)delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;else process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED=old;}
});

test('new card intent uses reviewed retail shipping and persists the exact policy revision/amount',async()=>{
 const old=process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED='true';
 try{
  const {defaults}=require('../pricing/operationalPolicySpecs/retail_shipping');
  queueThroughPendings({policyRows:[{revision:9,terms:{...defaults,continental_us_base:750}}]});
  mockQuery.mockResolvedValueOnce({rows:[{id:94,cart_id:'cart-1',status:'pending'}]})
   .mockResolvedValueOnce({rows:[{id:900,status:'pending'}]})
   .mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]})
   .mockResolvedValueOnce({rows:[{order_id:1}]}).mockResolvedValueOnce({rows:[],rowCount:1})
   .mockResolvedValueOnce({rows:[]});
  const pi={id:'pi-reviewed',client_secret:'fixture',status:'requires_payment_method',amount:3394};
  stripeMock.paymentIntents.create.mockResolvedValueOnce(pi);stripeMock.paymentIntents.update.mockResolvedValueOnce(pi);
  const response=res();await controller.createPaymentIntent({user:{id:'customer-1'},body:SHIPPING_BODY},response);
  expect(response.body.data).toMatchObject({orderId:94,shipping:750,total:3394});
  expect(stripeMock.paymentIntents.create.mock.calls[0][0].amount).toBe(3394);
  const insert=mockQuery.mock.calls.find(([sql])=>sql.includes('INSERT INTO marketplace_orders'));
  expect(insert[0]).toContain('shipping_policy_version');expect(insert[1][5]).toBe(750);expect(insert[1].at(-1)).toBe(9);
 }finally{if(old===undefined)delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;else process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED=old;}
});
test('changed other pending terms plus changed shipping preserve original order and return explicit scoped cancellation recovery',async()=>{
 const old=process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED='true';
 try{
  const {defaults}=require('../pricing/operationalPolicySpecs/retail_shipping');
  queueThroughPendings({pendingLineRows:[{product_id:'product-1',quantity:1,unit_price_cents:2500}],pendings:[{
   id:95,total_cents:3144,shipping_cents:500,shipping_policy_version:0,discount_cents:0,bonus_paid_minor:100 /* differs from currently authorized tender */,tax_cents:144,
   tax_snapshot:quoteCheckoutTax({lines:[{amountCents:2500,sellerCountry:null}],destination:{country:'US',state:'OH'}}),credit_paid_minor:0,fulfillment_method:'shipping',
   shipping_address:{city:'Springfield',state:'OH',zip:'45501',country:'US',street:'1 Main St',unit:null},created_at:new Date().toISOString(),
   payment_intent_id:'pi-existing',transaction_status:'requires_payment_method',promo_code:null
  }]});
  mockQuery.mockResolvedValueOnce({rows:[{revision:9,terms:{...defaults,continental_us_base:750}}]});
  const response=res();await controller.createPaymentIntent({user:{id:'customer-1'},body:SHIPPING_BODY},response);
  expect(response.statusCode).toBe(409);expect(response.body).toMatchObject({code:'checkout_shipping_terms_changed',pendingOrderId:95});
  expect(stripeMock.paymentIntents.create).not.toHaveBeenCalled();expect(mockQuery.mock.calls.some(([sql])=>/INSERT INTO marketplace_orders|UPDATE marketplace_orders/.test(sql))).toBe(false);
 }finally{if(old===undefined)delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;else process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED=old;}
});
