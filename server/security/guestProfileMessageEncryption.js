'use strict';

// App-layer at-rest encryption; explicitly hard OFF until reviewed proof.
// No request or environment variable enables a guest message storage switch.
const STAGE_GUEST_PROFILE_MESSAGES = false;
const READ_GUEST_PROFILE_MESSAGES = false;
if (READ_GUEST_PROFILE_MESSAGES && !STAGE_GUEST_PROFILE_MESSAGES)
  throw new Error('guest_profile_message_read_requires_staged_writer');
const ring = require('../utils/encryptionKeyring');
const AppError = require('../utils/appError');
const TABLE = 'guest_profile_chat_messages';
const VERSION = 2;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_ENVELOPE_BYTES = Math.ceil(MAX_BODY_BYTES / 3) * 4 + 512;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[1-9][0-9]{0,18}$/;
const TYPES = new Set(['guest','helper','system_ai']);
const STRICT_CONTEXT = ['id','session_id','sender_type','client_message_id','message_encrypted','message_encryption_version'];

// Exact historical SQL shapes, centralized under one allowlisted writer.
// Legacy callers keep their original parameter order, conflict behavior,
// returned fields and transaction ownership while stage is disabled.
const LEGACY_INSERT = Object.freeze({
  artifact: `INSERT INTO guest_profile_chat_messages
       (session_id, sender_type, sender_name, message, client_message_id, created_at)
     VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)
     ON CONFLICT (session_id, client_message_id)
     WHERE client_message_id IS NOT NULL DO NOTHING
     RETURNING id, session_id, sender_type, sender_name, message, created_at`,
  guestKeyed: `INSERT INTO guest_profile_chat_messages
         (session_id, sender_type, sender_name, message, client_message_id)
         VALUES ($1, 'guest', $2, $3, $4)
         ON CONFLICT (session_id, client_message_id)
         WHERE client_message_id IS NOT NULL
         DO NOTHING
         RETURNING id`,
  initial: `INSERT INTO guest_profile_chat_messages
         (session_id, sender_type, sender_name, message, created_at, client_message_id)
         VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP, $5)
         RETURNING id`,
  keyed: `INSERT INTO guest_profile_chat_messages
           (session_id, sender_type, sender_name, message, created_at, client_message_id)
           VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP, $5)
           ON CONFLICT (session_id, client_message_id)
           WHERE client_message_id IS NOT NULL
           DO NOTHING
           RETURNING id`,
  queue: `INSERT INTO guest_profile_chat_messages
           (session_id, sender_type, sender_name, message, created_at)
           VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
           RETURNING id`,
  intakeHelper: `INSERT INTO guest_profile_chat_messages (session_id, sender_type, sender_name, message)
       VALUES ($1, 'helper', $2, $3)
       RETURNING id, created_at`,
  intakeGuest: `INSERT INTO guest_profile_chat_messages (session_id, sender_type, sender_name, message)
       VALUES ($1, 'guest', $2, $3) RETURNING id, created_at`,
  helperAttachments: `INSERT INTO guest_profile_chat_messages
         (session_id, sender_type, sender_name, message, attachments, created_at, client_message_id)
       VALUES ($1, 'helper', $2, $3, $4::jsonb, CURRENT_TIMESTAMP, $5)
       ON CONFLICT (session_id, client_message_id)
       WHERE client_message_id IS NOT NULL
       DO NOTHING
       RETURNING id, session_id, sender_type, sender_name, message, attachments, created_at`,
  systemFallback: `INSERT INTO guest_profile_chat_messages (session_id, sender_type, sender_name, message, created_at)
     VALUES ($1, 'system_ai', 'OxSteed', $2, CURRENT_TIMESTAMP)
     RETURNING id, created_at`,
});

