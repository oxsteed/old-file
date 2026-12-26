const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

// D-3197: shared work-list + decision rail holds at 320/390/1360/1594,
// light/dark, LTR/RTL: no horizontal overflow, 44px stepper targets,
// rail beside rows on desktop and sticky-bottom on mobile.
test('work list rail holds across widths, themes, and direction', { timeout: 60_000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const css = fs.readFileSync(path.join(root, 'src/components/workList/WorkList.css'), 'utf8')
    + fs.readFileSync(path.join(root, 'src/index.css'), 'utf8')
      .split('/* Density scopes')[1].split('}').slice(0, 5).join('}') + '}';
  const densityCss = ':root{--density-operator-pad:16px;--density-operator-gap:12px;--density-consumer-pad:20px;--density-consumer-gap:16px;--density-kiosk-pad:32px;--density-kiosk-gap:24px;--density-target-min:44px;--density-pad:20px;--density-gap:16px}' + css;
  const bundle = await build({
    stdin: {
      resolveDir: root,
      loader: 'jsx',
      contents: `
        import React from 'react';
        import { createRoot } from 'react-dom/client';
        import WorkList from './src/components/workList/WorkList';
        const rows = Array.from({ length: 6 }, (_, i) => ({
          id: i, title: 'Wax ring with a very long product title that must wrap ' + i,
          statusLabel: 'Available', statusTone: 'good', note: 'Expert note for this row',
          requiredLabel: 'Required', supplierLabel: 'Supplied by internal',
          stockLabel: '3 in stock', approvalLabel: 'Customer approval pending',
          quantity: 2, unitLabel: '$10.00', lineLabel: '$20.00',
        }));
        createRoot(document.getElementById('root')).render(
          <WorkList title="Parts for toilet replacement" subtitle="Customer approval pending"
            rows={rows} onQuantity={() => {}} onRemove={() => {}}
            rail={{ lines: [
              { label: 'Items', value: '12' },
              { label: 'Subtotal', value: '$120.00', emphasis: true },
              { label: 'Tax calculated at checkout', unknown: true },
            ], primary: { label: 'Checkout', onClick: () => {} },
               secondary: { label: 'Share with customer', onClick: () => {} },
               quiet: { label: 'Save as template', onClick: () => {} } }} />
        );
      `,
    },
    bundle: true,
    write: false,
    define: { 'import.meta.env': '{}' },
    loader: { '.css': 'empty' },
    alias: { 'react-i18next': path.join(__dirname, 'workListI18nStub.cjs') },
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const width of [320, 390, 1360, 1594]) {
      for (const dark of [false, true]) {
        for (const rtl of [false, true]) {
          const page = await browser.newPage({ viewport: { width, height: 900 } });
          await page.route('http://worklist.test/**', (route) => {
            const { pathname } = new URL(route.request().url());
            if (pathname === '/fixture.js') {
              return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text });
            }
            return route.fulfill({
              contentType: 'text/html',
              body: `<html dir="${rtl ? 'rtl' : 'ltr'}"><head><style>
                body{margin:0;padding:16px;font-family:sans-serif;
                background:${dark ? '#111827' : '#fff'};color:${dark ? '#f9fafb' : '#111827'}}
                ${densityCss}</style></head><body><div id="root"></div>
                <script defer src="/fixture.js"></script></body></html>`,
            });
          });
          await page.goto('http://worklist.test/');
          await page.waitForSelector('.work-list__rail');
          const metrics = await page.evaluate(() => {
            const rail = document.querySelector('.work-list__rail').getBoundingClientRect();
            const row = document.querySelector('.work-list__row').getBoundingClientRect();
            const stepper = document.querySelector('.work-list__stepper button').getBoundingClientRect();
            return {
              overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              railX: rail.x, rowX: row.x, railW: rail.width,
              stepperH: stepper.height, stepperW: stepper.width,
            };
          });
          assert.ok(metrics.overflow <= 1, `overflow ${metrics.overflow} at ${width} dark=${dark} rtl=${rtl}`);
          assert.ok(metrics.stepperH >= 44 && metrics.stepperW >= 44, `stepper ${metrics.stepperW}x${metrics.stepperH}`);
          if (width > 760) {
            assert.ok(metrics.railW >= 280, 'desktop rail width');
            assert.notEqual(Math.round(metrics.railX), Math.round(metrics.rowX), 'rail beside rows');
          }
          await page.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
});
