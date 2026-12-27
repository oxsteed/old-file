'use strict';

const pool = require('../db');
const crypto = require('crypto');
const logger = require('../utils/logger');
const { withTransaction } = require('../utils/transaction');
const { decryptUserContact } = require('../security/contactFields');
const {userContactRead:contactRead}=require('../security/userContactRead');
const { AppError } = require('../middleware/errorHandler');
const { resolveBusinessInvoiceConnect } = require('./stripeConnectSoTService');
const {
  invoiceBalanceCents,
  stripeInvoiceCurrency,
  round2,
  businessInvoiceStripeConnectEnabled,
  PAYABLE_INVOICE_STATUSES,
  isInvoicePayer,
} = require('../utils/businessInvoiceHelpers');

const stripe = process.env.STRIPE_SECRET_KEY
  ? require('stripe')(process.env.STRIPE_SECRET_KEY)
  : null;

function normalizeAccountId(value) {
  if (value === null || value === undefined) return null;
  const id = String(value).trim();
  return id || null;
}

function usablePaymentIntent(intent) {
  const id = typeof intent?.id === 'string' ? intent.id.trim() : '';
  const clientSecret = typeof intent?.client_secret === 'string' ? intent.client_secret.trim() : '';
  if (!id || !clientSecret) {
    throw new AppError('Stripe returned an unusable invoice payment session', 502, 'invoice_payment_intent_unavailable');
  }
  return { id, clientSecret };
}

// Keep the invoice lock bounded while waiting for the provider. A failed
// lookup/cancellation is never evidence that money did not move.
const STRIPE_REQUEST_OPTIONS = Object.freeze({ timeout: 10000, maxNetworkRetries: 0 });
const REUSABLE_INTENT_STATUSES = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action']);

function reconciliationRequired() {
  return new AppError(
    'An earlier invoice card payment needs confirmation or review. Do not pay again until it is resolved.',
    409,
    'invoice_payment_reconciliation_required',
  );
}

async function cancelVerifiedPendingIntent(intent) {
  if (!REUSABLE_INTENT_STATUSES.has(intent?.status) || intent.amount_received !== 0) {
    throw reconciliationRequired();
  }
  let canceled;
  try {
    canceled = await stripe.paymentIntents.cancel(intent.id, {}, STRIPE_REQUEST_OPTIONS);
  } catch {
    throw reconciliationRequired();
  }
  if (canceled?.id !== intent.id || canceled.status !== 'canceled' || canceled.amount_received !== 0) throw reconciliationRequired();
  return canceled;
}

function connectReady({ accountId, chargesEnabled, accountStatus }) {
  const status = String(accountStatus || '').toLowerCase();
  if (status === 'restricted' || status === 'rejected') return false;
  return Boolean(accountId && chargesEnabled);
}

/**
 * Resolve the Stripe Connect account that should receive invoice card funds.
 * Business invoices: businesses.stripe_account_id (Standard OAuth), then
 * restaurant_connect_accounts for the same business_id (dual-write fallback).
 * Helper invoices: connect_accounts for issuer user_id (Express).
 */
