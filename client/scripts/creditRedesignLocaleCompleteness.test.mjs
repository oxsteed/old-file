import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Email-audit batch C1 + C11 (D-1026, D-1027): Credit copy is scoped to the
// five shipped locales. The five carry every redesign.* key; the other
// fifteen carry none, so those keys resolve through the i18next English
// fallback (fallbackLng 'en' in client/src/i18n/index.js) instead of being
// filled per locale. A partial fill in any of the fifteen is a deliberate,
// test-updating decision, not silent drift.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const localesDir = path.join(root, 'src/i18n/locales');

function flatten(value, prefix = '') {
  return Object.entries(value).flatMap(([key, child]) => {
    const next = prefix ? `${prefix}.${key}` : key;
    return child && typeof child === 'object' ? flatten(child, next) : [next];
  });
}

const readKeys = (locale) => new Set(flatten(JSON.parse(readFileSync(path.join(localesDir, locale, 'credit.json'), 'utf8'))));

test('the five shipped locales carry the complete redesign surface', () => {
  const shipped = ['en', 'es', 'fr', 'ht', 'ar'];
  const expected = [...readKeys('en')].filter((key) => key.startsWith('redesign.'));
  assert.ok(expected.length >= 60, `expected a complete redesign surface, found ${expected.length} keys`);
  for (const locale of shipped.slice(1)) {
    const keys = readKeys(locale);
    for (const key of expected) {
      assert.ok(keys.has(key), `${locale} is missing redesign key ${key}`);
    }
  }
  const en = JSON.parse(readFileSync(path.join(localesDir, 'en', 'credit.json'), 'utf8'));
  for (const locale of shipped) {
    const credit = JSON.parse(readFileSync(path.join(localesDir, locale, 'credit.json'), 'utf8'));
    for (const key of expected) {
      const value = key.split('.').reduce((obj, part) => obj?.[part], credit);
      assert.equal(typeof value, 'string', `${locale}.${key} is not a string`);
      assert.ok(value.trim().length > 0, `${locale}.${key} is empty`);
    }
  }
  assert.ok(en.redesign);
});

test('the other fifteen locales carry no redesign keys and fall back to English', () => {
  const shipped = new Set(['en', 'es', 'fr', 'ht', 'ar']);
  const others = readdirSync(localesDir).filter((name) => !shipped.has(name));
  assert.equal(others.length, 15, `expected 15 non-shipped locales, found ${others.length}: ${others.join(', ')}`);
  for (const locale of others) {
    const keys = readKeys(locale);
    const redesign = [...keys].filter((key) => key.startsWith('redesign.'));
    assert.deepEqual(redesign, [], `${locale} carries redesign keys; Credit copy is scoped to the five shipped locales (D-1026)`);
  }
});
