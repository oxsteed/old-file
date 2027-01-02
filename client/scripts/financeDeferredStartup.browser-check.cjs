// Real production App + synthetic API: finance chunks must remain behind route selection.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { startPwaFixture } = require('./pwa-fixture-server.cjs');

test('protected wallet defers its route registry and unrelated finance pages', { timeout: 60000 }, async () => {
  const fixture = await startPwaFixture();
  const customer = fixture.state.user;
  let browser;
  try {
    browser = await chromium.launch(process.env.HOME_TEST_CHROME
      ? { executablePath: process.env.HOME_TEST_CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] }
      : { channel: 'chrome', headless: true });
    for (const user of [null, customer]) {
      fixture.state.user = user;
      const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' });
      try {
        await context.route('**/*', route =>
          new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort());
        const page = await context.newPage();
        const assets = [];
        const errors = [];
        page.on('request', request => assets.push(new URL(request.url()).pathname));
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(fixture.origin + '/wallet', { waitUntil: 'domcontentloaded' });
        const has = name => assets.some(path => path.startsWith('/assets/' + name + '-') && path.endsWith('.js'));
        if (!user) {
          await page.waitForURL('**/login**');
          await page.locator('#email').waitFor();
          assert.equal(has('deferredFinanceRoutes'), false, 'unauthenticated route does not request finance registry');
          assert.equal(has('WalletPage'), false, 'unauthenticated route does not request wallet page');
        } else {
          await page.getByRole('heading', { name: 'Wallet', exact: true }).waitFor({ timeout: 30000 });
          assert.equal(has('deferredFinanceRoutes'), true, 'authorized wallet requests finance registry');
          assert.equal(has('WalletPage'), true, 'authorized wallet requests only its own page');
        }
        for (const unrelated of ['CreditStatementsPage', 'StatementCenterPage', 'StatementArchivePage', 'StatementExportPage', 'TaxReportsPage', 'AuditRequestsPage', 'OxsteedCreditCardsPage', 'CreditApplyPage']) {
          assert.equal(has(unrelated), false, unrelated + ' must not load with wallet');
        }
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser?.close();
    await fixture.close();
  }
});
