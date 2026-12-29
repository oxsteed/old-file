'use strict';

/**
 * Rail dispatcher (spec phase 1). Every job that is hired records which rail
 * moves its money (jobs.payment_rail):
 *
 *   stripe   card / local methods through Stripe Connect (direct, destination
 *            or platform-hold charge model — see stripeChargeModel)
 *   credit   OxSteed Credit hold is the payment (where legally cleared)
 *   offline  customer and helper settle directly; not covered
 *
 * With FEATURE_PAYMENT_RAILS off, acceptance only records the rail that
 * mirrors today's payment_method (oxsteed → stripe, off_platform → offline)
 * and every existing code path runs unchanged.
 */

const { AppError } = require('../../middleware/errorHandler');
const logger = require('../../utils/logger');
const flags = require('../paymentLayerFlags');
const railPolicy = require('../paymentRailPolicy');
const creditRail = require('./creditRail');
const offlineRail = require('./offlineRail');

function legacyRailFor(paymentMethod) {
  return paymentMethod === 'off_platform' ? 'offline' : 'stripe';
}

function railOf(job) {
  if (job?.payment_rail) return job.payment_rail;
  if (job?.transaction_mode === 'guided_protected') return 'stripe';
  return job?.assigned_helper_id ? 'offline' : null;
}

/** Normalize the accept request: payment_rail (new) or payment_method (legacy). */
function paymentMethodForRequest(body = {}) {
  if (flags.isEnabled('PAYMENT_RAILS') && body.payment_rail !== undefined && body.payment_rail !== null) {
    const rail = String(body.payment_rail);
    if (!railPolicy.RAILS.includes(rail)) {
      throw new AppError('payment_rail must be stripe, credit or offline', 400, 'payment_rail_invalid', { payment_rail: 'invalid' });
    }
    return { rail, paymentMethod: rail === 'offline' ? 'off_platform' : 'oxsteed' };
  }
  return { rail: null, paymentMethod: body.payment_method };
}

async function loadParties(client, { customerId, helperId }) {
  const { rows } = await client.query(
    `SELECT id, country, preferred_currency, preferred_language, timezone, tier, membership_tier,
            subscription_status, didit_status
       FROM users WHERE id = ANY($1::uuid[])`,
    [[customerId, helperId]]
  );
  const byId = new Map(rows.map((r) => [String(r.id), r]));
  const { rows: done } = await client.query(
    `SELECT COUNT(*)::int AS n FROM jobs WHERE client_id = $1 AND status::text IN ('completed', 'closed')`,
    [customerId]
  );
  return { customer: byId.get(String(customerId)) || { id: customerId }, helper: byId.get(String(helperId)) || { id: helperId }, customerCompletedJobs: done[0]?.n || 0 };
}

/**
 * Is this helper ready to receive a Stripe payout? Reuses the canonical
 * `payout_setup` evidence (activation.js): Stripe Connect charges + payouts
 * enabled, W-9 on file, fresh Didit verification. Anything less means no
 * Stripe payout can move to this helper.
 */
async function helperStripePayoutReady(client, helperId) {
  const { loadActivationEvidence, requirementSatisfied } = require('../access/activation');
  const evidence = await loadActivationEvidence(helperId, client);
  return requirementSatisfied('payout_setup', evidence, 'helper.offer_services');
}

// Quote + spend the job bonus tender. Returns the amount actually
// spent (a replayed spend binds its original amount). A balance
// race between quote and spend fails the hire closed rather than
// silently charging the customer more than the checkout showed.
async function spendJobBonusTender({ job, customerId, currency, amountMinor, minChargeMinor, body, onBonusSpent }) {
  const bonusTender = require('../bonusTenderService');
  const quote = await bonusTender.quoteBonusTender({
    userId: customerId, currencyCode: currency, totalMinor: amountMinor,
    vertical: 'jobs', body, minChargeMinor,
  });
  if (quote.bonusMinor <= 0) return 0;
  const spent = await bonusTender.spendBonusTender({
    userId: customerId, currencyCode: currency, amountMinor: quote.bonusMinor,
    referenceType: 'job', referenceId: job.id,
  });
  if (spent.spentMinor > 0 && onBonusSpent) {
    onBonusSpent({ userId: customerId, currencyCode: currency, amountMinor: spent.spentMinor, jobId: job.id });
  }
  return spent.spentMinor;
}

