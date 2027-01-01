'use strict';
// Offline atomic coordinator plus private independently installed authority.
// No route, CLI, policy installer, key generation or provider call.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os');
const keyring=require('../utils/encryptionKeyring');
const LIVE_ATOMIC_ERASURE_V2_COHORT_APPROVED=false;
const CONTRACT='atomic-message-shadow-v1',MAX_ROWS=500,MAX_SOURCE_BYTES=64*1024*1024;
const SHA=/^[a-f0-9]{64}$/,SAFE_ID=/^[A-Za-z0-9_]{1,63}$/;
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const definitions=[
 {source:'messages',shadow:'message_content_envelopes',fk:'message_id',module:'primaryMessageContentEncryption',method:'ownerRun',switches:['STAGE_PRIMARY_MESSAGES','READ_PRIMARY_MESSAGES','PRIMARY_MESSAGE_CUTOVER_APPROVED']},
 {source:'message_edit_history',shadow:'message_edit_history_envelopes',fk:'history_id',module:'messageEditHistoryEncryption',method:'ownerRun',switches:['STAGE_MESSAGE_EDIT_HISTORY','READ_MESSAGE_EDIT_HISTORY','EDIT_HISTORY_CUTOVER_APPROVED']},
 {source:'scheduled_messages',shadow:'scheduled_message_content_envelopes',fk:'scheduled_message_id',module:'scheduledMessageContentEncryption',method:'ownerRun',switches:['STAGE_SCHEDULED_MESSAGES','READ_SCHEDULED_MESSAGES','SCHEDULED_MESSAGE_CUTOVER_APPROVED']},
 {source:'message_notification_outbox',shadow:'message_notification_outbox_envelopes',fk:'outbox_id',module:'messageNotificationOutboxEncryption',method:'ownerRun',switches:['STAGE_MESSAGE_NOTIFICATION_OUTBOX','READ_MESSAGE_NOTIFICATION_OUTBOX','MESSAGE_NOTIFICATION_OUTBOX_CUTOVER_APPROVED']},
 {source:'guest_profile_chat_inbound',shadow:'guest_inbound_body_envelopes',fk:'session_id',module:'guestInboundBodyEncryption',method:'ownerRun',switches:['STAGE_GUEST_INBOUND_BODY','READ_GUEST_INBOUND_BODY','GUEST_INBOUND_CUTOVER_APPROVED']},
 {source:'chat_message_queue',inline:['message_encrypted','message_encryption_version'],set:'message_encrypted=$6,message_encryption_version=2',module:'guestMessageQueueEncryption',method:'ownerRun',switches:['STAGE_GUEST_MESSAGE_QUEUE','READ_GUEST_MESSAGE_QUEUE','GUEST_MESSAGE_QUEUE_CUTOVER_APPROVED']},
 {source:'guest_profile_chat_messages',inline:['message_encrypted','message_encryption_version'],set:'message_encrypted=$3,message_encryption_version=$4',module:'guestProfileMessageEncryption',method:'runBatch',switches:['STAGE_GUEST_PROFILE_MESSAGES','READ_GUEST_PROFILE_MESSAGES']},
 {source:'notifications',shadow:'new_message_notification_envelopes',fk:'notification_id',filter:"type='new_message'",module:'newMessageNotificationEncryption',method:'ownerRun',switches:['STAGE_NEW_MESSAGE_NOTIFICATIONS','READ_NEW_MESSAGE_NOTIFICATIONS','NEW_MESSAGE_NOTIFICATION_CUTOVER_APPROVED']},
 {source:'restaurant_support_case_messages',inline:['message_encrypted','translated_message_encrypted','translated_message_present','message_encryption_version'],set:'message_encrypted=$3,translated_message_encrypted=$4,translated_message_present=$5,message_encryption_version=$6',module:'restaurantSupportMessageEncryption',method:'runBatch',switches:['STAGE_RESTAURANT_SUPPORT_MESSAGES','READ_RESTAURANT_SUPPORT_MESSAGES']},
 {source:'msg_support_transcripts',shadow:'support_transcript_content_envelopes',fk:'transcript_id',limit:10,module:'supportTranscriptContentEncryption',method:'ownerRun',switches:['STAGE_SUPPORT_TRANSCRIPTS','READ_SUPPORT_TRANSCRIPTS','SUPPORT_TRANSCRIPT_CUTOVER_APPROVED']},
];
const families=Object.freeze(definitions.map(d=>Object.freeze({...d,limit:d.limit||100,inline:Object.freeze(d.inline||[]),switches:Object.freeze(d.switches)})));
const relationNames=Object.freeze([...new Set(['users','_migrations',...families.flatMap(f=>[f.source,...(f.shadow?[f.shadow]:[])])])].sort());
const modules=Object.freeze(Object.fromEntries(families.map(f=>[f.source,require('../security/'+f.module)])));
const refusals=new WeakSet();
function refuse(code){const e=Object.assign(Error('Atomic message shadow operation refused'),{code:'atomic_message_shadow_'+code});refusals.add(e);throw e;}
function need(b,code='refused'){if(!b)refuse(code);}
function exactObject(input,fields){
 need(input&&typeof input==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(input))&&Reflect.ownKeys(input).length===fields.length&&
  fields.every(k=>{const d=Object.getOwnPropertyDescriptor(input,k);return d?.enumerable&&Object.hasOwn(d,'value');}),'invalid_input');
 return input;
}
function n(value){
 need((typeof value==='number'||typeof value==='string')&&/^\d+$/.test(String(value))&&Number.isSafeInteger(Number(value))&&Number(value)>=0,'invalid_count');
 return Number(value);
}
function pinnedEnv(env,expectedKeyId){
 need(env&&typeof env==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(env)),'invalid_keyring');
 const result=Object.create(null);
 for(const k of ['ENCRYPTION_KEY','OXSTEED_KEK','OXSTEED_DEK_KEYRING']){
  const d=Object.getOwnPropertyDescriptor(env,k);need(d&&Object.hasOwn(d,'value')&&typeof d.value==='string'&&d.value.length>0,'invalid_keyring');result[k]=d.value;
 }
 let loaded;
 try{
  need(/^[a-fA-F0-9]{64}$/.test(result.ENCRYPTION_KEY)&&/^[a-fA-F0-9]{64}$/.test(result.OXSTEED_KEK)&&
   result.ENCRYPTION_KEY.toLowerCase()!==result.OXSTEED_KEK.toLowerCase(),'invalid_keyring');
  loaded=keyring.loadKeyring(result);
  need(loaded.mode==='explicit-wrapped'&&loaded.kekSource==='OXSTEED_KEK'&&typeof expectedKeyId==='string'&&
   loaded.activeByPurpose.get('messaging')?.keyId===expectedKeyId&&!expectedKeyId.includes('bootstrap'),'invalid_keyring');
  return Object.freeze(result);
 }catch(e){if(refusals.has(e))throw e;refuse('invalid_keyring');}
 finally{if(loaded)for(const entry of loaded.keys.values())entry.dek.fill(0);}
}
function assertGatesOff(){
 for(const f of families){const m=modules[f.source];need(typeof m[f.method]==='function'&&f.switches.every(k=>m[k]===false),'source_gate_changed');}
}
// Only a disposable socket-only fixture whose data directory is inside
// an explicitly named canonical private temp directory can reach the core.
// The separate installed-owner entry requires independent signed authority;
// no fixture flag, supplied approval bool, environment or DBA role authorizes it.
function fixtureScope(input){
 const s=exactObject(input,['databaseName','roleName','dataDirectory','schemaMigrationCount','migrationCatalogSha256']);
 need(s.databaseName==='atomic_message_shadow_fixture'&&['fixture','fixture_tls'].includes(s.roleName)&&SAFE_ID.test(s.roleName)&&
  typeof s.dataDirectory==='string'&&path.isAbsolute(s.dataDirectory)&&path.basename(s.dataDirectory)==='data'&&
  /^ox-atomic-message-shadow-[A-Za-z0-9]+$/.test(path.basename(path.dirname(s.dataDirectory)))&&
  Number.isSafeInteger(s.schemaMigrationCount)&&s.schemaMigrationCount>0&&s.schemaMigrationCount<=10000&&SHA.test(s.migrationCatalogSha256),'fixture_scope');
 const dir=path.dirname(s.dataDirectory),st=fs.lstatSync(dir);
 need(path.dirname(dir)===fs.realpathSync(os.tmpdir())&&dir===fs.realpathSync(dir)&&st.isDirectory()&&st.uid===process.getuid()&&(st.mode&0o777)===0o700&&
  fs.realpathSync(s.dataDirectory)===s.dataDirectory,'fixture_scope');
 return Object.freeze({...s});
}
async function settings(c){
 for(const q of ["SET LOCAL statement_timeout='30s'","SET LOCAL lock_timeout='3s'","SET LOCAL idle_in_transaction_session_timeout='30s'",
  "SET LOCAL row_security=off","SET LOCAL search_path TO pg_catalog, public, pg_temp","SET LOCAL TIME ZONE 'UTC'","SET LOCAL DateStyle TO 'ISO, YMD'"])await c.query(q);
}
function verifyPoolTarget(pool,s){
 const o=pool?.options, socket=path.join(path.dirname(s.dataDirectory),'socket');
 need(pool&&typeof pool.connect==='function'&&o&&o.host===socket&&fs.realpathSync(socket)===socket&&
  o.database===s.databaseName&&o.user===s.roleName&&o.ssl===false&&(!o.connectionString)&&
  Number.isInteger(o.port)&&o.port>1024&&o.port<=65535,'fixture_scope');
}
async function proveIdentity(c,s,isolation,readOnly,target){
 const {rows}=await c.query(`SELECT current_database() db,current_user role,session_user login,pg_backend_pid() pid,
  host(inet_server_addr()) addr,inet_server_port() port,(SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid()) tls_in_use,(SELECT version FROM pg_catalog.pg_stat_ssl WHERE pid=pg_backend_pid()) tls_version,current_setting('listen_addresses') listen,current_setting('data_directory') datadir,
  current_setting('transaction_isolation') isolation,current_setting('transaction_read_only') ro,current_setting('row_security') rls,
  pg_is_in_recovery() recovery,current_setting('server_version_num')::int version,current_setting('search_path') path,pg_my_temp_schema()::int temp_schema`);
 need(rows.length===1&&rows[0].db===s.databaseName&&rows[0].role===s.roleName&&rows[0].login===s.roleName&&(target?.transport==='private-docker-tls'||target?.transport==='synthetic-loopback-tls'?rows[0].addr===target.host&&rows[0].port===target.port&&rows[0].tls_in_use===true&&['TLSv1.2','TLSv1.3'].includes(rows[0].tls_version):rows[0].addr===null&&rows[0].listen===''&&rows[0].tls_in_use===false&&rows[0].tls_version===null)&&
  rows[0].datadir===s.dataDirectory&&rows[0].recovery===false&&rows[0].version>=160000&&rows[0].version<170000&&rows[0].temp_schema===0&&
  (!isolation||(rows[0].isolation===isolation&&rows[0].rls==='off'&&rows[0].ro===(readOnly?'on':'off')&&rows[0].path==='pg_catalog, public, pg_temp'))&&
  Number.isSafeInteger(rows[0].pid)&&rows[0].pid>0,'fixture_scope');
 return rows[0].pid;
}
async function proveScope(c,s,isolation,readOnly=false,target){
 const pid=await proveIdentity(c,s,isolation,readOnly,target);
 const catalog=(await c.query(`SELECT filename,status,checksum FROM public._migrations ORDER BY filename COLLATE "C" LIMIT $1`,[s.schemaMigrationCount+1])).rows;
 need(catalog.length===s.schemaMigrationCount&&new Set(catalog.map(x=>x.filename)).size===catalog.length&&
  catalog.every(x=>typeof x.filename==='string'&&/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,255}\.sql$/.test(x.filename)&&x.status==='applied'&&(x.checksum===null||SHA.test(x.checksum)))&&
  sha(JSON.stringify(catalog.map(x=>[x.filename,x.status,x.checksum])))===s.migrationCatalogSha256,'catalog_changed');
 const relations=(await c.query(`SELECT c.relname,c.relkind,c.relpersistence FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname COLLATE "C"`,[relationNames])).rows;
 need(relations.length===relationNames.length&&relations.every((x,i)=>x.relname===relationNames[i]&&x.relkind==='r'&&x.relpersistence==='p'),'catalog_changed');
 return pid;
}
async function lockAll(c){
 // Exclusive writer fence for every source/shadow table. Parent users and
 // migration catalog are also stabilized; no source/shadow lock is dropped
 // between family callbacks. Deterministic lock order, no skip-locked.
 await c.query('LOCK TABLE public._migrations, public.users IN SHARE MODE');
 await c.query('LOCK TABLE '+relationNames.filter(t=>!['users','_migrations'].includes(t)).map(t=>'public.'+t).join(', ')+' IN SHARE ROW EXCLUSIVE MODE');
}
function rawExpr(f){return f.inline.length?"(to_jsonb(t)-ARRAY["+f.inline.map(k=>"'"+k+"'").join(',')+"]::text[])":'to_jsonb(t)';}
function filter(f,alias=''){return f.filter?' WHERE '+(alias?alias+'.':'')+f.filter:'';}
function inlineCondition(f){
 const missing=f.inline.map(k=>k+' IS NULL').join(' AND ');
 let present='message_encryption_version=2 AND message_encrypted IS NOT NULL';
 if(f.source==='restaurant_support_case_messages')present+=' AND translated_message_present IS NOT NULL AND translated_message_present=(translated_message IS NOT NULL) AND translated_message_present=(translated_message_encrypted IS NOT NULL)';
 return {missing,present};
}
async function censusFamily(c,f){
 const {rows:[total]}=await c.query('SELECT count(*)::text n FROM (SELECT id FROM public.'+f.source+filter(f)+' LIMIT '+(f.limit+1)+') bounded');
 const sourceRows=n(total?.n);need(sourceRows<=f.limit,'count_cap');
 let shadowRows;
 if(f.shadow){
  const {rows:[count]}=await c.query('SELECT count(*)::text n FROM (SELECT '+f.fk+' FROM public.'+f.shadow+' LIMIT '+(f.limit+1)+') bounded');
  shadowRows=n(count?.n);need(shadowRows<=sourceRows,'orphan_or_partial');
  const {rows:[orphan]}=await c.query('SELECT count(*)::text n FROM public.'+f.shadow+' e LEFT JOIN public.'+f.source+' t ON t.id=e.'+f.fk+
   (f.filter?' AND t.'+f.filter:'')+' WHERE t.id IS NULL');
  need(n(orphan?.n)===0,'orphan_or_partial');
 }else{
  const {missing,present}=inlineCondition(f);
  const {rows:[count]}=await c.query('SELECT count(*) FILTER(WHERE ('+present+'))::text n,count(*) FILTER(WHERE ('+missing+'))::text missing FROM public.'+f.source);
  shadowRows=n(count?.n);need(shadowRows+n(count?.missing)===sourceRows,'orphan_or_partial');
 }
 // Bounded source row count and total bytes before hashing; no plaintext or
 // row IDs leave this SQL. Full row digest detects source/metadata changes.
 const expr=rawExpr(f),where=filter(f,'t');
 const {rows:[bytes]}=await c.query('SELECT coalesce(sum(octet_length(('+expr+')::text)),0)::text n FROM public.'+f.source+' t'+where);
 const sourceBytes=n(bytes?.n);need(sourceBytes<=MAX_SOURCE_BYTES,'byte_cap');
 const {rows:[digest]}=await c.query("SELECT encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(("+expr+")::text,'UTF8')),'hex'),'' ORDER BY t.id),''),'UTF8')),'hex') digest FROM public."+f.source+' t'+where);
 need(SHA.test(digest?.digest),'invalid_census');
 return Object.freeze({sourceRows,shadowRows,sourceBytes,sourceDigest:digest.digest});
}
async function censusAll(c){
 const result=Object.create(null);let rows=0,bytes=0;
 for(const f of families){
  const p=await censusFamily(c,f);rows+=p.sourceRows;bytes+=p.sourceBytes;
  need(rows<=MAX_ROWS&&bytes<=MAX_SOURCE_BYTES,'aggregate_cap');result[f.source]=p;
 }
 return Object.freeze(result);
}
function canonicalCensus(input){
 exactObject(input,families.map(f=>f.source));const result=Object.create(null);let rows=0,bytes=0;
 for(const f of families){
  const p=exactObject(input[f.source],['sourceRows','shadowRows','sourceBytes','sourceDigest']);
  need([p.sourceRows,p.shadowRows,p.sourceBytes].every(x=>Number.isSafeInteger(x)&&x>=0)&&p.shadowRows===0&&p.sourceRows<=f.limit&&
   p.sourceBytes<=MAX_SOURCE_BYTES&&SHA.test(p.sourceDigest),'invalid_census');
  rows+=p.sourceRows;bytes+=p.sourceBytes;need(rows<=MAX_ROWS&&bytes<=MAX_SOURCE_BYTES,'aggregate_cap');
  result[f.source]=Object.freeze({sourceRows:p.sourceRows,shadowRows:p.shadowRows,sourceBytes:p.sourceBytes,sourceDigest:p.sourceDigest});
 }
 return Object.freeze(result);
}
function equalCensus(actual,expected,filled=false){
 for(const f of families){
  const a=actual[f.source],e=expected[f.source];
  need(a.sourceRows===e.sourceRows&&a.sourceDigest===e.sourceDigest&&a.sourceBytes===e.sourceBytes&&
   a.shadowRows===(filled?e.sourceRows:e.shadowRows),'census_changed');
 }
}
function guarded(c,f,mode){
 const wrapper=Object.freeze({query:async(sql,params)=>{
  need(typeof sql==='string'&&!sql.includes(';')&&!sql.includes('--')&&!sql.includes('/*'),'sql_not_allowlisted');
  const q=sql.trim().replace(/\s+/g,' ');
  if(/^SELECT\b/i.test(q))return c.query(sql,params);
  need(mode==='backfill','sql_not_allowlisted');
  if(f.shadow)need(new RegExp('^INSERT INTO '+f.shadow+'\\s*\\(').test(q)&&! /\bON CONFLICT\b/i.test(q),'sql_not_allowlisted');
  else{
   const normalized=q.replace(/\s*,\s*/g,',').replace(/\s*=\s*/g,'=');
   need(normalized.startsWith('UPDATE '+f.source+' SET '+f.set+' WHERE '),'sql_not_allowlisted');
  }
  return c.query(sql,params);
 }});
 return {db:wrapper,transaction:async(db,fn)=>{need(db===wrapper&&typeof fn==='function','sql_not_allowlisted');return fn(wrapper);}};
}
async function runFamily(c,f,mode,pinned,keyId,count){
 const {db,transaction}=guarded(c,f,mode),m=modules[f.source],options={db,transaction,env:pinned,limit:f.limit};
 if(f.source==='restaurant_support_case_messages')options.verify=mode==='verify';else options.mode=mode;
 const r=await m[f.method](options),wanted=mode==='backfill'?'staged':'verified';
 need(r&&r.scanned===count&&r[wanted]===count&&r.activeKeyId===keyId,'family_incomplete');
 // All other status counters must be known nonnegative zero: no skipped,
 // erased/ambiguous/oversize/nonpositive/missing/rotated or redacted row.
 for(const [k,v] of Object.entries(r)){
  if(['scanned',wanted,'activeKeyId','nextAfterId'].includes(k))continue;
  need(n(v)===0,'family_incomplete');
 }
 return count;
}
async function verifyWrites(c,expected,mode){
 const writes=(await c.query(`SELECT schemaname,relname,n_tup_ins::text ins,n_tup_upd::text upd,n_tup_del::text del
  FROM pg_stat_xact_user_tables WHERE n_tup_ins<>0 OR n_tup_upd<>0 OR n_tup_del<>0`)).rows;
 if(mode==='verify'){need(writes.length===0,'unexpected_write');return;}
 const allowed=new Map(families.map(f=>[f.shadow||f.source,{ins:f.shadow?expected[f.source].sourceRows-expected[f.source].shadowRows:0,
  upd:f.shadow?0:expected[f.source].sourceRows-expected[f.source].shadowRows,del:0}]));
 for(const w of writes){const a=allowed.get(w.relname);need(w.schemaname==='public'&&a&&n(w.ins)===a.ins&&n(w.upd)===a.upd&&n(w.del)===0,'unexpected_write');allowed.delete(w.relname);}
 need([...allowed.values()].every(x=>x.ins===0&&x.upd===0),'write_census_mismatch');
}
function createJournal(dir,intent){
 need(typeof dir==='string'&&path.isAbsolute(dir)&&dir===fs.realpathSync(dir),'journal_refused');
 const st=fs.lstatSync(dir);need(st.isDirectory()&&st.uid===process.getuid()&&(st.mode&0o7777)===0o700,'journal_refused');
 const file=path.join(dir,'atomic-message-shadow-'+intent+'.jsonl'),lock=path.join(dir,'atomic-message-shadow.lock');
 let fd,d,lf,phase='new',lockIdentity;
 function proveDir(){const now=fs.lstatSync(dir);need(now.ino===st.ino&&now.dev===st.dev&&dir===fs.realpathSync(dir),'journal_refused');}
 function proveLock(){
  proveDir();const atPath=fs.lstatSync(lock),held=fs.fstatSync(lf);
  need(held.isFile()&&held.nlink===1&&held.uid===process.getuid()&&(held.mode&0o7777)===0o600&&
   held.ino===lockIdentity.ino&&held.dev===lockIdentity.dev&&held.ino===atPath.ino&&held.dev===atPath.dev,'journal_refused');
 }
 function releaseLock(){proveLock();fs.unlinkSync(lock);fs.fsyncSync(d);}
 try{
  d=fs.openSync(dir,fs.constants.O_RDONLY|fs.constants.O_DIRECTORY|fs.constants.O_NOFOLLOW);
  const pin=fs.fstatSync(d);need(pin.dev===st.dev&&pin.ino===st.ino,'journal_refused');
  // Single global intent fence, not just one file per digest. An ambiguous
  // or crash-interrupted operation retains this lock across process restarts.
  lf=fs.openSync(lock,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
  fs.fchmodSync(lf,0o600);lockIdentity=fs.fstatSync(lf);
  fs.writeFileSync(lf,JSON.stringify({contract:CONTRACT,intent})+'\n');fs.fsyncSync(lf);fs.fsyncSync(d);
  fd=fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
  fs.fchmodSync(fd,0o600);
  const append=(state)=>{
   const allowed={new:['reserved'],reserved:['commit-entering','aborted','ambiguous'],'commit-entering':['committed','ambiguous'],committed:['verified','ambiguous']};
   need(allowed[phase]?.includes(state),'journal_refused');proveLock();
   const before=fs.fstatSync(fd),atPath=fs.lstatSync(file);
   need(before.isFile()&&before.uid===process.getuid()&&before.nlink===1&&(before.mode&0o7777)===0o600&&before.ino===atPath.ino&&before.dev===atPath.dev,'journal_refused');
   fs.writeFileSync(fd,JSON.stringify({contract:CONTRACT,state})+'\n');fs.fsyncSync(fd);fs.fsyncSync(d);phase=state;
  };
  append('reserved');
  return Object.freeze({append,close:()=>{
   try{if(['aborted','verified'].includes(phase))releaseLock();}finally{fs.closeSync(fd);fs.closeSync(lf);fs.closeSync(d);}
  }});
 }catch(_){
  // A repeated intent already has a durable journal. If this invocation
  // acquired only the fresh global lock, it may release exactly that lock.
  // Anything ambiguous after journal creation retains the lock.
  if(fd===undefined&&lf!==undefined&&lockIdentity)try{releaseLock();}catch(__){}
  if(fd!==undefined)fs.closeSync(fd);if(lf!==undefined)fs.closeSync(lf);if(d!==undefined)fs.closeSync(d);
  refuse('journal_refused_or_replay');
 }
}
async function readAtomicMessageShadowFixtureCensus({pool,scope}={}){
 let c,tx=false;
 try{
  const s=fixtureScope(scope);assertGatesOff();verifyPoolTarget(pool,s);
  c=await pool.connect();await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');tx=true;
  await settings(c);await proveScope(c,s,'repeatable read',true);const result=await censusAll(c);
  await c.query('ROLLBACK');tx=false;return result;
 }catch(e){if(refusals.has(e))throw e;refuse('census_refused');}
 finally{if(c){if(tx)try{await c.query('ROLLBACK');}catch(_){}try{c.release(true);}catch(_){refuse('census_refused');}}}
}
async function runAtomicMessageShadowFixture(input){return runAtomicCore(input,null);}
async function runAtomicCore(input,authority){
 let c,reader,journal,tx=false,entered=false,readTx=false;
 try{
  const {pool,scope,expectedCensus,env,expectedMessagingKeyId,journalDirectory}=exactObject(input,['pool','scope','expectedCensus','env','expectedMessagingKeyId','journalDirectory']);
  const s=authority?authority.scope:fixtureScope(scope),expected=canonicalCensus(expectedCensus),pinned=pinnedEnv(env,expectedMessagingKeyId);
  assertGatesOff();if(!authority){verifyPoolTarget(pool,s);
  need(path.dirname(journalDirectory)===path.dirname(s.dataDirectory)&&path.basename(journalDirectory)==='journal','journal_refused');}
  else await authority.check('reserve',null);
  const intent=authority?authority.intent:sha(JSON.stringify({contract:CONTRACT,scope:s,expected,expectedMessagingKeyId}));
  journal=createJournal(journalDirectory,intent);
  c=await pool.connect();await proveIdentity(c,s,null,false,authority?.target);if(authority)await authority.check('connected',c);
  await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');tx=true;
  // No snapshot-taking SELECT before locks: the approved census snapshot
  // must be established only after all source/shadow writers are excluded.
  await settings(c);await lockAll(c);const firstPid=await proveScope(c,s,'serializable',false,authority?.target);
  if(authority)await authority.check('locked',c);
  equalCensus(await censusAll(c),expected);
  const reports=[];
  for(const f of families){const e=expected[f.source],count=e.sourceRows-e.shadowRows;
   const staged=await runFamily(c,f,'backfill',pinned,expectedMessagingKeyId,count);
   reports.push({family:f.source,total:e.sourceRows,staged,verified:0});
  }
  equalCensus(await censusAll(c),expected,true);
  // All ten families authenticated in same transaction before committing.
  for(const f of families)await runFamily(c,f,'verify',pinned,expectedMessagingKeyId,expected[f.source].sourceRows);
  await c.query('SET CONSTRAINTS ALL IMMEDIATE');equalCensus(await censusAll(c),expected,true);
  await verifyWrites(c,expected,'backfill');need(await proveScope(c,s,'serializable',false,authority?.target)===firstPid,'fixture_scope');assertGatesOff();
  // Fsync before COMMIT; from this point any uncertain outcome is a
  // reconciliation-required state, no automatic retry or replay.
  if(authority)await authority.check('precommit',c);
  journal.append('commit-entering');entered=true;
  await c.query('COMMIT');tx=false;journal.append('committed');
  c.release(true);c=null;
  // Fresh physical connection, verify-only SQL facade and no xact writes.
  // The existing owner verifier uses row-locking SELECT FOR UPDATE, so PG
  // read-only mode cannot be used; no mutating query is admitted.
  reader=await pool.connect();await proveIdentity(reader,s,null,false,authority?.target);if(authority)await authority.check('readback-connected',reader);
  await reader.query('BEGIN ISOLATION LEVEL REPEATABLE READ');readTx=true;
  await settings(reader);await lockAll(reader);const secondPid=await proveScope(reader,s,'repeatable read',false,authority?.target);
  need(secondPid!==firstPid,'readback_not_independent');
  equalCensus(await censusAll(reader),expected,true);
  for(const f of families){const verifiedCount=await runFamily(reader,f,'verify',pinned,expectedMessagingKeyId,expected[f.source].sourceRows);
   reports.find(r=>r.family===f.source).verified=verifiedCount;}
  await verifyWrites(reader,expected,'verify');equalCensus(await censusAll(reader),expected,true);
  need(await proveScope(reader,s,'repeatable read',false,authority?.target)===secondPid,'fixture_scope');assertGatesOff();
  if(authority)await authority.check('readback-verified',reader);
  await reader.query('ROLLBACK');readTx=false;reader.release(true);reader=null;
  journal.append('verified');
  return Object.freeze({contract:CONTRACT,reports:Object.freeze(reports.map(Object.freeze)),totalVerified:reports.reduce((n,r)=>n+r.verified,0),
   atomicOneCommit:true,independentPhysicalReadback:true,sourceRecordsUnchanged:true,allMessageGatesOff:true,
   actualOwnerAuthorized:!!authority&&!authority.synthetic,productionChanged:!!authority&&!authority.synthetic,fixtureOnly:!authority||authority.synthetic});
 }catch(e){
  // Before commit entry any write is still within the one transaction.
  // Once entry occurred never issue an automatic write retry or report a
  // failed readback as a known absent commit.
  if(c&&tx&&!entered){try{await c.query('ROLLBACK');tx=false;}catch(_){entered=true;}}
  if(journal){try{journal.append(entered?'ambiguous':'aborted');}catch(_){}}
  if(entered)refuse('reconciliation_required');
  if(refusals.has(e))throw e;refuse('fixture_refused');
 }finally{
  let cleanupFailed=false;
  if(reader){if(readTx)try{await reader.query('ROLLBACK');}catch(_){cleanupFailed=true;}try{reader.release(true);}catch(_){cleanupFailed=true;}}
  if(c)try{c.release(true);}catch(_){cleanupFailed=true;}
  if(journal)try{journal.close();}catch(_){cleanupFailed=true;}
  if(cleanupFailed)refuse(entered?'reconciliation_required':'fixture_refused');
 }
}
async function runLiveAtomicMessageShadowBackfill(input){
 // Historical atomic receipt semantics were V1; a general owner
 // authorization may not reopen a now-disabled source maintenance cohort.
 // Keep the private installed authority path closed until the exact V2
 // reconciliation contract and independent family gates are reviewed.
 const gates=require('../security/messageOwnerMaintenanceGates');
 const primary=modules.messages;
 if(!LIVE_ATOMIC_ERASURE_V2_COHORT_APPROVED||!gates.PRIMARY_MESSAGE_OWNER_MAINTENANCE_APPROVED
   ||!gates.MESSAGE_EDIT_HISTORY_OWNER_MAINTENANCE_APPROVED
   ||!gates.SCHEDULED_MESSAGE_OWNER_MAINTENANCE_APPROVED
   ||!gates.MESSAGE_NOTIFICATION_OUTBOX_OWNER_MAINTENANCE_APPROVED
   ||!gates.NEW_MESSAGE_NOTIFICATION_OWNER_MAINTENANCE_APPROVED
   ||!gates.primaryOwnerMaintenanceEnabled(primary.PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2&&primary.PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2_APPROVED))
  throw Object.assign(Error('Atomic message owner operation refused'),{code:'atomic_message_owner_refused'});
 const adapter=require('./atomicMessageOwnerAuthority.cjs');
 return adapter.runInstalled(input,runAtomicCore);
}
async function runSyntheticOwnerAtomicMessageShadowBackfill(input,policy){
 const adapter=require('./atomicMessageOwnerAuthority.cjs');
 return adapter.runSynthetic(input,policy,runAtomicCore,fixtureScope,verifyPoolTarget);
}
module.exports=Object.freeze({readAtomicMessageShadowFixtureCensus,runAtomicMessageShadowFixture,runLiveAtomicMessageShadowBackfill,runSyntheticOwnerAtomicMessageShadowBackfill});
