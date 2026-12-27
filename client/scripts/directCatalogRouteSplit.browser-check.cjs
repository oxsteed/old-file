const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { startPwaFixture } = require('./pwa-fixture-server.cjs');

const catalogAsset = /\/DirectCatalogLanding-[^/]+\.js$/;
const catalogPath = (request) => catalogAsset.test(new URL(request.url()).pathname);

// The production prefetch gate deliberately refuses slow connections and
// SaveData. Chromium's adaptive Network Information estimator is not a
// stable property of a CI runner, even when serving files over loopback.
// Pin only the browser's reported connection for each fixture; real route
// loading, real hover events, and the production gate are unchanged.
async function connectionFixture(context, connection) {
  await context.addInitScript(({ effectiveType, saveData }) => {
    if (navigator.connection) {
      Object.defineProperties(navigator.connection, {
        effectiveType: { configurable: true, get: () => effectiveType },
        saveData: { configurable: true, get: () => saveData },
      });
    } else {
      Object.defineProperty(navigator, 'connection', {
        configurable: true, value: { effectiveType, saveData },
      });
    }
  }, connection);
}

async function directFooterLink(page, origin) {
  await page.goto(origin + '/');
  const reject = page.getByRole('button', { name: 'Reject All', exact: true });
  if (await reject.isVisible()) await reject.click();
  // The production footer can move as fonts and guest hydration settle.
  // Use the actual visible public navigation link, not a hidden responsive
  // duplicate; let the browser settle fonts before deliberate mouse entry.
  await page.evaluate(() => document.fonts.ready);
  const link = page.locator('.site-footer__link-grid a[href="/direct"]:visible').first();
  await link.waitFor();
  // Locator.hover handles any required scrolling and retries a detached
  // link across responsive/hydration renders; a separate scroll action
  // can fail on the transient element before the intended user gesture.
  await page.mouse.move(0, 0);
  return link;
}

async function assertConnection(page, expected) {
  assert.deepEqual(await page.evaluate(() => ({
    effectiveType: navigator.connection?.effectiveType,
    saveData: navigator.connection?.saveData,
    online: navigator.onLine,
  })), { ...expected, online: true });
}

// A negative assertion is meaningful only if the real pointer remains on
// the target beyond PrefetchLink's 90ms dwell timer. Retarget after a
// transient layout shift rather than passing on a cancelled hover.
async function sustainedHover(page, link) {
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.mouse.move(0, 0);
    await link.hover();
    const stayed = await link.evaluate(element => new Promise(resolve => {
      const start = performance.now();
      function tick() {
        if (!element.isConnected || !element.matches(':hover')) return resolve(false);
        if (performance.now() - start >= 180) return resolve(true);
        requestAnimationFrame(tick);
      }
      tick();
    }));
    if (stayed) return;
  }
  assert.fail('Direct footer link did not remain under the pointer past the prefetch dwell');
}

test('Direct prefetch loads the catalog alone and keeps navigation during a delayed route', { timeout: 45000 }, async () => {
  const fixture = await startPwaFixture();
  fixture.state.user = null;
  fixture.state.readResponses['/api/direct/profile'] = {};
  let browser;
  let releaseCatalog;
  const catalogHeld = new Promise(resolve => { releaseCatalog = resolve; });
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const connection = { effectiveType: '4g', saveData: false };
    await connectionFixture(context, connection);
    await context.route('**/*', route =>
      new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort());
    await context.route('**/assets/DirectCatalogLanding-*.js', async route => {
      await catalogHeld;
      await route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const assets = [];
    page.on('request', request => assets.push(new URL(request.url()).pathname));
    const link = await directFooterLink(page, fixture.origin);
    await assertConnection(page, connection);
    assert.equal(assets.filter(asset => catalogAsset.test(asset)).length, 0, 'catalog is lazy before hover');
    const prefetch = page.waitForRequest(catalogPath);
    await sustainedHover(page, link);
    await prefetch;
    assert.equal(new URL(page.url()).pathname, '/', 'hover fetches before navigating');
    const timeOrigin = await page.evaluate(() => performance.timeOrigin);
    await link.click();
    await page.locator('.ox-navbar').waitFor();
    assert.equal(await page.locator('#direct-catalog-title').count(), 0);
    releaseCatalog();
    await page.locator('#direct-catalog-title').waitFor();
    assert.equal(assets.filter(asset => catalogAsset.test(asset)).length, 1);
    assert.equal(assets.some(asset => /\/DirectPortalPage-/.test(asset)), false);

    await page.locator('.direct-catalog-subnav a[href="/direct/request-quote"]').click();
    await page.getByRole('heading', { name: 'Request a Direct quote', exact: true }).waitFor();
    assert.equal(assets.some(asset => /\/DirectPortalPage-/.test(asset)), true);
    assert.equal(await page.evaluate(() => performance.timeOrigin), timeOrigin);
    assert.equal(fixture.state.writes.some(route => route.startsWith('/api/direct/')), false);
  } finally {
    releaseCatalog();
    await browser?.close();
    await fixture.close();
  }
});


test('Direct slow connection and SaveData deliberately suppress hover prefetch but still navigate on click', { timeout: 60000 }, async () => {
  const fixture = await startPwaFixture();
  fixture.state.user = null;
  fixture.state.readResponses['/api/direct/profile'] = {};
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    for (const connection of [
      { effectiveType: '3g', saveData: false },
      { effectiveType: '4g', saveData: true },
    ]) {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      try {
        await connectionFixture(context, connection);
        await context.route('**/*', route =>
          new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort());
        const page = await context.newPage();
        page.setDefaultTimeout(12000);
        const assets = [];
        page.on('request', request => assets.push(new URL(request.url()).pathname));
        const link = await directFooterLink(page, fixture.origin);
        await assertConnection(page, connection);
        await sustainedHover(page, link);
        assert.equal(new URL(page.url()).pathname, '/');
        assert.equal(assets.filter(asset => catalogAsset.test(asset)).length, 0, 'restricted connection must not prefetch');
        assert.equal(assets.some(asset => /\/DirectPortalPage-/.test(asset)), false);
        const timeOrigin = await page.evaluate(() => performance.timeOrigin);
        const navigationRequest = page.waitForRequest(catalogPath);
        await link.click();
        await navigationRequest;
        await page.locator('#direct-catalog-title').waitFor();
        assert.equal(new URL(page.url()).pathname, '/direct');
        assert.equal(assets.filter(asset => catalogAsset.test(asset)).length, 1);
        assert.equal(assets.some(asset => /\/DirectPortalPage-/.test(asset)), false);
        assert.equal(await page.evaluate(() => performance.timeOrigin), timeOrigin);
      } finally {
        await context.close();
      }
    }
    assert.equal(fixture.state.writes.some(route => route.startsWith('/api/direct/')), false);
  } finally {
    await browser?.close();
    await fixture.close();
  }
});
