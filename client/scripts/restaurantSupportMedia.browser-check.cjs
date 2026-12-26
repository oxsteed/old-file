// Isolated browser fixture for restaurant support routing and the media upload
// dialog's keyboard behavior. All case data and network operations are synthetic.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const en = require('../src/locales/en.json');

const fixture = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Support from './src/pages/RestaurantMerchantSupport';
import Modal from './src/pages/food/components/RestaurantMediaUploadModal';

function Media() {
  const [open, setOpen] = useState(false);
  return <>
    <button onClick={() => setOpen(true)}>Open media</button>
    {open && <Modal liveDishes={[]} onClose={() => setOpen(false)}
      onPostLink={async () => { throw new Error('Unexpected link submission'); }}
      onUploadFile={async () => { throw new Error('Unexpected file upload'); }}
      t={window.t} />}
  </>;
}

createRoot(document.getElementById('root')).render(
  <MemoryRouter initialEntries={[location.pathname + '?restaurantId=3']}>
    <Routes>
      <Route path="/restaurants/merchant/support" element={<Support />} />
      <Route path="/restaurants/merchant/support/cases/:caseId" element={<Support />} />
      <Route path="/media" element={<Media />} />
    </Routes>
  </MemoryRouter>
);
`;

const mocks = {
  'react-i18next': `export const useTranslation = () => ({
    t: window.t, i18n: { resolvedLanguage: 'en' },
  });`,
  '../context/AuthContext': `export const useAuth=()=>({user:{id:'synthetic-owner'},loading:false});`,
  '../api/axios': `export default {
    get: async (url) => {
      if (url === '/restaurants/3/support/cases') {
        return { data: { cases: [window.sampleCase], total: 1 } };
      }
      if (url === '/restaurants/3/support/cases/5') {
        return { data: {
          case: window.sampleCase,
          messages: [{ id: 1, sender_type: 'customer', message: 'Synthetic case' }],
        } };
      }
      throw new Error('Unexpected GET: ' + url);
    },
    post: async (url, body) => {
      if (url !== '/restaurants/3/support/cases/5/respond') {
        throw new Error('Unexpected POST: ' + url);
      }
      window.calls.push({ url, body });
      return { data: {} };
    },
  };`,
  '../api/food': `export const listMyFoodRestaurants = async () => [
    { id: 3, display_name: 'Demo Kitchen' },
  ];`,
  '../components/PageMeta': 'export default () => null;',
  '../components/SectionLoadError': 'export default () => null;',
  '../../../api/restaurantMedia': 'export const mediaErrorCode = () => null;',
};

const sampleCase = {
  id: 5,
  restaurant_id:3, currency_code:"USD",
  public_case_number: 'CASE-5',
  title: 'Missing side',
  status: 'awaiting_restaurant',
  owner_type: 'restaurant',
  description: 'Synthetic fixture',
  customer_email: 'sample@example.test',
};

const styles = `
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Arial, sans-serif; }
  :root {
    --color-bg: #f8f8f5;
    --color-surface: #fff;
    --color-surface-2: #f1f5f9;
    --color-text: #16213e;
    --color-text-muted: #465164;
    --color-border: #d8d9d8;
    --color-action: #c2410c;
    --color-on-action: #fff;
    --color-action-hover: #9a3412;
    --color-success: #15803d;
    --color-success-bg: #dcfce7;
    --color-error: #b91c1c;
    --color-error-bg: #fee2e2;
  }
`;

test('merchant support routes to the correct case and media dialog supports keyboard dismissal', { timeout: 60_000 }, async () => {
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'jsx', contents: fixture },
    bundle: true,
    write: false,
    outfile: 'app.js',
    jsx: 'automatic',
    loader: { '.svg': 'dataurl', '.png': 'dataurl', '.webp': 'dataurl' },
    plugins: [{
      name: 'restaurant-support-media-fixtures',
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
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <style>${styles}${css}</style></head>
    <body><div id="root"></div><script>
      window.calls = [];
      window.sampleCase = ${JSON.stringify(sampleCase)};
      const catalog = ${catalog};
      window.t = (key, options = {}) =>
        key.split('.').reduce((value, part) => value?.[part], catalog)
        || options.defaultValue || key;
    </script><script src="/app.js"></script></body></html>`;

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    const unexpectedRequests = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url());
      if (url.hostname !== 'merchant.test' || url.pathname.startsWith('/api/')) {
        unexpectedRequests.push(url.origin + url.pathname);
        return route.abort();
      }
      if (url.pathname === '/app.js') {
        return route.fulfill({ contentType: 'text/javascript', body: script });
      }
      return route.fulfill({ contentType: 'text/html', body: html });
    });

    await page.goto('http://merchant.test/restaurants/merchant/support');
    await page.locator('.restaurant-support-record').waitFor();
    assert.match(await page.locator('.ti-name').innerText(), /Demo Kitchen/);
    assert.match(await page.locator('.restaurant-support-status').innerText(), /awaiting restaurant/);

    await page.locator('.restaurant-support-record').click();
    await page.getByLabel(en.restaurantSupport.respondTitle, { exact: true }).fill('Synthetic response');
    await page.getByRole('button', { name: en.restaurantSupport.respond, exact: true }).click();
    await page.waitForFunction(() => window.calls.length === 1);
    assert.deepEqual(await page.evaluate(() => window.calls), [{
      url: '/restaurants/3/support/cases/5/respond',
      body: { message: 'Synthetic response' },
    }]);

    await page.goto('http://merchant.test/media');
    const opener = page.getByRole('button', { name: 'Open media' });
    await opener.click();
    const dialog = page.getByRole('dialog');
    await dialog.waitFor();
    assert.equal(await page.locator('.media-upload-close').evaluate(
      (element) => document.activeElement === element), true);

    await page.getByRole('tab').first().focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.getByRole('tab').nth(1).getAttribute('aria-selected'), 'true');

    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    assert.equal(await opener.evaluate((element) => document.activeElement === element), true);
    assert.deepEqual(await page.evaluate(() => window.calls), []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpectedRequests, []);
  } finally {
    await browser.close();
  }
});
