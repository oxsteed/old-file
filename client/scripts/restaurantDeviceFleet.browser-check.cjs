// Synthetic legacy display-fleet and kitchen pairing test. No live credentials
// or restaurant data; all external or unexpected HTTP requests are blocked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const en = require('../src/locales/en.json');
const captures = process.env.ARTIFACT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'oxsteed-device-fleet-'));

const fixture = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Fleet from './src/pages/food/DisplayFleetPanel';
import Pairing from './src/pages/food/KitchenPairingPage';
import './src/styles/FoodExperience.css';
import './src/styles/FoodPages.css';
createRoot(document.getElementById('root')).render(
  <MemoryRouter initialEntries={[location.pathname]}>
    <Routes>
      <Route path="/fleet" element={
        <div className="food-experience food-experience--operator">
          <Fleet restaurant={{ id: 2, display_name: 'Demo Kitchen', locations: [{ id: 1, name: 'Front counter' }] }} t={window.t} />
        </div>} />
      <Route path="/restaurants/kitchen/:restaurantId/pair" element={<Pairing />} />
    </Routes>
  </MemoryRouter>
);
`;
const mocks = {
  'react-i18next': 'export const useTranslation = () => ({ t: window.t });',
  'react-hot-toast': 'export default { success: () => {}, error: () => {} };',
  '../../api/food': `export const getFoodRestaurant = async (id) => {
    if (String(id) !== '2') throw new Error('Unexpected restaurant');
    return { restaurant: { id: 2, display_name: 'Demo Kitchen' } };
  };`,
  '../../api/axios': `export default {
    get: (url) => window.request('get', url),
    post: (url, body, options) => window.request('post', url, body, options),
    delete: (url) => window.request('delete', url),
  };`,
  '../api/axios': `export default {
    post: (url, body, options) => window.request('post', url, body, options),
  };`,
};
const style = `
  :root {
    --color-bg: #f8f8f5; --color-surface: #fff; --color-surface-2: #f1f5f9;
    --color-text: #16213e; --color-text-muted: #465164; --color-border: #d8d9d8;
    --color-action: #c2410c; --color-on-action: #fff; --color-action-hover: #9a3412;
    --color-success: #15803d; --color-success-bg: #dcfce7;
    --color-error: #b91c1c; --color-error-bg: #fee2e2;
    --tone-error-bg: #fee2e2; --tone-error-border: #fca5a5; --tone-error-fg: #b91c1c;
    --color-primary: #e65100; --font-body: Arial, sans-serif;
    --app-bg: #f8f8f5; --card-bg: #fff; --app-text: #16213e; --muted-text: #465164; --border-color:#d8d9d8;
  }
  body { margin: 0; font-family: Arial, sans-serif; }
  * { box-sizing: border-box; }
