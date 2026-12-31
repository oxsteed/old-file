'use strict';
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.unmock('../utils/transaction');
jest.mock('../security/scheduledMessageContentEncryption',()=>{
 const actual=jest.requireActual('../security/scheduledMessageContentEncryption');
 return {...actual,STAGE_SCHEDULED_MESSAGES:true,READ_SCHEDULED_MESSAGES:true,
   fullProjection:(alias='')=>actual.fullProjection(alias,true),
   present:(row,conv,sender)=>actual.present(row,conv,sender,true),
   insertSchedule:(db,values,options)=>actual.insertSchedule(db,values,{...options,stage:true}),
   updateSchedule:(client,values)=>actual.updateSchedule(client,values,{stage:true})};
});
jest.mock('../security/primaryMessageContentEncryption',()=>{
 const actual=jest.requireActual('../security/primaryMessageContentEncryption');
 return {...actual,STAGE_PRIMARY_MESSAGES:true,READ_PRIMARY_MESSAGES:true,
   fullProjection:(alias='')=>actual.fullProjection(alias,true),
   present:(row,conv)=>actual.present(row,conv,true),
   insertMessage:(client,name,transactional,values)=>actual.insertMessage(client,name,transactional,values,{stage:true})};
});
jest.mock('../services/contactMaskingService',()=>({
 evaluate:jest.fn(async()=>({mask:false})),hasContactDetails:jest.fn(()=>false),maskContactDetails:jest.fn(x=>x),
}));
jest.mock('../services/socketService',()=>({broadcastToConversation:jest.fn(),broadcastToUser:jest.fn()}));
jest.mock('../services/messageNotificationService',()=>({enqueueMessageNotifications:jest.fn(async()=>[])}));
const fs=require('fs'),path=require('path');
// Resolve actual HTTP fixture dependencies with Node's package-local
// resolution (superagent has its own MIME version); no HTTP mocks.
const nativeRequire=process.getBuiltinModule('module').createRequire;
const express=nativeRequire(require.resolve('express/package.json'))('express');
const request=nativeRequire(require.resolve('supertest/package.json'))('supertest');
const db=require('../db'),scheduled=require('../security/scheduledMessageContentEncryption'),primary=require('../security/primaryMessageContentEncryption');
const composer=require('../controllers/messageComposerController'),{deliverDueScheduledMessages}=require('../services/scheduledMessageDelivery');
const sockets=require('../services/socketService'),{enqueueMessageNotifications}=require('../services/messageNotificationService');
const masking=require('../services/contactMaskingService');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const sender=uuid(1),recipient=uuid(2),other=uuid(3),conv=uuid(10);
const future=()=>new Date(Date.now()+3600000).toISOString();
function app(){
 const a=express();a.use(express.json());a.use((req,res,next)=>{req.user={id:req.headers['x-fixture-user']||sender};next();});
 a.post('/threads/:conversationId/scheduled',composer.createScheduled);
 a.get('/threads/:conversationId/scheduled',composer.listScheduled);
 a.put('/threads/:conversationId/scheduled/:scheduledId',composer.updateScheduled);
 a.delete('/threads/:conversationId/scheduled/:scheduledId',composer.cancelScheduled);
 a.use((error,req,res,next)=>res.status(error.status||500).json({error:error.message,code:error.code}));return a;
}
beforeEach(()=>{
 jest.clearAllMocks();
 process.env.OXSTEED_KEK='9'.repeat(64);
 process.env.OXSTEED_DEK_KEYRING=JSON.stringify(require('../utils/encryptionKeyring').generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'scheduledroute'}));
});
test('strict authorized cancellation commits metadata even if body read unavailable, no plaintext fallback',async()=>{
 const cancelled={id:uuid(11),conversation_id:conv,sender_id:sender,client_message_id:uuid(12),status:'cancelled',updated_at:new Date().toISOString()};
 db.query.mockImplementation(async(sql,p)=>{
   if(sql.includes('SELECT c.customer_id'))return {rows:[{status:'active'}]};
   if(sql.includes('UPDATE scheduled_messages')){
     expect(sql).not.toMatch(/RETURNING\s+\*/);
     expect(sql).not.toContain('content_encrypted');
     expect(p).toEqual([cancelled.id,conv,sender]);
     return {rows:[cancelled]};
   }
   if(sql.includes('SELECT')&&sql.includes('scheduled_message_content_envelopes'))throw Error('synthetic corrupt body query');
   return {rows:[]};
 });
 db.connect.mockResolvedValue({query:(...a)=>db.query(...a),release:()=>{}});
 const r=await request(app()).delete('/threads/'+conv+'/scheduled/'+cancelled.id);
 expect(r.status).toBe(200);
 expect(r.body).toEqual({...cancelled,content:null,content_unavailable:true});
 expect(JSON.stringify(r.body)).not.toContain('content_encrypted');
 expect(db.query.mock.calls.some(([sql])=>sql.includes('ROLLBACK'))).toBe(false);
});

