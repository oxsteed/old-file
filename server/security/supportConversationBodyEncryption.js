'use strict';

// Source-only prerequisite; the transcript projection is wired hard OFF. No environment or request turns
// on these paths. Originals require a separate verified retention policy.
const STAGE_SUPPORT_CONVERSATION_BODIES = false;
const READ_SUPPORT_CONVERSATION_BODIES = false;
const RETAIN_SUPPORT_CONVERSATION_ORIGINALS = false;
const SUPPORT_CONVERSATION_BODY_CUTOVER_APPROVED = false;
if (READ_SUPPORT_CONVERSATION_BODIES && (!STAGE_SUPPORT_CONVERSATION_BODIES || !SUPPORT_CONVERSATION_BODY_CUTOVER_APPROVED)) {
  throw new Error('support_conversation_body_cutover_not_approved');
}

const ring = require('../utils/encryptionKeyring');
const TABLE = 'support_conversation_body_envelopes';
const VERSION = 2;
const MAX_BODY_BYTES = 64 * 1024; // refuse oversize legacy email bodies, do not truncate
const MAX_ENVELOPE_BYTES = Math.ceil(MAX_BODY_BYTES / 3) * 4 + 512;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EPOCH = /^-?\d{1,16}\.\d{6}$/;
function fail(code = 'support_conversation_body_unavailable') {
  const e = new Error('Support conversation content unavailable');
  e.code = code; e.status = 503; return e;
}
function assert(ok, code) { if (!ok) throw fail(code); }
function id(value, nullable = false) {
  assert((nullable && value === null) || (typeof value === 'string' && UUID.test(value)));
  return value === null ? null : value.toLowerCase();
}
function body(value) {
  assert(typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= MAX_BODY_BYTES);
  return value;
}
function activeKey(env) {
  const s = ring.keyringStatus(env);
  assert(s.configured && s.mode === 'explicit-wrapped' && s.kekSource === 'OXSTEED_KEK'
    && s.activeKeyIds?.messaging && !s.activeKeyIds.messaging.includes('bootstrap')
    && (!env.ENCRYPTION_KEY || String(env.ENCRYPTION_KEY).trim().toLowerCase() !== String(env.OXSTEED_KEK).trim().toLowerCase()));
  return s.activeKeyIds.messaging;
}
function epoch(value, nullable = false) {
  assert((nullable && value === null) || (typeof value === 'string' && EPOCH.test(value)));
  return value;
}
function boundedMetadata(value) {
  assert(value === null || (typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= 80));
  return value;
}
function nullableBool(value) {
  assert(value === null || typeof value === 'boolean'); return value;
}
function context(row, column, originalPresent) {
  // DB clock, explicit erasure and exact revision are required. Status,
  // delivery/read timestamps, attachment/email metadata are operational
  // fields and intentionally are not part of this body-only AAD.
  assert(row?.retained === true && row.redacted_at === null);
  assert(Number.isSafeInteger(row.edit_count) && row.edit_count >= 0);
  assert(typeof originalPresent === 'boolean');
  const editedEpoch = epoch(row.edited_epoch, true);
  if (originalPresent) assert(row.edit_count > 0 && editedEpoch !== null, 'support_conversation_original_retention_unverified');
  return {
    purpose: 'messaging', table: TABLE, column,
    rowId: JSON.stringify([id(row.id), id(row.conversation_id), id(row.sender_id, true),
      boundedMetadata(row.message_type), boundedMetadata(row.channel),
      nullableBool(row.is_agent), nullableBool(row.is_ai),
      epoch(row.created_epoch), epoch(row.expiry_epoch), row.edit_count, editedEpoch, originalPresent]),
  };
}
function segment(value, length, allowEmpty = false) {
  assert(typeof value === 'string' && value.length <= MAX_ENVELOPE_BYTES && (allowEmpty || value.length > 0));
  const b = Buffer.from(value, 'base64url');
  assert(b.toString('base64url') === value && (length === undefined || b.length === length));
  return b;
}
function parts(value) {
  assert(typeof value === 'string' && value.length <= MAX_ENVELOPE_BYTES);
  const p = value.split('.');
  assert(p.length === 5 && p[0] === 'v2' && /^[a-z][a-z0-9-]{1,63}$/.test(p[1]));
  segment(p[2], 12); assert(segment(p[3], undefined, true).length <= MAX_BODY_BYTES); segment(p[4], 16);
  return p;
}
function sealRow(row, { env = process.env, originalRetentionApproved = RETAIN_SUPPORT_CONVERSATION_ORIGINALS } = {}) {
  const active = activeKey(env);
  // If an original already exists but its retention authority is unknown,
  // refuse the whole row. Never hide incomplete staging behind a count.
  assert(row.original_content === null || typeof row.original_content === 'string');
  const originalPresent = row.original_content !== null;
  if (originalPresent) assert(originalRetentionApproved === true, 'support_conversation_original_retention_unverified');
  const cipher = ring.encryptValue(body(row.content), context(row, 'content_encrypted', originalPresent), env);
  const original = originalPresent
    ? ring.encryptValue(body(row.original_content), context(row, 'original_content_encrypted', originalPresent), env) : null;
  assert(parts(cipher)[1] === active && (!originalPresent || parts(original)[1] === active));
  return { content_encrypted: cipher, original_content_encrypted: original, original_present: originalPresent, encryption_version: VERSION };
}
function decryptPair(row, { env = process.env, originalRetentionApproved = RETAIN_SUPPORT_CONVERSATION_ORIGINALS } = {}) {
  activeKey(env);
  assert(row.encryption_version === VERSION && typeof row.original_present === 'boolean');
  const present = row.original_present;
  assert(present ? typeof row.original_content_encrypted === 'string' : row.original_content_encrypted === null);
  if (present) assert(originalRetentionApproved === true, 'support_conversation_original_retention_unverified');
  parts(row.content_encrypted); if (present) parts(row.original_content_encrypted);
  try {
    return {
      content: body(ring.decryptValue(row.content_encrypted, context(row, 'content_encrypted', present), env)),
      original_content: present
        ? body(ring.decryptValue(row.original_content_encrypted, context(row, 'original_content_encrypted', present), env)) : null,
    };
  } catch { throw fail(); }
}

