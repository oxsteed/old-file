const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { startPwaFixture, readJobDraftSummary, waitForJobDraft } = require('./pwa-fixture-server.cjs');

test('built app recovers a cold outage and transient refresh without losing a private draft or replaying writes', { timeout: 60000 }, async () => {
  const fixture = await startPwaFixture();
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    await context.addInitScript(() => {
      localStorage.setItem('theme', 'dark');
      localStorage.setItem('oxs:language', 'en');
    });
    await context.route('**/*', route => new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto(fixture.origin + '/post-job?flow=detailed');
    const title = page.getByRole('textbox', { name: /Job Title/i });
    await title.waitFor();
    const reject = page.getByRole('button', { name: 'Reject All', exact: true });
    if (await reject.isVisible()) await reject.click();
    await title.fill('Private draft saved before an outage');
    await page.locator('input[type=file][accept="image/*"]').setInputFiles({
      name: 'repair.png', mimeType: 'image/png', buffer: require('fs').readFileSync(require('path').join(__dirname, '../public/icons/icon-192.png')),
    });
    // The draft, photo included, must be committed on-device before the
    // outage reload; a fixed sleep loses it on a loaded CI shard.
    await waitForJobDraft(page, { title: 'Private draft saved before an outage', photos: 1 });
    fixture.state.failures['/api/auth/me'] = 503;
    await page.reload();
    await page.getByRole('heading', { name: 'We couldn’t check your session' }).waitFor({ timeout: 12000 }).catch(async error => {
      throw new Error(`${error.message}\nRendered recovery page: ${(await page.locator('body').innerText()).slice(0,2500)}`);
    });
    assert.equal(new URL(page.url()).pathname, '/post-job');
    assert.equal(await page.locator('.pwa-connection').count(), 0, 'one primary recovery action');
    assert.equal(await title.count(), 0);
    assert.equal(await page.locator('#email').count(), 0);
    // Both tabs remain unverified during the shared outage; recovery in one
    // must not make the other trust a browser-stored profile.
    const other = await context.newPage();
    await other.goto(fixture.origin + '/post-job?flow=detailed');
    await other.getByRole('heading', { name: 'We couldn’t check your session' }).waitFor();
    const firstTabMeRequestsBeforeRecovery = fixture.state.requests.filter(({ path }) => path === '/api/auth/me').length;
    delete fixture.state.failures['/api/auth/me'];
    await other.getByRole('button', { name: 'Try again', exact: true }).click();
    await other.getByRole('textbox', { name: /Job Title/i }).waitFor();
    // The recovered tab broadcasts an account-established transition. The
    // original tab may therefore re-verify and remount its private form, but
    // it must do so through a fresh /auth/me request rather than trusting a
    // browser-stored profile or draft as authentication proof.
    const recoveryDeadline = Date.now() + 5000;
    while (Date.now() < recoveryDeadline && fixture.state.requests.filter(({ path }) => path === '/api/auth/me').length <= firstTabMeRequestsBeforeRecovery) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.ok(fixture.state.requests.filter(({ path }) => path === '/api/auth/me').length > firstTabMeRequestsBeforeRecovery);
    await other.close();
    const pageRetry = page.getByRole('button', { name: 'Try again', exact: true });
    if (await pageRetry.count()) await pageRetry.click();
    await title.waitFor();
    await page.waitForFunction(() => document.querySelectorAll('.pjw-preview-grid img').length === 1).catch(async error => {
      throw new Error(`${error.message}\nTitle: ${JSON.stringify(await title.inputValue().catch(() => null))}\nDraft storage: ${JSON.stringify(await readJobDraftSummary(page).catch(() => null))}\nRendered page: ${(await page.locator('body').innerText()).slice(0,2500)}`);
    });
    assert.equal(await title.inputValue(), 'Private draft saved before an outage');
    // A later failure must retain the mounted form and its current edits.
    await title.fill('Private unsent edit during a refresh outage');
    await page.bringToFront();
    fixture.state.readOutage = true;
    // Closing the sibling tab can trigger a successful focus refresh just
    // before this outage. A single pageshow can fall inside its cooldown.
    await page.waitForFunction(() => {
      if (document.querySelector('.pwa-connection-offline')) return true;
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      return false;
    }, null, { polling: 250, timeout: 12000 });
    assert.equal(await title.inputValue(), 'Private unsent edit during a refresh outage');
    fixture.state.readOutage = false;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await page.locator('.pwa-connection').waitFor({ state: 'detached' });
    assert.equal(await title.inputValue(), 'Private unsent edit during a refresh outage');
    assert.equal(fixture.state.writes.some(path => /(?:checkout|payments|bids|orders)$/.test(path)), false);
    await page.waitForTimeout(5100); // Existing resume coordinator cooldown.
    fixture.state.user = null;
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await page.waitForURL('**/login');
    assert.equal(await title.count(), 0);
    fixture.state.user = { id:'another-account',role:'customer',default_mode:'customer',email_verified:true,didit_status:'verified',preferred_language:'en' };
    fixture.state.draft = null;
    await page.goto(fixture.origin + '/post-job?flow=detailed');
    await title.waitFor();
    assert.equal(await title.inputValue(), '');
    assert.equal(await page.locator('.pjw-preview-grid img').count(), 0);

    // Logout in a sibling tab must clear this tab's private form through the
    // shared session transition, rather than waiting for cookie expiry.
    const logoutTab = await context.newPage();
    await logoutTab.goto(fixture.origin + '/post-job?flow=detailed');
    await logoutTab.getByRole('textbox', { name: /Job Title/i }).waitFor();
    // Sign out lives in the account drawer now, not in the hamburger menu
    // (which opens primary navigation only). Open it from the avatar.
    // On mobile the sheet corner Sign out opens a confirm step first
    // (item 27), so confirm inside that group to actually log out.
    await logoutTab.getByRole('button', { name: 'Account', exact: true }).click();
    await logoutTab.getByRole('button', { name: /Sign out/i, exact: true }).click();
    await logoutTab.getByRole('group', { name: 'Sign out of OxSteed?' })
      .getByRole('button', { name: /Sign out/i, exact: true }).click();
    await page.waitForURL('**/login');
    assert.equal(await title.count(), 0);
    await logoutTab.close();
  } finally { await context.close();await browser.close();await fixture.close(); }
});
