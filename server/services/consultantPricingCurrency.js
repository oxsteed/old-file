'use strict';

// Consultant pricing denomination (D-2291).
//
// A consultant's minimum package price is stored as integer minor
// units beside its own currency (minimum_package_price_currency).
// The intake catalog is priced in USD, so the eligibility gate
// converts the stored minimum into the catalog currency at the
// admin-posted Credit FX rates (credit_station_fx_rates) before
// comparing. Money fails closed: no posted rate, or a stored currency
// outside the platform registry, means not matchable at that package,
// never a raw cross-currency comparison.
//
// Posted-rate semantics (creditStationsService): a row
// (base_currency, quote_currency, rate_micros) means 1 major unit of
// base = rate_micros / 1e6 major units of quote. The inverse row is
// the same posted rate read the other way, so either direction
// satisfies the gate; neither direction means no rate exists.
// Conversion is BigInt-exact and exponent-correct (JPY 0dp, KWD 3dp)
// and ceils by default so a minimum is never understated.

const {
  PLATFORM_CURRENCY_MINOR_UNITS,
  normalizePlatformCurrency,
} = require('../utils/platformCurrencies');

function ceilDiv(numerator, denominator) {
  const q = numerator / denominator;
  return numerator % denominator > 0n ? q + 1n : q;
}

// Convert integer minor units between registry currencies at a posted
// rate. Returns the converted integer, or null when either currency is
// outside the registry or no rate is posted in either direction.
async function convertMinorWithPostedRate(queryable, amountMinor, fromCurrency, toCurrency) {
  const from = normalizePlatformCurrency(fromCurrency);
  const to = normalizePlatformCurrency(toCurrency);
  const amount = Number(amountMinor);
  if (!from || !to || !Number.isSafeInteger(amount) || amount < 0) return null;
  if (from === to || amount === 0) return amount;

  const { rows } = await queryable.query(
    `SELECT base_currency, quote_currency, rate_micros
       FROM credit_station_fx_rates
      WHERE (base_currency = $1 AND quote_currency = $2)
         OR (base_currency = $2 AND quote_currency = $1)`,
    [from, to],
  );
  const direct = rows.find((row) => row.base_currency === from && row.quote_currency === to);
  const inverse = rows.find((row) => row.base_currency === to && row.quote_currency === from);
  const expFrom = BigInt(PLATFORM_CURRENCY_MINOR_UNITS[from]);
  const expTo = BigInt(PLATFORM_CURRENCY_MINOR_UNITS[to]);

  if (direct) {
    const rate = BigInt(direct.rate_micros);
    if (rate <= 0n) return null;
    // minor_to = amount * rate/1e6 * 10^(expTo-expFrom)
    let numerator = BigInt(amount) * rate;
    let denominator = 1000000n;
    if (expTo >= expFrom) numerator *= 10n ** (expTo - expFrom);
    else denominator *= 10n ** (expFrom - expTo);
    return Number(ceilDiv(numerator, denominator));
  }
  if (inverse) {
    const rate = BigInt(inverse.rate_micros);
    if (rate <= 0n) return null;
    // 1 major to = rate/1e6 major from, so
    // minor_to = amount * 1e6/rate * 10^(expTo-expFrom)
    let numerator = BigInt(amount) * 1000000n;
    let denominator = rate;
    if (expTo >= expFrom) numerator *= 10n ** (expTo - expFrom);
    else denominator *= 10n ** (expFrom - expTo);
    return Number(ceilDiv(numerator, denominator));
  }
  return null;
}

// The minimum-package gate: is the consultant's stored minimum at or
// below the package price, compared in the package's currency?
// Returns { ok: true } or { ok: false, code } where code is
// 'consultant_minimum_package' (converted minimum above the package)
// or 'consultant_minimum_package_fx_missing' (no posted rate or an
// unsupported stored currency: fail closed, not matchable).
async function minimumPackageGate(queryable, profile, packagePriceMinor, packageCurrency = 'USD') {
  const minimum = Number(profile?.minimum_package_price_cents || 0);
  if (!Number.isSafeInteger(minimum) || minimum <= 0) return { ok: true };
  const converted = await convertMinorWithPostedRate(
    queryable,
    minimum,
    profile?.minimum_package_price_currency || 'USD',
    packageCurrency,
  );
  if (converted === null) {
    return { ok: false, code: 'consultant_minimum_package_fx_missing' };
  }
  if (converted > Number(packagePriceMinor)) {
    return { ok: false, code: 'consultant_minimum_package' };
  }
  return { ok: true, convertedMinimumMinor: converted };
}

module.exports = { convertMinorWithPostedRate, minimumPackageGate };
