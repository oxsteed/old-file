const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const catalogs = Object.fromEntries(['en', 'es', 'fr', 'ht', 'ar'].map((language) => [language, {
  translation: JSON.parse(fs.readFileSync(path.join(root, `src/locales/${language}.json`), 'utf8')),
  common: JSON.parse(fs.readFileSync(path.join(root, `src/i18n/locales/${language}/common.json`), 'utf8')),
}]));

const fixture = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import i18n from 'i18next';
import { initReactI18next, I18nextProvider } from 'react-i18next';
import Page from './src/pages/food/FoodMerchantPage';
import { Toaster } from 'react-hot-toast';

const instance = i18n.createInstance();
instance.use(initReactI18next).init({
  lng: 'en',
  fallbackLng: 'en',
  resources: window.catalogs,
  interpolation: { escapeValue: false },
});
window.i18n = instance;
function LocationProbe() {
  const location = useLocation();
  window.currentSearch = location.search;
  return null;
}
const root = createRoot(document.getElementById('root'));
window.render = (route) => root.render(
  <I18nextProvider i18n={instance}>
    <MemoryRouter key={route + Date.now()} initialEntries={[route]}>
      <LocationProbe />
      <Toaster />
      <Page />
    </MemoryRouter>
  </I18nextProvider>
);
`;

const mockApi = `const request = (method, url, body, config) => window.request(method, url, body, config);
export default {
  get: (url, config) => request('get', url, undefined, config),
  post: (url, body, config) => request('post', url, body, config),
  patch: (url, body, config) => request('patch', url, body, config),
  put: (url, body, config) => request('put', url, body, config),
  delete: (url, config) => request('delete', url, config && config.data, config),
};`;

function section(data) {
  return { status: 'ok', asOf: '2026-12-17T20:00:00.000Z', data };
}

function merchantHomePayload(overrides = {}) {
  const paused = overrides.paused === true;
  const snoozed = overrides.snoozed === true;
  const partialClear = overrides.partialClear === true;
  const truncated = overrides.truncated === true;
  const hoursClosed = overrides.hoursClosed === true;
  const storeSales = overrides.salesCents ?? 123456;
  const lateException = {
    key: 'late_orders:1', kind: 'late_orders', severity: 'high', count: 2,
    locationId: 1, channel: null, destination: 'orders', params: {}, snoozable: true,
    snooze: snoozed
      ? { reason: 'Runner dispatched', snoozedUntil: '2026-12-18T00:00:00.000Z' }
      : null,
  };
  if (overrides.snoozable === false) lateException.snoozable = false;
  return {
    restaurantId: 9,
    generatedAt: '2026-12-17T20:00:00.000Z',
    scope: {
      mode: overrides.locationId ? 'store' : 'assigned',
      assigned: true,
      selectedLocationId: overrides.locationId || null,
      locationIds: overrides.locationId ? [overrides.locationId] : [1, 2],
      stores: [
        { locationId: 1, name: 'Downtown', status: 'active', isPrimary: true, timezone: 'America/New_York', currencyCode: 'USD' },
        { locationId: 2, name: 'Uptown', status: 'active', isPrimary: false, timezone: 'America/New_York', currencyCode: 'USD' },
      ],
    },
    sections: {
      identity: section({
        restaurantId: 9, businessId: 3, displayName: 'Synthetic Kitchen', slug: 'synthetic',
        logoUrl: null, status: 'active', timezone: 'America/New_York',
        currencyCode: 'USD', effectiveRole: 'manager',
      }),
      truth: section({
        restaurantStatus: 'active',
        channels: {
          online: paused
            ? { accepting: false, acceptingStoreCount: 0, storeCount: 2, paused: true, source: 'channel_pause', reason: 'Kitchen backed up', pausedUntil: '2026-12-17T20:30:00.000Z', stores: [] }
            : hoursClosed
              ? { accepting: false, acceptingStoreCount: 0, storeCount: 2, paused: false, source: 'hours_closed', reason: null, pausedUntil: null, anyHoursOpen: false, stores: [] }
              : { accepting: true, acceptingStoreCount: 2, storeCount: 2, paused: false, source: null, reason: null, pausedUntil: null, anyHoursOpen: true, stores: [] },
          in_store: { accepting: true, acceptingStoreCount: 2, storeCount: 2, paused: false, source: null, reason: null, pausedUntil: null, stores: [] },
          marketplace: { accepting: false, acceptingStoreCount: 0, storeCount: 2, paused: true, source: 'channel_pause', reason: 'No driver', pausedUntil: '2026-12-17T21:00:00.000Z', stores: [] },
        },
        hours: {
          anyOpen: true,
          stores: [{ locationId: 1, timezone: 'America/New_York', isOpen: true, opensAt: null, closesAt: '2026-12-18T03:00:00.000Z', businessDate: '2026-12-17' }],
        },
        activePauses: [
          ...(paused ? [{ id: 5, locationId: 1, channel: 'online', reason: 'Kitchen backed up', pausedUntil: '2026-12-17T20:30:00.000Z' }] : []),
          { id: 6, locationId: null, channel: 'marketplace', reason: 'No driver', pausedUntil: '2026-12-17T21:00:00.000Z' },
        ],
      }),
      kpis: section({
        businessDate: '2026-12-17', timezone: 'America/New_York', currencyCode: 'USD',
        salesCents: storeSales, orderCount: 42, paidOrderCount: 40,
        grossOrderValueCents: 130000, refundedCents: 500, avgTicketCents: 3086,
        excludedByCurrency: [],
        labor: { status: 'ok', costCents: 30000, hours: 18, pct: 24.3, currencyCode: 'USD' },
        food: { status: 'forbidden', actualCostCents: null, actualPct: null, theoreticalCostCents: null, theoreticalPct: null },
      }),
      queue: section({
        lanes: {
          new: {
            count: 1, lateCount: 1,
            orders: [{
              id: 101, queueNumber: 12, status: 'received', lane: 'new', channel: 'online',
              orderSource: 'web', fulfillmentType: 'delivery', locationId: 1, totalCents: 2599,
              currencyCode: 'USD', paymentStatus: 'paid', promisedAt: '2026-12-17T19:50:00.000Z',
              scheduledFor: null, createdAt: '2026-12-17T19:40:00.000Z', ageMinutes: 20,
              late: true, staleReady: false,
              legalActions: [{ key: 'accept', toStatus: 'accepted' }, { key: 'cancel', toStatus: 'cancelled' }],
            }],
          },
          preparing: {
            count: 1, lateCount: 0,
            orders: [{
              id: 102, queueNumber: 13, status: 'preparing', lane: 'preparing', channel: 'in_store',
              orderSource: 'counter', fulfillmentType: 'pickup', locationId: 1, totalCents: 1800,
              currencyCode: 'USD', paymentStatus: 'paid', promisedAt: '2026-12-17T20:20:00.000Z',
              scheduledFor: null, createdAt: '2026-12-17T19:55:00.000Z', ageMinutes: 5,
              late: false, staleReady: false,
              legalActions: [{ key: 'mark_ready', toStatus: 'ready' }],
            }],
          },
          ready: {
            count: 1, lateCount: 0, staleCount: 1,
            orders: [{
              id: 103, queueNumber: 14, status: 'ready', lane: 'ready', channel: 'online',
              orderSource: 'mobile', fulfillmentType: 'pickup', locationId: 2, totalCents: 3200,
              currencyCode: 'USD', paymentStatus: 'paid', promisedAt: '2026-12-17T20:10:00.000Z',
              scheduledFor: null, createdAt: '2026-12-17T19:30:00.000Z', ageMinutes: 30,
              late: false, staleReady: true,
              legalActions: [{ key: 'complete', toStatus: 'completed' }],
            }],
          },
        },
        laneCap: 10, scheduledCount: 3, lateByLocation: { 1: 2 },
        marketplace: { status: 'ok', openCount: 1, orders: [{ id: 201, provider: 'SyntheticEats', externalOrderId: 'SE-1', status: 'preparing', locationId: 1, totalCents: 2100, currencyCode: 'USD', receivedAt: '2026-12-17T19:58:00.000Z' }] },
      }),
      kitchen: section({
        items: { total: 9, queued: 3, preparing: 4, ready: 2, held: 0, delayed: 1, problem: 1 },
        devices: { paired: 4, online: 3, offline: 1, offlineByLocation: { 1: 1 } },
      }),
      staff: section({ activeMembers: 11, openPosShifts: 2, oldestOpenShiftAt: '2026-12-17T14:00:00.000Z' }),
      inventory: { status: 'unavailable', asOf: '2026-12-17T20:00:00.000Z', data: null },
      money: { status: 'forbidden', asOf: '2026-12-17T20:00:00.000Z', data: null },
      stores: section({
        currencyCode: 'USD',
        stores: [
          { locationId: 1, name: 'Downtown', status: 'active', isPrimary: true, timezone: 'America/New_York', currencyCode: 'USD', businessDate: '2026-12-17', isOpen: true, channels: {}, salesCents: 90000, orderCount: 30, openOrders: 4, lateOrders: 2 },
          { locationId: 2, name: 'Uptown', status: 'active', isPrimary: false, timezone: 'America/New_York', currencyCode: 'USD', businessDate: '2026-12-17', isOpen: true, channels: {}, salesCents: 33456, orderCount: 12, openOrders: 1, lateOrders: 0 },
        ],
        unassigned: null,
      }),
      setup: section({
        items: [
          { key: 'menu_published', done: true, destination: 'menu' },
          { key: 'payments_connected', done: false, destination: 'money' },
        ],
        completeCount: 1, totalCount: 2, marketplaceErrorCount: 0,
      }),
      support: section({ openCases: 3, escalatedCases: 1, highPriorityCases: 1, overdueCases: 0 }),
      exceptions: section({
        active: snoozed || partialClear ? [] : [lateException],
        activeCount: truncated ? 30 : (snoozed || partialClear ? 0 : 1),
        shownCount: snoozed || partialClear ? 0 : 1,
        truncated,
        snoozed: snoozed ? [lateException] : [],
        snoozedCount: snoozed ? 1 : 0,
        cap: 25,
        uncheckedDomains: partialClear ? ['money'] : [],
        partial: partialClear,
        allClear: false,
      }),
    },
  };
}

test('merchant home v2 command center states and writes', { timeout: 120000 }, async () => {
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'jsx', contents: fixture },
    bundle: true,
    write: false,
    outdir: 'fixture',
    format: 'esm',
    splitting: true,
    metafile: true,
    entryNames: 'fixture',
    chunkNames: 'chunk-[name]-[hash]',
    define: { 'import.meta.env': '{}' },
    loader: { '.css': 'css', '.svg': 'dataurl' },
    plugins: [{
      name: 'merchant-home-mocks',
      setup(build) {
        build.onResolve({ filter: /(^|\/)axios$/ }, (args) => (
          args.path === 'axios' ? null : { path: 'api', namespace: 'mock' }
        ));
        build.onResolve({ filter: /\/context\/AuthContext$/ }, () => ({ path: 'auth', namespace: 'mock' }));
        build.onResolve({ filter: /\/components\/PageShell$/ }, () => ({ path: 'shell', namespace: 'mock' }));
        build.onResolve({ filter: /\/api\/restaurantDisplaySocket$/ }, () => ({ path: 'socket', namespace: 'mock' }));
        build.onResolve({ filter: /\/context\/LanguageContext$/ }, () => ({ path: 'language', namespace: 'mock' }));
        build.onResolve({ filter: /\/context\/ThemeContext$/ }, () => ({ path: 'theme', namespace: 'mock' }));
        build.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({
          loader: 'jsx',
          resolveDir: root,
          contents: {
            api: mockApi,
            auth: `import { createContext } from 'react'; export const AuthContext = createContext({ user: { id: 'synthetic-manager' } }); export const useAuth = () => ({ user: { id: 'synthetic-manager' } });`,
            shell: `import React from 'react'; export default function PageShell({ children, hideNav, hideFooter }) { return <div data-hide-nav={String(Boolean(hideNav))} data-hide-footer={String(Boolean(hideFooter))}>{children}</div>; }`,
            socket: `export const subscribeRestaurantDisplay = () => () => {};`,
            language: `export const useLanguage = () => ({ language: 'en', setLanguage: () => {}, preferredLanguage: 'en', setPreferredLanguage: () => {}, availableLanguages: [{ code: 'en', name: 'English', nativeName: 'English' }, { code: 'es', name: 'Spanish', nativeName: 'Español' }] });`,
            theme: `import React, { useState } from 'react'; export const useTheme = () => { const [isDark, setDark] = useState(false); return { isDark, toggleTheme: () => { setDark(!isDark); document.documentElement.classList.toggle('dark', !isDark); } }; };`,
          }[args.path],
        }));
      },
    }],
  });

  // Keep all fixture CSS available for visual assertions, but serve JS as
  // genuine split modules so requests prove when optional panels load.
  const jsFiles = new Map(bundle.outputFiles.filter(file => file.path.endsWith('.js'))
    .map(file => ['/' + path.basename(file.path), file.contents]));
  assert.ok(jsFiles.has('/fixture.js'));
  const css = bundle.outputFiles.filter(file => file.path.endsWith('.css')).map(file => file.text).join('\n');
  const deferred = Object.fromEntries(['RestaurantMenuManager','RestaurantFinanceWorkspace','RestaurantMyShiftPanel','StaffScheduler','DisplayFleetPanel'].map(name => {
    const output = Object.entries(bundle.metafile.outputs).find(([file, data]) => file.endsWith('.js') && data.entryPoint?.endsWith('/' + name + '.jsx'));
    assert.ok(output, 'missing split entry ' + name);
    return [name, '/' + path.basename(output[0])];
  }));
  const styles = fs.readFileSync(path.join(root, 'src/styles/FoodPages.css'), 'utf8');
  const server = http.createServer((req, res) => {
    if (jsFiles.has(req.url)) {
      res.setHeader('content-type', 'text/javascript');
      res.end(jsFiles.get(req.url));
      return;
    }
    if (req.url.endsWith('.js')) { res.statusCode = 404; res.end(); return; }
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
      :root{--primary-color:#9a3412;--app-text:#142036;--muted-text:#475569;--card-bg:#fff;--border-color:#dbe3ef;--soft-bg:#f1f5f9;--app-bg:#f7f9fc;--color-text:#0f172a;--color-text-faint:#374151;--color-surface:#ffffff;--color-surface-2:#f1f5f9;--color-border-strong:#cbd5e1;--color-action:#c2410c;--color-action-hover:#9a3412;--color-success:#166534;--color-success-bg:rgba(22,163,74,.08);--color-error:#b91c1c;--color-error-bg:rgba(220,38,38,.08);--color-warning:#854d0e;--color-warning-bg:rgba(202,138,4,.08);--color-info:#1d4ed8;--color-card-bg:#ffffff;--color-border:rgba(203,213,225,0.7);--color-primary:#9a3412;--color-text-muted:#1f2937}
      html.dark{--primary-color:#fb923c;--app-text:#e2e8f0;--muted-text:#cbd5e1;--card-bg:#162133;--border-color:#475569;--soft-bg:#1e293b;--app-bg:#0b1220;--color-text:#f1f5f9;--color-text-faint:#c0cedd;--color-surface:#111827;--color-surface-2:#1a2235;--color-border-strong:#374151;--color-success:#22c55e;--color-success-bg:rgba(34,197,94,.12);--color-error:#f87171;--color-error-bg:rgba(239,68,68,.12);--color-warning:#eab308;--color-warning-bg:rgba(234,179,8,.12);--color-info:#60a5fa;--color-card-bg:rgba(17,24,39,0.7);--color-border:rgba(55,65,81,0.5);--color-primary:#f97316;--color-text-muted:#dbe4ef}
      body{margin:0;background:var(--app-bg);color:var(--app-text);font-family:Arial,sans-serif}
      *{box-sizing:border-box}
      ${styles}
      ${css}
    </style></head><body><div id="root"></div>
    <script>window.catalogs=${JSON.stringify(catalogs)};</script>
    <script type="module" src="/fixture.js"></script></body></html>`);
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  const moduleRequests = new Set();
  const origin = 'http://127.0.0.1:' + server.address().port;
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin === origin) moduleRequests.add(url.pathname);
  });
  // Synthetic browser: no third-party SDK, provider, media or network work.
  await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`); });
  const artifactDir = process.env.ARTIFACT_DIR || path.join(require('node:os').tmpdir(), 'oxsteed-merchant-home');
  fs.mkdirSync(artifactDir, { recursive: true });

  const installHandler = async (initialState) => {
    await page.evaluate(({ payloads, state }) => {
      window.calls = [];
      window.state = state;
      window.payloads = payloads;
      window.request = async (method, url, body, config) => {
        window.calls.push({ method, url, body: body || null, params: (config && config.params) || null });
        if (url.includes('/food/my/restaurants')) {
          return {
            data: {
              restaurants: window.state.landing ? [] : [{
                id: 9, business_id: 3, display_name: 'Synthetic Kitchen', status: 'active',
                address_city: 'Brooklyn', address_state: 'NY', effective_role: 'manager',
                permissions: ['*'], currency_code: 'USD', is_accepting_orders_now: true,
                timezone: 'America/New_York', logo_url: null,
              }],
            },
          };
        }
        if (url.includes('/merchant-home/channel-pauses')) {
          if (method === 'put' && !window.state.pauseAcked) {
            window.state.pauseAcked = true;
            const error = new Error('open orders');
            error.response = { status: 409, data: { code: 'channel_pause_open_orders', fields: { openOrderCount: 3 } } };
            throw error;
          }
          if (method === 'put') window.state.paused = true;
          if (method === 'delete') {
            const cleared = window.state.clearedCount ?? 1;
            if (cleared > 0) window.state.paused = false;
            return { data: { cleared } };
          }
          return { data: {} };
        }
        if (url.includes('/merchant-home/exception-snoozes')) {
          if (method === 'delete') {
            const cleared = window.state.clearedCount ?? 1;
            if (cleared > 0) window.state.snoozed = false;
            return { data: { cleared } };
          }
          window.state.snoozed = true;
          return { data: {} };
        }
        if (url.includes('/merchant-home')) {
          if (window.state.mode === 'loading') return new Promise(() => {});
          if (window.state.mode === 'error') {
            const error = new Error('boom');
            error.response = { status: 500, data: {} };
            throw error;
          }
          const locationId = config && config.params && config.params.locationId;
          const pick = () => {
            if (locationId === 2) return window.payloads.uptown;
            if (window.state.variant) return window.payloads[window.state.variant];
            if (window.state.paused) return window.payloads.paused;
            if (window.state.snoozed) return window.payloads.snoozed;
            return window.payloads.base;
          };
          if (window.state.delayNext) {
            window.state.delayNext = false;
            await new Promise((resolve) => setTimeout(resolve, 900));
          }
          return { data: pick() };
        }
        if (url.includes('/screens/control')) return { data: { enabled: true, devices: [], tickets: [], revision: 1 } };
        if (url.includes('/orders') && method === 'get') return { data: { orders: [], meta: { total: 0 }, summary: null } };
        if (url.includes('/menu')) return { data: { menu: [], uncategorizedItems: [] } };
        if (url.includes('/restaurant/displays')) return { data: { displays: [] } };
        if (url.includes('/members') || url.includes('/staff/')) return { data: [] };
        return { data: {} };
      };
    }, {
      payloads: {
        base: merchantHomePayload(),
        paused: merchantHomePayload({ paused: true }),
        snoozed: merchantHomePayload({ snoozed: true }),
        uptown: merchantHomePayload({ locationId: 2, salesCents: 33456 }),
        partialClear: merchantHomePayload({ partialClear: true }),
        truncated: merchantHomePayload({ truncated: true }),
        hoursClosed: merchantHomePayload({ hoursClosed: true }),
        snoozedLocked: merchantHomePayload({ snoozed: true, snoozable: false }),
      },
      state: initialState,
    });
  };

  try {
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.waitForFunction(() => window.render);

    // Loading: unknown, never zeros or an all clear.
    await installHandler({ mode: 'loading' });
    await page.evaluate(() => window.render('/restaurants/merchant?business=3&tab=home'));
    await page.getByText(/Loading the latest store truth/).waitFor();
    let bodyText = await page.evaluate(() => document.body.innerText);
    assert.equal(bodyText.includes('All clear'), false, 'loading must not claim all clear');
    assert.equal(/\$0\.00/.test(bodyText), false, 'loading must not show zero money');
    assert.equal(await page.locator('[data-hide-nav="true"]').count(), 1, 'dashboard hides consumer nav');
    assert.equal(await page.locator('[data-hide-footer="true"]').count(), 1, 'dashboard hides consumer footer');
    assert.equal(await page.getByRole('tablist', { name: 'Merchant sections' }).count(), 1);
    for (const [name, url] of Object.entries(deferred)) {
      assert.equal(moduleRequests.has(url), false, name + ' must not load with the home shell');
    }

    // Error: unknown with retry, still no all clear.
    await installHandler({ mode: 'error' });
    await page.evaluate(() => window.render('/restaurants/merchant?business=3&tab=home'));
    await page.getByText(/nothing here is shown as zero or all clear/).waitFor();
    bodyText = await page.evaluate(() => document.body.innerText);
    assert.equal(bodyText.includes('All clear'), false, 'error must not claim all clear');
    await page.evaluate(() => { window.state.mode = 'ready'; });
    await page.getByRole('button', { name: 'Try again', exact: true }).click();

    // Ready: truth hero, KPIs, lanes, exceptions, honest forbidden/unavailable.
    await page.getByRole('heading', { name: 'Accepting orders' }).waitFor();
    await page.getByText('$1,234.56').first().waitFor();
    assert.equal(await page.getByLabel('Store scope').evaluate((el) => el.options[el.selectedIndex].text), 'My assigned stores');
    await page.getByText('Showing your assigned stores.').waitFor();
    await page.getByRole('heading', { name: /New/ }).waitFor();
    await page.getByRole('heading', { name: /Preparing/ }).waitFor();
    await page.getByRole('heading', { name: /Ready/ }).waitFor();
    await page.getByText('Order 12').waitFor();
    await page.getByText('Late orders').first().waitFor();
    await page.getByText('Not available for your role at this store.').first().waitFor();
    await page.getByText('This section could not be loaded right now. It is not zero.').waitFor();
    await page.getByText('Manager and above').waitFor();
    assert.equal(await page.locator('#in-store-screens').count(), 1, 'in-store screens anchor preserved');
    // Shell: exit home, language and theme access, vertical tab rail.
    assert.equal(
      await page.getByRole('link', { name: 'Exit to OxSteed home' }).getAttribute('href'), '/'
    );
    assert.equal(await page.getByRole('button', { name: /Current language|English/ }).count() >= 1, true);
    assert.equal(await page.getByRole('button', { name: /dark mode|light mode/i }).count(), 1);
    // Language menu in light mode: the trigger sits on the dark rail,
    // but the open menu keeps page tokens (dark text on the white
    // card), never the rail's near-white text color.
    await page.getByRole('button', { name: /Current language|English/ }).first().click();
    await page.locator('[role="listbox"]').waitFor();
    const languageContrast = await page.evaluate(() => {
      const parse = (value) => {
        const parts = value.match(/\d+(\.\d+)?/g).map(Number);
        return { rgb: parts.slice(0, 3), alpha: parts.length > 3 ? parts[3] : 1 };
      };
      const over = (fg, bg) => fg.rgb.map((v, i) => v * fg.alpha + bg[i] * (1 - fg.alpha));
      const lum = (rgb) => rgb.reduce((sum, v, i) => {
        const c = v / 255;
        return sum + [0.2126, 0.7152, 0.0722][i]
          * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      }, 0);
      const ratio = (fgRgb, bgRgb) => {
        const fg = lum(fgRgb);
        const bg = lum(bgRgb);
        return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      };
      const menu = document.querySelector('[role="listbox"]');
      const menuBg = over(parse(getComputedStyle(menu).backgroundColor), [255, 255, 255]);
      const entries = [...menu.querySelectorAll('button[role="option"], input')].map((el) => {
        const style = getComputedStyle(el);
        const bg = over(parse(style.backgroundColor), menuBg);
        return { text: el.textContent.trim() || el.placeholder, ratio: ratio(parse(style.color).rgb, bg) };
      });
      const trigger = document.querySelector('.ros-preference-controls > div > button');
      return { entries, triggerColor: getComputedStyle(trigger).color, menuBg };
    });
    assert.equal(languageContrast.triggerColor, 'rgb(238, 242, 248)', 'language trigger keeps rail color');
    assert.deepEqual(languageContrast.menuBg, [255, 255, 255], 'light language menu card is white');
    for (const entry of languageContrast.entries) {
      assert.equal(entry.ratio >= 4.5, true, `light language menu contrast ${entry.text} ${entry.ratio}`);
    }
    await page.keyboard.press('Escape');
    await page.locator('[role="listbox"]').waitFor({ state: 'detached' });
    assert.equal(
      await page.getByRole('tablist', { name: 'Merchant sections' })
        .getAttribute('aria-orientation'),
      'vertical'
    );
    // Assigned member cannot resume the restaurant-wide marketplace
    // pause: note instead of a button that would clear nothing.
    await page.getByText(/Restaurant-wide pause/).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Resume', exact: true }).count(), 0);
    // Support destination carries the restaurant id.
    const supportHref = await page.getByRole('link', { name: 'Open support' })
      .first().getAttribute('href');
    assert.equal(supportHref, '/restaurants/merchant/support?restaurantId=9');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    await page.screenshot({ path: path.join(artifactDir, 'merchant-home-desktop.png'), fullPage: true });

    // Legal order action executes through the orders endpoint.
    await page.getByRole('button', { name: 'Accept', exact: true }).click();
    await page.waitForFunction(() => window.calls.some(
      (call) => call.method === 'patch' && call.url.includes('/orders/101/status') && call.body.status === 'accepted'
    ));

    // Pause flow: reason required, server open-order acknowledgement, then paused truth.
    await page.getByRole('button', { name: 'Pause channel', exact: true }).first().click();
    await page.getByRole('dialog', { name: 'Pause Online orders' }).waitFor();
    // Focus is trapped in the dialog; Escape closes and restores focus.
    for (let i = 0; i < 14; i += 1) await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]');
      return Boolean(dialog && dialog.contains(document.activeElement));
    }), true, 'modal focus trap');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog', { name: 'Pause Online orders' }).waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(
      () => document.activeElement?.textContent?.trim()
    ), 'Pause channel', 'modal restores focus');
    await page.getByRole('button', { name: 'Pause channel', exact: true }).first().click();
    await page.getByRole('dialog', { name: 'Pause Online orders' }).waitFor();
    await page.getByRole('dialog', { name: 'Pause Online orders' }).locator('select').selectOption('1');
    await page.getByLabel('Reason (required)').fill('Kitchen backed up');
    // Known open online orders require acknowledgement before submit,
    // and changing the target resets that acknowledgement.
    const ack = page.getByLabel(/open orders on this channel/);
    await ack.check();
    await page.getByRole('dialog', { name: 'Pause Online orders' }).locator('select').selectOption('2');
    assert.equal(await ack.isChecked(), false, 'ack resets on target change');
    await page.getByRole('dialog', { name: 'Pause Online orders' }).locator('select').selectOption('1');
    await ack.check();
    await page.getByRole('button', { name: 'Pause channel', exact: true }).last().click();
    // Server exact count replaces the known count and needs a fresh ack.
    await page.getByText(/3 open orders on this channel/).waitFor();
    await page.getByLabel(/3 open orders/).check();
    await page.getByRole('button', { name: 'Pause channel', exact: true }).last().click();
    await page.getByText(/Paused until/).first().waitFor();
    const pauseCall = await page.evaluate(() => window.calls.filter(
      (call) => call.method === 'put' && call.url.includes('channel-pauses')
    ).at(-1));
    assert.equal(pauseCall.body.channel, 'online');
    assert.equal(pauseCall.body.locationId, 1);
    assert.equal(pauseCall.body.acknowledgeOpenOrders, true);
    assert.equal(pauseCall.body.reason, 'Kitchen backed up');

    // Resume checks the cleared count: zero is not a success toast.
    await page.evaluate(() => { window.state.clearedCount = 0; });
    await page.getByRole('button', { name: 'Resume', exact: true }).first().click();
    await page.getByText(/No active pause was cleared/).waitFor();
    await page.evaluate(() => { window.state.clearedCount = 1; });
    await page.getByRole('button', { name: 'Resume', exact: true }).first().click();
    await page.getByText('Channel resumed.').waitFor();

    // Snooze flow with reason and expiry, then unsnooze affordance in the rail.
    await page.evaluate(() => { window.state.paused = false; });
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await page.getByRole('button', { name: 'Snooze', exact: true }).click();
    await page.getByRole('dialog', { name: /Snooze: Late orders/ }).waitFor();
    await page.getByText(/It will come back/).waitFor();
    await page.getByLabel('Reason (required)').fill('Runner dispatched');
    await page.getByRole('button', { name: 'Snooze exception', exact: true }).click();
    await page.getByText('1 snoozed exceptions').waitFor();
    const snoozeCall = await page.evaluate(() => window.calls.find(
      (call) => call.method === 'post' && call.url.includes('exception-snoozes')
    ));
    assert.equal(snoozeCall.body.exceptionKey, 'late_orders:1');
    assert.equal(snoozeCall.body.reason, 'Runner dispatched');
    assert.equal(snoozeCall.body.durationMinutes, 240);

    // Store switch clears stale numbers while the next scope loads.
    await page.evaluate(() => { window.state.snoozed = false; window.state.delayNext = true; });
    await page.getByLabel('Store scope').selectOption('2');
    await page.getByText(/Loading the latest store truth/).waitFor();
    bodyText = await page.evaluate(() => document.body.innerText);
    assert.equal(bodyText.includes('$1,234.56'), false, 'switch must not keep stale store numbers');
    await page.getByText('Showing Uptown only.').waitFor();
    await page.getByText('$334.56').first().waitFor();
    const switchCall = await page.evaluate(() => window.calls.filter(
      (call) => call.method === 'get' && call.url.includes('/merchant-home') && call.params
    ).at(-1));
    assert.equal(switchCall.params.locationId, 2);

    // Partial all-clear, truncation, hours-closed badge, locked unsnooze.
    await page.evaluate(() => { window.state.variant = 'partialClear'; });
    await page.getByLabel('Store scope').selectOption('');
    await page.getByText(/No active exceptions in the areas checked/).waitFor();
    bodyText = await page.evaluate(() => document.body.innerText);
    assert.equal(bodyText.includes('All clear'), false, 'partial check is not all clear');
    await page.evaluate(() => { window.state.variant = 'truncated'; });
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await page.getByText('Showing 1 of 30 exceptions.').waitFor();
    await page.evaluate(() => { window.state.variant = 'hoursClosed'; });
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await page.getByText('Outside operating hours for this channel.').waitFor();
    await page.evaluate(() => { window.state.variant = 'snoozedLocked'; });
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await page.getByText('1 snoozed exceptions').click();
    assert.equal(
      await page.getByRole('button', { name: 'Unsnooze', exact: true }).count(), 0,
      'unsnooze gated by snoozable'
    );
    await page.evaluate(() => { window.state.variant = null; });
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await page.getByText('Late orders').first().waitFor();

    // Dark, mobile, RTL.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(async () => {
      document.documentElement.className = 'dark';
      document.documentElement.setAttribute('data-theme', 'dark');
      document.documentElement.dir = 'rtl';
      document.documentElement.lang = 'ar';
      await window.i18n.changeLanguage('ar');
    });
    await page.getByRole('heading', { name: 'مركز القيادة' }).waitFor();
    // Mobile: horizontal bottom navigation.
    const tablist = page.locator('[role="tablist"]');
    assert.equal(await tablist.getAttribute('aria-orientation'), 'horizontal');
    const tabBox = await tablist.boundingBox();
    assert.equal(tabBox.y + tabBox.height > 844 - 90, true, 'tabs are a bottom bar');
    // Mobile utilities collapse, remain keyboard accessible, and keep
    // tenant scope / role / online / local clock and platform credit visible.
    const more = page.locator('.ros-rail-utilities');
    const summary = more.locator('summary');
    assert.equal(await more.evaluate((node) => node.open), false);
    assert.equal(await page.locator('.ros-scope select').isVisible(), true);
    assert.equal(await page.locator('.ros-meta .ros-chip').count(), 3);
    assert.equal(await page.locator('.ros-meta').isVisible(), true);
    assert.equal(await page.locator('.ros-powered-by').isVisible(), true);
    await summary.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.ros-rail-utilities').open);
    assert.equal(await page.locator('.ros-preferences').isVisible(), true);
    await summary.focus();
    await page.keyboard.press('Space');
    await page.waitForFunction(() => !document.querySelector('.ros-rail-utilities').open);
    // Dark danger button contrast with the real token values.
    const dangerContrast = await page.evaluate(() => {
      const el = document.querySelector('.mh-btn--danger');
      if (!el) return null;
      const parse = (value) => value.match(/\d+(\.\d+)?/g).slice(0, 3).map(Number);
      const lum = ([r, g, b]) => [r, g, b].reduce((sum, v, i) => {
        const c = v / 255;
        return sum + [0.2126, 0.7152, 0.0722][i]
          * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      }, 0);
      const style = getComputedStyle(el);
      const fg = lum(parse(style.color));
      const bg = lum(parse(style.backgroundColor));
      return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
    });
    assert.equal(dangerContrast >= 4.5, true, `dark danger contrast ${dangerContrast}`);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
      false,
      'arabic mobile dark overflows'
    );
    await page.waitForFunction(() => !document.querySelector('#_rht_toaster [role="status"]'), { timeout: 10000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(artifactDir, 'merchant-home-mobile-dark-rtl.png'), fullPage: true });
    await page.evaluate(async () => {
      document.documentElement.className = '';
      document.documentElement.removeAttribute('data-theme');
      document.documentElement.dir = 'ltr';
      document.documentElement.lang = 'en';
      await window.i18n.changeLanguage('en');
    });
    await page.setViewportSize({ width: 1440, height: 1000 });

    // Vertical rail: Up/Down arrows move selection.
    await page.waitForFunction(() => document.querySelector('[role="tablist"]')
      ?.getAttribute('aria-orientation') === 'vertical');
    await page.getByRole('tab', { name: 'Home', exact: true }).focus();
    // ArrowUp wraps to the last rail entry (Displays); ArrowDown from
    // there wraps back to Home. (ArrowDown from Home lands on My
    // shift, whose panel is outside this fixture's mocks.)
    await page.keyboard.press('ArrowUp');
    await page.waitForFunction(() => window.currentSearch.includes('tab=displays'));
    await page.keyboard.press('ArrowDown');
    await page.waitForFunction(() => window.currentSearch.includes('tab=home'));
    await page.getByRole('heading', { name: 'Accepting orders' }).waitFor();

    // Inventory destination opens the operations inventory module.
    await page.getByRole('button', { name: 'Open inventory', exact: true }).first().click();
    await page.waitForFunction(() => window.currentSearch.includes('tab=operations')
      && window.currentSearch.includes('ops=inventory'));
    await page.getByRole('tab', { name: 'Home', exact: true }).click();
    await page.getByRole('heading', { name: 'Accepting orders' }).waitFor();
    // Setup destination opens the setup guide.
    await page.getByRole('button', { name: 'Open setup', exact: true }).first().click();
    await page.locator('#restaurant-setup-title').waitFor();
    await page.getByRole('button', { name: 'Close', exact: true }).click();

    // Other tabs smoke plus schedule/displays deep links.
    for (const label of ['Orders', 'Menu', 'Displays', 'Home']) {
      const expected = { Menu: deferred.RestaurantMenuManager, Displays: deferred.DisplayFleetPanel }[label];
      const moduleLoaded = expected && !moduleRequests.has(expected)
        ? page.waitForRequest(request => new URL(request.url()).pathname === expected) : Promise.resolve();
      await page.getByRole('tab', { name: label, exact: true }).click();
      await moduleLoaded;
      await page.waitForFunction(
        (name) => [...document.querySelectorAll('[role="tab"]')]
          .some((tab) => tab.textContent.trim() === name && tab.getAttribute('aria-selected') === 'true'),
        label
      );
    }
    await page.evaluate(() => window.render('/restaurants/merchant?business=3&tab=schedule'));
    await page.waitForFunction(() => [...document.querySelectorAll('[role="tab"]')]
      .some((tab) => tab.textContent.trim() === 'Staff schedule' && tab.getAttribute('aria-selected') === 'true'));
    await page.waitForFunction(() => window.calls.some(call => call.url.includes('/staff/shifts')));
    assert.ok(moduleRequests.has(deferred.StaffScheduler), 'authorized schedule actually loaded its split module');
    assert.ok(moduleRequests.has(deferred.RestaurantMenuManager), 'menu module loaded on menu tab');
    assert.ok(moduleRequests.has(deferred.DisplayFleetPanel), 'display module loaded on display tab');
    await page.evaluate(() => window.render('/restaurants/merchant?business=3&tab=displays'));
    await page.waitForFunction(() => [...document.querySelectorAll('[role="tab"]')]
      .some((tab) => tab.textContent.trim() === 'Displays' && tab.getAttribute('aria-selected') === 'true'));

    // Landing keeps consumer chrome.
    await installHandler({ mode: 'ready', landing: true });
    await page.evaluate(() => window.render('/restaurants/merchant'));
    await page.getByRole('button', { name: /Add your restaurant/ }).waitFor();
    assert.equal(await page.locator('[data-hide-nav="false"]').count(), 1, 'landing keeps consumer nav');
    assert.equal(await page.locator('[data-hide-footer="false"]').count(), 1, 'landing keeps consumer footer');

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});
