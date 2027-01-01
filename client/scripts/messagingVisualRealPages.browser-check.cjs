// Production client on real routes via the PWA fixture (npm run build first).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { startPwaFixture, setWorkspaceAccess } = require('./pwa-fixture-server.cjs');

const artifacts = process.env.OXSTEED_TEST_ARTIFACTS_DIR || '/opt/cursor/artifacts';

function seedBusinessHub(fixture, businessId = 4) {
  const business = {
    id: businessId,
    user_id: fixture.state.user.id,
    business_name: 'Fixture Service Team',
    business_kind: 'service',
    status: 'active',
    setup_status: 'active',
    role: 'owner',
    is_owner: true,
    currency: 'USD',
    address_country: 'US',
    permissions: [
      'business.view', 'business.edit_profile', 'messages.view_all', 'messages.reply',
      'messages.view_assigned', 'calendar.view_all', 'analytics.view_financial',
    ],
  };
  const conv = 'b1000000-0000-4000-8000-000000000001';
  fixture.state.user = {
    ...fixture.state.user,
    role: 'customer',
    default_mode: 'customer',
    preferred_language: 'en',
  };
  fixture.state.readResponses = {
    '/api/businesses': { businesses: [business] },
    '/api/businesses/managed': { businesses: [] },
    '/api/me/businesses': { data: { items: [business] } },
    '/api/businesses/4/analytics': { monthly: [], mtd: {}, last_month: {}, ytd: {}, invoices: {}, jobs: {} },
    '/api/businesses/4/calendar/summary': {},
    '/api/businesses/4/profile-edit': { business },
    '/api/businesses/4/services': { services: [] },
    '/api/businesses/categories': { categories: [], operatingModels: [] },
    '/api/businesses/4/operations-summary': { data: { signals: {} } },
    '/api/messages/guest-inquiries': [],
    [`/api/businesses/${businessId}/messages`]: {
      permissions: { canReply: true },
      conversations: [{
        id: conv,
        business_id: businessId,
        status: 'active',
        conversation_type: 'customer',
        customer_id: 'cust-1',
        subject: 'Customer inquiry',
        customer_name: 'Alex Customer',
        last_message_preview: 'Any updates on the quote?',
        last_message_at: '2026-12-21T12:00:00Z',
        unread_count: 0,
        message_count: 3,
      }],
      total: 1,
    },
    [`/api/businesses/${businessId}/messages/${conv}`]: {
      permissions: { canReply: true },
      status: 'active',
      conversation_type: 'customer',
      customer_name: 'Alex Customer',
      customer_id: 'cust-1',
      subject: 'Customer inquiry',
      messages: [
        { id: 'm1', content: 'Hi — we need a quote for cabinet repair.', sender_type: 'customer', sender_name: 'Alex', sender_id: 'cust-1', created_at: '2026-12-21T11:00:00Z' },
        { id: 'm2', content: 'Thanks for reaching out. I can come by Thursday.', sender_type: 'team_member', sender_name: 'Fixture', sender_id: fixture.state.user.id, created_at: '2026-12-21T11:30:00Z' },
        { id: 'm3', content: 'Any updates on the quote?', sender_type: 'customer', sender_name: 'Alex', sender_id: 'cust-1', created_at: '2026-12-21T12:00:00Z' },
      ],
    },
    [`/api/messages/conversations/${conv}/translate-prefs`]: { enabled: false },
  };
  setWorkspaceAccess(fixture, [business]);
  return { business, conv };
}

function publicBusinessProfile(businessId = 1) {
  return {
    business: {
      id: businessId,
      business_name: 'Dock Service Co',
      business_kind: 'service',
      business_type: 'handyman',
      description: 'On-site repairs.',
      profile_headline: 'Reliable help',
      address_city: 'Miami',
      address_state: 'FL',
      address_country: 'US',
      avg_rating: 4.8,
      total_reviews: 4,
      completed_jobs_count: 12,
      is_business_verified: true,
      owner_allow_guest_contact: true,
      active_template: 'default',
      setup_status: 'active',
      stripe_charges_enabled: true,
    },
    services: [{ id: 1, name: 'Repairs', description: 'General', price_cents: 5000, is_active: true }],
    reviews: [],
    gallery: [],
    faqs: [],
    policies: [],
    hours: [],
  };
}

