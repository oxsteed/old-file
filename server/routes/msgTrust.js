'use strict';

// Slice F (message-page items 51-60): trust, safety and moderation routes.
// Mounted at /api/messages BEFORE the messages router: that router applies
// authenticate to every /api/messages/* request (which would 401 the public
// signed-transcript resolver) and its /:conversationId/:messageId routes
// would shadow DELETE .../block and PUT .../mute-words.
// The signed-transcript resolver is public (the HMAC token is the
// credential) and is defined before the auth middleware; every other route
// requires authentication.

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const { userChatLimiter, strictLimiter, generalLimiter } = require('../middleware/rateLimiter');
const ctrl = require('../controllers/msgTrustController');

const router = express.Router();

// Public: resolve a signed, expiring redacted transcript link (item 60).
router.get('/trust/support-transcript/:token', generalLimiter, ctrl.resolveSupportTranscript);

router.use(authenticate);

// Trust status for one conversation: verified badge, block, pause, leave,
// mute words (items 51, 54, 55, 56, 59).
router.get('/conversations/:conversationId/trust', ctrl.getTrustStatus);

// Block with reason + duration, and unblock (item 51).
router.post('/conversations/:conversationId/block', rejectImpersonated, strictLimiter, ctrl.blockConversation);
router.delete('/conversations/:conversationId/block', rejectImpersonated, strictLimiter, ctrl.unblockConversation);

// Report one specific message (item 52).
router.post(
  '/conversations/:conversationId/messages/:messageId/report',
  rejectImpersonated, strictLimiter,
  ctrl.reportMessage
);

// Pause for 24 hours / resume early (item 59).
router.post('/conversations/:conversationId/pause', rejectImpersonated, userChatLimiter, ctrl.pauseConversation);
router.post('/conversations/:conversationId/resume', rejectImpersonated, userChatLimiter, ctrl.resumeConversation);

// Leave a team (business) conversation (item 56).
router.post('/conversations/:conversationId/leave', rejectImpersonated, userChatLimiter, ctrl.leaveConversation);

// Mute words + content-filter toggle (item 55).
router.get('/conversations/:conversationId/mute-words', ctrl.getMuteWords);
router.put('/conversations/:conversationId/mute-words', rejectImpersonated, userChatLimiter, ctrl.putMuteWords);

// Redacted transcript link for a support ticket (item 60).
router.post('/conversations/:conversationId/support-transcript', rejectImpersonated, strictLimiter, ctrl.createSupportTranscript);

// Admin-visible moderation log (item 58).
router.get(
  '/trust/admin/moderation-log',
  requireAdmin,
  requirePermission('view_audit_log'),
  ctrl.listModerationLog
);

module.exports = router;
