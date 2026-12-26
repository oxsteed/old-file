'use strict';

const AppError = require('./appError');

// inventory_receipts stores these three quantities in PostgreSQL INTEGER
// columns. Keep validation exact at both entry points before any row lock or
// mutation; the service may also be invoked without the HTTP controller.
const MAX_QUANTITY = 2147483647;

function quantity(value, field, { required = false } = {}) {
  if (value === undefined) {
    if (required) throw new AppError(`${field} required`, 400, 'validation_failed');
    return 0;
  }

  // Existing form clients send integer strings, while other clients send
  // JSON numbers. Accept only those exact representations: no whitespace,
  // fractional notation, sign, exponent, boolean, array, or null coercion.
  const exactString = typeof value === 'string' && value.length > 0 && !/[^0-9]/.test(value);
  const parsed = exactString ? Number(value) : value;
  if (typeof parsed !== 'number' ||
      !Number.isSafeInteger(parsed) ||
      parsed < 0 ||
      parsed > MAX_QUANTITY) {
    throw new AppError(`${field} must be an integer between 0 and ${MAX_QUANTITY}`, 400, 'validation_failed');
  }

  return parsed === 0 ? 0 : parsed;
}

function normalizeReceiptQuantities({ receivedQty, shortageQty, damagedQty } = {}) {
  return {
    receivedQty: quantity(receivedQty, 'received_qty', { required: true }),
    shortageQty: quantity(shortageQty, 'shortage_qty'),
    damagedQty: quantity(damagedQty, 'damaged_qty'),
  };
}

module.exports = { normalizeReceiptQuantities };
