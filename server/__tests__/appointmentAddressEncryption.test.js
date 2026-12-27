'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {mockQuery,resetMocks}=require('./setup'),mockConnect=require('pg').Pool.mockConnect;
jest.unmock('../utils/transaction');
jest.mock('../security/appointmentAddressActivation',()=>({dualWrite:false,ownerProof:false,ownerApply:false,strictRead:false,writerCoverageComplete:false}));
jest.mock('../services/helperAvailabilityService',()=>({getHelperTimeZone:jest.fn().mockResolvedValue('UTC'),isSlotFree:jest.fn().mockResolvedValue({free:true})}));
jest.mock('../services/emailService',()=>({send:jest.fn().mockResolvedValue({success:true})}));
const activation=require('../security/appointmentAddressActivation'),stage=require('../security/appointmentAddressEncryption'),{testOnly}=stage;
const controller=require('../controllers/appointmentController'),availability=require('../services/helperAvailabilityService');
const email=require('../services/emailService'),socketMock=require('../services/socketService');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const owner='00000000-0000-4000-8000-000000000111',helper='00000000-0000-4000-8000-0000000002ab',other='00000000-0000-4000-8000-000000000333',placeholder='00000000-0000-4000-8000-000000000001',jobId='00000000-0000-4000-8000-000000000888';
const kek='51'.repeat(32),old='52'.repeat(32),env=Object.freeze({OXSTEED_KEK:kek,ENCRYPTION_KEY:old,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:old,version:'apptfixture'}))});
const read=name=>fs.readFileSync(path.join(__dirname,'../',name),'utf8'),migration='20261227061200_appointment_address_private.sql';
test('source hard OFF, no owner proof or query/key access; original debt unchanged',async()=>{
 const client={query:jest.fn()},pool={connect:jest.fn()};
 expect(Object.values(jest.requireActual('../security/appointmentAddressActivation')).every(v=>v===false)).toBe(true);
 await stage.afterDirectAppointmentAddressWrite(client,null,{customerId:owner,helperId:helper});expect(client.query).not.toHaveBeenCalled();
 await expect(stage.verifyAppointmentAddress(pool,{env})).rejects.toThrow();expect(pool.connect).not.toHaveBeenCalled();expect(()=>stage.applyAppointmentAddress()).toThrow();
 await expect(testOnly.prove(pool,{env:{OXSTEED_KEK:kek}})).rejects.toThrow();expect(pool.connect).not.toHaveBeenCalled();
 const registry=require('../security/dataClassificationRegistry.json');
 for(const f of ['location_address','address_unit']){
  expect(registry.tables['public.appointments'][f][1]).toBe('plaintext-debt');
  expect(registry.tables['public.appointment_address_private'][f+'_encrypted'][1]).toBe('encrypted');
 }
});
const socket=process.env.APPT_ADDR_FIXTURE_SOCKET;
const native=Boolean(socket&&/^\/private\/tmp\/ox-appt-address-native\.[A-Za-z0-9]+\/socket$/.test(socket)&&fs.existsSync(path.join(socket,'..','db','PG_VERSION'))&&fs.realpathSync(socket)===socket);
if(socket&&!native)throw Error('Explicit private synthetic appointment fixture socket required');
(native?describe:describe.skip)('native isolated exact direct appointment, separated linked/guest scopes',()=>{
 let pool,query,priorEnv;
 const row=async id=>(await query('SELECT '+testOnly.selectColumns+' FROM appointments a LEFT JOIN appointment_address_private p ON p.appointment_id=a.id WHERE a.id=$1',[id])).rows[0];
 const sides=async()=>(await query('SELECT * FROM appointment_address_private ORDER BY appointment_id')).rows;
 const proof=(opts={})=>testOnly.prove(pool,{env,batchSize:2,...opts}),insert=r=>testOnly.insertMissing(pool,r,env);
 const res=()=>({json:jest.fn(),status:jest.fn().mockReturnThis()});
 const req=(body={},customer=owner,offset=3)=>({user:{id:customer},body:{
  helper_id:helper,service_description:'Synthetic fixture appointment',scheduled_start_time:new Date(Date.now()+offset*3600000).toISOString(),
  scheduled_end_time:new Date(Date.now()+(offset+1)*3600000).toISOString(),...body}});
 async function seed(id,{customer=owner,helperId=helper,creator=customer,source='user',location=null,unit=null,job=null,business=null,guest=null}={}){
  await query(`INSERT INTO appointments(id,customer_id,helper_id,created_by_user_id,source,job_id,business_id,guest_email,location_address,address_unit,
  service_description,scheduled_start_time,scheduled_end_time,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'Historical fixture',NOW()-INTERVAL '2 hours',NOW()-INTERVAL '1 hour','completed')`,
  [id,customer,helperId,creator,source,job,business,guest,location,unit]);
 }
 beforeEach(async()=>{
  resetMocks();jest.clearAllMocks();activation.dualWrite=false;priorEnv=process.env;process.env={...priorEnv,...env,GROWTH_TRACKING_HARD_OFF:'true'};
  availability.getHelperTimeZone.mockResolvedValue('UTC');availability.isSlotFree.mockResolvedValue({free:true});
  const {Pool}=jest.requireActual('pg');pool=new Pool({host:socket,port:55497,user:'fixture',database:'appt_address_fixture',max:5,statement_timeout:10000,lock_timeout:5000});query=(q,a)=>pool.query(q,a);
  await query('DROP TABLE IF EXISTS appointment_address_private,appointment_recurrence_rules,appointment_payment_agreements,appointment_attachments,calendar_notifications,calendar_audit_log,appointments,helper_profiles,business_services,businesses,jobs,users CASCADE');
  await query(`CREATE TABLE users(id uuid PRIMARY KEY,role text,is_active bool DEFAULT TRUE,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_scheduled_at timestamptz,first_name text,last_name text,email text,preferred_language text DEFAULT 'en',profile_photo_url text);
   CREATE TABLE jobs(id uuid PRIMARY KEY,title text);CREATE TABLE businesses(id serial PRIMARY KEY);CREATE TABLE business_services(id serial PRIMARY KEY);
   CREATE TABLE helper_profiles(user_id uuid PRIMARY KEY,allow_booking bool DEFAULT TRUE,allow_scheduling bool DEFAULT TRUE);
   INSERT INTO users(id,role,first_name,last_name,email) VALUES('${owner}','customer','Customer','Fixture','owner@example.invalid'),
   ('${helper}','helper','Helper','Fixture','helper@example.invalid'),('${other}','helper','Other','Fixture','other@example.invalid'),('${placeholder}','customer','Guest','Fixture',NULL);
   INSERT INTO helper_profiles(user_id) VALUES('${helper}'),('${other}');INSERT INTO jobs(id,title) VALUES('${jobId}','Fixture job');INSERT INTO businesses(id) VALUES(1); `);
  const schema=read('migrations/112_calendar_appointments.sql');
  for(const table of ['appointments','calendar_notifications','calendar_audit_log'])await query(schema.match(new RegExp('CREATE TABLE '+table+' \\([\\s\\S]*?\\n\\);'))[0]);
  await query(`ALTER TABLE appointments ADD COLUMN source varchar(32) NOT NULL DEFAULT 'user',ADD COLUMN ai_thread_id varchar(96),ADD COLUMN guest_name varchar(200),ADD COLUMN guest_email varchar(254),ADD COLUMN guest_phone varchar(40),ADD COLUMN business_id integer REFERENCES businesses(id) ON DELETE SET NULL; ALTER TABLE appointments ADD CONSTRAINT fixture_job_fk FOREIGN KEY(job_id) REFERENCES jobs(id) ON DELETE SET NULL;`);
  await query(read('migrations/167_appointment_job_source.sql'));await query(read('migrations/357_calendar_appointment_booking_details.sql'));
  await query(read('migrations/'+migration));await query(read('migrations/'+migration));
  mockQuery.mockImplementation(query);mockConnect.mockImplementation(()=>pool.connect());
 });
 afterEach(async()=>{await new Promise(setImmediate);process.env=priorEnv;activation.dualWrite=false;if(pool)await pool.end();});
 test('actual direct create OFF and staged: same address/unit/geo, recurrence/payment agreement/notification and exact authorized list/detail',async()=>{
  let r=res(),next=jest.fn();
  await controller.createAppointment(req({location_address:'  Exact fixture street  ',address_unit:'  Unit 7  ',location_lat:1.2345678,location_lng:2.3456789,service_price_cents:1234,currency_code:'USD'}),r,next);
  expect(next).not.toHaveBeenCalled();expect(r.status).toHaveBeenCalledWith(201);const first=r.json.mock.calls[0][0];expect(first).toMatchObject({location_address:'  Exact fixture street  ',address_unit:'Unit 7',location_lat:'1.2345678',location_lng:'2.3456789'});
  expect(await sides()).toEqual([]);
  activation.dualWrite=true;r=res();await controller.createAppointment(req({helper_id:helper.toUpperCase(),location_address:'  Staged fixture  ',address_unit:'  ',recurrence_rule:'weekly',service_price_cents:9876,currency_code:'HTG',payment_expectation:'direct_to_helper'},owner,6),r,next);
  expect(next).not.toHaveBeenCalled();const second=r.json.mock.calls[0][0];expect(second).toMatchObject({location_address:'  Staged fixture  ',address_unit:null,service_price_cents:9876,currency_code:'HTG',status:'requested'});
  expect(await sides()).toHaveLength(1);expect((await proof()).counts).toMatchObject({authenticatedCurrent:'1',missing:'1'});
  expect((await query('SELECT quoted_amount_cents,currency_code,payment_expectation,status FROM appointment_payment_agreements WHERE appointment_id=$1',[second.id])).rows[0]).toMatchObject({quoted_amount_cents:9876,currency_code:'HTG',payment_expectation:'direct_to_helper',status:'pending'});
  expect((await query('SELECT recurrence_rule FROM appointment_recurrence_rules WHERE appointment_id=$1',[second.id])).rows[0].recurrence_rule).toBe('weekly');
  expect((await query('SELECT user_id,notification_type FROM calendar_notifications WHERE appointment_id=$1',[second.id])).rows[0]).toEqual({user_id:helper,notification_type:'appointment_requested'});
  for(const id of [owner,helper]){
   const item=res();await controller.getAppointment({user:{id},params:{id:second.id}},item);
   expect(item.status).toHaveBeenCalledWith(200);expect(item.json.mock.calls[0][0].location_address).toBe('  Staged fixture  ');
   expect(JSON.stringify(item.json.mock.calls)).not.toMatch(/address_unit_encrypted|v2\./);
  }
  const denied=res();await controller.getAppointment({user:{id:other},params:{id:second.id}},denied);expect(denied.status).toHaveBeenCalledWith(404);
  const ical={...res(),setHeader:jest.fn(),send:jest.fn()};await controller.getIcal({user:{id:helper},params:{id:second.id}},ical);
  expect(ical.send.mock.calls[0][0]).toContain('LOCATION:  Staged fixture  ');
  expect(ical.send.mock.calls[0][0]).not.toMatch(/address_unit_encrypted|v2\./);
  const foreignIcal={...res(),setHeader:jest.fn(),send:jest.fn()};await controller.getIcal({user:{id:other},params:{id:second.id}},foreignIcal);
  expect(foreignIcal.status).toHaveBeenCalledWith(403);expect(foreignIcal.send).not.toHaveBeenCalled();
  const list=res();await controller.getAppointments({user:{id:helper},query:{role:'helper'}},list);
  expect(list.json.mock.calls[0][0].appointments.map(a=>a.id)).toEqual([second.id,first.id]);
  expect(JSON.stringify(list.json.mock.calls)).not.toMatch(/location_address_encrypted|v2\./);
  await new Promise(setImmediate);expect(email.send).toHaveBeenCalled();expect(socketMock.broadcastToUser).toHaveBeenCalledTimes(2);
 });
 test('actual conflict and helper preference denial unchanged; failed sidecar rolls back source, payment/outbox and external send',async()=>{
  activation.dualWrite=true;await query('ALTER TABLE appointment_address_private ADD CHECK(appointment_id<0)');
  const r=res(),next=jest.fn();await controller.createAppointment(req({location_address:'Rollback fixture'}),r,next);
  expect(r.status).toHaveBeenCalledWith(500);expect((await query('SELECT COUNT(*)::int AS n FROM appointments')).rows[0].n).toBe(0);
  expect((await query('SELECT COUNT(*)::int AS n FROM appointment_payment_agreements')).rows[0].n).toBe(0);
  expect((await query('SELECT COUNT(*)::int AS n FROM calendar_notifications')).rows[0].n).toBe(0);
  expect(await sides()).toEqual([]);expect(email.send).not.toHaveBeenCalled();expect(socketMock.broadcastToUser).not.toHaveBeenCalled();
  await query('ALTER TABLE appointment_address_private DROP CONSTRAINT appointment_address_private_appointment_id_check');
  const ok=res();await controller.createAppointment(req({location_address:'First fixture'}),ok,next);expect(ok.status).toHaveBeenCalledWith(201);
  const conflict=res();await controller.createAppointment(req({location_address:'Overlap fixture'}),conflict,next);expect(conflict.status).toHaveBeenCalledWith(409);
  const oldSide=await sides();await query('ALTER TABLE appointment_payment_agreements ADD CONSTRAINT fixture_downstream CHECK(quoted_amount_cents<>9999)');
  const downstream=res();await controller.createAppointment(req({location_address:'Downstream rollback',service_price_cents:9999},owner,7),downstream,next);
  expect(downstream.status).toHaveBeenCalledWith(500);expect(await sides()).toEqual(oldSide);
  expect((await query('SELECT COUNT(*)::int AS n FROM appointments')).rows[0].n).toBe(1);
  expect(socketMock.broadcastToUser).toHaveBeenCalledTimes(1);
  await query("UPDATE helper_profiles SET allow_scheduling=FALSE WHERE user_id=$1",[helper]);
  const denied=jest.fn();await controller.createAppointment(req({location_address:'Denied fixture'},owner,8),res(),denied);expect(denied.mock.calls[0][0].statusCode).toBe(403);
 });
 test('actual linked direct appointment accepted but excluded, other source scopes not read/inferred',async()=>{
  activation.dualWrite=true;const r=res(),next=jest.fn();
  await controller.createAppointment(req({job_id:jobId,location_address:'Linked fixture street',address_unit:'U'}),r,next);
  expect(next).not.toHaveBeenCalled();expect(r.status).toHaveBeenCalledWith(201);
  const linked=r.json.mock.calls[0][0];expect(linked.location_address).toBe('Linked fixture street');expect(await sides()).toEqual([]);
  await seed(-1,{source:'job',location:'Job copy fixture',creator:helper});
  await seed(-2,{customer:placeholder,creator:helper,source:'ai_chat',guest:'guest@example.invalid',location:'Guest fixture'});
  await seed(-3,{business:1,location:'Business fixture'});
  await seed(-4,{creator:helper}); // helper booking-confirm path, NULL source
  const p=await proof();expect(p).toMatchObject({allAddressCoverage:false,writerCoverageComplete:false,counts:{jobLinkedSource:'2',guestOrPlaceholderSource:'1',businessLinkedSource:'1',unprovenDirectScopeAbsent:'1'}});
  for(const id of [-1,-2,-3,-4,linked.id]){
   const projected=await row(id);expect(projected.location_address).toBeNull();expect(projected.address_unit).toBeNull();expect(await insert(projected)).toMatchObject({blocked:1});
  }
 });
 test('signed BIGINT including >2^53, exact null/empty, separate native CAS, wrong field/user transfer and retention blocker',async()=>{
  await seed(-1,{location:null,unit:null});await seed(0,{location:'',unit:''});await seed('9007199254740993',{location:'  Exact fixture  ',unit:'Unit'});
  const before=(await query('SELECT * FROM appointments ORDER BY id')).rows;
  expect(await proof()).toMatchObject({ready:false,complete:true,counts:{missing:'3'}});
  const old=await row(-1),outcomes=await Promise.all([insert(old),insert(old)]);
  expect(outcomes.reduce((n,v)=>n+v.inserted,0)).toBe(1);expect(outcomes.reduce((n,v)=>n+v.concurrent,0)).toBe(1);
  for(const id of ['0','9007199254740993'])expect(await insert(await row(id))).toMatchObject({inserted:1});
  expect(await proof()).toMatchObject({exactDirectCoverage:true,allAddressCoverage:false,counts:{authenticatedCurrent:'3'}});
  expect((await query('SELECT * FROM appointments ORDER BY id')).rows).toEqual(before);
  expect((await proof({batchSize:1,maxBatches:1})).complete).toBe(false);
  await query('UPDATE appointment_address_private SET location_address_encrypted=address_unit_encrypted WHERE appointment_id=0');
  expect((await proof()).counts.invalid).toBe('1');
  const snap=await row(-1);await query('UPDATE appointments SET helper_id=$1 WHERE id=-1',[other]);
  expect((await row(-1)).sidecar_id).toBeNull();expect(await insert(snap)).toMatchObject({blocked:1});expect(await insert(await row(-1))).toMatchObject({inserted:1});
  await query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[owner]);
  expect(await row('9007199254740993')).toMatchObject({scope:'retainedOrInactive',location_address:null,address_unit:null,source_present:true});
  expect((await proof()).counts.retainedOrInactiveSidecar).toBe('3');
  await query('DELETE FROM appointments WHERE id=9007199254740993');expect((await sides()).map(s=>s.appointment_id)).not.toContain('9007199254740993');
 });
 test('restricted old writer invalidates, scope drift exact CAS and disabled trigger refuse',async()=>{
  await seed(1,{location:'Fixture',unit:'U'});const snap=await row(1);await query("UPDATE appointments SET address_unit='New' WHERE id=1");
  expect(await insert(snap)).toMatchObject({concurrent:1});await insert(await row(1));
  const role='fixture_appt_'+crypto.randomBytes(4).toString('hex');
  await query('CREATE ROLE '+role+';GRANT USAGE ON SCHEMA public TO '+role+';GRANT SELECT(id,location_address),UPDATE(location_address) ON appointments TO '+role);
  const c=await pool.connect();try{await c.query('SET ROLE '+role);await expect(c.query('SELECT * FROM appointment_address_private')).rejects.toMatchObject({code:'42501'});await c.query("UPDATE appointments SET location_address='Legacy change' WHERE id=1");}finally{await c.query('RESET ROLE');c.release();}
  expect(await sides()).toEqual([]);await query('ALTER TABLE appointments DISABLE TRIGGER trg_appointment_address_invalidate');await expect(proof()).rejects.toThrow();
 });
});
