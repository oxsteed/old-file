'use strict';
const activation=require('./identityVerifiedNameActivation');
const {performance}=require('node:perf_hooks');
const {loadKeyring,bootstrapKeyId,deriveBootstrapDek,classifyCiphertext,_internals}=require('../utils/encryptionKeyring');
const PURPOSE='identity',PREFIX='identity-verified-name:v1:',MAX_CIPHER=16384;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const failure=()=>new Error('Verified identity name protection unavailable');
const requireThat=v=>{if(!v)throw failure();};
function recordId(v){const x=String(v);requireThat(/^[1-9][0-9]{0,9}$/.test(x)&&Number(x)<=2147483647&&(typeof v==='string'||Number.isSafeInteger(v)));return x;}
function field(value,max,nullable=false){
 if(value===null&&nullable)return null;
 requireThat(typeof value==='string'&&value.length>0&&[...value].length<=max&&!value.includes('\0')&&Buffer.from(value,'utf8').toString('utf8')===value);return value;
}
function binding(row){
 requireThat(row&&!row.oversized_metadata&&typeof row.user_id==='string'&&UUID.test(row.user_id)&&row.status==='verified');
 // Do not guess historical provider from default 'stripe', a generic
 // session, or two inconsistent session identifiers.
 let session;
 if(row.provider==='stripe'){
  requireThat(row.didit_session_id===null);session=field(row.stripe_verification_session_id,255);
  requireThat(/^vs_[A-Za-z0-9_]+$/.test(session));
 }else if(row.provider==='didit'){
  requireThat(row.stripe_verification_session_id===null);session=field(row.didit_session_id,255);
 }else throw failure();
 requireThat(row.provider_session_id===null||row.provider_session_id===session);
 const watermark=row.watermark_epoch;
 requireThat(watermark===null||typeof watermark==='string'&&/^-?\d+(?:\.\d+)?$/.test(watermark));
 return [recordId(row.id),row.user_id,row.provider,session,row.provider_session_id,
  field(row.person_public_id,512,true),field(row.provider_identity_hash,512,true),
  row.status,field(row.document_type,50,true),watermark];
}
function exactName(value){
 const n=field(value,255);
 // Existing Stripe concatenation can produce a missing-output artifact;
 // never transform that into an authenticated legal-name success.
 requireThat(n.trim().length>0&&!/\b(?:undefined|null)\b/i.test(n));
 return n;
}
function name(row){return exactName(row.verified_name);}
function context(row){return {purpose:PURPOSE,table:'identity_verified_name_private',column:'verified_name_encrypted',
 rowId:JSON.stringify(['identity-name-v1',...binding(row)])};}
function key(v){requireThat(typeof v==='string'&&/^[0-9a-f]{64}$/i.test(v));return Buffer.from(v,'hex');}
function prepare(env){
 try{
  const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
  const ring=loadKeyring(pinned),active=ring.activeByPurpose.get(PURPOSE);
  requireThat(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&active.keyId!==bootstrapKeyId(PURPOSE)&&!active.keyId.includes('bootstrap'));
  const kek=key(pinned.OXSTEED_KEK),legacy=pinned.ENCRYPTION_KEY?key(pinned.ENCRYPTION_KEY):null;
  requireThat((!legacy||!legacy.equals(kek))&&!active.dek.equals(kek)&&!active.dek.equals(deriveBootstrapDek(kek,PURPOSE))&&
   (!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,PURPOSE)))));
  const seen=new Set();for(const k of ring.keys.values()){const v=k.dek.toString('hex');requireThat(!seen.has(v));seen.add(v);}
  return {ring,pinned,activeKeyId:active.keyId};
 }catch{throw failure();}
}
function encode(row,keys){try{return _internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(name(row)),context(row));}catch{throw failure();}}
function decryptExact(row,cipher,keys){
 try{
  requireThat(typeof cipher==='string'&&cipher.length<=MAX_CIPHER);
  const format=classifyCiphertext(cipher);
  requireThat(format.format==='v2'&&format.wellFormed===true&&keys.ring.keys.get(format.keyId)?.purpose===PURPOSE);
  const value=_internals.decryptWithKeyring(keys.ring,cipher,context(row),keys.pinned);
  requireThat(value.startsWith(PREFIX));const n=JSON.parse(value.slice(PREFIX.length));
  requireThat(PREFIX+JSON.stringify(n)===value);
  return {name:exactName(n),current:format.keyId===keys.activeKeyId};
 }catch{throw failure();}
}
function authenticate(row,cipher,keys){
 const proof=decryptExact(row,cipher,keys);
 return {matches:name(row)===proof.name,current:proof.current};
}
const META_FIELDS=['provider','provider_session_id','person_public_id','provider_identity_hash'];
const BOUNDED_META=`${META_FIELDS.map(f=>`CASE WHEN octet_length(v.${f})<=2048 THEN v.${f} END AS ${f}`).join(',')},
 COALESCE(${META_FIELDS.map(f=>`octet_length(v.${f})>2048`).join(' OR ')},FALSE) AS oversized_metadata`;
