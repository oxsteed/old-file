'use strict';

/**
 * Restaurant credit approval funding endpoints.
 *
 * Approval isn't complete until the reserve is funded. These endpoints wire
 * the funding step into the approval flow:
 *
 *  Merchant:
 *   GET  /food/merchant/credit-approval/funding-path
 *     -> { method: 'stripe' } or { method: 'manual', instructions }
 *   POST /food/merchant/credit-approval/funding-proof
 *     -> submit proof of manual payment (idempotent)
 *
 *  Admin:
 *   GET  /food/admin/credit-funding/submissions
 *     -> pending manual funding submissions (review queue)
 *   POST /food/admin/credit-funding/stepup-challenges
 *     -> issue the maker's TOTP step-up challenge, bound to the submission
 *   POST /food/admin/credit-funding/submissions/:id/verify
 *     -> { approve: true } queues a two-admin money-movement approval
 *        (202); the reserve is credited and funding_status flips to
 *        'funded' only when a DIFFERENT admin approves it in Money
 *        Approvals. { approve: false } rejects with a reason (no money
 *        moves).
 *   GET/POST/PUT /food/admin/funding-instructions
 *     -> CRUD for OxSteed's per-country funding instructions
 *
 * Money-safety: the reserve moves only via Stripe confirm (existing) or a
 * dual-approved admin verify (R-1: maker-checker, fresh step-up, financial
 * grant, audit trail). All writes are idempotent.
 */

const { AppError } = require('../middleware/errorHandler');
const pool = require('../db');
// Canonical restaurant access gate (analytics scope model, Phase 1 Item 6).
// Replaces the former local requireRestaurantAccess copy: same ownership
// CASE (exposed as both effective_role and the operator_role alias this
// module historically used), same 404. Callers pre-validate the id via
// parseRestaurantId, so no fast-fail guard is needed.
const { resolveRestaurantAccess: requireRestaurantAccess } = require('../services/scopeModel');
const fundingService = require('../services/restaurantCreditFundingService');
const instructionsService = require('../services/oxsteedFundingInstructionsService');
const { issueStepupChallenge, verifyStepupChallenge } = require('../services/stepupChallengeService');
const { requestMoneyMovementApproval } = require('../services/dualApprovalService');
const { sendMoneyMovementGateResult } = require('../utils/dualApprovalHttp');
const { logAdminAction } = require('../services/auditService');

const FUNDING_VERIFY_MOVEMENT = 'restaurant_credit_funding_verify';
const FUNDING_VERIFY_STEPUP = 'restaurant_credit_funding_verify';

function parseRestaurantId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  }
  return id;
}

/**
 * GET /food/merchant/credit-approval/funding-path
 * Which funding method this restaurant uses (Stripe vs manual instructions).
 */
