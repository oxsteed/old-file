// Local repeatable equivalent-profile comparison, never claims field metrics.
const {chromium}=require('playwright-core');
const {startPwaFixture}=require('./pwa-fixture-server.cjs');
const path=require('node:path');
const selectors={'/':'.hp-hero-title','/login':'#email','/join':'#firstName'};
(async()=>{
 const browser=await chromium.launch(process.env.HOME_TEST_CHROME?{executablePath:process.env.HOME_TEST_CHROME,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
 try{
  for(const directory of process.argv.slice(2)){
   const fixture=await startPwaFixture({distDirectory:path.resolve(directory),compressAssets:true});fixture.state.user=null;
   fixture.state.readResponses['/api/launch-visibility']={launches:{discoverEverything:true}};
   try{
    for(const [route,selector] of Object.entries(selectors)){
     if(process.env.PUBLIC_STARTUP_ROUTE && process.env.PUBLIC_STARTUP_ROUTE!==route)continue;
     const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',isMobile:true,hasTouch:true});
     await context.route('**/*',r=>new URL(r.request().url()).origin===fixture.origin?r.continue():r.abort());
     await context.addInitScript(()=>{window.samples={long:[],lcp:0};new PerformanceObserver(list=>{for(const e of list.getEntries())window.samples.long.push([e.startTime,e.duration])}).observe({type:'longtask',buffered:true});new PerformanceObserver(list=>{for(const e of list.getEntries())window.samples.lcp=e.startTime}).observe({type:'largest-contentful-paint',buffered:true})});
     const page=await context.newPage(), cdp=await context.newCDPSession(page);
     await cdp.send('Network.enable');await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:70,downloadThroughput:1500000,uploadThroughput:500000,connectionType:'cellular4g'});await cdp.send('Emulation.setCPUThrottlingRate',{rate:2});
     await page.goto(fixture.origin+route+'?lang=en',{waitUntil:'domcontentloaded'});
     await page.locator(selector).waitFor({timeout:60000});
     const ready=await page.evaluate(()=>performance.now());
     await page.waitForTimeout(1200);
     const sample=await page.evaluate(ready=>{const until=ready+1200;const entries=performance.getEntriesByType('resource').filter(e=>new URL(e.name).pathname.startsWith('/assets/')&&e.startTime<=until);return{readyMs:Math.round(ready),lcpMs:Math.round(window.samples.lcp),longTaskBlockingMs:Math.round(window.samples.long.filter(([start])=>start<=until).reduce((n,[,duration])=>n+Math.max(0,duration-50),0)),assetBytes:entries.reduce((n,e)=>n+e.encodedBodySize,0),assets:entries.length,preReadyBlockingMs:Math.round(window.samples.long.filter(([start])=>start<ready).reduce((n,[,duration])=>n+Math.max(0,duration-50),0)),preReadyBytes:entries.filter(e=>e.responseEnd<=ready).reduce((n,e)=>n+e.encodedBodySize,0),recorderRequested:entries.some(e=>/maskedReplay/.test(e.name))}},ready);
     console.log(JSON.stringify({directory,route,...sample}));await context.close();
    }
   }finally{await fixture.close()}
  }
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