async function resolveInvoiceStripeConnectDestination(invoice, client = pool) {
  const db = client || pool;

  if (invoice.business_id) {
    const resolved = await resolveBusinessInvoiceConnect(db, invoice.business_id);
    if (resolved.reason === 'stripe_connect_accounts_mismatch') {
      return { ...resolved, ready: false };
    }
    const candidate = {
      accountId: resolved.accountId,
      chargesEnabled: resolved.chargesEnabled,
      payoutsEnabled: resolved.payoutsEnabled,
      accountStatus: resolved.accountStatus,
      source: resolved.source,
      payeeKind: resolved.payeeKind,
    };
    if (connectReady(candidate)) return candidate;
    if (candidate.accountId && !candidate.chargesEnabled) {
      return { ...candidate, ready: false, reason: 'charges_disabled' };
    }
    return {
      ...candidate,
      ready: false,
      reason: resolved.reason || 'no_connect_account',
    };
  }

  const issuerId = invoice.user_id;
  if (!issuerId) {
    return {
      accountId: null,
      ready: false,
      reason: 'no_issuer',
      payeeKind: 'helper',
    };
  }

  const { rows: caRows } = await db.query(
    `SELECT stripe_account_id, charges_enabled, payouts_enabled, onboarding_complete
       FROM connect_accounts
      WHERE user_id = $1
      LIMIT 1`,
    [issuerId],
  );
  const ca = caRows[0];
  if (!ca) {
    return {
      accountId: null,
      ready: false,
      reason: 'no_connect_account',
      payeeKind: 'helper',
      source: null,
    };
  }
  const candidate = {
    accountId: normalizeAccountId(ca.stripe_account_id),
    chargesEnabled: Boolean(ca.charges_enabled),
    payoutsEnabled: Boolean(ca.payouts_enabled),
    accountStatus: ca.charges_enabled ? 'active' : 'pending',
    source: 'helper_express',
    payeeKind: 'helper',
  };
  if (connectReady(candidate)) return candidate;
  return {
    ...candidate,
    ready: false,
    reason: candidate.accountId ? 'charges_disabled' : 'no_connect_account',
  };
}

function assertConnectDestinationReady(connect) {
  if (connect?.reason === 'stripe_connect_accounts_mismatch') {
    throw new AppError(
      'Stripe Connect is configured differently for this business and its restaurant. Align accounts in Business Hub or food merchant settings before accepting card payments.',
      409,
      'stripe_connect_accounts_mismatch',
      { divergence: connect.divergence || null },
    );
  }
  if (!connect || !connect.accountId) {
    throw new AppError(
      'The invoice issuer has not connected Stripe for card payments.',
      503,
      'invoice_payee_stripe_not_connected',
    );
  }
  if (!connect.chargesEnabled) {
    throw new AppError(
      'Stripe Connect onboarding is incomplete. Card payments are not available until charges are enabled.',
      503,
      'invoice_payee_stripe_not_ready',
      { accountStatus: connect.accountStatus || 'pending' },
    );
  }
  return connect;
}

function invoiceCardApplicationFeeCents(amountCents) {
  const feeBps = Math.max(0, Math.min(10000, require('../pricing/pricingRegistry').currentRule('invoice', { currency: 'USD' }).rateBps || 0));
  return Math.floor(amountCents * feeBps / 10000);
}

function buildDestinationChargeParams({
  invoice,
  connect,
  payerUserId,
  amountCents,
  currency,
  idempotencyKey,
}) {
  const applicationFeeAmount = invoiceCardApplicationFeeCents(amountCents);
  return {
    amount: amountCents,
    currency: currency.toLowerCase(),
    transfer_data: { destination: connect.accountId },
    ...(applicationFeeAmount > 0 ? { application_fee_amount: applicationFeeAmount } : {}),
    metadata: {
      business_invoice_payment: 'true',
      invoice_id: String(invoice.id),
      payer_id: String(payerUserId),
      invoice_type: invoice.business_id ? 'business_invoice' : 'helper_invoice',
      connect_account_id: connect.accountId,
      connect_source: connect.source || '',
      idempotency_key: String(idempotencyKey || '').slice(0, 160),
    },
  };
}

function paymentIntentDestinationId(paymentIntent) {
  return normalizeAccountId(paymentIntent?.transfer_data?.destination);
}

