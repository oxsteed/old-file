'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
let mockDb;
jest.mock('../utils/transaction',()=>({withTransaction:(_pool,fn)=>mockDb.transaction(fn)}));
const svc=require('../services/marketplaceSlaService');
const id=()=>crypto.randomUUID();
const pg=process.env.PGLITE_MODULE;
const config=()=>({enabled:true,acceptance_minutes:15,shipment_minutes:30,return_review_minutes:60,refund_evidence_minutes:90,requestId:id()});
test('retail clock settings must be bounded explicit elapsed minutes or disabled',()=>{
 expect(svc.validatePolicy(config())).toEqual([15,30,60,90]);
 expect(()=>svc.validatePolicy({...config(),acceptance_minutes:14})).toThrow();
 expect(()=>svc.validatePolicy({...config(),shipment_minutes:'30'})).toThrow();
 expect(()=>svc.validatePolicy({...config(),enabled:false})).toThrow();
 expect(()=>svc.validatePolicy({...config(),response_minutes:30})).toThrow();
});
(pg?test:test.skip)('actual PostgreSQL-compatible triggers, independent reviewed policy, scheduler and exact case stop conditions',async()=>{
 const {PGlite}=require(pg);mockDb=new PGlite();
 try{
  await mockDb.exec(`
   CREATE TABLE oxsteed_credit_stepup_challenges(action_type text CONSTRAINT oxsteed_credit_stepup_challenges_action_type_check CHECK(action_type IN ('settings_change_approve','fee_config_update')));
   CREATE TABLE users(id uuid PRIMARY KEY,role text,is_active bool DEFAULT true,deleted_at timestamptz,is_banned bool DEFAULT false,is_restricted bool DEFAULT false,is_suspended bool DEFAULT false);
   CREATE TABLE marketplace_orders(id bigint PRIMARY KEY,hub_marketplace_order_id bigint);
   CREATE TABLE marketplace_suborders(id bigint PRIMARY KEY,order_id bigint,seller_business_id int,status text,fulfillment_state text);
   CREATE TABLE marketplace_order_items(id bigint PRIMARY KEY,suborder_id bigint,quantity int);
   CREATE TABLE marketplace_shipment_lines(order_item_id bigint,suborder_id bigint,quantity int);
   CREATE TABLE order_return_requests(id uuid PRIMARY KEY,order_id bigint,seller_suborder_id bigint,scope_version int,status text);
   CREATE TABLE marketplace_transaction_refunds(id bigint PRIMARY KEY,order_id bigint,status text);
   CREATE TABLE marketplace_manual_refund_evidence(refund_id bigint,merchant_attested_at timestamptz);
   CREATE TABLE support_conversations(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),case_number serial,status text,business_id int,customer_id uuid,agent_id uuid,guest_name text,guest_email text,subject text,category text,area text,priority text,sla_due_at timestamptz,sla_first_response_target timestamp,sla_resolution_target timestamp,linked_type text,linked_id text,metadata jsonb,client_request_id uuid,channel text,created_at timestamptz,updated_at timestamptz,last_message_at timestamptz,resolved_at timestamptz,message_count int,customer_message_count int);
   CREATE UNIQUE INDEX support_idempotency ON support_conversations(client_request_id) WHERE client_request_id IS NOT NULL;
   CREATE TABLE support_conversation_messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),conversation_id uuid,sender_id uuid,sender_name text,sender_email text,content text,is_agent bool,message_type text,created_at timestamptz,updated_at timestamptz);
   CREATE TABLE conversation_assignments(conversation_id uuid);
  `);
  await mockDb.exec(fs.readFileSync(path.join(__dirname,'../migrations/20270101113023_marketplace_retail_sla.sql'),'utf8'));
  const a=id(),b=id();await mockDb.query("INSERT INTO users(id,role) VALUES($1,'super_admin'),($2,'super_admin')",[a,b]);
  await mockDb.exec("INSERT INTO marketplace_orders VALUES(1,NULL),(2,NULL),(3,123);INSERT INTO marketplace_suborders VALUES(10,1,4,'paid','awaiting_acceptance'),(20,2,5,'pending','awaiting_acceptance'),(30,3,4,'pending','awaiting_acceptance');");
  expect((await svc.list({},a)).active).toBeNull();
  expect((await mockDb.query('SELECT * FROM marketplace_sla_obligations')).rows).toHaveLength(0);
  const draft=await svc.draft({},a,config());
  await expect(svc.approve({},a,draft.id,{requestId:id(),confirmed:true})).rejects.toMatchObject({statusCode:403});
  await svc.approve({},b,draft.id,{requestId:id(),confirmed:true});
  await mockDb.exec("UPDATE marketplace_suborders SET status='paid' WHERE id IN (20,30);");
  const {rows:[accept]}=await mockDb.query('SELECT * FROM marketplace_sla_obligations');
  expect(accept).toMatchObject({stage:'acceptance',order_id:2,suborder_id:20});
  expect(new Date(accept.due_at)-new Date(accept.started_at)).toBe(15*60000);
  expect(await svc.sweep({})).toEqual({opened:0,closed:0});
  const future=new Date(Date.now()+24*3600000).toISOString();
  expect(await svc.sweep({},{asOf:future})).toEqual({opened:1,closed:0});
  expect(await svc.sweep({},{asOf:future})).toEqual({opened:0,closed:0});
  const {rows:[c]}=await mockDb.query('SELECT * FROM support_conversations');
  expect(c).toMatchObject({linked_type:'marketplace_sla_obligation',linked_id:accept.id,customer_id:null,business_id:null,sla_due_at:null,customer_message_count:0});
  expect((await mockDb.query('SELECT sender_id,message_type FROM support_conversation_messages')).rows).toEqual([{sender_id:null,message_type:'system'}]);
  await mockDb.exec("UPDATE marketplace_suborders SET fulfillment_state='accepted' WHERE id=20;INSERT INTO marketplace_order_items VALUES(200,20,2);");
  expect(await svc.sweep({},{asOf:future})).toEqual({opened:1,closed:1});
  const {rows:[shipment]}=await mockDb.query("SELECT * FROM marketplace_sla_obligations WHERE stage='shipment'");
  expect(new Date(shipment.due_at)-new Date(shipment.started_at)).toBe(30*60000);
  await expect(mockDb.query("UPDATE marketplace_sla_obligations SET due_at=due_at+interval '1 minute' WHERE id=$1",[shipment.id])).rejects.toMatchObject({code:'23514'});
  // Partial preparation does not close the shipment obligation.
  await mockDb.exec('INSERT INTO marketplace_shipment_lines VALUES(200,20,1)');
  expect((await mockDb.query("SELECT resolved_at FROM marketplace_sla_obligations WHERE stage='shipment'")).rows[0].resolved_at).toBeNull();
  await mockDb.exec('INSERT INTO marketplace_shipment_lines VALUES(200,20,1)');
  expect(await svc.sweep({},{asOf:future})).toEqual({opened:0,closed:1});
  const ret=id();
  await mockDb.query("INSERT INTO order_return_requests VALUES($1,2,20,1,'return_shipped')",[ret]);
  await mockDb.query("UPDATE order_return_requests SET status='received' WHERE id=$1",[ret]);
  await mockDb.exec("INSERT INTO marketplace_transaction_refunds VALUES(300,2,'pending');INSERT INTO marketplace_manual_refund_evidence VALUES(300,NULL);");
  expect(await svc.sweep({},{asOf:future})).toEqual({opened:2,closed:0});
  // A human-touched return case remains independently open; only the
  // merchant automation stops. Unrelated refund evidence closes separately.
  const {rows:[caseRef]}=await mockDb.query("SELECT support_case_id FROM marketplace_sla_obligations WHERE stage='return_review'");
  await mockDb.query('INSERT INTO conversation_assignments VALUES($1)',[caseRef.support_case_id]);
  await mockDb.query("UPDATE order_return_requests SET status='refunded' WHERE id=$1",[ret]);
  await mockDb.exec('UPDATE marketplace_manual_refund_evidence SET merchant_attested_at=now() WHERE refund_id=300');
  expect(await svc.sweep({},{asOf:future})).toEqual({opened:0,closed:1});
  expect((await mockDb.query('SELECT status FROM support_conversations WHERE id=$1',[caseRef.support_case_id])).rows[0].status).toBe('open');
  const disabled=await svc.draft({},a,{...config(),enabled:false,acceptance_minutes:null,shipment_minutes:null,return_review_minutes:null,refund_evidence_minutes:null});
  await svc.approve({},b,disabled.id,{requestId:id(),confirmed:true});
  await mockDb.exec("INSERT INTO marketplace_orders VALUES(4,NULL);INSERT INTO marketplace_suborders VALUES(40,4,4,'paid','awaiting_acceptance');");
  expect((await mockDb.query('SELECT id FROM marketplace_sla_obligations WHERE order_id=4')).rows).toHaveLength(0);
 }finally{await mockDb.close();}
});
