// Built-entry ordering UX regression. Everything is synthetic and confined to
// loopback. Never place an order, send real payment data or query production.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright-core');
const { startPwaFixture } = require('./pwa-fixture-server.cjs');

const catalog = (lang) => require(`../src/locales/${lang}.json`);
const text = (lang, key) => key.split('.').reduce((v, k) => v?.[k], catalog(lang));
const screens = process.env.FOOD_EXPERIENCE_SCREENSHOT_DIR;
if (screens) fs.mkdirSync(screens, { recursive: true });
const samplePhoto = (name) => {
  const dir = process.env.FOOD_EXPERIENCE_FIXTURE_MEDIA;
  if (dir) {
    const file = path.join(dir, name + '.webp');
    if (fs.existsSync(file)) return `data:image/webp;base64,${fs.readFileSync(file).toString('base64')}`;
  }
  return null;
};
const tenantLogo = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect fill="#21422b" width="200" height="200" rx="22"/><path d="M45 91h110a55 55 0 01-110 0" fill="#fff"/><text x="100" y="163" font-size="24" text-anchor="middle" fill="#fff" font-family="Arial">Demo Kitchen</text><path d="M82 75c-18-20 20-27 0-46M110 75c-18-20 20-27 0-46" stroke="white" stroke-width="6" fill="none" stroke-linecap="round"/></svg>');
const restaurant = {
  id: 42, name: 'Demo Kitchen', display_name: 'Demo Kitchen', status: 'active',
  currency_code: 'USD', currency: 'USD', cuisine_tags: ['Caribbean'],
  fulfillment_modes: ['pickup'], accepts_online_orders: true, accepting_orders: true, is_open: true,
  address_city: 'Fixture City', address_state: 'OH', address_country: 'US',
  timezone: 'America/New_York', logo_url: tenantLogo, cover_photo_url: samplePhoto('cover'), avg_rating: 4.5, review_count: 8,
  settings: { requireGuestNameForPickup: true },
};
const sampleItems = [
  { id: 12, name: 'Roasted chicken', description: 'Roasted with herbs and spices', price_cents: 1200, is_available: true, image_url: samplePhoto('chicken') },
  { id: 13, name: 'Plantains', description: 'Golden fried ripe plantains', price_cents: 500, is_available: true, image_url: samplePhoto('plantains') },
  { id: 14, name: 'Ginger drink', description: 'Refreshing house-made ginger drink', price_cents: 400, is_available: true, image_url: samplePhoto('ginger') },
  { id: 15, name: 'Plantain bowl', description: 'Roasted chicken and plantains', price_cents: 1000, is_available: true, image_url: samplePhoto('bowl') },
  { id: 16, name: 'Unavailable dish', price_cents: 900, is_available: false },
];
const sampleOrder = {
  id: 104, queue_number: 104, restaurant_id: 42, restaurant_name: 'Demo Kitchen', restaurant_logo_url: tenantLogo,
  status: 'preparing', fulfillment_type: 'pickup', payment_status: 'unpaid', payment_mode: 'pay_at_restaurant',
  currency_code: 'JPY', subtotal_cents: 2200, tax_cents: 268, total_cents: 2468,
  created_at: '2026-12-25T14:30:00Z', accepted_at: '2026-12-25T14:31:00Z',
  items: [{ name: 'Roasted chicken', quantity: 1, price_cents: 2200, line_total_cents: 2200 }],
};
async function dismissCookies(page, lang) {
  const reject = page.getByRole('button', { name: text(lang, 'cookieConsent.rejectAll'), exact: true });
  if (await reject.isVisible()) await reject.click();
}
async function screenshot(page, name) {
  if (screens) await page.screenshot({ path: path.join(screens, name + '.png'), animations: 'disabled' });
}
async function checkWidth(page, label) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `horizontal overflow: ${label}`);
}
async function checkTargets(locator, label) {
  const small = await locator.evaluateAll(elements => elements.flatMap(el => {
    const { width, height } = el.getBoundingClientRect();
    return width && height && (width < 43.5 || height < 43.5) ? [{ text: el.textContent.trim(), width, height }] : [];
  }));
  assert.deepEqual(small, [], `small touch target: ${label}`);
}

