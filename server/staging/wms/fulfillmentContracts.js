'use strict';

// Staged pure contracts for the handoff between commerce, warehouse custody
// and a Station. They validate evidence only. They do not reserve stock,
// mutate an order, issue a pickup code or release a parcel.
const AppError = require('../../utils/appError');

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const INTEGER = /^(0|[1-9]\d{0,18})$/;
const POSITIVE = /^[1-9]\d{0,18}$/;

function fail(code, status = 400) {
  throw new AppError('Fulfillment handoff refused', status, `wms_${code}`);
}
function uuid(value) {
  if (typeof value !== 'string' || !UUID.test(value)) fail('id');
  return value.toLowerCase();
}
function amount(value, positive = false) {
  const pattern = positive ? POSITIVE : INTEGER;
  if (typeof value !== 'string' || !pattern.test(value) || BigInt(value) > 9223372036854775807n) {
    fail('quantity');
  }
  return value;
}
function integer(value, code) {
  if (!Number.isSafeInteger(value) || value < 1) fail(code);
  return value;
}
function time(value) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) fail('date');
  const parsed = new Date(value);
  if (parsed.toISOString() !== value) fail('date');
  return value;
}

function assignOrderLines(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).length !== 5
      || !['orderId', 'sellerBusinessId', 'businessCountry', 'lines', 'allocations']
        .every(key => Object.hasOwn(input, key))) {
    fail('request');
  }
  if (!/^[1-9]\d{0,18}$/.test(String(input.orderId))) fail('order');
  integer(input.sellerBusinessId, 'seller');
  if (typeof input.businessCountry !== 'string' || !/^[A-Z]{2}$/.test(input.businessCountry)) fail('country');
  if (!Array.isArray(input.lines) || input.lines.length === 0 || input.lines.length > 100) fail('lines');
  const seenLines = new Set();
  const lines = input.lines.map((line) => {
    if (!line || typeof line !== 'object' || Array.isArray(line)
        || Object.keys(line).length !== 3 || !['lineId', 'variantId', 'quantity']
          .every(key => Object.hasOwn(line, key))) fail('line');
    if (!/^[1-9]\d{0,18}$/.test(String(line.lineId)) || seenLines.has(String(line.lineId))) fail('line');
    seenLines.add(String(line.lineId));
    return { lineId: String(line.lineId), variantId: uuid(line.variantId), quantity: amount(line.quantity, true) };
  });
  const allocationKeys = new Set();
  const allocations = [];
  for (const line of lines) {
    const matches = input.allocations?.filter(item => String(item.lineId) === line.lineId) || [];
    if (!matches.length) fail('assignment_incomplete', 409);
    let assigned = 0n;
    for (const item of matches) {
      if (!item || typeof item !== 'object' || Array.isArray(item)
          || Object.keys(item).length !== 8
          || !['lineId', 'custodyId', 'warehouseId', 'variantId', 'quantity', 'eligibleUnits', 'policyVersion', 'country']
            .every(key => Object.hasOwn(item, key))) fail('allocation');
      const key = `${line.lineId}:${item.custodyId}`;
      if (allocationKeys.has(key)) fail('duplicate_site');
      allocationKeys.add(key);
      const quantity = amount(item.quantity, true);
      const eligibleUnits = amount(item.eligibleUnits);
      if (uuid(item.variantId) !== line.variantId || BigInt(quantity) > BigInt(eligibleUnits)) {
        fail('stock_evidence', 409);
      }
      if (typeof item.country !== 'string' || item.country !== input.businessCountry) fail('country', 404);
      const policyVersion = integer(item.policyVersion, 'policy');
      assigned += BigInt(quantity);
      allocations.push(Object.freeze({
        lineId: line.lineId, custodyId: uuid(item.custodyId), warehouseId: integer(item.warehouseId, 'warehouse'),
        variantId: line.variantId, quantity, eligibleUnits, policyVersion, country: item.country,
      }));
    }
    if (assigned !== BigInt(line.quantity)) fail('assignment_incomplete', 409);
  }
  return Object.freeze({ orderId: String(input.orderId), sellerBusinessId: input.sellerBusinessId,
    businessCountry: input.businessCountry, lines: Object.freeze(lines), allocations: Object.freeze(allocations),
    status: 'ready_for_online_reservation' });
}

function assistedStationPreflight(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).length !== 7
      || !['shipmentId', 'stationId', 'status', 'destStationId', 'pendingHandoff', 'proof', 'now']
        .every(key => Object.hasOwn(input, key))) fail('request');
  const shipmentId = uuid(input.shipmentId);
  const stationId = uuid(input.stationId);
  if (uuid(input.destStationId) !== stationId || input.status !== 'at_dest_station') fail('station_scope', 404);
  if (input.pendingHandoff) fail('handoff_pending', 409);
  time(input.now);
  const proof = input.proof;
  if (!proof || typeof proof !== 'object' || Array.isArray(proof) || Object.keys(proof).length !== 3
      || !['kind', 'sessionId', 'verifiedAt'].every(key => Object.hasOwn(proof, key))
      || proof.kind !== 'recipient_session') fail('proof', 403);
  const sessionId = uuid(proof.sessionId);
  const verifiedAt = time(proof.verifiedAt);
  if (verifiedAt > input.now) fail('proof', 403);
  return Object.freeze({ shipmentId, stationId, sessionId, verifiedAt,
    mode: 'assisted_station', onlineRecheckRequired: true, offlineRelease: false,
    canRequestPickupCode: true });
}

module.exports = { assignOrderLines, assistedStationPreflight };
