'use strict';

/**
 * Dual-approval executors for the five money rails (ADM-016).
 *
 * Each executor re-runs the rail's money movement after the second admin
 * approves. Executors are idempotent: they replay the same idempotency keys
 * the maker used, so a crash between execution and the decision commit (or
 * a retried approval) cannot double-move money. Requires inside executor
 * bodies are lazy so this module never creates a load-time require cycle.
 */

const { registerMoneyMovementExecutor } = require('./dualApprovalService');
const { logAdminAction } = require('./auditService');
const logger = require('../utils/logger');
const AppError = require('../utils/appError');

let registered = false;

/**
 * The Money Approvals route lets an admin holding manage_financials OR
 * issue_refunds decide any queued item. The rails below change who can
 * receive money (funding instructions, payout destination, credit
 * eligibility), so the checker must hold manage_financials (or be a
 * super-admin) specifically. Enforced here, in the decide transaction, so
 * the check cannot be bypassed by a route that skips the grant middleware.
 */
async function assertFinancialChecker(client, approverId) {
  const { rows } = await client.query(
    'SELECT role FROM users WHERE id = $1 AND deleted_at IS NULL',
    [approverId]
  );
  const role = rows[0]?.role;
  if (role === 'super_admin') return;
  if (role === 'admin') {
    const { hasGlobalGrant } = require('../middleware/adminAuth');
    if (await hasGlobalGrant(approverId, 'manage_financials')) return;
  }
  throw new AppError(
    'Approving this change requires the manage_financials grant',
    403,
    'checker_financial_grant_required'
  );
}