function assertIntentIdentity({ paymentIntent, invoice, payerUserId, connect, linkedIntentId }) {
  if (!paymentIntent || !payerUserId || !paymentIntent.id ||
      (linkedIntentId && String(paymentIntent.id) !== String(linkedIntentId)) ||
      String(paymentIntent.metadata?.invoice_id || '') !== String(invoice.id) ||
      String(paymentIntent.metadata?.payer_id || '') !== String(payerUserId) ||
      paymentIntent.metadata?.business_invoice_payment !== 'true') {
    throw new AppError('Payment does not belong to this invoice and payer', 403, 'payment_invoice_mismatch');
  }
  if (paymentIntentDestinationId(paymentIntent) !== connect.accountId ||
      (invoice.stripe_connect_account_id && invoice.stripe_connect_account_id !== connect.accountId) ||
      (paymentIntent.metadata?.connect_account_id && paymentIntent.metadata.connect_account_id !== connect.accountId)) {
    throw new AppError('Payment was not directed to the issuer Connect account', 403, 'payment_connect_destination_mismatch');
  }
  if (String(paymentIntent.currency || '').toLowerCase() !== stripeInvoiceCurrency(invoice)) {
    throw new AppError('Payment currency does not match the invoice', 403, 'payment_invoice_mismatch');
  }
}

function assertPaymentIntentMatchesInvoice({ paymentIntent, invoice, payerUserId, connect, expectedAmountCents }) {
  // Scope must be established before interpreting payment status. A succeeded
  // intent must have the actual received amount, not a fallback to its quote.
  assertIntentIdentity({
    paymentIntent,
    invoice, payerUserId, connect, linkedIntentId: invoice.stripe_payment_intent_id,
  });
  if (!Number.isSafeInteger(paymentIntent.amount) || paymentIntent.amount !== expectedAmountCents ||
      (paymentIntent.status === 'succeeded' &&
        (!Number.isSafeInteger(paymentIntent.amount_received) || paymentIntent.amount_received !== expectedAmountCents))) {
    throw new AppError('Payment amount does not match the invoice balance', 403, 'payment_invoice_mismatch');
  }
  if (paymentIntent.status !== 'succeeded') return { ok: false, status: paymentIntent.status };
  return { ok: true };
}

async function applyInvoiceCardPayment(client, { invoiceId, amountDollars }) {
  const { rows: [locked] } = await client.query(
    `SELECT * FROM business_invoices WHERE id = $1 FOR UPDATE`,
    [invoiceId],
  );
  if (!locked) return null;

  const totalCents = Math.round(Number(locked.total || 0) * 100);
  const payCents = Math.round(Number(amountDollars || 0) * 100);
  const currentPaidCents = Math.round(Number(locked.amount_paid || 0) * 100);
  const targetPaidCents = Math.min(totalCents, currentPaidCents + payCents);
  const targetPaid = round2(targetPaidCents / 100);

  if (targetPaidCents <= currentPaidCents) {
    return locked;
  }

  const isFullyPaid = targetPaidCents >= totalCents - 1;
  const newStatus = isFullyPaid ? 'paid' : 'partial';

  const { rows: [updated] } = await client.query(
    `UPDATE business_invoices
        SET amount_paid = $1::numeric(12,2),
            status = $2::varchar(20),
            paid_at = CASE WHEN $2::varchar(20) = 'paid' AND paid_at IS NULL THEN NOW() ELSE paid_at END,
            updated_at = NOW()
      WHERE id = $3::bigint
      RETURNING *`,
    [targetPaid, newStatus, invoiceId],
  );
  return updated;
}

async function lockInvoice(client, invoiceId) {
  await client.query("SET LOCAL lock_timeout = '5s'");
  const { rows: [invoice] } = await client.query(
    'SELECT * FROM business_invoices WHERE id = $1 FOR UPDATE', [invoiceId],
  );
  return invoice || null;
}

function assertPayableInvoice(invoice, user) {
  if (!invoice || !isInvoicePayer(invoice, user)) {
    throw new AppError('Invoice not found', 404, 'invoice_not_found');
  }
  if (invoiceBalanceCents(invoice) <= 0 || invoice.status === 'paid') {
    throw new AppError('Invoice is already paid', 409, 'invoice_already_paid');
  }
  if (!PAYABLE_INVOICE_STATUSES.has(invoice.status)) {
    throw new AppError('Invoice is not payable', 409, 'invoice_not_payable');
  }
  if (stripeInvoiceCurrency(invoice) !== 'usd') {
    throw new AppError('Only USD invoices can be paid online', 422, 'invoice_currency_not_supported');
  }
}

