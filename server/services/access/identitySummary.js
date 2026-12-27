'use strict';

/**
 * Control-state slice 2 (D-1239/D-1240/D-1242): the minimal-visibility
 * Didit summary and the in-house email-age flag for the two-admin review
 * UI (the UI itself is slice 5; this is the server endpoint data shape).
 *
 * Didit summary: exposes ONLY verdict, name-match, document type, verified
 * date + freshness, warnings, and the duplicate flag. It NEVER includes
 * document numbers, national identifiers, addresses, document images, or
 * the full Didit payload. Fields that are not readable from our stored
 * data return 'not_available' rather than guessing or fetching live Didit
 * data at review time.
 *
 * What is actually stored (verified firsthand):
 *   - users: didit_status, didit_verified_at, didit_identity_hash
 *   - identity_verifications: verified_name, document_type, status,
 *     last_error (warnings joined, on declined rows only)
 *   - the Didit decision payload itself is NOT persisted (the ciphertext
 *     column holds only the session-create URL/token), so warnings are
 *     'not_available' unless a declined row stored last_error.
 *
 * Email-age flag (D-1231, in-house signals only, no new vendor): our own
 * first-seen date for the email, Didit breach/disposable signals (not
 * stored, so 'not_available'), and domain age from WHOIS for custom
 * domains only (free-provider domains return 'not_applicable'). It is
 * NEVER a block: the identity gate never consults it.
 */

const { userContactRead: contactRead } = require('../../security/userContactRead');
const net = require('node:net');
const { isDiditVerificationFresh } = require('../../utils/diditGate');

// Same normalization as the login digital-signature check
// (server/controllers/authController.js): trim, collapse whitespace,
// lowercase.
function normalizeName(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

const NOT_AVAILABLE = 'not_available';

/**
 * Minimal-visibility Didit summary for one user.
 * @param {object} client pool or transaction client with .query
 * @param {string} userId
 * @returns {Promise<object|null>} null when the user does not exist
 */
async function getDiditSummary(client, userId) {
  const { rows: userRows } = await client.query(
    `SELECT id, first_name, last_name, didit_status, didit_verified_at,
            didit_identity_hash
       FROM users WHERE id = $1`,
    [userId],
  );
  const user = userRows?.[0];
  if (!user) return null;

  const { rows: verificationRows } = await client.query(
    `SELECT verified_name, document_type, status, last_error
       FROM identity_verifications
      WHERE user_id = $1
      ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST, id DESC
      LIMIT 1`,
    [userId],
  );
  const verification = verificationRows?.[0] || null;

  let duplicate = false;
  if (user.didit_identity_hash) {
    const { rows: dupRows } = await client.query(
      'SELECT id FROM users WHERE didit_identity_hash = $1 AND id != $2 LIMIT 1',
      [user.didit_identity_hash, userId],
    );
    duplicate = Boolean(dupRows?.length);
  }

  const status = user.didit_status || 'pending';
  const verifiedAt = user.didit_verified_at || null;
  const fresh = verifiedAt ? isDiditVerificationFresh(verifiedAt) : null;

  // Name match only: the Didit full name itself is never returned.
  let nameMatchesAccount = NOT_AVAILABLE;
  if (verification?.verified_name) {
    const accountName = normalizeName(`${user.first_name || ''} ${user.last_name || ''}`);
    nameMatchesAccount = Boolean(accountName)
      && normalizeName(verification.verified_name) === accountName;
  }

  // Warnings are not persisted for approvals. A declined row stores the
  // decline reason in last_error; surface that, and nothing else, as the
  // single warning entry.
  let warnings = NOT_AVAILABLE;
  if (verification?.last_error) {
    warnings = [{ code: 'verification_declined', description: String(verification.last_error) }];
  }

  return {
    userId: user.id,
    status,
    verifiedAt,
    freshness: verifiedAt ? (fresh ? 'fresh' : 'stale') : 'not_applicable',
    nameMatchesAccount,
    documentType: verification?.document_type || NOT_AVAILABLE,
    warnings,
    duplicate,
  };
}

// ── Email-age flag ────────────────────────────────────────────────────────

/** Curated free-mail providers: WHOIS domain age is meaningless for them. */
const FREE_MAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com',
  'yahoo.com', 'yahoo.co.uk', 'yahoo.fr', 'yahoo.de', 'yahoo.es', 'yahoo.it',
  'yahoo.ca', 'yahoo.com.au', 'yahoo.co.jp',
  'hotmail.com', 'hotmail.co.uk', 'hotmail.fr',
  'outlook.com', 'outlook.co.uk', 'live.com', 'live.co.uk', 'msn.com',
  'icloud.com', 'me.com', 'mac.com',
  'aol.com', 'protonmail.com', 'proton.me', 'protonmail.ch',
  'mail.com', 'yandex.com', 'yandex.ru', 'zoho.com',
  'gmx.com', 'gmx.net', 'mail.ru', 'inbox.ru', 'list.ru', 'bk.ru',
  'qq.com', '163.com', '126.com', 'sina.com',
  'naver.com', 'daum.net', 'hanmail.net',
  'web.de', 'freenet.de', 't-online.de',
  'orange.fr', 'wanadoo.fr', 'free.fr', 'laposte.net',
  'seznam.cz', 'centrum.cz', 'interia.pl', 'wp.pl', 'onet.pl', 'o2.pl',
  'rediffmail.com', 'rambler.ru', 'tut.by',
]);

