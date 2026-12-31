'use strict';

const flags = require('../services/lender/flags');
const raiseService = require('../services/lender/raiseService');
const fundingService = require('../services/lender/fundingService');
const dashboardService = require('../services/lender/dashboardService');
const withdrawalService = require('../services/lender/withdrawalService');
const inviteService = require('../services/lender/inviteService');
const { presentLenderProfile } = require('../services/lender/profilePresentation');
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

function canResumeLenderPayment(raise, commitment) {
  if (!raise || raise.status !== 'open'
    || (raise.deadline_at && new Date(raise.deadline_at) <= new Date())) return false;
  if (['reserved', 'pending_payment'].includes(commitment.status)) {
    // Capacity is already reserved for this exact commitment. It would
    // be incorrect to compare its amount against unreserved capacity.
    return true;
  }
  // Older failed rows may no longer hold a reservation. Preserve the
  // original fresh capacity/terms check on their existing payment intent;
  // do not create a new intent for an unreserved failed commitment.
  if (commitment.status !== 'failed' || !commitment.stripe_payment_intent_id) return false;
  return computeLenderInterestOnlyReturn({
    principalCents: Number(commitment.amount_cents),
    annualRateBps: Number(raise.annual_rate_bps),
    termMonths: Number(raise.term_months),
    payoutIntervalMonths: Number(commitment.payout_interval_months),
    interestStartDate: new Date().toISOString().slice(0, 10),
    remainingRaiseCents: Number(raise.goal_cents) - Number(raise.funded_cents) - Number(raise.reserved_cents),
    minimumSliceCents: raise.minimum_slice_cents != null ? Number(raise.minimum_slice_cents) : null,
  }).ok;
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
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      throw new AppError('amountCents must be a positive integer.', 400, 'validation_failed');
    }
    if (!Number.isSafeInteger(payoutIntervalMonths) || payoutIntervalMonths <= 0) {
      throw new AppError('payoutIntervalMonths is invalid for this raise.', 400, 'validation_failed');
    }
    // reserveSlice first checks the exact scoped idempotent intent and
    // applies all capacity/term/schedule checks to new reservations under
    // the raise row lock. The pre-read is only the existing visibility gate.
    let commitment = await fundingService.reserveSlice({
      raiseId,
      lenderUserId: req.user.id,
      amountCents,
      payoutIntervalMonths,
      paymentMethod,
      idempotencyKey: String(idempotencyKey),
    });
    let payment = null;
    if (['card', 'ach'].includes(commitment.payment_method)
      && ['reserved', 'pending_payment', 'failed'].includes(commitment.status)) {
      const currentRaise = await raiseService.getRaiseForLender(raiseId);
      if (canResumeLenderPayment(currentRaise, commitment)) {
        if (commitment.stripe_payment_intent_id) {
          if (!process.env.STRIPE_SECRET_KEY) {
            throw new AppError('Card and ACH funding are not configured.', 503, 'lender_stripe_unavailable');
          }
          const stripe = require('../practice/stripeClient.js').getStripeClient();
          const existingPi = await stripe.paymentIntents.retrieve(commitment.stripe_payment_intent_id);
          if (existingPi.id !== commitment.stripe_payment_intent_id
            || existingPi.amount !== Number(commitment.amount_cents)
            || existingPi.currency !== 'usd'
            || existingPi.metadata?.lender_commitment_id !== String(commitment.id)
            || existingPi.metadata?.lender_user_id !== String(commitment.lender_user_id)
            || existingPi.metadata?.lender_payment_method !== commitment.payment_method) {
            throw new AppError('Existing funding payment could not be verified.', 409, 'lender_funding_payment_mismatch');
          }
          // A completed, processing or cancelled provider intent is not
          // another payable request; let the recorded commitment status and
          // existing webhook lifecycle remain authoritative.
          if (['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(existingPi.status)) {
            payment = {
              clientSecret: existingPi.client_secret,
              paymentIntentId: existingPi.id,
            };
          }
        } else {
          // The provider helper's original per-commitment/method key is
          // unchanged, so concurrent retry of an unattached reservation
          // uses the same payment intent creation request.
          payment = await createCardOrAchPaymentIntent({
            amountCents: Number(commitment.amount_cents),
            lenderUserId: commitment.lender_user_id,
            commitmentId: commitment.id,
            method: commitment.payment_method,
          });
          if (typeof payment?.paymentIntentId !== 'string' || !payment.paymentIntentId) {
            throw new AppError('Funding payment could not be verified.', 409, 'lender_funding_payment_mismatch');
          }
          const attached = await fundingService.attachStripePayment({
            commitmentId: commitment.id,
            lenderUserId: commitment.lender_user_id,
            stripePaymentIntentId: payment.paymentIntentId,
          });
          if (!attached) {
            throw new AppError('Funding status changed; refresh before continuing.', 409, 'lender_funding_state_changed');
          }
          commitment = attached;
        }
      }
    }
    // Terminal commitments, closed raises and expired funding windows can
    // be replayed as recorded, without opening another payment lifecycle.
    res.status(201).json({ commitment:require('../services/lender/proofUploadService').presentCommitment(commitment), payment });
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
    res.json({ commitment:proofUpload.presentCommitment(commitment) });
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
    res.json({ profile: presentLenderProfile(profile) });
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
    res.json({ profile: presentLenderProfile(profile) });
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

// #41 (D-1575): the server pins the agreement version and document hash
// and records IP and user agent as signing evidence.
function getAgreement(_req, res) {
  res.json({ agreement: require('../services/lender/agreement').currentAgreement() });
}

async function signAgreement(req, res, next) {
  try {
    const result = await require('../services/lender/agreement').signAgreement({
      userId: req.user.id,
      agreementVersion: req.body?.agreementVersion,
      documentHash: req.body?.documentHash,
      ip: req.ip || null,
      userAgent: req.get('User-Agent') || null,
    });
    res.json({ profile: presentLenderProfile(result.profile), replayed: result.replayed });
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
  getAgreement,
  signAgreement,
};