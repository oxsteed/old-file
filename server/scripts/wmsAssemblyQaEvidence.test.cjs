'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const setup = require('./wmsClientChecks.cjs');
const floor = require('../services/warehouseCustodyService');
const { readCanonicalStockEvidence, assessAssemblyHandoff } = require('../staging/wms/assemblyQaEvidence');

const socket = process.env.WMS_ASSEMBLY_TEST_SOCKET;
assert.equal(process.env.NODE_ENV, 'test');
assert.match(socket || '', /^\/tmp\/oxsteed-wms-assembly\.[a-zA-Z0-9]+$/);
const pool = new Pool({ host: socket, port: 5432, user: 'synthetic', database: 'postgres', max: 4 });
let fixture, actor, staff, reader, bins, skuId, trackedId, ordinary, tracked;
const snapshot = () => floor.snapshot(pool, staff, fixture.site);
const post = command => floor.post(pool, staff, fixture.site, { requestId: randomUUID(), ...command });
const balance = async lpn => (await snapshot()).balances.find(row => row.lpn === lpn);
const lookup = (sku = skuId, who = actor, site = fixture.site) =>
  readCanonicalStockEvidence(reader, who, { custodyId: site, skuId: sku });
const assess = (inputs, outputUnits = '1', who = actor) =>
  assessAssemblyHandoff(reader, who, { custodyId: fixture.site, inputs, outputUnits });
const countMovements = async () => (await reader.query('SELECT count(*)::int AS n FROM wms_movements')).rows[0].n;

before(async () => {
  fixture = await setup({ pool, concurrent: false });
  const { rows: [site] } = await pool.query('SELECT tenant_id, warehouse_id FROM wms_custodies WHERE id=$1', [fixture.site]);
  actor = { userId: fixture.owner, country: 'HT', businessId: 2, tenantId: site.tenant_id, warehouseId: site.warehouse_id };
  staff = { userId: fixture.operator, country: 'HT' };
  const initial = await snapshot();
  skuId = initial.skus[0].id;
  await post({ kind: 'bin', zoneId: initial.zones[0].id, code: 'QA', bucket: 'quarantine',
    aisle: 'A', rack: 'R', level: '1', coldChain: false, fastPick: false });
  bins = Object.fromEntries((await snapshot()).bins.map(bin => [bin.code, bin.id]));
  const { rows: [variant] } = await pool.query("INSERT INTO business_product_variants(id, product_id, variant_name) SELECT gen_random_uuid(), id, 'Trace' FROM business_products WHERE business_id=2 RETURNING id");
  await post({ kind: 'sku', sku: null, barcode: '0099', variantId: variant.id, baseUom: 'EA',
    lengthMm: '1', widthMm: '1', heightMm: '1', weightG: '1', trackLot: true,
    trackExpiry: true, trackSerial: true, conversions: [] });
  trackedId = (await snapshot()).skus.find(s => s.barcode === '0099').id;
  await post({ kind: 'receive', reference: 'TRACER1', lpn: 'TRACE1', container: 'pallet',
    policyVersion: '1', toBin: bins.IN, lines: [{ skuId: trackedId, quantity: '1', uom: 'EA',
      lot: 'LOT1', serial: 'SER1', expiry: '2099-08-31' }] });
  const row = await balance('TRACE1');
  await post({ kind: 'putaway', lpnId: row.lpn_id, positionEvent: row.position_event,
    fromBin: bins.IN, toBin: bins.S, reason: 'passed' });
  ordinary = { skuId, lineId: (await balance('PAL1')).line_id, units: '2' };
  tracked = { skuId: trackedId, lineId: row.line_id, units: '1' };
  reader = await pool.connect();
  await reader.query('SET default_transaction_read_only = on');
});

after(async () => {
  reader?.release(true);
  await pool.end();
});

test('merchant inventory preserves quantities without exposing staff, bins or position tokens', async () => {
  assert.equal((await reader.query('SHOW transaction_read_only')).rows[0].transaction_read_only, 'on');
  const stock = await lookup();
  assert.deepEqual(stock.stockTotals, { onHand: '4', reserved: '0', picked: '0', available: '4' });
  assert.equal(stock.lines.length, 2);
  for (const line of stock.lines) {
    assert.deepEqual(Object.keys(line).sort(), ['lineId','lot','serial','expiresOn','bucket',
      'onHand','reserved','picked','available','countFrozen'].sort());
    assert.equal(Object.isFrozen(line), true);
  }
  assert.equal((await assess([ordinary], '2')).inputUnits, '2');
  await assert.rejects(assess([ordinary], '3'), { code: 'wms_yield' });
});

test('the existing limited portal role cannot perform the additional catalog and client checks', async () => {
  await reader.query('BEGIN READ ONLY');
  try {
    await reader.query('SET LOCAL ROLE wms_portal_test');
    await assert.rejects(lookup(), { code: '42501' });
  } finally {
    await reader.query('ROLLBACK');
  }
});

test('a line must belong to this owner, tenant, merchant, country, facility, custody and requested SKU', async () => {
  for (const change of [{ userId: fixture.operator }, { tenantId: randomUUID() }, { businessId: 1 },
    { warehouseId: 2 }, { country: 'US' }]) {
    const who = { ...actor, ...change };
    await assert.rejects(lookup(skuId, who), { code: 'wms_scope', status: 404 });
    await assert.rejects(assess([ordinary], '1', who), { code: 'wms_scope', status: 404 });
  }
  await assert.rejects(lookup(skuId, actor, fixture.foreign), { code: 'wms_scope' });
  await assert.rejects(assess([ordinary, { ...tracked, lineId: randomUUID() }]), { code: 'wms_scope' });
  await assert.rejects(assess([{ ...tracked, skuId }]), { code: 'wms_scope' });
});

