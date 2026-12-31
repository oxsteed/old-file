'use strict';

// Raw generated source keys only. Practice keys remain world-scoped; no
// provider URL, caller filename, or arbitrary prefix enters this fence.
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const SOURCE = new RegExp('^(?:practice-worlds/' + UUID + '/)?business-launch/private/' + UUID + '/[0-9a-f]{32}(?:\\.[a-z0-9]{1,12})?$');
const REASON = 'business-launch-attachment-source-staged';
function isBusinessLaunchPrivateKey(key) {
  return typeof key === 'string' && SOURCE.test(key);
}
// A valid-looking private source key is not enough: its request and current
// practice-world namespace must match the authoritative attachment row.
function isBusinessLaunchRequestKey(key, requestId, scopeKey) {
  if (!isBusinessLaunchPrivateKey(key) || typeof requestId !== 'string'
      || !new RegExp('^' + UUID + '$').test(requestId)) return false;
  const logical = key.replace(new RegExp('^practice-worlds/' + UUID + '/'), '');
  if (!logical.startsWith('business-launch/private/' + requestId + '/')) return false;
  try { return typeof scopeKey === 'function' && scopeKey(logical) === key; }
  catch { return false; }
}
function unavailable() {
  const error = new Error('Private attachment reservation unavailable');
  error.code = 'business_launch_attachment_reservation_unavailable';
  return error;
}
// Independent durable queue insert before acquiring a writer connection.
// Collision must never overwrite a prior legitimate reservation or tombstone.
async function reserveSource(db, key) {
  if (!isBusinessLaunchPrivateKey(key)) throw unavailable();
  const { rows } = await db.query(
    `INSERT INTO storage_deletion_queue (storage_key, reason, not_before)
     VALUES ($1, $2, clock_timestamp() + INTERVAL '24 hours')
     ON CONFLICT (storage_key) DO NOTHING RETURNING id`, [key, REASON]);
  if (rows.length !== 1) throw unavailable();
}
async function lockSource(client, key) {
  if (!isBusinessLaunchPrivateKey(key)) throw unavailable();
  const { rows } = await client.query(
    `SELECT id FROM storage_deletion_queue
      WHERE storage_key=$1 AND reason=$2 AND deleted_at IS NULL
        AND not_before > clock_timestamp() FOR UPDATE`, [key, REASON]);
  if (rows.length !== 1) throw unavailable();
}
// Known reservation only; no direct delete on uncertain write or COMMIT.
// A worker may already have removed it after seeing a committed reference.
async function refreshSource(db, key) {
  if (!isBusinessLaunchPrivateKey(key)) return;
  try {
    await db.query(
      `UPDATE storage_deletion_queue SET not_before=clock_timestamp()+INTERVAL '24 hours'
        WHERE storage_key=$1 AND reason=$2 AND deleted_at IS NULL`, [key, REASON]);
  } catch { /* original durable reservation remains */ }
}
module.exports = { isBusinessLaunchPrivateKey, isBusinessLaunchRequestKey, reserveSource, lockSource, refreshSource, REASON };
