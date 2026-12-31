const pool = require('../db');
const { query } = pool;
const { sendError, sendValidationError } = require('../utils/apiError');
const { broadcastToConversation } = require('../services/socketService');
const logger = require('../utils/logger');
const supportEmployerService = require('../services/supportEmployerService');
const { withTransaction } = require('../utils/transaction');
const { sendNotification } = require('../services/notificationService');
const { safeSupportMessage, isFreshSupportBearer } = require('../services/supportAttachmentRead');
const { uploadFile, getSignedDownloadUrl, deleteFile } = require('../utils/storage');

async function loadAuthorizedConversation(req, conversationId, { requireAction = false } = {}) {
  const { businessId } = req.params;
  if (!businessId || !req.user?.id) return null;
  const result = await query(
    'SELECT id, business_id, customer_id, agent_id, status FROM support_conversations WHERE id = $1 AND business_id = $2',
    [conversationId, businessId]
  );
  const conversation = result.rows[0] || null;
  if (!conversation) return null;
  if (requireAction) {
    const canAct = supportEmployerService.isPlatformAdmin(req.user.role)
      || await supportEmployerService.userCanAdministrateBusiness(businessId, req.user.id)
      || await supportEmployerService.userIsActiveAssignedAgent(businessId, req.user.id, conversation.agent_id);
    return canAct ? conversation : null;
  }
  const canAccess = await supportEmployerService.userCanAccessBusinessConversations(
    businessId,
    req.user.id,
    req.user.role
  );
  return canAccess ? conversation : null;
}

async function loadAuthorizedMessage(req, messageId) {
  const { businessId } = req.params;
  if (!businessId || !req.user?.id) return null;
  const canAccess = await supportEmployerService.userCanAccessBusinessConversations(
    businessId,
    req.user.id,
    req.user.role
  );
  if (!canAccess) return null;
  const result = await query(
    `SELECT scm.*, (scm.redacted_at IS NULL AND scm.expires_at > statement_timestamp()) AS __attachment_retained, sc.business_id, sc.customer_id, sc.agent_id, sc.status AS conversation_status
     FROM support_conversation_messages scm
     JOIN support_conversations sc ON sc.id = scm.conversation_id
     WHERE scm.id = $1 AND sc.business_id = $2`,
    [messageId, businessId]
  );
  return result.rows[0] || null;
}

async function getMessages(req, res) {
  try {
    const { conversationId } = req.params;
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
    const offset = Math.max(0, Number.parseInt(req.query.offset, 10) || 0);
    if (!(await loadAuthorizedConversation(req, conversationId))) return sendError(res, 403, 'Access denied');

    const result = await query(
      `SELECT scm.id, scm.conversation_id, scm.sender_id, scm.sender_name, scm.message_type, scm.channel,
               scm.content, scm.attachment_url, scm.attachment_name,
               (scm.redacted_at IS NULL AND scm.expires_at > statement_timestamp()) AS __attachment_retained, scm.is_agent, scm.is_ai, scm.ai_model,
               scm.status, scm.read_by_recipient, scm.read_at, scm.edited_at, scm.edit_count, scm.redacted_at,
               scm.created_at, scm.updated_at, NULLIF(BTRIM(CONCAT_WS(' ', u.first_name, u.last_name)), '') AS name,
               u.profile_photo_url AS avatar_url
       FROM support_conversation_messages scm
       LEFT JOIN users u ON scm.sender_id = u.id
       WHERE scm.conversation_id = $1
       ORDER BY scm.created_at DESC
       LIMIT $2 OFFSET $3`,
      [conversationId, limit, offset]
    );

    res.json({ success: true, data: await Promise.all(result.rows.map(safeSupportMessage)) });
  } catch (err) {
    logger.error('getMessages error', { error: err.message });
    sendError(res, 500, 'Failed to get messages');
  }
}

