'use strict';

// Separate mirror family, no authority to flip runtime switches. Thread
// detail/receipt, replay, worker and erasure parity remain cutover blockers.
const STAGE_BUSINESS_MESSAGE_BODY = false;
const READ_BUSINESS_MESSAGE_PREVIEW = false;
const BUSINESS_MESSAGE_CUTOVER_APPROVED = false;
if (READ_BUSINESS_MESSAGE_PREVIEW && (!STAGE_BUSINESS_MESSAGE_BODY || !BUSINESS_MESSAGE_CUTOVER_APPROVED))
  throw new Error('business_message_cutover_not_approved');
const keyring = require('../utils/encryptionKeyring');
const { AppError } = require('../utils/apiError');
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
module.exports={STAGE_BUSINESS_MESSAGE_BODY,READ_BUSINESS_MESSAGE_PREVIEW,lockParentIfStaged,captureIfStaged,previewProjection,hydratePreview,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({capture,seal,open})}:{})};
