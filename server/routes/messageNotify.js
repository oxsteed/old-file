'use strict';

// Slice H (items 71-80): message notification + presence routes.
// Mounted at /api/messages/notify (see server/index.js).

const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const ctrl = require('../controllers/msgNotifyController');

router.get('/presence', authenticate, ctrl.getPresence);
router.get('/conversations/:conversationId/prefs', authenticate, ctrl.getConversationPrefs);
router.put('/conversations/:conversationId/prefs', authenticate, rejectImpersonated, ctrl.updateConversationPrefs);
router.patch('/conversations/:conversationId/prefs', authenticate, rejectImpersonated, ctrl.updateConversationPrefs);
router.get('/conversations/:conversationId/reply-stats', authenticate, ctrl.getReplyStats);
router.post('/read-all', authenticate, rejectImpersonated, ctrl.markAllRead);
router.get('/dnd', authenticate, ctrl.getDnd);
router.put('/dnd', authenticate, rejectImpersonated, ctrl.updateDnd);
router.get('/away', authenticate, ctrl.getAway);
router.put('/away', authenticate, rejectImpersonated, ctrl.updateAway);

module.exports = router;
