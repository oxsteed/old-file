// Built App + real Footer handoff; every credential, agreement and team
// code below belongs to an in-memory synthetic fixture. No live access.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { startPwaFixture } = require('./pwa-fixture-server.cjs');
const en = require('../src/locales/en.json');

test('built guest team code survives real login and opens the unchanged destination footer exactly once', {timeout:80000}, async()=>{
  const fixture=await startPwaFixture();
  const user={...fixture.state.user,id:'synthetic-auth-handoff',first_name:'Synthetic',last_name:'Fixture',role:'customer',default_mode:'customer',email_verified:true,onboarding_completed:true};
  fixture.state.user=null;
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const loginAttempts=[];
  try{
    const context=await browser.newContext({viewport:{width:1280,height:900},serviceWorkers:'block'});
    await context.addInitScript(()=>{
      localStorage.setItem('oxs:language','en');
      localStorage.setItem('theme','light');
      localStorage.setItem('oxsteed_cookie_consent',JSON.stringify({version:'2026-10-13',essential:true,analytics:false,marketing:false,functional:false}));
    });
    await context.route('**/*',route=>new URL(route.request().url()).origin===fixture.origin?route.continue():route.abort());
    await context.route('**/api/auth/login',async route=>{
      const body=route.request().postDataJSON();
      assert.equal(body.email,'synthetic-handoff@example.invalid');
      assert.equal(body.termsAgreed,true);
      assert.equal(body.agreementName,'Synthetic Fixture');
      loginAttempts.push(true);
      fixture.state.user=user;
      return route.fulfill({status:200,json:{user}});
    });
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(30000);
    await page.goto(fixture.origin+'/');
    // RouteLoadingFallback also renders a PageShell/Footer while the lazy
    // Home chunk resolves. Its click state is discarded with that temporary
    // shell. Exercise the actual mounted Home route, not that fallback.
    await page.locator('main .hp-root').waitFor();
    const joinButton=page.locator('.site-footer').getByRole('button',{name:en.footer.joinTeamWithCode,exact:true});
    await joinButton.waitFor();
    await page.evaluate(async()=>{await document.fonts.ready;});
    await joinButton.click();
    const invite=page.getByRole('dialog',{name:en.footer.vortexTitle,exact:true});
    try {
      await invite.waitFor();
    } catch (error) {
      // Preserve the failed assertion; include concrete window/overlay state
      // so a real route or lazy-chunk failure isn't treated as a generic delay.
      console.error('Synthetic handoff dialog unavailable', {
        pathname: new URL(page.url()).pathname,
        titles: await page.getByRole('dialog').allTextContents().catch(()=>[]),
        overlays: await page.locator('.account-team-overlay').count().catch(()=>0),
        errors,
      });
      throw error;
    }
    await invite.getByRole('textbox',{name:en.footer.vortexTabCode,exact:true}).fill('FIXTURE8');
    await invite.getByRole('button',{name:en.footer.vortexContinueToLogin,exact:true}).click();
    await page.waitForURL('**/login?next=*');
    await page.locator('#email').fill('synthetic-handoff@example.invalid');
    await page.locator('#password').fill('Synthetic-only-password123!');
    await page.locator('#terms-agree').check();
    await page.locator('#signature-name').fill('Synthetic Fixture');
    await page.getByRole('button',{name:en.login.signIn,exact:true}).click();
    await page.waitForURL(url=>url.pathname==='/');
    await page.locator('main .hp-root').waitFor();
    await invite.waitFor();
    assert.equal(await invite.getByRole('textbox',{name:en.footer.vortexTabCode,exact:true}).inputValue(),'FIXTURE8');
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('oxs:openJoinTeam')),null);
    assert.equal(await page.evaluate(()=>sessionStorage.getItem('oxs:vortexCodeResume:v1')),null);
    assert.equal(await page.locator('.site-footer').count(),1);
    await page.keyboard.press('Escape');
    await invite.waitFor({state:'detached'});
    await page.reload();
    await page.locator('.site-footer').waitFor();
    assert.equal(await invite.count(),0,'closed consumed handoff never reopens automatically');
    assert.equal(loginAttempts.length,1);
    assert.ok(!fixture.state.writes.some(p=>/vortex|redeem|invite/.test(p)),'no real or simulated redemption was requested');
    assert.deepEqual(errors,[]);
    await context.close();
  }finally{await browser.close();await fixture.close();}
});