// Fix round 4 (handback double charge, bonus leg): a hand-back keeps
// the bonus tender bound to the job (cash leg released, stamp kept),
// so a re-hire must re-bind that exact spend. The old quote-first
// path returned 0 when the post-spend balance was exhausted or the
// customer opted out, never replayed the spend, and left the stale
// stamp in place: the new cash leg charged in full and capture then
// topped up the stale bonus again. When a stamp exists, force the
// spend replay capped at the stamp (excess restores inside
// spendBonus) and always overwrite the stamp with the bound amount.
// Ineligible re-hire (offline, FX-converted, impersonated, opt-out,
// currency change, bid at/below the minimum charge) restores the
// tender in full and clears the stamp; the prior cash leg was
// already retired at hand-back, so restoring cannot double-pay.
// No onBonusSpent rollback registration: the spend predates this
// acceptance, and a rolled-back acceptance must leave it bound.
// Returns null when no stamp exists (normal quote path).
async function bindExistingJobBonus(client, { job, customerId, currency, amountMinor, minChargeMinor, body, eligible }) {
  // Schema-minimal fixtures without the wiring columns cannot
  // carry a stamp; acceptance must not break on their account
  // (and a caught undefined-column error would abort the hire
  // transaction anyway). Production runs the migration first.
  const { rows: colRows } = await client.query(
    `SELECT COUNT(*)::int AS n FROM pg_attribute
      WHERE attrelid = to_regclass('jobs')
        AND attname IN ('bonus_paid_minor', 'bonus_spend_reference', 'settlement_currency')
        AND NOT attisdropped`);
  if (!colRows[0] || colRows[0].n < 3) return null;
  const { rows } = await client.query(
    'SELECT bonus_paid_minor, settlement_currency, metadata, client_id FROM jobs WHERE id = $1', [job.id]);
  // Fix round 7 MED: the pending-leg gate runs regardless of
  // the stamp. An unstamped hire (switch to offline cleared
  // the stamp, restore pending) re-bound or charged full cash
  // beside a still-capturable leg exactly like a stamped one.
  const { assertNoPendingBonusLeg, unrestoredAllocations } = require('../jobBonusNet');
  await assertNoPendingBonusLeg(client, job.id, rows[0]);
  const stamp = Math.max(0, Number(rows[0]?.bonus_paid_minor) || 0);
  const groups = (await unrestoredAllocations(client, job.id))
    .filter((g) => String(g.userId) === String(customerId));
  const netGroup = groups.find((g) => g.netMinor > 0);
  // Stranded tender (stamp cleared, allocations unrestored)
  // binds net; a stamp with no allocations binds zero and
  // clears, never discounting by unverifiable tender.
  const existing = Math.max(stamp, netGroup?.netMinor || 0);
  if (existing <= 0) return null;
  const bonusTender = require('../bonusTenderService');
  const existingCurrency = netGroup?.currencyCode
    || String(rows[0]?.settlement_currency || currency || 'USD').toUpperCase();
  const netInCurrency = groups
    .filter((g) => g.currencyCode === existingCurrency)
    .reduce((sum, g) => sum + g.netMinor, 0);
  const capBase = groups.length ? netInCurrency : stamp;
  const { useBonus, requestedMinor } = bonusTender.parseBonusRequest(body || {});
  const cap = Math.min(capBase,
    Math.max(0, amountMinor - Math.max(0, minChargeMinor || 0)),
    requestedMinor == null ? capBase : requestedMinor);
  let bound = 0;
  let bindDisabled = false;
  if (eligible && useBonus && cap > 0 && existingCurrency === String(currency).toUpperCase()) {
    let spent;
    try {
      spent = await bonusTender.spendBonusTender({
        userId: customerId, currencyCode: currency, amountMinor: cap,
        referenceType: 'job', referenceId: job.id,
      });
    } catch (err) {
      // Fix round 5 MED: with the cashback kill switch paused the
      // replay bind threw 503 and rolled back every stamped
      // re-hire, while unstamped hires succeeded. Restore is not
      // gated by the switch, so fall through to restore-and-clear
      // and let the hire proceed at full cash.
      if (!err || err.code !== 'bonus_disabled') throw err;
      bindDisabled = true;
      spent = { spentMinor: 0 };
    }
    bound = spent.spentMinor;
    if (!bindDisabled && bound < cap) {
      // Net live tender below the cap means part was already
      // restored; binding less is correct, never top up the gap.
      logger.warn('payment_rails.rehire_bonus_net_below_stamp', {
        jobId: job.id, stampMinor: existing, capMinor: cap, boundMinor: bound,
      });
    }
  }
  if (bindDisabled || !(eligible && useBonus && cap > 0 && existingCurrency === String(currency).toUpperCase())) {
    const { restoreUnrestoredJobBonus } = require('../jobBonusNet');
    const restored = await restoreUnrestoredJobBonus(job.id, {
      reason: 'job_rehire_ineligible',
    });
    if (!restored) {
      throw new AppError('Bonus tender could not be restored for this re-hire', 409, 'bonus_restore_failed');
    }
  }
  await client.query(
    `UPDATE jobs SET bonus_paid_minor = $2::bigint,
            bonus_spend_reference = CASE WHEN $2::bigint > 0 THEN $3 ELSE NULL END
      WHERE id = $1`,
    [job.id, bound, `job/${job.id}`],
  );
  return bound;
}

