const express = require('express');
const router = express.Router();
const consultingController = require('../controllers/consultingController');
const { authenticate } = require('../middleware/auth');

// Group 10 Slice E (G10-39 residual, D-1430): the dead public routes are
// deleted — POST /submit, GET /areas, GET /tiers, and GET /:id had zero UI
// callers (the only client wrappers lived in the deleted
// client/src/api/consulting.js). The live intake is POST
// /consulting/business-launch/submit; the live session list is below.
router.get('/my-sessions', authenticate, consultingController.getUserConsultingSessions);

module.exports = router;