const SELECT=`SELECT v.id::text AS id,v.user_id::text AS user_id,${BOUNDED_META},v.stripe_verification_session_id,v.didit_session_id,
 v.status,v.document_type,EXTRACT(EPOCH FROM v.last_event_created_at)::text AS watermark_epoch,v.verified_name,
 p.verification_id::text AS shadow_id,CASE WHEN octet_length(p.verified_name_encrypted)<=${MAX_CIPHER} THEN p.verified_name_encrypted END AS verified_name_encrypted
 FROM public.identity_verifications v LEFT JOIN public.identity_verified_name_private p ON p.verification_id=v.id`;
// Deliberately separate from the existing owner status and audit APIs. A
// nonverified latest row may have retained name evidence which this verified-
// only stage does not cover. Do not expose it or invent a null/older verdict.
const OWNER_DETAIL=`SELECT v.id::text AS id,v.user_id::text AS user_id,${BOUNDED_META},v.stripe_verification_session_id,v.didit_session_id,
 v.status,v.document_type,EXTRACT(EPOCH FROM v.last_event_created_at)::text AS watermark_epoch,
 v.verified_name IS NOT NULL AS retained_name_present,v.last_error,v.created_at,p.verification_id::text AS shadow_id,
 CASE WHEN octet_length(p.verified_name_encrypted)<=${MAX_CIPHER} THEN p.verified_name_encrypted END AS verified_name_encrypted
 FROM public.identity_verifications v LEFT JOIN public.identity_verified_name_private p ON p.verification_id=v.id
 WHERE v.user_id=$1 ORDER BY v.created_at DESC LIMIT 1`;