exports.getFundingPath = async (req, res, next) => {
  try {
    const restaurantId = parseRestaurantId(req.query.restaurantId || req.body?.restaurantId);
    await requireRestaurantAccess(req.user.id, restaurantId);
    const path = await fundingService.determineFundingPath({ restaurantId });

    // Include the approval's current funding status so the UI knows where
    // the restaurant stands.
    const { rows: [approval] } = await pool.query(
      `SELECT status, funding_method, funding_status, funded_at
         FROM restaurant_credit_approvals WHERE restaurant_id = $1 LIMIT 1`,
      [restaurantId]
    );

    res.json({
      fundingPath: path,
      approval: approval
        ? {
            status: approval.status,
            fundingMethod: approval.funding_method,
            fundingStatus: approval.funding_status,
            fundedAt: approval.funded_at,
          }
        : null,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /food/merchant/credit-approval/funding-proof
 * Restaurant submits proof it paid via OxSteed's manual instructions.
 */
exports.submitFundingProof = async (req, res, next) => {
  try {
    const restaurantId = parseRestaurantId(req.body?.restaurantId);
    await requireRestaurantAccess(req.user.id, restaurantId);
    const submission = await fundingService.submitManualFundingProof({
      restaurantId,
      operatorUserId: req.user.id,
      amountCents: req.body?.amountCents,
      currencyCode: req.body?.currencyCode,
      proofUrl: req.body?.proofUrl,
      reference: req.body?.reference,
      note: req.body?.note,
      idempotencyKey: req.body?.idempotencyKey,
    });
    res.status(201).json({ submission });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /food/admin/credit-funding/submissions
 * Admin review queue for manual funding proofs.
 */
exports.listFundingSubmissions = async (req, res, next) => {
  try {
    const submissions = await fundingService.listPendingFundingSubmissions({
      limit: req.query.limit,
    });
    res.json({ submissions });
  } catch (err) {
    next(err);
  }
};

async function loadSubmissionForVerify(rawId) {
  const sid = Number(rawId);
  if (!Number.isSafeInteger(sid) || sid <= 0) {
    throw new AppError('Submission not found', 404, 'credit_funding_submission_not_found');
  }
  const { rows: [submission] } = await pool.query(
    `SELECT id, restaurant_id, amount_cents, currency_code, status
       FROM restaurant_credit_funding_submissions WHERE id = $1`,
    [sid]
  );
  if (!submission) {
    throw new AppError('Submission not found', 404, 'credit_funding_submission_not_found');
  }
  const amountCents = Number(submission.amount_cents);
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new AppError('Submission has no amount to bind the approval to', 409, 'credit_funding_amount_invalid');
  }
  return { ...submission, amountCents };
}

/**
 * POST /food/admin/credit-funding/stepup-challenges
 * Issue the maker's step-up challenge for verifying a funding submission.
 * Bound to the submission's amount so a challenge issued for one
 * submission cannot approve another.
 */
exports.issueVerifyStepupChallenge = async (req, res, next) => {
  try {
    const adminId = req.user?.id;
    if (!adminId) throw new AppError('Unauthorized.', 401, 'unauthorized');
    const submissionId = req.body?.submissionId ?? req.body?.submission_id;
    if (submissionId === undefined || submissionId === null || String(submissionId).trim() === '') {
      throw new AppError('Submission id is required.', 400, 'credit_funding_submission_id_required');
    }
    const submission = await loadSubmissionForVerify(submissionId);
    const { challenge, delivery } = await issueStepupChallenge({
      actorUserId: adminId,
      actorEmail: req.user?.email,
      actionType: FUNDING_VERIFY_STEPUP,
      amountCents: submission.amountCents,
      currencyCode: submission.currency_code || 'USD',
    });
    res.status(201).json({
      challenge: { id: challenge.id, method: challenge.method, expiresAt: challenge.expiresAt },
      delivery,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /food/admin/credit-funding/submissions/:id/verify
 * Admin verifies (or rejects) a manual funding proof.
 * Body: { approve: boolean, rejectionReason?: string, stepupChallengeId,
 *         stepupCode }
 *
 * R-1: approving credits restaurant_credit_reserves, so it is a
 * maker-checker money movement. The maker (this request) proves a fresh
 * amount-bound step-up and queues the approval (always, regardless of
 * amount); nothing moves until a different admin approves it in Money
 * Approvals, where the 'restaurant_credit_funding_verify' executor runs
 * verifyManualFunding. Rejecting moves no money and executes directly.
 */
exports.verifyFundingSubmission = async (req, res, next) => {
  try {
    const adminId = req.user?.id;
    if (!adminId) throw new AppError('Unauthorized.', 401, 'unauthorized');
    const approve = req.body?.approve === true;
    const rejectionReason = String(req.body?.rejectionReason || '').trim();
    if (!approve && !rejectionReason) {
      throw new AppError('A rejection reason is required', 400, 'credit_funding_rejection_reason_required');
    }
    const submission = await loadSubmissionForVerify(req.params.id);

    if (!approve) {
      const result = await fundingService.verifyManualFunding({
        submissionId: submission.id,
        adminUserId: adminId,
        approve: false,
      });
      if (!result.replayed) {
        await logAdminAction({
          adminId,
          action: 'restaurant_credit_funding_rejected',
          targetType: 'restaurant_credit_funding_submission',
          targetId: String(submission.id),
          description: `Rejected manual credit funding submission ${submission.id} for restaurant ${submission.restaurant_id}: ${rejectionReason.slice(0, 500)}`,
          before: { status: 'pending' },
          after: { status: 'rejected', amount_cents: submission.amountCents },
          req,
          throwOnError: true,
        });
      }
      return res.json(result);
    }

    if (submission.status !== 'pending') {
      return res.json(await fundingService.verifyManualFunding({
        submissionId: submission.id,
        adminUserId: adminId,
        approve: false,
      }));
    }

    await verifyStepupChallenge({
      challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
      actorUserId: adminId,
      actionType: FUNDING_VERIFY_STEPUP,
      code: req.body?.stepupCode || req.body?.stepup_code,
      expectedAmountCents: submission.amountCents,
    });

    const gate = await requestMoneyMovementApproval({
      movementType: FUNDING_VERIFY_MOVEMENT,
      forceQueue: true,
      referenceKey: `restaurant-credit-funding:${submission.id}`,
      amountCents: submission.amountCents,
      currencyCode: submission.currency_code || 'USD',
      requestedBy: adminId,
      idempotencyKey: req.get?.('Idempotency-Key') || req.body?.idempotencyKey || `restaurant-credit-funding-verify:${submission.id}`,
      payload: {
        submissionId: submission.id,
        restaurantId: submission.restaurant_id,
        amountCents: submission.amountCents,
        currencyCode: submission.currency_code || 'USD',
        makerAdminId: adminId,
      },
    });
    if (!gate.queued) {
      throw new AppError('Funding verification was not queued for dual approval', 500, 'credit_funding_not_queued');
    }
    if (!gate.replay) {
      await logAdminAction({
        adminId,
        action: 'restaurant_credit_funding_verify_requested',
        targetType: 'restaurant_credit_funding_submission',
        targetId: String(submission.id),
        description: `Queued manual credit funding submission ${submission.id} (${submission.amountCents} ${submission.currency_code}) for restaurant ${submission.restaurant_id} for second-admin approval`,
        before: { status: 'pending' },
        after: { status: 'pending_approval', approval_id: gate.approval?.id || null, amount_cents: submission.amountCents },
        req,
        throwOnError: true,
      });
    }
    return sendMoneyMovementGateResult(res, gate);
  } catch (err) {
    next(err);
  }
};

/**
 * GET /food/admin/funding-instructions
 */
exports.listFundingInstructions = async (req, res, next) => {
  try {
    const instructions = await instructionsService.listFundingInstructions({
      activeOnly: req.query.activeOnly === 'true',
    });
    res.json({ instructions });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /food/admin/funding-instructions
 */
exports.upsertFundingInstructions = async (req, res, next) => {
  try {
    const instructions = await instructionsService.upsertFundingInstructions({
      countryCode: req.body?.countryCode,
      currencyCode: req.body?.currencyCode,
      instructions: req.body?.instructions,
      qrUrl: req.body?.qrUrl,
      referenceHint: req.body?.referenceHint,
      isActive: req.body?.isActive !== false,
      adminUserId: req.user.id,
    });
    res.json({ instructions });
  } catch (err) {
    next(err);
  }
};
