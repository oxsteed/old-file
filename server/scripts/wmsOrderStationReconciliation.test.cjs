'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');
const socket = process.env.WMS_TEST_SOCKET;
assert.equal(process.env.NODE_ENV, 'test');
assert.match(socket || '', /^\/tmp\/oxsteed-wms\.[a-zA-Z0-9]+$/);
const pool = new Pool({ host: socket, port: 5432, user: 'synthetic', database: 'postgres', max: 4 });
const setup = require('./wmsClientChecks.cjs');
const floor = require('../services/warehouseCustodyService');
const { inspectOutbound, inspectStationParcel } = require('../staging/wms/orderStationReconciliationEvidence');
const { findStationSlip } = require('../staging/wms/stationParcelEvidence');
const { parcelViews, recipient, owner, station, shipment } = require('./wmsStationParcelFixtures.cjs');

const denied = { status: 404, code: 'wms_scope' };
let reader, merchant, staff, site, foreign;
const post = command => floor.post(pool, staff, site.custodyId, { requestId: randomUUID(), ...command });
const parcel = (n, patch = {}, who = recipient) => inspectStationParcel(reader, who,
  { stationId: station, shipmentId: shipment(n), ...patch });

before(async () => {
  const fixture = await setup({ pool, concurrent: true });
  const { rows: [scope] } = await pool.query('SELECT tenant_id FROM wms_custodies WHERE id=$1', [fixture.site]);
  merchant = { userId: fixture.owner, country: 'HT', businessId: 2 };
  staff = { userId: fixture.operator, country: 'HT' };
  site = { tenantId: scope.tenant_id, warehouseId: 1, custodyId: fixture.site };
  foreign = fixture.foreign;
  await parcelViews(pool);
  reader = await pool.connect();
  await reader.query('SET default_transaction_read_only = on');
});

after(async () => {
  if (reader) reader.release(true);
  await pool.end();
});

async function demand(order, units) {
  await post({ kind: 'out_import', lines: [{ order, barcode: '0008', units, lot: null, serial: null }] });
  const { rows: [row] } = await pool.query(
    'SELECT id FROM wms_out_orders WHERE custody_id=$1 AND code=$2', [site.custodyId, order]);
  const selection = { ...site, outboundId: row.id };
  return { orderId: row.id, read: (patch = {}, who = merchant) => inspectOutbound(reader, who, { ...selection, ...patch }) };
}

test('a cancellation releases its allocation once without shipping any units', async () => {
  const { read, orderId } = await demand('WITHDRAW', '1');
  assert.equal((await read()).state, 'new');
  await post({ kind: 'out_wave', wave: 'CW', orders: ['WITHDRAW'] });
  assert.equal((await read()).allocated, '1');
  const cancel = { kind: 'out_cancel', order: 'WITHDRAW', orderId, reason: 'withdrawn', requestId: randomUUID() };
  await post(cancel);
  await post(cancel);
  const record = await read();
  assert.equal(record.released, '1');
  assert.equal(record.shipped, '0');
  assert.deepEqual(record.issues, ['outbound_cancelled']);
  assert.deepEqual(record, await read());
});

test('scope requires the same active owner, business, country, tenant, facility and outbound order', async () => {
  const { read } = await demand('SCOPE', '1');
  for (const patch of [{ tenantId: randomUUID() }, { warehouseId: 2 }, { custodyId: foreign, warehouseId: 2 },
    { outboundId: randomUUID() }]) await assert.rejects(read(patch), denied);
  for (const patch of [{ businessId: 1 }, { userId: staff.userId }, { country: 'US' }]) {
    await assert.rejects(read({}, { ...merchant, ...patch }), denied);
  }
  await assert.rejects(read({ orderId: '1' }), { code: 'wms_invalid' });
});

