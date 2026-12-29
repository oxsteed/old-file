'use strict';

// Read-only evidence over the canonical WMS ledger. This module does not
// consume stock, create an output lot, record QA, or publish catalog quantity.
// Those durable handoffs are intentionally refused because no canonical
// assembly/output/QA/catalog-link tables exist yet.
const AppError = require('../../utils/appError');

const UUID = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const POSITIVE = /^[1-9]\d{0,18}$/;

function fail(code, status = 400) {
  throw new AppError('Assembly evidence refused', status, `wms_${code}`);
}

function id(value, code = 'id') {
  if (typeof value !== 'string' || !UUID.test(value)) fail(code);
  return value.toLowerCase();
}

function units(value) {
  if (typeof value !== 'string' || !POSITIVE.test(value)) fail('quantity');
  return value;
}

async function readCanonicalStockEvidence(db, { custodyId, skuId }) {
  if (!db || typeof db.query !== 'function') fail('database');
  const custody = id(custodyId, 'custody');
  const sku = id(skuId, 'sku');
  const itemResult = await db.query(
    `SELECT id,variant_id,sku,barcode,base_uom,track_lot,track_serial,track_expiry
       FROM wms_custody_items WHERE custody_id=$1 AND id=$2`, [custody, sku]);
  if (!itemResult.rows.length) fail('scope', 404);
  const lineResult = await db.query(
    `SELECT b.line_id,b.lpn_id,b.sku_id,b.lot,b.serial,b.expires_on::text,
            b.bin_id,b.position_event,b.bucket,b.on_hand::text,b.reserved::text,
            b.picked::text,b.available::text,
            EXISTS (SELECT 1 FROM wms_count_status c
              WHERE c.custody_id=b.custody_id AND c.lpn_id=b.lpn_id
                AND c.status IN ('counting','variance')) AS count_frozen
       FROM wms_line_balances b
      WHERE b.custody_id=$1 AND b.sku_id=$2
      ORDER BY b.lot NULLS FIRST,b.serial NULLS FIRST,b.line_id`, [custody, sku]);
  const lines = lineResult.rows.map(row => {
    const onHand = BigInt(row.on_hand);
    const reserved = BigInt(row.reserved);
    const picked = BigInt(row.picked || '0');
    const available = BigInt(row.available || '0');
    if (onHand < 0n || reserved < 0n || picked < 0n || available < 0n || reserved > onHand) fail('ledger');
    return Object.freeze({
      lineId: row.line_id, lpnId: row.lpn_id, lot: row.lot, serial: row.serial,
      expiresOn: row.expires_on, binId: row.bin_id, positionEvent: row.position_event,
      bucket: row.bucket, onHand: onHand.toString(), reserved: reserved.toString(),
      picked: picked.toString(), available: available.toString(), countFrozen: row.count_frozen,
    });
  });
  const stock = lines.filter(line => line.bucket === 'stock' && !line.countFrozen);
  const totals = (field) => stock.reduce((sum, line) => sum + BigInt(line[field]), 0n).toString();
  return Object.freeze({
    custodyId: custody, skuId: sku, variantId: itemResult.rows[0].variant_id,
    sku: itemResult.rows[0].sku, barcode: itemResult.rows[0].barcode, baseUom: itemResult.rows[0].base_uom,
    tracking: Object.freeze({ lot: itemResult.rows[0].track_lot, serial: itemResult.rows[0].track_serial,
      expiry: itemResult.rows[0].track_expiry }),
    lines: Object.freeze(lines),
    stockTotals: Object.freeze({ onHand: totals('onHand'), reserved: totals('reserved'), picked: totals('picked'), available: totals('available') }),
    evidenceOnly: true,
  });
}

function assessAssemblyHandoff(evidence, { inputs, outputUnits }) {
  if (!evidence || evidence.evidenceOnly !== true || !Array.isArray(inputs) || inputs.length === 0) fail('request');
  const output = units(outputUnits);
  const byLine = new Map(evidence.lines.map(line => [line.lineId, line]));
  const seen = new Set();
  let inputUnits = 0n;
  const accepted = [];
  for (const input of inputs) {
    if (!input || typeof input !== 'object' || Array.isArray(input)
        || Object.keys(input).length !== 2 || !Object.hasOwn(input, 'lineId') || !Object.hasOwn(input, 'units')) fail('input');
    const lineId = id(input.lineId, 'line');
    if (seen.has(lineId)) fail('duplicate_input');
    seen.add(lineId);
    const requested = BigInt(units(input.units));
    const line = byLine.get(lineId);
    if (!line) fail('scope', 404);
    if (line.bucket !== 'stock' || line.countFrozen) fail('qa_not_released', 409);
    if (requested > BigInt(line.available)) fail('insufficient_stock', 409);
    inputUnits += requested;
    accepted.push(Object.freeze({ lineId, units: requested.toString(), lot: line.lot, serial: line.serial }));
  }
  if (BigInt(output) > inputUnits) fail('yield', 409);
  return Object.freeze({
    inputUnits: inputUnits.toString(), outputUnits: output,
    inputs: Object.freeze(accepted),
    qaStatus: 'not_recorded',
    canConsumeInputs: false,
    publishable: false,
    issues: Object.freeze(['assembly_ledger_missing', 'qa_release_record_missing', 'catalog_stock_link_missing']),
    evidenceOnly: true,
  });
}

module.exports = { readCanonicalStockEvidence, assessAssemblyHandoff };
