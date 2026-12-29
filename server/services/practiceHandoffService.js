'use strict';

const crypto = require('node:crypto');
const { normalizePracticeUrl } = require('../practice/runtime');

const HANDOFF_TTL_MS = 60_000;
const CLOCK_SKEW_MS = 30_000;
const CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const INELIGIBLE_ROLES = Object.freeze(['admin', 'super_admin', 'employee', 'support_agent']);

function isPracticeHandoffRoleEligible(role) {
  const normalized = String(role || '').trim().toLowerCase();
  return Boolean(normalized) && !INELIGIBLE_ROLES.includes(normalized);
}

// The global user-role enum alone cannot identify support staff assigned
// through a business. Read canonical current assignments on both issuance
// and redemption. Former inactive/revoked staff do not remain blocked.
function eligibleAccountPredicate(roleParameter) {
  return `u.deleted_at IS NULL AND u.is_active IS TRUE
    AND NULLIF(BTRIM(u.role::text), '') IS NOT NULL
    AND LOWER(BTRIM(u.role::text)) <> ALL(${roleParameter}::text[])
    AND NOT EXISTS (SELECT 1 FROM support_agents sa
      WHERE sa.user_id = u.id AND sa.status IN ('active','training','paused'))
    AND NOT EXISTS (SELECT 1 FROM business_members bm
      WHERE bm.member_id = u.id AND bm.status = 'active' AND bm.role = 'support_agent')`;
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function practiceHostFromUrl(value) {
  return normalizePracticeUrl(value, 'PRACTICE_APP_URL').host.toLowerCase();
}

function practiceEntryUrl(practiceUrl, code) {
  const origin = normalizePracticeUrl(practiceUrl, 'PRACTICE_APP_URL').origin;
  const target = new URL('/practice/enter', origin);
  target.hash = new URLSearchParams({ code: String(code || '') }).toString();
  return target.toString();
}

function createHandoffSignature({ secret, code, host, timestamp }) {
  const payload = `${timestamp}\n${String(host).toLowerCase()}\n${code}`;
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

function createWorldDeletionSignature({ secret, linkId, host, timestamp }) {
  const payload = `${timestamp}\n${String(host).toLowerCase()}\n${String(linkId).toLowerCase()}\npractice-world-delete-v1`;
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

function verifyWorldDeletionSignature({ secret, linkId, host, expectedHost, timestamp, signature, now = Date.now() }) {
  if (!secret || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(linkId || ''))) return false;
  const normalizedHost = String(host || '').trim().toLowerCase();
  if (!normalizedHost || normalizedHost !== String(expectedHost || '').trim().toLowerCase()) return false;
  const parsedTimestamp = Number(timestamp);
  if (!Number.isSafeInteger(parsedTimestamp) || Math.abs(now - parsedTimestamp) > CLOCK_SKEW_MS) return false;
  const supplied = String(signature || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(supplied)) return false;
  const expected = createWorldDeletionSignature({ secret, linkId, host: normalizedHost, timestamp: parsedTimestamp });
  return crypto.timingSafeEqual(Buffer.from(supplied, 'hex'), Buffer.from(expected, 'hex'));
}

function verifyHandoffSignature({ secret, code, host, expectedHost, timestamp, signature, now = Date.now() }) {
  if (!secret || !CODE_PATTERN.test(String(code || ''))) return false;
  const normalizedHost = String(host || '').trim().toLowerCase();
  if (!normalizedHost || normalizedHost !== String(expectedHost || '').trim().toLowerCase()) return false;
  const parsedTimestamp = Number(timestamp);
  if (!Number.isSafeInteger(parsedTimestamp) || Math.abs(now - parsedTimestamp) > CLOCK_SKEW_MS) return false;
  const supplied = String(signature || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(supplied)) return false;
  const expected = createHandoffSignature({ secret, code, host: normalizedHost, timestamp: parsedTimestamp });
  return crypto.timingSafeEqual(Buffer.from(supplied, 'hex'), Buffer.from(expected, 'hex'));
}

async function issueHandoffCode(pool, { userId, practiceHost, now = Date.now() }) {
  if (!userId || !practiceHost) throw new TypeError('User and practice host are required');
  const code = crypto.randomBytes(32).toString('base64url');
  const codeHash = sha256(code);
  const expiresAt = new Date(now + HANDOFF_TTL_MS);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const eligible = await client.query(
      `SELECT u.id FROM users u WHERE u.id = $1 AND ${eligibleAccountPredicate('$2')} FOR SHARE OF u`,
      [userId, INELIGIBLE_ROLES],
    );
    if (!eligible.rows[0]) {
      await client.query('ROLLBACK');
      return null;
    }
    const { rows } = await client.query(
      `INSERT INTO practice_account_links (user_id, status, deleted_at)
       VALUES ($1, 'active', NULL)
       ON CONFLICT (user_id) DO UPDATE
         SET status = 'active', deleted_at = NULL
       RETURNING id`,
      [userId],
    );
    const linkId = rows[0]?.id;
    if (!linkId) throw new Error('Practice account link could not be created');
    await client.query(
      `DELETE FROM practice_handoff_codes
        WHERE link_id = $1 AND (expires_at <= NOW() OR redeemed_at IS NOT NULL)`,
      [linkId],
    );
    await client.query(
      `INSERT INTO practice_handoff_codes (code_hash, link_id, practice_host, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [codeHash, linkId, String(practiceHost).toLowerCase(), expiresAt.toISOString()],
    );
    await client.query('COMMIT');
    return { code, linkId, expiresAt };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function normalizeProfile(row) {
  const firstName = String(row.first_name || '').trim().slice(0, 100);
  const lastName = String(row.last_name || '').trim().slice(0, 100);
  const displayName = [firstName, lastName].filter(Boolean).join(' ').slice(0, 180) || 'Practice account';
  const preferredLanguage = String(row.preferred_language || '').split(/[-_]/)[0].toLowerCase();
  const language = ['en', 'fr', 'es', 'ht', 'ar'].includes(preferredLanguage) ? preferredLanguage : 'en';
  const country = /^[A-Z]{2}$/.test(String(row.country || '').toUpperCase()) ? String(row.country).toUpperCase() : 'US';
  return { linkId: row.link_id, displayName, language, country };
}

async function redeemHandoffCode(pool, { code, practiceHost }) {
  if (!CODE_PATTERN.test(String(code || ''))) return null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `WITH redeemed AS (
         UPDATE practice_handoff_codes c
            SET redeemed_at = NOW()
           FROM practice_account_links l
          WHERE c.code_hash = $1
            AND c.practice_host = $2
            AND c.link_id = l.id
            AND l.status = 'active'
            AND c.expires_at > NOW()
            AND c.redeemed_at IS NULL
          RETURNING c.link_id
       )
       SELECT redeemed.link_id, u.first_name, u.last_name,
              u.preferred_language, u.country
         FROM redeemed
         JOIN practice_account_links l ON l.id = redeemed.link_id AND l.status = 'active'
         JOIN users u ON u.id = l.user_id AND ${eligibleAccountPredicate('$3')}
       FOR SHARE OF u, l`,
      [sha256(code), String(practiceHost).toLowerCase(), INELIGIBLE_ROLES],
    );
    if (!rows[0]) {
      await client.query('ROLLBACK');
      return null;
    }
    await client.query(
      'UPDATE practice_account_links SET last_used_at = NOW() WHERE id = $1 AND status = \'active\'',
      [rows[0].link_id],
    );
    await client.query('COMMIT');
    return normalizeProfile(rows[0]);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  HANDOFF_TTL_MS,
  CLOCK_SKEW_MS,
  CODE_PATTERN,
  isPracticeHandoffRoleEligible,
  sha256,
  practiceHostFromUrl,
  practiceEntryUrl,
  createHandoffSignature,
  createWorldDeletionSignature,
  verifyHandoffSignature,
  verifyWorldDeletionSignature,
  issueHandoffCode,
  redeemHandoffCode,
  normalizeProfile,
};