async function markAsRead(req, res) {
  try {
    const { messageId } = req.params;

    const message = await loadAuthorizedMessage(req, messageId);
    if (!message) return sendError(res, 403, 'Access denied');

    // Only the recipient (i.e. not the original sender) may mark a message as read.
    if (message.is_agent || message.message_type === 'internal_note' || message.sender_id === req.user.id) {
      return sendError(res, 403, 'Access denied');
    }

    const result = await query(
      `UPDATE support_conversation_messages
       SET read_by_recipient = true, read_at = COALESCE(read_at, CURRENT_TIMESTAMP), status = 'read'
       WHERE id = $1 AND conversation_id = $2 AND is_agent IS NOT TRUE AND message_type <> 'internal_note'
       RETURNING *, (redacted_at IS NULL AND expires_at > statement_timestamp()) AS __attachment_retained`,
      [messageId, message.conversation_id]
    );

    const msg = result.rows[0];
    broadcastToConversation(msg.conversation_id, 'message_read', {
      messageId: msg.id,
      readAt: msg.read_at
    });

    res.json({ success: true, data: await safeSupportMessage(result.rows[0]) });
  } catch (err) {
    logger.error('markAsRead error', { error: err.message });
    sendError(res, 500, 'Failed to mark as read');
  }
}

async function deleteMessage(req, res) {
  try {
    const { messageId } = req.params;
    const message = await loadAuthorizedMessage(req, messageId);
    if (!message) return sendError(res, 403, 'Access denied');

    // Only the original sender (or a platform admin) may delete their own message.
    const isOwner = message.sender_id === req.user.id;
    const isPlatformAdmin = ['admin', 'super_admin'].includes(req.user.role);
    if (!isOwner && !isPlatformAdmin) {
      return sendError(res, 403, 'Access denied');
    }

    const deleted = await withTransaction(pool, async (client) => {
      await client.query('SELECT id FROM support_conversations WHERE id = $1 FOR UPDATE', [message.conversation_id]);
      const result = await client.query(
        'DELETE FROM support_conversation_messages WHERE id = $1 AND conversation_id = $2 RETURNING id',
        [messageId, message.conversation_id]
      );
      if (!result.rows.length) return null;

      await client.query(
        `UPDATE support_conversations SET
           message_count = tally.total, customer_message_count = tally.customer,
           agent_message_count = tally.agent, last_message_at = COALESCE(tally.latest, created_at),
           updated_at = NOW()
         FROM (SELECT COUNT(*) AS total,
                 COUNT(*) FILTER (WHERE is_agent IS NOT TRUE) AS customer,
                 COUNT(*) FILTER (WHERE is_agent IS TRUE) AS agent, MAX(created_at) AS latest
               FROM support_conversation_messages WHERE conversation_id = $1) tally
         WHERE id = $1`,
        [message.conversation_id]
      );
      return result.rows[0];
    }, 'delete_support_conversation_message');
    if (!deleted) return sendError(res, 404, 'Message not found');

    broadcastToConversation(message.conversation_id, 'message_deleted', { messageId });

    res.json({ success: true, data: await safeSupportMessage({...message,__attachment_retained:false}) });
  } catch (err) {
    logger.error('deleteMessage error', { error: err.message });
    sendError(res, 500, 'Failed to delete message');
  }
}

async function editMessage(req, res) {
  try {
    const { messageId } = req.params;
    const content = String(req.body?.content ?? '').trim();

    if (!content || content.length > 5000) {
      return sendValidationError(res, { content: 'Message is required and must be 5000 characters or fewer' });
    }

    const message = await loadAuthorizedMessage(req, messageId);
    if (!message) return sendError(res, 403, 'Access denied');

    // Only the original sender (or a platform admin) may edit their own message.
    const isOwner = message.sender_id === req.user.id;
    const isPlatformAdmin = ['admin', 'super_admin'].includes(req.user.role);
    if (!isOwner && !isPlatformAdmin) {
      return sendError(res, 403, 'Access denied');
    }
    if (message.message_type === 'outbound_channel') return sendError(res, 409, 'External replies cannot be edited; send a correction instead');
    if (message.message_type === 'internal_note' || message.redacted_at) {
      return sendError(res, 403, 'Internal notes cannot be edited through this route');
    }

    const result = await query(
      `UPDATE support_conversation_messages
       SET original_content = COALESCE(original_content, content),
           content = $1,
           edited_at = CURRENT_TIMESTAMP,
           edit_count = edit_count + 1,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $2 AND conversation_id = $3
         AND message_type <> 'internal_note'
         AND redacted_at IS NULL AND expires_at > clock_timestamp() AND message_type <> 'outbound_channel'
       RETURNING *, (redacted_at IS NULL AND expires_at > statement_timestamp()) AS __attachment_retained`,
      [content, messageId, message.conversation_id]
    );
    if (!result.rows.length) return sendError(res, 409, 'This message is no longer editable');

    broadcastToConversation(result.rows[0].conversation_id, 'message_edited', {
      messageId: result.rows[0].id,
      content: result.rows[0].content
    });

    res.json({ success: true, data: await safeSupportMessage(result.rows[0]) });
  } catch (err) {
    logger.error('editMessage error', { error: err.message });
    sendError(res, 500, 'Failed to edit message');
  }
}

