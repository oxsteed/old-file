'use strict';

// Separate mirror family, no authority to flip runtime switches. Thread
// detail/receipt, replay, worker and erasure parity remain cutover blockers.
const STAGE_BUSINESS_MESSAGE_BODY = false;
const READ_BUSINESS_MESSAGE_PREVIEW = false;
const READ_BUSINESS_MESSAGE_THREAD = false;
const READ_BUSINESS_MESSAGE_REPLAY = false;
const BUSINESS_MESSAGE_CUTOVER_APPROVED = false;
if ((READ_BUSINESS_MESSAGE_PREVIEW || READ_BUSINESS_MESSAGE_THREAD || READ_BUSINESS_MESSAGE_REPLAY) && (!STAGE_BUSINESS_MESSAGE_BODY || !BUSINESS_MESSAGE_CUTOVER_APPROVED))
  throw new Error('business_message_cutover_not_approved');
const keyring = require('../utils/encryptionKeyring');
const { AppError } = require('../utils/apiError');
const { messageScopeClause } = require('../middleware/requireBusinessMessageAccess');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX = 64 * 1024;
const fail = () => new AppError('Business message content is unavailable', 503, 'business_message_body_unavailable');
const requireOk = ok => { if (!ok) throw fail(); };
function uuid(x) { requireOk(typeof x === 'string' && UUID.test(x)); return x.toLowerCase(); }
function nullable(x) { return x === null ? null : uuid(x); }
function business(x) {
  const id = String(x);
  requireOk(/^[1-9]\d{0,9}$/.test(id) && Number(id) <= 2147483647);
  return id;
}
function context(row) {
  requireOk(['team_member', 'customer'].includes(row.sender_type) && ['text','system','action'].includes(row.message_type));
  return { purpose: 'messaging', table: 'business_message_body_private', column: 'content_encrypted',
    rowId: JSON.stringify([uuid(row.id),uuid(row.conversation_id),business(row.business_id),
      nullable(row.sender_id),row.sender_type,row.message_type,nullable(row.legacy_message_id),nullable(row.client_message_id)]) };
}
function body(x) { requireOk(typeof x === 'string' && Buffer.byteLength(x,'utf8') <= MAX); return x; }
function active(env) {
  const status=keyring.keyringStatus(env);
  requireOk(status.configured && status.mode==='explicit-wrapped' && status.kekSource==='OXSTEED_KEK' && status.activeKeyIds?.messaging);
  return status.activeKeyIds.messaging;
}
function parseEnvelope(x) {
  requireOk(typeof x === 'string' && x.length <= Math.ceil(MAX/3)*4+512);
  const p=x.split('.');
  requireOk(p.length===5 && p[0]==='v2' && /^[a-z][a-z0-9-]{1,63}$/.test(p[1]));
  for(const [i,len] of [[2,12],[3,null],[4,16]]) {
    const b=Buffer.from(p[i],'base64url');
    requireOk(b.toString('base64url')===p[i] && (len===null ? b.length<=MAX : b.length===len));
  }
  return p;
}
function seal(row,env) {
  try {
    const id=active(env), v=keyring.encryptValue(body(row.content),context(row),env);
    requireOk(parseEnvelope(v)[1]===id);
    return v;
  } catch { throw fail(); }
}
function open(row,env) {
  try {
    active(env); parseEnvelope(row.content_encrypted);
    return body(keyring.decryptValue(row.content_encrypted,context(row),env));
  } catch { throw fail(); }
}
async function lockParentIfStaged(client, conversationId) {
  if (!STAGE_BUSINESS_MESSAGE_BODY) return;
  const {rows}=await client.query('SELECT business_id FROM business_conversations WHERE id=$1 FOR SHARE',[uuid(conversationId)]);
  return rows[0]?.business_id;
}
async function capture(client,{id,conversationId,businessId},env) {
  // Canonical writer holds exact parent lock before insert. Lock source,
  // require exact scope, no old-body recovery/replay or deleted row revival.
  const {rows}=await client.query(`
    SELECT bm.id,bm.conversation_id,bc.business_id,bm.sender_id,bm.sender_type,bm.message_type,
           bm.legacy_message_id,bm.client_message_id,bm.content
      FROM business_messages bm JOIN business_conversations bc ON bc.id=bm.conversation_id
     WHERE bm.id=$1 AND bm.conversation_id=$2 AND bc.business_id=$3 AND bm.deleted_at IS NULL
     FOR UPDATE OF bm`,[uuid(id),uuid(conversationId),business(businessId)]);
  requireOk(rows.length===1);
  const row=rows[0],cipher=seal(row,env);
  requireOk(open({...row,content_encrypted:cipher},env)===row.content);
  const r=await client.query('INSERT INTO business_message_body_private(message_id,content_encrypted) VALUES($1,$2)',[row.id,cipher]);
  requireOk((r.rowCount??r.affectedRows)===1);
}
async function captureIfStaged(client,args) {
  if(STAGE_BUSINESS_MESSAGE_BODY) await capture(client,args,process.env);
}
// Exact existing scalar preview scope/order. A strict missing envelope must
// remain a non-null projection so it cannot masquerade as no message.
function previewProjection(strict=READ_BUSINESS_MESSAGE_PREVIEW) {
  return strict ? `(SELECT jsonb_build_object(
      'id',bm_last.id,'conversation_id',bm_last.conversation_id,'business_id',bc.business_id,
      'sender_id',bm_last.sender_id,'sender_type',bm_last.sender_type,'message_type',bm_last.message_type,
      'legacy_message_id',bm_last.legacy_message_id,'client_message_id',bm_last.client_message_id,
      'content_encrypted',p.content_encrypted)
      FROM business_messages bm_last LEFT JOIN business_message_body_private p ON p.message_id=bm_last.id
      WHERE bm_last.conversation_id=bc.id AND bm_last.deleted_at IS NULL
      ORDER BY bm_last.created_at DESC LIMIT 1) AS _body_latest`
    : `(SELECT bm_last.content FROM business_messages bm_last
      WHERE bm_last.conversation_id=bc.id AND bm_last.deleted_at IS NULL
      ORDER BY bm_last.created_at DESC LIMIT 1) AS last_message`;
}
function hydratePreview(row,expectedBusinessId,{strict=READ_BUSINESS_MESSAGE_PREVIEW,env=process.env}={}) {
  if(!strict) return row;
  const {_body_latest:latest,...result}=row;
  requireOk(Object.hasOwn(row,'_body_latest')&&business(row.business_id)===business(expectedBusinessId)&&!Object.hasOwn(row,'last_message'));
  if(latest===null) return {...result,last_message:null};
  requireOk(latest&&uuid(latest.conversation_id)===uuid(row.id)&&business(latest.business_id)===business(expectedBusinessId));
  return {...result,last_message:open(latest,env)};
}
// Body context stays hidden. Explicit projections never select bm.content
// or bm.* while strict. A source-row lock also serializes the invalidation
// trigger, so no stale body may be paired with a successful receipt.
function rowContextProjection() {
  return `bm.id,bm.sender_id,bm.sender_type,bm.message_type,bm.conversation_id,
          bm.legacy_message_id,bm.client_message_id,p.content_encrypted AS _body_cipher`;
}
function decodeRow(row,conversationId,businessId,env) {
  requireOk(row&&uuid(row.conversation_id)===uuid(conversationId)&&!Object.hasOwn(row,'content')&&Object.hasOwn(row,'_body_cipher'));
  return open({...row,business_id:business(businessId),content_encrypted:row._body_cipher},env);
}
function threadDto(row,conversationId,businessId,env) {
  const { _body_cipher,conversation_id,legacy_message_id,client_message_id,...rest }=row;
  return {...rest,content:decodeRow(row,conversationId,businessId,env)};
}
function requireScope(req,businessId,userId) {
  // Actual route installs a frozen messageAccess after permission evaluation.
  // Never let a missing/misbound scope mean unrestricted in strict mode.
  try {
    requireOk(req?.business&&business(req.business.id)===business(businessId)&&
      uuid(req?.user?.id)===uuid(userId)&&typeof req.messageAccess?.all==='boolean'&&
      uuid(req.messageAccess.userId)===uuid(userId));
  } catch { throw new AppError('Message permission required',403,'business_permission_required'); }
}
async function readThreadStrict(client,{req,businessId,conversationId,userId,limit,offset,markRead},env=process.env) {
  requireScope(req,businessId,userId);
  requireOk(Number.isSafeInteger(limit)&&limit>=1&&limit<=100&&Number.isSafeInteger(offset)&&offset>=0&&typeof markRead==='boolean');
  const params=[uuid(conversationId),business(businessId)];
  const scope=messageScopeClause(req,params,'bc');
  // Serialize parent reassignment, actual current team/member sends and
  // legacy FK-bound inserts before reading any body. Same order as writers.
  const {rows:convs}=await client.query(`SELECT bc.* FROM business_conversations bc
     WHERE bc.id=$1 AND bc.business_id=$2${scope} FOR UPDATE OF bc`,params);
  if(convs.length!==1) throw new AppError('Conversation not found',404,'not_found');
  const conversation=convs[0];
  // Do not auto-create a potentially incomplete external link before auth
  // of a strict read. Existing legacy repair remains only on source-off.
  if(conversation.conversation_type==='customer'&&!conversation.legacy_conversation_id)
    throw new AppError('Customer conversation unavailable',409,'customer_thread_unavailable');
  const {rows}=await client.query(`
    SELECT ${rowContextProjection()},bm.created_at,bm.edited_at,
       COALESCE(NULLIF(bm.sender_name,''),NULLIF(TRIM(BOTH FROM CONCAT(COALESCE(u.first_name,''),' ',COALESCE(u.last_name,''))),'') ) AS sender_name,
       COALESCE(attachment_rows.items,'[]'::json) AS attachments
      FROM business_messages bm
      LEFT JOIN business_message_body_private p ON p.message_id=bm.id
      LEFT JOIN users u ON u.id=bm.sender_id
      LEFT JOIN LATERAL (
        SELECT json_agg(json_build_object('id',bma.id,'file_name',bma.file_name,'file_url',bma.file_url,
          'file_size_bytes',bma.file_size_bytes,'file_type',bma.file_type) ORDER BY bma.created_at ASC) AS items
          FROM business_message_attachments bma WHERE bma.message_id=bm.id
      ) attachment_rows ON TRUE
      WHERE bm.conversation_id=$1 AND bm.deleted_at IS NULL
      ORDER BY bm.created_at DESC,bm.id DESC LIMIT $2 OFFSET $3
      FOR SHARE OF bm`,[uuid(conversationId),limit,offset]);
  const decoded=rows.map(row=>threadDto(row,conversationId,businessId,env));
  if(markRead) {
    // Legacy semantics mark actual latest even for an older/empty page.
    // Authenticate that exact additional row before any receipt mutation.
    const {rows:latest}=await client.query(`
      SELECT ${rowContextProjection()},bm.created_at
        FROM business_messages bm LEFT JOIN business_message_body_private p ON p.message_id=bm.id
       WHERE bm.conversation_id=$1 AND bm.deleted_at IS NULL
       ORDER BY bm.created_at DESC,bm.id DESC LIMIT 1 FOR SHARE OF bm`,[uuid(conversationId)]);
    if(latest.length) {
      const row=latest[0];
      decodeRow(row,conversationId,businessId,env);
      requireOk(row.created_at!=null);
      // Native source timestamp, not JS date rounding; lock serializes exact
      // same row. Monotone (timestamp,id) prevents a tie/regression.
      const result=await client.query(`
        INSERT INTO business_conversation_participants(conversation_id,user_id,last_read_message_id,last_read_at)
        SELECT bm.conversation_id,$2,bm.id,bm.created_at FROM business_messages bm
        WHERE bm.id=$3 AND bm.conversation_id=$1 AND bm.deleted_at IS NULL
        ON CONFLICT(conversation_id,user_id) DO UPDATE
          SET last_read_message_id=EXCLUDED.last_read_message_id,last_read_at=EXCLUDED.last_read_at
        WHERE business_conversation_participants.last_read_at IS NULL
          OR business_conversation_participants.last_read_at<EXCLUDED.last_read_at
          OR (business_conversation_participants.last_read_at=EXCLUDED.last_read_at
            AND (business_conversation_participants.last_read_message_id IS NULL OR business_conversation_participants.last_read_message_id<=EXCLUDED.last_read_message_id))`,
        [uuid(conversationId),uuid(userId),uuid(row.id)]);
      requireOk((result.rowCount??result.affectedRows)>=0);
    }
  }
  return {conversation,rows:decoded};
}
// Exact legacy bm.* columns from migrations 219/233/541, excluding raw body.
// Caller has already locked parent and verified action/assignment/send policy.
async function readReplayStrict(client,{req,idempotencyId,businessId,conversationId,userId,linkedId}) {
  requireScope(req,businessId,userId);
  if(req.messageAccess.canReply!==true) throw new AppError('Message permission required',403,'business_permission_required');
  const params=[uuid(conversationId),uuid(idempotencyId),business(businessId),uuid(userId),nullable(linkedId)];
  const scope=messageScopeClause(req,params,'bc');
  const {rows}=await client.query(`
    SELECT ${rowContextProjection()},bm.sender_name,bm.sender_email,bm.is_edited,bm.edited_at,bm.edited_by_id,
      bm.deleted_at,bm.created_at,bm.updated_at,bc.business_id AS _body_business,
      CASE WHEN $5::uuid IS NULL THEN bc.conversation_type='team' AND bm.legacy_message_id IS NULL
        ELSE bc.conversation_type='customer' AND bc.legacy_conversation_id=$5 AND EXISTS(
        SELECT 1 FROM messages m WHERE m.id=bm.legacy_message_id AND m.conversation_id=$5
          AND m.sender_id=$4 AND m.deleted_at IS NULL FOR SHARE OF m) END AS _body_link_verified,
      ARRAY(SELECT json_build_array(a.file_url,a.file_name,a.file_size_bytes,a.file_type)
          FROM business_message_attachments a WHERE a.message_id=bm.id) AS saved_files
    FROM business_messages bm JOIN business_conversations bc ON bc.id=bm.conversation_id
    LEFT JOIN business_message_body_private p ON p.message_id=bm.id
    WHERE bm.conversation_id=$1 AND bm.client_message_id=$2 AND bc.business_id=$3${scope}
    FOR SHARE OF bm`,params);
  requireOk(rows.length<=1);
  return rows[0];
}
function authenticateReplay(row,{idempotencyId,conversationId,businessId,userId,linkedId,content,messageType,filesMatch},env=process.env) {
  // No decryption of a foreign, terminal or mismatched owner's retry.
  if(!row||row.deleted_at||row.sender_id!==uuid(userId)||row.sender_type!=='team_member'||row.message_type!==messageType||
    row.client_message_id!==uuid(idempotencyId)||row.conversation_id!==uuid(conversationId)||
    row._body_link_verified!==true||business(row._body_business)!==business(businessId)||
    !filesMatch(row.saved_files||[])||(linkedId&&!row.legacy_message_id))
    throw new AppError('Message retry does not match',409,'message_retry_mismatch');
  const verified=decodeRow(row,conversationId,businessId,env);
  if(verified!==content) throw new AppError('Message retry does not match',409,'message_retry_mismatch');
  const {_body_cipher,_body_business,_body_link_verified,saved_files,...rest}=row;
  return {...rest,content:verified};
}
async function readThreadIfEnabled(...args) {
  requireOk(READ_BUSINESS_MESSAGE_THREAD);
  return readThreadStrict(...args);
}
async function readReplayIfEnabled(...args) {
  requireOk(READ_BUSINESS_MESSAGE_REPLAY);
  return readReplayStrict(...args);
}
function authenticateReplayIfEnabled(...args) {
  requireOk(READ_BUSINESS_MESSAGE_REPLAY);
  return authenticateReplay(...args);
}
async function authenticateEditableTeamMessage(client,{messageId,conversationId,businessId}) {
  if(!STAGE_BUSINESS_MESSAGE_BODY){
    const {rows:[row]}=await client.query('SELECT content FROM business_messages WHERE id=$1 AND conversation_id=$2 AND deleted_at IS NULL',[uuid(messageId),uuid(conversationId)]);
    requireOk(row);return row.content;
  }
  const {rows:[row]}=await client.query(`SELECT ${rowContextProjection()} FROM business_messages bm
    LEFT JOIN business_message_body_private p ON p.message_id=bm.id WHERE bm.id=$1 AND bm.conversation_id=$2 AND bm.deleted_at IS NULL FOR SHARE OF bm`,[uuid(messageId),uuid(conversationId)]);
  return decodeRow(row,conversationId,businessId,process.env);
}
module.exports={STAGE_BUSINESS_MESSAGE_BODY,READ_BUSINESS_MESSAGE_PREVIEW,READ_BUSINESS_MESSAGE_THREAD,READ_BUSINESS_MESSAGE_REPLAY,
  authenticateEditableTeamMessage,lockParentIfStaged,captureIfStaged,previewProjection,hydratePreview,
  readThreadStrict:readThreadIfEnabled,readReplayStrict:readReplayIfEnabled,authenticateReplay:authenticateReplayIfEnabled,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({capture,seal,open,readThreadStrict,readReplayStrict,authenticateReplay})}:{})};
