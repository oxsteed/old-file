// Arabic + long-subject settings acceptance for progressive access.
// Uses an in-memory API fixture; no account or server is contacted.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

test('Applications inbox bounds long subjects and shows timelines in Arabic', { timeout: 90_000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'jsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { BrowserRouter, Routes, Route } from 'react-router-dom';
      import { createInstance } from 'i18next';
      import { I18nextProvider } from 'react-i18next';
      import ApplicationsPage from './src/pages/Settings/ApplicationsPage.jsx';
      import en from './src/i18n/locales/en/common.json';
      import ar from './src/i18n/locales/ar/common.json';
      const i18n = createInstance();
      i18n.init({ lng: 'en', ns: ['common'], defaultNS: 'common', resources: { en: { common: en }, ar: { common: ar } } }).then(() => {
        window.setLanguage = async language => { await i18n.changeLanguage(language); document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr'; };
        createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><BrowserRouter><Routes><Route path="/settings/applications" element={<ApplicationsPage />} /></Routes></BrowserRouter></I18nextProvider>);
      });
    ` },
    bundle: true, write: false, jsx: 'automatic', loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}' },
    plugins: [{ name: 'progressive-settings-fixtures', setup(plugin) {
      const fixtures = {
        AuthContext: `export const useAuth = () => ({ user: { id: 'applicant', role: 'customer' } });`,
        Navbar: `export default () => null;`, Footer: `export default () => null;`,
      };
      plugin.onResolve({ filter: /\/(AuthContext|Navbar|Footer)$/ }, ({ path: request }) => ({ path: request, namespace: 'fixture' }));
      plugin.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: request }) => ({ contents: fixtures[request.split('/').pop()] || 'export default () => null;', loader: 'jsx' }));
      plugin.onResolve({ filter: /\/api\/access$/ }, ({ path: request }) => ({ path: request, namespace: 'access-fixture' }));
      plugin.onLoad({ filter: /.*/, namespace: 'access-fixture' }, () => ({ contents: `
        window.__fixture = { r1Status: 'draft', version: 1 };
        const request = () => ({ id: 'r1', capability: 'business.own', status: window.__fixture.r1Status, version: window.__fixture.version,
          subjectDisplay: { kind: 'new_business', name: 'شركة ضيافة ومطاعم واستشارات غذائية طويلة للغاية للاختبار' },
          availableActions: window.__fixture.r1Status === 'draft' ? ['withdraw'] : [], answers: {},
          ...(window.__fixture.version > 1 ? { informationRequest: 'Please add your city' } : {}) });
        // The server rejects writes carrying a stale expectedVersion; the
        // fixture enforces the same rule so the conflict path is exercised.
        const checkVersion = (body) => { const current = request(); if (body && body.expectedVersion !== undefined && body.expectedVersion !== current.version) { const err = new Error('request_version_conflict'); err.response = { data: { code: 'request_version_conflict' } }; throw err; } return current; };
        const approved = { id: 'r2', capability: 'restaurant.own', status: 'approved', version: 2,
          subjectDisplay: { kind: 'new_business', name: 'Approved Bistro' }, availableActions: [], answers: {},
          submittedAt: '2026-11-01T10:00:00.000Z', publicReasonCode: 'review_complete' };
        const history = [
          { action: 'submit', at: '2026-11-01T10:00:00.000Z', publicReasonCode: null },
          { action: 'approve', at: '2026-11-05T15:30:00.000Z', publicReasonCode: 'review_complete' },
        ];
        const policy = { capability: 'business.own', applicantMayRequest: true, subjectTypes: ['business_proposal'], form: { fields: [{ name: 'business_name', type: 'text', required: true, maxLength: 200 }] } };
        const params = new URLSearchParams(window.location.search);
        const resuming = params.has('resume');
        const handoff = params.get('handoff');
        let recovered = false;
        export const accessAPI = {
          getAccess: async () => ({ access: { personal: ['customer'], organizations: [],
            ...(resuming ? { signupResume: { capability: 'business.own', requestId: null, returnTo: '/jobs/42' } } : {}),
            ...(handoff ? { signupResume: { capability: null, kind: 'domain_enrollment', statusPath: handoff } } : {}) } }),
          listRequests: async () => ({ requests: resuming ? (recovered ? [request()] : []) : [request(), approved] }),
          listMyGrants: async () => [],
          // G1-B11 (D-709): ApplicationsPage.load() also reads the access
          // history; the mock must define it or load() throws a TypeError
          // and the page renders its load-error state (test 110).
          getAccessHistory: async () => [],
          listPolicies: async () => ({ policies: [policy] }),
          getRequest: async (id) => (id === 'r2' ? { request: approved, history } : { request: request(), history }),
          updateRequest: async (id, body) => ({ request: checkVersion(body) }),
          transition: async (id, action, body) => { if (action === 'withdraw') window.__fixture.r1Status = 'withdrawn'; return { request: checkVersion(body) }; },
          createRequest: async (body, key) => { recovered = true; window.applicationRecovery = { body, key }; window.__fixture.r1Status = 'draft'; return { request: request() }; },
        };
      `, loader: 'jsx' }));
    } }],
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 760 } });
    await page.route('http://progressive-settings.test/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text });
      if (pathname === '/api/me/applications') return route.fulfill({ json: { items: [
        {
          id: 'r1', source: 'access_request', sourceId: 'r1', capability: 'business.own',
          status: 'draft', group: 'action', title: 'شركة ضيافة ومطاعم واستشارات غذائية طويلة للغاية للاختبار',
          needsAction: true, createdAt: '2026-11-01T10:00:00.000Z',
        },
        {
          id: 'r2', source: 'access_request', sourceId: 'r2', capability: 'restaurant.own',
          status: 'approved', group: 'approved', title: 'Approved Bistro',
          timeline: [
            { key: 'submit', at: '2026-11-01T10:00:00.000Z' },
            { key: 'decision', at: '2026-11-05T15:30:00.000Z' },
          ],
        },
      ], counts: { all: 2, action: 1, approved: 1 }, badgeCount: 1 } });
      return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script defer src="/fixture.js"></script>' });
    });
    await page.goto('http://progressive-settings.test/settings/applications');
    await page.getByRole('heading', { level: 1, name: 'My applications' }).waitFor();
    const longSubject = 'شركة ضيافة ومطاعم واستشارات غذائية طويلة للغاية للاختبار';
    const subjectLabel = page.locator('.ox-apps-row').filter({ hasText: longSubject }).locator('strong');
    await subjectLabel.waitFor();
    await page.evaluate(() => window.setLanguage('ar'));
    await subjectLabel.waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));

    const approvedRow = page.locator('.ox-apps-row').filter({ hasText: 'Approved Bistro' });
    const detailsButton = approvedRow.getByRole('button').last();
    await detailsButton.focus();
    await page.keyboard.press('Enter');
    const details = page.getByRole('dialog');
    await details.getByText('مقبول').waitFor();
    assert.equal(await details.locator('ol li time').count(), 2);
    await details.getByRole('button', { name: 'إغلاق' }).focus();
    await page.keyboard.press('Enter');
    await page.evaluate(() => window.setLanguage('en'));

    // AC-021: a reviewer decision that lands while editing keeps the answers.
    const draftRow = page.locator('.ox-apps-row').filter({ hasText: longSubject });
    await draftRow.getByRole('button').first().click();
    const editorSection = page.locator('section[aria-labelledby^="req-r1-title"]:visible');
    await editorSection.waitFor();
    const businessName = editorSection.locator('textarea').first();
    await businessName.fill('Corner bistro with a patio');
    // Race: the decision lands after the last reload, so the submit goes out
    // with the old version and conflicts. The answers must survive the
    // conflict and the retry must submit against the new version.
    await page.evaluate(() => { window.__fixture.version = 2; });
    await page.getByRole('button', { name: 'Submit application', exact: true }).click();
    await editorSection.getByText(/changed while you were editing/i).waitFor();
    assert.equal(await businessName.inputValue(), 'Corner bistro with a patio');
    await editorSection.getByText('Please add your city').waitFor();
    await page.getByRole('button', { name: 'Submit application', exact: true }).click();
    await editorSection.waitFor({ state: 'detached' });
    // Happy path: a second decision arrives via silent reload before submit.
    await draftRow.getByRole('button').first().click();
    await editorSection.waitFor();
    await businessName.fill('Corner bistro with a patio');
    await page.evaluate(() => { window.__fixture.version = 3; });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await editorSection.getByText(/changed while you were editing/i).waitFor();
    assert.equal(await businessName.inputValue(), 'Corner bistro with a patio');
    await editorSection.getByText('Please add your city').waitFor();
    await page.getByRole('button', { name: 'Submit application', exact: true }).click();
    await editorSection.waitFor({ state: 'detached' });
  } finally {
    await browser.close();
  }
});
