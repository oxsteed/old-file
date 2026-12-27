'use strict';

// Staged body family only. No runtime environment or request can turn on
// either switch; full legacy search/FTS, edit-history and mirror review
// must precede a separate approved read cutover.
const STAGE_PRIMARY_MESSAGES = false;
const READ_PRIMARY_MESSAGES = false;
const PRIMARY_MESSAGE_CUTOVER_APPROVED = false;
if (READ_PRIMARY_MESSAGES && (!STAGE_PRIMARY_MESSAGES || !PRIMARY_MESSAGE_CUTOVER_APPROVED))
  throw new Error('primary_message_read_cutover_not_approved');

const keyring = require('../utils/encryptionKeyring');
const editHistoryEncryption = require('./messageEditHistoryEncryption');
const scheduledMessageEncryption = require('./scheduledMessageContentEncryption');
const outboxEncryption = require('./messageNotificationOutboxEncryption');
const { AppError } = require('../middleware/errorHandler');

// 13 exact legacy SQL contracts used by 19 message INSERT sites. Existing
// parameter order, conflict behavior and returned fields stay unchanged.
const INSERTS = Object.freeze({
  systemKeyedIdTime: `INSERT INTO messages (conversation_id, sender_id, content, message_type, client_message_id)
         VALUES ($1, $2, $3, 'system', $4)
         ON CONFLICT (conversation_id, client_message_id)
         WHERE client_message_id IS NOT NULL DO NOTHING
         RETURNING id, created_at`,
  artifact: `INSERT INTO messages (conversation_id, sender_id, content, message_type, client_message_id)
     VALUES ($1, $2, $3, 'text', $4)
     ON CONFLICT (conversation_id, client_message_id)
     WHERE client_message_id IS NOT NULL DO NOTHING
     RETURNING *`,
  guestKeyedFull: `INSERT INTO messages (conversation_id, sender_id, content, client_message_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (conversation_id, client_message_id)
         WHERE client_message_id IS NOT NULL
         DO NOTHING
         RETURNING *`,
  claimedTextId: `INSERT INTO messages (conversation_id, sender_id, content, message_type)
             VALUES ($1, $2, $3, 'text')
             RETURNING id`,
  foodKeyed: `INSERT INTO messages
             (conversation_id, sender_id, content, message_type, client_message_id)
           VALUES ($1, $2, $3, 'text', $4)
           ON CONFLICT (conversation_id, client_message_id)
           WHERE client_message_id IS NOT NULL DO NOTHING
           RETURNING id, conversation_id, sender_id, content, message_type, is_read, created_at`,
  messageFull: `INSERT INTO messages (conversation_id, sender_id, content, message_type, attachments, metadata, client_message_id, reply_to_message_id)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8)
         ON CONFLICT (conversation_id, client_message_id)
         WHERE client_message_id IS NOT NULL DO NOTHING
         RETURNING *`,
  systemNoReturn: `INSERT INTO messages (conversation_id, sender_id, content, message_type)
       VALUES ($1, $2, $3, 'system')`,
  cartKeyedId: `INSERT INTO messages (conversation_id, sender_id, content, message_type, attachments, client_message_id)
       VALUES ($1, $2, $3, 'text', $4::jsonb, $5)
       ON CONFLICT (conversation_id, client_message_id)
       WHERE client_message_id IS NOT NULL DO NOTHING
       RETURNING id`,
  supportKeyedId: `INSERT INTO messages (
          conversation_id, sender_id, content, client_message_id
        ) VALUES ($1, $2, $3, $4)
        ON CONFLICT (conversation_id, client_message_id)
        WHERE client_message_id IS NOT NULL DO NOTHING
        RETURNING id`,
  supportKeyedBody: `INSERT INTO messages (
          conversation_id, sender_id, content, client_message_id
        ) VALUES ($1, $2, $3, $4)
        ON CONFLICT (conversation_id, client_message_id)
        WHERE client_message_id IS NOT NULL DO NOTHING
        RETURNING id, content, created_at`,
  modelFull: `INSERT INTO messages (conversation_id, sender_id, content, message_type) VALUES ($1, $2, $3, $4) RETURNING *`,
  awayFull: `INSERT INTO messages (conversation_id, sender_id, content, message_type)
         VALUES ($1, $2, $3, 'text') RETURNING *`,
  scheduledFull: `INSERT INTO messages (conversation_id, sender_id, content, message_type, attachments, metadata, client_message_id)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)
     ON CONFLICT (conversation_id, client_message_id)
     WHERE client_message_id IS NOT NULL DO NOTHING
     RETURNING *`,
});

