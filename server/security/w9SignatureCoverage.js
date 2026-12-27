'use strict';

/** Owner-only code checkpoint; not imported by runtime/legal writers. */
const {performance}=require('node:perf_hooks');
const {loadKeyring,deriveBootstrapDek,_internals}=require('../utils/encryptionKeyring');
const {SIGNATURE_CONTEXTS,encryptSignature}=require('./phase2IdentityFields');
const OWNER_W9_SIGNATURE_PROOF_ENABLED=false;
const W9_SIGNATURE_READ_MIGRATION_ACTIVE=false;
const W9_SIGNATURE_MUTATION_ACTIVE=false;
const CONTEXT=SIGNATURE_CONTEXTS.w9;
const MAX_VALUE_BYTES=1024*1024;
const MAX_CIPHER_BYTES=2*MAX_VALUE_BYTES;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FIELDS=['id','user_id','signed_at','year_applicable','created_at','signature_data','signature_data_encrypted'];
const COUNTS=['legacyNull','legacyEmpty','legacyWhitespace','legacyNonempty','ownerless',
  'missingBoth','missingCiphertext','oversizedLegacy','oversizedCiphertext','malformed',
  'invalidEvidenceMetadata','legacyV1Unbound','unknownGeneration','wrongPurpose','authenticationFailed',
  'invalidCiphertextValue','legacyMismatch','activeGeneration','retiredGeneration','manualReview',
  'planRows','planLegacyOnly','planRetainedLegacy','planGenerationRotation'];
