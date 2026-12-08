'use strict';

/**
 * Per-country payout-destination formats (global capabilities batch,
 * slice C, D-1594..D-1596).
 *
 * A Credit payout destination is a bank account the in-house bank rail
 * (or a payout partner) pays into. The old validation accepted any
 * 4-34 alphanumeric "account number" for any country, so a member could
 * verify a destination Stripe (or the treasury team's bank portal) can
 * never pay: a US routing number typed as an IBAN, a sort code where a
 * CLABE belongs, an account in a country with no payout format at all.
 * This module is the single source of truth for what a destination looks
 * like in each country, verified against Stripe's payout bank-details
 * table (docs.stripe.com/payouts, 2026-12-07):
 *
 *  - SEPA zone (and CH/LI/NO/IS): IBAN, ISO 13616 mod-97, country length.
 *  - US: 9-digit ABA routing number (checksum) + account number.
 *  - GB: 6-digit sort code + 8-digit account number.
 *  - CA: 3-digit institution + 5-digit transit (stored concatenated as
 *    one 8-digit bank code, institution first) + account number.
 *  - AU: 6-digit BSB + account number.
 *  - NZ: 2-digit bank + 4-digit branch (one 6-digit bank code) + 7-digit
 *    account + 2-3 digit suffix (one 9-10 digit account number).
 *  - JP: 4-digit bank + 3-digit branch (one 7-digit bank code) + 7-digit
 *    account number.
 *  - IN: 11-character IFSC + account number.
 *  - BR: 3-digit bank + 4-5 digit branch (one 7-8 digit bank code) +
 *    account number. Stripe also asks the account type
 *    (checking/savings); OxSteed has no field for it yet, so a BR
 *    destination validates the numbers and the treasury team confirms
 *    the type from the bank's portal (open question, D-1596).
 *  - MX: 18-digit CLABE (check digit), which already embeds bank and
 *    branch, so no bank code.
 *  - SG: 4-digit bank + 3-digit branch (one 7-digit bank code) + account.
 *  - HK: 3-digit clearing code + 3-digit branch (one 6-digit bank code)
 *    + account number.
 *  - HT: the in-house bank rail's home country. Stripe cannot pay out
 *    to Haiti, but OxSteed's own bank portal can, so HT keeps the
 *    previous generic shape (4-34 alphanumerics, optional bank code)
 *    instead of failing closed.
 *
 * Anything else fails closed with `credit_payout_destination_unsupported`:
 * the country has no format spec here, so no destination in it can be
 * verified as payable. Adding a country is a deliberate change: add its
 * format (and its currency, which must already be in the Slice A
 * resolver) and a test with a real example number.
 *
 * Currency: a destination's currency is the currency of its country
 * (creditCurrencyResolver.currencyForCountry, D-1581), never a client
 * choice and never a USD default. A currency that disagrees with the
 * destination country fails closed with
 * `credit_payout_destination_currency_mismatch`. The cash-out path still
 * enforces destination currency == wallet currency
 * (loadPayableDestination, `cashout_destination_currency_mismatch`), so
 * a destination that can never pay out of the member's wallet is caught
 * there with the wallet in the message.
 */

const { AppError } = require('../middleware/errorHandler');
const { currencyForCountry } = require('./creditCurrencyResolver');

// ISO 13616 IBAN lengths for every IBAN country in the Slice A map.
// GB is SEPA in Stripe's table but takes a sort code + account number
// for payouts, so it is specified separately below, not here.
const IBAN_LENGTHS = Object.freeze({
  AD: 24, AT: 20, BE: 16, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20,
  ES: 24, FI: 18, FR: 27, GR: 27, HR: 21, HU: 28, IE: 22, IS: 26, IT: 27,
  LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MT: 31, NL: 18, NO: 15, PL: 28,
  PT: 25, RO: 24, SE: 24, SI: 19, SK: 24, SM: 27, VA: 22,
});

/**
 * One spec per non-IBAN country. `bankCode` is null when the format
 * carries no bank code (MX: the CLABE embeds it). `bankCodePattern`
 * validates the stored bank code; `accountPattern` the stored account
 * number; `accountCheck` is an extra checksum over the account number.
 * `bankCodeLabel` names the field the way the member's bank does, for
 * the admin export and for support; it is never shown to the member as
 * a bare US "routing number".
 */
