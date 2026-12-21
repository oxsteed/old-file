'use strict';

/**
 * server/services/businessProductMarketplaceSync.js
 *
 * Phase 3 plumbing — bridges business-owned products into the existing
 * marketplace pipeline so they can be added to shopping_carts and bought
 * via Stripe checkout without duplicating the cart/order code paths.
 *
 * Strategy: each `business_products` row gets a mirror row in
 * `marketplace_products` with `source = 'business'` and `source_business_id`
 * set. The mirror row is created/updated by `publishBusinessProduct()` and
 * pulled out of the marketplace by `unpublishBusinessProduct()`.
 *
 * Stock is tracked on the source-of-truth (`business_product_inventory`)
 * but mirrored as a `quantity_available` integer on the marketplace row
 * so the existing `cartCheckoutController` validation works unchanged.
 *
 * Reservation/commit/restock live in marketplaceStock.js, which also
 * decrements business_product_inventory on a paid order and returns
 * units on a full refund. This module only publishes/unpublishes the
 * mirror and refreshes its quantity from catalog stock.
 */

const pool = require('../db');
const logger = require('../utils/logger');

async function _totalStockForProduct(productUuid) {
  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(i.stock_quantity - i.reserved_quantity), 0)::int AS available
       FROM business_product_inventory i
       JOIN business_product_variants v ON v.id = i.variant_id
      WHERE v.product_id = $1`,
    [productUuid]
  );
  return rows[0] ? Number(rows[0].available) : 0;
}

/**
 * Create or update a marketplace_products mirror row for a business_products row.
 * Returns { marketplaceProductId, created }.
 */
function assertProductBusiness(bp, businessId) {
  if (!bp) throw new Error('business_product not found');
  if (businessId != null && Number(bp.business_id) !== Number(businessId)) {
    throw new Error('business_product not found');
  }
}

async function publishBusinessProduct(businessProductId, options = {}) {
  if (!businessProductId) throw new Error('businessProductId required');
  const { businessId = null } = options;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: bpRows } = await client.query(
      `SELECT bp.id, bp.business_id, bp.name, bp.description, bp.category,
              bp.sku, bp.price_cents, bp.thumbnail_url, bp.is_active,
              bp.marketplace_product_id, bp.deleted_at,
              b.business_name
         FROM business_products bp
         JOIN businesses b ON b.id = bp.business_id
        WHERE bp.id = $1
        FOR UPDATE`,
      [businessProductId]
    );
    const bp = bpRows[0];
    if (!bp) { await client.query('ROLLBACK'); throw new Error('business_product not found'); }
    try {
      assertProductBusiness(bp, businessId);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
    if (bp.deleted_at)  { await client.query('ROLLBACK'); throw new Error('business_product is deleted'); }
    if (!bp.is_active)  { await client.query('ROLLBACK'); throw new Error('business_product is inactive'); }

    const stock = await _totalStockForProduct(businessProductId);

    let marketplaceProductId = bp.marketplace_product_id;
    let created = false;

    if (marketplaceProductId) {
      // Update existing mirror
      // Review fix (MED 3, D-2213): the mirror sync must not
      // reopen units the marketplace already holds or sold.
      // quantity_available is gross on-hand (free = available -
      // reserved), so the synced value is the business stock minus
      // net committed marketplace sales, floored at the reserved
      // hold so held units stay held.
      await client.query(
        `UPDATE marketplace_products mp
            SET name              = $2,
                description       = $3,
                category          = $4,
                sku               = $5,
                price_cents       = $6,
                product_image_url = $7,
                quantity_available= GREATEST(
                  COALESCE(mp.reserved_quantity, 0),
                  $8 - COALESCE((
                    SELECT SUM(r.quantity) FROM marketplace_stock_reservations r
                     WHERE r.product_id = mp.id AND r.status = 'committed'
                       AND r.catalog_stock_applied_at IS NULL
                  ), 0)
                ),
                is_active         = TRUE,
                is_available      = (GREATEST(
                  COALESCE(mp.reserved_quantity, 0),
                  $8 - COALESCE((
                    SELECT SUM(r.quantity) FROM marketplace_stock_reservations r
                     WHERE r.product_id = mp.id AND r.status = 'committed'
                       AND r.catalog_stock_applied_at IS NULL
                  ), 0)
                ) > COALESCE(mp.reserved_quantity, 0)),
                source            = 'business',
                source_business_id= $9,
                business_product_id = $1,
                updated_at        = NOW()
          WHERE id = (
            SELECT marketplace_product_id FROM business_products WHERE id = $1
          )`,
        [
          businessProductId,
          bp.name,
          bp.description,
          bp.category,
          bp.sku,
          bp.price_cents,
          bp.thumbnail_url,
          stock,
          bp.business_id,
        ]
      );
    } else {
      // Insert mirror
      const { rows: mp } = await client.query(
        `INSERT INTO marketplace_products
           (source, source_business_id, business_product_id, name, description,
            category, sku, price_cents, product_image_url,
            quantity_available, reserved_quantity, is_active, is_available)
         VALUES ('business', $1, $2, $3, $4, $5, $6, $7, $8, $9, 0, TRUE, $10)
         RETURNING id`,
        [
          bp.business_id,
          businessProductId,
          bp.name,
          bp.description,
          bp.category,
          bp.sku,
          bp.price_cents,
          bp.thumbnail_url,
          stock,
          stock > 0,
        ]
      );
      marketplaceProductId = mp[0].id;
      created = true;
      await client.query(
        `UPDATE business_products SET marketplace_product_id = $1 WHERE id = $2`,
        [marketplaceProductId, businessProductId]
      );
    }

    await client.query('COMMIT');
    return { marketplaceProductId, created };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Soft-disable the mirror so customers can't add it to new carts. */
async function unpublishBusinessProduct(businessProductId, { businessId = null } = {}) {
  if (businessId != null) {
    const { rows } = await pool.query(
      'SELECT id FROM business_products WHERE id = $1 AND business_id = $2',
      [businessProductId, businessId],
    );
    if (!rows.length) throw new Error('business_product not found');
  }
  await pool.query(
    `UPDATE marketplace_products
        SET is_active = FALSE, is_available = FALSE, updated_at = NOW()
      WHERE business_product_id = $1`,
    [businessProductId],
  );
}

/**
 * Refresh quantity_available on the mirror row from current inventory.
 * Call after stock changes (purchase, restock, manual adjustment).
 */
async function syncStock(businessProductId, { businessId = null } = {}) {
  try {
    if (businessId != null) {
      const { rows } = await pool.query(
        'SELECT id FROM business_products WHERE id = $1 AND business_id = $2',
        [businessProductId, businessId],
      );
      if (!rows.length) throw new Error('business_product not found');
    }
    const stock = await _totalStockForProduct(businessProductId);
    // Review fix (MED 3, D-2213): same guard as publish. Syncing
    // raw business stock over the mirror reopened units held by
    // marketplace reservations and units already sold through the
    // marketplace (commit decrements the mirror, not business
    // inventory). Net committed sales stay subtracted and the
    // reserved hold is the floor.
    const { rows } = await pool.query(
      `UPDATE marketplace_products mp
          SET quantity_available = GREATEST(
                COALESCE(mp.reserved_quantity, 0),
                $1 - COALESCE((
                  SELECT SUM(r.quantity) FROM marketplace_stock_reservations r
                   WHERE r.product_id = mp.id AND r.status = 'committed'
                       AND r.catalog_stock_applied_at IS NULL
                ), 0)
              ),
              is_available = (GREATEST(
                COALESCE(mp.reserved_quantity, 0),
                $1 - COALESCE((
                  SELECT SUM(r.quantity) FROM marketplace_stock_reservations r
                   WHERE r.product_id = mp.id AND r.status = 'committed'
                       AND r.catalog_stock_applied_at IS NULL
                ), 0)
              ) > COALESCE(mp.reserved_quantity, 0)),
              updated_at = NOW()
        WHERE mp.business_product_id = $2
        RETURNING mp.quantity_available`,
      [stock, businessProductId]
    );
    return rows[0] ? Number(rows[0].quantity_available) : stock;
  } catch (err) {
    if (/not found/i.test(err.message)) throw err;
    logger.warn('syncStock failed', { businessProductId, err: err.message });
    return null;
  }
}

module.exports = {
  publishBusinessProduct,
  unpublishBusinessProduct,
  syncStock,
};
