'use strict';

// POST /delivery/quote: an overweight package must be a 400 with the
// delivery_weight_exceeds_package_limit code, not a 500. The pricing code
// used to throw a plain Error carrying .status = 400, which the error
// handler ignores for non-AppError errors, so the quote path returned 500.
const express = require('express');
const request = require('supertest');
const { errorHandler } = require('../middleware/errorHandler');

jest.mock('../controllers/geoController',()=>({...jest.requireActual('../controllers/geoController'),geocodeAddress:jest.fn()}));
jest.mock('../db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('../services/deliveryJobStopsService',()=>({...jest.requireActual('../services/deliveryJobStopsService'),ensureJobStops:jest.fn().mockResolvedValue([])}));
const pool = require('../db');
const localDelivery = require('../controllers/localDeliveryController');

const USER_ID = '00000000-0000-4000-8000-000000000123';

function buildApp(user = { id: USER_ID }) {
  const app = express();
  app.use((req, _res, next) => {
    req.user = user;
    next();
  });
  app.post('/delivery/quote', express.json(), localDelivery.quote);
  app.get('/delivery/sources/:type/:id/:leg',localDelivery.getSourceDelivery);
  app.post('/delivery/estimate', express.json(), localDelivery.estimate);
  app.post('/delivery/public-estimate', express.json(), localDelivery.publicEstimate);
  app.post('/delivery/create', express.json(), localDelivery.create);
  app.use(errorHandler);
  return app;
}

function stop(address, lat, lng) {
  return { address, city: 'Springfield', state: 'OH', country: 'US', lat, lng };
}

function payload(overrides = {}) {
  const now = Date.now();
  const iso = (ms) => new Date(now + ms).toISOString();
  return {
    origin: stop('1 W Main St', 39.9242, -83.8088),
    destination: stop('2 E High St', 39.953, -83.81),
    packageType: 'small',
    weightLbs: 5,
    serviceLevel: 'standard',
    pieces: 1,
    dimensions: { lengthIn: 10, widthIn: 8, heightIn: 6 },
    contentsCategory: 'general',
    declaredValueCents: 5000,
    fragile: false,
    perishable: false,
    handlingRequirements: {},
    originContact: { name: 'Ana', phone: '+19375550101', instructions: '' },
    destinationContact: { name: 'Ben', phone: '+19375550102', instructions: '' },
    pickupWindow: { start: iso(3600000), end: iso(7200000) },
    deliveryWindow: { start: iso(10800000), end: iso(14400000) },
    proofPreference: 'recipient_confirmation',
    ...overrides,
  };
}

let liveQuoteHash;
let liveQuote;
let insertCount;
let pricingPolicy;

beforeEach(() => {
  // Stateful stand-in for delivery_quotes: a SELECT on request_hash finds
  // the row only when an identical quote was already inserted, and each
  // INSERT mints a new id. This is what lets the dedupe tests below tell a
  // reused quote apart from a duplicate row.
  liveQuoteHash = null;
  liveQuote = null;
  insertCount = 0;
  pricingPolicy=null;
  pool.query.mockImplementation(async (sql, params) => {
    if(sql.includes('FROM pricing_operational_policies'))return {rows:pricingPolicy?[pricingPolicy]:[]};
    if (/^\s*SELECT/i.test(sql) && sql.includes('FROM delivery_quotes')) {
      return {
        rows: params?.[1] && params[1] === liveQuoteHash
          ? [liveQuote]
          : [],
      };
    }
    if (/^\s*INSERT INTO delivery_quotes/i.test(sql)) {
      liveQuoteHash = params?.[1];
      insertCount += 1;
      liveQuote={id:98+insertCount,request_hash:params[1],input_snapshot:JSON.parse(params[2]),price_snapshot:JSON.parse(params[3]),customer_total_cents:params[4],driver_payout_cents:params[5],currency:params[6],pricing_version:params[7],expires_at:params[8]};
      return {rows:[liveQuote]};
    }
    return { rows: [] };
  });
});

function insertCalls() {
  return pool.query.mock.calls.filter(([sql]) => /^\s*INSERT INTO delivery_quotes/i.test(sql));
}

afterEach(() => {
  jest.clearAllMocks();
});

test('returns 400 for a weight above the size cap', async () => {
  const res = await request(buildApp())
    .post('/delivery/quote')
    .send(payload({ weightLbs: 30 }));

  expect(res.status).toBe(400);
  expect(res.body.code).toBe('delivery_weight_exceeds_package_limit');
});

test('prices a valid short standard small delivery', async () => {
  const res = await request(buildApp())
    .post('/delivery/quote')
    .send(payload());

  expect(res.status).toBe(200);
  expect(res.body.success).toBe(true);
  expect(res.body.quote.id).toBe(99);
  expect(res.body.quote.pricing.cents.customerTotal).toBe(1799);
});

// Domain 9 item 2: the request hash was computed but never looked up, so an
// identical re-price inserted a duplicate delivery_quotes row every time.
// A second identical quote must reuse the live row instead.
test('a second identical quote reuses the live quote instead of inserting a duplicate row', async () => {
  // One body object for both requests: the hash covers the pickup/delivery
  // windows, and a fresh payload() per request would move them.
  const body = payload();
  const first = await request(buildApp())
    .post('/delivery/quote')
    .send(body);
  expect(first.status).toBe(200);
  expect(first.body.quote.id).toBe(99);

  const second = await request(buildApp())
    .post('/delivery/quote')
    .send(body);
  expect(second.status).toBe(200);
  expect(second.body.success).toBe(true);
  expect(second.body.quote.id).toBe(99);
  expect(second.body.quote.requestHash).toBe(first.body.quote.requestHash);
  expect(insertCalls()).toHaveLength(1);
});

test('a changed quote still inserts a new row', async () => {
  const first = await request(buildApp())
    .post('/delivery/quote')
    .send(payload());
  expect(first.status).toBe(200);
  expect(first.body.quote.id).toBe(99);

  const second = await request(buildApp())
    .post('/delivery/quote')
    .send(payload({ weightLbs: 10 }));
  expect(second.status).toBe(200);
  expect(second.body.quote.id).toBe(100);
  expect(insertCalls()).toHaveLength(2);
});


test('reviewed delivery policy pins existing quote price and payout across policy changes, estimates and actual create use exact authority',async()=>{
 const env=process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;
 try{
  delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;
  const app=buildApp(),body=payload();
  const old=await request(app).post('/delivery/quote').send(body);
  expect(old.body.quote.pricing.cents.customerTotal).toBe(1799);
  expect(old.body.quote.pricing.pricingVersion).toBe('local-delivery-v1');
  process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED='true';
  const defaults=require('../pricing/operationalPolicySpecs/local_delivery').defaults;
  pricingPolicy={revision:7,terms:{...defaults,minimumFareCents:2000,baseFareCents:1000,driverShareBps:7000,driverMinimumCents:1300,smallMaxWeightLbs:20,quoteTtlMinutes:10,demandBps:12000}};
  const same=await request(app).post('/delivery/quote').send(body);
  expect(same.body.quote.id).toBe(old.body.quote.id);
  expect(same.body.quote.pricing).toEqual(old.body.quote.pricing);
  const estimate=await request(app).post('/delivery/estimate').send(body);
  expect(estimate.status).toBe(200);expect(estimate.body.estimate.pricing.cents.customerTotal).toBe(2299);
  expect(estimate.body.estimate.sizePrices.small.packageLimitLbs).toBe(20);
  const publicEstimate=await request(app).post('/delivery/public-estimate').send(body);
  expect(publicEstimate.status).toBe(200);expect(publicEstimate.body.estimate.pricing.cents).toEqual({customerTotal:2299});
  expect(publicEstimate.body.estimate.sizePrices.small.packageLimitLbs).toBe(20);
  const tooHeavy=await request(app).post('/delivery/quote').send({...body,weightLbs:21});
  expect(tooHeavy.status).toBe(400);expect(tooHeavy.body.code).toBe('delivery_weight_exceeds_package_limit');
  const reviewedBody={...body,weightLbs:6},reviewed=await request(app).post('/delivery/quote').send(reviewedBody);
  expect(reviewed.status).toBe(200);expect(reviewed.body.quote.pricing).toMatchObject({pricingVersion:'local-delivery-v1/op-7',operationalPolicyVersion:7,cents:{customerTotal:2299,driverPayout:1400},quoteTtlMinutes:10});
  expect(liveQuote.pricing_version).toBe('local-delivery-v1/op-7');
  expect(Date.parse(liveQuote.expires_at)-Date.now()).toBeLessThanOrEqual(600000);
  pricingPolicy={revision:8,terms:{...pricingPolicy.terms,minimumFareCents:3000,driverShareBps:9000}};
  let inserted=null;
  const query=jest.fn(async(sql,args)=>{
   if(sql.includes('INSERT INTO delivery_request_idempotency'))return {rows:[{customer_user_id:USER_ID}]};
   if(sql.includes('SELECT * FROM delivery_quotes'))return {rows:[liveQuote]};
   if(sql.includes('INSERT INTO delivery_jobs')){inserted=args;return {rows:[{id:123,customer_user_id:USER_ID,reference:args[0],customer_total_cents:args[22],driver_payout_cents:args[23],status:'posted'}]};}
   if(sql.includes('INSERT INTO delivery_events'))return {rows:[{id:1}]};
   return {rows:[]};
  });
  pool.connect.mockResolvedValue({query,release:jest.fn()});
  const created=await request(app).post('/delivery/create').set('Idempotency-Key','fixture-review-create').send({...reviewedBody,quoteId:reviewed.body.quote.id});
  expect(created.status).toBe(201);expect(inserted[22]).toBe(2299);expect(inserted[23]).toBe(1400);
  expect(JSON.parse(inserted[21])).toMatchObject({pricingVersion:'local-delivery-v1/op-7',operationalPolicyVersion:7});
  expect(query.mock.calls.some(([sql])=>sql.includes('pricing_operational_policies'))).toBe(false);
 }finally{if(env===undefined)delete process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED;else process.env.OXSTEED_OPERATIONAL_PRICING_ENABLED=env;}
});

test('linked seller courier uses exact source addresses and own quote, then atomically binds without charging or completing source',async()=>{
 const old=process.env.DELIVERY_SOURCE_BINDINGS_ENABLED;
 try{
  const buyer='00000000-0000-4000-8000-000000000124';
  const src={type:'marketplace_suborder',id:'101',leg:'dispatch'};
  const body=payload({source:src});
  const app=buildApp(),geo=require('../controllers/geoController').geocodeAddress;
  const location=address=>address.startsWith('1 W Main St')?{lat:39.9242,lng:-83.8088,addressLine1:'1 W Main St',city:'Springfield',state:'OH',country:'USA',zip:'45501'}:{lat:39.953,lng:-83.81,addressLine1:'2 E High St',city:'Springfield',state:'OH',country:'United States',zip:'45502'};
  geo.mockImplementation(async address=>location(address));
  const mockQuery=pool.query.getMockImplementation();
  const order={id:1,customer_id:buyer,status:'paid',currency_code:'USD',fulfillment_method:'shipping',total_cents:5000,shipping_address:{street:'2 E High St',city:'Springfield',state:'OH',country:'US',zip:'45502'}};
  const row={id:101,order_id:1,total_cents:5000,seller_business_id:1,current_owner:USER_ID,seller_owner_id:USER_ID,status:'paid',currency_code:'USD',manual_paid_minor:0,address_street:'1 W Main St',address_city:'Springfield',address_state:'OH',address_country:'US',address_zip:'45501'};
  const sourceQuery=(sql)=>{
   if(sql.includes('SELECT o.* FROM marketplace_orders')) return {rows:[order]};
   if(sql.includes('SELECT s.*, b.user_id')) return {rows:[row]};
   if(sql.includes('FROM marketplace_transactions WHERE')) return {rows:[{id:1,status:'succeeded',currency:'USD',amount_cents:5000,refunded_amount_cents:0,payment_intent_id:'pi_synthetic'}]};
   if(sql.includes(' AS single_child')) return {rows:[{single_child:true,has_items:true,physical:true,no_refund:true,no_chargeback:true}]};
   if(sql.includes('FROM marketplace_credit_allocations')) return {rows:[]};
   if(sql.includes('AS found')&&sql.includes('oxsteed_credit_holds')) return {rows:[{found:false}]};
   if(sql.includes('FROM delivery_source_bindings x JOIN delivery_jobs')) return {rows:[]};
   return null;
  };
  pool.query.mockImplementation(async(sql,args)=>sourceQuery(sql)||mockQuery(sql,args));
  delete process.env.DELIVERY_SOURCE_BINDINGS_ENABLED;
  expect((await request(app).post('/delivery/quote').send(body)).status).toBe(409);
  expect(insertCalls()).toHaveLength(0);
  process.env.DELIVERY_SOURCE_BINDINGS_ENABLED='true';
  expect((await request(app).get('/delivery/sources/marketplace_suborder/101/dispatch')).body.source.canRequest).toBe(true);
  expect((await request(buildApp({id:buyer})).post('/delivery/quote').send(body)).status).toBe(404);
  const standalone=await request(app).post('/delivery/quote').send({...body,source:undefined});
  expect(standalone.status).toBe(200);
  geo.mockImplementation(async address=>({...location(address),zip:'99999'}));
  const wrongPostal=await request(app).post('/delivery/quote').send(body);
  expect(wrongPostal.status).toBe(409);expect(wrongPostal.body.code).toBe('delivery_source_ineligible');
  geo.mockImplementation(async address=>({...location(address),addressLine1:'Different Street'}));
  expect((await request(app).post('/delivery/quote').send(body)).status).toBe(409);
  geo.mockImplementation(async address=>location(address));
  const quote=await request(app).post('/delivery/quote').send({...body,origin:{...body.origin,lat:0,lng:0,display:'forged'}});
  expect(quote.status).toBe(200);
  expect(quote.body.quote.origin.lat).toBe(body.origin.lat);
  expect(geo.mock.calls.some(([address])=>address.includes('45501'))).toBe(true);
  expect(geo.mock.calls.every(([address])=>!address.includes('forged'))).toBe(true);
  expect(quote.body.quote.requestHash).not.toBe(standalone.body.quote.requestHash);
  const query=jest.fn(async(sql,args)=>{
    const sourceResult=sourceQuery(sql);if(sourceResult)return sourceResult;
    if(sql.includes('INSERT INTO delivery_request_idempotency'))return {rows:[{customer_user_id:USER_ID}]};
    if(sql.includes('SELECT * FROM delivery_quotes'))return {rows:[liveQuote]};
    if(sql.includes('INSERT INTO delivery_jobs'))return {rows:[{id:123,customer_user_id:USER_ID,reference:args[0],customer_total_cents:args[22],driver_payout_cents:args[23],status:'posted'}]};
    if(sql.includes('INSERT INTO delivery_source_bindings'))return {rows:[{delivery_job_id:123}]};
    if(sql.includes('INSERT INTO delivery_events'))return {rows:[{id:1}]};
    return {rows:[]};
  });
  pool.connect.mockResolvedValue({query,release:jest.fn()});
  const accepted={...body,origin:quote.body.quote.origin,destination:quote.body.quote.destination,quoteId:quote.body.quote.id};
  const changed=await request(app).post('/delivery/create').set('Idempotency-Key','source-omitted').send({...accepted,source:undefined});
  expect(changed.status).toBe(409);expect(changed.body.code).toBe('delivery_quote_mismatch');
  query.mockClear();
  const created=await request(app).post('/delivery/create').set('Idempotency-Key','source-exact').send(accepted);
  expect(created.status).toBe(201);
  const sql=query.mock.calls.map(([s])=>s);
  expect(sql.findIndex(s=>s.includes('FOR UPDATE OF o'))).toBeLessThan(sql.findIndex(s=>s.includes('INSERT INTO delivery_jobs')));
  const bindingIndex=sql.findIndex(s=>s.includes('INSERT INTO delivery_source_bindings'));
  expect(bindingIndex).toBeGreaterThan(sql.findIndex(s=>s.includes('INSERT INTO delivery_jobs')));
  expect(bindingIndex).toBeLessThan(sql.lastIndexOf('COMMIT'));
  expect(query.mock.calls[bindingIndex][1]).toEqual([123,'marketplace_suborder','101','dispatch',USER_ID]);
  expect(sql.some(s=>/UPDATE marketplace_orders|INSERT INTO delivery_payments/.test(s))).toBe(false);
 }finally{if(old===undefined)delete process.env.DELIVERY_SOURCE_BINDINGS_ENABLED;else process.env.DELIVERY_SOURCE_BINDINGS_ENABLED=old;}
});

test('procurement owner uses exact pinned contact and route, separate quote then atomic binding',async()=>{
 const procurement=require('../services/procurementDeliverySource');
 const prior=jest.spyOn(procurement,'loadSource');
 const src={type:'procurement_delivery_order',id:'44',leg:'dispatch'};
 const body=payload({source:src,proofPreference:'pin'});
 const context={origin:{...body.origin,postalCode:'45501'},destination:{...body.destination,postalCode:'45502'},procurementContacts:{originContact:body.originContact,destinationContact:body.destinationContact},procurementRevision:['10','20','30','40',8,'2027-01-01']};
 const geo=require('../controllers/geoController').geocodeAddress;geo.mockImplementation(async address=>address.startsWith('1 W Main St')?{lat:39.9242,lng:-83.8088}:{lat:39.953,lng:-83.81});
 prior.mockImplementation(async(_db,_source,actor)=>{if(actor!==USER_ID)throw Object.assign(new (require('../utils/appError'))('Source not found',404,'delivery_source_not_found'));return context;});
 try{
  const app=buildApp();
  expect((await request(app).post('/delivery/quote').send({...body,proofPreference:'photo'})).status).toBe(409);
  expect((await request(app).post('/delivery/quote').send({...body,destinationContact:{...body.destinationContact,phone:'6145559999'}})).status).toBe(409);
  expect(insertCalls()).toHaveLength(0);
  const quote=await request(app).post('/delivery/quote').send(body);expect(quote.status).toBe(200);
  expect(geo.mock.calls.some(([address])=>address.includes('45501'))).toBe(true);
  const query=jest.fn(async(sql,args)=>{
   if(sql.includes('INSERT INTO delivery_request_idempotency'))return {rows:[{customer_user_id:USER_ID}]};
   if(sql.includes('SELECT * FROM delivery_quotes'))return {rows:[liveQuote]};
   if(sql.includes('INSERT INTO delivery_jobs'))return {rows:[{id:123,customer_user_id:USER_ID,reference:args[0],customer_total_cents:args[22],driver_payout_cents:args[23],status:'posted'}]};
   if(sql.includes('INSERT INTO delivery_source_bindings'))return {rows:[{delivery_job_id:123}]};
   if(sql.includes('INSERT INTO delivery_events'))return {rows:[{id:1}]};
   return {rows:[]};
  });
  pool.connect.mockResolvedValue({query,release:jest.fn()});
  const accepted={...body,origin:quote.body.quote.origin,destination:quote.body.quote.destination,quoteId:quote.body.quote.id};
  const changed=await request(app).post('/delivery/create').set('Idempotency-Key','procurement-omitted').send({...accepted,source:undefined});
  expect(changed.status).toBe(409);
  const created=await request(app).post('/delivery/create').set('Idempotency-Key','procurement-exact').send(accepted);
  expect(created.status).toBe(201);expect(prior.mock.calls.some(call=>call[3]?.lock===true)).toBe(true);
  const bind=query.mock.calls.find(([sql])=>sql.includes('INSERT INTO delivery_source_bindings'));
  expect(bind[1]).toEqual([123,'procurement_delivery_order','44','dispatch',USER_ID]);
  expect(query.mock.calls.some(([sql])=>/UPDATE purchase_orders|UPDATE inventory_allocations|INSERT INTO delivery_payments/.test(sql))).toBe(false);
 }finally{prior.mockRestore();}
});

test('marketplace source picker runs actual business owner scope gate before exact service query',async()=>{
 const layer=require('../routes/localDelivery').stack.find(l=>l.route?.path==='/marketplace-sources/:businessId');
 const gate=layer.route.stack.map(x=>x.handle).find(fn=>fn.scopeGate?.kind==='business');
 expect(gate.scopeGate).toEqual({kind:'business',detail:'owner'});
 const app=express();let actorRole='owner';
 app.use((req,res,next)=>{req.user={id:USER_ID};next();});
 app.get('/marketplace-sources/:businessId',gate,localDelivery.listMarketplaceSources);app.use(errorHandler);
 const previous=process.env.DELIVERY_SOURCE_BINDINGS_ENABLED;
 process.env.DELIVERY_SOURCE_BINDINGS_ENABLED='true';
 try{
  pool.query.mockImplementation(async(sql,args)=>{
   if(sql.includes('AS effective_role'))return {rows:args[0]===4?[{id:4,owner_id:USER_ID,effective_role:actorRole,is_active:true}]:[]};
   if(sql.includes('FROM marketplace_suborders s JOIN businesses b'))return {rows:[{id:101}]};
   return {rows:[]};
  });
  const allowed=await request(app).get('/marketplace-sources/4');expect(allowed.status).toBe(200);expect(allowed.body.sources).toEqual([{id:'101'}]);expect(allowed.headers['cache-control']).toBe('no-store');
  const calls=()=>pool.query.mock.calls.filter(([sql])=>sql.includes('FROM marketplace_suborders s JOIN businesses b'));
  expect(calls()).toHaveLength(1);expect(calls()[0][1]).toEqual(['4',USER_ID].map((v,i)=>i===0?4:v));
  actorRole='manager';expect((await request(app).get('/marketplace-sources/4')).status).toBe(403);
  expect((await request(app).get('/marketplace-sources/5')).status).toBe(404);
  expect(calls()).toHaveLength(1);
 }finally{if(previous===undefined)delete process.env.DELIVERY_SOURCE_BINDINGS_ENABLED;else process.env.DELIVERY_SOURCE_BINDINGS_ENABLED=previous;}
});
