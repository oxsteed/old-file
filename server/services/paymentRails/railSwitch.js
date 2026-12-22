'use strict';

/**
 * Switching a hired job to another rail (decision #6): only before work
 * starts (status accepted), and only with both parties' consent — one asks,
 * the other accepts. Moving to the offline rail needs both offline
 * acknowledgements and must pass the same eligibility checks as a hire.
 */

const { AppError } = require('../../middleware/errorHandler');
const { withTransaction } = require('../../utils/transaction');
const pool = require('../../db');
const flags = require('../paymentLayerFlags');
const railPolicy = require('../paymentRailPolicy');
const creditRail = require('./creditRail');
const offlineRail = require('./offlineRail');
const chargeModel = require('../stripeChargeModel');
const { enqueueJobEvent, EVENT_TYPES } = require('../jobEventOutbox');
const { railOf, loadParties } = require('./index');
const {
  markerTrue, parseMeta, canonicalReleaseKey, bindNetJobBonus,
  assertNoPendingBonusLeg, unrestoredAllocations,
} = require('../jobBonusNet');

const SWITCH_TTL_HOURS = 48;
const SWITCHABLE_STATUSES = new Set(['accepted']);

function assertEnabled() {
  if (!flags.isEnabled('PAYMENT_RAILS')) throw new AppError('Payment options are not available', 404, 'feature_disabled');
}

function partyOf(job, user) {
  if (String(job.client_id) === String(user.id)) return 'customer';
  if (job.assigned_helper_id && String(job.assigned_helper_id) === String(user.id)) return 'helper';
  return null;
}

async function lockJob(client, jobId) {
  const { rows } = await client.query('SELECT * FROM jobs WHERE id = $1 FOR UPDATE', [jobId]);
  if (!rows[0]) throw new AppError('Job not found', 404, 'job_not_found');
  return rows[0];
}

function view(row) {
  if (!row) return null;
  return {
    id: String(row.id), from_rail: row.from_rail, to_rail: row.to_rail, status: row.status,
    requested_by: String(row.requested_by), expires_at: row.expires_at, created_at: row.created_at,
  };
}

// Fix round 7 HIGH: classify every money leg under the job lock
// before unwinding. The old unwind only canceled open Stripe
// rows and released a held Credit payment: a captured Stripe or
// Credit leg, a confirmed offline payment, or a second held leg
// was silently left standing beside the new rail, and the
// Credit collateral hold was never released at all. Money that
// already moved refuses the switch; releasable legs are
// returned for the unwind. Exactly-once collateral release is
// the caller's, under this same lock.
async function classifySwitchMoney(client, job) {
  const { rows: payments } = await client.query(
    `SELECT * FROM payments WHERE job_id = $1 ORDER BY id FOR UPDATE`, [job.id]);
  const releasable = [];
  for (const payment of payments) {
    const meta = parseMeta(payment.metadata);
    const terminal = ['canceled', 'cancelled', 'failed', 'expired'].includes(payment.status);
    if (terminal && !markerTrue(meta.bonusLegRetirePending)) continue;
    if (payment.status === 'refunded' && !payment.captured_at
      && (markerTrue(meta.bonusLegRetiredVerified)
        || payment.charge_model === 'platform_hold')) continue;
    if (['captured', 'succeeded', 'paid', 'completed', 'partially_refunded',
      'disputed'].includes(payment.status)
      || Number(payment.refunded_amount || 0) > 0
      || payment.captured_at) {
      throw new AppError(
        'Money has already moved for this job, so the payment method cannot change',
        409, 'rail_switch_money_moved');
    }
    if (['pending', 'authorized', 'requires_payment_method',
      'requires_confirmation', 'requires_action', 'processing'].includes(payment.status)) {
      releasable.push(payment);
      continue;
    }
    throw new AppError(
      'Money has already moved for this job, so the payment method cannot change',
      409, 'rail_switch_money_moved');
  }
  const { rows: creditPayments } = await client.query(
    `SELECT * FROM job_credit_payments WHERE job_id = $1
      AND status IN ('held', 'captured') ORDER BY id FOR UPDATE`, [job.id]);
  if (creditPayments.some((p) => p.status === 'captured')) {
    throw new AppError(
      'Money has already moved for this job, so the payment method cannot change',
      409, 'rail_switch_money_moved');
  }
  if (creditPayments.length > 1) {
    throw new AppError(
      'This job has more than one held Credit payment; contact support before changing the payment method',
      409, 'rail_switch_money_ambiguous');
  }
  const { rows: offline } = await client.query(
    `SELECT 1 FROM offline_payment_confirmations WHERE job_id = $1
      AND (customer_confirmed_at IS NOT NULL OR helper_confirmed_at IS NOT NULL)
      LIMIT 1`, [job.id]);
  if (offline.length) {
    throw new AppError(
      'An offline payment was already confirmed for this job, so the payment method cannot change',
      409, 'rail_switch_money_moved');
  }
  const jobMeta = parseMeta(job.metadata);
  return {
    releasable,
    creditHeld: creditPayments[0] || null,
    collateralHoldId: jobMeta.creditCollateralHoldId || null,
  };
}

