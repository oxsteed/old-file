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
    id:'00000000-0000-4000-8000-000000000777',product_id: 'product-1', product_currency: 'USD', price_cents: 2500, quantity: 1, quantity_available: 3,
    is_active: true, is_available: true,
    affiliate_url: null, business_product_id: null, source_business_id: null,
    ...extra,
  };
}

let queue=[],fixtureItem,fixturePendings,fixtureAttempt,fixtureShippingPolicy;
const responses={
 mockResolvedValueOnce(value){queue.push({value});return this;},
 mockRejectedValueOnce(error){queue.push({error});return this;},
};
function mockCreate(response){
 stripeMock.paymentIntents.create.mockImplementationOnce(async params=>({...response,amount:response.amount??params.amount,currency:'usd',metadata:params.metadata}));
}
function mockUpdate(response){
 stripeMock.paymentIntents.update.mockImplementationOnce(async (_id,params)=>({...response,currency:'usd',metadata:params.metadata}));
}
// D-3170 query sequence: cart lock, cart, items, open manual check,
// pending orders, bonus quote (3), credit balance, then order tx.
function queueThroughPendings({ cart = { id: 'cart-1', currency: 'USD' }, item = itemRow(), pendings = [], pendingLineRows = null, policyRows=null } = {}) {
  fixtureItem=item;fixturePendings=pendings;fixtureShippingPolicy=policyRows||[];
  responses
    .mockResolvedValueOnce({ rows: [] }) // SET lock_timeout
    .mockResolvedValueOnce({ rows: [] }) // advisory lock
    .mockResolvedValueOnce({ rows: [cart] }) // cart
    .mockResolvedValueOnce({ rows: [item] }) // items
    .mockResolvedValueOnce({ rows: [] }) // open manual record
    .mockResolvedValueOnce({ rows: pendings }); // pending orders
  if(pendingLineRows)responses.mockResolvedValueOnce({rows:pendingLineRows});
  responses.mockResolvedValueOnce({ rows: [{ key: 'enabled', value: true }] }) // bonus config
    .mockResolvedValueOnce({ rows: [{ vested: 0, pending: 0 }] }) // bonus lots
    .mockResolvedValueOnce({ rows: [] }) // bonus account
    .mockResolvedValueOnce({ rows: [] }); // credit balance
}