const NON_IBAN_SPECS = Object.freeze({
  US: { format: 'us_routing', bankCodeLabel: 'routing_number', bankCodePattern: /^\d{9}$/, bankCodeCheck: isValidAbaRouting, accountPattern: /^\d{4,17}$/ },
  GB: { format: 'gb_sort_code', bankCodeLabel: 'sort_code', bankCodePattern: /^\d{6}$/, accountPattern: /^\d{8}$/ },
  CA: { format: 'ca_transit', bankCodeLabel: 'institution_transit', bankCodePattern: /^\d{8}$/, accountPattern: /^\d{7,12}$/ },
  AU: { format: 'au_bsb', bankCodeLabel: 'bsb', bankCodePattern: /^\d{6}$/, accountPattern: /^\d{6,10}$/ },
  NZ: { format: 'nz_becs', bankCodeLabel: 'bank_branch', bankCodePattern: /^\d{6}$/, accountPattern: /^\d{9,10}$/ },
  JP: { format: 'jp_bank_branch', bankCodeLabel: 'bank_branch', bankCodePattern: /^\d{7}$/, accountPattern: /^\d{7}$/ },
  IN: { format: 'in_ifsc', bankCodeLabel: 'ifsc', bankCodePattern: /^[A-Z]{4}0[A-Z0-9]{6}$/, accountPattern: /^\d{9,18}$/ },
  BR: { format: 'br_bank_branch', bankCodeLabel: 'bank_branch', bankCodePattern: /^\d{7,8}$/, accountPattern: /^\d{5,13}$/ },
  MX: { format: 'mx_clabe', bankCodeLabel: null, bankCodePattern: null, accountPattern: /^\d{18}$/, accountCheck: isValidClabe },
  SG: { format: 'sg_bank_branch', bankCodeLabel: 'bank_branch', bankCodePattern: /^\d{7}$/, accountPattern: /^\d{6,12}$/ },
  HK: { format: 'hk_clearing_branch', bankCodeLabel: 'clearing_branch', bankCodePattern: /^\d{6}$/, accountPattern: /^\d{6,12}$/ },
  // HT is the in-house rail's home country: generic shape, as before.
  HT: { format: 'generic', bankCodeLabel: 'bank_code', bankCodePattern: /^[A-Z0-9]{2,40}$/, bankCodeRequired: false, accountPattern: /^[A-Z0-9]{4,34}$/ },
});

// BIC (SWIFT) shape, for the optional bank code on an IBAN destination.
const BIC_PATTERN = /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

/** Countries a payout destination can be added in. */
const SUPPORTED_DESTINATION_COUNTRIES = Object.freeze(
  [...Object.keys(IBAN_LENGTHS), ...Object.keys(NON_IBAN_SPECS)].sort(),
);

function normalizeCode(value) {
  return String(value ?? '').replace(/[\s-]/g, '').toUpperCase();
}

/** ABA routing-number checksum: 3-7-1 weights over the 9 digits. */
function isValidAbaRouting(routing) {
  if (!/^\d{9}$/.test(routing)) return false;
  const d = routing.split('').map(Number);
  return (3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8])) % 10 === 0;
}

/** CLABE check digit: 3-7-1 weights over the first 17 digits, mod 10. */
function isValidClabe(clabe) {
  if (!/^\d{18}$/.test(clabe)) return false;
  const weights = [3, 7, 1];
  let sum = 0;
  for (let i = 0; i < 17; i += 1) sum += Number(clabe[i]) * weights[i % 3];
  return (10 - (sum % 10)) % 10 === Number(clabe[17]);
}

/** ISO 13616 mod-97: rearrange, expand letters (A=10..Z=35), mod 97 == 1. */
function isValidIban(iban, countryCode) {
  if (typeof iban !== 'string') return false;
  const value = normalizeCode(iban);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(value)) return false;
  if (value.slice(0, 2) !== countryCode) return false;
  if (value.length !== IBAN_LENGTHS[countryCode]) return false;
  const rearranged = value.slice(4) + value.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const code = ch >= 'A' ? ch.charCodeAt(0) - 55 : Number(ch);
    remainder = (remainder * (code >= 10 ? 100 : 10) + code) % 97;
  }
  return remainder === 1;
}

