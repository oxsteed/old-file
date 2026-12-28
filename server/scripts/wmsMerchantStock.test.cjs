'use strict';
// Only scripts/test-wms-foundation.sh --merchant creates this disposable database.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID: id } = require('node:crypto');
const { Pool } = require('pg');
const socket = process.env.WMS_TEST_SOCKET;
assert.ok(process.env.NODE_ENV === 'test' && /^\/tmp\/oxsteed-wms\.[a-zA-Z0-9]+$/.test(socket));
const pool = new Pool({ host: socket, port: 5432, user: 'synthetic', database: 'postgres', max: 4 });
const database = require.resolve('../db');
require.cache[database] = { id: database, filename: database, loaded: true, exports: pool };
const setup = require('./wmsClientChecks.cjs');
const { inspect } = require('../services/warehouseIntegrations/merchantStock');
const { publishBusinessProduct } = require('../services/businessProductMarketplaceSync');
const floor = require('../services/warehouseCustodyService');
let actor, staff, input, foreign, reader;
const read = (who = actor, params = input) => inspect(reader, who, params);
const post = command => floor.post(pool, staff, input.custodyId, { requestId: id(), ...command });
const scopeDenied = { status: 404, code: 'wms_scope' };

before(async () => {
  const fixture = await setup({ pool, concurrent: true });
  const { rows: [variant] } = await pool.query('SELECT id, product_id FROM business_product_variants');
  actor = { userId: fixture.owner, country: 'HT', businessId: 2 };
  staff = { userId: fixture.operator, country: 'HT' };
  input = { custodyId: fixture.site, variantId: variant.id, productId: variant.product_id };
  foreign = fixture.foreign;

  // Supplement the minimal WMS fixture with only the upstream columns used by
  // the real publisher and the comparison. Never install this as a migration.
  await pool.query(`
    ALTER TABLE business_products ADD COLUMN marketplace_product_id uuid,
      ADD COLUMN sku text DEFAULT 'SYNTH', ADD COLUMN price_cents bigint DEFAULT 300,
      ADD COLUMN category text, ADD COLUMN description text, ADD COLUMN thumbnail_url text;
    ALTER TABLE business_product_inventory ADD COLUMN reserved_quantity integer DEFAULT 0,
      ALTER COLUMN stock_quantity DROP NOT NULL;
    CREATE TABLE marketplace_products (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), source text, source_business_id integer,
      business_product_id uuid, name text, description text, category text, sku text, price_cents integer,
      product_image_url text, quantity_available integer, reserved_quantity integer NOT NULL DEFAULT 0,
      currency varchar(3) DEFAULT 'USD', is_active boolean, is_available boolean, is_digital boolean DEFAULT false
    );
    CREATE ROLE diagnostic_reader NOLOGIN;
    GRANT SELECT ON wms_portal_scopes, wms_clients, wms_custody_items, wms_policies, wms_line_balances,
      wms_dispatch_candidates, business_products, business_product_variants, business_product_inventory,
      marketplace_products TO diagnostic_reader;`);
  reader = await pool.connect();
  await reader.query('SET ROLE diagnostic_reader');
  await reader.query('SET default_transaction_read_only = on');
});

after(async () => {
  if (reader) reader.release(true);
  await pool.end();
});

test('receiving two pallets neither creates catalog inventory nor publishes a listing', async () => {
  const result = await read();
  assert.deepEqual(result, {
    warehouse: { id: 1, country: 'HT', unit: 'EA', policyVersion: 1, onHand: '4',
      reserved: '0', picked: '0', eligible: '4' },
    catalog: null, listing: null, issues: ['catalog_stock_unknown', 'unpublished'],
  });
  await assert.rejects(reader.query('UPDATE business_product_inventory SET stock_quantity=1'),
    e => ['25006','42501'].includes(e.code));
});

