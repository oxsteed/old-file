'use strict';

const express = require('express');
const { authenticate } = require('../middleware/auth');
const { requireLenderParticipationCapability } = require('../middleware/requireAccess');
const { lenderMoneyGate } = require('../middleware/lenderMoneyGate');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { paymentsLimiter } = require('../middleware/rateLimiter');
const upload = require('../middleware/upload');
const validateFileUpload = require('../middleware/validateFileUpload');
const ctrl = require('../controllers/lenderController');

const router = express.Router();
const lender = ctrl.requireLenderEnabledMw;
const participate = requireLenderParticipationCapability;

router.get('/raises', authenticate, lender, participate, ctrl.listRaises);
router.get('/raises/:id', authenticate, lender, participate, ctrl.getRaise);
router.post('/raises/:id/preview-return', authenticate, lender, participate, ctrl.previewReturn);
router.post('/raises/:id/fund', authenticate, lender, ...lenderMoneyGate, rejectImpersonated, paymentsLimiter, ctrl.fundRaise);
router.post(
  '/commitments/:commitmentId/proof',
  authenticate,
  lender,
  ...lenderMoneyGate,
  rejectImpersonated,
  upload.single('file'),
  validateFileUpload,
  ctrl.submitProofFunding,
);
router.get('/dashboard', authenticate, lender, participate, ctrl.getDashboard);
router.post('/withdrawals', authenticate, lender, ...lenderMoneyGate, rejectImpersonated, paymentsLimiter, ctrl.requestWithdrawal);
router.post('/bank/session', authenticate, lender, participate, rejectImpersonated, ctrl.startBankLinkSession);
router.post('/bank/complete', authenticate, lender, participate, rejectImpersonated, ctrl.completeBankLinkSession);
router.post('/bank', authenticate, lender, participate, rejectImpersonated, ctrl.linkBank);
router.get('/agreement', authenticate, lender, participate, ctrl.getAgreement);
router.post('/agreement', authenticate, lender, participate, rejectImpersonated, ctrl.signAgreement);
router.get('/tax-statements/:year', authenticate, lender, participate, ctrl.getTaxStatement);

module.exports = router;