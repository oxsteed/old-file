// Real production client + synthetic loopback API (requires npm run build).
// Exercise the existing messaging workspace from its actual Media route;
// there are no real messages, accounts, services or sends.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { startPwaFixture } = require('./pwa-fixture-server.cjs');

test('embedded Media messaging retains thread and draft controls above navigation', { timeout: 300000 }, async () => {
  const fixture = await startPwaFixture();
  const screenshots = fs.mkdtempSync('/tmp/media-embedded-messages-');
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const conversation = '30000000-0000-4000-8000-000000000004';
    const other = '30000000-0000-4000-8000-000000000008';
    fixture.state.readResponses['/api/messages/conversations'] = { conversations: [{
      id: conversation, other_user_id: other, other_user_name: 'Synthetic conversation',
      customer_id: fixture.state.user.id, helper_id: other, unread_count: 0,
      last_message_preview: 'A synthetic conversation preview', last_message_at: '2026-12-21T09:00:00Z',
    }], hasMore: false };
    fixture.state.readResponses['/api/messages/conversations/' + conversation] = [];
    fixture.state.readResponses['/api/messages/guest-inquiries'] = [];
    fixture.state.readResponses['/api/media/verification'] = { publishers: [] };
    for (const scenario of [
      { width: 390, height: 844, dark: false, language: 'en' },
      { width: 412, height: 500, dark: false, language: 'en', keyboard: true },
      { width: 320, height: 800, dark: true, language: 'ar' },
      { width: 1320, height: 900, dark: false, language: 'en' },
    ]) {
      fixture.state.user = { ...fixture.state.user, preferred_language: scenario.language };
      const context = await browser.newContext({ viewport: { width: scenario.width, height: scenario.height }, reducedMotion: 'reduce',
        colorScheme: scenario.dark ? 'dark' : 'light' });
      await context.route('**/*', route => new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort());
      await context.addInitScript(({ dark, language }) => {
        localStorage.setItem('theme', dark ? 'dark' : 'light');
        localStorage.setItem('language', language);
        localStorage.setItem('oxsteed_cookie_consent', JSON.stringify({ essential:true,analytics:false,marketing:false,functional:false,version:'2026-10-13',timestamp:'2026-12-21T09:00:00Z' }));
      }, scenario);
      const page = await context.newPage();
      page.setDefaultTimeout(70000);
      page.on('pageerror',error=>console.log('Fixture page error:',error.message));
      await page.goto(fixture.origin + '/media/messages', { waitUntil: 'domcontentloaded' });
      try { await page.locator('.media-messages-page .messages-embedded-workspace').waitFor(); } catch (error) { console.log('Embedded route:', new URL(page.url()).pathname, (await page.locator('body').innerText()).slice(0, 400), fixture.state.requests.filter(r=>r.path.startsWith('/api/')).map(r=>r.path).slice(-30)); throw error; }
      await page.getByText('Synthetic conversation', { exact: true }).first().click();
      const composer = page.locator('.media-messages-page textarea:visible').last();
      await composer.waitFor();
      await composer.fill('Synthetic unsent draft');
      assert.equal(await composer.inputValue(), 'Synthetic unsent draft');
      await composer.evaluate(el=>el.scrollIntoView({block:'nearest',inline:'nearest'}));
      await page.screenshot({ path: path.join(screenshots, scenario.width + '-' + scenario.language + '.png') });
      assert.equal(new URL(page.url()).pathname, '/media/messages');
      const layout = await page.evaluate(() => {
        const nav = document.querySelector('.media-bottom-nav');
        const rect = [...document.querySelectorAll('.media-messages-page textarea')].filter(el => el.getBoundingClientRect().height > 0).at(-1)?.getBoundingClientRect();
        const threadPane = document.querySelector('.media-messages-page .messages-thread-pane');
        return {
          overflow: document.documentElement.scrollWidth > innerWidth + 1,
          bottom: rect?.bottom,
          navTop: nav?.getBoundingClientRect().top,
          navVisible: getComputedStyle(nav).display !== 'none',
          threadWidth: threadPane?.getBoundingClientRect().width,
        };
      });
      assert.equal(layout.overflow, false, JSON.stringify(layout));
      if (scenario.width >= 1024) assert.ok((layout.threadWidth || 0) >= 280, JSON.stringify(layout));
      if (scenario.width < 701 && layout.navVisible) assert.ok(layout.bottom <= layout.navTop + 1, JSON.stringify(layout));
      if (scenario.keyboard || scenario.width < 701) {
        await composer.focus();
        await page.evaluate(() => {
          const viewport = window.visualViewport;
          Object.defineProperty(viewport, 'height', { configurable:true, value:innerHeight-250 });
          viewport.dispatchEvent(new Event('resize'));
        });
        await page.locator('.media-keyboard-open').waitFor();
        assert.equal(await page.locator('.media-bottom-nav').evaluate(el=>getComputedStyle(el).visibility),'hidden');
        const aboveNav = await composer.evaluate((el) => {
          const nav = document.querySelector('.media-bottom-nav');
          const r = el.getBoundingClientRect();
          const navTop = nav?.getBoundingClientRect().top ?? innerHeight;
          return r.bottom <= navTop + 2;
        });
        assert.equal(aboveNav, true);
        assert.equal(await composer.inputValue(),'Synthetic unsent draft');
        await page.evaluate(() => { delete window.visualViewport.height; window.visualViewport.dispatchEvent(new Event('resize')); });
        await page.locator('.media-keyboard-open').waitFor({state:'detached'});
      }

      assert.equal(fixture.state.writes.includes('/api/messages/conversations/' + conversation), false);
      await context.close();
    }
    console.log('Embedded messaging screenshots: ' + screenshots);
  } finally { await browser?.close(); await fixture.close(); }
});
