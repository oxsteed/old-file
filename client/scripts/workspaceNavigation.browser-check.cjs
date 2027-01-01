const test = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright-core');
const { startPwaFixture, setWorkspaceAccess } = require('./pwa-fixture-server.cjs');
const catalogs = { en: require('../src/locales/en.json'), ar: require('../src/locales/ar.json') };
const editors = ['PricingRulesManager', 'MemberPermissionsEditor', 'ProductManagement', 'ProductPricingManager', 'BusinessCreationWizard', 'BusinessProfileEditor'];

test('workspace navigation defers inactive editors and remains usable during delayed panel and dialog loads', { timeout: 180000 }, async () => {
  const fixture = await startPwaFixture();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const timings = [];
  try {
    for (const [language, width] of [['en', 1440], ['ar', 390]]) {
      const catalog = catalogs[language];
      const startFromApproval = language === 'en';
      fixture.state.user = { ...fixture.state.user, role: 'customer', default_mode: 'customer', preferred_language: language };
      const business = { id: 4, business_name: 'Fixture Service Team', business_kind: 'service', status: 'active', setup_status: 'active', role: 'owner', is_owner: true, currency: 'USD', address_country: 'US', profile_version: 1, currency_code:'USD' };
      fixture.state.readResponses = {
        '/api/businesses': { businesses: [business] }, '/api/businesses/managed': { businesses: [] },
        '/api/me/businesses': { data: { items: [business] } },
        '/api/businesses/4/analytics': { monthly: [], mtd: {}, last_month: {}, ytd: {}, invoices: {}, jobs: {} },
        '/api/businesses/4/calendar/summary': {}, '/api/businesses/4/profile-edit': { business },
        '/api/businesses/4/services': { services: [] },
        '/api/businesses/categories': { categories: [], operatingModels: [] },
      };
      setWorkspaceAccess(fixture, [business]);
      if (startFromApproval) {
        fixture.state.readResponses['/api/me/access-requests'] = { requests: [{
          id: 'owner-approval', capability: 'business.own', status: 'approved',
          subjectDisplay: { kind: 'new_business', name: business.business_name }, availableActions: [],
        }] };
        fixture.state.readResponses['/api/me/access-policies'] = { policies: [] };
        // The inbox aggregates the same approved request; its Open sector
        // link is the use-now route the old held section rendered.
        fixture.state.readResponses['/api/me/applications'] = {
          items: [{
            id: 'app-owner-approval', source: 'access_request', sourceId: 'owner-approval',
            capability: 'business.own', sector: 'business_owner', titleKey: 'access.areas.business_owner.title',
            status: 'approved', sourceStatus: 'approved', group: 'approved', needsAction: false,
            createdAt: '2026-11-01T10:00:00.000Z', updatedAt: '2026-11-05T15:30:00.000Z',
            submittedAt: '2026-11-01T10:00:00.000Z', decidedAt: '2026-11-05T15:30:00.000Z',
            reapplyAfter: null, canReapply: false, reviewerPrompt: null, responseDueAt: null,
            href: '/settings/access?request=owner-approval', openHref: '/business-hub', timeline: [],
          }],
          counts: { all: 1, action: 0, in_review: 0, approved: 1, closed: 0 },
          badgeCount: 0,
        };
      }
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      // Seed a returning user's consent: without the consumer navbar
      // the hub tabs sit under the fixed cookie banner at 390px and
      // Playwright cannot click through it. The banner is not this
      // test's subject; navigation during delayed loads is.
      await context.addInitScript(({ language }) => { localStorage.setItem('oxs:language', language); localStorage.setItem('theme', language === 'ar' ? 'dark' : 'light'); localStorage.setItem('oxsteed_cookie_consent', JSON.stringify({ version: '2026-10-13', essential: true, analytics: false, marketing: false, functional: false })); }, { language });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      const errors = [], assets = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/assets/')) assets.push(new URL(request.url()).pathname); });
      await context.route('**/*', route => new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort());
      let releaseProfile, releaseWizard;
      const profileHeld = new Promise(resolve => { releaseProfile = resolve; });
      const wizardHeld = new Promise(resolve => { releaseWizard = resolve; });
      await context.route('**/assets/BusinessProfileEditor-*.js', async route => { await profileHeld; await route.continue(); });
      await context.route('**/assets/BusinessCreationWizard-*.js', async route => { await wizardHeld; await route.continue(); });
      const tabs = page.locator('.bh-tabs');
      const mobileSelect = page.getByRole('combobox', { name: catalog.businessHub.menu.aria, exact: true });
      const isMobile = width === 390;
      const selectPanel = async (key, label) => {
        if (isMobile) {
          await mobileSelect.selectOption(key);
          assert.equal(await mobileSelect.inputValue(), key);
        } else {
          const button = tabs.locator(`button[data-workspace-tab="${key}"]`);
          assert.equal(await button.innerText(),label);
          if(!await button.isVisible()){
            const group=await button.locator('..').getAttribute('data-workspace-group');
            await page.locator(`[data-workspace-group-selector="${group}"]`).click();
          }
          await button.click();
          assert.equal(await button.getAttribute('aria-pressed'), 'true');
        }
      };
      try {
        let start = Date.now();
        await page.goto(fixture.origin + (startFromApproval ? '/settings/access' : '/business/4/workspace'));
        if (startFromApproval) {
          // The approved row's Open sector link is the use-now route the
          // old held section rendered for an approved application. On the
          // consolidated Settings Access page (D-1941) My applications is
          // a collapsed section, so expand it first.
          await page.getByRole('button', { name: 'My applications', exact: true }).click();
          await page.getByRole('link', { name: 'Open sector', exact: true }).click();
          await page.waitForURL('**/business-hub');
        }
        if (isMobile) {
          await mobileSelect.waitFor();
          assert.equal(await mobileSelect.inputValue(), 'overview');
          assert.equal(await tabs.isVisible(), false, 'mobile uses the single native section picker');
        } else {
          await tabs.locator('.active').waitFor();
          assert.equal(await mobileSelect.isVisible(), false, 'desktop uses the visible tab row');
        }
        await page.locator('.bh-switcher').waitFor();
        timings.push({ language, transition: 'cold-workspace', ms: Date.now() - start });
        assert.equal(await page.getByRole('main').count(), 1);
        await page.locator('.skip-nav').focus();
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.activeElement.id === 'main-content');
        for (const editor of editors) assert.equal(assets.some(asset => asset.includes(`/${editor}-`)), false, `${editor} is not needed for overview`);

        const profileTab = tabs.locator('button[data-workspace-tab=profile]');
        if (isMobile) {
          await mobileSelect.focus();
          assert.equal(await mobileSelect.evaluate(node => document.activeElement === node), true);
          await selectPanel('profile', catalog.businessHub.tabEditProfile);
        } else {
          await page.locator('[data-workspace-group-selector=settings]').focus();
          await page.keyboard.press('Enter');
          await profileTab.focus();
          assert.equal(await profileTab.evaluate(node => getComputedStyle(node).outlineStyle), 'solid');
          await page.keyboard.press('Enter');
          assert.equal(await profileTab.getAttribute('aria-pressed'), 'true');
        }
        await page.getByRole('status').filter({ hasText: catalog.businessHub.rooms.loadingWorkspace }).waitFor();
        // Tenant chrome, not consumer chrome: no Navbar/Footer on the
        // hub; the tenant name leads, workspace label second, small
        // Powered by OxSteed footer, exit link stays usable while the
        // editor chunk is held.
        assert.equal(await page.locator('.ox-navbar').count(), 0);
        assert.equal(await page.locator('.site-footer').count(), 0);
        assert.equal(await page.locator('.bh-header').getByRole('heading', { name: business.business_name, exact: true }).count(), 1);
        assert.equal(await page.locator('.bh-header .ti-workspace').textContent(), catalog.tenantIdentity.businessHub);
        assert.equal(await page.locator('.bh-page > .ti-powered-by').count(), 1);
        assert.equal(await page.locator('.bh-page > .ti-powered-by').getByText(catalog.tenantIdentity.poweredBy, { exact: true }).count(), 1);
        assert.ok(await page.getByRole('link', { name: catalog.tenantIdentity.exitHome, exact: true }).isEnabled());
        assert.ok(isMobile ? await mobileSelect.isEnabled() : await page.locator('[data-workspace-group-selector=overview]').isEnabled());
        await selectPanel('overview', catalog.businessHub.tabOverview);
        // The retained profile panel stays mounted under `hidden` while its
        // editor chunk loads, so its fallback remains in the DOM alongside
        // any visible one; assert no loading status is visible instead of
        // a strict single-element hidden wait.
        await page.waitForFunction(text => ![...document.querySelectorAll('.bh-loading')].some(node => node.textContent.includes(text) && node.checkVisibility()), catalog.businessHub.rooms.loadingWorkspace);
        await selectPanel('profile', catalog.businessHub.tabEditProfile);
        releaseProfile();
        await page.locator('.bpe-studio').waitFor();
        if (width === 390) await page.getByRole('combobox', { name: catalog.profileStudio.sections, exact: true }).selectOption('identity');
        else await page.getByRole('button', { name: new RegExp(catalog.businessHub.sectionBusinessIdentity) }).click();
        await page.locator('#bh-business-name').fill('Unsent profile draft');
        assert.equal(await page.getByRole('button', { name: catalog.businessHub.btnSaveProfile, exact: true }).isEnabled(), true);
        const profileReads = fixture.state.requests.filter(request => request.path === '/api/businesses/4/profile-edit').length;
        start = Date.now();
        await selectPanel('overview', catalog.businessHub.tabOverview);
        await page.locator('.bpe-studio').waitFor({ state: 'hidden' });
        assert.equal(await page.evaluate(() => {
          const event = new Event('beforeunload', { cancelable: true });
          window.dispatchEvent(event);
          return event.defaultPrevented;
        }), true, 'an unsaved profile stays protected while another tool is visible');
        assert.equal(await page.evaluate(() => {
          const event = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true });
          window.dispatchEvent(event);
          return event.defaultPrevented;
        }), false, 'a hidden editor must not intercept save shortcuts for another tool');
        await selectPanel('profile', catalog.businessHub.tabEditProfile);
        await page.locator('.bpe-studio').waitFor();
        assert.equal(await page.locator('#bh-business-name').inputValue(), 'Unsent profile draft');
        assert.equal(await page.getByRole('button', { name: catalog.businessHub.btnSaveProfile, exact: true }).isEnabled(), true, 'returning does not replace the unsaved baseline');
        assert.equal(fixture.state.requests.filter(request => request.path === '/api/businesses/4/profile-edit').length, profileReads, 'warm returns do not refetch and overwrite edits');
        timings.push({ language, transition: 'warm-profile-return', ms: Date.now() - start });

        await page.locator('.bh-header-actions').getByRole('button', { name: `+ ${catalog.businessHub.addBusiness}`, exact: true }).click();
        const loadingDialog = page.getByRole('dialog', { name: catalog.businessHub.rooms.loadingWorkspace, exact: true });
        await loadingDialog.waitFor();
        const cancel = loadingDialog.getByRole('button', { name: catalog.businessHub.btnCancel, exact: true });
        const close = loadingDialog.getByRole('button', { name: catalog.common.close, exact: true });
        await cancel.focus();
        await page.keyboard.press('Tab');
        assert.equal(await close.evaluate(element => element === document.activeElement), true, 'focus wraps to the explicit Close control');
        await page.keyboard.press('Tab');
        assert.equal(await cancel.evaluate(element => element === document.activeElement), true, 'focus remains in the loading dialog');
        await page.keyboard.press('Shift+Tab');
        assert.equal(await close.evaluate(element => element === document.activeElement), true, 'reverse focus is also contained');
        await page.keyboard.press('Escape');
        await loadingDialog.waitFor({ state: 'detached' });
        releaseWizard();
        await page.locator('.bh-header-actions').getByRole('button', { name: `+ ${catalog.businessHub.addBusiness}`, exact: true }).click();
        await page.locator('.bcw-panel').waitFor();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        assert.equal(await page.locator('html').getAttribute('dir'), language === 'ar' ? 'rtl' : 'ltr');
        assert.deepEqual(errors, []);
      } finally { releaseProfile(); releaseWizard(); await context.close(); }
    }

    // A directly requested editor route must retain the existing team gate.
    fixture.state.readResponses['/api/businesses'] = { businesses: [] };
    const memberBusiness = {
      id: 4, business_name: 'Fixture Team', business_kind: 'service', status: 'active',
      setup_status: 'active', role: 'employee', permissions: ['business.view', 'calendar.view_self'],
    };
    fixture.state.readResponses['/api/businesses/managed'] = { businesses: [memberBusiness] };
    fixture.state.readResponses['/api/me/businesses'] = { data: { items: [memberBusiness] } };
    setWorkspaceAccess(fixture, [memberBusiness]);
    fixture.state.readResponses['/api/launch-visibility'] = { media: true };
    fixture.state.readResponses['/api/businesses/4/operations-summary'] = { data: {
      timezone: 'America/New_York', tasks: [], sections: {
        bookings: { available: true, status: 'ready', scope: 'self', today: 2 },
      },
    } };
    const teamContext = await browser.newContext();
    await teamContext.addInitScript(() => localStorage.setItem('oxs:language', 'en'));
    const teamPage = await teamContext.newPage();
    teamPage.setDefaultTimeout(15000);
    const teamAssets = [];
    teamPage.on('request', request => teamAssets.push(new URL(request.url()).pathname));
    await teamContext.route('**/*', route => new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort());
    try {
      await teamPage.goto(fixture.origin + '/business/4/workspace/profile');
      await teamPage.locator('.business-operations__card dd', { hasText: '2' }).waitFor();
      assert.ok(teamPage.url().endsWith('/workspace/profile'));
      await teamPage.locator('.bh-navigation-warning').getByRole('button').waitFor();
      assert.equal(await teamPage.locator('.bh-tabs').getByRole('button', { name: catalogs.en.businessHub.tabEditProfile, exact: true }).count(), 0);
      assert.equal(await teamPage.locator('.bpe-studio').count(), 0);
      assert.equal(await teamPage.locator('.bh-tabs').getByRole('button', { name: /media/i }).count(), 0);
      await teamPage.goto(fixture.origin + '/business/4/workspace/media');
      await teamPage.locator('.business-operations__card dd', { hasText: '2' }).waitFor();
      assert.ok(teamPage.url().endsWith('/workspace/media'));
      await teamPage.locator('.bh-navigation-warning').getByRole('button').waitFor();
      assert.ok(!teamAssets.includes('/api/businesses/4/profile-edit'));
      assert.ok(!teamAssets.some(asset => asset.includes('/BusinessMediaTab-')));
      for (const editor of editors) assert.equal(teamAssets.some(asset => asset.includes(`/${editor}-`)), false, `employee does not download ${editor}`);
      assert.equal(await teamPage.locator('button[data-workspace-tab=team]').count(),0,'team roster requires delegated manager+team.view');
      await teamPage.locator('[data-workspace-group-selector=operations]').click();
      await teamPage.locator('button[data-workspace-tab=my-work]').click();
      await teamPage.locator('button[data-workspace-tab=my-work][aria-current=page]').waitFor();
    } finally { await teamContext.close(); }
    assert.equal(fixture.state.writes.some(route => route.startsWith('/api/businesses')), false, 'navigation does not submit business writes');
    console.log(JSON.stringify({ syntheticNavigationTimings: timings }));
  } finally { await browser.close(); await fixture.close(); }
});