async function getSwitchState(jobId, user) {
  assertEnabled();
  const { rows } = await pool.query('SELECT * FROM jobs WHERE id = $1', [jobId]);
  const job = rows[0];
  if (!job || !partyOf(job, user)) throw new AppError('Job not found', 404, 'job_not_found');
  const { rows: pending } = await pool.query(
    `SELECT * FROM job_rail_switch_requests WHERE job_id = $1 AND status = 'pending' AND expires_at > NOW()`,
    [jobId]
  );
  const rail = railOf(job);
  let options = null;
  if (SWITCHABLE_STATUSES.has(String(job.status)) && job.assigned_helper_id) {
    const parties = await loadParties(pool, { customerId: job.client_id, helperId: job.assigned_helper_id });
    options = await railPolicy.railOptions(pool, { job, amountMinor: Number(job.job_value_cents), ...parties });
  }
  return {
    rail,
    can_switch: SWITCHABLE_STATUSES.has(String(job.status)),
    pending: pending[0] ? { ...view(pending[0]), requested_by_me: String(pending[0].requested_by) === String(user.id) } : null,
    options: options ? options.rails.filter((r) => r.rail !== rail) : [],
    my_role: partyOf(job, user),
  };
}

async function requestSwitch({ jobId, user, toRail, offlineAck = false }) {
  assertEnabled();
  return withTransaction(pool, async (client) => {
    const job = await lockJob(client, jobId);
    const role = partyOf(job, user);
    if (!role) throw new AppError('Job not found', 404, 'job_not_found');
    if (!SWITCHABLE_STATUSES.has(String(job.status))) {
      throw new AppError('The payment method can only change before work starts', 409, 'rail_switch_after_start');
    }
    const from = railOf(job);
    if (!railPolicy.RAILS.includes(toRail) || toRail === from) {
      throw new AppError('Choose a different payment method', 400, 'payment_rail_invalid', { payment_rail: 'invalid' });
    }
    if (!Number.isSafeInteger(Number(job.job_value_cents)) || Number(job.job_value_cents) <= 0) {
      throw new AppError('This job has no agreed price to switch payment for', 409, 'rail_switch_amount_invalid');
    }
    const parties = await loadParties(client, { customerId: job.client_id, helperId: job.assigned_helper_id });
    const options = await railPolicy.railOptions(client, { job, amountMinor: Number(job.job_value_cents), ...parties });
    const entry = railPolicy.assertRailAvailable(options, toRail);
    if (toRail === 'offline' && entry.requires_offline_ack && offlineAck !== true) {
      throw new AppError('Confirm that direct payments are not covered by OxSteed', 422, 'offline_ack_required', { offline_ack: 'required' });
    }
    await client.query(
      `UPDATE job_rail_switch_requests SET status = 'expired' WHERE job_id = $1 AND status = 'pending' AND expires_at <= NOW()`,
      [job.id]
    );
    const { rows } = await client.query(
      `INSERT INTO job_rail_switch_requests (job_id, from_rail, to_rail, requested_by, offline_ack_requester, expires_at)
       VALUES ($1, $2, $3, $4, $5, NOW() + ($6::int * INTERVAL '1 hour'))
       ON CONFLICT (job_id) WHERE status = 'pending' DO NOTHING
       RETURNING *`,
      [job.id, from, toRail, user.id, offlineAck === true, SWITCH_TTL_HOURS]
    );
    if (!rows[0]) throw new AppError('A payment change is already waiting for an answer', 409, 'rail_switch_pending');
    await enqueueJobEvent(client, {
      jobId: job.id, eventType: EVENT_TYPES.RAIL_SWITCH_REQUESTED, coalesce: false,
      payload: { request_id: String(rows[0].id), from_rail: from, to_rail: toRail, counterparty_id: role === 'customer' ? job.assigned_helper_id : job.client_id },
    });
    return { request: view(rows[0]), downgrade: railPolicy.isDowngrade(from, toRail) };
  }, 'rail_switch_request');
}

