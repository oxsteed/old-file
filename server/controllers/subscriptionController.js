const logger = require('../utils/logger');
const crypto = require('crypto');
const { normalizeCurrency, isMinorAmount } = require('../validation/money');
const { AppError } = require('../middleware/errorHandler');
const { isPracticeMode } = require('../practice/runtime');
if (!process.env.STRIPE_SECRET_KEY && !isPracticeMode()) {
  logger.error('[FATAL] STRIPE_SECRET_KEY is not set - subscription features will fail.');
}
const stripe = require('../practice/stripeClient.js').getStripeClient();
const db = require('../db');
const { userContactRead: contactRead } = require('../security/userContactRead');
const subscriptionContact = [{ alias: 'u', prefix: 'subscriber', fields: { email: 'email' }, deleted: 'null' }];
const { withTransaction } = require('../utils/transaction');
const pricingService = require('../services/pricingService');
const { subscriptionPeriod } = require('../utils/stripePayload');
const { envFlagEnabled } = require('../middleware/featureFlags');

// Phase 5 — Credit Everywhere: subscription Credit payments stay behind this
// flag (locked decision #10: wire behind flags before un-hide). Fail-closed.
function subscriptionsCreditEnabled() {
  return envFlagEnabled('SUBSCRIPTIONS_CREDIT_ENABLED', false);
}

let plansActiveColumn = null;

function requireHostedStripeUrl(session, code = 'stripe_checkout_unavailable') {
  const url = typeof session?.url === 'string' ? session.url.trim() : '';
  if (!/^https:\/\//i.test(url)) {
    throw new AppError('Payment handoff is temporarily unavailable', 503, code);
  }
  return url;
}

