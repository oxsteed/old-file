'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { blindIndex, blindIndexKeySource, PURPOSES, messageWordBlindIndexes } = require('../utils/blindIndex');
const activation = require('../security/blindIndexGenerationActivation');
const { LEGACY_GENERATION_ID, createBlindIndexGenerationContext, testOnly } = require('../security/blindIndexGeneration');

const fixtureLegacy = 'a1'.repeat(32);
const fixtureDedicated = 'b2'.repeat(32);
const fixtureNext = 'c3'.repeat(32);
const fixtureGeneration = 'bi-fixture-2';
const valid = {
  ENCRYPTION_KEY: fixtureLegacy,
  OXSTEED_BLIND_INDEX_NEXT_KEY: fixtureNext,
  OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID: fixtureGeneration,
};
const variants = [
  ['derived-from-encryption-key', valid],
  ['dedicated', { ...valid, OXSTEED_BLIND_INDEX_KEY: fixtureDedicated }],
  ['dedicated', { ...valid, ENCRYPTION_KEY: undefined, OXSTEED_BLIND_INDEX_KEY: 'b2'.repeat(48) }],
];
const index = (context, purpose, kind, value) => context.indexPair(purpose, kind, value);

describe('source-disabled blind-index generation foundation', () => {
  test('candidate keys do not activate any product writer or reader', () => {
    expect(activation).toEqual({ candidateGenerationEnabled: false });
    expect(Object.isFrozen(activation)).toBe(true);
    expect(() => createBlindIndexGenerationContext({
      env: { ...valid, OXSTEED_BLIND_INDEX_GENERATION_ENABLED: 'true' },
    })).toThrow(expect.objectContaining({ code: 'blind_index_candidate_generation_inactive' }));
    const compose = fs.readFileSync(path.join(__dirname, '../..', 'docker-compose.coolify.yml'), 'utf8');
    expect(compose).not.toContain('OXSTEED_BLIND_INDEX_NEXT_KEY');
    expect(compose).not.toContain('OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID');
  });

  test.each(variants)('existing %s behavior remains byte-for-byte independent of candidate settings', (_source, env) => {
    const without = { ...env };
    delete without.OXSTEED_BLIND_INDEX_NEXT_KEY;
    delete without.OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID;
    const generation = testOnly.createContext(env);
    for (const purpose of PURPOSES) {
      const input = ' Synthetic Équality ';
      const pair = index(generation, purpose, 'generic', input);
      const expected = blindIndex(purpose, 'generic', input, without);
      expect(blindIndex(purpose, 'generic', input, env)).toBe(expected);
      expect(pair.legacy).toEqual({ generationId: LEGACY_GENERATION_ID, index: expected });
      expect(pair.candidate.generationId).toBe(fixtureGeneration);
      expect(pair.candidate.index).toMatch(/^[0-9a-f]{64}$/);
      expect(pair.candidate.index).not.toBe(expected);
    }
    expect(blindIndexKeySource(env)).toBe(_source);
    expect(generation.keyProof().legacyRootSource).toBe(_source);
    expect(messageWordBlindIndexes('fixture words', 'fixture-thread', env))
      .toEqual(messageWordBlindIndexes('fixture words', 'fixture-thread', without));
  });

  test('candidate generation is cryptographically bound to ID and purpose', () => {
    const a = testOnly.createContext(valid);
    const b = testOnly.createContext({ ...valid, OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID: 'bi-fixture-3' });
    const value = 'identical fixture';
    expect(index(a, 'contact-email', 'generic', value).legacy).toEqual(index(b, 'contact-email', 'generic', value).legacy);
    expect(index(a, 'contact-email', 'generic', value).candidate.index).not.toBe(index(b, 'contact-email', 'generic', value).candidate.index);
    expect(index(a, 'contact-email', 'generic', value).candidate.index).not.toBe(index(a, 'contact-phone', 'generic', value).candidate.index);
    expect(a.keyProof().legacyProbe).toBe(b.keyProof().legacyProbe);
    expect(a.keyProof().candidateProbe).not.toBe(b.keyProof().candidateProbe);
    expect(a.keyProof()).toEqual(testOnly.createContext({ ...valid }).keyProof());
  });

  test.each([
    ['contact-email', 'email', ' Fixture+tag@Example.INVALID ', 'fixture+tag@example.invalid', 'fixture@example.invalid'],
    ['contact-phone', 'phone', '+1 (555) 010-0000', '+15550100000', '15550100000'],
    ['identity-name', 'name', '  Émile   Fixture  ', 'emile fixture', 'emile other'],
    ['identity-tax', 'identifier', 'AB-12 34', 'ab1234', 'ab1235'],
    ['vehicle-plate', 'identifier', 'XY-21', 'xy21', 'xy22'],
    ['background', 'opaque_id', 'Ab C', 'Ab C', 'ab c'],
  ])('successor %s retains the original %s equality semantics', (purpose, kind, input, equal, different) => {
    const ctx = testOnly.createContext(valid);
    expect(index(ctx, purpose, kind, input)).toEqual(index(ctx, purpose, kind, equal));
    expect(index(ctx, purpose, kind, input).candidate.index).not.toBe(index(ctx, purpose, kind, different).candidate.index);
  });

  test('null, empty and opaque-empty semantics stay distinct', () => {
    const ctx = testOnly.createContext(valid);
    for (const value of [null, undefined, '', '   ']) {
      const pair = index(ctx, 'contact-email', 'email', value);
      expect(pair.legacy.index).toBeNull();
      expect(pair.candidate.index).toBeNull();
    }
    expect(index(ctx, 'background', 'opaque_id', null).candidate.index).toBeNull();
    expect(index(ctx, 'background', 'opaque_id', '').candidate.index).toMatch(/^[0-9a-f]{64}$/);
    expect(index(ctx, 'background', 'opaque_id', '').candidate.index).not.toBe(index(ctx, 'background', 'opaque_id', ' ').candidate.index);
    expect(() => index(ctx, 'not-a-purpose', 'email', null)).toThrow('Blind-index generation unavailable');
    expect(() => index(ctx, 'contact-email', 'constructor', '')).toThrow('Blind-index generation unavailable');
  });

  test.each([
    [{ ...valid, OXSTEED_BLIND_INDEX_NEXT_KEY: undefined }, 'blind_index_next_key_invalid'],
    [{ ...valid, OXSTEED_BLIND_INDEX_NEXT_KEY: 'junk' }, 'blind_index_next_key_invalid'],
    [{ ...valid, OXSTEED_BLIND_INDEX_NEXT_KEY: '00'.repeat(31) }, 'blind_index_next_key_invalid'],
    [{ ...valid, OXSTEED_BLIND_INDEX_NEXT_KEY: '00'.repeat(33) }, 'blind_index_next_key_invalid'],
    [{ ...valid, OXSTEED_BLIND_INDEX_NEXT_KEY: '00'.repeat(32) }, 'blind_index_next_key_invalid'],
    [{ ...valid, OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID: undefined }, 'blind_index_next_generation_invalid'],
    [{ ...valid, OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID: 'legacy-unversioned' }, 'blind_index_next_generation_invalid'],
    [{ ...valid, OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID: 'bi-legacy' }, 'blind_index_next_generation_invalid'],
    [{ ...valid, OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID: 'bi-legacy-unversioned' }, 'blind_index_next_generation_invalid'],
    [{ ...valid, OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID: 'bi-FIXTURE' }, 'blind_index_next_generation_invalid'],
    [{ ...valid, OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID: 'bi-' + 'a'.repeat(62) }, 'blind_index_next_generation_invalid'],
    [{ ...valid, ENCRYPTION_KEY: undefined }, 'blind_index_legacy_root_invalid'],
    [{ ...valid, OXSTEED_BLIND_INDEX_KEY: 'bad-active-key' }, 'blind_index_legacy_root_invalid'],
    [{ ...valid, OXSTEED_BLIND_INDEX_NEXT_KEY: fixtureLegacy.toUpperCase() }, 'blind_index_next_key_reused'],
    [{ ...valid, OXSTEED_BLIND_INDEX_KEY: fixtureDedicated, OXSTEED_BLIND_INDEX_NEXT_KEY: fixtureDedicated }, 'blind_index_next_key_reused'],
    [{ ...valid, OXSTEED_BLIND_INDEX_KEY: fixtureDedicated, OXSTEED_BLIND_INDEX_NEXT_KEY: fixtureLegacy }, 'blind_index_next_key_reused'],
  ])('invalid fixture %#: fail closed with a non-secret error code', (env, code) => {
    expect(() => testOnly.createContext(env)).toThrow(expect.objectContaining({
      message: 'Blind-index generation unavailable', code,
    }));
  });

  test('proof reports only fixed public probes, pins both roots, and never returns keys', () => {
    const env = { ...valid, OXSTEED_BLIND_INDEX_KEY: fixtureDedicated };
    const ctx = testOnly.createContext(env);
    const proof = ctx.keyProof();
    const pair = index(ctx, 'contact-email', 'email', 'fixture@example.invalid');
    expect(Object.keys(proof).sort()).toEqual([
      'candidateGenerationId', 'candidateProbe', 'legacyGenerationId', 'legacyProbe', 'legacyRootSource',
    ]);
    expect(proof.legacyProbe).toMatch(/^[0-9a-f]{64}$/);
    expect(proof.candidateProbe).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(proof)).not.toContain(fixtureLegacy);
    expect(JSON.stringify(proof)).not.toContain(fixtureDedicated);
    expect(JSON.stringify(proof)).not.toContain(fixtureNext);
    env.OXSTEED_BLIND_INDEX_KEY = 'd4'.repeat(32);
    env.OXSTEED_BLIND_INDEX_NEXT_KEY = 'e5'.repeat(32);
    env.OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID = 'bi-changed';
    expect(ctx.keyProof()).toEqual(proof);
    expect(index(ctx, 'contact-email', 'email', 'fixture@example.invalid')).toEqual(pair);
    expect(Object.isFrozen(ctx)).toBe(true);
    expect(Object.isFrozen(proof)).toBe(true);
    expect(() => testOnly.createContext(process.env)).toThrow(expect.objectContaining({ code: 'blind_index_synthetic_environment_required' }));
  });
});