const SPEC = Object.freeze({
  systemKeyedIdTime:{arity:4,type:'system',keyIndex:3},
  artifact:{arity:4,type:'text',keyIndex:3},
  guestKeyedFull:{arity:4,type:'text',keyIndex:3},
  claimedTextId:{arity:3,type:'text'},
  foodKeyed:{arity:4,type:'text',keyIndex:3},
  messageFull:{arity:8,typeIndex:3,keyIndex:6},
  systemNoReturn:{arity:3,type:'system',noReturn:true},
  cartKeyedId:{arity:5,type:'text',keyIndex:4},
  supportKeyedId:{arity:4,type:'text',keyIndex:3},
  supportKeyedBody:{arity:4,type:'text',keyIndex:3},
  modelFull:{arity:4,typeIndex:3},
  awayFull:{arity:3,type:'text'},
  scheduledFull:{arity:7,typeIndex:3,keyIndex:6},
});
const MAX_BODY_BYTES=64*1024;
const MESSAGE_EDIT_WINDOW_MS=15*60*1000;
const MAX_ENVELOPE_BYTES=Math.ceil(MAX_BODY_BYTES/3)*4+512;
const VERSION=2;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPES=new Set(['text','system','attachment',null]);
const CONTEXT=['id','conversation_id','sender_id','message_type','client_message_id'];
const FULL=['id','conversation_id','sender_id','message_type','is_read','read_at','created_at','edited_at','deleted_at',
  'attachments','source_language','detected_language','translation_cache_key','client_message_id',
  'reply_to_message_id','delivered_at','metadata'];
const BODY_COLUMNS=['content_encrypted','encryption_version'];
const ALIASES=new Set(['','m','rm','lm','messages']);
const PREFIXES=new Set(['','reply','latest']);

