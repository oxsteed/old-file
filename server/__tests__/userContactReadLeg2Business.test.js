'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../services/restaurantWorkforceScope',()=>({...jest.requireActual('../services/restaurantWorkforceScope'),context:jest.fn(async()=>null)}));
const {userContactColumns,generateUserId}=require('../security/contactFields');
const shifts=require('../controllers/businessStaffScheduleController'),messaging=require('../controllers/businessMessagingController'),moderation=require('../controllers/businessModerationController');
const stripe=require('../services/businessInvoiceStripeConnectService');
const continuity=require('../services/businessOwner/continuityService');
const listing=require('../services/businessOwner/listingClaimService');
const id=generateUserId(),actor=generateUserId(),email='customer@example.test';
const contact=userContactColumns(id,{email,phone:'+15550100000'});
const other=userContactColumns(actor,{email:'owner@example.test',phone:null});
const row=(prefix,c=contact)=>({[`__uc_${prefix}_id`]:c.id,[`__uc_${prefix}_deleted_at`]:null,[`__uc_${prefix}_email_encrypted`]:c.email_encrypted,[`__uc_${prefix}_email_blind_index`]:c.email_blind_index});
const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
beforeEach(()=>resetMocks());
test('only authorized manager shift roster projects current email; employee own published shift no canonical data',async()=>{
 for(const manager of [true,false]){
  resetMocks();mockQuery.mockResolvedValueOnce({rows:[{id:1,user_id:id,...(manager?row('employee'):{user_email:null})}]});
  const req={params:{businessId:'17'},query:{from:'2026-12-01',to:'2026-12-31'},user:{id:manager?actor:id},businessRole:manager?'manager':'employee',permissions:new Set([manager?'calendar.view_all':'calendar.view_self'])};
  const r=res(),next=jest.fn();await shifts.listShifts(req,r,next);expect(next).not.toHaveBeenCalled();expect(r.json.mock.calls[0][0][0].user_email).toBe(manager?email:null);expect(r.json.mock.calls[0][0][0]).not.toHaveProperty('__uc_employee_id');
  const [sql,params]=mockQuery.mock.calls[0];expect(sql).not.toMatch(/u\.email\b/);expect(sql.includes('email_encrypted')).toBe(manager);if(!manager){expect(sql).toContain('s.published_at IS NOT NULL');expect(params).toContain(id);}
 }
});
test.each(['fresh','replayed','corrupt'])('business conversation %s preserves customer exact matching and current actor replay',async kind=>{
 const key=generateUserId();const req={params:{businessId:'17'},body:{conversation_type:'customer',customer_email:email,customer_name:'Fixture',clientRequestId:key},business:{id:17},user:{id:actor},get:()=>undefined};
 mockQuery.mockImplementation(async sql=>{
  if(sql.includes('SELECT * FROM business_conversations'))return{rows:kind==='replayed'?[{id:'existing',customer_id:id}]:[]};
  if(sql.includes('FROM users'))return{rows:[{...contact,...(kind==='corrupt'?{email_encrypted:other.email_encrypted}:{})}]};
  if(sql.includes('INSERT INTO business_conversations'))return{rows:[{id:'created',customer_id:id}]};
  return{rows:[]};
 });
 const r=res(),next=jest.fn();await messaging.createConversation(req,r,next);
 if(kind==='corrupt'){expect(next).toHaveBeenCalled();expect(mockQuery.mock.calls.some(([s])=>s.includes('INSERT INTO business_conversations'))).toBe(false);}
 else{expect(next).not.toHaveBeenCalled();expect(r.status).toHaveBeenCalledWith(kind==='fresh'?201:200);expect(r.json.mock.calls[0][0].idempotent).toBe(kind==='replayed');}
 const target=mockQuery.mock.calls.find(([s])=>s.includes('FROM users'));if(kind==='replayed')expect(target).toBeUndefined();else{expect(target[0]).not.toMatch(/\bemail\b/);expect(target[1]).toEqual([contact.email_blind_index]);}
});
test('moderation list and stats exact owner contact predicate, actual owner DTO',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{id:17,owner_id:id,...row('owner')}]}).mockResolvedValueOnce({rows:[{total:1}]});
 const r=res();await moderation.listBusinesses({query:{search:email}},r);expect(r.json.mock.calls[0][0].businesses[0].owner_email).toBe(email);
 const [list,stats]=mockQuery.mock.calls;for(const [sql,params] of [list,stats]){expect(sql).not.toMatch(/u\.email\b/);expect(sql).toContain('u.email_blind_index = $2');expect(params[1]).toBe(contact.email_blind_index);}
});
test('ownership and listing review identities use actual bound owners without storage fields',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{id:1,...row('from',contact),...row('to',other)}]}).mockResolvedValueOnce({rows:[{id:2,...row('claimant',contact)}]});
 const t=await continuity.adminQueue();expect(t.transfers[0]).toEqual({id:1,from_email:email,to_email:other.email});
 const l=await listing.queue();expect(l.claims[0]).toEqual({id:2,claimant_email:email});
});
test('invoice webhook refuses corrupt current payer before Connect or payment mutation',async()=>{
 const invoice={id:51,user_id:actor,client_email:email,stripe_payment_intent_id:'pi_fixture',status:'sent',total:'10',amount_paid:'0',currency_code:'USD'};
 const query=jest.fn().mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[invoice]}).mockResolvedValueOnce({rows:[{...contact,email_encrypted:other.email_encrypted}]});
 await expect(stripe.applyBusinessInvoicePaymentFromWebhook({query},{id:'pi_fixture',metadata:{business_invoice_payment:'true',invoice_id:51,payer_id:id}})).rejects.toBeTruthy();
 expect(query).toHaveBeenCalledTimes(3);expect(query.mock.calls[2][0]).not.toMatch(/\bemail\b/);expect(query.mock.calls[2][1]).toEqual([id]);
});
test('onboarding personal contact readiness uses actual bound canonical phone, not unrelated legacy phone value or fabricated ready',async()=>{
 const start=require('../services/businessOwner/workStartService');
 for(const exists of [true,false]){
  resetMocks();const self=userContactColumns(id,{email,phone:exists?'+15550100000':null});
  mockQuery.mockImplementation(async sql=>{
   if(sql.includes('AS availability'))return{rows:[{availability:true,documents:true,services:true,first_shift:true,phone:null}]};
   if(sql.includes('FROM users WHERE id=$1'))return{rows:[{...self,phone:'legacy-number',phone_number:null}]};
   return{rows:[]};
  });
  const r=await start.onboarding(17,id);expect(r.items.find(x=>x.key==='phone').done).toBe(exists);expect(r.confirm_items.find(x=>x.key==='contact').detail).toBe(exists?'+15550100000':null);
  const [sql,params]=mockQuery.mock.calls.find(([s])=>s.includes('FROM users WHERE id=$1'));expect(sql).toContain('phone_encrypted');expect(sql).not.toMatch(/\bphone\b/);expect(params).toEqual([id]);
 }
});
