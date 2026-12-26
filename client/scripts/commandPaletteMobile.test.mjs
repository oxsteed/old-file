import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const navbarSource = () => readFile(
  new URL('../src/components/Navbar.jsx', import.meta.url),
  'utf8',
);
const navbarCss = () => readFile(
  new URL('../src/components/Navbar.css', import.meta.url),
  'utf8',
);

// D-2305 supersedes the D-726 hamburger Search row: the navbar search
// button is the single mobile search entry, and language/theme sit at
// the top of the hamburger menu.
test('mobile search lives in the navbar, not a hamburger row', async () => {
  const source = await navbarSource();
  assert.doesNotMatch(source, /ox-nav-mobile-search/);
  assert.match(source, /className="ox-nav-mobile-controls"/);
  assert.match(source, /onClick=\{openCommandPalette\}/);
  const menuIndex = source.indexOf('className="ox-nav-mobile-menu"');
  const prefsIndex = source.indexOf('data-nav-preferences="mobile"', menuIndex);
  assert.ok(prefsIndex > menuIndex, 'preferences inside hamburger');
  assert.ok(prefsIndex < source.indexOf('navigation.primary.map', menuIndex), 'preferences precede primary links');
});

test('locale parity: commandPalette.search exists in all five locales', async () => {
  for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(await readFile(
      new URL(`../src/locales/${locale}.json`, import.meta.url),
      'utf8',
    ));
    const value = catalog?.commandPalette?.search;
    assert.equal(typeof value, 'string', `${locale}: missing commandPalette.search`);
    assert.ok(value.trim().length > 0, `${locale}: empty commandPalette.search`);
  }
});

test('growth registries no longer carry the removed mobile search element key', async () => {
  for (const file of [
    '../src/growth/elementKeys.json',
    '../../server/growth/events/elementKeys.json',
  ]) {
    const registry = JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8'));
    assert.ok(!registry.includes('ui.0b9e115b87.7'), `${file}: stale ui.0b9e115b87.7`);
  }
});

test('Navbar dispatch stays synchronous and the palette experience stays interaction-loaded', async () => {
  const trigger = await readFile(new URL('../src/components/CommandPalette.jsx', import.meta.url), 'utf8');
  const deferred = await readFile(new URL('../src/components/DeferredShellWidgets.jsx', import.meta.url), 'utf8');
  assert.match(trigger, /export function openCommandPalette\(\)/);
  assert.match(trigger, /dispatchEvent\(new CustomEvent\('oxsteed:open-command-palette'\)\)/);
  assert.doesNotMatch(trigger, /(?:\bimport\s|\bexport\s+\{[^}]+\}\s+from|\bimport\s*\()/);
  assert.match(deferred, /loadPalette = \(\) => import\('\.\/CommandPaletteExperience'\)/);
});
