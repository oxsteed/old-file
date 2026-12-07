'use strict';

/**
 * Explicit Stripe payment method types for money-in flows (#1, D-1567).
 *
 * The server names the methods instead of relying on Dashboard-level
 * automatic payment methods, so a Dashboard toggle can never add a method
 * the ledger does not model (e.g. a delayed voucher). Apple Pay and Google
 * Pay ride on `card`. US bank debit (ACH) is offered for USD only.
 *
 * Verification: a one-off top-up uses instant verification (Financial
 * Connections) because a pending top-up expires after 30 minutes and a
 * microdeposit wait would outlive it. Saving a bank for later (SetupIntent)
 * allows microdeposits too, so any US bank can be saved once and then
 * used for one-tap reloads.
 */

function paymentMethodTypesFor(currency) {
  return String(currency || '').toLowerCase() === 'usd' ? ['card', 'us_bank_account'] : ['card'];
}

function paymentMethodOptionsFor(currency, { verification = 'instant' } = {}) {
  if (String(currency || '').toLowerCase() !== 'usd') return undefined;
  return { us_bank_account: { verification_method: verification === 'automatic' ? 'automatic' : 'instant' } };
}

/** Intent fields shared by every money-in PaymentIntent. */
function intentMethodParams(currency) {
  const options = paymentMethodOptionsFor(currency);
  return {
    payment_method_types: paymentMethodTypesFor(currency),
    ...(options ? { payment_method_options: options } : {}),
  };
}

/**
 * Best-effort method type for a PaymentIntent webhook object. Card
 * payments settle at once; only bank debits pass through `processing`.
 */
function methodTypeFromIntent(object, { processing = false } = {}) {
  const types = Array.isArray(object?.payment_method_types) ? object.payment_method_types : [];
  if (object?.processing?.type === 'card') return 'card';
  if (types.length === 1) return types[0];
  if (processing && types.includes('us_bank_account')) return 'us_bank_account';
  return null;
}

module.exports = { paymentMethodTypesFor, paymentMethodOptionsFor, intentMethodParams, methodTypeFromIntent };
