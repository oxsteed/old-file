'use strict';

// Staged body family only. No runtime environment or request can turn on
// either switch; full legacy search/FTS, edit-history and mirror review
// must precede a separate approved read cutover.
const STAGE_PRIMARY_MESSAGES = false;
const READ_PRIMARY_MESSAGES = false;
const PRIMARY_MESSAGE_CUTOVER_APPROVED = false;
// Independent future owner/census semantics. Legacy v1 receipt and exact
// census schema stay untouched while this explicitly approved gate is OFF.
const PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2 = false;
const PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2_APPROVED = false;
if (PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2 && !PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2_APPROVED)
  throw new Error('primary_message_erasure_disposition_not_approved');
if (READ_PRIMARY_MESSAGES && (!STAGE_PRIMARY_MESSAGES || !PRIMARY_MESSAGE_CUTOVER_APPROVED))
  throw new Error('primary_message_read_cutover_not_approved');

const ownerGates = require('./messageOwnerMaintenanceGates');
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
  claimedFullId: `INSERT INTO messages (conversation_id,sender_id,content,message_type,attachments,created_at) VALUES ($1,$2,$3,'text',$4::jsonb,$5) RETURNING id`,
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
  claimedFullId:{arity:5,type:'text'},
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

// A staged same-key replay may only adopt an exact existing authenticated
// copy; never manufacture a missing historical envelope or notify twice.
// The caller has already pinned the sender and locks the original row.
async function verifyExistingPrimaryReplayShadow(client,row,env=process.env) {
  const {rows}=await client.query(
    'SELECT message_id,content_encrypted,encryption_version FROM message_content_envelopes WHERE message_id=$1',[row.id]);
  assert(rows.length===1&&sameId(rows[0].message_id,row.id)
    &&decrypt({...row,...rows[0]},env)===row.content
    &&parts(rows[0].content_encrypted)[1]===keyId(env),'primary_message_replay_unverified');
}

