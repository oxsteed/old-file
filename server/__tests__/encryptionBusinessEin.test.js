'use strict';
/**
 * Encryption Phase 2 identity-tax slice gate (D-2447..D-2450):
 * businesses.ein field encryption + blind index + last-4, serializer and
 * audit-JSONB stripping, sweeper registration, and the message word
 * blind index (spec 7/9.1 design primitive). No database: the sweeper
 * conversion itself is exercised through its guarded-update contract in
 * source assertions, matching the remainder checkpoint pattern.
 */
const fs = require('fs');
const path = require('path');
const {
  encryptEin, decryptEin, einBlindIndex, einOnFile, einValidationError,
  stripEinFields, normalizeEinInput,
} = require('../security/businessEin');
const { messageWordTokens, messageWordBlindIndexes } = require('../utils/blindIndex');
const { classifyJsonbKey } = require('../security/jsonbClassification');
const { withBusinessCapabilities } = require('../services/businessCategories');
const { ENCRYPTED_COLUMNS } = require('../security/encryptedColumns');

const ENV = {
  ENCRYPTION_KEY: 'b'.repeat(64),
  OXSTEED_BLIND_INDEX_KEY: 'a'.repeat(64),
};
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

describe('business EIN encryption (spec 6.1 + 7)', () => {
  test('round-trips through v2 ciphertext bound to the business id', () => {
    const cols = encryptEin(42, '12-3456789', ENV);
    expect(cols.ein_encrypted).toMatch(/^v2\.tax-/);
    expect(cols.ein_encrypted).not.toContain('3456789');
    expect(cols.ein_last4).toBe('6789');
    expect(decryptEin({ id: 42, ...cols }, ENV)).toBe('12-3456789');
    // AAD transplant to another business row fails authentication.
    expect(() => decryptEin({ id: 43, ...cols }, ENV)).toThrow();
  });

  test('blind index matches across punctuation, separates from ciphertext', () => {
    const cols = encryptEin(42, '12-3456789', ENV);
    expect(cols.ein_blind_index).toMatch(/^[a-f0-9]{64}$/);
    expect(einBlindIndex('123456789', ENV)).toBe(cols.ein_blind_index);
    expect(einBlindIndex(' 12 3456789 ', ENV)).toBe(cols.ein_blind_index);
    expect(einBlindIndex('98-7654321', ENV)).not.toBe(cols.ein_blind_index);
    expect(einBlindIndex('', ENV)).toBeNull();
  });

  test('blank input stores nothing; legacy plaintext dual-reads', () => {
    expect(encryptEin(42, '  ', ENV)).toEqual({
      ein_encrypted: null, ein_blind_index: null, ein_last4: null,
    });
    expect(normalizeEinInput('')).toBeNull();
    expect(decryptEin({ id: 1, ein: '12-3456789' }, ENV)).toBe('12-3456789');
    expect(einOnFile({ ein: '12-3456789' })).toBe(true);
    expect(einOnFile({ ein_encrypted: 'v2.x' })).toBe(true);
    expect(einOnFile({})).toBe(false);
  });

  test('fails closed without keys instead of storing plaintext', () => {
    expect(() => encryptEin(42, '12-3456789', {})).toThrow();
  });

  test('validation is global-first shape only, no country format assumed', () => {
    expect(einValidationError('12-3456789')).toBeNull();
    expect(einValidationError('HT-123456')).toBeNull();
    expect(einValidationError('')).toBeNull();
    expect(einValidationError('x'.repeat(21))).toMatch(/20 characters/);
    expect(einValidationError('12;DROP')).toMatch(/may only contain/);
    expect(einValidationError('12')).toMatch(/at least 4/);
  });

  test('serializer and audit stripping expose last-4/on-file only', () => {
    const row = {
      id: 42, business_name: 'Acme', ein: '12-3456789',
      ein_encrypted: 'v2.secret', ein_blind_index: 'f'.repeat(64), ein_last4: '6789',
    };
    for (const out of [stripEinFields(row), withBusinessCapabilities(row)]) {
      expect(out.ein).toBeUndefined();
      expect(out.ein_encrypted).toBeUndefined();
      expect(out.ein_blind_index).toBeUndefined();
      expect(out.ein_last4).toBe('6789');
      expect(out.ein_on_file).toBe(true);
      expect(JSON.stringify(out)).not.toContain('3456789');
    }
    // Legacy row without last4 derives it; precomputed list flag survives.
    expect(stripEinFields({ ein: '12-3456789' }).ein_last4).toBe('6789');
    expect(stripEinFields({ ein_last4: '6789', ein_on_file: true }).ein_on_file).toBe(true);
    // Rows that never loaded tax-id columns get no invented false state.
    expect(stripEinFields({ id: 1 })).toEqual({ id: 1 });
    // The stripped audit snapshot carries no S2 ein key (spec 8).
    expect(classifyJsonbKey('ein').class).toBe('S2');
    expect(Object.keys(stripEinFields(row))).not.toContain('ein');
  });

  test('writers never persist plaintext; sweeper and registry are wired', () => {
    const controller = read('controllers/businessController.js');
    expect(controller).not.toContain('ein || null');
    expect(controller).not.toContain('COALESCE($3, ein)');
    expect(controller).toContain('stripEinFields(createdBusiness)');
    expect(controller).toContain('stripEinFields(published)');
    const sweeper = read('services/encryptionRotationSweeper.js');
    expect(sweeper).toContain('businessEin');
    expect(sweeper).toContain('WHERE id = $4 AND ein = $5');
    expect(ENCRYPTED_COLUMNS).toContainEqual(expect.objectContaining({
      table: 'public.businesses', column: 'ein_encrypted', purpose: 'tax', bindingColumn: 'id',
    }));
    const registry = require('../security/dataClassificationRegistry.json');
    const biz = registry.tables['public.businesses'];
    expect(biz.ein_encrypted[1]).toBe('encrypted');
    expect(biz.ein_blind_index[1]).toBe('hashed');
    expect(biz.ein[1]).toBe('plaintext-debt'); // honest until swept + dropped
    const migration = read('migrations/20261221224500_business_ein_encryption.sql');
    expect(migration).toContain('ein_encrypted');
    expect(migration).not.toMatch(/UPDATE\s+public\.businesses\s+SET\s+ein\s*=/i);
  });
});

describe('message word blind index (spec 7 + 9.1, D-2449)', () => {
  test('tokenizes, folds diacritics, drops stopwords, dedupes', () => {
    expect(messageWordTokens('The Café café ORDER, order! for you'))
      .toEqual(['cafe', 'order']);
    expect(messageWordTokens('')).toEqual([]);
    expect(messageWordTokens(null)).toEqual([]);
  });

  test('indexes are scoped: same word, different thread, unrelated index', () => {
    const a = messageWordBlindIndexes('delivery tomorrow', 'thread-1', ENV);
    const b = messageWordBlindIndexes('delivery tomorrow', 'thread-2', ENV);
    const query = messageWordBlindIndexes('Delivery', 'thread-1', ENV);
    expect(a).toHaveLength(2);
    expect(a[0]).toMatch(/^[a-f0-9]{64}$/);
    expect(a).not.toEqual(b);
    expect(a).toContain(query[0]); // query side matches write side in scope
    expect(b).not.toContain(query[0]);
  });

  test('unscoped or unkeyed word indexes fail closed', () => {
    expect(() => messageWordBlindIndexes('hello world', null, ENV)).toThrow(/scope/);
    expect(() => messageWordBlindIndexes('hello world', 'thread-1', {})).toThrow(/fail closed/);
  });
});
