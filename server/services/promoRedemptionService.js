'use strict';

/**
 * Platform promo code redemption (analytics decision 2).
 *
 * Codes live in discount_codes (created by platform admins). Funding follows
 * each surface's existing promo model (see migrations 905 and
 * 20261222060000): jobs, bookings, and marketplace are platform-funded, food
 * is restaurant-funded (the food checkout already applied these codes as an
 * order discount). Marketplace codes are platform-admin created with no
 * seller funding consent on record, so the platform funds them and the
 * order keeps its gross subtotal/tax/shipping beside discount_cents for
 * seller settlement. Callers pass `fundableCents`: jobs, the platform fee
 * left for discounts (helper net unchanged); bookings, the charge above
 * the Stripe minimum (the platform collects booking payments itself);
 * food and marketplace, the merchandise subtotal (tax and shipping are
 * never discounted). A discount that cannot be funded is refused
 * (promo_not_fundable), never shifted onto another party.
 *
 * Money is integer minor units. Fixed codes have a currency (legacy rows
 * without one are USD); percentage codes apply in any currency unless one is
 * set. Redemption runs inside the caller's checkout transaction: the code row
 * is locked FOR UPDATE, global and per-user limits are counted from
 * promo_redemptions, and the reservation is idempotent per checkout key.
 * Reversal (payment failed/cancelled, refund, booking ended) is idempotent
 * and releases the usage slot.
 *
 * D-2580..D-2582 (remainder): partial refunds and lost disputes
 * pro-rate the funded discount by the cumulative value returned
 * (applyPromoValueReturn) instead of keeping it whole until a full
 * refund; an opened dispute holds its share and a won dispute
 * reinstates it (applyPromoDispute); a manual payment proof reserves
 * through this same ledger and redeems only on confirmation. Every
 * adjustment is an append-only, idempotent audit row; the usage slot
 * is released only when the final reversal reaches the full discount,
 * because a buyer who kept part of the order kept part of the promo.
 */

const { AppError } = require('../middleware/errorHandler');

const SURFACES = Object.freeze(['job', 'booking', 'food', 'marketplace']);
const FUNDED_BY = Object.freeze({ job: 'platform', booking: 'platform', food: 'restaurant', marketplace: 'platform' });
const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{1,49}$/;

function normalizeCode(code) {
  const value = String(code || '').trim().toUpperCase();
  return CODE_RE.test(value) ? value : null;
}

function promoError(code, message, status = 409, details = undefined) {
  return new AppError(message, status, code, details);
}

function computeDiscount(promo, grossCents) {
  if (promo.discount_type === 'percentage') {
    // D-3165 exact percent: 7.1% is 710 basis points, never rounded
    // to a whole percent. Parse the decimal string, floor to cents.
    const raw = String(promo.discount_amount).trim();
    const m = /^(\d+)(?:\.(\d{1,4}))?$/.exec(raw);
    if (!m) return 0;
    const bp = BigInt(m[1]) * 100n + BigInt((m[2] || '').padEnd(2, '0').slice(0, 2) || '0')
      + (Number((m[2] || '').slice(2, 4) || 0) >= 50 ? 1n : 0n);
    if (bp <= 0n) return 0;
    let discount = Number((BigInt(grossCents) * (bp > 10000n ? 10000n : bp)) / 10000n);
    if (promo.max_discount_cents != null) discount = Math.min(discount, Number(promo.max_discount_cents));
    return Math.max(0, Math.min(discount, grossCents));
  }
  if (promo.discount_type === 'fixed_cents') return Math.max(0, Math.min(Number(promo.discount_amount), grossCents));
  return 0;
}

/**
 * Validate a code for a checkout. Read-only unless `lock` is true (then the
 * code row is locked FOR UPDATE on `db`, which must be a transaction client).
 * Returns { promo, discountCents, computedCents } or throws a promo_* error.
 */
