'use strict';

// Staged, pure reservation lifecycle. This is deliberately not mounted and
// never writes a rental, warehouse balance, invoice or payment. The durable
// adapter must execute the same decision in one transaction while locking the
// resource row and its overlapping reservations.
const AppError = require('../../utils/appError');

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const CURRENCY = /^[A-Z]{3}$/;
const INTEGER = /^(0|[1-9]\d{0,18})$/;
const POSITIVE = /^[1-9]\d{0,18}$/;
const KINDS = new Set(['pallet', 'workstation']);
const ACTIVE = new Set(['held', 'confirmed', 'occupied']);
const TERMINAL = new Set(['cancelled', 'expired', 'released']);

function fail(code, status = 400) {
  throw new AppError('Capacity reservation refused', status, `wms_${code}`);
}

function uuid(value, code = 'id') {
  if (typeof value !== 'string' || !UUID.test(value)) fail(code);
  return value.toLowerCase();
}

function text(value, code = 'request') {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) fail(code);
  return value.trim();
}

function positive(value, code = 'quantity') {
  if (typeof value !== 'string' || !POSITIVE.test(value) || BigInt(value) > 2147483647n) fail(code);
  return value;
}

function minor(value, code = 'price') {
  if (typeof value !== 'string' || !INTEGER.test(value) || BigInt(value) > 9223372036854775807n) fail(code);
  return value;
}

function version(value) {
  if (!Number.isSafeInteger(value) || value < 1) fail('pricing');
  return value;
}

function time(value) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) fail('date');
  const parsed = new Date(value);
  if (parsed.toISOString() !== value) fail('date');
  return value;
}

function overlaps(startA, endA, startB, endB) {
  return startA < endB && endA > startB;
}

function scopeMatches(value, resource) {
  return value.resourceId === resource.id
    && value.tenantId === resource.tenantId
    && value.facilityId === resource.facilityId;
}

function validateResource(resource) {
  if (!resource || typeof resource !== 'object' || Array.isArray(resource)
      || Object.keys(resource).length !== 8
      || !['id', 'tenantId', 'facilityId', 'kind', 'totalUnits', 'currency', 'priceMinor', 'pricingVersion']
        .every(key => Object.hasOwn(resource, key))) fail('resource');
  const result = {
    id: uuid(resource.id, 'resource'),
    tenantId: uuid(resource.tenantId, 'tenant'),
    facilityId: uuid(resource.facilityId, 'facility'),
    kind: resource.kind,
    totalUnits: Number(positive(resource.totalUnits)),
    currency: resource.currency,
    priceMinor: minor(resource.priceMinor),
    pricingVersion: version(resource.pricingVersion),
  };
  if (!KINDS.has(result.kind)) fail('resource');
  if (!CURRENCY.test(result.currency)) fail('currency');
  return result;
}

function validateRequest(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)
      || Object.keys(request).length !== 12
      || !['reservationId', 'idempotencyKey', 'tenantId', 'facilityId', 'resourceId', 'resourceKind',
        'units', 'startsAt', 'endsAt', 'currency', 'priceMinor', 'pricingVersion'].every(key => Object.hasOwn(request, key))) {
    fail('request');
  }
  const result = {
    reservationId: uuid(request.reservationId, 'reservation'),
    idempotencyKey: text(request.idempotencyKey, 'idempotency_key'),
    tenantId: uuid(request.tenantId, 'tenant'),
    facilityId: uuid(request.facilityId, 'facility'),
    resourceId: uuid(request.resourceId, 'resource'),
    resourceKind: request.resourceKind,
    units: positive(request.units),
    startsAt: time(request.startsAt),
    endsAt: time(request.endsAt),
    currency: request.currency,
    priceMinor: minor(request.priceMinor),
    pricingVersion: version(request.pricingVersion),
  };
  if (!KINDS.has(result.resourceKind)) fail('resource');
  if (!CURRENCY.test(result.currency) || result.startsAt >= result.endsAt) fail('date');
  return result;
}

function fingerprint(request) {
  return [request.tenantId, request.facilityId, request.resourceId, request.resourceKind,
    request.units, request.startsAt, request.endsAt, request.currency, request.priceMinor,
    request.pricingVersion].join('|');
}

