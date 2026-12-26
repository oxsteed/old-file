const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const postcss = require('postcss');
const tailwind = require('@tailwindcss/postcss');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

test('an Owner application can open linked Business Launch intake and show its independent status', { timeout: 30_000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'jsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { BrowserRouter, Routes, Route } from 'react-router-dom';
      import { createInstance } from 'i18next';
      import { I18nextProvider } from 'react-i18next';
      import ApplicationsPage from './src/pages/Settings/ApplicationsPage.jsx';
      import ConsultingIntakePage from './src/pages/ConsultingIntakePage.jsx';
      import legacy from './src/locales/en.json';
      import common from './src/i18n/locales/en/common.json';

      const i18n = createInstance();
      i18n.init({ lng: 'en', resources: { en: { translation: legacy, common } }, interpolation: { escapeValue: false } }).then(() => {
        createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><BrowserRouter><Routes>
          <Route path="/settings/applications" element={<ApplicationsPage />} />
          <Route path="/consulting-intake" element={<ConsultingIntakePage />} />
        </Routes></BrowserRouter></I18nextProvider>);
      });
    ` },
    bundle: true, write: false, jsx: 'automatic', loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'business-launch-shell', setup(plugin) {
      const fixtures = {
        'AuthContext': `export const useAuth = () => ({ user: { id: 'applicant', role: 'customer', email: 'applicant@example.invalid' } });`,
        'PageShell': `export default ({ children }) => children;`,
      };
      plugin.onResolve({ filter: /\/(AuthContext|Navbar|Footer|PageShell|PageMeta)$/ }, ({ path }) => ({ path, namespace: 'fixture' }));
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({
        contents: fixtures[path.basename(args.path)] || 'export default () => null;',
      }));
    } }],
  });
  // Real intake layout is scoped through CSS; an unstyled fixture leaves
  // the sticky services sidebar in normal flow. Keep synthetic API mocks
  // but exercise the actual page styles through the linked launch route.
  const indexPath = path.join(root, 'src/index.css');
  const index = fs.readFileSync(indexPath, 'utf8').replace('@import "tailwindcss";',
    '@import "tailwindcss" source(none);\n@source "./pages/ConsultingIntakePage.jsx";\n@source "./pages/Settings/ApplicationsPage.jsx";\n@source "./components";');
  const theme = (await postcss([tailwind({ base: root, optimize: false })]).process(index, { from: indexPath })).css;
  const intakeCss = [theme,'body{margin:0}', ...['src/styles/ConsultingExperience.css','src/pages/ConsultingIntakePage.css'].map(file => fs.readFileSync(path.join(root, file),'utf8'))].join('\n');
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage();
    const submissions = [];
    const application = {
      id: '321', capability: 'business.own', status: 'draft', version: 1,
      subjectDisplay: { kind: 'new_business', name: null }, availableActions: [], answers: {},
    };
    let hasApplication = false;
    await page.route('http://business-launch.test/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      const method = route.request().method();
      if (pathname === '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text });
      if (pathname === '/fixture.css') return route.fulfill({ contentType: 'text/css', body: intakeCss });
      if (pathname === '/api/me/access') return route.fulfill({ json: { accountId: 'applicant', access: { personal: ['customer'] } } });
      if (pathname === '/api/me/access-policies') return route.fulfill({ json: { policies: [{
        capability: 'business.own', applicantMayRequest: true, subjectTypes: ['business_proposal', 'business'], form: { fields: [] },
      }] } });
      if (pathname === '/api/me/access-requests') {
        if (method === 'POST') {
          submissions.push(route.request().postDataJSON());
          hasApplication = true;
          return route.fulfill({ status: 201, json: { request: application } });
        }
        return route.fulfill({ json: { requests: hasApplication ? [application] : [] } });
      }
      if (pathname === '/api/me/applications') {
        // The inbox row follows the same application object, including the
        // Business Launch status the intake writes after it is submitted.
        const items = hasApplication ? [{
          id: 'app-321', source: 'access_request', sourceId: '321', capability: 'business.own',
          sector: 'business_owner', titleKey: 'access.areas.business_owner.title', status: application.status,
          sourceStatus: application.status, group: 'action', needsAction: true,
          createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
          submittedAt: null, decidedAt: null, reapplyAfter: null, canReapply: false,
          reviewerPrompt: null, responseDueAt: null, href: '/settings/applications?request=321',
          openHref: null, businessLaunch: application.businessLaunch || null,
          subjectType: 'business_proposal', timeline: [],
        }] : [];
        const counts = { all: items.length, action: items.length, in_review: 0, approved: 0, closed: 0 };
        return route.fulfill({ json: { items, counts, badgeCount: items.length } });
      }
      if (pathname === `/api/me/access-requests/${application.id}`) return route.fulfill({ json: { request: application } });
      if (pathname === '/api/consulting/business-launch/submit') {
        submissions.push(route.request().postDataJSON());
        application.businessLaunch = { status: 'pending' };
        return route.fulfill({ status: 201, json: { requestId: 'fixture-launch' } });
      }
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script defer src="/fixture.js"></script></body></html>' });
    });

    // The applyable list no longer has a visible Apply button on this page;
    // a new capability is started through the ?apply hand-off, which creates
    // the draft, opens the editor, and refreshes the inbox row that carries
    // the Business Launch link.
    await page.goto('http://business-launch.test/settings/applications?apply=business.own');
    await page.getByRole('link', { name: 'OxSteed Business Launch' }).click();
    await page.waitForURL('**/consulting-intake');
    assert.deepEqual(submissions[0].subject, { type: 'business_proposal' });

    for (const [field, value] of Object.entries({ email: 'applicant@example.invalid', first_name: 'Kay', last_name: 'Fixture', phone: '5550000000' })) {
      await page.locator(`[name="${field}"]`).fill(value);
    }
    const next = page.getByRole('button', { name: 'Next', exact: true });
    await next.click();
    await page.locator('select').filter({ has: page.locator('option[value="__other__"]') }).selectOption('__other__');
    await page.locator('[name="skill_description"]').fill('Baking');
    await page.locator('[name="target_market"]').fill('Local');
    await page.locator('[name="has_revenue"][value="no"]').check();
    await page.locator('[name="business_name_decided"][value="no"]').check();
    await page.locator('[name="operating_country"]').selectOption('US');
    await page.locator('[name="operating_state"]').selectOption('OH');
    await next.click();
    await page.locator('input[type="checkbox"]').first().check();
    await page.locator('[name="urgency"][value="exploring"]').check();
    await next.click();
    const packages = require('../src/locales/en.json').consulting.intake.packageDetails;
    await page.getByRole('heading', { name: packages.launch.name }).click();
    assert.equal(await page.locator('[name=package_selected][value=launch]').isChecked(),true);
    await next.click();
    const submit = require('../src/locales/en.json').consulting.intake.buttons.submit;
    await page.getByRole('button', { name: submit, exact: true }).click();
    await page.waitForURL('**/settings/applications');
    // The Business Launch status and the draft badge live in the inbox row;
    // scope to it so the hidden legacy request row cannot double-match.
    await page.locator('.ox-apps').getByText('Business launch request · Pending', { exact: true }).waitFor();
    await page.locator('.ox-apps').getByText('Draft', { exact: true }).waitFor();
    assert.equal(submissions[1].access_request_id, application.id);
    assert.equal(await page.locator('.ox-apps').getByRole('link', { name: 'OxSteed Business Launch' }).count(), 0);
  } finally {
    await browser.close();
  }
});
