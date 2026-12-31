'use strict';

// Independently staged; no environment or request can turn either on.
// Primary strict read and owner proof remain separate cutover blockers.
const STAGE_MESSAGE_EDIT_HISTORY=false;
const READ_MESSAGE_EDIT_HISTORY=false;
const EDIT_HISTORY_CUTOVER_APPROVED=false;
if(READ_MESSAGE_EDIT_HISTORY&&(!STAGE_MESSAGE_EDIT_HISTORY||!EDIT_HISTORY_CUTOVER_APPROVED))
  throw new Error('message_edit_history_read_cutover_not_approved');

const ownerGates=require('./messageOwnerMaintenanceGates');
const keyring=require('../utils/encryptionKeyring');
const {AppError}=require('../middleware/errorHandler');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY_BYTES=64*1024;
const MAX_ENVELOPE_BYTES=Math.ceil(MAX_BODY_BYTES/3)*4+512;
const MAX_HISTORY_ROWS=500;
const VERSION=2;

function failure(code='message_edit_history_encryption_unavailable'){
  return new AppError('Message edit history is unavailable',503,code);
}
function assert(ok,code){if(!ok)throw failure(code);}
function sameId(a,b){return typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();}
function body(value){assert(typeof value==='string'&&Buffer.byteLength(value,'utf8')<=MAX_BODY_BYTES);return value;}
function keyId(env){
  const status=keyring.keyringStatus(env);
  assert(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'&&status.activeKeyIds?.messaging);
  return status.activeKeyIds.messaging;
}
function context(row){
  assert(UUID.test(row?.id)&&UUID.test(row?.message_id)&&UUID.test(row?.conversation_id)
    &&UUID.test(row?.user_id)&&UUID.test(row?.sender_id)&&sameId(row.user_id,row.sender_id));
  return {purpose:'messaging',table:'message_edit_history_envelopes',column:'previous_content_encrypted',
    rowId:JSON.stringify([row.id.toLowerCase(),row.message_id.toLowerCase(),row.conversation_id.toLowerCase(),
      row.sender_id.toLowerCase(),row.user_id.toLowerCase()])};
}
function canonical(segment,length,allowEmpty=false){
  assert(typeof segment==='string'&&segment.length<=MAX_ENVELOPE_BYTES&&(allowEmpty||segment.length>0));
  const bytes=Buffer.from(segment,'base64url');
  assert(bytes.toString('base64url')===segment&&(length===undefined||bytes.length===length));
  return bytes;
}
function parts(value){
  assert(typeof value==='string'&&value.length<=MAX_ENVELOPE_BYTES);
  const p=value.split('.');
  assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1]));
  canonical(p[2],12);
  assert(canonical(p[3],undefined,true).length<=MAX_BODY_BYTES);
  canonical(p[4],16);
  return p;
}
function seal(row,env=process.env){
  keyId(env);
  const value=keyring.encryptValue(body(row.previous_content),context(row),env);
  parts(value);
  return value;
}
function decrypt(row,env=process.env){
  keyId(env);
  assert(Number(row.encryption_version)===VERSION);
  parts(row.previous_content_encrypted);
  try{return body(keyring.decryptValue(row.previous_content_encrypted,context(row),env));}
  catch{throw failure();}
}
async function writeShadow(client,row,env){
  const encrypted=seal(row,env);
  const {rows}=await client.query(
    `INSERT INTO message_edit_history_envelopes(history_id,previous_content_encrypted,encryption_version)
      VALUES($1,$2,$3) RETURNING history_id,previous_content_encrypted,encryption_version`,[row.id,encrypted,VERSION]);
  assert(rows.length===1&&sameId(rows[0].history_id,row.id)
    &&decrypt({...row,...rows[0]},env)===row.previous_content
    &&parts(rows[0].previous_content_encrypted)[1]===keyId(env));
}

// The caller's edit transaction owns the locked live parent and exact
// predecessor. Legacy source-OFF SQL and positional parameters unchanged.
async function insertHistory(client,{messageId,conversationId,userId,previousContent,parent},
  {stage=STAGE_MESSAGE_EDIT_HISTORY,env=process.env}={}){
  if(!stage)return client.query(
    `INSERT INTO message_edit_history (message_id, user_id, previous_content)
     VALUES ($1, $2, $3)`,[messageId,userId,previousContent]);
  body(previousContent);
  assert(parent&&sameId(parent.id,messageId)&&sameId(parent.conversation_id,conversationId)
    &&sameId(parent.sender_id,userId)&&parent.deleted_at===null&&parent.pseudonymized_at===null);
  const {rows}=await client.query(
    `INSERT INTO message_edit_history (message_id,user_id,previous_content)
      VALUES($1,$2,$3) RETURNING id,message_id,user_id,previous_content`,[messageId,userId,previousContent]);
  assert(rows.length===1&&sameId(rows[0].message_id,messageId)&&sameId(rows[0].user_id,userId)
    &&rows[0].previous_content===Buffer.from(previousContent,'utf8').toString('utf8'));
  await writeShadow(client,{...rows[0],conversation_id:conversationId,sender_id:parent.sender_id},env);
  return {rows:[],rowCount:1};
}

