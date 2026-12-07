const db = require('../db');
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const logger = require('../utils/logger');
const { processExternalRefund } = require('../services/externalRefundService');
const { completeConsultingPaymentFromIntent } = require('../services/consultingPaymentService');
const { logAdminAction } = require('../services/auditService');
const { consultantEnforcement } = require('../services/access/flags');
const { checkPayingAccess, bookingDenial } = require('../services/access/consultantGate');

function usablePaymentIntent(intent) {
  const id = typeof intent?.id === 'string' ? intent.id.trim() : '';
  const clientSecret = typeof intent?.client_secret === 'string' ? intent.client_secret.trim() : '';
  if (!id || !clientSecret) {
    const error = new Error('Stripe returned an unusable consulting payment session');
    error.code = 'consulting_payment_intent_unavailable';
    error.statusCode = 503;
    throw error;
  }
  return { id, clientSecret };
}

async function cancelIntentQuietly(intentId) {
  if (!intentId || typeof stripe?.paymentIntents?.cancel !== 'function') return;
  try {
    await stripe.paymentIntents.cancel(intentId);
  } catch (err) {
    logger.warn('Consulting payment intent cancellation failed', { intentId, error: err.message });
  }
}

// Get available consulting packages (public, for marketing pages)
exports.getPackages = async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT id, service_tier, package_name, description, base_price, duration_hours,
              includes_deliverables, max_revisions
       FROM consulting_packages
       WHERE COALESCE(is_active, TRUE) = TRUE
       ORDER BY base_price ASC`
    );

    res.json(rows);
  } catch (err) {
    logger.error('Failed to get packages', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch packages' });
  }
};

// Create payment intent for consulting session.
// Caller must be authenticated and own the session being paid for.
exports.createPaymentIntent = async (req, res) => {
  let createdPaymentIntent = null;
  let paymentPersisted = false;
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const { sessionId, packageId } = req.body;

    if (!sessionId || !packageId) {
      return res.status(400).json({ error: 'Session and package ID required' });
    }

    // Get session details - uses cs.user_id (the canonical column on consulting_sessions)
    const { rows: sessionRows } = await db.query(
      `SELECT cs.id, cs.user_id, cs.email, cs.first_name, cs.last_name,
              cs.service_tier, css.id AS scheduled_id,
              COALESCE(css.consultant_assigned_id, cs.consultant_assigned_id) AS assigned_consultant_id
       FROM consulting_sessions cs
       LEFT JOIN consulting_sessions_scheduled css ON cs.id = css.session_id
       WHERE cs.id = $1`,
      [sessionId]
    );

    if (sessionRows.length === 0) {
      return res.status(404).json({ error: 'Session not found' });
    }

    const session = sessionRows[0];

    // Authorization: only the session owner (or an admin) can initiate payment.
    const isOwner = session.user_id && session.user_id === req.user.id;
    const isAdmin = req.user.role === 'admin' || req.user.role === 'super_admin';
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: 'Not authorized for this session' });
    }

    if (!session.scheduled_id) {
      return res.status(400).json({ error: 'Session must be scheduled before payment' });
    }

    if (!isAdmin && session.assigned_consultant_id && consultantEnforcement() === 'enforce') {
      const decision = await checkPayingAccess(session.assigned_consultant_id);
      if (!decision.allowed) return res.status(409).json(bookingDenial(decision));
    }

    // Idempotency: don't create a second processing payment for the same session.
    const { rows: existingProcessing } = await db.query(
      `SELECT id, stripe_payment_intent_id FROM consulting_payments
       WHERE session_scheduled_id = $1 AND status IN ('pending', 'processing')`,
      [session.scheduled_id]
    );
    if (existingProcessing.length > 0) {
      // Review P3-1067: let the owner resume the in-flight PaymentIntent
      // instead of being stuck behind a 409 with no client secret.
      const existing = existingProcessing[0];
      if (existing.stripe_payment_intent_id) {
        const livePi = await stripe.paymentIntents.retrieve(existing.stripe_payment_intent_id);
        if (['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(livePi.status)) {
          try {
            const usable = usablePaymentIntent(livePi);
            return res.json({ clientSecret: usable.clientSecret, payment: { id: existing.id }, resumed: true });
          } catch (err) {
            await cancelIntentQuietly(existing.stripe_payment_intent_id);
            await db.query(
              `UPDATE consulting_payments
                  SET status = 'failed', updated_at = NOW()
                WHERE id = $1 AND status IN ('pending', 'processing')`,
              [existing.id],
            ).catch((updateErr) => logger.warn('Failed to mark unusable consulting payment failed', {
              paymentId: existing.id,
              error: updateErr.message,
            }));
            return res.status(503).json({ error: 'The existing payment session is unavailable; please retry', code: err.code });
          }
        }
      }
      return res.status(409).json({
        error: 'Payment already in progress for this session',
        paymentId: existing.id,
      });
    }
    const { rows: paidRows } = await db.query(
      `SELECT id FROM consulting_payments WHERE session_scheduled_id = $1 AND status = 'completed' LIMIT 1`,
      [session.scheduled_id]
    );
    if (paidRows.length > 0) {
      return res.status(409).json({ error: 'This session is already paid', code: 'already_paid', paymentId: paidRows[0].id });
    }

    // Get package details
    const { rows: packageRows } = await db.query(
      `SELECT id, service_tier, package_name, base_price
       FROM consulting_packages
       WHERE id = $1`,
      [packageId]
    );

    if (packageRows.length === 0) {
      return res.status(404).json({ error: 'Package not found' });
    }

    const pkg = packageRows[0];

    // Create Stripe payment intent.
    // The idempotency key is deterministic per (scheduled session, package), so a
    // retried or double-submitted request replays the same PaymentIntent on
    // Stripe's side instead of creating a duplicate charge.
    createdPaymentIntent = await stripe.paymentIntents.create(
      {
        amount: pkg.base_price,
        currency: 'usd',
        metadata: {
          sessionId: String(session.id),
          sessionScheduledId: String(session.scheduled_id),
          packageId: String(pkg.id),
          userId: String(req.user.id),
          consulting_payment: 'true',
        },
      },
      { idempotencyKey: `consulting:${session.scheduled_id}:${pkg.id}` }
    );
    const usable = usablePaymentIntent(createdPaymentIntent);
    createdPaymentIntent = { ...createdPaymentIntent, id: usable.id, client_secret: usable.clientSecret };

    // Store payment in DB. The INSERT is the atomic guard: a partial unique
    // index on (session_scheduled_id) WHERE status IN ('pending','processing')
    // (migration 622) serializes concurrent requests here, so the early SELECT
    // above is only a fast-path UX check.
    const { rows: paymentRows } = await db.query(
      `INSERT INTO consulting_payments (session_scheduled_id, amount_cents, service_tier, status, stripe_payment_intent_id)
       VALUES ($1, $2, $3, 'processing', $4)
       ON CONFLICT (session_scheduled_id) WHERE status IN ('pending', 'processing') DO NOTHING
       RETURNING id, session_scheduled_id, amount_cents, service_tier, status, created_at`,
      [session.scheduled_id, pkg.base_price, pkg.service_tier, createdPaymentIntent.id]
    );

    if (paymentRows.length === 0) {
      // Lost the race: a concurrent request created the processing payment
      // between our fast-path SELECT and this INSERT. Re-read the live row so
      // the client gets the same 409 shape as the fast-path guard.
      const { rows: raced } = await db.query(
        `SELECT id, stripe_payment_intent_id FROM consulting_payments
         WHERE session_scheduled_id = $1 AND status IN ('pending', 'processing')`,
        [session.scheduled_id]
      );
      return res.status(409).json({
        error: 'Payment already in progress for this session',
        paymentId: raced[0] ? raced[0].id : null,
      });
    }
    paymentPersisted = true;

    // P3-11-F10: audit the real-Stripe-charge intent creation. Fail closed:
    // a dropped audit row surfaces as a 500 rather than leaving an
    // unaudited payment intent.
    try {
      await logAdminAction({
        adminId: req.user.id,
        action: 'consulting_payment_intent_created',
        targetType: 'consulting_payment',
        targetId: String(paymentRows[0].id),
        description: `Consulting payment intent created for session ${session.id} (${pkg.base_price} usd)`,
        before: { status: null },
        after: {
          status: 'processing',
          amount_cents: pkg.base_price,
          currency: 'usd',
          service_tier: pkg.service_tier,
          stripe_payment_intent_id: createdPaymentIntent.id,
        },
        throwOnError: true,
      });
    } catch (auditErr) {
      logger.error('Consulting payment intent audit write failed', { paymentId: paymentRows[0].id, error: auditErr.message });
      return res.status(500).json({ error: 'Payment intent was created but could not be audited; contact support', code: 'consulting_payment_audit_failed' });
    }

    res.json({
      clientSecret: createdPaymentIntent.client_secret,
      payment: paymentRows[0],
      package: pkg,
    });
  } catch (err) {
    if (!paymentPersisted && createdPaymentIntent?.id) await cancelIntentQuietly(createdPaymentIntent.id);
    logger.error('Failed to create payment intent', { error: err.message });
    if (err.code === 'consulting_payment_intent_unavailable') {
      return res.status(503).json({ error: 'Payment session unavailable; please retry', code: err.code });
    }
    res.status(500).json({ error: 'Failed to create payment intent' });
  }
};

// Confirm payment (called after Stripe completes).
// Idempotent: only transitions a payment from 'processing' to 'completed'.
exports.confirmPayment = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    // Review P3-1067: the client knows its payment id; the PaymentIntent id
    // is optional and, when sent, must match the stored one.
    const { paymentId, stripePaymentIntentId } = req.body || {};
    if (!paymentId) {
      return res.status(400).json({ error: 'Payment ID required' });
    }

    const { rows: ownership } = await db.query(
      `SELECT cs.user_id, cp.amount_cents, cp.stripe_payment_intent_id,
              COALESCE(css.consultant_assigned_id, cs.consultant_assigned_id) AS assigned_consultant_id
       FROM consulting_payments cp
       JOIN consulting_sessions_scheduled css ON cp.session_scheduled_id = css.id
       JOIN consulting_sessions cs ON css.session_id = cs.id
       WHERE cp.id = $1`,
      [paymentId]
    );
    const owned = ownership[0];
    if (!owned || !owned.stripe_payment_intent_id
      || (stripePaymentIntentId && stripePaymentIntentId !== owned.stripe_payment_intent_id)) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    const isAdmin = req.user.role === 'admin' || req.user.role === 'super_admin';
    if (owned.user_id !== req.user.id && !isAdmin) {
      return res.status(403).json({ error: 'Not authorized for this payment' });
    }

    // G10-11 (Dec 6 Group 10 audit): re-run the paying-access gate here,
    // before completing the charge. A grant revoked (or a profile declined)
    // between intent creation and confirmation must block completion, or
    // the client pays for a booking the consultant may no longer accept.
    // Mirrors createPaymentIntent: admin callers bypass, and the gate only
    // applies while enforcement is on. A blocked confirmation leaves the
    // payment in 'processing' (the Stripe intent already succeeded
    // client-side); it is not auto-refunded — see D-1403.
    if (!isAdmin && owned.assigned_consultant_id && consultantEnforcement() === 'enforce') {
      const decision = await checkPayingAccess(owned.assigned_consultant_id);
      if (!decision.allowed) return res.status(409).json(bookingDenial(decision));
    }

    const paymentIntent = await stripe.paymentIntents.retrieve(owned.stripe_payment_intent_id);
    const result = await completeConsultingPaymentFromIntent(paymentIntent, { paymentId });
    if (result.status === 'not_succeeded') return res.status(400).json({ error: 'Payment not completed' });
    if (result.status === 'mismatch') return res.status(409).json({ error: 'Payment amount or currency does not match this consulting payment.' });
    if (result.status === 'not_found') return res.status(404).json({ error: 'Payment not found' });

    if (result.status === 'completed') {
      logger.info('Consulting payment completed', { paymentId, sessionScheduledId: result.row.session_scheduled_id });
      // P3-11-F10: audit the completed charge. Fail closed like the intent
      // creation above.
      try {
        await logAdminAction({
          adminId: req.user.id,
          action: 'consulting_payment_completed',
          targetType: 'consulting_payment',
          targetId: String(paymentId),
          description: `Consulting payment ${paymentId} completed (${result.row.amount_cents} usd)`,
          before: { status: 'processing' },
          after: {
            status: 'completed',
            amount_cents: result.row.amount_cents,
            currency: 'usd',
            stripe_payment_intent_id: owned.stripe_payment_intent_id,
          },
          throwOnError: true,
        });
      } catch (auditErr) {
        logger.error('Consulting payment completion audit write failed', { paymentId, error: auditErr.message });
        return res.status(500).json({ error: 'Payment was completed but could not be audited; contact support', code: 'consulting_payment_audit_failed' });
      }
    }
    res.json(result.row);
  } catch (err) {
    logger.error('Failed to confirm payment', { error: err.message });
    res.status(500).json({ error: 'Failed to confirm payment' });
  }
};

// Get payment status - restricted to payment owner or admin.
exports.getPaymentStatus = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const { paymentId } = req.params;

    const { rows } = await db.query(
      `SELECT cp.id, cp.session_scheduled_id, cp.amount_cents, cp.service_tier,
              cp.status, cp.created_at, cs.user_id
       FROM consulting_payments cp
       JOIN consulting_sessions_scheduled css ON cp.session_scheduled_id = css.id
       JOIN consulting_sessions cs ON css.session_id = cs.id
       WHERE cp.id = $1`,
      [paymentId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    const isAdmin = req.user.role === 'admin' || req.user.role === 'super_admin';
    if (rows[0].user_id !== req.user.id && !isAdmin) {
      return res.status(403).json({ error: 'Not authorized for this payment' });
    }

    // Strip user_id from response - internal field, not for client.
    const { user_id: _omit, ...paymentResponse } = rows[0];
    res.json(paymentResponse);
  } catch (err) {
    logger.error('Failed to get payment status', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch payment' });
  }
};

// Refund payment - admin only.
exports.refundPayment = async (req, res) => {
  try {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const isAdmin = req.user.role === 'admin' || req.user.role === 'super_admin';
    if (!isAdmin) {
      return res.status(403).json({ error: 'Admin access required to issue refunds' });
    }

    const { paymentId, reason } = req.body;
    if (!paymentId) {
      return res.status(400).json({ error: 'Payment ID required' });
    }

    const { rows: paymentRows } = await db.query(
      `SELECT cp.id, cp.status, cp.amount_cents, cp.stripe_payment_intent_id, cs.user_id AS payer_user_id
         FROM consulting_payments cp
         LEFT JOIN consulting_sessions_scheduled css ON css.id = cp.session_scheduled_id
         LEFT JOIN consulting_sessions cs ON cs.id = css.session_id
        WHERE cp.id = $1`,
      [paymentId]
    );
    if (paymentRows.length === 0) {
      return res.status(404).json({ error: 'Payment not found' });
    }
    const payment = paymentRows[0];

    if (payment.status === 'refunded') {
      return res.status(409).json({ error: 'Payment already refunded' });
    }
    if (payment.status !== 'completed') {
      return res.status(400).json({ error: 'Only completed payments can be refunded' });
    }
    if (!payment.stripe_payment_intent_id) {
      return res.status(400).json({ error: 'No Stripe payment to refund' });
    }

    // Provider call is durable and reconcilable. The consulting payment status
    // changes only after the provider confirms the exact refund.
    const refundResult = await processExternalRefund({
      rail: 'consulting',
      referenceId: payment.id,
      paymentIntentId: payment.stripe_payment_intent_id,
      amountCents: Number(payment.amount_cents),
      currency: 'USD',
      reason: reason || 'requested_by_customer',
      actorUserId: req.user.id,
      requestId: `consulting-payment-refund-${payment.id}`,
      // P3-3-F07: the customer learns their refund was issued (in-app + email).
      metadata: {
        payment_id: payment.id,
        notify_user_id: payment.payer_user_id || null,
        action_url: '/consulting',
      },
    });
    if (refundResult.attempt.status !== 'succeeded') {
      return res.status(202).json({
        id: paymentId,
        status: 'refund_pending',
        refundStatus: refundResult.attempt.status,
        refundAttemptId: refundResult.attempt.id,
      });
    }

    // Conditional UPDATE: only refund if still 'completed' (prevents concurrent refund races).
    const { rows } = await db.query(
      `UPDATE consulting_payments
       SET status = 'refunded', refund_reason = $1, refunded_at = NOW(), updated_at = NOW()
       WHERE id = $2 AND status = 'completed'
       RETURNING id, status, refund_reason, refunded_at`,
      [reason || null, paymentId]
    );

    if (rows.length === 0) {
      // Another concurrent refund won - but Stripe call already succeeded.
      // Stripe itself enforces idempotency on the refund; surface as no-op success.
      return res.json({ id: paymentId, status: 'refunded', note: 'concurrent refund detected' });
    }

    logger.info('Consulting payment refunded', { paymentId, adminId: req.user.id, reason });
    // P3-11-F10: audit the admin-issued refund (real money out). Fail closed.
    try {
      await logAdminAction({
        adminId: req.user.id,
        action: 'consulting_payment_refunded',
        targetType: 'consulting_payment',
        targetId: String(paymentId),
        description: `Consulting payment ${paymentId} refunded (${payment.amount_cents} usd): ${reason || 'requested_by_customer'}`,
        before: { status: 'completed', amount_cents: Number(payment.amount_cents) },
        after: {
          status: 'refunded',
          amount_cents: Number(payment.amount_cents),
          currency: 'usd',
          refund_reason: reason || 'requested_by_customer',
        },
        throwOnError: true,
      });
    } catch (auditErr) {
      logger.error('Consulting refund audit write failed', { paymentId, error: auditErr.message });
      return res.status(500).json({ error: 'Refund was issued but could not be audited; contact support', code: 'consulting_payment_audit_failed' });
    }
    res.json(rows[0]);
  } catch (err) {
    logger.error('Failed to refund payment', { error: err.message });
    res.status(500).json({ error: 'Failed to refund payment' });
  }
};