async function evaluatePromo(db, { code, userId, surface, currency, grossCents, fundableCents, lock = false, eligibleCategories = null, eligibleProductIds = null, eligibleLines = null, excludeReferenceId = null }) {
  const normalized = normalizeCode(code);
  if (!normalized) throw promoError('promo_invalid', 'This promo code is not valid', 404);
  if (!userId) throw promoError('promo_sign_in_required', 'Sign in to use a promo code', 401);
  if (!SURFACES.includes(surface)) throw new Error('Unknown promo surface');
  const ccy = String(currency || '').toUpperCase();
  if (!/^[A-Z]{3}$/.test(ccy)) throw new Error('Currency is required');
  const gross = Math.round(Number(grossCents));
  if (!Number.isSafeInteger(gross) || gross <= 0) throw new Error('Gross amount must be positive integer cents');
  const { rows: [promo] } = await db.query(
    `SELECT id, code, description, discount_type, discount_amount::TEXT AS discount_amount,
            max_discount_cents::TEXT AS max_discount_cents, usage_limit, COALESCE(usage_count, 0) AS usage_count,
            min_order_cents::TEXT AS min_order_cents, max_order_cents::TEXT AS max_order_cents,
            status, start_date, end_date, per_user_limit, currency_code, applicable_surfaces,
            applicable_categories, applicable_products,
            (start_date IS NULL OR start_date <= NOW()) AS started,
            (end_date IS NULL OR end_date >= NOW()) AS not_expired
       FROM discount_codes WHERE UPPER(code) = $1
       ${lock ? 'FOR UPDATE' : ''}`,
    [normalized]);
  if (!promo || promo.status !== 'active') throw promoError('promo_invalid', 'This promo code is not valid', 404);
  if (!promo.started) throw promoError('promo_not_started', 'This promo code is not active yet');
  if (!promo.not_expired) throw promoError('promo_expired', 'This promo code has expired');
  if (promo.applicable_surfaces && !promo.applicable_surfaces.includes(surface)) {
    throw promoError('promo_surface_not_supported', 'This promo code cannot be used for this checkout');
  }
  // D-2477: a category/product-restricted code fails closed on any
  // checkout that cannot prove an eligible line; restrictions are
  // never silently widened to the whole cart or another surface.
  if (Array.isArray(promo.applicable_categories) && promo.applicable_categories.length) {
    const cats = (eligibleCategories || []).map((c) => String(c || '').toLowerCase());
    if (!promo.applicable_categories.some((c) => cats.includes(String(c).toLowerCase()))) {
      throw promoError('promo_not_applicable', 'This promo code does not apply to these items');
    }
  }
  if (Array.isArray(promo.applicable_products) && promo.applicable_products.length) {
    const ids = new Set((eligibleProductIds || []).map(String));
    if (!promo.applicable_products.some((id) => ids.has(String(id)))) {
      throw promoError('promo_not_applicable', 'This promo code does not apply to these items');
    }
  }
  const codeCurrency = promo.currency_code || (promo.discount_type === 'fixed_cents' ? 'USD' : null);
  if (codeCurrency && codeCurrency !== ccy) {
    throw promoError('promo_currency_mismatch', 'This promo code is for a different currency', 409, { currency: codeCurrency });
  }
  if (promo.min_order_cents != null && gross < Number(promo.min_order_cents)) {
    throw promoError('promo_min_order_not_met', 'The order is below this promo code\'s minimum', 409,
      { minOrderCents: Number(promo.min_order_cents), currency: ccy });
  }
  if (promo.max_order_cents != null && gross > Number(promo.max_order_cents)) {
    throw promoError('promo_max_order_exceeded', 'The order is above this promo code\'s maximum', 409,
      { maxOrderCents: Number(promo.max_order_cents), currency: ccy });
  }
  // excludeReferenceId: the caller's own live reservation on the
  // checkout being resumed/replaced (same cart) does not count
  // against itself; it is either reused as-is or reversed when the
  // stale order retires, before any new reservation is taken.
  const { rows: [counts] } = await db.query(
    `SELECT COUNT(*)::INT AS total, COUNT(*) FILTER (WHERE user_id = $2)::INT AS mine
       FROM promo_redemptions WHERE discount_code_id = $1 AND status <> 'reversed'
         AND NOT ($3::TEXT IS NOT NULL AND surface = $4 AND reference_id = $3)`,
    [promo.id, userId, excludeReferenceId == null ? null : String(excludeReferenceId), surface]);
  if (promo.usage_limit != null && counts.total >= Number(promo.usage_limit)) {
    throw promoError('promo_usage_limit_reached', 'This promo code has been fully used');
  }
  if (promo.per_user_limit != null && counts.mine >= Number(promo.per_user_limit)) {
    throw promoError('promo_user_limit_reached', 'You have already used this promo code');
  }
  // D-3165 eligible-line base: a category/product code discounts only
  // matching lines, never the whole subtotal. Callers that cannot
  // prove lines keep the fail-closed restriction check above.
  let eligibleGrossCents = gross;
  const restricted = (Array.isArray(promo.applicable_categories) && promo.applicable_categories.length)
    || (Array.isArray(promo.applicable_products) && promo.applicable_products.length);
  if (restricted && Array.isArray(eligibleLines)) {
    const cats = new Set((promo.applicable_categories || []).map((c) => String(c).toLowerCase()));
    const ids = new Set((promo.applicable_products || []).map(String));
    eligibleGrossCents = eligibleLines.reduce((sum, line) => {
      const match = (cats.size && cats.has(String(line.category || '').toLowerCase()))
        || (ids.size && ids.has(String(line.productId)));
      return match ? sum + Math.max(0, Math.floor(Number(line.amountCents) || 0)) : sum;
    }, 0);
    if (eligibleGrossCents <= 0) {
      throw promoError('promo_not_applicable', 'This promo code does not apply to these items');
    }
  }
  const computedCents = computeDiscount(promo, eligibleGrossCents);
  const cap = Math.max(0, Math.floor(Number(fundableCents) || 0));
  const discountCents = Math.min(computedCents, cap);
  if (discountCents <= 0) {
    throw promoError('promo_not_fundable', 'This promo code cannot reduce this checkout', 409, { computedCents, currency: ccy });
  }
  return { promo, discountCents, computedCents, eligibleGrossCents, limited: discountCents < computedCents, currency: ccy, code: promo.code,
    fundedBy: FUNDED_BY[surface], label: promo.description || promo.code };
}

