// Actual production entry with synthetic API/OTP. No live accounts or provider.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { startPwaFixture } = require('./pwa-fixture-server.cjs');
const catalogs = code => require(`../src/locales/${code}.json`);
const authLocale = /^auth-[a-z]+-[\w-]+\.js$/;
const fullLocale = /^(?:en|fr|ar|ht|zh)-\d+-[\w-]+\.js$/;
const authUser = { id: 'synthetic', role: 'customer', email_verified: true, name: 'Fixture Guest', preferred_language: 'en', didit_status: 'verified', onboarding_completed: true };

async function open(browser, fixture, route, language = 'en', setup = async () => {}) {
  fixture.state.user = null;
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await context.route('**/*', request => new URL(request.request().url()).origin === fixture.origin ? request.continue() : request.abort());
  await setup(context);
  const page = await context.newPage();
  const assets = [], errors = [];
  page.on('request', request => assets.push(new URL(request.url()).pathname.split('/').pop()));
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(fixture.origin + route + (route.includes('?') ? '&' : '?') + 'lang=' + language, {waitUntil:'domcontentloaded'});
  return {context, page, assets, errors};
}
function compact(assets) {
  assert.ok(assets.some(name => authLocale.test(name)), 'auth catalog requested');
  assert.ok(!assets.some(name => fullLocale.test(name) || /^credit-[\w-]+\.js$/.test(name)), 'no full locale or Credit on guest startup');
}
test('guest login and join render actual localized interactive forms before full locale hydration', { timeout: 180000 }, async () => {
  const fixture = await startPwaFixture({ compressAssets: true });
  const browser = await chromium.launch(process.env.HOME_TEST_CHROME
    ? { executablePath: process.env.HOME_TEST_CHROME, headless: true, args: ['--no-sandbox','--disable-dev-shm-usage'] }
    : { channel: 'chrome', headless: true });
  try {
    for (const language of ['en','fr','ht','ar','zh']) {
      const { context, page, assets, errors } = await open(browser, fixture, '/login', language);
      try {
        const catalog = catalogs(language);
        await page.locator('#email').fill('fixture@example.invalid');
        await page.locator('#password').fill('SyntheticPassword1!');
        assert.equal(await page.locator('#account-login-title').innerText(), catalog.login.title);
        assert.equal(await page.locator('.account-login-card form button[type=submit]').isEnabled(), false, 'consent and signature still required');
        await page.locator('#terms-agree').check();
        await page.locator('#signature-name').fill('Fixture Person');
        assert.equal(await page.locator('.account-login-card form button[type=submit]').isEnabled(), true);
        compact(assets);
        assert.equal(assets.filter(name => /^AccountExperience-[\w-]+\.css$/.test(name)).length, 1, 'one direct login critical CSS transfer');
        // Real link to join uses the same catalog and never hydrates unrelated
        // namespaces. Changing the language later still restores all resources.
        await page.locator('.auth-navbar a[href="/join"]').click();
        await page.locator('#firstName').fill('Fixture');
        await page.locator('#signup-title').waitFor();
        assert.equal(await page.locator('#signup-title').innerText(), catalog.signupUpgrade.title);
        assert.equal(await page.locator('#ageConfirmed').isChecked(), false);
        assert.equal(await page.locator('#termsAccepted').isChecked(), false);
        await page.locator('.signup-card form button[type=submit]').first().click();
        await page.locator('.signup-error-summary').waitFor();
        compact(assets);
        if (language === 'ar') assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
        assert.deepEqual(errors, []);
        if (language === 'en') {
          await page.getByRole('button', {name:/Current language: English/i}).click();
          await page.getByRole('option', {name:/Français/i}).click();
          await page.waitForFunction(() => document.documentElement.lang === 'fr');
          assert.equal(await page.locator('#signup-title').innerText(), catalogs('fr').signupUpgrade.title);
          assert.ok(assets.some(name => /^fr-0-/.test(name)));
          assert.ok(assets.some(name => /^en-0-/.test(name)));
        }
      } finally { await context.close(); }

      // Direct signup starts compact too, not just a client-side link.
      const signup = await open(browser, fixture, '/join', language);
      try {
        await signup.page.locator('#firstName').fill('Fixture');
        assert.equal(await signup.page.locator('#signup-title').innerText(), catalogs(language).signupUpgrade.title);
        compact(signup.assets);
        assert.equal(signup.assets.filter(name => /^AccountExperience-[\w-]+\.css$/.test(name)).length, 1, 'one direct signup account CSS transfer');
        assert.equal(signup.assets.filter(name => /^JoinPage-[\w-]+\.css$/.test(name)).length, 1, 'one direct signup route CSS transfer');
        assert.deepEqual(signup.errors, []);
      } finally { await signup.context.close(); }
    }
    // Hold full locale before the auth write: no API login can run until
    // hydration resolves. Then the real session and redirect must complete.
    let resume, started;
    const held = new Promise(resolve => { resume = resolve; });
    const hydrationStarted = new Promise(resolve => { started = resolve; });
    let writes = 0;
    const direct = await open(browser, fixture, '/login?returnTo=%2Fdashboard', 'en', async context => {
      await context.route('**/assets/en-0-*.js', async route => { started(); await held; await route.continue(); });
      await context.route('**/api/auth/login', async route => {
        writes++; fixture.state.user = authUser;
        const body = route.request().postDataJSON();
        assert.equal(body.termsAgreed, true);
        assert.equal(body.agreementName, 'Fixture Person');
        await route.fulfill({json:{user:authUser}});
      });
    });
    try {
      await direct.page.locator('#email').fill('fixture@example.invalid');
      await direct.page.locator('#password').fill('SyntheticPassword1!');
      await direct.page.locator('#terms-agree').check();
      await direct.page.locator('#signature-name').fill('Fixture Person');
      await direct.page.locator('.account-login-card form button[type=submit]').click();
      await hydrationStarted;
      assert.equal(writes, 0);
      resume();
      await direct.page.waitForURL(/\/dashboard(?:\?|$)/);
      assert.equal(writes, 1);
      assert.ok(direct.assets.some(name => /^credit-/.test(name)));
      assert.deepEqual(direct.errors, []);
    } finally { resume(); await direct.context.close(); }

    // The signup resume/OTP path must retain its continuation through the
    // authenticated transition; the gate must not unmount the form.
    let verifyWrites = 0;
    const signup = await open(browser, fixture, '/join?invite=invite-fixture', 'en', async context => {
      await context.route('**/api/auth/register/resume', route => route.fulfill({json:{
        token:'synthetic-registration', draft:{firstName:'Fixture',lastName:'Person'}, expiresAt:new Date(Date.now()+600000).toISOString(),
      }}));
      await context.route('**/api/auth/register/verify-otp', route => {
        verifyWrites++; fixture.state.user = authUser;
        assert.equal(route.request().postDataJSON().otp, '123456');
        return route.fulfill({json:{user:authUser}});
      });
    });
    try {
      await signup.page.locator('#signup-resume-title').click();
      await signup.page.locator('#resumeEmail').fill('fixture@example.invalid');
      await signup.page.locator('#resumeCode').fill('123456');
      await signup.page.locator('.signup-resume form button[type=submit]').click();
      await signup.page.locator('.signup-otp-input').waitFor();
      compact(signup.assets);
      await signup.page.locator('.signup-otp-input').fill('123456');
      await signup.page.locator('[aria-labelledby="signup-invite-title"]').waitFor();
      assert.equal(verifyWrites, 1);
      assert.ok(signup.assets.some(name => /^en-0-/.test(name)));
      assert.deepEqual(signup.errors, []);
    } finally { await signup.context.close(); }

    // First optional widget click hydrates without remounting the auth form.
    const widget = await open(browser, fixture, '/login');
    try {
      await widget.page.locator('#email').fill('fixture@example.invalid');
      await widget.page.keyboard.press('Control+k');
      await widget.page.getByRole('dialog').waitFor();
      assert.ok(widget.assets.some(name => /^en-0-/.test(name)));
      assert.equal(await widget.page.locator('#email').inputValue(), 'fixture@example.invalid');
      assert.deepEqual(widget.errors, []);
    } finally { await widget.context.close(); }

    // Compact fetch failure has the established complete-resource fallback.
    const stale = await open(browser, fixture, '/login', 'en', async context => {
      await context.route('**/assets/auth-en-*.js', route => route.abort());
    });
    try {
      await stale.page.locator('#email').fill('fixture@example.invalid');
      assert.ok(stale.assets.some(name => /^en-0-/.test(name)));
      assert.deepEqual(stale.errors, []);
    } finally { await stale.context.close(); }
  } finally { await browser.close(); await fixture.close(); }
});

