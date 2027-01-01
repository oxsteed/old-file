'use strict';
// Native PostgreSQL minimal synthetic prerequisite schema, actual complete
// additive pricing and exact allocation migrations; no external funds.
const fs=require('fs'),path=require('path');
const url=process.env.MARKETPLACE_EXACT_RETURN_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(process.env.NODE_ENV!=='test'||!['postgres:','postgresql:'].includes(u.protocol)||!['localhost','127.0.0.1'].includes(u.hostname)||u.pathname!=='/marketplace_exact_return_test'||u.search||u.hash)throw Error('Dedicated empty loopback marketplace_exact_return_test required');}
const describeDb=url?describe:describe.skip;
const read=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
describeDb('reviewed original Marketplace allocation native',()=>{
 let pool;
 beforeAll(async()=>{
  const {Pool}=jest.requireActual('pg');pool=new Pool({connectionString:url,max:2});
  const {rows:[proof]}=await pool.query("SELECT current_database() AS name,(SELECT count(*) FROM pg_tables WHERE schemaname='public') AS n");
  if(proof.name!=='marketplace_exact_return_test'||Number(proof.n)!==0)throw Error('Refusing nonempty fixture');
  await pool.query(`
CREATE TABLE marketplace_orders(id bigint PRIMARY KEY,status text,currency_code text,hub_marketplace_order_id uuid);
CREATE TABLE marketplace_suborders(id bigint PRIMARY KEY,order_id bigint);
CREATE TABLE marketplace_order_items(id bigint PRIMARY KEY,order_id bigint,suborder_id bigint,quantity integer,total_price_cents bigint,unit_price_cents bigint);
CREATE TABLE marketplace_transaction_refunds(id bigint PRIMARY KEY,order_id bigint,amount_cents bigint CHECK(amount_cents>0),status text,provider_refund_id text);
CREATE TABLE marketplace_return_refund_links(refund_id bigint PRIMARY KEY,order_id bigint,cash_minor bigint,bonus_minor bigint,credit_minor bigint);
CREATE TABLE marketplace_refund_item_allocations(refund_id bigint,order_item_id bigint,quantity int,gross_merchandise_minor bigint,buyer_portion_minor bigint,PRIMARY KEY(refund_id,order_item_id));
`);
 await pool.query(read('20270101014500_operational_pricing_policies.sql'));
 await pool.query(read('20270101113021_marketplace_line_refund_allocation.sql'));
 });
 afterAll(async()=>{if(pool)await pool.end();});
 test('independent review, immutable original basis and exact wallet-only link',async()=>{
 await pool.query(`
INSERT INTO marketplace_orders VALUES(1,'pending','USD',NULL);
INSERT INTO marketplace_suborders VALUES(11,1);
INSERT INTO marketplace_order_items VALUES(91,1,11,3,300,100);
INSERT INTO pricing_operational_policies(policy_key,revision,terms,request_id,created_by) VALUES('retail_return_allocation',1,'{"enabled":1,"refund_original_freight":1}',gen_random_uuid(),gen_random_uuid());
UPDATE pricing_operational_policies SET status='active',effective_from=clock_timestamp()+interval '1 millisecond',approved_by=gen_random_uuid(),approved_at=clock_timestamp(),approval_request_id=gen_random_uuid();
SELECT pg_sleep(0.01);
INSERT INTO marketplace_return_allocation_orders(order_id,policy_revision,refund_original_freight)VALUES(1,1,true);
INSERT INTO marketplace_order_item_refund_basis VALUES(91,1,11,3,300,13,23,7,0,100,217);
UPDATE marketplace_orders SET status='paid';
BEGIN;
INSERT INTO marketplace_transaction_refunds VALUES(1,1,0,'pending',NULL,'wallet');
INSERT INTO marketplace_return_refund_links VALUES(1,1,0,100,217);
INSERT INTO marketplace_refund_item_allocations VALUES(1,91,3,300,317,0,13,23,7,0,100,217);
UPDATE marketplace_transaction_refunds SET status='succeeded';
COMMIT;
`);
 const {rows:[r]}=await pool.query('SELECT * FROM marketplace_transaction_refunds WHERE id=1');
 expect(r).toMatchObject({amount_cents:'0',status:'succeeded',settlement_kind:'wallet',provider_refund_id:null});
 await expect(pool.query('UPDATE marketplace_order_item_refund_basis SET cash_minor=1 WHERE order_item_id=91')).rejects.toMatchObject({code:'23514'});
 await expect(pool.query("INSERT INTO marketplace_transaction_refunds VALUES(2,1,0,'pending',NULL,'wallet')")).rejects.toMatchObject({code:'23514'});
 await pool.query("INSERT INTO marketplace_transaction_refunds VALUES(3,1,100,'pending',NULL,'card')");
 await expect(pool.query('INSERT INTO marketplace_refund_item_allocations VALUES(3,91,1,100,105,0,4,7,2,0,33,72)')).rejects.toMatchObject({code:'23514'});
 });
});