/**
 * Reserve a redemption inside the caller's transaction. Idempotent per
 * idempotencyKey: a replay returns the existing live reservation.
 */
async function reservePromo(client, args) {
  const { userId, surface, referenceId, idempotencyKey, providerReference = null } = args;
  const key = String(idempotencyKey || '').slice(0, 200);
  if (!key) throw new Error('Promo idempotency key is required');
  const existing = await client.query(
    `SELECT * FROM promo_redemptions WHERE idempotency_key = $1`, [key]);
  if (existing.rows[0]) {
    const row = existing.rows[0];
    if (row.status === 'reversed') throw promoError('promo_reservation_reversed', 'This promo reservation was released; start checkout again');
    return { redemption: row, replayed: true, discountCents: Number(row.discount_cents) };
  }
  const evaluation = await evaluatePromo(client, { ...args, lock: true });
  const { rows: [redemption] } = await client.query(
    `INSERT INTO promo_redemptions (discount_code_id, code, user_id, surface, reference_id, idempotency_key,
        currency_code, gross_cents, discount_cents, provider_reference, funded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
    [evaluation.promo.id, evaluation.code, userId, surface, String(referenceId), key, evaluation.currency,
      Math.round(Number(args.grossCents)), evaluation.discountCents, providerReference, FUNDED_BY[surface]]);
  await client.query(`UPDATE discount_codes SET usage_count = COALESCE(usage_count, 0) + 1, updated_at = NOW() WHERE id = $1`,
    [evaluation.promo.id]);
  if (args.adjustmentKind) {
    await insertAdjustment(client, {
      redemptionId: redemption.id, kind: args.adjustmentKind, amountCents: 0,
      cumulativeReversedCents: 0, finalReversedCents: 0, heldReversedCents: 0,
      currencyCode: evaluation.currency, reason: args.adjustmentReason || null,
      sourceReference: args.adjustmentSourceReference || null,
      actorUserId: userId, idempotencyKey: `${key}:adjustment`,
    });
  }
  return { redemption, replayed: false, discountCents: evaluation.discountCents, limited: evaluation.limited };
}

async function attachProviderReference(db, redemptionId, providerReference) {
  await db.query(`UPDATE promo_redemptions SET provider_reference = $2 WHERE id = $1 AND status = 'reserved'`,
    [redemptionId, providerReference]);
}

/** Mark the live redemption for a reference as redeemed (payment succeeded).
 *  Returns the number of redemptions transitioned. When `out` is given,
 *  out.transitioned receives the transitioned rows (id, user_id,
 *  discount_cents, currency_code) so callers can react per redemption
 *  without a second query. */
async function markRedeemed(db, { surface, referenceId = null, providerReference = null, adjustmentKind = null, adjustmentReason = null, adjustmentSourceReference = null, actorUserId = null }, out = null) {
  const { rows } = await db.query(
    `UPDATE promo_redemptions SET status = 'redeemed', redeemed_at = COALESCE(redeemed_at, NOW())
      WHERE status = 'reserved' AND surface = $1
        AND (($2::TEXT IS NOT NULL AND reference_id = $2) OR ($3::TEXT IS NOT NULL AND provider_reference = $3))
      RETURNING id, user_id, discount_cents, currency_code, reversed_cents, final_reversed_cents, held_reversed_cents`, [surface, referenceId == null ? null : String(referenceId), providerReference]);
  if (adjustmentKind) {
    for (const row of rows) {
      await insertAdjustment(db, {
        redemptionId: row.id, kind: adjustmentKind, amountCents: 0,
        cumulativeReversedCents: Number(row.reversed_cents || 0),
        finalReversedCents: Number(row.final_reversed_cents || 0),
        heldReversedCents: Number(row.held_reversed_cents || 0),
        currencyCode: row.currency_code, reason: adjustmentReason,
        sourceReference: adjustmentSourceReference, actorUserId,
        idempotencyKey: `promo:${row.id}:${adjustmentKind}:${adjustmentSourceReference || referenceId || providerReference}`,
      });
    }
  }
  if (out) out.transitioned = rows;
  return rows.length;
}

async function insertAdjustment(db, a) {
  const { rows } = await db.query(
    `INSERT INTO promo_redemption_adjustments
       (redemption_id, kind, amount_cents, cumulative_reversed_cents,
        final_reversed_cents, held_reversed_cents, cumulative_value_cents,
        original_value_cents, currency_code, reason, source_reference,
        actor_user_id, idempotency_key)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     ON CONFLICT (idempotency_key) DO NOTHING RETURNING *`,
    [a.redemptionId, a.kind, a.amountCents, a.cumulativeReversedCents,
      a.finalReversedCents, a.heldReversedCents,
      a.cumulativeValueCents ?? null, a.originalValueCents ?? null,
      a.currencyCode, a.reason ? String(a.reason).slice(0, 120) : null,
      a.sourceReference ? String(a.sourceReference).slice(0, 200) : null,
      a.actorUserId || null, String(a.idempotencyKey).slice(0, 250)]);
  return rows[0] || null;
}

/**
 * Reverse the live redemption in full (idempotent); releases the usage
 * slot and records the final adjustment delta in the same statement,
 * so a prior partial pro-rating is topped up to the full discount
 * exactly once and never double-counted.
 */
async function reversePromo(db, { surface, referenceId = null, providerReference = null, reason, adjustmentKind = 'full_reversal', adjustmentSourceReference = null, actorUserId = null }) {
  const { rows } = await db.query(
    `WITH prior AS (
       SELECT id, COALESCE(reversed_cents, 0) AS prior_reversed
         FROM promo_redemptions
        WHERE status <> 'reversed' AND surface = $1
          AND (($2::TEXT IS NOT NULL AND reference_id = $2) OR ($3::TEXT IS NOT NULL AND provider_reference = $3))
        FOR UPDATE),
     reversed AS (
       UPDATE promo_redemptions pr
          SET status = 'reversed', reversed_at = NOW(), reversal_reason = LEFT($4, 120),
              final_reversed_cents = pr.discount_cents,
              held_reversed_cents = pr.discount_cents,
              reversed_cents = pr.discount_cents,
              last_adjustment_at = NOW()
         FROM prior
        WHERE pr.id = prior.id
        RETURNING pr.id, pr.discount_code_id, pr.discount_cents, pr.currency_code,
                  prior.prior_reversed),
     adjusted AS (
       INSERT INTO promo_redemption_adjustments
         (redemption_id, kind, amount_cents, cumulative_reversed_cents,
          final_reversed_cents, held_reversed_cents, currency_code, reason,
          source_reference, actor_user_id, idempotency_key)
       SELECT id, $5, discount_cents - prior_reversed, discount_cents,
              discount_cents, discount_cents, currency_code, LEFT($4, 120),
              $6, $7, 'promo:' || id || ':full-reversal'
         FROM reversed
       ON CONFLICT (idempotency_key) DO NOTHING RETURNING id)
     UPDATE discount_codes d SET usage_count = GREATEST(0, COALESCE(d.usage_count, 0) - r.n), updated_at = NOW()
       FROM (SELECT discount_code_id, COUNT(*)::INT AS n FROM reversed GROUP BY 1) r
      WHERE d.id = r.discount_code_id
      RETURNING d.id`,
    [surface, referenceId == null ? null : String(referenceId), providerReference,
      String(reason || 'reversed'), adjustmentKind,
      adjustmentSourceReference ? String(adjustmentSourceReference).slice(0, 200) : null,
      actorUserId || null]);
  return rows.length;
}

/** Pure pro-rating: floor(discount * cumulative / original), full at
 *  or past the original value. Integer math only. */
function proRatedReversalCents(discountCents, cumulativeValueCents, originalValueCents) {
  const discount = Number(discountCents);
  const cumulative = Number(cumulativeValueCents);
  const original = Number(originalValueCents);
  if (!Number.isSafeInteger(discount) || discount < 0
    || !Number.isSafeInteger(cumulative) || cumulative < 0
    || !Number.isSafeInteger(original) || original <= 0) {
    throw promoError('promo_adjustment_invalid', 'Promo adjustment amounts are invalid', 409);
  }
  if (cumulative >= original) return discount;
  return Number((BigInt(discount) * BigInt(cumulative)) / BigInt(original));
}

const VALUE_RETURN_KINDS = Object.freeze(['refund', 'dispute_hold', 'dispute_lost', 'dispute_reinstate']);

/**
 * D-2580/D-2582: compose a value return (partial/full refund, dispute
 * hold/lost/won) into the shared ledger. The caller supplies the
 * CUMULATIVE value returned against the original value, so repeated
 * partials converge on one target and replays are no-ops; the
 * idempotency key makes each source event apply at most once.
 * Final kinds (refund, dispute_lost) raise final_reversed_cents;
 * dispute_hold raises only the provisional hold; dispute_reinstate
 * clears the hold back to the final floor. The usage slot releases
 * only when a final kind reaches the full discount. No live promo is
 * a skip, never an error: most charges carry no promo. Ambiguity,
 * currency mismatch, and invalid amounts fail closed.
 * Runs on the caller's transaction client when one is given.
 */
async function applyPromoValueReturn(db, args) {
  const {
    surface = null, referenceId = null, providerReference = null,
    kind, cumulativeValueCents = null, originalValueCents = null, exactMarketplaceDiscountCents = null,
    currencyCode = null, reason = null, sourceReference = null,
    actorUserId = null, idempotencyKey,
  } = args || {};
  if (!VALUE_RETURN_KINDS.includes(kind)) throw new Error('Unknown promo adjustment kind');
  const key = String(idempotencyKey || '').slice(0, 250);
  if (!key) throw new Error('Promo adjustment idempotency key is required');
  if (!referenceId && !providerReference) throw new Error('Promo adjustment reference is required');
  if (surface && !SURFACES.includes(surface)) throw new Error('Unknown promo surface');

  const prior = await db.query(
    'SELECT * FROM promo_redemption_adjustments WHERE idempotency_key = $1', [key]);
  if (prior.rows[0]) return { applied: false, replayed: true, adjustment: prior.rows[0] };

  const { rows } = await db.query(
    `SELECT * FROM promo_redemptions
      WHERE status <> 'reversed'
        AND ($1::TEXT IS NULL OR surface = $1)
        AND (($2::TEXT IS NOT NULL AND reference_id = $2)
          OR ($3::TEXT IS NOT NULL AND provider_reference = $3))
      ORDER BY id FOR UPDATE`,
    [surface, referenceId == null ? null : String(referenceId), providerReference]);
  if (!rows.length) return { applied: false, skipped: 'no_live_promo' };
  if (rows.length > 1) {
    throw promoError('promo_adjustment_ambiguous',
      'More than one live promo matches this payment; refusing to guess', 409);
  }
  const redemption = rows[0];
  const ccy = currencyCode ? String(currencyCode).toUpperCase() : null;
  if (ccy && ccy !== redemption.currency_code) {
    throw promoError('promo_currency_mismatch',
      'Promo currency does not match the returned payment', 409, { currency: redemption.currency_code });
  }
  const discount = Number(redemption.discount_cents);
  let finalReversed = Number(redemption.final_reversed_cents || 0);
  let heldReversed = Number(redemption.held_reversed_cents || 0);
  const priorEffective = Math.max(finalReversed, heldReversed);
  let target = null;
  if (kind === 'dispute_reinstate') {
    heldReversed = finalReversed;
  } else {
    if(exactMarketplaceDiscountCents!=null) {
      // Only internally derived reviewed line evidence can select the exact
      // original discount. Recompute from immutable successful refund rows;
      // never trust a caller-supplied amount independently.
      if(kind!=='refund'||surface!=='marketplace'||!referenceId)throw promoError('promo_adjustment_ambiguous','Exact promo return evidence is invalid',409);
      const exact=await require('./marketplaceLineRefundAllocations').exactSettledTargets(db,referenceId);
      if(!exact?.count||exact.unlinked||exact.discount!==exactMarketplaceDiscountCents||exact.discount>discount)throw promoError('promo_adjustment_ambiguous','Exact promo return evidence is invalid',409);
      target=exact.discount;
    } else target = proRatedReversalCents(discount, cumulativeValueCents, originalValueCents);
    if (kind === 'dispute_hold') heldReversed = Math.max(heldReversed, target);
    else {
      finalReversed = Math.max(finalReversed, target);
      heldReversed = Math.max(heldReversed, finalReversed);
    }
  }
  const effective = Math.max(finalReversed, heldReversed);
  const fullyReversed = finalReversed >= discount && kind !== 'dispute_hold' && kind !== 'dispute_reinstate';
  const disputeState = kind === 'dispute_hold' ? 'held'
    : kind === 'dispute_lost' ? 'lost'
      : kind === 'dispute_reinstate' ? 'won' : redemption.dispute_state;
  const { rows: [updated] } = await db.query(
    `UPDATE promo_redemptions
        SET final_reversed_cents = $2, held_reversed_cents = $3,
            reversed_cents = $4, dispute_state = $5,
            status = CASE WHEN $6 THEN 'reversed' ELSE status END,
            reversed_at = CASE WHEN $6 THEN NOW() ELSE reversed_at END,
            reversal_reason = CASE WHEN $6 THEN LEFT($7, 120) ELSE reversal_reason END,
            last_adjustment_at = NOW()
      WHERE id = $1 AND status <> 'reversed'
      RETURNING *`,
    [redemption.id, finalReversed, heldReversed, effective, disputeState,
      fullyReversed, String(reason || kind)]);
  if (!updated) return { applied: false, skipped: 'already_reversed' };
  if (fullyReversed) {
    await db.query(
      `UPDATE discount_codes SET usage_count = GREATEST(0, COALESCE(usage_count, 0) - 1), updated_at = NOW()
        WHERE id = $1`, [redemption.discount_code_id]);
  }
  const adjustment = await insertAdjustment(db, {
    redemptionId: redemption.id, kind, amountCents: effective - priorEffective,
    cumulativeReversedCents: effective, finalReversedCents: finalReversed,
    heldReversedCents: heldReversed,
    cumulativeValueCents: kind === 'dispute_reinstate' ? null : Number(cumulativeValueCents),
    originalValueCents: kind === 'dispute_reinstate' ? null : Number(originalValueCents),
    currencyCode: redemption.currency_code, reason, sourceReference,
    actorUserId, idempotencyKey: key,
  });
  if (!adjustment) return { applied: false, replayed: true };
  return {
    applied: true, replayed: false, adjustment, redemption: updated,
    discountCents: discount, reversedCents: effective,
    netDiscountCents: discount - effective, fullyReversed,
    targetReversedCents: target,
  };
}

/**
 * D-2582: resolve a Stripe dispute against the shared ledger. Phase
 * 'held' (dispute created) provisionally holds the disputed share,
 * 'lost' finalizes it, 'won' reinstates it. The cumulative basis
 * composes with refunds already recorded on the surface counter
 * (marketplace transaction, food order counter, job payment), so a
 * partial refund followed by a dispute on the remainder converges on
 * the full discount instead of double-counting or under-reversing.
 * Food promos carry no provider reference, so the caller may hint the
 * food order id from charge metadata.
 */
async function applyPromoDispute(db, { dispute, phase, foodOrderId = null, marketplaceOrderId = null }) {
  const disputeId = dispute?.id ? String(dispute.id) : null;
  const piId = typeof dispute?.payment_intent === 'string'
    ? dispute.payment_intent : dispute?.payment_intent?.id || null;
  if (!disputeId || !['held', 'lost', 'won'].includes(phase)) {
    return { applied: false, skipped: 'invalid_dispute' };
  }
  const kind = phase === 'held' ? 'dispute_hold' : phase === 'lost' ? 'dispute_lost' : 'dispute_reinstate';
  const key = `stripe-dispute:${disputeId}:${phase}:promo`;
  if (phase === 'won') {
    const byProvider = piId ? await applyPromoValueReturn(db, {
      providerReference: piId, kind, reason: 'dispute_won',
      sourceReference: disputeId, idempotencyKey: key,
      currencyCode: dispute.currency || null }) : { applied: false, skipped: 'no_payment_intent' };
    if (byProvider.applied || byProvider.replayed) return byProvider;
    if (foodOrderId) {
      return applyPromoValueReturn(db, {
        surface: 'food', referenceId: foodOrderId, kind, reason: 'dispute_won',
        sourceReference: disputeId, idempotencyKey: key,
        currencyCode: dispute.currency || null });
    }
    if (piId) {
      const { rows: [foodOrder] } = await db.query(
        'SELECT id FROM food_orders WHERE stripe_payment_intent_id = $1 ORDER BY id LIMIT 1', [piId]);
      if (foodOrder) {
        return applyPromoValueReturn(db, {
          surface: 'food', referenceId: foodOrder.id, kind, reason: 'dispute_won',
          sourceReference: disputeId, idempotencyKey: key,
          currencyCode: dispute.currency || null });
      }
    }
    return byProvider;
  }
  const disputeAmount = Number(dispute.amount);
  if (!Number.isSafeInteger(disputeAmount) || disputeAmount <= 0) {
    return { applied: false, skipped: 'no_dispute_amount' };
  }
  // Find the live redemption first so the basis reads its surface.
  const { rows } = await db.query(
    `SELECT * FROM promo_redemptions WHERE status <> 'reversed' AND (
       ($1::TEXT IS NOT NULL AND provider_reference = $1)
       OR ($2::TEXT IS NOT NULL AND surface = 'food' AND reference_id = $2)
       OR ($3::TEXT IS NOT NULL AND surface = 'marketplace' AND reference_id = $3)
       OR ($1::TEXT IS NOT NULL AND surface = 'food' AND reference_id IN
             (SELECT id::text FROM food_orders WHERE stripe_payment_intent_id = $1))
       OR ($1::TEXT IS NOT NULL AND surface = 'marketplace' AND reference_id IN
             (SELECT order_id::text FROM marketplace_transactions WHERE payment_intent_id = $1)))
     ORDER BY id`,
    [piId, foodOrderId == null ? null : String(foodOrderId),
      marketplaceOrderId == null ? null : String(marketplaceOrderId)]);
  if (!rows.length) return { applied: false, skipped: 'no_live_promo' };
  if (rows.length > 1) {
    throw promoError('promo_adjustment_ambiguous',
      'More than one live promo matches this dispute; refusing to guess', 409);
  }
  const redemption = rows[0];
  let cumulativeValueCents = disputeAmount;
  let originalValueCents = null;
  if (redemption.surface === 'marketplace') {
    const { rows: [tx] } = await db.query(
      `SELECT mt.amount_cents, mt.refunded_amount_cents, o.total_cents, o.bonus_paid_minor
         FROM marketplace_orders o
         LEFT JOIN marketplace_transactions mt ON mt.order_id = o.id
        WHERE o.id::text = $1 ORDER BY mt.id DESC LIMIT 1`,
      [redemption.reference_id]);
    if (tx) {
      const charge = Number(tx.amount_cents || 0);
      const total = Number(tx.total_cents || 0);
      const bonus = Math.max(0, Number(tx.bonus_paid_minor || 0));
      // On 'lost' the retail dispute stamp already added this dispute
      // to refunded_amount_cents; on 'held' it has not run yet.
      const cashReturned = Math.min(charge,
        Number(tx.refunded_amount_cents || 0) + (phase === 'held' ? disputeAmount : 0));
      const bonusReturned = charge > 0 ? Math.floor((bonus * cashReturned) / charge) : bonus;
      cumulativeValueCents = cashReturned + bonusReturned;
      originalValueCents = total > 0 ? total : charge + bonus;
    }
  } else if (redemption.surface === 'food') {
    const { rows: [order] } = await db.query(
      'SELECT total_cents, bonus_paid_minor, metadata FROM food_orders WHERE id::text = $1',
      [redemption.reference_id]);
    if (order) {
      const total = Number(order.total_cents || 0);
      const bonus = Math.min(total, Math.max(0, Number(order.bonus_paid_minor || 0)));
      const cashTotal = total - bonus;
      const meta = order.metadata && typeof order.metadata === 'object' ? order.metadata : {};
      const counter = Math.max(0, Number(meta.refunded_cents) || 0, Number(meta.admin_refunded_cents) || 0);
      // On 'lost' the food dispute stamp already grossed this dispute
      // into the counter; on 'held' gross it up here the same way.
      const grossDispute = cashTotal > 0
        ? Math.min(total, Math.ceil((disputeAmount * total) / cashTotal)) : total;
      cumulativeValueCents = Math.min(total, counter + (phase === 'held' ? grossDispute : 0));
      originalValueCents = total;
    }
  } else if (redemption.surface === 'job') {
    const { rows: [payment] } = await db.query(
      `SELECT amount, refunded_amount FROM payments
        WHERE stripe_payment_intent_id = $1 ORDER BY id DESC LIMIT 1`, [piId]);
    if (payment) {
      const original = Math.round(Number(payment.amount || 0) * 100);
      const refunded = Math.round(Number(payment.refunded_amount || 0) * 100);
      cumulativeValueCents = Math.min(original, refunded + disputeAmount);
      originalValueCents = original;
    }
  } else if (redemption.surface === 'booking') {
    const { rows: [booking] } = await db.query(
      'SELECT payment_amount_cents FROM booking_requests WHERE id::text = $1',
      [redemption.reference_id]);
    if (booking && Number(booking.payment_amount_cents) > 0) {
      originalValueCents = Number(booking.payment_amount_cents);
      cumulativeValueCents = Math.min(originalValueCents, disputeAmount);
    }
  }
  if (!originalValueCents || originalValueCents <= 0) {
    // No surface basis could be proven: fail closed rather than
    // pro-rating against an invented denominator. The webhook retry
    // and reconciliation exception carry the operator trail.
    throw promoError('promo_dispute_basis_unproven',
      'Promo dispute basis could not be proven for this payment', 409);
  }
  return applyPromoValueReturn(db, {
    surface: redemption.surface, referenceId: redemption.reference_id,
    kind, cumulativeValueCents, originalValueCents,
    currencyCode: dispute.currency || null,
    reason: phase === 'held' ? 'dispute_opened' : 'dispute_lost',
    sourceReference: disputeId, idempotencyKey: key,
  });
}

/** Map a promo AppError to a client-safe response body. */
function promoErrorBody(err) {
  return { code: err.code, message: err.message, details: err.fields && Object.keys(err.fields).length ? err.fields : undefined };
}

module.exports = {
  SURFACES, FUNDED_BY, normalizeCode, computeDiscount, evaluatePromo, reservePromo, attachProviderReference,
  markRedeemed, reversePromo, promoErrorBody, proRatedReversalCents,
  applyPromoValueReturn, applyPromoDispute, insertAdjustment,
};
