'use strict';

// Staged diagnostic only. A single statement keeps all three reads on the same
// snapshot. No stock authority, reservation or fulfillment decision is implied.
const { uuid, shape, fail } = require('../warehouseCustodyInput');
const { assertUsdCheckoutCurrency } = require('../marketplaceCheckoutCurrency');

const STOCK = `
  SELECT s.warehouse_id, s.country, i.base_uom, i.track_serial, policy.version, policy.strategy,
    physical.on_hand, physical.reserved, physical.picked,
    CASE WHEN policy.version IS NOT NULL THEN dispatch.units END AS eligible,
    inv.stock_quantity::text AS catalog_units, inv.reserved_quantity::text AS catalog_reserved,
    EXISTS (SELECT 1 FROM business_product_variants sibling
            WHERE sibling.product_id = p.id AND sibling.id <> v.id) AS siblings,
    mp.id IS NOT NULL AS published, mp.currency, mp.is_active, mp.is_available, mp.is_digital,
    mp.quantity_available::text AS listing_units, mp.reserved_quantity::text AS listing_reserved
  FROM wms_portal_scopes s
  JOIN wms_clients c ON c.id = s.client_id AND c.tenant_id = s.tenant_id AND c.business_id = $4
  JOIN business_products p ON p.business_id = c.business_id AND p.id = $5
    AND p.is_active AND p.deleted_at IS NULL
  JOIN business_product_variants v ON v.product_id = p.id AND v.id = $6
  JOIN wms_custody_items i ON i.custody_id = s.id AND i.variant_id = v.id
  LEFT JOIN business_product_inventory inv ON inv.variant_id = v.id
  LEFT JOIN marketplace_products mp ON mp.id = p.marketplace_product_id
    AND mp.business_product_id = p.id AND mp.source_business_id = p.business_id AND mp.source = 'business'
  LEFT JOIN LATERAL (
    SELECT version, strategy FROM wms_policies WHERE custody_id = s.id ORDER BY version DESC LIMIT 1
  ) policy ON true
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(b.on_hand), 0)::text AS on_hand, coalesce(sum(b.reserved), 0)::text AS reserved,
      coalesce(sum(b.picked), 0)::text AS picked
    FROM wms_line_balances b WHERE b.custody_id = s.id AND b.sku_id = i.id
  ) physical
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(d.available), 0)::text AS units
    FROM wms_dispatch_candidates d WHERE d.custody_id = s.id AND d.sku_id = i.id
      AND d.dispatch_policy = policy.version
  ) dispatch
  WHERE s.id = $1 AND s.owner_id = $2 AND s.country = $3
    AND (p.marketplace_product_id IS NULL OR mp.id IS NOT NULL)`;

function quantity(value) {
  return typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value);
}

function balance(units, reserved, issues, source) {
  if (!quantity(units) || !quantity(reserved) || BigInt(reserved) > BigInt(units)) {
    issues.push(source + '_stock_unknown');
    return null;
  }
  return { units, reserved, free: String(BigInt(units) - BigInt(reserved)) };
}

async function inspect(pool, actor, input) {
  shape(input, ['custodyId', 'productId', 'variantId']);
  if (!Number.isSafeInteger(actor.businessId) || actor.businessId <= 0 || actor.businessId > 2147483647
      || typeof actor.country !== 'string' || !/^[A-Z]{2}$/.test(actor.country)) fail('scope', 404);
  const { rows } = await pool.query(STOCK, [
    uuid(input.custodyId), uuid(actor.userId), actor.country, actor.businessId,
    uuid(input.productId), uuid(input.variantId),
  ]);
  if (rows.length !== 1) fail('scope', 404);
  const r = rows[0];
  const issues = [];
  const physical = balance(r.on_hand, r.reserved, issues, 'warehouse');
  if (!physical || !quantity(r.picked) || BigInt(r.picked) > BigInt(r.reserved)
      || (r.version != null && (!quantity(r.eligible) || BigInt(r.eligible) > BigInt(physical.free)))) {
    fail('inconsistent_stock', 409);
  }
  if (r.version == null) issues.push('no_dispatch_policy');
  if (r.strategy === 'exact_lot') issues.push('lot_required');
  if (r.track_serial) issues.push('serial_required');
  if (r.base_uom !== 'EA') issues.push('unit_conversion_required');
  if (r.siblings) issues.push('multiple_variants');
  const catalog = balance(r.catalog_units, r.catalog_reserved, issues, 'catalog');
  let listing = null;
  if (r.published) {
    if (r.is_active !== true || r.is_available !== true) issues.push('listing_unavailable');
    if (r.is_digital !== false) issues.push('physical_listing_required');
    try {
      assertUsdCheckoutCurrency(r.currency);
    } catch (err) {
      if (err.code !== 'checkout_currency_unsupported') throw err;
      issues.push(err.code);
    }
    const stock = balance(r.listing_units, r.listing_reserved, issues, 'listing');
    listing = { currency: r.currency, stock };
  } else {
    issues.push('unpublished');
  }

  // These numbers have different scopes. Report differences, never sum them.
  if (r.base_uom === 'EA' && catalog && r.eligible != null && catalog.free !== r.eligible) {
    issues.push('site_catalog_difference');
  }
  if (!r.siblings && catalog && listing?.stock && catalog.free !== listing.stock.free) {
    issues.push('catalog_listing_difference');
  }
  return {
    warehouse: { id: r.warehouse_id, country: r.country, unit: r.base_uom, policyVersion: r.version,
      onHand: r.on_hand, reserved: r.reserved, picked: r.picked, eligible: r.eligible },
    catalog, listing, issues,
  };
}

module.exports = { inspect };
