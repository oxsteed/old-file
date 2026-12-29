'use strict';

// Internal only. Actor comes from an authenticated merchant workspace.
// A portal read cannot issue components, authorize QA or publish stock.
const { uuid, shape, units, fail } = require('../../services/warehouseCustodyInput');

// One statement pins authority, current catalog ownership, tracking and
// available balances to the same snapshot. Keep operator locations private.
const STOCK = `
  SELECT i.id AS sku_id,i.variant_id,i.sku,i.barcode,i.base_uom,i.track_lot,i.track_serial,i.track_expiry,
    b.line_id,b.lot,b.serial,b.expires_on::text,b.bucket,b.on_hand::text,b.reserved::text,
    b.picked::text,b.available::text,
    EXISTS (SELECT 1 FROM wms_count_status c
      WHERE c.custody_id=b.custody_id AND c.lpn_id=b.lpn_id
        AND c.status IN ('counting','variance')) AS count_frozen
  FROM wms_portal_scopes s
  JOIN wms_clients c ON c.id=s.client_id AND c.tenant_id=s.tenant_id AND c.business_id=$4
  JOIN wms_custody_items i ON i.custody_id=s.id
  JOIN business_product_variants v ON v.id=i.variant_id
  JOIN business_products p ON p.id=v.product_id AND p.business_id=c.business_id
    AND p.is_active AND p.deleted_at IS NULL
  LEFT JOIN wms_line_balances b ON b.custody_id=s.id AND b.sku_id=i.id
  WHERE s.id=$1 AND s.owner_id=$2 AND s.country=$3 AND s.tenant_id=$5 AND s.warehouse_id=$6
    AND ($7::uuid IS NULL OR i.id=$7)
    AND ($8::uuid[] IS NULL OR b.line_id=ANY($8))
  ORDER BY b.line_id LIMIT 101`;

async function selectStock(db, actor, custodyId, skuId, lineIds) {
  if (!db || typeof db.query !== 'function') fail('database');
  if (![actor?.businessId, actor?.warehouseId].every(n => Number.isSafeInteger(n) && n>0 && n<=2147483647)
      || typeof actor.country !== 'string' || !/^[A-Z]{2}$/.test(actor.country)) fail('scope', 404);
  const { rows } = await db.query(STOCK, [custodyId, uuid(actor.userId), actor.country, actor.businessId,
    uuid(actor.tenantId), actor.warehouseId, skuId, lineIds]);
  if (!rows.length || (lineIds && rows.length !== lineIds.length)) fail('scope', 404);
  // Refuse partial totals. Targeted requests can still select exact lines.
  if (rows.length > 100) fail('stock_scope_too_large', 409);
  return rows;
}

function lineEvidence(row) {
  const onHand = BigInt(units(row.on_hand));
  const reserved = BigInt(units(row.reserved));
  const picked = BigInt(units(row.picked));
  const available = BigInt(units(row.available));
  if (picked > reserved || reserved > onHand || available > onHand - reserved
      || (available > 0n && (row.bucket !== 'stock' || row.count_frozen !== false))) fail('ledger', 409);
  if (row.track_lot !== (row.lot != null) || row.track_expiry !== (row.expires_on != null)
      || row.track_serial !== (row.serial != null)
      || (row.track_serial && (row.base_uom !== 'EA' || onHand > 1n))) fail('tracking', 409);
  return Object.freeze({
    lineId: row.line_id, lot: row.lot, serial: row.serial, expiresOn: row.expires_on,
    bucket: row.bucket, onHand: row.on_hand, reserved: row.reserved, picked: row.picked,
    available: row.available, countFrozen: row.count_frozen,
  });
}

async function readCanonicalStockEvidence(db, actor, selection) {
  shape(selection, ['custodyId','skuId']);
  const custodyId = uuid(selection.custodyId);
  const skuId = uuid(selection.skuId);
  const rows = await selectStock(db, actor, custodyId, skuId, null);
  const [item] = rows;
  const lines = rows.filter(row => row.line_id != null).map(lineEvidence);
  const stock = lines.filter(line => line.bucket === 'stock' && line.countFrozen === false);
  const total = field => stock.reduce((sum, line) => sum + BigInt(line[field]), 0n).toString();
  return Object.freeze({
    custodyId, skuId, variantId: item.variant_id, sku: item.sku, barcode: item.barcode, baseUom: item.base_uom,
    tracking: Object.freeze({ lot: item.track_lot, serial: item.track_serial, expiry: item.track_expiry }),
    lines: Object.freeze(lines),
    stockTotals: Object.freeze({ onHand: total('onHand'), reserved: total('reserved'),
      picked: total('picked'), available: total('available') }),
    evidenceOnly: true,
  });
}

// Always re-read the selected lines. Even a previously valid inventory
// snapshot may now be held, reserved, counted, shipped or out of scope.
async function assessAssemblyHandoff(db, actor, selection) {
  shape(selection, ['custodyId','inputs','outputUnits']);
  const custodyId = uuid(selection.custodyId);
  const { inputs, outputUnits } = selection;
  if (!Array.isArray(inputs) || !inputs.length || inputs.length>100) fail('inputs');
  if (units(outputUnits) === '0') fail('quantity');
  const requests = new Map();
  for (const input of inputs) {
    shape(input, ['lineId','skuId','units']);
    const lineId = uuid(input.lineId);
    if (requests.has(lineId)) fail('duplicate_input');
    if (units(input.units) === '0') fail('quantity');
    requests.set(lineId, { skuId: uuid(input.skuId), quantity: input.units });
  }
  const rows = await selectStock(db, actor, custodyId, null, [...requests.keys()]);
  const totals = new Map();
  const accepted = rows.map(row => {
    const line = lineEvidence(row);
    const request = requests.get(line.lineId);
    if (!request || request.skuId !== row.sku_id) fail('scope', 404);
    requests.delete(line.lineId);
    if (line.bucket !== 'stock' || line.countFrozen !== false) fail('qa_not_released', 409);
    if (BigInt(request.quantity) > BigInt(line.available)) fail('insufficient_stock', 409);
    totals.set(row.sku_id, (totals.get(row.sku_id) || 0n) + BigInt(request.quantity));
    return Object.freeze({ lineId: line.lineId, skuId: row.sku_id, variantId: row.variant_id,
      units: request.quantity, baseUom: row.base_uom, lot: line.lot, serial: line.serial, expiresOn: line.expiresOn });
  });
  // The original single-SKU screen uses a one-for-one upper bound. There
  // is no approved BOM for converting distinct ingredients to output units.
  const inputUnits = totals.size === 1 ? totals.values().next().value : null;
  if (inputUnits !== null && BigInt(outputUnits) > inputUnits) fail('yield', 409);
  return Object.freeze({
    custodyId, inputUnits: inputUnits?.toString() ?? null, outputUnits,
    inputs: Object.freeze(accepted), qaStatus: 'not_recorded', yieldVerified: false,
    canConsumeInputs: false, publishable: false,
    issues: Object.freeze(['workstation_entitlement_unverified', 'bom_unverified',
      'assembly_ledger_missing', 'qa_release_record_missing', 'catalog_stock_link_missing']),
    evidenceOnly: true,
  });
}

module.exports = { readCanonicalStockEvidence, assessAssemblyHandoff };