async function addAttachment(req, res) {
  let uploadedKey = null;
  let committed = false;
  let storedAttachmentReference = null;
  try {
    const { conversationId } = req.params;
    const { attachmentUrl, attachmentName } = req.body || {};
    const normalizedAttachmentName = String(attachmentName || '').trim();

    // Upload-only attachments: pasted URLs bypass the upload pipeline
    // (malware scan, EXIF strip, quota). Reject them outright.
    if (String(attachmentUrl ?? '').trim()) {
      return sendValidationError(res, {
        attachmentUrl: 'Pasted attachment links are not accepted. Upload the file directly instead.',
      });
    }
    if (!req.file) {
      return sendValidationError(res, { file: 'An uploaded file is required' });
    }
    if (normalizedAttachmentName.length > 255) {
      return sendValidationError(res, { attachmentName: 'Must be 255 characters or fewer' });
    }
    // Authorize before touching storage so a denied caller cannot orphan an object.
    const conversation = await loadAuthorizedConversation(req, conversationId, { requireAction: true });
    if (!conversation) return sendError(res, 403, 'Access denied');
    if (['resolved', 'closed', 'merged'].includes(conversation.status)) return sendError(res, 409, 'Closed conversations cannot receive attachments');
    uploadedKey = await uploadFile(req.file.buffer, 'support-conversations', req.file.originalname, req.file.mimetype);
    if (!uploadedKey) {
      return sendValidationError(res, { file: 'The file could not be stored' });
    }
    const normalizedAttachmentUrl = await getSignedDownloadUrl(uploadedKey, 900);
    if (!isFreshSupportBearer(normalizedAttachmentUrl,uploadedKey)) throw new Error('Signed support attachment URL unavailable');
    storedAttachmentReference = normalizedAttachmentUrl;

    const storedAttachmentName = normalizedAttachmentName || 'Attachment';
    const result = await withTransaction(pool, async (client) => {
      const locked = await client.query('SELECT * FROM support_conversations WHERE id = $1 AND business_id = $2 FOR UPDATE', [conversationId, req.params.businessId]);
      const current = locked.rows[0];
      if (!current || ['resolved', 'closed', 'merged'].includes(current.status)) {
        throw Object.assign(new Error('Closed conversations cannot receive attachments'), { statusCode: 409 });
      }
      if (!(supportEmployerService.isPlatformAdmin(req.user.role)
        || await supportEmployerService.userCanAdministrateBusiness(req.params.businessId, req.user.id)
        || await supportEmployerService.userIsActiveAssignedAgent(req.params.businessId, req.user.id, current.agent_id))) {
        throw Object.assign(new Error('Access denied'), { statusCode: 403 });
      }
      const inserted = await client.query(
        `INSERT INTO support_conversation_messages
         (conversation_id, sender_id, message_type, content, attachment_url, attachment_name, is_agent)
         VALUES ($1, $2, 'attachment', $3, $4, $5, true)
         RETURNING *`,
        [conversationId, req.user.id, normalizedAttachmentName || 'File', storedAttachmentReference, storedAttachmentName]
      );

      await client.query(
        'UPDATE support_conversations SET message_count = message_count + 1, agent_message_count = agent_message_count + 1, last_message_at = NOW(), updated_at = NOW() WHERE id = $1',
        [conversationId]
      );
      return inserted;
    }, 'add_support_conversation_attachment');

    committed = true;
    try { broadcastToConversation(conversationId, 'attachment_uploaded', {
      messageId: result.rows[0].id,
      attachmentUrl: normalizedAttachmentUrl,
      attachmentName: storedAttachmentName,
    }); } catch (error) { logger.warn('Committed attachment broadcast failed', { error: error.message }); }
    if (conversation.customer_id && String(conversation.customer_id) !== String(req.user.id)) {
      void sendNotification({
        userId: conversation.customer_id,
        type: 'new_message',
        title: 'New support attachment',
        body: 'A support team member shared an attachment with you.',
        data: {
          supportConversationId: String(conversationId),
          messageId: String(result.rows[0].id),
        },
        action_url: '/support',
        idempotencyKey: `support-attachment:${conversationId}:${result.rows[0].id}:${conversation.customer_id}`,
      }).catch((error) => {
        logger.warn('Support attachment notification failed', {
          conversationId,
          messageId: result.rows[0].id,
          error: error.message,
        });
      });
    }

    res.json({ success: true, data: { ...result.rows[0], original_content: undefined, attachment_url: normalizedAttachmentUrl } });
  } catch (err) {
    if (uploadedKey && !committed) {
      // COMMIT acknowledgement may itself have failed. Never remove an
      // object whose durable row exists (or whose state can't be checked).
      let safeToDelete = false;
      try {
        const referenced = await query('SELECT 1 FROM support_conversation_messages WHERE attachment_url=$1 LIMIT 1',[storedAttachmentReference]);
        safeToDelete = !referenced.rows.length;
      } catch (checkError) { logger.warn('Support attachment compensation deferred', {error:checkError.message}); }
      if (safeToDelete) await deleteFile(uploadedKey).catch((cleanupError) => {
        logger.warn('Failed to clean up failed conversation attachment', {
          conversationId: req.params.conversationId,
          key: uploadedKey,
          error: cleanupError.message,
        });
      });
    }
    logger.error('addAttachment error', { error: err.message });
    sendError(res, err.statusCode || 500, err.statusCode ? err.message : 'Failed to add attachment');
  }
}

