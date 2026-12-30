'use strict';

const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');
const { AppError } = require('../utils/apiError');
const { sanitizeMessage, detectOffPlatformContact } = require('../utils/messageSanitizer');
const contactMasking = require('./contactMaskingService');

/**
 * True when a user_blocks row exists between userId and any participant of
 * the conversation: the customer, the helper, or an active business rep.
 * Used to keep blocked users from sending, editing, deleting, or reacting
 * in a shared thread.
 *
 * Slice F (D-1505): a block recorded in msg_conversation_blocks with a
 * duration can expire. When a user_blocks row exists, the matching record
 * is checked: day-based blocks lift at expires_at, job_end blocks lift
 * when the linked job reaches completed/cancelled/closed, and an ended
 * record lifts immediately. The stale user_blocks row is cleaned up
 * best-effort. No extra query runs on the common no-block path, so existing
 * mocked call sequences are unaffected. Legacy blocks with no record stay
 * permanent, and any lookup failure fails closed (still blocked).
 */
async function hasConversationBlock(db, conversationId, userId) {
  const result = await db.query(
    `SELECT 1
     FROM conversations c
     WHERE c.id = $1
       AND EXISTS (
         SELECT 1 FROM user_blocks ub
         WHERE (ub.blocker_id = $2 AND ub.blocked_id IN (c.customer_id, c.helper_id))
            OR (ub.blocked_id = $2 AND ub.blocker_id IN (c.customer_id, c.helper_id))
            OR (ub.blocker_id = $2 AND ub.blocked_id IN (
                  SELECT member_id FROM business_members
                  WHERE business_id = c.business_id AND status = 'active'
                ))
            OR (ub.blocked_id = $2 AND ub.blocker_id IN (
                  SELECT member_id FROM business_members
                  WHERE business_id = c.business_id AND status = 'active'
                ))
       )
     LIMIT 1`,
    [conversationId, userId]
  );
  if (result.rows.length === 0) return false;
  if (await isBlockExpired(db, conversationId, userId)) return false;
  return true;
}

// Slice F (D-1505): true when the recorded block for this conversation has
// run out (expiry passed, job ended, or manually ended). Also removes the
// stale user_blocks row best-effort so the block does not linger.
async function isBlockExpired(db, conversationId, userId) {
  let record = null;
  try {
    const result = await db.query(
      `SELECT mb.duration, mb.expires_at, mb.ended_at, mb.blocker_id, mb.blocked_id,
              j.status AS job_status
       FROM msg_conversation_blocks mb
       LEFT JOIN conversations c ON c.id = mb.conversation_id
       LEFT JOIN jobs j ON j.id = c.job_id
       WHERE mb.conversation_id = $1 AND mb.ended_at IS NULL
         AND ((mb.blocker_id = $2 AND mb.blocked_id IN (c.customer_id, c.helper_id))
           OR (mb.blocked_id = $2 AND mb.blocker_id IN (c.customer_id, c.helper_id)))
       ORDER BY mb.created_at DESC LIMIT 1`,
      [conversationId, userId]
    );
    record = result?.rows?.[0] || null;
  } catch {
    return false;
  }
  if (!record) return false;
  if (record.duration === 'permanent') return false;
  let expired = false;
  if (record.duration === 'job_end') {
    expired = ['completed', 'cancelled', 'closed'].includes(record.job_status);
  } else if (record.expires_at) {
    expired = new Date(record.expires_at) <= new Date();
  }
  if (!expired) return false;
  try {
    await db.query(
      'DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2',
      [record.blocker_id, record.blocked_id]
    );
    await db.query(
      `UPDATE msg_conversation_blocks SET ended_at = NOW()
       WHERE conversation_id = $1 AND blocker_id = $2 AND blocked_id = $3 AND ended_at IS NULL`,
      [conversationId, record.blocker_id, record.blocked_id]
    );
  } catch { /* cleanup is best-effort; the block is already treated as expired */ }
  return true;
}

// Both entry points must already have authorized the exact thread and sender.
async function prepareConversationSend(client, { conv, conversationId, userId, rawContent }) {
  // Sanitize message to prevent XSS (also masks phone numbers in storage)
  let content = sanitizeMessage(rawContent);

  // Off-platform contact deterrence: warn + mask, never block.
  const contactFlags = detectOffPlatformContact(rawContent);
  const warnings = (contactFlags.phone || contactFlags.email || contactFlags.url)
    ? ['off_platform_contact']
    : [];

  if (conv.status === 'archived' || conv.archived_at) {
    throw new AppError('Conversation is archived', 409, 'conversation_archived');
  }
  // Dec 1 audit batch (A8): a blocked conversation refuses new
  // messages exactly like an archived one.
  if (conv.status === 'blocked') {
    throw new AppError('Conversation is blocked', 409, 'conversation_blocked');
  }

  // Contact details are hidden until a hire; gentle reminder after.
  const masking = await contactMasking.evaluate(client, conv);
  if (masking.mask && (warnings.length || contactMasking.hasContactDetails(rawContent))) {
    content = contactMasking.maskContactDetails(content);
    warnings.splice(0, warnings.length, 'contact_masked_before_hire');
  } else if (masking.remind && warnings.length) {
    warnings.splice(0, warnings.length, 'off_platform_reminder');
  }

  // Blocked users (either direction, including business reps) cannot
  // send into the shared thread.
  if (await hasConversationBlock(client, conversationId, userId)) {
    throw new AppError('Access denied', 403, 'blocked_by_user');
  }

  // The counterpart's account must not be soft-deleted. Suspension,
  // restriction and ban are reversible and messages persist in the
  // thread, so they do not make the recipient unreachable (Dec 1 audit
  // batch C4, D-1156: the old comment claimed "exist and be active",
  // which the query never tested).
  const counterpartId = String(userId) === String(conv.customer_id)
    ? conv.helper_id
    : conv.customer_id;
  if (counterpartId) {
    const recipientResult = await client.query(
      'SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NOT NULL',
      [counterpartId]
    );
    if (recipientResult.rows.length > 0) {
      throw new AppError('Recipient is no longer active', 410, 'recipient_inactive');
    }
  }
  return { content, warnings };
}

// One canonical primary write, including the existing encrypted-storage
// gates and idempotency conflict behavior, for either entry point.
function insertConversationMessage(client, {
  conversationId, userId, content, attachments, clientMessageId, metadata = {}, replyToMessageId = null,
}) {
  return primaryMessageEncryption.insertMessage(client, 'messageFull', true, [
    conversationId, userId, content, attachments.length > 0 && !content ? 'attachment' : 'text',
    JSON.stringify(attachments), JSON.stringify(metadata), clientMessageId, replyToMessageId,
  ]);
}

module.exports = { hasConversationBlock, prepareConversationSend, insertConversationMessage };
