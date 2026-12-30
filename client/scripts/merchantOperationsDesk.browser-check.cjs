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

const mockApi = `const request = (method, url, body) => window.request(method, url, body);
export default {
  get: (url, config) => request('get', url, config),
  post: (url, body) => request('post', url, body),
  patch: (url, body) => request('patch', url, body),
  put: (url, body) => request('put', url, body),
  delete: (url) => request('delete', url),
};`;

test('merchant operations desk opens one tool at a time', { timeout: 120000 }, async () => {
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'jsx', contents: fixture },
    bundle: true,
    write: false,
    outdir: 'fixture',
    format: 'esm',
    splitting: true,
    entryNames: 'fixture',
    chunkNames: 'chunk-[name]-[hash]',
    metafile: true,
    define: { 'import.meta.env': '{}' },
    loader: { '.css': 'css', '.svg': 'dataurl' },
    plugins: [{
      name: 'ops-desk-mocks',
      setup(build) {
        build.onResolve({ filter: /(^|\/)axios$/ }, (args) => (
          args.path === 'axios' ? null : { path: 'api', namespace: 'mock' }
        ));
        build.onResolve({ filter: /\/context\/AuthContext$/ }, () => ({ path: 'auth', namespace: 'mock' }));
        build.onResolve({ filter: /\/components\/PageShell$/ }, () => ({ path: 'shell', namespace: 'mock' }));
        build.onResolve({ filter: /\/api\/restaurantDisplaySocket$/ }, () => ({ path: 'socket', namespace: 'mock' }));
        // The operator shell renders the language selector and theme
        // toggle; both read app-level contexts the fixture must stand in
        // for, same as merchantHome.browser-check.cjs.
        build.onResolve({ filter: /\/context\/LanguageContext$/ }, () => ({ path: 'language', namespace: 'mock' }));
        build.onResolve({ filter: /\/context\/ThemeContext$/ }, () => ({ path: 'theme', namespace: 'mock' }));
        build.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({
          loader: 'jsx',
          resolveDir: root,
          contents: {
            api: mockApi,
            auth: `import { createContext } from 'react'; export const AuthContext = createContext({ user: { id: 'synthetic-owner' } }); export const useAuth = () => ({ user: { id: 'synthetic-owner' } });`,
            shell: `import React from 'react'; export default function PageShell({ children }) { return <div>{children}</div>; }`,
            socket: `export const subscribeRestaurantDisplay = () => () => {};`,
            language: `export const useLanguage = () => ({ language: 'en', setLanguage: () => {}, preferredLanguage: 'en', setPreferredLanguage: () => {}, availableLanguages: [{ code: 'en', name: 'English', nativeName: 'English' }, { code: 'es', name: 'Spanish', nativeName: 'Español' }] });`,
            theme: `import React, { useState } from 'react'; export const useTheme = () => { const [isDark, setDark] = useState(false); return { isDark, toggleTheme: () => { setDark(!isDark); document.documentElement.classList.toggle('dark', !isDark); } }; };`,
          }[args.path],
        }));
      },
    }],
  });

  const jsFiles = new Map(bundle.outputFiles.filter(file => file.path.endsWith('.js'))
    .map(file => ['/' + path.basename(file.path), file.contents]));
  assert.ok(jsFiles.has('/fixture.js'));
  const css = bundle.outputFiles.filter(file => file.path.endsWith('.css')).map(file => file.text).join('\n');
  const deferred = Object.fromEntries(['RestaurantTrainingPanels', 'RestaurantReportsPanel'].map(name => {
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
    res.end(`<!doctype html><html><head><meta charset="utf-8"><style>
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
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  const moduleRequests = new Set();
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1') return route.abort();
    if (jsFiles.has(url.pathname)) moduleRequests.add(url.pathname);
    return route.continue();
  });
  page.on('pageerror', (error) => errors.push(error.message));
  // Synthetic mounted test never contacts third-party providers.
  // First-party resource failures still fail the test.
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`);
  });
  page.on('requestfailed', (request) => {
    if (request.url().startsWith('http://127.0.0.1')) errors.push(`first-party request failed: ${request.url()}`);
  });
  const artifactDir = process.env.ARTIFACT_DIR || path.join(require('node:os').tmpdir(), 'oxsteed-operations-desk');
  fs.mkdirSync(artifactDir, { recursive: true });

  try {
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.waitForFunction(() => window.render);
    await page.evaluate(() => {
      window.calls = [];
      window.request = async (method, url, body) => {
        window.calls.push({ method, url, ...(method === 'get' && body?.params ? {params:body.params} : {}) });
        if (url.includes('/food/my/restaurants')) {
          return { data: { restaurants: [{
            id: 9,
            business_id: 3,
            display_name: 'Synthetic Kitchen',
            status: 'active',
            address_city: 'Brooklyn',
            address_state: 'NY',
            effective_role: 'owner',
            permissions: ['*'],
            currency_code: 'USD',
            is_accepting_orders_now: true,
            timezone: 'America/New_York',
          }] } };
        }
        if (url.includes('/inventory/items')) {
          return { data: { items: [
            { id: 1, name: 'Tomatoes', category: 'produce', quantity: 1, unit: 'lb', is_low: true },
            { id: 2, name: 'Rice', category: 'dry_goods', quantity: 20, unit: 'lb', is_low: false },
          ] } };
        }
        if (url === '/restaurants/9/operations/stores') return { data: { stores: [{ id: 91, name: 'Synthetic Downtown', timezone: 'America/New_York', is_primary: true }], brandAccess: false } };
        if (url.includes('/checklist-runs')) return { data: { runs: [{ id: 4, status: 'completed' }] } };
        if (url.includes('/checklists')) {
          return { data: { checklists: [
            { id: 1, name: 'Opening', checklist_type: 'opening', is_active: true, tasks: [{ id: 1, is_active: true }] },
          ] } };
        }
        if (url.includes('/sops')) return { data: { sops: [] } };
        if (url.includes('/screens/control')) return { data: { enabled: true, devices: [], tickets: [], revision: 1 } };
        return { data: {} };
      };
      window.render('/restaurants/merchant?business=3&tab=operations');
    });

    await page.getByRole('heading', { name: 'Operations', exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Floor', exact: true }).waitFor();
    for (const file of Object.values(deferred)) assert.equal(moduleRequests.has(file), false, 'unopened Operations tool loaded initially');
    // Ops panels mount on first visit only, so their counts are unknown
    // on the board: unknown hides, it never reads as a count or an
    // all-clear. The low-stock chip appears only after Inventory has
    // been visited and reported its real count (asserted below).
    assert.equal(await page.getByRole('button', { name: '1 low stock', exact: true }).count(), 0, 'unknown low-stock count must not render before Inventory is visited');
    assert.equal(await page.getByRole('heading', { name: 'In-store screen control center' }).count(), 0);
    assert.equal(await page.getByRole('heading', { name: 'HQ console', exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
    assert.deepEqual(await page.evaluate(() => window.calls.filter(({ url }) => /\/screens\/control|\/reports\/|\/accounting\/|\/hq\/|\/inventory\/items|\/checklists|\/sops|\/training\//.test(url))), [], 'unopened tools should not load their data behind the board');

    await page.getByRole('searchbox', { name: 'Find a tool' }).fill('ingredients');
    assert.equal(await page.locator('.fd-ops-tile:visible').count(), 1);
    await page.getByRole('searchbox', { name: 'Find a tool' }).fill('no matching tool');
    await page.getByText('No tools match your search. Try another word.').waitFor();
    await page.getByRole('button', { name: 'Clear search', exact: true }).click();
    assert.equal(await page.locator('.fd-ops-tile:visible').count(), 15); // 14 + persona-ops console (Groups 7-8)

    await page.screenshot({ path: path.join(artifactDir, 'operations-desk-desktop.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'mobile board overflows');
    await page.screenshot({ path: path.join(artifactDir, 'operations-desk-mobile.png'), fullPage: true });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => { document.documentElement.className = 'dark'; });
    await page.screenshot({ path: path.join(artifactDir, 'operations-desk-dark.png'), fullPage: true });
    await page.evaluate(() => { document.documentElement.className = ''; });

    // First visit loads Inventory and reports its count; back on the
    // board the now-known low-stock chip shows and opens the tool.
    await page.getByRole('button', { name: /^Inventory\b/ }).click();
    await page.getByRole('heading', { name: 'Inventory', exact: true }).waitFor();
    await page.getByText('Tomatoes', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'All tools', exact: true }).click();
    await page.getByRole('heading', { name: 'Floor', exact: true }).waitFor();
    await page.getByRole('button', { name: '1 low stock', exact: true }).waitFor();
    await page.getByRole('button', { name: '1 low stock', exact: true }).click();
    await page.getByRole('heading', { name: 'Inventory', exact: true }).waitFor();
    await page.getByText('Tomatoes', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'All tools', exact: true }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Floor', exact: true }).count(), 0);
    await page.screenshot({ path: path.join(artifactDir, 'operations-inventory-open.png'), fullPage: true });

    // Direct navigation keeps an unfinished form and the active tool visible.
    await page.getByRole('button', { name: 'New item', exact: true }).click();
    await page.getByLabel('Item name', { exact: true }).fill('Unsaved ingredient');
    await page.getByRole('navigation', { name: 'Operating tools' }).getByRole('button', { name: 'Checklists', exact: true }).click();
    await page.getByRole('heading', { name: 'Checklists', exact: true }).waitFor();
    assert.equal(await page.locator('.fd-ops-workspace').evaluate((el) => el === document.activeElement), true);
    await page.getByRole('navigation', { name: 'Operating tools' }).getByRole('button', { name: 'Inventory', exact: true }).click();
    await page.getByRole('heading', { name: 'Inventory', exact: true }).waitFor();
    assert.equal(await page.getByLabel('Item name', { exact: true }).inputValue(), 'Unsaved ingredient');
    assert.equal(await page.getByRole('navigation', { name: 'Operating tools' }).getByRole('button', { name: 'Inventory', exact: true }).getAttribute('aria-current'), 'page');

    // Training is an authorized owner tool. The first click requests the actual
    // split entry and its scoped APIs; no unrelated deferred Reports module.
    await page.getByRole('navigation', { name: 'Operating tools' }).getByRole('button', { name: 'Staff training', exact: true }).click();
    await page.waitForFunction(() => window.calls.some(({ url }) => url === '/restaurants/9/training/modules'));
    assert.ok(moduleRequests.has(deferred.RestaurantTrainingPanels));
    assert.equal(moduleRequests.has(deferred.RestaurantReportsPanel), false);
    await page.getByRole('navigation', { name: 'Operating tools' }).getByRole('button', { name: 'Inventory', exact: true }).click();
    await page.getByRole('heading', { name: 'Inventory', exact: true }).waitFor();
    assert.equal(await page.getByLabel('Item name', { exact: true }).inputValue(), 'Unsaved ingredient');

    // A deferred tool loads on first visit and keeps its controls on return.
    await page.getByRole('navigation', { name: 'Operating tools' }).getByRole('button', { name: 'Reports', exact: true }).click();
    await page.locator('#rpt-from').fill('2026-01-01');
    assert.ok(moduleRequests.has(deferred.RestaurantReportsPanel), 'Reports module loaded on first visit');
    await page.waitForFunction(() => window.calls.some(({ url }) => url.endsWith('/reports/sales')));
    await page.getByRole('navigation', { name: 'Operating tools' }).getByRole('button', { name: 'Inventory', exact: true }).click();
    await page.getByRole('heading', { name: 'Inventory', exact: true }).waitFor();
    await page.getByRole('navigation', { name: 'Operating tools' }).getByRole('button', { name: 'Reports', exact: true }).click();
    await page.getByRole('heading', { name: 'Reports', exact: true }).waitFor();
    assert.equal(await page.locator('#rpt-from').inputValue(), '2026-01-01');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('combobox', { name: 'Switch tool', exact: true }).selectOption('inventory');
    await page.getByRole('heading', { name: 'Inventory', exact: true }).waitFor();
    assert.equal(await page.getByLabel('Item name', { exact: true }).inputValue(), 'Unsaved ingredient');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'mobile workspace overflows');
    await page.screenshot({ path: path.join(artifactDir, 'operations-inventory-mobile.png'), fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.getByRole('button', { name: 'All tools', exact: true }).click();
    await page.getByRole('heading', { name: 'Floor', exact: true }).waitFor();
    assert.equal(await page.locator('.fd-ops-groups').evaluate((el) => el === document.activeElement), true);
    assert.equal(await page.getByRole('heading', { name: 'Inventory', exact: true }).count(), 0);

    await page.getByRole('button', { name: /In-store screens/ }).click();
    await page.getByRole('heading', { name: 'In-store screen control center' }).waitFor();
    await page.screenshot({ path: path.join(artifactDir, 'operations-screens-open.png'), fullPage: true });

    await page.evaluate(() => window.render('/restaurants/merchant?business=3&tab=operations&ops=checklists'));
    await page.getByRole('heading', { name: 'Checklists', exact: true }).waitFor();
    await page.getByRole('heading', { name: 'Opening', exact: true }).waitFor();
    assert.ok(await page.evaluate(() => window.calls.some(({url,params}) => url === '/restaurants/9/checklist-runs' && params?.locationId === '91')), 'checklist runs must load for the authorized fixture store');
    assert.equal(await page.getByRole('heading', { name: 'Floor', exact: true }).count(), 0);

    // A display-only role must not paint a manager tool from the ops query.
    // The board stays hidden, manager panels are not mounted, and screens stay
    // hidden until a later effect — and that effect used to leave ops=inventory
    // in the query, so a refresh repeated the blank frame.
    await page.evaluate(() => {
      const previous = window.request;
      window.request = async (method, url) => {
        if (url.includes('/food/my/restaurants')) {
          return { data: { restaurants: [
            {
              id: 9,
              business_id: 3,
              display_name: 'Synthetic Kitchen',
              status: 'active',
              address_city: 'Brooklyn',
              address_state: 'NY',
              effective_role: 'owner',
              permissions: ['*'],
              currency_code: 'USD',
              is_accepting_orders_now: true,
              timezone: 'America/New_York',
            },
            {
              id: 11,
              business_id: 4,
              display_name: 'Display Counter',
              status: 'active',
              address_city: 'Brooklyn',
              address_state: 'NY',
              effective_role: 'staff',
              permissions: ['display.manage'],
              currency_code: 'USD',
              is_accepting_orders_now: true,
              timezone: 'America/New_York',
            },
          ] } };
        }
        return previous(method, url);
      };
      window.blankOpsFrames = 0;
      window.opsBlankTrace = [];
      const noteBlank = () => {
        const board = document.querySelector('.fd-ops-groups');
        const workspace = document.querySelector('.fd-ops-workspace');
        if (!board || !workspace || !board.hasAttribute('hidden')) return;
        const screens = document.querySelector('.fd-ops-screen-slot');
        const screensShown = Boolean(screens && !screens.hasAttribute('hidden'));
        const cardShown = Boolean(workspace.querySelector('.fd-settings-card:not([hidden])'));
        window.opsBlankTrace.push({ screensShown, cardShown });
        if (!screensShown && !cardShown) window.blankOpsFrames += 1;
      };
      // Sample during commit. Passive effects correct `active` after the first
      // paint, so a mutation observer can miss the empty frame entirely.
      if (!window.opsBlankHooked) {
        window.opsBlankHooked = true;
        for (const method of ['appendChild', 'insertBefore']) {
          const original = Element.prototype[method];
          Element.prototype[method] = function patched(node) {
            const result = original.apply(this, arguments);
            const element = node && node.nodeType === 1 ? node : null;
            if (element && (element.classList?.contains('fd-ops-workspace') || element.querySelector?.('.fd-ops-workspace'))) noteBlank();
            return result;
          };
        }
      }
      window.render('/restaurants/merchant?business=4&tab=operations&ops=inventory');
    });

    await page.getByRole('heading', { name: 'In-store screen control center' }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Inventory', exact: true }).count(), 0);
    assert.equal(await page.getByRole('heading', { name: 'Floor', exact: true }).count(), 0);
    const displayOnlyDesk = await page.evaluate(() => ({
      blank: window.blankOpsFrames,
      trace: window.opsBlankTrace,
    }));
    assert.equal(displayOnlyDesk.blank, 0, `display-only ops=inventory painted an empty workspace ${JSON.stringify(displayOnlyDesk.trace)}`);
    await page.waitForFunction(() => window.currentSearch.includes('ops=screens') && !window.currentSearch.includes('inventory'));
    await page.screenshot({ path: path.join(artifactDir, 'operations-display-only-screens.png'), fullPage: true });
    const refreshedSearch = await page.evaluate(() => window.currentSearch);
    await page.evaluate((search) => {
      window.blankOpsFrames = 0;
      window.opsBlankTrace = [];
      window.render(`/restaurants/merchant${search}`);
    }, refreshedSearch);
    await page.getByRole('heading', { name: 'In-store screen control center' }).waitFor();
    assert.equal(await page.evaluate(() => window.blankOpsFrames), 0, 'refresh replayed an empty workspace');
    await page.waitForFunction(() => window.currentSearch.includes('ops=screens') && !window.currentSearch.includes('inventory'));

    await page.evaluate(() => {
      window.blankOpsFrames = 0;
      window.render('/restaurants/merchant?business=3&tab=operations&ops=inventory');
    });
    await page.getByRole('heading', { name: 'Inventory', exact: true }).waitFor();
    await page.evaluate(() => { window.blankOpsFrames = 0; });
    await page.getByLabel('Select restaurant').selectOption('11');
    await page.getByRole('heading', { name: 'Display Counter', exact: true }).waitFor();
    await page.getByRole('heading', { name: 'In-store screen control center' }).waitFor();
    assert.equal(await page.getByRole('heading', { name: 'Inventory', exact: true }).count(), 0);
    await page.waitForFunction(() => window.currentSearch.includes('ops=screens') && !window.currentSearch.includes('inventory'));
    assert.equal(await page.evaluate(() => window.blankOpsFrames), 0, 'switching to a display-only restaurant kept the manager tool');
    await page.screenshot({ path: path.join(artifactDir, 'operations-display-only-switch.png'), fullPage: true });

    await page.evaluate(() => window.render('/restaurants/merchant?business=3&tab=operations&ops=checklists'));
    await page.getByRole('heading', { name: 'Checklists', exact: true }).waitFor();

    for (const [language, label] of Object.entries({ en: 'Home', es: 'Inicio', fr: 'Accueil', ht: 'Akèy', ar: 'الرئيسية' })) {
      await page.evaluate((language) => window.i18n.changeLanguage(language), language);
      await page.getByRole('tab', { name: label, exact: true }).waitFor();
    }

    await page.evaluate(async () => {
      document.documentElement.dir = 'rtl';
      document.documentElement.lang = 'ar';
      await window.i18n.changeLanguage('ar');
    });
    await page.getByRole('button', { name: 'كل الأدوات', exact: true }).click();
    await page.getByRole('heading', { name: 'الصالة', exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false, 'arabic mobile overflows');
    await page.screenshot({ path: path.join(artifactDir, 'operations-desk-arabic-mobile.png'), fullPage: true });

    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server.close();
  }
});
