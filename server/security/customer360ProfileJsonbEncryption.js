'use strict';

// Staged exact profile paths only. No read switch/owner CLI or plaintext
// retirement. Current service continues to use its canonical summary.
const STAGE_CUSTOMER360_PROFILE_JSONB = false;
const { MARKER, encryptStrictJsonbPayload, decryptStrictJsonbPayload } = require('./jsonbStrictEncryption');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BANDS = new Set(['low', 'medium', 'high']);
const STAGES = new Set(['new', 'never_activated', 'active', 'lapsing', 'dormant', 'closed']);
const MAX = 16384;
const fail = () => new Error('Customer summary profile protection unavailable');
const requireOk = ok => { if (!ok) throw fail(); };
function uuid(value) { requireOk(typeof value === 'string' && UUID.test(value)); return value.toLowerCase(); }
function date(value) {
  // Producer's PostgreSQL timestamps become ISO UTC strings through the
  // existing pg JSON representation. The original JSONB text is sealed;
  // this validator does not reformat even microsecond/timezone spellings.
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
}
function exactObject(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}
function validate(text, field) {
  // Distinguish explicit JSON null from absent SQL NULL. Unknown historical
  // shape is quarantined, not silently projected or serialized lossy.
  requireOk(typeof text === 'string' && Buffer.byteLength(text, 'utf8') <= MAX);
  let value;
  try { value = JSON.parse(text); } catch { throw fail(); }
  if (value === null) return;
  if (field === 'health') {
    requireOk(exactObject(value, ['churnBand', 'paymentBand', 'supportBand', 'computedAt']) &&
      BANDS.has(value.churnBand) && BANDS.has(value.paymentBand) &&
      BANDS.has(value.supportBand) && date(value.computedAt));
  } else if (field === 'lifecycle') {
    requireOk(exactObject(value, ['stage', 'stageSince', 'transactions90d', 'computedAt']) &&
      STAGES.has(value.stage) && date(value.stageSince) && date(value.computedAt) &&
      Number.isSafeInteger(value.transactions90d) && value.transactions90d >= 0 && value.transactions90d <= 2147483647);
  } else throw fail();
}
function context(row, field) {
  requireOk(['health', 'lifecycle'].includes(field));
  requireOk(row.model_version === 'c360-summary-v1' &&
    typeof row.event_watermark === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(row.event_watermark) &&
    typeof row.computed_epoch === 'string' && /^-?\d+\.\d{6}$/.test(row.computed_epoch));
  return { table: 'public.customer360_profile_jsonb_private', column: field + '_encrypted',
    rowId: JSON.stringify([uuid(row.customer_id), row.model_version, row.event_watermark, row.computed_epoch]) };
}
function seal(row, env) {
  const result = {};
  for (const field of ['health', 'lifecycle']) {
    const text = row[field + '_text'];
    validate(text, field);
    result[field + '_encrypted'] = encryptStrictJsonbPayload({ content: text }, context(row, field), env).content[MARKER];
  }
  return result;
}
function open(row, shadow, env) {
  try {
    const result = {};
    for (const field of ['health', 'lifecycle']) {
      const text = decryptStrictJsonbPayload({ content: { [MARKER]: shadow[field + '_encrypted'] } }, context(row, field), env).content;
      validate(text, field);
      result[field + '_text'] = text;
    }
    return result;
  } catch { throw fail(); }
}
function parity(row, shadow, env) {
  const value = open(row, shadow, env);
  return value.health_text === row.health_text && value.lifecycle_text === row.lifecycle_text;
}
async function capture(client, customerId, env) {
  // Caller owns the existing compute transaction and exact customer row.
  // Keep the actual writer lock, authoritative PostgreSQL text, and exact
  // microsecond/version/64-bit watermark binding until commit.
  const { rows } = await client.query(`
    SELECT customer_id::text, model_version, event_watermark::text,
           extract(epoch FROM computed_at)::text AS computed_epoch,
           (summary->'health')::text AS health_text,
           (summary->'lifecycle')::text AS lifecycle_text
      FROM public.customer360_summaries WHERE customer_id=$1 FOR UPDATE`, [uuid(customerId)]);
  requireOk(rows.length === 1);
  const row = rows[0], shadow = seal(row, env);
  requireOk(parity(row, shadow, env));
  const result = await client.query(`
    INSERT INTO public.customer360_profile_jsonb_private(customer_id,health_encrypted,lifecycle_encrypted)
    VALUES($1,$2,$3) ON CONFLICT(customer_id) DO UPDATE
      SET health_encrypted=EXCLUDED.health_encrypted,lifecycle_encrypted=EXCLUDED.lifecycle_encrypted`,
    [row.customer_id, shadow.health_encrypted, shadow.lifecycle_encrypted]);
  requireOk(result.rowCount === 1 || result.affectedRows === 1);
}
async function captureIfStaged(client, customerId) {
  if (STAGE_CUSTOMER360_PROFILE_JSONB) await capture(client, customerId, process.env);
}
module.exports = { STAGE_CUSTOMER360_PROFILE_JSONB, captureIfStaged, validateProfilePathText:validate,
  ...(process.env.NODE_ENV === 'test' ? { testOnly: Object.freeze({ capture, seal, open, parity, validate }) } : {}) };
