'use strict';

// Independently staged, source-hard-OFF. Delivery/primary/notification
// mirror proof and owner verification require separate reviewed cutover.
const STAGE_SCHEDULED_MESSAGES=false;
const READ_SCHEDULED_MESSAGES=false;
const SCHEDULED_MESSAGE_CUTOVER_APPROVED=false;
if(READ_SCHEDULED_MESSAGES&&(!STAGE_SCHEDULED_MESSAGES||!SCHEDULED_MESSAGE_CUTOVER_APPROVED))
  throw new Error('scheduled_message_read_cutover_not_approved');

const ownerGates=require('./messageOwnerMaintenanceGates');
const keyring=require('../utils/encryptionKeyring');
const {AppError}=require('../middleware/errorHandler');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES=64*1024;
const MAX_ENVELOPE_BYTES=Math.ceil(MAX_BODY_BYTES/3)*4+512;
const VERSION=2;
const CONTEXT=['id','conversation_id','sender_id','client_message_id'];
const FULL=[...CONTEXT,'attachments','metadata','scheduled_for','status','sent_message_id','failure_reason','created_at','updated_at'];

function failure(code='scheduled_message_encryption_unavailable'){return new AppError('Scheduled message content is unavailable',503,code);}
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
  return {purpose:'messaging',table:'scheduled_message_content_envelopes',column:'content_encrypted',
    rowId:JSON.stringify(CONTEXT.map(k=>row[k].toLowerCase()))};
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
  const value=keyring.encryptValue(body(row.content),context(row),env);
  parts(value);return value;
}
function decrypt(row,env=process.env){
  keyId(env);assert(Number(row.encryption_version)===VERSION);parts(row.content_encrypted);
  try{return body(keyring.decryptValue(row.content_encrypted,context(row),env));}catch{throw failure();}
}
async function writeShadow(client,row,env){
  const encrypted=seal(row,env);
  const {rows}=await client.query(
    `INSERT INTO scheduled_message_content_envelopes(scheduled_message_id,content_encrypted,encryption_version)
      VALUES($1,$2,$3) RETURNING scheduled_message_id,content_encrypted,encryption_version`,[row.id,encrypted,VERSION]);
  assert(rows.length===1&&sameId(rows[0].scheduled_message_id,row.id)
    &&decrypt({...row,...rows[0]},env)===row.content&&parts(rows[0].content_encrypted)[1]===keyId(env));
}
function metadataProjection(alias=''){
  assert(alias===''||alias==='sm');
  return FULL.map(k=>alias?alias+'.'+k:k).join(', ');
}
function fullProjection(alias='',strict=READ_SCHEDULED_MESSAGES){
  assert(alias===''||alias==='sm');
  if(!strict)return alias?alias+'.*':'*';
  const table=alias||'scheduled_messages';
  return [
    metadataProjection(alias),
    `(SELECT e.content_encrypted FROM scheduled_message_content_envelopes e WHERE e.scheduled_message_id=${table}.id) AS _scheduled_body_encrypted`,
    `(SELECT e.encryption_version FROM scheduled_message_content_envelopes e WHERE e.scheduled_message_id=${table}.id) AS _scheduled_body_version`,
  ].join(', ');
}
function stripInternal(row){return Object.fromEntries(Object.entries(row).filter(([key])=>!key.startsWith('_scheduled_body_')));}
function present(row,conversationId,senderId,strict=READ_SCHEDULED_MESSAGES,env=process.env){
  if(!strict)return row;
  assert(row&&sameId(row.conversation_id,conversationId)&&sameId(row.sender_id,senderId));
  const content=decrypt({...row,content_encrypted:row._scheduled_body_encrypted,encryption_version:row._scheduled_body_version},env);
  return {...stripInternal(row),content};
}
const INSERT=`INSERT INTO scheduled_messages
         (conversation_id, sender_id, content, attachments, metadata, scheduled_for)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6) RETURNING *`;
const UPDATE=`UPDATE scheduled_messages
            SET content = $1, scheduled_for = $2, updated_at = NOW()
          WHERE id = $3 AND conversation_id = $4 AND sender_id = $5 AND status = 'pending'
          RETURNING *`;
