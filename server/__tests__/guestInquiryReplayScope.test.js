'use strict';
// Actual controllers and PostgreSQL uniqueness/authorization, synthetic only.
const fs=require('fs'),path=require('path'),express=require('express'),httpRequest=require('supertest');
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../services/guestProfileChatVerification',()=>{
 const real=jest.requireActual('../services/guestProfileChatVerification');
 return {...real,sendVerificationCode:jest.fn().mockResolvedValue({})};
});
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const guest=require('../controllers/guestChatController'),profile=require('../controllers/chatController');
const verify=require('../services/guestProfileChatVerification'),socket=require('../services/socketService');
const email=require('../utils/email'),notif=require('../services/notificationService');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const helper=uuid(1),other=uuid(2),key=uuid(10),leaveKey=uuid(11);
const mod=process.env.PGLITE_MODULE;
(mod?test:test.skip)('actual guest retry cannot mint a token for mismatched original request or other endpoint; same intent replay and scoped history preserved',async()=>{
 const {PGlite}=require(mod),pg=new PGlite();
 try{
  resetMocks();jest.clearAllMocks();
  await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,deleted_at timestamptz,first_name text,last_name text,email text);
    CREATE TABLE businesses(id int PRIMARY KEY,user_id uuid,is_active bool,is_hidden_by_admin bool);
    CREATE TABLE helper_profiles(user_id uuid PRIMARY KEY,allow_guest_contact bool,is_hidden_by_admin bool);
    CREATE TABLE conversations(id uuid PRIMARY KEY);
    CREATE TABLE food_restaurant_reports(id uuid PRIMARY KEY);
    CREATE TABLE disputes(id uuid PRIMARY KEY);
    CREATE TABLE main_app_payment_disputes(id uuid PRIMARY KEY);
    CREATE TABLE support_tickets(id uuid PRIMARY KEY);
    CREATE TABLE business_members(id bigint PRIMARY KEY,business_id bigint,member_id uuid,role text,status text,access_valid_until timestamptz,expires_at timestamptz);
    CREATE TABLE team_roles(id bigint PRIMARY KEY,code text);
    CREATE TABLE team_permissions(id bigint PRIMARY KEY,code text);
    CREATE TABLE team_role_permissions(role_id bigint,permission_id bigint,allow bool);
    CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id bigint,effect text,expires_at timestamptz);`);
  const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
  for(const n of ['085_allow_guest_contact_and_guest_chat.sql','098_guest_chat_enhanced.sql','099_guest_chat_constraints.sql',
    '559_guest_profile_chat_schema_repair.sql','20261202122600_guest_chat_inbound_helper_nullable.sql','20261225000000_guest_profile_chat_attachments.sql','20261227030600_guest_profile_message_encryption.sql',
    '360_user_visible_case_links.sql','20261207140001_conversation_mutes.sql','20261207152000_msg_slice_i_a11y_prefs.sql','20261231171300_msg_v2_thread_preferences.sql'])await pg.exec(file(n));
  for(const id of [helper,other]){
    await pg.query("INSERT INTO users VALUES($1,NULL,'Fixture','Helper','fixture@example.invalid')",[id]);
    await pg.query('INSERT INTO helper_profiles VALUES($1,true,false)',[id]);
  }
  // Existing old-schema leave-message path omits required deadline, which
  // independently fails an enforced migration099 CHECK. For a direct replay
  // branch proof only, model older compatible schema by removing that check.
  // First legacy create and replay use the fully constrained canonical schema.
  mockQuery.mockImplementation(async(sql,values)=>{const r=await pg.query(sql,values);return {...r,rowCount:r.affectedRows??r.rows.length};});
  const app=express();app.use(express.json());
  app.post('/legacy',guest.createGuestSession);app.get('/legacy/:sessionId',guest.getSession);
  app.post('/leave',profile.guestProfileChatSession);
  app.use((error,_req,res,_next)=>res.status(error.status||500).json({code:error.code,error:error.message}));
  const body={guestName:'Synthetic original',guestEmail:'fixture-one@example.invalid',message:'Synthetic private fixture',helperId:helper,consentMonitoring:false,clientMessageId:key};
  const created=await httpRequest(app).post('/legacy').send(body);
  expect(created.status).toBe(201);
  const exact=await httpRequest(app).post('/legacy').send(body);
  expect(exact.status).toBe(200);expect(exact.body.sessionId).toBe(created.body.sessionId);
  expect((await httpRequest(app).get('/legacy/'+created.body.sessionId).set('Authorization','Guest '+exact.body.guestToken)).body.messages[0].message).toBe(body.message);
  const rejected={status:409,code:'idempotency_conflict',error:'Guest inquiry retry could not be resolved'};
  const reject=async(endpoint,requestBody)=>{
    const result=await httpRequest(app).post(endpoint).send(requestBody);
    expect({status:result.status,code:result.body.code,error:result.body.error}).toEqual(rejected);
    for(const field of ['guestToken','token','sessionId','id','messageId'])expect(result.body).not.toHaveProperty(field);
  };
  // Each individually changed original identity/scope/value is rejected.
  for(const changed of [{guestEmail:'fixture-other@example.invalid'},{guestName:'Different synthetic'},{message:'Different synthetic body'},
    {helperId:other},{helperId:null},{consentMonitoring:true},{message:body.message+' '}]){
    await reject('/legacy',{...body,...changed});
  }
  const normalized=await httpRequest(app).post('/legacy').send({...body,guestEmail:' FIXTURE-ONE@EXAMPLE.INVALID '});
  expect(normalized.status).toBe(200);expect(normalized.body.sessionId).toBe(created.body.sessionId);
  // A real unique-conflict branch, with the precheck observation hidden to
  // model a row winning concurrently. PostgreSQL itself rejects the duplicate.
  let hidePrecheck=true;
  mockQuery.mockImplementation(async(sql,values)=>{
    if(hidePrecheck&&sql.includes('SELECT id FROM guest_profile_chat_inbound WHERE client_request_id')){hidePrecheck=false;return {rows:[]};}
    const r=await pg.query(sql,values);return {...r,rowCount:r.affectedRows??r.rows.length};
  });
  const race=await httpRequest(app).post('/legacy').send(body);
  expect(race.status).toBe(200);expect(race.body.sessionId).toBe(created.body.sessionId);expect(hidePrecheck).toBe(false);
  hidePrecheck=true;await reject('/legacy',{...body,message:'race changed'});expect(hidePrecheck).toBe(false);
  // Canonical current reassignment: neither old nor moved target is proven
  // original after claim. Existing authorized bearer still reads.
  await pg.query("UPDATE guest_profile_chat_inbound SET helper_id=$1,helper_claimed_from_ai_at=NOW(),session_status='helper_assigned',ai_summary='fixture',helper_response_deadline=NULL WHERE id=$2",[other,created.body.sessionId]);
  await reject('/legacy',body);await reject('/legacy',{...body,helperId:other});
  expect((await httpRequest(app).get('/legacy/'+created.body.sessionId).set('Authorization','Guest '+created.body.guestToken)).status).toBe(200);
  expect((await httpRequest(app).get('/legacy/'+created.body.sessionId)).status).toBe(401);
  expect(verify.sendVerificationCode).toHaveBeenCalledTimes(1);
  const leave={helperId:helper,guestName:'Synthetic leave',guestEmail:'fixture-leave@example.invalid',message:'Synthetic leave original',clientRequestId:leaveKey};
  // Separate pre-existing schema defect, not changed by the replay fix.
  const deadlineFailure=await httpRequest(app).post('/leave').send(leave);
  expect(deadlineFailure.status).toBe(500);expect(deadlineFailure.body.code).toBe('23514');
  expect(deadlineFailure.body.error).toContain('check_deadline_during_waiting');
  expect((await pg.query('SELECT 1 FROM guest_profile_chat_inbound WHERE client_request_id=$1',[leaveKey])).rows).toHaveLength(0);
  await pg.exec('ALTER TABLE guest_profile_chat_inbound DROP CONSTRAINT check_deadline_during_waiting');
  const firstLeave=await httpRequest(app).post('/leave').send(leave);expect(firstLeave.status).toBe(201);
  const replayLeave=await httpRequest(app).post('/leave').send(leave);expect(replayLeave.status).toBe(200);
  expect(replayLeave.body.id).toBe(firstLeave.body.id);
  for(const changed of [{guestEmail:'fictional-other@example.invalid'},{guestName:'different'},{message:'changed'},{helperId:other}]){
    await reject('/leave',{...leave,...changed});
  }
  const leaveNormalized=await httpRequest(app).post('/leave').send({...leave,guestEmail:' FIXTURE-LEAVE@EXAMPLE.INVALID ',guestName:' Synthetic leave ',message:' Synthetic leave original '});
  expect(leaveNormalized.status).toBe(200);expect(leaveNormalized.body.id).toBe(firstLeave.body.id);
  await reject('/legacy',{...body,clientMessageId:leaveKey,guestName:leave.guestName,guestEmail:leave.guestEmail,message:leave.message,helperId:helper});
  await reject('/leave',{...leave,clientRequestId:key});
  expect(socket.broadcastToUser).toHaveBeenCalledTimes(1);
  const concurrentKey=uuid(12),concurrentBody={...leave,clientRequestId:concurrentKey};
  const parallel=await Promise.all([httpRequest(app).post('/leave').send(concurrentBody),httpRequest(app).post('/leave').send(concurrentBody)]);
  expect(parallel.map(r=>r.status).sort()).toEqual([200,201]);
  expect(parallel[0].body.id).toBe(parallel[1].body.id);
  expect(socket.broadcastToUser).toHaveBeenCalledTimes(2);
  expect((await pg.query('SELECT COUNT(*)::int AS count FROM guest_profile_chat_inbound')).rows[0].count).toBe(3);
 }finally{await pg.close();}
},60000);
