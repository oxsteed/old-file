'use strict';
// Source-hard-OFF, independently of guest child-body stage. Queue/claimed
// mirror coverage, full strict read proof and owner cutover remain separate.
const STAGE_GUEST_INBOUND_BODY=false;
const READ_GUEST_INBOUND_BODY=false;
const GUEST_INBOUND_CUTOVER_APPROVED=false;
if(READ_GUEST_INBOUND_BODY&&(!STAGE_GUEST_INBOUND_BODY||!GUEST_INBOUND_CUTOVER_APPROVED))
  throw new Error('guest_inbound_cutover_not_approved');
const keyring=require('../utils/encryptionKeyring');
const {AppError}=require('../middleware/errorHandler');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES=64*1024;
const MAX_ENVELOPE_BYTES=Math.ceil((MAX_BODY_BYTES+1)/3)*4+512;
const VERSION=2;

function failure(code='guest_inbound_encryption_unavailable'){return new AppError('Guest inbound content is unavailable',503,code);}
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
  assert(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'&&status.activeKeyIds?.messaging&&!status.activeKeyIds.messaging.includes('bootstrap')
    &&(!env.ENCRYPTION_KEY||String(env.ENCRYPTION_KEY).trim().toLowerCase()!==String(env.OXSTEED_KEK).trim().toLowerCase()));
  return status.activeKeyIds.messaging;
}
function context(row){
  assert(typeof row?.id==='string'&&UUID.test(row.id)
    &&(row.client_request_id===null||(typeof row.client_request_id==='string'&&UUID.test(row.client_request_id))));
  assert(typeof row.message_present==='boolean');
  return {purpose:'messaging',table:'guest_inbound_body_envelopes',column:'message_encrypted',
    rowId:JSON.stringify([row.id.toLowerCase(),row.client_request_id===null?null:row.client_request_id.toLowerCase(),row.message_present])};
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
function seal(row,env=process.env){
  keyId(env);
  const value=keyring.encryptValue(encode(row.message),context({...row,message_present:row.message!==null}),env);
  parts(value);return value;
}
function decrypt(row,env=process.env){
  keyId(env);assert(Number(row.encryption_version)===VERSION);parts(row.message_encrypted);
  try{const value=decode(keyring.decryptValue(row.message_encrypted,context(row),env));assert((value!==null)===row.message_present);return value;}catch{throw failure();}
}


function sameNullableId(a,b){return a===null&&b===null||sameId(a,b);}
function verify(row,shadow,env,active=false){
  assert(shadow&&sameId(row.id,shadow.session_id)&&decrypt({...row,...shadow},env)===row.message);
  if(active)assert(parts(shadow.message_encrypted)[1]===keyId(env));
}
async function writeShadow(client,row,env){
  const {rows}=await client.query(`INSERT INTO guest_inbound_body_envelopes(session_id,message_encrypted,message_present,encryption_version)
     VALUES($1,$2,$3,$4) RETURNING session_id,message_encrypted,message_present,encryption_version`,
    [row.id,seal(row,env),row.message!==null,VERSION]);
  assert(rows.length===1);verify(row,rows[0],env,true);
}
const INSERT=Object.freeze({
  leave:`INSERT INTO guest_profile_chat_inbound
         (helper_id, business_id, guest_name, guest_email, message, client_request_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (client_request_id)
       WHERE client_request_id IS NOT NULL
       DO NOTHING
       RETURNING id, created_at`,
  legacy:`INSERT INTO guest_profile_chat_inbound
         (id, helper_id, business_id, guest_name, guest_email, session_status, helper_response_deadline, guest_consent_monitoring, consent_requested_at, created_at, client_request_id)
         VALUES ($1, $2, $3, $4, $5, 'waiting_for_helper', CURRENT_TIMESTAMP + INTERVAL '5 minutes', $6, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, $7)
         ON CONFLICT (client_request_id)
         WHERE client_request_id IS NOT NULL DO NOTHING
         RETURNING *`,
  pending:`INSERT INTO guest_profile_chat_inbound
           (helper_id, business_id, guest_name, guest_email, message, verification_status,
            helper_response_deadline)
         VALUES ($1, $2, $3, $4, NULL, 'pending', NOW() + ($5 || ' minutes')::interval)
         RETURNING id`,
});
const RETURN=' RETURNING id,client_request_id,message,created_at';
async function insertInbound(db,name,values,{stage=STAGE_GUEST_INBOUND_BODY,transactional=false,transaction=require('../utils/transaction').withTransaction,env=process.env}={}){
  assert(Object.hasOwn(INSERT,name));const sql=INSERT[name];
  if(!stage)return db.query(sql,values);
  const value=name==='leave'?values[4]:null,clientKey=name==='leave'?values[5]:name==='legacy'?values[6]:null;
  body(value);keyId(env);
  const inside=async client=>{
    try{
      const result=await client.query(sql.replace(/\s+RETURNING (?:id, created_at|id|\*)$/,RETURN),values);
      if(!result.rows.length)return result; // original conflict/retry caller owns authority
      const row=result.rows[0];
      assert(result.rows.length===1&&row.message===value&&sameNullableId(row.client_request_id,clientKey??null)
        &&(name!=='legacy'||sameId(row.id,values[0])));
      await writeShadow(client,row,env);
      return {...result,rows:[name==='leave'?{id:row.id,created_at:row.created_at}:{id:row.id}]};
    }catch{throw failure();}
  };
  return transactional?inside(db):transaction(db,inside,'insert_guest_inbound_encrypted');
}
const UPDATE=`UPDATE guest_profile_chat_inbound
           SET message = COALESCE(message, $2),
               last_guest_message_at = NOW(),
               last_activity_at = NOW(),
               guest_messages_count = COALESCE(guest_messages_count, 0) + 1
           WHERE id = $1`;
const FALLBACK=`UPDATE guest_profile_chat_inbound
           SET message = COALESCE(message, $2)
           WHERE id = $1`;
async function seedFirstBody(db,sessionId,message,{stage=STAGE_GUEST_INBOUND_BODY,transaction=require('../utils/transaction').withTransaction,env=process.env}={}){
  const values=[sessionId,message];
  if(!stage)return db.query(UPDATE,values).catch(()=>db.query(FALLBACK,values));
  body(message);keyId(env);
  const update=sql=>transaction(db,async client=>{
    try{
      const {rows:[before]}=await client.query(`SELECT id,client_request_id,
        CASE WHEN octet_length(message)<=${MAX_BODY_BYTES} THEN message END AS message,
        COALESCE(octet_length(message)>${MAX_BODY_BYTES},false) AS oversized
        FROM guest_profile_chat_inbound WHERE id=$1 FOR UPDATE`,[sessionId]);
      if(!before)return {rowCount:0,rows:[]};
      assert(!before.oversized&&sameId(before.id,sessionId));
      const result=await client.query(sql+RETURN,values);
      const row=result.rows[0];
      assert(result.rows.length===1&&sameId(row.id,sessionId)&&sameNullableId(row.client_request_id,before.client_request_id)
        &&row.message===(before.message===null?message:before.message));
      await writeShadow(client,row,env);
      return {...result,rows:[]};
    }catch(err){
      // Preserve only the known old-schema missing-column compatibility
      // fallback. A keyring/shadow/parity failure must not bypass encryption.
      if(err?.code==='42703'&&sql===UPDATE)throw Object.assign(new Error('Guest inbound metadata columns unavailable'),{code:'42703'});
      throw failure();
    }
  },'seed_guest_inbound_encrypted');
  try{return await update(UPDATE);}catch(err){if(err?.code!=='42703')throw err;return update(FALLBACK);}
}
function presence(alias='g'){
  assert(alias===''||alias==='g');const t=alias||'guest_profile_chat_inbound';
  return `(SELECT e.message_present FROM guest_inbound_body_envelopes e WHERE e.session_id=${t}.id)`;
}
function projection(alias='',strict=READ_GUEST_INBOUND_BODY){
  assert(alias===''||alias==='g');const t=alias||'guest_profile_chat_inbound',p=alias?alias+'.':'';
  if(!strict)return p+'message';
  return `${p}client_request_id AS _inbound_client_key,
    (SELECT CASE WHEN octet_length(e.message_encrypted)<=${MAX_ENVELOPE_BYTES} THEN e.message_encrypted END
      FROM guest_inbound_body_envelopes e WHERE e.session_id=${t}.id) AS _inbound_cipher,
    ${presence(alias)} AS _inbound_present,
    (SELECT e.encryption_version FROM guest_inbound_body_envelopes e WHERE e.session_id=${t}.id) AS _inbound_version`;
}
function present(row,sessionId,strict=READ_GUEST_INBOUND_BODY,env=process.env){
  if(!strict)return row;
  assert(row&&sameId(row.id,sessionId));
  const message=decrypt({id:row.id,client_request_id:row._inbound_client_key,message_encrypted:row._inbound_cipher,
    message_present:row._inbound_present,encryption_version:row._inbound_version},env);
  return {...Object.fromEntries(Object.entries(row).filter(([k])=>!k.startsWith('_inbound_'))),message};
}
async function ownerRun({db,transaction,afterId=null,limit=50,mode='backfill',env=process.env}){
  assert((afterId===null||UUID.test(afterId))&&Number.isSafeInteger(limit)&&limit>=1&&limit<=100
    &&['backfill','verify','rotate'].includes(mode));
  const activeKeyId=keyId(env);
  const filter=mode==='backfill'?' AND NOT EXISTS(SELECT 1 FROM guest_inbound_body_envelopes e WHERE e.session_id=g.id)':'';
  const {rows}=await db.query(`SELECT g.id FROM guest_profile_chat_inbound g WHERE ($1::uuid IS NULL OR g.id>$1)${filter}
      ORDER BY g.id LIMIT $2`,[afterId,limit]);
  const result={scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,
    oversizeBlocked:0,erasedBlocked:0,nextAfterId:afterId,activeKeyId};
  for(const {id} of rows){
    result.nextAfterId=String(id);
    try{
      const outcome=await transaction(db,async client=>{
        try{
          const {rows:[identity]}=await client.query(`SELECT id,client_request_id,guest_id,claimed_user_id
            FROM guest_profile_chat_inbound WHERE id=$1 FOR UPDATE`,[id]);
          if(!identity)return 'skipped';assert(sameId(identity.id,id));
          const subjects=[...new Set([identity.guest_id,identity.claimed_user_id].filter(Boolean))];
          if(subjects.length){
            const {rows:owners}=await client.query('SELECT id,pseudonymized_at FROM users WHERE id=ANY($1::uuid[]) FOR SHARE',[subjects]);
            assert(owners.length===subjects.length);
            if(owners.some(u=>u.pseudonymized_at!=null))return 'erasedBlocked';
          }
          const {rows:[raw]}=await client.query(`SELECT CASE WHEN octet_length(message)<=${MAX_BODY_BYTES} THEN message END AS message,
             COALESCE(octet_length(message)>${MAX_BODY_BYTES},false) AS oversized FROM guest_profile_chat_inbound WHERE id=$1`,[id]);
          assert(raw);if(raw.oversized)return 'oversizeBlocked';const row={...identity,...raw};
          const {rows:[shadow]}=await client.query(`SELECT session_id,
            CASE WHEN octet_length(message_encrypted)<=${MAX_ENVELOPE_BYTES} THEN message_encrypted END AS message_encrypted,
            message_present,encryption_version FROM guest_inbound_body_envelopes WHERE session_id=$1`,[id]);
          if(mode==='backfill'){
            if(shadow)return 'skipped';await writeShadow(client,row,env);return 'staged';
          }
          if(!shadow)return 'missing';verify(row,shadow,env);
          if(parts(shadow.message_encrypted)[1]===activeKeyId)return mode==='verify'?'verified':'skipped';
          if(mode==='verify')return 'activeKeyMismatch';
          const {rows:updated}=await client.query(`UPDATE guest_inbound_body_envelopes
            SET message_encrypted=$2,updated_at=NOW() WHERE session_id=$1 AND encryption_version=2 AND message_encrypted=$3
            RETURNING session_id,message_encrypted,message_present,encryption_version`,[id,seal(row,env),shadow.message_encrypted]);
          assert(updated.length===1);verify(row,updated[0],env,true);return 'rotated';
        }catch{throw failure();}
      },'guest_inbound_'+mode);
      result[outcome]++;
    }catch{result.failed++;}
  }
  return result;
}
async function ownerBatch(options){
  assert(STAGE_GUEST_INBOUND_BODY,'guest_inbound_encryption_stage_disabled');return ownerRun(options);
}
module.exports={STAGE_GUEST_INBOUND_BODY,READ_GUEST_INBOUND_BODY,GUEST_INBOUND_CUTOVER_APPROVED,MAX_BODY_BYTES,
  seal,decrypt,projection,presence,present,insertInbound,seedFirstBody,ownerRun,ownerBatch};
