// Exercise the Page Visibility admin page and the admin banner without
// production writes: the table renders, the hide dialog requires a reason,
// restore posts the right pattern, and the banner shows for an admin on a
// hidden page. Follows the profileVisibility.browser-check.cjs pattern
// (esbuild bundle with mocks, real CSS not needed).
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

const SEARCH_RESULTS = {
  results: [
    { pattern: '/careers', scope: 'exact', section: 'careers', title: 'Careers landing', is_hidden: false },
    { pattern: '/careers/salaries', scope: 'exact', section: 'careers', title: 'Salaries lookup', is_hidden: true, hidden_reason: 'admin_decision', hidden_by: 'admin-1', hidden_by_name: 'Emile', hidden_at: '2026-12-08T11:05:00.000Z', hidden_note: '' },
    { pattern: '/careers/*', scope: 'section', section: 'careers', title: 'All Careers sub-pages', is_hidden: false },
    { pattern: '/order-food', scope: 'exact', section: 'food', title: 'Order food', is_hidden: true, hidden_reason: 'non_compliance', hidden_by: 'admin-1', hidden_by_name: 'Emile', hidden_at: '2026-12-06T16:12:00.000Z', hidden_note: '' },
  ],
  total: 4, page: 1, limit: 25, hasMore: false,
};

function apiMock({ failRestore = false, bannerCanRestore = true, failBanner = false } = {}) {
  return `export default {
    get: async (url) => {
      window.requests.push(url);
      await new Promise(resolve => setTimeout(resolve, 30));
      // ADMIN-A6/A7: the banner resolves its covering rule from the
      // read-only banner endpoint, never the grant-gated search. The
      // section rule covers /careers/salaries; after a restore the
      // endpoint re-resolves to not hidden.
      if (url.endsWith('/banner')) {
        if (${failBanner}) throw new Error('banner lookup failed');
        if (window.__bannerRestored) return { data: { hidden: false, pattern: null, scope: null, hidden_by_name: null, hidden_at: null, can_restore: ${bannerCanRestore} } };
        return { data: { hidden: true, pattern: '/careers/*', scope: 'section', hidden_by_name: 'Emile', hidden_at: '2026-12-08T11:05:00.000Z', can_restore: ${bannerCanRestore} } };
      }
      if (url.endsWith('/search')) return { data: ${JSON.stringify(SEARCH_RESULTS)} };
      if (url.endsWith('/counts')) return { data: { total_routes: 343, hidden_now: 2, sections_hidden: 1, actions_this_month: 14 } };
      if (url.endsWith('/audit')) return { data: { entries: [
        { id: 'a1', action: 'hide', pattern: '/order-food', scope: 'exact', reason: 'non_compliance', note: '', actor_name: 'Emile', created_at: '2026-12-06T16:12:00.000Z' },
        { id: 'a2', action: 'restore', pattern: '/careers/employers', scope: 'exact', reason: null, note: '', actor_name: 'Emile', created_at: '2026-12-05T09:40:00.000Z' }
      ] } };
      return { data: {} };
    },
    post: async (url, body) => {
      window.writes.push({ url, body });
      await new Promise(resolve => setTimeout(resolve, 30));
      if (${failRestore} && url.endsWith('/restore')) throw new Error('restore failed');
      if (url.endsWith('/restore')) window.__bannerRestored = true;
      return { data: { rule: { ...body, is_hidden: url.endsWith('/hide') } } };
    },
    put: async () => { window.writes.push({ url: 'PUT', body: null }); throw new Error('Unexpected write'); }
  };`;
}

const i18nMock = `const t = (key, options = {}) => {
  const value = key.split('.').reduce((node, part) => node?.[part], window.catalog);
  return String(typeof value === 'string' ? value : options.defaultValue || key)
    .replace(/\\{\\{(\\w+)\\}\\}/g, (_, name) => String(options[name] ?? ''));
}; export const useTranslation = () => ({t});`;