/**
 * The format spec for a country, or null when no payout format is known.
 * IBAN countries resolve to the shared IBAN spec; the rest come from the
 * table above.
 */
function destinationFormatFor(countryCode) {
  const country = String(countryCode || '').trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) return null;
  if (IBAN_LENGTHS[country]) {
    return { country, format: 'iban', bankCodeLabel: 'bic', currency: currencyForCountry(country) };
  }
  const spec = NON_IBAN_SPECS[country];
  if (!spec) return null;
  return { country, ...spec, currency: currencyForCountry(country) };
}

function failUnsupported(country) {
  throw new AppError(
    'We cannot pay out to a bank account in that country yet. Choose an account in a country we support.',
    400,
    'credit_payout_destination_unsupported',
    { country: country || null },
  );
}

function failCurrencyMismatch({ country, currency, requested }) {
  throw new AppError(
    'That currency does not match the account\u2019s country. Use the currency for that country and try again.',
    400,
    'credit_payout_destination_currency_mismatch',
    { country, currency, requestedCurrency: requested },
  );
}

/**
 * Validate a destination's country, currency, bank code and account
 * number against the country's payout format.
 *
 * Throws a top-level AppError (fail closed) when the country has no
 * payout format or the currency is not the country's currency. Returns
 * `{ errors, bankCode, accountNumber }`: `errors` holds the existing
 * field codes (`destination_account_invalid`,
 * `destination_bank_code_invalid`) for a number that does not fit the
 * country's format, so the caller can report them the way it already
 * does; `bankCode`/`accountNumber` are the normalized values to store
 * (null bank code when the format carries none).
 */
function validateDestinationDetails({ countryCode, currencyCode, bankCode, accountNumber }) {
  const country = String(countryCode || '').trim().toUpperCase();
  const currency = String(currencyCode || '').trim().toUpperCase();
  const errors = {};
  // A malformed country or currency is the caller's field error; there
  // is nothing to look up yet.
  if (!/^[A-Z]{2}$/.test(country) || !/^[A-Z]{3}$/.test(currency)) {
    return { errors, bankCode: bankCode || null, accountNumber: normalizeCode(accountNumber) };
  }
  const spec = destinationFormatFor(country);
  if (!spec) failUnsupported(country);
  if (!spec.currency) failUnsupported(country);
  if (currency !== spec.currency) failCurrencyMismatch({ country, currency: spec.currency, requested: currency });

  const account = normalizeCode(accountNumber);
  const code = normalizeCode(bankCode);
  let storedBankCode = null;

  if (spec.format === 'iban') {
    if (!isValidIban(account, country)) errors.account_number = 'destination_account_invalid';
    // An IBAN already identifies the bank; a bank code is only kept
    // when it is a well-formed BIC.
    if (code) {
      if (!BIC_PATTERN.test(code)) errors.bank_code = 'destination_bank_code_invalid';
      else storedBankCode = code;
    }
    return { errors, bankCode: storedBankCode, accountNumber: account };
  }

  if (spec.bankCodePattern) {
    const required = spec.bankCodeRequired !== false;
    if (!code) {
      if (required) errors.bank_code = 'destination_bank_code_invalid';
    } else if (!spec.bankCodePattern.test(code) || (spec.bankCodeCheck && !spec.bankCodeCheck(code))) {
      errors.bank_code = 'destination_bank_code_invalid';
    } else {
      storedBankCode = code;
    }
  } else if (code) {
    // The format embeds the bank (MX CLABE); a bank code has nowhere to go.
    errors.bank_code = 'destination_bank_code_invalid';
  }
  if (!spec.accountPattern.test(account) || (spec.accountCheck && !spec.accountCheck(account))) {
    errors.account_number = 'destination_account_invalid';
  }
  return { errors, bankCode: storedBankCode, accountNumber: account };
}

module.exports = {
  IBAN_LENGTHS,
  NON_IBAN_SPECS,
  SUPPORTED_DESTINATION_COUNTRIES,
  destinationFormatFor,
  validateDestinationDetails,
  isValidIban,
  isValidAbaRouting,
  isValidClabe,
};