async function insertSchedule(db,values,{stage=STAGE_SCHEDULED_MESSAGES,env=process.env,transactional=false}={}){
  if(!stage)return db.query(INSERT,values);
  body(values[2]);
  const inside=async client=>{
    const result=await client.query(INSERT,values);
    const row=result.rows[0];
    assert(result.rows.length===1&&sameId(row.conversation_id,values[0])&&sameId(row.sender_id,values[1])
      &&row.content===Buffer.from(values[2],'utf8').toString('utf8')&&row.status==='pending');
    await writeShadow(client,row,env);return result;
  };
  return transactional?inside(db):require('../utils/transaction').withTransaction(db,inside,'insert_scheduled_message_encrypted');
}
async function updateSchedule(client,values,{stage=STAGE_SCHEDULED_MESSAGES,env=process.env}={}){
  if(!stage)return client.query(UPDATE,values);
  body(values[0]);
  const result=await client.query(UPDATE,values);
  if(!result.rows.length)return result;
  const row=result.rows[0];
  assert(result.rows.length===1&&sameId(row.id,values[2])&&sameId(row.conversation_id,values[3])
    &&sameId(row.sender_id,values[4])&&row.status==='pending'&&row.content===Buffer.from(values[0],'utf8').toString('utf8'));
  // The DB content UPDATE trigger invalidated the previous shadow.
  await writeShadow(client,row,env);return result;
}

// Only existing approved erasure transaction with actual user proof.
// No actual sender body read; marker and pending cancel, terminal states
// and all other existing metadata retained. DB trigger covers rollback.
async function eraseSchedulesForUser(client,userId){
  return client.query(
    `UPDATE scheduled_messages sm SET content='[erased]',
         status=CASE WHEN sm.status='pending' THEN 'cancelled' ELSE sm.status END, updated_at=NOW()
       WHERE sm.sender_id=$1 AND EXISTS(SELECT 1 FROM users u WHERE u.id=sm.sender_id
         AND u.pseudonymized_at IS NOT NULL AND u.deleted_at IS NOT NULL)`,[userId]);
}

