'use strict';

/**
 * Shared job-cancellation core.
 *
 * The user-facing flow (POST /api/jobs/:id/cancel, server/controllers/jobController.js)
 * and the agent flow (POST /api/admin/jobs/:jobId/cancel,
 * server/controllers/agentJobActions.js) run through the SAME transaction and the
 * SAME post-commit side effects. Do not fork this logic: fix it here and both
 * flows inherit the fix.
 *
 * Actor kinds:
 *   'customer' | 'helper' — the job's own parties (derived when 'auto' is passed)
 *   'admin'              — a platform admin acting with standing authority
 *                          (grant-gated upstream). Admin-initiated cancels never
 *                          charge a cancellation fee: fees compensate the helper
 *                          for a *customer's* late cancellation, and the platform
 *                          must not collect money from a customer who did not
 *                          initiate the cancel. The live-escrow block still
 *                          applies (refund first), and every notification,
 *                          calendar, bid, and audit side effect is identical.
 */

const pool = require('../db');
const logger = require('../utils/logger');
const { withJobTransaction } = require('../utils/transaction');
const AppError = require('../utils/appError');
const { logAdminAction } = require('./auditService');

const PRE_ACCEPTANCE_STATUSES = ['draft', 'published', 'matched', 'negotiating'];
const POST_ACCEPTANCE_STATUSES = ['accepted', 'in_progress'];

/**
 * Fail-closed admin audit write, executed INSIDE the cancellation transaction.
 * logAdminAction throws when given a transaction client, so a failed audit
 * row rolls the whole cancellation back instead of leaving a cancelled job
 * with no audit trail.
 */
async function writeAgentAudit(client, { adminId, jobId, job, beforeStatus, reason, req = null }) {
  await logAdminAction({
    client,
    adminId,
    action: 'agent_cancel_job',
    targetType: 'job',
    targetId: jobId,
    description: `Support agent cancelled job (was ${beforeStatus}): ${reason}`,
    before: {
      status: beforeStatus,
      client_id: job.client_id,
      assigned_helper_id: job.assigned_helper_id,
    },
    after: { status: 'cancelled' },
    req,
  });
}

/**
 * Run the cancellation transaction. Throws AppError on every invalid state;
 * never partially applies (single withJobTransaction unit).
 *
 * Returns the same result shape the user-facing handler has always produced,
 * plus `type` ('pre_acceptance' | 'post_acceptance') and `before_status`.
 */
