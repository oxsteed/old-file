'use strict';

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireLenderParticipationCapability } = require('../middleware/requireAccess');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { paymentsLimiter } = require('../middleware/rateLimiter');
const ctrl = require('../controllers/lenderController');

const router = express.Router();
const lender = ctrl.requireLenderEnabledMw;
const participate = requireLenderParticipationCapability;

router.get('/raises', authenticate, lender, participate, ctrl.listRaises);
router.get('/raises/:id', authenticate, lender, participate, ctrl.getRaise);
router.post('/raises/:id/preview-return', authenticate, lender, participate, ctrl.previewReturn);
router.post('/raises/:id/fund', authenticate, lender, participate, rejectImpersonated, paymentsLimiter, ctrl.fundRaise);
router.post('/commitments/:commitmentId/confirm-stripe', authenticate, lender, participate, rejectImpersonated, ctrl.confirmStripeFunding);
router.post('/commitments/:commitmentId/proof', authenticate, lender, participate, ctrl.submitProofFunding);
router.get('/dashboard', authenticate, lender, participate, ctrl.getDashboard);
router.post('/withdrawals', authenticate, lender, participate, rejectImpersonated, paymentsLimiter, ctrl.requestWithdrawal);
router.post('/bank', authenticate, lender, participate, ctrl.linkBank);
router.post('/agreement', authenticate, lender, participate, ctrl.signAgreement);
router.get('/tax-statements/:year', authenticate, lender, participate, ctrl.getTaxStatement);

module.exports = router;