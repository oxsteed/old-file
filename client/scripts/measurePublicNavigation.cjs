// Compare real link clicks on the actual production builds and synthetic API.
const {chromium}=require('playwright-core'),path=require('node:path');
const {startPwaFixture}=require('./pwa-fixture-server.cjs');
(async()=>{
 const browser=await chromium.launch(process.env.HOME_TEST_CHROME?{executablePath:process.env.HOME_TEST_CHROME,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
 try {
  for(const dir of process.argv.slice(2)){
   const distDirectory=path.resolve(dir),fixture=await startPwaFixture({distDirectory,compressAssets:true,enforceCsp:true});fixture.state.user=null;
   try{
    for(const think of [0,1200]){
     const context=await browser.newContext({viewport:{width:1366,height:768},serviceWorkers:'block'});
     await context.route('**/*',r=>new URL(r.request().url()).origin===fixture.origin?r.continue():r.abort());
     await context.addInitScript(()=>Object.defineProperty(navigator,'connection',{value:{effectiveType:'4g',saveData:false,downlink:10,rtt:50}}));
     const page=await context.newPage(),cdp=await context.newCDPSession(page),assets=[];
     page.on('request',r=>assets.push(new URL(r.url()).pathname.split('/').pop()));
     await cdp.send('Network.enable');await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:70,downloadThroughput:1500000,uploadThroughput:500000,connectionType:'cellular4g'});await cdp.send('Emulation.setCPUThrottlingRate',{rate:2});
     await page.goto(fixture.origin+'/?lang=en',{waitUntil:'domcontentloaded'});await page.locator('.hp-hero-title').waitFor();
     const transitions=[];
     for(const [link,destination] of [['nav a[href="/login"]','#account-login-title'],['.auth-navbar a[href="/join"]','#signup-title']]){
      await page.waitForTimeout(think);
      await page.evaluate(()=>{window.transition={start:performance.now(),loading:false}; const sample=()=>{if(document.querySelector('#root .ox-loading-state')?.getBoundingClientRect().height)window.transition.loading=true; if(!window.transition.finished)requestAnimationFrame(sample)};requestAnimationFrame(sample)});
      await page.locator(link).first().click();await page.locator(destination).waitFor();
      transitions.push(await page.evaluate(()=>{window.transition.finished=true;return {ms:Math.round(performance.now()-window.transition.start),loading:window.transition.loading}}));
     }
     console.log(JSON.stringify({distDirectory,think,transitions,fullLocale:assets.some(name=>/^en-0-/.test(name)),authLocale:assets.some(name=>/^auth-en-/.test(name))}));
     await context.close();
    }
   }finally{await fixture.close()}
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
