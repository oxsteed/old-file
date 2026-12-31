'use strict';

const db = require('../db');
const { sendError, sendValidationError } = require('../utils/apiError');
const logger = require('../utils/logger');
const { logAdminAction } = require('../services/auditService');
const supportEmployerService = require('../services/supportEmployerService');
const { withTransaction } = require('../utils/transaction');

const MAX_LIMIT = 100;

function parseLimit(value) {
  return Math.min(MAX_LIMIT, Math.max(1, Number.parseInt(value, 10) || 50));
}

function parseOffset(value) {
  return Math.max(0, Number.parseInt(value, 10) || 0);
}

async function canAccessBusiness(req, businessId) {
  if (!businessId) return supportEmployerService.isPlatformAdmin(req.user?.role);
  return supportEmployerService.userCanAccessBusinessConversations(
    businessId,
    req.user.id,
    req.user.role
  );
}

async function listReviews(req, res) {
  const businessId = req.query.business_id || req.query.businessId || null;
  const status = String(req.query.status || 'pending').trim().toLowerCase();
  const limit = parseLimit(req.query.limit);
  const offset = parseOffset(req.query.offset);

  if (!['pending', 'completed', 'all'].includes(status)) {
    return sendValidationError(res, { status: 'Must be pending, completed, or all' });
  }
  if (!(await canAccessBusiness(req, businessId))) return sendError(res, 403, 'Access denied');

  const params = [businessId || null];
  const statusSql = status === 'pending'
    ? 'AND qa.id IS NULL'
    : status === 'completed'
      ? 'AND qa.id IS NOT NULL'
      : '';
  params.push(limit, offset);

  try {
    const result = await db.query(
      `SELECT
         sc.id AS conversation_id,
         sc.business_id,
         sc.subject,
         sc.status,
         sc.priority,
         sc.created_at,
         sc.updated_at,
         sc.resolved_at,
         sc.closed_at,
         -- G18-B7: no customer email in the QA list, and names never fall
         -- back to an email address either; QA needs who, not how to reach them.
         COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', cu.first_name, cu.last_name)), ''), sc.guest_name, 'Customer') AS customer_name,
         COALESCE(NULLIF(BTRIM(CONCAT_WS(' ', au.first_name, au.last_name)), ''), 'Unassigned') AS agent_name,
         qa.id AS qa_review_id,
         qa.score AS qa_score,
         qa.notes AS qa_notes,
         qa.reviewer_id AS qa_reviewer_id,
         qa.created_at AS qa_created_at,
         qa.updated_at AS qa_updated_at,
         NULLIF(BTRIM(CONCAT_WS(' ', ru.first_name, ru.last_name)), '') AS qa_reviewer_name
       FROM support_conversations sc
       LEFT JOIN users cu ON cu.id = sc.customer_id
       LEFT JOIN support_agents sa ON sa.id = sc.agent_id
       LEFT JOIN users au ON au.id = sa.user_id
       LEFT JOIN support_conversation_qa_reviews qa ON qa.conversation_id = sc.id
       LEFT JOIN users ru ON ru.id = qa.reviewer_id
       WHERE sc.status IN ('resolved', 'closed')
         AND ($1::integer IS NULL OR sc.business_id = $1::integer)
         ${statusSql}
       ORDER BY COALESCE(sc.closed_at, sc.resolved_at, sc.updated_at) DESC
       LIMIT $2 OFFSET $3`,
      params
    );
    return res.json({
      success: true,
      reviews: result.rows,
      pagination: { limit, offset, returned: result.rows.length, hasMore: result.rows.length === limit },
    });
  } catch (err) {
    logger.error('listSupportQualityReviews error', { error: err.message });
    return sendError(res, 500, 'Failed to load support QA reviews');
  }
}

