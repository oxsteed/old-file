'use strict';

// The platform currency registry (D-2291): the one allowlist of
// currencies whose ISO 4217 minor-unit precision OxSteed has verified.
// Credit, consultant pricing, and engagement proposals all denominate
// in these codes and no others, so a stored amount always has a known
// precision and a real currency behind its label. Deployments may
// narrow which of these Credit actually funds (see
// oxsteedCreditService), but denomination allowlists use the full
// registry: a price does not stop being denominated in HTG because a
// Credit env var narrowed.

const PLATFORM_CURRENCY_MINOR_UNITS = Object.freeze({
  AED: 2, AUD: 2, BRL: 2, CAD: 2, CHF: 2, CNY: 2, CZK: 2, DOP: 2,
  EGP: 2, EUR: 2, GBP: 2, HKD: 2, HTG: 2, HUF: 2, ILS: 2, INR: 2,
  MAD: 2, MXN: 2, NGN: 2, NOK: 2, NZD: 2, PHP: 2, PLN: 2, RON: 2,
  SAR: 2, SEK: 2, SGD: 2, THB: 2, TRY: 2, USD: 2, ZAR: 2,
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
  CLP: 0, ISK: 0, JPY: 0, KRW: 0, PYG: 0, UGX: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
});

const PLATFORM_CURRENCIES = Object.freeze(Object.keys(PLATFORM_CURRENCY_MINOR_UNITS).sort());

function normalizePlatformCurrency(value) {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(PLATFORM_CURRENCY_MINOR_UNITS, code) ? code : null;
}

function isPlatformCurrency(value) {
  return normalizePlatformCurrency(value) !== null;
}

module.exports = {
  PLATFORM_CURRENCY_MINOR_UNITS,
  PLATFORM_CURRENCIES,
  normalizePlatformCurrency,
  isPlatformCurrency,
};