const FIELDS = new Set(['id','session_id','sender_type','sender_name','message','message AS content','attachments','created_at','client_message_id']);
const RETURN_FULL = ['id','session_id','sender_type','sender_name','message','created_at'];
const RETURN_ATTACH = [...RETURN_FULL.slice(0,-1),'attachments','created_at'];
const SPECS = Object.freeze({
  artifact: { typeIndex: 1, nameIndex: 2, bodyIndex: 3, keyIndex: 4, arity: 5, conflict: true, fields: RETURN_FULL },
  guestKeyed: { type: 'guest', nameIndex: 1, bodyIndex: 2, keyIndex: 3, arity: 4, conflict: true, fields: ['id'] },
  initial: { typeIndex: 1, nameIndex: 2, bodyIndex: 3, keyIndex: 4, arity: 5, conflict: false, fields: ['id'] },
  keyed: { typeIndex: 1, nameIndex: 2, bodyIndex: 3, keyIndex: 4, arity: 5, conflict: true, fields: ['id'] },
  queue: { typeIndex: 1, nameIndex: 2, bodyIndex: 3, arity: 4, conflict: false, fields: ['id'] },
  intakeHelper: { type: 'helper', nameIndex: 1, bodyIndex: 2, arity: 3, conflict: false, fields: ['id','created_at'] },
  intakeGuest: { type: 'guest', nameIndex: 1, bodyIndex: 2, arity: 3, conflict: false, fields: ['id','created_at'] },
  helperAttachments: { type: 'helper', nameIndex: 1, bodyIndex: 2, attachmentsIndex: 3, keyIndex: 4, arity: 5, conflict: true, fields: RETURN_ATTACH },
  systemFallback: { type: 'system_ai', name: 'OxSteed', bodyIndex: 1, arity: 2, conflict: false, fields: ['id','created_at'] },
});
function fail(code = 'guest_message_encryption_unavailable') { return new AppError('Guest message unavailable', 503, code); }
function assert(condition, code) { if (!condition) throw fail(code); }
function keyId(env) {
  const status = ring.keyringStatus(env);
  assert(status.configured && status.mode === 'explicit-wrapped' && status.kekSource === 'OXSTEED_KEK' && status.activeKeyIds?.messaging && !status.activeKeyIds.messaging.includes('bootstrap')
    && (!env.ENCRYPTION_KEY || String(env.ENCRYPTION_KEY).trim().toLowerCase() !== String(env.OXSTEED_KEK).trim().toLowerCase()));
  return status.activeKeyIds.messaging;
}
function body(value) {
  assert(typeof value === 'string' && Buffer.byteLength(value,'utf8') <= MAX_BODY_BYTES);
  return value;
}
function context(row) {
  const id = String(row?.id ?? ''), session = String(row?.session_id ?? '');
  assert(ID.test(id) && UUID.test(session) && TYPES.has(row.sender_type)
    && (row.client_message_id === null || UUID.test(String(row.client_message_id || ''))));
  // Bind immutable identity/session/sender visibility and client key. The
  // display name and other retention/identity metadata are not re-created.
  return { purpose:'messaging',table:TABLE,column:'message_encrypted',
    rowId:JSON.stringify([id,session.toLowerCase(),row.sender_type,row.client_message_id === null ? null : String(row.client_message_id).toLowerCase()]) };
}
function canonical(segment, length, empty = false) {
  assert(typeof segment === 'string' && segment.length <= MAX_ENVELOPE_BYTES && (empty || segment.length > 0));
  const bytes = Buffer.from(segment,'base64url');
  assert(bytes.toString('base64url') === segment && (length === undefined || bytes.length === length));
  return bytes;
}
function parts(value) {
  assert(typeof value === 'string' && value.length <= MAX_ENVELOPE_BYTES);
  const p = value.split('.');
  assert(p.length === 5 && p[0] === 'v2' && /^[a-z][a-z0-9-]{1,63}$/.test(p[1]));
  canonical(p[2],12);
  assert(canonical(p[3],undefined,true).length <= MAX_BODY_BYTES);
  canonical(p[4],16);
  return p;
}
function seal(row, env = process.env) {
  const active = keyId(env);
  const encrypted = ring.encryptValue(body(row.message),context(row),env);
  assert(parts(encrypted)[1] === active);
  return encrypted;
}
function decrypt(row, env = process.env) {
  keyId(env);
  assert(Number(row.message_encryption_version) === VERSION);
  parts(row.message_encrypted);
  try { return body(ring.decryptValue(row.message_encrypted,context(row),env)); }
  catch { throw fail(); }
}
function projection(fields, read = READ_GUEST_PROFILE_MESSAGES, alias = '') {
  assert(Array.isArray(fields) && fields.every(f => FIELDS.has(f)));
  assert(alias === '' || alias === 'gm'); // only reviewed lateral alias
  if (!read) return fields.map(field => alias ? alias+'.'+field : field).join(', ');
  const selected = [...new Set([...fields.filter(f => f !== 'message' && f !== 'message AS content'),...STRICT_CONTEXT])];
  return selected.map(field=>alias?alias+'.'+field:field).join(', ');
}
function present(row, fields, sessionId, read = READ_GUEST_PROFILE_MESSAGES, env = process.env) {
  if (!read) return row;
  assert(String(row.session_id).toLowerCase() === String(sessionId).toLowerCase());
  const message = decrypt(row,env);
  return Object.fromEntries(fields.map(field => field === 'message AS content' ? ['content',message]
    : [field,field === 'message' ? message : row[field]]));
}
function presentRows(rows,fields,sessionId,read=READ_GUEST_PROFILE_MESSAGES,env=process.env) {
  return rows.map(row=>present(row,fields,sessionId,read,env));
}

