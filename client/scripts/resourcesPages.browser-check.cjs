// Real built entry, synthetic API only. No production user or financial writes.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright-core');
const { startPwaFixture } = require('./pwa-fixture-server.cjs');
const routes = [
  ['/how-it-works', 'howOxsteedWorks.experience.title'],
  ['/learn', 'nav.learnToDiy'],
  ['/community', 'community.resources.headline'],
  ['/careers/interview-tips', 'careers.mk.tips.title'],
  ['/careers/salaries', 'careers.mk.salaries.insightTitle'],
  ['/trust', 'trust.headline'],
];
const text = (lang, key) => key.split('.').reduce((v, k) => v?.[k], require(`../src/locales/${lang}.json`));
const screens = process.env.RESOURCES_SCREENSHOT_DIR;
if (screens) fs.mkdirSync(screens, { recursive: true });
async function contextFor(browser, fixture, language, theme, width) {
  const context = await browser.newContext({ viewport: { width, height: width >= 1000 ? 1100 : 900 }, serviceWorkers: 'block' });
  await context.addInitScript(({ language, theme }) => {
    localStorage.setItem('oxs:language', language);
    localStorage.setItem('theme', theme);
  }, { language, theme });
  await context.route('**/*', route => new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort());
  return context;
}
async function openPage(page, fixture, route, heading, lang) {
  await page.goto(fixture.origin + route);
  await page.locator('.resources-page').getByRole('heading', { level: 1, name: text(lang, heading), exact: true }).waitFor({ timeout: 25000 });
  const reject = page.getByRole('button', { name: text(lang, 'cookieConsent.rejectAll'), exact: true });
  if (await reject.isVisible()) await reject.click();
}

test('Resources pages share their local navigation and preserve the real shell, touch targets, and RTL/mobile layout', { timeout: 240000 }, async () => {
  const fixture = await startPwaFixture();
  fixture.state.user = null;
  // The catalog is authoritative: a published guide must be returned by the
  // synthetic API instead of relying on the retired bundled fallback.
  fixture.state.readResponses['/api/learn/guides'] = { guides: [{
    id: 'fix-leaky-faucet', title: 'Fix a Leaky Faucet', category: 'plumbing',
    difficulty: 'Easy', minutes: 30, featured: true, contentLanguage: 'en',
    translationAvailable: true,
  }] };
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true, timeout: 20000 });
    for (const [lang, theme, width] of [['en', 'light', 1360], ['en', 'dark', 390], ['ar', 'light', 320]]) {
      const context = await contextFor(browser, fixture, lang, theme, width);
      try {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        for (const [route, heading] of routes) {
          await openPage(page, fixture, route, heading, lang);
          const main = page.locator('.resources-page');
          assert.equal(await main.locator('.company-navigation a').count(), 6);
          assert.equal(await main.locator('.company-navigation a[aria-current="page"]').getAttribute('href'), route);
          await page.locator('.site-footer').waitFor();
          assert.equal(await page.locator('.ox-navbar').count(), 1);
          assert.equal(await page.locator('.site-footer').count(), 1);
          await page.waitForFunction(() => {
            const strip = document.querySelector('.resources-page .company-navigation__links');
            const tab = strip?.querySelector('[aria-current="page"]');
            if (!tab) return false;
            const s = strip.getBoundingClientRect(), t = tab.getBoundingClientRect();
            return t.left >= s.left - 2 && t.right <= s.right + 2;
          });
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `overflow: ${route} ${lang} ${width}`);
          const small = await main.locator('.company-button, .company-navigation__link, .how-works-role-tabs button, .lrn-cat-btn, .lrn-search-submit').evaluateAll(elements => elements.flatMap(el => {
            const { width, height } = el.getBoundingClientRect();
            return width && height && (height < 43.5 || width < 43.5) ? [{ text: el.textContent.trim(), width, height }] : [];
          }));
          assert.deepEqual(small, [], `touch target: ${route} ${lang} ${width}`);
          const images = main.locator('.company-image:visible');
          for (const image of await images.all()) {
            await image.scrollIntoViewIfNeeded();
            assert.ok(await image.evaluate(el => el.complete && el.naturalWidth > 0), `image missing ${route}`);
          }
          if (screens && lang === 'en') {
            await page.evaluate(() => window.scrollTo(0, 0));
            await page.screenshot({ path: path.join(screens, route.slice(1).replaceAll('/', '-') + '-' + width + '-' + theme + '.png') });
          }
        }
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    }
    const context = await contextFor(browser, fixture, 'en', 'light', 1360);
    try {
      const page = await context.newPage();
      await openPage(page, fixture, ...routes[0], 'en');
      await page.locator('#how-works-role-helper').click();
      assert.equal(await page.locator('#how-works-role-helper').getAttribute('aria-selected'), 'true');
      assert.ok(await page.locator('#how-works-story a[href="/jobs"]').isVisible());
      await page.reload();
      await page.waitForFunction(() => document.querySelector('#how-works-role-helper')?.getAttribute('aria-selected') === 'true');
      await page.locator('#how-works-role-helper').press('End');
      assert.equal(await page.locator('#how-works-role-business').getAttribute('aria-selected'), 'true');
      await openPage(page, fixture, ...routes[1], 'en');
      await page.locator('.lrn-search-input').fill('faucet');
      await page.locator('.lrn-search-submit').click();
      assert.equal(new URL(page.url()).searchParams.get('q'), 'faucet');
      await page.getByText('Fix a Leaky Faucet', { exact: true }).first().waitFor();
      await openPage(page, fixture, ...routes[3], 'en');
      const check = page.locator('.resource-tips-checklist input[type=checkbox]').first();
      await check.check();
      assert.ok(await check.isChecked());
      await check.uncheck();
      assert.ok(!(await check.isChecked()));
      await openPage(page, fixture, ...routes[5], 'en');
      assert.ok(await page.getByText(text('en', 'trust.guestStatus'), { exact: true }).isVisible());
      assert.ok(!(await page.locator('.trust-resource__badges').count()));
      assert.ok(await page.locator('.resources-page a[href="/safety"]').isVisible());
    } finally { await context.close(); }
    fixture.state.user = {
      id: '30000000-0000-4000-8000-000000000003', name: 'Demo customer',
      role: 'customer', email: 'demo@example.invalid', email_verified: true,
      onboarding_completed: true, country: 'US', preferred_language: 'en',
      didit_status: 'verified', background_check_passed: false,
    };
    const signed = await contextFor(browser, fixture, 'en', 'light', 390);
    try {
      const page = await signed.newPage();
      await openPage(page, fixture, ...routes[5], 'en');
      await page.getByText(text('en', 'trust.verifiedBadge'), { exact: true }).first().waitFor();
      assert.ok(await page.getByText(text('en', 'trust.backgroundNotPassed'), { exact: true }).isVisible());
    } finally { await signed.close(); }
  } finally {
    await browser?.close();
    await fixture.close();
  }
});
