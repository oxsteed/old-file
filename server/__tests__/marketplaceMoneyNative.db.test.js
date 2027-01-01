'use strict';
// Strict opt-in empty local database; actual 129/596/603/113011 tables,
// service transactions and row locks. Stripe and unrelated promo/stock/
// commission side effects use synthetic test adapters, no external funds.
const fs=require('fs'), path=require('path');
const express=require('express'),request=require('supertest');
let mockNative;
jest.mock('../db',()=>({query:(...a)=>mockNative.query(...a),connect:(...a)=>mockNative.connect(...a)}));
jest.unmock('../utils/transaction');
jest.mock('../services/marketplaceStock',()=>({restockStockForOrder:jest.fn().mockResolvedValue(undefined),releaseStockForOrder:jest.fn().mockResolvedValue(undefined)}));
jest.mock('../services/affiliatePayoutVoidOnRefund',()=>({voidClaimedCommissionsForRefund:jest.fn().mockResolvedValue(null)}));
jest.mock('../services/promoRedemptionService',()=>({applyPromoValueReturn:jest.fn().mockResolvedValue(null),reversePromo:jest.fn().mockResolvedValue(null)}));
jest.mock('../services/affiliateSupplierReturns',()=>({findReturnRefundLink:jest.fn().mockResolvedValue(null)}));
// This legacy fixture has no independently reviewed allocation policy.
jest.mock('../services/marketplaceLineRefundAllocations',()=>({exactSettledTargets:jest.fn().mockResolvedValue(null)}));
jest.mock('../services/retailCashbackService',()=>({hookRetailCashback:jest.fn()}));
jest.mock('../services/refundNotification',()=>({notifyRefundIssued:jest.fn().mockResolvedValue(null)}));
const {processMarketplaceRefund,reserveRefund,reconcileMarketplaceRefundReservation}=require('../services/marketplaceRefundService');
const manual=require('../services/marketplaceManualRefundService');
const stripe=require('stripe')();
const url=process.env.MARKETPLACE_MONEY_TEST_DATABASE_URL;
if(url) {
 const u=new URL(url);
 if(process.env.NODE_ENV!=='test'||!['postgres:','postgresql:'].includes(u.protocol)||!['127.0.0.1','localhost'].includes(u.hostname)
   ||u.pathname!=='/marketplace_money_test'||u.search||u.hash)throw Error('Dedicated empty loopback marketplace_money_test database required');
}
const describeDb=url?describe:describe.skip;
const read=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const buyer='00000000-0000-4000-8000-000000000001',merchant='00000000-0000-4000-8000-000000000002',stranger='00000000-0000-4000-8000-000000000003';
describeDb('marketplace refund and outside payment evidence native',()=>{
 let counter=0;
 const row=async(sql,args=[])=> (await mockNative.query(sql,args)).rows[0];
 beforeAll(async()=>{
  const {Pool}=jest.requireActual('pg');
  // Exercise the unzoned refund timestamp with a non-UTC database session.
  mockNative=new Pool({connectionString:url,max:8,options:'-c timezone=Australia/Brisbane'});
  const proof=await row("SELECT current_database() name,(SELECT count(*) FROM pg_tables WHERE schemaname='public') n");
  if(proof.name!=='marketplace_money_test'||Number(proof.n)!==0)throw Error('Refusing nonempty fixture');
  await mockNative.query(`CREATE TABLE users(id UUID PRIMARY KEY); CREATE TABLE businesses(id INT PRIMARY KEY); CREATE TABLE shopping_carts(id UUID PRIMARY KEY); CREATE TABLE marketplace_products(id UUID PRIMARY KEY); CREATE TABLE affiliate_links_log(id UUID PRIMARY KEY); CREATE TABLE main_app_payment_requests(id BIGSERIAL PRIMARY KEY);
    CREATE TABLE money_movement_approvals(id BIGSERIAL PRIMARY KEY,movement_type text,payload jsonb,status text);
    INSERT INTO users VALUES('${buyer}'),('${merchant}'),('${stranger}');`);
  const original=read('129_marketplace_orders_transactions.sql');
  await mockNative.query(original.slice(0,original.indexOf('-- Affiliate link click tracking')));
  await mockNative.query(`ALTER TABLE marketplace_orders ADD COLUMN currency_code CHAR(3) DEFAULT 'USD',ADD COLUMN bonus_paid_minor BIGINT, ADD COLUMN credit_paid_minor BIGINT,ADD COLUMN hub_marketplace_order_id UUID,ADD COLUMN refund_reason TEXT, ADD COLUMN refunded_at TIMESTAMP,ADD COLUMN shipped_at TIMESTAMP,ADD COLUMN delivered_at TIMESTAMP; ALTER TABLE marketplace_order_items ADD COLUMN fulfilled_quantity INT DEFAULT 0;`);
  const action=read('134_order_management_fields.sql');
  await mockNative.query(action.slice(action.indexOf('CREATE TABLE IF NOT EXISTS order_action_log')));
  const manualDDL=read('20261223150000_marketplace_suborders_manual_order.sql');
  await mockNative.query(manualDDL.slice(manualDDL.indexOf('CREATE TABLE IF NOT EXISTS marketplace_manual_payments'),manualDDL.indexOf('-- Parent status is authoritative')));
  for(const f of ['596_marketplace_refund_reconciliation.sql','603_marketplace_order_state_integrity.sql','20270101113011_marketplace_refund_evidence.sql'])await mockNative.query(read(f));
  await mockNative.query('ALTER TABLE marketplace_transaction_refunds ADD COLUMN settlement_kind TEXT');
 },60000);
 afterAll(async()=>{if(mockNative)await mockNative.end();});
 beforeEach(()=>{
  stripe.refunds.create.mockReset();stripe.refunds.retrieve.mockReset();
  stripe.refunds.create.mockImplementation(async(payload)=>({id:`re_${++counter}`,status:'succeeded',payment_intent:payload.payment_intent,amount:payload.amount,currency:'usd'}));
 });
 async function seed(outside=false,prior=0){
  const o=await row("INSERT INTO marketplace_orders(customer_id,total_cents,subtotal_cents,discount_cents,status,currency_code) VALUES($1,9000,10000,1000,'paid','USD') RETURNING *",[buyer]);
  let marker=`pi_${++counter}`;
  if(outside){
    const payment=await row("INSERT INTO main_app_payment_requests DEFAULT VALUES RETURNING id"); marker=`manual:${payment.id}`;
    await mockNative.query(`INSERT INTO marketplace_manual_payments(payment_request_id,order_id,payer_id,payee_id,amount_minor,currency_code,guarantee_status,status,confirmed_by_user_id,confirmed_at)
      VALUES($1,$2,$3,$4,9000,'USD','not_guaranteed','confirmed',$4,NOW())`,[payment.id,o.id,buyer,merchant]);
  }
  const transaction=await row("INSERT INTO marketplace_transactions(order_id,payment_intent_id,amount_cents,currency,status,refunded_amount_cents) VALUES($1,$2,9000,'usd','succeeded',$3) RETURNING *",[o.id,marker,prior]);
  return {o,transaction};
 }
 function refund(f,other={}){return processMarketplaceRefund({orderId:f.o.id,fullRefund:true,cancellation:true,reason:'Buyer cancellation',actorUserId:buyer,requestId:`cancel-${f.o.id}`,...other});}
 test('discounted cancellation refunds actual remaining charge and replays without double provider call',async()=>{
   const f=await seed(false,2000);
   const result=await refund(f);
   expect(Number(result.refund.amount_cents)).toBe(7000);
   expect(result.order.status).toBe('refunded');
   expect(Number(result.transaction.refunded_amount_cents)).toBe(9000);
   const replay=await refund(f);
   expect(replay.order.status).toBe('refunded');
   expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
 });
 test('mounted buyer cancellation of a $90 net order refunds exactly $90 once',async()=>{
   const f=await seed();
   const {cancelOrder}=require('../controllers/ordersController');
   const app=express();app.use(express.json());app.use((req,res,next)=>{req.user={id:buyer};next();});
   app.post('/orders/:orderId/cancel',cancelOrder);app.use((err,req,res,next)=>res.status(err.status||500).json({code:err.code}));
   const response=await request(app).post(`/orders/${f.o.id}/cancel`).send({});
   expect(response.status).toBe(200);expect(response.body.data.status).toBe('refunded');
   expect(stripe.refunds.create).toHaveBeenCalledWith(expect.objectContaining({amount:9000}),expect.any(Object));
   await request(app).post(`/orders/${f.o.id}/cancel`).send({}).expect(200);
   expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
 });
 test('native simultaneous different refund keys cannot create two pending full refunds',async()=>{
   const f=await seed();
   let unblock,started; const issue=new Promise(r=>{started=r});const wait=new Promise(r=>{unblock=r});
   stripe.refunds.create.mockImplementationOnce(async p=>{started();await wait;return{id:'re_blocked',payment_intent:p.payment_intent,currency:'usd',amount:p.amount,status:'succeeded'};});
   const first=refund(f);await issue;
   try {await expect(refund(f,{requestId:'other-full-cancel'})).rejects.toMatchObject({code:'refund_pending'});}
   finally{unblock();}
   expect((await first).order.status).toBe('refunded');
   expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
 });
 test('an in-window retry reuses the original provider key across time zones',async()=>{
   const f=await seed();
   stripe.refunds.create.mockRejectedValueOnce(new Error('synthetic response lost'));
   await expect(refund(f)).rejects.toMatchObject({code:'refund_reconciliation_required'});
   await mockNative.query("UPDATE marketplace_transaction_refunds SET created_at=NOW()-interval '22 hours' WHERE order_id=$1",[f.o.id]);
   expect((await refund(f)).order.status).toBe('refunded');
   expect(stripe.refunds.create).toHaveBeenCalledTimes(2);
   expect(stripe.refunds.create.mock.calls[1][1].idempotencyKey).toBe(stripe.refunds.create.mock.calls[0][1].idempotencyKey);
 });
 test.each(['-23 hours','-25 hours','1 hour'])('an uncertain provider attempt at %s cannot create another refund or reserve a new key',async offset=>{
   const f=await seed();
   stripe.refunds.create.mockRejectedValueOnce(new Error('synthetic response lost'));
   await expect(refund(f)).rejects.toMatchObject({code:'refund_reconciliation_required'});
   await mockNative.query('UPDATE marketplace_transaction_refunds SET created_at=NOW()+$2::interval WHERE order_id=$1',[f.o.id,offset]);
   await expect(refund(f)).rejects.toMatchObject({code:'refund_reconciliation_required'});
   await expect(refund(f,{requestId:'other-full-retry'})).rejects.toMatchObject({code:'refund_pending'});
   expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
 });
 test('reconciliation rechecks a pending snapshot canceled since the batch was read',async()=>{
   const {o}=await seed();
   const reservation=await reserveRefund({orderId:o.id,fullRefund:true,cancellation:true,reason:'Buyer cancellation',actorUserId:buyer,requestId:'cancel-'+o.id});
   await mockNative.query("UPDATE marketplace_transaction_refunds SET status='canceled' WHERE id=$1",[reservation.refund.id]);
   await expect(reconcileMarketplaceRefundReservation(reservation)).rejects.toMatchObject({code:'refund_reconciliation_required'});
   expect(stripe.refunds.create).not.toHaveBeenCalled();
 });
 test('manual positive payment cannot touch provider; distinct scoped evidence confirms actual receipt only',async()=>{
   const f=await seed(true);const pending=await refund(f);
   expect(pending.refund.status).toBe('pending');expect(pending.order.status).toBe('paid');
   expect(pending.manualRefund.status).toBe('awaiting_merchant_evidence');
   expect(stripe.refunds.create).not.toHaveBeenCalled();
   const args={orderId:f.o.id,refundId:pending.refund.id,amountMinor:9000,currencyCode:'USD'};
   await expect(manual.changeEvidence({...args,actor:stranger,receiptReference:'SYNTHETIC-REF-1'})).rejects.toMatchObject({code:'manual_refund_not_found'});
   await expect(manual.changeEvidence({...args,actor:buyer,confirm:true})).rejects.toMatchObject({code:'manual_refund_confirmation_required'});
   expect((await manual.changeEvidence({...args,actor:merchant,receiptReference:'SYNTHETIC-REF-1'})).status).toBe('awaiting_payer_confirmation');
   await expect(manual.changeEvidence({...args,actor:buyer,amountMinor:8999,confirm:true})).rejects.toMatchObject({code:'manual_refund_amount_mismatch'});
   expect((await row('SELECT status FROM marketplace_orders WHERE id=$1',[f.o.id])).status).toBe('paid');
   const settled=await manual.changeEvidence({...args,actor:buyer,confirm:true});
   expect(settled).toMatchObject({status:'receipt_confirmed',providerVerified:false,paymentGuaranteed:false});
   expect((await row('SELECT status FROM marketplace_orders WHERE id=$1',[f.o.id])).status).toBe('refunded');
   const refundRow=await row('SELECT * FROM marketplace_transaction_refunds WHERE id=$1',[args.refundId]);
   expect(refundRow.provider_refund_id).toBeNull();expect(refundRow.status).toBe('succeeded');
   const evidence=await row('SELECT * FROM marketplace_manual_refund_evidence WHERE refund_id=$1',[args.refundId]);
   expect(evidence.evidence_fingerprint).toMatch(/^[a-f0-9]{64}$/);
   expect(JSON.stringify(evidence)).not.toContain('SYNTHETIC-REF-1');
   expect((await manual.changeEvidence({...args,actor:buyer,confirm:true})).status).toBe('receipt_confirmed');
   expect(stripe.refunds.create).not.toHaveBeenCalled();
 });
 test('unlinked goodwill refund of fulfilled order does not automatically restore stock or close physical return',async()=>{
   const f=await seed();await mockNative.query("UPDATE marketplace_orders SET status='processing' WHERE id=$1",[f.o.id]);
   const stock=require('../services/marketplaceStock');stock.restockStockForOrder.mockClear();
   const result=await refund(f,{cancellation:false});
   expect(result.order.status).toBe('refunded');expect(stock.restockStockForOrder).not.toHaveBeenCalled();
 });
});
