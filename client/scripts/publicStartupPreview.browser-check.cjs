// Real production entry + server decorator on a disposable synthetic API.
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium}=require('playwright-core');
const {startPwaFixture}=require('./pwa-fixture-server.cjs');
const variants=[
 {route:'/',chunk:'HomePage',selector:'.hp-hero-title'},
 {route:'/login',chunk:'Login',selector:'.account-login-heading h1'},
 {route:'/join',chunk:'JoinPage',selector:'.signup-card-header h1'},
];
const screenshotDir=process.env.STARTUP_SCREENSHOTS;
async function shot(page,name){
 if(screenshotDir){fs.mkdirSync(screenshotDir,{recursive:true});await page.screenshot({path:path.join(screenshotDir,name+'.png')});}
}
test('cold public documents retain a noninteractive real-page snapshot until actual route commit', {timeout:180000},async()=>{
 const fixture=await startPwaFixture({compressAssets:true,publicStartupPreview:true});fixture.state.user=null;
 const browser=await chromium.launch(process.env.HOME_TEST_CHROME?{executablePath:process.env.HOME_TEST_CHROME,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
 try{
  for(const language of ['en','ar'])for(const {route,chunk,selector} of variants){
   const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:language,serviceWorkers:'block'});
   let release,requested;const held=new Promise(r=>release=r),started=new Promise(r=>requested=r);
   await context.route('**/*',r=>new URL(r.request().url()).origin===fixture.origin?r.continue():r.abort());
   await context.route(new RegExp('/assets/'+chunk+'-[\\w-]+\\.js$'),async r=>{requested();await held;await r.continue()});
   const page=await context.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   const cdp=await context.newCDPSession(page);await cdp.send('Network.enable');await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:70,downloadThroughput:1500000,uploadThroughput:500000,connectionType:'cellular4g'});await cdp.send('Emulation.setCPUThrottlingRate',{rate:2});
   try{
    await page.goto(fixture.origin+route+'?lang='+language,{waitUntil:'commit'});
    const preview=page.locator('#ox-public-preview');
    await preview.waitFor({timeout:30000});
    const initial=preview.locator(selector);await initial.waitFor();
    await started;
    assert.equal(await preview.getAttribute('aria-hidden'),'true');
    assert.equal(await page.locator('#ox-preview-css').count(),1);
    assert.equal(await page.locator('html').getAttribute('data-ox-preview-language'),language);
    assert.equal(await preview.evaluate(el=>el.inert),true);
    assert.equal(await preview.locator('form,a[href],input:not([disabled]),button:not([disabled]),[id]').count(),0);
    assert.equal(await page.locator('#oxsteed-splash:visible').count(),0);
    assert.equal(await page.locator('#root').evaluate(el=>getComputedStyle(el).visibility),'hidden');
    // The real consent policy may resolve while the route module is held.
    // It must be actionable without exposing the pending login/signup form.
    if(language==='en'&&route==='/login'){
      const customize=page.getByRole('button',{name:'Customize'});
      await customize.waitFor({timeout:30000});
      assert.equal(await page.locator('.cookie-consent-banner:visible').count(),1);
      await customize.click();
      const dialog=page.getByRole('dialog');await dialog.waitFor();
      await page.keyboard.press('Tab');
      assert.equal(await dialog.evaluate(el=>el.contains(document.activeElement)),true);
      await page.keyboard.press('Escape');
      await customize.waitFor();
      const reject=page.getByRole('button',{name:'Reject All'});await reject.click();
      assert.equal(await preview.isVisible(),true);
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('oxsteed_cookie_consent')).analytics),false);
    }
    const before=await initial.boundingBox(),text=(await initial.innerText()).replace(/\s+/g,' ').trim();
    assert.ok(text.length>3);await shot(page,chunk+'-'+language+'-preview');
    release();
    const live=page.locator('#root '+selector);await live.waitFor({timeout:30000});
    assert.equal(await preview.count(),0);
    assert.equal(await page.locator('#ox-preview-css').count(),0);
    assert.equal((await live.innerText()).replace(/\s+/g,' ').trim(),text);
    const after=await live.boundingBox();
    assert.ok(Math.abs(before.x-after.x)<12&&Math.abs(before.y-after.y)<20,`${route} ${language}: heading shifted from ${JSON.stringify(before)} to ${JSON.stringify(after)}`);
    assert.equal(await page.locator('#root').evaluate(el=>getComputedStyle(el).visibility),'visible');
    assert.equal(await page.getByRole('heading',{level:1}).count(),1);
    if(route==='/login')await page.locator('#email').fill('fixture@example.invalid');
    if(route==='/join')await page.locator('#firstName').fill('Fixture');
    assert.deepEqual(errors,[]);await shot(page,chunk+'-'+language+'-interactive');
   }finally{release();await context.close()}
  }
  // Ambiguous httpOnly session credentials must not receive a guest snapshot.
  for(const cookie of ['oxsteed_access','oxsteed_rt']){
   const context=await browser.newContext({serviceWorkers:'block'});
   await context.addCookies([{name:cookie,value:'synthetic-expired',url:fixture.origin,httpOnly:true}]);
   try{
    const page=await context.newPage();await page.goto(fixture.origin+'/',{waitUntil:'domcontentloaded'});
    assert.equal(await page.locator('#ox-public-preview').count(),0);
   }finally{await context.close()}
  }
  const context=await browser.newContext({serviceWorkers:'block'});
  await context.addInitScript(()=>localStorage.setItem('oxs:session-hint','fixture-account'));
  try{const page=await context.newPage();await page.goto(fixture.origin+'/',{waitUntil:'domcontentloaded'});assert.equal(await page.locator('#ox-public-preview:visible').count(),0);}
  finally{await context.close()}
  const audience=await browser.newContext({serviceWorkers:'block'});
  await audience.addInitScript(()=>sessionStorage.setItem('oxs:preview_as','guest'));
  try{const page=await audience.newPage();await page.goto(fixture.origin+'/',{waitUntil:'domcontentloaded'});assert.equal(await page.locator('#ox-public-preview:visible').count(),0);}
  finally{await audience.close()}
 }finally{await browser.close();await fixture.close()}
});