// Keep SQL metadata explicit. No raw SELECT * and no original text in the
// read projection. Caller MUST have authenticated/authorized the exact
// conversation/message scope using its existing route policy; this module
// is not a role grant or a guest-token authority.
const META = `m.id,m.conversation_id,m.sender_id,m.message_type,m.channel,m.is_agent,m.is_ai,m.edit_count,m.redacted_at,
  EXTRACT(EPOCH FROM m.created_at)::numeric(24,6)::text AS created_epoch,
  EXTRACT(EPOCH FROM m.edited_at)::numeric(24,6)::text AS edited_epoch,
  EXTRACT(EPOCH FROM m.expires_at)::numeric(24,6)::text AS expiry_epoch,
  (m.redacted_at IS NULL AND m.expires_at > clock_timestamp()) AS retained`;
const SCOPE = 'm.id=$1 AND m.conversation_id=$2 AND m.redacted_at IS NULL AND m.expires_at > clock_timestamp()';
function scopeValues(scope) { return [id(scope?.messageId), id(scope?.conversationId)]; }
let inFlight = 0;
async function stageMessage(db, scope, {
  stage = STAGE_SUPPORT_CONVERSATION_BODIES,
  originalRetentionApproved = RETAIN_SUPPORT_CONVERSATION_ORIGINALS,
  env = process.env,
  transaction,
} = {}) {
  // Overrides are for isolated synthetic rehearsal only. No production
  // consumer passes any staging override.
  assert(stage === true, 'support_conversation_body_stage_disabled');
  const values = scopeValues(scope);
  activeKey(env);
  const transact = transaction || require('../utils/transaction').withTransaction;
  assert(inFlight < 2, 'support_conversation_body_busy');
  inFlight++;
  try {
    return await transact(db, async client => {
      const { rows } = await client.query(
        `SELECT ${META},m.content,m.original_content FROM support_conversation_messages m WHERE ${SCOPE} FOR UPDATE OF m`, values);
      assert(rows.length === 1);
      const row = rows[0];
      const sealed = sealRow(row, { env, originalRetentionApproved });
      const { rows: inserted } = await client.query(
        `INSERT INTO support_conversation_body_envelopes
          (message_id,content_encrypted,original_content_encrypted,original_present,encryption_version)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (message_id) DO NOTHING
         RETURNING message_id,content_encrypted,original_content_encrypted,original_present,encryption_version`,
        [row.id,sealed.content_encrypted,sealed.original_content_encrypted,sealed.original_present,VERSION]);
      const shadow = inserted[0] || (await client.query(
        `SELECT message_id,content_encrypted,original_content_encrypted,original_present,encryption_version
           FROM support_conversation_body_envelopes WHERE message_id=$1 FOR UPDATE`, [row.id])).rows[0];
      assert(shadow && id(shadow.message_id) === id(row.id));
      const pair = decryptPair({ ...row, ...shadow }, { env, originalRetentionApproved });
      assert(pair.content === row.content && pair.original_content === row.original_content);
      // An old authentic envelope remains readable after rotation, but do
      // not count an old-key shadow as newly staged under the active key.
      assert(parts(shadow.content_encrypted)[1] === activeKey(env));
      if (shadow.original_present) assert(parts(shadow.original_content_encrypted)[1] === activeKey(env));
      return { staged: inserted.length === 1, verified: true };
    }, 'staged_support_conversation_body');
  } finally { inFlight--; }
}
async function readBodyAfterAuthorization(client, scope, {
  strict = READ_SUPPORT_CONVERSATION_BODIES, originalRetentionApproved = RETAIN_SUPPORT_CONVERSATION_ORIGINALS, env = process.env,
} = {}) {
  assert(strict === true, 'support_conversation_body_read_disabled');
  const { rows } = await client.query(
    `SELECT ${META},e.content_encrypted,e.original_content_encrypted,e.original_present,e.encryption_version
       FROM support_conversation_messages m JOIN support_conversation_body_envelopes e ON e.message_id=m.id
      WHERE ${SCOPE}`, scopeValues(scope));
  assert(rows.length === 1);
  // The original is authenticated internally, but never returned to a
  // normal conversation reader. No audit-original endpoint is proposed.
  return { content: decryptPair(rows[0], { env, originalRetentionApproved }).content };
}
module.exports = { STAGE_SUPPORT_CONVERSATION_BODIES,READ_SUPPORT_CONVERSATION_BODIES,RETAIN_SUPPORT_CONVERSATION_ORIGINALS,
  SUPPORT_CONVERSATION_BODY_CUTOVER_APPROVED,sealRow,decryptPair,stageMessage,readBodyAfterAuthorization };
