'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {mockQuery,resetMocks}=require('./setup'),mockConnect=require('pg').Pool.mockConnect;
jest.unmock('../utils/transaction');
jest.mock('../security/purchaseOrderAddressActivation',()=>({dualWrite:false,ownerProof:false,ownerApply:false,strictRead:false,writerCoverageComplete:false}));
jest.mock('../services/logisticsAuditService',()=>({logLogisticsAction:jest.fn()}));
const activation=require('../security/purchaseOrderAddressActivation'),stage=require('../security/purchaseOrderAddressEncryption'),{testOnly}=stage;
const controller=require('../controllers/logisticsPurchaseOrdersController'),service=require('../services/purchaseOrderService'),pricing=require('../services/logisticsPricingService');
const {logLogisticsAction}=require('../services/logisticsAuditService'),{generateExplicitKeyring}=require('../utils/encryptionKeyring');
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222',staff='00000000-0000-4000-8000-000000000333';
const kek='41'.repeat(32),old='42'.repeat(32),env=Object.freeze({OXSTEED_KEK:kek,ENCRYPTION_KEY:old,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'pofixture'}))});
const read=name=>fs.readFileSync(path.join(__dirname,'../',name),'utf8'),migration='20261227061600_purchase_order_destination_private.sql';
test('hard OFF stage cannot query or accept owner proof, debt unchanged',async()=>{
 const client={query:jest.fn()},pool={connect:jest.fn()};
 expect(Object.values(jest.requireActual('../security/purchaseOrderAddressActivation')).every(v=>v===false)).toBe(true);
 await stage.afterPurchaseOrderAddressWrite(client,null);expect(client.query).not.toHaveBeenCalled();
 await expect(stage.verifyPurchaseOrderAddress(pool,{env})).rejects.toThrow();expect(pool.connect).not.toHaveBeenCalled();expect(()=>stage.applyPurchaseOrderAddress()).toThrow();
 await expect(testOnly.prove(pool,{env:{OXSTEED_KEK:kek}})).rejects.toThrow();expect(pool.connect).not.toHaveBeenCalled();
 const registry=require('../security/dataClassificationRegistry.json');
 expect(registry.tables['public.purchase_orders'].destination_address[1]).toBe('plaintext-debt');
 expect(registry.tables['public.purchase_order_destination_private'].destination_address_encrypted[1]).toBe('encrypted');
});
const socket=process.env.PO_ADDR_FIXTURE_SOCKET;
const native=Boolean(socket&&/^\/private\/tmp\/ox-po-address-native\.[A-Za-z0-9]+\/socket$/.test(socket)&&fs.existsSync(path.join(socket,'..','db','PG_VERSION'))&&fs.realpathSync(socket)===socket);
if(socket&&!native)throw Error('Explicit private synthetic PO socket required');
(native?describe:describe.skip)('native synthetic direct PO and legacy linked procurement scopes',()=>{
 let pool,query,priorEnv;
 const row=async id=>(await query('SELECT '+testOnly.selectColumns+' FROM purchase_orders l LEFT JOIN purchase_order_destination_private p ON p.purchase_order_id=l.id WHERE l.id=$1',[id])).rows[0];
 const sides=async()=>(await query('SELECT * FROM purchase_order_destination_private ORDER BY purchase_order_id')).rows;
 const proof=(opts={})=>testOnly.prove(pool,{env,batchSize:2,...opts}),insert=r=>testOnly.insertMissing(pool,r,env);
 const res=()=>({json:jest.fn(),status:jest.fn().mockReturnThis()});
 const req=body=>({user:{id:staff,role:'employee'},logisticsRole:'logistics_coordinator',body:{supplier_id:1,lane_id:1,qty_ordered:2,unit_cost_usd:10,buyer_user_id:owner,destination_country:'US',...body}});
 async function seed(id,{buyer=owner,business=null,pooled=null,sourcing=null,supplier=1,lane=1,product=null,quote=null,address=null}={}){
  await query('INSERT INTO purchase_orders(id,reference,buyer_user_id,buyer_business_id,pooled_order_id,sourcing_request_id,supplier_id,lane_id,supplier_product_id,supplier_quote_id,qty_ordered,unit_cost_usd,destination_address) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,1,10,$11)',
   [id,'fixture-'+id,buyer,business,pooled,sourcing,supplier,lane,product,quote,address]);
 }
 beforeEach(async()=>{
  resetMocks();jest.clearAllMocks();pricing.invalidateCache();activation.dualWrite=false;
  priorEnv=process.env;process.env={...priorEnv,...env};
  const {Pool}=jest.requireActual('pg');pool=new Pool({host:socket,port:55499,user:'fixture',database:'po_address_fixture',max:5,statement_timeout:10000,lock_timeout:5000});query=(q,a)=>pool.query(q,a);
  await query('DROP TABLE IF EXISTS purchase_order_destination_private,purchase_orders,supplier_quotes,supplier_products,supplier_profiles,logistics_lanes,pooled_orders,sourcing_requests,businesses,users,markup_rules,fee_rules CASCADE; DROP TYPE IF EXISTS purchase_order_status,freight_option');
  await query(`CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text,is_active bool DEFAULT TRUE,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_scheduled_at timestamptz);
    CREATE TABLE businesses(id serial PRIMARY KEY,business_name text);
    CREATE TABLE pooled_orders(id serial PRIMARY KEY);CREATE TABLE sourcing_requests(id serial PRIMARY KEY);
    CREATE TABLE supplier_profiles(id serial PRIMARY KEY,company_name text,country char(2),contact_name text,contact_email text);
    CREATE TABLE logistics_lanes(id serial PRIMARY KEY,name text,origin_country char(2),destination_country char(2));
    CREATE TABLE supplier_products(id serial PRIMARY KEY,supplier_id int REFERENCES supplier_profiles(id),title text,category text,internal_sku text);
    CREATE TABLE supplier_quotes(id serial PRIMARY KEY,supplier_id int REFERENCES supplier_profiles(id),lane_id int REFERENCES logistics_lanes(id),supplier_product_id int REFERENCES supplier_products(id),sourcing_request_id int REFERENCES sourcing_requests(id));
    CREATE TYPE purchase_order_status AS ENUM ('draft','quoted','approved','awaiting_deposit','deposit_collected','placed_with_supplier','in_production','production_complete','ready_for_pickup','in_transit','customs_review','cleared','warehoused','allocated','fulfilled','closed','cancelled');
    CREATE TYPE freight_option AS ENUM ('air','sea_fcl','sea_lcl','road','rail','multimodal','courier','express');
    CREATE TABLE markup_rules(id serial PRIMARY KEY,scope text,scope_id int,category text,markup_pct numeric,priority int,is_active bool);
    CREATE TABLE fee_rules(id serial PRIMARY KEY,scope text,lane_id int,category text,fee_type text,amount_cents int,pct_of_product numeric,max_cents int,priority int,is_active bool);
    INSERT INTO users(id,first_name,last_name) VALUES('${owner}','Fixture','Buyer'),('${other}','Other','Buyer'),('${staff}','Fixture','Staff');
    INSERT INTO businesses(id,business_name) VALUES(1,'Fixture business');INSERT INTO pooled_orders(id) VALUES(1);INSERT INTO sourcing_requests(id) VALUES(1);
    INSERT INTO supplier_profiles(id,company_name,country) VALUES(1,'Fixture supplier','CA'),(2,'Other supplier','GB');
    INSERT INTO logistics_lanes(id,name,origin_country,destination_country) VALUES(1,'Fixture lane','CA','US'),(2,'Other lane','GB','US');
    INSERT INTO supplier_products(id,supplier_id,title,category,internal_sku) VALUES(1,1,'Fixture product','fixture','p1'),(2,2,'Other product','fixture','p2');
    INSERT INTO supplier_quotes(id,supplier_id,lane_id,supplier_product_id,sourcing_request_id) VALUES(1,1,1,1,NULL),(2,2,2,2,NULL),(3,1,1,1,1);
    INSERT INTO markup_rules(scope,markup_pct,priority,is_active) VALUES('global',0.20,1,TRUE);
    INSERT INTO fee_rules(scope,fee_type,amount_cents,pct_of_product,priority,is_active) VALUES('global','origin_handling',50,0,1,TRUE),('global','last_mile',100,0,1,TRUE);`);
  await query(read('migrations/247_oxsteed_logistics.sql').match(/CREATE TABLE IF NOT EXISTS purchase_orders \([\s\S]*?\n\);/)[0]);
  await query(read('migrations/'+migration));await query(read('migrations/'+migration));
  mockQuery.mockImplementation(query);mockConnect.mockImplementation(()=>pool.connect());
 });
 afterEach(async()=>{process.env=priorEnv;activation.dualWrite=false;pricing.invalidateCache();if(pool)await pool.end();});
 test('actual staff create OFF single INSERT and staged direct exact buyer/supplier/lane/product/quote scope, unchanged pricing and owner/admin/foreign/list reads',async()=>{
  let r=res(),next=jest.fn();const before=mockConnect.mock.calls.length;
  await controller.createPurchaseOrder(req({destination_address:'  Legacy PO fixture  ',supplier_product_id:1,supplier_quote_id:1}),r,next);
  expect(next).not.toHaveBeenCalled();expect(mockConnect.mock.calls.length).toBe(before);expect(mockQuery.mock.calls.filter(([q])=>q.includes('INSERT INTO purchase_orders'))).toHaveLength(1);
  const first=r.json.mock.calls[0][0].data;
  expect(first).toMatchObject({buyer_user_id:owner,qty_ordered:2,total_product_usd:'20.00',total_landed_usd:'27.00',deposit_due_usd:'8.10',final_due_usd:'18.90',destination_address:'  Legacy PO fixture  ',status:'draft'});
  expect(logLogisticsAction).toHaveBeenCalledWith('purchase_order',first.id,'created',{actorUserId:staff});expect(await sides()).toEqual([]);
  activation.dualWrite=true;r=res();await controller.createPurchaseOrder(req({destination_address:'  Staged PO fixture  ',supplier_product_id:1,supplier_quote_id:1}),r,next);
  expect(next).not.toHaveBeenCalled();const second=r.json.mock.calls[0][0].data;
  for(const key of ['qty_ordered','total_product_usd','total_landed_usd','deposit_due_usd','final_due_usd','status','supplier_id','supplier_quote_id','supplier_product_id','lane_id'])expect(second[key]).toBe(first[key]);
  expect(await sides()).toHaveLength(1);expect((await proof()).counts).toMatchObject({missing:'1',authenticatedCurrent:'1'});
  expect(logLogisticsAction).toHaveBeenCalledWith('purchase_order',second.id,'created',{actorUserId:staff});
  const own=res();await controller.getPurchaseOrder({user:{id:owner},logisticsRole:'individual_buyer',params:{id:second.id}},own,next);
  expect(own.json.mock.calls[0][0].data.destination_address).toBe('  Staged PO fixture  ');
  const admin=res();await controller.getPurchaseOrder({isAdmin:true,user:{id:staff},logisticsRole:'admin',params:{id:second.id}},admin,next);
  expect(admin.json.mock.calls[0][0].data.destination_address).toBe('  Staged PO fixture  ');
  const denied=jest.fn();await controller.getPurchaseOrder({user:{id:other},logisticsRole:'individual_buyer',params:{id:second.id}},res(),denied);
  expect(denied.mock.calls[0][0].statusCode).toBe(403);
  const list=res();await controller.listPurchaseOrders({user:{id:owner},query:{}},list,next);
  expect(list.json.mock.calls[0][0].orders.every(v=>!Object.hasOwn(v,'destination_address'))).toBe(true);
  expect(JSON.stringify(admin.json.mock.calls)).not.toMatch(/destination_address_encrypted|v2\./);
  const prior=await sides();await service.transitionStatus(second.id,'quoted',staff,{notes:'Synthetic quote state'});
  expect((await service.getPurchaseOrder(second.id)).status).toBe('quoted');expect(await sides()).toEqual(prior);
  await expect(service.transitionStatus(second.id,'placed_with_supplier',staff)).rejects.toMatchObject({code:'invalid_transition'});
 });
 test('valid original linked/ownerless/mismatched-supplier creation stays source-only; all explicit blocker categories',async()=>{
  activation.dualWrite=true;
  const cases=[
   [{buyer_user_id:null},'ownerlessSource'],[{buyer_business_id:1},'businessLinkedSource'],
   [{pooled_order_id:1},'pooledLinkedSource'],[{sourcing_request_id:1},'sourcingLinkedSource'],
   [{supplier_product_id:2},'productScopeUnprovenSource'],[{supplier_product_id:1,supplier_quote_id:2},'quoteScopeUnprovenSource'],
   [{supplier_product_id:1,supplier_quote_id:3},'quoteScopeUnprovenSource'],
  ];
  for(const [body] of cases){
   const r=res(),next=jest.fn();await controller.createPurchaseOrder(req({...body,destination_address:'Excluded fixture'}),r,next);
   expect(next).not.toHaveBeenCalled();expect(r.status).toHaveBeenCalledWith(201);
   const projected=await row(r.json.mock.calls[0][0].data.id);expect(projected.source_address).toBeNull();expect(projected.source_present).toBe(true);
   expect(await insert(projected)).toMatchObject({blocked:1});
  }
  expect(await sides()).toEqual([]);const report=await proof();expect(report).toMatchObject({ready:false,allAddressCoverage:false,exactDirectCoverage:false,counts:{ownerlessSource:'1',businessLinkedSource:'1',pooledLinkedSource:'1',sourcingLinkedSource:'1',productScopeUnprovenSource:'1',quoteScopeUnprovenSource:'2'}});
 });
 test('stage failure rolls back PO source, no audit or money movement; signed SERIAL current typed null/empty and native two-connection CAS',async()=>{
  activation.dualWrite=true;await query('ALTER TABLE purchase_order_destination_private ADD CHECK(purchase_order_id<0)');
  const r=res(),next=jest.fn();await controller.createPurchaseOrder(req({destination_address:'Rollback fixture'}),r,next);
  expect(next).toHaveBeenCalled();expect((await query('SELECT COUNT(*)::int AS n FROM purchase_orders')).rows[0].n).toBe(0);expect(await sides()).toEqual([]);expect(logLogisticsAction).not.toHaveBeenCalled();
  await query('ALTER TABLE purchase_order_destination_private DROP CONSTRAINT purchase_order_destination_private_purchase_order_id_check');
  await seed(-1,{address:null});await seed(0,{address:''});await seed(1,{product:1,quote:1,address:'  Exact fixture  '});
  const prior=(await query('SELECT * FROM purchase_orders ORDER BY id')).rows;
  const first=await row(-1),outcomes=await Promise.all([insert(first),insert(first)]);
  expect(outcomes.reduce((n,v)=>n+v.inserted,0)).toBe(1);expect(outcomes.reduce((n,v)=>n+v.concurrent,0)).toBe(1);
  for(const id of [0,1])expect(await insert(await row(id))).toMatchObject({inserted:1});
  expect(await proof()).toMatchObject({exactDirectCoverage:true,allAddressCoverage:false,counts:{authenticatedCurrent:'3'}});
  expect((await query('SELECT * FROM purchase_orders ORDER BY id')).rows).toEqual(prior);expect((await proof({batchSize:1,maxBatches:1})).complete).toBe(false);
  const c=(await sides())[0];await query('UPDATE purchase_order_destination_private SET destination_address_encrypted=$1 WHERE purchase_order_id=0',[c.destination_address_encrypted]);
  expect((await proof()).counts.invalid).toBe('1');
 });
 test('exact old scope CAS; restricted writer invalidates; linked product/quote drift and retained user sidecar block proof without raw field',async()=>{
  await seed(1,{product:1,quote:1,address:'Fixture'});const snap=await row(1);
  await query("UPDATE purchase_orders SET destination_address='New source' WHERE id=1");expect(await insert(snap)).toMatchObject({concurrent:1});
  expect(await insert(await row(1))).toMatchObject({inserted:1});
  await query('UPDATE supplier_quotes SET lane_id=2 WHERE id=1');
  expect(await row(1)).toMatchObject({scope:'quoteScopeUnproven',source_address:null,cipher:null,source_present:true});
  expect((await proof()).counts.quoteScopeUnprovenSidecar).toBe('1'); // independent linked scope drift: not auto-rewritten
  await query('UPDATE supplier_quotes SET lane_id=1 WHERE id=1');
  const role='fixture_po_'+crypto.randomBytes(4).toString('hex');await query('CREATE ROLE '+role+';GRANT USAGE ON SCHEMA public TO '+role+';GRANT SELECT(id,destination_address),UPDATE(destination_address) ON purchase_orders TO '+role);
  const c=await pool.connect();try{await c.query('SET ROLE '+role);await expect(c.query('SELECT * FROM purchase_order_destination_private')).rejects.toMatchObject({code:'42501'});await c.query("UPDATE purchase_orders SET destination_address='Legacy change' WHERE id=1");}finally{await c.query('RESET ROLE');c.release();}
  expect(await sides()).toEqual([]);await insert(await row(1));
  await query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[owner]);expect(await row(1)).toMatchObject({scope:'retainedOrInactive',source_address:null,cipher:null,source_present:true});
  expect((await proof()).counts.retainedOrInactiveSidecar).toBe('1');
  await query('DELETE FROM purchase_orders WHERE id=1');expect(await sides()).toEqual([]);
  await query('ALTER TABLE purchase_orders DISABLE TRIGGER trg_purchase_order_destination_invalidate');await expect(proof()).rejects.toThrow();
 });
});
