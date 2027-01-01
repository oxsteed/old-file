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
 *   GET /food/admin/funding-instructions
 *     -> OxSteed's per-country funding instructions
 *   POST /food/admin/funding-instructions/stepup-challenges
 *     -> issue the maker's TOTP step-up challenge for an instructions change
 *   POST /food/admin/funding-instructions
 *     -> queues a two-admin approval (202, R-2); the instructions are
 *        published only when a DIFFERENT admin approves in Money Approvals
 *
 * Money-safety: the reserve moves only via Stripe confirm (existing) or a
 * dual-approved admin verify (R-1: maker-checker, fresh step-up, financial
 * grant, audit trail). Publishing the wire instructions is dual-approved
 * the same way (R-2). All writes are idempotent.
 */

const crypto = require('crypto');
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
const { requestMoneyMovementApproval, getLatestDecidedApprovalId } = require('../services/dualApprovalService');
const { sendMoneyMovementGateResult } = require('../utils/dualApprovalHttp');
const { logAdminAction } = require('../services/auditService');

const FUNDING_VERIFY_MOVEMENT = 'restaurant_credit_funding_verify';
const FUNDING_VERIFY_STEPUP = 'restaurant_credit_funding_verify';
const FUNDING_INSTRUCTIONS_MOVEMENT = 'funding_instructions_change';
const FUNDING_INSTRUCTIONS_STEPUP = 'restaurant_funding_instructions_update';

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
      fundingQuotes:path.currencyCode==='USD'?await fundingService.listManualFundingQuotes({restaurantId,operatorUserId:req.user.id}):[],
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

exports.createFundingQuote=async(req,res,next)=>{
 try{
  const restaurantId=parseRestaurantId(req.body?.restaurantId);
  const restaurant=await requireRestaurantAccess(req.user.id,restaurantId);
  require('./foodWalletController').assertWalletOperator(restaurant);
  res.status(201).json({quote:await fundingService.createManualFundingQuote({
   restaurantId,operatorUserId:req.user.id,amountCents:req.body?.amountCents,
   requestId:req.body?.requestId,expectedPricing:req.body?.expectedPricing
  })});
 }catch(err){next(err);}
};

/**
 * POST /food/merchant/credit-approval/funding-proof
 * Restaurant submits proof it paid via OxSteed's manual instructions.
 */
