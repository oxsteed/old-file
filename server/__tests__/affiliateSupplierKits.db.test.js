'use strict';

// Group 15 Slice 6g checkpoint 1 (D-860): skill kit builder (781) —
// real-database execution tests.
//
// Checkpoint 2 (D-861): available-item substitution (782) — a
// recorded, quantity-preserving swap onto an available product, never
// a silent price or identity change; the buyer sees the substitution
// through the same kit detail read.
//
// Verify-first: the platform already has helper-side curated job kits
// (job_kit_definitions, migration 662) whose templates are platform
// curated and read-only. No supplier-built kit exists anywhere. 781
// builds the supplier side: a program-scoped, owner-built bundle of
// marketplace products, resolved live against the catalog at read
// time. Prices are never stored on kit rows.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. The controller is invoked directly (no HTTP, no rate
// limiter), the same pattern as affiliateSupplierOrders.db. Synthetic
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
  createSupplierKit,
  listSupplierKits,
  getSupplierKitDetail,
  updateSupplierKit,
  archiveSupplierKit,
  restoreSupplierKit,
  addSupplierKitItem,
  updateSupplierKitItem,
  removeSupplierKitItem,
  recordSupplierKitSubstitution,
  supersedeSupplierKitSubstitution,
  getSupplierKitInventory,
  previewSupplierKitPublic,
  addKitToCart,
  pauseSupplierKit,
  pauseSupplierCatalogItem,
} = require('../controllers/affiliatePayoutsController');

