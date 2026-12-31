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

  test('reviewed public taxonomy and narrow operational fields do not exempt mixed private data', () => {
    const reviewed = [
      'categories.category_group', 'categories.icon', 'categories.name', 'categories.slug',
      'credit_sanctions_list_sources.authority', 'credit_sanctions_list_sources.display_name',
      'credit_sanctions_list_sources.format', 'credit_sanctions_list_versions.ingested_via',
      'credit_sanctions_list_names.strength', 'direct_catalog_categories.icon_key',
      'direct_catalog_tools.icon_key', 'direct_catalog_services.available_days',
      'direct_catalog_tools.available_days',
    ];
    const retained = [
      'credit_sanctions_list_entries.primary_name', 'credit_sanctions_list_entries.birth_dates',
      'credit_sanctions_list_entries.countries', 'credit_sanctions_list_entries.programs',
      'credit_sanctions_list_entries.remarks', 'credit_sanctions_list_names.name',
      'credit_sanctions_list_names.normalized', 'credit_sanctions_list_deltas.normalized',
      'credit_sanctions_custom_entries.primary_name', 'credit_sanctions_custom_entries.legal_basis',
      'credit_sanctions_screening_matches.query_name', 'credit_sanctions_screening_matches.matched_name',
      'credit_sanctions_list_sources.url', 'credit_sanctions_list_sources.aux_url',
      'credit_sanctions_list_sources.last_error', 'credit_sanctions_list_versions.sha256',
      'direct_catalog_categories.name_i18n', 'direct_catalog_tools.name_i18n',
      'direct_catalog_tools.description_i18n', 'direct_catalog_tools.slug',
      'direct_catalog_services.service_area', 'direct_catalog_services.paused_reason',
      'direct_catalog_services.availability_days', 'direct_catalog_tools.availability_days',
      'categories.suggested_reqs', 'business_staff_availability.notes',
      'knowledge_base_categories.category_name', 'budget_categories.category',
    ];
    for (const key of reviewed) {
      const [table, column] = key.split('.');
      expect(registry.tables['public.' + table][column].slice(0, 2)).toEqual(['O1', 'plaintext-justified']);
      expect(registry.debtBaseline).not.toContain('public.' + key);
    }
    for (const key of retained) {
      const [table, column] = key.split('.');
      expect(registry.tables['public.' + table][column][1]).toBe('plaintext-debt');
      expect(registry.debtBaseline).toContain('public.' + key);
    }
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

  test('printed credit stores identity data encrypted and terminal/PIN credentials hashed with no new plaintext debt', () => {
    const editions=registry.tables['public.credit_print_editions'];
    const terminals=registry.tables['public.credit_print_terminals'];
    expect(editions.profile_cipher.slice(0,2)).toEqual(['S2','encrypted']);
    expect(editions.pin_hash.slice(0,2)).toEqual(['S1','hashed']);
    expect(terminals.pad_hash.slice(0,2)).toEqual(['S1','hashed']);
    expect(registry.tables['public.credit_print_terminal_pad_digests'].pad_hash.slice(0,2)).toEqual(['S1','hashed']);
    expect(terminals.reserve_caps.slice(0,2)).toEqual(['O1','plaintext-justified']);
    expect(terminals.reserve_caps[3]).toEqual({jsonb:true,keyPathStatus:'classified-closed-currency-limit-keys'});
    expect(registry.debtBaseline.filter(key=>key.startsWith('public.credit_print_'))).toEqual([]);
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
