'use strict';

// Source-only staged writer/reader. No environment or request toggle.
const STAGE_CAREER_RESUME_ENCRYPTION=false;
const READ_CAREER_RESUME_ENCRYPTION=false;
if(READ_CAREER_RESUME_ENCRYPTION&&!STAGE_CAREER_RESUME_ENCRYPTION)throw new Error('career_resume_read_requires_writer');
const crypto=require('node:crypto');
const {fileTypeFromBuffer}=require('file-type');
const ring=require('../utils/encryptionKeyring');
const PREFIX='private/encrypted-career-resumes/';
const SOURCE=/^career-resumes\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/[a-f0-9]{32}(?:\.(pdf|docx))?$/;
const SHADOW=/^private\/encrypted-career-resumes\/[a-f0-9]{64}\.enc$/;
const FORMAT='career-resume-v2',MAX_BYTES=5*1024*1024,MAX_ENVELOPE=Math.ceil(Math.ceil(MAX_BYTES/3)*4/3)*4+4096;
const PDF='application/pdf',DOCX='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const REASON='career_resume_shadow_staged';
let inFlight=0;
function failure(code='career_resume_encryption_unavailable'){return Object.assign(new Error(code),{code});}
function assert(ok,code){if(!ok)throw failure(code);}
function sourceIdentity(key){
  const m=typeof key==='string'?SOURCE.exec(key):null;assert(m);
  return {owner:m[1],fingerprint:crypto.createHash('sha256').update(key,'utf8').digest('hex'),extension:m[2]||null};
}
function isCanonicalSource(key){return typeof key==='string'&&SOURCE.test(key);}
function isShadowKey(key){return typeof key==='string'&&SHADOW.test(key);}
function shadowKey(){return PREFIX+crypto.randomBytes(32).toString('hex')+'.enc';}
function bind(source,row){
  const identity=sourceIdentity(source);
  assert(row?.source_fingerprint===identity.fingerprint&&row.source_owner_id===identity.owner&&isShadowKey(row.encrypted_storage_key)
    &&[PDF,DOCX].includes(row.content_type)&&Number.isSafeInteger(row.size_bytes)&&row.size_bytes>=1&&row.size_bytes<=MAX_BYTES
    &&row.encrypted_payload_format===FORMAT
    &&(!identity.extension||identity.extension===(row.content_type===PDF?'pdf':'docx')));
  return {purpose:'uploads',table:'career_resume_objects',column:'encrypted_object_v2',
    rowId:JSON.stringify([source,identity.fingerprint,identity.owner,row.encrypted_storage_key,row.content_type,row.size_bytes])};
}
function explicitKey(env=process.env){
  const s=ring.keyringStatus(env);
  assert(s.configured&&s.mode==='explicit-wrapped'&&s.kekSource==='OXSTEED_KEK'&&s.activeKeyIds?.uploads);
  return s.activeKeyIds.uploads;
}
function seal(bytes,source,row,env=process.env){
  explicitKey(env);assert(Buffer.isBuffer(bytes)&&bytes.length===row.size_bytes);
  try{const encoded=Buffer.from(ring.encryptValue(bytes.toString('base64'),bind(source,row),env),'ascii');assert(encoded.length<=MAX_ENVELOPE);return encoded;}
  catch{throw failure();}
}
function canonicalSegment(s,n){assert(typeof s==='string'&&s.length&&s.length<=MAX_ENVELOPE);const b=Buffer.from(s,'base64url');assert(b.length===n&&b.toString('base64url')===s);}
function open(bytes,source,row,env=process.env){
  explicitKey(env);const context=bind(source,row);
  assert(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=MAX_ENVELOPE);
  const value=bytes.toString('ascii');assert(Buffer.from(value,'ascii').equals(bytes));
  const parts=value.split('.');assert(parts.length===5&&parts[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(parts[1]));
  canonicalSegment(parts[2],12);canonicalSegment(parts[3],Math.ceil(row.size_bytes/3)*4);canonicalSegment(parts[4],16);
  try{const plain=ring.decryptValue(value,context,env),result=Buffer.from(plain,'base64');assert(result.length===row.size_bytes&&result.toString('base64')===plain);return result;}
  catch{throw failure();}
}
async function limited(work){
  if(inFlight>=2)throw failure('career_resume_encryption_busy');
  inFlight++;try{return await work();}finally{inFlight--;}
}
async function readBounded(storage,key,max){
  const abort=new AbortController();let stream;
  const timer=setTimeout(()=>{abort.abort();stream?.destroy?.(failure());},120000);
  try{
    stream=await storage.getObjectStream(key,{abortSignal:abort.signal});
    assert(!abort.signal.aborted&&stream&&typeof stream[Symbol.asyncIterator]==='function');
    const b=Buffer.allocUnsafe(max);let length=0;
    for await(const chunk of stream){
      assert(!abort.signal.aborted&&(Buffer.isBuffer(chunk)||chunk instanceof Uint8Array)&&length+chunk.length<=max);
      b.set(chunk,length);length+=chunk.length;
    }
    assert(!abort.signal.aborted&&length>0);return b.subarray(0,length);
  }catch{throw failure();}finally{clearTimeout(timer);stream?.destroy?.();}
}
async function putBounded(storage,key,bytes,mime,options={}){
  const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),120000);
  try{const stored=await storage.uploadFile(key,bytes,mime,{...options,abortSignal:abort.signal});assert(!abort.signal.aborted&&stored===key);return stored;}
  catch{throw failure();}finally{clearTimeout(timer);}
}
async function identifyMime(bytes){
  try{const detected=await fileTypeFromBuffer(bytes);assert([PDF,DOCX].includes(detected?.mime));return detected.mime;}
  catch{throw failure();}
}
async function prepareShadow({source,key,storage,bytes,expectedMime,env=process.env}){
  return limited(async()=>{
    const id=sourceIdentity(source);explicitKey(env);
    const original=await readBounded(storage,source,MAX_BYTES);
    if(bytes!==undefined)assert(Buffer.isBuffer(bytes)&&bytes.equals(original));
    const mime=await identifyMime(original);if(expectedMime)assert(mime===expectedMime);
    const row={source_fingerprint:id.fingerprint,source_owner_id:id.owner,encrypted_storage_key:key,
      content_type:mime,size_bytes:original.length,encrypted_payload_format:FORMAT};
    const envelope=seal(original,source,row,env);
    await putBounded(storage,key,envelope,'application/octet-stream');
    assert(open(await readBounded(storage,key,MAX_ENVELOPE),source,row,env).equals(original));
    return row;
  });
}
async function sourceLock(db,source){
  const {fingerprint}=sourceIdentity(source);
  // Same namespaced transaction advisory lock for every sidecar insert and
  // source cleanup; hash collisions can only serialize unrelated sources.
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['career-resume:'+fingerprint]);
}
async function referenceOwners(db,source){
  const {owner}=sourceIdentity(source);
  const {rows:[summary]}=await db.query(`SELECT COUNT(*)::text AS total,
      COUNT(*) FILTER(WHERE user_id IS NOT NULL AND user_id<>$2)::text AS mismatched
    FROM (SELECT user_id FROM career_profiles WHERE resume_storage_key=$1
      UNION ALL SELECT user_id FROM career_applications WHERE resume_storage_key=$1) refs`,[source,owner]);
  // Aggregate in SQL; no unbounded materialization of retained applicants.
  assert(summary&&/^\d+$/.test(summary.total)&&/^\d+$/.test(summary.mismatched));
  return {exists:summary.total!=='0',valid:summary.mismatched==='0',count:summary.total};
}
async function getSidecar(db,source,{ownerId=null}={}){
  const identity=sourceIdentity(source);assert(ownerId===null||identity.owner===ownerId);
  const {rows:[row]}=await db.query('SELECT * FROM career_resume_objects WHERE source_fingerprint=$1',[identity.fingerprint]);
  if(!row)return null;
  bind(source,row);return row;
}
async function insertSidecar(db,row){
  const result=await db.query(`INSERT INTO career_resume_objects(source_fingerprint,source_owner_id,encrypted_storage_key,content_type,size_bytes,encrypted_payload_format)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(source_fingerprint) DO NOTHING RETURNING source_fingerprint`,
  [row.source_fingerprint,row.source_owner_id,row.encrypted_storage_key,row.content_type,row.size_bytes,row.encrypted_payload_format]);
  return result.rows.length===1;
}
async function readShadow({source,row,storage,env=process.env},consume=bytes=>bytes){
  return limited(async()=>{bind(source,row);return consume(open(await readBounded(storage,row.encrypted_storage_key,MAX_ENVELOPE),source,row,env));});
}
function sameSidecar(a,b){
  return Boolean(a&&b&&['source_fingerprint','source_owner_id','encrypted_storage_key','content_type','size_bytes','encrypted_payload_format'].every(k=>a[k]===b[k]));
}
function genericFilename(row){return row.content_type===PDF?'resume.pdf':'resume.docx';}
module.exports={STAGE_CAREER_RESUME_ENCRYPTION,READ_CAREER_RESUME_ENCRYPTION,PREFIX,FORMAT,MAX_BYTES,MAX_ENVELOPE,REASON,
 sourceIdentity,isCanonicalSource,isShadowKey,shadowKey,bind,explicitKey,seal,open,limited,readBounded,putBounded,identifyMime,
 prepareShadow,sourceLock,referenceOwners,getSidecar,insertSidecar,readShadow,sameSidecar,genericFilename};
