'use strict';

const crypto = require('node:crypto');

// Database generation is PostgreSQL bigint (canonical decimal string), not
// a JS Number. Never coerce untrusted or rounded JWT values.
function validGeneration(value) {
  return typeof value === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(value) && BigInt(value) <= 9223372036854775807n;
}
function validRawChallenge(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{32,256}$/.test(value) &&
    Buffer.from(value, 'base64url').toString('base64url') === value;
}
function storedChallenge(userId, generation, raw, secret) {
  if (typeof userId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(userId) ||
      !validGeneration(generation) || !validRawChallenge(raw) || typeof secret !== 'string' || !secret) return null;
  // The raw browser challenge remains unchanged. A keyed, domain-separated
  // storage namespace cannot be used as the browser's known raw challenge
  // by an old reader; the token never discloses this derived value.
  return 'contact-v1:' + crypto.createHmac('sha256', secret)
    .update(JSON.stringify(['oxsteed-user-passkey-authentication-contact-v1', userId, generation, raw]))
    .digest('base64url');
}

async function saveBoundAuthenticationChallenge(db, userId, generation, raw, secret) {
  const stored = storedChallenge(userId, generation, raw, secret);
  if (!stored) return false;
  // User-row lock is acquired in the same statement as insertion, so a
  // committed contact transition wins rather than issuing under stale identity.
  const result = await db.query(
    `WITH bound_user AS MATERIALIZED (
       SELECT id FROM users WHERE id = $1 AND contact_credential_generation = $2
         AND is_active IS TRUE AND deleted_at IS NULL FOR UPDATE
     )
     INSERT INTO user_passkey_challenges (user_id, challenge, purpose, expires_at)
     SELECT id, $3, 'authentication', NOW() + INTERVAL '5 minutes' FROM bound_user
     RETURNING user_id`, [userId, generation, stored]);
  return result.rows.length === 1 && result.rows[0].user_id === userId;
}

async function consumeBoundAuthenticationChallenge(db, userId, generation, raw, secret) {
  const stored = storedChallenge(userId, generation, raw, secret);
  if (!stored) return null;
  // Atomically consume only the exact current account-generation challenge.
  // DELETE all accidental duplicates, but reject ambiguous consumption.
  const result = await db.query(
    `WITH bound_user AS MATERIALIZED (
       SELECT id FROM users WHERE id = $1 AND contact_credential_generation = $2
         AND is_active IS TRUE AND deleted_at IS NULL FOR UPDATE
     )
     DELETE FROM user_passkey_challenges c USING bound_user u
     WHERE c.user_id = u.id AND c.purpose = 'authentication' AND c.challenge = $3
       AND c.expires_at > NOW()
     RETURNING c.user_id`, [userId, generation, stored]);
  return result.rows.length === 1 && result.rows[0].user_id === userId ? raw : null;
}

module.exports = { validGeneration, validRawChallenge, saveBoundAuthenticationChallenge, consumeBoundAuthenticationChallenge };
