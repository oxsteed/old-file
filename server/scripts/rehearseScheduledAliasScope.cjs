'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
process.env.NODE_ENV='test';
const deny=()=>{throw Error('runtime/provider forbidden')};
let runtimeDb=null,injectRelink=false;
const runtimePool={query:async(...args)=>{assert(runtimeDb);const r=await runtimeDb.query(...args);if(injectRelink&&args[0].includes('SELECT id FROM scheduled_messages')&&args[0].includes('FOR UPDATE')){injectRelink=false;await runtimeDb.query('UPDATE business_conversations SET legacy_conversation_id=$2 WHERE id=$1',[id(21),canonicalSecond]);}return r;},connect:async()=>({query:(...a)=>runtimePool.query(...a),release(){}})};
for(const [name,exports] of [['../db',runtimePool],['../utils/email',{sendOTPEmail:deny}],
 ['../utils/logger',{debug(){},info(){},warn(){},error(){}}],
 ['../services/contactMaskingService',{evaluate:deny,hasContactDetails:deny,maskContactDetails:deny}],
 ['../services/socketService',{broadcastToConversation:deny,broadcastToUser:deny}],
 ['../services/messageNotificationService',{enqueueMessageNotifications:deny}]])
 require.cache[require.resolve(name)]={id:require.resolve(name),filename:require.resolve(name),loaded:true,exports};