beforeEach(() => {
  resetMocks();queue=[];fixtureAttempt=null;fixtureShippingPolicy=[];
  mockQuery.mockImplementation(async(sql,args)=>{
    // Operational pricing has separate reviewed policies. Shipping's
    // approved terms never stand in for a reviewed return allocation;
    // this fixture intentionally has no independent return policy.
    if(sql.includes('FROM pricing_operational_policies')){
      if(args[0]==='retail_shipping')return {rows:fixtureShippingPolicy};
      if(args[0]==='retail_return_allocation')return {rows:[]};
      throw Error('Unexpected operational policy lookup: '+args[0]);
    }
    // Ordinary personal checkout: explicit negative source-link lookup,
    // not the next unrelated response from the legacy sequential fixture.
    if(sql.includes('FROM marketplace_shared_cart_checkouts WHERE payer_cart_id=$1')||sql.includes('FROM shared_carts WHERE cart_id=$1 AND customer_id IS NOT NULL'))return {rows:[]};
    if(sql.includes("FROM marketplace_order_items l WHERE l.order_id=$1 AND to_jsonb(l)->>'business_variant_id' IS NOT NULL"))return {rows:[]};
    if(sql.includes('SELECT id,quantity_available,reserved_quantity FROM marketplace_products'))return {rows:[{id:fixtureItem.product_id,quantity_available:fixtureItem.quantity_available,reserved_quantity:fixtureItem.reserved_quantity||0}]};
    if(sql.includes('INSERT INTO marketplace_checkout_attempts')){fixtureAttempt={id:'00000000-0000-4000-8000-000000000999',cart_id:args[0],customer_id:args[1],terms_hash:args[2],status:'reserved',created_at:new Date()};return {rows:[fixtureAttempt]};}
    if(sql.includes('UPDATE marketplace_checkout_attempts')&&sql.includes("status='intent_created'")){fixtureAttempt={...fixtureAttempt,provider_payment_intent_id:args[1],status:'intent_created'};return {rows:[fixtureAttempt]};}
    if(sql.includes('UPDATE marketplace_checkout_attempts'))return {rows:[{id:fixtureAttempt.id}]};
    if(sql.includes('SELECT * FROM marketplace_orders')&&sql.includes('checkout_tender_request_hash'))return {rows:fixturePendings.filter(p=>String(p.id)===String(args[0]))};
    if(sql.includes('FROM credit_bonus_spend_allocations'))return {rows:[{amount_minor:100,restored_minor:0,currency_code:'USD'}]};
    if(sql.includes('FROM marketplace_credit_allocations a JOIN marketplace_suborders'))return {rows:[{id:12,seller_business_id:9,suborder_seller:9,suborder_credit:200,amount_minor:200,status:'held',refunded_minor:0,hold_id:'00000000-0000-4000-8000-000000000333',purchase_transaction_id:null}]};
    if(sql.includes('SELECT count(*)::int AS n FROM marketplace_credit_allocations'))return {rows:[{n:1}]};
    if(sql.includes('FROM oxsteed_credit_holds h'))return {rows:[{id:'00000000-0000-4000-8000-000000000333',account_id:11,amount_cents:200,reserved_cents:200,didit_verified_at:new Date()}]};
    if(sql.includes('SELECT o.id FROM marketplace_orders o')&&sql.includes('FOR UPDATE OF o'))return {rows:fixturePendings.some(p=>String(p.id)===String(args[0]))?[{id:args[0]}]:[]};
    if(sql.includes('SELECT id FROM marketplace_transactions WHERE order_id=$1 AND payment_intent_id=$2')&&sql.includes('FOR UPDATE'))return {rows:[{id:123}]};
    if(sql.includes('FROM marketplace_stock_reservations r'))return {rows:[{product_id:fixtureItem.product_id,quantity:fixtureItem.quantity,status:'reserved',quantity_available:fixtureItem.quantity_available,reserved_quantity:fixtureItem.quantity}]};
    const result=queue.shift();if(result?.error)throw result.error;return result?.value??{rows:[],rowCount:0};
  });
  stripeMock.paymentIntents.create.mockReset();
  stripeMock.paymentIntents.update.mockReset();
  stripeMock.paymentIntents.retrieve.mockReset();
});

test('cancels the intent and order when order recording fails after PI creation', async () => {
  const cancel = jest.fn().mockResolvedValue({ id: 'pi_market_1', status: 'canceled' });
  const previousCancel = stripeMock.paymentIntents.cancel;
  stripeMock.paymentIntents.cancel = cancel;
  try {
    queueThroughPendings();
    responses
      .mockResolvedValueOnce({ rows: [{ id: 77, cart_id: 'cart-1', status: 'pending' }] }) // order
      .mockResolvedValueOnce({ rows: [{ id: 900, status: 'pending' }] }) // suborder
      .mockResolvedValueOnce({ rows: [] }) // attribution
      .mockResolvedValueOnce({ rows: [] }) // order item
      .mockResolvedValueOnce({ rows: [{ order_id: 1 }] }) // stock row
      .mockRejectedValueOnce(new Error('stock reserve unavailable'))
      .mockResolvedValueOnce({ rows: [{ id: 77 }] }); // cancel local order
    mockCreate({
      id: 'pi_market_1', client_secret: 'secret', status: 'requires_payment_method', amount: 3144,
    });

    const response = res();
    await controller.createPaymentIntent({ user: { id: 'customer-1' }, body: SHIPPING_BODY }, response);

    expect(response.statusCode).toBe(500);
    expect(cancel).toHaveBeenCalledWith('pi_market_1');
    // Atomic order+tx insert rolled back: no order row exists.
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO marketplace_transactions/.test(sql))).toBe(false);
  } finally {
    if (previousCancel) stripeMock.paymentIntents.cancel = previousCancel;
    else delete stripeMock.paymentIntents.cancel;
  }
});