async function insertGuestMessage(db,specName,values,{transactional=false,stage=STAGE_GUEST_PROFILE_MESSAGES,read=READ_GUEST_PROFILE_MESSAGES,env=process.env}={}) {
  const spec=SPECS[specName];
  assert(spec && Array.isArray(values) && values.length===spec.arity && (!read || stage));
  if (!stage) return db.query(LEGACY_INSERT[specName],values);
  // Existing standalone writers keep their existing saga boundary. Stage
  // only opens a short independent message transaction where the original
  // caller used a pool; legacy chat transaction callers retain that tx.
  const inside = async client=>{
    const message=Buffer.from(body(values[spec.bodyIndex]),'utf8').toString('utf8');
    const sessionId=values[0];
    const senderType=spec.type ?? values[spec.typeIndex];
    const senderName=spec.name ?? values[spec.nameIndex] ?? null;
    const clientKey=spec.keyIndex===undefined?null:values[spec.keyIndex]??null;
    const attachments=spec.attachmentsIndex===undefined?'[]':values[spec.attachmentsIndex];
    const {rows:[allocated]}=await client.query(
      "SELECT nextval(pg_get_serial_sequence('guest_profile_chat_messages','id')) AS id");
    const candidate={id:allocated?.id,session_id:sessionId,sender_type:senderType,client_message_id:clientKey,message};
    const encrypted=seal(candidate,env);
    // Explicit sequence ID with both columns in one INSERT. No window where
    // a committed staged row can exist without ciphertext.
    const result=await client.query(
      `INSERT INTO guest_profile_chat_messages
        (id,session_id,sender_type,sender_name,message,attachments,client_message_id,created_at,message_encrypted,message_encryption_version)
        VALUES($1,$2,$3,$4,$5,$6::jsonb,$7,CURRENT_TIMESTAMP,$8,$9)
        ${spec.conflict ? 'ON CONFLICT (session_id, client_message_id) WHERE client_message_id IS NOT NULL DO NOTHING' : ''}
        RETURNING id,session_id,sender_type,sender_name,message,attachments,created_at,client_message_id,message_encrypted,message_encryption_version`,
      [candidate.id,sessionId,senderType,senderName,message,attachments,clientKey,encrypted,VERSION]);
    if (!result.rows.length) return result; // existing conflict handling remains caller-owned
    assert(result.rows.length===1);
    const row=result.rows[0];
    assert(String(row.id)===String(candidate.id) && String(row.session_id).toLowerCase()===String(sessionId).toLowerCase()
      && row.sender_type===senderType && decrypt(row,env)===row.message && row.message===message);
    return {...result,rows:[Object.fromEntries(spec.fields.map(field=>[field,row[field]]))]};
  };
  if (transactional) return inside(db);
  const { withTransaction } = require('../utils/transaction');
  return withTransaction(db,inside,'guest_profile_message_encryption_insert');
}

