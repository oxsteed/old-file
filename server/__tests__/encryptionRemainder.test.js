'use strict';
/**
 * Encryption remainder checkpoint gate (D-2380..D-2382): blind index
 * primitive, JSONB key-path strict gate, and the remainder registry
 * derived from the classification registry. The registry assertions are
 * the ratchet: a new phase tag without a remainder entry, or debt that
 * no longer sums to the frozen baseline, fails here.
 */
const { blindIndex, blindIndexKeySource } = require('../utils/blindIndex');
const {
  classifyJsonbKey, classifyJsonbValue, assertJsonbWriteAllowed,
} = require('../security/jsonbClassification');
const { REMAINDER_PHASES, summarizeRemainder } = require('../security/encryptionRemainder');

const TEST_ENV = { OXSTEED_BLIND_INDEX_KEY: 'a'.repeat(64) };

describe('blind index (spec section 7)', () => {
  test('deterministic, normalized, purpose-separated', () => {
    const a = blindIndex('contact-email', 'email', '  Alice@Example.COM ', TEST_ENV);
    const b = blindIndex('contact-email', 'email', 'alice@example.com', TEST_ENV);
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(a).toBe(b);
    expect(blindIndex('identity-name', 'email', 'alice@example.com', TEST_ENV)).not.toBe(a);
    expect(blindIndex('contact-phone', 'phone', '+1 (555) 010-2030', TEST_ENV))
      .toBe(blindIndex('contact-phone', 'phone', '+15550102030', TEST_ENV));
    expect(blindIndex('identity-name', 'name', '  José   María ', TEST_ENV))
      .toBe(blindIndex('identity-name', 'name', 'jose maria', TEST_ENV));
    expect(blindIndex('identity-tax', 'identifier', '12-3456789', TEST_ENV))
      .toBe(blindIndex('identity-tax', 'identifier', '123456789', TEST_ENV));
  });

  test('null and empty index as null, never a shared empty hash', () => {
    expect(blindIndex('contact-email', 'email', null, TEST_ENV)).toBeNull();
    expect(blindIndex('contact-email', 'email', '   ', TEST_ENV)).toBeNull();
  });

  test('fails closed with no key, unknown purpose, or malformed dedicated key', () => {
    expect(() => blindIndex('contact-email', 'email', 'a@b.c', {})).toThrow(/fail closed/);
    expect(() => blindIndex('nope', 'email', 'a@b.c', TEST_ENV)).toThrow(/unknown blind index purpose/);
    expect(() => blindIndex('contact-email', 'email', 'a@b.c', { OXSTEED_BLIND_INDEX_KEY: 'short' }))
      .toThrow(/at least 32 bytes/);
    expect(blindIndexKeySource(TEST_ENV)).toBe('dedicated');
    expect(blindIndexKeySource({ ENCRYPTION_KEY: 'b'.repeat(64) })).toBe('derived-from-encryption-key');
    expect(blindIndexKeySource({})).toBe('unavailable');
  });
});

describe('JSONB key-path classification (spec section 8)', () => {
  test('classifies secret, sensitive, personal, operational, unknown keys', () => {
    expect(classifyJsonbKey('refresh_token').class).toBe('S1');
    expect(classifyJsonbKey('token_hash').protection).toBe('hashed');
    expect(classifyJsonbKey('customer_email').class).toBe('S2');
    expect(classifyJsonbKey('delivery_address').class).toBe('S2');
    expect(classifyJsonbKey('note').class).toBe('S3');
    expect(classifyJsonbKey('status').class).toBe('O1');
    expect(classifyJsonbKey('mystery_blob').class).toBe('UNCLASSIFIED');
  });

  test('walks nested objects and arrays with bounded paths', () => {
    const paths = [...classifyJsonbValue({ items: [{ email: 'a@b.c' }], status: 'ok' }).keys()];
    expect(paths).toContain('items[].email');
    expect(paths).toContain('status');
  });

  test('strict write gate rejects S1, unclassified, and unencrypted S2/S3', () => {
    expect(() => assertJsonbWriteAllowed({ api_key: 'x' })).toThrow(/S1 secret/);
    expect(() => assertJsonbWriteAllowed({ mystery_blob: 1 })).toThrow(/unclassified/);
    expect(() => assertJsonbWriteAllowed({ customer_email: 'a@b.c' })).toThrow(/must be encrypted/);
    expect(() => assertJsonbWriteAllowed(
      { customer_email: 'v2.ciphertext', status: 'ok', token_hash: 'abc' },
      { encryptedPaths: ['customer_email'] },
    )).toThrow(/declarations are not authentication/);
    const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
    const {encryptStrictJsonbPayload}=require('../security/jsonbStrictEncryption');
    const env={OXSTEED_KEK:'31'.repeat(32)};
    env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));
    const context={table:'public.fixture',column:'detail',rowId:'fixture-1'};
    const stored=encryptStrictJsonbPayload({customer_email:'example@example.invalid',status:'ok'},context,env);
    expect(assertJsonbWriteAllowed(stored,context,env)).toBe(true);
    expect(() => assertJsonbWriteAllowed({token_hash:'abc'})).toThrow(/lacks reviewed proof/);
  });
});

describe('encryption remainder registry (spec sections 6-12)', () => {
  const summary = summarizeRemainder();

  test('every debt column is tagged to a named remainder phase', () => {
    expect(summary.totals.untaggedDebtColumns).toBe(0);
    expect(summary.untaggedDebt).toEqual([]);
    const phaseDebt = summary.phases.reduce((sum, p) => sum + p.debtColumns, 0);
    expect(phaseDebt).toBe(summary.totals.plaintextDebtColumns);
    expect(summary.totals.plaintextDebtColumns).toBeGreaterThan(0);
  });

  test('phases are ordered, unique, and carry spec section plus acceptance', () => {
    const ids = REMAINDER_PHASES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    const orders = REMAINDER_PHASES.map((p) => p.order);
    expect([...orders].sort((a, b) => a - b)).toEqual(orders);
    for (const phase of REMAINDER_PHASES) {
      expect(phase.specSection).toBeTruthy();
      expect(phase.acceptance.length).toBeGreaterThan(20);
    }
    // Message, JSONB, backup, transport, and upload remainders are named.
    for (const id of ['phase-messages', 'phase-jsonb', 'phase3-backups', 'phase4-hashing', 'phase5-uploads']) {
      expect(ids).toContain(id);
    }
  });

  test('verified legal-identity DOB remains S3 debt counted in the identity/tax phase', () => {
    const registry = require('../security/dataClassificationRegistry.json');
    const entry = registry.tables['public.identity_verifications'].verified_dob;
    expect(entry.slice(0, 2)).toEqual(['S3', 'plaintext-debt']);
    expect(registry.debtBaseline).toContain('public.identity_verifications.verified_dob');
    const exact = summarizeRemainder({
      tables: { 'public.identity_verifications': { verified_dob: entry } },
    });
    expect(exact.totals.plaintextDebtColumns).toBe(1);
    expect(exact.untaggedDebt).toEqual([]);
    expect(exact.phases.find(p => p.id === 'phase2-identity-tax')).toMatchObject({
      debtColumns: 1, byClass: { S3: 1 },
    });
  });

  test('planted untagged debt is reported, not silently dropped', () => {
    const planted = summarizeRemainder({
      header: { summary: {} },
      tables: { 'public.t': { c: ['S2', 'plaintext-debt', 'no phase tag here'] } },
    });
    expect(planted.totals.untaggedDebtColumns).toBe(1);
    expect(planted.untaggedDebt).toEqual(['public.t.c']);
  });
});
