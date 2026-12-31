'use strict';

const { businessHelperPartySql, businessMessageScopeSql } = require('./businessMemberScope');
const { mentionsRecipient } = require('./msgNotifyService');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// No anonymous identity can own a provider's settings. Use the same live
// scope as the guest inbox, with current assignment and membership expiry;
// a claimed inquiry cannot migrate preferences to the new account thread.
function guestViewerScopeSql(userParam) {
  return `g.claimed_user_id IS NULL AND (
    ${businessHelperPartySql({ alias: 'g', userParam, action: 'view' })}
    OR (g.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'g.business_id', helperExpr: 'g.helper_id', userParam, action: 'view' })})
  )`;
}

async function getGuestViewerPrefs(client, userId, sessionId, { lock = false } = {}) {
  const { rows } = await client.query(
    `SELECT p.target_language, p.translate_all, p.translate_mode,
      COALESCE(p.level, 'all') AS level, COALESCE(p.email_digest, FALSE) AS email_digest,
      EXISTS (SELECT 1 FROM conversation_mutes m WHERE m.user_id = $2 AND m.conversation_key = 'guest-' || g.id::text) AS muted,
      u.first_name
     FROM guest_profile_chat_inbound g
     JOIN users u ON u.id = $2 AND u.deleted_at IS NULL
     LEFT JOIN guest_inquiry_viewer_prefs p ON p.user_id = $2 AND p.session_id = g.id
     WHERE g.id = $1 AND ${guestViewerScopeSql('$2')}${lock ? ' FOR UPDATE OF g' : ''}`,
    [sessionId, userId]
  );
  return rows[0] || null;
}

function notificationAllowed(prefs, body) {
  if (!prefs || prefs.muted || prefs.level === 'none') return false;
  return prefs.level !== 'mentions' || mentionsRecipient(body, prefs.first_name);
}

function notificationPrefsRow(row) {
  return { level: row.level, email_digest: Boolean(row.email_digest), muted: Boolean(row.muted) };
}

async function updateGuestNotificationPrefs(client, userId, sessionId, { level, email_digest }) {
  await client.query(
    `INSERT INTO guest_inquiry_viewer_prefs (user_id, session_id, level, email_digest)
     VALUES ($1, $2, COALESCE($3::text, 'all'), COALESCE($4::boolean, FALSE))
     ON CONFLICT (user_id, session_id) DO UPDATE SET
       level = COALESCE($3, guest_inquiry_viewer_prefs.level),
       email_digest = COALESCE($4, guest_inquiry_viewer_prefs.email_digest),
       updated_at = NOW()`,
    [userId, sessionId, level ?? null, email_digest ?? null]
  );
  return getGuestViewerPrefs(client, userId, sessionId);
}

module.exports = { UUID_PATTERN, guestViewerScopeSql, getGuestViewerPrefs, notificationAllowed, notificationPrefsRow, updateGuestNotificationPrefs };
