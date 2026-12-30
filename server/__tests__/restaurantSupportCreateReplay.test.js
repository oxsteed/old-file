'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { errorHandler } = require('../middleware/errorHandler');
const ctrl = require('../controllers/restaurantSupportController');

const CUSTOMER = '00000000-0000-4000-8000-000000000123';
const OTHER = '00000000-0000-4000-8000-000000000124';
const KEY = '00000000-0000-4000-8000-000000000555';
const original = { orderId: 77, issueType: 'missing_item', description: 'Synthetic missing dish', requestedResolution: 'partial_refund', requestedRefundAmountCents: 125 };
const legacy = {
  id: '9001', public_case_number: 'RS-SYNTHETIC-PRIVATE', order_id: '77', restaurant_id: '5',
  customer_user_id: CUSTOMER, issue_type: 'missing_item', issue_subtype: null,
  title: 'missing item', description: original.description, source: 'customer_app', language: 'en',
  customer_locale: null, country_code: 'US', currency_code: 'USD', requested_resolution: 'partial_refund',
  requested_refund_amount_cents: 125, owner_type: 'restaurant', status: 'awaiting_restaurant',
  metadata: { lowerTrust: false, customerAppVersion: null }, client_request_id: KEY,
  due_at: '2026-01-01T00:00:00Z',
};
function app(actor = CUSTOMER) {
  const a = express(); a.use(express.json());
  a.use((req, _res, next) => { req.user = { id: actor, preferred_language: 'en' }; next(); });
  a.post('/cases', ctrl.createCase); a.use(errorHandler); return a;
}
function conflictFixture(row=legacy, actor=CUSTOMER) {
  mockQuery.mockImplementation(async (sql, params) => {
    if (/FROM food_orders fo/.test(sql)) return { rows: [{
      id: String(params[0]), restaurant_id: String(params[0])==='79'?'6':'5', customer_id: actor,
      total_cents: 2000, currency_code:'USD', status:'completed', metadata:{},
    }] };
    if (/FROM food_restaurants/.test(sql)) return { rows: [{id:String(params[0]),address_country:'US',currency_code:'USD'}] };
    if (/FROM food_order_items/.test(sql)) return {rows:[]};
    if (/INSERT INTO restaurant_support_cases/.test(sql)) return {rows:[]};
    if (/FROM restaurant_support_cases WHERE client_request_id/.test(sql)) {
      // Model PostgreSQL's globally unique key conflict and any additional
      // actor / tenant predicates explicitly present in the replay SELECT.
      if (/customer_user_id\s*=\s*\$2/.test(sql) && row.customer_user_id!==params[1])return {rows:[]};
      if (/restaurant_id\s*=\s*\$3/.test(sql) && String(row.restaurant_id)!==String(params[2]))return {rows:[]};
      if (/order_id IS NOT DISTINCT FROM \$4/.test(sql) && String(row.order_id)!==String(params[3]))return {rows:[]};
      return {rows:[row]};
    }
    throw Error('Unexpected query in replay path: '+sql);
  });
}
const send=(actor,body,key=KEY)=>request(app(actor)).post('/cases').set('Idempotency-Key',key).send(body);
beforeEach(resetMocks);

