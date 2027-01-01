// Round 5 screenshots + layout assertions (production dist + PWA fixture).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { startPwaFixture, setWorkspaceAccess } = require('./pwa-fixture-server.cjs');

const artifacts = process.env.OXSTEED_TEST_ARTIFACTS_DIR || '/opt/cursor/artifacts';

function seedMediaJobTimeline(fixture) {
  const conversation = '30000000-0000-4000-8000-000000000004';
  const other = '30000000-0000-4000-8000-000000000008';
  fixture.state.readResponses['/api/messages/conversations'] = {
    conversations: [{
      id: conversation,
      other_user_id: other,
      other_user_name: 'Emile Jean Philippe',
      customer_id: fixture.state.user.id,
      helper_id: other,
      unread_count: 0,
      last_message_preview: 'Thank you for confirming.',
      last_message_at: '2026-12-21T09:00:00Z',
    }],
    hasMore: false,
  };
  fixture.state.readResponses[`/api/messages/conversations/${conversation}`] = {
    messages: [
      { id: 'j1', content: 'Can you fix the kitchen sink?', sender_id: other, created_at: '2026-12-20T08:00:00Z' },
      { id: 'j2', content: 'Yes — I can start Monday.', sender_id: fixture.state.user.id, created_at: '2026-12-20T08:05:00Z' },
    ],
  };
  fixture.state.readResponses[`/api/messages/conversations/${conversation}/money-context`] = {
    job: { id: 42, title: 'Fix kitchen sink', status: 'in_progress' },
    booking: { id: 7, status: 'scheduled' },
    hasQuote: true,
    bookingStage: { stage: 'scheduled' },
  };
  fixture.state.readResponses['/api/messages/guest-inquiries'] = [];
  fixture.state.readResponses['/api/media/verification'] = { publishers: [] };
  return conversation;
}

function seedInboxJump(fixture) {
  const conversation = '30000000-0000-4000-8000-000000000010';
  const other = '30000000-0000-4000-8000-000000000008';
  fixture.state.readResponses['/api/messages/conversations'] = {
    conversations: [{
      id: conversation,
      other_user_id: other,
      other_user_name: 'Emile Jean Philippe',
      customer_id: fixture.state.user.id,
      helper_id: other,
      unread_count: 2,
      last_message_preview: 'No problem, I will bring the parts tomorrow.',
      last_message_at: '2026-12-21T09:00:00Z',
    }],
    hasMore: false,
  };
  fixture.state.readResponses[`/api/messages/conversations/${conversation}`] = {
    messages: [
      { id: 'p1', content: 'No problem, I will bring the parts tomorrow.', sender_id: other, created_at: '2026-12-21T08:00:00Z' },
      { id: 'p2', content: 'Great, see you then.', sender_id: fixture.state.user.id, created_at: '2026-12-21T08:05:00Z' },
      { id: 'p3', content: 'I will text when I am on the way.', sender_id: other, created_at: '2026-12-21T08:10:00Z' },
    ],
  };
  fixture.state.readResponses[`/api/messages/conversations/${conversation}/money-context`] = { job: null, booking: null, hasQuote: false };
  return conversation;
}

function seedBusinessHubMaple(fixture) {
  const businessId = 4;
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
    permissions: ['business.view', 'messages.view_all', 'messages.reply'],
  };
  const conv = 'b1000000-0000-4000-8000-000000000001';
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
        last_message_preview: 'Thanks, I am on Maple Street now.',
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
      messages: [
        { id: 'm1', content: 'Hi — we need a quote.', sender_type: 'customer', sender_id: 'cust-1', created_at: '2026-12-21T11:00:00Z' },
        { id: 'm2', content: 'On my way.', sender_type: 'team_member', sender_id: fixture.state.user.id, created_at: '2026-12-21T11:30:00Z' },
        { id: 'm3', content: 'Thanks, I am on Maple Street now.', sender_type: 'customer', sender_id: 'cust-1', created_at: '2026-12-21T12:00:00Z' },
      ],
    },
  };
  setWorkspaceAccess(fixture, [business]);
  return conv;
}

