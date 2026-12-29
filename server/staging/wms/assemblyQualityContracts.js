'use strict';

// Staged, pure assembly and quality contract. It records no movement and
// cannot release stock. A durable implementation must persist the immutable
// input lineage, output lot and two-person quality decision atomically.
const AppError = require('../../utils/appError');

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const UNITS = /^[1-9]\d{0,18}$/;

function fail(code, status = 400) {
  throw new AppError('Assembly operation refused', status, `wms_${code}`);
}
function id(value, code = 'id') {
  if (typeof value !== 'string' || !UUID.test(value)) fail(code);
  return value.toLowerCase();
}
function quantity(value) {
  if (typeof value !== 'string' || !UNITS.test(value) || BigInt(value) > 9223372036854775807n) fail('quantity');
  return BigInt(value);
}
function label(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 120) fail('label');
  return value.trim();
}

function planAssembly(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).length !== 8
      || !['batchId', 'workstationId', 'operatorId', 'outputLotId', 'unit',
        'bomVersion', 'outputUnits', 'inputs'].every(key => Object.hasOwn(input, key))) {
    fail('request');
  }
  const batchId = id(input.batchId);
  const workstationId = id(input.workstationId);
  const operatorId = id(input.operatorId);
  const outputLotId = id(input.outputLotId);
  const unit = label(input.unit).toUpperCase();
  if (!Number.isSafeInteger(input.bomVersion) || input.bomVersion < 1) fail('bom');
  const outputUnits = quantity(input.outputUnits);
  if (!Array.isArray(input.inputs) || input.inputs.length === 0 || input.inputs.length > 100) {
    fail('inputs');
  }
  const seen = new Set();
  let inputUnits = 0n;
  const inputs = Array.from(input.inputs, (raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)
        || Object.keys(raw).length !== 3 || !['skuId', 'lotId', 'units']
          .every(key => Object.hasOwn(raw, key))) fail('inputs');
    const skuId = id(raw.skuId);
    const lotId = id(raw.lotId);
    if (lotId === outputLotId) fail('circular_lineage');
    const key = `${skuId}:${lotId}`;
    if (seen.has(key)) fail('duplicate_input');
    seen.add(key);
    const units = quantity(raw.units);
    inputUnits += units;
    return Object.freeze({ skuId, lotId, units: raw.units });
  });
  if (outputUnits > inputUnits) fail('yield', 409);
  return Object.freeze({
    batchId, workstationId, operatorId, outputLotId, unit,
    bomVersion: input.bomVersion, outputUnits: input.outputUnits,
    inputs: Object.freeze(inputs), status: 'awaiting_quality', evidenceOnly: true,
    canConsumeInputs: false, publishable: false, yieldVerified: false,
    lineage: Object.freeze({ outputLotId, inputLots: Object.freeze(inputs.map(item => item.lotId)) }),
  });
}

function decideQuality(batch, decision) {
  if (!batch || batch.status !== 'awaiting_quality') fail('state', 409);
  // Rebuild the proposed lineage. Never propagate a supplied release flag,
  // yield claim, downstream identifier or substituted set of lot links.
  const { batchId, workstationId, operatorId, outputLotId, unit, bomVersion, outputUnits, inputs } = batch;
  const plan = planAssembly({ batchId, workstationId, operatorId, outputLotId, unit, bomVersion, outputUnits, inputs });
  if (!decision || typeof decision !== 'object' || Array.isArray(decision)
      || Object.keys(decision).length !== 3
      || !['reviewerId', 'checks', 'note'].every(key => Object.hasOwn(decision, key))) fail('decision');
  const reviewerId = id(decision.reviewerId);
  if (reviewerId === plan.operatorId) fail('independent_reviewer', 403);
  if (!Array.isArray(decision.checks) || decision.checks.length === 0 || decision.checks.length > 50) {
    fail('checks');
  }
  const names = new Set();
  const checks = Array.from(decision.checks, (check) => {
    if (!check || typeof check !== 'object' || Array.isArray(check)
        || Object.keys(check).length !== 2 || !['name', 'passed'].every(key => Object.hasOwn(check, key))
        || typeof check.passed !== 'boolean') fail('checks');
    const name = label(check.name);
    const normalized = name.normalize('NFC').toLowerCase();
    if (names.has(normalized)) fail('duplicate_check');
    names.add(normalized);
    return Object.freeze({ name, passed: check.passed });
  });
  const passed = checks.every(check => check.passed);
  return Object.freeze({
    ...plan,
    status: passed ? 'checks_passed' : 'quarantined',
    evidenceOnly: true, publishable: false, canConsumeInputs: false,
    reviewerAuthorityVerified: false, canReleaseStock: false,
    qa: Object.freeze({ reviewerId, checks: Object.freeze(checks), note: label(decision.note) }),
  });
}

module.exports = { planAssembly, decideQuality };
