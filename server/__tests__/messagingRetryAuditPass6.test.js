'use strict';
const fs=require('fs'),path=require('path'),express=require('express'),request=require('supertest');
const {mockQuery,resetMocks}=require('./setup');
let mockPg;
jest.mock('../utils/transaction',()=>({...jest.requireActual('../utils/transaction'),withTransaction:(_,fn)=>mockPg.transaction(fn)}));
// This fixture is limited to customer-side primary conversations; existing
// messageComposer.db.test covers real team/business authorization.
jest.mock('../services/chatThreadAccess',()=>({...jest.requireActual('../services/chatThreadAccess'),conversationParticipantSql:()=> 'c.customer_id=$2'}));
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const scheduled=require('../controllers/messageComposerController'),rental=require('../controllers/toolRentalDisputesController'),dispute=require('../controllers/disputeController'),{sendNotification}=require('../services/notificationService');
const mod=process.env.PGLITE_MODULE;
const native=!mod?require('./helpers/statementTestDatabase').disposableDatabaseOptIn('MESSAGING_RETRY_AUDIT_TEST_DATABASE_URL'):'';
test('native recovery fixtures only use the disposable loopback statement DB',()=>{if(native)expect(require('./helpers/statementTestDatabase').isDisposableDatabase(native)).toBe(true);else expect(native).toBe('');});
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
(mod||native?test:test.skip)('SM61/RD61/RD63/DS63/DS64/DS68 actual PostgreSQL retries, conflicts, and closed-state reply rejection',async()=>{
 if(native){
   const {Pool}=jest.requireActual('pg'),schema='pass6_retry_'+require('node:crypto').randomBytes(8).toString('hex');
   const pool=new Pool({connectionString:native,options:'-c search_path='+schema});
   await pool.query('CREATE SCHEMA '+schema);
   mockPg={query:(...args)=>pool.query(...args),exec:sql=>pool.query(sql),close:async()=>{try{await pool.query('DROP SCHEMA '+schema+' CASCADE');}finally{await pool.end();}},transaction:async fn=>{
     const client=await pool.connect();try{await client.query('BEGIN');const result=await fn(client);await client.query('COMMIT');return result;}catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
   }};
 }else{const {PGlite}=require(mod);mockPg=new PGlite();}
 const pg=mockPg;
 try{
  resetMocks();jest.clearAllMocks();
  await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,role text DEFAULT 'customer',is_active bool DEFAULT true,deleted_at timestamptz,first_name text,last_name text); CREATE TABLE jobs(id uuid PRIMARY KEY,client_id uuid,assigned_helper_id uuid);
    CREATE TABLE tool_rentals_bookings(id bigint PRIMARY KEY,owner_id uuid,customer_id uuid);
    CREATE TABLE tool_rentals(id bigint PRIMARY KEY);
    CREATE TABLE guest_profile_chat_inbound(id uuid PRIMARY KEY,session_status text,ai_summary text);
    CREATE TABLE disputes(id integer PRIMARY KEY,job_id uuid,opened_by uuid,against_user uuid,status text,opened_at timestamptz DEFAULT NOW(),created_at timestamptz DEFAULT NOW(),reopened_at timestamptz);
    CREATE TABLE dispute_messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),dispute_id integer,sender_id uuid,sender_role text,message text,is_admin_only bool,created_at timestamptz DEFAULT NOW(),client_message_id uuid);
    CREATE UNIQUE INDEX uq_dispute_messages_client_id ON dispute_messages(dispute_id,client_message_id) WHERE client_message_id IS NOT NULL;
    CREATE TABLE dispute_evidence(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),dispute_id integer,submitted_by uuid,submitter_role text,type text,content text,file_url text,file_name text,client_request_id uuid,submission_part text,visibility text,shared_at timestamptz,shared_by uuid,created_at timestamptz DEFAULT NOW());
    CREATE UNIQUE INDEX uq_dispute_evidence_submission_part ON dispute_evidence(dispute_id,submitted_by,client_request_id,submission_part) WHERE client_request_id IS NOT NULL;
  `);
  const migration=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
  await pg.exec(migration('024_create_messaging_tables.sql'));
  await pg.exec('ALTER TABLE conversations ADD COLUMN business_id int,ADD COLUMN archived_at timestamptz');
  await pg.exec(migration('20261207142001_msg_slice_c_scheduled_messages.sql'));
  // The current schedule entrypoint rechecks pair blocks and pauses in
  // the same transaction. The isolated schema must contain those real
  // dependencies rather than rely on public-schema fallback.
  await pg.exec(`CREATE TABLE business_members(business_id int,member_id uuid,status text);
    CREATE TABLE user_blocks(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),blocker_id uuid,blocked_id uuid,created_at timestamptz DEFAULT NOW());`);
  const trustDDL=migration('20261207145000_msg_trust_safety.sql');
  const pauseStart=trustDDL.indexOf('CREATE TABLE IF NOT EXISTS msg_conversation_pauses');
  const pauseEnd=trustDDL.indexOf('-- 58:',pauseStart);
  await pg.exec(trustDDL.slice(pauseStart,pauseEnd));
  await pg.exec(migration('20261231171040_independent_msg_schedule_retry.sql'));
  await pg.exec(migration('20261231171041_independent_msg_dispute_fingerprint.sql'));
  const rentalDDL=migration('20261124030000_group11_slice2e_disputes_maintain_review.sql');
  const start=rentalDDL.indexOf('CREATE TABLE IF NOT EXISTS tool_rental_escalations');
  const end=rentalDDL.indexOf('CREATE INDEX IF NOT EXISTS tool_rental_escalation_messages_idx');
  await pg.exec(rentalDDL.slice(start,end));
  await pg.exec(migration('20261231165500_messaging_audit_retry_keys.sql'));
  await pg.query('INSERT INTO users(id) VALUES($1),($2)',[uuid(1),uuid(2)]);
  await pg.query('INSERT INTO conversations(id,customer_id,helper_id) VALUES($1,$2,$3)',[uuid(3),uuid(1),uuid(2)]);
  await pg.query('INSERT INTO tool_rentals VALUES(1)');
  await pg.query('INSERT INTO tool_rentals_bookings VALUES(1,$1,$2)',[uuid(2),uuid(1)]);
  await pg.query("INSERT INTO tool_rental_escalations(id,booking_id,tool_id,opened_by,category) VALUES($1,1,1,$2,'damage')",[uuid(4),uuid(1)]);
  let closeAfterRead=false;
  mockQuery.mockImplementation(async(sql,params)=>{
    const result=await pg.query(sql,params);
    if(closeAfterRead&&sql.includes('SELECT e.* FROM tool_rental_escalations')){
      closeAfterRead=false;await pg.query("UPDATE tool_rental_escalations SET status='resolved' WHERE id=$1",[uuid(4)]);
    }
    return result;
  });
  const app=express();app.use(express.json());app.use((req,res,next)=>{req.user={id:uuid(1),role:'customer'};next();});
  app.post('/schedule/:conversationId',scheduled.createScheduled);
  app.post('/reply/:escalationId',rental.postEscalationMessage);
  app.post('/dispute/:disputeId/message',dispute.sendDisputeMessage);
  app.post('/dispute/:disputeId/evidence',dispute.submitEvidence);
  app.use((err,req,res,next)=>res.status(err.status||500).json({code:err.code,error:err.message}));
  const s=body=>request(app).post('/schedule/'+uuid(3)).send(body);
  const time=new Date(Date.now()+3600000).toISOString(),payload={content:'First schedule',scheduled_for:time,clientRequestId:uuid(5)};
  const scheduleResults=native?await Promise.all([s(payload),s(payload)]):[await s(payload),await s(payload)];
  expect(scheduleResults.map(r=>r.status).sort()).toEqual([200,201]);
  expect(scheduleResults[0].body.id).toBe(scheduleResults[1].body.id);
  expect((await s({...payload,content:'Edit'})).status).toBe(409);
  expect((await pg.query('SELECT * FROM scheduled_messages')).rows).toHaveLength(1);
  expect((await s({...payload,clientRequestId:uuid(6)})).status).toBe(201);
  const r=body=>request(app).post('/reply/'+uuid(4)).send(body);
  const reply={message:'Reply',clientMessageId:uuid(7)};
  const replyResults=native?await Promise.all([r(reply),r(reply)]):[await r(reply),await r(reply)];
  expect(replyResults.map(res=>res.status).sort()).toEqual([200,201]);
  expect((await r({message:'Different',clientMessageId:uuid(7)})).status).toBe(409);
  closeAfterRead=true;
  expect((await r({message:'Late reply',clientMessageId:uuid(8)})).status).toBe(409);
  expect((await r(reply)).status).toBe(200);
  expect((await r({...reply,message:'Changed after closure'})).status).toBe(409);
  expect((await pg.query('SELECT body FROM tool_rental_escalation_messages')).rows).toEqual([{body:'Reply'}]);
  expect(sendNotification).toHaveBeenCalledTimes(1);
  await pg.query('INSERT INTO jobs VALUES($1,$2,$3)',[uuid(9),uuid(1),uuid(2)]);
  await pg.query("INSERT INTO disputes(id,job_id,opened_by,against_user,status) VALUES(1,$1,$2,$3,'open')",[uuid(9),uuid(1),uuid(2)]);
  const d=body=>request(app).post('/dispute/1/message').send(body);
  expect((await d({message:'Original dispute reply',clientMessageId:uuid(10)})).status).toBe(201);
  expect((await d({message:'Original dispute reply',clientMessageId:uuid(10)})).status).toBe(200);
  expect((await d({message:'Changed reply',clientMessageId:uuid(10)})).status).toBe(409);
  const e=body=>request(app).post('/dispute/1/evidence').send(body);
  for(const [original,changed,key] of [['shared','admin_only',uuid(11)],['admin_only','shared',uuid(12)]]){
    const body={content:'Synthetic evidence',clientRequestId:key,visibility:original};
    expect((await e(body)).status).toBe(201);
    expect((await e(body)).status).toBe(200);
    expect((await e({...body,visibility:changed})).status).toBe(409);
    expect((await pg.query('SELECT visibility FROM dispute_evidence WHERE client_request_id=$1',[key])).rows).toEqual([{visibility:original}]);
  }
  await pg.query("UPDATE disputes SET status='resolved' WHERE id=1");
  const notifications=sendNotification.mock.calls.length;
  expect((await d({message:'Original dispute reply',clientMessageId:uuid(10)})).status).toBe(200);
  expect((await d({message:'Changed after closure',clientMessageId:uuid(10)})).status).toBe(409);
  expect((await d({message:'Stale tab reply',clientMessageId:uuid(13)})).status).toBe(409);
  expect(sendNotification.mock.calls.length).toBe(notifications);
  expect((await pg.query('SELECT message FROM dispute_messages')).rows).toEqual([{message:'Original dispute reply'}]);
 }finally{await pg.close();}
},60000);
