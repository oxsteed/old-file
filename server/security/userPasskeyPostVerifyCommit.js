'use strict';

const { validGeneration } = require('./userPasskeyChallengeBinding');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function safeCounter(value) {
  return typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value) &&
    Number.isSafeInteger(Number(value)) && Number(value) >= 0;
}

// This adapter is only called after a consumed generation-bound challenge and
// successful WebAuthn verification. It is not a credential-verification API.
// All writes and session creation must share this client/transaction.
async function commitVerifiedDirectPasskey(db, { userId, generation, role, passwordHash, stored, nextCounter }, issue) {
  if (!uuid.test(userId) || !validGeneration(generation) || typeof role !== 'string' || ['admin', 'super_admin'].includes(role) ||
      !(passwordHash === null || typeof passwordHash === 'string') || !stored || !uuid.test(stored.id) ||
      typeof stored.credential_id !== 'string' || !Buffer.isBuffer(stored.public_key) ||
      !Array.isArray(stored.transports) || !safeCounter(stored.counter) || !Number.isSafeInteger(nextCounter) || nextCounter < 0 ||
      (Number(stored.counter) > 0 && nextCounter <= Number(stored.counter)) || typeof issue !== 'function') return null;
  const client = await db.connect();
  let discard;
  try {
    await client.query('BEGIN');
    // Contact generation covers the full contact tuple and active/deleted
    // transitions. Other auth state is separately checked under the same lock.
    // MFA/admin continuation is intentionally not supported by this candidate.
    const user = await client.query(
      `SELECT id FROM users
       WHERE id = $1 AND contact_credential_generation = $2
         AND role::text = $3 AND password_hash IS NOT DISTINCT FROM $4
         AND role::text NOT IN ('admin','super_admin') AND totp_enabled IS NOT TRUE
         AND is_active IS TRUE AND deleted_at IS NULL
         AND is_suspended IS NOT TRUE AND is_restricted IS NOT TRUE
         AND (login_locked_until IS NULL OR login_locked_until <= NOW())
       FOR UPDATE`, [userId, generation, role, passwordHash]);
    if (user.rows.length !== 1 || user.rows[0].id !== userId) {
      await client.query('ROLLBACK'); return null;
    }
    // Match the full exact credential observed by WebAuthn, not just current
    // ID or counter. A revoked/replaced/advanced credential must fail closed.
    const credential = await client.query(
      `SELECT id FROM user_passkeys
       WHERE id = $1 AND user_id = $2 AND credential_id = $3
         AND public_key = $4::bytea AND counter = $5::bigint
         AND transports IS NOT DISTINCT FROM $6::text[] AND revoked_at IS NULL
       FOR UPDATE`, [stored.id, userId, stored.credential_id, stored.public_key, stored.counter, stored.transports]);
    if (credential.rows.length !== 1 || credential.rows[0].id !== stored.id) {
      await client.query('ROLLBACK'); return null;
    }
    const updated = await client.query(
      'UPDATE user_passkeys SET counter = $1, last_used_at = NOW() WHERE id = $2 AND user_id = $3 AND revoked_at IS NULL RETURNING id',
      [nextCounter, stored.id, userId]);
    if (updated.rows.length !== 1 || updated.rows[0].id !== stored.id) throw new Error('Bound passkey commit refused');
    const receipt = await issue(client);
    if (!receipt) { await client.query('ROLLBACK'); return null; }
    const committed = await client.query('COMMIT');
    if (committed.command !== 'COMMIT') throw new Error('Bound passkey commit unconfirmed');
    return receipt;
  } catch (err) {
    // No response/cookie is published, and no automatic retry after an
    // ambiguous commit. Discard this client even if rollback acknowledges.
    discard = new Error('Bound passkey transaction failed');
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw discard;
  } finally {
    client.release(discard);
  }
}

module.exports = { safeCounter, commitVerifiedDirectPasskey };