test('merchant, current country, grant, active site, product and variant must all agree', async () => {
  for (const patch of [{ userId: staff.userId }, { country: 'US' }, { businessId: 1 }, { businessId: '2' }]) {
    await assert.rejects(read({ ...actor, ...patch }), scopeDenied);
  }
  for (const patch of [{ custodyId: foreign }, { variantId: id() }, { productId: id() }]) {
    await assert.rejects(read(actor, { ...input, ...patch }), scopeDenied);
  }
  await assert.rejects(read(actor, { ...input, stock: 9 }), { status: 400 });
  const other = (await pool.query('SELECT user_id FROM wms_portal_grants WHERE custody_id=$1 AND user_id<>$2',
    [input.custodyId, actor.userId])).rows[0].user_id;
  await assert.rejects(read({ ...actor, userId: other }), scopeDenied);
  await pool.query('UPDATE businesses SET user_id=$1 WHERE id=2', [other]);
  await assert.rejects(read(), scopeDenied);
  await pool.query('UPDATE businesses SET user_id=$1 WHERE id=2', [actor.userId]);
  await pool.query('UPDATE warehouses SET is_active=false WHERE id=1');
  await assert.rejects(read(), scopeDenied);
  await pool.query('UPDATE warehouses SET is_active=true WHERE id=1');
  await pool.query('DELETE FROM wms_portal_grants WHERE custody_id=$1 AND user_id=$2', [input.custodyId, actor.userId]);
  await assert.rejects(read(), scopeDenied);
  await pool.query('INSERT INTO wms_portal_grants VALUES ($1,$2,true,true)', [input.custodyId, actor.userId]);
});

test('another site for the same customer has independent quantities and no policy', async () => {
  await pool.query(`INSERT INTO wms_skus (custody_id, tenant_id, client_id, warehouse_id, item_id)
    SELECT $1, tenant_id, client_id, 2, item_id FROM wms_skus WHERE custody_id=$2`, [foreign, input.custodyId]);
  const second = await read(actor, { ...input, custodyId: foreign });
  assert.equal(second.warehouse.id, 2);
  assert.equal(second.warehouse.onHand, '0');
  assert.equal(second.warehouse.eligible, null);
  assert.ok(second.issues.includes('no_dispatch_policy'));
  assert.equal((await read()).warehouse.eligible, '4');
});

test('real publication uses catalog stock and is independent of the warehouse', async () => {
  await pool.query('INSERT INTO business_product_inventory VALUES ($1,5,1)', [input.variantId]);
  assert.equal((await read()).listing, null);
  const published = await publishBusinessProduct(input.productId, { businessId: actor.businessId });
  assert.equal(published.created, true);
  const result = await read();
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.catalog, { units: '5', reserved: '1', free: '4' });
  assert.deepEqual(result.listing, { currency: 'USD', stock: { units: '4', reserved: '0', free: '4' } });
  assert.deepEqual(await read(), result);
});

test('single-seller sales require matching payment, allocation and stock evidence', async () => {
  await require('./wmsMerchantOrderChecks.cjs')(pool, actor);
});

test('one warehouse reservation, pick and shipment leave catalog and storefront untouched', async () => {
  const order = 'BATCH1';
  await post({ kind: 'out_import', lines: [{ order, barcode: '0008', units: '1', lot: null, serial: null }] });
  await post({ kind: 'out_wave', wave: 'W1', orders: [order] });
  const held = await read();
  assert.equal(held.warehouse.reserved, '1');
  assert.equal(held.warehouse.eligible, '3');
  assert.deepEqual(held.issues, ['site_catalog_difference']);
  const { task } = await floor.outboundBoard(pool, staff, input.custodyId, { order, after: null });
  await post({ kind: 'out_pick', order, wave: 'W1', taskId: task.id, bin: task.path, lpn: task.lpn,
    barcode: task.barcode, units: task.units, lot: null, serial: null });
  const picked = await read();
  assert.equal(picked.warehouse.picked, '1');
  assert.equal(picked.warehouse.eligible, '3');
  const orderId = (await pool.query('SELECT id FROM wms_out_orders WHERE code=$1', [order])).rows[0].id;
  for (const kind of ['out_pack', 'out_stage', 'out_ship']) {
    await post({ kind, orderId, order, packageCode: 'BOX', ...(kind === 'out_pack' ? {} : { lane: 'Z|A|R|1|OUT' }) });
  }
  const sent = await read();
  assert.deepEqual(sent.warehouse, { ...held.warehouse, reserved: '0', onHand: '3' });
  assert.equal(sent.catalog.free, '4');
  assert.equal(sent.listing.stock.free, '4');
});