exports.submitFundingProof = async (req, res, next) => {
  try {
    const restaurantId = parseRestaurantId(req.body?.restaurantId);
    await requireRestaurantAccess(req.user.id, restaurantId);
    if (['proofKey','proofStorageKey','proof_key','proof_storage_key','attachmentId'].some(k=>req.body?.[k]!=null)) {
      throw new AppError('Re-select the original proof file and submit it again. Stored attachment keys cannot be accepted.',400,'credit_funding_proof_reupload_required');
    }
    const submission = await fundingService.submitManualFundingProof({
      restaurantId,
      operatorUserId: req.user.id,
      amountCents: req.body?.amountCents,
      currencyCode: req.body?.currencyCode,
      proofUrl: req.body?.proofUrl,
      proofFile: req.file,
      reference: req.body?.reference,
      note: req.body?.note,
      idempotencyKey: req.body?.idempotencyKey,
      fundingQuoteId:req.body?.fundingQuoteId||null,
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

exports.getFundingProofDownload = async (req,res,next) => {
  try {
    res.json(await fundingService.getFundingProofDownload({submissionId:req.params.id}));
  } catch(err) { next(err); }
};

async function loadSubmissionForVerify(rawId) {
  const sid = Number(rawId);
  if (!Number.isSafeInteger(sid) || sid <= 0) {
    throw new AppError('Submission not found', 404, 'credit_funding_submission_not_found');
  }
  const { rows: [submission] } = await pool.query(
    `SELECT s.id,s.restaurant_id,s.amount_cents,s.currency_code,s.status,s.funding_quote_id,s.fee_cents,s.issuable_cents,q.created_at AS quote_created_at,q.expires_at AS quote_expires_at
       FROM restaurant_credit_funding_submissions s LEFT JOIN restaurant_credit_funding_quotes q ON q.id=s.funding_quote_id WHERE s.id = $1`,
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
        rejectionReason,
        req,
      });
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

    const quoteEvidence=submission.funding_quote_id?{
      fundingQuoteId:submission.funding_quote_id,
      feeCents:Number(submission.fee_cents),issuableCents:Number(submission.issuable_cents),
      reviewedTransferAt:fundingService.transferEvidence(submission,{id:submission.funding_quote_id,created_at:submission.quote_created_at,expires_at:submission.quote_expires_at},req.body?.reviewedTransferAt)
    }:{};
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
        ...quoteEvidence,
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
 * Body: { countryCode, currencyCode, instructions, qrUrl?, referenceHint?,
 *         isActive?, reason?, stepupChallengeId, stepupCode }
 *
 * R-2: these are the account details restaurants are told to wire reserve
 * funding to, so a single admin must not be able to rewrite them. The
 * maker (this request) proves a fresh step-up and queues a
 * 'funding_instructions_change' approval (always, regardless of amount);
 * nothing is published until a DIFFERENT admin approves it in Money
 * Approvals, where the executor writes the row inside the decide
 * transaction.
 */
exports.upsertFundingInstructions = async (req, res, next) => {
  try {
    const adminId = req.user?.id;
    if (!adminId) throw new AppError('Unauthorized.', 401, 'unauthorized');
    const proposed = instructionsService.normalizeFundingInstructionsInput({
      countryCode: req.body?.countryCode,
      currencyCode: req.body?.currencyCode,
      instructions: req.body?.instructions,
      qrUrl: req.body?.qrUrl,
      referenceHint: req.body?.referenceHint,
      isActive: req.body?.isActive !== false,
    });
    const reason = String(req.body?.reason || '').trim().slice(0, 500) || null;
    const current = await instructionsService.findFundingInstructions(
      proposed.countryCode,
      proposed.currencyCode
    );

    await verifyStepupChallenge({
      challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
      actorUserId: adminId,
      actionType: FUNDING_INSTRUCTIONS_STEPUP,
      code: req.body?.stepupCode || req.body?.stepup_code,
    });

    // The key binds the exact proposed content and the latest decided
    // request for this country/currency, so a replay never resurrects an
    // old approval for different content, and a change queued after an
    // executed or rejected one (including A -> B -> A) queues afresh.
    const referenceKey = `funding-instructions:${proposed.countryCode}:${proposed.currencyCode}`;
    const contentHash = crypto.createHash('sha256').update(JSON.stringify(proposed)).digest('hex').slice(0, 32);
    const decidedId = await getLatestDecidedApprovalId(FUNDING_INSTRUCTIONS_MOVEMENT, referenceKey);
    const suppliedKey = String(req.get?.('Idempotency-Key') || req.body?.idempotencyKey || '').trim();
    const idempotencyKey = `${suppliedKey || `${referenceKey}:${decidedId}`}:${contentHash}`;

    const gate = await requestMoneyMovementApproval({
      movementType: FUNDING_INSTRUCTIONS_MOVEMENT,
      forceQueue: true,
      referenceKey,
      // A configuration change moves no money; the table requires a
      // positive amount, so 1 is a queue placeholder (same convention as
      // fee_config_change). The approvals UI renders no amount for it.
      amountCents: 1,
      currencyCode: 'USD',
      requestedBy: adminId,
      idempotencyKey,
      payload: { ...proposed, reason, makerAdminId: adminId },
    });
    if (!gate.queued) {
      throw new AppError('Funding instructions change was not queued for dual approval', 500, 'funding_instructions_not_queued');
    }
    if (!gate.replay) {
      await logAdminAction({
        adminId,
        action: 'funding_instructions_change_requested',
        targetType: 'oxsteed_funding_instructions',
        targetId: `${proposed.countryCode}:${proposed.currencyCode}`,
        description: `Queued change to OxSteed funding instructions ${proposed.countryCode}/${proposed.currencyCode} for second-admin approval${reason ? `: ${reason}` : ''}`,
        before: current
          ? { is_active: current.isActive, has_qr: Boolean(current.qrUrl) }
          : null,
        after: {
          status: 'pending_approval',
          approval_id: gate.approval?.id || null,
          is_active: proposed.isActive,
          has_qr: Boolean(proposed.qrUrl),
        },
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
 * POST /food/admin/funding-instructions/stepup-challenges
 * Issue the maker's step-up challenge for a funding-instructions change.
 */
exports.issueFundingInstructionsStepupChallenge = async (req, res, next) => {
  try {
    const adminId = req.user?.id;
    if (!adminId) throw new AppError('Unauthorized.', 401, 'unauthorized');
    const { challenge, delivery } = await issueStepupChallenge({
      actorUserId: adminId,
      actorEmail: req.user?.email,
      actionType: FUNDING_INSTRUCTIONS_STEPUP,
      amountCents: 1,
    });
    res.status(201).json({
      challenge: { id: challenge.id, method: challenge.method, expiresAt: challenge.expiresAt },
      delivery,
    });
  } catch (err) {
    next(err);
  }
};