function failure(code='primary_message_encryption_unavailable') {return new AppError('Message content is unavailable',503,code);}
function assert(ok,code) {if(!ok)throw failure(code);}
function sameId(a,b) {return typeof a==='string'&&typeof b==='string'&&a.toLowerCase()===b.toLowerCase();}
function sameOptionalId(a,b){return a==null&&b==null||sameId(a,b);}
function body(value){
  assert(typeof value==='string'&&Buffer.byteLength(value,'utf8')<=MAX_BODY_BYTES);
  return value;
}
function keyId(env){
  const status=keyring.keyringStatus(env);
  assert(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'&&status.activeKeyIds?.messaging);
  return status.activeKeyIds.messaging;
}
function context(row){
  assert(UUID.test(row?.id)&&UUID.test(row?.conversation_id)&&UUID.test(row?.sender_id)
    && TYPES.has(row.message_type)&&(row.client_message_id===null||UUID.test(row.client_message_id)));
  return {purpose:'messaging',table:'message_content_envelopes',column:'content_encrypted',
    rowId:JSON.stringify([row.id.toLowerCase(),row.conversation_id.toLowerCase(),row.sender_id.toLowerCase(),
      row.message_type,row.client_message_id===null?null:row.client_message_id.toLowerCase()])};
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
  const encrypted=keyring.encryptValue(body(row.content),context(row),env);
  parts(encrypted);
  return encrypted;
}
function decrypt(row,env=process.env){
  keyId(env);
  assert(Number(row.encryption_version)===VERSION);
  parts(row.content_encrypted);
  try{return body(keyring.decryptValue(row.content_encrypted,context(row),env));}
  catch{throw failure();}
}
async function writeShadow(client,row,env){
  const encrypted=seal(row,env);
  const {rows}=await client.query(
    `INSERT INTO message_content_envelopes(message_id,content_encrypted,encryption_version)
     VALUES($1,$2,$3) RETURNING message_id,content_encrypted,encryption_version`,
    [row.id,encrypted,VERSION]);
  assert(rows.length===1&&sameId(rows[0].message_id,row.id)
    &&decrypt({...row,...rows[0]},env)===row.content
    &&parts(rows[0].content_encrypted)[1]===keyId(env));
}

// Every existing original INSERT passes through this single allowlisted
// helper. Staged pool callers have a short message-only transaction;
// existing transactional callers keep their actual outer locks/updates.
async function insertMessage(db,specName,transactional,values,{stage=STAGE_PRIMARY_MESSAGES,env=process.env}={}){
  const spec=SPEC[specName];
  assert(spec&&Array.isArray(values)&&values.length===spec.arity);
  const sql=INSERTS[specName];
  if(!stage)return db.query(sql,values);
  body(values[2]);
  const inside=async client=>{
    const result=await client.query(sql+(spec.noReturn?' RETURNING id':''),values);
    if(result.rows.length===0){assert(!spec.noReturn);return result;}
    assert(result.rows.length===1&&UUID.test(result.rows[0].id));
    const {rows:[row]}=await client.query(
      'SELECT id,conversation_id,sender_id,message_type,client_message_id,content FROM messages WHERE id=$1',
      [result.rows[0].id]);
    // Exact authoritative DB body and metadata (PostgreSQL generates id).
    assert(row&&sameId(row.id,result.rows[0].id)&&sameId(row.conversation_id,values[0])
      &&sameId(row.sender_id,values[1])&&row.content===Buffer.from(values[2],'utf8').toString('utf8')
      &&row.message_type===(spec.typeIndex===undefined?spec.type:values[spec.typeIndex])
      &&sameOptionalId(row.client_message_id,spec.keyIndex===undefined?null:values[spec.keyIndex]));
    await writeShadow(client,row,env);
    return spec.noReturn?{...result,rows:[]}:result;
  };
  if(transactional)return inside(db);
  return require('../utils/transaction').withTransaction(db,inside,'primary_message_insert');
}

// Correlated scalar subqueries are keyed only to the already-authorized
// row alias, with a closed alias/prefix allowlist; strict selects do not
// query plaintext content or the plaintext FTS vector. No shadow fields
// survive result presentation. Explicit prefixes support quote/reply and
// latest-message previews without borrowing another conversation body.
function qualified(alias,field){assert(ALIASES.has(alias));return alias?alias+'.'+field:field;}
function internal(prefix,field){assert(PREFIXES.has(prefix));return '_body'+(prefix?'_'+prefix:'')+'_'+field;}
function bodyProjection(alias='',prefix=''){
  assert(ALIASES.has(alias)&&PREFIXES.has(prefix));
  return [
    ...CONTEXT.map(field=>qualified(alias,field)+' AS '+internal(prefix,field)),
    ...BODY_COLUMNS.map(field=>`(SELECT e.${field} FROM message_content_envelopes e WHERE e.message_id=${qualified(alias||'messages','id')}) AS ${internal(prefix,field)}`),
  ].join(', ');
}
function fullProjection(alias='',strict=READ_PRIMARY_MESSAGES){
  if(!strict)return alias?alias+'.*':'*';
  return [...FULL.map(field=>qualified(alias,field)),bodyProjection(alias)].join(', ');
}
function outerBodyProjection(alias,prefix){
  assert(ALIASES.has(alias)&&PREFIXES.has(prefix));
  return [...CONTEXT,...BODY_COLUMNS].map(field=>qualified(alias,internal(prefix,field))).join(', ');
}
function readBody(row,conversationId,prefix='',env=process.env){
  const contextRow=Object.fromEntries([...CONTEXT,...BODY_COLUMNS].map(field=>[field,row[internal(prefix,field)]]));
  assert(sameId(contextRow.conversation_id,conversationId));
  if (prefix === '') {
    assert((row.id === undefined || sameId(row.id,contextRow.id))
      && (row.conversation_id === undefined || sameId(row.conversation_id,contextRow.conversation_id))
      && (row.sender_id === undefined || sameId(row.sender_id,contextRow.sender_id)));
  } else if (prefix === 'reply') {
    assert(sameId(row.reply_id,contextRow.id)
      && (row.reply_sender_id === undefined || sameId(row.reply_sender_id,contextRow.sender_id)));
  }
  return decrypt(contextRow,env);
}
function hasBody(row,prefix=''){return row[internal(prefix,'id')]!=null;}
function stripInternal(row){return Object.fromEntries(Object.entries(row).filter(([k])=>!k.startsWith('_body_')));}
function present(row,conversationId,strict=READ_PRIMARY_MESSAGES,env=process.env){
  if(!strict)return row;
  return {...stripInternal(row),content:readBody(row,conversationId,'',env)};
}
function presentRows(rows,conversationId,strict=READ_PRIMARY_MESSAGES,env=process.env){
  return rows.map(row=>present(row,conversationId,strict,env));
}
function searchUnavailable(){return failure('primary_message_encrypted_search_not_available');}

async function editWithHistory(client,{messageId,conversationId,userId,content,previousContent},
  {stage=STAGE_PRIMARY_MESSAGES,read=READ_PRIMARY_MESSAGES,historyStage=editHistoryEncryption.STAGE_MESSAGE_EDIT_HISTORY,env=process.env}={}){
  assert(!read||stage);
  let previous=previousContent, parent=null;
  if(stage||historyStage){
    body(content);
    // Lock the actual current authorized row before recording its prior
    // body and modifying it. Strict mode authenticates previous content;
    // legacy staging can archive exact retained text before backfill.
    const fields=read?`m.id,m.conversation_id,m.sender_id,${bodyProjection('m')}`:'m.id,m.conversation_id,m.sender_id,m.content';
    const {rows:[current]}=await client.query(
      `SELECT ${fields},m.deleted_at,m.created_at,u.pseudonymized_at
         FROM messages m JOIN users u ON u.id=m.sender_id
        WHERE m.id=$1 AND m.conversation_id=$2 AND m.sender_id=$3
          AND m.deleted_at IS NULL AND u.pseudonymized_at IS NULL FOR UPDATE OF m`,[messageId,conversationId,userId]);
    if(!current)throw new AppError('Cannot edit this message',403,'edit_failed');
    const createdAt=new Date(current.created_at).getTime();
    if(!Number.isFinite(createdAt)||Date.now()-createdAt>MESSAGE_EDIT_WINDOW_MS)
      throw new AppError('Edit window has expired',410,'edit_window_expired');
    parent=current;
    previous=read?readBody(current,conversationId,'',env):current.content;
    body(previous);
  }
  await editHistoryEncryption.insertHistory(client,{messageId,conversationId,userId,previousContent:previous,parent},
    {stage:historyStage,env});
  const result=await client.query(
    'UPDATE messages SET content = $1, edited_at = NOW() WHERE id = $2 AND sender_id = $3 AND deleted_at IS NULL RETURNING *',
    [content,messageId,userId]);
  if(!result.rows.length)throw new AppError('Cannot edit this message',403,'edit_failed');
  if(stage){
    const row=result.rows[0];
    assert(sameId(row.id,messageId)&&sameId(row.conversation_id,conversationId)&&sameId(row.sender_id,userId)&&row.content===content);
    // The migration trigger has deleted the old envelope, including
    // same-value edits, within this very transaction.
    await writeShadow(client,row,env);
  }
  return result.rows[0];
}
// Privacy erasure clears shadows regardless of the source stage/read gate.
// The DB trigger also covers an older binary rolling back after migration.
async function eraseBodiesForUser(client,userId){
  const result=await client.query(
    `UPDATE messages SET content = '[erased]', deleted_at = COALESCE(deleted_at, NOW()) WHERE sender_id = $1`,[userId]);
  await client.query(
    'DELETE FROM message_content_envelopes e USING messages m WHERE e.message_id=m.id AND m.sender_id=$1',[userId]);
  // Exact existing pseudonymized subject and canonical erased/deleted
  // parent proof; never retain an erased predecessor, even flags OFF.
  await editHistoryEncryption.eraseHistoryForUser(client,userId);
  await scheduledMessageEncryption.eraseSchedulesForUser(client,userId);
  await outboxEncryption.eraseForUser(client,userId);
  return result;
}

async function ownerRun({db,transaction,afterId=null,limit=50,mode='backfill',env=process.env}){
  assert((afterId===null||UUID.test(afterId))&&Number.isSafeInteger(limit)&&limit>=1&&limit<=100
    &&['backfill','verify','rotate'].includes(mode));
  const activeKeyId=keyId(env);
  const filter=mode==='backfill'?' AND NOT EXISTS(SELECT 1 FROM message_content_envelopes e WHERE e.message_id=m.id)':'';
  const {rows}=await db.query(
    `SELECT m.id FROM messages m WHERE ($1::uuid IS NULL OR m.id>$1)${filter} ORDER BY m.id LIMIT $2`,[afterId,limit]);
  const result={scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,nextAfterId:afterId,activeKeyId};
  for(const {id} of rows){
    result.nextAfterId=String(id);
    try{
      const status=await transaction(db,async client=>{
        const {rows:[row]}=await client.query(
          `SELECT m.id,m.conversation_id,m.sender_id,m.message_type,m.client_message_id,m.content
           FROM messages m WHERE m.id=$1 FOR UPDATE`,[id]);
        if(!row)return 'skipped'; // hard deletion/cascade
        const {rows:[shadow]}=await client.query(
          'SELECT message_id,content_encrypted,encryption_version FROM message_content_envelopes WHERE message_id=$1',[id]);
        if(mode==='backfill'){
          if(shadow)return 'skipped'; // concurrent stage won
          await writeShadow(client,row,env);return 'staged';
        }
        if(!shadow)return 'missing';
        assert(sameId(shadow.message_id,row.id)&&decrypt({...row,...shadow},env)===row.content);
        if(parts(shadow.content_encrypted)[1]===activeKeyId)return mode==='verify'?'verified':'skipped';
        if(mode==='verify')return 'activeKeyMismatch';
        const encrypted=seal(row,env);
        const {rows:updated}=await client.query(
          `UPDATE message_content_envelopes SET content_encrypted=$2,updated_at=NOW()
             WHERE message_id=$1 AND encryption_version=2 AND content_encrypted=$3
             RETURNING message_id,content_encrypted,encryption_version`,[id,encrypted,shadow.content_encrypted]);
        assert(updated.length===1&&sameId(updated[0].message_id,row.id)
          &&decrypt({...row,...updated[0]},env)===row.content&&parts(updated[0].content_encrypted)[1]===activeKeyId);
        return 'rotated';
      },'primary_message_'+mode);
      result[status]++;
    }catch{result.failed++;}
  }
  return result;
}
async function ownerBatch(options){
  assert(STAGE_PRIMARY_MESSAGES,'primary_message_encryption_stage_disabled');
  return ownerRun(options);
}

module.exports={STAGE_PRIMARY_MESSAGES,READ_PRIMARY_MESSAGES,PRIMARY_MESSAGE_CUTOVER_APPROVED,MAX_BODY_BYTES,MESSAGE_EDIT_WINDOW_MS,VERSION,
  insertMessage,editWithHistory,eraseBodiesForUser,seal,decrypt,bodyProjection,fullProjection,outerBodyProjection,
  hasBody,stripInternal,readBody,present,presentRows,searchUnavailable,ownerRun,ownerBatch,failure};
