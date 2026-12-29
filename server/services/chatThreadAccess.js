'use strict';

/**
 * Shared conversation / guest-session membership checks for chat artifacts
 * (quotes, POP, agreements). Telegram cloud-chat analogue: server-side ACL.
 */

const pool = require('../db');
const inboundEncryption=require('../security/guestInboundBodyEncryption');
const guestProfileVerify = require('./guestProfileChatVerification');
const memberScope = require('./businessMemberScope');
const { businessHelperPartySql, businessMessageScopeSql } = memberScope;

/**
 * D-2486: the one canonical conversation-access SQL fragment.
 *
 * Every Messages read/write surface (money context, search, composer,
 * trust, notify, display prefs, quotes) restricts conversation rows
 * (aliased `c`) through this fragment instead of hand-rolling
 * "customer OR helper OR any active business member". Membership alone
 * is not a read grant: the business legs go through businessMemberScope,
 * so both membership expiry columns and the effective message
 * permission scope (view_all, or view_assigned on an assigned thread;
 * reply also needs messages.reply) decide access, and the assigned
 * helper party on a business thread is held to the same scope. The
 * business owner is admitted to every thread of their active business.
 *
 * `action` is 'view' for reads and 'reply' for writes that post into
 * the thread. `includeSiteContact` adds the G-7 booking site-contact
 * leg (message access only; it grants no money or booking powers).
 * All interpolated values are code-controlled placeholders, never
 * user input.
 */
function conversationParticipantSql(userParam, { action = 'view', includeSiteContact = false } = {}) {
  if (!/^\$\d+$/.test(userParam) || !['view', 'reply'].includes(action)) {
    throw new TypeError('Invalid conversation participant SQL arguments');
  }
  return `(
    c.customer_id = ${userParam}
    OR ${businessHelperPartySql({ alias: 'c', userParam, action })}
    OR (c.business_id IS NOT NULL AND ${businessMessageScopeSql({ businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam, action })})
    ${includeSiteContact ? bookingSiteContactClause('c.id', userParam) : ''}
  )`;
}

async function assertConversationParticipant(userId, conversationId, { writable = false, client = pool, lock = false } = {}) {
  if (lock && client === pool) throw new Error('Conversation lock requires a transaction client');
  if (!userId || !conversationId) return null;
  const { rows } = await client.query(
    `SELECT c.id, c.customer_id, c.helper_id, c.business_id, c.job_id,
            c.status, c.archived_at
       FROM conversations c
      WHERE c.id = $1 AND ${conversationParticipantSql('$2', { action: writable ? 'reply' : 'view' })}${lock ? ' FOR UPDATE OF c' : ''}`,
    [conversationId, userId],
  );
  let conversation = rows[0] || null;
  if (!conversation) {
    // G-7: the site contact of a booking is admitted to that booking's
    // thread only (message access, no billing, no booking mutation).
    // The row returned still names the booker/helper as the parties, so
    // the role checks layered on top of thread membership
    // (isProviderOnConversation / isCustomerOnConversation /
    // assertMembershipForCustomerPay) all stay false for the contact:
    // admission here never grants agreement, payment, or booking powers.
    const { rows: linked } = await client.query(
      `SELECT c.id, c.customer_id, c.helper_id, c.business_id, c.job_id,
              c.status, c.archived_at
         FROM conversations c
        WHERE c.id = $1
          AND EXISTS (
            SELECT 1 FROM booking_requests br
             WHERE br.conversation_id = c.id
               AND br.site_contact_user_id = $2
          )${lock ? ' FOR UPDATE OF c' : ''}`,
      [conversationId, userId],
    );
    conversation = linked[0] || null;
  }
  // Dec 1 audit batch (A8): a blocked conversation refuses writes exactly
  // like an archived one. Every write path that passes writable: true
  // (send, pay, quotes, agreements, bookings, proof of payment) is
  // covered by this one check; refund passes the flag too (it did not).
  if (writable && conversation && (conversation.status === 'archived' || conversation.archived_at)) {
    const error = new Error('Conversation is archived');
    error.status = 409;
    error.statusCode = 409;
    error.code = 'conversation_archived';
    throw error;
  }
  if (writable && conversation && conversation.status === 'blocked') {
    const error = new Error('Conversation is blocked');
    error.status = 409;
    error.statusCode = 409;
    error.code = 'conversation_blocked';
    throw error;
  }
  return conversation;
}