async function getUnreadCount(req, res) {
  try {
    const { conversationId } = req.params;
    if (!(await loadAuthorizedConversation(req, conversationId))) return sendError(res, 403, 'Access denied');
    const result = await query(
      `SELECT COUNT(*) as unread_count
       FROM support_conversation_messages
       WHERE conversation_id = $1 AND read_by_recipient = false AND is_agent IS NOT TRUE AND message_type <> 'internal_note' AND sender_id IS DISTINCT FROM $2`,
      [conversationId, req.user.id]
    );

    res.json({ success: true, data: { unreadCount: parseInt(result.rows[0].unread_count) } });
  } catch (err) {
    logger.error('getUnreadCount error', { error: err.message });
    sendError(res, 500, 'Failed to get unread count');
  }
}

async function markAllAsRead(req, res) {
  try {
    const { conversationId } = req.params;
    if (!(await loadAuthorizedConversation(req, conversationId))) return sendError(res, 403, 'Access denied');
    await query(
      `UPDATE support_conversation_messages
       SET read_by_recipient = true, read_at = COALESCE(read_at, CURRENT_TIMESTAMP), status = 'read'
       WHERE conversation_id = $1 AND is_agent IS NOT TRUE AND message_type <> 'internal_note' AND sender_id IS DISTINCT FROM $2`,
      [conversationId, req.user.id]
    );

    broadcastToConversation(conversationId, 'all_messages_read', { userId: req.user.id });

    res.json({ success: true, data: { status: 'all marked as read' } });
  } catch (err) {
    logger.error('markAllAsRead error', { error: err.message });
    sendError(res, 500, 'Failed to mark all as read');
  }
}

async function sendTypingIndicator(req, res) {
  try {
    const { conversationId } = req.params;
    if (!(await loadAuthorizedConversation(req, conversationId))) return sendError(res, 403, 'Access denied');
    broadcastToConversation(conversationId, 'typing_indicator', {
      userId: req.user.id,
      isTyping: true
    });

    res.json({ success: true, data: { status: 'typing indicator sent' } });
  } catch (err) {
    logger.error('sendTypingIndicator error', { error: err.message });
    sendError(res, 500, 'Failed to send typing indicator');
  }
}

module.exports = {
  getMessages,
  markAsRead,
  deleteMessage,
  editMessage,
  addAttachment,
  getUnreadCount,
  markAllAsRead,
  sendTypingIndicator
};