test('fails closed and cancels the intent when Stripe omits the client secret', async () => {
  const cancel = jest.fn().mockResolvedValue({ id: 'pi_market_missing_secret', status: 'canceled' });
  const previousCancel = stripeMock.paymentIntents.cancel;
  stripeMock.paymentIntents.cancel = cancel;
  try {
    queueThroughPendings();
    mockCreate({
      id: 'pi_market_missing_secret', client_secret: null, status: 'requires_payment_method',
    });

    const response = res();
    await controller.createPaymentIntent({ user: { id: 'customer-1' }, body: SHIPPING_BODY }, response);

    expect(response.statusCode).toBe(503);
    expect(response.body).toEqual(expect.objectContaining({ code: 'payment_intent_unavailable' }));
    expect(cancel).toHaveBeenCalledWith('pi_market_missing_secret');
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
    responses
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
  responses
    .mockResolvedValueOnce({ rows: [{ id: 80, cart_id: 'cart-1', status: 'pending' }] }) // order
      .mockResolvedValueOnce({ rows: [{ id: 900, status: 'pending' }] }) // suborder
    .mockResolvedValueOnce({ rows: [{ program_id: 55, referrer_id: 'helper-1', program_type: 'home_depot' }] })
    .mockResolvedValueOnce({ rows: [] }) // signup attribution lookup
    .mockResolvedValueOnce({ rows: [] }) // order item
    .mockResolvedValueOnce({ rows: [{ order_id: 1 }] }) // stock row
    .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // stock reserve
    .mockResolvedValueOnce({ rows: [] }); // transaction record
  const pi = { id: 'pi_snap_1', client_secret: 'secret', status: 'requires_payment_method', amount: 3144 };
  mockCreate(pi);
  mockUpdate(pi);

  const response = res();
  await controller.createPaymentIntent({ user: { id: 'customer-1' }, body: SHIPPING_BODY }, response);

  expect(response.statusCode).toBe(200);
  expect(response.body.data.pickupCode).toBeUndefined();
  const itemInsert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO marketplace_order_items/.test(sql));
  expect(itemInsert).toBeTruthy();
  expect(itemInsert[1]).toEqual([80, 'product-1', 1, 2500, 2500, 'helper-1', 55, 'referrer', null, 900,'00000000-0000-4000-8000-000000000777',null,null,null]);
});

test('snapshots NULL when no referrer attribution exists', async () => {
  queueThroughPendings({
    item: itemRow({ source: 'homedepot', affiliate_url: 'https://homedepot.example/widget' }),
  });
  responses
    .mockResolvedValueOnce({ rows: [{ id: 81, cart_id: 'cart-1', status: 'pending' }] }) // order
      .mockResolvedValueOnce({ rows: [{ id: 900, status: 'pending' }] }) // suborder
    .mockResolvedValueOnce({ rows: [] }) // signup attribution: none
    .mockResolvedValueOnce({ rows: [] }) // order item
    .mockResolvedValueOnce({ rows: [{ order_id: 1 }] }) // stock row
    .mockResolvedValueOnce({ rows: [], rowCount: 1 }) // stock reserve
    .mockResolvedValueOnce({ rows: [] }); // transaction record
  const pi = { id: 'pi_snap_2', client_secret: 'secret', status: 'requires_payment_method', amount: 3144 };
  mockCreate(pi);
  mockUpdate(pi);

  const response = res();
  await controller.createPaymentIntent({ user: { id: 'customer-1' }, body: SHIPPING_BODY }, response);

  expect(response.statusCode).toBe(200);
  const itemInsert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO marketplace_order_items/.test(sql));
  expect(itemInsert).toBeTruthy();
  expect(itemInsert[1]).toEqual([81, 'product-1', 1, 2500, 2500, null, null, null, null, 900,'00000000-0000-4000-8000-000000000777',null,null,null]);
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
    responses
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
    const pi = { id: 'pi_new', client_secret: 'secret', status: 'requires_payment_method', amount: 3144 };
    mockCreate(pi);
    mockUpdate(pi);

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
  responses.mockResolvedValueOnce({ rows: [{ product_id: 'product-1', quantity: 1, unit_price_cents: 2500 }] });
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
  responses.mockResolvedValueOnce({rows:[{id:94,cart_id:'cart-1',status:'pending'}]})
   .mockResolvedValueOnce({rows:[{id:900,status:'pending'}]})
   .mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[]})
   .mockResolvedValueOnce({rows:[{order_id:1}]}).mockResolvedValueOnce({rows:[],rowCount:1})
   .mockResolvedValueOnce({rows:[]});
  const pi={id:'pi_reviewed',client_secret:'fixture',status:'requires_payment_method',amount:3394};
  mockCreate(pi);mockUpdate(pi);
  const response=res();await controller.createPaymentIntent({user:{id:'customer-1'},body:SHIPPING_BODY},response);
  expect(response.statusCode).toBe(200);
  expect(response.body.data).toMatchObject({orderId:94,shipping:750,total:3394});
  expect(mockQuery.mock.calls.filter(([sql])=>sql.includes('FROM pricing_operational_policies')).map(([,args])=>args))
    .toEqual([['retail_shipping'],['retail_return_allocation']]);
  expect(mockQuery.mock.calls.some(([sql])=>sql.includes('INSERT INTO marketplace_return_allocation_orders'))).toBe(false);
  expect(stripeMock.paymentIntents.create.mock.calls[0][0].amount).toBe(3394);
  expect(stripeMock.paymentIntents.create.mock.calls[0][1].idempotencyKey).toBe('marketplace-checkout-attempt:'+fixtureAttempt.id);
  const insert=mockQuery.mock.calls.find(([sql])=>sql.includes('INSERT INTO marketplace_orders'));
  expect(insert[0]).toContain('shipping_policy_version');expect(insert[1][5]).toBe(750);expect(insert[1].at(-2)).toBe(9);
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
  fixtureShippingPolicy=[{revision:9,terms:{...defaults,continental_us_base:750}}];
  const response=res();await controller.createPaymentIntent({user:{id:'customer-1'},body:SHIPPING_BODY},response);
  expect(response.statusCode).toBe(409);expect(response.body).toMatchObject({code:'checkout_shipping_terms_changed',pendingOrderId:95});
  expect(stripeMock.paymentIntents.create).not.toHaveBeenCalled();expect(mockQuery.mock.calls.some(([sql])=>/INSERT INTO marketplace_orders|UPDATE marketplace_orders/.test(sql))).toBe(false);
 }finally{if(old===undefined)delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;else process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED=old;}
});