async function saveReview(req, res) {
  const { conversationId } = req.params;
  const score = Number(req.body?.score);
  const notes = req.body?.notes == null ? null : String(req.body.notes).trim();

  if (!Number.isInteger(score) || score < 0 || score > 100) {
    return sendValidationError(res, { score: 'Must be a whole number from 0 to 100' });
  }
  if (notes && notes.length > 2000) {
    return sendValidationError(res, { notes: 'Must be 2000 characters or fewer' });
  }

  try {
    const conversationResult = await db.query(
      `SELECT sc.id, sc.business_id, sc.subject, sc.status, sa.user_id AS agent_user_id
       FROM support_conversations sc
       LEFT JOIN support_agents sa ON sa.id = sc.agent_id
       WHERE sc.id = $1`,
      [conversationId]
    );
    if (!conversationResult.rows.length) return sendError(res, 404, 'Conversation not found');
    const conversation = conversationResult.rows[0];
    if (!['resolved', 'closed'].includes(conversation.status)) {
      return sendError(res, 409, 'Only completed conversations can receive a QA review');
    }
    if (!(await canAccessBusiness(req, conversation.business_id))) return sendError(res, 403, 'Access denied');
    // G18-B7: an agent never scores their own conversation.
    if (conversation.agent_user_id && String(conversation.agent_user_id) === String(req.user.id)) {
      return sendError(res, 409, 'You cannot QA review your own conversation');
    }

    // G18R2-B2: every save appends a history row in the same
    // transaction as the current-verdict upsert, so a re-review never
    // silently erases the prior score or reviewer.
    const result = await withTransaction(db, async (client) => {
      const locked = await client.query(
        `SELECT status FROM support_conversations WHERE id=$1 FOR UPDATE`, [conversationId]);
      if (!['resolved','closed'].includes(locked.rows[0]?.status)) {
        throw Object.assign(new Error('Conversation is no longer completed'), { statusCode: 409 });
      }
      const participant = await client.query(
        `SELECT 1 FROM support_agents sa WHERE sa.user_id=$2 AND
          (EXISTS (SELECT 1 FROM conversation_assignments ca WHERE ca.conversation_id=$1 AND ca.agent_id=sa.id)
           OR EXISTS (SELECT 1 FROM support_conversations sc WHERE sc.id=$1 AND sc.agent_id=sa.id))
         UNION ALL
         SELECT 1 FROM support_conversation_messages scm WHERE scm.conversation_id=$1
           AND scm.sender_id=$2 AND scm.is_agent IS TRUE LIMIT 1`, [conversationId, req.user.id]);
      if (participant.rows.length) throw Object.assign(new Error('You cannot QA review your own conversation'), { statusCode: 409 });
      const upserted = await client.query(
        `INSERT INTO support_conversation_qa_reviews
           (conversation_id, reviewer_id, score, notes)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (conversation_id) DO UPDATE SET
           reviewer_id = EXCLUDED.reviewer_id,
           score = EXCLUDED.score,
           notes = EXCLUDED.notes,
           updated_at = NOW()
         RETURNING id, conversation_id, reviewer_id, score, notes, created_at, updated_at`,
        [conversationId, req.user.id, score, notes || null]
      );
      await client.query(
        `INSERT INTO support_conversation_qa_review_history
           (conversation_id, reviewer_id, score, notes)
         VALUES ($1, $2, $3, $4)`,
        [conversationId, req.user.id, score, notes || null]
      );
      return upserted;
    }, 'support_qa_review_save');

    await logAdminAction({
      adminId: req.user.id,
      action: 'support_conversation_qa_review_saved',
      targetType: 'support_conversation',
      targetId: conversationId,
      description: 'Support QA review saved',
      after: { score, notesProvided: Boolean(notes) },
      req,
    });
    return res.status(201).json({ success: true, data: result.rows[0] });
  } catch (err) {
    if (err.statusCode === 409) return sendError(res, 409, err.message);
    logger.error('saveSupportQualityReview error', { conversationId, error: err.message });
    return sendError(res, 500, 'Failed to save support QA review');
  }
}

// G18-B7: the conversation content a reviewer is scoring, through the
// same gate as the QA queue itself (platform admin, or business support
// access for that conversation's business) and only for completed
// conversations, matching what listReviews can surface. Sender names
// never fall back to email addresses.
async function getReviewConversation(req, res) {
  const { conversationId } = req.params;
  try {
    const conversationResult = await db.query(
      `SELECT id, business_id, subject, status
       FROM support_conversations
       WHERE id = $1`,
      [conversationId]
    );
    if (!conversationResult.rows.length) return sendError(res, 404, 'Conversation not found');
    const conversation = conversationResult.rows[0];
    if (!(await canAccessBusiness(req, conversation.business_id))) return sendError(res, 403, 'Access denied');
    if (!['resolved', 'closed'].includes(conversation.status)) {
      return sendError(res, 409, 'Only completed conversations can be opened for QA review');
    }
    const messagesResult = await db.query(
      `SELECT scm.id, scm.message_type, scm.content, scm.is_agent, scm.is_ai,
              scm.attachment_name, scm.created_at,
              NULLIF(BTRIM(CONCAT_WS(' ', sender.first_name, sender.last_name)), '') AS sender_name,
              COUNT(*) OVER() AS total_count
       FROM support_conversation_messages scm
       LEFT JOIN users sender ON sender.id = scm.sender_id
       WHERE scm.conversation_id = $1
       ORDER BY scm.created_at ASC, scm.id ASC
       LIMIT 500`,
      [conversationId]
    );
    const historyResult = await db.query(
      `SELECT h.id, h.score, h.notes, h.created_at, h.reviewer_id,
              NULLIF(BTRIM(CONCAT_WS(' ', ru.first_name, ru.last_name)), '') AS reviewer_name,
              COUNT(*) OVER() AS total_count
         FROM support_conversation_qa_review_history h
         LEFT JOIN users ru ON ru.id = h.reviewer_id
        WHERE h.conversation_id = $1
        ORDER BY h.created_at DESC, h.id DESC
        LIMIT 50`,
      [conversationId]
    );
    // S-C1 (D-2112): the history cap is signalled, never silent, the
    // same pattern as the callback queue (D-2110). total is the full
    // history count; truncated tells the UI older entries are missing.
    const reviewHistoryTotal = historyResult.rows.length
      ? Number(historyResult.rows[0].total_count)
      : 0;
    // Same signal for the transcript cap: past 500 messages the
    // reviewer would otherwise score a conversation whose newest
    // messages are invisible, with no notice.
    const messagesTotal = messagesResult.rows.length
      ? Number(messagesResult.rows[0].total_count ?? messagesResult.rows.length)
      : 0;
    return res.json({
      success: true,
      reviewHistory: historyResult.rows.map(({ total_count, ...row }) => row),
      reviewHistoryTotal,
      reviewHistoryTruncated: reviewHistoryTotal > historyResult.rows.length,
      conversation: {
        id: conversation.id,
        subject: conversation.subject,
        status: conversation.status,
      },
      messages: messagesResult.rows.map(({ total_count, ...row }) => row),
      messagesTotal,
      messagesTruncated: messagesTotal > messagesResult.rows.length,
    });
  } catch (err) {
    logger.error('getSupportQualityReviewConversation error', { conversationId, error: err.message });
    return sendError(res, 500, 'Failed to load conversation for QA review');
  }
}

module.exports = { listReviews, saveReview, getReviewConversation };
