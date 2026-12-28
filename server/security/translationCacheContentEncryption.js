'use strict';
// Shared, not user-exclusive SQL cache. Redis, raw request history, batch
// payloads, unkeyed cache-key exposure and mixed-requester erasure are separate
// activation blockers. No new owner, lookup, retention or provider semantics.
const STAGE_TRANSLATION_CACHE=false;
const READ_TRANSLATION_CACHE=false;
const TRANSLATION_CACHE_CUTOVER_APPROVED=false;
if(READ_TRANSLATION_CACHE&&(!STAGE_TRANSLATION_CACHE||!TRANSLATION_CACHE_CUTOVER_APPROVED))
  throw new Error('translation_cache_cutover_not_approved');
const keyring=require('../utils/encryptionKeyring');
const {AppError}=require('../middleware/errorHandler');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES=64*1024;
const MAX_ENVELOPE_BYTES=Math.ceil(MAX_BODY_BYTES/3)*4+512;
const VERSION=2;
const CONTEXT=['cache_key','source_language_code','target_language_code'];
const FIELDS=['normalized_source_text','translated_text'];

function failure(code='translation_cache_encryption_unavailable'){return new AppError('Translation cache content is unavailable',503,code);}
function assert(ok,code){if(!ok)throw failure(code);}
function sameId(a,b){return typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();}
function body(value){assert(typeof value==='string'&&Buffer.byteLength(value,'utf8')<=MAX_BODY_BYTES);return value;}
function keyId(env){
  const status=keyring.keyringStatus(env);
  assert(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'&&status.activeKeyIds?.messaging);
  return status.activeKeyIds.messaging;
}
function context(row,field){
  assert(FIELDS.includes(field)&&typeof row?.id==='string'&&UUID.test(row.id)
    &&CONTEXT.every(k=>typeof row[k]==='string'&&row[k].length>0&&Buffer.byteLength(row[k],'utf8')<=1024));
  return {purpose:'messaging',table:'translation_cache_content_envelopes',column:field+'_encrypted',
    rowId:JSON.stringify([row.id.toLowerCase(),...CONTEXT.map(k=>row[k])])};
}
function canonical(segment,length,allowEmpty=false){
  assert(typeof segment==='string'&&segment.length<=MAX_ENVELOPE_BYTES&&(allowEmpty||segment.length>0));
  const b=Buffer.from(segment,'base64url');
  assert(b.toString('base64url')===segment&&(length===undefined||b.length===length));
  return b;
}
function parts(value){
  assert(typeof value==='string'&&value.length<=MAX_ENVELOPE_BYTES);
  const p=value.split('.');
  assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1]));
  canonical(p[2],12);assert(canonical(p[3],undefined,true).length<=MAX_BODY_BYTES);canonical(p[4],16);
  return p;
}
function seal(row,field,env=process.env){
  keyId(env);
  const value=keyring.encryptValue(body(row[field]),context(row,field),env);
  parts(value);return value;
}
function decrypt(row,field,env=process.env){
  keyId(env);assert(Number(row.encryption_version)===VERSION);parts(row[field+'_encrypted']);
  try{return body(keyring.decryptValue(row[field+'_encrypted'],context(row,field),env));}catch{throw failure();}
}