async function cancelJobTransaction({ jobId, actorId, actorKind = 'auto', reason, req = null }) {
  return withJobTransaction(
    pool,
    async (client) => {
      // 1. Get the job
      // Fix round 9 HIGH (cancel vs complete): lock the job row
      // first (canonical order job, then payment) and decide on
      // the fresh status. The unlocked read let a completion
      // capture while this transaction computed fees from a
      // stale in_progress snapshot; the guarded UPDATE below
      // still backstops, but authorization, fee and escrow
      // checks must see the same row the update will move.
      const jobResult = await client.query(
        `SELECT * FROM jobs WHERE id = $1 FOR UPDATE`,
        [jobId]
      );

      if (jobResult.rows.length === 0) {
        throw new AppError('Job not found', 404);
      }

      const job = jobResult.rows[0];
      const beforeStatus = job.status;

      // 2. Resolve and check authorization (must be customer OR helper, or a grant-gated admin)
      const isCustomer = job.client_id === actorId;
      const isHelper = job.assigned_helper_id === actorId;

      let kind = actorKind;
      // Review P1-131: 'system' is the accepted-job expiry sweep. It never
      // charges a fee, only cancels jobs still in 'accepted', and refuses
      // when a live payment hold exists (an operator must release it first).
      // G1R3-B2 (D-2117): 'system_posting_expiry' is the planned-need
      // posting expiry sweep. It only ends an open posting whose
      // expiry has passed, with no helper assigned and a still
      // published planned need behind it; anything else is a race the
      // sweep treats as benign. The live-payment block below applies
      // exactly as for a customer cancel.
      const isPostingExpiry = kind === 'system_posting_expiry';
      let postingNeedId=null;
      if (isPostingExpiry) {
        const expiresMs = job.expires_at ? Date.parse(job.expires_at) : NaN;
        if (!['published', 'matched', 'negotiating'].includes(job.status)
          || job.assigned_helper_id
          || job.deleted_at
          || !Number.isFinite(expiresMs)
          || expiresMs > Date.now()) {
          throw new AppError('Job posting is no longer expirable', 409, 'state_conflict');
        }
        const { rows: needs } = await client.query(
          `SELECT id FROM planned_needs
            WHERE published_job_id = $1 AND status = 'published'`,
          [jobId]
        );
        if (!needs.length) {
          throw new AppError('Job posting is no longer expirable', 409, 'state_conflict');
        }
        postingNeedId=needs[0].id;
        const { rows: acceptedBids } = await client.query(
          `SELECT id FROM bids WHERE job_id = $1 AND status = 'accepted'`,
          [jobId]
        );
        if (acceptedBids.length) {
          throw new AppError('Job posting is no longer expirable', 409, 'state_conflict');
        }
      }
      if (kind === 'system') {
        if (job.status !== 'accepted') {
          throw new AppError('Job is no longer awaiting start', 409, 'state_conflict');
        }
        const { rows: liveHolds } = await client.query(`
          SELECT id FROM payments
          WHERE job_id = $1 AND status IN ('authorized','captured')
            AND escrow_status IN ('held','disputed') -- P3-1-F11: 'authorized' lives in payments.status, never here
        `, [jobId]);
        if (liveHolds.length > 0) {
          throw new AppError('Job has a live payment hold', 409, 'pending_payments');
        }
      }
      if (kind === 'auto') {
        if (isCustomer) kind = 'customer';
        else if (isHelper) kind = 'helper';
        else throw new AppError('Not authorized to cancel this job', 403);
      }
      const isAdmin = kind === 'admin';
      const asCustomer = kind === 'customer';

      // 3a. Pre-acceptance cancellation — no fee; customer or admin only
      if (PRE_ACCEPTANCE_STATUSES.includes(job.status)) {
        if (kind === 'helper') {
          throw new AppError('Only the customer can cancel a job before a helper is assigned', 403);
        }

        // Block if there are live escrow holds (refund the payment first)
        const { rows: payRows } = await client.query(`
          SELECT id FROM payments
          WHERE job_id = $1 AND status IN ('authorized','captured')
            AND escrow_status IN ('held','disputed') -- P3-1-F11: 'authorized' lives in payments.status, never here
        `, [jobId]);
        if (payRows.length > 0) {
          throw new AppError(
            'Cannot cancel job with pending payments. Refund the payment first.',
            409, 'pending_payments'
          );
        }

        // Guarded UPDATE: a concurrent cancel wins the row, we see zero rows and 409.
        // A posting expiry keeps the row readable (no deleted_at) with
        // cancelled_at and the expiry reason recorded, so the owner
        // keeps the expired-posting surface and its Repost path; a
        // customer or admin cancel keeps the soft-delete shape.
        const { rows: updated } = isPostingExpiry
          ? await client.query(
            `UPDATE jobs SET status = 'cancelled', cancelled_at = now(),
                    cancellation_reason = $2, planned_expiry_notice_pending=TRUE, planned_expiry_notice_need_id=$3, updated_at = now()
              WHERE id = $1
                AND status IN ('published','matched','negotiating')
                AND expires_at IS NOT NULL AND expires_at <= NOW()
                AND assigned_helper_id IS NULL AND deleted_at IS NULL
              RETURNING *`,
            [jobId, reason || 'posting_expired',postingNeedId]
          )
          : await client.query(
            `UPDATE jobs SET status = 'cancelled', deleted_at = now(), updated_at = now()
               ${isAdmin ? `, cancellation_reason = $2` : ''}
             WHERE id = $1 AND status IN ('draft','published','matched','negotiating')
             RETURNING *`,
            isAdmin ? [jobId, reason || null] : [jobId]
          );
        if (!updated.length) throw new AppError('Job state changed during cancellation', 409, 'state_conflict');

        const { rows: rejectedBids } = await client.query(`
          UPDATE bids SET status = 'rejected', updated_at = now()
          WHERE job_id = $1 AND status IN ('pending','accepted')
          RETURNING id, helper_id
        `, [jobId]);

        await client.query(`
          UPDATE appointments
             SET status = 'cancelled', cancelled_by = $2,
                 cancelled_at = now(), updated_at = now()
           WHERE job_id = $1 AND status NOT IN ('completed','cancelled')
        `, [jobId, isPostingExpiry ? null : kind]);

        // G1R2-B1 (D-1984): a planned need that published this job holds
        // real Credit against it. Cancelling the job before a hire
        // releases that hold and returns the need to a paused funding
        // state in this same transaction; a release failure rolls the
        // cancellation back rather than stranding the money.
        const { releasePlannedNeedHoldsForTerminalJob } = require('./plannedNeedCreditHoldService');
        await releasePlannedNeedHoldsForTerminalJob(client, {
          jobId,
          reason: 'published_job_cancelled',
          actorUserId: actorId || null,
        });

        logger.info('Job cancelled (pre-acceptance)', {
          jobId, actorId, actorKind: kind, status: beforeStatus, rejectedBids: rejectedBids.length
        });

        if (isAdmin) {
          await writeAgentAudit(client, { adminId: actorId, jobId, job, beforeStatus, reason, req });
        }

        const { emitDomainEvent, jobEventProps } = require('../growth/emit');
        await emitDomainEvent(client, 'job.cancelled', jobEventProps(updated[0]), { userId: actorId || job.client_id });

        return { type: 'pre_acceptance', before_status: beforeStatus, job: updated[0], rejectedBids, cancelled_by: kind };
      }

      // 3b. Post-acceptance states only beyond this point
      if (!POST_ACCEPTANCE_STATUSES.includes(job.status)) {
        throw new AppError('Job cannot be cancelled in current state', 409);
      }

      // 4. Get the accepted bid
      const bidResult = await client.query(
        `SELECT * FROM bids WHERE job_id = $1 AND status = $2`,
        [jobId, 'accepted']
      );

      if (bidResult.rows.length === 0) {
        throw new AppError('No accepted bid found', 409);
      }

      const bid = bidResult.rows[0];
      const paymentMethod = bid.payment_method;
      const cancellationPolicy = bid.cancellation_policy || {};

      // 5. Calculate cancellation fee (customer-initiated OxSteed payments only;
      //    admin-initiated cancels never charge a fee)
      // Uses timing-based tiers: 0% (3+ days), 50% (24h-3d), 100% (<24h)
      let feeToPay = 0;
      let feeToPlatform = 0;
      let feeToHelper = 0;
      let feePercentage = 0;

      if (asCustomer && paymentMethod === 'oxsteed') {
        // Calculate hours until scheduled start
        const hoursBeforeStart = job.scheduled_date
          ? (new Date(job.scheduled_date) - Date.now()) / (1000 * 60 * 60)
          : null;

        // G1R2-A1 (D-2006): the schedule lives in
        // cancellationFeeSchedule.js. The old inline cap multiplied
        // bid.amount (major units) by 0.1 and treated it as cents,
        // charging 100x under the documented 10%-of-bid cap. The
        // corrected schedule applies from its announced effective
        // date; before that the legacy amount customers were shown
        // still applies, and past cancellations are never
        // back-charged.
        const { computeCancellationFee } = require('./cancellationFeeSchedule');
        const fee = computeCancellationFee({ bid, hoursBeforeStart });
        const feeCap = fee.feeCapCents;
        feePercentage = fee.feePercentage;
        feeToPay = fee.feeToPay;
        feeToPlatform = fee.feeToPlatform;
        feeToHelper = fee.feeToHelper;

        logger.info('Cancellation fee calculated', {
          jobId,
          hoursBeforeStart: hoursBeforeStart?.toFixed(1),
          feePercentage,
          feeCap,
          feeToPay,
          feeToHelper,
          feeToPlatform
        });
      }

      // 6. Update job status to cancelled (guarded: a concurrent start,
      //    completion or cancel wins the row and this one 409s).
      const { rows: cancelledRows } = await client.query(
        `UPDATE jobs SET
          status = 'cancelled',
          cancelled_at = NOW(),
          cancellation_reason = $1,
          updated_at = NOW()
         WHERE id = $2 AND status::text = ANY($3::text[])
         RETURNING id`,
        [reason || null, jobId, kind === 'system' ? ['accepted'] : POST_ACCEPTANCE_STATUSES]
      );
      if (!cancelledRows.length) {
        throw new AppError('Job state changed during cancellation', 409, 'state_conflict');
      }

      // 7. Update bid with fee information
      if (paymentMethod === 'oxsteed' && feeToPay > 0) {
        await client.query(
          `UPDATE bids SET
            cancellation_fee_cents = $1,
            cancellation_fee_paid = FALSE,
            updated_at = NOW()
           WHERE id = $2`,
          [feeToPay, bid.id]
        );
      }

      // 8. Free up the calendar (mark appointment as cancelled)
      await client.query(
        `UPDATE appointments SET
          status = 'cancelled',
          cancelled_at = NOW()
         WHERE job_id = $1`,
        [jobId]
      );

      // 9. Write cancellation audit log
      const feeReason = asCustomer
        ? (feeToPay > 0 ? `customer_initiated_fee_${feePercentage}pct` : 'no_fee_advance')
        : (isAdmin ? 'admin_initiated_no_fee'
          : (kind === 'system' ? 'system_expiry_no_fee' : 'helper_initiated_no_fee'));

      const hoursBeforeStart = job.scheduled_date
        ? (new Date(job.scheduled_date) - Date.now()) / (1000 * 60 * 60)
        : null;

      const auditResult = await client.query(
        `INSERT INTO cancellation_audit_log (
          job_id, cancelled_by_id, cancelled_by_role, counterparty_id,
          fee_reason, fee_amount_cents, fee_status,
          hours_before_start, cancellation_reason, payment_method, created_at,
          impersonated_by
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW(), $11)
        RETURNING id`,
        [
          jobId,
          kind === 'system' ? null : actorId,
          kind,
          asCustomer ? job.assigned_helper_id : job.client_id,
          feeReason,
          feeToPay,
          feeToPay > 0 ? 'pending' : 'none',
          hoursBeforeStart,
          reason || null,
          paymentMethod,
          // Service-layer request-context convention: the impersonating
          // admin, or NULL for direct sessions and system cancellations.
          req?.impersonatedBy || null
        ]
      );

      const auditLogId = auditResult.rows[0]?.id;

      // 10. Record cancellation fee row (customer cancellations with fee only)
      let feeRecordId = null;
      if (asCustomer && feeToPay > 0 && paymentMethod === 'oxsteed') {
        const feeRecord = await client.query(
          `INSERT INTO cancellation_fees (
            job_id, audit_log_id, payer_id, payee_id,
            gross_fee_cents, helper_gets_cents, platform_cut_cents, stripe_fee_cents,
            status, created_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending', NOW())
          RETURNING id`,
          [
            jobId,
            auditLogId,
            job.client_id,
            job.assigned_helper_id,
            feeToPay,
            feeToHelper,
            feeToPlatform,
            feeToPay - feeToHelper - feeToPlatform
          ]
        );
        feeRecordId = feeRecord.rows[0]?.id;
      }

      if (isAdmin) {
        await writeAgentAudit(client, { adminId: actorId, jobId, job, beforeStatus, reason, req });
      }

      const { emitDomainEvent, jobEventProps } = require('../growth/emit');
      await emitDomainEvent(client, 'job.cancelled', jobEventProps(job), { userId: actorId || job.client_id });

      // Return result for post-commit notifications
      return {
        type: 'post_acceptance',
        before_status: beforeStatus,
        job_id: jobId,
        cancelled_at: new Date(),
        cancelled_by: kind,
        fee_charged_cents: feeToPay,
        fee_to_helper_cents: feeToHelper,
        fee_to_platform_cents: feeToPlatform,
        payment_method: paymentMethod,
        helper_id: job.assigned_helper_id,
        customer_id: job.client_id,
        audit_log_id: auditLogId,
        fee_record_id: feeRecordId
      };
    },
    'cancel_job'
  );
}