test('PR #1660 round 2: real routes at phone/desktop keyboard sizes', { timeout: 420000 }, async () => {
  fs.mkdirSync(artifacts, { recursive: true });
  const fixture = await startPwaFixture({distDirectory:process.env.OXSTEED_DIST_DIRECTORY});
  let browser;
  try {
    browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--disable-gpu','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
    const { conv } = seedBusinessHub(fixture);

    // Business workspace keyboard height
    {
      const context = await browser.newContext({
        viewport: { width: 412, height: 500 },
        hasTouch: true,
        isMobile: true,
      });
      await context.addInitScript(() => {
        localStorage.setItem('oxsteed_cookie_consent', JSON.stringify({
          essential: true, analytics: false, marketing: false, functional: false, version: '2026-10-13',
        }));
      });
      await context.route('**/*', (route) => (
        new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort()
      ));
      const page = await context.newPage();
      page.setDefaultTimeout(90000);
      await page.goto(`${fixture.origin}/business/4/workspace/messages`, { waitUntil: 'domcontentloaded' });
      await page.locator('.messages-embedded-workspace').waitFor({ timeout: 120000 });
      await page.getByText('Customer inquiry', { exact: true }).first().click({ timeout: 60000 });
      assert.ok(fixture.state.requests.some(({method,path,search}) => method === 'GET' && path === '/api/businesses/4/messages' && new URLSearchParams(search).get('limit') === '50' && new URLSearchParams(search).get('offset') === '0'));
      assert.ok(fixture.state.requests.some(({method,path,search}) => method === 'GET' && path === '/api/messages/guest-inquiries' && new URLSearchParams(search).get('business_id') === '4'));
      await page.locator('.messages-page.has-thread').waitFor({ timeout: 60000 });
      await page.locator('.messages-thread-scroll .messages-bubble').filter({hasText:'Any updates on the quote?'}).waitFor();
      const composer = page.getByRole('textbox', { name: /message|reply/i }).first();
      await composer.waitFor({ state: 'visible' });
      await composer.fill('Synthetic unsent draft');
      await composer.focus();
      await page.evaluate(() => {
        const viewport = window.visualViewport;
        if (!viewport) return;
        Object.defineProperty(viewport, 'height', { configurable: true, value: Math.max(280, viewport.height - 220) });
        viewport.dispatchEvent(new Event('resize'));
      });
      // Wait for the production shared viewport observer, not a manually
      // forced keyboard class or a measurement before its animation frame.
      await page.locator('html.mobile-composer-open [data-mobile-composer-active]').waitFor();
      const layout = await page.evaluate(() => {
        const scroll = document.querySelector('.messages-thread-scroll');
        const ta = [...document.querySelectorAll('.messages-embedded-workspace textarea')].find((el) => el.getBoundingClientRect().height > 0)
          || document.querySelector('.messages-embedded-workspace textarea');
        const sr = scroll?.getBoundingClientRect();
        const tr = ta?.getBoundingClientRect();
        const anchor = document.querySelector('[data-mobile-composer-active]');
        const ar = anchor?.getBoundingClientRect(), bottom = visualViewport.offsetTop + visualViewport.height;
        const send=anchor?.querySelector('[type="submit"]'),sendRect=send?.getBoundingClientRect();
        const hit=sendRect&&document.elementFromPoint(sendRect.left+sendRect.width/2,sendRect.top+sendRect.height/2);
        return {
          keyboardGap: ar ? bottom-ar.bottom : null,
          inputVisible: Boolean(tr&&tr.top>=visualViewport.offsetTop&&tr.bottom<=bottom+2),
          sendVisible: Boolean(sendRect&&sendRect.top>=visualViewport.offsetTop&&sendRect.bottom<=bottom+2&&send.contains(hit)&&!send.disabled),
          draft:ta?.value,
          scrollHeight: sr?.height,
          threadVisible: (sr?.height || 0) >= 48,
          placeholderTop: tr?.top,
          taHeight: tr?.height,
          keyboardOpen: document.documentElement.classList.contains('msg-keyboard-open'),
        };
      });
      assert.equal(layout.keyboardOpen, true, JSON.stringify(layout));
      assert.equal(layout.threadVisible, true, JSON.stringify(layout));
      assert.ok((layout.taHeight || 0) >= 36, JSON.stringify(layout));
      assert.ok(layout.keyboardGap != null && Math.abs(layout.keyboardGap)<=2, JSON.stringify(layout));
      assert.equal(layout.inputVisible,true,JSON.stringify(layout));
      assert.equal(layout.sendVisible,true,JSON.stringify(layout));
      assert.equal(layout.draft,'Synthetic unsent draft',JSON.stringify(layout));
      await page.screenshot({ path: path.join(artifacts, 'r2e-10-business-workspace-keyboard412x500.png') });
      await page.evaluate(()=>{delete window.visualViewport.height;window.visualViewport.dispatchEvent(new Event('resize'));});
      await page.locator('html.mobile-composer-open').waitFor({state:'detached'});
      assert.equal(await composer.inputValue(),'Synthetic unsent draft');
      await context.close();
    }

    // Business Hub phone — composer scroll padding at top
    {
      const context = await browser.newContext({
        viewport: { width: 412, height: 915 },
        hasTouch: true,
        isMobile: true,
      });
      await context.route('**/*', (route) => (
        new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort()
      ));
      const page = await context.newPage();
      page.setDefaultTimeout(90000);
      await page.goto(`${fixture.origin}/business/4/workspace/messages`, { waitUntil: 'domcontentloaded' });
      await page.locator('.messages-embedded-workspace').waitFor();
      await page.getByText('Customer inquiry', { exact: true }).first().click();
      await page.locator('.messages-thread-scroll .messages-bubble').filter({hasText:'Any updates on the quote?'}).waitFor();
      await page.locator('.messages-thread-scroll').evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await page.locator('.messages-embedded-workspace textarea:visible').last().waitFor();
      const overlap = await page.evaluate(() => {
        const scroll = document.querySelector('.messages-thread-scroll');
        const last = scroll?.querySelector('.messages-bubble-wrap:last-of-type, .messages-bubble:last-of-type, p:last-of-type');
        const composer = document.querySelector('.msg-mobile-sheet, .messages-composer');
        const lr = last?.getBoundingClientRect();
        const cr = composer?.getBoundingClientRect();
        const bad = lr && cr && lr.bottom > cr.top + 4 && lr.top < cr.bottom;
        return { badOverlap: Boolean(bad), lastBottom: lr?.bottom, composerTop: cr?.top };
      });
      assert.ok(Number.isFinite(overlap.lastBottom) && Number.isFinite(overlap.composerTop), JSON.stringify(overlap));
      assert.equal(overlap.badOverlap, false, JSON.stringify(overlap));
      await page.screenshot({ path: path.join(artifacts, 'r2e-05-business-hub-phone412-top.png') });
      await context.close();
    }

    // Inbox no-job hero does not paint over thread scroll
    {
      const conversation = '30000000-0000-4000-8000-000000000010';
      const other = '30000000-0000-4000-8000-000000000008';
      fixture.state.readResponses['/api/messages/conversations'] = {
        conversations: [{
          id: conversation,
          other_user_id: other,
          other_user_name: 'Emile Jean Philippe',
          customer_id: fixture.state.user.id,
          helper_id: other,
          unread_count: 0,
          last_message_preview: 'come around 9 AM',
          last_message_at: '2026-12-21T09:00:00Z',
        }],
        hasMore: false,
      };
      fixture.state.readResponses[`/api/messages/conversations/${conversation}`] = {
        messages: [
          { id: 'a1', content: 'Can you come around 9 AM?', sender_id: other, created_at: '2026-12-21T08:00:00Z' },
          { id: 'a2', content: 'Yes, see you then.', sender_id: fixture.state.user.id, created_at: '2026-12-21T08:05:00Z' },
        ],
      };
      fixture.state.readResponses[`/api/messages/conversations/${conversation}/money-context`] = {
        job: null,
        booking: null,
        hasQuote: false,
      };
      const context = await browser.newContext({
        viewport: { width: 412, height: 915 },
        hasTouch: true,
        isMobile: true,
      });
      await context.route('**/*', (route) => (
        new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort()
      ));
      const page = await context.newPage();
      await page.goto(`${fixture.origin}/messages/${conversation}`, { waitUntil: 'domcontentloaded' });
      await page.locator('.msg-thread-hero--no-job').waitFor();
      await page.locator('.messages-thread-scroll').evaluate((el) => { el.scrollTop = 120; });
      const heroOverlap = await page.evaluate(() => {
        const hero = document.querySelector('.msg-thread-hero--no-job');
        const bubble = [...document.querySelectorAll('.messages-bubble')].find((el) => el.textContent.includes('come around'));
        const hr = hero?.getBoundingClientRect();
        const br = bubble?.getBoundingClientRect();
        const overlap = hr && br && hr.bottom > br.top + 8 && br.top < hr.bottom;
        const scroll = document.querySelector('.messages-thread-scroll');
        return {
          overlap: Boolean(overlap),
          heroZ: hero ? getComputedStyle(hero).zIndex : null,
          scrollZ: scroll ? getComputedStyle(scroll).zIndex : null,
        };
      });
      assert.equal(heroOverlap.overlap, false, JSON.stringify(heroOverlap));
      await page.screenshot({ path: path.join(artifacts, 'r2-01-inbox-phone412-light.png') });
      await context.close();
    }

    // Business public dock — quick chip must not overlap bubbles at keyboard height
    {
      const dockConv = '30000000-0000-4000-8000-000000000077';
      fixture.state.readResponses['/api/businesses/1/public'] = publicBusinessProfile(1);
      fixture.state.readResponses['/api/messages/guest-inquiries'] = [];
      fixture.state.readResponses['/api/messages/conversations'] = { conversations: [], hasMore: false };
      fixture.state.readResponses[`/api/messages/conversations/${dockConv}`] = {
        messages: [
          { id: 'w1', content: 'Thanks for contacting Dock Service Co!', sender_id: 'biz-1', sender_name: 'Dock Service', created_at: '2026-12-21T10:00:00Z' },
          { id: 'w2', content: 'We can help with your repair this week.', sender_id: 'biz-1', sender_name: 'Dock Service', created_at: '2026-12-21T10:01:00Z' },
          { id: 'w3', content: 'Any updates on timing?', sender_id: fixture.state.user.id, sender_name: 'Demo', created_at: '2026-12-21T10:02:00Z' },
        ],
      };
      const context = await browser.newContext({
        viewport: { width: 412, height: 500 },
        hasTouch: true,
        isMobile: true,
      });
      await context.addInitScript(() => {
        localStorage.setItem('oxsteed_cookie_consent', JSON.stringify({
          essential: true, analytics: false, marketing: false, functional: false, version: '2026-10-13',
        }));
      });
      await context.route('**/*', async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== fixture.origin) return route.abort();
        if (url.pathname === '/api/messages/conversations' && route.request().method() === 'POST') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: dockConv }) });
        }
        return route.continue();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(90000);
      await page.goto(`${fixture.origin}/businesses/public/1`, { waitUntil: 'domcontentloaded' });
      const openDock = page.getByRole('button', { name: /send a message to this business/i }).first();
      await openDock.click();
      await page.locator('.messenger-dock-root[data-open="true"]').waitFor({ timeout: 60000 });
      const dockComposer = page.locator('.messenger-dock textarea:visible').first();
      await dockComposer.focus();
      await page.evaluate(() => {
        const viewport = window.visualViewport;
        if (viewport) {
          Object.defineProperty(viewport, 'height', { configurable: true, value: Math.max(240, viewport.height - 220) });
          viewport.dispatchEvent(new Event('resize'));
        }
      });
      await page.locator('html.mobile-composer-open [data-mobile-composer-active]').waitFor();
      const chipOverlap = await page.evaluate(() => {
        const chip = document.querySelector('.helper-chat-quick__chip');
        const bubble = document.querySelector('.chat-panel--dock .messages-bubble, .messenger-dock .messages-bubble');
        const cr = chip?.getBoundingClientRect();
        const br = bubble?.getBoundingClientRect();
        if (!chip || !cr || !br || cr.width === 0) {
          return { chipHidden: !chip || getComputedStyle(chip).display === 'none', ok: true };
        }
        const overlap = cr.bottom > br.top + 2 && cr.top < br.bottom - 2
          && cr.left < br.right - 2 && cr.right > br.left + 2;
        return { chipHidden: false, overlap, chipTop: cr.top, bubbleTop: br.top };
      });
      assert.equal(chipOverlap.chipHidden, true, JSON.stringify(chipOverlap));
      await page.screenshot({ path: path.join(artifacts, 'r2f-06-business-dock-keyboard412x500.png') });
      await context.close();
    }

    assert.ok(conv, 'business conversation seeded');
  } finally {
    await browser?.close();
    await fixture.close();
  }
});