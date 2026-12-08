'use strict';

const { normalizeCountry } = require('./access/countryRules');

/**
 * Explicit Stripe payment method types for money-in flows (#1, D-1567,
 * global capabilities slice A, D-1579).
 *
 * The server names the methods instead of relying on Dashboard-level
 * automatic payment methods, so a Dashboard toggle can never add a method
 * the ledger does not model (e.g. a delayed voucher). Apple Pay and Google
 * Pay ride on `card`. The table is keyed by (currency, verified country):
 * a method appears only for the currency Stripe supports it in and the
 * country Stripe supports it from. A caller that does not know the
 * country passes none and gets the "unknown country" row, which keeps the
 * previous behaviour for USD (card + ACH) and offers the currency's bank
 * debit where the currency alone determines it.
 *
 * Every method below was verified against Stripe's docs (2026-12-07):
 *  - card: everywhere, settles at once.
 *  - us_bank_account (ACH): USD, US. Delayed notification, up to 4
 *    business days; PaymentIntent passes through `processing`.
 *    docs.stripe.com/payments/ach-debit
 *  - sepa_debit: EUR only, SEPA-zone countries. Delayed notification,
 *    "at least 6 business days"; PaymentIntent goes `processing` then
 *    `succeeded`. Mandate text is shown by the Payment Element.
 *    docs.stripe.com/payments/sepa-debit
 *  - ideal (iDEAL | Wero): EUR only, Netherlands. Single-use bank
 *    redirect; the customer is "immediately notified on whether the
 *    payment succeeded or failed" (immediate confirmation, no
 *    `processing` state). docs.stripe.com/payments/ideal
 *  - bancontact: EUR only, Belgium. Single-use bank redirect, immediate
 *    confirmation, no dispute process. docs.stripe.com/payments/bancontact
 *  - acss_debit (pre-authorized debit, Canada): CAD (or USD), Canada.
 *    Delayed notification, typically 5 business days. A PaymentIntent
 *    must carry mandate options before collection: payment_schedule
 *    `sporadic` (one-off top-ups) and transaction_type `personal`.
 *    docs.stripe.com/payments/acss-debit
 *  - bacs_debit: GBP only, United Kingdom. Delayed notification;
 *    PaymentIntents confirm it when the mandate is collected by a
 *    Stripe-owned flow (Payment Element qualifies).
 *    docs.stripe.com/payments/bank-debits
 *  - au_becs_debit: AUD only, Australia. Delayed notification.
 *    docs.stripe.com/payments/bank-debits
 *
 * Voucher and cash methods (OXXO, Boleto, Konbini, Multibanco, ...) are
 * never in this table: they cannot be modelled as a ledger load without
 * a second, out-of-band payment step.
 *
 * Verification: a one-off top-up uses instant verification (Financial
 * Connections) because a pending top-up expires after 30 minutes and a
 * microdeposit wait would outlive it. Saving a bank for later (SetupIntent)
 * allows microdeposits too, so any bank can be saved once and then
 * used for one-tap reloads.
 */

// Eurozone (20) + non-euro EU (7) + EEA (3) + Switzerland + United
// Kingdom + euro microstates (4) = the SEPA zone (36).
const SEPA_ZONE_COUNTRIES = Object.freeze(new Set([
  'AT', 'BE', 'CY', 'DE', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'IE', 'IT',
  'LT', 'LU', 'LV', 'MT', 'NL', 'PT', 'SI', 'SK',
  'BG', 'CZ', 'DK', 'HU', 'PL', 'RO', 'SE',
  'IS', 'LI', 'NO',
  'CH', 'GB',
  'AD', 'MC', 'SM', 'VA',
]));

/** Bank debits: mandate-based pulls that pass through `processing`. */
const BANK_DEBIT_TYPES = Object.freeze(new Set([
  'us_bank_account',
  'sepa_debit',
  'acss_debit',
  'bacs_debit',
  'au_becs_debit',
]));

/** Single-use bank redirects: immediate confirmation, no `processing`. */
const IMMEDIATE_BANK_TYPES = Object.freeze(new Set(['ideal', 'bancontact']));

function paymentMethodTypesFor(currency, countryCode) {
  const code = String(currency || '').trim().toUpperCase();
  const country = normalizeCountry(countryCode);
  const methods = ['card'];
  if (code === 'USD' && (!country || country === 'US')) methods.push('us_bank_account');
  if (code === 'EUR') {
    if (!country || SEPA_ZONE_COUNTRIES.has(country)) methods.push('sepa_debit');
    if (country === 'NL') methods.push('ideal');
    if (country === 'BE') methods.push('bancontact');
  }
  if (code === 'CAD' && (!country || country === 'CA')) methods.push('acss_debit');
  if (code === 'GBP' && (!country || country === 'GB')) methods.push('bacs_debit');
  if (code === 'AUD' && (!country || country === 'AU')) methods.push('au_becs_debit');
  return methods;
}

function paymentMethodOptionsFor(currency, { verification = 'instant' } = {}) {
  const code = String(currency || '').trim().toUpperCase();
  const method = verification === 'automatic' ? 'automatic' : 'instant';
  if (code === 'USD') return { us_bank_account: { verification_method: method } };
  if (code === 'CAD') {
    return {
      acss_debit: {
        currency: 'cad',
        verification_method: method,
        // One-off top-ups are sporadic personal debits; Stripe requires
        // both mandate options before the Payment Element collects the
        // PAD agreement.
        mandate_options: { payment_schedule: 'sporadic', transaction_type: 'personal' },
      },
    };
  }
  return undefined;
}

/** Intent fields shared by every money-in PaymentIntent. */
function intentMethodParams(currency, countryCode) {
  const options = paymentMethodOptionsFor(currency);
  return {
    payment_method_types: paymentMethodTypesFor(currency, countryCode),
    ...(options ? { payment_method_options: options } : {}),
  };
}

/**
 * Best-effort method type for a PaymentIntent webhook object. Card
 * payments settle at once; bank debits pass through `processing`; bank
 * redirects (iDEAL, Bancontact) confirm immediately.
 */
function methodTypeFromIntent(object, { processing = false } = {}) {
  const types = Array.isArray(object?.payment_method_types) ? object.payment_method_types : [];
  if (object?.processing?.type === 'card') return 'card';
  if (types.length === 1) return types[0];
  if (processing) {
    const debit = types.find((type) => BANK_DEBIT_TYPES.has(type));
    if (debit) return debit;
  }
  const nonCard = types.filter((type) => type !== 'card');
  if (nonCard.length === 1) return nonCard[0];
  return null;
}

module.exports = {
  SEPA_ZONE_COUNTRIES,
  BANK_DEBIT_TYPES,
  IMMEDIATE_BANK_TYPES,
  paymentMethodTypesFor,
  paymentMethodOptionsFor,
  intentMethodParams,
  methodTypeFromIntent,
};
