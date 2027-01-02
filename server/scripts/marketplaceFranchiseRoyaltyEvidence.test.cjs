'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {recordPaidMarketplaceRoyalty,listReviews}=require('../services/marketplaceFranchiseRoyalty');
test('pinned USD royalty, exact zero-card evidence, review on refund and old-image refusal',async()=>{
 const {PGlite}=require('@electric-sql/pglite'),db=new PGlite();
 try{
 await db.exec(`CREATE TABLE users(id uuid primary key);
 CREATE TABLE franchise_applications(id uuid primary key,owner_user_id uuid,desired_city text,desired_region text,desired_country text,status text);
 CREATE TABLE franchise_territory_areas(application_id uuid,area_type text,city text,region text,country text);
 CREATE TABLE franchise_agreements(id uuid primary key,application_id uuid,royalty_bps int,marketing_fee_bps int,currency char(3),agreement_version text,signed_at timestamptz,countersigned_at timestamptz,marketing_fee_accrued_cents int default 0,updated_at timestamptz default now());
 CREATE TABLE marketplace_orders(id bigint primary key,total_cents bigint,currency_code char(3),status text,payment_method text,hub_marketplace_order_id uuid,bonus_paid_minor bigint,credit_paid_minor bigint,shipping_address jsonb,fulfillment_method text);
 CREATE TABLE marketplace_transactions(id bigserial primary key,order_id bigint,amount_cents bigint,currency text,status text,refunded_amount_cents bigint default 0);
 CREATE TABLE marketplace_transaction_refunds(id bigint primary key,order_id bigint,transaction_id bigint,status text,settled_at timestamptz);
 CREATE TABLE marketplace_order_items(id bigint primary key,order_id bigint);
 CREATE TABLE marketplace_refund_item_allocations(refund_id bigint,order_item_id bigint,gross_merchandise_minor bigint);
 CREATE TABLE platform_ledger(id bigserial primary key,user_id uuid,type text,amount_cents int,currency char(3),description text,metadata jsonb,source_type text,idempotency_key text unique);
 CREATE RULE ledger_no_update AS ON UPDATE TO platform_ledger DO INSTEAD NOTHING;
 CREATE RULE ledger_no_delete AS ON DELETE TO platform_ledger DO INSTEAD NOTHING;
 CREATE TABLE franchise_marketing_fee_accruals(id bigserial primary key,agreement_id uuid,source_type text,source_id text,marketing_cents int,UNIQUE(agreement_id,source_type,source_id));`);
 await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/20270101113026_marketplace_franchise_royalty_evidence.sql'),'utf8'));
 const [owner,application,agreement]=Array.from({length:3},randomUUID);
 await db.query('INSERT INTO users VALUES($1)',[owner]);
 await db.query("INSERT INTO franchise_applications VALUES($1,$2,'TestCity','TestRegion','US','launched')",[application,owner]);
 await db.query("INSERT INTO franchise_agreements(id,application_id,royalty_bps,marketing_fee_bps,currency,agreement_version,signed_at,countersigned_at) VALUES($1,$2,500,200,'USD','reviewed-v1',NOW(),NOW())",[agreement,application]);
 const make=async(id,bonus=0)=>{
 const {rows:[order]}=await db.query("INSERT INTO marketplace_orders VALUES($1,1001,'USD','paid',NULL,NULL,$2,0,$3,'shipping') RETURNING *",[id,bonus,JSON.stringify({city:'TestCity',state:'TestRegion',country:'US'})]);
 await db.query("INSERT INTO marketplace_transactions(order_id,amount_cents,currency,status) VALUES($1,$2,'usd','succeeded')",[id,1001-bonus]);return order;};
 const settle=order=>db.transaction(c=>recordPaidMarketplaceRoyalty(c,{order,terms:{total:1001}}));
 const card=await make(1),wallet=await make(2,1001);
 assert.deepEqual(await settle(card),{state:'accrued',royaltyMinor:50,marketingMinor:20});
 assert.equal((await settle(card)).state,'accrued');
 assert.deepEqual(await settle(wallet),{state:'accrued',royaltyMinor:50,marketingMinor:20});
 assert.equal((await db.query('SELECT count(*)::int n FROM platform_ledger')).rows[0].n,2);
 assert.equal((await db.query('SELECT marketing_fee_accrued_cents FROM franchise_agreements')).rows[0].marketing_fee_accrued_cents,40);
 await assert.rejects(db.query("INSERT INTO platform_ledger(user_id,type,amount_cents,currency,metadata,source_type,idempotency_key) VALUES($1,'franchise_royalty',50,'usd',$2,'franchise_royalty','franchise-royalty:marketplace_sale:3')",[owner,JSON.stringify({source_type:'marketplace_sale',source_id:'3'})]),{code:'23514'});
 await assert.rejects(db.query("INSERT INTO franchise_marketing_fee_accruals(agreement_id,source_type,source_id,marketing_cents) VALUES($1,'marketplace_sale','3',20)",[agreement]),{code:'23514'});
 await db.query("UPDATE marketplace_transactions SET refunded_amount_cents=101 WHERE order_id=1");
 // An exact historic partial wallet refund already settled before this migration.
 await db.query("INSERT INTO marketplace_transaction_refunds SELECT 11,2,id,'succeeded',NOW() FROM marketplace_transactions WHERE order_id=2");
 assert.equal((await db.query('SELECT refund_review_required FROM marketplace_franchise_royalty_evidence WHERE order_id=2')).rows[0].refund_review_required,false);
 await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/20270101113330_marketplace_royalty_settled_refund_review.sql'),'utf8'));
 assert.equal((await db.query('SELECT refund_review_required FROM marketplace_franchise_royalty_evidence WHERE order_id=2')).rows[0].refund_review_required,true);
 assert.equal((await db.query('SELECT status FROM marketplace_orders WHERE id=2')).rows[0].status,'paid');
 await db.query("INSERT INTO marketplace_order_items VALUES(31,2)");
 await db.query("INSERT INTO marketplace_refund_item_allocations VALUES(11,31,125)");
 await db.query("UPDATE marketplace_orders SET status='refunded' WHERE id=2");
 const {items}=await listReviews(db);
 const allocated=items.find(r=>Number(r.order_id)===2);assert.equal(allocated.settled_refund_count,1);assert.equal(allocated.unallocated_refund_count,0);assert.equal(allocated.observed_allocated_merchandise_minor,'125');
 assert.equal(items.find(r=>Number(r.order_id)===1).observed_allocated_merchandise_minor,null);
 assert.deepEqual(items.map(r=>[Number(r.order_id),Number(r.refunded_card_minor),r.order_refunded_status]).sort((a,b)=>a[0]-b[0]),[[1,101,false],[2,0,true]]);
 assert.equal((await db.query('SELECT sum(amount_cents)::int n FROM platform_ledger')).rows[0].n,100);
 await assert.rejects(db.query("UPDATE marketplace_franchise_royalty_evidence SET royalty_minor=0 WHERE order_id=1"),{code:'23514'});
 await assert.rejects(db.query("UPDATE marketplace_franchise_royalty_evidence SET refund_review_required=FALSE WHERE order_id=1"),{code:'23514'});
 const n=await make(3);await db.query("UPDATE franchise_agreements SET currency='HTG'");
 assert.equal((await settle(n)).state,'review_required');
 assert.equal((await db.query('SELECT review_reason FROM marketplace_franchise_royalty_evidence WHERE order_id=3')).rows[0].review_reason,'currency_mismatch');
 await db.query("UPDATE franchise_agreements SET currency='USD'");
 const broken=await make(4);await db.exec("ALTER TABLE franchise_marketing_fee_accruals ADD CONSTRAINT fixture_refuse_marketing CHECK(marketing_cents<20) NOT VALID");
 assert.equal((await settle(broken)).state,'review_required');
 assert.equal((await db.query('SELECT sum(amount_cents)::int n FROM platform_ledger')).rows[0].n,100);
 assert.equal((await db.query('SELECT marketing_fee_accrued_cents FROM franchise_agreements')).rows[0].marketing_fee_accrued_cents,40);
 // Actual new partial wallet return: the old card/whole-order triggers do not
 // fire. Duplicate settled-status replay must not change the review timestamp.
 await db.exec('ALTER TABLE franchise_marketing_fee_accruals DROP CONSTRAINT fixture_refuse_marketing');
 const nextWallet=await make(5,1001);await settle(nextWallet);
 await db.query("INSERT INTO marketplace_transaction_refunds SELECT 15,5,id,'pending',NULL FROM marketplace_transactions WHERE order_id=5");
 const readReview=()=>db.query('SELECT refund_review_required,refunded_card_minor,updated_at FROM marketplace_franchise_royalty_evidence WHERE order_id=5').then(r=>r.rows[0]);
 assert.equal((await readReview()).refund_review_required,false);
 await db.query("UPDATE marketplace_transaction_refunds SET status='succeeded',settled_at=NOW() WHERE id=15");
 const marked=await readReview();assert.equal(marked.refund_review_required,true);assert.equal(String(marked.refunded_card_minor),'0');
 assert.equal((await db.query('SELECT status FROM marketplace_orders WHERE id=5')).rows[0].status,'paid');
 await db.query("UPDATE marketplace_transaction_refunds SET status='succeeded' WHERE id=15");assert.deepEqual(await readReview(),marked);
 await assert.rejects(db.query('UPDATE marketplace_transaction_refunds SET order_id=1 WHERE id=15'),{code:'23514'});
 const latest=await listReviews(db);const unknown=latest.items.find(r=>Number(r.order_id)===5);
 assert.equal(unknown.unallocated_refund_count,1);assert.equal(unknown.observed_allocated_merchandise_minor,null);
 assert.equal((await db.query('SELECT sum(amount_cents)::int n FROM platform_ledger')).rows[0].n,150);
 }finally{await db.close();}
});
