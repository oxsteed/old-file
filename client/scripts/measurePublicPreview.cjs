// Pass pairs of <dist directory> <actual server HTML capture directory>
// (home.html/login.html/join.html), captured from production prerender
// middleware against a disposable fixture. No live service is used.
const {chromium}=require('playwright-core'),fs=require('node:fs'),path=require('node:path');
const {startPwaFixture}=require('./pwa-fixture-server.cjs');
const routes=[['/','home','.hp-hero-title'],['/login','login','#email'],['/join','join','#firstName']];
(async()=>{
 const browser=await chromium.launch(process.env.HOME_TEST_CHROME?{executablePath:process.env.HOME_TEST_CHROME,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
 try{
  const args=process.argv.slice(2);
  for(let i=0;i<args.length;i+=2){
   const distDirectory=path.resolve(args[i]),capture=path.resolve(args[i+1]);
   const initialDocuments=Object.fromEntries(routes.map(([route,name])=>[route,fs.readFileSync(path.join(capture,name+'.html'),'utf8')]));
   const fixture=await startPwaFixture({distDirectory,initialDocuments,compressAssets:true,enforceCsp:true});fixture.state.user=null;
   try{
    for(const [route,name,selector] of routes){
     if(process.env.PUBLIC_STARTUP_ROUTE && route!==process.env.PUBLIC_STARTUP_ROUTE)continue;
     const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,locale:'en-US',serviceWorkers:'block'});
     await ctx.route('**/*',r=>new URL(r.request().url()).origin===fixture.origin?r.continue():r.abort());
     await ctx.addInitScript(selector=>{
      window.samples={states:[],lcp:0,cls:0,blocking:0,ready:0,firstPaint:0};
      const observe=(type,fn)=>new PerformanceObserver(list=>list.getEntries().forEach(fn)).observe({type,buffered:true});
      observe('paint',e=>{if(e.name==='first-paint')window.samples.firstPaint=e.startTime});
      observe('largest-contentful-paint',e=>{window.samples.lcp=e.startTime;window.samples.lcpElement={tag:e.element?.tagName,classes:e.element?.className?.toString().slice(0,120),text:e.element?.textContent?.trim().slice(0,100),size:e.size}});
      observe('layout-shift',e=>{if(!e.hadRecentInput)window.samples.cls+=e.value});
      observe('longtask',e=>window.samples.blocking+=Math.max(0,e.duration-50));
      const visible=e=>e&&e.getBoundingClientRect().width>0&&getComputedStyle(e).visibility==='visible'&&getComputedStyle(e).display!=='none';
      function sample(now){
        const state=visible(document.querySelector('#ox-public-preview'))?'preview':visible(document.querySelector('#root '+selector))?'interactive':visible(document.querySelector('#root .ox-loading-state'))?'loading-logo':visible(document.querySelector('#oxsteed-splash'))?'splash':visible(document.querySelector('#ssr-shell'))?'seo':'blank';
        const list=window.samples.states;
        if(list.at(-1)?.state!==state)list.push({state,at:Math.round(now)});
        if(state==='interactive'&&!window.samples.ready)window.samples.ready=now;
        if(!window.samples.ready)requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
     },selector);
     const page=await ctx.newPage(),cdp=await ctx.newCDPSession(page);
     await cdp.send('Network.enable');await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:70,downloadThroughput:1500000,uploadThroughput:500000,connectionType:'cellular4g'});await cdp.send('Emulation.setCPUThrottlingRate',{rate:2});
     await page.goto(fixture.origin+route+'?lang=en',{waitUntil:'domcontentloaded'});
     await page.locator('#root '+selector).waitFor({timeout:60000});
     await page.waitForFunction(()=>window.samples.ready>0);
     await page.waitForTimeout(1200);
     console.log(JSON.stringify({distDirectory,route,...await page.evaluate(()=>({...window.samples,assetBytes:performance.getEntriesByType('resource').filter(e=>new URL(e.name).pathname.startsWith('/assets/')).reduce((n,e)=>n+e.encodedBodySize,0)}))}));
     await ctx.close();
    }
   }finally{await fixture.close()}
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