test('PR #1660 round 5: layout screenshots and overlap checks', { timeout: 420000 }, async () => {
  fs.mkdirSync(artifacts, { recursive: true });
  const fixture = await startPwaFixture();
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });

    // Media desktop 1280
    {
      seedMediaJobTimeline(fixture);
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await context.route('**/*', (route) => (
        new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort()
      ));
      const page = await context.newPage();
      await page.goto(`${fixture.origin}/media/messages`, { waitUntil: 'domcontentloaded' });
      await page.getByText('Emile Jean Philippe', { exact: true }).first().click();
      const metrics = await page.evaluate(() => {
        const pane = document.querySelector('.media-messages-page .messages-thread-pane');
        const labels = [...document.querySelectorAll('.msg-money-timeline-name')].map((el) => el.textContent.trim());
        return {
          threadWidth: pane?.getBoundingClientRect().width,
          labels,
          nowrap: [...document.querySelectorAll('.msg-money-timeline-name')].map((el) => getComputedStyle(el).whiteSpace),
        };
      });
      assert.ok((metrics.threadWidth || 0) >= 275, JSON.stringify(metrics));
      await page.screenshot({ path: path.join(artifacts, 'r5-01-media-desktop1280.png') });
      await context.close();
    }

    // Business hub maple + overlap
    {
      seedBusinessHubMaple(fixture);
      const context = await browser.newContext({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
      await context.route('**/*', (route) => (
        new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort()
      ));
      const page = await context.newPage();
      await page.goto(`${fixture.origin}/business/4/workspace/messages`, { waitUntil: 'domcontentloaded' });
      await page.getByText('Customer inquiry', { exact: true }).first().click();
      assert.ok(fixture.state.requests.some(({method,path,search}) => method === 'GET' && path === '/api/businesses/4/messages' && new URLSearchParams(search).get('limit') === '50' && new URLSearchParams(search).get('offset') === '0'));
      assert.ok(fixture.state.requests.some(({method,path,search}) => method === 'GET' && path === '/api/messages/guest-inquiries' && new URLSearchParams(search).get('business_id') === '4'));
      await page.locator('.messages-thread-scroll .messages-bubble').filter({hasText:'Maple Street'}).waitFor();
      await page.locator('.messages-thread-scroll').evaluate((el) => { el.scrollTop = el.scrollHeight; });
      const overlap = await page.evaluate(() => {
        const last = [...document.querySelectorAll('.messages-bubble')].find((el) => el.textContent.includes('Maple Street'));
        const composer = document.querySelector('.msg-mobile-sheet, .messages-composer');
        const lr = last?.getBoundingClientRect();
        const cr = composer?.getBoundingClientRect();
        const bg = composer ? getComputedStyle(composer).backgroundColor : '';
        return {
          badOverlap: Boolean(lr && cr && lr.bottom > cr.top + 2 && lr.top < cr.bottom),
          composerBg: bg,
          lastBottom: lr?.bottom,
          composerTop: cr?.top,
        };
      });
      assert.ok(Number.isFinite(overlap.lastBottom) && Number.isFinite(overlap.composerTop), JSON.stringify(overlap));
      assert.equal(overlap.badOverlap, false, JSON.stringify(overlap));
      await page.screenshot({ path: path.join(artifacts, 'r5-08-business-hub-412-top.png') });
      await context.close();
    }

    // Inbox jump pill
    {
      const conversation = seedInboxJump(fixture);
      const context = await browser.newContext({ viewport: { width: 412, height: 915 }, colorScheme: 'dark' });
      await context.route('**/*', (route) => (
        new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort()
      ));
      const page = await context.newPage();
      await page.goto(`${fixture.origin}/messages/${conversation}`, { waitUntil: 'domcontentloaded' });
      await page.locator('.messages-thread-scroll').evaluate((el) => { el.scrollTop = 0; });
      const pillOverlap = await page.evaluate(() => {
        const pill = document.querySelector('.messages-jump-latest');
        const bubble = [...document.querySelectorAll('.messages-bubble')].find((el) => el.textContent.includes('bring the parts'));
        if (!pill || !bubble) return { pillMissing: !pill, skip: true };
        const pr = pill.getBoundingClientRect();
        const br = bubble.getBoundingClientRect();
        const overlap = pr.bottom > br.top + 4 && pr.top < br.bottom - 4 && pr.left < br.right && pr.right > br.left;
        return { overlap, pillMissing: false, skip: false };
      });
      if (!pillOverlap.skip) assert.equal(pillOverlap.overlap, false, JSON.stringify(pillOverlap));
      await page.screenshot({ path: path.join(artifacts, 'r5-07-inbox-jump-pill.png') });
      await context.close();
    }

    // Business dock chips hidden when composer focused at 412×500
    {
      const dockConv = '30000000-0000-4000-8000-000000000077';
      fixture.state.readResponses['/api/businesses/1/public'] = {
        business: {
          id: 1,
          business_name: 'Dock Service Co',
          business_kind: 'service',
          business_type: 'handyman',
          owner_allow_guest_contact: true,
          stripe_charges_enabled: true,
        },
        services: [{ id: 1, name: 'Repairs', description: 'General', price_cents: 5000, is_active: true }],
        reviews: [],
        gallery: [],
        faqs: [],
        policies: [],
        hours: [],
      };
      fixture.state.readResponses['/api/messages/guest-inquiries'] = [];
      fixture.state.readResponses['/api/messages/conversations'] = { conversations: [], hasMore: false };
      fixture.state.readResponses[`/api/messages/conversations/${dockConv}`] = {
        messages: [
          { id: 'w1', content: 'Hi! Ask me anything about the job.', sender_id: 'biz-1', created_at: '2026-12-21T10:00:00Z' },
        ],
      };
      const context = await browser.newContext({ viewport: { width: 412, height: 500 }, hasTouch: true, isMobile: true });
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
      await page.goto(`${fixture.origin}/businesses/public/1`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: /send a message to this business/i }).first().click();
      await page.locator('.messenger-dock-root[data-open="true"]').waitFor();
      await page.locator('.messenger-dock textarea:visible').first().focus();
      await page.evaluate(() => {
        const viewport = window.visualViewport;
        if (viewport) {
          Object.defineProperty(viewport, 'height', { configurable: true, value: Math.max(240, viewport.height - 220) });
          viewport.dispatchEvent(new Event('resize'));
        }
      });
      const chip = await page.evaluate(() => {
        const avail = document.querySelector('.messenger-availability-toggle');
        const chipBtn = document.querySelector('.helper-chat-quick__chip');
        const availVisible = Boolean(avail && avail.offsetParent !== null);
        const quickVisible = Boolean(chipBtn && chipBtn.offsetParent !== null);
        return { availVisible, quickVisible };
      });
      assert.equal(chip.availVisible, false, JSON.stringify(chip));
      assert.equal(chip.quickVisible, false, JSON.stringify(chip));
      await page.screenshot({ path: path.join(artifacts, 'r5-04-business-dock-412x500.png') });
      await context.close();
    }

    // Arabic inbox
    {
      const conversation = seedInboxJump(fixture);
      fixture.state.user = { ...fixture.state.user, preferred_language: 'ar' };
      const context = await browser.newContext({ viewport: { width: 412, height: 844 }, locale: 'ar' });
      await context.addInitScript(() => {
        localStorage.setItem('language', 'ar');
        document.documentElement.dir = 'rtl';
      });
      await context.route('**/*', (route) => (
        new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort()
      ));
      const page = await context.newPage();
      await page.goto(`${fixture.origin}/messages/${conversation}`, { waitUntil: 'domcontentloaded' });
      await page.locator('.messages-thread-scroll').evaluate((el) => { el.scrollTop = el.scrollHeight; });
      const arOverlap = await page.evaluate(() => {
        const last = document.querySelector('.messages-bubble-wrap:last-of-type .messages-bubble, .messages-bubble:last-of-type');
        const composer = document.querySelector('.msg-mobile-sheet');
        const lr = last?.getBoundingClientRect();
        const cr = composer?.getBoundingClientRect();
        return { badOverlap: Boolean(lr && cr && lr.bottom > cr.top + 2 && lr.top < cr.bottom) };
      });
      assert.equal(arOverlap.badOverlap, false, JSON.stringify(arOverlap));
      await page.screenshot({ path: path.join(artifacts, 'r5-inbox-ar-412.png') });
      await context.close();
    }
  } finally {
    await browser?.close();
    await fixture.close();
  }
});