function reservationFingerprint(row) {
  return [row.tenantId, row.facilityId, row.resourceId, row.resourceKind,
    row.units, row.startsAt, row.endsAt, row.currency, row.priceMinor,
    row.pricingVersion].join('|');
}

function reserveCapacity({ resource: rawResource, request: rawRequest, reservations = [], now, holdSeconds = 900 }) {
  const resource = validateResource(rawResource);
  const request = validateRequest(rawRequest);
  time(now);
  if (!Number.isSafeInteger(holdSeconds) || holdSeconds < 30 || holdSeconds > 86400) fail('expiry');
  if (request.resourceId !== resource.id || request.tenantId !== resource.tenantId
      || request.facilityId !== resource.facilityId || request.resourceKind !== resource.kind) {
    fail('capacity_scope', 404);
  }
  if (!Array.isArray(reservations) || reservations.length > 10000) fail('reservations');

  const prior = reservations.find(row => row.idempotencyKey === request.idempotencyKey);
  if (prior) {
    if (!scopeMatches(prior, resource)) fail('capacity_scope', 404);
    if (reservationFingerprint(prior) !== fingerprint(request)) fail('idempotency_conflict', 409);
    return Object.freeze({ ...prior, replayed: true });
  }

  if (request.currency !== resource.currency || request.priceMinor !== resource.priceMinor
      || request.pricingVersion !== resource.pricingVersion) fail('pricing_changed', 409);
  if (Number(request.units) > resource.totalUnits) fail('capacity_unavailable', 409);

  let committed = 0n;
  for (const row of reservations) {
    if (!row || typeof row !== 'object' || !scopeMatches(row, resource)) fail('capacity_scope', 404);
    if (!['held', 'confirmed', 'occupied', 'cancelled', 'expired', 'released'].includes(row.status)) {
      fail('reservation');
    }
    if (!ACTIVE.has(row.status)) continue;
    time(row.startsAt); time(row.endsAt);
    if (row.startsAt >= row.endsAt) fail('date');
    if (overlaps(request.startsAt, request.endsAt, row.startsAt, row.endsAt)) {
      committed += BigInt(positive(row.units));
    }
  }
  if (committed + BigInt(request.units) > BigInt(resource.totalUnits)) {
    fail('capacity_unavailable', 409);
  }
  const expiresAt = new Date(Date.parse(now) + holdSeconds * 1000).toISOString();
  return Object.freeze({
    id: request.reservationId,
    idempotencyKey: request.idempotencyKey,
    tenantId: request.tenantId,
    facilityId: request.facilityId,
    resourceId: request.resourceId,
    resourceKind: request.resourceKind,
    units: request.units,
    startsAt: request.startsAt,
    endsAt: request.endsAt,
    currency: request.currency,
    priceMinor: request.priceMinor,
    pricingVersion: request.pricingVersion,
    status: 'held',
    expiresAt,
    lockKey: `${request.tenantId}:${request.facilityId}:${request.resourceId}`,
    replayed: false,
  });
}

const NEXT = Object.freeze({
  confirm: { held: 'confirmed' },
  occupy: { confirmed: 'occupied' },
  cancel: { held: 'cancelled', confirmed: 'cancelled' },
  expire: { held: 'expired' },
  release: { confirmed: 'released', occupied: 'released' },
});
const REPLAY = Object.freeze({
  confirm: 'confirmed', cancel: 'cancelled', expire: 'expired', release: 'released', occupy: 'occupied',
});

function transitionReservation(rawReservation, command) {
  if (!rawReservation || typeof rawReservation !== 'object' || Array.isArray(rawReservation)) fail('reservation');
  const reservation = { ...rawReservation };
  const action = command && command.action;
  if (!NEXT[action]) fail('action');
  const now = time(command?.now);
  if (REPLAY[action] === reservation.status) return Object.freeze({ ...reservation, replayed: true });
  if (TERMINAL.has(reservation.status)) fail('state', 409);
  if (action === 'expire' && now < time(reservation.expiresAt)) fail('not_expired', 409);
  if (action !== 'expire' && now >= time(reservation.expiresAt) && reservation.status === 'held') {
    fail('expired', 409);
  }
  const next = NEXT[action][reservation.status];
  if (!next) fail('state', 409);
  return Object.freeze({ ...reservation, status: next, updatedAt: now, replayed: false });
}

module.exports = { reserveCapacity, transitionReservation, overlaps, fingerprint };
