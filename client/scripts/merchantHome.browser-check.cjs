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
  const storeSales = overrides.salesCents ?? 123456;
  const lateException = {
    key: 'late_orders:1', kind: 'late_orders', severity: 'high', count: 2,
    locationId: 1, channel: null, destination: 'orders', params: {}, snoozable: true,
    snooze: snoozed
      ? { reason: 'Runner dispatched', snoozedUntil: '2026-12-18T00:00:00.000Z' }
      : null,
  };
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
            : { accepting: true, acceptingStoreCount: 2, storeCount: 2, paused: false, source: null, reason: null, pausedUntil: null, stores: [] },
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
        active: snoozed ? [] : [lateException],
        activeCount: snoozed ? 0 : 1,
        snoozed: snoozed ? [lateException] : [],
        snoozedCount: snoozed ? 1 : 0,
        cap: 25,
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
        build.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({
          loader: 'jsx',
          resolveDir: root,
          contents: {
            api: mockApi,
            auth: `import { createContext } from 'react'; export const AuthContext = createContext({ user: { id: 'synthetic-manager' } }); export const useAuth = () => ({ user: { id: 'synthetic-manager' } });`,
            shell: `import React from 'react'; export default function PageShell({ children, hideNav, hideFooter }) { return <div data-hide-nav={String(Boolean(hideNav))} data-hide-footer={String(Boolean(hideFooter))}>{children}</div>; }`,
            socket: `export const subscribeRestaurantDisplay = () => () => {};`,
          }[args.path],
        }));
      },
    }],
  });

  const js = bundle.outputFiles.find((file) => file.path.endsWith('.js')).text;
  const css = bundle.outputFiles.find((file) => file.path.endsWith('.css'))?.text || '';
  const styles = fs.readFileSync(path.join(root, 'src/styles/FoodPages.css'), 'utf8');
  const server = http.createServer((req, res) => {
    if (req.url === '/fixture.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(js);
      return;
    }
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
      :root{--primary-color:#9a3412;--app-text:#142036;--muted-text:#475569;--card-bg:#fff;--border-color:#dbe3ef;--soft-bg:#f1f5f9;--app-bg:#f7f9fc}
      html.dark{--primary-color:#fb923c;--app-text:#e2e8f0;--muted-text:#cbd5e1;--card-bg:#162133;--border-color:#475569;--soft-bg:#1e293b;--app-bg:#0b1220}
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
          if (method === 'delete') window.state.paused = false;
          return { data: {} };
        }
        if (url.includes('/merchant-home/exception-snoozes')) {
          window.state.snoozed = method === 'post';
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
    await page.getByRole('dialog', { name: 'Pause Online orders' }).locator('select').selectOption('1');
    await page.getByLabel('Reason (required)').fill('Kitchen backed up');
    // Known open online orders require acknowledgement before submit.
    const ack = page.getByLabel(/open orders on this channel/);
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
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1),
      false,
      'arabic mobile dark overflows'
    );
    await page.screenshot({ path: path.join(artifactDir, 'merchant-home-mobile-dark-rtl.png'), fullPage: true });
    await page.evaluate(async () => {
      document.documentElement.className = '';
      document.documentElement.removeAttribute('data-theme');
      document.documentElement.dir = 'ltr';
      document.documentElement.lang = 'en';
      await window.i18n.changeLanguage('en');
    });
    await page.setViewportSize({ width: 1440, height: 1000 });

    // Other tabs smoke plus schedule/displays deep links.
    for (const label of ['Orders', 'Menu', 'Displays', 'Home']) {
      await page.getByRole('tab', { name: label, exact: true }).click();
      await page.waitForFunction(
        (name) => [...document.querySelectorAll('[role="tab"]')]
          .some((tab) => tab.textContent.trim() === name && tab.getAttribute('aria-selected') === 'true'),
        label
      );
    }
    await page.evaluate(() => window.render('/restaurants/merchant?business=3&tab=schedule'));
    await page.waitForFunction(() => [...document.querySelectorAll('[role="tab"]')]
      .some((tab) => tab.textContent.trim() === 'Staff schedule' && tab.getAttribute('aria-selected') === 'true'));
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