test('same wallet-funded checkout reuses exact own held stock and tender, without re-quoting spendable funds',async()=>{
 const body={...SHIPPING_BODY,useBonus:true,bonusAmountMinor:100,useCredit:true,creditAmountMinor:200};
 const hash=require('../services/marketplaceCheckoutAttempts').tenderRequestHash(body);
 const pending={id:96,customer_id:'customer-1',cart_id:'cart-1',currency_code:'USD',total_cents:3144,discount_cents:0,bonus_paid_minor:100,credit_paid_minor:200,
  tax_cents:144,tax_snapshot:quoteCheckoutTax({lines:[{amountCents:2500,sellerCountry:null}],destination:{country:'US',state:'OH'},bonusPaidMinor:100,creditPaidMinor:200}),
  shipping_cents:500,shipping_policy_version:0,fulfillment_method:'shipping',shipping_address:{street:'1 Main St',unit:null,city:'Springfield',state:'OH',zip:'45501',country:'US'},
  pickup_window_start:null,pickup_window_end:null,created_at:new Date().toISOString(),checkout_tender_request_hash:hash,payment_intent_id:'pi_pinned',
  transaction_status:'requires_payment_method',transaction_amount:2844,transaction_currency:'usd',promo_code:null};
 queueThroughPendings({item:itemRow({quantity_available:1,reserved_quantity:1,source_business_id:9}),pendings:[pending],pendingLineRows:[{product_id:'product-1',quantity:1,unit_price_cents:2500,checkout_cart_item_id:'00000000-0000-4000-8000-000000000777'}]});
 stripeMock.paymentIntents.retrieve.mockResolvedValueOnce({id:'pi_pinned',status:'requires_payment_method',client_secret:'secret',amount:2844,currency:'usd',metadata:{cartId:'cart-1',userId:'customer-1'}});
 const response=res();await controller.createPaymentIntent({user:{id:'customer-1'},body},response);
 expect(response.statusCode).toBe(200);
 expect(response.body.data).toMatchObject({resumed:true,orderId:96,bonus_paid_minor:100,credit_paid_minor:200,charge_total:2844});
 expect(stripeMock.paymentIntents.create).not.toHaveBeenCalled();
 const sql=mockQuery.mock.calls.map(([s])=>s);
 expect(sql.some(s=>s.includes('FROM oxsteed_credit_holds h'))).toBe(true);
 expect(sql.some(s=>s.includes('FROM marketplace_stock_reservations r'))).toBe(true);
 expect(sql.some(s=>s.includes('SELECT balance_cents, reserved_cents FROM oxsteed_credit_accounts'))).toBe(false);
});