/**
 * G-7: SQL fragment admitting a booking's site contact to its thread, for
 * the inline participant checks in messageController (which do not go
 * through assertConversationParticipant). `conversationRef` is the SQL
 * expression for the conversation id (e.g. `c.id` or `$1`) and `userParam`
 * the placeholder for the user id (e.g. `$2`).
 */
function bookingSiteContactClause(conversationRef, userParam) {
  return `OR EXISTS (
    SELECT 1 FROM booking_requests br
     WHERE br.conversation_id = ${conversationRef}
       AND br.site_contact_user_id = ${userParam}
  )`;
}

async function assertGuestInquiryAccess(userId, guestSessionId, action = 'view', { client = pool, lock = false } = {}) {
  if (!userId || !guestSessionId) return null;
  if (lock && client === pool) throw new Error('Guest inquiry lock requires a transaction client');
  // D-2183: live helper-party/business message permission scope. The
  // optional transaction path pins the exact same checks to the locked
  // current parent and resolves permissions without the ordinary cache.
  const lookup = client.query(
    (inboundEncryption.READ_GUEST_INBOUND_BODY ? 'SELECT g.id,g.helper_id,g.business_id,g.guest_name,g.guest_email,g.guest_id,g.claimed_user_id,g.guest_verified_at,g.verification_status,g.session_status FROM guest_profile_chat_inbound g WHERE g.id = $1' : 'SELECT g.* FROM guest_profile_chat_inbound g WHERE g.id = $1') + (lock ? ' FOR UPDATE' : ''),
    [guestSessionId],
  );
  const { rows } = client === pool ? await lookup.catch(() => ({ rows: [] })) : await lookup;
  const row = rows[0] || null;
  if (!row) return null;
  const options = client === pool ? undefined : { client, fresh: true };
  const helperAllowed = options
    ? await memberScope.helperPartyAllowed(userId, row, action, options)
    : await memberScope.helperPartyAllowed(userId, row, action);
  if (helperAllowed) return row;
  if (row.business_id != null && await memberScope.canAccessBusinessThread(userId, row.business_id, {
    assignedHelperId: row.helper_id, action, ...(options || {}),
  })) return row;
  return null;
}

async function assertBusinessAccess(userId, businessId) {
  if (!userId || !businessId) return null;
  const { rows } = await pool
    .query(
      `SELECT b.id, b.user_id, b.business_name,b.currency_code
         FROM businesses b
        WHERE b.id = $1 AND b.is_active = TRUE
          AND (
            b.user_id = $2
            OR EXISTS (
              SELECT 1 FROM business_members bm
               WHERE bm.business_id = b.id AND bm.member_id = $2 AND bm.status = 'active'
              AND (bm.access_valid_until IS NULL OR bm.access_valid_until > NOW())
              AND (bm.expires_at IS NULL OR bm.expires_at > NOW())
            )
          )`,
      [businessId, userId],
    )
    .catch(() => ({ rows: [] }));
  return rows[0] || null;
}

async function resolveGuestFromRequest(req) {
  if (req.guestSession) return req.guestSession;
  const extracted = guestProfileVerify.extractGuestAuth(req);
  if (extracted.token && extracted.sessionId) {
    return guestProfileVerify.loadVerifiedGuestSession(extracted.token, extracted.sessionId);
  }
  return null;
}

function isProviderOnConversation(userId, conv) {
  if (!userId || !conv) return false;
  if (String(conv.helper_id) === String(userId)) return true;
  return false;
}

function isCustomerOnConversation(userId, conv) {
  if (!userId || !conv) return false;
  return String(conv.customer_id) === String(userId);
}

/** Min reason length for admin break-glass. */
const BREAK_GLASS_REASON_MIN = 10;

function normalizeBreakGlassReason(raw) {
  const reason = String(raw || '').trim();
  if (reason.length < BREAK_GLASS_REASON_MIN) {
    return {
      ok: false,
      error: `Break-glass reason must be at least ${BREAK_GLASS_REASON_MIN} characters`,
    };
  }
  if (reason.length > 2000) {
    return { ok: false, error: 'Break-glass reason is too long' };
  }
  return { ok: true, reason };
}

module.exports = {
  conversationParticipantSql,
  assertConversationParticipant,
  bookingSiteContactClause,
  assertGuestInquiryAccess,
  assertBusinessAccess,
  resolveGuestFromRequest,
  isProviderOnConversation,
  isCustomerOnConversation,
  BREAK_GLASS_REASON_MIN,
  normalizeBreakGlassReason,
};