test('page visibility table renders, hide dialog requires a reason, restore posts', async () => {
  const root = path.resolve(__dirname, '..');
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/en.json'), 'utf8'));
  const mocks = {
    '../../api/axios': apiMock(),
    '../../hooks/useAuth': `const value = { user: { id: 'operator', role: 'super_admin' } }; export const useAuth = () => value;`,
    '../../utils/logger': `export default { error() {}, warn() {} };`,
    'react-i18next': i18nMock,
  };
  const bundle = await build({
    stdin: {
      resolveDir: root, loader: 'jsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import Page from './src/admin/pages/PageVisibilityPage.jsx';
      createRoot(document.getElementById('root')).render(<React.StrictMode><Page /></React.StrictMode>);
    `,
    },
    bundle: true, write: false, jsx: 'automatic', loader: { '.css': 'empty' },
    define: { 'import.meta.env': '{}' },
    plugins: [{
      name: 'page-visibility-fixtures',
      setup(plugin) {
        plugin.onResolve({ filter: /.*/ }, (args) => (mocks[args.path]
          ? { path: args.path, namespace: 'fixture' } : undefined));
        plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
          contents: mocks[args.path], loader: 'js', resolveDir: root,
        }));
      },
    }],
  });
  const server = http.createServer((request, response) => {
    if (request.url === '/app.js') {
      response.setHeader('Content-Type', 'text/javascript');
      response.end(bundle.outputFiles[0].contents);
      return;
    }
    if (request.url === '/api/page-visibility/hidden') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ hidden: [] }));
      return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<div id="root"></div><script>
      window.catalog=${JSON.stringify(catalog).replace(/</g, '\\u003c')};
      window.requests=[]; window.writes=[];
      </script><script type="module" src="/app.js"></script>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByText('/careers/salaries', { exact: true }).waitFor();
    await page.getByText('343', { exact: true }).waitFor();
    await page.getByText('Hidden', { exact: true }).first().waitFor();
    assert.ok(await page.evaluate(() => window.requests.some((url) => url.endsWith('/search'))));
    assert.ok(await page.evaluate(() => window.requests.some((url) => url.endsWith('/counts'))));

    // Audit trail is collapsed until opened.
    await page.getByTestId('pv-audit-toggle').click();
    const audit = page.getByTestId('pv-audit');
    await audit.getByText('/order-food', { exact: true }).waitFor();
    await audit.getByText('Reason: Non-compliance').waitFor();

    // Restore posts the exact pattern and scope of the hidden row.
    await page.getByTestId('pv-restore').first().click();
    await page.waitForFunction(() => window.writes.some((w) => w.url.endsWith('/restore')));
    const restoreWrite = await page.evaluate(() => window.writes.find((w) => w.url.endsWith('/restore')));
    assert.deepEqual(restoreWrite.body, { pattern: '/careers/salaries', scope: 'exact' });

    // Hide dialog opens with the reason required: confirm stays disabled
    // until a reason is chosen, then the hide posts with reason + note.
    await page.getByTestId('pv-hide').first().click();
    await page.getByTestId('pv-hide-dialog').waitFor();
    await page.getByRole('heading', { name: 'Hide /careers' }).waitFor();
    assert.equal(await page.getByTestId('pv-confirm-hide').isDisabled(), true);
    await page.getByTestId('pv-hide-reason').selectOption('admin_decision');
    await page.getByTestId('pv-hide-note').fill('Salary data under review.');
    assert.equal(await page.getByTestId('pv-confirm-hide').isDisabled(), false);
    await page.getByTestId('pv-confirm-hide').click();
    await page.waitForFunction(() => window.writes.some((w) => w.url.endsWith('/hide')));
    const hideWrite = await page.evaluate(() => window.writes.find((w) => w.url.endsWith('/hide')));
    assert.deepEqual(hideWrite.body, { pattern: '/careers', scope: 'exact', reason: 'admin_decision', note: 'Salary data under review.' });
    await page.getByTestId('pv-hide-dialog').waitFor({ state: 'detached' });

    // Mobile stacking is CSS (PageVisibilityPage.css media query); the
    // fixture bundles with loader { '.css': 'empty' } per the house
    // fixture pattern, so it is verified separately with the real
    // stylesheet loaded (390px: no horizontal overflow).
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
});

// Shared banner fixture: bundle HiddenPageBanner alone at a hidden path,
// with the public hidden-patterns fetch stubbed to a section rule.
async function renderBanner({ role = 'super_admin', apiOptions = {} } = {}) {
  const root = path.resolve(__dirname, '..');
  const catalog = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/en.json'), 'utf8'));
  const mocks = {
    '../api/axios': apiMock(apiOptions),
    '../hooks/useAuth': `const value = { user: { id: 'operator', role: '${role}' } }; export const useAuth = () => value;`,
    '../utils/logger': `export default { error() {}, warn() {} };`,
    'react-i18next': i18nMock,
  };
  const bundle = await build({
    stdin: {
      resolveDir: root, loader: 'jsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { MemoryRouter } from 'react-router-dom';
      import Banner from './src/components/HiddenPageBanner.jsx';
      createRoot(document.getElementById('root')).render(
        <MemoryRouter initialEntries={['/careers/salaries']}><Banner /></MemoryRouter>
      );
    `,
    },
    bundle: true, write: false, jsx: 'automatic', loader: { '.css': 'empty' },
    define: { 'import.meta.env': '{}' },
    plugins: [{
      name: 'page-visibility-banner-fixtures',
      setup(plugin) {
        plugin.onResolve({ filter: /.*/ }, (args) => (mocks[args.path]
          ? { path: args.path, namespace: 'fixture' } : undefined));
        plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
          contents: mocks[args.path], loader: 'js', resolveDir: root,
        }));
      },
    }],
  });
  const server = http.createServer((request, response) => {
    if (request.url === '/app.js') {
      response.setHeader('Content-Type', 'text/javascript');
      response.end(bundle.outputFiles[0].contents);
      return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<div id="root"></div><script>
      window.catalog=${JSON.stringify(catalog).replace(/</g, '\\u003c')};
      window.requests=[]; window.writes=[];
      </script><script type="module" src="/app.js"></script>`);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // The public hidden-patterns endpoint is plain window.fetch in the
  // shared client util; stub it before the bundle loads.
  await page.addInitScript(() => {
    window.fetch = async (url) => ({
      ok: true,
      json: async () => ({ hidden: [{ pattern: '/careers/*', scope: 'section' }] }),
    });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const close = async () => {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  };
  return { page, errors, close };
}

test('admin banner shows who/when and Restore targets the covering section rule', async () => {
  const { page, errors, close } = await renderBanner();
  try {
    const banner = page.getByTestId('hidden-page-banner');
    await banner.waitFor();
    await page.getByText('Hidden from the public by Emile, Dec 8, 2026', { exact: true }).waitFor();
    // The banner resolved via the banner endpoint, not the search.
    assert.ok(await page.evaluate(() => window.requests.some((url) => url.endsWith('/banner'))));
    assert.ok(await page.evaluate(() => !window.requests.some((url) => url.endsWith('/search'))));
    await page.getByTestId('hidden-page-banner-restore').click();
    await page.waitForFunction(() => window.writes.some((w) => w.url.endsWith('/restore')));
    const restoreWrite = await page.evaluate(() => window.writes.find((w) => w.url.endsWith('/restore')));
    // ADMIN-A7: the concrete /careers/salaries path restores the section
    // rule that covers it, then the endpoint re-resolves to not hidden.
    assert.deepEqual(restoreWrite.body, { pattern: '/careers/*', scope: 'section' });
    await banner.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test('SWEEP-2: admin banner shows an error when restore fails, and stays visible', async () => {
  const { page, errors, close } = await renderBanner({ apiOptions: { failRestore: true } });
  try {
    const banner = page.getByTestId('hidden-page-banner');
    await banner.waitFor();
    const restoreButton = page.getByTestId('hidden-page-banner-restore');
    await restoreButton.click();
    await page.waitForFunction(() => window.writes.some((w) => w.url.endsWith('/restore')));
    // The restore failed: the error is shown, the button is usable again,
    // and the banner stays (the page is still hidden).
    await page.getByTestId('hidden-page-banner-restore-error').waitFor();
    await page.getByText('Could not restore this page. Please try again.', { exact: true }).waitFor();
    assert.equal(await restoreButton.isEnabled(), true);
    await banner.waitFor({ state: 'attached' });
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test('ADMIN-A6: a non-grant admin sees who/when but no Restore control', async () => {
  const { page, errors, close } = await renderBanner({
    role: 'admin',
    apiOptions: { bannerCanRestore: false },
  });
  try {
    await page.getByTestId('hidden-page-banner').waitFor();
    await page.getByText('Hidden from the public by Emile, Dec 8, 2026', { exact: true }).waitFor();
    assert.equal(await page.getByTestId('hidden-page-banner-restore').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.writes), []);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test('ADMIN-A6: a failed banner lookup fails closed to generic text, no Restore', async () => {
  const { page, errors, close } = await renderBanner({ apiOptions: { failBanner: true } });
  try {
    await page.getByTestId('hidden-page-banner').waitFor();
    await page.getByText('Hidden from the public', { exact: true }).waitFor();
    assert.equal(await page.getByTestId('hidden-page-banner-restore').count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

// Shared route-gate fixture (ADMIN-A8): bundle HiddenPageRouteGate alone
// at a path, with auth mocked and the public hidden-patterns fetch
// stubbed to a section rule covering /careers/salaries.
async function renderGate({ user = null, loading = false, entry = '/careers/salaries' } = {}) {
  const root = path.resolve(__dirname, '..');
  const mocks = {
    '../hooks/useAuth': `const value = { user: ${JSON.stringify(user)}, loading: ${loading} }; export const useAuth = () => value;`,
  };
  const bundle = await build({
    stdin: {
      resolveDir: root, loader: 'jsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { MemoryRouter } from 'react-router-dom';
      import Gate from './src/components/HiddenPageRouteGate.jsx';
      createRoot(document.getElementById('root')).render(
        <MemoryRouter initialEntries={['${entry}']}>
          <Gate notFound={<div>NOTFOUND</div>} loading={<div>LOADING</div>}>
            <div>PAGE</div>
          </Gate>
        </MemoryRouter>
      );
    `,
    },
    bundle: true, write: false, jsx: 'automatic', loader: { '.css': 'empty' },
    define: { 'import.meta.env': '{}' },
    plugins: [{
      name: 'page-visibility-gate-fixtures',
      setup(plugin) {
        plugin.onResolve({ filter: /.*/ }, (args) => (mocks[args.path]
          ? { path: args.path, namespace: 'fixture' } : undefined));
        plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
          contents: mocks[args.path], loader: 'js', resolveDir: root,
        }));
      },
    }],
  });
  const server = http.createServer((request, response) => {
    if (request.url === '/app.js') {
      response.setHeader('Content-Type', 'text/javascript');
      response.end(bundle.outputFiles[0].contents);
      return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end('<div id="root"></div><script type="module" src="/app.js"></script>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.fetch = async () => ({
      ok: true,
      json: async () => ({ hidden: [{ pattern: '/careers/*', scope: 'section' }] }),
    });
  });
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  const close = async () => {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
  };
  return { page, errors, close };
}

