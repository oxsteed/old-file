'use strict';
/**
 * Classification registry gate (spec section 4 acceptance): the checked-in
 * registry agrees with the migrations, a planted unclassified column
 * fails, a planted unencrypted S2 column fails, and a planted JSONB
 * column without key-path flagging fails.
 */
const fs = require('fs');
const path = require('path');
const { buildRegistry, verifyRegistry, classifyColumn } = require('../security/dataClassification');
const { inventoryFromSqlTexts } = require('../security/schemaInventory');

const registry = JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'security', 'dataClassificationRegistry.json'), 'utf8'));

describe('checked-in registry', () => {
  test('agrees with the live migrations (CI gate logic)', () => {
    expect(verifyRegistry(registry)).toEqual([]);
  });

  test('known sensitive columns carry honest classes', () => {
    expect(registry.tables['public.users'].email[0]).toBe('S2');
    expect(registry.tables['public.users'].totp_secret.slice(0, 2)).toEqual(['S1', 'encrypted']);
    expect(registry.tables['public.businesses'].ein[0]).toBe('S2');
    expect(registry.tables['public.messages'].content[0]).toBe('S2');
    expect(registry.header.summary.jsonbColumns).toBeGreaterThan(100);
    expect(registry.debtBaseline.length).toBeGreaterThan(0);
  });

  test('job creation replay stores only operational references and a non-bearer hashed intent', () => {
    const table = registry.tables['public.job_creation_requests'];
    expect(Object.keys(table).sort()).toEqual([
      'client_id', 'client_request_id', 'created_at', 'job_id', 'match_count', 'notify_count', 'request_hash',
    ]);
    expect(table.request_hash.slice(0, 2)).toEqual(['S3', 'hashed']);
    for (const key of Object.keys(table).filter((key) => key !== 'request_hash')) {
      expect(table[key].slice(0, 2)).toEqual(['O1', 'plaintext-justified']);
    }
    expect(registry.debtBaseline.some((key) => key.startsWith('public.job_creation_requests.'))).toBe(false);
  });

  test('every JSONB column is inventoried with pending key-path status', () => {
    let jsonb = 0;
    for (const columns of Object.values(registry.tables)) {
      for (const entry of Object.values(columns)) {
        if (entry[3] && entry[3].jsonb) {
          jsonb += 1;
          expect(entry[3].keyPathStatus).toBeTruthy();
        }
      }
    }
    expect(jsonb).toBe(registry.header.summary.jsonbColumns);
  });
});

describe('planted-column gate failures', () => {
  const baseSql = [{
    name: '001_test.sql',
    sql: `CREATE TABLE widgets (
      id UUID PRIMARY KEY,
      status VARCHAR(20) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );`,
  }];

  test('planted unclassified column fails the build', () => {
    const reg = buildRegistry(inventoryFromSqlTexts(baseSql));
    const planted = inventoryFromSqlTexts([...baseSql, {
      name: '002_planted.sql',
      sql: 'ALTER TABLE widgets ADD COLUMN secret_note TEXT;',
    }]);
    const failures = verifyRegistry(reg, planted);
    expect(failures.some((f) => f.includes('unclassified column public.widgets.secret_note'))).toBe(true);
  });

  test('planted unencrypted S2 column fails even when classified', () => {
    const withEmail = [...baseSql, {
      name: '002_planted.sql',
      sql: 'ALTER TABLE widgets ADD COLUMN contact_email VARCHAR(255);',
    }];
    const inventory = inventoryFromSqlTexts(withEmail);
    const reg = buildRegistry(inventoryFromSqlTexts(baseSql));
    // Classify it in the registry but do not baseline the debt: the
    // ratchet must still refuse a new plaintext S2 column.
    reg.tables['public.widgets'].contact_email = ['S2', 'plaintext-debt', 'phase2-contact'];
    const failures = verifyRegistry(reg, inventory);
    expect(failures.some((f) => f.includes('new plaintext S2 column public.widgets.contact_email'))).toBe(true);
  });

  test('planted JSONB column without key-path flag fails', () => {
    const withJsonb = [...baseSql, {
      name: '002_planted.sql',
      sql: 'ALTER TABLE widgets ADD COLUMN payload JSONB;',
    }];
    const inventory = inventoryFromSqlTexts(withJsonb);
    const reg = buildRegistry(inventoryFromSqlTexts(baseSql));
    reg.tables['public.widgets'].payload = ['S3', 'encrypted', 'test'];
    const failures = verifyRegistry(reg, inventory);
    expect(failures.some((f) => f.includes('JSONB column public.widgets.payload'))).toBe(true);
  });

  test('classification rules: secrets, PII, operational identifiers', () => {
    expect(classifyColumn('public.users', 'email_verify_token', 'varchar (255)').class).toBe('S1');
    expect(classifyColumn('public.users', 'phone', 'varchar (20)').class).toBe('S2');
    expect(classifyColumn('public.orders', 'total_cents', 'bigint').class).toBe('O1');
    expect(classifyColumn('public.orders', 'user_id', 'uuid').class).toBe('O1');
    expect(classifyColumn('public.orders', 'status', 'varchar (20)').class).toBe('O1');
  });
});