test('split picks, staging and ship replay reconcile per task, without implying a retail or parcel link', async () => {
  const order = 'SPLIT';
  const { read, orderId } = await demand(order, '3');
  await post({ kind: 'out_wave', wave: 'SW', orders: [order] });
  for (let i=0; i<2; i++) {
    const { task } = await floor.outboundBoard(pool, staff, site.custodyId, { order, after: null });
    await post({ kind: 'out_pick', order, wave: 'SW', taskId: task.id, bin: task.path, lpn: task.lpn,
      barcode: task.barcode, units: task.units, lot: null, serial: null });
  }
  const box = { orderId, order, packageCode: 'BOX' };
  await post({ kind: 'out_pack', ...box });
  await post({ kind: 'out_stage', ...box, lane: 'Z|A|R|1|OUT' });
  assert.deepEqual((await read()).issues, ['shipment_incomplete']);
  const ship = { kind: 'out_ship', ...box, lane: 'Z|A|R|1|OUT', requestId: randomUUID() };
  await post(ship);
  await post(ship);
  assert.deepEqual(await read(), {
    state: 'shipped', ordered: '3', allocated: '3', shipped: '3', released: '3',
    evidenceOnly: true, marketplaceLinkVerified: false, parcelLinkVerified: false, issues: [],
  });
});

test('a recipient can inspect a recorded Station delivery without phone or street fields', async () => {
  const result = await parcel(1);
  assert.deepEqual(result, {
    status: 'delivered', issues: [], evidenceOnly: true, assistedSessionVerified: false,
    marketplaceLinkVerified: false, canRequestPickupCode: false, canReleasePickup: false, offlineRelease: false,
  });
  assert.deepEqual(await parcel(1), result);
  await assert.rejects(parcel(1, { stationId: randomUUID() }), denied);
  await assert.rejects(parcel(1, {}, merchant), denied);
  await assert.rejects(parcel(1, {}, { ...recipient, country: 'US' }), denied);
  await assert.rejects(parcel(1, { pickupProof: { online: true } }), { code: 'wms_invalid' });
  await assert.rejects(parcel(1, { orderId: '1' }), { code: 'wms_invalid' });
});

test('arrival, driver delivery, wrong Station, duplicate, reversed and missing events cannot prove counter pickup', async () => {
  for (const n of [2,3,4,5,6,7,8,9,10]) {
    const result = await parcel(n);
    assert.ok(result.issues.includes('station_delivery_unverified'), 'parcel ' + n);
    assert.equal(result.canReleasePickup, false);
  }
  assert.ok((await parcel(11)).issues.includes('handoff_pending'));
  assert.ok((await parcel(12)).issues.includes('arrival_unverified'));
  assert.ok((await parcel(24)).issues.includes('arrival_unverified'));
  assert.ok((await parcel(13)).issues.includes('claim_review'));
});

test('parcel escrow flags duplicate releases, wrong currency, payee, amount, key and unsupported funding', async () => {
  for (const n of [14,15,16,17,18,19,20,21,23]) {
    assert.ok((await parcel(n)).issues.includes('parcel_escrow_unverified'), 'parcel ' + n);
  }
  assert.ok((await parcel(22)).issues.includes('separate_funding_review'));
  assert.equal((await reader.query('SHOW transaction_read_only')).rows[0].transaction_read_only, 'on');
});

test('a paper slip locates only an active destination owner’s received parcel and grants no release', async () => {
  const lookup = (trackingCode, who = owner, stationId = station) =>
    findStationSlip(reader, who, { trackingCode, stationId });
  const code = 'oxl-0000000002';
  const recent = await reader.query('SELECT id FROM logistics_shipments ORDER BY created_at DESC LIMIT 100');
  assert.equal(recent.rows.length, 100);
  assert.equal(recent.rows.some(row => row.id === shipment(2)), false);
  const match = await lookup(code);
  assert.deepEqual(match, {
    shipmentId: shipment(2), evidenceOnly: true, onlineRecheckRequired: true,
    canRequestPickupCode: false, canReleasePickup: false, offlineRelease: false,
  });
  assert.deepEqual(await lookup(code.toUpperCase()), match);
  for (const who of [recipient, merchant, { ...owner, country: 'US' }]) await assert.rejects(lookup(code, who), denied);
  await assert.rejects(lookup(code, owner, randomUUID()), denied);
  for (const n of [1,25,26,999]) await assert.rejects(lookup('OXL-' + String(n).padStart(10,'0')), denied);
  for (const value of ['123456','OXL-0000','OXL-000000000%','',null]) {
    await assert.rejects(lookup(value), { code: 'wms_invalid' });
  }
});