test('desktop dark preview, no-JS and failure paths preserve normal route behavior', {timeout:180000},async()=>{
 const fixture=await startPwaFixture({publicStartupPreview:true});fixture.state.user=null;
 const browser=await chromium.launch(process.env.HOME_TEST_CHROME?{executablePath:process.env.HOME_TEST_CHROME,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
 try{
  for(const {route,chunk,selector} of variants){
   const ctx=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
   await ctx.addInitScript(()=>localStorage.setItem('theme','dark'));
   let release;const held=new Promise(r=>release=r);
   await ctx.route('**/*',r=>new URL(r.request().url()).origin===fixture.origin?r.continue():r.abort());
   await ctx.route(new RegExp('/assets/'+chunk+'-[\\w-]+\\.js$'),async r=>{await held;await r.continue()});
   try{
    const page=await ctx.newPage();await page.goto(fixture.origin+route+'?lang=en',{waitUntil:'commit'});
    const preview=page.locator('#ox-public-preview');await preview.waitFor();
    assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
    assert.equal(await preview.locator('.ox-preview-theme-dark:visible').count(),1);
    assert.equal(await preview.locator('.ox-preview-theme-light:visible').count(),0);
    const before=await preview.locator(selector).boundingBox();await shot(page,chunk+'-desktop-dark-preview');
    release();const live=page.locator('#root '+selector);await live.waitFor();
    const after=await live.boundingBox();assert.ok(Math.abs(before.x-after.x)<12&&Math.abs(before.y-after.y)<20);
    assert.equal(await preview.count(),0);await shot(page,chunk+'-desktop-dark-interactive');
   }finally{release();await ctx.close()}
  }
  // A server-recognized credential is excluded already. Also test a
  // synthetic unhinted account recovery: never retain guest snapshot over
  // the real account gate, and the full catalog must restore.
  fixture.state.user={id:'fixture-recovered',role:'customer',name:'Fixture',preferred_language:'en',email_verified:true,didit_status:'verified',onboarding_completed:true};
  const recovered=await browser.newContext({serviceWorkers:'block'});
  try{
   const page=await recovered.newPage(),assets=[];
   page.on('request',r=>assets.push(new URL(r.url()).pathname));
   await page.goto(fixture.origin+'/',{waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>!document.getElementById('ox-public-preview'));
   await page.locator('#root .hp-hero-title').waitFor();
   assert.ok(assets.some(name=>/\/en-0-[\w-]+\.js$/.test(name)));
  }finally{await recovered.close()}
  fixture.state.user=null;
  // Stale compact locale fallback remains honest and interactive.
  const stale=await browser.newContext({serviceWorkers:'block'});
  await stale.route('**/assets/auth-en-*.js',r=>r.abort());
  try{
   const page=await stale.newPage();await page.goto(fixture.origin+'/login');
   await page.locator('#root #email').waitFor();
   assert.equal(await page.locator('#ox-public-preview').count(),0);
   await page.locator('#email').fill('synthetic@example.invalid');
  }finally{await stale.close()}
  // With script disabled, preview never hides the ordinary SEO document.
  const noJs=await browser.newContext({javaScriptEnabled:false,serviceWorkers:'block'});
  try{
   const page=await noJs.newPage();await page.goto(fixture.origin+'/');
   assert.equal(await page.locator('#ox-public-preview:visible').count(),0);
   assert.equal(await page.locator('#root').evaluate(el=>getComputedStyle(el).visibility),'visible');
  }finally{await noJs.close()}
 }finally{await browser.close();await fixture.close()}
});


test('strict document CSP executes four trusted startup scripts but blocks untrusted inline script', {timeout:60000},async()=>{
 const raw=fs.readFileSync(path.join(__dirname,'../dist/index.html'),'utf8');
 const untrusted=raw.replace('</body>','<script>window.__untrustedStartupExecuted=true</script></body>');
 const fixture=await startPwaFixture({initialDocuments:{'/':untrusted},enforceCsp:true});fixture.state.user=null;
 const browser=await chromium.launch(process.env.HOME_TEST_CHROME?{executablePath:process.env.HOME_TEST_CHROME,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
 try{
  const ctx=await browser.newContext({serviceWorkers:'block'});
  await ctx.addInitScript(()=>{localStorage.setItem('theme','dark');window.startupCspViolations=[];document.addEventListener('securitypolicyviolation',e=>window.startupCspViolations.push({blocked:e.blockedURI,directive:e.effectiveDirective}));});
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===fixture.origin?r.continue():r.abort());
  const page=await ctx.newPage();await page.goto(fixture.origin+'/?lang=en',{waitUntil:'domcontentloaded'});
  await page.locator('.hp-hero-title').waitFor();
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
  assert.equal(await page.locator('html').getAttribute('data-ox-preview-language'),'en');
  assert.equal(await page.locator('#oxsteed-manifest').getAttribute('href'),'/manifest.json');
  assert.equal(await page.evaluate(()=>window.__untrustedStartupExecuted),undefined);
  assert.ok(await page.evaluate(()=>window.startupCspViolations.some(v=>v.blocked==='inline'&&v.directive==='script-src-elem')));
  await ctx.close();
 }finally{await browser.close();await fixture.close()}
});


test('PU51/PU52 unavailable and delayed app entries preserve localized status and a real keyboard retry',{timeout:180000},async()=>{
 const fixture=await startPwaFixture({publicStartupPreview:true,enforceCsp:true});fixture.state.user=null;
 const browser=await chromium.launch(process.env.HOME_TEST_CHROME?{executablePath:process.env.HOME_TEST_CHROME,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
 try{
  const cases=[['/', 'fr',320,'abort'],['/login','ar',390,'abort'],['/join','en',1280,'abort'],['/','es',390,'delay'],['/login','ht',390,'delay'],['/join','ar',390,'delay']];
  // Stress three simultaneous cold documents without changing actual timeout.
  for (let offset=0;offset<cases.length;offset+=3) await Promise.all(cases.slice(offset,offset+3).map(async([route,language,width,mode])=>{
   const context=await browser.newContext({viewport:{width,height:844},locale:language,serviceWorkers:'block'});
   let blocked=true, release;const held=new Promise(r=>release=r);
   await context.route('**/*',r=>new URL(r.request().url()).origin===fixture.origin?r.continue():r.abort());
   await context.route(/\/assets\/main-[\w-]+\.js$/,async r=>{
    if(!blocked)return r.continue();
    if(mode==='abort')return r.abort();
    await held;return r.continue();
   });
   try{
    const page=await context.newPage();
    await page.goto(fixture.origin+route+'?lang='+language,{waitUntil:'commit'});
    const status=page.locator('#ox-preview-status');await status.waitFor();
    assert.equal(await status.getAttribute('lang'),language);
    assert.equal(await status.getAttribute('dir'),language==='ar'?'rtl':'ltr');
    assert.ok((await status.textContent()).trim());
    const recovery=page.locator('#ox-preview-recovery');await recovery.waitFor({timeout:25000});
    assert.equal(await recovery.getAttribute('lang'),language);
    assert.equal(await recovery.getAttribute('dir'),language==='ar'?'rtl':'ltr');
    assert.equal(await page.locator('#oxsteed-splash:visible').count(),0);
    assert.equal(await page.locator('#ox-public-preview:visible').count(),0);
    assert.equal(await page.locator('#root').evaluate(el=>getComputedStyle(el).visibility),'hidden');
    const retry=recovery.getByRole('button');assert.equal(await retry.isEnabled(),true);
    assert.ok((await retry.innerText()).trim());
    blocked=false;
    if(mode==='abort'){
      await page.keyboard.press('Tab');
      assert.ok(await retry.evaluate(el=>document.activeElement===el));
      await page.keyboard.press('Enter');
    } else release();
    const live=page.locator('#root '+variants.find(v=>v.route===route).selector);await live.waitFor({timeout:30000});
    assert.equal(await recovery.count(),0);
    assert.equal(await page.locator('#ox-public-preview').count(),0);
    assert.equal(await page.getByRole('heading',{level:1}).count(),1);
    if(route==='/login')await page.locator('#email').fill('fixture@example.invalid');
    if(route==='/join')await page.locator('#firstName').fill('Fixture');
   } finally {release();await context.close()}
  }));
 }finally{await browser.close();await fixture.close()}
});