test('foreign actor collision is a generic conflict, not a case record disclosure',async()=>{
 conflictFixture(legacy,OTHER);
 const res=await send(OTHER,{restaurantId:5,issueType:'other',description:'Synthetic other actor report'});
 expect(res.status).toBe(409);
 expect(JSON.stringify(res.body)).not.toContain(legacy.public_case_number);
 expect(JSON.stringify(res.body)).not.toContain(CUSTOMER);
 expect(res.body.case).toBeUndefined();
});
test.each([
 ['changed order',{orderId:78}],
 ['changed derived restaurant',{orderId:79}],
 ['changed issue',{issueType:'wrong_item'}],
 ['changed description',{description:'Synthetic different report'}],
 ['changed resolution',{requestedResolution:'refund'}],
 ['changed requested amount',{requestedRefundAmountCents:126}],
])('same actor %s conflicts without revealing the previous case',async(_label,change)=>{
 conflictFixture();
 const res=await send(CUSTOMER,{...original,...change});
 expect(res.status).toBe(409); expect(res.body.case).toBeUndefined();
});
test('exact legacy order-only replay remains 200 without duplicate side effects',async()=>{
 conflictFixture();
 const res=await send(CUSTOMER,original);
 expect(res.status).toBe(200);expect(String(res.body.case.id)).toBe('9001');
 expect(mockQuery.mock.calls).toHaveLength(5);
 expect(mockQuery.mock.calls.some(([sql])=>/INSERT INTO restaurant_support_case_(messages|events|assignments)/.test(sql))).toBe(false);
});
test('explicit restaurant must agree with the authorized order-derived restaurant',async()=>{
 conflictFixture();
 const res=await send(CUSTOMER,{...original,restaurantId:6});
 expect(res.status).toBe(400);expect(res.body.case).toBeUndefined();
 expect(mockQuery.mock.calls.some(([sql])=>/INSERT INTO restaurant_support_cases/.test(sql))).toBe(false);
});

test('legacy no-order same actor replay accepts both snake case and body UUID key',async()=>{
 const row={...legacy,order_id:null,metadata:{lowerTrust:true,customerAppVersion:null}};
 conflictFixture(row);
 const {orderId,...body}=original;
 const res=await request(app()).post('/cases').send({
   restaurant_id:5,issue_type:body.issueType,description:body.description,
   requested_resolution:body.requestedResolution,requested_refund_amount_cents:body.requestedRefundAmountCents,
   client_request_id:KEY,
 });
 expect(res.status).toBe(200);expect(res.body.case.id).toBe(row.id);
 expect(mockQuery.mock.calls.some(([sql])=>/order_id IS NOT DISTINCT FROM/.test(sql))).toBe(true);
});
test('legacy cause cannot be proven, and conflicting alias is not ignored',async()=>{
 conflictFixture();
 const res=await send(CUSTOMER,{...original,cause:'Synthetic delivery cause'});
 expect(res.status).toBe(409);expect(res.body.case).toBeUndefined();
 mockQuery.mockClear();
 const mismatch=await send(CUSTOMER,{...original,restaurantId:'',restaurant_id:6});
 expect(mismatch.status).toBe(400);expect(mockQuery.mock.calls.some(([sql])=>/INSERT INTO restaurant_support_cases/.test(sql))).toBe(false);
});
test('mismatch and inaccessible collision have the same generic response',async()=>{
 conflictFixture(legacy,OTHER);
 const foreign=await send(OTHER,{restaurantId:5,issueType:'other',description:'Synthetic other'});
 resetMocks(); conflictFixture();
 const changed=await send(CUSTOMER,{...original,description:'Synthetic changed'});
 expect(foreign.status).toBe(409);expect(changed.status).toBe(409);
 expect({code:foreign.body.code,error:foreign.body.error,status:foreign.body.status}).toEqual({code:changed.body.code,error:changed.body.error,status:changed.body.status});
 expect(foreign.body.code).toBe('support_request_conflict');
});

