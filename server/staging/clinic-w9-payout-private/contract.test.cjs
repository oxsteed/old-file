'use strict';

// Isolated source rehearsal. Never write a registry, change the migration
// directories or print the database inventory. The normal CI gates still run.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isDeepStrictEqual } = require('node:util');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { violations, pgConstraintGuardViolations } = require('../../../scripts/check-migration-history.cjs');
const { atomicBody } = require('../../../scripts/migration-baseline-synthetic-tail.cjs').__testOnly;
const { inventoryFromMigrations, inventoryFromSqlTexts } = require('../../security/schemaInventory');
const { buildRegistry, verifyRegistry, OVERRIDES } = require('../../security/dataClassification');
const registered = require('../../security/dataClassificationRegistry.json');
const proposal = require('./classification.cjs');
const candidate = '20270101113100_clinic_w9_payout_private.sql';
const sql = fs.readFileSync(path.join(__dirname, candidate), 'utf8');
const digest = text => createHash('sha256').update(text).digest('hex');

test('the staged migration is byte-pinned and would append in exact runner order', () => {
  assert.equal(digest(sql), '57da5b4c55894f316ed62e2c49cc8bb230a61cb526c0b774770f0044cb4fc18d');
  assert.equal(atomicBody(sql, { filename: candidate, sha256: digest(sql) }), sql);
  const dir = path.resolve(__dirname, '../../migrations');
  const before = new Map(fs.readdirSync(dir).filter(f => f.endsWith('.sql')).map(f =>
    ['server/migrations/' + f, digest(fs.readFileSync(path.join(dir, f)))]));
  const file = 'server/migrations/' + candidate;
  assert(!before.has(file));
  assert.deepEqual(violations(before, new Map(before).set(file, digest(sql))), []);
  assert.deepEqual(pgConstraintGuardViolations(new Map([[file, sql]])), []);
});

test('the current registry is exact and the proposed delta is closed over all staged columns', () => {
  const current = inventoryFromMigrations();
  assert(isDeepStrictEqual(buildRegistry(current), registered), 'Checked-in registry drift');
  assert.equal(verifyRegistry(registered, current).length, 0);
  const extra = inventoryFromSqlTexts([{ name: candidate, sql }]);
  assert.equal(extra.warnings.length, 0);
  const description = 'public.clinic_invoice_lines.description';
  const fields = [description];
  for (const [table, columns] of extra.tables) {
    assert(!current.tables.has(table));
    for (const column of columns.keys()) {
      const key = table + '.' + column;
      fields.push(key);
      assert.deepEqual(proposal[key].slice(0, 2), column.endsWith('_encrypted')
        ? ['S2', 'encrypted'] : ['O1', 'plaintext-justified']);
      assert(!Object.hasOwn(OVERRIDES, key));
    }
  }
  assert.deepEqual(fields.sort(), Object.keys(proposal).sort());
  const inventory = { ...current, tables: new Map([...current.tables, ...extra.tables]) };
  assert(verifyRegistry(registered, inventory).length > 0, 'Unreviewed columns must fail the active gate');
  const prior = OVERRIDES[description];
  assert.equal(prior[0], 'O1');
  try {
    // Model only the reviewed candidate in this isolated test process.
    Object.assign(OVERRIDES, proposal);
    const preview = buildRegistry(inventory);
    assert.equal(verifyRegistry(preview, inventory).length, 0);
    assert(isDeepStrictEqual(preview.debtBaseline, [...registered.debtBaseline, description].sort()),
      'The only proposed debt change is reclassifying the pre-existing clinic description');
    const expected = structuredClone(registered.tables);
    for (const [table] of extra.tables) expected[table] = {};
    for (const key of fields) {
      const dot = key.lastIndexOf('.');
      expected[key.slice(0, dot)][key.slice(dot + 1)] = proposal[key];
    }
    assert(isDeepStrictEqual(preview.tables, expected), 'Unexpected classification changes');
  } finally {
    for (const key of fields) delete OVERRIDES[key];
    OVERRIDES[description] = prior;
  }
});
