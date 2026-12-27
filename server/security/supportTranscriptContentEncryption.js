'use strict';
// Mixed-subject historical redaction/provenance and existing retained expired
// snapshots require separate owner-approved retention/erasure proof.
const STAGE_SUPPORT_TRANSCRIPTS=false;
const READ_SUPPORT_TRANSCRIPTS=false;
const SUPPORT_TRANSCRIPT_CUTOVER_APPROVED=false;
if(READ_SUPPORT_TRANSCRIPTS&&(!STAGE_SUPPORT_TRANSCRIPTS||!SUPPORT_TRANSCRIPT_CUTOVER_APPROVED))
  throw new Error('support_transcript_cutover_not_approved');
const keyring=require('../utils/encryptionKeyring');
const {AppError}=require('../middleware/errorHandler');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES=16*1024*1024;
const MAX_ENVELOPE_BYTES=Math.ceil(MAX_BODY_BYTES/3)*4+512;
const VERSION=2;
const CONTEXT=['id','conversation_id','created_by'];

function failure(code='support_transcript_encryption_unavailable'){return new AppError('Support transcript content is unavailable',503,code);}
function assert(ok,code){if(!ok)throw failure(code);}
function sameId(a,b){return typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();}
function body(value){assert(typeof value==='string'&&Buffer.byteLength(value,'utf8')<=MAX_BODY_BYTES);return value;}
function keyId(env){
  const status=keyring.keyringStatus(env);
  assert(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'&&status.activeKeyIds?.messaging);
  return status.activeKeyIds.messaging;
}
function context(row){
  assert(CONTEXT.every(k=>typeof row?.[k]==='string'&&UUID.test(row[k])));
  assert(Number.isSafeInteger(row.message_count)&&row.message_count>=0&&row.message_count<=200
    &&typeof row.expiry_epoch==='string'&&/^-?\d{1,16}\.\d{6}$/.test(row.expiry_epoch));
  return {purpose:'messaging',table:'support_transcript_content_envelopes',column:'redacted_text_encrypted',
    rowId:JSON.stringify([...CONTEXT.map(k=>row[k].toLowerCase()),row.message_count,row.expiry_epoch])};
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
function seal(row,env=process.env){
  keyId(env);
  const value=keyring.encryptValue(body(row.redacted_text),context(row),env);
  parts(value);return value;
}
function decrypt(row,env=process.env){
  keyId(env);assert(Number(row.encryption_version)===VERSION);parts(row.redacted_text_encrypted);
  try{return body(keyring.decryptValue(row.redacted_text_encrypted,context(row),env));}catch{throw failure();}
}

const INSERT=`INSERT INTO msg_support_transcripts
         (conversation_id, created_by, redacted_text, message_count, expires_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`;
const METADATA='id,conversation_id,created_by,message_count,expires_at,EXTRACT(EPOCH FROM expires_at)::numeric(24,6)::text AS expiry_epoch';
function verify(row,shadow,env,active=false){
  assert(shadow&&sameId(shadow.transcript_id,row.id));
  assert(decrypt({...row,...shadow},env)===row.redacted_text);
  if(active)assert(parts(shadow.redacted_text_encrypted)[1]===keyId(env));
}
async function writeShadow(client,row,env){
  const encrypted=seal(row,env);
  const {rows}=await client.query(`INSERT INTO support_transcript_content_envelopes
     (transcript_id,redacted_text_encrypted,encryption_version) VALUES($1,$2,$3)
      RETURNING transcript_id,redacted_text_encrypted,encryption_version`,[row.id,encrypted,VERSION]);
  assert(rows.length===1);verify(row,rows[0],env,true);
}
// A staged large snapshot may use several bounded copies during AEAD/parity.
// Reject rather than queue indefinitely on a process under concurrent load.
let inFlight=0;
async function bounded(fn){
  assert(inFlight<2,'support_transcript_encryption_busy');
  inFlight++;
  try{return await fn();}finally{inFlight--;}
}
async function insertTranscript(db,values,{stage=STAGE_SUPPORT_TRANSCRIPTS,transaction=require('../utils/transaction').withTransaction,env=process.env}={}){
  if(!stage)return db.query(INSERT,values);
  body(values[2]);keyId(env);
  return bounded(()=>transaction(db,async client=>{
    try{
      const result=await client.query(INSERT+',conversation_id,created_by,redacted_text,message_count,expires_at,EXTRACT(EPOCH FROM expires_at)::numeric(24,6)::text AS expiry_epoch',values);
      const row=result.rows[0];
      assert(result.rows.length===1&&sameId(row.conversation_id,values[0])&&sameId(row.created_by,values[1])
        &&row.redacted_text===values[2]&&row.message_count===values[3]
        &&new Date(row.expires_at).toISOString()===new Date(values[4]).toISOString());
      await writeShadow(client,row,env);
      return {...result,rows:[{id:row.id}]};
    }catch{throw failure();}
  },'insert_support_transcript_encrypted'));
}
function strictProjection(){
  return `${METADATA},
    (SELECT CASE WHEN octet_length(e.redacted_text_encrypted)<=${MAX_ENVELOPE_BYTES} THEN e.redacted_text_encrypted END
       FROM support_transcript_content_envelopes e WHERE e.transcript_id=msg_support_transcripts.id) AS redacted_text_encrypted,
    (SELECT e.encryption_version FROM support_transcript_content_envelopes e WHERE e.transcript_id=msg_support_transcripts.id) AS encryption_version`;
}
function dto(row,text){
  return {conversation_id:row.conversation_id,redacted_text:text,message_count:row.message_count,expires_at:row.expires_at};
}
// Caller must verify the existing HMAC bearer before calling. Retain the
// independent DB-expiry check prior to decrypt; no fallback/reconstructed text.
async function readTranscript(db,verified,{strict=READ_SUPPORT_TRANSCRIPTS,env=process.env}={}){
  if(!strict){
    const result=await db.query(`SELECT conversation_id, redacted_text, message_count, expires_at
       FROM msg_support_transcripts WHERE id = $1`,[verified.id]);
    return result?.rows?.[0];
  }
  return bounded(async()=>{
    if(!verified||!Number.isFinite(verified.expSeconds)||verified.expSeconds*1000<=Date.now())return null;
    const {rows:[row]}=await db.query(`SELECT ${strictProjection()} FROM msg_support_transcripts WHERE id=$1`,[verified.id]);
    if(!row||new Date(row.expires_at)<=new Date()||verified.expSeconds*1000<=Date.now())return null;
    assert(sameId(row.id,verified.id));
    const text=decrypt(row,env);
    if(new Date(row.expires_at)<=new Date()||verified.expSeconds*1000<=Date.now())return null;
    return dto(row,text);
  });
}
async function ownerRun({db,transaction,afterId=null,limit=5,mode='backfill',env=process.env}){
  assert((afterId===null||UUID.test(afterId))&&Number.isSafeInteger(limit)&&limit>=1&&limit<=10
    &&['backfill','verify','rotate'].includes(mode));
  const activeKeyId=keyId(env);
  const filter=mode==='backfill'?' AND NOT EXISTS(SELECT 1 FROM support_transcript_content_envelopes e WHERE e.transcript_id=t.id)':'';
  const {rows}=await db.query(`SELECT t.id FROM msg_support_transcripts t WHERE ($1::uuid IS NULL OR t.id>$1)${filter}
      ORDER BY t.id LIMIT $2`,[afterId,limit]);
  const result={scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,
    erasedBlocked:0,oversizeBlocked:0,nextAfterId:afterId,activeKeyId};
  for(const {id} of rows){
    result.nextAfterId=String(id);
    try{
      const outcome=await bounded(()=>transaction(db,async client=>{
        try{
          const {rows:[identity]}=await client.query(`SELECT t.id,t.conversation_id,t.created_by,t.message_count,t.expires_at,
            EXTRACT(EPOCH FROM t.expires_at)::numeric(24,6)::text AS expiry_epoch,u.pseudonymized_at
            FROM msg_support_transcripts t JOIN users u ON u.id=t.created_by WHERE t.id=$1 FOR UPDATE OF t FOR SHARE OF u`,[id]);
          if(!identity)return 'skipped';
          assert(sameId(identity.id,id));
          if(identity.pseudonymized_at!=null)return 'erasedBlocked';
          context(identity);
          const {rows:[raw]}=await client.query(`SELECT CASE WHEN octet_length(redacted_text)<=${MAX_BODY_BYTES} THEN redacted_text END AS redacted_text
            FROM msg_support_transcripts WHERE id=$1 AND conversation_id=$2 AND created_by=$3`,[id,identity.conversation_id,identity.created_by]);
          assert(raw);if(raw.redacted_text===null)return 'oversizeBlocked';
          const row={...identity,...raw};
          const {rows:[shadow]}=await client.query(`SELECT transcript_id,
            CASE WHEN octet_length(redacted_text_encrypted)<=${MAX_ENVELOPE_BYTES} THEN redacted_text_encrypted END AS redacted_text_encrypted,
            encryption_version FROM support_transcript_content_envelopes WHERE transcript_id=$1`,[id]);
          if(mode==='backfill'){
            if(shadow)return 'skipped';
            await writeShadow(client,row,env);return 'staged';
          }
          if(!shadow)return 'missing';
          verify(row,shadow,env);
          if(parts(shadow.redacted_text_encrypted)[1]===activeKeyId)return mode==='verify'?'verified':'skipped';
          if(mode==='verify')return 'activeKeyMismatch';
          const {rows:updated}=await client.query(`UPDATE support_transcript_content_envelopes
            SET redacted_text_encrypted=$2,updated_at=NOW() WHERE transcript_id=$1 AND encryption_version=2
              AND redacted_text_encrypted=$3 RETURNING transcript_id,redacted_text_encrypted,encryption_version`,
            [id,seal(row,env),shadow.redacted_text_encrypted]);
          assert(updated.length===1);verify(row,updated[0],env,true);return 'rotated';
        }catch{throw failure();}
      },'support_transcript_'+mode));
      result[outcome]++;
    }catch{result.failed++;}
  }
  return result;
}
async function ownerBatch(options){
  assert(STAGE_SUPPORT_TRANSCRIPTS,'support_transcript_encryption_stage_disabled');
  return ownerRun(options);
}
module.exports={STAGE_SUPPORT_TRANSCRIPTS,READ_SUPPORT_TRANSCRIPTS,SUPPORT_TRANSCRIPT_CUTOVER_APPROVED,MAX_BODY_BYTES,
  seal,decrypt,strictProjection,insertTranscript,readTranscript,ownerRun,ownerBatch};
