import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const languages = ['en', 'es', 'fr', 'ht', 'ar'];
const sources = ['terms', 'privacy', 'privacy/next'];
function isSegment(segment) {
  if (typeof segment === 'string') return true;
  if (!segment || typeof segment !== 'object' || Array.isArray(segment)) return false;
  if ('mailto' in segment) return typeof segment.mailto === 'string' && segment.mailto.length > 0;
  if ('routeLink' in segment) return typeof segment.routeLink?.to === 'string' && typeof segment.routeLink?.label === 'string';
  return typeof segment.strong === 'string';
}
for (const source of sources) {
  test(`${source}: localized legal rich-text segments cannot crash the document reader`, () => {
    for (const lang of languages) {
      const file = `${source}/${lang}.content.json`;
      const content = JSON.parse(readFileSync(new URL(`../src/locales/${file}`,import.meta.url)));
      let legacyNulls = 0;
      function walk(value, location) {
        if (!value || typeof value !== 'object') return;
        for (const [key, child] of Object.entries(value)) {
          const where = `${location}.${key}`;
          if (key === 'segments') {
            assert.ok(Array.isArray(child) && child.every((segment,i) => {
              if (isSegment(segment)) return true;
              const knownPlaceholder = source.startsWith('privacy') && ['es','fr','ht'].includes(lang)
                && where.startsWith('content.sections.11.') && segment === null && i === child.length - 1
                && child[i-1]?.mailto === 'legal@oxsteed.com';
              if (knownPlaceholder) legacyNulls++;
              return knownPlaceholder;
            }), `${file}:${where} invalid rich-text segment`);
          }
          if (key === 'items') {
            assert.ok(Array.isArray(child) && child.every(row => Array.isArray(row) && row.every(isSegment)), `${file}:${where} invalid list segment`);
          }
          walk(child, where);
        }
      }
      walk(content, 'content');
      assert.equal(legacyNulls, source.startsWith('privacy') && ['es','fr','ht'].includes(lang) ? 1 : 0, `${file}: unexpected legacy policy placeholders`);
    }
  });
}