async function respondToSwitch({ jobId, requestId, user, accept, offlineAck = false, fxQuoteId = null, creditQuoteId = null, isImpersonated = false }) {
  assertEnabled();
  const released = [];
  let bonusRestore = null;
  const result = await withTransaction(pool, async (client) => {
    const job = await lockJob(client, jobId);
    const role = partyOf(job, user);
    if (!role) throw new AppError('Job not found', 404, 'job_not_found');
    const { rows } = await client.query(
      `SELECT * FROM job_rail_switch_requests WHERE id = $1 AND job_id = $2 FOR UPDATE`,
      [requestId, jobId]
    );
    const request = rows[0];
    if (!request || request.status !== 'pending') throw new AppError('This payment change is no longer pending', 409, 'rail_switch_not_pending');
    const requesterIsMe = String(request.requested_by) === String(user.id);
    if (!accept) {
      await client.query(
        `UPDATE job_rail_switch_requests SET status = $2, responded_by = $3, responded_at = NOW() WHERE id = $1`,
        [request.id, requesterIsMe ? 'canceled' : 'declined', user.id]
      );
      await enqueueJobEvent(client, { jobId: job.id, eventType: EVENT_TYPES.RAIL_SWITCH_RESOLVED, coalesce: false,
        payload: { request_id: String(request.id), status: requesterIsMe ? 'canceled' : 'declined', to_rail: request.to_rail } });
      return { status: requesterIsMe ? 'canceled' : 'declined' };
    }
    if (requesterIsMe) throw new AppError('The other party must accept this change', 403, 'rail_switch_needs_counterparty');
    if (new Date(request.expires_at) <= new Date()) {
      await client.query(`UPDATE job_rail_switch_requests SET status = 'expired' WHERE id = $1`, [request.id]);
      throw new AppError('This payment change request expired', 409, 'rail_switch_expired');
    }
    if (!SWITCHABLE_STATUSES.has(String(job.status))) {
      throw new AppError('The payment method can only change before work starts', 409, 'rail_switch_after_start');
    }
    if (railOf(job) !== request.from_rail) throw new AppError('The payment method already changed', 409, 'rail_switch_stale');
    // Fix round 7 HIGH: a second switch while the first switch's
    // Stripe leg is retire-pending or its bonus restore is
    // pending either restores the bonus beside a capturable leg
    // (Stripe->Credit pending ->Offline) or strands it behind
    // the replacement leg (Stripe->Offline pending ->Stripe).
    // Refuse retryable under the job lock; the sweep verifies.
    await assertNoPendingBonusLeg(client, job.id, job);
    const amountMinor = Number(job.job_value_cents);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
      throw new AppError('This job has no agreed price to switch payment for', 409, 'rail_switch_amount_invalid');
    }
    const money = await classifySwitchMoney(client, job);
    const parties = await loadParties(client, { customerId: job.client_id, helperId: job.assigned_helper_id });
    const options = await railPolicy.railOptions(client, { job, amountMinor, ...parties });
    const entry = railPolicy.assertRailAvailable(options, request.to_rail);
    if (request.to_rail === 'offline' && entry.requires_offline_ack && offlineAck !== true) {
      throw new AppError('Confirm that direct payments are not covered by OxSteed', 422, 'offline_ack_required', { offline_ack: 'required' });
    }
    if (request.to_rail === 'credit' && role !== 'customer' && entry.mode === 'payment') {
      throw new AppError('Only the customer can move this job to OxSteed Credit', 403, 'rail_switch_customer_only');
    }
    const effective = request.to_rail === 'credit' && entry.mode !== 'payment'
      ? 'stripe' : request.to_rail;

    // Bind net tender before sizing the new leg (fix round 7):
    // the gross stamp may already have been restored in part.
    // Offline binds nothing; its restore below returns the net.
    let boundBonusMinor = 0;
    if (effective === 'credit') {
      const bound = await bindNetJobBonus(client, {
        job, currencyCode: options.settlement_currency, capMinor: amountMinor,
      });
      boundBonusMinor = bound.boundMinor;
      if (amountMinor - boundBonusMinor < 1) {
        throw new AppError(
          'Bonus Credit already covers this job price; cancel and re-hire instead of switching payment method',
          409, 'rail_switch_below_bonus_tender');
      }
    }

    // Unwind the old rail, whatever it was: releasable Stripe
    // legs are stamped retire-pending (parenthesized: jsonb ||
    // binds looser than -, so the unparenthesized form never
    // actually deleted the verified marker), a held Credit
    // payment releases, and collateral releases exactly once
    // unless the job lands on Stripe, where it carries as the
    // escrow backing it already was.
    for (const payment of money.releasable) {
      released.push(payment);
      await client.query(
        `UPDATE payments SET status = 'canceled', payment_hold_status = 'released', updated_at = NOW(),
                metadata = (COALESCE(metadata, '{}'::jsonb)
                  || '{"canceledBy":"rail_switch","bonusLegRetirePending":true}'::jsonb)
                  - 'bonusLegRetiredVerified' - 'bonusLegReleaseReason'
          WHERE id = $1`,
        [payment.id]
      );
    }
    if (money.releasable.length) {
      await client.query(
        `UPDATE jobs SET transaction_mode = CASE WHEN transaction_mode = 'guided_protected' THEN 'direct' ELSE transaction_mode END,
                escrow_status = 'none'
          WHERE id = $1`,
        [job.id]
      );
    }
    if (money.creditHeld) {
      await creditRail.releasePayment(client, { job, reason: 'rail_switch' });
    }
    if (money.collateralHoldId && effective !== 'stripe') {
      const { releaseCollateralHold } = require('../jobChangeOrderFinance');
      await releaseCollateralHold(client, money.collateralHoldId, job.id, 'rail_switch');
      await client.query(
        `UPDATE jobs SET metadata = COALESCE(metadata, '{}'::jsonb)
           - 'creditCollateralHoldId' - 'creditCollateralKey' WHERE id = $1`,
        [job.id]);
    }
    // Open reauthorization attempts target the old leg; supersede
    // them inside this transaction (a failed Stripe cancel
    // throws and rolls the switch back, never leaving a
    // capturable replacement intent beside the new rail).
    await require('../jobPaymentReauthorizationService')
      .supersedeOpenAttempts(client, job.id, 'rail_switch');

    // Set up the new rail.
    if (effective === 'credit') {
      const policy = await railPolicy.getCountryPolicy(client, options.country);
      const fees = railPolicy.computeFees({
        amountMinor, currency: options.settlement_currency, policy, rail: 'credit',
      });
      await creditRail.placePaymentHold(client, {
        job, bid: { id: `switch-${request.id}`, helper_id: job.assigned_helper_id }, customer: parties.customer,
        // Bonus tender already paid part of the price; the Credit
        // hold backs only the cash remainder (slice D), bound net.
        amountMinor: amountMinor - boundBonusMinor,
        settlementCurrency: options.settlement_currency, fxQuoteId, creditQuoteId,
        platformFeeMinor: fees.platform_fee_minor, isImpersonated,
      });
    } else if (request.to_rail === 'offline') {
      // Offline pays in person: spent bonus cannot settle there,
      // so it is restored in full after commit and the stamp
      // cleared. Stamp-independent: unrestored allocations are
      // the trigger, currency derived from them.
      const groups = (await unrestoredAllocations(client, job.id))
        .filter((g) => g.netMinor > 0);
      if (groups.length || Number(job.bonus_paid_minor) > 0) {
        bonusRestore = { jobId: job.id };
        // Fix round 9 HIGH (restore after bind): stamp the
        // restore-pending marker inside the switch transaction,
        // not only after a failed post-commit restore. Between
        // commit and the restore landing there was no marker,
        // so a switch back (or any other bind) read the still
        // unrestored tender as live, discounted its leg by it,
        // and the pending restore then handed the same bonus
        // back beside that leg. The marker now gates every
        // bind from the moment the switch commits, survives a
        // process death for the sweep, and clears only after
        // the restore actually lands.
        await client.query(
          `UPDATE jobs SET bonus_paid_minor = NULL, bonus_spend_reference = NULL,
                  metadata = COALESCE(metadata, '{}'::jsonb)
                    || jsonb_build_object('bonusRestorePendingRailSwitch', $2::jsonb)
            WHERE id = $1`,
          [job.id, JSON.stringify({ reason: 'rail_switch_offline' })]);
      }
      await offlineRail.recordAcceptanceAck(client, { job, amountMinor, currency: options.settlement_currency });
      await client.query(
        `UPDATE offline_payment_confirmations SET helper_ack_not_covered_at = COALESCE(helper_ack_not_covered_at, NOW()) WHERE job_id = $1`,
        [job.id]
      );
    }
    await client.query(
      `UPDATE jobs SET payment_rail = $2, payment_rail_locked_at = NOW(), updated_at = NOW() WHERE id = $1`,
      [job.id, effective]
    );
    await client.query(
      `UPDATE job_rail_switch_requests SET status = 'accepted', responded_by = $2, responded_at = NOW(), offline_ack_responder = $3 WHERE id = $1`,
      [request.id, user.id, offlineAck === true]
    );
    await enqueueJobEvent(client, { jobId: job.id, eventType: EVENT_TYPES.RAIL_SWITCH_RESOLVED, coalesce: false,
      payload: { request_id: String(request.id), status: 'accepted', to_rail: effective } });
    return { status: 'accepted', rail: effective };
  }, 'rail_switch_respond');

  // Slice C: release the old Stripe money leg BEFORE restoring
  // the bonus tender, and verify the release. The old order
  // restored first and released after, so a still-capturable
  // authorization at total-minus-bonus could settle alongside the
  // restored bonus; a swallowed release failure made it permanent.
  // If any release cannot be verified, the restore is withheld
  // and stamped pending on the job; the cashback sweep retries
  // the release and then restores.
  let moneyLegsRetired = true;
  if (released.length) {
    const stripe = require('../../practice/stripeClient.js').getStripeClient();
    for (const payment of released) {
      try {
        const ok = await chargeModel.releaseIntent(stripe, {
          intentId: payment.stripe_payment_intent_id,
          model: chargeModel.modelOf(payment),
          stripeAccount: payment.stripe_account_id,
          idempotencyKey: canonicalReleaseKey(payment.id),
        });
        if (!ok) throw new Error('release_unavailable');
        if (chargeModel.modelOf(payment) !== 'platform_hold'
          && payment.stripe_payment_intent_id) {
          const { retirePaymentIntent } = require('../foodAbandonedOrderSweeper');
          const opts = chargeModel.modelOf(payment) === 'direct' && payment.stripe_account_id
            ? { stripeAccount: payment.stripe_account_id } : undefined;
          const verified = await retirePaymentIntent(
            stripe, payment.stripe_payment_intent_id, opts);
          if (!verified.retired) throw new Error(verified.reason || 'release_unverified');
        }
        // Proof recorded: the sweep trusts this stamp; without it
        // (release failed above) the sweep re-verifies with Stripe
        // before restoring (fix round 3 HIGH).
        await pool.query(
          `UPDATE payments
              SET metadata = (COALESCE(metadata, '{}'::jsonb)
                    || '{"bonusLegRetiredVerified":true}'::jsonb)
                    - 'bonusLegRetirePending',
                  updated_at = NOW()
            WHERE id = $1`,
          [payment.id],
        ).catch(() => null);
      } catch (err) {
        moneyLegsRetired = false;
        require('../../utils/logger').warn('rail_switch.release_failed', {
          paymentId: payment.id, error: err.message,
        });
      }
    }
  }
  if (bonusRestore) {
    let restored = false;
    if (moneyLegsRetired) {
      const { restoreUnrestoredJobBonus } = require('../jobBonusNet');
      restored = await restoreUnrestoredJobBonus(bonusRestore.jobId, {
        reason: 'rail_switch_offline', lockJob: true, expectOffline: true,
      }).catch((err) => {
        require('../../utils/logger').warn('rail_switch.bonus_restore_failed', { jobId: bonusRestore.jobId, error: err.message });
        return false;
      });
    }
    if (restored) {
      // Restore landed: clear the pending marker stamped in
      // the switch transaction. Until this update commits a
      // bind still refuses, which is the safe side.
      await pool.query(
        `UPDATE jobs
            SET metadata = COALESCE(metadata, '{}'::jsonb)
                  - 'bonusRestorePendingRailSwitch',
                updated_at = NOW()
          WHERE id = $1`,
        [bonusRestore.jobId],
      ).catch((err) => require('../../utils/logger').warn('rail_switch.bonus_restore_clear_failed', {
        jobId: bonusRestore.jobId, error: err.message,
      }));
    }
    // Not restored: the marker stamped in the switch
    // transaction stands and the sweep retries the release
    // and then the restore.
  }
  return result;
}

async function expireStaleSwitches() {
  const { rowCount } = await pool.query(
    `UPDATE job_rail_switch_requests SET status = 'expired' WHERE status = 'pending' AND expires_at <= NOW()`
  );
  return rowCount || 0;
}

module.exports = { getSwitchState, requestSwitch, respondToSwitch, expireStaleSwitches, SWITCH_TTL_HOURS };
