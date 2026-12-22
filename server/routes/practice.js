'use strict';

const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const controller = require('../controllers/practiceController');

router.get('/status', controller.getPracticeStatus);
router.post('/start', authenticate, controller.startPractice);
router.post('/handoff/redeem', controller.redeemProductionHandoff);
router.post('/world-delete', controller.deletePracticeWorldByLink);
router.post('/enter', controller.enterPractice);
router.get('/current', authenticate, controller.getPracticeCurrent);
router.post('/persona', authenticate, controller.switchPracticePersona);
router.post('/reset', authenticate, controller.resetPractice);
router.get('/inbox', authenticate, controller.listPracticeInbox);
router.post('/inbox/:id/read', authenticate, controller.markPracticeInboxRead);

module.exports = router;