async function getPlansActiveColumn() {
  // Cache schema detection to avoid repeated catalog queries (~5-10ms each)
  if (plansActiveColumn !== null) {
    return plansActiveColumn;
  }

  const { rows } = await db.query(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'plans'
       AND column_name IN ('active', 'is_active')`
  );
  const names = rows.map((r) => r.column_name);
  plansActiveColumn = names.includes('active') ? 'active' : names.includes('is_active') ? 'is_active' : null;
  return plansActiveColumn;
}

function subscriptionQuote(plan, regional, paymentMethod = 'stripe') {
  // Credit renewals use the persisted plan terms, not Stripe regional prices.
  const regionalOffer = paymentMethod === 'stripe' && plan.slug === 'premium' && plan.interval === 'month' && regional?.updated_at ? regional : null;
  const amount = Number(regionalOffer ? regionalOffer.price_cents : plan.amount_cents);
  const currency = normalizeCurrency(regionalOffer ? regionalOffer.currency_code : plan.currency);
  const interval = plan.interval;
  const priceId = paymentMethod === 'stripe' ? (regionalOffer ? regionalOffer.stripe_price_id : plan.stripe_price_id) : null;
  const version = crypto.createHash('sha256').update(JSON.stringify([String(plan.id), plan.slug, amount, currency, interval, priceId, regionalOffer?.country_code ?? null, regionalOffer?.updated_at ?? null, paymentMethod])).digest('hex');
  return { amount, currency, interval, priceId, version, paymentMethod, regional: !!regionalOffer };
}

function requireReviewedQuote(req, quote) {
  if (!isMinorAmount(quote.amount) || !quote.currency || !['month', 'year'].includes(quote.interval)) {
    throw new AppError('Subscription price unavailable', 503, 'subscription_price_unavailable');
  }
  if (req.body.quoteVersion !== quote.version) {
    throw new AppError('Subscription price changed; review current terms before continuing', 409, 'subscription_quote_changed');
  }
}

// Get available plans
exports.getPlans = async (req, res, next) => {
  try {
    const activeCol = await getPlansActiveColumn();
    // Fail closed if a partially migrated catalog has neither active column;
    // exposing every plan would let retired plans reach checkout.
    const whereClause = activeCol ? `WHERE ${activeCol} = TRUE` : 'WHERE FALSE';
    const { rows } = await db.query(`
      SELECT
        id, name, slug, amount_cents, currency, interval, features,
        stripe_price_id,
        slug AS tier
      FROM plans
      ${whereClause}
      ORDER BY amount_cents ASC
    `);

    // If user is authenticated, include location-based pricing
    let locationData = null;
    if (req.user) {
      try {
        const { rows: userRows } = await db.query(
          'SELECT country FROM users WHERE id = $1',
          [req.user.id]
        );
        if (userRows[0]?.country) {
          locationData = await pricingService.getPremiumPrice(userRows[0].country, { fresh: true });
        }
      } catch (err) {
        logger.warn('Failed to get location-based pricing for user', { userId: req.user?.id, error: err.message });
        throw new AppError('Subscription pricing unavailable', 503, 'subscription_price_unavailable');
      }
    }

    res.json({
      plans: rows.map((p) => ({
        ...p,
        // Backward compatible field expected by some frontend consumers.
        price: p.amount_cents,
        quote: subscriptionQuote(p, locationData),
        creditQuote: subscriptionsCreditEnabled() ? subscriptionQuote(p, null, 'credit') : null,
        // Include location-based pricing override if available
        locationPrice: locationData?.updated_at && p.slug === 'premium' && p.interval === 'month' ? {
          price_cents: locationData.price_cents,
          currency_code: locationData.currency_code,
          country: locationData.country_code,
          stripe_price_id: locationData.stripe_price_id
        } : null
      })),
      userLocation: req.user ? (locationData?.country_code || null) : null
    });
  } catch (err) {
    next(err);
  }
};

// Create checkout session for subscription
exports.createCheckout = async (req, res, next) => {
  try {
    const { planSlug, priceId } = req.body;
    const userId = req.user.id;
    const effectivePlanSlug = planSlug || priceId;
    if (!effectivePlanSlug) {
      throw new AppError('planSlug is required', 400, 'validation_failed', { planSlug: 'planSlug is required' });
    }

    const activeCol = await getPlansActiveColumn();
    const whereClause = activeCol ? `AND ${activeCol} = TRUE` : 'AND FALSE';
    // Get plan
    const { rows: plans } = await db.query(
      `SELECT * FROM plans WHERE slug = $1 ${whereClause}`,
      [effectivePlanSlug]
    );
    if (!plans.length) throw new AppError('Plan not found', 404, 'not_found');
    const plan = plans[0];

    // Best-effort pre-check for an existing subscription. A SELECT ... FOR
    // UPDATE cannot serialize concurrent checkouts on its own: it locks
    // nothing when no rows exist, and the lock releases at commit, long
    // before the Stripe webhook inserts the row. This is only a fast
    // rejection for the obvious case. The real duplicate guard is the
    // per-user advisory lock plus the pre-insert check in the webhook
    // handlers, backstopped by the partial unique index
    // (migration 826, P2-6-F07).
    try {
      await withTransaction(db, async (client) => {
        const { rows: existing } = await client.query(
          'SELECT id FROM subscriptions WHERE user_id = $1 AND status IN ($2, $3) FOR UPDATE',
          [userId, 'active', 'trialing']
        );
        if (existing.length) {
          throw new AppError('You already have an active subscription', 400, 'already_exists');
        }
      }, 'check_subscription');
    } catch (checkErr) {
      if (checkErr instanceof AppError) throw checkErr;
      throw checkErr;
    }

    // Phase 5 — Credit Everywhere: pay for the subscription with OxSteed
    // Credit instead of Stripe. Recurring debit in v1 (locked decision #9).
    if (String(req.body?.paymentMethod || '').toLowerCase() === 'credit') {
      if (!subscriptionsCreditEnabled()) {
        throw new AppError(
          'Paying subscriptions with OxSteed Credit is not available yet.',
          503,
          'feature_disabled'
        );
      }
      requireReviewedQuote(req, subscriptionQuote(plan, null, 'credit'));
      return createCreditSubscription(req, res, next, plan, userId);
    }

    // Get or create Stripe customer
    let stripeCustomerId;
    const { rows: users } = await db.query(
      `SELECT ${contactRead.project(['email'])}, first_name, last_name, country FROM users WHERE id = $1${contactRead.encrypted ? ' AND deleted_at IS NULL AND is_active = TRUE' : ''}`,
      [userId]
    );
    const user = contactRead.hydrate(users[0], ['email'], { rowId: userId });
    if (contactRead.encrypted && !user) throw new AppError('Account unavailable', 403, 'account_unavailable');

    // Read authoritative current terms from DB, never process-local cache.
    const locationPricing = user.country && plan.slug === 'premium' && plan.interval === 'month'
      ? await pricingService.getPremiumPrice(user.country, { fresh: true }) : null;
    const quote = subscriptionQuote(plan, locationPricing);
    requireReviewedQuote(req, quote);
    if (!quote.priceId) throw new AppError('Subscription provider price is not synchronized', 503, 'subscription_price_unavailable');
    let providerPrice;
    try { providerPrice = await stripe.prices.retrieve(quote.priceId); }
    catch (_) { throw new AppError('Subscription provider price is unavailable', 503, 'subscription_price_unavailable'); }
    if (providerPrice?.id !== quote.priceId || !pricingService.priceMatches(providerPrice, { amount: quote.amount, currency: quote.currency, interval: quote.interval,
      productId: quote.regional ? process.env.STRIPE_PREMIUM_PRODUCT_ID : plan.stripe_product_id })) {
      throw new AppError('Subscription provider price does not match current terms', 503, 'subscription_price_unavailable');
    }
    const { rows: existingSubs } = await db.query(
      `SELECT stripe_customer_id
       FROM subscriptions
       WHERE user_id = $1
         AND stripe_customer_id IS NOT NULL
       ORDER BY created_at DESC
       LIMIT 1`,
      [userId]
    );

    if (existingSubs[0]?.stripe_customer_id) {
      stripeCustomerId = existingSubs[0].stripe_customer_id;
    } else {
      const customer = await stripe.customers.create({
        email: user.email,
        name: `${user.first_name} ${user.last_name}`,
        metadata: { userId: userId.toString() },
      });
      stripeCustomerId = customer.id;
    }

    // Use location-based Stripe price if available, otherwise use plan's default price
    const stripePrice = quote.priceId;

    const { rows: currentPlans } = await db.query(`SELECT * FROM plans WHERE slug = $1 ${whereClause}`, [effectivePlanSlug]);
    if (!currentPlans.length) throw new AppError('Subscription plan unavailable', 409, 'subscription_quote_changed');
    const { rows: currentUsers } = await db.query('SELECT country FROM users WHERE id = $1', [userId]);
    if (!currentUsers[0] || currentUsers[0].country !== user.country) throw new AppError('Subscription price changed; review current terms before continuing', 409, 'subscription_quote_changed');
    const currentRegional = user.country && plan.slug === 'premium' && plan.interval === 'month'
      ? await pricingService.getPremiumPrice(user.country, { fresh: true }) : null;
    requireReviewedQuote(req, subscriptionQuote(currentPlans[0], currentRegional));
    // Create Stripe Checkout Session
    const session = await stripe.checkout.sessions.create({
      customer: stripeCustomerId,
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [{ price: stripePrice, quantity: 1 }],
      success_url: `${process.env.APP_URL}/helper-dashboard?subscribed=true`,
      cancel_url: `${process.env.APP_URL}/dashboard?cancelled=true`, // Dec 2 B2 (D-1107): was /upgrade?cancelled=true (launch-bounced to /dashboard, dropping the query); the dashboard consumes ?cancelled=true with a toast
      metadata: {
        userId: userId.toString(),
        planId: plan.id.toString(),
        country: user.country || 'US',
        locationPriced: quote.regional ? 'true' : 'false'
      },
      subscription_data: {
        metadata: {
          userId: userId.toString(),
          planId: plan.id.toString(),
          country: user.country || 'US',
          locationPriced: quote.regional ? 'true' : 'false'
        },
      },
    }, {
      // Review P3-1093: a double-submit within the same 10-minute window for
      // the same plan/price returns the same Checkout Session.
      idempotencyKey: `sub-checkout:${userId}:${plan.id}:${stripePrice}:${Math.floor(Date.now() / 600000)}`,
    });

    res.json({ url: requireHostedStripeUrl(session), sessionId: session.id });
  } catch (err) {
    next(err);
  }
};

// Get current subscription status
exports.getSubscription = async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT s.*, p.name as plan_name, p.slug as plan_slug, p.amount_cents, p.features
       FROM subscriptions s
       JOIN plans p ON p.id = s.plan_id
       WHERE s.user_id = $1 AND s.status IN ('active', 'trialing', 'past_due')
       ORDER BY s.created_at DESC LIMIT 1`,
      [req.user.id]
    );
    res.json({ subscription: rows[0] || null });
  } catch (err) {
    next(err);
  }
};