async function uniqueSession(client,row){
 const tuple=binding(row);
 const same=await client.query('SELECT count(*)::int AS n FROM public.identity_verifications WHERE stripe_verification_session_id=$1 OR didit_session_id=$1 OR provider_session_id=$1',[tuple[3]]);
 requireThat(same.rows.length===1&&same.rows[0].n===1);
}
async function schema(client){
 const {rows:[r]}=await client.query(`SELECT
  (SELECT count(*)::int FROM pg_class c WHERE c.oid IN ('public.identity_verifications'::regclass,'public.identity_verified_name_private'::regclass)
   AND c.relkind='r' AND NOT EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid)) AS ordinary,
  EXISTS(SELECT 1 FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
   WHERE c.conrelid='public.identity_verifications'::regclass AND c.contype='p' AND cardinality(c.conkey)=1 AND a.attname='id'
   AND format_type(a.atttypid,a.atttypmod)='integer') AS parent_pk,
  EXISTS(SELECT 1 FROM pg_constraint c JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=ANY(c.conkey)
   WHERE c.conrelid='public.identity_verified_name_private'::regclass AND c.contype='p' AND cardinality(c.conkey)=1 AND a.attname='verification_id'
   AND format_type(a.atttypid,a.atttypmod)='integer') AS shadow_pk,
  EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.identity_verified_name_private'::regclass AND c.confrelid='public.identity_verifications'::regclass
   AND c.contype='f' AND c.convalidated AND c.confdeltype='c'
   AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='verification_id')]::smallint[]
   AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS shadow_fk,
  EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.identity_verifications'::regclass AND c.confrelid='public.users'::regclass
   AND c.contype='f' AND c.convalidated AND c.confdeltype='c'
   AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='user_id')]::smallint[]
   AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS owner_fk`);
 requireThat(r&&r.ordinary===2&&r.parent_pk&&r.shadow_pk&&r.shadow_fk&&r.owner_fk);
 const {rows:columns}=await client.query(`SELECT c.relname AS relation,a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull AS required
 FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid
 WHERE c.oid IN ('public.identity_verifications'::regclass,'public.identity_verified_name_private'::regclass) AND a.attnum>0 AND NOT a.attisdropped`);
 const expected={
  identity_verifications:{id:['integer',true],user_id:['uuid',false],provider:['text',true],stripe_verification_session_id:['character varying(255)',false],
   didit_session_id:['character varying(255)',false],provider_session_id:['text',false],person_public_id:['text',false],provider_identity_hash:['text',false],
   status:['character varying(30)',false],document_type:['character varying(50)',false],last_event_created_at:['timestamp with time zone',false],verified_name:['character varying(255)',false]},
  identity_verified_name_private:{verification_id:['integer',true],verified_name_encrypted:['text',true]}
 };
 for(const [table,fields]of Object.entries(expected))for(const [name,[type,required]]of Object.entries(fields)){
  const c=columns.find(c=>c.relation===table&&c.name===name);requireThat(c&&c.type===type&&c.required===required);
 }
 const {rows:[t]}=await client.query(`SELECT t.tgenabled AS mode,t.tgtype::int AS kind,p.proname,n.nspname,p.prosecdef,p.proconfig,
  cardinality(t.tgattr::smallint[]) AS columns
 FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE t.tgrelid='public.identity_verifications'::regclass AND NOT t.tgisinternal AND t.tgname='trg_identity_verified_name_private_invalidate'`);
 requireThat(t&&['O','A'].includes(t.mode)&&t.kind===17&&t.columns===0&&t.proname==='invalidate_identity_verified_name_private'&&t.nspname==='public'&&t.prosecdef&&
  Array.isArray(t.proconfig)&&t.proconfig.includes('search_path=pg_catalog, pg_temp'));
}
async function readOnly(client,fn){
 let began=false;
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
  await client.query("SET LOCAL statement_timeout='5s'");await client.query('SET LOCAL row_security=off');
  const {rows:[p]}=await client.query("SELECT current_setting('transaction_isolation') isolation,current_setting('transaction_read_only') read_only,current_setting('row_security') row_security");
  requireThat(p?.isolation==='repeatable read'&&p.read_only==='on'&&p.row_security==='off');
  await schema(client);const result=await fn();await client.query('COMMIT');began=false;return result;
 }catch{if(began)await client.query('ROLLBACK').catch(()=>{});throw failure();}
}
async function ownerLatestProof(client,authenticatedOwner,requestedOwner,keys){
 requireThat(typeof authenticatedOwner==='string'&&UUID.test(authenticatedOwner)&&requestedOwner===authenticatedOwner);
 return readOnly(client,async()=>{
  const {rows}=await client.query(OWNER_DETAIL,[authenticatedOwner]);requireThat(rows.length<=1);
  const row=rows[0];if(!row)return null;requireThat(row.user_id===authenticatedOwner);
  let verifiedName=null;
  if(row.status==='verified'){
   requireThat(row.retained_name_present===true&&row.shadow_id===row.id);
   await uniqueSession(client,row);
   const proof=decryptExact(row,row.verified_name_encrypted,keys);requireThat(proof.current);verifiedName=proof.name;
  }else requireThat(row.retained_name_present===false&&row.shadow_id===null&&row.verified_name_encrypted===null);
  return {status:row.status,verified_name:verifiedName,last_error:row.last_error,created_at:row.created_at};
 });
}
async function coverageProof(client,keys,{batchSize=20,maxRows=50000,maxDurationMs=120000}={}){
 requireThat(Number.isSafeInteger(batchSize)&&batchSize>=1&&batchSize<=50&&Number.isSafeInteger(maxRows)&&maxRows>=1&&maxRows<=50000&&Number.isSafeInteger(maxDurationMs)&&maxDurationMs>=1&&maxDurationMs<=120000);
 const deadline=performance.now()+maxDurationMs,report={checked:0,current:0,retired:0,missing:0,invalid:0,absent:0,complete:false,ready:false};let after=null;
 return readOnly(client,async()=>{
  while(performance.now()<deadline){
   const take=Math.min(batchSize,maxRows-report.checked);
   const {rows}=await client.query(SELECT+' WHERE ($1::integer IS NULL OR v.id>$1::integer) ORDER BY v.id LIMIT $2',[after,take+1]);
   for(const row of rows.slice(0,take)){
    if(performance.now()>=deadline)break;
    let category='invalid';
    try{
     if(row.status!=='verified'&&row.verified_name===null&&row.shadow_id===null&&row.verified_name_encrypted===null)category='absent';
     else{
      binding(row);name(row);await uniqueSession(client,row);
      if(row.shadow_id===null&&row.verified_name_encrypted===null)category='missing';
      else{requireThat(row.shadow_id===row.id);const proof=authenticate(row,row.verified_name_encrypted,keys);requireThat(proof.matches);category=proof.current?'current':'retired';}
     }
    }catch{}
    report[category]++;report.checked++;after=row.id;
   }
   if(performance.now()>=deadline)break;
   if(rows.length<=take){report.complete=true;break;}if(report.checked>=maxRows)break;
  }
  const {rows:[orphan]}=await client.query('SELECT count(*)::int n FROM public.identity_verified_name_private p LEFT JOIN public.identity_verifications v ON v.id=p.verification_id WHERE v.id IS NULL');
  report.orphan=orphan.n;report.ready=report.complete&&report.orphan===0&&report.checked===report.current+report.absent;
  return report;
 });
}
async function stageExact(client,expected,keys){
 try{
  const tuple=binding(expected),exact=name(expected);
  await client.query('SAVEPOINT identity_verified_name_stage');
  const {rows}=await client.query(SELECT+' WHERE v.id=$1::integer FOR UPDATE OF v',[tuple[0]]);
  requireThat(rows.length===1&&JSON.stringify(binding(rows[0]))===JSON.stringify(tuple)&&name(rows[0])===exact&&
   rows[0].shadow_id===null&&rows[0].verified_name_encrypted===null);
  // Existing Didit legacy session index is nonunique. An observed duplicate
  // is not authorizable; this fixture proof is NOT a production race fence.
  await uniqueSession(client,rows[0]);
  const cipher=encode(rows[0],keys),proof=authenticate(rows[0],cipher,keys);
  requireThat(proof.matches&&proof.current);
  const {rows:saved}=await client.query('INSERT INTO public.identity_verified_name_private(verification_id,verified_name_encrypted) VALUES($1,$2) RETURNING verification_id,verified_name_encrypted',[tuple[0],cipher]);
  requireThat(saved.length===1&&recordId(saved[0].verification_id)===tuple[0]&&saved[0].verified_name_encrypted===cipher);
  await client.query('RELEASE SAVEPOINT identity_verified_name_stage');
 }catch{throw failure();}
}
function stageWebhookWrite(){throw failure();}
function ownerMaintenance(){throw failure();}
function strictRead(){throw failure();}
module.exports=Object.freeze({ACTIVATION:activation,stageWebhookWrite,ownerMaintenance,strictRead,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({prepare,encode,authenticate,stageExact,ownerLatestProof,coverageProof,select:SELECT})}:{})});
