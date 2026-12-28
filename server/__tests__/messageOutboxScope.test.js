'use strict';
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn(async()=>({success:true}))}));
jest.mock('../jobs/jobLockingService',()=>({withFencedJobLock:jest.fn()}));
const fs=require('fs'),path=require('path'),db=require('../db');
const {enqueueMessageNotification}=require('../services/messageNotificationService');
const {processMessageNotificationOutbox}=require('../jobs/messageNotificationOutbox');
const {sendNotification}=require('../services/notificationService');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [customer,owner,assigned,allowed,denied,outsider,site,admin]=Array.from({length:8},(_,i)=>uuid(i+1));
const biz=uuid(20),direct=uuid(21),msg=uuid(30),directMsg=uuid(31);
const modulePath=process.env.PGLITE_MODULE;
(modulePath?test:test.skip)('actual PG queue only current exact recipients; delayed lease/retry cannot deliver revoked, deleted or muted snapshot',async()=>{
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
   INSERT INTO team_roles VALUES(1,'assigned'),(2,'all'),(3,'denied');
   INSERT INTO team_permissions VALUES(1,'business.view'),(2,'messages.view_assigned'),(3,'messages.view_all');
   INSERT INTO team_role_permissions VALUES(1,1,true),(1,2,true),(2,1,true),(2,3,true),(3,1,true);
  `);
  const migration=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
  await pg.exec(migration('555_message_notification_outbox.sql'));
  await pg.exec(migration('592_outbox_lease_fencing.sql'));
  for(const id of [customer,owner,assigned,allowed,denied,outsider,site,admin])await pg.query("INSERT INTO users(id,first_name) VALUES($1,'Fixture')",[id]);
  await pg.query('INSERT INTO businesses VALUES(1,$1,true)',[owner]);
  await pg.query("INSERT INTO business_members VALUES(1,1,$1,'assigned','active',null,null),(2,1,$2,'all','active',null,null),(3,1,$3,'denied','active',null,null)",[assigned,allowed,denied]);
  await pg.query('INSERT INTO conversations VALUES($1,$2,$3,1),($4,$2,$5,null)',[biz,customer,assigned,direct,admin]);
  await pg.query("INSERT INTO messages VALUES($1,$2,$3,'current original',null,false),($4,$5,$3,'direct',null,false)",[msg,biz,customer,directMsg,direct]);
  await pg.query('INSERT INTO booking_requests VALUES($1,$2)',[biz,site]);
  db.query.mockImplementation(async(sql,p)=>{const result=await pg.query(sql,p);return {...result,rowCount:result.affectedRows??result.rows.length};});sendNotification.mockClear();
  const enqueue=(recipientId,conversationId=biz,messageId=msg,body='original queued snapshot')=>enqueueMessageNotification({messageId,conversationId,recipientId,senderName:'Original name',body});
  for(const id of [assigned,allowed,denied,outsider,customer,site,owner]) await enqueue(id);
  await enqueue(admin,direct,directMsg,'support direct');
  await enqueue(admin,direct,msg,'wrong message scope');
  const queued=await pg.query('SELECT recipient_id FROM message_notification_outbox ORDER BY recipient_id');
  expect(queued.rows.map(r=>r.recipient_id)).toEqual([owner,assigned,allowed,site,admin]);
  // Revoke allowed member between enqueue and dispatch, mute assigned,
  // change live message content (the snapshot must still be used).
  await pg.query("UPDATE business_members SET status='inactive' WHERE member_id=$1",[allowed]);
  await pg.query('INSERT INTO conversation_mutes VALUES($1,$2)',[assigned,biz]);
  await pg.query("UPDATE messages SET content='edited live value' WHERE id=$1",[msg]);
  const result=await processMessageNotificationOutbox();
  expect(result).toMatchObject({claimed:5,sent:3,suppressed:2});
  expect(sendNotification.mock.calls.map(([arg])=>[arg.userId,arg.body]).sort()).toEqual([[owner,'original queued snapshot'],[site,'original queued snapshot'],[admin,'support direct']].sort());
  sendNotification.mockClear();
  // A stale lease changed during gate lookup cannot send.
  const staleMsg=uuid(32),deletedMsg=uuid(33),invalidMsg=uuid(34),erasedMsg=uuid(35),digestMsg=uuid(36);
  for(const id of [staleMsg,deletedMsg,invalidMsg,erasedMsg,digestMsg])await pg.query("INSERT INTO messages VALUES($1,$2,$3,'live now',null,false)",[id,direct,customer]);
  for(const id of [staleMsg,deletedMsg,invalidMsg,erasedMsg,digestMsg])await enqueue(admin,direct,id,'exact snapshot');
  await pg.query('UPDATE messages SET deleted_at=NOW() WHERE id=$1',[deletedMsg]);
  await pg.query("UPDATE message_notification_outbox SET payload=jsonb_set(payload,'{messageId}',to_jsonb($2::text)) WHERE message_id=$1",[invalidMsg,msg]);
  await pg.query("UPDATE message_notification_outbox SET payload=jsonb_set(payload,'{digestDelayed}','true') WHERE message_id=$1",[digestMsg]);
  await pg.query('UPDATE messages SET is_read=true WHERE id=$1',[digestMsg]);
  // Exact erased sender on a distinct direct message, while customer
  // remains eligible for other synthetic messages.
  await pg.query('UPDATE messages SET sender_id=$2 WHERE id=$1',[erasedMsg,outsider]);
  await pg.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[outsider]);
  // Inject replacement between authorized snapshot lookup and final
  // dispatch guard (actual SQL; not a native two-connection race).
  let replaced=false;
  db.query.mockImplementation(async(sql,p)=>{
   if(!replaced && sql.includes('SELECT outbox.id') && p[1]===staleMsg){
    replaced=true;
    await pg.query("UPDATE message_notification_outbox SET lease_token='replacement' WHERE message_id=$1",[staleMsg]);
   }
   const result=await pg.query(sql,p);return {...result,rowCount:result.affectedRows??result.rows.length};
  });
  expect(await processMessageNotificationOutbox()).toMatchObject({claimed:5,sent:0,suppressed:3,retried:1});
  expect(sendNotification).not.toHaveBeenCalled();
  expect((await pg.query('SELECT status,lease_token FROM message_notification_outbox WHERE message_id=$1',[staleMsg])).rows[0]).toEqual({status:'sending',lease_token:'replacement'});
 }finally{await pg.close();}
},30000);