// Cancel subscription
exports.cancelSubscription = async (req, res, next) => {
  try {
    const userId = req.user.id;

    // Check subscription and escrow atomically with locking
    const subscription = await withTransaction(db, async (client) => {
      // Lock user's subscription row to prevent concurrent cancellations
      const { rows: subRows } = await client.query(
        `SELECT stripe_subscription_id, id, payment_method, cancel_at_period_end, current_period_end
           FROM subscriptions
         WHERE user_id = $1 AND status IN ('active', 'trialing', 'past_due')
         ORDER BY created_at DESC
         FOR UPDATE`,
        [userId]
      );

      if (!subRows.length) {
        throw new AppError('No active subscription found', 404, 'not_found');
      }

      const subscription = subRows[0];

      // Verify still not being cancelled (atomic check after lock)
      if (subscription.cancel_at_period_end === true) {
        throw new AppError('Subscription cancellation already in progress', 409, 'conflict');
      }

      // ── CHECK FOR OPEN ESCROW FUNDS (atomic within transaction)
      // Helpers cannot cancel Tier 3 subscription while they have escrow funds held.
      // P3-1-F11: 'authorized' is a payments.status value, never a
      // payments.escrow_status value; the written hold values are
      // 'held' and 'disputed'.
      const { rows: escrowRows } = await client.query(`
        SELECT COUNT(*) as count FROM payments
        WHERE payee_id = $1
          AND escrow_status IN ('held', 'disputed')
          AND status IN ('authorized', 'captured')
      `, [userId]);

      if (escrowRows[0] && parseInt(escrowRows[0].count) > 0) {
        const err = new AppError(
          `Cannot cancel subscription while ${escrowRows[0].count} job(s) have pending escrow`,
          409,
          'conflict'
        );
        err.escrow_count = parseInt(escrowRows[0].count);
        throw err;
      }

      // OxSteed Credit subscriptions have no Stripe subscription: cancelling
      // is a local state change that stops the renewal worker at period end.
      if (!subscription.stripe_subscription_id) {
        await client.query(
          `UPDATE subscriptions
              SET cancel_at_period_end = TRUE, updated_at = NOW()
            WHERE id = $1`,
          [subscription.id]
        );
        // P3-11-F08: fail-closed audit row for the subscriber-initiated
        // cancellation; commits or rolls back with the state change.
        const { logAdminAction } = require('../services/auditService');
        await logAdminAction({
          client,
          adminId: userId,
          action: 'subscription.cancel_scheduled',
          targetType: 'subscription',
          targetId: String(subscription.id),
          description: 'Subscription cancellation scheduled by subscriber (OxSteed Credit)',
          before: { cancel_at_period_end: false },
          after: { cancel_at_period_end: true },
          req,
          throwOnError: true,
        });
        return { ...subscription, localOnly: true };
      }

      // Return subscription for Stripe call (outside transaction)
      return subscription;
    }, 'cancel_subscription');

    if (subscription.localOnly) {
      const end = subscription.current_period_end ? new Date(subscription.current_period_end) : null;
      return res.json({
        message: 'Subscription cancellation scheduled successfully.',
        cancel_at: end && !Number.isNaN(end.getTime()) ? end.toISOString() : null,
      });
    }

    // Call Stripe API OUTSIDE transaction (don't hold DB lock during external API call)
    let stripeSub;
    try {
      stripeSub = await stripe.subscriptions.update(subscription.stripe_subscription_id, {
        cancel_at_period_end: true,
      });
    } catch (stripeErr) {
      throw new AppError('Failed to cancel subscription with payment processor', 402, 'external_service_error');
    }

    // Update DB with Stripe response (transaction ensures atomicity)
    const updateResult = await withTransaction(db, async (client) => {
      const { rows: updateRows } = await client.query(
        `UPDATE subscriptions
         SET cancel_at_period_end = TRUE,
             current_period_end   = TO_TIMESTAMP($1),
             updated_at           = NOW()
         WHERE id = $2 AND cancel_at_period_end = FALSE
         RETURNING id`,
        [subscriptionPeriod(stripeSub).end, subscription.id]
      );

      if (!updateRows.length) {
        throw new AppError('Subscription state changed during update', 409, 'status_mismatch');
      }

      // P3-11-F08: fail-closed audit row for the subscriber-initiated
      // cancellation; commits or rolls back with the state change.
      const { logAdminAction } = require('../services/auditService');
      await logAdminAction({
        client,
        adminId: userId,
        action: 'subscription.cancel_scheduled',
        targetType: 'subscription',
        targetId: String(subscription.id),
        description: 'Subscription cancellation scheduled by subscriber (Stripe)',
        before: { cancel_at_period_end: false },
        after: { cancel_at_period_end: true },
        req,
        throwOnError: true,
      });

      return updateRows[0];
    }, 'update_subscription_cancellation');

    res.json({
      message: 'Subscription cancellation scheduled successfully.',
      cancel_at: subscriptionPeriod(stripeSub).end == null ? null
        : new Date(subscriptionPeriod(stripeSub).end * 1000).toISOString()
    });
  } catch (err) {
    next(err);
  }
};

