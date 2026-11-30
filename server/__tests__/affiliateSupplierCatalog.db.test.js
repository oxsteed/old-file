'use strict';

// Group 15 Slice 7a checkpoint 1 (D-872, D-873): supplier item profile
// and catalog list (791) — real-database execution tests.
//
// Checkpoint 2 (D-874): stock update (792) — a supplier-recorded
// on-hand count on the program row, never a marketplace mutation;
// the kit inventory view and kit estimate reflect it on read.
//
// Checkpoint 3 (D-875): lead time settings (793) — per program-item
// lead time in days, 0-90, null renders as unset; surfaced on the
// profile, the kit detail, and the public kit preview.
//
// Checkpoint 4 (D-876): availability pause (794) — item pause and
// kit pause as stored statuses with reason and actor; paused lines
// leave the kit estimate and the public preview, never the
// marketplace product row.
//
// Checkpoint 5 (D-877): catalog quality checklist (795) — read-only,
// derived live on read over the program's active-kit lines.
//
// Verify-first: the program's "catalog" is its kits plus the live
// marketplace products the kit lines point at. There is no separate
// supplier-catalog table: per-program facts live in
// affiliate_program_catalog_items, keyed by (program, product).
// marketplace_products.quantity_available is platform/business-sync
// owned live stock (migration 132; checkout refuses orders past it),
// so no supplier write here ever touches it.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. The controller is invoked directly (no HTTP, no rate
// limiter), the same pattern as affiliateSupplierKits.db. Synthetic
// users are tagged and never deleted (shared-DB user deletion is
// broken by the migration 514 no-delete RULE).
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
  listSupplierCatalogItems,
  getSupplierCatalogItemProfile,
  setSupplierCatalogItemStock,
  setSupplierCatalogItemLeadTime,
  pauseSupplierCatalogItem,
  resumeSupplierCatalogItem,
  pauseSupplierKit,
  resumeSupplierKit,
  getSupplierCatalogQuality,
} = require('../controllers/affiliatePayoutsController');
const {
  createSupplierKit,
  addSupplierKitItem,
  recordSupplierKitSubstitution,
  getSupplierKitDetail,
  getSupplierKitInventory,
  previewSupplierKitPublic,
} = require('../controllers/affiliatePayoutsController');

