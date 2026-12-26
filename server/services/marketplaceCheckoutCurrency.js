'use strict';

const AppError = require('../utils/appError');
const { normalizeCurrencyCode } = require('../utils/currencyPrecision');

// The existing marketplace checkout/tender/tax/provider path settles in USD
// only. Cart and catalog columns are nullable despite their historical USD
// defaults. Never treat a missing or different recorded denomination as USD,
// and never convert another currency's minor units to USD cents.
function assertUsdCheckoutCurrency(currency) {
  if (normalizeCurrencyCode(currency) !== 'USD') {
    throw new AppError(
      'Marketplace checkout supports only USD carts and products. Review your cart before continuing.',
      409,
      'checkout_currency_unsupported'
    );
  }
}

// Check every selected line, including unavailable products. The explicit
// product_currency alias is the current catalog denomination, not a cart
// currency, a line snapshot fallback, or a client-provided field.
function assertUsdCheckoutItems(items) {
  for (const item of items) assertUsdCheckoutCurrency(item.product_currency);
}

module.exports = { assertUsdCheckoutCurrency, assertUsdCheckoutItems };