function verify(row,shadow,env,active=false){
  assert(shadow&&sameId(shadow.translation_id,row.id));
  for(const field of FIELDS){
    assert(decrypt({...row,...shadow},field,env)===row[field]);
    if(active)assert(parts(shadow[field+'_encrypted'])[1]===keyId(env));
  }
}
async function writeShadow(client,row,env){
  const {rows}=await client.query(`INSERT INTO translation_cache_content_envelopes
      (translation_id,normalized_source_text_encrypted,translated_text_encrypted,encryption_version)
      VALUES($1,$2,$3,$4) RETURNING translation_id,normalized_source_text_encrypted,translated_text_encrypted,encryption_version`,
    [row.id,seal(row,'normalized_source_text',env),seal(row,'translated_text',env),VERSION]);
  assert(rows.length===1);verify(row,rows[0],env,true);
}
// Exact repository SQL and existing conflict update. In a conflict the DB
// returns the persisted original source and identity, not the attempted UUID.
async function upsert(db,sql,values,{stage=STAGE_TRANSLATION_CACHE,transaction=require('../utils/transaction').withTransaction,env=process.env}={}){
  if(!stage)return db.query(sql,values);
  body(values[2]);body(values[5]);keyId(env);
  return transaction(db,async client=>{
    try{
      const result=await client.query(sql+', normalized_source_text AS "_source", cache_key AS "_cacheKey"',values);
      assert(result.rows.length===1);
      const { _source,_cacheKey,...dto }=result.rows[0];
      const row={id:dto.id,normalized_source_text:_source,translated_text:dto.translatedText,
        source_language_code:dto.sourceLanguage,target_language_code:dto.targetLanguage,cache_key:_cacheKey};
      assert(row.cache_key===values[8]&&row.normalized_source_text===values[2]&&row.translated_text===values[5]
        &&row.source_language_code===values[3]&&row.target_language_code===values[4]);
      await writeShadow(client,row,env);
      return {...result,rows:[dto]};
    }catch{throw failure();}
  },'upsert_translation_cache_encrypted');
}
// Select exact ciphertext only for the already-filtered cache row. Both fields
// are authenticated even on the translated-only DTO (no partial output).
function projection(alias='',includeSource=true,strict=READ_TRANSLATION_CACHE){
  assert(alias===''||alias==='t');
  const p=alias?alias+'.':'',table=alias||'translations';
  if(!strict)return p+'translated_text AS "translatedText"'+(includeSource?',\n            '+p+'normalized_source_text AS "normalizedSourceText"':'');
  return [
    p+'cache_key AS _cache_body_key',
    ...FIELDS.map(f=>`(SELECT CASE WHEN octet_length(e.${f}_encrypted)<=${MAX_ENVELOPE_BYTES}
      THEN e.${f}_encrypted END FROM translation_cache_content_envelopes e WHERE e.translation_id=${table}.id) AS _cache_body_${f}`),
    `(SELECT e.encryption_version FROM translation_cache_content_envelopes e WHERE e.translation_id=${table}.id) AS _cache_body_version`
  ].join(', ');
}
function present(row,{includeSource=true,strict=READ_TRANSLATION_CACHE,env=process.env,expectedId,expectedCacheKey}={}){
  if(!row||!strict)return row;
  assert((expectedId===undefined||sameId(row.id,expectedId))
    &&(expectedCacheKey===undefined||row._cache_body_key===expectedCacheKey));
  const contextRow={id:row.id,cache_key:row._cache_body_key,source_language_code:row.sourceLanguage,
    target_language_code:row.targetLanguage,normalized_source_text_encrypted:row._cache_body_normalized_source_text,
    translated_text_encrypted:row._cache_body_translated_text,encryption_version:row._cache_body_version};
  const translatedText=decrypt(contextRow,'translated_text',env),source=decrypt(contextRow,'normalized_source_text',env);
  const dto=Object.fromEntries(Object.entries(row).filter(([k])=>!k.startsWith('_cache_body_')));
  return {...dto,translatedText,...(includeSource?{normalizedSourceText:source}:{})};
}
async function ownerRun({db,transaction,afterId=null,limit=50,mode='backfill',env=process.env}){
  assert((afterId===null||UUID.test(afterId))&&Number.isSafeInteger(limit)&&limit>=1&&limit<=100
    &&['backfill','verify','rotate'].includes(mode));
  const activeKeyId=keyId(env);
  const filter=mode==='backfill'?' AND NOT EXISTS(SELECT 1 FROM translation_cache_content_envelopes e WHERE e.translation_id=t.id)':'';
  const {rows}=await db.query(`SELECT t.id FROM translations t WHERE ($1::uuid IS NULL OR t.id>$1)${filter}
      ORDER BY t.id LIMIT $2`,[afterId,limit]);
  const result={scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,
    oversizeBlocked:0,nextAfterId:afterId,activeKeyId};
  for(const {id} of rows){
    result.nextAfterId=String(id);
    try{
      const outcome=await transaction(db,async client=>{
        try{
          const {rows:[row]}=await client.query(`SELECT id,cache_key,source_language_code,target_language_code,
            CASE WHEN octet_length(normalized_source_text)<=${MAX_BODY_BYTES} THEN normalized_source_text END AS normalized_source_text,
            CASE WHEN octet_length(translated_text)<=${MAX_BODY_BYTES} THEN translated_text END AS translated_text
            FROM translations WHERE id=$1 FOR UPDATE`,[id]);
          if(!row)return 'skipped';
          assert(sameId(row.id,id));
          if(FIELDS.some(f=>row[f]===null))return 'oversizeBlocked';
          const {rows:[shadow]}=await client.query(`SELECT translation_id,
            CASE WHEN octet_length(normalized_source_text_encrypted)<=${MAX_ENVELOPE_BYTES} THEN normalized_source_text_encrypted END AS normalized_source_text_encrypted,
            CASE WHEN octet_length(translated_text_encrypted)<=${MAX_ENVELOPE_BYTES} THEN translated_text_encrypted END AS translated_text_encrypted,
            encryption_version FROM translation_cache_content_envelopes WHERE translation_id=$1`,[id]);
          if(mode==='backfill'){
            if(shadow)return 'skipped';
            await writeShadow(client,row,env);return 'staged';
          }
          if(!shadow)return 'missing';
          verify(row,shadow,env);
          if(FIELDS.every(f=>parts(shadow[f+'_encrypted'])[1]===activeKeyId))return mode==='verify'?'verified':'skipped';
          if(mode==='verify')return 'activeKeyMismatch';
          const {rows:updated}=await client.query(`UPDATE translation_cache_content_envelopes
            SET normalized_source_text_encrypted=$2,translated_text_encrypted=$3,updated_at=NOW()
            WHERE translation_id=$1 AND encryption_version=2 AND normalized_source_text_encrypted=$4 AND translated_text_encrypted=$5
            RETURNING translation_id,normalized_source_text_encrypted,translated_text_encrypted,encryption_version`,
            [id,seal(row,'normalized_source_text',env),seal(row,'translated_text',env),shadow.normalized_source_text_encrypted,shadow.translated_text_encrypted]);
          assert(updated.length===1);verify(row,updated[0],env,true);return 'rotated';
        }catch{throw failure();}
      },'translation_cache_'+mode);
      result[outcome]++;
    }catch{result.failed++;}
  }
  return result;
}
async function ownerBatch(options){
  assert(STAGE_TRANSLATION_CACHE,'translation_cache_encryption_stage_disabled');
  return ownerRun(options);
}
module.exports={STAGE_TRANSLATION_CACHE,READ_TRANSLATION_CACHE,TRANSLATION_CACHE_CUTOVER_APPROVED,MAX_BODY_BYTES,
  seal,decrypt,projection,present,upsert,ownerRun,ownerBatch};
