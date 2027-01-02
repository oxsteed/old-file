'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const source=require('../services/deliverySourceBinding');
const owner='00000000-0000-4000-8000-000000000001',buyer='00000000-0000-4000-8000-000000000002',other='00000000-0000-4000-8000-000000000003';
const origin={address:'10 Test Street',city:'Columbus',state:'OH',country:'US',lat:40,lng:-83};
const destination={address:'20 Test Street',city:'Columbus',state:'OH',country:'US',lat:40.1,lng:-83.1};
test('source shape is an explicit allowlist, not client-provided status or participants',()=>{
 assert.equal(source.normalizeSource(undefined),null);
 assert.deepEqual(source.normalizeSource({type:'tool_booking',id:'2',leg:'return'}),{type:'tool_booking',id:'2',leg:'return'});
 for(const bad of [{type:'tool_booking',id:9007199254740992,leg:'return'},{type:'tool_booking',id:'2',leg:'dispatch'},{type:'unknown',id:2,leg:'dispatch'},{type:'tool_booking',id:2,leg:'return',paid:true}])
   assert.throws(()=>source.normalizeSource(bad),/unavailable/);
});
test('real SQL source lock, exact scope/payment/route, duplicate leg, shipping exclusion and verified reverse rental',async()=>{
 const url=process.env.DELIVERY_SOURCE_DB_URL||process.env.STATEMENT_TEST_DATABASE_URL;
 let pg;
 if(url){
   const {isDisposableDatabase}=require('../__tests__/helpers/statementTestDatabase');
   assert.ok(isDisposableDatabase(url),'A disposable loopback credit_statement_test DB is required');
   const {Client}=require('pg'),client=new Client({connectionString:url});
   const schema='courier_source_fixture_'+require('node:crypto').randomBytes(6).toString('hex');
   await client.connect();
   try{await client.query('CREATE SCHEMA '+schema);await client.query('SET search_path TO '+schema);}
   catch(e){await client.end();throw e;}
   pg={query:(...args)=>client.query(...args),exec:sql=>client.query(sql),close:async()=>{try{await client.query('DROP SCHEMA '+schema+' CASCADE');}finally{await client.end();}}};
 }else{
   const mod=process.env.DELIVERY_SOURCE_PGLITE_MODULE;assert.ok(mod&&path.isAbsolute(mod),'Set a disposable native DSN or absolute PGlite module');
   const {PGlite}=require(mod);pg=new PGlite();
 }
 const prior=process.env.DELIVERY_SOURCE_BINDINGS_ENABLED;
 const q=(sql,args)=>pg.query(sql,args), tx=async action=>{await pg.exec('BEGIN');try{const r=await action();await pg.exec('COMMIT');return r;}catch(e){await pg.exec('ROLLBACK');throw e;}};
 const marketplace={type:'marketplace_suborder',id:'101',leg:'dispatch'},tool={type:'tool_booking',id:'201',leg:'outbound'},ret={...tool,leg:'return'};
 try {
 await pg.exec(`
 CREATE TABLE businesses(id int PRIMARY KEY,user_id uuid,deleted_at timestamptz,address_street text,address_city text,address_state text,address_country text,address_zip text);
 CREATE TABLE marketplace_orders(id bigint PRIMARY KEY,customer_id uuid,status text,currency_code char(3),fulfillment_method text,total_cents bigint,bonus_paid_minor bigint,credit_paid_minor bigint,shipping_address jsonb,shipped_at timestamptz,tracking_number text,hub_marketplace_order_id uuid,subtotal_cents bigint DEFAULT 5000,tax_cents bigint DEFAULT 0,shipping_cents bigint DEFAULT 0,discount_cents bigint DEFAULT 0);
 CREATE TABLE marketplace_suborders(id bigint PRIMARY KEY,order_id bigint,seller_business_id int,seller_owner_id uuid,status text,currency_code char(3),manual_paid_minor bigint,credit_paid_minor bigint DEFAULT 0,bonus_paid_minor bigint DEFAULT 0,subtotal_cents bigint DEFAULT 5000,tax_cents bigint DEFAULT 0,shipping_cents bigint DEFAULT 0,discount_cents bigint DEFAULT 0,total_cents bigint DEFAULT 5000);
 CREATE TABLE marketplace_transactions(id bigserial PRIMARY KEY,order_id bigint,status text,currency text,amount_cents bigint,refunded_amount_cents bigint,payment_intent_id text);
 CREATE TABLE marketplace_transaction_refunds(order_id bigint,status text);
 CREATE TABLE marketplace_products(id int PRIMARY KEY,is_digital boolean,source_business_id int,source text);
 CREATE TABLE marketplace_order_items(order_id bigint,suborder_id bigint,product_id int,fulfilled_quantity integer NOT NULL DEFAULT 0);
 CREATE TABLE stripe_chargebacks(stripe_payment_intent_id text);
 CREATE TABLE marketplace_credit_allocations(id bigserial PRIMARY KEY,order_id bigint);
 CREATE TABLE oxsteed_credit_holds(reference_type text,reference_id text);
 CREATE TABLE oxsteed_credit_transactions(reference_type text,reference_id text,transaction_type text);
 CREATE TABLE tool_rentals(id int PRIMARY KEY,user_id uuid,location_lat numeric,location_lng numeric,delivery_available boolean,pickup_only boolean);
 CREATE TABLE tool_rentals_bookings(id bigint PRIMARY KEY,tool_id int,owner_id uuid,customer_id uuid,status text,owner_approval text,agreement_snapshot jsonb,payment_confirmed_at timestamptz,checkout_acknowledged_at timestamptz);
 CREATE TABLE tool_rental_invoices(booking_id bigint,customer_id uuid,owner_id uuid,tool_id int,status text,payment_confirmed_at timestamptz,payment_proof_submitted_at timestamptz);
 CREATE TABLE delivery_jobs(id bigint PRIMARY KEY,customer_user_id uuid,status text,proof_verified_at timestamptz,delivered_at timestamptz,picked_up_at timestamptz,
   origin_address text,origin_city text,origin_state text,origin_country text,origin_lat numeric,origin_lng numeric,
   destination_address text,destination_city text,destination_state text,destination_country text,destination_lat numeric,destination_lng numeric,quote_id bigint);
 CREATE TABLE delivery_proofs(delivery_job_id bigint,verification_status text,verified_at timestamptz);
 CREATE TABLE delivery_payments(id bigint PRIMARY KEY,delivery_job_id bigint,delivery_extra_id bigint,customer_user_id uuid,amount_cents bigint,currency text,status text,captured_at timestamptz,refunded_amount_cents bigint,service_version int,payment_intent_id text,charge_id text);
 CREATE TABLE platform_ledger(metadata jsonb,source_type text,amount_cents bigint,user_id uuid,currency text,stripe_payment_intent_id text,stripe_charge_id text);
 CREATE TABLE delivery_payment_refunds(payment_id bigint,target_refunded_cents bigint,status text);
 CREATE TABLE delivery_quotes(id bigint PRIMARY KEY,delivery_job_id bigint,customer_user_id uuid,request_hash text,input_snapshot jsonb);
 `);
 for(const file of ['20270101113030_delivery_source_bindings.sql','20270101113031_delivery_marketplace_line_custody.sql'])await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations',file),'utf8'));
 await q("INSERT INTO businesses VALUES(1,$1,NULL,'10 Test Street','Columbus','OH','US','43210'),(2,$2,NULL,'Other','Columbus','OH','US','43210')",[owner,other]);
 await q("INSERT INTO marketplace_orders(id,customer_id,status,currency_code,fulfillment_method,total_cents,bonus_paid_minor,credit_paid_minor,shipping_address,shipped_at,tracking_number) VALUES(1,$1,'paid','USD','shipping',5000,0,0,$2,NULL,NULL)",[buyer,JSON.stringify({street:destination.address,city:destination.city,state:destination.state,zip:'43211',country:'US'})]);
 await q("INSERT INTO marketplace_suborders(id,order_id,seller_business_id,seller_owner_id,status,currency_code,manual_paid_minor) VALUES(101,1,1,$1,'paid','USD',0)",[owner]);
 await pg.exec("INSERT INTO marketplace_products VALUES(1,false,1,'business'); INSERT INTO marketplace_order_items VALUES(1,101,1,0); INSERT INTO marketplace_transactions(order_id,status,currency,amount_cents,refunded_amount_cents,payment_intent_id) VALUES(1,'succeeded','usd',5000,0,'pi_fixture')");
 await q("INSERT INTO tool_rentals VALUES(10,$1,40,-83,true,false)",[owner]);
 await q("INSERT INTO tool_rentals_bookings VALUES(201,10,$1,$2,'payment_confirmed','approved',$3,now(),NULL)",[owner,buyer,JSON.stringify({rental:{fulfillment:'delivery'}})]);
 await q("INSERT INTO tool_rental_invoices VALUES(201,$1,$2,10,'payment_confirmed',now(),now())",[buyer,owner]);
 for(const [id,payer] of [[1,owner],[2,owner],[3,buyer],[4,buyer]])await q("INSERT INTO delivery_jobs VALUES($1,$2,'posted',NULL,NULL,NULL,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$1,FALSE)",[id,payer,origin.address,origin.city,origin.state,origin.country,origin.lat,origin.lng,destination.address,destination.city,destination.state,destination.country,destination.lat,destination.lng]);
 await pg.exec('ALTER TABLE delivery_jobs ADD COLUMN customer_total_cents bigint DEFAULT 2500');
 delete process.env.DELIVERY_SOURCE_BINDINGS_ENABLED;
 assert.equal((await source.readSource(pg,marketplace,owner)).canRequest,false);
 process.env.DELIVERY_SOURCE_BINDINGS_ENABLED='true';
 assert.deepEqual(await source.listMarketplaceSources(pg,1,other),[]);
 assert.equal((await source.readSource(pg,marketplace,owner)).canRequest,true);
 assert.equal((await source.readSource(pg,marketplace,buyer)).canRequest,false);
 await assert.rejects(source.readSource(pg,marketplace,other),/not found/);
 await assert.rejects(source.authorizeSource(pg,marketplace,buyer,{origin,destination}),/not found/);
 await assert.rejects(source.authorizeSource(pg,marketplace,owner,{origin,destination:{...destination,address:'wrong'}}),/unavailable/);
 await pg.exec("UPDATE marketplace_transactions SET status='processing'");
 await assert.rejects(source.authorizeSource(pg,marketplace,owner,{origin,destination}),/unavailable/);
 await pg.exec("UPDATE marketplace_transactions SET status='succeeded'");
 await tx(async()=>{const context=await source.authorizeSource(pg,marketplace,owner,{lock:true,origin,destination});await source.bindSource(pg,marketplace,owner,1);await q('INSERT INTO delivery_quotes VALUES(1,1,$1,$2,$3)',[owner,'test-hash',JSON.stringify({sourceRevision:source.sourceRevision(marketplace,context,'test-hash')})]);});
 await assert.rejects(tx(()=>source.bindSource(pg,marketplace,owner,2)),/already linked/);
 assert.equal((await source.readSource(pg,marketplace,owner)).jobId,'1');
 const buyerView=await source.readSource(pg,marketplace,buyer);
 assert.equal(buyerView.jobId,null);assert.equal(Object.hasOwn(buyerView,'courierPayment'),false);
 assert.equal((await source.readSource(pg,marketplace,owner)).courierPayment,'required');
 await q("INSERT INTO delivery_payments VALUES(11,1,NULL,$1,2500,'USD','pending',NULL,0,1,'pi_courier','ch_courier')",[owner]);
 assert.equal((await source.readSource(pg,marketplace,owner)).courierPayment,'pending');
 await pg.exec("UPDATE delivery_payments SET status='paid',captured_at=now()");
 assert.equal((await source.readSource(pg,marketplace,owner)).courierPayment,'review','paid-looking row alone does not confirm');
 await q("INSERT INTO platform_ledger VALUES($1,'delivery_payment',2500,$2,'USD','pi_courier','ch_courier')",[JSON.stringify({deliveryLedgerKey:'delivery:11:capture'}),owner]);
 assert.equal((await source.readSource(pg,marketplace,owner)).courierPayment,'confirmed');
 await pg.exec("INSERT INTO delivery_payment_refunds VALUES(11,2500,'pending')");
 assert.equal((await source.readSource(pg,marketplace,owner)).courierPayment,'review');
 assert.equal(Object.hasOwn(await source.readSource(pg,marketplace,buyer),'courierPayment'),false);

 await assert.rejects(q("UPDATE marketplace_orders SET status='processing',shipped_at=now() WHERE id=1"),/active local courier leg/);
 await assert.rejects(q('UPDATE marketplace_order_items SET fulfilled_quantity=1 WHERE suborder_id=101'),/active local courier leg/);
 await tx(async()=>source.assertDispatchSource(pg,(await q('SELECT * FROM delivery_jobs WHERE id=1')).rows[0]));
 await pg.exec("UPDATE marketplace_orders SET shipping_address=jsonb_set(shipping_address,'{zip}','\"43212\"') WHERE id=1");
 await assert.rejects(tx(async()=>source.assertDispatchSource(pg,(await q('SELECT * FROM delivery_jobs WHERE id=1')).rows[0])),/unavailable/);
 await pg.exec("UPDATE marketplace_orders SET shipping_address=jsonb_set(shipping_address,'{zip}','\"43211\"') WHERE id=1");
 await pg.exec("INSERT INTO marketplace_transaction_refunds VALUES(1,'pending')");
 await assert.rejects(tx(async()=>source.assertDispatchSource(pg,(await q('SELECT * FROM delivery_jobs WHERE id=1')).rows[0])),/unavailable/);
 await pg.exec("DELETE FROM marketplace_transaction_refunds");
 assert.equal((await source.readSource(pg,tool,buyer)).canRequest,true);
 assert.equal((await source.readSource(pg,tool,owner)).canRequest,false);
 await assert.rejects(source.authorizeSource(pg,tool,buyer,{origin:{...origin,lat:41},destination}),/unavailable/);
 await assert.rejects(source.authorizeSource(pg,ret,buyer,{origin:destination,destination:origin}),/unavailable/);
 await tx(async()=>{await source.authorizeSource(pg,tool,buyer,{lock:true,origin,destination});await source.bindSource(pg,tool,buyer,3);});
 await pg.exec("UPDATE tool_rentals_bookings SET checkout_acknowledged_at=now() WHERE id=201; UPDATE delivery_jobs SET status='delivered',delivered_at=now() WHERE id=3");
 await assert.rejects(source.authorizeSource(pg,ret,buyer,{origin:destination,destination:origin}),/unavailable/);
 await pg.exec("UPDATE delivery_jobs SET proof_verified_at=now(),picked_up_at=now() WHERE id=3");
 assert.equal((await source.readSource(pg,tool,owner)).verifiedDelivery,false);
 await assert.rejects(source.authorizeSource(pg,ret,buyer,{origin:destination,destination:origin}),/unavailable/);
 await pg.exec("INSERT INTO delivery_proofs VALUES(3,'verified',now())");
 assert.equal((await source.readSource(pg,tool,owner)).verifiedDelivery,true);
 await tx(async()=>{await source.authorizeSource(pg,ret,buyer,{lock:true,origin:destination,destination:origin});await source.bindSource(pg,ret,buyer,4);});
 assert.equal((await q('SELECT status FROM tool_rentals_bookings WHERE id=201')).rows[0].status,'payment_confirmed');
 assert.equal((await q('SELECT status FROM marketplace_orders WHERE id=1')).rows[0].status,'paid');
 }finally{if(prior===undefined)delete process.env.DELIVERY_SOURCE_BINDINGS_ENABLED;else process.env.DELIVERY_SOURCE_BINDINGS_ENABLED=prior;await pg.close();}
});