function creationFixture() {
 const rows=new Map(), inserts=[], sideEffects={messages:0,events:0,assignments:0,notifications:0};
 let committedResolve;
 const committed=new Promise(r=>{committedResolve=r;});
 // Model the global partial unique index: conflicting INSERT is blocked
 // until first transaction writes its case-owned side effects, then returns
 // no row. Independent request promises can reach the INSERT concurrently.
 mockQuery.mockImplementation(async(sql,params)=>{
  if(/FROM food_orders fo/.test(sql))return {rows:[{id:String(params[0]),restaurant_id:'5',customer_id:CUSTOMER,total_cents:2000,currency_code:'USD',metadata:{}}]};
  if(/FROM food_restaurants/.test(sql))return {rows:[{id:String(params[0]),address_country:'US',currency_code:'USD'}]};
  if(/FROM food_order_items/.test(sql))return {rows:[]};
  if(/INSERT INTO restaurant_support_cases/.test(sql)){
   const key=params[28];
   if(key&&rows.has(key)){await committed;return {rows:[]};}
   const row={
    id:String(9001+inserts.length),public_case_number:params[0],order_id:params[1],restaurant_id:params[2],customer_user_id:params[3],
    issue_type:params[4],issue_subtype:params[5],title:params[6],description:params[7],status:params[8],owner_type:params[11],
    source:params[12],language:params[13],customer_locale:params[14],country_code:params[15],currency_code:params[16],
    requested_resolution:params[17],requested_refund_amount_cents:params[18],due_at:params[26],metadata:JSON.parse(params[27]),client_request_id:key,
   };
   inserts.push(row); if(key)rows.set(key,row);return {rows:[row]};
  }
  if(/FROM restaurant_support_cases WHERE client_request_id/.test(sql)){
   const row=rows.get(params[0]);return {rows: row && row.customer_user_id===params[1] && String(row.restaurant_id)===String(params[2]) && String(row.order_id)===String(params[3])?[row]:[]};
  }
  if(/INSERT INTO restaurant_support_case_messages/.test(sql)){sideEffects.messages++;return {rows:[{id:1}]};}
  if(/INSERT INTO restaurant_support_case_events/.test(sql)){sideEffects.events++;return {rows:[]};}
  if(/INSERT INTO restaurant_support_case_assignments/.test(sql)){sideEffects.assignments++;return {rows:[]};}
  if(/INSERT INTO restaurant_support_notification_events/.test(sql)){sideEffects.notifications++;if(sideEffects.notifications===2)committedResolve();return {rows:[]};}
  throw Error('Unexpected query in synthetic transaction fixture: '+sql);
 });
 return {rows,inserts,sideEffects};
}

test('concurrent same actor and exact key create once, replay once, and side effects only once',async()=>{
 const fixture=creationFixture();
 const payload={...original,cause:'Synthetic delivery cause',appVersion:'fixture-1'};
 const responses=await Promise.all([send(CUSTOMER,payload),send(CUSTOMER,payload)]);
 expect(responses.map(r=>r.status).sort()).toEqual([200,201]);
 expect(responses[0].body.case.id).toBe(responses[1].body.case.id);
 expect(fixture.inserts).toHaveLength(1);
 expect(fixture.sideEffects).toEqual({messages:1,events:2,assignments:1,notifications:2});
 const stored=fixture.inserts[0].metadata;
 expect(stored.creationIntentHash).toMatch(/^[a-f0-9]{64}$/);
 expect(JSON.stringify(stored)).not.toContain(payload.cause);
 expect(JSON.stringify(stored)).not.toContain(payload.description);
 // Mutations to lifecycle data do not change creation intent.
 fixture.inserts[0].status='resolved';fixture.inserts[0].owner_type='shared';
 const replay=await send(CUSTOMER,{...payload,restaurantId:5});
 expect(replay.status).toBe(200);expect(replay.body.case.status).toBe('resolved');
 const changed=await send(CUSTOMER,{...payload,cause:'Different synthetic cause'});
 expect(changed.status).toBe(409);expect(changed.body.case).toBeUndefined();
 const foreign=await send(OTHER,{restaurantId:5,issueType:'missing_item',description:payload.description});
 expect(foreign.status).toBe(409);expect({code:foreign.body.code,error:foreign.body.error,status:foreign.body.status}).toEqual({code:changed.body.code,error:changed.body.error,status:changed.body.status});
 expect(fixture.sideEffects).toEqual({messages:1,events:2,assignments:1,notifications:2});
});