test('ADMIN-A8: gate swaps a hidden page to NotFound for guests and non-admins', async () => {
  for (const user of [null, { id: 'u1', role: 'customer' }]) {
    const { page, errors, close } = await renderGate({ user });
    try {
      await page.getByText('NOTFOUND', { exact: true }).waitFor();
      assert.equal(await page.getByText('PAGE', { exact: true }).count(), 0);
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  }
});

test('ADMIN-A8: gate renders children for admins and on visible paths', async () => {
  const admin = await renderGate({ user: { id: 'a1', role: 'admin' } });
  try {
    await admin.page.getByText('PAGE', { exact: true }).waitFor();
    // Give the patterns fetch time to resolve; the page must stay.
    await admin.page.waitForTimeout(300);
    assert.equal(await admin.page.getByText('NOTFOUND', { exact: true }).count(), 0);
    assert.deepEqual(admin.errors, []);
  } finally {
    await admin.close();
  }
  const guest = await renderGate({ user: null, entry: '/careers' });
  try {
    await guest.page.getByText('PAGE', { exact: true }).waitFor();
    await guest.page.waitForTimeout(300);
    assert.equal(await guest.page.getByText('NOTFOUND', { exact: true }).count(), 0);
    assert.deepEqual(guest.errors, []);
  } finally {
    await guest.close();
  }
});

test('ADMIN-A8: gate shows the loading shell on a hidden path while auth loads', async () => {
  const { page, errors, close } = await renderGate({ user: null, loading: true });
  try {
    await page.getByText('LOADING', { exact: true }).waitFor();
    assert.equal(await page.getByText('PAGE', { exact: true }).count(), 0);
    assert.equal(await page.getByText('NOTFOUND', { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