test('affiliate supplier kits DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('supplier kit builder against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let owner;
  let stranger;
  let program;
  let otherProgram;
  let availableProductId;
  let secondAvailableProductId;
  let unavailableProductId;
  let secondUnavailableProductId;
  let unpricedProductId;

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
    const label = `affkit-${tag}-${id.slice(0, 8)}`;
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active,
         w9_completed, didit_status, didit_verified_at, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Kit', $3, true, true,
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
      [userId, programType, `affkit-${tag}-${programType}`]
    );
    return p;
  }

  async function makeProduct({ name, priceCents = 1000, isActive = true, isAvailable = true }) {
    const id = crypto.randomUUID();
    const { rows: [p] } = await pool.query(
      `INSERT INTO marketplace_products(id, source, name, price_cents, is_active, is_available)
       VALUES ($1, 'internal', $2, $3, $4, $5) RETURNING id`,
      [id, name, priceCents, isActive, isAvailable]
    );
    return p;
  }

  async function makeKit(overrides = {}) {
    const res = await call(createSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      body: { name: `Drywall kit ${crypto.randomBytes(3).toString('hex')}`, ...overrides },
    });
    expect(res.statusCode).toBe(201);
    return res.body.data;
  }

  beforeAll(async () => {
    owner = await makeUser('helper');
    stranger = await makeUser('helper');
    program = await makeProgram(owner.id, 'custom');
    otherProgram = await makeProgram(owner.id, 'home_depot');
    availableProductId = (await makeProduct({ name: 'Drywall sheet' })).id;
    secondAvailableProductId = (await makeProduct({ name: 'Drywall screws', priceCents: 450 })).id;
    unavailableProductId = (await makeProduct({ name: 'Joint compound', isAvailable: false })).id;
    secondUnavailableProductId = (await makeProduct({ name: 'Taping knife', isAvailable: false })).id;
    unpricedProductId = (await makeProduct({ name: 'Corner bead', priceCents: null })).id;
  });

  afterAll(async () => {
    // Owned rows are cleaned; synthetic users stay (migration 514 RULE).
    await pool.query(
      `DELETE FROM affiliate_supplier_kits WHERE created_by IN ($1, $2)`,
      [owner.id, stranger.id]
    );
    await pool.query(
      `DELETE FROM marketplace_products WHERE id IN ($1, $2, $3, $4, $5)`,
      [availableProductId, secondAvailableProductId, unavailableProductId, secondUnavailableProductId, unpricedProductId]
    );
    await pool.end();
  });

  test('create requires a name and validates the skill', async () => {
    const noName = await call(createSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      body: { name: '   ' },
    });
    expect(noName.statusCode).toBe(400);

    const badSkill = await call(createSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      body: { name: 'Bad skill kit', skillId: 999999999 },
    });
    expect(badSkill.statusCode).toBe(400);

    const kit = await makeKit({ skillId: 1 });
    expect(kit.skillId).toBe(1);
    expect(kit.status).toBe('active');
    expect(kit.items).toEqual([]);
    expect(kit.availability).toEqual({
      status: 'none', availableCount: 0, totalCount: 0, estimatedTotalCents: 0,
    });
  });

  test('G15-781: kit reads carry skillName; update changes it and clearing it nulls it', async () => {
    const { rows: skills } = await pool.query(
      `SELECT id, name FROM skills_lookup WHERE is_active ORDER BY id LIMIT 2`
    );
    expect(skills.length).toBeGreaterThanOrEqual(2);
    const [first, second] = skills;
    const kit = await makeKit({ name: `Skill name kit ${crypto.randomBytes(3).toString('hex')}`, skillId: first.id });
    expect(kit.skillId).toBe(first.id);
    expect(kit.skillName).toBe(first.name);
    const listed = await call(listSupplierKits, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
    });
    expect(listed.statusCode).toBe(200);
    expect(listed.body.data.find((k) => k.id === kit.id).skillName).toBe(first.name);
    const updated = await call(updateSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: { skillId: second.id },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.body.data.skillId).toBe(second.id);
    expect(updated.body.data.skillName).toBe(second.name);
    const cleared = await call(updateSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: { skillId: null },
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.body.data.skillId).toBeNull();
    expect(cleared.body.data.skillName).toBeNull();
    const detail = await call(getSupplierKitDetail, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data.skillName).toBeNull();
  });

  test('duplicate active name per program is 409; other programs may reuse it', async () => {
    const kit = await makeKit({ name: 'Shared name kit' });
    expect(kit.name).toBe('Shared name kit');
    const clash = await call(createSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      body: { name: 'shared NAME kit' },
    });
    expect(clash.statusCode).toBe(409);

    const other = await call(createSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(otherProgram.id) },
      body: { name: 'Shared name kit' },
    });
    expect(other.statusCode).toBe(201);
  });

  test('stranger gets 404 on list and detail; owner sees only their program', async () => {
    const kit = await makeKit();
    const strangerList = await call(listSupplierKits, {
      user: { id: stranger.id },
      params: { programId: String(program.id) },
      query: {},
    });
    expect(strangerList.statusCode).toBe(404);
    const strangerDetail = await call(getSupplierKitDetail, {
      user: { id: stranger.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
    });
    expect(strangerDetail.statusCode).toBe(404);

    const otherProgramDetail = await call(getSupplierKitDetail, {
      user: { id: owner.id },
      params: { programId: String(otherProgram.id), kitId: String(kit.id) },
    });
    expect(otherProgramDetail.statusCode).toBe(404);
  });

  test('items resolve live: available priced, unavailable shown, unpriced never priced', async () => {
    const kit = await makeKit();
    const added = await call(addSupplierKitItem, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: { productId: availableProductId, quantity: 2 },
    });
    expect(added.statusCode).toBe(201);
    expect(added.body.data.items).toHaveLength(1);
    expect(added.body.data.items[0].lineTotalCents).toBe(2000);
    expect(added.body.data.availability).toEqual({
      status: 'full', availableCount: 1, totalCount: 1, estimatedTotalCents: 2000,
    });

    const dup = await call(addSupplierKitItem, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: { productId: availableProductId, quantity: 1 },
    });
    expect(dup.statusCode).toBe(409);

    const badQty = await call(addSupplierKitItem, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: { productId: unavailableProductId, quantity: 0 },
    });
    expect(badQty.statusCode).toBe(400);

    await call(addSupplierKitItem, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: { productId: unavailableProductId, quantity: 1 },
    });
    const withUnpriced = await call(addSupplierKitItem, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: { productId: unpricedProductId, quantity: 3 },
    });
    expect(withUnpriced.statusCode).toBe(201);
    const lines = withUnpriced.body.data.items;
    expect(lines).toHaveLength(3);
    const unavailable = lines.find((l) => l.productId === unavailableProductId);
    expect(unavailable.available).toBe(false);
    expect(unavailable.reason).toBe('unavailable');
    expect(unavailable.lineTotalCents).toBeNull();
    const unpriced = lines.find((l) => l.productId === unpricedProductId);
    expect(unpriced.available).toBe(false);
    expect(unpriced.unitPriceCents).toBeNull();
    expect(unpriced.lineTotalCents).toBeNull();
    // Only the available line counts toward the estimate; nothing invented.
    expect(withUnpriced.body.data.availability).toEqual({
      status: 'partial', availableCount: 1, totalCount: 3, estimatedTotalCents: 2000,
    });
  });

  test('item quantity update and removal; archived kits refuse new items', async () => {
    const kit = await makeKit();
    const added = await call(addSupplierKitItem, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: { productId: availableProductId, quantity: 1 },
    });
    const itemId = added.body.data.items[0].id;
    const updated = await call(updateSupplierKitItem, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id), itemId: String(itemId) },
      body: { quantity: 5 },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.body.data.items[0].quantity).toBe(5);
    expect(updated.body.data.items[0].lineTotalCents).toBe(5000);

    const removed = await call(removeSupplierKitItem, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id), itemId: String(itemId) },
      body: {},
    });
    expect(removed.statusCode).toBe(200);
    expect(removed.body.data.items).toEqual([]);

    const archived = await call(archiveSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: {},
    });
    expect(archived.statusCode).toBe(200);
    expect(archived.body.data.status).toBe('archived');
    const refused = await call(addSupplierKitItem, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: { productId: availableProductId, quantity: 1 },
    });
    expect(refused.statusCode).toBe(409);

    // Archive is idempotent; restore brings the kit back, list hides
    // archived kits unless asked.
    const archivedAgain = await call(archiveSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: {},
    });
    expect(archivedAgain.statusCode).toBe(200);
    const listed = await call(listSupplierKits, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: {},
    });
    expect(listed.body.data.some((k) => k.id === kit.id)).toBe(false);
    const withArchived = await call(listSupplierKits, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: { includeArchived: '1' },
    });
    expect(withArchived.body.data.some((k) => k.id === kit.id)).toBe(true);
    const restored = await call(restoreSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: {},
    });
    expect(restored.body.data.status).toBe('active');
  });

  test('rename validates and respects the duplicate rule', async () => {
    const first = await makeKit({ name: 'Rename target kit' });
    const second = await makeKit({ name: 'Rename other kit' });
    const clash = await call(updateSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(second.id) },
      body: { name: 'rename TARGET kit' },
    });
    expect(clash.statusCode).toBe(409);
    const renamed = await call(updateSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(second.id) },
      body: { name: 'Renamed kit', description: 'Fresh description' },
    });
    expect(renamed.statusCode).toBe(200);
    expect(renamed.body.data.name).toBe('Renamed kit');
    expect(renamed.body.data.description).toBe('Fresh description');
    expect(first.name).toBe('Rename target kit');
  });

  async function makeKitWithItemFor(kit, productId, quantity = 1) {
    const added = await call(addSupplierKitItem, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: { productId, quantity },
    });
    expect(added.statusCode).toBe(201);
    return added.body.data;
  }

  async function makeKitWithItem(productId, quantity = 1) {
    const kit = await makeKit();
    const added = await call(addSupplierKitItem, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: { productId, quantity },
    });
    expect(added.statusCode).toBe(201);
    return added.body.data;
  }

  function recordSubstitution(kitId, itemId, body, userId = owner.id) {
    return call(recordSupplierKitSubstitution, {
      user: { id: userId },
      params: { programId: String(program.id), kitId: String(kitId), itemId: String(itemId) },
      body,
    });
  }

  test('782: substitution records an available swap, inherits quantity, and prices the effective line', async () => {
    const kit = await makeKitWithItem(unavailableProductId, 2);
    const item = kit.items[0];
    expect(item.available).toBe(false);
    expect(item.lineTotalCents).toBeNull();

    const recorded = await recordSubstitution(kit.id, item.id, {
      substituteProductId: availableProductId,
      reason: 'Joint compound is out of stock; sheet stock covers the job',
    });
    expect(recorded.statusCode).toBe(201);
    const line = recorded.body.data.items[0];
    expect(line.substitution).toMatchObject({
      substituteProductId: availableProductId,
      reason: 'Joint compound is out of stock; sheet stock covers the job',
      quantity: 2,
      name: 'Drywall sheet',
      unitPriceCents: 1000,
      available: true,
    });
    // The original stays unavailable and unpriced; the effective line
    // is what the buyer can get: 2 x the substitute's live price.
    expect(line.available).toBe(false);
    expect(line.lineTotalCents).toBeNull();
    expect(line.effectiveAvailable).toBe(true);
    expect(line.effectiveLineTotalCents).toBe(2000);
    expect(recorded.body.data.availability).toEqual({
      status: 'full', availableCount: 1, totalCount: 1, estimatedTotalCents: 2000,
    });
  });

  test('782: second active substitution is 409; supersede then record again works', async () => {
    const kit = await makeKitWithItem(unavailableProductId, 1);
    const item = kit.items[0];
    const first = await recordSubstitution(kit.id, item.id, {
      substituteProductId: availableProductId,
      reason: 'First swap',
    });
    expect(first.statusCode).toBe(201);
    const subId = first.body.data.items[0].substitution.id;

    const clash = await recordSubstitution(kit.id, item.id, {
      substituteProductId: secondAvailableProductId,
      reason: 'Second swap while the first is active',
    });
    expect(clash.statusCode).toBe(409);

    const superseded = await call(supersedeSupplierKitSubstitution, {
      user: { id: owner.id },
      params: {
        programId: String(program.id),
        kitId: String(kit.id),
        itemId: String(item.id),
        substitutionId: String(subId),
      },
      body: {},
    });
    expect(superseded.statusCode).toBe(200);
    expect(superseded.body.data.items[0].substitution).toBeNull();
    expect(superseded.body.data.items[0].effectiveAvailable).toBe(false);

    const second = await recordSubstitution(kit.id, item.id, {
      substituteProductId: secondAvailableProductId,
      reason: 'Replacement swap after supersede',
    });
    expect(second.statusCode).toBe(201);
    expect(second.body.data.items[0].substitution.substituteProductId).toBe(secondAvailableProductId);
    expect(second.body.data.items[0].effectiveLineTotalCents).toBe(450);

    // Superseding an already-superseded row is an idempotent 200.
    const again = await call(supersedeSupplierKitSubstitution, {
      user: { id: owner.id },
      params: {
        programId: String(program.id),
        kitId: String(kit.id),
        itemId: String(item.id),
        substitutionId: String(subId),
      },
      body: {},
    });
    expect(again.statusCode).toBe(200);
  });

  test('782: substitution validation refuses unavailable, self, in-kit, reasonless, and stranger swaps', async () => {
    const kit = await makeKitWithItem(unavailableProductId, 1);
    const item = kit.items[0];

    const noReason = await recordSubstitution(kit.id, item.id, {
      substituteProductId: availableProductId,
      reason: '   ',
    });
    expect(noReason.statusCode).toBe(400);

    const unavailableSub = await recordSubstitution(kit.id, item.id, {
      substituteProductId: secondUnavailableProductId,
      reason: 'Swap to an unavailable product',
    });
    expect(unavailableSub.statusCode).toBe(409);

    const selfSub = await recordSubstitution(kit.id, item.id, {
      substituteProductId: unavailableProductId,
      reason: 'Swap a product for itself',
    });
    // Self-substitution is a 400 even though the product is also
    // unavailable; the self check runs first.
    expect(selfSub.statusCode).toBe(400);

    const unknownSub = await recordSubstitution(kit.id, item.id, {
      substituteProductId: crypto.randomUUID(),
      reason: 'Swap to a product that does not exist',
    });
    expect(unknownSub.statusCode).toBe(404);

    const strangerSub = await recordSubstitution(kit.id, item.id, {
      substituteProductId: availableProductId,
      reason: 'Stranger swap',
    }, stranger.id);
    expect(strangerSub.statusCode).toBe(404);

    // A product already a line in the same kit cannot be its substitute.
    const twoLine = await makeKitWithItem(availableProductId, 1);
    const withSecond = await call(addSupplierKitItem, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(twoLine.id) },
      body: { productId: unavailableProductId, quantity: 1 },
    });
    expect(withSecond.statusCode).toBe(201);
    const inKitSub = await recordSubstitution(
      twoLine.id,
      withSecond.body.data.items[1].id,
      { substituteProductId: availableProductId, reason: 'Already a line' }
    );
    expect(inKitSub.statusCode).toBe(409);

    // Unknown substitution id supersedes to 404.
    const unknownSupersede = await call(supersedeSupplierKitSubstitution, {
      user: { id: owner.id },
      params: {
        programId: String(program.id),
        kitId: String(kit.id),
        itemId: String(item.id),
        substitutionId: '999999999',
      },
      body: {},
    });
    expect(unknownSupersede.statusCode).toBe(404);
  });

  test('783: fallback label + own other program is stored and serialized; label-only works', async () => {
    const withProgram = await makeKit({
      name: 'Fallback program kit',
      fallbackLabel: 'Try our Home Depot program instead',
      fallbackProgramId: otherProgram.id,
    });
    expect(withProgram.fallbackLabel).toBe('Try our Home Depot program instead');
    expect(withProgram.fallbackProgram).toMatchObject({
      id: Number(otherProgram.id),
      programType: 'home_depot',
      status: 'active',
    });

    const labelOnly = await makeKit({
      name: 'Fallback label-only kit',
      fallbackLabel: 'Ask us about alternatives',
    });
    expect(labelOnly.fallbackLabel).toBe('Ask us about alternatives');
    expect(labelOnly.fallbackProgram).toBeNull();

    // The list read carries the same fallback shape.
    const list = await call(listSupplierKits, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: {},
    });
    const listed = list.body.data.find((k) => k.id === withProgram.id);
    expect(listed.fallbackLabel).toBe('Try our Home Depot program instead');
    expect(listed.fallbackProgram.programType).toBe('home_depot');
  });

  test('783: fallback validation rejects own program, stranger program, unknown program, missing label, long label', async () => {
    const strangersProgram = await makeProgram(stranger.id, 'amazon');

    const ownProgram = await call(createSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      body: { name: 'Fallback own kit', fallbackLabel: 'Same program', fallbackProgramId: program.id },
    });
    expect(ownProgram.statusCode).toBe(400);

    const strangerProgram = await call(createSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      body: { name: 'Fallback stranger kit', fallbackLabel: 'Someone else', fallbackProgramId: strangersProgram.id },
    });
    expect(strangerProgram.statusCode).toBe(400);

    const unknownProgram = await call(createSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      body: { name: 'Fallback unknown kit', fallbackLabel: 'Nowhere', fallbackProgramId: 999999999 },
    });
    expect(unknownProgram.statusCode).toBe(400);

    const noLabel = await call(createSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      body: { name: 'Fallback no-label kit', fallbackProgramId: otherProgram.id },
    });
    expect(noLabel.statusCode).toBe(400);

    const longLabel = await call(createSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      body: { name: 'Fallback long-label kit', fallbackLabel: 'x'.repeat(81) },
    });
    expect(longLabel.statusCode).toBe(400);
  });

  test('783: fallback can be set, relabeled, and cleared through update', async () => {
    const kit = await makeKit({ name: 'Fallback update kit' });
    expect(kit.fallbackLabel).toBeNull();

    const set = await call(updateSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: { fallbackLabel: 'See our other program', fallbackProgramId: otherProgram.id },
    });
    expect(set.statusCode).toBe(200);
    expect(set.body.data.fallbackLabel).toBe('See our other program');
    expect(set.body.data.fallbackProgram.programType).toBe('home_depot');

    // Relabeling keeps the stored program (merge semantics).
    const relabeled = await call(updateSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: { fallbackLabel: 'New wording' },
    });
    expect(relabeled.statusCode).toBe(200);
    expect(relabeled.body.data.fallbackLabel).toBe('New wording');
    expect(relabeled.body.data.fallbackProgram.programType).toBe('home_depot');

    const cleared = await call(updateSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: { fallbackLabel: null, fallbackProgramId: null },
    });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.body.data.fallbackLabel).toBeNull();
    expect(cleared.body.data.fallbackProgram).toBeNull();
  });

  async function addItemToKit(kitId, productId, quantity = 1) {
    const added = await call(addSupplierKitItem, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kitId) },
      body: { productId, quantity },
    });
    expect(added.statusCode).toBe(201);
    return added.body.data;
  }

  test('784: inventory derives stock state per line with summary counts, never invented', async () => {
    const kit = await makeKit({ name: 'Inventory mixed kit' });
    await addItemToKit(kit.id, availableProductId, 1);
    const withUnavailable = await addItemToKit(kit.id, unavailableProductId, 1);
    await addItemToKit(kit.id, unpricedProductId, 2);
    const unavailableItem = withUnavailable.items.find((i) => i.productId === unavailableProductId);
    const subbed = await recordSubstitution(kit.id, unavailableItem.id, {
      substituteProductId: secondAvailableProductId,
      reason: 'Compound is out; screws cover the fix',
    });
    expect(subbed.statusCode).toBe(201);

    const res = await call(getSupplierKitInventory, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
    });
    expect(res.statusCode).toBe(200);
    const inv = res.body.data;
    expect(inv.kitName).toBe('Inventory mixed kit');
    expect(inv.kitStatus).toBe('active');
    expect(inv.availability).toBe('partial');
    // Slice 7a (D-874): the inventory summary gains pausedLines and
    // outOfStockLines, both zero here.
    expect(inv.summary).toEqual({
      totalLines: 3,
      availableLines: 1,
      substitutedLines: 1,
      unavailableLines: 1,
      missingLines: 0,
      pausedLines: 0,
      outOfStockLines: 0,
      estimatedTotalCents: 1450,
    });
    const byState = Object.fromEntries(inv.lines.map((l) => [l.stockState + ':' + l.name, l]));
    expect(byState['available:Drywall sheet'].quantity).toBe(1);
    expect(byState['available:Drywall sheet'].effectiveLineTotalCents).toBe(1000);
    expect(byState['substituted:Joint compound'].substitution).toMatchObject({
      name: 'Drywall screws',
      reason: 'Compound is out; screws cover the fix',
      quantity: 1,
      unitPriceCents: 450,
      available: true,
    });
    expect(byState['substituted:Joint compound'].effectiveLineTotalCents).toBe(450);
    // The unpriced line is never priced and never counted as stock.
    expect(byState['unavailable:Corner bead'].effectiveLineTotalCents).toBeNull();
    expect(byState['unavailable:Corner bead'].reason).toBe('unavailable');
    expect(byState['unavailable:Corner bead'].substitution).toBeNull();
  });

  test('784: empty-kit inventory is zeroed; stranger and unknown kits are 404', async () => {
    const kit = await makeKit({ name: 'Inventory empty kit' });
    const res = await call(getSupplierKitInventory, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.summary).toEqual({
      totalLines: 0,
      availableLines: 0,
      substitutedLines: 0,
      unavailableLines: 0,
      missingLines: 0,
      pausedLines: 0,
      outOfStockLines: 0,
      estimatedTotalCents: 0,
    });
    expect(res.body.data.availability).toBe('none');

    const strangerRes = await call(getSupplierKitInventory, {
      user: { id: stranger.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
    });
    expect(strangerRes.statusCode).toBe(404);

    const unknownRes = await call(getSupplierKitInventory, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: '999999999' },
    });
    expect(unknownRes.statusCode).toBe(404);
  });

  test('785: public preview renders stored lines only, with substitution and fallback visible', async () => {
    const kit = await makeKit({
      name: 'Preview mixed kit',
      description: 'Everything for a drywall patch',
      skillId: 1,
      fallbackLabel: 'Try our Home Depot program instead',
      fallbackProgramId: otherProgram.id,
    });
    await addItemToKit(kit.id, availableProductId, 2);
    const withUnavailable = await addItemToKit(kit.id, unavailableProductId, 1);
    await addItemToKit(kit.id, unpricedProductId, 1);
    const unavailableItem = withUnavailable.items.find((i) => i.productId === unavailableProductId);
    await recordSubstitution(kit.id, unavailableItem.id, {
      substituteProductId: secondAvailableProductId,
      reason: 'Compound is out',
    });

    // No user on the request: the preview is public.
    const res = await call(previewSupplierKitPublic, {
      user: undefined,
      params: { kitId: String(kit.id) },
    });
    expect(res.statusCode).toBe(200);
    const preview = res.body.data;
    expect(preview.name).toBe('Preview mixed kit');
    expect(preview.description).toBe('Everything for a drywall patch');
    expect(preview.skillName).toBeTruthy();
    expect(preview.availability).toBe('partial');
    // Available 2x1000 + substituted 1x450; the unpriced line is never priced.
    expect(preview.estimatedTotalCents).toBe(2450);
    expect(preview.fallbackLabel).toBe('Try our Home Depot program instead');
    expect(preview.fallbackProgramType).toBe('home_depot');
    // No owner or program internals leak to the buyer.
    expect(preview.affiliateProgramId).toBeUndefined();
    expect(preview.createdBy).toBeUndefined();
    expect(preview.programType).toBeUndefined();
    const byName = Object.fromEntries(preview.items.map((i) => [i.name, i]));
    expect(byName['Drywall sheet']).toMatchObject({ quantity: 2, effectiveLineTotalCents: 2000 });
    expect(byName['Joint compound'].substitution).toMatchObject({
      name: 'Drywall screws',
      reason: 'Compound is out',
      quantity: 1,
      unitPriceCents: 450,
    });
    expect(byName['Joint compound'].effectiveLineTotalCents).toBe(450);
    expect(byName['Corner bead']).toMatchObject({ unitPriceCents: null, effectiveLineTotalCents: null });
  });

  test('785: archived and unknown kits are 404 on the public preview', async () => {
    const kit = await makeKit({ name: 'Preview archive kit' });
    const archived = await call(archiveSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: {},
    });
    expect(archived.statusCode).toBe(200);

    const res = await call(previewSupplierKitPublic, {
      user: undefined,
      params: { kitId: String(kit.id) },
    });
    expect(res.statusCode).toBe(404);

    const unknown = await call(previewSupplierKitPublic, {
      user: undefined,
      params: { kitId: '999999999' },
    });
    expect(unknown.statusCode).toBe(404);
  });

  test('G15-B5 (D-919): inventory of a paused kit reads every named line as paused', async () => {
    const kit = await makeKit({ name: 'B5 paused inventory kit' });
    await addItemToKit(kit.id, availableProductId, 1);
    await addItemToKit(kit.id, secondAvailableProductId, 2);

    const before = await call(getSupplierKitInventory, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
    });
    expect(before.statusCode).toBe(200);
    expect(before.body.data.lines.map((l) => l.stockState)).toEqual(['available', 'available']);

    const paused = await call(pauseSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
      body: { reason: 'Paused for the B5 audit check' },
    });
    expect(paused.statusCode).toBe(200);
    expect(paused.body.data.paused).toBe(true);

    const res = await call(getSupplierKitInventory, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.lines).toHaveLength(2);
    expect(res.body.data.lines.map((l) => l.stockState)).toEqual(['paused', 'paused']);
    expect(res.body.data.summary.pausedLines).toBe(2);
    expect(res.body.data.summary.availableLines).toBe(0);
  });

  test('G15-B8 (D-922): preview shows a paused substitute as unavailable even though the product row is live', async () => {
    const original = await makeProduct({ name: 'B8 original out of stock', isAvailable: false });
    const substitute = await makeProduct({ name: 'B8 substitute live' });
    const kit = await makeKitWithItem(original.id, 1);
    const item = kit.items[0];
    const recorded = await recordSubstitution(kit.id, item.id, {
      substituteProductId: substitute.id,
      reason: 'Original is out; substitute covers the job',
    });
    expect(recorded.statusCode).toBe(201);

    // The substitute product row itself is still live and available.
    const { rows: [live] } = await pool.query(
      'SELECT is_active, is_available FROM marketplace_products WHERE id = $1',
      [substitute.id]
    );
    expect(live.is_active).toBe(true);
    expect(live.is_available).toBe(true);
    // The kit detail still reports the live flag on the substitution.
    const detail = await call(getSupplierKitDetail, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(kit.id) },
    });
    expect(detail.body.data.items[0].substitution.available).toBe(true);

    // Pause the substitute in this program: its effective availability
    // drops even though the marketplace row never changed.
    const paused = await call(pauseSupplierCatalogItem, {
      user: { id: owner.id },
      params: { programId: String(program.id), productId: String(substitute.id) },
      body: { reason: 'Substitute paused for the B8 audit check' },
    });
    expect(paused.statusCode).toBe(200);

    const res = await call(previewSupplierKitPublic, {
      user: undefined,
      params: { kitId: String(kit.id) },
    });
    expect(res.statusCode).toBe(200);
    const line = res.body.data.items[0];
    expect(line.substitution).toMatchObject({
      name: 'B8 substitute live',
      available: false,
    });
    expect(line.effectiveAvailable).toBe(false);
    expect(res.body.data.estimatedTotalCents).toBe(0);
  });

  test('G15-B8 (D-922): preview drops a closed fallback program', async () => {
    // A fresh program as the fallback, so closing it touches no
    // shared fixture program.
    const fallbackProgram = await makeProgram(owner.id, 'amazon');
    const kit = await makeKit({
      name: 'B8 fallback kit',
      fallbackLabel: 'Try our Amazon program instead',
      fallbackProgramId: fallbackProgram.id,
    });
    expect(kit.fallbackProgram).toMatchObject({
      id: Number(fallbackProgram.id),
      programType: 'amazon',
      status: 'active',
    });

    await pool.query(
      `UPDATE affiliate_programs SET status = 'closed' WHERE id = $1`,
      [fallbackProgram.id]
    );

    const res = await call(previewSupplierKitPublic, {
      user: undefined,
      params: { kitId: String(kit.id) },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.fallbackLabel).toBe('Try our Amazon program instead');
    expect(res.body.data.fallbackProgramType).toBeNull();
  });

  // G15-B12 (D-938, D-962): buying a kit writes one draft cart over
  // the live-resolved lines and hands the buyer to the existing cart
  // checkout; a kit that is not fully available, paused, archived, or
  // mixed-currency never becomes a cart.
  test('G15-B12: buying a fully available kit writes a draft cart over the effective lines', async () => {
    const kit = await makeKit({ name: `B12 buy kit ${tag}` });
    await makeKitWithItemFor(kit, availableProductId, 2);
    const kitWithItems = await makeKitWithItemFor(kit, unavailableProductId, 3);
    const item = kitWithItems.items.find((i) => i.productId === unavailableProductId);
    const sub = await recordSubstitution(kit.id, item.id, {
      substituteProductId: secondAvailableProductId,
      reason: 'Original out of stock',
    });
    expect(sub.statusCode).toBe(201);

    const res = await call(addKitToCart, {
      user: { id: stranger.id },
      params: { kitId: String(kit.id) },
    });
    expect(res.statusCode).toBe(201);
    const { cartId, estimatedTotalCents } = res.body.data;
    // 2 x 1000 (drywall sheet) + 3 x 450 (screws, the substitute).
    expect(estimatedTotalCents).toBe(3350);

    const { rows: [cart] } = await pool.query(
      `SELECT * FROM shopping_carts WHERE id = $1`,
      [cartId]
    );
    expect(cart.helper_id).toBe(stranger.id);
    expect(cart.name).toBe(`Kit: ${kit.name}`);
    expect(cart.currency).toBe('USD');
    expect(Number(cart.subtotal_cents)).toBe(3350);
    expect(Number(cart.total_cents)).toBe(3350);
    expect(cart.status).toBe('draft');

    const { rows: items } = await pool.query(
      `SELECT * FROM shopping_cart_items WHERE cart_id = $1 ORDER BY sort_order`,
      [cartId]
    );
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      product_id: availableProductId,
      quantity: 2,
      unit_price_cents: 1000,
    });
    // The unavailable original never reaches the cart: the substitute
    // stands in, at its live price and the item's stored quantity.
    expect(items[1]).toMatchObject({
      product_id: secondAvailableProductId,
      quantity: 3,
      unit_price_cents: 450,
    });
    await pool.query(`DELETE FROM shopping_carts WHERE id = $1`, [cartId]);
  });

  test('G15-B12: partial, paused, archived, unpriced, and mixed-currency kits refuse with no cart written', async () => {
    const before = await pool.query(
      `SELECT COUNT(*)::int AS n FROM shopping_carts WHERE helper_id = $1`,
      [stranger.id]
    );
    const count = before.rows[0].n;

    const partial = await makeKit({ name: `B12 partial kit ${tag}` });
    await makeKitWithItemFor(partial, availableProductId, 1);
    await makeKitWithItemFor(partial, secondUnavailableProductId, 1);
    const partialRes = await call(addKitToCart, {
      user: { id: stranger.id },
      params: { kitId: String(partial.id) },
    });
    expect(partialRes.statusCode).toBe(409);

    const paused = await makeKit({ name: `B12 paused kit ${tag}` });
    await makeKitWithItemFor(paused, availableProductId, 1);
    const pauseRes = await call(pauseSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(paused.id) },
      body: { reason: 'Supplier pause for the test' },
    });
    expect(pauseRes.statusCode).toBe(200);
    const pausedRes = await call(addKitToCart, {
      user: { id: stranger.id },
      params: { kitId: String(paused.id) },
    });
    expect(pausedRes.statusCode).toBe(409);

    const archived = await makeKit({ name: `B12 archived kit ${tag}` });
    await makeKitWithItemFor(archived, availableProductId, 1);
    const archiveRes = await call(archiveSupplierKit, {
      user: { id: owner.id },
      params: { programId: String(program.id), kitId: String(archived.id) },
    });
    expect(archiveRes.statusCode).toBe(200);
    const archivedRes = await call(addKitToCart, {
      user: { id: stranger.id },
      params: { kitId: String(archived.id) },
    });
    expect(archivedRes.statusCode).toBe(404);

    const unpriced = await makeKit({ name: `B12 unpriced kit ${tag}` });
    await makeKitWithItemFor(unpriced, unpricedProductId, 1);
    const unpricedRes = await call(addKitToCart, {
      user: { id: stranger.id },
      params: { kitId: String(unpriced.id) },
    });
    expect(unpricedRes.statusCode).toBe(409);

    const eurId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO marketplace_products(id, source, name, price_cents, currency, is_active, is_available)
       VALUES ($1, 'internal', 'Euro widget', 500, 'EUR', true, true)`,
      [eurId]
    );
    const mixed = await makeKit({ name: `B12 mixed kit ${tag}` });
    await makeKitWithItemFor(mixed, availableProductId, 1);
    await makeKitWithItemFor(mixed, eurId, 1);
    const mixedRes = await call(addKitToCart, {
      user: { id: stranger.id },
      params: { kitId: String(mixed.id) },
    });
    expect(mixedRes.statusCode).toBe(409);
    await pool.query(`DELETE FROM affiliate_supplier_kits WHERE id = $1`, [mixed.id]);
    await pool.query(`DELETE FROM marketplace_products WHERE id = $1`, [eurId]);

    const after = await pool.query(
      `SELECT COUNT(*)::int AS n FROM shopping_carts WHERE helper_id = $1`,
      [stranger.id]
    );
    expect(after.rows[0].n).toBe(count);
  });
});
