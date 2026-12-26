'use strict';

const AppError = require('../utils/appError');
const { normalizeCurrencyCode, isValidCurrencyCode } = require('../utils/currencyPrecision');

function knownCurrency(value) {
  const code = normalizeCurrencyCode(value);
  return code && isValidCurrencyCode(code) ? code : null;
}

// Cart item rows snapshot an integer minor-unit price but have no separate
// currency column; they take the owning cart's recorded denomination. Both
// owned and shared adds must prove the catalog price has that denomination.
function assertCartItemPrice(cart, product) {
  const cartCurrency = knownCurrency(cart.currency);
  const productCurrency = knownCurrency(product.currency);
  if (!cartCurrency || !productCurrency) {
    throw new AppError('Cart or product currency is unavailable', 409, 'cart_currency_unavailable');
  }
  if (cartCurrency !== productCurrency) {
    throw new AppError('Product currency does not match cart currency', 409, 'cart_currency_mismatch');
  }
  const productPrice = product.price_cents;
  if (!Number.isSafeInteger(productPrice) || productPrice < 0 || productPrice > 2147483647) {
    throw new AppError('Product price is unavailable', 409, 'product_price_unavailable');
  }
  return productPrice;
}

module.exports = { assertCartItemPrice };