/**
 * Post-commit side effects shared by both cancellation flows.
 * Runs AFTER the transaction commits: socket notifications to both parties,
 * fire-and-forget Stripe fee collection (when a fee applies), and reputation
 * recalculation. Never throws: every step is guarded so a notification
 * failure cannot turn a committed cancel into an error response.
 */
async function finalizeJobCancellation(result) {
  // Pre-acceptance: no fee machinery. G4R-A1 (D-2015): every bidder whose
  // bid the cancel rejected gets a persistent notification (idempotent per
  // bid) plus the same socket nudge a hire sends, so an offline helper
  // learns the job is gone without revisiting the page.
  if (result.type === 'pre_acceptance') {
    const rejectedBids = result.rejectedBids || [];
    try {
      const { broadcastToUser } = require('./socketService');
      for (const bid of rejectedBids) {
        broadcastToUser(bid.helper_id, 'bid:updated', {
          bidId: bid.id, jobId: result.job?.id, status: 'rejected',
        });
      }
    } catch (socketErr) {
      logger.warn('Failed to nudge bidders after pre-acceptance cancel', { error: socketErr.message });
    }
    try {
      const { notifyRejectedBidders } = require('./rejectedBidNotifications');
      await notifyRejectedBidders({
        rejectedBids,
        jobId: result.job?.id,
        jobTitle: result.job?.title || null,
        reason: 'cancelled',
      });
    } catch (notifErr) {
      logger.warn('Failed to notify bidders after pre-acceptance cancel', { error: notifErr.message });
    }
    return;
  }

  // Post-acceptance: send socket notification to both parties
  try {
    const { broadcastToUser } = require('./socketService');
    broadcastToUser(result.customer_id, 'job:cancelled', {
      id: result.job_id,
      status: 'cancelled',
      cancelled_by: result.cancelled_by,
      fee_charged_cents: result.fee_charged_cents
    });
    broadcastToUser(result.helper_id, 'job:cancelled', {
      id: result.job_id,
      status: 'cancelled',
      cancelled_by: result.cancelled_by,
      fee_to_helper_cents: result.fee_to_helper_cents
    });
  } catch (socketErr) {
    logger.warn('Failed to send job cancellation socket notification', { jobId: result.job_id, error: socketErr.message });
  }

  // Payment layers first (slice C): release a Credit payment
  // hold / refund a platform-held charge and cancel any remaining
  // authorization BEFORE the bonus tender restores. The old order
  // restored first and released fire-and-forget after, so a
  // still-capturable charge at total-minus-bonus could settle
  // alongside the restored bonus. If the release cannot be
  // verified the restore is withheld; the cancelled sweep retries
  // the release and then restores.
  let moneyLegsRetired = false;
  try {
    const legs = await require('./jobCashbackService').releaseJobMoneyLegs(result.job_id);
    moneyLegsRetired = legs.retired === true;
    if (!moneyLegsRetired) {
      logger.warn('Job money leg not retired on cancel; bonus restore withheld for sweep', {
        jobId: result.job_id, reason: legs.reason,
      });
    }
  } catch (err) {
    logger.warn('Failed to release payment-rail funds after cancellation', { jobId: result.job_id, error: err.message });
  }

  // Bonus tender restore (slice D): cancelling before capture
  // returns the customer's spent bonus in full, once the money
  // leg above is verified retired. The sweep is the backstop if
  // this best-effort restore fails.
  if (moneyLegsRetired) {
    try {
      // Stamp-independent, allocation-currency restore (fix
      // round 7): a switch to offline cleared the stamp before
      // its restore landed, and the stamp gate stranded it.
      await require('./jobBonusNet').restoreUnrestoredJobBonus(result.job_id, {
        reason: 'job_cancelled', lockJob: true,
        expectStatusIn: ['cancelled'],
      });
    } catch (bonusErr) {
      logger.warn('Bonus tender restore on cancel failed', { jobId: result.job_id, error: bonusErr.message });
    }
  }

  // Fire-and-forget: collect cancellation fee via Stripe (if applicable)
  if (result.fee_record_id && result.fee_charged_cents > 0) {
    try {
      const { collectCancellationFee } = require('./cancellationFeeService');
      collectCancellationFee({
        feeRecordId:  result.fee_record_id,
        customerId:   result.customer_id,
        helperId:     result.helper_id,
        feeTotalCents: result.fee_charged_cents,
        feeToHelper:  result.fee_to_helper_cents,
      }).catch((err) => logger.error('Stripe cancellation fee collection failed', { feeRecordId: result.fee_record_id, error: err.message }));
    } catch (_) { /* module load safety */ }
  }

  // Fire-and-forget: update reputation score after cancellation
  try {
    const { recalculateUserReputation } = require('../controllers/reputationController');
    if (result.customer_id) recalculateUserReputation(result.customer_id).catch(() => {});
    if (result.helper_id)   recalculateUserReputation(result.helper_id).catch(() => {});
  } catch (_) { /* non-fatal */ }

  // Phase 5 — Credit Everywhere: release the Credit escrow collateral hold
  // (if the job used payment_method oxsteed with a Credit hold). Fire-and-
  // forget: the hold is collateral, not the payment itself.
  try {
    const { releaseJobCreditCollateral } = require('./jobCreditCollateral');
    releaseJobCreditCollateral(result.job_id).catch((err) =>
      logger.warn('Failed to release job Credit collateral', { jobId: result.job_id, error: err.message })
    );
  } catch (_) { /* non-fatal */ }

  logger.info('Job cancellation recorded', {
    jobId: result.job_id,
    cancelledBy: result.cancelled_by,
    feeCharged: result.fee_charged_cents,
    auditLogId: result.audit_log_id,
    feeRecordId: result.fee_record_id
  });
}

module.exports = { cancelJobTransaction, finalizeJobCancellation, PRE_ACCEPTANCE_STATUSES };
