import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('density tokens: operator 16, consumer 20-24, kiosk large, 44px targets', () => {
  const css = read('src/index.css');
  assert.match(css, /--density-operator-pad: 1rem/);
  assert.match(css, /--density-consumer-pad: 1\.25rem/);
  assert.match(css, /--density-consumer-pad-lg: 1\.5rem/);
  assert.match(css, /--density-kiosk-pad: 2rem/);
  assert.match(css, /--density-target-min: 44px/);
  for (const scope of ['operator', 'consumer', 'kiosk']) {
    assert.match(css, new RegExp(`\\.ox-density-${scope} \\{`));
  }
});

test('parts work list is consumer density, merchant command center operator', () => {
  assert.match(read('src/components/workList/WorkList.jsx'), /density = 'consumer'/);
  assert.match(read('src/components/workList/WorkList.css'), /var\(--density-pad/);
  const merchant = read('src/pages/food/MerchantHomeV2.jsx');
  assert.match(merchant, /mh-root ox-density-operator/);
  assert.doesNotMatch(merchant, /currencyCode \|\| 'USD'/);
  assert.match(merchant, /queue\.status !== 'ok'\) return null/);
  const merchantCss = read('src/pages/food/MerchantHomeV2.css');
  assert.match(merchantCss, /var\(--density-operator-pad/);
  assert.match(merchantCss, /\.mh-badge \{ white-space: normal/);
});

test('merchant IA: live pulse, setup vs live, sticky mobile alert', () => {
  const merchant = read('src/pages/food/MerchantHomeV2.jsx');
  assert.match(merchant, /mh-pulse/);
  assert.match(merchant, /merchantHome\.livePulse/);
  assert.match(merchant, /merchantHome\.setupMode/);
  assert.match(merchant, /merchantHome\.queueUnknown/);
  const css = read('src/pages/food/MerchantHomeV2.css');
  assert.match(css, /\.mh-pulse \{/);
  assert.match(css, /position: sticky/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(read(`src/locales/${lang}.json`));
    assert.ok(catalog.food.merchantHome.livePulse, lang);
    assert.ok(catalog.food.merchantHome.setupMode, lang);
  }
});

test('density depth: kitchen, kiosk, queue are kiosk; inventory operator', () => {
  assert.match(read('src/pages/food/FoodKitchenPage.jsx'), /fd-screen ox-density-kiosk/);
  assert.match(read('src/pages/food/FoodKioskPage.jsx'), /fd-screen ox-density-kiosk/);
  assert.match(read('src/pages/food/FoodQueueBoardPage.jsx'), /fd-screen ox-density-kiosk/);
  assert.match(read('src/pages/food/RestaurantInventoryPage.jsx'), /fd-page ox-density-operator/);
});
