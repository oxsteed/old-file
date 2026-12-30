// Real i18next bootstrap, not a recreation. Node's JSON loader is adapted
// only to support Vite's implicit JSON default-export semantics.
import { registerHooks } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const [language, mode] = process.argv.slice(2);
const loaded = [];
registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith('file:') && url.endsWith('.json') && url.includes('/src/')) {
      const filename = fileURLToPath(url);
      loaded.push(filename);
      if (mode === 'missing-compact' && /en-fallback-0\.json$/.test(filename)) throw new Error('synthetic stale asset');
      return { format: 'module', shortCircuit: true, source: `export default ${readFileSync(filename, 'utf8')}` };
    }
    return nextLoad(url, context);
  },
});
globalThis.window = { location: { search: `?lang=${language}` } };
globalThis.document = { documentElement: { hasAttribute: () => mode === 'admin' } };
const storage = new Map();
globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };

const { default: i18n, i18nReady, ensureLanguageLoaded } = await import('../src/i18n/index.js');
await i18nReady;
assert.equal(i18n.language, language);
const generated = new URL('../src/locales/generated/', import.meta.url);
const fullEnglish = Object.assign({}, ...readdirSync(generated).filter(name => /^en-\d+\.json$/.test(name)).map(name => JSON.parse(readFileSync(new URL(name, generated), 'utf8'))));
const compactEnglish = Object.assign({}, ...readdirSync(generated).filter(name => /^en-fallback-\d+\.json$/.test(name)).map(name => JSON.parse(readFileSync(new URL(name, generated), 'utf8'))));
const omitted = Object.keys(fullEnglish).filter(key => !Object.hasOwn(compactEnglish, key));
assert.ok(omitted.length > 0, 'current full catalog must have measurable compact coverage');
const names = () => loaded.map(filename => filename.split('/').pop());
const expectedCompact = language !== 'en' && !['admin', 'missing-compact'].includes(mode);
if (expectedCompact) {
  assert.ok(names().includes('en-fallback-0.json'));
  assert.equal(names().some(name => /^en-\d+\.json$/.test(name)), false);
  await ensureLanguageLoaded(language);
  assert.equal(names().some(name => /^en-\d+\.json$/.test(name)), false, 'mounting the initial language does not hydrate full English');
  for (const key of omitted) assert.equal(i18n.getResource('en', 'translation', key), undefined);
  // Overlapping language requests share full-English hydration; only the
  // consumer chooses whether to commit the language after loading.
  await Promise.all([ensureLanguageLoaded('en'), ensureLanguageLoaded('fr'), ensureLanguageLoaded('en')]);
  for (const key of omitted) assert.deepEqual(i18n.getResource('en', 'translation', key), fullEnglish[key]);
  await i18n.changeLanguage('en');
  assert.equal(i18n.language, 'en');
  await i18n.changeLanguage('fr');
  assert.equal(i18n.language, 'fr');
} else {
  assert.ok(names().includes('en-0.json'), 'complete English fallback retained');
  for (const key of omitted) assert.deepEqual(i18n.getResource('en', 'translation', key), fullEnglish[key]);
}
console.log(JSON.stringify({ language, mode, omittedRoots: omitted.length, compactBootstrap: expectedCompact }));
