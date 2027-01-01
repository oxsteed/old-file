'use strict';
// Native opt-in is a dedicated EMPTY loopback fixture, never a migrated DB.
// Actual marketplace / Credit table DDL is loaded with small synthetic parent
// tables/ledger records; no posting API, provider, or wallet mutation is run.
const fs=require('fs');
const path=require('path');
const {assertMarketplaceFunding}=require('../services/deliveryMarketplaceFunding');
const pglitePath=process.env.DELIVERY_PAYMENT_TEST_PGLITE;
const nativeUrl=process.env.DELIVERY_MARKETPLACE_TEST_DATABASE_URL;
if(nativeUrl) {
  const u=new URL(nativeUrl);
  if(process.env.NODE_ENV!=='test'||!['postgres:','postgresql:'].includes(u.protocol)||!['127.0.0.1','localhost'].includes(u.hostname)
    ||u.pathname!=='/delivery_marketplace_test'||u.search||u.hash) throw Error('Dedicated empty delivery_marketplace_test database required');
}
const suite=nativeUrl||pglitePath?describe:describe.skip;
const read=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const between=(s,a,b)=>{const start=s.indexOf(a),end=s.indexOf(b,start);if(start<0||end<0)throw Error('Missing migration fixture slice');return s.slice(start,end);};
const buyer='00000000-0000-4000-8000-000000000001';
const other='00000000-0000-4000-8000-000000000002';
suite('exact marketplace source funding does not authorize courier fee',()=>{
 let db,exec,close;
 let next=0;
 const row=async(sql,args)=> (await db.query(sql,args)).rows[0];
 beforeAll(async()=>{
   if(nativeUrl) {
     const {Pool}=jest.requireActual('pg'); db=new Pool({connectionString:nativeUrl,max:5});
     close=()=>db.end();exec=s=>db.query(s);
     const proof=await row("SELECT current_database() name,(SELECT count(*) FROM pg_tables WHERE schemaname='public') n");
     if(proof.name!=='delivery_marketplace_test'||Number(proof.n)!==0)throw Error('Native test DB not empty');
   } else {
     const {PGlite}=require(pglitePath);const pg=new PGlite();db=pg;exec=s=>pg.exec(s);close=()=>pg.close();
   }
   await exec(`CREATE TABLE users(id UUID PRIMARY KEY); CREATE TABLE businesses(id INT PRIMARY KEY); CREATE TABLE food_restaurants(id BIGINT PRIMARY KEY);
     CREATE TABLE shopping_carts(id UUID PRIMARY KEY); CREATE TABLE affiliate_links_log(id UUID PRIMARY KEY);
     INSERT INTO users VALUES ('${buyer}'),('${other}');INSERT INTO businesses VALUES(10),(20);INSERT INTO food_restaurants VALUES(1),(2);`);
   const products=read('125_marketplace_products_carts_sharing.sql');
   await exec(between(products,'CREATE TABLE IF NOT EXISTS marketplace_products','-- Product to Skills Mapping'));
   await exec("ALTER TABLE marketplace_products ADD COLUMN source_business_id INTEGER REFERENCES businesses(id), ADD COLUMN is_digital BOOLEAN NOT NULL DEFAULT FALSE");
   const marketplace=read('129_marketplace_orders_transactions.sql');
   await exec(between(marketplace,'CREATE TABLE IF NOT EXISTS marketplace_orders','-- Affiliate link click tracking'));
   await exec("ALTER TABLE marketplace_orders ADD COLUMN currency_code CHAR(3) DEFAULT 'USD',ADD COLUMN bonus_paid_minor BIGINT,ADD COLUMN hub_marketplace_order_id UUID, ADD COLUMN fulfillment_method TEXT");
   await exec(read('20261223120000_marketplace_credit_tender.sql'));
   await exec(read('596_marketplace_refund_reconciliation.sql'));
   await exec(read('20261129085144_affiliate_supplier_order_fulfillment.sql'));
   const credit=read('421_oxsteed_credit_foundation.sql');
   await exec(between(credit,'CREATE TABLE IF NOT EXISTS oxsteed_credit_partners','-- Credit journal rows'));
   await exec('ALTER TABLE oxsteed_credit_partners ALTER COLUMN restaurant_id DROP NOT NULL');
   const participants=read('725_credit_participants.sql');
   await exec(between(participants,'CREATE TABLE IF NOT EXISTS credit_participants','-- Backfill:'));
   const children=read('20261223150000_marketplace_suborders_manual_order.sql');
   await exec(between(children,'CREATE TABLE IF NOT EXISTS marketplace_suborders','CREATE TABLE IF NOT EXISTS marketplace_manual_payments'));
   await exec(between(read('768_stripe_chargebacks.sql'),'CREATE TABLE IF NOT EXISTS stripe_chargebacks','-- Surface evidence'));
 },60000);
 afterAll(async()=>{if(close)await close();});
 test('already fulfilled goods cannot authorize another courier',async()=>{const {input}=await seed(0);await db.query('UPDATE marketplace_order_items SET fulfilled_quantity=1 WHERE order_id=$1',[input.order.id]);await expect(assertMarketplaceFunding(db,input)).rejects.toMatchObject({code:'delivery_source_ineligible'});});
 async function seed(credit=1000,{holdStatus='captured',purchaseStatus='posted',missingEntry=false,seller=10,entryCurrency='USD',wrongBuyer=false,allocationRefund=0,cardRefund=0,cardAmount=null,extraTender=false,cardMarker=null}={}){
   next++;
   const order=await row(`INSERT INTO marketplace_orders(customer_id,total_cents,subtotal_cents,status,currency_code,bonus_paid_minor,credit_paid_minor,fulfillment_method)
     VALUES($1,1000,1000,'paid','USD',0,$2,'shipping') RETURNING *`,[buyer,credit]);
   const child=await row(`INSERT INTO marketplace_suborders(order_id,seller_business_id,seller_owner_id,status,currency_code,subtotal_cents,total_cents,credit_paid_minor)
     VALUES($1,10,$2,'paid','USD',1000,1000,$3) RETURNING *`,[order.id,other,credit]);
   const prod=await row("INSERT INTO marketplace_products(name,source,source_business_id,is_digital) VALUES('Synthetic','business',10,false) RETURNING id");
   await db.query("INSERT INTO marketplace_order_items(order_id,product_id,suborder_id,quantity,unit_price_cents,total_price_cents) VALUES($1,$2,$3,1,1000,1000)",[order.id,prod.id,child.id]);
   const residual=1000-credit;
   const marker=cardMarker??(residual?`pi_fixture${next}`:`credit:${order.id}`);
   const card=await row("INSERT INTO marketplace_transactions(order_id,payment_intent_id,amount_cents,currency,status,refunded_amount_cents) VALUES($1,$2,$3,'usd','succeeded',$4) RETURNING id",[order.id,marker,cardAmount??residual,cardRefund]);
   const input={order,suborder:child,sourceId:child.id};
   if(!credit&&!extraTender)return {input,card,prod};
   const partner=await row("INSERT INTO oxsteed_credit_partners(business_id,status) VALUES($1,'active') RETURNING id",[seller]);
   // Only one participant per seller, so each scenario is explicitly cleaned
   // of its previous synthetic participant in this owned fixture.
   await db.query("DELETE FROM credit_participants WHERE business_id=$1 AND participant_type='product_seller'",[seller]);
   await db.query("INSERT INTO credit_participants(partner_id,participant_type,business_id,status,didit_verified,didit_verified_at,allowed_surfaces) VALUES($1,'product_seller',$2,'active',true,NOW(),ARRAY['products'])",[partner.id,seller]);
   const agr=await row("INSERT INTO oxsteed_credit_partner_agreements(partner_id,version,status,starts_at) VALUES($1,1,'active',NOW()) RETURNING id",[partner.id]);
   const wallet=await row("INSERT INTO oxsteed_credit_accounts(account_type,customer_id,currency_code) VALUES('customer_wallet',$1,$2) ON CONFLICT (customer_id,currency_code) WHERE account_type='customer_wallet' DO UPDATE SET updated_at=NOW() RETURNING id",[wrongBuyer?other:buyer,entryCurrency]);
   const payable=await row("INSERT INTO oxsteed_credit_accounts(account_type,partner_id,currency_code) VALUES('partner_payable',$1,$2) RETURNING id",[partner.id,entryCurrency]);
   const amount=credit||100;
   const purchase=await row(`INSERT INTO oxsteed_credit_transactions(transaction_type,status,debit_account_id,credit_account_id,amount_cents,currency_code,partner_id,agreement_id,idempotency_key,reference_type,reference_id,posted_at)
     VALUES('purchase',$1,$2,$3,$4,$5,$6,$7,$8,'marketplace_order',$9,NOW()) RETURNING id`,[purchaseStatus,wallet.id,payable.id,amount,entryCurrency,partner.id,agr.id,`synthetic-purchase-${next}`,String(order.id)]);
   await db.query("INSERT INTO oxsteed_credit_transaction_entries(transaction_id,account_id,entry_side,amount_cents,balance_after_cents,sequence,entry_hash) VALUES($1,$2,'debit',$3,0,$4,'synthetic')",[purchase.id,wallet.id,amount,next]);
   if(!missingEntry)await db.query("INSERT INTO oxsteed_credit_transaction_entries(transaction_id,account_id,entry_side,amount_cents,balance_after_cents,sequence,entry_hash) VALUES($1,$2,'credit',$3,$3,1,'synthetic')",[purchase.id,payable.id,amount]);
   const hold=await row(`INSERT INTO oxsteed_credit_holds(account_id,customer_id,partner_id,agreement_id,amount_cents,currency_code,status,reference_type,reference_id,idempotency_key,captured_transaction_id,expires_at,captured_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,'marketplace_order',$8,$9,$10,NOW()+interval '1 hour',NOW()) RETURNING id`,[wallet.id,buyer,partner.id,agr.id,amount,entryCurrency,holdStatus,String(order.id),`synthetic-hold-${next}`,purchase.id]);
   await db.query(`INSERT INTO marketplace_credit_allocations(order_id,suborder_id,seller_business_id,amount_minor,refunded_minor,status,hold_id,purchase_transaction_id)
     VALUES($1,$2,10,$3,$4,'captured',$5,$6)`,[order.id,child.id,amount,allocationRefund,hold.id,purchase.id]);
   return {input,card,purchase,wallet,payable,partner,agr,hold,prod};
 }
 const check=async f=>assertMarketplaceFunding(db,f.input);
 test('card-only, fully Credit and exact hybrid prove goods funding separately',async()=>{
  for(const c of [0,1000,400])await expect(check(await seed(c))).resolves.toBeUndefined();
 });
 test.each([
  ['unsettled hold',1000,{holdStatus:'active'}],
  ['unposted purchase',1000,{purchaseStatus:'pending'}],
  ['wrong payee',1000,{seller:20}],
  ['wrong buyer wallet',1000,{wrongBuyer:true}],
  ['wrong currency',1000,{entryCurrency:'HTG'}],
  ['missing journal leg',1000,{missingEntry:true}],
  ['recorded partial refund',1000,{allocationRefund:1}],
  ['residual card short',400,{cardAmount:599}],
  ['residual card partially refunded',400,{cardRefund:1}],
  ['fake Credit zero marker',1000,{cardMarker:'promo:999'}],
  ['card-only inconsistent Credit allocation',0,{extraTender:true}],
 ])('%s fails closed',async(_name,c,options)=>await expect(check(await seed(c,options))).rejects.toMatchObject({code:'delivery_source_ineligible'}));
 test('canonical refund without allocation update is detected',async()=>{
   const f=await seed();
   await db.query(`INSERT INTO oxsteed_credit_transactions(transaction_type,status,debit_account_id,credit_account_id,amount_cents,currency_code,partner_id,agreement_id,idempotency_key,reference_type,reference_id,posted_at)
     VALUES('refund','posted',$1,$2,1,'USD',$3,$4,$5,'oxsteed_credit_purchase',$6,NOW())`,[f.payable.id,f.wallet.id,f.partner.id,f.agr.id,`synthetic-direct-refund-${next}`,f.purchase.id]);
   await expect(check(f)).rejects.toMatchObject({code:'delivery_source_ineligible'});
 });
 test('inactive participant, extra uncertain payment and wrong product remain ineligible',async()=>{
   const f=await seed();
   await db.query("UPDATE credit_participants SET status='suspended' WHERE partner_id=$1",[f.partner.id]);
   await expect(check(f)).rejects.toMatchObject({code:'delivery_source_ineligible'});
   const g=await seed(400);
   await db.query("INSERT INTO marketplace_transactions(order_id,payment_intent_id,amount_cents,currency,status) VALUES($1,'pi_uncertain_extra',600,'usd','processing')",[g.input.order.id]);
   await expect(check(g)).rejects.toMatchObject({code:'delivery_source_ineligible'});
   const h=await seed();
   await db.query("UPDATE marketplace_products SET is_digital=true WHERE id=$1",[h.prod.id]);
   await expect(check(h)).rejects.toMatchObject({code:'delivery_source_ineligible'});
 });
 (nativeUrl?test:test.skip)('concurrent canonical Credit refund wins before locked source check and refuses dispatch',async()=>{
   const f=await seed();
   const refund=await db.connect(),dispatch=await db.connect();
   try {
     await refund.query('BEGIN');
     await refund.query('SELECT id FROM oxsteed_credit_transactions WHERE id=$1 FOR UPDATE',[f.purchase.id]);
     await refund.query(`INSERT INTO oxsteed_credit_transactions(transaction_type,status,debit_account_id,credit_account_id,amount_cents,currency_code,partner_id,agreement_id,idempotency_key,reference_type,reference_id,posted_at)
       VALUES('refund','posted',$1,$2,1,'USD',$3,$4,$5,'oxsteed_credit_purchase',$6,NOW())`,[f.payable.id,f.wallet.id,f.partner.id,f.agr.id,`synthetic-race-refund-${next}`,f.purchase.id]);
     await dispatch.query('BEGIN');
     await dispatch.query('SELECT id FROM marketplace_orders WHERE id=$1 FOR UPDATE',[f.input.order.id]);
     await dispatch.query('SELECT id FROM marketplace_suborders WHERE id=$1 FOR UPDATE',[f.input.suborder.id]);
     let settled=false;
     const result=assertMarketplaceFunding(dispatch,{...f.input,lock:true}).then(()=>({allowed:true}),e=>({allowed:false,code:e.code})).finally(()=>{settled=true});
     await new Promise(r=>setTimeout(r,40));
     expect(settled).toBe(false);
     await refund.query('COMMIT');
     expect(await result).toEqual({allowed:false,code:'delivery_source_ineligible'});
     await dispatch.query('ROLLBACK');
   } finally {
     await refund.query('ROLLBACK');await dispatch.query('ROLLBACK');refund.release();dispatch.release();
   }
 });
 test('canonical Credit dispute / card chargeback independently prevent source eligibility',async()=>{
   const f=await seed();
   await db.query("INSERT INTO oxsteed_credit_disputes(transaction_id,customer_id,partner_id,status,reason_code,description) VALUES($1,$2,$3,'open','synthetic','Fixture')",[f.purchase.id,buyer,f.partner.id]);
   await expect(check(f)).rejects.toMatchObject({code:'delivery_source_ineligible'});
   const g=await seed(400);
   const intent=(await row('SELECT payment_intent_id FROM marketplace_transactions WHERE id=$1',[g.card.id])).payment_intent_id;
   await db.query("INSERT INTO stripe_chargebacks(stripe_dispute_id,stripe_payment_intent_id,stripe_status) VALUES('synthetic-dispute',$1,'needs_response')",[intent]);
   await expect(check(g)).rejects.toMatchObject({code:'delivery_source_ineligible'});
 });
});
