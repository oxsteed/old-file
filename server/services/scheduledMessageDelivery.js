'use strict';

// Slice C (msg 26): delivery of scheduled messages. Claimed with
// FOR UPDATE SKIP LOCKED inside one transaction per sweep, so several
// replicas (or the worker and a thread-load due-check) can never deliver
// the same row twice. The message insert is keyed by the row's
// client_message_id with ON CONFLICT DO NOTHING, so even a crash between
// claim and insert cannot double-send on the next pass.
//
// Validation mirrors sendMessage (participant, archived/blocked, deleted
// recipient) and the off-platform contact masking runs at delivery time,
// so a scheduled message cannot bypass the checks a live send would hit.
// A row that fails validation is marked failed with a reason instead of
// retrying forever.

const logger = require('../utils/logger');
const { withTransaction } = require('../utils/transaction');
const { sanitizeMessageMetadata } = require('../utils/messageMetadata');
const contactMasking = require('../services/contactMaskingService');
const socketService = require('../services/socketService');
const { enqueueMessageNotifications } = require('../services/messageNotificationService');

const MAX_DELIVER_PER_RUN = 50;

async function markFailed(client, id, reason) {
  await client.query(
    `UPDATE scheduled_messages
        SET status = 'failed', failure_reason = $2, updated_at = NOW()
      WHERE id = $1`,
    [id, String(reason).slice(0, 500)],
  );
}

async function deliverOne(client, row) {
  const convResult = await client.query(
    `SELECT c.customer_id, c.helper_id, c.business_id, c.status, c.archived_at,
            b.business_name
       FROM conversations c
       LEFT JOIN businesses b ON b.id = c.business_id AND b.is_active = TRUE
      WHERE c.id = $1 AND (
        c.customer_id = $2
        OR c.helper_id = $2
        OR (c.business_id IS NOT NULL AND EXISTS(
          SELECT 1 FROM business_members bm
          WHERE bm.business_id = c.business_id AND bm.member_id = $2 AND bm.status = 'active'
        ))
      )`,
    [row.conversation_id, row.sender_id],
  );
  if (convResult.rows.length === 0) {
    await markFailed(client, row.id, 'sender_no_longer_participant');
    return { failed: true, reason: 'sender_no_longer_participant' };
  }
  const conv = convResult.rows[0];
  if (conv.status === 'archived' || conv.archived_at) {
    await markFailed(client, row.id, 'conversation_archived');
    return { failed: true, reason: 'conversation_archived' };
  }
  if (conv.status === 'blocked') {
    await markFailed(client, row.id, 'conversation_blocked');
    return { failed: true, reason: 'conversation_blocked' };
  }

  const counterpartId = String(row.sender_id) === String(conv.customer_id)
    ? conv.helper_id
    : conv.customer_id;
  if (counterpartId) {
    const recipientResult = await client.query(
      'SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NOT NULL',
      [counterpartId],
    );
    if (recipientResult.rows.length > 0) {
      await markFailed(client, row.id, 'recipient_inactive');
      return { failed: true, reason: 'recipient_inactive' };
    }
  }

  // Contact details are hidden until a hire, exactly as on a live send.
  let content = row.content;
  const masking = await contactMasking.evaluate(client, conv);
  if (masking.mask && contactMasking.hasContactDetails(content)) {
    content = contactMasking.maskContactDetails(content);
  }

  const metadata = sanitizeMessageMetadata(row.metadata);
  const attachments = Array.isArray(row.attachments) ? row.attachments : [];
  const messageType = attachments.length > 0 && !content ? 'attachment' : 'text';

  const inserted = await client.query(
    `INSERT INTO messages (conversation_id, sender_id, content, message_type, attachments, metadata, client_message_id)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)
     ON CONFLICT (conversation_id, client_message_id)
     WHERE client_message_id IS NOT NULL DO NOTHING
     RETURNING *`,
    [row.conversation_id, row.sender_id, content, messageType,
      JSON.stringify(attachments), JSON.stringify(metadata), row.client_message_id],
  );

  let message = inserted.rows[0] || null;
  if (!message) {
    // A previous pass inserted the message but crashed before marking the
    // row sent: adopt the existing row instead of sending a duplicate.
    const replay = await client.query(
      `SELECT * FROM messages WHERE conversation_id = $1 AND client_message_id = $2`,
      [row.conversation_id, row.client_message_id],
    );
    message = replay.rows[0] || null;
    if (!message) throw new Error('Failed to create scheduled message');
  }

  await client.query(
    'UPDATE conversations SET last_message_at = NOW(), updated_at = NOW() WHERE id = $1',
    [row.conversation_id],
  );
  await client.query(
    `UPDATE scheduled_messages
        SET status = 'sent', sent_message_id = $2, updated_at = NOW()
      WHERE id = $1`,
    [row.id, message.id],
  );

  const senderName = (conv.business_id && conv.business_name)
    ? conv.business_name
    : `${row.sender_first_name || ''} ${row.sender_last_name || ''}`.trim();
  return {
    failed: false,
    message: { ...message, sender_name: senderName },
    conv,
    senderName,
  };
}

