'use strict';

const primaryMessageEncryption = require('../security/primaryMessageContentEncryption');
const { AppError } = require('../utils/apiError');
const { sanitizeMessage, detectOffPlatformContact } = require('../utils/messageSanitizer');
const contactMasking = require('./contactMaskingService');

// A user block is directional and global; timed records explain that exact
// pair in a thread. Never use one expired record to lift a different block.
// Keep the metadata read separate so legacy rows and lookup failures fail closed.
async function matchingUserBlocks(db, conversationId, userId) {
  const result = await db.query(
    `SELECT ub.id, ub.blocker_id, ub.blocked_id, ub.created_at::text AS block_version
     FROM user_blocks ub
     JOIN conversations AS c ON c.id = $1
       AND ((ub.blocker_id = $2 AND ub.blocked_id IN (c.customer_id, c.helper_id))
         OR (ub.blocked_id = $2 AND ub.blocker_id IN (c.customer_id, c.helper_id))
         OR (ub.blocker_id = $2 AND ub.blocked_id IN (
               SELECT member_id FROM business_members
               WHERE business_id = c.business_id AND status = 'active'
             ))
         OR (ub.blocked_id = $2 AND ub.blocker_id IN (
               SELECT member_id FROM business_members
               WHERE business_id = c.business_id AND status = 'active'
             )))
     ORDER BY (ub.blocker_id = $2) DESC, ub.id`,
    [conversationId, userId]
  );
  return result.rows;
}

function timedBlockExpired(record) {
  if (record.duration === 'job_end') {
    return ['completed', 'cancelled', 'closed'].includes(record.job_status);
  }
  return ['days_7', 'days_30'].includes(record.duration) && Boolean(record.expired_by_clock);
}

async function inspectBlock(db, conversationId, block) {
  if (!block.id || !block.blocker_id || !block.blocked_id || !block.block_version) {
    return { expired: false, record: null };
  }
  try {
    const { rows } = await db.query(
      `SELECT mb.id, mb.conversation_id, mb.reason, mb.duration, mb.expires_at,
              mb.created_at, j.status AS job_status,
              mb.created_at >= $3::timestamptz AS current_generation,
              COALESCE(mb.expires_at <= NOW(), FALSE) AS expired_by_clock
       FROM msg_conversation_blocks mb
       LEFT JOIN conversations c ON c.id = mb.conversation_id
       LEFT JOIN jobs j ON j.id = c.job_id
       WHERE mb.blocker_id = $1 AND mb.blocked_id = $2 AND mb.ended_at IS NULL
       ORDER BY mb.created_at DESC, mb.id DESC`,
      [block.blocker_id, block.blocked_id, block.block_version]
    );
    // The most recent record per thread controls that thread. An active
    // record in another thread still prevents deleting the global pair.
    const latestByThread = new Map();
    for (const row of rows) {
      const key = String(row.conversation_id);
      if (!latestByThread.has(key)) latestByThread.set(key, row);
    }
    const here = latestByThread.get(String(conversationId));
    const latest = [...latestByThread.values()];
    // Legacy/global permanent block, or a later explicit re-block with no
    // corresponding timed metadata: don't infer expiry from old records.
    if (!here || !latest.some(row => row.current_generation)) {
      return { expired: false, record: null };
    }
    if (latest.some(row => !timedBlockExpired(row))) {
      return { expired: false, record: timedBlockExpired(here) ? null : here };
    }
    return { expired: true, records: rows.map(row => row.id) };
  } catch {
    return { expired: false, record: null };
  }
}

async function clearExpiredBlock(db, block, records) {
  try {
    // The exact row/version is the fence against any later explicit block.
    // Refuse cleanup if an unobserved open record appeared in the meantime.
    const removed = await db.query(
      `DELETE FROM user_blocks ub
       WHERE ub.id = $1 AND ub.blocker_id = $2 AND ub.blocked_id = $3
         AND ub.created_at = $4::timestamptz
         AND NOT EXISTS (
           SELECT 1 FROM msg_conversation_blocks mb
           WHERE mb.blocker_id = ub.blocker_id AND mb.blocked_id = ub.blocked_id
             AND mb.ended_at IS NULL AND NOT (mb.id = ANY($5::uuid[]))
         )
       RETURNING ub.id`,
      [block.id, block.blocker_id, block.blocked_id, block.block_version, records]
    );
    if (!removed.rows.length) return false;
    // Only the inspected records of the deleted pair are ended; a later
    // explicit block never inherits this cleanup.
    await db.query(
      `UPDATE msg_conversation_blocks SET ended_at = NOW()
       WHERE id = ANY($1::uuid[]) AND blocker_id = $2 AND blocked_id = $3 AND ended_at IS NULL`,
      [records, block.blocker_id, block.blocked_id]
    );
    return true;
  } catch {
    return false;
  }
}

async function getActiveConversationBlock(db, conversationId, userId, { expire = false } = {}) {
  const blocks = await matchingUserBlocks(db, conversationId, userId);
  for (const block of blocks) {
    const state = await inspectBlock(db, conversationId, block);
    if (state.expired && (!expire || await clearExpiredBlock(db, block, state.records))) continue;
    const record = state.record;
    return {
      blocked: true,
      blockedByMe: String(block.blocker_id) === String(userId),
      reason: record?.reason || null,
      duration: record?.duration || 'permanent',
      expiresAt: record?.expires_at || null,
    };
  }
  return null;
}

async function hasConversationBlock(db, conversationId, userId) {
  return Boolean(await getActiveConversationBlock(db, conversationId, userId, { expire: true }));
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

module.exports = { hasConversationBlock, getActiveConversationBlock, prepareConversationSend, insertConversationMessage };
