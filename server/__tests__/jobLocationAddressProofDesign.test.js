'use strict';
const fs=require('node:fs'),path=require('node:path');
const {mockQuery,resetMocks}=require('./setup'),mockConnect=require('pg').Pool.mockConnect;
jest.unmock('../utils/transaction');
jest.mock('../services/bookingDepositService',()=>({settleTerminalBookingSoon:jest.fn()}));
const booking=require('../services/bookingRequestLifecycle');
const {serializeJob}=require('../services/jobSerializer'),{settleTerminalBookingSoon}=require('../services/bookingDepositService');
const owner='00000000-0000-4000-8000-000000000111',driver='00000000-0000-4000-8000-000000000222',other='00000000-0000-4000-8000-000000000333';
test('job location remains classified pending; current role and DTO contract are unchanged',()=>{
 const registry=require('../security/dataClassificationRegistry.json');
 expect(registry.tables['public.jobs'].location_address[1]).toBe('plaintext-debt');
 expect(fs.readdirSync(path.join(__dirname,'../migrations')).some(f=>f.startsWith('20261227060400_'))).toBe(false);
 const fixture={id:'synthetic',client_id:owner,recipient_user_id:other,assigned_helper_id:driver,location_address:'Synthetic private fixture',description:'Public fixture description',location_lat:1.234,location_lng:3.456,location_approx_lat:1.2,location_approx_lng:3.4,private_notes:'Private note',customer_total_cents:1000,location_zip:'12345'};
 const pub=serializeJob(fixture,{role:'public'});expect(pub).not.toHaveProperty('location_address');expect(pub).not.toHaveProperty('location_zip');expect(pub).not.toHaveProperty('location_lat');
 expect(pub).toMatchObject({description:'Public fixture description',location_approx_lat:1.2,location_approx_lng:3.4});
 expect(serializeJob(fixture,{user:{id:owner}}).location_address).toBe(fixture.location_address);
 const linked=serializeJob(fixture,{user:{id:other}});expect(linked.location_address).toBe(fixture.location_address);expect(linked).not.toHaveProperty('customer_total_cents');
 expect(serializeJob(fixture,{user:{id:driver}})).not.toHaveProperty('location_address');
 expect(serializeJob({...fixture,attendance_confirmed_at:new Date()},{user:{id:driver}}).location_address).toBe(fixture.location_address);
});
const socket=process.env.STOP_ADDR_FIXTURE_SOCKET;
const native=Boolean(socket&&/^\/private\/tmp\/ox-stop-address-native\.[A-Za-z0-9]+\/socket$/.test(socket)&&fs.existsSync(path.join(socket,'..','db','PG_VERSION'))&&fs.realpathSync(socket)===socket);
if(socket&&!native)throw Error('Explicit private synthetic fixture socket required');
(native?describe:describe.skip)('synthetic native job template proof only',()=>{
 let pool,query;
 beforeEach(async()=>{
  resetMocks();jest.clearAllMocks();
  const {Pool}=jest.requireActual('pg');pool=new Pool({host:socket,port:55495,user:'fixture',database:'stop_address_fixture',max:4,statement_timeout:10000,lock_timeout:5000});query=(q,a)=>pool.query(q,a);
  await query('DROP TABLE IF EXISTS booking_request_audit_log,booking_requests,jobs CASCADE');
  mockQuery.mockImplementation(query);mockConnect.mockImplementation(()=>pool.connect());
 });
 afterEach(async()=>{if(pool)await pool.end();});
 test('actual synthetic booking fallback conversion keeps separately authorized address out of generated public description',async()=>{
  const bid='00000000-0000-4000-8000-000000000999',jid='00000000-0000-4000-8000-000000000888';
  await query(`CREATE TABLE booking_requests(id uuid PRIMARY KEY,status text,auto_post_on_expiry bool,customer_id uuid,expires_at timestamptz,payment_status text,payment_amount_cents int,stripe_payment_intent_id text,
   service_name text,description text,requested_date text,requested_start_time text,requested_end_time text,service_location text,
   recipient_user_id uuid,recipient_name text,recipient_phone text,site_contact_user_id uuid,site_contact_name text,site_contact_phone text,
   converted_to_job_id uuid,marketplace_posted_at timestamptz,helper_response_reason text,updated_at timestamptz);
   CREATE TABLE jobs(id uuid PRIMARY KEY DEFAULT '${jid}',client_id uuid,title text,description text,category_name text,location_address text,status text,expires_at timestamptz,
    recipient_user_id uuid,recipient_name text,recipient_phone text,site_contact_user_id uuid,site_contact_name text,site_contact_phone text);
   CREATE TABLE booking_request_audit_log(booking_request_id uuid,action text,actor_id uuid,actor_type text,old_status text,new_status text,metadata jsonb);`);
  await query(`INSERT INTO booking_requests(id,status,auto_post_on_expiry,customer_id,expires_at,payment_status,service_name,description,service_location,recipient_user_id)
   VALUES($1,'pending',TRUE,$2,NOW()-INTERVAL '1 hour','not_required','Fixture booking','Fixture description','Synthetic private service location',$3)`,[bid,owner,other]);
  const created=await booking.autoPostExpiredBooking(bid);expect(created.jobId).toBe(jid);expect(settleTerminalBookingSoon).not.toHaveBeenCalled();
  const r=(await query('SELECT * FROM jobs WHERE id=$1',[jid])).rows[0],pub=serializeJob(r,{role:'public'});
  expect(pub).not.toHaveProperty('location_address');expect(pub.description).toBe('Fixture description\n\nThe provider had not published availability; please coordinate a time.');expect(pub.description).not.toContain('Synthetic private service location');
  expect(serializeJob(r,{user:{id:owner}}).location_address).toBe('Synthetic private service location');
  expect(serializeJob(r,{user:{id:other}}).location_address).toBe('Synthetic private service location');
  expect(serializeJob({...r,assigned_helper_id:driver},{user:{id:driver}})).not.toHaveProperty('location_address');
  expect(serializeJob({...r,assigned_helper_id:driver,attendance_confirmed_at:new Date()},{user:{id:driver}}).location_address).toBe('Synthetic private service location');
 });
});
