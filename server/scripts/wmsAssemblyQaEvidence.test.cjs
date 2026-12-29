'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const logger = require.resolve('../utils/logger');
require.cache[logger] = { id: logger, filename: logger, loaded: true, exports: new Proxy({}, { get: () => () => {} }) };
const setup = require('./wmsClientChecks.cjs');
const { readCanonicalStockEvidence, assessAssemblyHandoff } = require('../staging/wms/assemblyQaEvidence');

const socket = process.env.WMS_ASSEMBLY_TEST_SOCKET;
assert.match(socket || '', /^\/tmp\/oxsteed-wms-assembly\.[a-zA-Z0-9]+$/);
const pool = new Pool({ host: socket, port: 5432, user: 'synthetic', database: 'postgres', max: 4 });
let fixture;
let stock;

before(async () => {
  fixture = await setup({ pool, concurrent: false });
  stock = (await pool.query(`SELECT line_id,sku_id,available::text FROM wms_line_balances
    WHERE custody_id=$1 AND available>0 ORDER BY line_id LIMIT 1`, [fixture.site])).rows[0];
  assert.ok(stock, 'canonical fixture must leave one available stock line');
});

after(async () => pool.end());

test('canonical stock evidence preserves lot/serial identity and ledger quantities', async () => {
  const evidence = await readCanonicalStockEvidence(pool, { custodyId: fixture.site, skuId: stock.sku_id });
  assert.equal(evidence.evidenceOnly, true);
  assert.equal(evidence.custodyId, fixture.site);
  assert.equal(evidence.variantId != null, true);
  assert.ok(evidence.lines.some(line => line.lineId === stock.line_id));
  for (const line of evidence.lines) {
    assert.ok(BigInt(line.onHand) >= BigInt(line.reserved));
    assert.ok(BigInt(line.available) >= 0n);
  }
  assert.ok(BigInt(evidence.stockTotals.available) > 0n);
});

test('assembly handoff refuses consumption and publication without canonical output/QA/catalog links', async () => {
  const evidence = await readCanonicalStockEvidence(pool, { custodyId: fixture.site, skuId: stock.sku_id });
  const handoff = assessAssemblyHandoff(evidence, {
    inputs: [{ lineId: stock.line_id, units: '1' }], outputUnits: '1',
  });
  assert.deepEqual(handoff, {
    inputUnits: '1', outputUnits: '1',
    inputs: [{ lineId: stock.line_id, units: '1', lot: evidence.lines.find(line => line.lineId === stock.line_id).lot,
      serial: evidence.lines.find(line => line.lineId === stock.line_id).serial }],
    qaStatus: 'not_recorded', canConsumeInputs: false, publishable: false,
    issues: ['assembly_ledger_missing', 'qa_release_record_missing', 'catalog_stock_link_missing'], evidenceOnly: true,
  });
});

test('duplicate, insufficient and quarantined inputs fail closed without a write path', async () => {
  const evidence = await readCanonicalStockEvidence(pool, { custodyId: fixture.site, skuId: stock.sku_id });
  await assert.rejects(Promise.resolve().then(() => assessAssemblyHandoff(evidence, {
    inputs: [{ lineId: stock.line_id, units: '1' }, { lineId: stock.line_id, units: '1' }], outputUnits: '1',
  })), error => error.code === 'wms_duplicate_input');
  await assert.rejects(Promise.resolve().then(() => assessAssemblyHandoff(evidence, {
    inputs: [{ lineId: stock.line_id, units: '999999' }], outputUnits: '1',
  })), error => error.code === 'wms_insufficient_stock');
  const blocked = { ...evidence, lines: evidence.lines.map(line => ({ ...line, bucket: 'quarantine' })) };
  await assert.rejects(Promise.resolve().then(() => assessAssemblyHandoff(blocked, {
    inputs: [{ lineId: stock.line_id, units: '1' }], outputUnits: '1',
  })), error => error.code === 'wms_qa_not_released');
  assert.equal((await pool.query('SELECT COUNT(*)::int AS count FROM wms_movements WHERE custody_id=$1', [fixture.site])).rows[0].count > 0, true);
  assert.equal((await pool.query('SELECT COUNT(*)::int AS count FROM business_product_inventory')).rows[0].count, 0);
});
