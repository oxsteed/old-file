'use strict';
const crypto=require('node:crypto'),{performance}=require('node:perf_hooks');
const gate=require('./mobilePushTokenActivation');
const {loadKeyring,deriveBootstrapDek,PURPOSES,classifyCiphertext,_internals}=require('../utils/encryptionKeyring');
const {PUSH_CONTEXT,hashPushToken}=require('./usableSecrets');
const MAX=4096,MAX_CIPHER=24000,UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const fail=()=>Error('Mobile push token unavailable');
const need=x=>{if(!x)throw fail();};
const uuid=x=>{need(typeof x==='string'&&UUID.test(x));return x;};
function valid(token){need(typeof token==='string'&&token.length>0&&token.length<=MAX&&!token.includes('\0')&&Buffer.from(token,'utf8').toString('utf8')===token&&token.trim()===token);return token;}
function prepare(env=process.env){
 try{
  const pinned={OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY},ring=loadKeyring(pinned),active=ring.activeByPurpose.get('tokens');
  need(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&!active.keyId.includes('bootstrap'));
  const roots=[pinned.OXSTEED_KEK,pinned.ENCRYPTION_KEY].filter(Boolean).map(x=>{need(typeof x==='string'&&/^[a-f0-9]{64}$/i.test(x.trim()));return Buffer.from(x.trim(),'hex');});
  need(roots.length===1||!roots[0].equals(roots[1]));
  const seen=new Set();for(const k of ring.keys.values()){const h=k.dek.toString('hex');need(!seen.has(h)&&!roots.some(root=>root.equals(k.dek)));seen.add(h);}
  need(!roots.some(root=>PURPOSES.some(p=>deriveBootstrapDek(root,p).equals(active.dek))));
  return {ring,active:active.keyId,env:pinned};
 }catch{throw fail();}
}
function owner(row,expected){need(uuid(row.user_id)===uuid(expected)&&uuid(row.id)&&['apns','fcm'].includes(row.provider));}
function read(row,expected,keys=prepare()){
 try{
  owner(row,expected);need(typeof row.token_encrypted==='string'&&row.token_encrypted.length<=MAX_CIPHER&&typeof row.token_hash==='string'&&/^[a-f0-9]{64}$/.test(row.token_hash));
  const p=classifyCiphertext(row.token_encrypted);need(p.format==='v2'&&p.wellFormed&&keys.ring.keys.get(p.keyId)?.purpose==='tokens');
  const token=valid(_internals.decryptWithKeyring(keys.ring,row.token_encrypted,PUSH_CONTEXT(expected),keys.env));
  need(crypto.timingSafeEqual(Buffer.from(hashPushToken(token),'hex'),Buffer.from(row.token_hash,'hex')));
  return {token,current:p.keyId===keys.active};
 }catch{throw fail();}
}
function issue(token,userId,keys=prepare()){
 try{
  uuid(userId);valid(token);
  const ciphertext=_internals.encryptWithKeyring(keys.ring,token,PUSH_CONTEXT(userId)),hash=hashPushToken(token);
  need(classifyCiphertext(ciphertext).keyId===keys.active&&_internals.decryptWithKeyring(keys.ring,ciphertext,PUSH_CONTEXT(userId),keys.env)===token);
  return {ciphertext,hash};
 }catch{throw fail();}
}
function snapshot(row,expected){owner(row,expected);need(typeof row.token_hash==='string'&&/^[a-f0-9]{64}$/.test(row.token_hash)&&typeof row.token_encrypted==='string'&&row.token_encrypted.length<=MAX_CIPHER);return [row.id,expected,row.provider,row.token_hash,row.token_encrypted];}
const EXACT='id=$1 AND user_id=$2 AND provider=$3 AND token_hash=$4 AND token_encrypted=$5 AND enabled IS TRUE';
async function stillCurrent(db,row,expected){
 const result=await db.query('SELECT 1 FROM public.mobile_push_tokens WHERE '+EXACT,snapshot(row,expected));
 return result.rows.length===1;
}
async function disableCurrent(db,row,expected,reason){
 // No stale network response can disable an ownership move or fresh
 // re-registration, which always creates a fresh randomized envelope.
 const args=snapshot(row,expected);
 const result=await db.query('UPDATE public.mobile_push_tokens SET enabled=FALSE,disabled_at=NOW(),updated_at=NOW(),device=device||$6::jsonb WHERE '+EXACT,[...args,JSON.stringify({disabledReason:reason})]);
 need(result.rowCount===0||result.rowCount===1);return result.rowCount===1;
}
async function verifyAll(pool,{batchSize=100,maxRows=5000,maxDurationMs=120000,env}={}){
 need(gate.ownerProof);need(Number.isSafeInteger(batchSize)&&batchSize>=1&&batchSize<=200&&Number.isSafeInteger(maxRows)&&maxRows>=1&&maxRows<=5000&&Number.isSafeInteger(maxDurationMs)&&maxDurationMs>=1&&maxDurationMs<=120000);
 let client,open=false;
 try{
  const keys=prepare(env);client=await pool.connect();
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');open=true;
  await client.query("SET LOCAL statement_timeout='5s'");await client.query("SET LOCAL lock_timeout='1s'");await client.query('SET LOCAL row_security=off');
  const {rows:[posture]}=await client.query(`SELECT current_setting('transaction_read_only')='on' AND current_setting('row_security')='off' AND current_setting('transaction_isolation')='repeatable read' AND current_setting('session_replication_role')='origin' AS snapshot,
    current_user=session_user AND rolcanlogin AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
     AND NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid='public.mobile_push_tokens'::regclass AND pg_has_role(r.oid,c.relowner,'MEMBER')) AS restricted FROM pg_roles r WHERE rolname=current_user`);
  need(posture?.snapshot===true&&posture.restricted===true);
  const {rows:[schema]}=await client.query(`SELECT c.relkind='r' AND c.relpersistence='p' AND NOT EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid OR inhrelid=c.oid) AS ordinary,
    EXISTS(SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey) WHERE i.indrelid=c.oid AND i.indisprimary AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnkeyatts=1 AND a.attname='id' AND a.atttypid='uuid'::regtype) AS pk,
    EXISTS(SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=i.indkey[0] WHERE i.indrelid=c.oid AND i.indisunique AND i.indisvalid AND i.indisready AND i.indnkeyatts=1 AND i.indnatts=1 AND a.attname='token_hash' AND pg_get_expr(i.indpred,i.indrelid)='(token_hash IS NOT NULL)') AS hash_unique
    FROM pg_class c WHERE c.oid='public.mobile_push_tokens'::regclass`);
  need(schema&&Object.values(schema).every(x=>x===true));
  const {rows:[total]}=await client.query('SELECT count(*)::text AS n FROM public.mobile_push_tokens');need(/^\d+$/.test(total.n));
  const report={checked:0,current:0,retired:0,legacyPlaintext:0,invalid:0,complete:false,ready:false};
  const deadline=performance.now()+maxDurationMs;let cursor=null;
  while(report.checked<maxRows&&performance.now()<deadline){
   const size=Math.min(batchSize,maxRows-report.checked);
   const {rows}=await client.query(`SELECT id,user_id,provider,token_hash,token IS NOT NULL AS legacy,
        CASE WHEN octet_length(token_encrypted)<=${MAX_CIPHER} THEN token_encrypted END AS token_encrypted
     FROM public.mobile_push_tokens WHERE ($1::uuid IS NULL OR id>$1::uuid) ORDER BY id LIMIT $2`,[cursor,size+1]);
   for(const row of rows.slice(0,size)){
    if(performance.now()>=deadline)break;need(cursor===null||uuid(row.id)>cursor);cursor=uuid(row.id);report.checked++;
    if(row.legacy)report.legacyPlaintext++;
    try{const p=read(row,row.user_id,keys);report[p.current?'current':'retired']++;}catch{report.invalid++;}
   }
   if(rows.length<=size)break;
  }
  need(BigInt(report.checked)<=BigInt(total.n));
  report.complete=BigInt(report.checked)===BigInt(total.n);
  report.ready=report.complete&&report.current===report.checked&&!report.legacyPlaintext&&!report.invalid&&!report.retired;
  await client.query('COMMIT');open=false;return report;
 }catch{if(open)await client.query('ROLLBACK').catch(()=>{});throw fail();}
 finally{client?.release();}
}
module.exports={strict:gate.strict,prepare,issue,read,stillCurrent,disableCurrent,verifyAll};
