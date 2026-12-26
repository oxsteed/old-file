'use strict';

// One session-issuance truth (D-2760, 2026-12-22).
//
// Every path that mints a login session (password, 2FA, passkey, internal
// access, registration, helper registration, mode/profile switch) inserts
// its session row through here, so the expiry window, remember-me flag,
// absolute deadline, last-activity stamp and cookie Max-Age can never
// drift apart per caller. Before this, passkey and internal-access admin
// sessions were minted for 7/30 days, mode switches silently dropped
// remember-me and reset the absolute family deadline, and the refresh
// cookie outlived (or underlived) the row it pointed at.
//
// Windows: admin/super_admin 12h absolute (remember-me never extends an
// admin session, D-1013); remember-me 30 days; otherwise 7 days. A caller
// rotating or re-minting an existing family (mode switch) passes the
// family's rememberMe and absoluteExpiresAt so neither is reset.

const crypto = require('crypto');
const { isAdminRole, adminRefreshWindowMs } = require('./adminSessionPolicy');
const { setSessionCookies } = require('./authCookies');

const DAY_MS = 24 * 60 * 60 * 1000;

function sessionWindowMs(user, { rememberMe = false } = {}) {
  if (isAdminRole(user?.role)) return adminRefreshWindowMs();
  return (rememberMe ? 30 : 7) * DAY_MS;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/**
 * Insert the session row for a freshly generated token pair.
 * `db` is a pool or a transaction client. Returns { expiresAt, windowMs,
 * rememberMe } where expiresAt is the row expiry the cookie must match.
 */
async function insertSession(db, {
  user,
  tokens,
  rememberMe = false,
  absoluteExpiresAt = null,
  parentSessionId = null,
} = {}) {
  const admin = isAdminRole(user?.role);
  const effectiveRememberMe = !admin && rememberMe === true;
  const windowMs = sessionWindowMs(user, { rememberMe: effectiveRememberMe });
  const now = Date.now();
  const absolute = absoluteExpiresAt
    ? new Date(absoluteExpiresAt)
    : (admin ? new Date(now + windowMs) : null);
  const absoluteValid = absolute && !Number.isNaN(absolute.getTime()) ? absolute : null;
  const expiresAt = new Date(Math.min(now + windowMs, absoluteValid ? absoluteValid.getTime() : Infinity));

  const { rows } = await db.query(
    `INSERT INTO sessions (user_id, refresh_token, access_token_hash, expires_at,
                           absolute_expires_at, remember_me, csrf_sid,
                           parent_session_id, regenerated_from_session_id,
                           last_activity_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8, NOW())
     RETURNING expires_at`,
    [
      user.id,
      hashToken(tokens.refreshToken),
      hashToken(tokens.accessToken),
      expiresAt.toISOString(),
      absoluteValid ? absoluteValid.toISOString() : null,
      effectiveRememberMe,
      tokens.sid || null,
      parentSessionId,
    ],
  );
  const rowExpiry = rows?.[0]?.expires_at ? new Date(rows[0].expires_at) : expiresAt;
  return { expiresAt: rowExpiry, windowMs, rememberMe: effectiveRememberMe };
}

/** Set both session cookies with a Max-Age that matches the session row. */
function setIssuedSessionCookies(res, tokens, issued) {
  const maxAgeMs = issued?.expiresAt
    ? Math.max(0, new Date(issued.expiresAt).getTime() - Date.now())
    : null;
  setSessionCookies(res, tokens, { rememberMe: issued?.rememberMe === true, maxAgeMs });
}

module.exports = { insertSession, setIssuedSessionCookies, sessionWindowMs, hashToken };
