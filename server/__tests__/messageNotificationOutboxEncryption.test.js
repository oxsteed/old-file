'use strict';
// Explicit synthetic-only owner algorithm fixture; the real gate stays OFF.
jest.mock('../security/messageOwnerMaintenanceGates',()=>Object.freeze({...jest.requireActual('../security/messageOwnerMaintenanceGates'),notificationOutboxOwnerMaintenanceEnabled:()=>true}));
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn(async()=>({success:true}))}));
jest.mock('../jobs/jobLockingService',()=>({withFencedJobLock:jest.fn()}));
const fs=require('fs'),path=require('path'),db=require('../db');
const ring=require('../utils/encryptionKeyring');
const encryption=jest.requireActual('../security/messageNotificationOutboxEncryption');
const kek='7'.repeat(64),old=ring.generateExplicitKeyring({newKekHex:kek,version:'outboxold'}),fresh=ring.generateExplicitKeyring({newKekHex:kek,version:'outboxnew'});
const mockEnv={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(old)};
const rotated={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(k=>({...k,status:'retired'})),...fresh])};
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const sender=uuid(1),recipient=uuid(2),other=uuid(3),conv=uuid(10),msg=uuid(20);
const row={id:'9223372036854775806',message_id:msg,conversation_id:conv,recipient_id:recipient,payload:{body:'Original العربية 🧪',senderName:'Actual fixture name',digestDelayed:true,conversationId:conv,messageId:msg}};
function sealed(value=row){return {...value,payload_encrypted:encryption.seal(value,mockEnv),encryption_version:2};}
test('hard OFF, exact per-key authenticated snapshot, paths/recipient/body scope, no plaintext fallback',async()=>{
 expect(encryption.STAGE_MESSAGE_NOTIFICATION_OUTBOX).toBe(false);
 expect(encryption.READ_MESSAGE_NOTIFICATION_OUTBOX).toBe(false);
 expect(encryption.MESSAGE_NOTIFICATION_OUTBOX_CUTOVER_APPROVED).toBe(false);
 await expect(encryption.ownerBatch({})).rejects.toThrow();
 const ciphertext=sealed();
 expect(ciphertext.payload_encrypted.body).toMatch(/^v2\.messaging-outboxold\./);
 expect(ciphertext.payload_encrypted.senderName).toMatch(/^v2\.messaging-outboxold\./);
 expect(encryption.decrypt(ciphertext,mockEnv)).toEqual({body:row.payload.body,senderName:row.payload.senderName});
 for(const change of [{id:9007199254740992},{id:'1'},{message_id:uuid(99)},{conversation_id:uuid(99)},{recipient_id:other},{encryption_version:1},
   {payload_encrypted:{body:ciphertext.payload_encrypted.senderName,senderName:ciphertext.payload_encrypted.body}},
   {payload_encrypted:{body:ciphertext.payload_encrypted.body+'=',senderName:ciphertext.payload_encrypted.senderName}},
   {payload_encrypted:{body:ciphertext.payload_encrypted.body}},
   {payload_encrypted:{...ciphertext.payload_encrypted,extra:'junk'}}]){
   expect(()=>encryption.decrypt({...ciphertext,...change},mockEnv)).toThrow();
 }
 expect(()=>encryption.decrypt(ciphertext,{OXSTEED_KEK:kek})).toThrow();
 expect(()=>encryption.decrypt(ciphertext,{...mockEnv,OXSTEED_KEK:'6'.repeat(64)})).toThrow();
 expect(encryption.decrypt(sealed({...row,payload:{body:null}}),mockEnv)).toEqual({body:null});
 expect(encryption.decrypt(sealed({...row,payload:{body:'',senderName:''}}),mockEnv)).toEqual({body:'',senderName:''});
 expect(()=>encryption.seal({...row,payload:{body:'x'.repeat(65537)}},mockEnv)).toThrow();
 const visible={conversationId:conv,messageId:msg,digestDelayed:true};
 expect(encryption.present(row,{payload:visible,payload_encrypted:ciphertext.payload_encrypted,encryption_version:2},true,mockEnv))
   .toEqual({...visible,body:row.payload.body,senderName:row.payload.senderName});
 expect(()=>encryption.present(row,{payload:row.payload,payload_encrypted:ciphertext.payload_encrypted,encryption_version:2},true,mockEnv)).toThrow();
 expect(()=>encryption.present(row,{payload:visible},true,mockEnv)).toThrow();
 expect(()=>encryption.present(row,{payload:'synthetic malformed sensitive text'},true,mockEnv)).toThrow('Message notification snapshot is unavailable');
 expect(encryption.payloadProjection(true)).toContain("outbox.payload-'body'-'senderName'");
});
jest.mock('../security/messageNotificationOutboxEncryption',()=>{
 const actual=jest.requireActual('../security/messageNotificationOutboxEncryption');
 return {...actual,insertIntent:(client,values)=>actual.insertIntent(client,values,{stage:true,env:mockEnv}),
  payloadProjection:()=>actual.payloadProjection(true),present:(row,current)=>actual.present(row,current,true,mockEnv)};
});
const {enqueueMessageNotification}=require('../services/messageNotificationService');
const {processMessageNotificationOutbox,retryFailedMessageNotifications}=require('../jobs/messageNotificationOutbox');
const {sendNotification}=require('../services/notificationService');
const modulePath=process.env.PGLITE_MODULE;
(modulePath?test:test.skip)('actual PG atomic dual-write, exact replay, strict leased worker/digest, owner proof/rotation/erasure and rollback safety',async()=>{
 const {PGlite}=require(modulePath),pg=new PGlite();
 try{
  await pg.exec(`
   CREATE TABLE users(id uuid PRIMARY KEY,first_name text,deleted_at timestamptz,pseudonymized_at timestamptz);
   CREATE TABLE businesses(id bigint PRIMARY KEY,user_id uuid,is_active bool);
   CREATE TABLE conversations(id uuid PRIMARY KEY,customer_id uuid,helper_id uuid,business_id bigint);
   CREATE TABLE messages(id uuid PRIMARY KEY,conversation_id uuid,sender_id uuid,content text,deleted_at timestamptz,is_read bool DEFAULT false);
   CREATE TABLE booking_requests(conversation_id uuid,site_contact_user_id uuid);
   CREATE TABLE conversation_mutes(user_id uuid,conversation_key text);
   CREATE TABLE notifications(id bigserial PRIMARY KEY);
   CREATE TABLE support_email_outbox(id bigserial PRIMARY KEY,status text);
   CREATE TABLE business_members(id bigint PRIMARY KEY,business_id bigint,member_id uuid,role text,status text,access_valid_until timestamptz,expires_at timestamptz);
   CREATE TABLE team_roles(id bigint PRIMARY KEY,code text);CREATE TABLE team_permissions(id bigint PRIMARY KEY,code text);
   CREATE TABLE team_role_permissions(role_id bigint,permission_id bigint,allow bool);
   CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id bigint,effect text,expires_at timestamptz);
   CREATE TABLE msg_notify_conversation_prefs(user_id uuid,conversation_id uuid,level text,email_digest bool);
   CREATE TABLE msg_notify_dnd_schedule(user_id uuid,enabled bool,start_time time,end_time time,timezone text,auto_reply_enabled bool,auto_reply_text text);
  `);
  const file=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
  await pg.exec(file('555_message_notification_outbox.sql'));await pg.exec(file('592_outbox_lease_fencing.sql'));
  for(const user of [sender,recipient,other])await pg.query("INSERT INTO users(id,first_name) VALUES($1,'Fixture')",[user]);
  await pg.query('INSERT INTO conversations VALUES($1,$2,$3,null)',[conv,sender,recipient]);
  const newMessage=id=>pg.query("INSERT INTO messages VALUES($1,$2,$3,'live original',null,false)",[id,conv,sender]);
  for(let i=20;i<=26;i++) await newMessage(uuid(i));
  const historical=uuid(26);
  // Before trigger exists, retain old proven erased recipient snapshot.
  const erased=uuid(90),erasedConv=uuid(91),erasedMsg=uuid(92);
  await pg.query("INSERT INTO users(id,first_name,pseudonymized_at,deleted_at) VALUES($1,'Fixture',NOW(),NOW())",[erased]);
  await pg.query('INSERT INTO conversations VALUES($1,$2,$3,null)',[erasedConv,sender,erased]);
  await pg.query("INSERT INTO messages VALUES($1,$2,$3,'prior',null,false)",[erasedMsg,erasedConv,sender]);
  const {rows:[oldErased]}=await pg.query("INSERT INTO message_notification_outbox(message_id,conversation_id,recipient_id,payload) VALUES($1,$2,$3,'{\"body\":\"erased old\",\"senderName\":\"erased name\"}') RETURNING id",[erasedMsg,erasedConv,erased]);
  const migration=file('20261227041200_message_notification_outbox_envelopes.sql');await pg.exec(migration);await pg.exec(migration);
  const queries=[];
  db.query.mockImplementation(async(sql,p)=>{queries.push(sql);const r=await pg.query(sql,p);return {...r,rowCount:r.affectedRows??r.rows.length};});
  const enqueue=(messageId,recipientId=recipient,body='original fixture @all')=>enqueueMessageNotification({messageId,conversationId:conv,recipientId,senderName:'Original fixture',body});
  await enqueue(msg);await enqueue(msg,recipient,'duplicate must not replace original');await enqueue(msg,other,'unauthorized');
  const snapshot=async id=>(await pg.query(`SELECT o.*,e.payload_encrypted,e.encryption_version FROM message_notification_outbox o LEFT JOIN message_notification_outbox_envelopes e ON e.outbox_id=o.id WHERE message_id=$1`,[id])).rows[0];
  const first=await snapshot(msg);
  expect(first.payload.body).toBe('original fixture @all');
  expect(encryption.decrypt(first,mockEnv)).toEqual({body:'original fixture @all',senderName:'Original fixture'});
  expect((await pg.query('SELECT count(*)::int AS n FROM message_notification_outbox_envelopes')).rows[0].n).toBe(1);
  // Actual DB write failure rolls back original and sidecar atomically.
  await pg.exec("ALTER TABLE message_notification_outbox_envelopes ADD CONSTRAINT fixture_failure CHECK(false) NOT VALID");
  await expect(enqueue(uuid(21))).rejects.toThrow();
  expect(await snapshot(uuid(21))).toBeUndefined();
  await pg.exec('ALTER TABLE message_notification_outbox_envelopes DROP CONSTRAINT fixture_failure');
  // Strict worker must use original queued body after primary edit.
  await pg.query("UPDATE messages SET content='edited primary' WHERE id=$1",[msg]);
  await enqueue(uuid(22));await pg.query("UPDATE message_notification_outbox_envelopes SET payload_encrypted='{}' WHERE outbox_id=$1",[(await snapshot(uuid(22))).id]);
  await enqueue(uuid(23));await pg.query('UPDATE messages SET is_read=true WHERE id=$1',[uuid(23)]);
  // Enqueue historically delayed digest with exact snapshot. Mutation
  // trigger invalidates, owner backfill verifies actual snapshot.
  await pg.query("UPDATE message_notification_outbox SET payload=jsonb_set(payload,'{digestDelayed}','true') WHERE message_id=$1",[uuid(23)]);
  const owner=(mode,environment=mockEnv,afterId=null)=>encryption.ownerRun({db:{query:(...a)=>pg.query(...a)},transaction:(_d,fn)=>pg.transaction(fn),afterId,limit:100,mode,env:environment});
  const checked=await owner('backfill');expect(checked.staged).toBe(1);expect(checked.erasedBlocked).toBe(1);
  sendNotification.mockClear();
  const result=await processMessageNotificationOutbox();
  expect(result).toMatchObject({claimed:4,sent:1,suppressed:2,retried:1});
  expect(sendNotification).toHaveBeenCalledTimes(1);
  expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({userId:recipient,title:'New message from Original fixture',body:'original fixture @all',idempotencyKey:`message:${msg}:${recipient}`}));
  expect(queries.find(sql=>sql.includes("outbox.payload-'body'"))).toBeTruthy();
  // Existing admin retry only touches failed rows; corrupt stays blocked.
  const corrupt=await snapshot(uuid(22));
  await pg.query("UPDATE message_notification_outbox SET status='failed' WHERE id=$1",[corrupt.id]);
  expect(await retryFailedMessageNotifications([String(corrupt.id)])).toEqual([corrupt.id]);
  sendNotification.mockClear();expect(await processMessageNotificationOutbox()).toMatchObject({claimed:1,retried:1,sent:0});expect(sendNotification).not.toHaveBeenCalled();
  // Historical exact erased proof is explicit, never read body.
  const redacted=await owner('redact-erased');expect(redacted.redacted).toBe(1);
  expect((await snapshot(erasedMsg)).payload).toEqual({});
  // Legitimately retained legacy body with null/absent keys.
  await pg.query("INSERT INTO message_notification_outbox(message_id,conversation_id,recipient_id,payload,status) VALUES($1,$2,$3,'{\"body\":null,\"digestDelayed\":false}','failed')",[historical,conv,recipient]);
  expect((await owner('backfill')).staged).toBe(1);
  const legacy=await snapshot(historical);expect(encryption.decrypt(legacy,mockEnv)).toEqual({body:null});
  const verify=await owner('verify',rotated);expect(verify.activeKeyMismatch).toBe(3);expect(verify.failed).toBe(1);expect(verify.erasedRedacted).toBe(1);
  const rotation=await owner('rotate',rotated);expect(rotation.rotated).toBe(3);expect(rotation.failed).toBe(1);
  expect(encryption.decrypt(await snapshot(msg),rotated)).toEqual({body:'original fixture @all',senderName:'Original fixture'});
  // Exact proof trigger cancels active pending and revokes live lease.
  await enqueue(uuid(24));await pg.query("UPDATE message_notification_outbox SET status='sending',lease_token='synthetic-lease',locked_at=NOW() WHERE message_id=$1",[uuid(24)]);
  await pg.query("UPDATE users SET deleted_at=NOW() WHERE id=$1",[recipient]); // not approved erasure
  expect((await snapshot(uuid(24))).payload.body).toBe('original fixture @all');
  await pg.query("UPDATE users SET pseudonymized_at=NOW() WHERE id=$1",[recipient]);
  const erasedSnapshot=await snapshot(uuid(24));expect(erasedSnapshot.status).toBe('sent');expect(erasedSnapshot.lease_token).toBeNull();expect(erasedSnapshot.payload.body).toBeUndefined();expect(erasedSnapshot.payload.senderName).toBeUndefined();expect(erasedSnapshot.payload_encrypted).toBeNull();
  expect((await snapshot(historical)).status).toBe('failed');expect((await snapshot(msg)).status).toBe('sent');
  expect((await owner('verify',rotated)).erasedRedacted).toBe(6);
  await pg.query('DELETE FROM message_notification_outbox WHERE message_id=$1',[msg]);
  expect((await pg.query('SELECT 1 FROM message_notification_outbox_envelopes WHERE outbox_id=$1',[first.id])).rows).toHaveLength(0);
 }finally{await pg.close();}
},60000);
