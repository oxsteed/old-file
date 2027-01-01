'use strict';
// Explicit synthetic-only owner algorithm fixture; the real gate stays OFF.
jest.mock('../security/messageOwnerMaintenanceGates',()=>Object.freeze({...jest.requireActual('../security/messageOwnerMaintenanceGates'),newMessageNotificationOwnerMaintenanceEnabled:()=>true}));
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../utils/email',()=>({sendEmail:jest.fn(),sendEmailBatch:jest.fn()}));
jest.mock('../services/socketService',()=>({broadcastToUser:jest.fn()}));
jest.mock('../services/webPushService',()=>({isConfigured:jest.fn(()=>false),sendToUser:jest.fn()}));
jest.mock('../services/mobilePushService',()=>({isConfigured:jest.fn(()=>false),sendToUser:jest.fn()}));
jest.mock('../controllers/emailPreferencesController',()=>({generateUnsubscribeToken:jest.fn(async()=>null)}));
const fs=require('fs'),path=require('path'),db=require('../db'),ring=require('../utils/encryptionKeyring');
const encryption=jest.requireActual('../security/newMessageNotificationEncryption');
const digest=jest.requireActual('../security/emailDigestSnapshotEncryption');
const kek='3'.repeat(64),old=ring.generateExplicitKeyring({newKekHex:kek,version:'noticeold'}),fresh=ring.generateExplicitKeyring({newKekHex:kek,version:'noticenew'});
const mockEnv={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(old)},rotated={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(k=>({...k,status:'retired'})),...fresh])};
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=uuid(1),other=uuid(2),sender=uuid(3),erased=uuid(4),admin=uuid(5),conv=uuid(10),msg=uuid(20);
const row={id:'9223372036854775806',user_id:owner,type:'new_message',delivery_key:'synthetic-context',title:'Original عنوان',body:'Exact synthetic body'};
function sealed(value=row){return {...value,...encryption.seal(value,mockEnv),encryption_version:2};}
test('source hard OFF, exact authenticated per-column title/body and nullable key AAD, no fallback',async()=>{
 expect(encryption.STAGE_NEW_MESSAGE_NOTIFICATIONS).toBe(false);expect(encryption.READ_NEW_MESSAGE_NOTIFICATIONS).toBe(false);expect(encryption.NEW_MESSAGE_NOTIFICATION_CUTOVER_APPROVED).toBe(false);
 await expect(encryption.ownerBatch({})).rejects.toThrow();
 const shadow=sealed();expect(shadow.title_encrypted).toMatch(/^v2\.messaging-noticeold\./);
 expect(encryption.decrypt(shadow,mockEnv)).toEqual({title:row.title,body:row.body});
 for(const change of [{id:'1'},{id:9007199254740992},{user_id:other},{type:'other'},{delivery_key:null},{encryption_version:1},{title_encrypted:shadow.body_encrypted,body_encrypted:shadow.title_encrypted},{body_encrypted:shadow.body_encrypted+'='}])
  expect(()=>encryption.decrypt({...shadow,...change},mockEnv)).toThrow();
 expect(()=>encryption.decrypt(shadow,{OXSTEED_KEK:kek})).toThrow();
 expect(encryption.decrypt(sealed({...row,delivery_key:null,title:'',body:''}),mockEnv)).toEqual({title:'',body:''});
 const projected={id:row.id,type:row.type,title:null,body:null,_notification_id:row.id,_notification_type:row.type,_notification_owner_id:row.user_id,_notification_delivery_key:row.delivery_key,
  _notification_title_encrypted:shadow.title_encrypted,_notification_body_encrypted:shadow.body_encrypted,_notification_version:2,_notification_erased:false};
 expect(encryption.present(projected,owner,true,mockEnv)).toEqual({id:row.id,type:row.type,title:row.title,body:row.body});
 expect(()=>encryption.present(projected,other,true,mockEnv)).toThrow();
 expect(()=>encryption.present({...projected,title:'plaintext'},owner,true,mockEnv)).toThrow();
 expect(()=>encryption.present({...projected,_notification_title_encrypted:null},owner,true,mockEnv)).toThrow();
 expect(()=>encryption.present({...projected,_notification_erased:true},owner,true,mockEnv)).toThrow(); // proof cannot coexist with retained ciphertext
 const redacted={...projected,_notification_erased:true,_notification_title_encrypted:null,_notification_body_encrypted:null,_notification_version:null};
 expect(encryption.present(redacted,owner,true,mockEnv)).toEqual({id:row.id,type:row.type,title:'[erased]',body:'[erased]'});
});
test('actual direct notification insert inventory remains fixed, central new_message writer uses staged helper',()=>{
 const root=path.join(__dirname,'..'),actual=[];
 function walk(dir){
   for(const x of fs.readdirSync(path.join(root,dir),{withFileTypes:true})){
     const f=path.join(dir,x.name);
     if(x.isDirectory())walk(f);
     else if(x.name.endsWith('.js')&&/INSERT\s+INTO\s+notifications\b/i.test(fs.readFileSync(path.join(root,f),'utf8')))actual.push(f);
   }
 }
 for(const folder of ['controllers','services','jobs','security','models','routes'])walk(folder);
 expect(actual.sort()).toEqual([
  'controllers/businessMembersController.js','controllers/restaurantAppFlowController.js',
  'security/careerJobAlertNotificationPrivate.js','security/newMessageNotificationEncryption.js','services/careers/marketplace/delivery.js',
  'services/creditCompliance/notices.js',
  'services/mediaCreatorNotificationService.js','services/runnerBond.js'
 ].sort());
 expect(fs.readFileSync(path.join(root,'services/notificationService.js'),'utf8')).toContain('notificationEncryption.insertNotification(db,');
 expect(fs.readFileSync(path.join(root,'services/careers/notify.js'),'utf8')).toContain('insertCareerNotification');
});
jest.mock('../security/newMessageNotificationEncryption',()=>{
 const actual=jest.requireActual('../security/newMessageNotificationEncryption');
 return {...actual,STAGE_NEW_MESSAGE_NOTIFICATIONS:true,READ_NEW_MESSAGE_NOTIFICATIONS:true,
   insertNotification:(client,values)=>actual.insertNotification(client,values,{stage:true,env:mockEnv}),
   contentProjection:(a='')=>actual.contentProjection(a,true),
   present:(row,userId)=>actual.present(row,userId,true,mockEnv),
   presentLinkedDigest:(visible,raw,userId)=>actual.presentLinkedDigest(visible,raw,userId,true,mockEnv)};
});
jest.mock('../security/emailDigestSnapshotEncryption',()=>{
 const actual=jest.requireActual('../security/emailDigestSnapshotEncryption');
 return {...actual,READ_EMAIL_DIGEST_SNAPSHOTS:true,STAGE_EMAIL_DIGEST_SNAPSHOTS:true,
  insertSnapshot:(client,values)=>actual.insertSnapshot(client,values,{stage:true,env:mockEnv}),
  contentProjection:()=>actual.contentProjection(true),present:(row,userId)=>actual.present(row,userId,true,mockEnv)};
});
const {sendNotification}=require('../services/notificationService');
const {sendEmail,sendEmailBatch}=require('../utils/email'),{broadcastToUser}=require('../services/socketService');
const notificationCtrl=require('../controllers/notificationController'),mainCtrl=require('../controllers/mainAppController');
const {processSingleUserDigest}=require('../jobs/emailDigestBatch');
const express=require('express'),request=require('supertest');
const modulePath=process.env.PGLITE_MODULE;
function app(){
 const a=express();a.use(express.json());a.use((req,res,next)=>{req.user={id:req.headers['x-user'],role:req.headers['x-role']||'customer'};next();});
 a.get('/notifications',notificationCtrl.getNotifications);a.get('/notifications/:id',notificationCtrl.getNotification);
 a.get('/activity',mainCtrl.getActivityFeed);a.use((err,req,res,next)=>res.status(err.status||500).json({error:err.message,code:err.code}));return a;
}
(modulePath?test:test.skip)('actual PG strict new-message writer/replay, own role/list/detail and exact partial search, linked digest, owner rotation and proven sender/recipient erasure',async()=>{
 const {PGlite}=require(modulePath),pg=new PGlite();
 try{
  await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,email text,first_name text,is_banned bool DEFAULT false,preferred_language text,deleted_at timestamptz,pseudonymized_at timestamptz);
   CREATE TABLE notification_preferences(user_id uuid PRIMARY KEY,email_frequency text,unsubscribe_all bool,email_notifications bool);
   CREATE TABLE notification_type_opt_outs(user_id uuid,notification_type text,channel text);
   CREATE TABLE messages(id uuid PRIMARY KEY,conversation_id uuid,sender_id uuid,deleted_at timestamptz);
   CREATE TABLE notifications(id bigserial PRIMARY KEY,user_id uuid,type text,title text,body text,data jsonb,action_url text,delivery_key text,is_promotional bool DEFAULT false,is_push_sent bool DEFAULT false,is_email_sent bool DEFAULT false,is_read bool DEFAULT false,created_at timestamptz DEFAULT NOW(),read_at timestamptz);
   CREATE UNIQUE INDEX uq_delivery ON notifications(delivery_key) WHERE delivery_key IS NOT NULL;`);
  const migration=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
  const original=migration('135_email_frequency_preferences.sql');await pg.exec(original.slice(original.indexOf('CREATE TABLE IF NOT EXISTS email_digest_queue')));
  await pg.exec(migration('899_email_digest_payloads.sql'));await pg.exec(migration('20261114100000_email_digest_queue_dead_letter.sql'));await pg.exec(migration('20261227041600_email_digest_snapshot_envelopes.sql'));
  for(const user of [owner,other,sender,erased,admin]){
    await pg.query("INSERT INTO users(id,email,first_name,preferred_language) VALUES($1,'fixture@example.test','Fixture','en')",[user]);
    await pg.query("INSERT INTO notification_preferences VALUES($1,'daily',false,true)",[user]);
  }
  await pg.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[erased]);
  await pg.query('INSERT INTO messages VALUES($1,$2,$3,NULL)',[msg,conv,sender]);
  const legacy=async (user,key,title,body,type='new_message')=>(await pg.query('INSERT INTO notifications(user_id,type,title,body,data,delivery_key) VALUES($1,$2,$3,$4,$5::jsonb,$6) RETURNING id',[user,type,title,body,'{}',key])).rows[0].id;
  const erasedId=await legacy(erased,'erased-old','Old retained','Old erased body');
  const historical=await legacy(owner,null,'Historical exact title','Historical body');
  await legacy(other,'message:missing','Unknown source','Unknown source body');
  const standaloneOther=await legacy(owner,'ordinary','Normal searchable','Normal body','bid_received');
  const migrationSql=migration('20261227042600_new_message_notification_envelopes.sql');await pg.exec(migrationSql);await pg.exec(migrationSql);
  const queries=[];db.query.mockImplementation(async(sql,p)=>{queries.push(sql);const result=await pg.query(sql,p);return {...result,rowCount:result.affectedRows??result.rows.length};});
  const notify=(userId,key,options={})=>sendNotification({userId,type:'new_message',title:'Fixture title',body:'Searchable private snapshot',idempotencyKey:key,inAppChannel:true,emailChannel:false,pushChannel:false,...options});
  const snapshot=async id=>(await pg.query(`SELECT n.*,e.title_encrypted,e.body_encrypted,e.encryption_version FROM notifications n LEFT JOIN new_message_notification_envelopes e ON e.notification_id=n.id WHERE n.id=$1`,[id])).rows[0];
  const key=`message:${msg}:${owner}`;
  const first=await notify(owner,key,{data:{messageId:msg,conversationId:conv},action_url:'/admin/messages'});
  expect(first.success).toBe(true);
  const saved=await snapshot(first.notificationId);expect(encryption.decrypt(saved,mockEnv)).toEqual({title:saved.title,body:saved.body});expect(saved.body).toContain('Searchable private snapshot');
  expect(await notify(owner,key,{data:{messageId:msg,conversationId:conv},body:'Never replace original'})).toMatchObject({success:true,notificationId:first.notificationId});
  expect(await notify(other,key,{data:{messageId:msg,conversationId:conv}})).toMatchObject({success:false});
  const adminNote=await notify(admin,'admin-own',{action_url:'/admin/messages'});expect(adminNote.success).toBe(true);
  await pg.exec('ALTER TABLE new_message_notification_envelopes ADD CONSTRAINT fixture_failure CHECK(false) NOT VALID');
  expect(await notify(owner,'atomic-failed')).toMatchObject({success:false});
  expect((await pg.query("SELECT id FROM notifications WHERE delivery_key='atomic-failed'")).rows).toEqual([]);
  await pg.exec('ALTER TABLE new_message_notification_envelopes DROP CONSTRAINT fixture_failure');
  expect(sendEmail).not.toHaveBeenCalled();expect(sendEmailBatch).not.toHaveBeenCalled();expect(broadcastToUser).toHaveBeenCalledTimes(2);
  const ownerBatch=(mode,environment=mockEnv)=>encryption.ownerRun({db:{query:(...a)=>pg.query(...a)},transaction:(_d,fn)=>pg.transaction(fn),mode,limit:100,env:environment});
  const backfill=await ownerBatch('backfill');expect(backfill.staged).toBe(1);expect(backfill.erasedBlocked).toBe(1);expect(backfill.ambiguousErasure).toBe(1);
  expect(encryption.decrypt(await snapshot(historical),mockEnv)).toEqual({title:'Historical exact title',body:'Historical body'});

  const a=app(),get=(url,user=owner,role='customer')=>request(a).get(url).set('x-user',user).set('x-role',role);
  const list=await get('/notifications');expect(list.status).toBe(200);expect(list.body.total_count).toBe(3);
  const rendered=list.body.notifications.find(n=>String(n.id)===String(first.notificationId));expect(rendered.body).toBe(saved.body);expect(rendered.action_url).toBeNull();
  expect(JSON.stringify(list.body)).not.toContain('_notification_');expect(JSON.stringify(list.body)).not.toContain('title_encrypted');
  expect((await get('/notifications/'+first.notificationId,other)).status).toBe(404);
  const ownAdmin=await get('/notifications/'+adminNote.notificationId,admin,'admin');expect(ownAdmin.status).toBe(200);expect(ownAdmin.body.notification.action_url).toBe('/admin/messages');
  expect((await get('/notifications?scope=media')).body.total_count).toBe(0);
  const feed=await get('/activity?paged=1&filter=notifications&limit=10');expect(feed.status).toBe(200);expect(feed.body.events.some(e=>e.subtitle===saved.body)).toBe(true);
  const search=await get('/activity?paged=1&filter=notifications&q=searchable&limit=10');
  expect(search.status).toBe(200);expect(search.body.contract.sources).toEqual([{key:'notifications',status:'degraded',errorCode:encryption.SEARCH_LIMITATION,count:1}]);
  expect(search.body.events.map(e=>e.sourceId)).toEqual([String(standaloneOther)]);expect(search.body.hasMore).toBe(false);
  await pg.query("INSERT INTO email_digest_queue(user_id,notification_id,digest_type) VALUES($1,$2,'daily'),($1,$3,'daily')",[owner,first.notificationId,adminNote.notificationId]);
  await digest.insertSnapshot(db,[owner,'daily','new_message','Standalone title','Standalone authenticated body','standalone'],{stage:true,env:mockEnv});
  const prepared=await processSingleUserDigest(owner,'daily',{prepareOnly:true});
  expect(prepared.queueIds).toHaveLength(2);expect(prepared.message.text).toContain(saved.body);expect(prepared.message.text).toContain('Standalone authenticated body');
  await pg.query("UPDATE new_message_notification_envelopes SET body_encrypted='tamper' WHERE notification_id=$1",[first.notificationId]);
  const bad=await get('/notifications');expect(bad.status).toBe(503);expect(JSON.stringify(bad.body)).not.toContain(saved.body);
  expect(await processSingleUserDigest(owner,'daily',{prepareOnly:true})).toBe(false);
  // Authentic rotation only, corrupt row blocked; actual exact sender
  // proof wipes both old stored fields and derived shadow independently.
  expect((await ownerBatch('verify',rotated)).activeKeyMismatch).toBe(2);
  expect((await ownerBatch('rotate',rotated)).rotated).toBe(2);
  expect((await ownerBatch('redact-erased')).redacted).toBe(1);
  expect((await snapshot(erasedId)).title).toBe('[erased]');
  await pg.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[sender]);
  const redacted=await snapshot(first.notificationId);expect(redacted.body).toBe('[erased]');expect(redacted.body_encrypted).toBeNull();
  // Read intentional proven redaction, without attempting old ciphertext.
  // Rotate fixture back for the unrelated history to be readable.
  const detail=await get('/notifications/'+first.notificationId);expect(detail.status).toBe(200);expect(detail.body.notification.body).toBe('[erased]');
  expect(await notify(owner,key,{data:{messageId:msg,conversationId:conv}})).toMatchObject({success:false});
  await pg.query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[owner]);expect((await snapshot(historical)).title).toBe('Historical exact title');
  await pg.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[owner]);expect((await snapshot(historical)).title).toBe('[erased]');
  expect((await snapshot(standaloneOther)).title).toBe('Normal searchable');
  expect((await ownerBatch('verify',rotated)).erasedRedacted).toBe(3);
  await pg.query('DELETE FROM notifications WHERE id=$1',[adminNote.notificationId]);
  expect((await pg.query('SELECT 1 FROM new_message_notification_envelopes WHERE notification_id=$1',[adminNote.notificationId])).rows).toHaveLength(0);
  expect(sendEmail).not.toHaveBeenCalled();expect(sendEmailBatch).not.toHaveBeenCalled();
 }finally{await pg.close();}
},60000);
