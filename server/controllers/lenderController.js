'use strict';

const flags = require('../services/lender/flags');
const raiseService = require('../services/lender/raiseService');
const fundingService = require('../services/lender/fundingService');
const dashboardService = require('../services/lender/dashboardService');
const withdrawalService = require('../services/lender/withdrawalService');
const inviteService = require('../services/lender/inviteService');
const { computeLenderInterestOnlyReturn } = require('../validation/lenderInterestOnlyReturn');
const { createCardOrAchPaymentIntent } = require('../services/lender/stripeFunding');
const AppError = require('../utils/appError');

function requireLenderEnabledMw(req, _res, next) {
  try {
    flags.requireLenderEnabled(req.user?.id);
    next();
  } catch (err) {
    next(err);
  }
}

async function listRaises(req, res, next) {
  try {
    const rows = await raiseService.listOpenRaises();
    res.json({ raises: rows });
  } catch (err) { next(err); }
}

async function getRaise(req, res, next) {
  try {
    const row = await raiseService.getRaiseForLender(req.params.id);
    if (!row) throw new AppError('Raise not found.', 404, 'not_found');
    res.json({ raise: row });
  } catch (err) { next(err); }
}

async function previewReturn(req, res, next) {
  try {
    const raise = await raiseService.getRaiseForLender(req.params.id);
    if (!raise) throw new AppError('Raise not found.', 404, 'not_found');
    const principalCents = Number(req.body?.amountCents);
    const payoutIntervalMonths = Number(req.body?.payoutIntervalMonths);
    const remaining = Number(raise.goal_cents) - Number(raise.funded_cents) - Number(raise.reserved_cents);
    const result = computeLenderInterestOnlyReturn({
      principalCents,
      annualRateBps: Number(raise.annual_rate_bps),
      termMonths: Number(raise.term_months),
      payoutIntervalMonths,
      interestStartDate: req.body?.interestStartDate || new Date().toISOString().slice(0, 10),
      remainingRaiseCents: remaining,
      minimumSliceCents: raise.minimum_slice_cents != null ? Number(raise.minimum_slice_cents) : null,
    });
    res.json(result);
  } catch (err) { next(err); }
}

async function fundRaise(req, res, next) {
  try {
    const raiseId = req.params.id;
    const raise = await raiseService.getRaiseForLender(raiseId);
    if (!raise) throw new AppError('Raise not found.', 404, 'not_found');
    const amountCents = Number(req.body?.amountCents);
    const payoutIntervalMonths = Number(req.body?.payoutIntervalMonths);
    const paymentMethod = String(req.body?.paymentMethod || '').toLowerCase();
    const idempotencyKey = req.headers['idempotency-key'] || req.body?.idempotencyKey;
    if (!idempotencyKey) throw new AppError('Idempotency-Key is required.', 400, 'idempotency_required');
    if (!['card', 'ach', 'proof'].includes(paymentMethod)) {
      throw new AppError('paymentMethod must be card, ach, or proof.', 400, 'validation_failed');
    }
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      throw new AppError('amountCents must be a positive integer.', 400, 'validation_failed');
    }
    if (!Number.isInteger(payoutIntervalMonths) || payoutIntervalMonths <= 0 || payoutIntervalMonths > Number(raise.term_months)) {
      throw new AppError('payoutIntervalMonths is invalid for this raise.', 400, 'validation_failed');
    }
    const remaining = Number(raise.goal_cents) - Number(raise.funded_cents) - Number(raise.reserved_cents);
    const scheduleCheck = computeLenderInterestOnlyReturn({
      principalCents: amountCents,
      annualRateBps: Number(raise.annual_rate_bps),
      termMonths: Number(raise.term_months),
      payoutIntervalMonths,
      interestStartDate: new Date().toISOString().slice(0, 10),
      remainingRaiseCents: remaining,
      minimumSliceCents: raise.minimum_slice_cents != null ? Number(raise.minimum_slice_cents) : null,
    });
    if (!scheduleCheck.ok) {
      throw new AppError(scheduleCheck.error || 'Invalid funding parameters.', 400, 'validation_failed');
    }
    const commitment = await fundingService.reserveSlice({
      raiseId,
      lenderUserId: req.user.id,
      amountCents,
      payoutIntervalMonths,
      paymentMethod,
      idempotencyKey: String(idempotencyKey),
    });
    let payment = null;
    if (paymentMethod === 'card' || paymentMethod === 'ach') {
      if (
        commitment.stripe_payment_intent_id
        && ['reserved', 'pending_payment', 'failed'].includes(commitment.status)
        && process.env.STRIPE_SECRET_KEY
      ) {
        const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
        const existingPi = await stripe.paymentIntents.retrieve(commitment.stripe_payment_intent_id);
        payment = {
          clientSecret: existingPi.client_secret,
          paymentIntentId: existingPi.id,
        };
      } else {
        payment = await createCardOrAchPaymentIntent({
          amountCents,
          lenderUserId: req.user.id,
          commitmentId: commitment.id,
          method: paymentMethod,
        });
        await fundingService.attachStripePayment({
          commitmentId: commitment.id,
          lenderUserId: req.user.id,
          stripePaymentIntentId: payment.paymentIntentId,
        });
      }
    }
    res.status(201).json({ commitment, payment });
  } catch (err) { next(err); }
}

