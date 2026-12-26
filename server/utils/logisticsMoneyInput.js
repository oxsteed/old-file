'use strict';

const AppError = require('./appError');
const DECIMAL_NUMBER = /^(?:\+)?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const EXACT_USD = /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/;
const MAX_INT32 = 2147483647;
const MAX_REFUND_USD = 9999999999.99; // NUMERIC(12,2)

function invalid(field, message) {
  throw new AppError(`${field} ${message}`, 400, 'validation_failed');
}

// A full numeric string (including HTML number-input exponent notation) or
// actual number; never parse a prefix or coerce booleans, arrays, whitespace.
function nonNegativePreviewAmount(value, field, { optional = false } = {}) {
  if (optional && (value === undefined || value === null || value === '')) return 0;
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() !== value || !DECIMAL_NUMBER.test(value))) {
    return invalid(field, 'must be a finite nonnegative number');
  }
  const number = Number(value);
  // A nonzero decimal string that underflows during JS coercion is not
  // an explicit zero input. Keep the engine's existing rounding for real
  // representable small values, but reject conversion underflow.
  const underflow = typeof value === 'string' && number === 0 && /[1-9]/.test(value.split(/[eE]/)[0]);
  if (!Number.isFinite(number) || number < 0 || underflow) return invalid(field, 'must be a finite nonnegative number');
  return number;
}

function positiveInt32(value, field) {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() !== value || !/^\d+$/.test(value))) {
    return invalid(field, 'must be a positive integer');
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0 || number > MAX_INT32) {
    return invalid(field, 'must be a positive integer within range');
  }
  return number;
}

function validatePreviewCentRange(unitProductCostUSD, freightEstUSD, qty) {
  // The unchanged pricing engine rounds individual amounts into integer cents
  // and multiplies by quantity. Do not feed it operands whose base cents or
  // combined total already exceed safe-integer precision (or overflow).
  const product = Math.round(unitProductCostUSD * 100);
  const freight = Math.round(freightEstUSD * 100);
  if (![product, freight, product + freight, (product + freight) * qty].every(Number.isSafeInteger)) {
    invalid('unit_product_cost_usd, freight_est_usd and qty', 'exceed the supported pricing range');
  }
}

function validatePreviewResultRange(result) {
  // Rules/markups can increase the final total beyond the base input range.
  // Reject an unrepresentable quote instead of returning Infinity/null or
  // unsafe integer-cent figures; do not alter the pricing engine/fallback.
  const amounts = [...Object.values(result.unitCost || {}), ...Object.values(result.totals || {})];
  if (!amounts.every(amount => typeof amount === 'number' && Number.isSafeInteger(Math.round(amount * 100)))) {
    invalid('pricing preview', 'exceeds the supported pricing range');
  }
}

function positiveExactRefundUSD(value) {
  // Validate before any ownership read. Avoid DB rounding or accepting values
  // from Number(true), Number([]), or whitespace/scientific-notation strings.
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== 'string' || text.trim() !== text || !EXACT_USD.test(text)) {
    return invalid('requested_amount_usd', 'must be a positive USD amount with at most 2 decimal places');
  }
  const number = Number(text);
  if (!Number.isFinite(number) || number <= 0 || number > MAX_REFUND_USD) {
    return invalid('requested_amount_usd', 'must be a positive USD amount within range');
  }
  return number;
}

module.exports = { nonNegativePreviewAmount, positiveInt32, validatePreviewCentRange, validatePreviewResultRange, positiveExactRefundUSD };
