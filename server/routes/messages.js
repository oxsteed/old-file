const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { conversationMessageLimiter, userChatLimiter, messageTriageLimiter, userUploadLimiter, strictLimiter, reportLimiter } = require('../middleware/rateLimiter');
const upload = require('../middleware/upload');
const validateFileUpload = require('../middleware/validateFileUpload');
const pool = require('../db');
const logger = require('../utils/logger');
const { logUserAction } = require('../services/auditService');
const { rejectPausedConversation, rejectConversationLeaver } = require('../controllers/msgTrustController');
const { getClientRequestId } = require('../utils/idempotency');
const ID_PATTERN = /^(?:[1-9][0-9]*|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const {
  getConversations,
  getGuestInquiries,
  getGuestInquiryById,
  getGuestInquiryMessages,
  markGuestInquiryRead,
  uploadGuestInquiryAttachment,
  replyGuestInquiryMessage,
  getOrCreateConversation,
  getOrCreateJobConversation,
  getConversationMeta,
  getMessages,
  searchMessages,
  sendMessage,
  deleteMessage,
  editMessage,
  addReaction,
  removeReaction,
  getMessageReactions,
  archiveConversation,
  restoreConversation,
  getArchivedConversations,
  uploadAttachment,
  starMessage,
  unstarMessage,
  listStarredMessages,
  listAllStarredMessages,
  getEditHistory,
  getThreadGallery,
  listConversationAttachments,
  downloadConversationAttachments,
} = require('../controllers/messageController');
// Slice C (msg 26/27/28): composer templates, scheduled messages, @mention
// members, live-location updates.
const messageComposer = require('../controllers/messageComposerController');

const {
  getDisplayPrefs,
  putDisplayPrefs,
  getTranslatePrefs,
  putTranslatePrefs,
} = require('../controllers/messageDisplayPrefsController');
const {
  pinConversation,
  unpinConversation,
  muteConversation,
  unmuteConversation,
  starConversation,
  unstarConversation,
  markConversationRead,
} = require('../controllers/messageListController');

// All routes require authentication
router.use(authenticate);

// Slice I (items 83-85): server-persisted display prefs and per-conversation
// translate prefs.
router.get('/display-prefs', getDisplayPrefs);
router.put('/display-prefs', rejectImpersonated, userChatLimiter, putDisplayPrefs);
router.get('/conversations/:conversationId/translate-prefs', getTranslatePrefs);
router.put('/conversations/:conversationId/translate-prefs', rejectImpersonated, userChatLimiter, putTranslatePrefs);
router.patch('/conversations/:conversationId/translate-prefs', rejectImpersonated, userChatLimiter, putTranslatePrefs);

const guestInquiryPrefs = require('../controllers/guestInquiryPrefsController');
router.get('/guest-inquiries/:id/translate-prefs', guestInquiryPrefs.getTranslatePrefs);
router.patch('/guest-inquiries/:id/translate-prefs', rejectImpersonated, userChatLimiter, guestInquiryPrefs.patchTranslatePrefs);
router.get('/guest-inquiries/:id/notification-prefs', guestInquiryPrefs.getNotificationPrefs);
router.patch('/guest-inquiries/:id/notification-prefs', rejectImpersonated, userChatLimiter, guestInquiryPrefs.patchNotificationPrefs);

// GET /api/messages/guest-inquiries - profile visitors without accounts (helper inbox)
router.get('/guest-inquiries', getGuestInquiries);

// GET /api/messages/guest-inquiries/:id - single inquiry (UUID)
router.get('/guest-inquiries/:id', getGuestInquiryById);

// Guest live thread (helper/business inbox)
router.get('/guest-inquiries/:id/messages', getGuestInquiryMessages);
router.post('/guest-inquiries/:id/mark-read', userChatLimiter, markGuestInquiryRead);
router.post('/guest-inquiries/:id/attachments', userUploadLimiter, conversationMessageLimiter, upload.single('file'), validateFileUpload, uploadGuestInquiryAttachment);
router.post('/guest-inquiries/:id/messages', userChatLimiter, conversationMessageLimiter, replyGuestInquiryMessage);
router.post('/guest-inquiries/:id/report', rejectImpersonated, reportLimiter, require('../controllers/guestInquiryReportController').reportGuestInquiry);

// GET /api/messages/conversations - Get all conversations
router.get('/conversations', getConversations);

// POST /api/messages/conversations - Create or get existing conversation
// P3-13-F15: conversation creation is a messaging mutation; give it the same
// user-level chat limiter as the other mutation routes to bound spam.
router.post('/conversations', rejectImpersonated, userChatLimiter, getOrCreateConversation);

// POST /api/messages/jobs/:jobId/conversation - job-scoped chat (P1-136)
// Same limiter: it also creates conversations.
router.post('/jobs/:jobId/conversation', rejectImpersonated, userChatLimiter, getOrCreateJobConversation);

// GET /api/messages/conversations/:conversationId/meta - conversation name, job title, business
router.get('/conversations/:conversationId/meta', getConversationMeta);

// Slice E (message page, items 41-50): money-and-booking context, shared
// job checklist, and customer tips. All handlers are participant-checked.
const msgMoney = require('../controllers/msgMoneyController');
router.get('/conversations/:conversationId/money-context', msgMoney.getMoneyContext);
router.get('/conversations/:conversationId/checklist', msgMoney.listChecklist);
router.post('/conversations/:conversationId/checklist', userChatLimiter, msgMoney.addChecklistItem);
router.patch('/conversations/:conversationId/checklist/:itemId', userChatLimiter, msgMoney.updateChecklistItem);
router.post('/conversations/:conversationId/tip', userChatLimiter, msgMoney.requestTip);

// GET /api/messages/conversations/:conversationId - Get messages for a conversation
// Slice F (item 56): a user who left a team conversation loses read access.
router.get('/conversations/:conversationId', rejectConversationLeaver, getMessages);

// GET /api/messages/conversations/:conversationId/search - Search messages in conversation
router.get('/conversations/:conversationId/search', searchMessages);
router.post('/conversations/:conversationId/search', userChatLimiter, searchMessages);

// Slice G (items 62-69): global message search, filtered conversation
// search, and saved searches. All handlers re-check conversation access.
const {
  searchAllMessages,
  searchConversations,
  listSavedSearches,
  createSavedSearch,
  deleteSavedSearch,
} = require('../controllers/messageSearchController');

router.get('/search', searchAllMessages);
router.post('/search', userChatLimiter, searchAllMessages);
router.get('/search/conversations', searchConversations);
router.post('/search/conversations', userChatLimiter, searchConversations);
router.get('/saved-searches', listSavedSearches);
router.post('/saved-searches', userChatLimiter, createSavedSearch);
router.delete('/saved-searches/:id', userChatLimiter, deleteSavedSearch);
// ── List triage flag REMOVALS ─────────────────────────────────────────────
// These three DELETEs must register BEFORE the per-message DELETE
// '/conversations/:conversationId/:messageId' below: Express matches in
// registration order, so that pattern would otherwise swallow
// '/conversations/<id>/pin' with messageId='pin' (likewise 'mute' and
// 'star-conversation') and every unpin/unmute/unstar would fail inside
// deleteMessage. That was the live bug where flags could be set but
// never undone (found 2026-12-25); the controller tests mount handlers
// directly and could not see it. The POST counterparts live in the
// List triage section below; they collide with nothing.
router.delete('/conversations/:conversationId/pin', messageTriageLimiter, unpinConversation);
router.delete('/conversations/:conversationId/mute', messageTriageLimiter, unmuteConversation);
router.delete('/conversations/:conversationId/star-conversation', messageTriageLimiter, unstarConversation);

// ── Slice B thread reading (items 15, 16, 19, 20) ────────────────────────
// Stars are per-user; edit history and the gallery are readable by any
// participant of the conversation (same access check as getMessages).
router.post('/conversations/:conversationId/:messageId/star', userChatLimiter, rejectConversationLeaver, starMessage);
router.delete('/conversations/:conversationId/:messageId/star', userChatLimiter, rejectConversationLeaver, unstarMessage);
router.get('/conversations/:conversationId/stars', rejectConversationLeaver, listStarredMessages);
router.get('/stars', listAllStarredMessages);
router.get('/conversations/:conversationId/:messageId/edit-history', rejectConversationLeaver, getEditHistory);
router.get('/conversations/:conversationId/gallery', rejectConversationLeaver, getThreadGallery);

// POST /api/messages/conversations/:conversationId - Send a message
// Apply both user-level (global) and conversation-level rate limits
// User limit prevents chat spam across all conversations
// Conversation limit prevents spam within a single conversation
// Slice F (items 56, 59): leavers cannot send; an active 24h pause freezes sends.
router.post('/conversations/:conversationId', rejectImpersonated, userChatLimiter, conversationMessageLimiter, rejectConversationLeaver, rejectPausedConversation, sendMessage);

// DELETE /api/messages/conversations/:conversationId/:messageId - Delete a message
router.delete('/conversations/:conversationId/:messageId', messageTriageLimiter, rejectConversationLeaver, deleteMessage);

// PUT /api/messages/conversations/:conversationId/:messageId - Edit a message
router.put('/conversations/:conversationId/:messageId', messageTriageLimiter, rejectConversationLeaver, editMessage);

// GET /api/messages/conversations/:conversationId/:messageId/reactions - Get all reactions for a message
router.get('/conversations/:conversationId/:messageId/reactions', getMessageReactions);

// POST /api/messages/conversations/:conversationId/:messageId/reactions - Add a reaction
router.post('/conversations/:conversationId/:messageId/reactions', messageTriageLimiter, addReaction);

// DELETE /api/messages/conversations/:conversationId/:messageId/reactions - Remove a reaction
router.delete('/conversations/:conversationId/:messageId/reactions', messageTriageLimiter, removeReaction);

// GET /api/messages/archived - Get archived conversations for current user
router.get('/archived', getArchivedConversations);

// POST /api/messages/conversations/:conversationId/archive - Archive a conversation
router.post('/conversations/:conversationId/archive', messageTriageLimiter, archiveConversation);

// POST /api/messages/conversations/:conversationId/restore - Restore an archived conversation
router.post('/conversations/:conversationId/restore', messageTriageLimiter, restoreConversation);

// ── List triage (slice A, items 3, 4, 9) ────────────────────────────────────
// Per-user pin/mute/star state and a dedicated mark-read endpoint for bulk
// triage. All handlers validate list access (participant or active business
// rep, guest inquiry helper or rep) before touching state. The DELETE
// counterparts are registered earlier in this file, before the per-message
// DELETE route that would otherwise swallow them (see the note there).
router.post('/conversations/:conversationId/pin', messageTriageLimiter, pinConversation);
router.post('/conversations/:conversationId/mute', messageTriageLimiter, muteConversation);
router.post('/conversations/:conversationId/star-conversation', messageTriageLimiter, starConversation);
router.post('/conversations/:conversationId/read', messageTriageLimiter, markConversationRead);

// POST /api/messages/conversations/:conversationId/attachments - Upload a file/image attachment
// Accepts a single file under the field name "file" (max 10 MB, images + docs)
router.post('/conversations/:conversationId/attachments', userUploadLimiter, conversationMessageLimiter, upload.single('file'), validateFileUpload, uploadAttachment);


// ── Slice C: composer (msg 26/27/28) ────────────────────────────────────────

// Message templates: per-user saved replies, owned by the caller.
router.get('/templates', messageComposer.listTemplates);
router.post('/templates', userChatLimiter, messageComposer.createTemplate);
router.put('/templates/:templateId', userChatLimiter, messageComposer.updateTemplate);
router.delete('/templates/:templateId', userChatLimiter, messageComposer.deleteTemplate);
router.post('/templates/:templateId/use', userChatLimiter, messageComposer.incrementTemplateUse);

// Scheduled messages: create/list/edit/cancel, plus an explicit due-check.
router.get('/conversations/:conversationId/scheduled', messageComposer.listScheduled);
router.post('/conversations/:conversationId/scheduled', userChatLimiter, conversationMessageLimiter, messageComposer.createScheduled);
router.patch('/conversations/:conversationId/scheduled/:scheduledId', userChatLimiter, conversationMessageLimiter, messageComposer.updateScheduled);
router.delete('/conversations/:conversationId/scheduled/:scheduledId', userChatLimiter, conversationMessageLimiter, messageComposer.cancelScheduled);
router.post('/conversations/:conversationId/scheduled/deliver-due', userChatLimiter, messageComposer.deliverDue);

// @mention members for a conversation (customer, helper, active business reps).
router.get('/conversations/:conversationId/members', messageComposer.listMembers);

// Live location updates on a message the caller sent.
router.patch('/conversations/:conversationId/:messageId/location', userChatLimiter, conversationMessageLimiter, messageComposer.updateLocation);
// Slice D (item 36): per-conversation shared files list + download-all zip.
// Registered before any :messageId-style route so "attachments" is not
// captured as a message id (the download-all path is a fixed segment).
router.get('/conversations/:conversationId/attachments', rejectConversationLeaver, listConversationAttachments);
router.get('/conversations/:conversationId/attachments/download-all', rejectConversationLeaver, downloadConversationAttachments);

// ── User blocking (Guideline 1.2) ────────────────────────────────────────────

// POST /api/messages/users/:userId/block - Block a user
router.post('/users/:userId/block', strictLimiter, async (req, res) => {
  const blockerId  = req.user.id;
  const blockedId  = req.params.userId;
  if (!ID_PATTERN.test(blockedId) || String(blockerId) === blockedId) {
    return res.status(400).json({ error: 'Invalid user ID' });
  }
  try {
    // Dec 1 audit batch (B20, D-1150): the target must exist. Without
    // this the INSERT only fails as a 500 foreign-key violation, and the
    // block leaves no audit row.
    const { rows: [target] } = await pool.query(
      'SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL',
      [blockedId]
    );
    if (!target) return res.status(404).json({ error: 'User not found', code: 'user_not_found' });
    await pool.query(
      // Explicit permanent re-block refreshes the generation; old timed
      // records must not silently release it.
      `INSERT INTO user_blocks (blocker_id, blocked_id)
       VALUES ($1, $2)
       ON CONFLICT (blocker_id, blocked_id) DO UPDATE SET created_at = NOW()`,
      [blockerId, blockedId]
    );
    logger.info('User blocked', { blockerId, blockedId });
    // Best-effort after commit (PayoutController precedent): an audit
    // outage is logged, never blocks the safety action.
    await logUserAction({
      adminId: blockerId,
      targetUserId: blockedId,
      actionType: 'user_blocked',
      ipAddress: req?.ip || null,
      impersonatedBy: req?.impersonatedBy || null,
    });
    res.json({ success: true });
  } catch (err) {
    logger.error('Block user error', { message: err.message });
    res.status(500).json({ error: 'Failed to block user' });
  }
});

// DELETE /api/messages/users/:userId/block - Unblock a user
router.delete('/users/:userId/block', strictLimiter, async (req, res) => {
  const blockerId = req.user.id;
  const blockedId = req.params.userId;
  if (!ID_PATTERN.test(blockedId) || String(blockerId) === blockedId) {
    return res.status(400).json({ error: 'Invalid user ID' });
  }
  try {
    // Dec 1 audit batch (B20, D-1150): same existence check as block —
    // without it an unblock of a nonexistent id succeeds silently.
    const { rows: [target] } = await pool.query(
      'SELECT id FROM users WHERE id = $1 AND deleted_at IS NULL',
      [blockedId]
    );
    if (!target) return res.status(404).json({ error: 'User not found', code: 'user_not_found' });
    await pool.query(
      `WITH removed AS (
         DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2
       )
       UPDATE msg_conversation_blocks SET ended_at = NOW(), ended_by = $1
       WHERE blocker_id = $1 AND blocked_id = $2 AND ended_at IS NULL`,
      [blockerId, blockedId]
    );
    await logUserAction({
      adminId: blockerId,
      targetUserId: blockedId,
      actionType: 'user_unblocked',
      ipAddress: req?.ip || null,
      impersonatedBy: req?.impersonatedBy || null,
    });
    res.json({ success: true });
  } catch (err) {
    logger.error('Unblock user error', { message: err.message });
    res.status(500).json({ error: 'Failed to unblock user' });
  }
});

// GET /api/messages/users/blocked - List blocked users
// Dec 1 audit batch (B6): id + name only. A blocked user's email is not
// needed to render the list and must not leak to the blocker.
router.get('/users/blocked', async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT ub.blocked_id AS id, u.first_name, u.last_name, ub.created_at AS blocked_at
       FROM user_blocks ub
       JOIN users u ON u.id = ub.blocked_id
       WHERE ub.blocker_id = $1
       ORDER BY ub.created_at DESC`,
      [req.user.id]
    );
    res.json({ blockedUsers: rows });
  } catch (err) {
    logger.error('Get blocked users error', { message: err.message });
    res.status(500).json({ error: 'Failed to load blocked users' });
  }
});

// ── General content reporting (Guideline 1.2) ────────────────────────────────

// POST /api/messages/report - Report a user or piece of content
// contentType: 'user' | 'message' | 'job' | 'review' | 'profile'
// reason: 'spam' | 'harassment' | 'fraud' | 'inappropriate' | 'other'
async function submitContentReport(req, res) {
  const reporterId = req.user.id;
  const { reportedUserId, contentType, contentId, reason, description } = req.body;
  const clientRequestId = getClientRequestId(req);

  if (clientRequestId === false) {
    return res.status(400).json({ error: 'Idempotency key must be a valid UUID' });
  }

  const validTypes   = ['user', 'message', 'job', 'review', 'profile'];
  const validReasons = ['spam', 'harassment', 'fraud', 'inappropriate', 'other'];

  if (!validTypes.includes(contentType)) {
    return res.status(400).json({ error: 'Invalid content type', validTypes });
  }
  if (!validReasons.includes(reason)) {
    return res.status(400).json({ error: 'Invalid reason', validReasons });
  }
  if (reportedUserId && !ID_PATTERN.test(reportedUserId)) {
    return res.status(400).json({ error: 'Invalid reported user ID' });
  }
  if (reportedUserId && String(reporterId) === reportedUserId) {
    return res.status(400).json({ error: 'Cannot report yourself' });
  }

  const targetId = contentId || reportedUserId;
  if (!targetId) {
    return res.status(400).json({ error: 'A content ID or reported user ID is required' });
  }
  if (!ID_PATTERN.test(targetId)) {
    return res.status(400).json({ error: 'Invalid content ID' });
  }

  // Keep the original admin moderation fields populated while exposing the
  // richer mobile-report fields added by migration 285.
  const targetType = contentType === 'profile' ? 'user' : contentType;

  try {
    const result = await pool.query(
      `INSERT INTO content_reports
         (reporter_id, reported_user_id, content_type, content_id,
          target_type, target_id, reason, description, client_request_id)
       VALUES (
         $1, $2, $3, $4::varchar, $5,
         CASE
           WHEN $4::text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
             THEN ($4::varchar)::uuid
           ELSE NULL
         END,
         $6, $7, $8
       )
       ON CONFLICT (reporter_id, client_request_id)
       WHERE client_request_id IS NOT NULL DO NOTHING
       RETURNING id`,
      [
        reporterId,
        reportedUserId || null,
        contentType,
        targetId,
        targetType,
        reason,
        description || null,
        clientRequestId,
      ]
    );
    let report = result.rows[0];
    let replayed = false;
    if (!report && clientRequestId) {
      const existing = await pool.query(
        `SELECT id FROM content_reports
          WHERE reporter_id = $1 AND client_request_id = $2
          LIMIT 1`,
        [reporterId, clientRequestId],
      );
      report = existing.rows[0];
      replayed = Boolean(report);
    }
    if (!report) {
      return res.status(409).json({ error: 'Report retry could not be recovered' });
    }
    logger.info('Content reported', { reporterId, reportedUserId, contentType, reason });
    res.status(replayed ? 200 : 201).json({
      success: true,
      reportId: report.id,
      idempotent: replayed,
      message: 'Report submitted. Our team will review it.',
    });
  } catch (err) {
    logger.error('Content report error', { message: err.message });
    res.status(500).json({ error: 'Failed to submit report' });
  }
}

router.post('/report', strictLimiter, submitContentReport);

module.exports = router;
module.exports.submitContentReport = submitContentReport;
