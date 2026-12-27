// Dec 2 audit batch (B14, D-1110): the Media locale pack is scoped to the
// five shipped locales (en, es, fr, ht, ar). The 21 keys below — admin nav
// entries and the admin restaurant-media-flags copy — are NOT translated
// into the 15 non-shipped locales.
// That is the approved scope, not a gap: the runtime falls back to the
// English value (fallbackLng 'en' in src/i18n/index.js), so a non-shipped
// locale renders English copy, never a raw key or a blank.
//
// 2026-12-25 (Emile): the 14 Media SEO keys (seoRoute.media*) were lifted
// out of this carve-out and translated into all 15 locales with the rest
// of the seoRoute namespace, so 'seoRoute.media' no longer appears in
// PACK_PREFIXES. The admin flags keys remain scoped as decided in D-1110.
//
// This test pins both halves of the decision:
//  1. every pack key is present and non-empty in all five shipped locales;
//  2. in a non-shipped locale the same keys resolve to the English value
//     through the fallback (verified against the real i18next package and
//     the real catalog files, not a stubbed t()).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const i18next = require('i18next');

const root = path.dirname(fileURLToPath(import.meta.url));
const SHIPPED = ['en', 'es', 'fr', 'ht', 'ar'];
const NON_SHIPPED_SAMPLE = 'bn';
const PACK_PREFIXES = [
  'adminNav.mediaFlags',
  'adminNav.restaurantMediaFlags',
  'adminRestaurantMediaFlags.',
];

function flatten(obj, prefix = '') {
  const out = {};
  for (const [key, value] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object') Object.assign(out, flatten(value, full));
    else out[full] = value;
  }
  return out;
}

function catalog(language) {
  return flatten(JSON.parse(readFileSync(path.join(root, '..', 'src', 'locales', `${language}.json`), 'utf8')));
}

const english = catalog('en');
const packKeys = Object.keys(english).filter((key) =>
  PACK_PREFIXES.some((prefix) => key.startsWith(prefix)),
);

test('media locale pack is present in all five shipped locales', () => {
  // The original audit counted 35 keys. Phase 6 added six explicit
  // localized labels for the restaurant-media review queue (41), and the
  // 2026-12-25 carve-out lift moved the 14 seoRoute.media* keys out,
  // leaving 27. If the pack grows or shrinks, the count below must be
  // updated deliberately, not silently.
  assert.equal(packKeys.length, 27, `expected 27 media pack keys, found ${packKeys.length}: ${packKeys.join(', ')}`);
  for (const key of ['statusLabel','statusLabels.open','statusLabels.resolved','statusLabels.dismissed','statusLabels.hidden','statusLabels.visible']) {
    assert.ok(packKeys.includes(`adminRestaurantMediaFlags.${key}`), key);
  }
  for (const language of SHIPPED) {
    const values = catalog(language);
    const missing = packKeys.filter(
      (key) => typeof values[key] !== 'string' || values[key].trim() === '',
    );
    assert.deepEqual(missing, [], `${language} is missing media pack keys: ${missing.join(', ')}`);
  }
});

test('a non-shipped locale falls back to the English media copy', async () => {
  const instance = i18next.createInstance();
  await instance.init({
    lng: NON_SHIPPED_SAMPLE,
    fallbackLng: 'en',
    resources: {
      en: { translation: english },
      [NON_SHIPPED_SAMPLE]: { translation: catalog(NON_SHIPPED_SAMPLE) },
    },
    interpolation: { escapeValue: false },
  });
  for (const key of packKeys) {
    const resolved = instance.t(key);
    assert.equal(resolved, english[key], `${NON_SHIPPED_SAMPLE} should fall back to English for ${key}`);
    assert.notEqual(resolved, key, `${key} must never render as a raw key`);
  }
  // And a shipped locale still resolves its own translation, so the
  // fallback above is not vacuous: at least one pack key differs from en.
  const spanish = i18next.createInstance();
  await spanish.init({
    lng: 'es',
    fallbackLng: 'en',
    resources: { en: { translation: english }, es: { translation: catalog('es') } },
    interpolation: { escapeValue: false },
  });
  const translated = packKeys.filter((key) => spanish.t(key) !== english[key]);
  assert.ok(translated.length > 0, 'expected at least one media pack key translated in es');
});