const {resolveComposerConversationAlias:resolveAlias}=require('../services/composerConversationAlias');
const {conversationParticipantSql}=require('../services/chatThreadAccess');
const scheduled=require('../security/scheduledMessageContentEncryption'),keys=require('../utils/encryptionKeyring');
const {deliverDueScheduledMessages}=require('../services/scheduledMessageDelivery');
const composer=require('../controllers/messageComposerController');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),customer=id(1),rep=id(2),owner=id(3),other=id(4),canonical=id(11),canonicalOther=id(12),canonicalSecond=id(13);
const key='f3'.repeat(32),env={OXSTEED_KEK:key,OXSTEED_DEK_KEYRING:JSON.stringify(keys.generateExplicitKeyring({newKekHex:key,version:'aliasfixture'}))};
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
async function fixture(){
 if(process.argv[2]==='--native-socket'){
  const d=process.argv[3];assert(process.argv.length===4&&/^(?:\/private)?\/tmp\/oxsteed-scheduled-alias\.[A-Za-z0-9]+$/.test(d)&&fs.realpathSync(d)===d);
  for(const p of [d,path.join(d,'data')]){const s=fs.lstatSync(p);assert(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&(s.mode&0o077)===0);}
  const sock=fs.lstatSync(path.join(d,'.s.PGSQL.5432'));assert(sock.isSocket()&&sock.uid===process.getuid());
  const {Client}=require('pg');
  const open=async()=>{const c=new Client({host:d,port:5432,user:'synthetic',database:'scheduled_alias_fixture',ssl:false,connectionTimeoutMillis:5000,statement_timeout:15000});await c.connect();const {rows:[r]}=await c.query("SELECT current_database() db,current_user usr,current_setting('data_directory') datadir,current_setting('listen_addresses') listen,current_setting('server_version_num')::int version");assert(r.db==='scheduled_alias_fixture'&&r.usr==='synthetic'&&r.datadir===path.join(d,'data')&&r.listen===''&&r.version>=160000&&r.version<170000);return{query:(...a)=>c.query(...a),exec:s=>c.query(s),close:()=>c.end()};};
  return {...await open(),open};
 }
 assert(process.argv.length===2&&path.isAbsolute(process.env.PGLITE_TEST_MODULE||''));
 const {PGlite}=require(process.env.PGLITE_TEST_MODULE);return new PGlite();
}
async function tx(db,fn){await db.query('BEGIN');try{const r=await fn(db);await db.query('COMMIT');return r;}catch(e){await db.query('ROLLBACK').catch(()=>{});throw e;}}
async function main(){
 const db=await fixture();let competitor;
 try{
  await db.exec(`
   CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text,pseudonymized_at timestamptz,deleted_at timestamptz);
   CREATE TABLE jobs(id uuid PRIMARY KEY);
   CREATE TABLE businesses(id integer PRIMARY KEY,user_id uuid,business_name text,is_active bool DEFAULT true);
   CREATE TABLE business_members(id bigint PRIMARY KEY,business_id integer,member_id uuid,role text,status text,access_valid_until timestamptz,expires_at timestamptz);
   CREATE TABLE team_roles(id bigint PRIMARY KEY,code text);CREATE TABLE team_permissions(id bigint PRIMARY KEY,code text);
   CREATE TABLE team_role_permissions(role_id bigint,permission_id bigint,allow bool);
   CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id bigint,effect text,expires_at timestamptz);
   INSERT INTO team_roles VALUES(1,'reply'),(2,'view');
   INSERT INTO team_permissions VALUES(1,'business.view'),(2,'messages.view_assigned'),(3,'messages.view_all'),(4,'messages.reply');
   INSERT INTO team_role_permissions VALUES(1,1,true),(1,2,true),(1,4,true),(2,1,true),(2,2,true);
  `);
  for(const n of ['024_create_messaging_tables.sql','091_message_edit_delete.sql','219_business_messaging.sql','233_business_conversation_legacy_link.sql',
   '285_user_blocks_and_reports.sql','20261207142001_msg_slice_c_scheduled_messages.sql','20261207145000_msg_trust_safety.sql','20261227040400_scheduled_message_content_envelopes.sql',
   '20261231171040_independent_msg_schedule_retry.sql'])await db.exec(load(n));
  await db.exec('ALTER TABLE conversations ADD COLUMN business_id integer REFERENCES businesses(id),ADD COLUMN archived_at timestamptz');
  for(const user of [customer,rep,owner,other])await db.query('INSERT INTO users(id) VALUES($1)',[user]);
  await db.query("INSERT INTO businesses VALUES(1,$1,'Fixture one',true),(2,$2,'Fixture two',true)",[owner,rep]);
  await db.query("INSERT INTO business_members VALUES(1,1,$1,'reply','active',NULL,NULL)",[rep]);
  await db.query('INSERT INTO conversations(id,customer_id,helper_id,business_id) VALUES($1,$2,$3,1),($4,$2,$3,2),($5,$2,$3,1)',[canonical,customer,rep,canonicalOther,canonicalSecond]);
  async function alias(n,biz,who,assigned,linked,type='customer'){
   await db.query("INSERT INTO business_conversations(id,business_id,conversation_type,customer_id,customer_email,created_by_id,assigned_to_user_id,legacy_conversation_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[id(n),biz,type,who,who?'fixture@example.invalid':null,owner,assigned,linked]);
  }
  await alias(21,1,customer,rep,canonical);
  await alias(22,2,customer,rep,canonical); // wrong tenant
  await alias(23,1,other,rep,canonical); // wrong customer
  await alias(24,1,customer,other,canonical); // wrong workspace assignment
  await alias(25,1,null,rep,canonical,'team');
  await alias(26,1,customer,rep,null);
  // Reproduce exact old alias failure without production writes.
  for(const n of [22,23,24,25]){
   const {rows:[old]}=await db.query('SELECT business_id,legacy_conversation_id FROM business_conversations WHERE id=$1 LIMIT 1',[id(n)]);
   assert((await db.query(`SELECT c.customer_id FROM conversations c WHERE c.id=$1 AND ${conversationParticipantSql('$2',{action:'reply'})}`,[old.legacy_conversation_id,rep])).rows.length===1);
   assert.equal(await resolveAlias(db,id(n),rep,{action:'reply'}),null);
  }
  assert.equal(await resolveAlias(db,id(26),rep,{action:'reply'}),null);
  assert.equal(await resolveAlias(db,id(21),other,{action:'view'}),null);
  assert.equal((await resolveAlias(db,id(21),rep,{action:'reply'})).legacy_conversation_id,canonical);
  assert.equal((await resolveAlias(db,id(21),owner,{action:'reply'})).legacy_conversation_id,canonical);
  assert.equal((await resolveAlias(db,id(21),customer,{action:'view'})).legacy_conversation_id,canonical);
  await db.query("UPDATE business_members SET role='view' WHERE id=1");
  assert.equal(await resolveAlias(db,id(21),rep,{action:'reply'}),null);
  assert.equal((await resolveAlias(db,id(21),rep,{action:'view'})).legacy_conversation_id,canonical);
  await db.query("UPDATE business_members SET role='reply',expires_at=NOW()-INTERVAL '1 day' WHERE id=1");
  assert.equal(await resolveAlias(db,id(21),rep,{action:'view'}),null);
  await db.query('UPDATE business_members SET expires_at=NULL WHERE id=1');
  if(db.open) competitor=await db.open();
  let created;
  await tx(db,async c=>{
   const locked=await resolveAlias(c,id(21),rep,{action:'reply',lock:'update'});
   if(competitor){
    await competitor.query("SET lock_timeout='150ms'");
    await assert.rejects(competitor.query('UPDATE business_conversations SET legacy_conversation_id=$2 WHERE id=$1',[id(21),canonicalSecond]),{code:'55P03'});
    await assert.rejects(competitor.query('UPDATE business_conversations SET assigned_to_user_id=$2 WHERE id=$1',[id(21),other]),{code:'55P03'});
    await assert.rejects(competitor.query('UPDATE conversations SET customer_id=$2 WHERE id=$1',[canonical,other]),{code:'55P03'});
    await assert.rejects(competitor.query('UPDATE businesses SET is_active=FALSE WHERE id=1'),{code:'55P03'});
   }
   const r=await scheduled.insertSchedule(c,[locked.legacy_conversation_id,rep,'exact synthetic schedule','[]','{}',new Date(Date.now()+3600000).toISOString()],{stage:true,env,transactional:true});
   created=r.rows[0].id;
  });
  const {rows:[sealed]}=await db.query(`SELECT ${scheduled.fullProjection('sm',true)} FROM scheduled_messages sm WHERE sm.id=$1`,[created]);
  assert.equal(scheduled.present(sealed,canonical,rep,true,env).content,'exact synthetic schedule');
  assert.throws(()=>scheduled.present(sealed,id(21),rep,true,env));
  // Due resolver runs before actual worker claim and cannot widen to global.
  // Future schedule means no actual sends/provider/receipt; poisoned fanout
  // mocks would fail if due resolution dispatched anything.
  let pinned=false;const seen=[];
  const wrapped={connect:async()=>({query:async(q,p)=>{seen.push([q,p]);return db.query(q,p);},release(){}}),query:deny};
  const result=await deliverDueScheduledMessages(wrapped,{limit:1,resolveConversationId:async c=>{
   const conv=await resolveAlias(c,id(21),rep,{action:'reply',lock:'update'});pinned=true;return conv.legacy_conversation_id;}});
  assert(pinned);assert.deepEqual(result,{delivered:0,failed:0});
  const claim=seen.find(([q])=>q.includes('FOR UPDATE OF sm SKIP LOCKED'));assert.deepEqual(claim[1],[1,canonical]);
  const before=seen.filter(([q])=>q.includes('FOR UPDATE OF sm SKIP LOCKED')).length;
  await assert.rejects(deliverDueScheduledMessages(wrapped,{resolveConversationId:async()=>null}));
  assert.equal(seen.filter(([q])=>q.includes('FOR UPDATE OF sm SKIP LOCKED')).length,before);
  // Actual controller handlers with exact synthetic pool/transaction; no
  // HTTP auth bypass claim (real mounted route adds authenticate middleware).
  runtimeDb=db;
  const future=()=>new Date(Date.now()+3600000).toISOString();
  async function call(handler,n,actor,body={},scheduledId=null){
    let out={status:200};const req={params:{conversationId:id(n),...(scheduledId?{scheduledId}:{})},user:{id:actor},body};
    const res={status(v){out.status=v;return this;},json(v){out.body=v;return this;}};
    await handler(req,res,err=>{out.status=err.status||500;out.code=err.code;});
    return out;
  }
  for(const bad of [22,23,24,25,26]){
    const rejected=await call(composer.createScheduled,bad,rep,{content:'must not schedule',scheduled_for:future()});
    assert.equal(rejected.status,403);
    assert.equal((await call(composer.listScheduled,bad,rep)).status,403);
  }
  const made=await call(composer.createScheduled,21,rep,{content:'A & B',scheduled_for:future()});
  assert.equal(made.status,201);assert.equal(made.body.conversation_id,canonical);
  assert.equal(made.body.content,'A &amp; B');const own=made.body.id;
  const listed=await call(composer.listScheduled,21,rep);assert.equal(listed.status,200);assert(listed.body.some(r=>r.id===own));
  // Alias changes between initial authorization and the locked row check.
  // Same-transaction injection emulates stale mapping; rollback restores it.
  injectRelink=true;
  const stale=await call(composer.updateScheduled,21,rep,{content:'must not overwrite'},own);
  assert.equal(stale.status,403);assert.equal((await db.query('SELECT content FROM scheduled_messages WHERE id=$1',[own])).rows[0].content,'A &amp; B');
  const edited=await call(composer.updateScheduled,21,rep,{scheduled_for:future()},own);
  assert.equal(edited.status,200);assert.equal(edited.body.content,'A &amp; B');
  injectRelink=true;
  assert.equal((await call(composer.cancelScheduled,21,rep,{},own)).status,403);
  assert.equal((await db.query('SELECT status FROM scheduled_messages WHERE id=$1',[own])).rows[0].status,'pending');
  await db.query("UPDATE business_members SET role='view' WHERE id=1");
  assert.equal((await call(composer.updateScheduled,21,rep,{content:'not allowed'},own)).status,403);
  assert.equal((await call(composer.cancelScheduled,21,rep,{},own)).status,200);
  assert.equal((await call(composer.deliverDue,21,rep)).status,403);
  await db.query("UPDATE business_members SET role='reply' WHERE id=1");
  const due=await call(composer.deliverDue,21,rep);assert.equal(due.status,200);assert.deepEqual(due.body,{delivered:0,failed:0});
  assert.equal((await call(composer.deliverDue,22,rep)).status,403);
  runtimeDb=null;
  console.log('PASS exact old alias bypass rejected, dual scope/role/current link, native mapping locks, actual staged canonical schedule AAD/due scope; synthetic only');
 }finally{if(competitor)await competitor.close();await db.close();}
}
main().catch(e=>{console.error(e.code||e.name,e.message);process.exitCode=1;});