// Caller has already checked canonical thread admission and holds a
// SHARE lock on the exact live, non-pseudonymized parent. Never select
// previous_content in strict mode; preserve the original history DTO.
async function readHistoryStrict(client,parent,conversationId,env=process.env){
  assert(parent&&UUID.test(parent.id)&&sameId(parent.conversation_id,conversationId)
    &&UUID.test(parent.sender_id)&&parent.deleted_at===null&&parent.pseudonymized_at===null);
  const {rows}=await client.query(
    `SELECT h.id,h.message_id,h.user_id,h.edited_at,m.conversation_id,m.sender_id,
            e.previous_content_encrypted,e.encryption_version
       FROM message_edit_history h JOIN messages m ON m.id=h.message_id
       JOIN users u ON u.id=m.sender_id
       LEFT JOIN message_edit_history_envelopes e ON e.history_id=h.id
      WHERE h.message_id=$1 AND m.conversation_id=$2 AND m.sender_id=$3
        AND m.deleted_at IS NULL AND u.pseudonymized_at IS NULL
      ORDER BY h.edited_at DESC LIMIT $4`,
    [parent.id,conversationId,parent.sender_id,MAX_HISTORY_ROWS+1]);
  assert(rows.length<=MAX_HISTORY_ROWS,'message_edit_history_limit_unavailable');
  return rows.map(row=>{
    assert(sameId(row.message_id,parent.id)&&sameId(row.conversation_id,conversationId)
      &&sameId(row.sender_id,parent.sender_id)&&sameId(row.user_id,parent.sender_id));
    return {previous_content:decrypt(row,env),edited_at:row.edited_at};
  });
}

// Only the existing authorized subject erasure transaction calls this.
// Scope proof is also enforced at the DB trigger for old-binary rollback.
async function eraseHistoryForUser(client,userId){
  return client.query(
    `DELETE FROM message_edit_history h USING messages m, users u
      WHERE h.message_id=m.id AND m.sender_id=$1 AND u.id=m.sender_id
        AND u.pseudonymized_at IS NOT NULL AND u.deleted_at IS NOT NULL
        AND m.content='[erased]' AND m.deleted_at IS NOT NULL`,[userId]);
}
function parentState(row){
  const exactMarker=row.erased_marker===true&&row.deleted_at!=null;
  const subjectErased=row.pseudonymized_at!=null&&row.account_deleted_at!=null;
  if(exactMarker&&subjectErased)return 'erased';
  // Neither ordinary literal/soft-delete nor an inconsistent partial
  // pseudonymization proves a prior-body purge. Do not stage or read it.
  if(exactMarker||row.pseudonymized_at!=null)return 'ambiguous';
  return 'retained';
}