test('an unavailable editor read never substitutes a partial business listing', { timeout: 45000 }, async () => {
  const fixture = await startPwaFixture();
  fixture.state.user = { ...fixture.state.user, role: 'customer', default_mode: 'customer' };
  const business = { id: 4, business_name: 'Listed service team', business_kind: 'service', status: 'active', setup_status: 'active', role: 'owner', is_owner: true, currency: 'USD', address_country: 'US', profile_version: 1, currency_code:'USD' };
  fixture.state.readResponses = {
    '/api/businesses': { businesses: [business] }, '/api/businesses/managed': { businesses: [] },
    '/api/me/businesses': { data: { items: [business] } },
    '/api/businesses/4/profile-edit': { business: { ...business, description: 'Complete editable profile' } },
  };
  setWorkspaceAccess(fixture, [business]);
  fixture.state.failures['/api/businesses/4/profile-edit'] = 503;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  await context.addInitScript(() => localStorage.setItem('oxs:language', 'en'));
  await context.route('**/*', route => new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort());
  try {
    await page.goto(fixture.origin + '/business/4/workspace/profile');
    await page.getByText(catalogs.en.businessHub.errorProfileLoad, { exact: true }).waitFor();
    assert.equal(await page.locator('.bpe-studio').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Save Profile', exact: true }).count(), 0);
    delete fixture.state.failures['/api/businesses/4/profile-edit'];
    await page.getByRole('button', { name: catalogs.en.businessHub.tryAgain, exact: true }).click();
    await page.locator('.bpe-studio').waitFor();
    await page.getByRole('button', { name: /Business Identity/ }).click();
    assert.equal(await page.locator('#bh-business-name').inputValue(), business.business_name);
    assert.equal(await page.locator('textarea[name="description"]').inputValue(), 'Complete editable profile');
    assert.equal(fixture.state.writes.some(path => /^\/api\/businesses\/\d+$/.test(path)), false);
  } finally { await context.close(); await browser.close(); await fixture.close(); }
});

test('profile drafts and delayed reads stay within their business and account', { timeout: 90000 }, async () => {
  const fixture = await startPwaFixture();
  fixture.state.user = { ...fixture.state.user, role: 'customer', default_mode: 'customer' };
  const first = { id: 4, business_name: 'First service team', business_kind: 'service', status: 'active', setup_status: 'active', role: 'owner', is_owner: true, currency: 'USD', address_country: 'US', profile_version: 1, currency_code:'USD' };
  const second = { ...first, id: 5, business_name: 'Second service team' };
  fixture.state.readResponses = {
    '/api/businesses': { businesses: [first, second] }, '/api/businesses/managed': { businesses: [] },
    '/api/me/businesses': { data: { items: [first, second] } },
    '/api/businesses/4/profile-edit': { business: first },
    '/api/businesses/5/profile-edit': { business: second },
  };
  setWorkspaceAccess(fixture, [first, second]);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await context.addInitScript(() => localStorage.setItem('oxs:language', 'en'));
  await context.route('**/*', route => new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort());
  let releaseFirst, noteFirst;
  const held = new Promise(resolve => { releaseFirst = resolve; });
  const requested = new Promise(resolve => { noteFirst = resolve; });
  await context.route('**/api/businesses/4/profile-edit', async route => {
    noteFirst(true);
    await held;
    await route.continue();
  });
  const openIdentity = async () => {
    await page.locator('.bpe-studio').waitFor();
    await page.getByRole('button', { name: /Business Identity/ }).click();
    await page.locator('#bh-business-name').waitFor();
  };
  try {
    await page.goto(fixture.origin + '/business/4/workspace/profile');
    // Playwright may emit the request event only after the route is released.
    const profileRequested = await Promise.race([requested, delay(15000, false, { ref: false })]);
    assert.ok(profileRequested, 'expected the first business profile request within 15 seconds');
    await page.locator('.bh-switcher select').selectOption('5');
    await openIdentity();
    assert.equal(await page.locator('#bh-business-name').inputValue(), second.business_name);
    await page.locator('#bh-business-name').fill('Private draft for second business');
    const oldResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/businesses/4/profile-edit');
    releaseFirst();
    await (await oldResponse).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    assert.equal(await page.locator('#bh-business-name').inputValue(), 'Private draft for second business', 'a late response from another business cannot replace this draft');

    await page.locator('.bh-switcher select').selectOption('4');
    await openIdentity();
    assert.equal(await page.locator('#bh-business-name').inputValue(), first.business_name);
    await page.locator('#bh-business-name').fill('Saved first profile');
    fixture.state.writeHandlers['/api/businesses/4']=({method,body})=>{
      assert.equal(method,'PUT');
      assert.equal(String(body.expected_profile_version),'1');
      assert.equal(body.business_name,'Saved first profile');
      const saved={...first,business_name:body.business_name,profile_version:2};
      fixture.state.readResponses['/api/businesses/4/profile-edit']={business:saved};
      return {data:{business:saved}};
    };
    const readsBeforeSave = fixture.state.requests.filter(request => request.path === '/api/businesses/4/profile-edit').length;
    await page.getByRole('button', { name: 'Save Profile', exact: true }).click();
    await page.waitForFunction(() => {
      const button = [...document.querySelectorAll('button')].find(node => node.textContent.trim() === 'Save Profile');
      return Boolean(button?.disabled);
    });
    await openIdentity();
    assert.equal(await page.locator('#bh-business-name').inputValue(), 'Saved first profile');
    assert.equal(fixture.state.requests.filter(request => request.path === '/api/businesses/4/profile-edit').length, readsBeforeSave + 1, 'successful saves revalidate the profile');
    assert.deepEqual(fixture.state.writes.filter(path => /^\/api\/businesses\/\d+$/.test(path)), ['/api/businesses/4']);

    await page.locator('#bh-business-name').fill('Private draft for previous account');
    fixture.state.user = { ...fixture.state.user, id: 'another-business-owner' };
    const accountReads = fixture.state.requests.filter(request => request.path === '/api/auth/me').length;
    const previousProfileReads = fixture.state.requests.filter(request => request.path === '/api/businesses/4/profile-edit').length;
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    const deadline = Date.now() + 15000;
    while ((fixture.state.requests.filter(request => request.path === '/api/auth/me').length <= accountReads
      || fixture.state.requests.filter(request => request.path === '/api/businesses/4/profile-edit').length <= previousProfileReads) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok(fixture.state.requests.filter(request => request.path === '/api/auth/me').length > accountReads);
    assert.ok(fixture.state.requests.filter(request => request.path === '/api/businesses/4/profile-edit').length > previousProfileReads);
    await openIdentity();
    await page.waitForFunction(() => document.querySelector('#bh-business-name')?.value === 'Saved first profile');
    assert.equal(await page.getByRole('button', { name: 'Save Profile', exact: true }).isEnabled(), false, 'the next verified account does not inherit an unsaved profile');
  } finally { releaseFirst(); await context.close(); await browser.close(); await fixture.close(); }
});
