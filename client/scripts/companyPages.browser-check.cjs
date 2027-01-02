// Built-entry regression for the approved Company family; all API calls stay on
// the local synthetic fixture, and no production checkout/application is sent.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { startPwaFixture } = require('./pwa-fixture-server.cjs');

const ROUTES = [
  ['/about', 'aboutPage.experience.title'],
  ['/careers', 'careers.title'],
  ['/careers/employers', 'careers.mk.employers.title'],
  ['/press', 'press.title'],
  ['/referrals', 'referrals.heroHeadline'],
  ['/blog', 'blog.title'],
];
const catalog = (language) => require(`../src/locales/${language}.json`);
const value = (language, key) => key.split('.').reduce((object, part) => object?.[part], catalog(language));
const employer = {
  id: 7, slug: 'fixture-kitchen', name: 'Fixture Kitchen', headline: 'Local restaurant',
  verified: true, open_jobs: 1, roles: ['Line cook'], city: 'Springfield', region: 'OH',
  perks: ['benefits'], pay: { min: 1800, max: 2200, currency_code: 'USD' },
};
const opening = {
  id: 42, title: 'Fixture line cook', employer_type: 'business', business_id: 7,
  employer_name: 'Fixture Kitchen', country_code: 'US', workplace_type: 'onsite',
  employment_type: 'full_time', pay_min: 18, pay_max: 22, pay_currency: 'USD',
  pay_period: 'hourly', city: 'Springfield',
};
const screens = process.env.COMPANY_SCREENSHOT_DIR;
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

async function verifyPage(page, fixture, route, headingKey, language, theme, width) {
  await page.goto(fixture.origin + route);
  const content = page.locator('.company-page');
  // Referral design has editorial headline rather than the original generic title.
  await content.getByRole('heading', { level: 1, name: value(language, headingKey), exact: true }).waitFor({ timeout: 20000 });
  await page.locator('.site-footer').waitFor();
  const reject = page.getByRole('button', { name: value(language, 'cookieConsent.rejectAll'), exact: true });
  if (await reject.isVisible()) await reject.click();
  assert.equal(await content.locator('.company-navigation a[aria-current="page"]').getAttribute('href'), route, `selected Company tab on ${route}`);
  assert.equal(await content.locator('.company-navigation a').count(), 6, `Company directory on ${route}`);
  await page.waitForFunction(() => {
    const strip = document.querySelector('.company-navigation__links');
    const tab = strip?.querySelector('[aria-current="page"]');
    if (!tab) return false;
    const s = strip.getBoundingClientRect(), t = tab.getBoundingClientRect();
    return t.left >= s.left - 2 && t.right <= s.right + 2;
  }, null, { timeout: 5000 });
  assert.equal(await page.locator('.ox-navbar').count(), 1, 'globally shared navbar remains');
  assert.equal(await page.locator('.site-footer').count(), 1, 'globally shared footer remains');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `overflow ${route} ${language} ${theme} ${width}`);
  const images = content.locator('.company-image');
  for (let i = 0; i < await images.count(); i++) {
    const image = images.nth(i);
    await image.scrollIntoViewIfNeeded();
    await page.waitForFunction((index) => {
      const element = document.querySelectorAll('.company-page .company-image')[index];
      return element?.complete && element.naturalWidth > 0;
    }, i);
  }
  const smallTargets = await content.locator('.company-button, .company-navigation__link, .company-story__toggle, .ox-careers-btn').evaluateAll(elements => (
    elements.flatMap(element => {
      const { width, height } = element.getBoundingClientRect();
      return width && height && (width < 43.5 || height < 43.5) ? [{ text: element.textContent.trim(), width, height }] : [];
    })
  ));
  assert.deepEqual(smallTargets, [], `small action targets ${route} ${language} ${width}`);
  if (route === '/referrals') {
    const actions = await content.locator('.referral-hero-actions > .company-button').evaluateAll(elements => elements.map(element => {
      const { top, height, left, right } = element.getBoundingClientRect();
      return { top, height, left, right };
    }));
    assert.equal(actions.length, 2, 'guest sign-in and account CTAs exist');
    const sideBySide = actions[0].right <= actions[1].left + 1 || actions[1].right <= actions[0].left + 1;
    if (sideBySide || (language === 'en' && width === 390)) {
      assert.ok(Math.abs(actions[0].height - actions[1].height) < 1, `adjacent CTA heights match at ${language} ${width}`);
      assert.ok(Math.abs(actions[0].top - actions[1].top) < 1, `adjacent CTAs align at ${language} ${width}`);
    }
  }

  const iconClearance = await content.locator('.company-career-control > input, .company-career-control > select').evaluateAll(elements => elements.map(element => parseFloat(getComputedStyle(element).paddingInlineStart)));
  assert.ok(iconClearance.every(padding => padding >= 32), `search icons have text clearance: ${route} ${language} ${width} ${iconClearance}`);
  if (screens && language === 'en') {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(screens, `${route.slice(1).replaceAll('/', '-')}-${width}-${theme}.png`), fullPage: false });
  }
}