// Explicit owner batches lock parent before history, same order as edit/
// erase. Do not SELECT old previous_content for erased/ambiguous rows.
async function ownerRunCore({db,transaction,afterId=null,limit=50,mode='backfill',env=process.env}){
  assert((afterId===null||UUID.test(afterId))&&Number.isSafeInteger(limit)&&limit>=1&&limit<=100
    &&['backfill','verify','rotate','purge-erased'].includes(mode));
  const activeKeyId=keyId(env);
  const filter=mode==='backfill'?' AND NOT EXISTS(SELECT 1 FROM message_edit_history_envelopes e WHERE e.history_id=h.id)':'';
  const {rows}=await db.query(
    `SELECT h.id,h.message_id FROM message_edit_history h WHERE ($1::uuid IS NULL OR h.id>$1)${filter}
      ORDER BY h.id LIMIT $2`,[afterId,limit]);
  const result={scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,
    activeKeyMismatch:0,erasedBlocked:0,ambiguousErasure:0,purged:0,nextAfterId:afterId,activeKeyId};
  for(const {id,message_id:messageId} of rows){
    result.nextAfterId=String(id);
    try{
      const state=await transaction(db,async client=>{
        const {rows:[parent]}=await client.query(
          `SELECT m.id,m.conversation_id,m.sender_id,m.deleted_at,
                  (m.content='[erased]') AS erased_marker,u.pseudonymized_at,u.deleted_at AS account_deleted_at
             FROM messages m JOIN users u ON u.id=m.sender_id
            WHERE m.id=$1 FOR UPDATE OF m`,[messageId]);
        if(!parent)return 'skipped'; // hard delete/cascade since candidate scan
        const classification=parentState(parent);
        if(classification==='ambiguous')return 'ambiguousErasure';
        if(classification==='erased'){
          if(mode!=='purge-erased')return 'erasedBlocked';
          // Exact existing persisted subject/parent erasure only. No
          // historical prior body SELECT, no restoration, cascade shadow.
          const removed=await client.query(
            `DELETE FROM message_edit_history h USING messages m, users u
              WHERE h.id=$1 AND h.message_id=$2 AND m.id=h.message_id
                AND u.id=m.sender_id AND m.content='[erased]' AND m.deleted_at IS NOT NULL
                AND u.pseudonymized_at IS NOT NULL AND u.deleted_at IS NOT NULL
              RETURNING h.id`,[id,messageId]);
          return removed.rows.length===1?'purged':'skipped';
        }
        if(mode==='purge-erased')return 'skipped';
        const {rows:[identity]}=await client.query(
          'SELECT id,message_id,user_id FROM message_edit_history WHERE id=$1 AND message_id=$2 FOR UPDATE',[id,messageId]);
        if(!identity)return 'skipped';
        // Validate the actual immutable editor/parent relationship before
        // requesting a prior body, including malformed historical rows.
        assert(sameId(identity.id,id)&&sameId(identity.message_id,parent.id)&&sameId(identity.user_id,parent.sender_id));
        const {rows:[content]}=await client.query(
          'SELECT previous_content FROM message_edit_history WHERE id=$1 AND message_id=$2 AND user_id=$3',[id,messageId,parent.sender_id]);
        assert(content);
        const row={...identity,...content,conversation_id:parent.conversation_id,sender_id:parent.sender_id};
        const {rows:[shadow]}=await client.query(
          'SELECT history_id,previous_content_encrypted,encryption_version FROM message_edit_history_envelopes WHERE history_id=$1',[id]);
        if(mode==='backfill'){
          if(shadow)return 'skipped';
          await writeShadow(client,row,env);return 'staged';
        }
        if(!shadow)return 'missing';
        assert(sameId(shadow.history_id,row.id)&&decrypt({...row,...shadow},env)===row.previous_content);
        if(parts(shadow.previous_content_encrypted)[1]===activeKeyId)return mode==='verify'?'verified':'skipped';
        if(mode==='verify')return 'activeKeyMismatch';
        const encrypted=seal(row,env);
        const {rows:updated}=await client.query(
          `UPDATE message_edit_history_envelopes SET previous_content_encrypted=$2,updated_at=NOW()
            WHERE history_id=$1 AND encryption_version=2 AND previous_content_encrypted=$3
            RETURNING history_id,previous_content_encrypted,encryption_version`,[id,encrypted,shadow.previous_content_encrypted]);
        assert(updated.length===1&&sameId(updated[0].history_id,row.id)
          &&decrypt({...row,...updated[0]},env)===row.previous_content&&parts(updated[0].previous_content_encrypted)[1]===activeKeyId);
        return 'rotated';
      },'message_edit_history_'+mode);
      result[state]++;
    }catch{result.failed++;}
  }
  return result;
}
async function ownerRun(options){
  assert(ownerGates.editHistoryOwnerMaintenanceEnabled(),'message_edit_history_encryption_owner_maintenance_disabled');
  return ownerRunCore(options);
}

async function ownerBatch(options){
  assert(ownerGates.editHistoryOwnerMaintenanceEnabled(),'message_edit_history_encryption_owner_maintenance_disabled');
  assert(STAGE_MESSAGE_EDIT_HISTORY,'message_edit_history_encryption_stage_disabled');
  return ownerRun(options);
}

module.exports={STAGE_MESSAGE_EDIT_HISTORY,READ_MESSAGE_EDIT_HISTORY,EDIT_HISTORY_CUTOVER_APPROVED,MAX_BODY_BYTES,MAX_HISTORY_ROWS,VERSION,
  seal,decrypt,insertHistory,readHistoryStrict,eraseHistoryForUser,ownerRun,ownerBatch,failure};
