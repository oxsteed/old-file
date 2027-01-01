'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {mockQuery,resetMocks}=require('./setup'),mockConnect=require('pg').Pool.mockConnect;
jest.unmock('../utils/transaction');
jest.mock('../security/deliveryStopAddressActivation',()=>({dualWrite:false,ownerProof:false,ownerApply:false,strictRead:false,writerCoverageComplete:false}));
jest.mock('../services/deliveryPhoneRelayService',()=>({relayNumberFor:jest.fn().mockReturnValue(null),getOrCreateRelay:jest.fn()}));
const activation=require('../security/deliveryStopAddressActivation'),stage=require('../security/deliveryStopAddressEncryption'),{testOnly}=stage;
const stops=require('../services/deliveryJobStopsService'),controller=require('../controllers/localDeliveryController');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const owner='00000000-0000-4000-8000-000000000111',driver='00000000-0000-4000-8000-000000000222',other='00000000-0000-4000-8000-000000000333';
const kek='61'.repeat(32),old='62'.repeat(32),env=Object.freeze({OXSTEED_KEK:kek,ENCRYPTION_KEY:old,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'stopfixture'}))});
const read=name=>fs.readFileSync(path.join(__dirname,'../',name),'utf8'),migration='20261227060600_delivery_stop_address_private.sql';
test('source hard OFF, no owner proof/DB',async()=>{
 const pool={connect:jest.fn()},client={query:jest.fn()};
 expect(Object.values(jest.requireActual('../security/deliveryStopAddressActivation')).every(v=>v===false)).toBe(true);
 await stage.afterStopAddressWrite(client,{},null,null);await stage.preparePinnedStopMaterialization(client,{},null);
 expect(client.query).not.toHaveBeenCalled();await expect(stage.verifyDeliveryStopAddress(pool,{env})).rejects.toThrow();expect(pool.connect).not.toHaveBeenCalled();
 expect(()=>stage.applyDeliveryStopAddress()).toThrow();
 const registry=require('../security/dataClassificationRegistry.json');
 expect(registry.tables['public.delivery_job_stops'].address[1]).toBe('plaintext-debt');
 expect(registry.tables['public.delivery_stop_address_private'].address_encrypted[1]).toBe('encrypted');
});
const socket=process.env.STOP_ADDR_FIXTURE_SOCKET;
const native=Boolean(socket&&/^\/private\/tmp\/ox-stop-address-native\.[A-Za-z0-9]+\/socket$/.test(socket)&&fs.existsSync(path.join(socket,'..','db','PG_VERSION'))&&fs.realpathSync(socket)===socket);
if(socket&&!native)throw Error('Explicit private synthetic stop fixture socket required');
(native?describe:describe.skip)('native isolated exact stop source',()=>{
 let pool,query,priorEnv;
 const job=async id=>(await query('SELECT * FROM delivery_jobs WHERE id=$1',[id])).rows[0];
 const row=async id=>(await query('SELECT '+testOnly.selectColumns+' FROM delivery_job_stops s JOIN delivery_jobs j ON j.id=s.delivery_job_id LEFT JOIN delivery_stop_address_private p ON p.stop_id=s.id WHERE s.id=$1',[id])).rows[0];
 const side=async()=>(await query('SELECT * FROM delivery_stop_address_private ORDER BY stop_id')).rows;
 const proof=(opts={})=>testOnly.prove(pool,{env,batchSize:2,...opts}),insert=s=>testOnly.insertMissing(pool,s,env);
 const res=()=>({json:jest.fn(),status:jest.fn().mockReturnThis()});
 const req=(id,user,body={})=>({params:{id:String(id)},user:{id:user},body:{clientRequestId:crypto.randomUUID(),...body}});
 beforeEach(async()=>{
  resetMocks();jest.clearAllMocks();activation.dualWrite=false;priorEnv=process.env;process.env={...priorEnv,...env};
  const {Pool}=jest.requireActual('pg');pool=new Pool({host:socket,port:55495,user:'fixture',database:'stop_address_fixture',max:5,statement_timeout:10000,lock_timeout:5000});query=(q,a)=>pool.query(q,a);
  await query('DROP TABLE IF EXISTS delivery_action_idempotency,delivery_stop_address_private,delivery_job_stops,delivery_jobs,booking_request_audit_log,booking_requests,jobs,users CASCADE; DROP TYPE IF EXISTS local_delivery_status');
  await query(`CREATE TABLE users(id uuid PRIMARY KEY,is_active bool DEFAULT TRUE,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_scheduled_at timestamptz);
    INSERT INTO users(id) VALUES('${owner}'),('${driver}'),('${other}');`);
  await query(read('migrations/566_local_delivery_mvp.sql'));
  await query(`ALTER TABLE delivery_jobs ADD COLUMN internal_driver_user_id uuid, ADD COLUMN dispatch_state text, ADD COLUMN fulfillment_source text,
   ADD COLUMN origin_contact_name text,ADD COLUMN origin_contact_phone text,ADD COLUMN origin_instructions text,
   ADD COLUMN destination_contact_name text,ADD COLUMN destination_contact_phone text,ADD COLUMN destination_instructions text,
   ADD COLUMN pickup_window_start timestamptz,ADD COLUMN pickup_window_end timestamptz,ADD COLUMN delivery_window_start timestamptz,ADD COLUMN delivery_window_end timestamptz;`);
  const ddl=read('migrations/20261120120000_group9_driver_stops.sql').match(/CREATE TABLE IF NOT EXISTS delivery_job_stops \([\s\S]*?\n\);/)[0];
  await query(ddl);await query(read('migrations/571_local_delivery_integrity.sql').match(/CREATE TABLE IF NOT EXISTS delivery_action_idempotency \([\s\S]*?\n\);/)[0]);await query('ALTER TABLE delivery_job_stops ADD COLUMN is_core BOOLEAN NOT NULL DEFAULT FALSE');
  await query(read('migrations/'+migration));await query(read('migrations/'+migration));
  await query(`INSERT INTO delivery_jobs(id,reference,customer_user_id,helper_user_id,status,dispatch_state,fulfillment_source,
  origin_address,origin_city,origin_lat,origin_lng,destination_address,destination_city,destination_lat,destination_lng,
  distance_miles,package_type,price_snapshot,customer_total_cents,driver_payout_cents)
  VALUES (1,'job-one',$1,$2,'assigned','assigned','internal','Core pickup','Pickup city',1.123456,2.654321,'Core dropoff','Drop city',3.123456,4.654321,10,'small','{}',1200,800),
  (2,'job-two',$1,$2,'assigned','assigned','internal','Other pickup','Pickup city',1.123456,2.654321,'Other dropoff','Drop city',3.123456,4.654321,20,'small','{}',2000,1500),
  (9007199254740993,'job-big',$1,$2,'assigned','assigned','internal','Big pickup','Pickup city',1.123456,2.654321,'Big dropoff','Drop city',3.123456,4.654321,30,'small','{}',3000,2000) `,[owner,driver]);
  mockQuery.mockImplementation(query);mockConnect.mockImplementation(()=>pool.connect());
 });
 afterEach(async()=>{process.env=priorEnv;activation.dualWrite=false;if(pool)await pool.end();});
 test('actual shipper addStop OFF and staged pinned materialization/addStop, owner/assigned exact, public preview masked',async()=>{
  let r=res(),next=jest.fn();await controller.addStop(req(1,owner,{stopType:'dropoff',address:'  Legacy extra  ',lat:5.123456,lng:6.654321}),r,next);
  expect(next).not.toHaveBeenCalled();expect(r.json.mock.calls[0][0].stop.address).toBe('Legacy extra');expect(await side()).toEqual([]);
  activation.dualWrite=true;r=res();await controller.addStop(req(2,owner,{stopType:'dropoff',address:'  Candidate extra  ',lat:5.123456,lng:6.654321}),r,next);
  expect(next).not.toHaveBeenCalled();expect(await side()).toHaveLength(3);
  expect((await proof()).counts).toMatchObject({authenticatedCurrent:'3',missing:'3'});
  expect((await job(2)).customer_total_cents).toBe(2000);expect((await job(2)).driver_payout_cents).toBe(1500);expect((await job(2)).status).toBe('assigned');
  const ownerReply=res(),driverReply=res();await controller.listStops(req(2,owner),ownerReply,next);await controller.listStops(req(2,driver),driverReply,next);
  expect(next).not.toHaveBeenCalled();
  expect(ownerReply.json.mock.calls[0][0].stops.map(s=>s.address)).toEqual(['Other pickup','Other dropoff','Candidate extra']);
  expect(driverReply.json.mock.calls[0][0].stops.map(s=>s.address)).toEqual(['Other pickup','Other dropoff','Candidate extra']);
  const preview=stops.safeStops(await job(2),{id:other},await stops.loadJobStops({query},await job(2)));
  expect(preview.every(s=>!Object.hasOwn(s,'address')&&!Object.hasOwn(s,'contact_phone'))).toBe(true);expect(preview[0].lat).toBe(1.12);
  expect(JSON.stringify(driverReply.json.mock.calls)).not.toMatch(/address_encrypted|v2\./);
  const denied=jest.fn();await controller.addStop(req(2,driver,{stopType:'dropoff',address:'Denied'}),res(),denied);expect(denied.mock.calls[0][0].statusCode).toBe(403);
  expect(require('../services/deliveryPhoneRelayService').getOrCreateRelay).not.toHaveBeenCalled();
 });
 test('actual reorder and completion preserve AAD/sidecar, terminal driver policy unchanged, rollback on stage failure',async()=>{
  activation.dualWrite=true;let r=res(),next=jest.fn();await controller.addStop(req(1,owner,{stopType:'dropoff',address:'Extra'}),r,next);expect(next).not.toHaveBeenCalled();
  const old=await side(),stored=await stops.loadJobStops({query},await job(1));
  await controller.reorderStops(req(1,driver,{stopIds:[...stored].sort((a,b)=>a.stop_order-b.stop_order).map(s=>s.id)}),res(),next);expect(next).not.toHaveBeenCalled();expect(await side()).toEqual(old);
  await query("UPDATE delivery_jobs SET status='in_transit',picked_up_at=NOW() WHERE id=1");
  await controller.completeStop({...req(1,driver),params:{id:'1',stopId:String(stored.find(s=>!s.is_core).id)}},res(),next);
  expect(next).not.toHaveBeenCalled();expect(await side()).toEqual(old);expect((await job(1)).status).toBe('in_transit');
  await query("ALTER TABLE delivery_stop_address_private ADD CHECK(stop_id<="+old.at(-1).stop_id+")");
  const fail=jest.fn();await controller.addStop(req(2,owner,{stopType:'dropoff',address:'Rollback'}),res(),fail);expect(fail).toHaveBeenCalled();
  expect((await query('SELECT COUNT(*)::int AS n FROM delivery_job_stops WHERE delivery_job_id=2')).rows[0].n).toBe(0);expect(await side()).toEqual(old);
  await query("UPDATE delivery_jobs SET status='delivered',delivered_at=NOW()-INTERVAL '8 days' WHERE id=1");
  const expired=jest.fn();await controller.listStops(req(1,driver),res(),expired);expect(expired.mock.calls[0][0].statusCode).toBe(410);
  const ownerHistory=res();await controller.listStops(req(1,owner),ownerHistory,expired);expect(ownerHistory.json.mock.calls[0][0].stops).toHaveLength(3);
  expect(await side()).toEqual(old);
 });
 test('pool materialization remains legacy unstaged even synthetic dual-write true; full virtual count and explicit mirror blocker',async()=>{
  activation.dualWrite=true;await stops.ensureJobStops({query},await job(1));
  expect(await side()).toEqual([]);expect(await proof()).toMatchObject({ready:false,virtualJobs:'2',coreRowsSeen:'2',counts:{missing:'2'}});
  const rows=await stops.loadJobStops({query},await job(1));await query("UPDATE delivery_job_stops SET address='unexpected mirror' WHERE id=$1",[rows[0].id]);
  const mismatch=await row(rows[0].id);expect(mismatch.core_mirror_matches).toBe(false);expect(mismatch.source_address).toBeNull();
  expect((await proof()).counts.coreMirrorMismatch).toBe('1');expect(await insert(mismatch)).toMatchObject({blocked:1});
 });
 test('signed bigint including >2^53, exact null/empty, two-connection CAS, parent/source/field binding and lifecycle blocker',async()=>{
  await query("INSERT INTO delivery_job_stops(id,delivery_job_id,stop_order,stop_type,address) VALUES(-1,1,1,'dropoff',NULL),(0,2,1,'dropoff',''),(9007199254740993,9007199254740993,1,'dropoff','  Exact address  ')");
  expect(await proof()).toMatchObject({ready:false,counts:{missing:'3'}});
  const snap=await row(-1),outcomes=await Promise.all([insert(snap),insert(snap)]);
  expect(outcomes.reduce((n,r)=>n+r.inserted,0)).toBe(1);expect(outcomes.reduce((n,r)=>n+r.concurrent,0)).toBe(1);
  for(const id of ['0','9007199254740993'])expect(await insert(await row(id))).toMatchObject({inserted:1});
  expect(await proof()).toMatchObject({ready:false,exactStoredStopCoverage:true,virtualJobs:'0',partialCoreJobs:'3',counts:{authenticatedCurrent:'3'}});
  expect((await proof({batchSize:1,maxBatches:1})).complete).toBe(false);
  const before=(await side())[0];await query('UPDATE delivery_stop_address_private SET address_encrypted=$1 WHERE stop_id=0',[before.address_encrypted]);
  expect((await proof()).counts.invalid).toBe('1');
  await query("UPDATE delivery_jobs SET origin_address='changed parent' WHERE id=1");expect((await row(-1)).sidecar_id).toBeNull();
  await query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[owner]);
  expect(await row('9007199254740993')).toMatchObject({scope_ready:false,source_address:null,cipher:null,source_present:true});
  expect((await proof()).counts.blockedScopeSidecar).toBe('2');
  await query('DELETE FROM delivery_jobs WHERE id=9007199254740993');expect((await side()).map(s=>s.stop_id)).not.toContain('9007199254740993');
 });
 test('restricted source writer invalidates sidecar; old parent/source scope CAS and disabled trigger guard fail closed',async()=>{
  await query("INSERT INTO delivery_job_stops(id,delivery_job_id,stop_order,stop_type,address) VALUES(1,1,1,'dropoff','Fixture')");
  const snap=await row(1);await query('UPDATE delivery_job_stops SET delivery_job_id=2 WHERE id=1');
  expect(await insert(snap)).toMatchObject({blocked:1});expect(await insert(await row(1))).toMatchObject({inserted:1});
  const role='fixture_stop_'+crypto.randomBytes(4).toString('hex');
  await query('CREATE ROLE '+role+';GRANT USAGE ON SCHEMA public TO '+role+';GRANT SELECT(id,address),UPDATE(address) ON delivery_job_stops TO '+role);
  const c=await pool.connect();try{await c.query('SET ROLE '+role);await expect(c.query('SELECT * FROM delivery_stop_address_private')).rejects.toMatchObject({code:'42501'});await c.query("UPDATE delivery_job_stops SET address='Changed' WHERE id=1");}finally{await c.query('RESET ROLE');c.release();}
  expect(await side()).toEqual([]);await query('ALTER TABLE delivery_jobs DISABLE TRIGGER trg_delivery_parent_stop_addresses_invalidate');await expect(proof()).rejects.toThrow();
 });
});