// Stage-only privacy lock. The FK's KEY SHARE does not conflict with a
// non-key user pseudonymization UPDATE. Pin the current sender before any
// staged body/sidecar write, in the same user -> message order as erasure.
// NOWAIT prevents lock cycles with callers already holding a schedule or
// conversation row; a concurrent lifecycle mutation makes this attempt
// fail/roll back instead of waiting while holding those earlier locks.
// Ordinary deleted-but-not-pseudonymized accounts retain the existing
// policy; the actual caller's admission rules remain authoritative.
// Only errors from this exact stage-only lock are branded. Other SQL
// lock failures and the legacy writer retain their existing handling.
const senderContention = new WeakSet();
function isPrimaryMessageSenderContention(error) {
  return error != null && typeof error === 'object' && senderContention.has(error);
}
async function pinRetainedSender(client,userId){
  let rows;
  try {
    ({rows}=await client.query(
      'SELECT id FROM users WHERE id=$1 AND pseudonymized_at IS NULL FOR SHARE NOWAIT',[userId]));
  } catch (error) {
    if(error && typeof error === 'object' && error.code==='55P03') senderContention.add(error);
    throw error;
  }
  assert(rows.length===1&&sameId(rows[0].id,userId),'primary_message_sender_not_retained');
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
    await pinRetainedSender(client,values[1]);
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
  {
    body(content);
    // The current-row/history consistency lock applies even when both
    // encryption stages are OFF. Only the independently staged privacy
    // writer adds the retained-sender NOWAIT lock.
    if(stage||historyStage)await pinRetainedSender(client,userId);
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

async function ownerRunV1({db,transaction,afterId=null,limit=50,mode='backfill',env=process.env}){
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
// The only lawful no-shadow disposition is the same exact persisted
// predicate used by the canonical privacy flow and proposed fence. No caller
// boolean or literal marker, deleted record or ordinary account deletion alone.
function erasureDisposition(row) {
  assert(typeof row.subject_exists==='boolean'&&typeof row.subject_pseudonymized==='boolean'
    &&typeof row.subject_deleted==='boolean'&&typeof row.erased_marker==='boolean'
    &&typeof row.deleted==='boolean'&&typeof row.has_shadow==='boolean');
  if(!row.subject_exists||row.subject_pseudonymized&&!row.subject_deleted)return 'ambiguousErasure';
  if(!row.subject_pseudonymized)return 'retained';
  return row.erased_marker&&row.deleted&&!row.has_shadow?'erasedRedacted':'erasedBlocked';
}
async function ownerRunV2({db,transaction,afterId=null,limit=50,mode='backfill',env=process.env}){
  assert((afterId===null||UUID.test(afterId))&&Number.isSafeInteger(limit)&&limit>=1&&limit<=100
    &&['backfill','verify','rotate'].includes(mode));
  const activeKeyId=keyId(env);
  // All candidates, even already-shadowed rows, need an explicit disposition.
  const {rows}=await db.query(
    'SELECT m.id,m.sender_id FROM messages m WHERE ($1::uuid IS NULL OR m.id>$1) ORDER BY m.id LIMIT $2',[afterId,limit]);
  const result={version:'primary-message-owner-v2',scanned:rows.length,retainedProcessed:0,
    staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,
    erasedRedacted:0,erasedBlocked:0,ambiguousErasure:0,gone:0,nextAfterId:afterId,activeKeyId};
  const retained=new Set(['staged','verified','rotated','missing','skipped','activeKeyMismatch']);
  for(const candidate of rows){
    const id=candidate.id, sender=candidate.sender_id;
    result.nextAfterId=String(id);
    try{
      const status=await transaction(db,async client=>{
        assert(UUID.test(id)&&UUID.test(sender));
        // Pseudonymization locks accounts before their message rows. Take
        // the same order, excluding concurrent erasure while resolving the
        // exact canonical sender; then recheck the message binding.
        const {rows:subjects}=await client.query(`
          SELECT id,(pseudonymized_at IS NOT NULL) AS subject_pseudonymized,
             (deleted_at IS NOT NULL) AS subject_deleted
          FROM users WHERE id=$1 FOR SHARE`,[sender]);
        const {rows:identities}=await client.query(`
          SELECT m.id,m.conversation_id,m.sender_id,m.message_type,m.client_message_id,
             (m.content='[erased]') AS erased_marker,(m.deleted_at IS NOT NULL) AS deleted,
             EXISTS(SELECT 1 FROM message_content_envelopes e WHERE e.message_id=m.id) AS has_shadow
          FROM messages m WHERE m.id=$1 FOR UPDATE`,[id]);
        if(!identities.length)return 'gone';
        assert(identities.length===1&&subjects.length<=1);
        const identity=identities[0];
        if(!sameId(identity.id,id)||!sameId(identity.sender_id,sender)
          ||!subjects.length||!sameId(subjects[0].id,sender))return 'ambiguousErasure';
        const state=erasureDisposition({...identity,...subjects[0],subject_exists:true});
        if(state!=='retained')return state; // no content/cipher projection
        context(identity);
        if(mode==='backfill'&&identity.has_shadow)return 'skipped';
        if(mode!=='backfill'&&!identity.has_shadow)return 'missing';
        const {rows:raw}=await client.query(
          'SELECT content FROM messages WHERE id=$1 AND sender_id=$2',[id,sender]);
        assert(raw.length===1);
        const row={...identity,content:raw[0].content};
        if(mode==='backfill'){await writeShadow(client,row,env);return 'staged';}
        const {rows:[shadow]}=await client.query(
          'SELECT message_id,content_encrypted,encryption_version FROM message_content_envelopes WHERE message_id=$1',[id]);
        assert(shadow&&sameId(shadow.message_id,row.id)&&decrypt({...row,...shadow},env)===row.content);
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
      },'primary_message_v2_'+mode);
      assert(retained.has(status)||['gone','erasedRedacted','erasedBlocked','ambiguousErasure'].includes(status));
      result[status]++;
      if(retained.has(status))result.retainedProcessed++;
    }catch{result.failed++;}
  }
  assert(result.scanned===result.retainedProcessed+result.erasedRedacted+result.erasedBlocked+result.ambiguousErasure+result.gone+result.failed);
  return result;
}
async function ownerRun(options){
  assert(ownerGates.primaryOwnerMaintenanceEnabled(PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2 && PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2_APPROVED),'primary_message_encryption_owner_maintenance_disabled');
  return PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2?ownerRunV2(options):ownerRunV1(options);
}

// Private read-only inventory, separate from the mutating staged owner batch.
// An operator supplies an independently authenticated key/config and exact
// serving catalog scope; no CLI/runtime invocation is added by this proof.
async function censusPrimaryMessageBodiesInternal(pool,{env,expectedScope,expectedMessagingKeyId,batchSize=100,maxRows=10000}={},erasureAware=false){
  const crypto=require('node:crypto');
  const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const refused=()=>failure('primary_message_census_refused');
  const need=ok=>{if(!ok)throw refused();};
  const n=v=>{need(/^\d+$/.test(String(v))&&Number.isSafeInteger(Number(v)));return Number(v);};
  const s=expectedScope;
  need(s&&Object.keys(s).sort().join(',')==='databaseName,migrationCatalogSha256,roleName,schemaMigrationCount'
    &&[s.databaseName,s.roleName].every(v=>typeof v==='string'&&/^[A-Za-z0-9_]{1,63}$/.test(v))
    &&Number.isSafeInteger(s.schemaMigrationCount)&&s.schemaMigrationCount>0&&s.schemaMigrationCount<=10000
    &&/^[a-f0-9]{64}$/.test(s.migrationCatalogSha256||'')&&Number.isSafeInteger(batchSize)&&batchSize>=1&&batchSize<=100
    &&Number.isSafeInteger(maxRows)&&maxRows>=1&&maxRows<=10000&&env&&typeof expectedMessagingKeyId==='string');
  const pinned=Object.freeze(Object.fromEntries(['ENCRYPTION_KEY','OXSTEED_KEK','OXSTEED_DEK_KEYRING'].map(k=>[k,env[k]])));
  let client,tx=false;
  async function proveScope(){
    const {rows}=await client.query(`SELECT current_database() db,current_user role,session_user login,
      pg_catalog.pg_is_in_recovery() recovery,current_setting('transaction_read_only') ro,
      current_setting('transaction_isolation') isolation,current_setting('row_security') rls,
      (SELECT relkind FROM pg_catalog.pg_class WHERE oid=pg_catalog.to_regclass('public.messages')) AS source_kind,
      (SELECT relkind FROM pg_catalog.pg_class WHERE oid=pg_catalog.to_regclass('public.message_content_envelopes')) AS shadow_kind`);
    need(rows.length===1&&rows[0].db===s.databaseName&&rows[0].role===s.roleName&&rows[0].login===s.roleName&&rows[0].recovery===false
      &&rows[0].ro==='on'&&rows[0].isolation==='repeatable read'&&rows[0].rls==='off'&&rows[0].source_kind==='r'&&rows[0].shadow_kind==='r');
    if(erasureAware){
      const {rows:owners}=await client.query(`SELECT relkind FROM pg_catalog.pg_class
        WHERE oid=pg_catalog.to_regclass('public.users')`);
      need(owners.length===1&&owners[0].relkind==='r');
    }
    const migrations=(await client.query(`SELECT filename,status,checksum FROM public._migrations ORDER BY filename COLLATE "C" LIMIT $1`,[s.schemaMigrationCount+1])).rows;
    need(migrations.length===s.schemaMigrationCount&&new Set(migrations.map(r=>r.filename)).size===migrations.length
      &&migrations.every(r=>typeof r.filename==='string'&&/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,255}\.sql$/.test(r.filename)&&r.status==='applied'&&(r.checksum===null||/^[a-f0-9]{64}$/.test(r.checksum)))
      &&hash(JSON.stringify(migrations.map(r=>[r.filename,r.status,r.checksum])))===s.migrationCatalogSha256);
  }
  try{
    keyring.validateKeyringOrThrow(pinned);need(keyId(pinned)===expectedMessagingKeyId);
    client=await pool.connect();await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');tx=true;
    await client.query("SET LOCAL statement_timeout='30s'");await client.query("SET LOCAL lock_timeout='3s'");
    await client.query("SET LOCAL idle_in_transaction_session_timeout='30s'");await client.query('SET LOCAL row_security=off');
    await client.query('SET LOCAL search_path TO pg_catalog, public');await proveScope();
    const {rows:[totals]}=await client.query(`SELECT (SELECT count(*)::bigint FROM public.messages) total,
      (SELECT count(*)::bigint FROM public.messages WHERE deleted_at IS NOT NULL) deleted,
      (SELECT count(*)::bigint FROM public.message_content_envelopes) envelopes,
      (SELECT count(*)::bigint FROM public.message_content_envelopes e LEFT JOIN public.messages m ON m.id=e.message_id WHERE m.id IS NULL) orphan`);
    const total=n(totals.total),deleted=n(totals.deleted),envelopes=n(totals.envelopes),orphan=n(totals.orphan);
    need(total<=maxRows&&deleted<=total&&orphan===0&&envelopes<=total);
    const counts={total,deletedRows:0,envelopeRows:0,deletedWithEnvelope:0,missing:0,oversizeBody:0,invalidContextOrBody:0,invalidEnvelope:0,mismatchedBody:0,nonCurrentKey:0,verified:0};
    let proofTotals;
    if(erasureAware){
      const {rows:[p]}=await client.query(`SELECT
        count(*) FILTER(WHERE u.id IS NOT NULL AND u.pseudonymized_at IS NULL)::bigint AS retained,
        count(*) FILTER(WHERE u.id IS NULL OR (u.pseudonymized_at IS NOT NULL AND u.deleted_at IS NULL))::bigint AS ambiguous,
        count(*) FILTER(WHERE u.pseudonymized_at IS NOT NULL AND u.deleted_at IS NOT NULL
          AND m.content='[erased]' AND m.deleted_at IS NOT NULL AND e.message_id IS NULL)::bigint AS redacted,
        count(*) FILTER(WHERE u.pseudonymized_at IS NOT NULL AND u.deleted_at IS NOT NULL
          AND NOT (m.content='[erased]' AND m.deleted_at IS NOT NULL AND e.message_id IS NULL))::bigint AS blocked
        FROM public.messages m LEFT JOIN public.users u ON u.id=m.sender_id
        LEFT JOIN public.message_content_envelopes e ON e.message_id=m.id`);
      proofTotals={retainedRows:n(p.retained),ambiguousErasure:n(p.ambiguous),erasedRedacted:n(p.redacted),erasedBlocked:n(p.blocked)};
      need(Object.values(proofTotals).reduce((a,b)=>a+b,0)===total);
      Object.assign(counts,{retainedRows:0,ambiguousErasure:0,erasedRedacted:0,erasedBlocked:0});
    }
    let after=null,scanned=0;
    for(;;){
      const {rows}=await client.query(erasureAware?`SELECT m.id::text,m.conversation_id::text,m.sender_id::text,m.message_type,m.client_message_id::text,
        CASE WHEN u.id IS NOT NULL AND u.pseudonymized_at IS NULL THEN
          CASE WHEN octet_length(m.content)<=$3 THEN m.content ELSE NULL END ELSE NULL END AS content,
        CASE WHEN u.id IS NOT NULL AND u.pseudonymized_at IS NULL THEN octet_length(m.content) ELSE NULL END AS body_bytes,
        (m.deleted_at IS NOT NULL) AS deleted,(m.content='[erased]') AS erased_marker,
        (u.id IS NOT NULL) AS subject_exists,(u.pseudonymized_at IS NOT NULL) AS subject_pseudonymized,
        (u.deleted_at IS NOT NULL) AS subject_deleted,(e.message_id IS NOT NULL) AS has_shadow,
        e.message_id::text,
        CASE WHEN u.id IS NOT NULL AND u.pseudonymized_at IS NULL THEN
          CASE WHEN octet_length(e.content_encrypted)<=$4 THEN e.content_encrypted ELSE NULL END ELSE NULL END AS content_encrypted,
        CASE WHEN u.id IS NOT NULL AND u.pseudonymized_at IS NULL THEN e.encryption_version ELSE NULL END AS encryption_version
        FROM public.messages m LEFT JOIN public.users u ON u.id=m.sender_id
        LEFT JOIN public.message_content_envelopes e ON e.message_id=m.id
        WHERE ($1::uuid IS NULL OR m.id>$1::uuid) ORDER BY m.id LIMIT $2`:
        `SELECT m.id::text,m.conversation_id::text,m.sender_id::text,m.message_type,m.client_message_id::text,
        CASE WHEN octet_length(m.content)<=$3 THEN m.content ELSE NULL END AS content,
        octet_length(m.content) AS body_bytes,(m.deleted_at IS NOT NULL) AS deleted,
        e.message_id::text,CASE WHEN octet_length(e.content_encrypted)<=$4 THEN e.content_encrypted ELSE NULL END AS content_encrypted,e.encryption_version
        FROM public.messages m LEFT JOIN public.message_content_envelopes e ON e.message_id=m.id
        WHERE ($1::uuid IS NULL OR m.id>$1::uuid) ORDER BY m.id LIMIT $2`,[after,batchSize,MAX_BODY_BYTES,MAX_ENVELOPE_BYTES]);
      need(Array.isArray(rows)&&rows.length<=batchSize);if(!rows.length)break;
      for(const row of rows){
        need(typeof row.id==='string'&&UUID.test(row.id)&&(!after||row.id>after)&&typeof row.deleted==='boolean');after=row.id;scanned++;need(scanned<=total);
        if(row.deleted)counts.deletedRows++;const hasShadow=row.message_id!==null;
        if(hasShadow){need(sameId(row.message_id,row.id));counts.envelopeRows++;if(row.deleted)counts.deletedWithEnvelope++;}
        if(erasureAware){
          need(typeof row.has_shadow==='boolean'&&row.has_shadow===hasShadow);
          const state=erasureDisposition(row);
          if(state!=='retained'){
            // Even accidentally returned data is a failure; do not decrypt.
            need(row.content===null&&row.body_bytes===null&&row.content_encrypted===null&&row.encryption_version===null);
            counts[state]++;continue;
          }
          counts.retainedRows++;
        }
        if(row.body_bytes!=null&&n(row.body_bytes)>MAX_BODY_BYTES){counts.oversizeBody++;continue;}
        try{context(row);body(row.content);}catch(_){counts.invalidContextOrBody++;continue;}
        if(!hasShadow){counts.missing++;continue;}
        let text,p;try{p=parts(row.content_encrypted);text=decrypt(row,pinned);}catch(_){counts.invalidEnvelope++;continue;}
        if(text!==row.content){counts.mismatchedBody++;continue;}
        if(p[1]!==expectedMessagingKeyId){counts.nonCurrentKey++;continue;}
        counts.verified++;
      }
    }
    need(scanned===total&&counts.deletedRows===deleted&&counts.envelopeRows===envelopes
      &&['missing','oversizeBody','invalidContextOrBody','invalidEnvelope','mismatchedBody','nonCurrentKey','verified'].reduce((sum,k)=>sum+counts[k],0)===(erasureAware?counts.retainedRows:total));
    if(erasureAware)need(Object.keys(proofTotals).every(k=>counts[k]===proofTotals[k])
      &&counts.retainedRows+counts.erasedRedacted+counts.erasedBlocked+counts.ambiguousErasure===total);
    await proveScope();need(same(pinned,Object.fromEntries(Object.keys(pinned).map(k=>[k,env[k]])))&&keyId(pinned)===expectedMessagingKeyId);
    await client.query('COMMIT');tx=false;
    return Object.freeze({version:erasureAware?'primary-message-body-census-v2':'primary-message-body-census-v1',readOnly:true,scopeVerified:true,censusComplete:true,counts:Object.freeze(counts),
      stageChanged:false,readChanged:false,strictReadiness:false,globalSweep:false});
  }catch(_){if(tx)try{await client.query('ROLLBACK');}catch(__){}throw refused();}
  finally{if(client)client.release();}
}
async function censusPrimaryMessageBodies(pool,options){
  return censusPrimaryMessageBodiesInternal(pool,options,PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2);
}
async function ownerBatch(options){
  assert(ownerGates.primaryOwnerMaintenanceEnabled(PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2 && PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2_APPROVED),'primary_message_encryption_owner_maintenance_disabled');
  assert(STAGE_PRIMARY_MESSAGES,'primary_message_encryption_stage_disabled');
  return ownerRun(options);
}

module.exports={STAGE_PRIMARY_MESSAGES,READ_PRIMARY_MESSAGES,PRIMARY_MESSAGE_CUTOVER_APPROVED,MAX_BODY_BYTES,MESSAGE_EDIT_WINDOW_MS,VERSION,
  insertMessage,isPrimaryMessageSenderContention,verifyExistingPrimaryReplayShadow,editWithHistory,eraseBodiesForUser,seal,decrypt,bodyProjection,fullProjection,outerBodyProjection,
  hasBody,stripInternal,readBody,present,presentRows,searchUnavailable,ownerRun,ownerBatch,censusPrimaryMessageBodies,failure,PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2,PRIMARY_MESSAGE_ERASURE_DISPOSITION_V2_APPROVED,
 ...(process.env.NODE_ENV==='test'&&ownerGates.exposeErasureV2Fixture===true?{testOnlyErasureV2:Object.freeze({ownerRun:ownerRunV2,census:(pool,options)=>censusPrimaryMessageBodiesInternal(pool,options,true)})}:{})};