test('mixed input lots retain SKU and serial identity without inferring yield, issuing stock or publishing', async () => {
  const before = await countMovements();
  const stock = await lookup(trackedId);
  assert.deepEqual(stock.tracking, { lot: true, serial: true, expiry: true });
  const result = await assess([ordinary, tracked]);
  assert.deepEqual(result.inputs.find(row => row.skuId === trackedId), {
    ...tracked, variantId: stock.variantId, baseUom: 'EA', lot: 'LOT1', serial: 'SER1', expiresOn: '2099-08-31',
  });
  assert.equal(result.inputUnits, null);
  assert.equal(result.yieldVerified, false);
  assert.equal(result.evidenceOnly, true);
  assert.equal(result.canConsumeInputs, false);
  assert.equal(result.publishable, false);
  assert.equal(result.qaStatus, 'not_recorded');
  assert.deepEqual(result.issues, ['workstation_entitlement_unverified', 'bom_unverified',
    'assembly_ledger_missing', 'qa_release_record_missing', 'catalog_stock_link_missing']);
  assert.equal(Object.isFrozen(result.inputs[0]), true);
  assert.deepEqual(await assess([ordinary, tracked]), result);
  assert.equal(await countMovements(), before);
  assert.deepEqual((await reader.query('SELECT * FROM business_product_inventory')).rows, []);
});

test('rejects duplicate lines, fabricated availability, invalid base units and serial overdraw', async () => {
  await assert.rejects(assess([ordinary, { ...ordinary, lineId: ordinary.lineId.toUpperCase() }]), { code: 'wms_duplicate_input' });
  await assert.rejects(assess([{ ...ordinary, available: '999' }]), { code: 'wms_invalid' });
  await assert.rejects(assess([{ ...tracked, units: '2' }]), { code: 'wms_insufficient_stock' });
  for (const value of [1, '0', '0.5', '-1', '01', '9223372036854775808']) {
    await assert.rejects(assess([{ ...ordinary, units: value }]), { code: 'wms_quantity' });
    await assert.rejects(assess([ordinary], value), { code: 'wms_quantity' });
  }
});

test('a real count freezes a previously valid selection until a matching observation', async () => {
  const row = await balance('PAL1');
  await assess([ordinary]);
  const count = await post({ kind: 'count', lineId: row.line_id, positionEvent: row.position_event });
  const frozen = await lookup();
  assert.equal(frozen.lines.find(line => line.lineId === ordinary.lineId).countFrozen, true);
  assert.equal(frozen.stockTotals.available, '2');
  await assert.rejects(assess([ordinary]), { code: 'wms_qa_not_released' });
  await post({ kind: 'observe', countId: count.operationId, observed: '2' });
  assert.equal((await assess([ordinary])).inputUnits, '2');
});

test('an active warehouse hold removes a previously selected line and the operator cannot self-release', async () => {
  const row = await balance('PAL2');
  const heldInput = { skuId, lineId: row.line_id, units: '1' };
  await assess([heldInput]);
  await post({ kind: 'hold', lpnId: row.lpn_id, positionEvent: row.position_event,
    fromBin: bins.S, toBin: bins.QA, reason: 'review' });
  assert.equal((await lookup()).stockTotals.available, '2');
  await assert.rejects(assess([ordinary, heldInput]), { code: 'wms_qa_not_released' });
  const held = await balance('PAL2');
  await assert.rejects(post({ kind: 'release', lpnId: held.lpn_id, positionEvent: held.position_event,
    fromBin: bins.QA, toBin: bins.IN }), { status: 403 });
  await assert.rejects(assess([heldInput]), { code: 'wms_qa_not_released' });
});

test('an outbound reservation removes units from fresh assembly evidence', async () => {
  await assess([ordinary]);
  await post({ kind: 'out_import', lines: [{ order: 'SYNTH1', barcode: '0008', units: '2', lot: null, serial: null }] });
  await post({ kind: 'out_wave', wave: 'W1', orders: ['SYNTH1'] });
  assert.equal((await lookup()).stockTotals.reserved, '2');
  await assert.rejects(assess([ordinary]), { code: 'wms_insufficient_stock' });
});

test('a large SKU never presents a partial total and exact selections remain usable', async () => {
  for (const code of ['BULK1', 'BULK2']) {
    await post({ kind: 'receive', reference: code, lpn: code, container: 'pallet',
      policyVersion: '1', toBin: bins.IN, lines: Array.from({ length: 50 }, (_, index) => ({
        skuId: trackedId, quantity: '1', uom: 'EA', lot: code, serial: code + '-' + index, expiry: '2099-08-31',
      })) });
  }
  await assert.rejects(lookup(trackedId), { code: 'wms_stock_scope_too_large' });
  assert.equal((await assess([tracked])).inputs[0].serial, 'SER1');
});

test('inactive catalog products invalidate previously available receipt lines', async () => {
  await assess([tracked]);
  await pool.query('UPDATE business_products SET is_active=false WHERE business_id=2');
  await assert.rejects(lookup(trackedId), { code: 'wms_scope' });
  await assert.rejects(assess([tracked]), { code: 'wms_scope' });
});
