'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const settle=require('../services/marketplacePaymentSettlement');
const stock=require('../services/marketplaceStock');
const {isDisposableDatabase}=require('../__tests__/helpers/statementTestDatabase');
const url=process.env.MARKETPLACE_CHECKOUT_TEST_DATABASE_URL||process.env.STATEMENT_TEST_DATABASE_URL;
const id=()=>crypto.randomUUID();
test('single payment proof verifies exact order, transaction, provider capture and actors',()=>{
 const o={id:1,currency_code:'USD',total_cents:10000,bonus_paid_minor:1000,credit_paid_minor:2000,customer_id:'buyer',cart_id:'cart'};
 const t={payment_intent_id:'pi_exact',currency:'usd',amount_cents:7000};
 const p={id:'pi_exact',status:'succeeded',amount:7000,amount_received:7000,currency:'usd',metadata:{orderId:'1',userId:'buyer',cartId:'cart'}};
 assert.deepEqual(settle.verifyCardEvidence(o,t,p),{total:10000,bonus:1000,credit:2000,card:7000});
 for(const bad of [{...o,total_cents:10001},{...o,credit_paid_minor:20000},{...o,currency_code:'HTG'},{...o,hub_marketplace_order_id:id()},{...o,payment_method:'manual_direct'}])assert.throws(()=>settle.verifyCardEvidence(bad,t,p),/reconciliation/);
 for(const bad of [{...p,amount_received:0},{...p,amount:7001},{...p,id:'pi_other'},{...p,currency:'htg'},{...p,status:'processing'},{...p,metadata:{userId:'buyer',user_id:'other'}},{...p,metadata:{cartId:'other'}}])assert.throws(()=>settle.verifyCardEvidence(o,t,bad),/reconciliation/);
});
test('native source cart identity, exact stock holds, competing sessions and paid settlement replay', {timeout:30000},async()=>{
 assert.ok(isDisposableDatabase(url),'Explicit loopback credit_statement_test database required');
 const {Pool}=require('pg'),pool=new Pool({connectionString:url,max:4});
 const schema='checkout_fixture_'+crypto.randomBytes(6).toString('hex');
 const admin=await pool.connect();const oldGrowth=process.env.GROWTH_TRACKING_HARD_OFF;process.env.GROWTH_TRACKING_HARD_OFF='true';
 const tx=async fn=>{const c=await pool.connect();try{await c.query('SET search_path TO '+schema);await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
 try{
 await admin.query('CREATE SCHEMA '+schema);await admin.query('SET search_path TO '+schema);
 const q=(sql,args)=>admin.query(sql,args);
 await q(`
 CREATE TABLE shopping_carts(id uuid PRIMARY KEY,helper_id uuid);
 CREATE TABLE marketplace_orders(id bigserial PRIMARY KEY,customer_id uuid,cart_id uuid,status text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),completed_at timestamptz,total_cents bigint,currency_code char(3),bonus_paid_minor bigint,credit_paid_minor bigint,payment_method text,hub_marketplace_order_id uuid,shipping_address jsonb,fulfillment_method text);
 CREATE TABLE marketplace_transactions(id bigserial PRIMARY KEY,order_id bigint,payment_intent_id text UNIQUE,amount_cents bigint,currency text,status text,updated_at timestamptz,completed_at timestamptz,refunded_amount_cents bigint default 0);
 CREATE TABLE marketplace_products(id uuid PRIMARY KEY,quantity_available int,reserved_quantity int,quantity_sold int,updated_at timestamptz,business_product_id int);
 CREATE TABLE shopping_cart_items(id uuid PRIMARY KEY,cart_id uuid,product_id uuid,quantity int CHECK(quantity>0),updated_at timestamptz);
 CREATE TABLE marketplace_order_items(id bigserial PRIMARY KEY,order_id bigint,product_id uuid,quantity int);
 CREATE TABLE marketplace_stock_reservations(order_id bigint,product_id uuid,quantity int,status text,catalog_stock_applied_at timestamptz,updated_at timestamptz,PRIMARY KEY(order_id,product_id));
 CREATE TABLE promo_redemptions(id bigserial PRIMARY KEY,user_id uuid,status text,surface text,reference_id text,provider_reference text,discount_cents int,currency_code char(3),reversed_cents int,final_reversed_cents int,held_reversed_cents int,redeemed_at timestamptz);
 CREATE TABLE credit_bonus_spend_allocations(id bigserial PRIMARY KEY,user_id uuid,currency_code char(3),reference_type text,reference_id text,amount_minor bigint,restored_minor bigint);
 CREATE TABLE users(id uuid primary key);
 CREATE TABLE franchise_applications(id uuid primary key,owner_user_id uuid,desired_city text,desired_region text,desired_country text,status text);
 CREATE TABLE franchise_territory_areas(application_id uuid,area_type text,city text,region text,country text);
 CREATE TABLE franchise_agreements(id uuid primary key,application_id uuid,royalty_bps int,marketing_fee_bps int,currency char(3),agreement_version text,signed_at timestamptz,countersigned_at timestamptz,marketing_fee_accrued_cents int default 0,updated_at timestamptz default now());
 CREATE TABLE platform_ledger(id bigserial primary key,user_id uuid,type text,amount_cents int,currency char(3),description text,metadata jsonb,source_type text,idempotency_key text unique);
 CREATE RULE ledger_no_update AS ON UPDATE TO platform_ledger DO INSTEAD NOTHING;
 CREATE RULE ledger_no_delete AS ON DELETE TO platform_ledger DO INSTEAD NOTHING;
 CREATE TABLE franchise_marketing_fee_accruals(id bigserial primary key,agreement_id uuid,source_type text,source_id text,marketing_cents int,UNIQUE(agreement_id,source_type,source_id));

 `);
 await q(fs.readFileSync(path.join(__dirname,'../migrations/20270101113012_marketplace_checkout_cart_cleanup.sql'),'utf8'));
 await q(fs.readFileSync(path.join(__dirname,'../migrations/20270101113026_marketplace_franchise_royalty_evidence.sql'),'utf8'));
 async function make({qty=2,total=1000,amount=1000,available=2,cartItem=true,bonus=0}={}){
  const buyer=id(),cart=id(),product=id(),item=id();
  await q('INSERT INTO shopping_carts VALUES($1,$2)',[cart,buyer]);
  await q('INSERT INTO marketplace_products VALUES($1,$2,0,0,now(),NULL)',[product,available]);
  if(cartItem)await q('INSERT INTO shopping_cart_items VALUES($1,$2,$3,$4,now())',[item,cart,product,qty]);
  const {rows:[o]}=await q("INSERT INTO marketplace_orders(customer_id,cart_id,status,total_cents,currency_code,bonus_paid_minor,credit_paid_minor) VALUES($1,$2,'pending',$3,'USD',$4,0) RETURNING id",[buyer,cart,total,bonus]);
  await q('INSERT INTO marketplace_order_items(order_id,product_id,quantity,checkout_cart_item_id) VALUES($1,$2,2,$3)',[o.id,product,cartItem?item:null]);
  const payment={id:'pi_fixture_'+id(),status:'succeeded',amount,amount_received:amount,currency:'usd',metadata:{orderId:String(o.id),userId:buyer,cartId:cart}};
  if(amount>0)await q("INSERT INTO marketplace_transactions(order_id,payment_intent_id,amount_cents,currency,status) VALUES($1,$2,$3,'usd','requires_payment_method')",[o.id,payment.id,amount]);
  return {buyer,cart,product,item,orderId:o.id,payment};
 }
 for(const qty of [1,2,3,5]){
  const f=await make({qty});
  await tx(c=>stock.reserveStockForOrder(c,f.orderId,[{product_id:f.product,quantity:2}]));
  const reuse={orderId:f.orderId,cartId:f.cart,userId:f.buyer,paymentIntentId:f.payment.id,lines:[{product_id:f.product,quantity:2}]};
  assert.equal(await tx(c=>stock.assertReusableStockHold(c,reuse)),true);
  await assert.rejects(tx(c=>stock.assertReusableStockHold(c,{...reuse,userId:id()})),/out of stock/);
  await assert.rejects(tx(c=>stock.assertReusableStockHold(c,{...reuse,lines:[{product_id:f.product,quantity:1}]})),/out of stock/);
  // Browser and signed webhook settle the same paid order concurrently:
  // one transition/stock/cart cleanup, exactly one remainder.
  const [a,b]=await Promise.all([tx(c=>settle.settleCardInTransaction(c,{orderId:f.orderId,customerId:f.buyer,paymentIntent:f.payment})),tx(c=>settle.settleCardInTransaction(c,{orderId:f.orderId,paymentIntent:f.payment}))]);
  assert.equal(Number(a.transitioned)+Number(b.transitioned),1);
  assert.equal((await q('SELECT quantity FROM shopping_cart_items WHERE id=$1',[f.item])).rows[0]?.quantity??0,Math.max(qty-2,0));
  assert.deepEqual((await q('SELECT quantity_available,reserved_quantity,quantity_sold FROM marketplace_products WHERE id=$1',[f.product])).rows[0],{quantity_available:0,reserved_quantity:0,quantity_sold:2});
  await q('INSERT INTO shopping_cart_items VALUES($1,$2,$3,7,now())',[id(),f.cart,f.product]);
  await tx(c=>settle.settleCardInTransaction(c,{orderId:f.orderId,paymentIntent:f.payment}));
  assert.equal((await q('SELECT max(quantity)::int n FROM shopping_cart_items WHERE cart_id=$1',[f.cart])).rows[0].n,7);
 }
 const mismatched=await make({total:1001});
 await tx(c=>stock.reserveStockForOrder(c,mismatched.orderId,[{product_id:mismatched.product,quantity:2}]));
 await assert.rejects(tx(c=>settle.settleCardInTransaction(c,{orderId:mismatched.orderId,paymentIntent:mismatched.payment})),/reconciliation/);
 assert.equal((await q('SELECT status FROM marketplace_orders WHERE id=$1',[mismatched.orderId])).rows[0].status,'pending');
 assert.deepEqual((await q('SELECT reserved_quantity,quantity_sold FROM marketplace_products WHERE id=$1',[mismatched.product])).rows[0],{reserved_quantity:2,quantity_sold:0});
 const erasedHold=await make();
 await tx(c=>stock.reserveStockForOrder(c,erasedHold.orderId,[{product_id:erasedHold.product,quantity:2}]));
 await q("UPDATE marketplace_stock_reservations SET status='released' WHERE order_id=$1",[erasedHold.orderId]);
 await assert.rejects(tx(c=>settle.settleCardInTransaction(c,{orderId:erasedHold.orderId,paymentIntent:erasedHold.payment})),error=>error.code==='checkout_stock_mismatch');
 assert.equal((await q('SELECT status FROM marketplace_orders WHERE id=$1',[erasedHold.orderId])).rows[0].status,'pending');
 const expiredHold=await make();await tx(c=>stock.reserveStockForOrder(c,expiredHold.orderId,[{product_id:expiredHold.product,quantity:2}]));
 await q("UPDATE marketplace_orders SET created_at=now()-interval '31 minutes' WHERE id=$1",[expiredHold.orderId]);
 await assert.rejects(tx(c=>stock.assertReusableStockHold(c,{orderId:expiredHold.orderId,cartId:expiredHold.cart,userId:expiredHold.buyer,paymentIntentId:expiredHold.payment.id,lines:[{product_id:expiredHold.product,quantity:2}]})),/out of stock/);
 // Deleted and recreated cart row is never guessed by product id.
 const replaced=await make();
 await tx(c=>stock.reserveStockForOrder(c,replaced.orderId,[{product_id:replaced.product,quantity:2}]));
 await q('DELETE FROM shopping_cart_items WHERE id=$1',[replaced.item]);
 const fresh=id();await q('INSERT INTO shopping_cart_items VALUES($1,$2,$3,4,now())',[fresh,replaced.cart,replaced.product]);
 await tx(c=>settle.settleCardInTransaction(c,{orderId:replaced.orderId,paymentIntent:replaced.payment}));
 assert.equal((await q('SELECT quantity FROM shopping_cart_items WHERE id=$1',[fresh])).rows[0].quantity,4);
 // Zero-card path uses same stock, promo and exact cart cleanup.
 const zero=await make({qty:5,total:0,amount:0});
 await tx(c=>stock.reserveStockForOrder(c,zero.orderId,[{product_id:zero.product,quantity:2}]));
 await q("INSERT INTO promo_redemptions(user_id,status,surface,reference_id) VALUES($1,'reserved','marketplace',$2)",[zero.buyer,String(zero.orderId)]);
 await tx(c=>settle.settleZeroInTransaction(c,{orderId:zero.orderId,customerId:zero.buyer}));
 assert.equal((await q('SELECT quantity FROM shopping_cart_items WHERE id=$1',[zero.item])).rows[0].quantity,3);
 assert.equal((await q('SELECT status FROM promo_redemptions WHERE reference_id=$1',[String(zero.orderId)])).rows[0].status,'redeemed');
 const bonus=await make({total:1000,amount:700,bonus:300});
 await tx(c=>stock.reserveStockForOrder(c,bonus.orderId,[{product_id:bonus.product,quantity:2}]));
 await assert.rejects(tx(c=>settle.settleCardInTransaction(c,{orderId:bonus.orderId,paymentIntent:bonus.payment})),/reconciliation/);
 await q("INSERT INTO credit_bonus_spend_allocations(user_id,currency_code,reference_type,reference_id,amount_minor,restored_minor) VALUES($1,'USD','marketplace_order',$2,300,0)",[bonus.buyer,String(bonus.orderId)]);
 await tx(c=>settle.settleCardInTransaction(c,{orderId:bonus.orderId,paymentIntent:bonus.payment}));
 // Real card and no-card settlement entry points share exact royalty
 // evidence, even when the webhook wins or a confirmation replays.
 const franchiseOwner=id(),application=id(),agreement=id();
 await q('INSERT INTO users VALUES($1)',[franchiseOwner]);
 await q("INSERT INTO franchise_applications VALUES($1,$2,'FixtureCity','FixtureRegion','US','launched')",[application,franchiseOwner]);
 await q("INSERT INTO franchise_agreements(id,application_id,royalty_bps,marketing_fee_bps,currency,agreement_version,signed_at,countersigned_at) VALUES($1,$2,500,200,'USD','fixture-v1',now(),now())",[agreement,application]);
 const ship=async f=>{await q("UPDATE marketplace_orders SET shipping_address=$2,fulfillment_method='shipping' WHERE id=$1",[f.orderId,JSON.stringify({city:'FixtureCity',state:'FixtureRegion',country:'US'})]);await tx(c=>stock.reserveStockForOrder(c,f.orderId,[{product_id:f.product,quantity:2}]));};
 const cardRoyalty=await make();await ship(cardRoyalty);
 await tx(c=>settle.settleCardInTransaction(c,{orderId:cardRoyalty.orderId,paymentIntent:cardRoyalty.payment}));
 await tx(c=>settle.settleCardInTransaction(c,{orderId:cardRoyalty.orderId,customerId:cardRoyalty.buyer,paymentIntent:cardRoyalty.payment}));
 const walletRoyalty=await make({total:1000,amount:0,bonus:1000});await ship(walletRoyalty);
 await q("INSERT INTO credit_bonus_spend_allocations(user_id,currency_code,reference_type,reference_id,amount_minor,restored_minor) VALUES($1,'USD','marketplace_order',$2,1000,0)",[walletRoyalty.buyer,String(walletRoyalty.orderId)]);
 await tx(c=>settle.settleZeroInTransaction(c,{orderId:walletRoyalty.orderId,customerId:walletRoyalty.buyer}));
 const accrued=await q('SELECT state,royalty_minor,marketing_minor FROM marketplace_franchise_royalty_evidence ORDER BY order_id');
 assert.deepEqual(accrued.rows.map(r=>[r.state,Number(r.royalty_minor),Number(r.marketing_minor)]),[['accrued',50,20],['accrued',50,20]]);
 assert.equal((await q("SELECT count(*)::int n FROM platform_ledger WHERE type='franchise_royalty'")).rows[0].n,2);
 assert.equal((await q('SELECT marketing_fee_accrued_cents FROM franchise_agreements WHERE id=$1',[agreement])).rows[0].marketing_fee_accrued_cents,40);
 await q('UPDATE marketplace_transactions SET refunded_amount_cents=100 WHERE order_id=$1',[cardRoyalty.orderId]);
 await q("UPDATE marketplace_orders SET status='refunded' WHERE id=$1",[walletRoyalty.orderId]);
 const observed=(await q('SELECT refunded_card_minor,refund_review_required,order_refunded_status FROM marketplace_franchise_royalty_evidence ORDER BY order_id')).rows;
 assert.deepEqual(observed.map(r=>[Number(r.refunded_card_minor),r.refund_review_required,r.order_refunded_status]),[[100,true,false],[0,true,true]]);
 assert.equal((await q('SELECT sum(amount_cents)::int n FROM platform_ledger')).rows[0].n,100); // no invented reversal
 await assert.rejects(q("INSERT INTO franchise_marketing_fee_accruals(agreement_id,source_type,source_id,marketing_cents) VALUES($1,'marketplace_sale','999999',1)",[agreement]),{code:'23514'});
 const badCurrency=await make();await ship(badCurrency);await q("UPDATE franchise_agreements SET currency='HTG' WHERE id=$1",[agreement]);
 await tx(c=>settle.settleCardInTransaction(c,{orderId:badCurrency.orderId,paymentIntent:badCurrency.payment}));
 assert.equal((await q('SELECT review_reason FROM marketplace_franchise_royalty_evidence WHERE order_id=$1',[badCurrency.orderId])).rows[0].review_reason,'currency_mismatch');
 assert.equal((await q('SELECT sum(amount_cents)::int n FROM platform_ledger')).rows[0].n,100);
 // Competing buyer cannot reserve the last units concurrently.
 const f=await make(),other=await make({available:0});
 const outcomes=await Promise.allSettled([tx(c=>stock.reserveStockForOrder(c,f.orderId,[{product_id:f.product,quantity:2}])),tx(c=>stock.reserveStockForOrder(c,other.orderId,[{product_id:f.product,quantity:2}]))]);
 assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
 assert.equal((await q('SELECT reserved_quantity FROM marketplace_products WHERE id=$1',[f.product])).rows[0].reserved_quantity,2);
 }finally{if(oldGrowth===undefined)delete process.env.GROWTH_TRACKING_HARD_OFF;else process.env.GROWTH_TRACKING_HARD_OFF=oldGrowth;try{await admin.query('DROP SCHEMA '+schema+' CASCADE');}finally{admin.release();await pool.end();}}
});
