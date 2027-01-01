'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.unmock('../utils/transaction');
jest.mock('../middleware/auth',()=>({requireAuth:(req,res,next)=>{
 if(!req.get('x-actor'))return res.sendStatus(401);
 req.user={id:req.get('x-actor'),role:'customer'};req.isImpersonated=req.get('x-impersonate')==='true';next();
}}));
// Do not share the production per-IP rate bucket across independent cases.
jest.mock('../middleware/rateLimiter',()=>({...jest.requireActual('../middleware/rateLimiter'),strictLimiter:(_req,_res,next)=>next()}));
jest.mock('../middleware/checkRestrictions',()=>()=> (_req,_res,next)=>next());
jest.mock('../services/oxsteedCreditService',()=>({...jest.requireActual('../services/oxsteedCreditService'),
 assertCreditRailEnabled:jest.fn(),findSpendAgreement:jest.fn(),assertCustomerSpendCapacity:jest.fn(),
 findCustomerAccount:jest.fn(),purchaseWithCreditInTransaction:jest.fn(),createCreditHoldInTransaction:jest.fn(),
 captureCreditHoldInTransaction:jest.fn(),refundCreditInTransaction:jest.fn()}));
jest.mock('../services/localDeliveryFunding',()=>({...jest.requireActual('../services/localDeliveryFunding'),assertLinkedDeliverySource:jest.fn()}));
const credit=require('../services/oxsteedCreditService'),funding=require('../services/localDeliveryFunding');
const stripe=require('stripe').__mockInstance;
const AppError=require('../utils/appError');
const express=require('express'),request=require('supertest');
const app=express();app.use(express.json());app.use('/delivery',require('../routes/localDelivery'));
app.use((error,_req,res,_next)=>res.status(error.status||500).json({code:error.code||'internal_error'}));
const actor='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002',
 participantId='00000000-0000-4000-8000-000000000003',partnerId='00000000-0000-4000-8000-000000000004',agreementId='00000000-0000-4000-8000-000000000005';