`;

test('legacy display fleet filters scope, distinguishes failed loads, and kitchen pairing stores only its own token', { timeout: 60_000 }, async () => {
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'jsx', contents: fixture },
    bundle: true,
    write: false,
    outfile: 'app.js',
    jsx: 'automatic',
    loader: { '.svg': 'dataurl', '.png': 'dataurl', '.webp': 'dataurl' },
    plugins: [{
      name: 'display-fleet-fixture',
      setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path: target }) =>
          Object.hasOwn(mocks, target) ? { path: target, namespace: 'fixture' } : undefined);
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: target }) =>
          ({ contents: mocks[target], loader: 'jsx', resolveDir: root }));
      },
    }],
  });
  const script = bundle.outputFiles.find((file) => file.path.endsWith('.js')).text;
  const css = bundle.outputFiles.find((file) => file.path.endsWith('.css')).text;
  const catalog = JSON.stringify(en).replace(/</g, '\\u003c');
  const html = `<!doctype html><html lang="en"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>${style}${css}</style></head><body><div id="root"></div><script>
    window.calls = []; window.fail = false; window.claimed = false;
    const catalog = ${catalog};
    window.t = (key, options = {}) => {
      const text = key.split('.').reduce((v, part) => v?.[part], catalog) || options.defaultValue || key;
      return typeof text === 'string' ? text.replace(/\{\{?(\w+)\}?\}/g, (match, name) => options[name] ?? match) : key;
    };
    window.request = async (method, url, body, options) => {
      window.calls.push({method,url,body,options});
      if (method === 'get' && url === '/restaurant/displays') {
        if (window.fail) throw Error('synthetic load failure');
        return {data:{displays:[
          {id:10,restaurant_id:2,location_id:1,label:'Pickup TV',device_role:'queue_board',online:true,last_seen_at:new Date().toISOString()},
          {id:11,restaurant_id:2,label:'Kitchen tablet',device_role:'kitchen',online:false,last_seen_at:null},
          {id:12,restaurant_id:3,label:'Other tenant display',device_role:'kiosk',online:true}
        ]}};
      }
      if (method === 'post' && url === '/restaurant/displays/claim') return {data:{}};
      if (method === 'post' && url === '/restaurant/displays/10/refresh') return {data:{}};
      if (method === 'post' && url === '/restaurant/displays/pairing-code') {
        return {data:{code:'ABC123',expires_at:new Date(Date.now()+600000).toISOString()}};
      }
      if (method === 'post' && url === '/restaurant/displays/status') {
        return {data:window.claimed ? {claimed:true,token:'synthetic-pairing-token'} : {claimed:false}};
      }
      if (method === 'post' && url === '/restaurant/displays/heartbeat') return {data:{}};
      throw Error('unexpected fixture request: '+method+' '+url);
    };
    </script><script src="/app.js"></script></body></html>`;

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [], unexpected = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== 'device.test' || url.pathname.startsWith('/api/')) {
        unexpected.push(url.origin + url.pathname);
        return route.abort();
      }
      return url.pathname === '/app.js'
        ? route.fulfill({ contentType: 'text/javascript', body: script })
        : route.fulfill({ contentType: 'text/html', body: html });
    });
    await page.goto('http://device.test/fleet');
    await page.getByText('Pickup TV', { exact: true }).waitFor();
    assert.equal(await page.getByText('Other tenant display', { exact: true }).count(), 0);
    assert.match(await page.locator('.device-fleet-card').first().innerText(), /Front counter/);
    assert.match(await page.locator('.device-fleet-card').first().innerText(), /Online/);
    assert.match(await page.locator('.device-fleet-card').nth(1).innerText(), /Never connected/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    fs.mkdirSync(captures, { recursive: true });
    await page.screenshot({ path: path.join(captures, 'fleet-mobile.png'), fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: path.join(captures, 'fleet-desktop.png'), fullPage: true });

    await page.getByLabel(en.displayFleet.codeLabel).fill('abc123');
    await page.getByLabel(en.displayFleet.nameLabel).fill('New display');
    await page.getByLabel(en.displayFleet.roleLabel).selectOption('queue_board');
    await page.getByRole('button', { name: en.displayFleet.pairButton, exact: true }).click();
    await page.waitForFunction(() => window.calls.some((call) => call.url.endsWith('/claim')));
    assert.deepEqual(await page.evaluate(() => window.calls.find((call) => call.url.endsWith('/claim')).body),
      { code: 'ABC123', label: 'New display', device_role: 'queue_board' });
    await page.locator('.device-fleet-card').first().getByRole('button', { name: en.displayFleet.refreshButton }).click();
    await page.waitForFunction(() => window.calls.some((call) => call.url.endsWith('/10/refresh')));
    await page.evaluate(() => { window.fail = true; });
    await page.locator('.device-fleet-heading').getByRole('button', { name: en.displayFleet.refreshButton }).click();
    await page.getByRole('alert').getByText(en.displayFleet.loadError, { exact: true }).waitFor();
    assert.equal(await page.getByText(en.displayFleet.noDisplays, { exact: true }).count(), 0);
    await page.getByText('Pickup TV', { exact: true }).waitFor();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('http://device.test/restaurants/kitchen/2/pair');
    await page.getByText('Demo Kitchen', { exact: true }).waitFor();
    await page.getByRole('button', { name: en.displayPairing.pairThisDisplay }).click();
    await page.getByText('ABC123', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await page.screenshot({ path: path.join(captures, 'kitchen-pair-mobile.png'), fullPage: true });
    await page.evaluate(() => { window.claimed = true; });
    await page.getByText(en.displayPairing.pairedOk, { exact: true }).waitFor({ timeout: 12_000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('oxsteed:display:token:2')), 'synthetic-pairing-token');
    assert.equal(await page.evaluate(() => localStorage.getItem('oxsteed:display:token:3')), null);
    assert.equal(await page.getByText('synthetic-pairing-token', { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
    console.log('Synthetic display fleet screenshots:', captures);
  } finally {
    await browser.close();
  }
});