async function confirmLinkedInvoiceCardPayment({ invoiceId, payerUser, paymentIntentId }) {
  return withTransaction(pool, async (client) => {
    const invoice = await lockInvoice(client, invoiceId);
    assertPayableInvoice(invoice, payerUser);
    if (!invoice.stripe_payment_intent_id || String(invoice.stripe_payment_intent_id) !== String(paymentIntentId)) {
      throw new AppError('Payment does not match the current invoice payment', 403, 'payment_invoice_mismatch');
    }
    const connect = assertConnectDestinationReady(await resolveInvoiceStripeConnectDestination(invoice, client));
    const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId, {}, STRIPE_REQUEST_OPTIONS);
    const balanceCents = invoiceBalanceCents(invoice);
    const check = assertPaymentIntentMatchesInvoice({
      paymentIntent, invoice, payerUserId: payerUser.id, connect, expectedAmountCents: balanceCents,
    });
    if (!check.ok) return { ok: false, status: check.status };
    // Exact current balance was checked while holding the invoice lock.
    const updated = await applyInvoiceCardPayment(client, { invoiceId: invoice.id, amountDollars: balanceCents / 100 });
    return { ok: true, invoice: updated };
  }, 'confirm_linked_invoice_card_payment');
}

async function applyBusinessInvoicePaymentFromWebhook(client, paymentIntent) {
  if (paymentIntent?.metadata?.business_invoice_payment !== 'true') return false;
  const invoiceId = paymentIntent.metadata?.invoice_id;
  if (!invoiceId) return false;

  const invoice = await lockInvoice(client, invoiceId);
  if (!invoice) return true;
  try {
    if (!invoice.stripe_payment_intent_id || String(invoice.stripe_payment_intent_id) !== String(paymentIntent.id)) {
      throw reconciliationRequired();
    }
    const payerUserId = paymentIntent.metadata?.payer_id;
    if (!payerUserId) throw reconciliationRequired();
    const { rows: [payer] } = await client.query(
      contactRead.encrypted?`SELECT id, ${contactRead.project(['email'])} FROM users WHERE id = $1 AND deleted_at IS NULL`:'SELECT id, email, email_encrypted FROM users WHERE id = $1 AND deleted_at IS NULL',
      [payerUserId],
    );
    if (!payer || !isInvoicePayer(invoice, { id: payer.id, email: (contactRead.encrypted?contactRead.hydrate(payer,['email']):decryptUserContact(payer)).email })) {
      throw reconciliationRequired();
    }
    const connect = assertConnectDestinationReady(await resolveInvoiceStripeConnectDestination(invoice, client));
    assertIntentIdentity({ paymentIntent, invoice, payerUserId: payer.id, connect,
      linkedIntentId: invoice.stripe_payment_intent_id });
    const balanceCents = invoiceBalanceCents(invoice);
    // A paid/zero-balance row is never incremented and does not prove that
    // this provider charge paid it. Durable attribution is not persisted
    // in this schema, so this is only a webhook no-op, not a payment claim.
    if (balanceCents <= 0) {
      logger.warn('[Stripe] Invoice balance is closed; linked card event was not attributed to the balance', { invoiceId: invoice.id, paymentIntentId: paymentIntent.id });
      return true;
    }
    if (!PAYABLE_INVOICE_STATUSES.has(invoice.status) || stripeInvoiceCurrency(invoice) !== 'usd') {
      throw reconciliationRequired();
    }
    const check = assertPaymentIntentMatchesInvoice({
      paymentIntent, invoice, payerUserId: payer.id, connect, expectedAmountCents: balanceCents,
    });
    if (!check.ok) return true;
    await applyInvoiceCardPayment(client, { invoiceId: invoice.id, amountDollars: balanceCents / 100 });
    return true;
  } catch (err) {
    logger.error('[Stripe] Business invoice card webhook could not apply payment', {
      paymentIntentId: paymentIntent.id, invoiceId: invoice.id, code: err.code,
    });
    throw err;
  }
}

