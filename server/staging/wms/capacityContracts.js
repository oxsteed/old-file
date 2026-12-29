'use strict';

// Staged, pure capacity contract. It does not reserve a pallet or workstation
// and it has no database or payment side effect. A durable implementation must
// run this decision inside a reviewed transaction that locks the resource,
// calendar and accepted pricing version together.
const AppError = require('../../utils/appError');

const ACTIVE_HOLDS = new Set(['held', 'confirmed', 'occupied']);
const RESOURCE_KINDS = new Set(['pallet', 'workstation']);
const CURRENCY = /^[A-Z]{3}$/;
const INTEGER = /^(0|[1-9]\d{0,18})$/;

function fail(code, status = 400) {
  throw new AppError('Capacity preflight refused', status, `wms_${code}`);
}

function text(value, code = 'invalid') {
  if (typeof value !== 'string' || !value.trim()) fail(code);
  return value.trim();
}

function units(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value)
      || Number(value) > 2147483647) fail('quantity');
  return Number(value);
}

function minor(value) {
  if (typeof value !== 'string' || !INTEGER.test(value)
      || BigInt(value) > 9223372036854775807n) fail('price');
  return value;
}

function instant(value) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) fail('date');
  const parsed = new Date(value);
  if (parsed.toISOString() !== value) fail('date');
  return value;
}

function overlaps(startA, endA, startB, endB) {
  return startA < endB && endA > startB;
}

function normalizeHold(hold) {
  if (!hold || typeof hold !== 'object' || Array.isArray(hold)
      || Object.keys(hold).length !== 7
      || !['id', 'units', 'startsAt', 'endsAt', 'status', 'currency', 'pricingVersion']
        .every(key => Object.hasOwn(hold, key))) fail('hold');
  const id = text(hold.id, 'hold');
  const heldUnits = units(hold.units);
  const startsAt = instant(hold.startsAt);
  const endsAt = instant(hold.endsAt);
  if (startsAt >= endsAt) fail('date');
  const status = text(hold.status, 'hold');
  if (!CURRENCY.test(hold.currency)) fail('currency');
  if (!Number.isSafeInteger(hold.pricingVersion) || hold.pricingVersion < 1) fail('pricing');
  return {
    id, units: heldUnits, startsAt, endsAt, status,
    currency: hold.currency, pricingVersion: hold.pricingVersion,
  };
}

function preflight(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).length !== 9
      || !['resourceKind', 'totalUnits', 'requestedUnits', 'startsAt', 'endsAt',
        'currency', 'priceMinor', 'pricingVersion', 'holds']
        .every(key => Object.hasOwn(input, key))) fail('request');
  if (!RESOURCE_KINDS.has(input.resourceKind)) fail('resource');
  const totalUnits = units(input.totalUnits);
  const requestedUnits = units(input.requestedUnits);
  const startsAt = instant(input.startsAt);
  const endsAt = instant(input.endsAt);
  if (startsAt >= endsAt) fail('date');
  if (!CURRENCY.test(input.currency)) fail('currency');
  const priceMinor = minor(input.priceMinor);
  if (!Number.isSafeInteger(input.pricingVersion) || input.pricingVersion < 1) fail('pricing');
  if (!Array.isArray(input.holds) || input.holds.length > 1000) fail('holds');
  if (requestedUnits > totalUnits) fail('capacity_unavailable', 409);

  let committed = 0;
  const active = [];
  for (const raw of input.holds) {
    const hold = normalizeHold(raw);
    if (!ACTIVE_HOLDS.has(hold.status)
        || !overlaps(startsAt, endsAt, hold.startsAt, hold.endsAt)) continue;
    if (hold.currency !== input.currency || hold.pricingVersion !== input.pricingVersion) {
      fail('pricing_changed', 409);
    }
    committed += hold.units;
    active.push(hold.id);
  }
  if (committed > totalUnits || requestedUnits > totalUnits - committed) {
    fail('capacity_unavailable', 409);
  }
  return Object.freeze({
    resourceKind: input.resourceKind,
    startsAt,
    endsAt,
    currency: input.currency,
    priceMinor,
    pricingVersion: input.pricingVersion,
    totalUnits,
    committedUnits: committed,
    availableUnits: totalUnits - committed,
    requestedUnits,
    activeHoldIds: Object.freeze(active),
    canReserve: true,
  });
}

module.exports = { preflight, overlaps };
