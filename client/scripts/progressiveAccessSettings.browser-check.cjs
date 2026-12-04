// Arabic + long-subject settings acceptance for progressive access.
// Uses an in-memory API fixture; no account or server is contacted.
//
// The page is the unified inbox now: the old request/held/apply sections
// are hidden, so this fixture asserts the inbox row, the detail drawer,
// the editor opened from a row CTA, and the signup-resume hand-offs
// through the inbox instead of the legacy sections. The business subject
// itself is no longer rendered (the row shows the sector title), so the
// boundedness check targets the row content and the page width. Withdraw
// has no inbox CTA (it is not in the spec's per-status table), so the
// withdraw-then-apply-again step is not covered here.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

test('Applications keeps long business subjects bounded and restores focus in Arabic', { timeout: 90_000 }, async () => {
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
      import legacyEn from './src/locales/en.json';
      import legacyAr from './src/locales/ar.json';
      const i18n = createInstance();
      i18n.init({ lng: 'en', ns: ['common', 'translation'], defaultNS: 'common', fallbackNS: ['translation'], resources: { en: { common: en, translation: legacyEn }, ar: { common: ar, translation: legacyAr } } }).then(() => {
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
        window.__fixture = { r1Status: 'draft', version: 1, recovered: false };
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
          createRequest: async (body, key) => { recovered = true; window.__fixture.recovered = true; window.applicationRecovery = { body, key }; window.__fixture.r1Status = 'draft'; return { request: request() }; },
        };
      `, loader: 'jsx' }));
    } }],
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 760 } });
    // The inbox aggregates the same requests the legacy sections listed.
    // Its payload is rebuilt from the fixture state on every request, so
    // a resume, a recovery, or a version change moves the rows the test
    // sees, the way the server aggregator would.
    const applicationsPayload = async () => {
      let state = {};
      try { state = await page.evaluate(() => window.__fixture || {}); } catch { state = {}; }
      const params = new URL(page.url()).searchParams;
      const resuming = params.has('resume');
      const handoff = params.get('handoff');
      const r1Status = state.r1Status || 'draft';
      const recovered = !!state.recovered;
      const items = [];
      const hidden = resuming && !recovered;
      const groupFor = (status) => (status === 'draft' || status === 'needs_information' || status === 'invited' ? 'action' : status === 'submitted' || status === 'in_review' ? 'in_review' : status === 'approved' ? 'approved' : 'closed');
      if (!hidden) {
        items.push({
          id: 'app-r1', source: 'access_request', sourceId: 'r1', capability: 'business.own',
          sector: 'business_owner', titleKey: 'access.areas.business_owner.title', status: r1Status,
          sourceStatus: r1Status, group: groupFor(r1Status), needsAction: groupFor(r1Status) === 'action',
          createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-05T15:30:00.000Z',
          submittedAt: null, decidedAt: null, reapplyAfter: null, canReapply: false,
          reviewerPrompt: state.version > 1 ? 'Please add your city' : null, responseDueAt: null,
          href: '/settings/applications?request=r1', openHref: null, businessLaunch: null,
          subjectType: 'business_proposal',
          timeline: [
            { key: 'start', at: '2026-11-01T10:00:00.000Z', current: r1Status === 'draft' },
            { key: 'submit', at: null, current: false },
            { key: 'review', at: null, current: false },
            { key: 'decision', at: null, current: false },
          ],
        });
        items.push({
          id: 'app-r2', source: 'access_request', sourceId: 'r2', capability: 'restaurant.own',
          sector: 'restaurant_owner', titleKey: 'access.areas.restaurant_owner.title', status: 'approved',
          sourceStatus: 'approved', group: 'approved', needsAction: false,
          createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-05T15:30:00.000Z',
          submittedAt: '2026-11-01T10:00:00.000Z', decidedAt: '2026-11-05T15:30:00.000Z',
          reapplyAfter: null, canReapply: false, reviewerPrompt: null, responseDueAt: null,
          href: '/settings/applications?request=r2', openHref: '/business-hub', businessLaunch: null,
          subjectType: 'business_proposal',
          timeline: [
            { key: 'start', at: '2026-11-01T10:00:00.000Z', current: false },
            { key: 'submit', at: '2026-11-01T10:00:00.000Z', current: false },
            { key: 'review', at: null, current: false },
            { key: 'decision', at: '2026-11-05T15:30:00.000Z', current: true },
          ],
        });
      }
      const hasBusinessOwn = items.some((i) => i.capability === 'business.own');
      if (resuming && !recovered && !hasBusinessOwn) {
        items.push({
          id: 'resume-join-business', source: 'signup_resume', sourceId: 'join_business',
          capability: 'business.own', sector: 'business_owner', titleKey: 'access.areas.business_owner.title',
          status: 'draft', sourceStatus: 'draft', group: 'action', needsAction: true,
          createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T10:00:00.000Z',
          submittedAt: null, decidedAt: null, reapplyAfter: null, canReapply: false,
          reviewerPrompt: null, responseDueAt: null, href: '/settings/applications?apply=business.own',
          openHref: null, businessLaunch: null, subjectType: null, timeline: [],
        });
      }
      // A domain enrollment handoff with no capability continues to its
      // status path from its row. An external handoff is not offered as a
      // row at all (the old page hid that link too).
      if (handoff && handoff.startsWith('/')) {
        items.push({
          id: 'resume-domain', source: 'signup_resume', sourceId: 'domain_enrollment',
          capability: null, sector: null, titleKey: null, title: null, status: 'draft',
          sourceStatus: 'draft', group: 'action', needsAction: true,
          createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-01T10:00:00.000Z',
          submittedAt: null, decidedAt: null, reapplyAfter: null, canReapply: false,
          reviewerPrompt: null, responseDueAt: null, href: handoff, openHref: null,
          businessLaunch: null, subjectType: null, timeline: [],
        });
      }
      const counts = { all: items.length, action: items.filter((i) => i.group === 'action').length, in_review: items.filter((i) => i.group === 'in_review').length, approved: items.filter((i) => i.group === 'approved').length, closed: items.filter((i) => i.group === 'closed').length };
      return { items, counts, badgeCount: items.filter((i) => i.needsAction).length };
    };
    await page.route('http://progressive-settings.test/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0].text });
      if (pathname === '/api/me/applications') {
        try { return route.fulfill({ json: await applicationsPayload() }); }
        catch { return route.fulfill({ json: { items: [], counts: { all: 0, action: 0, in_review: 0, approved: 0, closed: 0 }, badgeCount: 0 } }); }
      }
      return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script defer src="/fixture.js"></script>' });
    });
    await page.goto('http://progressive-settings.test/settings/applications');
    await page.getByRole('heading', { level: 1 }).waitFor();
    // The row shows the sector title, not the business subject, so the
    // boundedness check is that the row content stays inside the 320px
    // viewport in both directions.
    await page.locator('.ox-apps-row', { hasText: 'Business owner' }).waitFor();
    await page.evaluate(() => window.setLanguage('ar'));
    await page.locator('.ox-apps-row', { hasText: 'صاحب العمل' }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    const workspace = page.getByRole('link', { name: 'فتح المجال' });
    assert.equal(await workspace.getAttribute('href'), '/business-hub');

    // AC-010: the approved row's detail drawer shows its decision timeline.
    const approvedRow = page.locator('.ox-apps-row', { hasText: 'صاحب المطعم' });
    await approvedRow.getByRole('button', { name: 'عرض التفاصيل' }).click();
    const drawer = page.getByRole('dialog', { name: 'صاحب المطعم' });
    await drawer.waitFor();
    assert.equal(await drawer.locator('ol li time').count(), 3);
    await drawer.getByText('القرار').waitFor();
    await drawer.getByRole('button', { name: 'إغلاق' }).click();
    await drawer.waitFor({ state: 'detached' });

    // AC-022: the drawer is reachable by keyboard alone and gives focus back.
    const detailsToggle = approvedRow.getByRole('button', { name: 'عرض التفاصيل' });
    await detailsToggle.focus();
    await page.keyboard.press('Enter');
    await drawer.waitFor();
    await drawer.getByRole('button', { name: 'إغلاق' }).focus();
    await page.keyboard.press('Enter');
    await drawer.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === 'عرض التفاصيل');

    // Continue opens the editor from the inbox row; closing it returns focus.
    const continueButton = page.locator('.ox-apps-row', { hasText: 'صاحب العمل' }).getByRole('button', { name: 'متابعة' });
    await continueButton.click();
    // The editor is rendered twice (the visible editor section and the
    // hidden legacy request row); the visible one comes first in the DOM.
    const editorSection = page.locator('section[aria-labelledby^="req-r1-title"]').first();
    await editorSection.waitFor();
    await page.getByRole('button', { name: /إغلاق|Close/ }).click();
    await page.waitForFunction(() => document.activeElement?.textContent?.trim() === 'متابعة');
    assert.equal(await page.locator('[role="status"][aria-live="polite"]').count(), 1);

    // The signup resume continues from its inbox row, in place, so the
    // signup context (returnTo and the idempotency key) survives.
    await page.goto('http://progressive-settings.test/settings/applications?resume=1');
    const resumeRow = page.locator('.ox-apps-row', { hasText: 'Business owner' });
    await resumeRow.getByRole('button', { name: 'Continue' }).click();
    await page.waitForURL('**/settings/applications?resume=1&request=r1');
    assert.deepEqual(await page.evaluate(() => window.applicationRecovery), {
      body: { capability: 'business.own', subject: { type: 'business_proposal' }, source: 'signup', answers: {}, returnTo: '/jobs/42' },
      key: 'signup-applicant',
    });
    await page.goto('http://progressive-settings.test/settings/applications?handoff=%2Fcredit%2Fapply');
    const handoffRow = page.locator('.ox-apps-row', { hasText: 'My applications' });
    await handoffRow.getByRole('button', { name: 'Continue' }).click();
    await page.waitForURL('**/credit/apply');

    await page.goto('http://progressive-settings.test/settings/applications?handoff=https%3A%2F%2Fexample.test');
    await page.getByRole('heading', { level: 1 }).waitFor();
    await page.locator('.ox-apps-row').first().waitFor();
    assert.equal(await page.locator('.ox-apps-row').count(), 2);
    // Fresh load: English again, no signup resume in play.
    await page.goto('http://progressive-settings.test/settings/applications');
    await page.getByRole('heading', { level: 1 }).waitFor();

    // AC-021: a reviewer decision that lands while editing keeps the answers.
    await page.locator('.ox-apps-row', { hasText: 'Business owner' }).getByRole('button', { name: 'Continue' }).click();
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
    await page.waitForFunction(() => !document.querySelector('section[aria-labelledby^="req-r1-title"]'));
    // Happy path: a second decision arrives via silent reload before submit.
    await page.locator('.ox-apps-row', { hasText: 'Business owner' }).getByRole('button', { name: 'Continue' }).click();
    await editorSection.waitFor();
    await businessName.fill('Corner bistro with a patio');
    await page.evaluate(() => { window.__fixture.version = 3; });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await editorSection.getByText(/changed while you were editing/i).waitFor();
    assert.equal(await businessName.inputValue(), 'Corner bistro with a patio');
    await editorSection.getByText('Please add your city').waitFor();
    await page.getByRole('button', { name: 'Submit application', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('section[aria-labelledby^="req-r1-title"]'));
  } finally {
    await browser.close();
  }
});