async function evaluateInvoiceCardEligibility(invoice, user) {
  if (!businessInvoiceStripeConnectEnabled()) {
    return {
      eligible: false,
      code: 'invoice_card_pay_disabled',
      launchHidden: true,
    };
  }
  if (!invoice || !isInvoicePayer(invoice, user)) {
    return { eligible: false, code: 'invoice_not_found' };
  }
  const status = String(invoice.status || '').toLowerCase();
  if (!PAYABLE_INVOICE_STATUSES.has(status)) {
    return { eligible: false, code: 'invoice_not_payable', status };
  }
  const balanceCents = invoiceBalanceCents(invoice);
  if (balanceCents <= 0) {
    return { eligible: false, code: 'invoice_already_paid' };
  }
  const currency = stripeInvoiceCurrency(invoice);
  if (currency !== 'usd') {
    return { eligible: false, code: 'invoice_currency_not_supported', currency };
  }
  const connect = await resolveInvoiceStripeConnectDestination(invoice);
  if (!connect.accountId || !connect.chargesEnabled) {
    return {
      eligible: false,
      code: connect.reason || 'invoice_payee_stripe_not_ready',
      payeeKind: connect.payeeKind,
      connectSource: connect.source || null,
      accountStatus: connect.accountStatus || null,
    };
  }
  return {
    eligible: true,
    balanceCents,
    currency: 'USD',
    payeeKind: connect.payeeKind,
    connectSource: connect.source,
  };
}