const flags=['FEATURE_PAYMENTS_ENABLED','DELIVERY_CREDIT_READINESS_ENABLED','DELIVERY_CREDIT_MERCHANT_PARTICIPANT_ID'];
const oldFlags=Object.fromEntries(flags.map(k=>[k,process.env[k]]));
const snap={currency:'USD',cents:{customerTotal:1700}};
let job,quote,participant,paymentExists,usage;
const read=(who=actor)=>request(app).get('/delivery/jobs/21/credit-readiness').set('x-actor',who);
beforeEach(()=>{
 resetMocks();jest.clearAllMocks();
 process.env.FEATURE_PAYMENTS_ENABLED='true';process.env.DELIVERY_CREDIT_READINESS_ENABLED='true';process.env.DELIVERY_CREDIT_MERCHANT_PARTICIPANT_ID=participantId;
 job={id:21,customer_user_id:actor,status:'posted',customer_total_cents:1700,quote_id:31,price_snapshot:snap,origin_city:'Boston',origin_state:'MA',origin_country:'US',destination_city:'Cambridge',destination_state:'MA',destination_country:'US',source_binding_required:true};
 quote={id:31,delivery_job_id:21,customer_user_id:actor,accepted_at:new Date(),accepted_by_user_id:actor,currency:'USD',customer_total_cents:1700,price_snapshot:snap};
 participant={id:participantId,business_id:8,partner_id:partnerId,status:'active',partner_status:'active',didit_verified:true,didit_verified_at:new Date(),allowed_surfaces:['delivery'],settlement_currency_code:'USD',partner_restaurant_id:null,max_ticket_cents:3000,daily_cap_cents:6000,lifetime_cap_cents:9000};
 paymentExists=false;usage={today:'1000',lifetime:'2000'};
 mockQuery.mockImplementation(async(sql,args)=>{
   if(['BEGIN','COMMIT','ROLLBACK'].includes(sql))return {rows:[]};
   if(sql.includes('FROM delivery_jobs WHERE id=$1 AND customer_user_id=$2'))return {rows:args[1]===actor?[job]:[]};
   if(sql.includes('FROM delivery_quotes'))return {rows:[quote]};
   if(sql.includes('FROM delivery_payments'))return {rows:paymentExists?[{id:1}]:[]};
   if(sql.includes('FROM credit_participants cp'))return {rows:participant?[participant]:[]};
   if(sql.includes('WITH purchases AS'))return {rows:[usage]};
   if(sql.includes('credit_customer_didit_spend_threshold_cents'))return {rows:[{value:'10000'}]};
   throw Error('Unexpected query: '+sql);
 });
 credit.assertCreditRailEnabled.mockResolvedValue();
 credit.findSpendAgreement.mockResolvedValue({id:agreementId,settlement_currency_code:'USD',allowed_surfaces:['delivery']});
 credit.assertCustomerSpendCapacity.mockResolvedValue();
 credit.findCustomerAccount.mockResolvedValue({id:'wallet',account_type:'customer_wallet',customer_id:actor,currency_code:'USD',status:'active',partner_id:null,balance_cents:'3000',reserved_cents:'0'});
 funding.assertLinkedDeliverySource.mockResolvedValue();
});
afterAll(()=>{for(const k of flags){if(oldFlags[k]===undefined)delete process.env[k];else process.env[k]=oldFlags[k];}});
function noMoney(){
 for(const s of [credit.purchaseWithCreditInTransaction,credit.createCreditHoldInTransaction,credit.captureCreditHoldInTransaction,credit.refundCreditInTransaction])expect(s).not.toHaveBeenCalled();
 expect(mockQuery.mock.calls.every(([sql])=>['BEGIN','COMMIT','ROLLBACK'].includes(sql)||/^(SELECT|WITH)\b/.test(sql.trim()))).toBe(true);
}
async function refusal(code){const result=await read();expect(result.status).toBe(200);expect(result.body.readiness).toMatchObject({available:false,authorizationAllowed:false,charged:false,reasonCode:code});noMoney();return result.body.readiness;}
test('exact owner, linked source, approved local courier quote, delivery merchant and both route ends; even all readiness checks never authorize spend',async()=>{
 const result=await read();expect(result.status).toBe(200);expect(result.headers['cache-control']).toBe('no-store');
 expect(result.body.readiness).toEqual({mode:'readiness_only',paymentMethod:'credit',available:false,authorizationAllowed:false,charged:false,reasonCode:'delivery_credit_settlement_contract_required',amountCents:1700,currency:'USD'});
 expect(funding.assertLinkedDeliverySource).toHaveBeenCalledWith(expect.anything(),job);
 expect(credit.findSpendAgreement).toHaveBeenNthCalledWith(1,expect.anything(),expect.objectContaining({partnerId,participantId,customerId:actor,surface:'delivery',amountCents:1700,city:'Boston',state:'MA',country:'US',orderType:'delivery',category:'local_courier'}));
 expect(credit.findSpendAgreement).toHaveBeenNthCalledWith(2,expect.anything(),expect.objectContaining({agreementId,city:'Cambridge'}));
 expect(credit.assertCustomerSpendCapacity).toHaveBeenCalledWith(expect.anything(),{customerId:actor,amountCents:1700,currencyCode:'USD'});
 expect(credit.findCustomerAccount).toHaveBeenCalledWith(expect.anything(),actor,'USD',false);noMoney();
 expect((await request(app).post('/delivery/jobs/21/checkout').set('x-actor',actor).send({paymentMethod:'credit'})).status).toBe(409);
 noMoney();expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
});
test.each([
 ['off','delivery_credit_readiness_disabled',()=>delete process.env.DELIVERY_CREDIT_READINESS_ENABLED],
 ['payment freeze','delivery_payments_disabled',()=>delete process.env.FEATURE_PAYMENTS_ENABLED],
 ['no accepted owner quote','delivery_payment_quote_required',()=>quote.accepted_by_user_id=other],
 ['wrong currency','delivery_payment_quote_required',()=>quote.currency='HTG'],
 ['wrong amount snapshot','delivery_payment_quote_required',()=>quote.price_snapshot={currency:'USD',cents:{customerTotal:1600}}],
 ['already card checkout','delivery_existing_payment',()=>paymentExists=true],
 ['unapproved linked goods','delivery_source_ineligible',()=>funding.assertLinkedDeliverySource.mockRejectedValue(new AppError('source',409,'delivery_source_ineligible'))],
 ['frozen Credit rail','credit_rail_frozen',()=>credit.assertCreditRailEnabled.mockRejectedValue(new AppError('frozen',503,'credit_rail_frozen'))],
 ['missing merchant config','delivery_credit_merchant_unconfigured',()=>delete process.env.DELIVERY_CREDIT_MERCHANT_PARTICIPANT_ID],
 ['restaurant payee','delivery_credit_merchant_unconfigured',()=>participant.partner_restaurant_id=27],
 ['stale Didit','credit_participant_didit_required',()=>participant.didit_verified_at=new Date('2000-01-01')],
 ['wrong surface','credit_surface_not_allowed',()=>participant.allowed_surfaces=['products']],
 ['wrong agreement surface','credit_surface_not_allowed',()=>credit.findSpendAgreement.mockResolvedValue({id:agreementId,settlement_currency_code:'USD',allowed_surfaces:['products']})],
 ['cap exhausted','delivery_credit_participant_cap',()=>usage.today='5000'],
 ['wallet insufficient after reserve','credit_insufficient_funds',()=>credit.findCustomerAccount.mockResolvedValue({id:'wallet',account_type:'customer_wallet',customer_id:actor,currency_code:'USD',status:'active',partner_id:null,balance_cents:'3000',reserved_cents:'2000'})],
])('%s returns a nonpayable reason',async(_label,code,change)=>{change();await refusal(code);});
test('foreign access and impersonation refuse before wallet check',async()=>{
 expect((await read(other)).status).toBe(404);
 expect((await request(app).get('/delivery/jobs/21/credit-readiness').set('x-actor',actor).set('x-impersonate','true')).status).toBe(403);
 expect(credit.findCustomerAccount).not.toHaveBeenCalled();noMoney();
});