test('cross-public navigation loads only the missing compact scope, preserves translations and still hydrates private/other routes', { timeout: 180000 }, async () => {
  const fixture = await startPwaFixture({compressAssets:true});
  fixture.state.readResponses['/api/launch-visibility']={launches:{discoverEverything:true}};
  const browser = await chromium.launch(process.env.HOME_TEST_CHROME
    ? {executablePath:process.env.HOME_TEST_CHROME,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}
    : {channel:'chrome',headless:true});
  try {
    for (const language of ['en','ar','ht']) {
      fixture.state.user=null;
      const context=await browser.newContext({viewport:{width:1366,height:768},serviceWorkers:'block'});
      await context.addInitScript(()=>Object.defineProperty(navigator,'connection',{value:{effectiveType:'4g',saveData:true,downlink:10,rtt:50}}));
      await context.route('**/*',r=>new URL(r.request().url()).origin===fixture.origin?r.continue():r.abort());
      const page=await context.newPage(), assets=[], errors=[];
      page.on('request',r=>assets.push(new URL(r.url()).pathname.split('/').pop()));
      page.on('pageerror',e=>errors.push(e.message));
      try {
        await page.goto(fixture.origin+'/?lang='+language);
        await page.locator('.hp-hero-title').waitFor();
        assert.ok(!assets.some(name=>authLocale.test(name)),'save-data does not warm an unused scope');
        await page.locator('nav a[href="/login"]').first().click();
        await page.locator('#email').fill('fixture@example.invalid');
        assert.equal(await page.locator('#account-login-title').innerText(),catalogs(language).login.title);
        compact(assets);
        await page.locator('.auth-navbar a[href="/join"]').click();
        await page.locator('#firstName').fill('Fixture');
        assert.equal(await page.locator('#signup-title').innerText(),catalogs(language).signupUpgrade.title);
        compact(assets);
        await page.locator('.auth-navbar a[href="/"]').click();
        await page.locator('.hp-hero-title').waitFor();
        assert.equal((await page.locator('.hp-hero-title').innerText()).replace(/\s+/g,' ').trim(),catalogs(language).hero.title.replace(/\s+/g,' ').trim());
        compact(assets);
        await page.locator('.hp-hero a[href="/helpers"]').click();
        await page.locator('.ox-directory-title').waitFor();
        assert.equal(await page.locator('.ox-directory-title').innerText(),catalogs(language).helpersDir.heroTitle);
        assert.ok(assets.some(name=>/^en-0-/.test(name)),'noncovered destination restores full locale');
        assert.deepEqual(errors,[]);
      } finally {await context.close();}
    }
    // The inverse direct-auth entry also gains only the home scope. Arabic
    // RTL and selected fallback resources stay synchronized across both ways.
    const inverse=await open(browser,fixture,'/login','ar');
    try {
      await inverse.page.locator('#email').fill('fixture@example.invalid');
      await inverse.page.locator('.auth-navbar a[href="/"]').click();
      await inverse.page.locator('.hp-hero-title').waitFor();
      assert.equal((await inverse.page.locator('.hp-hero-title').innerText()).replace(/\s+/g,' ').trim(),catalogs('ar').hero.title.replace(/\s+/g,' ').trim());
      assert.equal(await inverse.page.locator('html').getAttribute('dir'),'rtl');
      compact(inverse.assets);
      assert.ok(inverse.assets.some(name=>/^home-ar-/.test(name)));
      assert.deepEqual(inverse.errors,[]);
    } finally {await inverse.context.close();}
    // A stale complementary compact chunk falls back to the full locale
    // rather than exposing raw translation keys on a newly selected route.
    const stale=await browser.newContext({viewport:{width:1366,height:768},serviceWorkers:'block'});
    try {
      await stale.route('**/*',r=>new URL(r.request().url()).origin===fixture.origin?r.continue():r.abort());
      await stale.route('**/assets/auth-en-*.js',r=>r.abort());
      const page=await stale.newPage(),assets=[];
      page.on('request',r=>assets.push(new URL(r.url()).pathname.split('/').pop()));
      await page.goto(fixture.origin+'/?lang=en');
      await page.locator('.hp-hero-title').waitFor();
      await page.locator('nav a[href="/login"]').first().click();
      await page.locator('#email').fill('fixture@example.invalid');
      assert.equal(await page.locator('#account-login-title').innerText(),catalogs('en').login.title);
      assert.ok(assets.some(name=>/^en-0-/.test(name)));
    } finally {await stale.close();}
    const warm=await browser.newContext({viewport:{width:1366,height:768},serviceWorkers:'block'});
    try {
      await warm.addInitScript(()=>Object.defineProperty(navigator,'connection',{value:{effectiveType:'4g',saveData:false,downlink:10,rtt:50}}));
      await warm.route('**/*',r=>new URL(r.request().url()).origin===fixture.origin?r.continue():r.abort());
      const page=await warm.newPage(),assets=[];
      page.on('request',r=>assets.push(new URL(r.url()).pathname.split('/').pop()));
      await page.goto(fixture.origin+'/?lang=en');
      await page.locator('.hp-hero-title').waitFor();
      await page.locator('nav a[href="/login"]').first().focus();
      await page.waitForFunction(()=>[...document.querySelectorAll('link[rel="modulepreload"]')].some(link=>/\/auth-en-/.test(link.href)));
      await page.waitForFunction(()=>[...document.querySelectorAll('link[rel="preload"][as="style"]')].some(link=>/\/AccountExperience-/.test(link.href)));
      await page.locator('nav a[href="/login"]').first().click();
      await page.locator('#email').fill('fixture@example.invalid');
      compact(assets);
    } finally {await warm.close();}
  } finally {await browser.close();await fixture.close();}
});