const mod=process.env.PGLITE_MODULE;
(mod?test:test.skip)('actual strict composer/worker PostgreSQL: own authenticated create/list/edit/cancel, exact copy/masking, corrupt/permission blocks and post-commit erased fanout suppression',async()=>{
 const {PGlite}=require(mod),pg=new PGlite();
 try{
  const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
  await pg.exec(`
   CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text,is_active bool DEFAULT true,deleted_at timestamptz,pseudonymized_at timestamptz);
   CREATE TABLE jobs(id uuid PRIMARY KEY);
   CREATE TABLE notifications(id bigserial PRIMARY KEY);
   CREATE TABLE support_email_outbox(id bigserial PRIMARY KEY,status text);
   CREATE TABLE conversation_mutes(user_id uuid,conversation_key text);
   CREATE TABLE msg_notify_conversation_prefs(user_id uuid,conversation_id uuid,level text,email_digest bool);
   CREATE TABLE businesses(id bigint PRIMARY KEY,user_id uuid,business_name text,is_active bool);
   CREATE TABLE business_members(id bigint PRIMARY KEY,business_id bigint,member_id uuid,role text,status text,access_valid_until timestamptz,expires_at timestamptz);
   CREATE TABLE team_roles(id bigint PRIMARY KEY,code text);CREATE TABLE team_permissions(id bigint PRIMARY KEY,code text);
   CREATE TABLE team_role_permissions(role_id bigint,permission_id bigint,allow bool);CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id bigint,effect text,expires_at timestamptz);
  `);
  for(const n of ['024_create_messaging_tables.sql','091_message_edit_delete.sql','298_message_attachments.sql','540_message_idempotency.sql',
   '20261207141000_msg_slice_b_thread_reading.sql','20261207142002_msg_slice_c_messages_metadata.sql',
   '20261207142001_msg_slice_c_scheduled_messages.sql','20261227034000_primary_message_content_envelopes.sql','20261227040000_message_edit_history_envelopes.sql',
   '20261227040400_scheduled_message_content_envelopes.sql','555_message_notification_outbox.sql','592_outbox_lease_fencing.sql','20261227041200_message_notification_outbox_envelopes.sql'])await pg.exec(file(n));
  await pg.exec('ALTER TABLE conversations ADD COLUMN business_id bigint,ADD COLUMN archived_at timestamptz;');
  await pg.exec(file('219_business_messaging.sql'));await pg.exec(file('233_business_conversation_legacy_link.sql'));
  await pg.exec(file('20261207145000_msg_trust_safety.sql'));
  await pg.exec(file('285_user_blocks_and_reports.sql'));
  await pg.exec(file('176_booking_requests.sql'));await pg.exec(file('537_chat_booking_requests.sql'));
  await pg.exec(file('20261119090600_pr804_trackd_booking_recipient_site_contact.sql'));
  await pg.exec(file('20261231171040_independent_msg_schedule_retry.sql'));
  await pg.exec(file('352_main_app_long_term_contract_fields.sql').match(/ALTER TABLE messages[\s\S]*?;/)[0]);
  for(const user of [sender,recipient,other])await pg.query("INSERT INTO users(id,first_name,last_name) VALUES($1,'Fixture','User')",[user]);
  await pg.query('INSERT INTO conversations(id,customer_id,helper_id) VALUES($1,$2,$3)',[conv,recipient,sender]);
  let committed=false,eraseBeforeFanout=false;
  db.query.mockImplementation(async(sql,p)=>{
    if(sql==='BEGIN')committed=false;
    if(eraseBeforeFanout&&sql.startsWith('SELECT id FROM users WHERE id=$1 AND is_active=TRUE')){
      eraseBeforeFanout=false;await pg.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[sender]);
    }
    const result=await pg.query(sql,p);
    if(sql==='COMMIT')committed=true;
    return result;
  });
  db.connect.mockResolvedValue({query:(...a)=>db.query(...a),release:()=>{}});
  sockets.broadcastToConversation.mockImplementation(()=>expect(committed).toBe(true));
  const actualEnqueue=jest.requireActual('../services/messageNotificationService').enqueueMessageNotifications;
  enqueueMessageNotifications.mockImplementation(async options=>{
    expect(committed).toBe(false);
    expect((await options.dbClient.query('SELECT 1 FROM messages WHERE id=$1',[options.messageId])).rows).toHaveLength(1);
    return actualEnqueue(options);
  });
  const a=app(),base='/threads/'+conv+'/scheduled';
  const create=async content=>{const r=await request(a).post(base).send({content,scheduled_for:future()});expect(r.status).toBe(201);return r.body;};
  const first=await create('A & B');
  expect(first.content).toBe('A &amp; B');expect(first.content_encrypted).toBeUndefined();
  expect((await request(a).get(base)).body[0].content).toBe('A &amp; B');
  expect((await request(a).get(base).set('x-fixture-user',recipient)).body).toEqual([]); // participant cannot see other's schedule
  expect((await request(a).get(base).set('x-fixture-user',other)).status).toBe(403);
  const edit=await request(a).put(base+'/'+first.id).send({scheduled_for:future()});
  expect(edit.status).toBe(200);expect(edit.body.content).toBe('A &amp; B');
  const cancelValid=await request(a).delete(base+'/'+first.id);
  expect(cancelValid.status).toBe(200);expect(cancelValid.body.content).toBe('A &amp; B');
  const badCancel=await create('corrupt cancellable');
  await pg.query('DELETE FROM scheduled_message_content_envelopes WHERE scheduled_message_id=$1',[badCancel.id]);
  expect((await request(a).get(base)).status).toBe(503);
  const cancelled=await request(a).delete(base+'/'+badCancel.id);
  expect(cancelled.status).toBe(200);expect(cancelled.body).toMatchObject({status:'cancelled',content:null,content_unavailable:true});
  expect((await pg.query('SELECT status FROM scheduled_messages WHERE id=$1',[badCancel.id])).rows[0].status).toBe('cancelled');

  const valid=await create('synthetic contact snapshot');
  const corrupt=await create('synthetic corrupt due');
  await pg.query("UPDATE scheduled_messages SET scheduled_for=NOW()-INTERVAL '1 minute' WHERE id IN($1,$2)",[valid.id,corrupt.id]);
  await pg.query("UPDATE scheduled_message_content_envelopes SET content_encrypted='tamper' WHERE scheduled_message_id=$1",[corrupt.id]);
  masking.evaluate.mockResolvedValue({mask:true});masking.hasContactDetails.mockReturnValue(true);masking.maskContactDetails.mockReturnValue('masked synthetic content');
  expect(await deliverDueScheduledMessages(db,{conversationId:conv})).toEqual({delivered:1,failed:1});
  const {rows:[message]}=await pg.query('SELECT * FROM messages WHERE client_message_id=$1',[valid.client_message_id]);
  expect(message.content).toBe('masked synthetic content');
  const projection=(await pg.query(`SELECT ${primary.fullProjection('m')} FROM messages m WHERE id=$1`,[message.id])).rows[0];
  expect(primary.present(projection,conv).content).toBe('masked synthetic content');
  expect((await pg.query('SELECT status,attempt_count,next_attempt_at>NOW() AS delayed FROM scheduled_messages WHERE id=$1',[corrupt.id])).rows[0]).toEqual({status:'pending',attempt_count:1,delayed:true});
  expect(await deliverDueScheduledMessages(db,{conversationId:conv})).toEqual({delivered:0,failed:0});
  expect(enqueueMessageNotifications).toHaveBeenCalledTimes(1);
  expect(enqueueMessageNotifications.mock.calls[0][0].body).toBe('masked synthetic content');
  expect(JSON.stringify(sockets.broadcastToConversation.mock.calls)).not.toContain('_body_');
  expect(JSON.stringify(sockets.broadcastToConversation.mock.calls)).not.toContain('_scheduled_body_');
  // Cancel the corrupt pending row without authenticating or exposing it.
  expect((await request(a).delete(base+'/'+corrupt.id)).body.status).toBe('cancelled');

  const unready=await create('primary not ready');
  await pg.query("UPDATE scheduled_messages SET scheduled_for=NOW()-INTERVAL '1 minute' WHERE id=$1",[unready.id]);
  primary.READ_PRIMARY_MESSAGES=false;
  try{expect(await deliverDueScheduledMessages(db,{conversationId:conv})).toEqual({delivered:0,failed:1});}
  finally{primary.READ_PRIMARY_MESSAGES=true;}
  expect((await pg.query('SELECT status FROM scheduled_messages WHERE id=$1',[unready.id])).rows[0].status).toBe('pending');
  expect(enqueueMessageNotifications).toHaveBeenCalledTimes(1);
  expect((await request(a).delete(base+'/'+unready.id)).status).toBe(200);

  // A departed recipient is excluded from the transactional staged
  // notification intent and direct post-commit fanout.
  const departed=await create('authorized sender but recipient left');
  await pg.query('INSERT INTO msg_conversation_leaves(conversation_id,user_id) VALUES($1,$2)',[conv,recipient]);
  await pg.query("UPDATE scheduled_messages SET scheduled_for=NOW()-INTERVAL '1 minute' WHERE id=$1",[departed.id]);
  const directBefore=sockets.broadcastToUser.mock.calls.length;
  expect(await deliverDueScheduledMessages(db,{conversationId:conv})).toEqual({delivered:1,failed:0});
  expect(enqueueMessageNotifications).toHaveBeenCalledTimes(2);
  expect([...enqueueMessageNotifications.mock.calls[1][0].recipientIds]).toEqual([]);
  expect(sockets.broadcastToUser).toHaveBeenCalledTimes(directBefore);
  await pg.query('DELETE FROM msg_conversation_leaves WHERE conversation_id=$1 AND user_id=$2',[conv,recipient]);

  // Known subject erasure completes after worker message commit and
  // before the post-commit sender check: no broadcast; the already
  // durable intent is redacted/suppressed by the actual subject trigger.
  const final=await create('sender before proof');
  await pg.query("UPDATE scheduled_messages SET scheduled_for=NOW()-INTERVAL '1 minute' WHERE id=$1",[final.id]);
  eraseBeforeFanout=true;
  expect(await deliverDueScheduledMessages(db,{conversationId:conv})).toEqual({delivered:1,failed:0});
  expect(enqueueMessageNotifications).toHaveBeenCalledTimes(3);
  expect(sockets.broadcastToConversation).toHaveBeenCalledTimes(2);
  const {rows:[intent]}=await pg.query(`SELECT o.status,o.payload FROM message_notification_outbox o JOIN messages m ON m.id=o.message_id WHERE m.client_message_id=$1`,[final.client_message_id]);
  expect(intent.status).toBe('sent');expect(intent.payload).not.toHaveProperty('body');expect(intent.payload).not.toHaveProperty('senderName');
  expect((await pg.query('SELECT status,content FROM scheduled_messages WHERE id=$1',[final.id])).rows[0]).toEqual({status:'sent',content:'[erased]'});
  expect((await pg.query('SELECT * FROM scheduled_message_content_envelopes')).rows).toEqual([]);
 }finally{await pg.close();}
},45000);