test('built public food experience keeps restaurant-first identity, responsive order flow and authoritative totals', { timeout: 240000 }, async () => {
  const fixture = await startPwaFixture();
  fixture.state.user = null;
  fixture.state.readResponses['/api/food/restaurants'] = { restaurants: [restaurant], pagination: { hasMore: false, total: 1 } };
  fixture.state.readResponses['/api/food/restaurants/42'] = {
    restaurant, menu: [{ id: 1, name: 'Menu', items: sampleItems }], uncategorizedItems: [], locations: [],
  };
  fixture.state.readResponses['/api/food/orders/track/synthetic'] = { order: sampleOrder };
  const browser = await chromium.launch({ channel: 'chrome', headless: true, timeout: 20000 });
  try {
    for (const [lang, theme, width] of [['en','light',1360],['en','dark',390],['ar','light',320]]) {
      const context = await browser.newContext({ viewport: { width, height: width >= 1000 ? 1040 : 880 }, serviceWorkers: 'block' });
      await context.addInitScript(({ lang, theme }) => {
        localStorage.setItem('oxs:language', lang);
        localStorage.setItem('theme', theme);
      }, { lang, theme });
      const quoteRequests = [];
      await context.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== fixture.origin) return route.abort();
        if (url.pathname === '/api/food/restaurants/42/orders/quote') {
          const payload = route.request().postDataJSON();
          quoteRequests.push(payload);
          const subtotalCents = (payload.items || []).reduce((sum, line) => sum + sampleItems.find(it => it.id === Number(line.menuItemId))?.price_cents * Number(line.quantity), 0);
          const taxCents = Math.round(subtotalCents * 0.08);
          return route.fulfill({ status: 200, json: { quote: { quoteId: 'fixture-quote', subtotalCents, taxCents, serviceFeeCents: 0, deliveryFeeCents: 0, discountCents: 0, tipCents: 0, totalCents: subtotalCents + taxCents } } });
        }
        // Prevent the test from placing an order even if an unexpected control fires.
        if (url.pathname === '/api/food/restaurants/42/orders' && route.request().method() !== 'GET') return route.abort();
        return route.continue();
      });
      try {
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(fixture.origin + '/restaurants');
        await page.locator('.food-experience').getByRole('heading', { name: 'Demo Kitchen', exact: true }).waitFor({ timeout: 25000 });
        await dismissCookies(page, lang);
        assert.equal(await page.locator('.ox-navbar').count(), 1);
        assert.equal(await page.locator('.site-footer').count(), 1);
        await checkWidth(page, 'discovery ' + width);
        if (lang === 'en') await screenshot(page, '01-discovery-' + width);
        await page.locator('.food-experience a[href="/restaurants/r/42"]').click();
        await page.locator('.rp-tenant .ti-name').getByText('Demo Kitchen', { exact: true }).waitFor();
        assert.equal(await page.locator('.rp-tenant .ti-mark--logo').getAttribute('src'), tenantLogo);
        assert.equal(await page.locator('.ox-navbar').count(), 1);
        await checkWidth(page, 'menu ' + width);
        const add = page.locator('.rp-menu-card').filter({ has: page.getByRole('heading', { name: 'Roasted chicken', exact: true }) }).locator('.rp-add-btn');
        await add.waitFor();
        assert.equal(await page.locator('.rp-menu-card').filter({ hasText: 'Unavailable dish' }).locator('.rp-add-btn').count(), 0);
        await checkTargets(page.locator('.rp-menu-card-actions button, .rp-tab-sticky button'), 'menu ' + width);
        await add.click();
        if (width >= 1000) {
          const cart = page.locator('.rp-desktop-cart');
          await cart.getByText('Roasted chicken', { exact: true }).waitFor();
          assert.ok(await cart.getByText('$12.00', { exact: true }).first().isVisible());
          await checkTargets(cart.locator('.rp-cart-quantity button, .rp-checkout-btn'), 'desktop cart');
          await page.evaluate(() => window.scrollTo(0,0));
          if (lang === 'en') await screenshot(page, '02-menu-cart-' + width);
          await cart.locator('.rp-checkout-btn').click();
        } else {
          await page.locator('.rp-float-cart button').waitFor({ state: 'visible' });
          if (lang === 'en') await screenshot(page, '02-menu-cart-' + width);
          await page.locator('.rp-float-cart button').click();
          await page.locator('.rp-order-sheet .rp-checkout-btn').click();
        }
        await page.locator('.rp-order-sheet').waitFor({ state: 'visible' });
        assert.equal(await page.locator('.rp-order-sheet .rp-sheet-tenant .ti-mark--logo').getAttribute('src'), tenantLogo);
        const guest = page.locator('.rp-order-sheet input.rp-field-input[autocomplete="name"]');
        await guest.waitFor();
        await page.locator('.rp-checkout-footer .rp-checkout-btn').click();
        // Guest checkout must not advance without a required guest name.
        assert.ok(await guest.isVisible());
        await guest.fill('Synthetic Buyer');
        await page.waitForFunction(() => document.querySelector('.rp-order-sheet .rp-total-row'));
        await checkWidth(page, 'details ' + width);
        if (lang === 'en') await screenshot(page, '03-details-' + width);
        await page.locator('.rp-checkout-footer .rp-checkout-btn').click();
        await page.locator('.rp-order-sheet').getByRole('heading', { name: text(lang, 'food.restaurant.payment'), exact: true }).waitFor();
        assert.ok(quoteRequests.length > 0, 'authoritative quote requested');
        await page.locator('.rp-order-sheet .rp-place-btn').waitFor();
        await page.waitForFunction(() => !document.querySelector('.rp-place-btn')?.disabled);
        if (lang === 'en') {
          await page.getByText('$12.96', { exact: true }).first().waitFor();
          await screenshot(page, '04-payment-' + width);
        }
        await checkWidth(page, 'payment ' + width);
        assert.ok(await page.locator('.rp-order-sheet .rp-sheet-tenant').count());
        await page.goto(fixture.origin + '/food/track/synthetic');
        await page.locator('.food-track-timeline [aria-current="step"]').waitFor();
        assert.equal(await page.locator('.food-track-tenant .ti-mark--logo').getAttribute('src'), tenantLogo);
        assert.equal(await page.locator('.food-track-timeline [aria-current="step"]').textContent().then(s=>s.trim()), text(lang, 'food.status.preparing'));
        // Zero-decimal JPY must be 2468, never 24.68.
        assert.equal(await page.locator('.food-track-total dd').textContent(), new Intl.NumberFormat(lang, { style:'currency', currency:'JPY', minimumFractionDigits:0, maximumFractionDigits:0 }).format(2468));
        assert.ok((await page.locator('.food-track-page').textContent()).includes(new Intl.NumberFormat(lang, { style:'currency', currency:'JPY', minimumFractionDigits:0, maximumFractionDigits:0 }).format(2200)));
        await checkWidth(page, 'tracking ' + width);
        await page.evaluate(() => window.scrollTo(0,0));
        if (lang === 'en') await screenshot(page, '05-track-' + width);
        assert.deepEqual(errors, [], `runtime errors for ${lang}/${width}`);
      } finally { await context.close(); }
    }
    assert.ok(!fixture.state.writes.includes('/api/food/restaurants/42/orders'), 'no order was placed');
  } finally { await browser.close(); await fixture.close(); }
});
