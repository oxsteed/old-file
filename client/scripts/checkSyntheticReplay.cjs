// Run only with a locally built synthetic Sentry DSN:
// VITE_SENTRY_DSN=https://public@example.invalid/1 npm run build ...
// No event can reach a real telemetry service.
const assert=require('node:assert/strict'), {chromium}=require('playwright-core'), path=require('node:path');
const {startPwaFixture}=require('./pwa-fixture-server.cjs');
const manifest=require(path.join(path.resolve(process.argv[2]),'.vite/manifest.json'));
const staticGraph=new Set();
function visit(key){if(staticGraph.has(key))return;staticGraph.add(key);for(const child of manifest[key].imports||[])visit(child)}
visit('index.html');
assert.ok(manifest['src/utils/maskedReplay.js']?.isDynamicEntry);
assert.ok(!staticGraph.has('src/utils/maskedReplay.js'),'Replay is not in the static startup graph');
(async()=>{
  const fixture=await startPwaFixture({distDirectory:path.resolve(process.argv[2]),compressAssets:true});
  fixture.state.user=null;
  const browser=await chromium.launch(process.env.HOME_TEST_CHROME?{executablePath:process.env.HOME_TEST_CHROME,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
  const context=await browser.newContext({serviceWorkers:'block'});
  let release,started,early;
  const held=new Promise(r=>release=r),requested=new Promise(r=>started=r),captured=new Promise(r=>early=r);
  const envelopes=[];
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==fixture.origin){
      if(url.hostname!=='example.invalid')return route.abort();
      const body=route.request().postData()||'';
      envelopes.push(body);
      if(body.includes('synthetic-before-replay'))early();
      return route.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST,OPTIONS'},body:'{}'});
    }
    if(/\/assets\/maskedReplay-[\w-]+\.js$/.test(url.pathname)){started(); await held;}
    return route.continue();
  });
  const timeout=(p,label)=>Promise.race([p,new Promise((_,reject)=>{const t=setTimeout(()=>reject(Error(label)),30000);t.unref()})]);
  try {
    const page=await context.newPage();
    await page.goto(fixture.origin+'/login?lang=en',{waitUntil:'domcontentloaded'});
    await page.locator('#email').waitFor();
    await timeout(requested,'Recorder never requested after auth form paint');
    await page.evaluate(()=>setTimeout(()=>{throw Error('synthetic-before-replay')},0));
    await timeout(captured,'Immediate error reporting did not capture synthetic early error');
    assert.ok(!envelopes.some(body=>body.includes('replay_event')));
    // Real SPA route transition; the import is still held when the privacy
    // document latch sees the clinic path. The late module may load, but it
    // may not attach or emit any recording/error from the private document.
    await page.evaluate(()=>{history.pushState({},'', '/clinic');window.dispatchEvent(new PopStateEvent('popstate'))});
    release();
    await page.waitForTimeout(1500);
    await page.evaluate(()=>setTimeout(()=>{throw Error('synthetic-after-clinic')},0));
    await page.waitForTimeout(1500);
    assert.ok(!envelopes.some(body=>body.includes('synthetic-after-clinic') || body.includes('replay_event')));
    console.log('Synthetic early-error capture and held Replay/clinic transition verified; no external telemetry transmitted.');
  }finally{release();await context.close();await browser.close();await fixture.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