// Owner-only staged backfill, evidence and key rotation. Do not recover or
// synthesize absent historical messages. Existing exact stored body only.
async function stageExisting(client,row,env) {
  assert(row.message_encrypted==null && row.message_encryption_version==null);
  const encrypted=seal(row,env);
  const {rows}=await client.query(
    `UPDATE guest_profile_chat_messages
       SET message_encrypted=$3,message_encryption_version=$4
       WHERE id=$1 AND session_id=$2 AND message_encryption_version IS NULL
       RETURNING *`,[row.id,row.session_id,encrypted,VERSION]);
  assert(rows.length===1 && rows[0].message===row.message && decrypt(rows[0],env)===row.message);
}
async function rotateExisting(client,row,env) {
  const original=decrypt(row,env);
  assert(original===row.message);
  const encrypted=seal(row,env);
  const {rows}=await client.query(
    `UPDATE guest_profile_chat_messages SET message_encrypted=$3
       WHERE id=$1 AND session_id=$2 AND message_encryption_version=2 AND message_encrypted=$4
       RETURNING *`,[row.id,row.session_id,encrypted,row.message_encrypted]);
  assert(rows.length===1 && rows[0].message===original && decrypt(rows[0],env)===original
    && parts(rows[0].message_encrypted)[1]===keyId(env));
}
async function runBatch({db,transaction,afterId='0',limit=50,mode='backfill',env=process.env}) {
  assert(/^(0|[1-9][0-9]{0,18})$/.test(String(afterId)) && Number.isSafeInteger(limit)&&limit>=1&&limit<=100
    && ['backfill','verify','rotate'].includes(mode));
  const activeKeyId=keyId(env);
  const filter=mode==='backfill'?' AND message_encryption_version IS NULL':mode==='rotate'?' AND message_encryption_version=2':'';
  const {rows}=await db.query(`SELECT id FROM guest_profile_chat_messages WHERE id>$1${filter} ORDER BY id LIMIT $2`,[afterId,limit]);
  const report={scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,
    nextAfterId:String(afterId),activeKeyId};
  for (const {id} of rows) {
    report.nextAfterId=String(id);
    try {
      const result=await transaction(db,async client=>{
        const {rows:[row]}=await client.query(`SELECT * FROM guest_profile_chat_messages WHERE id=$1${filter}${mode==='verify'?' FOR SHARE':' FOR UPDATE'}`,[id]);
        if (!row) return 'skipped';
        if (mode==='backfill') {await stageExisting(client,row,env);return 'staged';}
        if (row.message_encryption_version==null) return 'missing';
        assert(decrypt(row,env)===row.message);
        const current=parts(row.message_encrypted)[1]===activeKeyId;
        if(mode==='verify')return current?'verified':'activeKeyMismatch';
        if(current)return 'skipped';
        await rotateExisting(client,row,env);return 'rotated';
      },'guest_profile_message_'+mode);
      report[result]++;
    }catch{report.failed++;}
  }
  return report;
}
async function ownerBatch(options) {
  assert(STAGE_GUEST_PROFILE_MESSAGES,'guest_message_encryption_stage_disabled');
  return runBatch(options);
}
module.exports={STAGE_GUEST_PROFILE_MESSAGES,READ_GUEST_PROFILE_MESSAGES,MAX_BODY_BYTES,VERSION,projection,present,presentRows,
  seal,decrypt,insertGuestMessage,runBatch,ownerBatch,fail,ARTIFACT_FIELDS:RETURN_FULL,ATTACHMENT_FIELDS:RETURN_ATTACH};