function registerMoneyMovementExecutors() {
  if (registered) return;
  registered = true;

  // ── fee_config_change: Nov 2 admin-ops audit item 12. A fee change moves
  // no money itself, so it bypasses the dollar threshold by design: every
  // fee change queues. The executor applies the queued key/reset through
  // the fee controller, inside the decide transaction.
  registerMoneyMovementExecutor('fee_config_change', async (args) => {
    const { executeFeeConfigChange } = require('../controllers/feeConfigController');
    return executeFeeConfigChange(args);
  });

  registerMoneyMovementExecutor('food_refund', async ({ payload, client }) => {
    const { executeFoodOrderRefund } = require('../controllers/adminFoodOrdersController');
    return executeFoodOrderRefund(client, {
      req: { user: { id: payload.makerAdminId }, ip: null }, orderId: payload.orderId,
      requestedAmount: payload.amountCents, reason: payload.reason, skipDualApproval: true,
      expectedRefundedCents: payload.expectedRefundedCents,
    });
  });

  registerMoneyMovementExecutor('agent_food_refund', async ({ payload, client }) => {
    const { executeAgentFoodRefund, notifyAgentFoodRefund } = require('../controllers/agentFoodRefundActions');
    const result = await executeAgentFoodRefund(client, {
      req: { user: { id: payload.makerAdminId }, ip: null }, orderId: payload.orderId,
      reason: payload.reason, skipDualApproval: true, expectedAmountCents: payload.expectedAmountCents,
      requestIdempotencyKey: `agent-food-refund:${payload.orderId}`,
    });
    const summary = { orderId: payload.orderId, refunded: true, alreadyRefunded: result.replayed };
    Object.defineProperty(summary, 'afterCommit', { value: () => notifyAgentFoodRefund(result, payload.orderId) });
    return summary;
  });

  // ── job_refund: manual job refunds (superAdminController.issueManualRefund)
  registerMoneyMovementExecutor('job_refund', async ({ payload, approverId,approval }) => {
    const { processPaymentRefund } = require('./paymentRefundService');
    const result = await processPaymentRefund({
      paymentId: payload.paymentId,
      requestedAmountCents: payload.amountCents,
      fullRefund: payload.fullRefund === true,
      reason: payload.reason,
      actorUserId: payload.makerAdminId,
      requestId: payload.requestId,
      skipDualApproval: true,movementApprovalId:approval.id,expectedApprovedCents:Number(approval.amount_cents),
    });
    const refundCents = Number(result.attempt?.amount_cents);
    if(result.attempt?.status!=='succeeded')return {refundId:result.attempt?.stripe_refund_id||null,refundAttemptStatus:result.attempt?.status,refundAttemptId:result.attempt?.id,refundCents,paymentId:payload.paymentId,requestId:payload.requestId};
    try {
      await logAdminAction({
        adminId: approverId,
        action: 'manual_refund_issued',
        targetType: 'payment',
        targetId: String(payload.paymentId),
        description:
          `Dual-approved manual refund for job ${payload.jobId}: ${payload.reason} ` +
          `(requested by ${payload.makerAdminId}, approved by ${approverId})`,
        before: { status: 'pending_approval' },
        after: {
          refund_cents: refundCents,
          stripe_refund_id: result.attempt?.stripe_refund_id || null,
          request_id: payload.requestId,
          requested_by: payload.makerAdminId,
          approved_by: approverId,
        },
      });
    } catch (e) {
      logger.error('job_refund executor audit write failed AFTER refund issued', {
        paymentId: payload.paymentId,
        approverId,
        error: e.message,
      });
    }
    return {
      refundId: result.attempt?.stripe_refund_id || null,
      refundCents,
      paymentId: payload.paymentId,
      requestId: payload.requestId,refundAttemptStatus:result.attempt?.status,refundAttemptId:result.attempt?.id,
    };
  });

  // ── marketplace_refund: admin marketplace order refunds
  registerMoneyMovementExecutor('marketplace_refund', async ({ approval, payload, approverId }) => {
    const { processMarketplaceRefund } = require('./marketplaceRefundService');
    // The approval row is the authority, not the payload alone:
    // it must name this order and this maker, and the checker
    // must differ from the maker. The service re-checks the
    // approved total (cash plus bonus share) under the order
    // lock before reserving or calling Stripe.
    if (!payload.orderId
      || String(approval?.reference_key || '') !== `order:${payload.orderId}`
      || String(payload.makerAdminId || '') !== String(approval?.requested_by || '')
      || String(approverId) === String(approval?.requested_by || '')) {
      const err = new Error('Marketplace refund approval does not match this order');
      err.status = 409; err.code = 'refund_approval_mismatch';
      throw err;
    }
    const result = await processMarketplaceRefund({
      orderId: payload.orderId,
      requestedAmountCents: payload.requestedAmountCents,
      fullRefund: payload.fullRefund === true,
      reason: payload.reason,
      actorUserId: payload.makerAdminId,
      requestId: payload.requestId,
      skipDualApproval: true,
      expectedRefund: {
        cashAmountCents: payload.cashAmountCents,
        bonusShareMinor: payload.bonusShareMinor,
        bonusPaidMinor: payload.bonusPaidMinor,
        alreadyRefundedCents: payload.alreadyRefundedCents,
        totalApprovalCents: payload.totalApprovalCents,
      },
      approvalExecution: {
        amountCents: Number(approval.amount_cents),
        referenceKey: approval.reference_key,
        requestedBy: approval.requested_by,
        approverId,
      },
    });
    try {
      await logAdminAction({
        adminId: approverId,
        action: 'marketplace_refund_issued',
        targetType: 'marketplace_order',
        targetId: String(payload.orderId),
        description:
          `Dual-approved marketplace refund for order ${payload.orderId}: ${payload.reason} ` +
          `(requested by ${payload.makerAdminId}, approved by ${approverId})`,
        before: { status: 'pending_approval' },
        after: {
          refund_cents: Number(result.refund?.amount_cents),
          bonus_share_minor: Number(result.bonusShareMinor || 0),
          total_approved_cents: Number(result.totalApprovalCents || result.refund?.amount_cents),
          stripe_refund_id: result.refund?.provider_refund_id || null,
          requested_by: payload.makerAdminId,
          approved_by: approverId,
        },
      });
    } catch (e) {
      logger.error('marketplace_refund executor audit write failed AFTER refund issued', {
        orderId: payload.orderId,
        approverId,
        error: e.message,
      });
    }
    return {
      refundId: result.refund?.provider_refund_id || null,
      refundCents: Number(result.refund?.amount_cents),
      bonusShareMinor: Number(result.bonusShareMinor || 0),
      totalApprovalCents: Number(result.totalApprovalCents || result.refund?.amount_cents),
      orderId: payload.orderId,
    };
  });

  // ── dispute_refund: dispute resolutions that refund the customer
  registerMoneyMovementExecutor('dispute_refund', async ({ payload, approverId }) => {
    const disputeAdminController = require('../controllers/disputeAdminController');
    const outcome = await disputeAdminController.executeDisputeResolution({
      disputeId: payload.disputeId,
      resolution: payload.resolution,
      refundCents: payload.refundCents,
      notes: payload.notes,
      resolutionSummary: payload.resolutionSummary || null,
      adminId: payload.makerAdminId,
      paymentId: payload.paymentId,
      skipDualApproval: true,
    });
    if (outcome.dualApproval || outcome.reconciliationPending) {
      throw new Error('Dispute refund executor did not complete the resolution.');
    }
    try {
      await logAdminAction({
        adminId: approverId,
        action: 'dispute_refund_dual_approved',
        targetType: 'dispute',
        targetId: String(payload.disputeId),
        description:
          `Dual-approved dispute ${payload.disputeId} resolution (${payload.resolution}) ` +
          `with ${payload.refundCents}c refund (requested by ${payload.makerAdminId}, approved by ${approverId})`,
        before: { status: 'pending_approval' },
        after: { status: 'resolved', resolution: payload.resolution, approved_by: approverId },
      });
    } catch (e) {
      logger.error('dispute_refund executor audit write failed', {
        disputeId: payload.disputeId,
        approverId,
        error: e.message,
      });
    }
    return {
      disputeId: payload.disputeId,
      resolution: payload.resolution,
      refundCents: payload.refundCents,
    };
  });

  // ── restaurant_payout: restaurant wallet-earnings payouts
  registerMoneyMovementExecutor('restaurant_payout', async ({ payload, approverId }) => {
    const payoutService = require('./restaurantPayoutService');
    const payout = await payoutService.approvePayout({
      payoutId: payload.payoutId,
      adminUserId: approverId,
      reviewNote: payload.reviewNote || null,
    });
    try {
      await logAdminAction({
        adminId: approverId,
        action: 'restaurant_payout_dual_approved',
        targetType: 'restaurant_payout',
        targetId: String(payload.payoutId),
        description:
          `Dual-approved restaurant payout ${payload.payoutId} ` +
          `(requested by ${payload.makerAdminId}, approved by ${approverId})`,
        before: { status: 'pending_approval' },
        after: { status: payout?.status || 'approved', approved_by: approverId },
      });
    } catch (e) {
      logger.error('restaurant_payout executor audit write failed', {
        payoutId: payload.payoutId,
        approverId,
        error: e.message,
      });
    }
    return { payoutId: payload.payoutId, status: payout?.status || 'approved' };
  });

  // ── invest_distribution: R-1 (PR #804). A single admin must not be
  // able to mint arbitrary Credit through distributions: the maker
  // queues (forceQueue) and only a different admin approves. The
  // executor runs recordDistribution, which re-validates the position
  // and the proceeds cap inside its own transaction; the journal load
  // is attributed to the approver (migration 487 admin evidence).
  // Idempotent: a retried approval replays the maker's key and returns
  // the existing distribution, never a second credit.
  registerMoneyMovementExecutor('invest_distribution', async ({ payload, approverId }) => {
    const { recordDistribution } = require('./invest/settlementService');
    const { distribution, replayed } = await recordDistribution({
      opportunityId: payload.opportunityId,
      positionId: payload.positionId,
      userId: payload.userId,
      amountCents: payload.amountCents,
      currencyCode: payload.currencyCode || 'USD',
      idempotencyKey: payload.idempotencyKey,
      actorUserId: approverId,
    });
    try {
      await logAdminAction({
        adminId: approverId,
        action: 'invest_distribution_dual_approved',
        targetType: 'investment_opportunity',
        targetId: String(payload.opportunityId),
        description:
          `Dual-approved Invest distribution ${payload.amountCents} cents to position ${payload.positionId} ` +
          `(requested by ${payload.makerAdminId}, approved by ${approverId})`,
        before: { status: 'pending_approval' },
        after: {
          status: distribution?.status || 'credited',
          distribution_id: distribution?.id || null,
          approved_by: approverId,
          replayed: !!replayed,
        },
      });
    } catch (e) {
      logger.error('invest_distribution executor audit write failed AFTER distribution credited', {
        opportunityId: payload.opportunityId,
        approverId,
        error: e.message,
      });
    }
    return { distributionId: distribution?.id || null, amountCents: payload.amountCents, replayed: !!replayed };
  });

  // ── affiliate_payout: affiliate Stripe Connect transfers
  registerMoneyMovementExecutor('affiliate_payout', async ({ approval, payload, approverId }) => {
    const affiliatePayoutsController = require('../controllers/affiliatePayoutsController');
    const updated = await affiliatePayoutsController.runAffiliatePayout({
      payoutId: payload.payoutId,
      adminId: approverId,
      req: null,
      skipDualApproval: true,
      // Pentest fix (TOCTOU): bind the execution to the amount the maker
      // queued. Approvals queued before expectedAmountCents existed fall
      // back to the amount stored on the approval row itself.
      expectedAmountCents: payload.expectedAmountCents != null
        ? Number(payload.expectedAmountCents)
        : (approval?.amount_cents != null ? Number(approval.amount_cents) : null),
    });
    return {
      payoutId: payload.payoutId,
      status: updated?.status || 'completed',
      transferId: updated?.payout_reference || null,
    };
  });

  // ── support_resolution_refund: admin approval of a restaurant support
  // resolution with a money amount. The apply step only stamps the
  // approval (resolution_offered); the customer accept path moves the
  // money. Nov 3 audit item 3: applyAdminApprovedResolution is
  // idempotent by case state (same-terms replay returns the existing
  // offer, terminal cases and differing terms are refused), so a
  // second queued action for the same case cannot overwrite offer 1.
  registerMoneyMovementExecutor('support_resolution_refund', async ({ payload, client }) => {
    const { applyAdminApprovedResolution } = require('../controllers/restaurantSupportController');
    const updated = await applyAdminApprovedResolution(client, {
      caseId: payload.caseId, resolution: payload.resolution, amount: payload.amountCents, adminId: payload.makerAdminId,
    });
    return { caseId: payload.caseId, status: updated.status, resolution: updated.final_resolution };
  });

  // ── restaurant_topup_clawback: chargeback debit of a succeeded top-up.
  // The service debit is idempotent per top-up (the
  // restaurant-topup-clawback idempotency key), so a retried executor
  // after a crash cannot double-debit.
  registerMoneyMovementExecutor('restaurant_topup_clawback', async ({ payload, approverId }) => {
    const topupService = require('./restaurantTopupService');
    const result = await topupService.clawbackTopup({
      topupId: payload.topupId,
      adminId: approverId,
      reason: payload.reason || 'Chargeback clawback (dual-approved)',
    });
    return {
      topupId: payload.topupId,
      status: 'clawed_back',
      clawback: result || null,
    };
  });

  // ── restaurant_credit_funding_verify: R-1. Verifying a manual funding
  // proof credits restaurant_credit_reserves, so a single admin must not
  // be able to do it. The maker queues (forceQueue) and only a DIFFERENT
  // admin with a fresh step-up proves it in Money Approvals. The service
  // re-checks maker != checker and binds execution to the queued amount
  // and restaurant; it is idempotent per submission (a verified
  // submission replays without a second credit). A submission rejected
  // in the meantime throws, so the approval stays pending for a reject.
  registerMoneyMovementExecutor('restaurant_credit_funding_verify', async ({ payload, approverId }) => {
    const fundingService = require('./restaurantCreditFundingService');
    const result = await fundingService.verifyManualFunding({
      submissionId: payload.submissionId,
      adminUserId: approverId,
      approve: true,
      makerAdminId: payload.makerAdminId,
      expectedAmountCents: payload.amountCents,
      expectedRestaurantId: payload.restaurantId,
    });
    if (result.replayed && result.submission?.status !== 'verified') {
      throw new AppError(
        `Funding submission is already ${result.submission?.status}; reject this approval`,
        409,
        'credit_funding_submission_not_pending'
      );
    }
    try {
      await logAdminAction({
        adminId: approverId,
        action: 'restaurant_credit_funding_dual_approved',
        targetType: 'restaurant_credit_funding_submission',
        targetId: String(payload.submissionId),
        description:
          `Dual-approved manual credit funding submission ${payload.submissionId} ` +
          `for restaurant ${payload.restaurantId} (requested by ${payload.makerAdminId}, approved by ${approverId})`,
        before: { status: 'pending_approval' },
        after: {
          status: result.submission?.status || 'verified',
          amount_cents: payload.amountCents,
          issuable_cents: result.issuableCents ?? null,
          fee_cents: result.feeCents ?? null,
          requested_by: payload.makerAdminId,
          approved_by: approverId,
          replayed: !!result.replayed,
        },
      });
    } catch (e) {
      logger.error('restaurant_credit_funding_verify executor audit write failed AFTER reserve credited', {
        submissionId: payload.submissionId,
        approverId,
        error: e.message,
      });
    }
    return {
      submissionId: payload.submissionId,
      restaurantId: payload.restaurantId,
      status: result.submission?.status || 'verified',
      issuableCents: result.issuableCents ?? null,
      feeCents: result.feeCents ?? null,
      replayed: !!result.replayed,
    };
  });

  // ── funding_instructions_change: R-2. Publishes the account details
  // restaurants are told to wire reserve funding to. The maker queues
  // (forceQueue, fresh step-up); a DIFFERENT admin holding
  // manage_financials applies it here, in the decide transaction, so the
  // row write and the approval flip commit or roll back together.
  registerMoneyMovementExecutor('funding_instructions_change', async ({ payload, approverId, requestedBy, client }) => {
    await assertFinancialChecker(client, approverId);
    const instructionsService = require('./oxsteedFundingInstructionsService');
    const before = await instructionsService.findFundingInstructions(payload.countryCode, payload.currencyCode, client);
    const instructions = await instructionsService.upsertFundingInstructions({
      countryCode: payload.countryCode,
      currencyCode: payload.currencyCode,
      instructions: payload.instructions,
      qrUrl: payload.qrUrl,
      referenceHint: payload.referenceHint,
      isActive: payload.isActive !== false,
      adminUserId: payload.makerAdminId || requestedBy,
      db: client,
    });
    await logAdminAction({
      client,
      adminId: approverId,
      action: 'funding_instructions_dual_approved',
      targetType: 'oxsteed_funding_instructions',
      targetId: `${instructions.countryCode}:${instructions.currencyCode}`,
      description:
        `Dual-approved OxSteed funding instructions ${instructions.countryCode}/${instructions.currencyCode} ` +
        `(requested by ${payload.makerAdminId || requestedBy}, approved by ${approverId})`,
      before: before ? { is_active: before.isActive, has_qr: Boolean(before.qrUrl) } : null,
      after: {
        is_active: instructions.isActive,
        has_qr: Boolean(instructions.qrUrl),
        requested_by: payload.makerAdminId || requestedBy,
        approved_by: approverId,
      },
      throwOnError: true,
    });
    return {
      countryCode: instructions.countryCode,
      currencyCode: instructions.currencyCode,
      isActive: instructions.isActive,
      instructionsId: instructions.id,
    };
  });

  // ── restaurant_credit_approval: R-3. Approving a restaurant for platform
  // credit exposes customer funds to it. Two admins, and the restaurant's
  // owners must be Didit-verified at execution time.
  registerMoneyMovementExecutor('restaurant_credit_approval', async (args) => {
    await assertFinancialChecker(args.client, args.approverId);
    const { executeRestaurantCreditApproval } = require('../controllers/foodWalletController');
    return executeRestaurantCreditApproval(args);
  });

  // ── restaurant_payout_connect / restaurant_payout_disconnect: R-5.
  // Changing the Stripe account that receives a restaurant's payouts is a
  // money redirect; an admin request needs a second admin.
  registerMoneyMovementExecutor('restaurant_payout_connect', async (args) => {
    await assertFinancialChecker(args.client, args.approverId);
    const { executeAdminPayoutConnect } = require('../controllers/restaurantPayoutController');
    const result = await executeAdminPayoutConnect(args);
    await logAdminAction({
      client: args.client,
      adminId: args.approverId,
      action: 'restaurant_payout_connect_dual_approved',
      targetType: 'restaurant_connect_account',
      targetId: String(args.payload.restaurantId),
      description: `Dual-approved Stripe payout account connect for restaurant ${args.payload.restaurantId} (requested by ${args.payload.makerAdminId || args.requestedBy}, approved by ${args.approverId})`,
      before: null,
      after: { connected: true, already_connected: Boolean(result.alreadyConnected), requested_by: args.payload.makerAdminId || args.requestedBy, approved_by: args.approverId },
      throwOnError: true,
    });
    return result;
  });

  registerMoneyMovementExecutor('restaurant_payout_disconnect', async (args) => {
    await assertFinancialChecker(args.client, args.approverId);
    const { executeAdminPayoutDisconnect } = require('../controllers/restaurantPayoutController');
    const result = await executeAdminPayoutDisconnect(args);
    await logAdminAction({
      client: args.client,
      adminId: args.approverId,
      action: 'restaurant_payout_disconnect_dual_approved',
      targetType: 'restaurant_connect_account',
      targetId: String(args.payload.restaurantId),
      description: `Dual-approved Stripe payout account disconnect for restaurant ${args.payload.restaurantId} (requested by ${args.payload.makerAdminId || args.requestedBy}, approved by ${args.approverId})`,
      before: { connected: !result.noAccount },
      after: { disconnected: Boolean(result.disconnected), requested_by: args.payload.makerAdminId || args.requestedBy, approved_by: args.approverId },
      throwOnError: true,
    });
    return result;
  });

  logger.info('[dualApproval] money movement executors registered');
}

module.exports = { registerMoneyMovementExecutors };