async function createOrReuseInvoicePaymentIntent({ invoice, payerUser }) {
  if (!stripe) throw new AppError('Stripe payments are not configured', 503, 'stripe_not_configured');

  // Serialize creation/reuse on the same invoice. A fresh row (not the
  // controller's pre-lock snapshot) owns both the outstanding amount and
  // linked payment intent. Do not expose another payer's client secret.
  return withTransaction(pool, async (client) => {
    const locked = await lockInvoice(client, invoice.id);
    assertPayableInvoice(locked, payerUser);
    const payerUserId = payerUser.id;
    const connect = assertConnectDestinationReady(await resolveInvoiceStripeConnectDestination(locked, client));
    const balanceCents = invoiceBalanceCents(locked);
    const currency = stripeInvoiceCurrency(locked);

    const linkedId = locked.stripe_payment_intent_id;
    if (linkedId) {
      let existing;
      try {
        existing = await stripe.paymentIntents.retrieve(linkedId, {}, STRIPE_REQUEST_OPTIONS);
      } catch {
        throw reconciliationRequired();
      }
      // This is required even for a canceled prior intent: do not replace a
      // link whose invoice/payer/currency/destination ownership is uncertain.
      assertIntentIdentity({ paymentIntent: existing, invoice: locked, payerUserId, connect, linkedIntentId: linkedId });
      if (existing.amount_received !== 0) throw reconciliationRequired();
      if (existing.status !== 'canceled') {
        if (!REUSABLE_INTENT_STATUSES.has(existing.status)) {
          throw reconciliationRequired();
        }
        const sameAmount = Number.isSafeInteger(existing.amount) && existing.amount === balanceCents;
        const hasClientSecret = typeof existing.client_secret === 'string' && existing.client_secret.trim();
        if (sameAmount && hasClientSecret) {
          return { paymentIntent: existing, connect, balanceCents, reused: true };
        }
        // A partial payment or other valid balance change may require a new
        // intent, but only after the existing provider intent is confirmed
        // canceled. A rejected cancellation never falls through to create.
        await cancelVerifiedPendingIntent(existing);
      }
    }

    // The invoice's confirmed canceled predecessor is the only generation
    // boundary. Caller request keys (including rotated keys from another device)
    // cannot create a new provider attempt. Keep the exact locked monetary
    // scope in the parameters so a changed scope without a confirmed linked
    // predecessor causes Stripe's idempotency parameter check to fail closed.
    // This is bounded by provider idempotency retention, not durable attribution.
    const generation = crypto.createHash('sha256')
      .update(JSON.stringify([String(locked.id), linkedId ? String(linkedId) : null]))
      .digest('hex');
    const scope = crypto.createHash('sha256').update(JSON.stringify([
      generation, String(payerUserId), currency, balanceCents, connect.accountId,
    ])).digest('hex');
    const params = buildDestinationChargeParams({
      invoice: locked, connect, payerUserId, amountCents: balanceCents, currency,
      idempotencyKey: scope,
    });
    let paymentIntent = null;
    let cleanupUnusablePending = false;
    try {
      let returned;
      try {
        returned = await stripe.paymentIntents.create(params, {
          ...STRIPE_REQUEST_OPTIONS, idempotencyKey: `business-invoice-pi:v2:${generation}`,
        });
        if (!returned?.id) throw reconciliationRequired();
        // Stripe may replay the original create response, which does not
        // establish the intent's current status. Never expose a stale secret
        // or cancel a payment based on that cached response.
        paymentIntent = await stripe.paymentIntents.retrieve(returned.id, {}, STRIPE_REQUEST_OPTIONS);
      } catch {
        throw reconciliationRequired();
      }
      assertIntentIdentity({ paymentIntent, invoice: locked, payerUserId, connect, linkedIntentId: returned.id });
      if (paymentIntent.metadata?.idempotency_key !== scope) throw reconciliationRequired();
      if (!REUSABLE_INTENT_STATUSES.has(paymentIntent.status) || paymentIntent.amount_received !== 0 ||
          !Number.isSafeInteger(paymentIntent.amount) || paymentIntent.amount !== balanceCents) {
        throw reconciliationRequired();
      }
      cleanupUnusablePending = true;
      const usable = usablePaymentIntent(paymentIntent);
      cleanupUnusablePending = false;
      // If the SQL link or commit fails, no client secret has been returned.
      // Preserve the same verified intent so a deterministic same-generation
      // retry can recover the link rather than replay an intent we canceled.
      const { rows } = await client.query(
        `UPDATE business_invoices
            SET stripe_payment_intent_id = $2,
                stripe_connect_account_id = $3,
                updated_at = NOW()
          WHERE id = $1
          RETURNING id`,
        [locked.id, usable.id, connect.accountId],
      );
      if (!rows[0]) throw new Error('Invoice was not linked to its payment intent');
      paymentIntent = { ...paymentIntent, id: usable.id, client_secret: usable.clientSecret };
      return { paymentIntent, connect, balanceCents, reused: false };
    } catch (err) {
      // Do not try to cancel an intent with unknown ownership or a provider
      // state that may have moved money. Only an unusable verified pending
      // intent needs cleanup, and cancellation must be confirmed.
      if (cleanupUnusablePending) await cancelVerifiedPendingIntent(paymentIntent);
      throw err;
    }
  }, 'prepare_linked_invoice_card_payment');
}

module.exports = {
  resolveInvoiceStripeConnectDestination,
  assertConnectDestinationReady,
  buildDestinationChargeParams,
  assertPaymentIntentMatchesInvoice,
  applyInvoiceCardPayment,
  confirmLinkedInvoiceCardPayment,
  applyBusinessInvoicePaymentFromWebhook,
  createOrReuseInvoicePaymentIntent,
  evaluateInvoiceCardEligibility,
  paymentIntentDestinationId,
};