/**
 * Inside assignHelper's transaction, after the job row moved to accepted.
 * Returns { rail, currency, skipLegacyFinancials, skipLegacyCollateral }.
 *
 * G-1 (Emile decision, 2026-11-19): OxSteed Credit is the default payout
 * method when Stripe payout setup is absent. When the customer did not
 * explicitly choose a rail and the hire would otherwise default to the
 * Stripe rail, a helper with no Stripe payout setup is paid in OxSteed
 * Credit instead: the rail resolves to `credit` (payment mode) and the
 * existing Credit hold machinery pays the helper's Credit partner ledger
 * at completion (creditRail). An explicit `payment_rail: 'stripe'` choice
 * is left alone — the Stripe payout attempt then fails closed at money
 * time with no Connect account to pay into. The default only applies
 * where the rail engine resolves the payout method: with the engine off
 * (legacy mode) the recorded rail mirrors the customer's payment_method
 * and there is no Credit-payment hold machinery at accept time, so the
 * legacy rail is recorded unchanged.
 */
async function applyAcceptance(client, { job, bid, customerId, paymentMethod, requestedRail = null, body = {}, isImpersonated = false, onBonusSpent = null }) {
  let rail = requestedRail || legacyRailFor(paymentMethod);
  if (!flags.isEnabled('PAYMENT_RAILS')) {
    // Legacy mode: the money still moves by Stripe intent later, so
    // bonus tender applies exactly as on the stripe rail (offline
    // stays cash, no tender). Currency mirrors the bid.
    let bonusMinor = 0;
    // Currency truth is the job's settlement currency; a bid in
    // any other currency fails closed exactly as on the rail
    // engine path, instead of spending bonus in the bid's
    // currency against a charge in the job's.
    const money = require('../../validation/money');
    // A disabled/mismatched native card rail cannot bind or spend bonus at
    // acceptance for a job that could only later produce a USD card plan.
    const legacyCurrency = rail === 'stripe' ? railPolicy.assertCardCurrencyAllowed(job)
      : money.normalizeCurrency(job.settlement_currency) || money.normalizeCurrency(job.currency_code) || 'USD';
    if (bid.currency_code
      && money.normalizeCurrency(String(bid.currency_code)) !== legacyCurrency) {
      throw new AppError('The bid currency does not match the job currency', 409, 'bid_currency_mismatch', { currency_code: 'bid_currency_mismatch' });
    }
    const legacyAmount = Number(bid.amount_cents);
    // An impersonated session never spends the customer's bonus,
    // on the legacy path exactly as on the rail engine path. A
    // hand-back stamp re-binds or restores first (fix round 4).
    const legacyEligible = rail !== 'offline' && !isImpersonated
      && Number.isSafeInteger(legacyAmount) && legacyAmount > 0;
    const legacyBound = await bindExistingJobBonus(client, {
      job, customerId, currency: legacyCurrency,
      amountMinor: Number.isSafeInteger(legacyAmount) ? legacyAmount : 0,
      minChargeMinor: 50, body, eligible: legacyEligible,
    });
    if (legacyBound != null) {
      bonusMinor = legacyBound;
    } else if (legacyEligible) {
      bonusMinor = await spendJobBonusTender({
        job, customerId, currency: legacyCurrency, amountMinor: legacyAmount,
        minChargeMinor: 50, body, onBonusSpent,
      });
      if (bonusMinor > 0) {
        await client.query(
          `UPDATE jobs SET bonus_paid_minor = $2, bonus_spend_reference = $3 WHERE id = $1`,
          [job.id, bonusMinor, `job/${job.id}`],
        );
      }
    }
    await client.query('UPDATE jobs SET payment_rail = $2 WHERE id = $1', [job.id, rail]);
    return { rail, currency: legacyCurrency, bonusMinor, skipLegacyFinancials: false, skipLegacyCollateral: false, legacy: true };
  }
  const amountMinor = Number(bid.amount_cents);
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw new AppError('Bid amount is required to accept', 400, 'validation_failed', { amount: 'Valid bid amount required' });
  }
  const parties = await loadParties(client, { customerId, helperId: bid.helper_id });
  const options = await railPolicy.railOptions(client, { job, amountMinor, ...parties });
  // G-1 Credit default: no explicit rail was chosen, the hire would ride
  // the Stripe rail, and the helper has no Stripe payout setup. Pay in
  // OxSteed Credit when the credit rail is available as a payment (not
  // collateral — collateral mode still moves the money by Stripe, so it
  // is not a payout default). Otherwise keep the Stripe rail: the Stripe
  // payout attempt fails closed at money time, never silently.
  if (!requestedRail && rail === 'stripe') {
    const creditEntry = options.rails.find((r) => r.rail === 'credit');
    if (creditEntry && creditEntry.available && creditEntry.mode === 'payment'
      && !(await helperStripePayoutReady(client, bid.helper_id))) {
      rail = 'credit';
      logger.info('payment_rails.payout_defaulted_to_credit', {
        jobId: job.id, helperId: bid.helper_id, requested: 'stripe', currency: options.settlement_currency,
      });
    }
  }
  const entry = railPolicy.assertRailAvailable(options, rail);
  const currency = options.settlement_currency;
  if (bid.currency_code && String(bid.currency_code).trim().toUpperCase() !== currency) {
    throw new AppError('The bid currency does not match the job currency', 409, 'bid_currency_mismatch', { currency_code: 'bid_currency_mismatch' });
  }
  const country = options.country;
  const policy = await railPolicy.getCountryPolicy(client, country);
  let effectiveRail = rail;
  const result = { rail, currency, bonusMinor: 0, skipLegacyFinancials: false, skipLegacyCollateral: false, legacy: false };

  // Bonus tender (slice D, D-2232): bonus spends first on platform
  // rails, default on with UI opt-out, capped at the spendable
  // balance and at the bid minus a minimum real charge/hold. The
  // Credit hold and the later Stripe charge are reduced by the
  // bonus portion; job financials, platform fee and helper payout
  // stay at the full bid amount and settlement tops the bonus
  // portion up (creditRail.capturePayment / paymentCaptureService).
  // Offline is cash: no tender. The spend runs in its own
  // transaction (spendBonus locks lots, never the job row); if the
  // hire transaction later rolls back, assignHelper restores it via
  // onBonusSpent. An impersonated session never spends bonus.
  const creditPaymentRail = rail === 'credit' && entry.mode === 'payment';
  // An FX-converted Credit payment quotes conversion for the full
  // bid; reducing the hold after conversion would strand converted
  // Credit and misstate the quote. Tender parks on that path until
  // the quote itself carries the bonus reduction (D-2235).
  const fxConversion = creditPaymentRail
    && String(parties.customer?.preferred_currency || 'USD').trim().toUpperCase() !== currency;
  const tenderEligible = rail !== 'offline' && !isImpersonated && !fxConversion;
  const boundExisting = await bindExistingJobBonus(client, {
    job, customerId, currency, amountMinor,
    minChargeMinor: creditPaymentRail ? 1 : 50, body, eligible: tenderEligible,
  });
  if (boundExisting != null) {
    result.bonusMinor = boundExisting;
  } else if (tenderEligible) {
    result.bonusMinor = await spendJobBonusTender({
      job, customerId, currency, amountMinor,
      minChargeMinor: creditPaymentRail ? 1 : 50, body, onBonusSpent,
    });
    if (result.bonusMinor > 0) {
      await client.query(
        `UPDATE jobs SET bonus_paid_minor = $2, bonus_spend_reference = $3 WHERE id = $1`,
        [job.id, result.bonusMinor, `job/${job.id}`],
      );
    }
  }

  if (rail === 'offline') {
    if (entry.requires_offline_ack && body.offline_ack !== true) {
      throw new AppError('Confirm that direct payments are not covered by OxSteed', 422, 'offline_ack_required', { offline_ack: 'required' });
    }
    await offlineRail.recordAcceptanceAck(client, { job, amountMinor, currency });
  } else if (rail === 'credit' && entry.mode === 'payment') {
    const { setFinancialsMinor } = require('../../models/jobModel');
    const fin = await setFinancialsMinor(job.id, amountMinor, { currency, country, rail: 'credit' }, client);
    await creditRail.placePaymentHold(client, {
      job, bid, customer: parties.customer,
      amountMinor: amountMinor - result.bonusMinor, settlementCurrency: currency,
      fxQuoteId: body.fx_quote_id || null, creditQuoteId: body.credit_quote_id || null,
      platformFeeMinor: fin.platform_fee_cents, isImpersonated,
    });
    result.skipLegacyFinancials = true;
    result.skipLegacyCollateral = true;
  } else {
    // stripe, or credit in collateral mode (the money still moves by Stripe).
    effectiveRail = 'stripe';
    if (currency !== 'USD' || flags.isEnabled('COUNTRY_FEES')) {
      const { setFinancialsMinor } = require('../../models/jobModel');
      await setFinancialsMinor(job.id, amountMinor, { currency, country, rail: 'stripe' }, client);
      result.skipLegacyFinancials = true;
    }
    // USD collateral cannot back a non-USD price; collateral mode re-places
    // it in the job currency through the legacy path's currency argument.
    result.skipLegacyCollateral = currency !== 'USD' && !(rail === 'credit' && entry.mode === 'collateral');
  }
  await client.query(
    `UPDATE jobs SET payment_rail = $2, settlement_currency = $3, payment_rail_locked_at = NOW(),
            location_country_code = COALESCE(location_country_code, $4)
      WHERE id = $1`,
    [job.id, effectiveRail, currency, country]
  );
  result.rail = effectiveRail;
  logger.info('payment_rails.accepted', { jobId: job.id, rail: effectiveRail, requested: rail, currency, country, policy: Boolean(policy) });
  return result;
}