function domainOf(email) {
  const at = String(email || '').lastIndexOf('@');
  if (at < 0) return '';
  return String(email).slice(at + 1).trim().toLowerCase();
}

function isFreeMailDomain(domain) {
  return FREE_MAIL_DOMAINS.has(domain);
}

const WHOIS_TIMEOUT_MS = 5000;

/** One WHOIS query over raw TCP port 43 (stdlib only, no vendor). */
function whoisQuery(server, query) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: server, port: 43 });
    let data = '';
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('whois query timed out'));
    }, WHOIS_TIMEOUT_MS);
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => { data += chunk; });
    socket.on('error', (err) => { clearTimeout(timer); reject(err); });
    socket.on('end', () => { clearTimeout(timer); resolve(data); });
    socket.on('close', () => { clearTimeout(timer); resolve(data); });
    socket.write(`${query}\r\n`);
  });
}

/**
 * Creation date of a domain from WHOIS, following the IANA referral to the
 * TLD's WHOIS server. Returns a Date, or null when unreadable. Never
 * throws: callers treat null as 'not_available'.
 */
async function whoisCreationDate(domain) {
  try {
    const iana = await whoisQuery('whois.iana.org', domain);
    const referral = (iana.match(/^whois:\s*(\S+)/im) || [])[1];
    const text = referral && referral.toLowerCase() !== 'whois.iana.org'
      ? await whoisQuery(referral, domain)
      : iana;
    const match = text.match(/^\s*(?:Creation Date|Created On|created):\s*(.+)$/im);
    if (!match) return null;
    const date = new Date(match[1].trim());
    return Number.isNaN(date.getTime()) ? null : date;
  } catch {
    return null;
  }
}

/**
 * In-house email-age flag. Never a block: informational only, for the two
 * admins in review. whoisLookup is injectable for tests.
 */
async function getEmailAgeFlag(client, email, opts = {}) {
  const normalized = String(email || '').trim().toLowerCase();
  const domain = domainOf(normalized);
  const whoisLookup = opts.whoisLookup || whoisCreationDate;
  const lookup = contactRead.emailLookup(normalized, { legacyLower: true, param: contactRead.encrypted ? 2 : 1 });

  const { rows } = await client.query(
    `SELECT MIN(created_at) AS first_seen FROM (
        SELECT created_at FROM users WHERE ${lookup.where}
        UNION ALL
        SELECT created_at FROM platform_feature_invites WHERE LOWER(email) = $1
     ) AS seen`,
    contactRead.encrypted ? [normalized, ...lookup.params] : lookup.params,
  );
  const firstSeenAt = rows?.[0]?.first_seen || null;
  const firstSeenDaysAgo = firstSeenAt
    ? Math.max(0, Math.floor((Date.now() - new Date(firstSeenAt).getTime()) / 86_400_000))
    : null;

  let domainAgeDays = NOT_AVAILABLE;
  if (domain && isFreeMailDomain(domain)) {
    domainAgeDays = 'not_applicable';
  } else if (domain) {
    const created = await whoisLookup(domain);
    domainAgeDays = created
      ? Math.max(0, Math.floor((Date.now() - created.getTime()) / 86_400_000))
      : NOT_AVAILABLE;
  }

  return {
    email: normalized,
    domain: domain || NOT_AVAILABLE,
    firstSeenAt,
    firstSeenDaysAgo,
    // Didit breach/disposable email signals are not stored anywhere in
    // our system, so they are not_available rather than guessed.
    breach: NOT_AVAILABLE,
    disposable: NOT_AVAILABLE,
    domainAgeDays,
  };
}

module.exports = {
  getDiditSummary,
  getEmailAgeFlag,
  normalizeName,
  whoisCreationDate,
  isFreeMailDomain,
  NOT_AVAILABLE,
};
