'use strict';

// Slice H (items 71-80): message notification + presence routes.
// Mounted at /api/messages/notify (see server/index.js).

const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const ctrl = require('../controllers/msgNotifyController');

router.get('/presence', authenticate, ctrl.getPresence);
router.get('/conversations/:conversationId/prefs', authenticate, ctrl.getConversationPrefs);
router.put('/conversations/:conversationId/prefs', authenticate, ctrl.updateConversationPrefs);
router.get('/conversations/:conversationId/reply-stats', authenticate, ctrl.getReplyStats);
router.post('/read-all', authenticate, ctrl.markAllRead);
router.get('/dnd', authenticate, ctrl.getDnd);
router.put('/dnd', authenticate, ctrl.updateDnd);
router.get('/away', authenticate, ctrl.getAway);
router.put('/away', authenticate, ctrl.updateAway);

module.exports = router;
