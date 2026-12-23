import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// D-3197: Parts uses the shared work-list + decision rail; bespoke row,
// subtotal, and duplicate share footer are deleted; unknowns stay unknown.
test('parts list renders through the shared work list rail', () => {
  const panel = read('src/components/messaging/PartsListPanel.jsx');
  assert.match(panel, /from '..\/workList\/WorkList'/);
  assert.match(panel, /primary: \{[\s\S]*?partsList\.checkout/);
  assert.match(panel, /secondary: \{[\s\S]*?partsList\.share/);
  assert.match(panel, /quiet: \{[\s\S]*?partsList\.saveTemplate/);
  assert.match(panel, /unknown: true/);
  assert.match(panel, /removedLabel=/);
  assert.doesNotMatch(panel, /parts-list-panel__items|parts-list-panel__subtotal/);
  const css = read('src/components/messaging/PartsListPanel.css');
  assert.doesNotMatch(css, /parts-list-panel__qty|parts-list-panel__subtotal/);
});

test('shopping cart reuses the shared rail, bespoke summary deleted', () => {
  const page = read('src/pages/ShoppingCartPage.jsx');
  assert.match(page, /from '..\/components\/workList\/WorkList'/);
  assert.doesNotMatch(page, /scp-items-list|scp-summary-section/);
  assert.match(page, /removedLabel=/);
});

test('work list holds 44px targets, sticky rail, mobile bottom bar, logo', () => {
  const css = read('src/components/workList/WorkList.css');
  assert.match(css, /min-width: 44px/);
  assert.match(css, /min-height: 44px/);
  assert.match(css, /position: sticky/);
  assert.match(css, /@media \(max-width: 760px\)[\s\S]*?bottom: 0/);
  const jsx = read('src/components/workList/WorkList.jsx');
  assert.match(jsx, /OxSteedIcon/);
  assert.match(jsx, /workList\.unknown/);
});

test('work list and parts rail strings exist in all five locales', () => {
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`src/locales/${lang}.json`));
    assert.equal(Object.keys(catalog.workList).length, 8, lang);
    for (const key of ['checkout', 'saveTemplate', 'removedItem', 'required',
      'available', 'unavailable', 'suppliedBy', 'inStock', 'lowStock',
      'approvalPending', 'taxUnknown', 'returnsNote', 'itemsCount', 'subtotal']) {
      assert.ok(catalog.partsList[key], `${lang} partsList.${key}`);
    }
  }
});

// D-3201: shared cart reuses the rail; invented flat tax deleted from
// both carts; empty shared cart offers no approve action; page waits
// use the animated logo state, not a generic spinner.
test('shared cart reuses the shared rail, invented tax deleted', () => {
  const page = read('src/pages/SharedCartPage.jsx');
  assert.match(page, /from '..\/components\/workList\/WorkList'/);
  assert.match(page, /partsList\.taxUnknown/);
  assert.match(page, /unknown: true/);
  assert.match(page, /items\.length === 0/);
  assert.match(page, /PageLoadingState/);
  assert.doesNotMatch(page, /scp-page-item|scp-page-summary|scp-page-spinner/);
  assert.doesNotMatch(page, /\* 0\.1/);
  const css = read('src/styles/SharedCartPage.css');
  assert.doesNotMatch(css, /scp-page-item|scp-page-summary|scp-page-spinner/);
  const hook = read('src/hooks/useShoppingCart.js');
  assert.doesNotMatch(hook, /\* 0\.1/);
  assert.match(hook, /tax: null/);
  const cart = read('src/pages/ShoppingCartPage.jsx');
  assert.match(cart, /partsList\.taxUnknown/);
  assert.match(cart, /PageLoadingState/);
  assert.doesNotMatch(cart, /scp-spinner/);
});

// D-3214 Parts live parity.
test('parts parity: one header, quiet edit, badges, total unknown, empty rail', () => {
  const cart = fs.readFileSync(new URL('../src/pages/ShoppingCartPage.jsx', import.meta.url), 'utf8');
  assert.match(cart, /hideHead/);
  assert.match(cart, /partsList\.available/);
  assert.match(cart, /suppliedBy/);
  assert.match(cart, /marketplace\.total/);
  assert.match(cart, /rail=\{items\.length === 0 \? null/);
  const css = fs.readFileSync(new URL('../src/styles/ShoppingCartPage.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /8b5cf6|a78bfa/);
  assert.match(css, /padding: 1\.25rem 1rem 6rem/);
  const wl = fs.readFileSync(new URL('../src/components/workList/WorkList.css', import.meta.url), 'utf8');
  assert.match(wl, /\.work-list__remove \{[^}]*min-height: 44px/s);
});
