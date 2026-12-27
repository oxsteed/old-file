'use strict';
const fs=require('fs'),path=require('path'),crypto=require('node:crypto');
const {mockQuery,resetMocks}=require('./setup'),mockConnect=require('pg').Pool.mockConnect;
jest.unmock('../utils/transaction');
jest.mock('../security/pooledDestinationAddressActivation',()=>({dualWrite:false,ownerProof:false,ownerApply:false,strictRead:false,writerCoverageComplete:false}));
jest.mock('../security/deliveryOrderAddressActivation',()=>({dualWrite:false,ownerProof:false,ownerApply:false,strictRead:false,writerCoverageComplete:false}));
jest.mock('../services/logisticsAuditService',()=>({logLogisticsAction:jest.fn()}));
jest.mock('../services/scopeModel',()=>({resolveBusinessAccess:jest.fn()}));
const pooledGate=require('../security/pooledDestinationAddressActivation'),deliveryGate=require('../security/deliveryOrderAddressActivation');
const {resolveBusinessAccess}=require('../services/scopeModel');
const {logLogisticsAction}=require('../services/logisticsAuditService');
const cryptoStage=require('../security/logisticsRecordAddressEncryption'),{testOnly}=cryptoStage;
const pooled=require('../services/pooledOrderService'),warehouse=require('../services/warehouseService');
const pooledController=require('../controllers/logisticsPooledOrdersController'),warehouseController=require('../controllers/logisticsWarehouseController');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222',staff='00000000-0000-4000-8000-000000000333';
const kek='71'.repeat(32),old='72'.repeat(32),env=Object.freeze({OXSTEED_KEK:kek,ENCRYPTION_KEY:old,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'logisticsfixture'}))});
const read=name=>fs.readFileSync(path.join(__dirname,'../',name),'utf8');
const families={
 pooled:{table:'pooled_order_participants',side:'pooled_participant_destination_private',pk:'participant_id',field:'destination_address',migration:'20261227055600_pooled_participant_destination_private.sql'},
 delivery:{table:'delivery_orders',side:'delivery_order_address_private',pk:'delivery_order_id',field:'delivery_address',migration:'20261227055800_delivery_order_address_private.sql'},
};
test('literal gates hard OFF, source-only no DB/key reads, registry exact staged typed shadow',async()=>{
 const pool={connect:jest.fn()},client={query:jest.fn()};
 for(const [name,f] of Object.entries(families)){
  const gate=jest.requireActual(name==='pooled'?'../security/pooledDestinationAddressActivation':'../security/deliveryOrderAddressActivation');
  expect(Object.values(gate).every(v=>v===false)).toBe(true);
  await cryptoStage.afterLogisticsAddressWrite(name,client,{});expect(client.query).not.toHaveBeenCalled();
  await expect(cryptoStage.verifyLogisticsAddress(name,pool,{env})).rejects.toThrow();expect(pool.connect).not.toHaveBeenCalled();
  const registry=require('../security/dataClassificationRegistry.json');
  expect(registry.tables['public.'+f.table][f.field][1]).toBe('plaintext-debt');
  expect(registry.tables['public.'+f.side][f.field+'_encrypted'][1]).toBe('encrypted');
 }
 expect(()=>cryptoStage.applyLogisticsAddress()).toThrow();
});
const socket=process.env.LOGISTICS_ADDR_FIXTURE_SOCKET;
const native=Boolean(socket&&/^\/private\/tmp\/ox-logistics-address-native\.[A-Za-z0-9]+\/socket$/.test(socket)&&fs.existsSync(path.join(socket,'..','db','PG_VERSION'))&&fs.realpathSync(socket)===socket);
if(socket&&!native)throw Error('Explicit private synthetic logistics address socket required');
(native?describe:describe.skip)('isolated native actual logistics routes and exact source proof',()=>{
 let pool,query,priorEnv;
 const row=async(name,id)=>{const f=families[name];return (await query('SELECT '+testOnly.selectColumns(name)+' FROM '+f.table+' l LEFT JOIN '+f.side+' p ON p.'+f.pk+'=l.id WHERE l.id=$1',[id])).rows[0];};
 const sides=async name=>(await query('SELECT * FROM '+families[name].side+' ORDER BY '+families[name].pk)).rows;
 const proof=(name,opts={})=>testOnly.prove(name,pool,{env,batchSize:2,...opts});
 const insert=(name,r)=>testOnly.insertMissing(name,pool,r,env);
 const res=()=>({json:jest.fn(),status:jest.fn().mockReturnThis()});
 function join(body,userId=owner,id='1'){return {user:{id:userId},params:{id},body};}
 function delivery(body){return {user:{id:staff},body,isAdmin:true};}
 beforeEach(async()=>{
  resetMocks();jest.clearAllMocks();pooledGate.dualWrite=false;deliveryGate.dualWrite=false;
  priorEnv=process.env;process.env={...priorEnv,...env};
  const {Pool}=jest.requireActual('pg');pool=new Pool({host:socket,port:55493,user:'fixture',database:'logistics_address_fixture',max:5,statement_timeout:10000,lock_timeout:5000});query=(q,a)=>pool.query(q,a);
  await query('DROP TABLE IF EXISTS pooled_participant_destination_private,delivery_order_address_private,pooled_order_participants,delivery_orders,pooled_orders,shipment_records,inventory_allocations,businesses,users,supplier_products,logistics_lanes CASCADE; DROP TYPE IF EXISTS participant_status,delivery_order_status');
  await query(`CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text,is_active bool DEFAULT TRUE,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_scheduled_at timestamptz);
   CREATE TABLE businesses(id serial PRIMARY KEY);
   CREATE TABLE inventory_allocations(id serial PRIMARY KEY);CREATE TABLE shipment_records(id serial PRIMARY KEY);
   CREATE TYPE participant_status AS ENUM ('invited','pledged','refunded','disputed','deposit_paid','confirmed');
   CREATE TYPE delivery_order_status AS ENUM ('pending','assigned','delivered','in_transit','cancelled');
   CREATE TABLE logistics_lanes(id serial PRIMARY KEY,name text,origin_country text,destination_country text,risk_tier text,customs_complexity text,freight_options text,requires_business_verification bool,requires_manual_approval bool,requires_reseller_approval bool);
   CREATE TABLE supplier_products(id serial PRIMARY KEY,title text,category text,specs jsonb,image_urls text[]);
   CREATE TABLE pooled_orders(id serial PRIMARY KEY,reference text,title text,description text,lane_id int,supplier_product_id int,organizer_user_id uuid,
   status text,approval_state text,target_moq int,current_committed_qty int,unit_landed_cost_usd numeric,deposit_pct numeric,final_payment_pct numeric,
   open_date timestamptz,close_date timestamptz,lock_date timestamptz,expected_ship_date date,expected_arrival_date date,cancellation_policy text,max_participants int,
   unit_product_cost_usd numeric,unit_freight_est_usd numeric);
   INSERT INTO users(id,first_name,last_name) VALUES('${owner}','Owner','Fixture'),('${other}','Other','Fixture'),('${staff}','Staff','Fixture');
   INSERT INTO businesses(id) VALUES(1),(2);INSERT INTO inventory_allocations(id) VALUES(1);INSERT INTO shipment_records(id) VALUES(1);
   INSERT INTO logistics_lanes(id,name) VALUES(1,'Fixture lane');INSERT INTO supplier_products(id,title) VALUES(1,'Fixture goods');
   INSERT INTO pooled_orders(id,title,lane_id,supplier_product_id,organizer_user_id,status,approval_state,target_moq,current_committed_qty,unit_landed_cost_usd,deposit_pct)
   VALUES(1,'Fixture campaign',1,1,'${staff}','open','approved',20,0,10,0.5),(2,'Other campaign',1,1,'${staff}','open','approved',10,0,20,0.5);`);
  const schema=read('migrations/247_oxsteed_logistics.sql');
  for(const f of Object.values(families)){
   await query(schema.match(new RegExp('CREATE TABLE IF NOT EXISTS '+f.table+' \\([\\s\\S]*?\\n\\);'))[0]);
   await query(read('migrations/'+f.migration));await query(read('migrations/'+f.migration));
  }
  mockQuery.mockImplementation(query);mockConnect.mockImplementation(()=>pool.connect());
  resolveBusinessAccess.mockImplementation(async(uid,id)=>uid===owner&&[1,2].includes(id)?{id}:null);
 });
 afterEach(async()=>{process.env=priorEnv;pooledGate.dualWrite=false;deliveryGate.dualWrite=false;if(pool)await pool.end();});
 test('actual join preserves source-OFF, business authorization, conflict scope, money/qty and private vs public reads',async()=>{
  let r=res(),next=jest.fn();await pooledController.joinPooledOrder(join({committed_qty:2,business_id:1,destination_address:'  Pooled fixture  ',destination_country:'US'}),r,next);
  expect(next).not.toHaveBeenCalled();const first=r.json.mock.calls[0][0].data;expect(first).toMatchObject({business_id:1,committed_qty:2,subtotal_usd:'20.00',deposit_amount_usd:'10.00',destination_address:'  Pooled fixture  '});
  expect(await sides('pooled')).toEqual([]);
  pooledGate.dualWrite=true;r=res();await pooledController.joinPooledOrder(join({committed_qty:3,business_id:2,destination_address:'',destination_country:'US'}),r,next);
  expect(next).not.toHaveBeenCalled();const changed=r.json.mock.calls[0][0].data;
  expect(changed).toMatchObject({id:first.id,business_id:1,committed_qty:3,subtotal_usd:'30.00',deposit_amount_usd:'15.00',destination_address:''});
  expect((await proof('pooled')).counts.authenticatedCurrent).toBe('1');
  expect((await query('SELECT current_committed_qty,status FROM pooled_orders WHERE id=1')).rows[0]).toEqual({current_committed_qty:3,status:'pledging'});
  const denied=jest.fn();await pooledController.joinPooledOrder(join({committed_qty:1,business_id:1,destination_address:'Denied'},other),res(),denied);expect(denied.mock.calls[0][0].statusCode).toBe(404);
  const pub=await pooled.getPooledOrder(1);expect(pub.participants[0]).not.toHaveProperty('destination_address');
  const own=await pooled.getPooledOrder(1,{viewerUserId:owner});expect(own.my_participation.destination_address).toBe('');
  const stranger=await pooled.getPooledOrder(1,{viewerUserId:other});expect(stranger.my_participation).toBeNull();
  const admin=await pooled.getPooledOrder(1,{includePrivate:true});expect(admin.participants[0].destination_address).toBe('');
  expect(JSON.stringify(admin)).not.toMatch(/destination_address_encrypted|v2\./);
 });
 test('actual pooled downstream failure rolls back source address, candidate and funds/quantity',async()=>{
  pooledGate.dualWrite=true;let r=res(),next=jest.fn();
  await pooledController.joinPooledOrder(join({committed_qty:1,destination_address:'Initial'}),r,next);expect(next).not.toHaveBeenCalled();
  const id=r.json.mock.calls[0][0].data.id,before=await row('pooled',id),campaign=(await query('SELECT * FROM pooled_orders WHERE id=1')).rows[0];
  await query('ALTER TABLE pooled_orders ADD CONSTRAINT fixture_stop CHECK(current_committed_qty<=1)');
  r=res();next=jest.fn();await pooledController.joinPooledOrder(join({committed_qty:5,destination_address:'Rollback'}),r,next);
  expect(next).toHaveBeenCalled();expect(await row('pooled',id)).toEqual(before);
  expect((await query('SELECT * FROM pooled_orders WHERE id=1')).rows[0]).toEqual(campaign);expect(logLogisticsAction).toHaveBeenCalledTimes(1);
 });
 test('actual delivery source-OFF single INSERT, staged recipient/guest creation and unchanged list/detail assignment visibility',async()=>{
  let r=res(),next=jest.fn();const before=mockConnect.mock.calls.length;
  await warehouseController.createDeliveryOrder(delivery({recipient_user_id:owner,delivery_address:'  Legacy fixture  ',delivery_country:'US',allocation_id:1,shipment_id:1}),r,next);
  expect(next).not.toHaveBeenCalled();expect(mockConnect.mock.calls.length).toBe(before);expect(mockQuery.mock.calls.filter(([q])=>q.includes('INSERT INTO delivery_orders'))).toHaveLength(1);
  const first=r.json.mock.calls[0][0].data;expect(first.delivery_address).toBe('  Legacy fixture  ');expect(await sides('delivery')).toEqual([]);
  deliveryGate.dualWrite=true;r=res();await warehouseController.createDeliveryOrder(delivery({recipient_user_id:other,delivery_address:null,delivery_country:'US'}),r,next);
  expect(next).not.toHaveBeenCalled();const second=r.json.mock.calls[0][0].data;
  r=res();await warehouseController.createDeliveryOrder(delivery({recipient_name:'Synthetic guest',delivery_address:'Guest address fixture',delivery_country:'US'}),r,next);
  expect(next).not.toHaveBeenCalled();const guest=r.json.mock.calls[0][0].data;expect(guest.recipient_user_id).toBeNull();expect((await row('delivery',guest.id)).sidecar_id).toBeNull();
  expect((await proof('delivery')).counts).toMatchObject({missing:'1',authenticatedCurrent:'1',blockedScopeSource:'1'});
  expect(await warehouse.getDeliveryOrder(second.id,{userId:owner})).toBeNull();
  await query('UPDATE delivery_orders SET assigned_to=$1 WHERE id=$2',[owner,second.id]);
  expect(await warehouse.getDeliveryOrder(second.id,{userId:owner,allowAssigned:true})).toMatchObject({id:second.id,delivery_address:null});
  expect((await row('delivery',second.id)).sidecar_id).not.toBeNull();
  const list=res();await warehouseController.listDeliveryOrders({user:{id:owner},logisticsRole:'individual_buyer',query:{}},list,next);
  expect(list.json.mock.calls[0][0].data.map(x=>x.id)).toEqual([first.id]);
  const listStaff=res();await warehouseController.listDeliveryOrders({user:{id:staff},isAdmin:true,query:{}},listStaff,next);
  expect(listStaff.json.mock.calls[0][0].data).toHaveLength(3);expect(JSON.stringify(listStaff.json.mock.calls)).not.toMatch(/delivery_address_encrypted|v2\./);
 });
 test('staged delivery rollback on candidate insert conflict; standalone audit only after commit',async()=>{
  deliveryGate.dualWrite=true;await query('ALTER TABLE delivery_order_address_private ADD CONSTRAINT fixture_stop CHECK(delivery_order_id<0)');
  const r=res(),next=jest.fn();await warehouseController.createDeliveryOrder(delivery({recipient_user_id:owner,delivery_address:'Rollback'}),r,next);
  expect(next).toHaveBeenCalled();expect((await query('SELECT COUNT(*)::int AS n FROM delivery_orders')).rows[0].n).toBe(0);
  expect(await sides('delivery')).toEqual([]);expect(logLogisticsAction).not.toHaveBeenCalled();
 });
 test('both exact signed SERIAL keyset, source/field/scope binding, null vs empty and missing-only CAS race',async()=>{
  await query("INSERT INTO pooled_order_participants(id,pooled_order_id,user_id,destination_address) VALUES(-1,1,$1,NULL),(0,2,$1,''),(1,1,$2,' fixture ')",[owner,other]);
  await query("INSERT INTO delivery_orders(id,reference,recipient_user_id,delivery_address) VALUES(-1,'neg',$1,NULL),(0,'zero',$1,''),(1,'yes',$2,' fixture ')",[owner,other]);
  for(const [name,f] of Object.entries(families)){
   const before=(await query('SELECT * FROM '+f.table+' ORDER BY id')).rows;
   expect(await proof(name)).toMatchObject({complete:true,exactAddressCoverage:false,counts:{missing:'3'}});
   const snap=await row(name,-1),r=await Promise.all([insert(name,snap),insert(name,snap)]);
   expect(r.reduce((n,v)=>n+v.inserted,0)).toBe(1);expect(r.reduce((n,v)=>n+v.concurrent,0)).toBe(1);
   for(const id of [0,1])expect(await insert(name,await row(name,id))).toMatchObject({inserted:1});
   expect(await proof(name)).toMatchObject({ready:false,complete:true,exactAddressCoverage:true,counts:{authenticatedCurrent:'3'}});
   expect((await query('SELECT * FROM '+f.table+' ORDER BY id')).rows).toEqual(before);
   expect((await proof(name,{batchSize:1,maxBatches:1})).complete).toBe(false);
   const s=await sides(name);await query('UPDATE '+f.side+' SET '+f.field+'_encrypted=$1 WHERE '+f.pk+'=0',[s[0][f.field+'_encrypted']]);
   expect((await proof(name)).counts.invalid).toBe('1');
  }
 });
 test('old source scope changes and erasure invalidation, restricted role, lifecycle retained source blocked without reading',async()=>{
  await query("INSERT INTO pooled_order_participants(id,pooled_order_id,user_id,destination_address) VALUES(1,1,$1,'Fixture')",[owner]);
  await query("INSERT INTO delivery_orders(id,reference,recipient_user_id,delivery_address) VALUES(1,'yes',$1,'Fixture')",[owner]);
  const snap=await row('pooled',1);await query('UPDATE pooled_order_participants SET business_id=1 WHERE id=1');
  expect(await insert('pooled',snap)).toMatchObject({concurrent:1});
  await insert('pooled',await row('pooled',1));await insert('delivery',await row('delivery',1));
  const role='fixture_log_addr_'+crypto.randomBytes(4).toString('hex');
  await query('CREATE ROLE '+role+'; GRANT USAGE ON SCHEMA public TO '+role+'; GRANT SELECT(id,delivery_address),UPDATE(delivery_address) ON delivery_orders TO '+role);
  const c=await pool.connect();try{await c.query('SET ROLE '+role);
   await expect(c.query('SELECT * FROM delivery_order_address_private')).rejects.toMatchObject({code:'42501'});
   await c.query("UPDATE delivery_orders SET delivery_address='Legacy change' WHERE id=1");
  }finally{await c.query('RESET ROLE');c.release();}
  expect(await sides('delivery')).toEqual([]);
  await query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[owner]);
  expect(await row('pooled',1)).toMatchObject({source_address:null,cipher:null,source_present:true,scope_ready:false});
  expect((await proof('pooled')).counts.blockedScopeSidecar).toBe('1'); // explicit lifecycle retention blocker, never erase parent
  expect((await proof('delivery')).counts.blockedScopeSource).toBe('1');
  expect(await insert('delivery',await row('delivery',1))).toMatchObject({blocked:1});
  await query('DELETE FROM pooled_order_participants WHERE id=1');expect(await sides('pooled')).toEqual([]);
 });
});
