// G8 S1: ops panel route contracts + launch/closure honesty.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const panel = readFileSync(new URL('../src/components/businessHub/g56/RestaurantOpsPanel.jsx', import.meta.url), 'utf8');
const routes = readFileSync(new URL('../../server/routes/restaurantPersona.js', import.meta.url), 'utf8');
const merchant = readFileSync(new URL('../src/pages/food/FoodMerchantPage.jsx', import.meta.url), 'utf8');

test('launch renders when ready and not launched, disabled with reason when not ready', () => {
  assert.doesNotMatch(panel, /\{!r\.data\.ready && \(\s*<button[^>]*launch/);
  assert.match(panel, /!r\.data\.launched_at/);
  assert.match(panel, /disabled=\{r\.busy \|\| !r\.data\.ready\}/);
  assert.match(panel, /launchNotReady/);
});

test('manual check and transfer decision URLs match the route table', () => {
  assert.match(routes, /locations\/:locationId\/readiness\/:key/);
  assert.match(panel, /locations\/\$\{locationId\}\/readiness\/\$\{key\}/);
  assert.doesNotMatch(panel, /locations\/\$\{locationId\}\/checks\//);
  assert.match(routes, /transfers\/:id\/decision/);
  assert.match(panel, /transfers\/\$\{row\.id\}\/decision/);
  assert.doesNotMatch(panel, /transfers\/\$\{row\.id\}\/decide/);
});

test('zero open orders can close without a customer notice', () => {
  assert.doesNotMatch(panel, /if \(!notice\.trim\(\) \|\| !allDispositioned\) return;/);
  assert.match(panel, /openOrders\.length > 0 && !notice\.trim\(\)/);
});

test('cancel disposition is honest that refund still runs in order center', () => {
  assert.match(panel, /cancelRefundPending/);
});

test('restaurant pause confirms open orders and routes emergency closure to ops', () => {
  assert.match(merchant, /pauseOpenOrdersConfirm/);
  assert.match(merchant, /acknowledgeOpenOrders/);
});

test('new ops strings exist in all five locales without em dashes', () => {
  for (const loc of ['en', 'es', 'fr', 'ht', 'ar']) {
    const data = JSON.parse(readFileSync(new URL(`../src/locales/${loc}.json`, import.meta.url), 'utf8'));
    for (const key of ['launchNotReady', 'cancelRefundPending', 'noticeUndeliverable']) {
      assert.ok(data.bizG56.ops[key], `${loc} missing ops.${key}`);
      assert.ok(!data.bizG56.ops[key].includes('—'), `${loc} ${key} em dash`);
    }
    assert.ok(data.food.ownerHome.pauseOpenOrdersConfirm, `${loc} missing pause confirm`);
    assert.ok(!data.food.ownerHome.pauseOpenOrdersConfirm.includes('—'));
  }
});
