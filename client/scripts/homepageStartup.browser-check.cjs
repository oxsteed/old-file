const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { startPwaFixture } = require('./pwa-fixture-server.cjs');

const catalog = language => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src/locales', `${language}.json`), 'utf8'));
const compactName = /^home-[a-z]+-[\w-]+\.js$/;
const fullName = /^(?:en|fr|es|ht|ar|zh|ur)-\d+-[\w-]+\.js$/;

async function pageFor(browser, fixture, { language = 'en', hinted = false, failCompact = false, desktop = false } = {}) {
  const context = await browser.newContext({ viewport: desktop ? { width: 1366, height: 768 } : { width: 390, height: 844 }, isMobile: !desktop, hasTouch: !desktop, serviceWorkers: 'block' });
  await context.route(/https?:\/\/(?!127\.0\.0\.1)/, route => route.abort());
  if (hinted) await context.addInitScript(() => localStorage.setItem('oxs:session-hint', 'fixture-account'));
  if (failCompact) await context.route(/\/assets\/home-en-[\w-]+\.js$/, route => route.abort());
  const page = await context.newPage();
  const requests = [], errors = [];
  page.on('request', request => requests.push(new URL(request.url()).pathname.split('/').pop()));
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${fixture.origin}/?lang=${language}`, { waitUntil: 'domcontentloaded' });
  return { context, page, requests, errors };
}

test('guest homepage transfers only its locale, preserves all public content, and gates the rest on demand', { timeout: 180000 }, async () => {
  const fixture = await startPwaFixture({ compressAssets: true });
  fixture.state.user = null;
  fixture.state.readResponses['/api/launch-visibility'] = { launches: { discoverEverything: true } };
  const browser = await chromium.launch(process.env.HOME_TEST_CHROME
    ? { executablePath: process.env.HOME_TEST_CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] }
    : { channel: 'chrome', headless: true });
  try {
    for (const language of ['en', 'es', 'fr', 'ht', 'ar', 'zh', 'ur']) {
      const { context, page, requests, errors } = await pageFor(browser, fixture, { language });
      try {
        const hero = page.locator('.hp-hero-title');
        await hero.waitFor({ timeout: 30000 });
        const expected = catalog(language);
        assert.equal((await hero.innerText()).replace(/\s+/g, ' ').trim(), expected.hero.title.replace(/\s+/g, ' ').trim(), language);
        assert.ok(await page.locator('.hp-search-form').isVisible(), language);
        assert.ok(await page.locator('.hp-cat-grid').first().isVisible(), language);
        await page.locator('.hp-skills-toggle').click();
        assert.equal(await page.locator('.hp-skills-toggle').getAttribute('aria-expanded'), 'true');
        assert.ok(requests.some(name => compactName.test(name)), language);
        assert.equal(requests.filter(name => /^HomePage-[\w-]+\.css$/.test(name)).length, 1, 'one homepage CSS transfer');
        assert.ok(!requests.some(name => fullName.test(name)), `${language}: full shard leaked into guest startup: ${requests.join(',')}`);
        assert.ok(!requests.some(name => /^credit-[\w-]+\.js$/.test(name)), `${language}: unrelated Credit namespace requested`);
        assert.ok(!requests.some(name => /^food-[\w-]+\.js$/.test(name)), `${language}: unrelated Food API requested`);
        assert.ok(!requests.some(name => /^elementKeys-[\w-]+\.js$/.test(name)), 'signed-in-only registry omitted for a guest');
        if (language === 'ar' || language === 'ur') assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
        assert.deepEqual(errors, [], language);

        if (language === 'en') {
          // A real user navigation, not a directly opened destination, must
          // restore all catalog namespaces before the destination renders.
          await page.locator('.hp-hero a[href="/helpers"]').click();
          await page.waitForURL(/\/helpers(?:\?|$)/);
          await page.waitForFunction(() => performance.getEntriesByType('resource').some(e => /\/assets\/en-0-[\w-]+\.js$/.test(e.name)), null, { timeout: 30000 });
          await page.locator('.ox-directory-title').waitFor({timeout: 30000});
          assert.equal(await page.locator('.ox-directory-title').innerText(), expected.helpersDir.heroTitle);
          assert.ok(requests.some(name => /^en-0-/.test(name)));
          assert.ok(requests.some(name => /^credit-/.test(name)));
          assert.deepEqual(errors, []);
        }
      } finally { await context.close(); }
    }
    // Language switching is an explicit opt-in to the complete catalog;
    // the verified new language must appear without rendering untranslated keys.
    const switching = await pageFor(browser, fixture, { desktop: true });
    try {
      await switching.page.locator('.hp-hero-title').waitFor({timeout:30000});
      await switching.page.getByRole('button', { name: /Current language: English/i }).click();
      await switching.page.getByRole('option', { name: /Français/i }).click();
      await switching.page.waitForFunction(() => document.documentElement.lang === 'fr', null, {timeout:30000});
      assert.equal((await switching.page.locator('.hp-hero-title').innerText()).replace(/\s+/g,' ').trim(), catalog('fr').hero.title.replace(/\s+/g,' ').trim());
      assert.ok(switching.requests.some(name => /^fr-0-/.test(name)));
      assert.ok(switching.requests.some(name => /^en-0-/.test(name)));
      assert.deepEqual(switching.errors, []);
    } finally { await switching.context.close(); }
    // A persisted session hint must retain the ordinary full bootstrap,
    // and an unexpected cookie-backed user without a hint still gets full
    // translations before the signed-in surface is exposed.
    fixture.state.user = { id: 'fixture-account', role: 'customer', name: 'Fixture account', preferred_language: 'en', email_verified: true, didit_status: 'verified', onboarding_completed: true };
    for (const hinted of [true, false]) {
      const { context, page, requests, errors } = await pageFor(browser, fixture, { hinted });
      try {
        await page.waitForFunction(() => performance.getEntriesByType('resource').some(e => /\/assets\/en-0-[\w-]+\.js$/.test(e.name)), null, { timeout: 30000 });
        await page.locator('.hp-hero-title').waitFor({timeout:30000});
        await page.waitForFunction(() => performance.getEntriesByType('resource').some(e => /\/assets\/elementKeys-[\w-]+\.js$/.test(e.name)), null, { timeout:30000 });
        assert.equal(requests.some(name => compactName.test(name)), !hinted);
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    }
    fixture.state.user = null;
    const { context, page, requests, errors } = await pageFor(browser, fixture, { failCompact: true });
    try {
      await page.locator('.hp-hero-title').waitFor({timeout:30000});
      assert.ok(requests.some(name => /^en-0-/.test(name)), 'missing compact asset falls back to full locale');
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  } finally { await browser.close(); await fixture.close(); }
});