const counters=()=>Object.fromEntries(COUNTS.map(k=>[k,0]));
const failure=()=>new Error('W9 signature proof unavailable; no usable proof');
function canonicalSegment(s,length){
  if(typeof s!=='string'||!/^[A-Za-z0-9_-]*$/.test(s))return false;
  const b=Buffer.from(s,'base64url');
  return b.toString('base64url')===s&&(length===undefined||b.length===length);
}
function explicitKeys(env){
  try{
    const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
    const ring=loadKeyring(pinned),active=ring.activeByPurpose.get('tax');
    if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||active.keyId.includes('bootstrap'))throw new Error();
    const kek=Buffer.from(pinned.OXSTEED_KEK.trim(),'hex');
    const legacy=pinned.ENCRYPTION_KEY?(/^[0-9a-f]{64}$/i.test(pinned.ENCRYPTION_KEY.trim())?Buffer.from(pinned.ENCRYPTION_KEY.trim(),'hex'):null):null;
    if((pinned.ENCRYPTION_KEY&&!legacy)||(legacy&&legacy.equals(kek))||active.dek.equals(kek)||
      active.dek.equals(deriveBootstrapDek(kek,'tax'))||
      (legacy&&(active.dek.equals(legacy)||active.dek.equals(deriveBootstrapDek(legacy,'tax')))))throw new Error();
    const distinct=new Set();
    for(const entry of ring.keys.values()){
      const hex=entry.dek.toString('hex');if(distinct.has(hex))throw new Error();distinct.add(hex);
    }
    const raw=JSON.parse(pinned.OXSTEED_DEK_KEYRING);
    for(const record of Array.isArray(raw)?raw:raw.keys){
      const p=record.wrapped.split('.');
      if(p.length!==4||p[0]!=='w1'||!canonicalSegment(p[1],12)||!canonicalSegment(p[2],32)||!canonicalSegment(p[3],16))throw new Error();
    }
    return {ring,activeKeyId:active.keyId,env:pinned};
  }catch{throw new Error('Explicit W9 signature proof keys required');}
}
function recordId(value){
  const str=String(value);
  if(!/^(0|-?[1-9][0-9]{0,9})$/.test(str)||!Number.isInteger(Number(str))||
     Number(str)<-2147483648||Number(str)>2147483647)throw failure();
  return str;
}
function validEvidence(value){
  // Signature is opaque exact text, never interpreted as legal validity
  // or normalized/recreated. Whitespace-only is unassessed evidence.
  return typeof value==='string'&&value.trim().length>0&&Buffer.byteLength(value,'utf8')<=MAX_VALUE_BYTES;
}
function validTimestamp(value){return typeof value==='string'&&value.length<=80&&Number.isFinite(Date.parse(value));}
function inspect(row,keys){
  const out=counters(),actions={};
  const manual=()=>{out.manualReview=1;return {out,actions:{},value:null};};
  if(!row||FIELDS.some(k=>!Object.hasOwn(row,k))){out.malformed++;return manual();}
  try{recordId(row.id);}catch{out.malformed++;return manual();}
  if(row.user_id===null)out.ownerless++;
  else if(typeof row.user_id!=='string'||!UUID.test(row.user_id)){out.malformed++;return manual();}
  if(!validTimestamp(row.signed_at)||(row.created_at!==null&&!validTimestamp(row.created_at))||!Number.isInteger(row.year_applicable)){
    out.invalidEvidenceMetadata++;return manual();
  }
  if(row.legacyOversized===true){out.oversizedLegacy++;return manual();}
  const legacy=row.signature_data,cipher=row.signature_data_encrypted;
  if(legacy===null)out.legacyNull++;
  else if(typeof legacy!=='string'){out.malformed++;return manual();}
  else if(Buffer.byteLength(legacy,'utf8')>MAX_VALUE_BYTES){out.oversizedLegacy++;return manual();}
  else if(legacy==='')out.legacyEmpty++;
  else if(!legacy.trim())out.legacyWhitespace++;
  else out.legacyNonempty++;
  if(row.cipherOversized===true||(typeof cipher==='string'&&Buffer.byteLength(cipher,'utf8')>MAX_CIPHER_BYTES)){out.oversizedCiphertext++;return manual();}
  if(cipher===null){
    if(legacy===null){out.missingBoth++;return manual();}
    out.missingCiphertext++;
    if(!row.user_id||!validEvidence(legacy))return manual();
    actions.legacyOnly=true;out.planLegacyOnly++;out.planRows++;
    return {out,actions,value:legacy};
  }
  if(typeof cipher==='string'&&/^[0-9a-f]{32}:[0-9a-f]{32}:(?:[0-9a-f]{2})*$/i.test(cipher)){
    // V1 is not owner-bound, cannot prove this legal evidence belongs
    // to the row. Do not treat it as an authenticated/current row or plan.
    out.legacyV1Unbound++;return manual();
  }
  if(!row.user_id)return manual();
  const parts=typeof cipher==='string'?cipher.split('.'):[];
  if(parts.length!==5||parts[0]!=='v2'||!/^[a-z][a-z0-9-]{1,63}$/.test(parts[1])||
      !canonicalSegment(parts[2],12)||!canonicalSegment(parts[3])||!canonicalSegment(parts[4],16)){
    out.malformed++;return manual();
  }
  const key=keys.ring.keys.get(parts[1]);
  if(!key){out.unknownGeneration++;return manual();}
  if(key.purpose!=='tax'){out.wrongPurpose++;return manual();}
  let value;
  try{value=_internals.decryptWithKeyring(keys.ring,cipher,{...CONTEXT,rowId:row.user_id},keys.env);}
  catch{out.authenticationFailed++;return manual();}
  if(!validEvidence(value)){out.invalidCiphertextValue++;return manual();}
  if(key.keyId===keys.activeKeyId)out.activeGeneration++;else out.retiredGeneration++;
  // Exact string/UTF-8 bytes. Never trim or alter the signature payload.
  if(legacy!==null&&legacy!==value){out.legacyMismatch++;return manual();}
  if(legacy!==null){actions.retainedLegacy=true;out.planRetainedLegacy++;}
  if(out.retiredGeneration){actions.generationRotation=true;out.planGenerationRotation++;}
  if(Object.keys(actions).length)out.planRows++;
  return {out,actions,value};
}
function buildW9SignatureCasPlan(row,env){
  const keys=explicitKeys(env);
  const {out,actions,value}=inspect(row,keys);
  if(out.manualReview||!out.planRows)return null;
  let cipher=row.signature_data_encrypted;
  if(actions.legacyOnly||actions.generationRotation){
    cipher=encryptSignature('w9',row.user_id,value,keys.env);
    if(!cipher.startsWith('v2.'+keys.activeKeyId+'.')||
        _internals.decryptWithKeyring(keys.ring,cipher,{...CONTEXT,rowId:row.user_id},keys.env)!==value)throw failure();
  }
  return {
    sql:`UPDATE public.w9_records SET signature_data=NULL,signature_data_encrypted=$2
      WHERE id=$1::int AND user_id IS NOT DISTINCT FROM $3::uuid
        AND signature_data IS NOT DISTINCT FROM $4 AND signature_data_encrypted IS NOT DISTINCT FROM $5
        AND signed_at IS NOT DISTINCT FROM $6::timestamptz AND year_applicable IS NOT DISTINCT FROM $7::int
        AND created_at IS NOT DISTINCT FROM $8::timestamptz`,
    params:[recordId(row.id),cipher,row.user_id,row.signature_data,row.signature_data_encrypted,
      row.signed_at,row.year_applicable,row.created_at],
  };
}
function bounds(options={}){
  const result={batchSize:5,maxRows:20000,maxDurationMs:120000,...options};
  for(const[k,cap]of Object.entries({batchSize:25,maxRows:20000,maxDurationMs:120000})){
    if(!Number.isSafeInteger(result[k])||result[k]<1||result[k]>cap)throw new Error('Invalid W9 signature proof bounds');
  }
  return result;
}
async function verifyW9SignatureCoverage(client,{env,mode='verify',limits:options}={}){
  if(!['verify','plan'].includes(mode))throw new Error('Invalid W9 signature proof mode');
  const keys=explicitKeys(env),limits=bounds(options);
  const report={evidenceMode:'w9-signature-storage-only',mode,activeKeyId:keys.activeKeyId,
    keyringMode:'explicit-wrapped',binding:'owner-not-unique-row',sameOwnerTransplantDetectable:false,
    legalValidityAssessed:false,tinCoverageAssessed:false,checked:0,complete:false,zeroCoverageDebt:false,...counters()};
  const deadline=performance.now()+limits.maxDurationMs;
  let began=false;
  try{
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
    await client.query("SET LOCAL statement_timeout = '5s'");
    await client.query('SET LOCAL row_security = off');
    const posture=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS read_only,current_setting('row_security') AS row_security");
    if(posture.rows.length!==1||posture.rows[0].isolation!=='repeatable read'||
        posture.rows[0].read_only!=='on'||posture.rows[0].row_security!=='off')throw failure();
    const pk=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type
      FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
      WHERE i.indrelid='public.w9_records'::regclass AND i.indisprimary`);
    if(pk.rows.length!==1||pk.rows[0].name!=='id'||pk.rows[0].type!=='integer')throw failure();
    const relation=await client.query(`SELECT relkind,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children
      FROM pg_class c WHERE c.oid='public.w9_records'::regclass`);
    if(relation.rows.length!==1||relation.rows[0].relkind!=='r'||relation.rows[0].children!==false)throw failure();
    let after=null;
    while(performance.now()<deadline){
      const take=Math.min(limits.batchSize,limits.maxRows-report.checked);
      const {rows}=await client.query(`SELECT id::text AS id,user_id::text AS user_id,signed_at::text AS signed_at,
        year_applicable,created_at::text AS created_at,
        CASE WHEN octet_length(signature_data)<=$3 THEN signature_data END AS signature_data,
        COALESCE(octet_length(signature_data)>$3,FALSE) AS "legacyOversized",
        CASE WHEN octet_length(signature_data_encrypted)<=$4 THEN signature_data_encrypted END AS signature_data_encrypted,
        COALESCE(octet_length(signature_data_encrypted)>$4,FALSE) AS "cipherOversized"
        FROM public.w9_records WHERE ($1::int IS NULL OR id>$1::int) ORDER BY w9_records.id LIMIT $2`,
        [after,take+1,MAX_VALUE_BYTES,MAX_CIPHER_BYTES]);
      for(const row of rows.slice(0,take)){
        if(performance.now()>=deadline)break;
        const {out}=inspect(row,keys);
        for(const key of COUNTS)report[key]+=out[key];
        report.checked++;after=recordId(row.id);
      }
      if(performance.now()>=deadline)break;
      if(rows.length<=take){report.complete=true;break;}
      if(report.checked>=limits.maxRows)break;
    }
    await client.query('COMMIT');began=false;
  }catch{
    if(began){try{await client.query('ROLLBACK');}catch{}}
    throw failure();
  }
  report.zeroCoverageDebt=report.complete&&report.legacyNull===report.checked&&report.manualReview===0&&
    report.planRows===0&&report.activeGeneration===report.checked;
  return report;
}
async function runOwnerW9SignatureCoverage({pool,mode,limits}={}){
  if(!OWNER_W9_SIGNATURE_PROOF_ENABLED)throw new Error('W9 signature owner proof is disabled in this release');
  explicitKeys(process.env);
  const client=await (pool||require('../db')).connect();
  try{return await verifyW9SignatureCoverage(client,{env:process.env,mode,limits});}
  finally{client.release();}
}
function applyW9SignatureMigration(){throw new Error('W9 signature migration is inactive');}
module.exports={OWNER_W9_SIGNATURE_PROOF_ENABLED,W9_SIGNATURE_READ_MIGRATION_ACTIVE,W9_SIGNATURE_MUTATION_ACTIVE,
  runOwnerW9SignatureCoverage,applyW9SignatureMigration,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({verifyW9SignatureCoverage,buildW9SignatureCasPlan})}:{})};