/** Rail-specific completion guards (inside completeJob's transaction). */
async function assertCompletable(client, job) {
  if (!flags.isEnabled('PAYMENT_RAILS')) return;
  if (railOf(job) === 'credit') {
    const payment = await creditRail.activePayment(client, job.id);
    if (!payment) throw new AppError('No Credit payment is held for this job', 409, 'credit_payment_missing');
  }
}

/** Rail-specific settlement on completion (inside completeJob's transaction). */
async function onComplete(client, job, { actorUserId }) {
  if (railOf(job) === 'credit') {
    const payment = await creditRail.activePayment(client, job.id);
    if (payment) return { rail: 'credit', ...(await creditRail.capturePayment(client, { job, actorUserId })) };
  }
  return { rail: railOf(job) };
}

/** After a cancellation commits: give held money back. Idempotent. */
async function onCancelled(jobId) {
  const pool = require('../../db');
  const { withTransaction } = require('../../utils/transaction');
  await withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM jobs WHERE id = $1 FOR UPDATE', [jobId]);
    if (!rows[0]) return;
    await creditRail.releasePayment(client, { job: rows[0], reason: 'job_cancelled' });
  }, 'payment_rails_cancel_credit');
  const { rows: held } = await pool.query(
    `SELECT id, stripe_payment_intent_id FROM payments
      WHERE job_id = $1 AND charge_model = 'platform_hold' AND status = 'authorized'`,
    [jobId]
  );
  if (!held.length) return;
  const stripe = require('../../practice/stripeClient.js').getStripeClient();
  const chargeModel = require('../stripeChargeModel');
  for (const payment of held) {
    // Fix round 8: refund under the payment row lock, the same
    // lock settlePlatformHold takes before transferring. The
    // unlocked refund could land between settle's refund-state
    // check and its transfer, paying the helper from a hold
    // the customer was just refunded. Re-check state under the
    // lock: a row captured since the scan is settled money,
    // never refunded here.
    await withTransaction(pool, async (client) => {
      const { rows } = await client.query(
        'SELECT id, status, stripe_payment_intent_id FROM payments WHERE id = $1 FOR UPDATE',
        [payment.id]);
      const fresh = rows[0];
      if (!fresh || fresh.status !== 'authorized') return;
      const released = await chargeModel.releaseIntent(stripe, { intentId: fresh.stripe_payment_intent_id, model: 'platform_hold', idempotencyKey: require('../jobBonusNet').canonicalReleaseKey(fresh.id) });
      if (!released) throw new Error('platform_hold refund not yet succeeded');
      await client.query(
        `UPDATE payments SET status = 'refunded', payment_hold_status = 'released', refunded_at = NOW(), updated_at = NOW(),
                metadata = (COALESCE(metadata, '{}'::jsonb)
                  || '{"bonusLegRetiredVerified":true}'::jsonb) - 'bonusLegRetirePending'
          WHERE id = $1 AND status = 'authorized'`,
        [fresh.id]
      );
    }, 'payment_rails_cancel_platform_hold');
  }
}

module.exports = {
  legacyRailFor,
  railOf,
  paymentMethodForRequest,
  applyAcceptance,
  helperStripePayoutReady,
  assertCompletable,
  onComplete,
  onCancelled,
  loadParties,
};