// Exact owner-proven historical redaction is explicit. Verify intentionally
// redacted terminal schedules WITHOUT expecting ciphertext of the marker.
async function ownerRunCore({db,transaction,afterId=null,limit=50,mode='backfill',env=process.env}){
  assert((afterId===null||UUID.test(afterId))&&Number.isSafeInteger(limit)&&limit>=1&&limit<=100
    &&['backfill','verify','rotate','redact-erased'].includes(mode));
  const activeKeyId=keyId(env);
  const filter=mode==='backfill'?' AND NOT EXISTS(SELECT 1 FROM scheduled_message_content_envelopes e WHERE e.scheduled_message_id=sm.id)':'';
  const {rows}=await db.query(
    `SELECT sm.id FROM scheduled_messages sm WHERE ($1::uuid IS NULL OR sm.id>$1)${filter}
      ORDER BY sm.id LIMIT $2`,[afterId,limit]);
  const result={scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,
    erasedRedacted:0,erasedBlocked:0,ambiguousErasure:0,redacted:0,nextAfterId:afterId,activeKeyId};
  for(const {id} of rows){
    result.nextAfterId=String(id);
    try{
      const outcome=await transaction(db,async client=>{
        // Same schedule row lock as edit/delivery. No raw body selected
        // before actual sender-erasure proof and immutable scope check.
        const {rows:[identity]}=await client.query(
          `SELECT sm.id,sm.conversation_id,sm.sender_id,sm.client_message_id,sm.status,
                  (sm.content='[erased]') AS erased_marker,u.pseudonymized_at,u.deleted_at AS account_deleted_at,
                  EXISTS(SELECT 1 FROM scheduled_message_content_envelopes e WHERE e.scheduled_message_id=sm.id) AS has_shadow
             FROM scheduled_messages sm JOIN users u ON u.id=sm.sender_id
            WHERE sm.id=$1 FOR UPDATE OF sm`,[id]);
        if(!identity)return 'skipped';
        assert(sameId(identity.id,id));
        context(identity);
        if(identity.pseudonymized_at!=null){
          if(identity.account_deleted_at==null)return 'ambiguousErasure';
          if(identity.erased_marker===true&&identity.status!=='pending'&&identity.has_shadow===false)return 'erasedRedacted';
          if(mode!=='redact-erased')return 'erasedBlocked';
          const {rows:changed}=await client.query(
            `UPDATE scheduled_messages sm SET content='[erased]',
                 status=CASE WHEN sm.status='pending' THEN 'cancelled' ELSE sm.status END,updated_at=NOW()
               WHERE sm.id=$1 AND sm.sender_id=$2 AND EXISTS(SELECT 1 FROM users u WHERE u.id=sm.sender_id
                 AND u.pseudonymized_at IS NOT NULL AND u.deleted_at IS NOT NULL)
               RETURNING sm.id`,[id,identity.sender_id]);
          assert(changed.length===1&&sameId(changed[0].id,id));
          return 'redacted';
        }
        if(mode==='redact-erased')return 'skipped';
        // An ordinary user's literal marker is genuine retained content,
        // not subject-erasure proof. Ordinary deleted-but-not-pseudonymized
        // account remains its existing retention scope.
        const {rows:[raw]}=await client.query(
          'SELECT content FROM scheduled_messages WHERE id=$1 AND conversation_id=$2 AND sender_id=$3 AND client_message_id=$4',
          [id,identity.conversation_id,identity.sender_id,identity.client_message_id]);
        assert(raw);
        const row={...identity,...raw};
        const {rows:[shadow]}=await client.query(
          'SELECT scheduled_message_id,content_encrypted,encryption_version FROM scheduled_message_content_envelopes WHERE scheduled_message_id=$1',[id]);
        if(mode==='backfill'){
          if(shadow)return 'skipped';
          await writeShadow(client,row,env);return 'staged';
        }
        if(!shadow)return 'missing';
        assert(sameId(shadow.scheduled_message_id,id)&&decrypt({...row,...shadow},env)===row.content);
        if(parts(shadow.content_encrypted)[1]===activeKeyId)return mode==='verify'?'verified':'skipped';
        if(mode==='verify')return 'activeKeyMismatch';
        const encrypted=seal(row,env);
        const {rows:updated}=await client.query(
          `UPDATE scheduled_message_content_envelopes SET content_encrypted=$2,updated_at=NOW()
             WHERE scheduled_message_id=$1 AND encryption_version=2 AND content_encrypted=$3
             RETURNING scheduled_message_id,content_encrypted,encryption_version`,[id,encrypted,shadow.content_encrypted]);
        assert(updated.length===1&&sameId(updated[0].scheduled_message_id,id)
          &&decrypt({...row,...updated[0]},env)===row.content&&parts(updated[0].content_encrypted)[1]===activeKeyId);
        return 'rotated';
      },'scheduled_message_'+mode);
      result[outcome]++;
    }catch{result.failed++;}
  }
  return result;
}
async function ownerRun(options){
  assert(ownerGates.scheduledMessageOwnerMaintenanceEnabled(),'scheduled_message_encryption_owner_maintenance_disabled');
  return ownerRunCore(options);
}
async function ownerBatch(options){
  assert(ownerGates.scheduledMessageOwnerMaintenanceEnabled(),'scheduled_message_encryption_owner_maintenance_disabled');
  assert(STAGE_SCHEDULED_MESSAGES,'scheduled_message_encryption_stage_disabled');
  return ownerRun(options);
}
module.exports={STAGE_SCHEDULED_MESSAGES,READ_SCHEDULED_MESSAGES,SCHEDULED_MESSAGE_CUTOVER_APPROVED,MAX_BODY_BYTES,VERSION,
  fullProjection,metadataProjection,stripInternal,present,seal,decrypt,insertSchedule,updateSchedule,eraseSchedulesForUser,ownerRun,ownerBatch,failure};