// Create portal session (manage billing)
exports.createPortalSession = async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT stripe_customer_id
       FROM subscriptions
       WHERE user_id = $1
         AND stripe_customer_id IS NOT NULL
       ORDER BY created_at DESC
       LIMIT 1`,
      [req.user.id]
    );
    const stripeCustomerId = rows[0]?.stripe_customer_id || null;
    if (!stripeCustomerId) {
      throw new AppError('No billing account found', 400, 'not_found');
    }

    const session = await stripe.billingPortal.sessions.create({
      customer: stripeCustomerId,
      return_url: `${process.env.APP_URL}/settings`,
    });

    res.json({ url: requireHostedStripeUrl(session, 'stripe_portal_unavailable') });
  } catch (err) {
    next(err);
  }
};

// P3-9-F11: in-app subscription invoice/receipt view. Subscription receipts
// were unverifiable from code (no receipt_email in the subscription checkout,
// receipt delivery depended on Stripe-dashboard email settings). This lists
// the customer's Stripe invoices with hosted URLs and PDF links so receipts
// are always viewable in-app.
exports.listSubscriptionInvoices = async (req, res, next) => {
  try {
    const { rows } = await db.query(
      `SELECT stripe_customer_id
       FROM subscriptions
       WHERE user_id = $1
         AND stripe_customer_id IS NOT NULL
       ORDER BY created_at DESC
       LIMIT 1`,
      [req.user.id]
    );
    const stripeCustomerId = rows[0]?.stripe_customer_id || null;
    if (!stripeCustomerId) {
      return res.json({ invoices: [] });
    }
    const limit = Math.min(parseInt(req.query.limit, 10) || 12, 50);
    const stripeInvoices = await stripe.invoices.list({
      customer: stripeCustomerId,
      limit,
    });
    res.json({
      invoices: (stripeInvoices.data || []).map((invoice) => ({
        id: invoice.id,
        number: invoice.number,
        amountDue: invoice.amount_due,
        amountPaid: invoice.amount_paid,
        currency: String(invoice.currency || 'usd').toUpperCase(),
        status: invoice.status,
        created: invoice.created,
        periodStart: invoice.period_start,
        periodEnd: invoice.period_end,
        hostedInvoiceUrl: invoice.hosted_invoice_url,
        invoicePdf: invoice.invoice_pdf,
        description: Array.isArray(invoice.lines?.data) && invoice.lines.data[0]?.description
          ? invoice.lines.data[0].description
          : null,
      })),
    });
  } catch (err) {
    next(err);
  }
};

/**
 * Phase 5 — Credit Everywhere: create a subscription paid with OxSteed Credit.
 *
 * Locked decision #9: recurring Credit debit in v1. The first period is
 * debited immediately via the shared spend adapter (surface=subscriptions);
 * subsequent periods are charged by the subscription Credit worker.
 *
 * The subscription merchant participant must be enrolled by an admin
 * (type=subscription_merchant). Fail closed when none exists.
 */
async function createCreditSubscription(req, res, next, plan, userId) {
  try {
    const { spendWithCredit } = require('../services/creditSpendAdapter');
    const { withTransaction } = require('../utils/transaction');
    const db = require('../db');

    const amountCents = Number(plan.amount_cents);
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      throw new AppError('This plan cannot be paid with Credit', 400, 'credit_amount_invalid');
    }
    const currency = String(plan.currency || 'USD').toUpperCase();
    const interval = String(plan.interval || 'month').toLowerCase();

    // Resolve the platform subscription merchant participant (admin-enrolled).
    const { rows: participantRows } = await db.query(
      `SELECT p.id AS participant_id
         FROM credit_participants p
         JOIN oxsteed_credit_partners pa ON pa.id = p.partner_id
        WHERE p.participant_type = 'subscription_merchant'
          AND p.status = 'active'
          AND p.didit_verified = TRUE
          AND pa.status = 'active'
          AND 'subscriptions' = ANY(p.allowed_surfaces)
        LIMIT 1`
    );
    // Resolve via adapter using the participant's subject. We fetch the
    // subject columns to build the participantRef the adapter expects.
    let participantRef = null;
    if (participantRows[0]) {
      const { rows: subj } = await db.query(
        `SELECT participant_type, business_id, user_id FROM credit_participants WHERE id = $1`,
        [participantRows[0].participant_id]
      );
      const s = subj[0] || {};
      const subjectId = s.business_id || s.user_id;
      if (subjectId) participantRef = { type: s.participant_type, subjectId: String(subjectId) };
    }
    if (!participantRef) {
      throw new AppError(
        'Subscriptions cannot be paid with OxSteed Credit yet',
        409,
        'credit_participant_not_found'
      );
    }

    const now = new Date();
    const periodEnd = new Date(now);
    if (interval === 'year') periodEnd.setFullYear(periodEnd.getFullYear() + 1);
    else periodEnd.setMonth(periodEnd.getMonth() + 1);

    const result = await withTransaction(db, async (client) => {
      // P2-6-F07: SELECT ... FOR UPDATE locks nothing when no rows exist, so
      // serialize per user with an advisory lock before the check. The
      // partial unique index (migration 826) is the final backstop; a 23505
      // here rolls back the whole transaction including the debit below, so
      // a lost race can never double-bill.
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`subscription-user:${userId}`]);
      const { rows: existing } = await client.query(
        `SELECT id FROM subscriptions WHERE user_id = $1 AND status IN ('active', 'trialing') FOR UPDATE`,
        [userId]
      );
      if (existing.length) {
        throw new AppError('You already have an active subscription', 400, 'already_exists');
      }

      const { rows: currentPlans } = await client.query('SELECT * FROM plans WHERE id = $1 FOR SHARE', [plan.id]);
      if (!currentPlans[0] || currentPlans[0].active === false || currentPlans[0].is_active === false) throw new AppError('Subscription plan unavailable', 409, 'subscription_quote_changed');
      requireReviewedQuote(req, subscriptionQuote(currentPlans[0], null, 'credit'));
      // First period debit via the shared adapter (fail-closed on rail/freeze).
      const spend = await spendWithCredit({
        client,
        participantRef,
        customerId: userId,
        amountCents,
        currency,
        surface: 'subscriptions',
        mode: 'debit',
        referenceType: 'subscription',
        referenceId: `plan:${plan.id}:user:${userId}:${now.toISOString().slice(0, 10)}`,
        isImpersonated: Boolean(req.isImpersonated),
        metadata: { planSlug: plan.slug, interval },
      });

      const { rows: inserted } = await client.query(
        `INSERT INTO subscriptions
           (user_id, plan_id, status, payment_method,
            current_period_start, current_period_end)
         VALUES ($1, $2, 'active', 'oxsteed_credit', $3, $4)
         RETURNING *`,
        [userId, plan.id, now.toISOString(), periodEnd.toISOString()]
      );
      // P3-11-F08: fail-closed audit row in the same transaction as the
      // subscription insert; the write rolls back if the audit fails.
      const { logAdminAction } = require('../services/auditService');
      await logAdminAction({
        client,
        adminId: userId,
        action: 'subscription.created',
        targetType: 'subscription',
        targetId: String(inserted[0].id),
        description: `Subscription created with OxSteed Credit for plan ${plan.slug}`,
        after: { status: 'active', plan_id: plan.id, payment_method: 'oxsteed_credit' },
        req,
        throwOnError: true,
      });
      // Growth event carries the entity only: this path pays with OxSteed
      // Credit, so no amount/currency props are emitted.
      await require('../growth/emit').emitDomainEvent(client, 'subscription.started', require('../growth/emit').commerceEventProps({ id: inserted[0].id }), { userId, req });
      return { subscription: inserted[0], spend };
    }, 'subscription_credit_checkout');

    return res.json({
      ok: true,
      paymentMethod: 'oxsteed_credit',
      subscription: result.subscription,
      idempotencyKey: result.spend.idempotencyKey,
    });
  } catch (err) {
    return next(err);
  }
}


// POST /api/admin/super/subscriptions/stepup-challenges — issue the fresh
// step-up challenge an admin cancel must prove (Nov 3 audit item 4).
//
// Domain 6 finding 4 (2026-11-17): the challenge binds to the plan amount
// (the recurring amount the cancel stops), resolved from the same
// subscription/plan row the cancel side verifies against, so issue and
// verify agree by construction. A free plan (or a subscription with no
// plan row) binds to 1, the unbound-equivalent placeholder the dispute
// resolver uses for amount-less actions. Before this fix the endpoint
// passed no amount at all, so issueStepupChallenge threw 400
// ('Amount must be a positive integer number of cents') on every call
// and the super-admin cancel flow could not start.
function subscriptionCancelBoundAmountCents(planAmountCents) {
  const n = Number(planAmountCents);
  return Number.isSafeInteger(n) && n > 0 ? n : 1;
}

exports.issueAdminCancelStepupChallenge = async (req, res, next) => {
  try {
    const subscriptionId = String(
      req.body?.subscriptionId || req.body?.subscription_id
      || req.query?.subscriptionId || req.query?.subscription_id || ''
    ).trim();
    if (!subscriptionId) throw new AppError('Subscription id is required', 400, 'validation_failed');
    let plan;
    try {
      const { rows } = await db.query(
        `SELECT p.amount_cents AS plan_amount_cents, p.currency AS plan_currency
           FROM subscriptions s LEFT JOIN plans p ON p.id = s.plan_id WHERE s.id = $1`,
        [subscriptionId]
      );
      plan = rows[0];
    } catch (preReadError) {
      throw new AppError('Could not read the subscription amount for step-up binding; retry the cancel', 503, 'credit_stepup_amount_preread_failed');
    }
    if (!plan) throw new AppError('Subscription not found', 404, 'not_found');
    const { challenge, delivery } = await require('../services/stepupChallengeService').issueStepupChallenge({
      actorUserId: req.user?.id || null,
      actorEmail: req.user?.email,
      actionType: 'subscription_cancel',
      amountCents: subscriptionCancelBoundAmountCents(plan.plan_amount_cents),
      currencyCode: plan.plan_currency || 'USD',
    });
    res.status(201).json({
      challenge: {
        id: challenge.id,
        actionType: challenge.actionType,
        amountCents: challenge.amountCents,
        currencyCode: challenge.currencyCode,
        expiresAt: challenge.expiresAt,
      },
      delivery,
    });
  } catch (err) {
    return next(err);
  }
};

// GET /api/admin/super/subscriptions/:id — resolve one subscription for
// the admin cancel preview (Domain 7 #6). Returns the user, plan, status,
// and amount from the local record, resolving the Stripe subscription to
// its live customer when one exists. Read-only; the cancel itself still
// requires a fresh step-up. A Stripe outage must not hide the local
// record, so a failed live retrieve falls back to the stored customer.
exports.getAdminSubscription = async (req, res, next) => {
  try {
    const subscriptionId = String(req.params.id || '').trim();
    if (!subscriptionId) throw new AppError('Subscription id is required', 400, 'validation_failed');
    const { rows: [subRow] } = await db.query(
      `SELECT s.id, s.user_id, s.status, s.payment_method,
              s.stripe_subscription_id, s.stripe_customer_id,
              s.current_period_start, s.current_period_end,
              p.name AS plan_name, p.slug AS plan_slug,
              p.amount_cents AS plan_amount_cents, p.currency AS plan_currency,
              p.interval AS plan_interval,
              u.first_name, u.last_name, ${contactRead.projectJoined(subscriptionContact)}
         FROM subscriptions s
         LEFT JOIN plans p ON p.id = s.plan_id
         LEFT JOIN users u ON u.id = s.user_id
        WHERE s.id = $1`,
      [subscriptionId]
    );
    const sub = contactRead.hydrateJoined(subRow, subscriptionContact);
    if (!sub) throw new AppError('Subscription not found', 404, 'not_found');
    let stripeCustomerId = sub.stripe_customer_id || null;
    let stripeStatus = null;
    let stripeUnavailable = false;
    if (sub.stripe_subscription_id) {
      try {
        const live = await stripe.subscriptions.retrieve(sub.stripe_subscription_id);
        if (live) {
          stripeCustomerId = typeof live.customer === 'string'
            ? live.customer
            : (live.customer?.id || stripeCustomerId);
          stripeStatus = live.status || null;
        }
      } catch (stripeErr) {
        // resource_missing: the Stripe record is gone; report the local row
        // as-is. Any other Stripe failure is flagged, not fatal.
        if (stripeErr?.code !== 'resource_missing') stripeUnavailable = true;
      }
    }
    const displayName = [sub.first_name, sub.last_name].filter(Boolean).join(' ').trim() || null;
    return res.json({
      subscription: {
        id: sub.id,
        userId: sub.user_id,
        userDisplayName: displayName,
        userEmail: sub.email || null,
        planName: sub.plan_name || null,
        planSlug: sub.plan_slug || null,
        amountCents: sub.plan_amount_cents ?? null,
        currency: sub.plan_currency || null,
        interval: sub.plan_interval || null,
        status: sub.status,
        paymentMethod: sub.payment_method,
        stripeSubscriptionId: sub.stripe_subscription_id || null,
        stripeCustomerId,
        stripeStatus,
        stripeUnavailable,
        currentPeriodStart: sub.current_period_start || null,
        currentPeriodEnd: sub.current_period_end || null,
      },
    });
  } catch (err) {
    return next(err);
  }
};

// POST /api/admin/subscriptions/:id/cancel — super-admin cancel for any
// subscription (review P2-569). Credit subscriptions end immediately (no
// further renewal); Stripe subscriptions are cancelled at Stripe first.
// Nov 3 audit item 4: cancelling requires a fresh step-up challenge,
// verified before Stripe is touched, like the credit money-movement
// routes. The already-cancelled return is a no-op and needs no proof.
exports.adminCancelSubscription = async (req, res, next) => {
  try {
    const subscriptionId = String(req.params.id || '').trim();
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 1000) : '';
    if (!subscriptionId) throw new AppError('Subscription id is required', 400, 'validation_failed');
    if (!reason) throw new AppError('A reason is required', 400, 'reason_required');

    const { rows: [sub] } = await db.query(
      `SELECT s.id, s.user_id, s.status, s.payment_method, s.stripe_subscription_id,
              p.amount_cents AS plan_amount_cents
         FROM subscriptions s LEFT JOIN plans p ON p.id = s.plan_id WHERE s.id = $1`,
      [subscriptionId]
    );
    if (!sub) throw new AppError('Subscription not found', 404, 'not_found');
    if (sub.status === 'cancelled') return res.json({ subscription: sub, alreadyCancelled: true });

    // Domain 6 finding 4: bind to the plan amount from the same row the
    // issue side resolved (free/no plan binds to 1); the pre-read above
    // already fails closed (DB error propagates, missing row 404s) before
    // any verification, so binding never skips.
    await require('../services/stepupChallengeService').verifyStepupChallenge({
      challengeId: req.body?.stepupChallengeId || req.body?.stepup_challenge_id,
      actorUserId: req.user?.id || null,
      actionType: 'subscription_cancel',
      code: req.body?.stepupCode || req.body?.stepup_code,
      expectedAmountCents: subscriptionCancelBoundAmountCents(sub.plan_amount_cents),
    });

    if (sub.stripe_subscription_id) {
      try {
        await stripe.subscriptions.cancel(sub.stripe_subscription_id);
      } catch (stripeErr) {
        if (stripeErr?.code !== 'resource_missing') {
          throw new AppError('Failed to cancel subscription with payment processor', 502, 'external_service_error');
        }
      }
    }

    const updated = await withTransaction(db, async (client) => {
      const { rows: [row] } = await client.query(
        `UPDATE subscriptions
            SET status = 'cancelled', cancel_at_period_end = FALSE, updated_at = NOW()
          WHERE id = $1 AND status <> 'cancelled'
          RETURNING id, user_id, status, payment_method`,
        [sub.id]
      );
      const { logAdminAction } = require('../services/auditService');
      await logAdminAction({
        client,
        adminId: req.user?.id || null,
        action: 'subscription.cancel',
        targetType: 'subscription',
        targetId: String(sub.id),
        description: reason,
        before: { status: sub.status, payment_method: sub.payment_method },
        after: { status: 'cancelled', cancel_at_period_end: false },
        req,
        throwOnError: true,
      });
      if (row) {
        await require('../growth/emit').emitDomainEvent(client, 'subscription.cancelled', require('../growth/emit').commerceEventProps({ id: row.id }), { userId: row.user_id, req });
      }
      return row || { ...sub, status: 'cancelled' };
    }, 'admin_cancel_subscription');

    return res.json({ subscription: updated });
  } catch (err) {
    return next(err);
  }
};

exports._requireHostedStripeUrl = requireHostedStripeUrl;

exports._subscriptionQuote = subscriptionQuote;
