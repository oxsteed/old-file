'use strict';

// Retail decrement/catalog checkpoint (2026-12-20): a paid order for
// a business catalog mirror must decrement business_product_inventory
// (the source of truth), a full refund must return units to the exact
// variants, the mirror sync must not subtract catalog-applied sales a
// second time, and pre-change committed sales must stay subtracted
// without inventing catalog stock on refund.

jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');

const pool = require('../db');
const {
  reserveStockForOrder,
  commitStockForOrder,
  restockStockForOrder,
} = require('../services/marketplaceStock');
const { syncStock } = require('../services/businessProductMarketplaceSync');
const { withTransaction } = require('../utils/transaction');

test('retail catalog stock DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('retail catalog stock decrement against the real database', () => {
  const tag = crypto.randomBytes(6).toString('hex');
  let seq = 0;

  async function makeCatalogProduct(variantStocks) {
    seq += 1;
    const ownerId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role,
         email_verified, is_active, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Retail', 'customer',
         true, true, $3)`,
      [ownerId, `retail-${tag}-${seq}@example.test`, crypto.randomBytes(6).toString('hex')]
    );
    const { rows: biz } = await pool.query(
      'INSERT INTO businesses(user_id, business_name) VALUES ($1, $2) RETURNING id',
      [ownerId, `Retail catalog ${tag}-${seq}`]
    );
    const { rows: bp } = await pool.query(
      `INSERT INTO business_products(business_id, name, sku, price_cents, is_active)
       VALUES ($1, 'Catalog product', $2, 1000, true) RETURNING id`,
      [biz[0].id, `sku-${tag}-${seq}`]
    );
    const variantIds = [];
    for (let i = 0; i < variantStocks.length; i += 1) {
      const { rows: variant } = await pool.query(
        `INSERT INTO business_product_variants(product_id, variant_name, sku)
         VALUES ($1, $2, $3) RETURNING id`,
        [bp[0].id, `Variant ${i}`, `vsku-${tag}-${seq}-${i}`]
      );
      await pool.query(
        `INSERT INTO business_product_inventory(variant_id, stock_quantity, reserved_quantity)
         VALUES ($1, $2, 0)`,
        [variant[0].id, variantStocks[i]]
      );
      variantIds.push(variant[0].id);
    }
    const total = variantStocks.reduce((a, b) => a + b, 0);
    const mirrorId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO marketplace_products(id, source, business_product_id, name, price_cents,
         product_image_url, is_active, is_available, quantity_available, reserved_quantity)
       VALUES ($1, 'business', $2, 'Catalog product', 1000,
         'https://example.test/p.png', true, true, $3, 0)`,
      [mirrorId, bp[0].id, total]
    );
    const { rows: order } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, total_cents, subtotal_cents, status, fulfillment_method)
       VALUES ($1, 1000, 1000, 'pending', 'pickup') RETURNING id`,
      [ownerId]
    );
    return {
      ownerId, businessId: biz[0].id, businessProductId: bp[0].id,
      variantIds, mirrorId, orderId: order[0].id,
    };
  }

  async function catalogStocks(variantIds) {
    const { rows } = await pool.query(
      'SELECT variant_id, stock_quantity FROM business_product_inventory WHERE variant_id = ANY($1)',
      [variantIds]
    );
    const byId = new Map(rows.map(r => [r.variant_id, r.stock_quantity]));
    return variantIds.map(id => byId.get(id));
  }

  async function mirror(mirrorId) {
    const { rows } = await pool.query(
      'SELECT quantity_available, reserved_quantity, quantity_sold FROM marketplace_products WHERE id = $1',
      [mirrorId]
    );
    return rows[0];
  }

  test('paid order decrements catalog largest-variant-first, marks reservation, sync does not double-subtract, replay is a no-op', async () => {
    const f = await makeCatalogProduct([2, 5]);
    await withTransaction(pool, (client) => reserveStockForOrder(client, f.orderId, [
      { product_id: f.mirrorId, quantity: 4 },
    ]));
    await withTransaction(pool, (client) => commitStockForOrder(client, f.orderId));
    // 4 taken from the 5-stock variant first.
    expect(await catalogStocks(f.variantIds)).toEqual([2, 1]);
    expect(await mirror(f.mirrorId)).toMatchObject({
      quantity_available: 3, reserved_quantity: 0, quantity_sold: 4,
    });
    const { rows: reservation } = await pool.query(
      `SELECT status, catalog_stock_applied_at FROM marketplace_stock_reservations
        WHERE order_id = $1 AND product_id = $2`,
      [f.orderId, f.mirrorId]
    );
    expect(reservation[0].status).toBe('committed');
    expect(reservation[0].catalog_stock_applied_at).not.toBeNull();
    const { rows: history } = await pool.query(
      `SELECT change_type, quantity_change FROM business_product_stock_history
        WHERE reference_type = 'marketplace_order' AND reference_id = $1`,
      [String(f.orderId)]
    );
    expect(history).toEqual([{ change_type: 'sale', quantity_change: -4 }]);

    await syncStock(f.businessProductId);
    expect((await mirror(f.mirrorId)).quantity_available).toBe(3);

    await withTransaction(pool, (client) => commitStockForOrder(client, f.orderId));
    expect(await catalogStocks(f.variantIds)).toEqual([2, 1]);
    expect((await mirror(f.mirrorId)).quantity_available).toBe(3);
  });

  test('full refund returns units to the exact variants once', async () => {
    const f = await makeCatalogProduct([2, 5]);
    await withTransaction(pool, (client) => reserveStockForOrder(client, f.orderId, [
      { product_id: f.mirrorId, quantity: 6 },
    ]));
    await withTransaction(pool, (client) => commitStockForOrder(client, f.orderId));
    expect(await catalogStocks(f.variantIds)).toEqual([1, 0]);

    await withTransaction(pool, (client) => restockStockForOrder(client, f.orderId));
    expect(await catalogStocks(f.variantIds)).toEqual([2, 5]);
    expect(await mirror(f.mirrorId)).toMatchObject({
      quantity_available: 7, quantity_sold: 0,
    });
    const { rows: returns } = await pool.query(
      `SELECT quantity_change FROM business_product_stock_history
        WHERE reference_type = 'marketplace_order' AND reference_id = $1
          AND change_type = 'return' ORDER BY quantity_change`,
      [String(f.orderId)]
    );
    expect(returns.map(r => r.quantity_change)).toEqual([1, 5]);

    await withTransaction(pool, (client) => restockStockForOrder(client, f.orderId));
    expect(await catalogStocks(f.variantIds)).toEqual([2, 5]);
    await syncStock(f.businessProductId);
    expect((await mirror(f.mirrorId)).quantity_available).toBe(7);
  });

  test('pre-change committed sale stays subtracted in sync and refund invents no catalog stock', async () => {
    const f = await makeCatalogProduct([5]);
    // Simulate a sale committed before catalog decrement existed:
    // mirror decremented, catalog untouched, no applied mark.
    await pool.query(
      `INSERT INTO marketplace_stock_reservations(order_id, product_id, quantity, status)
       VALUES ($1, $2, 2, 'committed')`,
      [f.orderId, f.mirrorId]
    );
    await pool.query(
      `UPDATE marketplace_products
          SET quantity_available = 3, quantity_sold = 2 WHERE id = $1`,
      [f.mirrorId]
    );
    await syncStock(f.businessProductId);
    expect((await mirror(f.mirrorId)).quantity_available).toBe(3);

    await withTransaction(pool, (client) => restockStockForOrder(client, f.orderId));
    expect(await catalogStocks(f.variantIds)).toEqual([5]);
    expect((await mirror(f.mirrorId)).quantity_available).toBe(5);
  });

  test('legacy paid order without reservations decrements catalog once, anchored against replay', async () => {
    const f = await makeCatalogProduct([4]);
    await pool.query(
      `INSERT INTO marketplace_order_items(order_id, product_id, quantity, unit_price_cents, total_price_cents)
       VALUES ($1, $2, 3, 1000, 3000)`,
      [f.orderId, f.mirrorId]
    );
    const first = await withTransaction(pool, (client) => commitStockForOrder(client, f.orderId));
    expect(first).toMatchObject({ committed: 1, legacy: true });
    expect(await catalogStocks(f.variantIds)).toEqual([1]);
    expect((await mirror(f.mirrorId)).quantity_available).toBe(1);

    const replay = await withTransaction(pool, (client) => commitStockForOrder(client, f.orderId));
    expect(replay.committed).toBe(0);
    expect(await catalogStocks(f.variantIds)).toEqual([1]);
    expect((await mirror(f.mirrorId)).quantity_available).toBe(1);
  });

  test('catalog shortfall floors at zero, still marks applied, sync does not reopen sold units', async () => {
    const f = await makeCatalogProduct([1]);
    // Mirror claims 5 (stale publish), catalog really has 1.
    await pool.query(
      'UPDATE marketplace_products SET quantity_available = 5 WHERE id = $1',
      [f.mirrorId]
    );
    await withTransaction(pool, (client) => reserveStockForOrder(client, f.orderId, [
      { product_id: f.mirrorId, quantity: 3 },
    ]));
    await withTransaction(pool, (client) => commitStockForOrder(client, f.orderId));
    expect(await catalogStocks(f.variantIds)).toEqual([0]);
    const { rows: reservation } = await pool.query(
      `SELECT catalog_stock_applied_at FROM marketplace_stock_reservations
        WHERE order_id = $1 AND product_id = $2`,
      [f.orderId, f.mirrorId]
    );
    expect(reservation[0].catalog_stock_applied_at).not.toBeNull();
    await syncStock(f.businessProductId);
    expect((await mirror(f.mirrorId)).quantity_available).toBe(0);
  });
});