test('Company pages use the real shell, one shared family and responsive accessible actions', { timeout: 240000 }, async () => {
  const fixture = await startPwaFixture();
  fixture.state.user = null;
  fixture.state.readHandlers['/api/careers/openings'] = url => {
    const rows = url.searchParams.get('q') === 'not found' ? [] : [opening];
    return { openings: rows, total: rows.length, pages: 1, employers: [] };
  };
  fixture.state.readResponses['/api/careers/openings/department-counts'] = { counts: { restaurant: 1 } };
  fixture.state.readHandlers['/api/careers/employers'] = url => {
    const rows = url.searchParams.get('q') === 'not found' ? [] : [employer];
    return { employers: rows, total: rows.length, pages: 1 };
  };
  fixture.state.readResponses['/api/referrals/me'] = {
    referral_code: 'SYNTHETIC', share_url: 'https://example.invalid/ref/SYNTHETIC',
    reward_type: 'none', stats: { referrals_count: 2, referral_conversions_count: 1 }, referred_users: [],
  };
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true, timeout: 20000 });
    for (const [language, theme, width] of [['en', 'light', 1360], ['en', 'dark', 390], ['ar', 'light', 320]]) {
      const context = await contextFor(browser, fixture, language, theme, width);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      try {
        for (const [route, heading] of ROUTES) await verifyPage(page, fixture, route, heading, language, theme, width);
        assert.deepEqual(errors, [], `page errors ${language} ${theme}`);
      } finally { await context.close(); }
    }
    const context = await contextFor(browser, fixture, 'en', 'light', 1360);
    try {
      const page = await context.newPage();
      await page.goto(fixture.origin + '/blog');
      const story = page.locator('.company-story--featured');
      await story.waitFor();
      const toggle = story.locator('button[aria-expanded]');
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      assert.ok(await story.getByText(value('en', 'blog.stories.neighbors.p2'), { exact: true }).isVisible());
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false');

      await page.goto(fixture.origin + '/careers/employers');
      await page.getByText('Fixture Kitchen', { exact: true }).waitFor();
      const form = page.locator('.company-page form[role="search"]');
      await form.getByLabel(value('en', 'careers.mk.employers.search')).fill('not found');
      await form.locator('button[type="submit"]').click();
      await page.getByText(value('en', 'careers.mk.employers.none'), { exact: true }).waitFor();
      await page.getByRole('button', { name: value('en', 'careers.mk.search.clear'), exact: true }).click();
      await page.getByText('Fixture Kitchen', { exact: true }).waitFor();

      await page.goto(fixture.origin + '/referrals');
      await page.locator('.company-page').getByRole('link', { name: value('en', 'referrals.signInCta'), exact: true }).waitFor();
      assert.equal(await page.locator('.company-page').getByRole('link', { name: value('en', 'referrals.signInCta'), exact: true }).getAttribute('href'), '/login');
      assert.equal(fixture.state.requests.filter(row => row.path === '/api/referrals/me').length, 0, 'guest does not fetch personal referral data');
    } finally { await context.close(); }
    // Separate synthetic authenticated request confirms existing ReferralPanel is still there.
    fixture.state.user = { id: '30000000-0000-4000-8000-000000000003', name: 'Demo customer', first_name: 'Demo', email: 'demo@example.invalid', role: 'customer', email_verified: true, onboarding_completed: true, country: 'US', preferred_language: 'en' };
    const signed = await contextFor(browser, fixture, 'en', 'light', 390);
    try {
      const page = await signed.newPage();
      await page.goto(fixture.origin + '/referrals');
      await page.getByText('https://example.invalid/ref/SYNTHETIC', { exact: true }).waitFor({ timeout: 20000 });
      assert.ok(await page.locator('.company-page').getByRole('heading', { name: value('en', 'referrals.yourReferralsTitle') }).isVisible());
    } finally { await signed.close(); }
  } finally {
    await browser?.close();
    await fixture.close();
  }
});
