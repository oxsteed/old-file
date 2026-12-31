'use strict';
// Explicit test-only substitution, limited to this disposable fixture process.
const fixtureOwnerGate=require.resolve('../security/messageOwnerMaintenanceGates');
require.cache[fixtureOwnerGate]={id:fixtureOwnerGate,filename:fixtureOwnerGate,loaded:true,exports:Object.freeze({primaryOwnerMaintenanceEnabled:()=>true,editHistoryOwnerMaintenanceEnabled:()=>true})};
// Disposable native/PGlite proof only. No live DSN, credentials or providers.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
process.env.NODE_ENV='test';
const deny=()=>{throw Error('runtime dependency forbidden in isolated proof')};
for(const [name,exports] of [['../db',{query:deny,connect:deny}],['../utils/email',{sendOTPEmail:deny}],
 ['../utils/logger',{debug(){},info(){},warn(){},error(){}}]])require.cache[require.resolve(name)]={id:require.resolve(name),filename:require.resolve(name),loaded:true,exports};
const primary=require('../security/primaryMessageContentEncryption'),ring=require('../utils/encryptionKeyring');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),sender=id(1),recipient=id(2),conv=id(3),otherConv=id(4),historic=id(5);
const key='e1'.repeat(32),env={OXSTEED_KEK:key,OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:key,version:'fencefixture'}))};
const file=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const fence=()=>fs.readFileSync(path.join(__dirname,'../staging/primary-message-writer-fence/schema.sql'),'utf8');
async function fixture(){
 if(process.argv[2]==='--native-socket'){
  const d=process.argv[3];assert(process.argv.length===4&&/^(?:\/private)?\/tmp\/oxsteed-primary-writer-fence\.[A-Za-z0-9]+$/.test(d)&&fs.realpathSync(d)===d);
  for(const p of [d,path.join(d,'data')]){const s=fs.lstatSync(p);assert(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o077)===0);}
  const socket=fs.lstatSync(path.join(d,'.s.PGSQL.5432'));assert(socket.isSocket()&&socket.uid===process.getuid());
  const {Client}=require('pg');
  const connect=async user=>{const c=new Client({host:d,port:5432,user,database:'primary_writer_fence_test',ssl:false,connectionTimeoutMillis:5000,statement_timeout:15000});await c.connect();return c;};
  const c=await connect('synthetic');
  const {rows:[r]}=await c.query("SELECT current_database() db,current_user usr,current_setting('data_directory') datadir,current_setting('listen_addresses') listen,current_setting('server_version_num')::int version");
  assert(r.db==='primary_writer_fence_test'&&r.usr==='synthetic'&&r.datadir===path.join(d,'data')&&r.listen===''&&r.version>=160000&&r.version<170000);
  return {query:(...args)=>c.query(...args),exec:s=>c.query(s),close:()=>c.end(),
   restricted:async()=>{const a=await connect('message_writer');const {rows:[meta]}=await a.query("SELECT current_user usr,current_database() db,inet_server_addr() IS NULL socket_only");assert(meta.usr==='message_writer'&&meta.db==='primary_writer_fence_test'&&meta.socket_only);return {query:(...args)=>a.query(...args),close:()=>a.end()};}};
 }
 assert(process.argv.length===2&&path.isAbsolute(process.env.PGLITE_TEST_MODULE||''));
 const {PGlite}=require(process.env.PGLITE_TEST_MODULE);return new PGlite();
}
async function tx(db,fn){await db.query('BEGIN');try{const r=await fn(db);await db.query('COMMIT');return r;}catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}}
function adapt(db){return {query:async(q,p)=>{const r=await db.query(q,p);return {...r,rowCount:r.rowCount??r.affectedRows??r.rows.length};}};}
const count=async(db,q,p=[])=>Number((await db.query(q,p)).rows[0].n);
async function main(){
 const db=await fixture(),hasNative=typeof db.restricted==='function';let login=null;
 try{
  assert.equal(primary.STAGE_PRIMARY_MESSAGES,false);assert.equal(primary.READ_PRIMARY_MESSAGES,false);
  await db.exec('CREATE TABLE users(id uuid PRIMARY KEY,pseudonymized_at timestamptz,deleted_at timestamptz); CREATE TABLE jobs(id uuid PRIMARY KEY);');
  for(const n of ['024_create_messaging_tables.sql','091_message_edit_delete.sql','298_message_attachments.sql','540_message_idempotency.sql',
    '20261207141000_msg_slice_b_thread_reading.sql','20261207142002_msg_slice_c_messages_metadata.sql'])await db.exec(file(n));
  await db.exec(file('352_main_app_long_term_contract_fields.sql').match(/ALTER TABLE messages[\s\S]*?;/)[0]);
  const fts=file('20261207150000_msg_search_tsvector_saved_searches.sql');await db.exec(fts.slice(fts.indexOf('ALTER TABLE messages'),fts.indexOf('-- ── Saved searches')));
  for(const n of ['20261227034000_primary_message_content_envelopes.sql','20261227040000_message_edit_history_envelopes.sql',
    '20261207142001_msg_slice_c_scheduled_messages.sql','20261227040400_scheduled_message_content_envelopes.sql',
    '20261231171040_independent_msg_schedule_retry.sql','285_user_blocks_and_reports.sql','20261207145000_msg_trust_safety.sql'])await db.exec(file(n));
  await db.exec('CREATE TABLE notifications(id bigserial PRIMARY KEY);CREATE TABLE support_email_outbox(id bigserial PRIMARY KEY,status text);');
  for(const n of ['555_message_notification_outbox.sql','592_outbox_lease_fencing.sql','20261227041200_message_notification_outbox_envelopes.sql'])await db.exec(file(n));
  await db.query('INSERT INTO users VALUES($1),($2)',[sender,recipient]);
  await db.query('INSERT INTO conversations(id,customer_id,helper_id) VALUES($1,$2,$3),($4,$2,$3)',[conv,sender,recipient,otherConv]);
  // Existing incomplete historic row predates the proposed fence.
  await db.query('INSERT INTO messages(id,conversation_id,sender_id,content) VALUES($1,$2,$3,$4)',[historic,otherConv,recipient,'historic fixture']);
  // Minimal canonical scope tables used by the actual scheduled worker.
  await db.exec(`ALTER TABLE users ADD COLUMN first_name text,ADD COLUMN last_name text,ADD COLUMN is_active bool DEFAULT true;
   ALTER TABLE conversations ADD COLUMN business_id integer,ADD COLUMN archived_at timestamptz;
   CREATE TABLE businesses(id integer PRIMARY KEY,user_id uuid,is_active bool,business_name text);
   CREATE TABLE business_members(id bigint PRIMARY KEY,business_id int,member_id uuid,role text,status text,access_valid_until timestamptz,expires_at timestamptz);
   CREATE TABLE team_roles(id bigint PRIMARY KEY,code text);CREATE TABLE team_permissions(id bigint PRIMARY KEY,code text);
   CREATE TABLE team_role_permissions(role_id bigint,permission_id bigint,allow bool);
   CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id bigint,effect text,expires_at timestamptz);`);

  await db.exec(`CREATE ROLE message_writer LOGIN; GRANT SELECT,INSERT,UPDATE,DELETE ON messages,message_content_envelopes TO message_writer;
    GRANT SELECT ON conversations,users,user_blocks,msg_conversation_blocks,msg_conversation_pauses,msg_conversation_leaves TO message_writer;
    GRANT UPDATE(id) ON conversations TO message_writer;
    GRANT UPDATE(id) ON users TO message_writer;
    GRANT SELECT ON businesses,business_members,team_roles,team_permissions,team_role_permissions,membership_permission_overrides TO message_writer;
    GRANT SELECT,UPDATE ON scheduled_messages TO message_writer;
    GRANT SELECT,INSERT,UPDATE,DELETE ON message_edit_history,message_edit_history_envelopes TO message_writer;`);
  if(hasNative){
   // Reproduce the previous gap on the actual original tables before the
   // staged fence. FK KEY SHARE does not conflict with non-key lifecycle
   // UPDATE, and the historical writer can commit after the erasure sweep.
   const legacy=await db.restricted();let late;
   try{
    await db.query('BEGIN');
    try{
     await db.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[sender]);
     await primary.eraseBodiesForUser(adapt(db),sender);
     late=(await tx(adapt(legacy),c=>primary.insertMessage(c,'claimedTextId',true,[conv,sender,'old late fixture']))).rows[0].id;
     await db.query('COMMIT');
    }catch(e){await db.query('ROLLBACK');throw e;}
    const {rows:[leak]}=await db.query('SELECT m.deleted_at,u.pseudonymized_at FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.id=$1',[late]);
    assert(leak.pseudonymized_at&&leak.deleted_at===null);
    await db.query('DELETE FROM messages WHERE id=$1',[late]);
    // Restore only the disposable fixture for new-fence tests.
    await db.query('UPDATE users SET pseudonymized_at=NULL,deleted_at=NULL WHERE id=$1',[sender]);
   }finally{await legacy.close();}
  }
  await db.exec(fence());
  if(hasNative)login=await db.restricted();else{await db.exec('SET ROLE message_writer');login=db;}
  const w=adapt(login);
  const bad=async fn=>assert.rejects(tx(w,fn),{code:'23514'});
  try{
   await assert.rejects(w.query('SELECT require_primary_message_shadow_at_commit()'),{code:'42501'});
   await assert.rejects(w.query('TRUNCATE message_content_envelopes'),{code:'42501'});
   const before=await count(w,'SELECT count(*)::int n FROM messages');
   // Old INSERT can execute inside its transaction, then MUST refuse commit.
   await bad(c=>c.query('INSERT INTO messages(conversation_id,sender_id,content) VALUES($1,$2,$3)',[conv,sender,'old writer']));
   assert.equal(await count(w,'SELECT count(*)::int n FROM messages'),before);
   const clientKey=crypto.randomUUID();
   const inputs={
    systemKeyedIdTime:[conv,sender,'system fixture',crypto.randomUUID()],
    artifact:[conv,sender,'artifact exact body',clientKey],
    guestKeyedFull:[conv,sender,'guest marker',crypto.randomUUID()],
    claimedTextId:[conv,sender,'claim'],
    foodKeyed:[conv,sender,'food marker',crypto.randomUUID()],
    messageFull:[conv,sender,'','attachment','[]','{}',crypto.randomUUID(),null],
    systemNoReturn:[conv,sender,'system no return'],
    cartKeyedId:[conv,sender,'cart','[]',crypto.randomUUID()],
    supportKeyedId:[conv,sender,'support id',crypto.randomUUID()],
    supportKeyedBody:[conv,sender,'support body',crypto.randomUUID()],
    modelFull:[conv,sender,'model','text'],
    awayFull:[conv,sender,'away'],
    scheduledFull:[conv,sender,'schedule','text','[]','{}',crypto.randomUUID()],
   };
   let artifact;
   for(const [spec,args] of Object.entries(inputs)){
    const r=await tx(w,c=>primary.insertMessage(c,spec,true,args,{stage:true,env}));
    assert.equal(r.rows.length,spec==='systemNoReturn'?0:1);
    if(spec==='artifact')artifact=r.rows[0].id;
   }
   assert.equal(await count(w,'SELECT count(*)::int n FROM message_content_envelopes'),13);
   assert.equal((await tx(w,c=>primary.insertMessage(c,'artifact',true,inputs.artifact,{stage:true,env}))).rows.length,0);
   // Actual pool wrapper uses its real withTransaction, not mock direct query.
   const pool={connect:async()=>({...w,release(){}}),query:w.query};
   await primary.insertMessage(pool,'systemNoReturn',false,[conv,sender,'pool fixture'],{stage:true,env});
   assert.equal(await count(w,'SELECT count(*)::int n FROM message_content_envelopes'),14);
   const get=async()=> (await w.query(`SELECT m.id,m.conversation_id,m.sender_id,m.message_type,m.client_message_id,m.content,
     e.content_encrypted,e.encryption_version FROM messages m LEFT JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.id=$1`,[artifact])).rows[0];
   const original=await get();
   for(const sql of ["UPDATE messages SET content='old edit' WHERE id=$1","UPDATE messages SET content=content WHERE id=$1",
     "UPDATE messages SET sender_id=$2 WHERE id=$1","UPDATE messages SET message_type='system' WHERE id=$1",
     "UPDATE messages SET client_message_id=NULL WHERE id=$1","UPDATE messages SET conversation_id=$2 WHERE id=$1"]){
    const args=sql.includes('$2')?[artifact,sql.includes('sender_id')?recipient:otherConv]:[artifact];
    await bad(c=>c.query(sql,args));assert.deepEqual(await get(),original);
   }
   await bad(c=>c.query('DELETE FROM message_content_envelopes WHERE message_id=$1',[artifact]));assert.deepEqual(await get(),original);
   await bad(c=>c.query("UPDATE message_content_envelopes SET content_encrypted='v2.bad' WHERE message_id=$1",[artifact]));
   assert.deepEqual(await get(),original);
   // Real canonical staged body edit+history, both transactionally protected.
   await tx(w,c=>primary.editWithHistory(c,{messageId:artifact,conversationId:conv,userId:sender,content:'new exact body',previousContent:original.content},{stage:true,historyStage:true,env}));
   const edited=await get();assert.equal(primary.decrypt(edited,env),'new exact body');
   await w.query("UPDATE messages SET metadata='{\"fixture\":true}',is_read=TRUE,read_at=NOW() WHERE id=$1",[artifact]);
   assert.equal((await get()).content_encrypted,edited.content_encrypted);
   // Ordinary delete is retention, not erasure; no shadow removed.
   await w.query('UPDATE messages SET deleted_at=NOW() WHERE id=$1',[artifact]);
   assert.equal((await get()).content_encrypted,edited.content_encrypted);
   await w.query('UPDATE messages SET deleted_at=NULL WHERE id=$1',[artifact]);
   await w.query('UPDATE messages SET deleted_at=NOW() WHERE id=$1',[historic]);
   await bad(c=>c.query('UPDATE messages SET deleted_at=NULL WHERE id=$1',[historic]));
   // Literal marker and ordinary deleted_at are not proven legal erasure.
   await bad(c=>c.query("UPDATE messages SET content='[erased]',deleted_at=NOW() WHERE id=$1",[artifact]));
   // Guard shape intentionally cannot authenticate: valid-shaped cross-row
   // shadow can pass SQL but MUST fail independent AEAD and full-corpus proof.
   const borrowed=(await w.query('SELECT content_encrypted FROM message_content_envelopes WHERE message_id<>$1 LIMIT 1',[artifact])).rows[0].content_encrypted;
   await w.query('UPDATE message_content_envelopes SET content_encrypted=$2 WHERE message_id=$1',[artifact,borrowed]);
   assert.throws(()=>primary.decrypt({...edited,content_encrypted:borrowed},env));
   await w.query('UPDATE message_content_envelopes SET content_encrypted=$2 WHERE message_id=$1',[artifact,edited.content_encrypted]);
   // Current sender share-lock must defeat the exact concurrent non-key
   // pseudonymization update, both create and edit. A separate role holds
   // the message transaction while the owner attempts privacy update.
   if(hasNative){
    for(const operation of [
     c=>primary.insertMessage(c,'claimedTextId',true,[conv,sender,'concurrent fixture'],{stage:true,env}),
     c=>primary.editWithHistory(c,{messageId:artifact,conversationId:conv,userId:sender,content:'concurrent edit',previousContent:edited.content},{stage:true,historyStage:true,env})
    ]){
     await w.query('BEGIN');
     try{
      await operation(w);
      await db.query('BEGIN');
      try{
       await db.query("SET LOCAL lock_timeout='150ms'");
       await assert.rejects(db.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[sender]),{code:'55P03'});
      }finally{await db.query('ROLLBACK');}
     }finally{await w.query('ROLLBACK');}
     // Reverse order: privacy owns user row first; staged writer cannot
     // read or insert/edit a body until that transaction is resolved.
     await db.query('BEGIN');
     try{
      await db.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[sender]);
      await w.query('BEGIN');
      try{
       await w.query("SET LOCAL lock_timeout='150ms'");
       await assert.rejects(operation(w),{code:'55P03'});
      }finally{await w.query('ROLLBACK');}
     }finally{await db.query('ROLLBACK');}
    }
   }
   if(hasNative){
    // Actual scheduled worker under simulated stage-on primary writer.
    // A partial lifecycle change locks user, but does not lock/redact the
    // schedule yet. Worker obtains its due-row claim, NOWAIT refuses the
    // primary write, savepoint preserves pending schedule and zero fanout.
    const scheduled=id(778),clientMessageId=id(779);
    await db.query("INSERT INTO scheduled_messages(id,conversation_id,sender_id,content,scheduled_for,client_message_id) VALUES($1,$2,$3,'due fixture',NOW()-interval '1 min',$4)",[scheduled,conv,sender,clientMessageId]);
    let forbiddenCalls=0,attemptedPrimaryWrites=0;
    const noFanout=()=>{forbiddenCalls++;throw Error('provider/fanout forbidden')};
    for(const [name,exports] of [
     ['../services/contactMaskingService',{evaluate:async()=>({mask:false}),hasContactDetails:()=>false,maskContactDetails:deny}],
     ['../services/socketService',{broadcastToConversation:noFanout,broadcastToUser:noFanout}],
     ['../services/messageNotificationService',{enqueueMessageNotifications:noFanout}]
    ])require.cache[require.resolve(name)]={id:require.resolve(name),filename:require.resolve(name),loaded:true,exports};
    const worker=require('../services/scheduledMessageDelivery'),insert=primary.insertMessage;
    primary.insertMessage=(c,s,t,v)=>{attemptedPrimaryWrites++;return insert(c,s,t,v,{stage:true,env});};
    await db.query('BEGIN');
    try{
     await db.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[sender]);
     assert.deepEqual(await worker.deliverDueScheduledMessages(pool,{conversationId:conv}),{delivered:0,failed:1});
     const {rows:[retry]}=await w.query('SELECT status,attempt_count,next_attempt_at>NOW() AS retry_delayed FROM scheduled_messages WHERE id=$1',[scheduled]);
     assert.deepEqual(retry,{status:'pending',attempt_count:1,retry_delayed:true});
     assert.equal(await count(w,'SELECT count(*)::int n FROM messages WHERE client_message_id=$1',[clientMessageId]),0);
     assert.equal(forbiddenCalls,0);
     assert.equal(attemptedPrimaryWrites,1,'Actual scheduled worker must reach the staged primary writer');
    }finally{await db.query('ROLLBACK');primary.insertMessage=insert;}
    await db.query('DELETE FROM scheduled_messages WHERE id=$1',[scheduled]);
   }
   // Fresh body and failed shadow in one transaction cannot commit partial.
   await assert.rejects(tx(w,c=>primary.insertMessage(c,'claimedTextId',true,[conv,sender,'bad key'],{stage:true,env:{}})));
   assert.equal(await count(w,'SELECT count(*)::int n FROM message_content_envelopes'),14);
   // FK cascade allowed for deliberate canonical hard delete.
   const disposable=(await w.query('SELECT id FROM messages WHERE id<>$1 AND id<>$2 LIMIT 1',[artifact,historic])).rows[0].id;
   await w.query('DELETE FROM messages WHERE id=$1',[disposable]);
   assert.equal(await count(w,'SELECT count(*)::int n FROM message_content_envelopes WHERE message_id=$1',[disposable]),0);
  }finally{if(hasNative){await login.close();login=null;}else{await db.exec('RESET ROLE');login=null;}}
  // Exact existing owner-authorized privacy sequence (synthetic only). A
  // proven erasure commits marker, absent shadow and history purge.
  await tx(adapt(db),async c=>{
   await c.query('UPDATE users SET pseudonymized_at=NOW(),deleted_at=NOW() WHERE id=$1',[sender]);
   await primary.eraseBodiesForUser(c,sender);
  });
  assert.equal(await count(db,"SELECT count(*)::int n FROM messages m JOIN message_content_envelopes e ON e.message_id=m.id WHERE m.sender_id=$1",[sender]),0);
  assert.equal(await count(db,"SELECT count(*)::int n FROM messages WHERE sender_id=$1 AND (content IS DISTINCT FROM '[erased]' OR deleted_at IS NULL)",[sender]),0);
  assert.equal(await count(db,'SELECT count(*)::int n FROM message_edit_history'),0);
  assert.equal(await count(db,'SELECT count(*)::int n FROM messages WHERE id=$1',[historic]),1);
  // An already erased sender cannot recreate body through the staged
  // writer or a direct structurally valid v2 sidecar bypass. Ordinary
  // deletion without pseudonymization remains retained by existing policy.
  const deniedBody='late erased synthetic';
  const beforeDenied=await count(db,'SELECT count(*)::int n FROM messages');
  await assert.rejects(tx(adapt(db),c=>primary.insertMessage(c,'claimedTextId',true,[conv,sender,deniedBody],{stage:true,env})),{code:'primary_message_sender_not_retained'});
  const direct=id(777),row={id:direct,conversation_id:conv,sender_id:sender,message_type:'text',client_message_id:null,content:deniedBody};
  await assert.rejects(tx(adapt(db),async c=>{
   await c.query('INSERT INTO messages(id,conversation_id,sender_id,content) VALUES($1,$2,$3,$4)',[direct,conv,sender,deniedBody]);
   await c.query('INSERT INTO message_content_envelopes(message_id,content_encrypted,encryption_version) VALUES($1,$2,2)',[direct,primary.seal(row,env)]);
  }),{code:'23514'});
  assert.equal(await count(db,'SELECT count(*)::int n FROM messages'),beforeDenied);
  await db.query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[recipient]);
  await tx(adapt(db),async c=>{
   const result=await primary.insertMessage(c,'claimedTextId',true,[otherConv,recipient,'ordinary deleted account retained fixture'],{stage:true,env});
   await c.query('DELETE FROM messages WHERE id=$1',[result.rows[0].id]);
  });
  await db.query('UPDATE users SET deleted_at=NULL,pseudonymized_at=NOW() WHERE id=$1',[recipient]);
  await assert.rejects(tx(adapt(db),c=>primary.insertMessage(c,'claimedTextId',true,[otherConv,recipient,'partial pseudo'],{stage:true,env})),{code:'primary_message_sender_not_retained'});
  await db.query('UPDATE users SET pseudonymized_at=NULL WHERE id=$1',[recipient]);
  // Activation blocker: the current owner backfill/census does not yet
  // distinguish proven erased markers from ordinary retained body debt.
  // Existing runner tries to reseal marker; fence correctly refuses.
  const erasedCount=await count(db,'SELECT count(*)::int n FROM messages WHERE sender_id=$1',[sender]);
  const owner=adapt(db),run={db:owner,transaction:(c,fn)=>tx(c,fn),limit:100,env};
  const backfill=await primary.ownerRun({...run,mode:'backfill'});
  assert.equal(backfill.failed,erasedCount);assert.equal(backfill.staged,1);
  const verify=await primary.ownerRun({...run,mode:'verify'});
  assert.equal(verify.missing,erasedCount);assert.equal(verify.verified,1);
  assert.equal(await count(db,'SELECT count(*)::int n FROM message_content_envelopes'),1);
  console.log('PASS exact 13 writer specs plus pool, old commit refusal, native scope/shape only, edit/history/cascade/erasure; synthetic fixture only');
 }finally{if(login&&hasNative)await login.close();await db.close();}
}
main().catch(e=>{console.error(e.code||e.name,e.message);process.exitCode=1;});
