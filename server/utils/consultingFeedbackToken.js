'use strict';

// Feedback tokens for consulting sessions (Group 10 item 544 / G10-26).
//
// A token is the one-click feedback link emailed after a session:
// /consulting/feedback/:sessionId/:token. Migration 387 stored the token
// on the scheduled row only, so admin-created sessions (which never get a
// scheduled row) could never receive one; the Dec 6 Slice C migration
// mirrors the token columns onto consulting_sessions, and this module is
// the single place that mints, resolves, and consumes tokens on either
// home.
//
// Mint semantics: a token's plaintext exists only at mint time (only the
// hash is stored), so every send mints a fresh token and the most recent
// emailed link is the live one. That is safe because every send is
// recorded (consulting_session_followups / consulting_feedback_requests),
// so a session is emailed once per channel: the cron skips sessions with
// a post-session follow-up on record, and a re-mint only happens when a
// previous send never landed. Minting never happens without emailing.
//
// `client` is any object with a .query method: the pool or a transaction
// client, so a mint can ride inside the caller's transaction.

const crypto = require('crypto');

const TOKEN_TTL_DAYS = 30;

function feedbackUrlFor(sessionId, token) {
  const appBase = process.env.APP_URL || process.env.CLIENT_URL || 'https://oxsteed.com';
  return `${appBase}/consulting/feedback/${sessionId}/${token}`;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

// Mint a fresh token for a session and store its hash on the scheduled
// row when one exists, otherwise on the consulting_sessions row itself.
// Returns { token, url, scheduledId } or null when the session is unknown.
async function mintFeedbackToken(client, sessionId) {
  const { rows } = await client.query(
    `SELECT css.id AS scheduled_id
       FROM consulting_sessions cs
       LEFT JOIN consulting_sessions_scheduled css ON css.session_id = cs.id
      WHERE cs.id = $1`,
    [sessionId],
  );
  if (rows.length === 0) return null;

  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const scheduledId = rows[0].scheduled_id || null;

  if (scheduledId) {
    await client.query(
      `UPDATE consulting_sessions_scheduled
          SET feedback_token_hash = $1,
              feedback_token_expires_at = $2,
              feedback_token_used_at = NULL,
              updated_at = NOW()
        WHERE id = $3`,
      [tokenHash, expiresAt, scheduledId],
    );
  } else {
    await client.query(
      `UPDATE consulting_sessions
          SET feedback_token_hash = $1,
              feedback_token_expires_at = $2,
              feedback_token_used_at = NULL,
              updated_at = NOW()
        WHERE id = $3`,
      [tokenHash, expiresAt, sessionId],
    );
  }
  return { token, url: feedbackUrlFor(sessionId, token), scheduledId };
}

// Resolve a presented token to its session, under a row lock so the token
// is consumed atomically (see markFeedbackTokenUsed). Scheduled rows are
// checked first; admin-created sessions resolve on consulting_sessions.
// Returns { scheduledId, sessionId } or null.
async function resolveFeedbackToken(client, sessionId, tokenHash) {
  const { rows: scheduled } = await client.query(
    `SELECT css.id AS scheduled_id
       FROM consulting_sessions_scheduled css
      WHERE css.session_id = $1
        AND css.feedback_token_hash = $2
        AND css.feedback_token_expires_at > NOW()
        AND css.feedback_token_used_at IS NULL
      FOR UPDATE OF css`,
    [sessionId, tokenHash],
  );
  if (scheduled.length > 0) {
    return { scheduledId: scheduled[0].scheduled_id, sessionId };
  }
  const { rows: direct } = await client.query(
    `SELECT cs.id AS session_id
       FROM consulting_sessions cs
      WHERE cs.id = $1
        AND cs.feedback_token_hash = $2
        AND cs.feedback_token_expires_at > NOW()
        AND cs.feedback_token_used_at IS NULL
      FOR UPDATE OF cs`,
    [sessionId, tokenHash],
  );
  if (direct.length > 0) {
    return { scheduledId: null, sessionId };
  }
  return null;
}

// Mark a resolved token consumed on the table that holds it.
async function markFeedbackTokenUsed(client, resolved) {
  if (resolved.scheduledId) {
    await client.query(
      `UPDATE consulting_sessions_scheduled
          SET feedback_token_used_at = NOW(), updated_at = NOW()
        WHERE id = $1`,
      [resolved.scheduledId],
    );
  } else {
    await client.query(
      `UPDATE consulting_sessions
          SET feedback_token_used_at = NOW(), updated_at = NOW()
        WHERE id = $1`,
      [resolved.sessionId],
    );
  }
}

// Record that a follow-up of the given type was sent, keyed to the
// scheduled row when one exists and to the session otherwise (the
// migration's one-key CHECK enforces exactly one key).
async function recordFollowup(client, { scheduledId, sessionId, followupType }) {
  if (scheduledId) {
    await client.query(
      `INSERT INTO consulting_session_followups (session_scheduled_id, followup_type, sent_at)
       VALUES ($1, $2, NOW())`,
      [scheduledId, followupType],
    );
  } else {
    await client.query(
      `INSERT INTO consulting_session_followups (session_id, followup_type, sent_at)
       VALUES ($1, $2, NOW())`,
      [sessionId, followupType],
    );
  }
}

module.exports = {
  TOKEN_TTL_DAYS,
  feedbackUrlFor,
  hashToken,
  mintFeedbackToken,
  resolveFeedbackToken,
  markFeedbackTokenUsed,
  recordFollowup,
};