async function submitProofFunding(req, res, next) {
  try {
    const proofReference = String(req.body?.proofReference || req.body?.reference || '').trim().slice(0, 200);
    const proofUpload = require('../services/lender/proofUploadService');
    const commitment = await proofUpload.attachProofToCommitment({
      commitmentId: req.params.commitmentId,
      lenderUserId: req.user.id,
      file: req.file,
      proofReference: proofReference || null,
    });
    res.json({ commitment });
  } catch (err) { next(err); }
}

async function getDashboard(req, res, next) {
  try {
    const dashboard = await dashboardService.getDashboard(req.user.id);
    res.json(dashboard);
  } catch (err) { next(err); }
}

async function requestWithdrawal(req, res, next) {
  try {
    const idempotencyKey = req.headers['idempotency-key'] || req.body?.idempotencyKey;
    if (!idempotencyKey) throw new AppError('Idempotency-Key is required.', 400, 'idempotency_required');
    const row = await withdrawalService.requestWithdrawal({
      lenderUserId: req.user.id,
      commitmentId: req.body?.commitmentId || null,
      kind: req.body?.kind || 'early',
      amountCents: Number(req.body?.amountCents),
      idempotencyKey: String(idempotencyKey),
    });
    res.status(201).json({ withdrawal: row });
  } catch (err) { next(err); }
}

async function startBankLinkSession(req, res, next) {
  try {
    const bankLinkService = require('../services/lender/bankLinkService');
    const session = await bankLinkService.createFinancialConnectionsSession({ userId: req.user.id });
    res.json(session);
  } catch (err) { next(err); }
}

async function completeBankLinkSession(req, res, next) {
  try {
    const bankLinkService = require('../services/lender/bankLinkService');
    const profile = await bankLinkService.completeFinancialConnectionsLink({
      userId: req.user.id,
      sessionId: String(req.body?.sessionId || ''),
    });
    res.json({ profile });
  } catch (err) { next(err); }
}

async function linkBank(req, res, next) {
  try {
    if (process.env.STRIPE_SECRET_KEY) {
      throw new AppError('Use the secure bank linking flow.', 400, 'lender_bank_link_session_required');
    }
    const profile = await inviteService.linkBankAccount({
      userId: req.user.id,
      label: req.body?.label,
      lastFour: req.body?.lastFour,
    });
    res.json({ profile });
  } catch (err) { next(err); }
}

async function getTaxStatement(req, res, next) {
  try {
    const taxYear = Number(req.params.year);
    if (!Number.isInteger(taxYear) || taxYear < 2000 || taxYear > 2100) {
      throw new AppError('tax year must be a valid calendar year.', 400, 'validation_failed');
    }
    const statement = await dashboardService.getTaxStatementForYear({
      userId: req.user.id,
      taxYear,
    });
    res.json({ statement });
  } catch (err) { next(err); }
}

async function signAgreement(req, res, next) {
  try {
    const version = String(req.body?.agreementVersion || 'lender-agreement-1');
    const db = require('../db');
    const { rows } = await db.query(
      `UPDATE lender_profiles
          SET agreement_version = $2,
              agreement_signed_at = NOW(),
              status = CASE WHEN bank_account_linked_at IS NOT NULL THEN 'active' ELSE status END,
              updated_at = NOW()
        WHERE user_id = $1
        RETURNING *`,
      [req.user.id, version],
    );
    const { recordLenderAudit } = require('../services/lender/audit');
    await recordLenderAudit(null, {
      eventType: 'lender_agreement_signed',
      entityType: 'lender_profile',
      entityId: req.user.id,
      actorUserId: req.user.id,
      payload: { agreementVersion: version },
    });
    res.json({ profile: rows[0] });
  } catch (err) { next(err); }
}

module.exports = {
  requireLenderEnabledMw,
  listRaises,
  getRaise,
  previewReturn,
  fundRaise,
  submitProofFunding,
  getDashboard,
  requestWithdrawal,
  startBankLinkSession,
  completeBankLinkSession,
  linkBank,
  getTaxStatement,
  signAgreement,
};