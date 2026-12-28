'use strict';
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../utils/email',()=>({sendEmail:jest.fn(async()=>({success:true})),sendEmailBatch:jest.fn()}));
jest.mock('../controllers/emailPreferencesController',()=>({generateUnsubscribeToken:jest.fn(async()=>null)}));
jest.mock('../services/socketService',()=>({broadcastToUser:jest.fn()}));
jest.mock('../services/webPushService',()=>({isConfigured:jest.fn(()=>false),sendToUser:jest.fn()}));
jest.mock('../services/mobilePushService',()=>({isConfigured:jest.fn(()=>false),sendToUser:jest.fn()}));
const fs=require('fs'),path=require('path'),db=require('../db'),ring=require('../utils/encryptionKeyring');
const encryption=jest.requireActual('../security/emailDigestSnapshotEncryption');
const kek='9'.repeat(64),old=ring.generateExplicitKeyring({newKekHex:kek,version:'digestold'}),fresh=ring.generateExplicitKeyring({newKekHex:kek,version:'digestnew'});
const mockEnv={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(old)},rotated={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(k=>({...k,status:'retired'})),...fresh])};
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=uuid(1),other=uuid(2),erased=uuid(3),ambiguous=uuid(4);
const row={id:'9223372036854775806',user_id:owner,notification_id:null,notification_type:'new_message',delivery_key:'synthetic-exact-key',title:'Fixture العربية',body:'Original 🔒 body'};
function sealed(value=row){return {...value,...encryption.seal(value,mockEnv),encryption_version:2};}
test('hard OFF, bounded exact nullable snapshot and independent key-path/row/recipient/type/key binding',async()=>{
 expect(encryption.STAGE_EMAIL_DIGEST_SNAPSHOTS).toBe(false);expect(encryption.READ_EMAIL_DIGEST_SNAPSHOTS).toBe(false);expect(encryption.EMAIL_DIGEST_SNAPSHOT_CUTOVER_APPROVED).toBe(false);
 await expect(encryption.ownerBatch({})).rejects.toThrow();
 const cipher=sealed();expect(cipher.title_encrypted).toMatch(/^v2\.messaging-digestold\./);
 expect(encryption.decrypt(cipher,mockEnv)).toEqual({title:row.title,body:row.body});
 for(const change of [{id:'1'},{id:9007199254740992},{user_id:other},{notification_type:'update'},{delivery_key:'different'},{notification_id:4},{encryption_version:1},
   {title_encrypted:cipher.body_encrypted,body_encrypted:cipher.title_encrypted},{title_encrypted:cipher.title_encrypted+'='},{title_encrypted:null}])
  expect(()=>encryption.decrypt({...cipher,...change},mockEnv)).toThrow();
 expect(()=>encryption.decrypt(cipher,{OXSTEED_KEK:kek})).toThrow();
 expect(()=>encryption.decrypt(cipher,{...mockEnv,OXSTEED_KEK:'6'.repeat(64)})).toThrow();
 expect(encryption.decrypt(sealed({...row,body:null}),mockEnv)).toEqual({title:row.title,body:null});
 expect(encryption.decrypt(sealed({...row,title:'',body:''}),mockEnv)).toEqual({title:'',body:''});
 expect(()=>encryption.seal({...row,body:'z'.repeat(encryption.MAX_VALUE_BYTES+1)},mockEnv)).toThrow();
 const projected={...row,title:null,body:null,_digest_title_encrypted:cipher.title_encrypted,_digest_body_encrypted:cipher.body_encrypted,_digest_version:2};
 expect(encryption.present(projected,owner,true,mockEnv)).toEqual({id:row.id,title:row.title,body:row.body});
 expect(()=>encryption.present(projected,other,true,mockEnv)).toThrow();
 expect(()=>encryption.present({...projected,title:'raw forbidden'},owner,true,mockEnv)).toThrow();
 expect(()=>encryption.present({...projected,_digest_title_encrypted:null},owner,true,mockEnv)).toThrow();
 expect(()=>encryption.present({...projected,notification_id:5},owner,true,mockEnv)).toThrow();
 expect(encryption.contentProjection(true)).not.toMatch(/\bedq\.(title|body)\b/);
});
jest.mock('../security/emailDigestSnapshotEncryption',()=>{
 const actual=jest.requireActual('../security/emailDigestSnapshotEncryption');
 return {...actual,STAGE_EMAIL_DIGEST_SNAPSHOTS:true,READ_EMAIL_DIGEST_SNAPSHOTS:true,
   insertSnapshot:(client,values)=>actual.insertSnapshot(client,values,{stage:true,env:mockEnv}),
   contentProjection:()=>actual.contentProjection(true),present:(row,userId)=>actual.present(row,userId,true,mockEnv)};
});
const {deliverDigestEmail}=require('../services/digestDelivery');
const {sendNotification}=require('../services/notificationService');
const {processSingleUserDigest}=require('../jobs/emailDigestBatch');
const {sendEmail,sendEmailBatch}=require('../utils/email');
const modulePath=process.env.PGLITE_MODULE;
(modulePath?test:test.skip)('actual PG standalone staged insert/duplicate/rollback, strict exact mixed linked digest, retry/dead-letter, rotation and proven erasure',async()=>{
 const {PGlite}=require(modulePath),pg=new PGlite();
 try{
  await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,email text,first_name text,preferred_language text,deleted_at timestamptz,pseudonymized_at timestamptz,is_banned bool DEFAULT false);
    CREATE TABLE notifications(id bigserial PRIMARY KEY,user_id uuid,type text NOT NULL,title text NOT NULL,body text NOT NULL,created_at timestamptz DEFAULT NOW());
    CREATE TABLE notification_preferences(user_id uuid PRIMARY KEY,email_frequency text,unsubscribe_all bool,email_notifications bool);
    CREATE TABLE notification_type_opt_outs(user_id uuid,notification_type text,channel text);`);
  const migration=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
  const original=migration('135_email_frequency_preferences.sql');await pg.exec(original.slice(original.indexOf('CREATE TABLE IF NOT EXISTS email_digest_queue')));
  await pg.exec(migration('899_email_digest_payloads.sql'));await pg.exec(migration('20261114100000_email_digest_queue_dead_letter.sql'));
  for(const user of [owner,other,erased,ambiguous]){
   await pg.query("INSERT INTO users(id,email,first_name,preferred_language) VALUES($1,'fixture@example.test','Fixture','en')",[user]);
   await pg.query("INSERT INTO notification_preferences VALUES($1,'daily',false,true)",[user]);
  }
  await pg.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[erased]);
  await pg.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[ambiguous]);
  async function legacy(user,key,title,body){return (await pg.query("INSERT INTO email_digest_queue(user_id,digest_type,notification_type,title,body,delivery_key) VALUES($1,'daily','new_message',$2,$3,$4) RETURNING id",[user,title,body,key])).rows[0].id;}
  const oldErased=await legacy(erased,'erased','Old erased body title','Old erased body');
  await legacy(ambiguous,'ambiguous','Ambiguous title','Ambiguous body');
  const historic=await legacy(owner,'historical','Historic exact title',null);
  const migrationSql=migration('20261227041600_email_digest_snapshot_envelopes.sql');await pg.exec(migrationSql);await pg.exec(migrationSql);
  const queries=[];db.query.mockImplementation(async(sql,p)=>{queries.push(sql);const result=await pg.query(sql,p);return {...result,rowCount:result.affectedRows??result.rows.length};});
  const recipient=id=>({userId:id,email:'fixture@example.test',prefs:{email_frequency:'daily',type_opt_outs:[]}});
  const deliver=(key,body='Queued exact original',user=owner)=>deliverDigestEmail(db,{userId:user,recipient:recipient(user),type:'new_message',subject:'Original localized title',text:body,deliveryKey:key});
  const snapshot=async key=>(await pg.query(`SELECT q.*,e.title_encrypted,e.body_encrypted,e.encryption_version FROM email_digest_queue q LEFT JOIN email_digest_snapshot_envelopes e ON e.queue_id=q.id WHERE delivery_key=$1`,[key])).rows[0];
  expect(await deliver('first')).toMatchObject({queued:true,delivered:false});
  const first=await snapshot('first');expect(encryption.decrypt(first,mockEnv)).toEqual({title:'Original localized title',body:'Queued exact original'});
  expect(await deliver('first','retry changed snapshot')).toMatchObject({queued:true});expect((await snapshot('first')).body).toBe('Queued exact original');
  expect(await deliver('first','other scope',other)).toMatchObject({queued:false,delivered:false,reason:'digest_snapshot_unavailable'});
  expect(await deliver('erased-new','bad',erased)).toMatchObject({queued:false,delivered:false});
  expect(await snapshot('erased-new')).toBeUndefined();
  await pg.exec('ALTER TABLE email_digest_snapshot_envelopes ADD CONSTRAINT fixture_failure CHECK(false) NOT VALID');
  expect(await deliver('failed-atomic')).toMatchObject({queued:false,delivered:false});
  expect(await snapshot('failed-atomic')).toBeUndefined();
  await pg.exec('ALTER TABLE email_digest_snapshot_envelopes DROP CONSTRAINT fixture_failure');
  expect(sendEmail).not.toHaveBeenCalled();
  // Actual second writer, central localized email-only notification.
  const central=key=>sendNotification({userId:other,type:'metric_threshold_alert',title:'Fixture metric',body:'Exact central snapshot',
     emailChannel:true,inAppChannel:false,pushChannel:false,idempotencyKey:key});
  expect(await central('central')).toMatchObject({success:true,delivered:{emailQueued:true,email:false,inApp:false,push:false}});
  const centralRow=await snapshot('central');
  expect(encryption.decrypt(centralRow,mockEnv)).toEqual({title:centralRow.title,body:centralRow.body});
  expect(centralRow.body).toContain('Exact central snapshot');
  await pg.exec('ALTER TABLE email_digest_snapshot_envelopes ADD CONSTRAINT fixture_failure CHECK(false) NOT VALID');
  expect(await central('central-failed')).toMatchObject({success:false});
  expect(await snapshot('central-failed')).toBeUndefined();expect(sendEmail).not.toHaveBeenCalled();
  await pg.exec('ALTER TABLE email_digest_snapshot_envelopes DROP CONSTRAINT fixture_failure');
  await pg.query("DELETE FROM email_digest_queue WHERE delivery_key='central'");
  const ownerBatch=(mode,environment=mockEnv)=>encryption.ownerRun({db:{query:(...a)=>pg.query(...a)},transaction:(_d,fn)=>pg.transaction(fn),limit:100,mode,env:environment});
  const backfill=await ownerBatch('backfill');expect(backfill.staged).toBe(1);expect(backfill.erasedBlocked).toBe(1);expect(backfill.ambiguousErasure).toBe(1);
  expect(encryption.decrypt(await snapshot('historical'),mockEnv)).toEqual({title:'Historic exact title',body:null});
  const {rows:[linked]}=await pg.query("INSERT INTO notifications(user_id,type,title,body) VALUES($1,'profile_update','Linked title','Linked owner body') RETURNING id",[owner]);
  const {rows:[foreign]}=await pg.query("INSERT INTO notifications(user_id,type,title,body) VALUES($1,'new_message','Foreign title','Foreign private') RETURNING id",[other]);
  await pg.query("INSERT INTO email_digest_queue(user_id,notification_id,digest_type) VALUES($1,$2,'daily'),($1,$3,'daily')",[owner,linked.id,foreign.id]);
  await deliver('corrupt');await pg.query("UPDATE email_digest_snapshot_envelopes SET title_encrypted='bad' WHERE queue_id=$1",[(await snapshot('corrupt')).id]);
  for(let i=0;i<3;i++)expect(await processSingleUserDigest(owner,'daily',{prepareOnly:true})).toBe(false);
  const bad=await snapshot('corrupt');expect(bad.attempt_count).toBe(3);expect(bad.dead_lettered_at).not.toBeNull();expect(bad.sent_at).toBeNull();
  const prepared=await processSingleUserDigest(owner,'daily',{prepareOnly:true});
  expect(prepared.queueIds).toHaveLength(3);
  expect(prepared.message.text).toContain('Queued exact original');expect(prepared.message.text).toContain('Linked owner body');
  expect(prepared.message.text).not.toContain('Foreign private');expect(prepared.message.text).not.toContain('retry changed snapshot');
  expect(queries.find(sql=>sql.includes('CASE WHEN edq.notification_id IS NOT NULL THEN n.title ELSE NULL END'))).toBeTruthy();
  expect(sendEmailBatch).not.toHaveBeenCalled();expect(sendEmail).not.toHaveBeenCalled();
  expect((await ownerBatch('verify',rotated)).activeKeyMismatch).toBe(2);
  expect((await ownerBatch('rotate',rotated)).rotated).toBe(2);
  expect((await ownerBatch('redact-erased')).redacted).toBe(1);
  expect((await snapshot('erased')).title).toBe('[erased]');expect((await snapshot('erased')).body).toBeNull();
  // Ordinary soft-delete does not trigger new erasure policy or scrub.
  await pg.query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[owner]);expect((await snapshot('first')).body).toBe('Queued exact original');
  await pg.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[owner]);
  const cleared=await snapshot('first');expect(cleared.title).toBe('[erased]');expect(cleared.body).toBeNull();expect(cleared.title_encrypted).toBeNull();
  expect((await snapshot('corrupt')).dead_lettered_at).not.toBeNull();
  expect((await ownerBatch('verify',rotated)).erasedRedacted).toBe(4);
  expect((await ownerBatch('verify',rotated)).ambiguousErasure).toBe(1);
  expect(await processSingleUserDigest(owner,'daily',{prepareOnly:true})).toBe(false); // existing purge of undeliverable user
  expect((await pg.query('SELECT 1 FROM email_digest_snapshot_envelopes WHERE queue_id=$1',[first.id])).rows).toHaveLength(0);
 }finally{await pg.close();}
},60000);
