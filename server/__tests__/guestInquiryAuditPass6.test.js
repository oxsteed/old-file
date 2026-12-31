'use strict';
const fs=require('fs'),path=require('path'),express=require('express'),request=require('supertest');
const {mockQuery,resetMocks}=require('./setup');
let mockPg;
jest.mock('../utils/transaction',()=>({...jest.requireActual('../utils/transaction'),withTransaction:(_,fn)=>mockPg.transaction(fn)}));
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const inbox=require('../controllers/messageController');
const mod=process.env.PGLITE_MODULE;
const custom=process.env.PASS6_MESSAGING_DATABASE_URL;
if(custom && !/^postgres(?:ql)?:\/\/[^/]+@(?:127\.0\.0\.1|localhost):55488\/pass6_messaging_test$/.test(custom))throw Error('Only isolated pass6_messaging_test permitted');
const native=custom||(!mod?require('./helpers/statementTestDatabase').disposableDatabaseOptIn('GUEST_INQUIRY_AUDIT_TEST_DATABASE_URL'):'');
test('native guest fixture is confined to the explicit disposable DB',()=>{if(native&&!custom)expect(require('./helpers/statementTestDatabase').isDisposableDatabase(native)).toBe(true);else expect(Boolean(custom)||!native).toBe(true);});
const {randomUUID}=require('node:crypto');
const helper=randomUUID(),other=randomUUID(),session=randomUUID(),key=randomUUID();
(mod||native?test:test.skip)('GI61–65 actual SQL: replay conflict, direct assignment, rollback, read failure and 503 tied-timestamp rows',async()=>{
  if(native){
    const {Pool}=jest.requireActual('pg');const pool=new Pool({connectionString:native});
    mockPg={query:(...args)=>pool.query(...args),exec:sql=>pool.query(sql),close:()=>pool.end(),transaction:async fn=>{
      const client=await pool.connect();try{await client.query('BEGIN');const result=await fn(client);await client.query('COMMIT');return result;}catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    }};
  }else{const {PGlite}=require(mod);mockPg=new PGlite();}
  const pg=mockPg;
  const fixtureTrigger='reject_helper_update_'+session.replace(/-/g,'');
  let nativeUserCreated=false, triggerCreated=false;
  try{
    resetMocks();
    if(!native){await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE businesses(id int PRIMARY KEY,is_active bool,business_name text);
      CREATE TABLE helper_profiles(user_id uuid PRIMARY KEY);
      CREATE TABLE scheduled_messages(id uuid PRIMARY KEY,conversation_id uuid,sender_id uuid);
      CREATE TABLE tool_rental_escalation_messages(id uuid PRIMARY KEY,escalation_id uuid,author_id uuid);`);
    const migration=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
    for(const n of ['085_allow_guest_contact_and_guest_chat.sql','098_guest_chat_enhanced.sql','099_guest_chat_constraints.sql','559_guest_profile_chat_schema_repair.sql','560_guest_chat_read_cursor.sql','20261225000000_guest_profile_chat_attachments.sql','20261231165500_messaging_audit_retry_keys.sql'])await pg.exec(migration(n));
    await pg.query('INSERT INTO users VALUES($1),($2)',[helper,other]);}
    else {await pg.query(`INSERT INTO users(id,email,password_hash,first_name,last_name,role,email_verified,is_active,totp_enabled) VALUES($1,$2,'x','Synthetic','Helper','helper',true,true,true)`,[helper,`pass6-${helper}@example.invalid`]);nativeUserCreated=true;await pg.query(`INSERT INTO users(id,email,password_hash,first_name,last_name,role,email_verified,is_active,totp_enabled) VALUES($1,$2,'x','Other','Helper','helper',true,true,true)`,[other,`pass6-${other}@example.invalid`]);}
    await pg.query("INSERT INTO guest_profile_chat_inbound(id,helper_id,guest_name,guest_email,message,helper_response_deadline) VALUES($1,$2,'Guest','fixture@example.invalid','',NOW()+INTERVAL '5 minutes')",[session,helper]);
    await pg.query("INSERT INTO guest_profile_chat_messages(session_id,sender_type,sender_name,message,created_at) SELECT $1,'guest','Guest','text-'||i,'2026-01-01'::timestamptz FROM generate_series(1,503) i",[session]);
    let failHistory=false, reassignAfterRead=false;
    mockQuery.mockImplementation(async(sql,params)=>{
      if(failHistory && sql.includes('LIMIT $3'))throw Error('synthetic failed history');
      const result=await pg.query(sql,params);
      if(reassignAfterRead && sql.includes('cb.business_name AS conversation_business_name')){
        reassignAfterRead=false;
        await pg.query('UPDATE guest_profile_chat_inbound SET helper_id=$2 WHERE id=$1',[session,other]);
      }
      return result;
    });
    const app=express();app.use(express.json());app.use((req,res,next)=>{req.user={id:helper,first_name:'Helper'};next();});
    app.get('/:id',inbox.getGuestInquiryMessages);app.post('/:id',inbox.replyGuestInquiryMessage);
    failHistory=true;expect((await request(app).get('/'+session)).status).toBe(500);failHistory=false;
    expect((await pg.query('SELECT * FROM guest_profile_chat_read_cursors WHERE session_id=$1',[session])).rows).toHaveLength(0);
    const latest=await request(app).get('/'+session);
    expect(latest.status).toBe(200);expect(latest.body).toHaveLength(500);
    const older=await request(app).get('/'+session+'?before='+latest.body[0].id+'&limit=50');
    expect(older.status).toBe(200);expect(older.body.map(r=>r.content)).toEqual(['text-1','text-2','text-3']);
    expect(Number((await pg.query('SELECT last_read_message_id FROM guest_profile_chat_read_cursors WHERE session_id=$1',[session])).rows[0].last_read_message_id)).toEqual(Number(latest.body.at(-1).id));
    const send=body=>request(app).post('/'+session).send(body);
    const first=await send({message:'First',clientMessageId:key});expect(first.status).toBe(201);
    const replay=await send({message:'First',clientMessageId:key});expect(replay.status).toBe(200);
    expect((await send({message:'Edited',clientMessageId:key})).status).toBe(409);
    expect((await pg.query('SELECT session_status,helper_messages_count,helper_response_deadline,ai_summary FROM guest_profile_chat_inbound WHERE id=$1',[session])).rows[0]).toMatchObject({session_status:'helper_assigned',helper_messages_count:1,helper_response_deadline:null,ai_summary:null});
    await expect(pg.query("UPDATE guest_profile_chat_inbound SET session_status='helper_takeover_requested' WHERE id=$1",[session])).rejects.toThrow();
    await expect(pg.query("UPDATE guest_profile_chat_inbound SET helper_id=NULL WHERE id=$1",[session])).rejects.toThrow();
    reassignAfterRead=true;
    expect((await send({message:'Unauthorized after reassignment',clientMessageId:randomUUID()})).status).toBe(403);
    await pg.query('UPDATE guest_profile_chat_inbound SET helper_id=$2 WHERE id=$1',[session,helper]);
    await pg.exec(`CREATE FUNCTION ${fixtureTrigger}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic rollback'; END $$; CREATE TRIGGER ${fixtureTrigger} BEFORE UPDATE ON guest_profile_chat_inbound FOR EACH ROW WHEN (NEW.id='${session}'::uuid) EXECUTE FUNCTION ${fixtureTrigger}();`);
    triggerCreated=true;
    expect((await send({message:'Rollback',clientMessageId:randomUUID()})).status).toBe(500);
    expect((await pg.query("SELECT message FROM guest_profile_chat_messages WHERE sender_type='helper' AND session_id=$1",[session])).rows).toEqual([{message:'First'}]);
  }finally{
    try {
      if(native){
        if(triggerCreated)await pg.exec(`DROP TRIGGER IF EXISTS ${fixtureTrigger} ON guest_profile_chat_inbound; DROP FUNCTION IF EXISTS ${fixtureTrigger}();`);
        if(nativeUserCreated){
          await pg.query('DELETE FROM guest_profile_chat_inbound WHERE id=$1',[session]);
          await pg.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[[helper,other]]);
        }
      }
    }finally{await pg.close();}
  }
},60000);