test('a newer dispatch policy cannot double count inventory or bypass lot restrictions', async () => {
  await pool.query(`INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick,require_lot)
    VALUES ($1,2,'FIFO',false,false,false),($1,3,'exact_lot',false,false,true)`, [input.custodyId]);
  const result = await read();
  assert.equal(result.warehouse.policyVersion, 3);
  assert.equal(result.warehouse.eligible, '0');
  assert.equal(result.warehouse.onHand, '3');
  assert.ok(result.issues.includes('lot_required'));
});

test('reject a misdirected product mirror, hide its contents and never assume a denomination', async () => {
  await pool.query('UPDATE marketplace_products SET source_business_id=1');
  await assert.rejects(read(), scopeDenied);
  await pool.query('UPDATE marketplace_products SET source_business_id=2, business_product_id=gen_random_uuid()');
  await assert.rejects(read(), scopeDenied);
  await pool.query('UPDATE marketplace_products SET business_product_id=$1', [input.productId]);
  for (const currency of [null, 'HTG']) {
    await pool.query('UPDATE marketplace_products SET currency=$1', [currency]);
    const result = await read();
    assert.equal(result.listing.currency, currency);
    assert.ok(result.issues.includes('checkout_currency_unsupported'));
  }
});

test('catalog ambiguity, storefront holds and invalid counts cannot be treated as matching stock', async () => {
  await pool.query("UPDATE marketplace_products SET currency='USD', reserved_quantity=1");
  assert.ok((await read()).issues.includes('catalog_listing_difference'));
  await pool.query("INSERT INTO business_product_variants(id,product_id,variant_name) VALUES ($1,$2,'Green')",
    [id(), input.productId]);
  const multiple = await read();
  assert.ok(multiple.issues.includes('multiple_variants'));
  assert.ok(!multiple.issues.includes('catalog_listing_difference'));
  await pool.query(`UPDATE business_product_inventory SET stock_quantity=NULL;
    UPDATE marketplace_products SET is_available=false, is_digital=true, reserved_quantity=5`);
  const invalid = await read();
  assert.equal(invalid.catalog, null);
  assert.equal(invalid.listing.stock, null);
  for (const issue of ['catalog_stock_unknown', 'listing_stock_unknown', 'listing_unavailable', 'physical_listing_required']) {
    assert.ok(invalid.issues.includes(issue));
  }
});

test('Station confirmation holds existing switches and caps until its transaction ends', async () => {
  // Exercise only the real configuration reader against disposable settings.
  // No Station session, customer, wallet or posting exists in this cluster.
  const cashback = require('../services/creditCashbackService');
  await pool.query(`
    CREATE TABLE credit_cashback_config (key varchar(80) PRIMARY KEY, value jsonb NOT NULL);
    INSERT INTO credit_cashback_config (key,value)
      VALUES ('enabled','true'), ('station_aml_daily_cap_minor','100');`);
  const a = await pool.connect();
  const b = await pool.connect();
  try {
    await a.query('BEGIN');
    const cfg = await cashback.assertEnabled(a, { lockForConfirmation: true });
    assert.equal(cfg.station_aml_daily_cap_minor, 100);
    for (const key of ['enabled', 'station_aml_daily_cap_minor']) {
      await assert.rejects(b.query('SELECT key FROM credit_cashback_config WHERE key=$1 FOR UPDATE NOWAIT', [key]),
        { code: '55P03' });
    }
    await a.query('COMMIT');
    await b.query("UPDATE credit_cashback_config SET value = 'false' WHERE key = 'enabled'");
    await assert.rejects(cashback.assertEnabled(a, { lockForConfirmation: true }),
      { code: 'bonus_disabled', status: 503 });
    await b.query("DELETE FROM credit_cashback_config WHERE key = 'enabled'");
    await assert.rejects(cashback.assertEnabled(a), { code: 'bonus_config_unavailable', status: 503 });
  } finally {
    a.release(true);
    b.release(true);
  }
});
