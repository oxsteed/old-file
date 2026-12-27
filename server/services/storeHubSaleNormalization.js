'use strict';

// Shared pure validation for the offline appliance and cloud service. Do not
// import cloud/DB services here: a disconnected store has only local SQLite.
const AppError = require('../utils/appError');

function normalizeId(value, field = 'id') {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError(`A valid ${field} is required`, 400, 'validation_failed');
  return id;
}

function normalizeOfflineSale(input) {
  const hubSaleUuid = String(input.hubSaleUuid || input.hub_sale_uuid || '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(hubSaleUuid)) {
    throw new AppError('hubSaleUuid must be a UUID', 400, 'validation_failed');
  }
  const idempotencyKey = String(input.idempotencyKey || input.idempotency_key || '').trim();
  if (idempotencyKey.length < 8 || idempotencyKey.length > 200) {
    throw new AppError('idempotencyKey must be 8-200 characters', 400, 'validation_failed');
  }
  const shiftId = normalizeId(input.shiftId ?? input.shift_id, 'shift');
  const items = input.items;
  if (!Array.isArray(items) || items.length < 1 || items.length > 100) {
    throw new AppError('items must be a non-empty array of at most 100 lines', 400, 'validation_failed');
  }
  const lines = items.map((line, index) => {
    const menuItemId = normalizeId(line.menuItemId ?? line.menu_item_id, `items[${index}].menuItemId`);
    const quantity = Number(line.quantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 999) {
      throw new AppError(`items[${index}].quantity must be an integer between 1 and 999`, 400, 'validation_failed');
    }
    const unitPriceCents = Number(line.unitPriceCents ?? line.unit_price_cents);
    if (!Number.isSafeInteger(unitPriceCents) || unitPriceCents < 0) {
      throw new AppError(`items[${index}].unitPriceCents must be a non-negative integer`, 400, 'validation_failed');
    }
    return { menuItemId, quantity, unitPriceCents, name: String(line.name || '').slice(0, 160) || null };
  });
  for (const field of ['subtotalCents', 'taxCents', 'tipCents', 'discountCents', 'totalCents', 'cashTenderedCents']) {
    const value = Number(input[field] ?? input[field.replace(/([A-Z])/g, (m) => `_${m.toLowerCase()}`)] ?? 0);
    if (!Number.isSafeInteger(value) || value < 0) throw new AppError(`${field} must be a non-negative integer`, 400, 'validation_failed');
  }
  const subtotalCents = Number(input.subtotalCents ?? input.subtotal_cents ?? 0);
  const taxCents = Number(input.taxCents ?? input.tax_cents ?? 0);
  const tipCents = Number(input.tipCents ?? input.tip_cents ?? 0);
  const discountCents = Number(input.discountCents ?? input.discount_cents ?? 0);
  const totalCents = Number(input.totalCents ?? input.total_cents);
  const cashTenderedCents = Number(input.cashTenderedCents ?? input.cash_tendered_cents);
  if (!Number.isSafeInteger(totalCents) || totalCents < 0) throw new AppError('totalCents must be a non-negative integer', 400, 'validation_failed');
  if (!Number.isSafeInteger(cashTenderedCents) || cashTenderedCents < totalCents) {
    throw new AppError('cashTenderedCents must cover totalCents', 400, 'validation_failed');
  }
  const computedSubtotal = lines.reduce((sum, line) => sum + line.quantity * line.unitPriceCents, 0);
  if (computedSubtotal !== subtotalCents) throw new AppError('subtotalCents does not match the item lines', 400, 'totals_mismatch');
  const taxIncluded = input.taxIncluded === true;
  if (subtotalCents + (taxIncluded ? 0 : taxCents) + tipCents - discountCents !== totalCents) {
    throw new AppError('totalCents does not match subtotal + tax + tip - discount', 400, 'totals_mismatch');
  }
  return {
    hubSaleUuid, idempotencyKey, shiftId, lines,
    subtotalCents, taxCents, taxIncluded, tipCents, discountCents, totalCents, cashTenderedCents,
    currencyCode: String(input.currencyCode || input.currency_code || 'USD').slice(0, 3).toUpperCase(),
    note: String(input.note || '').slice(0, 500) || null,
  };
}

module.exports = { normalizeId, normalizeOfflineSale };
