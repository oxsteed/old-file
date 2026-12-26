const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

test('an approved customer-class investor can open only the projected reporting workspace', { timeout: 30_000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'jsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { BrowserRouter, Routes, Route } from 'react-router-dom';
      import { createInstance } from 'i18next';
      import { I18nextProvider } from 'react-i18next';
      import InvestorDashboardPage from './src/pages/InvestorDashboardPage.jsx';
      import legacy from './src/locales/en.json';
      import common from './src/i18n/locales/en/common.json';
      const i18n = createInstance();
      i18n.init({ lng: 'en', resources: { en: { translation: legacy, common } }, interpolation: { escapeValue: false } }).then(() => {
        createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><BrowserRouter><Routes>
          <Route path="/investor/dashboard" element={<InvestorDashboardPage />} />
          <Route path="/dashboard" element={<p>home</p>} />
        </Routes></BrowserRouter></I18nextProvider>);
      });
    ` },
    bundle: true, write: false, jsx: 'automatic', loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'investor-dashboard-shell', setup(plugin) {
      const fixtures = {
        useAuth: `export const useAuth = () => ({ user: { id: 'applicant', role: 'customer', default_mode: 'customer' } });`,
        useAccessProjection: `export const ACCESS_CHANGED_EVENT = 'oxsteed:access-changed'; export default () => ({ status: 'ready', access: { personal: ['customer', 'investor.reporting'], organizations: [], investorAudience: { audienceKey: 'quarterly board', datasets: ['overview', 'revenue'] } }, flags: { accessProjection: true } });`,
        PageShell: `export default ({ children }) => children;`,
        Navbar: `export default () => null;`,
        Footer: `export default () => null;`,
      };
      plugin.onResolve({ filter: /\/(useAuth|useAccessProjection|Navbar|Footer|PageShell)$/ }, ({ path }) => ({ path, namespace: 'fixture' }));
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({ contents: fixtures[path.basename(args.path)] || 'export default () => null;' }));
    } }],
  });

  // Serve the full real locale bundle over loopback, avoiding Chromium's
  // DevTools message-size ceiling as catalogs grow. All API calls remain mocked.
  const server = http.createServer((request, response) => {
    if (request.url === '/fixture.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return response.end(bundle.outputFiles[0].contents);
    }
    if (request.url === '/investor/dashboard' || request.url === '/dashboard') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return response.end('<!doctype html><html lang="en"><div id="root"></div><script defer src="/fixture.js"></script></html>');
    }
    response.writeHead(404);
    response.end();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const freshness = { state: 'current', computedAt: '2026-12-01T12:00:00.000Z', unavailableSources: [] };
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage();
    page.setDefaultTimeout(5_000);
    const calls = [];
    const historyCalls = [];
    await page.route(origin + '/api/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/api/me/access') return route.fulfill({ json: { accountId: 'applicant', access: { personal: ['customer', 'investor.reporting'], organizations: [] }, flags: { accessProjection: true } } });
      // Slice 5h (739, D-782): the reporting section loads the holder's
      // access history on mount for the audience-change subsection.
      if (pathname === '/api/me/access-history') { historyCalls.push(pathname); return route.fulfill({ json: { events: [] } }); }
      if (pathname.startsWith('/api/investor/')) {
        calls.push(pathname);
        if (pathname === '/api/investor/kpis') return route.fulfill({ json: { period: '30d', freshness, kpis: { revenue_cur_cents: 1200, revenue_prev_cents: 1000, revenue_mtd_cents: 1200, total_users: 2, new_users_cur: 1, new_users_prev: 1, open_jobs: 1, completed_jobs: 1, completion_rate: 100, completion_rate_all_time: 100, active_subscriptions: 0, sub_revenue_cur_cents: 0, verified_helpers: 0, avg_helper_rating: null, refunds_cur_cents: 0, pending_payouts_cents: 0, gmv_cents: 1200, take_rate_pct: 10 } } });
        if (pathname === '/api/investor/revenue-chart') return route.fulfill({ json: { chart: [], totals: {}, currency: 'USD', freshness } });
        if (pathname === '/api/investor/franchise') return route.fulfill({ json: { total: 0, stages: [] } });
        if (pathname === '/api/investor/supply-demand') return route.fulfill({ json: { weekly: [], top_categories: [] } });
        return route.fulfill({ json: { buckets: [], min_cell: 5, period_sensitive: true } });
      }
      return route.fulfill({ status: 404, json: { error: 'Unexpected fixture API request' } });
    });

    await page.goto(origin + '/investor/dashboard');
    await page.getByRole('heading', { name: /Investor/i }).waitFor();
    await page.locator('.investor-kpi').getByText('USD 12.00', { exact: true }).first().waitFor();
    await page.getByText('Reporting access history').waitFor();
    assert.ok(calls.includes('/api/investor/kpis'));
    assert.ok(calls.includes('/api/investor/revenue-chart'));
    assert.ok(!calls.includes('/api/investor/franchise'));
    assert.ok(!calls.includes('/api/investor/supply-demand'));
    assert.ok(historyCalls.includes('/api/me/access-history'));
  } finally {
    try {
      if (browser) await browser.close();
    } finally {
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(resolve));
    }
  }
});