test('optional idempotency key remains optional and does not deduplicate independent requests',async()=>{
 const fixture=creationFixture();
 const body={restaurantId:5,issueType:'missing_item',description:'Synthetic independent no-key case'};
 const first=await request(app()).post('/cases').send(body);
 const second=await request(app()).post('/cases').send(body);
 expect(first.status).toBe(201);expect(second.status).toBe(201);
 expect(first.body.case.id).not.toBe(second.body.case.id);
 expect(fixture.inserts).toHaveLength(2);
 expect(fixture.inserts.every(r=>r.client_request_id===null&&!r.metadata.creationIntentHash)).toBe(true);
});

test('concurrent same-key different actors: only one actor creates, no disclosure to the other',async()=>{
 const fixture=creationFixture();
 const payload={restaurantId:5,issueType:'missing_item',description:'Synthetic same-key collision'};
 const responses=await Promise.all([send(CUSTOMER,payload),send(OTHER,payload)]);
 expect(responses.map(r=>r.status).sort()).toEqual([201,409]);
 const loser=responses.find(r=>r.status===409);
 expect(loser.body.case).toBeUndefined();expect(loser.body.code).toBe('support_request_conflict');
 expect(JSON.stringify(loser.body)).not.toContain(fixture.inserts[0].public_case_number);
 expect(fixture.inserts).toHaveLength(1);
 expect(fixture.sideEffects).toEqual({messages:1,events:2,assignments:1,notifications:2});
});
test('concurrent same actor changed intent conflicts; one case and one side-effect sequence',async()=>{
 const fixture=creationFixture();
 const responses=await Promise.all([send(CUSTOMER,original),send(CUSTOMER,{...original,description:'Synthetic different case'})]);
 expect(responses.map(r=>r.status).sort()).toEqual([201,409]);
 expect(responses.find(r=>r.status===409).body.case).toBeUndefined();
 expect(fixture.inserts).toHaveLength(1);
 expect(fixture.sideEffects).toEqual({messages:1,events:2,assignments:1,notifications:2});
});
test('verified guest order token allows matching signed-in actor replay but does not expose another actor case',async()=>{
 const guestOrder={id:'77',restaurant_id:'5',customer_id:null,metadata:{trackingToken:'synthetic-guest-token'}};
 conflictFixture();
 const base=mockQuery.getMockImplementation();
 mockQuery.mockImplementation((sql,params)=>/FROM food_orders fo/.test(sql)?Promise.resolve({rows:[guestOrder]}):base(sql,params));
 const same=await send(CUSTOMER,{...original,trackingToken:'synthetic-guest-token'});
 expect(same.status).toBe(200);
 const different=await send(OTHER,{...original,trackingToken:'synthetic-guest-token'});
 expect(different.status).toBe(409);expect(different.body.case).toBeUndefined();
 const unverified=await send(CUSTOMER,original);
 expect(unverified.status).toBe(404);expect(unverified.body.case).toBeUndefined();
});

test('partial refund creation rejects excessive minor amount, signed/fractional input, and currency mismatch without side effects',async()=>{
 for(const patch of [{requestedRefundAmountCents:501},{requestedRefundAmountCents:-125},{requestedRefundAmountCents:12.5},{currencyCode:'EUR'}]){
   resetMocks();const fixture=creationFixture();
   const base=mockQuery.getMockImplementation();
   mockQuery.mockImplementation((sql,params)=>/FROM food_orders fo/.test(sql)?Promise.resolve({rows:[{id:'77',restaurant_id:'5',customer_id:CUSTOMER,total_cents:2000,currency_code:'USD',metadata:{refunded_cents:1500}}]}):base(sql,params));
   const res=await send(CUSTOMER,{...original,...patch});
   expect(res.status).toBe(400);
   expect(res.body.code).toBe('invalid_refund_amount');
   expect(fixture.sideEffects).toEqual({messages:0,events:0,assignments:0,notifications:0});
 }
});