test('affiliate supplier catalog DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('supplier catalog maintenance against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let owner;
  let stranger;
  let program;
  let otherProgram;
  let availableProductId;
  let secondAvailableProductId;
  let unavailableProductId;
  let unpricedProductId;
  let zeroMarketplaceStockProductId;
  const extraProgramIds = [];
  const extraProductIds = [];

  function makeRes() {
    const res = {
      statusCode: 200,
      body: null,
      headers: {},
      setHeader(name, value) { this.headers[name.toLowerCase()] = value; return this; },
      send(payload) { this.body = payload; return this; },
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
    return res;
  }

  function call(fn, req) {
    const res = makeRes();
    return fn(req, res).then(() => res);
  }

  async function makeUser(role = 'helper') {
    const id = crypto.randomUUID();
    const label = `affcat-${tag}-${id.slice(0, 8)}`;
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active,
         w9_completed, didit_status, didit_verified_at, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Catalog', $3, true, true,
         false, 'pending', NULL, $4)
       RETURNING id`,
      [id, `${label}@example.test`, role, crypto.randomBytes(6).toString('hex')]
    );
    return u;
  }

  async function makeProgram(userId, programType) {
    const { rows: [p] } = await pool.query(
      `INSERT INTO affiliate_programs(helper_id, program_type, affiliate_id, commission_rate, status)
       VALUES ($1, $2, $3, 2.5, 'active') RETURNING *`,
      [userId, programType, `affcat-${tag}-${programType}`]
    );
    return p;
  }

  async function makeProduct({ name, priceCents = 1000, isActive = true, isAvailable = true, quantityAvailable = 999999 }) {
    const id = crypto.randomUUID();
    const { rows: [p] } = await pool.query(
      `INSERT INTO marketplace_products(id, source, name, price_cents, is_active, is_available, quantity_available)
       VALUES ($1, 'internal', $2, $3, $4, $5, $6) RETURNING id`,
      [id, name, priceCents, isActive, isAvailable, quantityAvailable]
    );
    return p;
  }

  async function makeKit(name) {
    const res = await call(createSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      body: { name: name || `Catalog kit ${crypto.randomBytes(3).toString('hex')}` },
    });
    expect(res.statusCode).toBe(201);
    return res.body.data;
  }

  async function addItemToKit(kitId, productId, quantity = 1) {
    const res = await call(addSupplierKitItem, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kitId) },
      body: { productId, quantity },
    });
    expect(res.statusCode).toBe(201);
    return res.body.data;
  }

  async function getProfile(productId, userId = owner.id, progId = program.id) {
    return call(getSupplierCatalogItemProfile, {
      user: { id: userId },
      params: { programId: String(progId), productId: String(productId) },
    });
  }

  async function setStock(productId, stockQuantity, userId = owner.id, progId = program.id) {
    return call(setSupplierCatalogItemStock, {
      user: { id: userId },
      params: { programId: String(progId), productId: String(productId) },
      body: { stockQuantity },
    });
  }

  async function setLeadTime(productId, leadTimeDays, userId = owner.id, progId = program.id) {
    return call(setSupplierCatalogItemLeadTime, {
      user: { id: userId },
      params: { programId: String(progId), productId: String(productId) },
      body: { leadTimeDays },
    });
  }

  async function pauseItem(productId, reason, userId = owner.id, progId = program.id) {
    return call(pauseSupplierCatalogItem, {
      user: { id: userId },
      params: { programId: String(progId), productId: String(productId) },
      body: { reason },
    });
  }

  async function resumeItem(productId, userId = owner.id, progId = program.id) {
    return call(resumeSupplierCatalogItem, {
      user: { id: userId },
      params: { programId: String(progId), productId: String(productId) },
      body: {},
    });
  }

  async function pauseKit(kitId, reason) {
    return call(pauseSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kitId) },
      body: { reason },
    });
  }

  async function resumeKit(kitId) {
    return call(resumeSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kitId) },
      body: {},
    });
  }

  async function getQuality(progId) {
    return call(getSupplierCatalogQuality, {
      user: { id: owner.id },
      params: { programId: String(progId) },
    });
  }

  async function makeQualityKit(progId, name) {
    const res = await call(createSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(progId) },
      body: { name },
    });
    expect(res.statusCode).toBe(201);
    return res.body.data;
  }

  async function addQualityItem(progId, kitId, productId, quantity = 1) {
    const res = await call(addSupplierKitItem, {
      user: { id: owner.id },
      params: { programId: String(progId), kitId: String(kitId) },
      body: { productId, quantity },
    });
    expect(res.statusCode).toBe(201);
    return res.body.data;
  }

  async function getKitInventory(kitId) {
    return call(getSupplierKitInventory, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kitId) },
    });
  }

  async function getKit(kitId) {
    return call(getSupplierKitDetail, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kitId) },
    });
  }

  beforeAll(async () => {
    owner = await makeUser('helper');
    stranger = await makeUser('helper');
    program = await makeProgram(owner.id, 'custom');
    otherProgram = await makeProgram(owner.id, 'home_depot');
    availableProductId = (await makeProduct({ name: 'Catalog drywall sheet' })).id;
    secondAvailableProductId = (await makeProduct({ name: 'Catalog drywall screws', priceCents: 450 })).id;
    unavailableProductId = (await makeProduct({ name: 'Catalog joint compound', isAvailable: false })).id;
    unpricedProductId = (await makeProduct({ name: 'Catalog corner bead', priceCents: null })).id;
    zeroMarketplaceStockProductId = (await makeProduct({ name: 'Catalog taping knife', quantityAvailable: 0 })).id;
  });

  afterAll(async () => {
    // Owned rows are cleaned; synthetic users stay (migration 514 RULE).
    const allProgramIds = [program.id, otherProgram.id, ...extraProgramIds];
    const progPlaceholders = allProgramIds.map((_, i) => `$${i + 1}`).join(', ');
    await pool.query(
      `DELETE FROM affiliate_program_catalog_item_events WHERE affiliate_program_id IN (${progPlaceholders})`,
      allProgramIds
    );
    await pool.query(
      `DELETE FROM affiliate_program_catalog_items WHERE affiliate_program_id IN (${progPlaceholders})`,
      allProgramIds
    );
    await pool.query(
      `DELETE FROM affiliate_supplier_kits WHERE created_by IN ($1, $2)`,
      [owner.id, stranger.id]
    );
    const allProductIds = [availableProductId, secondAvailableProductId, unavailableProductId, unpricedProductId, zeroMarketplaceStockProductId, ...extraProductIds];
    const prodPlaceholders = allProductIds.map((_, i) => `$${i + 1}`).join(', ');
    await pool.query(
      `DELETE FROM marketplace_products WHERE id IN (${prodPlaceholders})`,
      allProductIds
    );
    await pool.end();
  });

  // ── 791 (D-872, D-873): item profile ──────────────────────────────
  test('profile of an untouched product carries live facts and null program facts', async () => {
    const res = await getProfile(availableProductId);
    expect(res.statusCode).toBe(200);
    const p = res.body.data;
    expect(p.name).toBe('Catalog drywall sheet');
    expect(p.unitPriceCents).toBe(1000);
    expect(p.currency).toBe('USD');
    expect(p.liveAvailable).toBe(true);
    expect(p.liveAvailableReason).toBe(null);
    expect(p.marketplaceQuantityAvailable).toBe(999999);
    expect(p.program).toEqual({
      stockQuantity: null,
      leadTimeDays: null,
      paused: false,
      pauseReason: null,
      pausedAt: null,
      pausedBy: null,
      updatedAt: null,
      updatedBy: null,
    });
    expect(p.effectiveAvailable).toBe(true);
    expect(p.kitsUsing).toEqual([]);
    expect(p.events).toEqual([]);
  });

  test('profile reports live unavailability and unpriced states honestly', async () => {
    const unavail = await getProfile(unavailableProductId);
    expect(unavail.statusCode).toBe(200);
    expect(unavail.body.data.liveAvailable).toBe(false);
    expect(unavail.body.data.liveAvailableReason).toBe('unavailable');
    expect(unavail.body.data.effectiveAvailable).toBe(false);

    const unpriced = await getProfile(unpricedProductId);
    expect(unpriced.body.data.liveAvailable).toBe(false);
    expect(unpriced.body.data.liveAvailableReason).toBe('unpriced');
    expect(unpriced.body.data.effectiveAvailable).toBe(false);
  });

  test('profile 404s an unknown product and a stranger program', async () => {
    const unknown = await getProfile(crypto.randomUUID());
    expect(unknown.statusCode).toBe(404);

    const strangerProfile = await getProfile(availableProductId, stranger.id, program.id);
    expect(strangerProfile.statusCode).toBe(404);

    const strangerList = await call(listSupplierCatalogItems, {
      user: { id: stranger.id },
      params: { programId: String(program.id) },
      query: {},
    });
    expect(strangerList.statusCode).toBe(404);
  });

  test('profile lists the kits using the product, with the active substitution', async () => {
    const kit = await makeKit();
    const withItem = await addItemToKit(kit.id, availableProductId, 3);
    const sub = await call(recordSupplierKitSubstitution, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id), itemId: String(withItem.items[0].id) },
      body: { substituteProductId: secondAvailableProductId, reason: 'Original out of rotation' },
    });
    expect(sub.statusCode).toBe(201);

    const res = await getProfile(availableProductId);
    expect(res.statusCode).toBe(200);
    expect(res.body.data.kitsUsing).toHaveLength(1);
    expect(res.body.data.kitsUsing[0]).toMatchObject({
      kitId: Number(kit.id),
      kitName: kit.name,
      kitStatus: 'active',
      quantity: 3,
    });
    expect(res.body.data.kitsUsing[0].substitution).toMatchObject({
      substituteProductId: secondAvailableProductId,
      name: 'Catalog drywall screws',
      available: true,
    });
  });

  // ── 791 (D-873): catalog list ─────────────────────────────────────
  test('list is empty for a fresh program and paginates kit products', async () => {
    const fresh = await call(listSupplierCatalogItems, {
      user: { id: owner.id },
      params: { programId: String(otherProgram.id) },
      query: {},
    });
    expect(fresh.statusCode).toBe(200);
    expect(fresh.body.data).toEqual({ items: [], total: 0, limit: 50, offset: 0 });

    const page = await call(listSupplierCatalogItems, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: { limit: '1', offset: '0' },
    });
    expect(page.statusCode).toBe(200);
    expect(page.body.data.total).toBe(1);
    expect(page.body.data.items).toHaveLength(1);
    expect(page.body.data.items[0].productId).toBe(availableProductId);
    expect(page.body.data.items[0].kitCount).toBe(1);
    expect(page.body.data.items[0].effectiveAvailable).toBe(true);
  });

  test('list includes a product with a stored program fact but in no kit', async () => {
    await pool.query(
      `INSERT INTO affiliate_program_catalog_items
           (affiliate_program_id, product_id, stock_quantity, updated_by)
       VALUES ($1, $2, 12, $3)`,
      [program.id, secondAvailableProductId, owner.id]
    );
    const res = await call(listSupplierCatalogItems, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.total).toBe(2);
    const stored = res.body.data.items.find((i) => i.productId === secondAvailableProductId);
    expect(stored).toBeDefined();
    expect(stored.kitCount).toBe(0);
    expect(stored.program.stockQuantity).toBe(12);
    // Clean the direct insert so later checkpoints start from a known state.
    await pool.query(
      `DELETE FROM affiliate_program_catalog_items WHERE affiliate_program_id = $1 AND product_id = $2`,
      [program.id, secondAvailableProductId]
    );
  });

  // ── 792 (D-874): stock update ─────────────────────────────────────
  test('stock set is stored on the program row with an audit event', async () => {
    const res = await setStock(availableProductId, 25);
    expect(res.statusCode).toBe(200);
    expect(res.body.alreadySet).toBe(false);
    expect(res.body.data.program.stockQuantity).toBe(25);
    expect(res.body.data.effectiveAvailable).toBe(true);
    expect(res.body.data.events).toHaveLength(1);
    expect(res.body.data.events[0]).toMatchObject({
      eventType: 'stock_updated',
      stockQuantity: 25,
      createdByName: 'Synthetic Catalog',
    });
    // The shared marketplace row is untouched.
    const { rows } = await pool.query(
      'SELECT quantity_available FROM marketplace_products WHERE id = $1',
      [availableProductId]
    );
    expect(Number(rows[0].quantity_available)).toBe(999999);
  });

  test('re-submitting the same stock is idempotent with no duplicate event', async () => {
    const res = await setStock(availableProductId, 25);
    expect(res.statusCode).toBe(200);
    expect(res.body.alreadySet).toBe(true);
    expect(res.body.data.program.stockQuantity).toBe(25);
    expect(res.body.data.events).toHaveLength(1);
  });

  test('stock clears back to unset with null, and rejects bad counts', async () => {
    const cleared = await setStock(availableProductId, null);
    expect(cleared.statusCode).toBe(200);
    expect(cleared.body.data.program.stockQuantity).toBe(null);
    expect(cleared.body.data.events[0].eventType).toBe('stock_updated');
    expect(cleared.body.data.events[0].stockQuantity).toBe(null);

    for (const bad of [-1, 1000000, 1.5, 'abc']) {
      const res = await setStock(availableProductId, bad);
      expect(res.statusCode).toBe(400);
    }
    const strangerRes = await setStock(availableProductId, 5, stranger.id);
    expect(strangerRes.statusCode).toBe(404);
    const unknownRes = await setStock(crypto.randomUUID(), 5);
    expect(unknownRes.statusCode).toBe(404);
  });

  test('recorded zero stock removes the line from the kit estimate', async () => {
    const kit = await makeKit();
    await addItemToKit(kit.id, secondAvailableProductId, 2);
    const before = await getKitInventory(kit.id);
    expect(before.body.data.summary.estimatedTotalCents).toBe(900);
    expect(before.body.data.lines[0].stockState).toBe('available');

    const res = await setStock(secondAvailableProductId, 0);
    expect(res.statusCode).toBe(200);
    expect(res.body.data.effectiveAvailable).toBe(false);

    const after = await getKitInventory(kit.id);
    expect(after.body.data.lines[0].stockState).toBe('out_of_stock');
    expect(after.body.data.summary.estimatedTotalCents).toBe(0);
    expect(after.body.data.summary.outOfStockLines).toBe(1);
    const detail = await getKit(kit.id);
    expect(detail.body.data.availability.status).toBe('none');
    expect(detail.body.data.availability.estimatedTotalCents).toBe(0);

    // Restoring stock restores the estimate.
    await setStock(secondAvailableProductId, 4);
    const restored = await getKitInventory(kit.id);
    expect(restored.body.data.lines[0].stockState).toBe('available');
    expect(restored.body.data.summary.estimatedTotalCents).toBe(900);
    await setStock(secondAvailableProductId, null);
  });

  test('recorded zero stock on the original still lets a substitute stand in', async () => {
    const kit = await makeKit();
    const withItem = await addItemToKit(kit.id, availableProductId, 1);
    const sub = await call(recordSupplierKitSubstitution, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id), itemId: String(withItem.items[0].id) },
      body: { substituteProductId: secondAvailableProductId, reason: 'Cover the gap' },
    });
    expect(sub.statusCode).toBe(201);

    await setStock(availableProductId, 0);
    const inv = await getKitInventory(kit.id);
    expect(inv.body.data.lines[0].stockState).toBe('substituted');
    expect(inv.body.data.summary.estimatedTotalCents).toBe(450);
    await setStock(availableProductId, null);
  });

  // ── 793 (D-875): lead time settings ───────────────────────────────
  test('lead time set is stored with an audit event; re-submit is idempotent', async () => {
    const res = await setLeadTime(secondAvailableProductId, 5);
    expect(res.statusCode).toBe(200);
    expect(res.body.alreadySet).toBe(false);
    expect(res.body.data.program.leadTimeDays).toBe(5);
    expect(res.body.data.events[0]).toMatchObject({
      eventType: 'lead_time_set',
      leadTimeDays: 5,
    });

    const again = await setLeadTime(secondAvailableProductId, 5);
    expect(again.statusCode).toBe(200);
    expect(again.body.alreadySet).toBe(true);
    const events = again.body.data.events.filter((e) => e.eventType === 'lead_time_set');
    expect(events).toHaveLength(1);
  });

  test('lead time clears back to unset and rejects out-of-range values', async () => {
    const cleared = await setLeadTime(secondAvailableProductId, null);
    expect(cleared.statusCode).toBe(200);
    expect(cleared.body.data.program.leadTimeDays).toBe(null);
    expect(cleared.body.data.events[0].eventType).toBe('lead_time_cleared');

    for (const bad of [-1, 91, 2.5, 'soon']) {
      const res = await setLeadTime(secondAvailableProductId, bad);
      expect(res.statusCode).toBe(400);
    }
    // Bounds are inclusive: 0 and 90 are accepted.
    expect((await setLeadTime(secondAvailableProductId, 0)).statusCode).toBe(200);
    expect((await setLeadTime(secondAvailableProductId, 90)).statusCode).toBe(200);
    await setLeadTime(secondAvailableProductId, null);

    const strangerRes = await setLeadTime(secondAvailableProductId, 3, stranger.id);
    expect(strangerRes.statusCode).toBe(404);
    const unknownRes = await setLeadTime(crypto.randomUUID(), 3);
    expect(unknownRes.statusCode).toBe(404);
  });

  test('lead time surfaces on the kit detail line and the public preview', async () => {
    const kit = await makeKit();
    await addItemToKit(kit.id, availableProductId, 1);
    await setLeadTime(availableProductId, 7);

    const detail = await getKit(kit.id);
    expect(detail.body.data.items[0].leadTimeDays).toBe(7);

    const preview = await call(previewSupplierKitPublic, {
      params: { kitId: String(kit.id) },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.body.data.items[0].leadTimeDays).toBe(7);

    // An unset lead time is simply absent on the line, never a number.
    await setLeadTime(availableProductId, null);
    const cleared = await getKit(kit.id);
    expect(cleared.body.data.items[0].leadTimeDays).toBe(null);
  });

  // ── 794 (D-876): availability pause ───────────────────────────────
  test('item pause stores reason and actor, removes the line from the estimate', async () => {
    const kit = await makeKit();
    await addItemToKit(kit.id, secondAvailableProductId, 2);

    const res = await pauseItem(secondAvailableProductId, 'Supplier is out until Friday');
    expect(res.statusCode).toBe(200);
    expect(res.body.alreadySet).toBe(false);
    expect(res.body.data.program.paused).toBe(true);
    expect(res.body.data.program.pauseReason).toBe('Supplier is out until Friday');
    expect(res.body.data.program.pausedAt).toBeTruthy();
    expect(res.body.data.pausedByName).toBe('Synthetic Catalog');
    expect(res.body.data.effectiveAvailable).toBe(false);
    expect(res.body.data.events[0]).toMatchObject({ eventType: 'paused' });

    const inv = await getKitInventory(kit.id);
    expect(inv.body.data.lines[0].stockState).toBe('paused');
    expect(inv.body.data.summary.estimatedTotalCents).toBe(0);
    expect(inv.body.data.summary.pausedLines).toBe(1);

    const preview = await call(previewSupplierKitPublic, { params: { kitId: String(kit.id) } });
    expect(preview.body.data.availability).toBe('none');
    expect(preview.body.data.items[0].paused).toBe(true);
    expect(preview.body.data.items[0].effectiveAvailable).toBe(false);

    // The marketplace product row is untouched by the pause.
    const { rows } = await pool.query(
      'SELECT is_available FROM marketplace_products WHERE id = $1',
      [secondAvailableProductId]
    );
    expect(rows[0].is_available).toBe(true);

    const resumed = await resumeItem(secondAvailableProductId);
    expect(resumed.statusCode).toBe(200);
    expect(resumed.body.data.program.paused).toBe(false);
    expect(resumed.body.data.program.pauseReason).toBe(null);
    expect(resumed.body.data.effectiveAvailable).toBe(true);
    expect(resumed.body.data.events[0].eventType).toBe('resumed');
    const restored = await getKitInventory(kit.id);
    expect(restored.body.data.summary.estimatedTotalCents).toBe(900);
  });

  test('item pause requires a reason and is idempotent; resume on unpaused is a no-op', async () => {
    for (const bad of ['', '   ', 'x'.repeat(501)]) {
      const res = await pauseItem(availableProductId, bad);
      expect(res.statusCode).toBe(400);
    }
    const first = await pauseItem(availableProductId, 'Holding for restock');
    expect(first.statusCode).toBe(200);
    const again = await pauseItem(availableProductId, 'Holding for restock');
    expect(again.statusCode).toBe(200);
    expect(again.body.alreadySet).toBe(true);
    const pausedEvents = again.body.data.events.filter((e) => e.eventType === 'paused');
    expect(pausedEvents).toHaveLength(1);

    const resumed = await resumeItem(availableProductId);
    expect(resumed.body.alreadySet).toBe(false);
    const resumedAgain = await resumeItem(availableProductId);
    expect(resumedAgain.body.alreadySet).toBe(true);

    const strangerRes = await pauseItem(availableProductId, 'Nope', stranger.id);
    expect(strangerRes.statusCode).toBe(404);
    const unknownRes = await pauseItem(crypto.randomUUID(), 'Nope');
    expect(unknownRes.statusCode).toBe(404);
  });

  test('paused original still lets a recorded substitute stand in', async () => {
    const kit = await makeKit();
    const withItem = await addItemToKit(kit.id, availableProductId, 1);
    const sub = await call(recordSupplierKitSubstitution, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id), itemId: String(withItem.items[0].id) },
      body: { substituteProductId: secondAvailableProductId, reason: 'Cover the pause' },
    });
    expect(sub.statusCode).toBe(201);

    await pauseItem(availableProductId, 'Paused for the week');
    const inv = await getKitInventory(kit.id);
    expect(inv.body.data.lines[0].stockState).toBe('substituted');
    expect(inv.body.data.summary.estimatedTotalCents).toBe(450);
    await resumeItem(availableProductId);
  });

  test('kit pause gates every line at read time and resume restores them untouched', async () => {
    const kit = await makeKit();
    await addItemToKit(kit.id, availableProductId, 1);
    await addItemToKit(kit.id, secondAvailableProductId, 1);

    const paused = await pauseKit(kit.id, 'Seasonal closure');
    expect(paused.statusCode).toBe(200);
    expect(paused.body.data.paused).toBe(true);
    expect(paused.body.data.pauseReason).toBe('Seasonal closure');
    expect(paused.body.data.status).toBe('active');
    expect(paused.body.data.items.every((l) => l.paused === false)).toBe(true);

    const preview = await call(previewSupplierKitPublic, { params: { kitId: String(kit.id) } });
    expect(preview.body.data.paused).toBe(true);
    expect(preview.body.data.pauseReason).toBe('Seasonal closure');
    expect(preview.body.data.availability).toBe('paused');
    expect(preview.body.data.estimatedTotalCents).toBe(0);

    const detail = await getKit(kit.id);
    expect(detail.body.data.paused).toBe(true);
    expect(detail.body.data.availability.estimatedTotalCents).toBe(0);

    const again = await pauseKit(kit.id, 'Seasonal closure');
    expect(again.statusCode).toBe(200);
    expect(again.body.data.paused).toBe(true);

    const resumed = await resumeKit(kit.id);
    expect(resumed.body.data.paused).toBe(false);
    expect(resumed.body.data.pauseReason).toBe(null);
    const restored = await call(previewSupplierKitPublic, { params: { kitId: String(kit.id) } });
    expect(restored.body.data.paused).toBe(false);
    expect(restored.body.data.availability).toBe('full');
    expect(restored.body.data.estimatedTotalCents).toBe(1450);
  });

  // ── 795 (D-877): catalog quality checklist ────────────────────────
  test('empty catalog has no checks', async () => {
    const qualityProgram = await makeProgram(owner.id, 'amazon');
    extraProgramIds.push(qualityProgram.id);
    const res = await getQuality(qualityProgram.id);
    expect(res.statusCode).toBe(200);
    expect(res.body.data.summary).toEqual({ total: 0, attention: 0, info: 0 });
    expect(res.body.data.checks).toEqual([]);

    const strangerRes = await call(getSupplierCatalogQuality, {
      user: { id: stranger.id },
      params: { programId: String(qualityProgram.id) },
    });
    expect(strangerRes.statusCode).toBe(404);
  });

  test('checklist derives every check type from stored and live facts', async () => {
    const qualityProgram = await makeProgram(owner.id, 'etsy');
    extraProgramIds.push(qualityProgram.id);
    const qid = String(qualityProgram.id);

    const kit1 = await makeQualityKit(qid, 'Quality kit one');
    await addQualityItem(qid, kit1.id, availableProductId, 1);
    await addQualityItem(qid, kit1.id, secondAvailableProductId, 1);
    await addQualityItem(qid, kit1.id, unavailableProductId, 1);
    await addQualityItem(qid, kit1.id, unpricedProductId, 1);
    await addQualityItem(qid, kit1.id, zeroMarketplaceStockProductId, 1);
    // The substitute starts available, then is paused in this program,
    // so the recorded swap can no longer stand in.
    const subProduct = await makeProduct({ name: 'Quality substitute', priceCents: 700 });
    extraProductIds.push(subProduct.id);
    const kit1Detail = await call(getSupplierKitDetail, {
      user: { id: owner.id },
      params: { programId: qid, kitId: String(kit1.id) },
    });
    const unavailLine = kit1Detail.body.data.items.find((l) => l.productId === unavailableProductId);
    const sub = await call(recordSupplierKitSubstitution, {
      user: { id: owner.id },
      params: { programId: qid, kitId: String(kit1.id), itemId: String(unavailLine.id) },
      body: { substituteProductId: subProduct.id, reason: 'Cover the gap' },
    });
    expect(sub.statusCode).toBe(201);

    await setStock(secondAvailableProductId, 0, owner.id, qualityProgram.id);
    await pauseItem(availableProductId, 'On hold for the week', owner.id, qualityProgram.id);
    await pauseItem(subProduct.id, 'Substitute on hold', owner.id, qualityProgram.id);

    // A second active kit with no effectively available line.
    const kit2 = await makeQualityKit(qid, 'Quality kit two');
    await addQualityItem(qid, kit2.id, unavailableProductId, 1);

    const res = await getQuality(qualityProgram.id);
    expect(res.statusCode).toBe(200);
    const { summary, checks } = res.body.data;
    const byType = (type) => checks.filter((c) => c.type === type);
    expect(byType('missing_lead_time').map((c) => c.productId).sort()).toEqual(
      [availableProductId, secondAvailableProductId, unavailableProductId, unpricedProductId, zeroMarketplaceStockProductId].sort()
    );
    expect(byType('item_unavailable').map((c) => c.productId).sort()).toEqual(
      [unavailableProductId, unpricedProductId].sort()
    );
    // The unavailable product appears in two kits; the check dedupes
    // by product and names both kits.
    expect(byType('item_unavailable').find((c) => c.productId === unavailableProductId).kitIds).toHaveLength(2);
    expect(byType('item_out_of_stock').map((c) => c.productId)).toEqual([secondAvailableProductId]);
    expect(byType('marketplace_out_of_stock').map((c) => c.productId)).toEqual([zeroMarketplaceStockProductId]);
    expect(byType('item_paused').map((c) => c.productId)).toEqual([availableProductId]);
    expect(byType('substitution_unavailable').map((c) => c.productId)).toEqual([unavailableProductId]);
    expect(byType('kit_no_available_lines').map((c) => c.kitId)).toEqual([Number(kit2.id)]);
    expect(byType('kit_paused')).toEqual([]);
    expect(byType('product_missing')).toEqual([]);
    expect(summary.total).toBe(checks.length);
    expect(summary.attention).toBe(checks.filter((c) => c.severity === 'attention').length);
    expect(summary.info).toBe(checks.filter((c) => c.severity === 'info').length);
    expect(summary.attention).toBeGreaterThan(0);
    expect(summary.info).toBeGreaterThan(0);
  });

  test('a paused kit reports only kit_paused; its lines are not flagged', async () => {
    const qualityProgram = await makeProgram(owner.id, 'shopify');
    extraProgramIds.push(qualityProgram.id);
    const qid = String(qualityProgram.id);
    const freshProduct = await makeProduct({ name: 'Quality paused-kit product' });
    extraProductIds.push(freshProduct.id);

    const kit = await makeQualityKit(qid, 'Paused quality kit');
    await addQualityItem(qid, kit.id, freshProduct.id, 1);
    const paused = await call(pauseSupplierKit, {
      user: { id: owner.id },
      params: { programId: qid, kitId: String(kit.id) },
      body: { reason: 'Seasonal pause' },
    });
    expect(paused.statusCode).toBe(200);

    const res = await getQuality(qualityProgram.id);
    expect(res.statusCode).toBe(200);
    expect(res.body.data.checks).toHaveLength(1);
    expect(res.body.data.checks[0]).toMatchObject({
      type: 'kit_paused',
      severity: 'info',
      kitId: Number(kit.id),
    });
  });

  test('G15-B7 (D-921): clearing an unset value on a pair with no program row writes nothing', async () => {
    // A fresh product the program has never recorded: no
    // affiliate_program_catalog_items row and no catalog event row.
    const freshProduct = await makeProduct({ name: 'B7 untouched product' });
    extraProductIds.push(freshProduct.id);

    // setStock({ stockQuantity: null }) — clearing an already-unset stock.
    const stock = await setStock(freshProduct.id, null);
    expect(stock.statusCode).toBe(200);
    expect(stock.body.alreadySet).toBe(true);
    expect(stock.body.data.program.stockQuantity).toBeNull();

    // setLeadTime({ leadTimeDays: null }) — clearing an already-unset lead time.
    const lead = await setLeadTime(freshProduct.id, null);
    expect(lead.statusCode).toBe(200);
    expect(lead.body.alreadySet).toBe(true);
    expect(lead.body.data.program.leadTimeDays).toBeNull();

    // setItemPaused({ paused: false }) — resuming an item that was
    // never paused; the resume controller maps to setItemPaused.
    const resumed = await resumeItem(freshProduct.id);
    expect(resumed.statusCode).toBe(200);
    expect(resumed.body.alreadySet).toBe(true);
    expect(resumed.body.data.program.paused).toBe(false);

    const { rows: [rowCount] } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM affiliate_program_catalog_items
        WHERE affiliate_program_id = $1 AND product_id = $2`,
      [program.id, freshProduct.id]
    );
    expect(rowCount.n).toBe(0);
    const { rows: [eventCount] } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM affiliate_program_catalog_item_events
        WHERE affiliate_program_id = $1 AND product_id = $2`,
      [program.id, freshProduct.id]
    );
    expect(eventCount.n).toBe(0);
  });
});
