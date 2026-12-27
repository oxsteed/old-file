'use strict';
// Request-history fields only. No change to shared-cache lookup, provider
// workflow, request status, metadata, requester FK or retention policy.
const STAGE_TRANSLATION_REQUESTS=false;
const READ_TRANSLATION_REQUESTS=false;
const TRANSLATION_REQUEST_CUTOVER_APPROVED=false;
if(READ_TRANSLATION_REQUESTS&&(!STAGE_TRANSLATION_REQUESTS||!TRANSLATION_REQUEST_CUTOVER_APPROVED))
  throw new Error('translation_request_cutover_not_approved');
const keyring=require('../utils/encryptionKeyring');
const {AppError}=require('../middleware/errorHandler');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES=64*1024;
const MAX_ENVELOPE_BYTES=Math.ceil((MAX_BODY_BYTES+1)/3)*4+512;
const VERSION=2;
const FIELDS=['source_text','normalized_source_text'];

function failure(code='translation_request_encryption_unavailable'){return new AppError('Translation request content is unavailable',503,code);}
function assert(ok,code){if(!ok)throw failure(code);}
function sameId(a,b){return typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();}
function body(value){
  assert(value===null||(typeof value==='string'&&Buffer.byteLength(value,'utf8')<=MAX_BODY_BYTES));
  return value;
}
// Exact typed framing inside authenticated encryption. Null and empty string
// are different, and arbitrary leading tag text in a string stays content.
function encode(value){return body(value)===null?'n':'s'+value;}
function decode(value){
  assert(typeof value==='string');
  if(value==='n')return null;
  assert(value.startsWith('s'));
  return body(value.slice(1));
}
function keyId(env){
  const status=keyring.keyringStatus(env);
  assert(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'&&status.activeKeyIds?.messaging);
  return status.activeKeyIds.messaging;
}
function context(row,field){
  assert(FIELDS.includes(field)&&typeof row?.id==='string'&&UUID.test(row.id)
    &&(row.requester_user_id===null||(typeof row.requester_user_id==='string'&&UUID.test(row.requester_user_id))));
  return {purpose:'messaging',table:'translation_request_content_envelopes',column:field+'_encrypted',
    rowId:JSON.stringify([row.id.toLowerCase(),row.requester_user_id===null?null:row.requester_user_id.toLowerCase()])};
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
  canonical(p[2],12);assert(canonical(p[3],undefined,true).length<=MAX_BODY_BYTES+1);canonical(p[4],16);
  return p;
}
function seal(row,field,env=process.env){
  keyId(env);
  const value=keyring.encryptValue(encode(row[field]),context(row,field),env);
  parts(value);return value;
}
function decrypt(row,field,env=process.env){
  keyId(env);assert(Number(row.encryption_version)===VERSION);parts(row[field+'_encrypted']);
  try{return decode(keyring.decryptValue(row[field+'_encrypted'],context(row,field),env));}catch{throw failure();}
}


function sameOwner(a,b){return a===null&&b===null||sameId(a,b);}
function verify(row,shadow,env,active=false){
  assert(shadow&&sameId(shadow.request_id,row.id));
  for(const field of FIELDS){
    assert(decrypt({...row,...shadow},field,env)===row[field]);
    if(active)assert(parts(shadow[field+'_encrypted'])[1]===keyId(env));
  }
}
async function writeShadow(client,row,env){
  const {rows}=await client.query(`INSERT INTO translation_request_content_envelopes
    (request_id,source_text_encrypted,normalized_source_text_encrypted,encryption_version)
    VALUES($1,$2,$3,$4) RETURNING request_id,source_text_encrypted,normalized_source_text_encrypted,encryption_version`,
    [row.id,seal(row,'source_text',env),seal(row,'normalized_source_text',env),VERSION]);
  assert(rows.length===1);verify(row,rows[0],env,true);
}
async function insertRequest(db,sql,values,{stage=STAGE_TRANSLATION_REQUESTS,transaction=require('../utils/transaction').withTransaction,env=process.env}={}){
  if(!stage)return db.query(sql,values);
  body(values[3]);body(values[4]);keyId(env);
  return transaction(db,async client=>{
    try{
      const result=await client.query(sql+' RETURNING id,requester_user_id,source_text,normalized_source_text',values);
      const row=result.rows[0];
      assert(result.rows.length===1&&sameId(row.id,values[0])&&sameOwner(row.requester_user_id,values[1])
        &&row.source_text===values[3]&&row.normalized_source_text===values[4]);
      await writeShadow(client,row,env);
      return {...result,rows:[]};
    }catch{throw failure();}
  },'insert_translation_request_encrypted');
}
function projection(strict=READ_TRANSLATION_REQUESTS){
  if(!strict)return 'source_text AS "sourceText"';
  return [
    'requester_user_id AS _request_body_owner',
    ...FIELDS.map(f=>`(SELECT CASE WHEN octet_length(e.${f}_encrypted)<=${MAX_ENVELOPE_BYTES}
      THEN e.${f}_encrypted END FROM translation_request_content_envelopes e WHERE e.request_id=translation_requests.id) AS _request_body_${f}`),
    '(SELECT e.encryption_version FROM translation_request_content_envelopes e WHERE e.request_id=translation_requests.id) AS _request_body_version'
  ].join(', ');
}
function present(row,requesterUserId,strict=READ_TRANSLATION_REQUESTS,env=process.env){
  if(!strict)return row;
  // This public history endpoint is signed-in and scoped by exact equality.
  // NULL does not grant guest or unlinked-history access.
  assert(row&&sameId(row._request_body_owner,requesterUserId));
  const contextRow={id:row.id,requester_user_id:row._request_body_owner,
    source_text_encrypted:row._request_body_source_text,
    normalized_source_text_encrypted:row._request_body_normalized_source_text,
    encryption_version:row._request_body_version};
  const sourceText=decrypt(contextRow,'source_text',env);
  decrypt(contextRow,'normalized_source_text',env);
  return {...Object.fromEntries(Object.entries(row).filter(([k])=>!k.startsWith('_request_body_'))),sourceText};
}
async function ownerRun({db,transaction,afterId=null,limit=50,mode='backfill',env=process.env}){
  assert((afterId===null||UUID.test(afterId))&&Number.isSafeInteger(limit)&&limit>=1&&limit<=100
    &&['backfill','verify','rotate'].includes(mode));
  const activeKeyId=keyId(env);
  const filter=mode==='backfill'?' AND NOT EXISTS(SELECT 1 FROM translation_request_content_envelopes e WHERE e.request_id=r.id)':'';
  const {rows}=await db.query(`SELECT r.id FROM translation_requests r WHERE ($1::uuid IS NULL OR r.id>$1)${filter}
      ORDER BY r.id LIMIT $2`,[afterId,limit]);
  const result={scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,
    oversizeBlocked:0,erasedBlocked:0,nullOwnerBlocked:0,nullOwnerVerified:0,nullOwnerRotated:0,
    nextAfterId:afterId,activeKeyId};
  for(const {id} of rows){
    result.nextAfterId=String(id);
    try{
      const outcome=await transaction(db,async client=>{
        try{
          // Resolve actual current scope before selecting prior text. Owner
          // NULL is ambiguous historical guest vs unlinked former account.
          const {rows:[identity]}=await client.query(`SELECT r.id,r.requester_user_id,
            EXISTS(SELECT 1 FROM translation_request_content_envelopes e WHERE e.request_id=r.id) AS has_shadow
            FROM translation_requests r WHERE r.id=$1 FOR UPDATE OF r`,[id]);
          if(!identity)return 'skipped';
          assert(sameId(identity.id,id));
          const owner=identity.requester_user_id;
          if(owner===null){
            if(!identity.has_shadow)return 'nullOwnerBlocked';
            if(mode==='backfill')return 'skipped';
          }else{
            const {rows:[subject]}=await client.query('SELECT id,pseudonymized_at FROM users WHERE id=$1 FOR SHARE',[owner]);
            assert(subject&&sameId(subject.id,owner));
            if(subject.pseudonymized_at!=null)return 'erasedBlocked';
          }
          const {rows:[raw]}=await client.query(`SELECT
            CASE WHEN octet_length(source_text)<=${MAX_BODY_BYTES} THEN source_text END AS source_text,
            CASE WHEN octet_length(normalized_source_text)<=${MAX_BODY_BYTES} THEN normalized_source_text END AS normalized_source_text,
            COALESCE(octet_length(source_text)>${MAX_BODY_BYTES},false)
              OR COALESCE(octet_length(normalized_source_text)>${MAX_BODY_BYTES},false) AS oversized
             FROM translation_requests WHERE id=$1 AND requester_user_id IS NOT DISTINCT FROM $2`,[id,owner]);
          assert(raw);if(raw.oversized)return 'oversizeBlocked';
          const row={...identity,...raw};
          const {rows:[shadow]}=await client.query(`SELECT request_id,
            CASE WHEN octet_length(source_text_encrypted)<=${MAX_ENVELOPE_BYTES} THEN source_text_encrypted END AS source_text_encrypted,
            CASE WHEN octet_length(normalized_source_text_encrypted)<=${MAX_ENVELOPE_BYTES} THEN normalized_source_text_encrypted END AS normalized_source_text_encrypted,
            encryption_version FROM translation_request_content_envelopes WHERE request_id=$1`,[id]);
          if(mode==='backfill'){
            if(shadow)return 'skipped';
            await writeShadow(client,row,env);return 'staged';
          }
          if(!shadow)return 'missing';
          verify(row,shadow,env);
          if(FIELDS.every(f=>parts(shadow[f+'_encrypted'])[1]===activeKeyId))
            return mode==='verify'?(owner===null?'nullOwnerVerified':'verified'):'skipped';
          if(mode==='verify')return 'activeKeyMismatch';
          const {rows:updated}=await client.query(`UPDATE translation_request_content_envelopes
            SET source_text_encrypted=$2,normalized_source_text_encrypted=$3,updated_at=NOW()
            WHERE request_id=$1 AND encryption_version=2 AND source_text_encrypted=$4 AND normalized_source_text_encrypted=$5
            RETURNING request_id,source_text_encrypted,normalized_source_text_encrypted,encryption_version`,
            [id,seal(row,'source_text',env),seal(row,'normalized_source_text',env),shadow.source_text_encrypted,shadow.normalized_source_text_encrypted]);
          assert(updated.length===1);verify(row,updated[0],env,true);return owner===null?'nullOwnerRotated':'rotated';
        }catch{throw failure();}
      },'translation_request_'+mode);
      result[outcome]++;
    }catch{result.failed++;}
  }
  return result;
}
async function ownerBatch(options){
  assert(STAGE_TRANSLATION_REQUESTS,'translation_request_encryption_stage_disabled');
  return ownerRun(options);
}
module.exports={STAGE_TRANSLATION_REQUESTS,READ_TRANSLATION_REQUESTS,TRANSLATION_REQUEST_CUTOVER_APPROVED,MAX_BODY_BYTES,
  seal,decrypt,projection,present,insertRequest,ownerRun,ownerBatch};