async function deliverDueScheduledMessages(db, { conversationId = null, limit = MAX_DELIVER_PER_RUN } = {}) {
  const boundedLimit = Math.min(Math.max(parseInt(limit, 10) || MAX_DELIVER_PER_RUN, 1), 200);
  const delivered = await withTransaction(db, async (client) => {
    const params = [boundedLimit];
    let where = `status = 'pending' AND scheduled_for <= NOW()`;
    if (conversationId) {
      params.push(conversationId);
      where += ` AND conversation_id = $${params.length}`;
    }
    const claimed = await client.query(
      `SELECT sm.*, u.first_name AS sender_first_name, u.last_name AS sender_last_name
         FROM scheduled_messages sm
         LEFT JOIN users u ON u.id = sm.sender_id
        WHERE ${where}
        ORDER BY sm.scheduled_for ASC
        LIMIT $1
        FOR UPDATE OF sm SKIP LOCKED`,
      params,
    );
    const out = [];
    let failed = 0;
    for (const row of claimed.rows) {
      try {
        const result = await deliverOne(client, row);
        if (result.failed) failed += 1;
        else out.push(result);
      } catch (err) {
        // Transient failure (e.g. insert error): leave the row pending so
        // the next sweep retries it instead of failing it permanently.
        logger.warn('Scheduled message delivery attempt failed, will retry', {
          scheduledMessageId: row.id,
          error: err.message,
        });
        failed += 1;
      }
    }
    return { delivered: out, failed };
  }, 'deliver_scheduled_messages');

  // Broadcasts and notifications happen after commit, mirroring sendMessage.
  for (const item of delivered.delivered) {
    const { message, conv, senderName } = item;
    const fullMessage = { ...message, sender_name: senderName };
    try {
      socketService.broadcastToConversation(message.conversation_id, 'message:new', {
        conversationId: message.conversation_id,
        message: fullMessage,
      });
      const recipients = new Set();
      if (conv.customer_id && String(conv.customer_id) !== String(message.sender_id)) {
        recipients.add(conv.customer_id);
      }
      if (conv.helper_id && String(conv.helper_id) !== String(message.sender_id)) {
        recipients.add(conv.helper_id);
      }
      for (const recipientId of recipients) {
        socketService.broadcastToUser(recipientId, 'message:new', {
          conversationId: message.conversation_id,
          message: fullMessage,
        });
      }
      await enqueueMessageNotifications({
        dbClient: db,
        messageId: message.id,
        conversationId: message.conversation_id,
        recipientIds: recipients,
        senderId: message.sender_id,
        senderName,
        body: message.content,
        actionUrl: `/messages/${message.conversation_id}`,
      });
    } catch (err) {
      logger.warn('Scheduled message post-delivery fan-out failed', {
        messageId: message.id,
        error: err.message,
      });
    }
  }

  return { delivered: delivered.delivered.length, failed: delivered.failed };
}

module.exports = { deliverDueScheduledMessages, MAX_DELIVER_PER_RUN };
