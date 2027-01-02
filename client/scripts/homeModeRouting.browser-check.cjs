const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { setTimeout: delay } = require('node:timers/promises');
const { startPwaFixture } = require('./pwa-fixture-server.cjs');
const chromeOptions = process.env.HOME_TEST_CHROME ? { executablePath: process.env.HOME_TEST_CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] } : { channel: 'chrome', headless: true };
const catalogs = { en: require('../src/locales/en.json'), ar: require('../src/locales/ar.json') };

test('the built homepage stays in the customer workspace on desktop and mobile', { timeout: 180000 }, async () => {
  const fixture = await startPwaFixture();
  const baseUser = { ...fixture.state.user };
  const browser = await chromium.launch(chromeOptions);
  const modes = ['guest', 'customer', 'helper', 'business_owner', 'business_manager', 'business_representative', 'business_employee'];
  const membership = { business_manager: 'manager', business_representative: 'representative', business_employee: 'employee' };
  const results = [];
  try {
    for (const mode of modes) for (const width of [390, 1440]) {
      const language = width === 390 && ['customer', 'helper', 'business_owner'].includes(mode) ? 'ar' : 'en';
      const catalog = catalogs[language];
      fixture.state.user = mode === 'guest' ? null : { ...baseUser, role: mode === 'customer' ? 'customer' : 'helper', default_mode: mode };
      fixture.state.readResponses = {
        '/api/me/businesses': { data: { items: [{ id: 4, business_id: 4, business_name: 'Fixture Service Team', business_kind: 'service', business_mode: 'service', status: 'active', setup_status: 'active', role: membership[mode] || 'owner', is_owner: mode === 'business_owner', permissions: ['business.view', 'messages.view_assigned', 'calendar.view_self'], currency: 'USD' }] } },
        '/api/businesses/attention': { items: [], summary: { total: 0 }, businesses: [] },
        '/api/businesses/4/analytics': {},
        '/api/businesses/4/messages': { messages: [], total: 0 },
        '/api/businesses/4/appointments': { appointments: [], total: 0 },
        '/api/vehicles/my': [], '/api/vehicles/makes': [],
      };
      if (fixture.state.user) {
        const organization = mode.startsWith('business_')
          ? [{ type: 'business', id: '4', name: 'Fixture Service Team', role: membership[mode] || 'owner' }]
          : [];
        fixture.state.readResponses['/api/me/access'] = {
          accountId: String(fixture.state.user.id), flags: { accessProjection: true, accessRequests: true },
          access: { personal: mode === 'helper' ? ['customer', 'helper.offer_services'] : ['customer'], organizations: organization },
        };
      }
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      await context.addInitScript(({ language, width }) => {
        localStorage.setItem('oxs:language', language);
        localStorage.setItem('theme', width === 390 ? 'dark' : 'light');
      }, { language, width });
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      const errors = [], assets = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', request => { const pathname = new URL(request.url()).pathname; if (pathname.startsWith('/assets/')) assets.push(pathname); });
      await context.route('**/*', route => new URL(route.request().url()).origin === fixture.origin ? route.continue() : route.abort());
      try {
        const start = Date.now();
        await page.goto(fixture.origin + '/');
        await page.getByRole('heading', { name: catalog.hero.title.replace(/\s+/g, ' '), exact: true }).waitFor();
        // Scope to the homepage main landmark: the footer's Your OxSteed
        // strip carries the same workspace link labels, so an unscoped
        // role locator is a strict-mode violation.
        if (mode === 'customer') await page.locator('#main-content').getByRole('link', { name: catalog.hero.postJob, exact: true }).first().waitFor(); // D-3211 one primary
        if (mode === 'helper') await page.locator('#main-content').getByRole('link', { name: catalog.nav.browseJobs, exact: true }).first().waitFor();
        assert.ok(assets.some(file => /\/HomePage-[^/]+\.js$/.test(file)));
        assert.equal(assets.some(file => /\/(HelperDashboard|Business(?:Owner|Manager|Representative|Employee)Dashboard)-[^/]+\.js$/.test(file)), false);
        assert.equal(await page.locator('html').getAttribute('dir'), language === 'ar' ? 'rtl' : 'ltr');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${mode} ${width} must fit the viewport`);
        assert.ok(await page.getByRole('navigation', { name: catalog.navigation?.main || 'Main navigation' }).count() || await page.locator('.ox-navbar').count());
        assert.equal(await page.locator('.pwa-connection-online').count(), 0);
        assert.deepEqual(errors, [], `${mode} ${width}`);
        if (mode === 'guest' || (mode === 'customer' && language === 'ar')) {
          const tabs = page.locator('.hp-search-tabs [role="tab"]');
          await tabs.first().waitFor();
          const count = await tabs.count();
          assert.ok(count >= 2, 'the launch gate controls any optional third tab');
          const checkSelected = async index => {
            const states = await tabs.evaluateAll(items => items.map(item => ({
              selected: item.getAttribute('aria-selected'), tabIndex: item.tabIndex,
              focused: item === document.activeElement, id: item.id,
              controls: item.getAttribute('aria-controls'),
            })));
            assert.equal(states.filter(item => item.selected === 'true').length, 1);
            assert.equal(states.filter(item => item.tabIndex === 0).length, 1);
            assert.equal(states[index].tabIndex, 0);
            assert.equal(states[index].selected, 'true');
            assert.equal(states[index].focused, true);
            assert.equal(states[index].controls, 'hp-search-panel');
            assert.equal(await page.locator('#hp-search-panel').getAttribute('aria-labelledby'), states[index].id);
          };
          const next = language === 'ar' ? 'ArrowLeft' : 'ArrowRight';
          const previous = language === 'ar' ? 'ArrowRight' : 'ArrowLeft';
          await tabs.first().focus(); await checkSelected(0);
          await page.keyboard.press(next); await checkSelected(1);
          assert.equal(await page.locator('.hp-search-field--loc').count(), 0, 'jobs mode hides location');
          await page.keyboard.press('End'); await checkSelected(count - 1);
          await page.keyboard.press(next); await checkSelected(0);
          await page.keyboard.press(previous); await checkSelected(count - 1);
          await page.keyboard.press('Home'); await checkSelected(0);
          await page.keyboard.press('Tab');
          assert.equal(await page.locator('#hp-search-input').evaluate(el => el === document.activeElement), true, 'Tab moves from the active mode into the form');
          if (mode === 'guest') {
            await tabs.first().focus(); await page.keyboard.press(next); await checkSelected(1);
            await page.locator('#hp-search-input').fill('synthetic review search');
            await page.locator('.hp-search-form button[type="submit"]').click();
            await page.waitForURL(url => url.pathname === '/jobs');
            assert.equal(new URL(page.url()).searchParams.get('q'), 'synthetic review search');
          }
        }
        results.push({ mode, width, language, coldMs: Date.now() - start });
      } finally { await context.close(); }
    }

    // Hold a real discovery chunk while the actual app shows its fallback.
    fixture.state.user = null;
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(() => localStorage.setItem('oxs:language', 'en'));
    const page = await context.newPage();
    let releaseAuth, releaseChunk, noteChunkRequest;
    const authHeld = new Promise(resolve => { releaseAuth = resolve; });
    const held = new Promise(resolve => { releaseChunk = resolve; });
    const chunkRequested = new Promise(resolve => { noteChunkRequest = resolve; });
    await context.route('**/api/auth/me', async route => { await authHeld; await route.continue(); });
    await context.route('**/assets/HomePage-*.js', async route => { noteChunkRequest(true); await held; await route.continue(); });
    try {
      await page.goto(fixture.origin + '/');
      await page.locator('.ox-loading-state:visible').waitFor();
      releaseAuth();
      assert.ok(await Promise.race([chunkRequested, delay(15000, false, { ref: false })]), 'expected the discovery chunk within 15 seconds');
      // The real HomePage import is held, but observing its request is not
      // proof that React has committed the route Suspense fallback. During
      // auth/locale resolution an earlier main-only loading state can still
      // be visible. Wait for the actual PageShell containing BOTH navigation
      // and loading; if the route fallback never renders navigation this
      // wait fails while the chunk is still blocked, not after Home mounts.
      // Sample all assertions in the same browser turn. Nested Suspense
      // boundaries can replace one loading shell with another while the
      // discovery chunk remains blocked; sequential locator RPCs can read
      // different commits. Do not wait for the asserted counts themselves:
      // a visible fallback containing duplicate landmarks/status still fails.
      const snapshot = await (await page.waitForFunction(title => {
        const visible = element => {
          const rect = element.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility === 'visible';
        };
        // Role visibility does not require a non-zero rectangle: a
        // visually empty but accessible duplicate landmark still counts.
        const accessible = element => {
          if (getComputedStyle(element).visibility !== 'visible' ||
              element.closest('[aria-hidden="true"],[inert]')) return false;
          for (let ancestor = element; ancestor; ancestor = ancestor.parentElement) {
            if (getComputedStyle(ancestor).display === 'none') return false;
          }
          return true;
        };
        const text = value => String(value || '').trim().replace(/\s+/g, ' ');
        const accessibleName = element => {
          const ids = element.getAttribute('aria-labelledby');
          if (ids) return text(ids.split(/\s+/).map(id => document.getElementById(id)?.textContent).join(' '));
          return text(element.getAttribute('aria-label') || element.textContent);
        };
        const loading = [...document.querySelectorAll('.ox-loading-state')].filter(visible);
        const navigation = [...document.querySelectorAll('.ox-navbar')].filter(visible);
        const main = [...document.querySelectorAll('main,[role="main"]')].filter(accessible);
        const renderedShell = [...document.querySelectorAll('.ox-page')].filter(visible).some(shell =>
          navigation.some(nav => shell.contains(nav)) &&
          main.some(landmark => shell.contains(landmark) && loading.some(status => landmark.contains(status))));
        if (!renderedShell) return false;
        const discoveryHeadings = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')]
          .filter(element => accessible(element) && accessibleName(element) === title).length;
        return { discoveryHeadings, main: main.length, loading: loading.length, navigation: navigation.length };
      }, catalogs.en.hero.title.replace(/\s+/g, ' '), { timeout: 15000 })).jsonValue();
      assert.equal(snapshot.discoveryHeadings, 0, 'discovery is still held');
      assert.equal(snapshot.main, 1, 'fallback keeps one accessible main landmark');
      assert.equal(snapshot.loading, 1, 'one visible loading announcement');
      assert.equal(snapshot.navigation, 1, 'navigation remains available during loading');
      releaseChunk();
      await page.getByRole('heading', { name: catalogs.en.hero.title.replace(/\s+/g, ' '), exact: true }).waitFor();
      assert.equal(await page.locator('.ox-loading-state:visible').count(), 0, 'loading clears when discovery is ready');
    } finally { releaseAuth(); releaseChunk(); await context.close(); }
    console.log(JSON.stringify({ homeModes: results }));
  } finally { await browser.close(); await fixture.close(); }
});

// Exact deployed-client build contract: compact non-English bootstrap must
// never request eliminated English shards, even through speculative hints.
// This uses the built app and synthetic fixture, not an isolated hook mock.
test('locale bootstrap keeps cold mobile compact, warm navigation translated, and switching complete', {timeout:240000}, async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const {gzipSync} = require('node:zlib');
  const buildRoot = path.join(__dirname,'../dist');
  const manifest = JSON.parse(fs.readFileSync(path.join(buildRoot,'.vite/manifest.json'),'utf8'));
  const files = expression => new Set(Object.entries(manifest).filter(([key])=>expression.test(key)).map(([,entry])=>`/${entry.file}`));
  const full = files(/^src\/locales\/generated\/en-\d+\.json$/);
  const compact = files(/^src\/locales\/generated\/home-en\.json$/);
  const fullOnly = new Set([...full].filter(file=>!compact.has(file)));
  const compactOnly = new Set([...compact].filter(file=>!full.has(file)));
  assert.ok(fullOnly.size && compactOnly.size, 'separate English bootstrap assets exist in actual manifest');
  const gzipSet = set => [...set].reduce((total,file)=>total+gzipSync(fs.readFileSync(path.join(buildRoot,file))).length,0);
  assert.ok(gzipSet(full)-gzipSet(compact)>100*1024, 'measured production build compact savings');
  const localCatalogs = Object.fromEntries(['en','ht','fr','ar'].map(code=>[code,require(`../src/locales/${code}.json`)]));
  const fixture = await startPwaFixture();
  fixture.state.user = null;
  const browser = await chromium.launch(chromeOptions);
  const samples=[];
  const heading = (page,language) => page.getByRole('heading',{name:localCatalogs[language].hero.title.replace(/\s+/g,' '),exact:true});
  const timings = page => page.evaluate(()=>performance.getEntriesByType('resource').filter(entry=>new URL(entry.name).pathname.startsWith('/assets/')).reduce((sum,entry)=>({
    entries:sum.entries+1,transferBytes:sum.transferBytes+entry.transferSize,encodedBodyBytes:sum.encodedBodyBytes+entry.encodedBodySize,
  }),{entries:0,transferBytes:0,encodedBodyBytes:0}));
  try {
    for (const language of ['ht','fr','ar','en']) {
      const context=await browser.newContext({viewport:{width:320,height:800}});
      await context.addInitScript(({language,slow})=>{
        localStorage.setItem('oxs:language',language);
        if (slow) {
          Object.defineProperty(navigator,'connection',{configurable:true,value:{saveData:true,effectiveType:'3g',downlink:1,rtt:250}});
        }
      },{language,slow:language==='ht'});
      const page=await context.newPage(), requested=new Set(), errors=[];
      page.on('request',request=>{const url=new URL(request.url());if(url.origin===fixture.origin&&url.pathname.startsWith('/assets/'))requested.add(url.pathname)});
      page.on('pageerror',error=>errors.push(error.message));
      await context.route('**/*',route=>new URL(route.request().url()).origin===fixture.origin?route.continue():route.abort());
      try {
        if(language==='ht'){
          // Controlled slow/mobile transfer profile; fixture serves raw
          // static bytes, not production Brotli. Do not assert Haiti latency.
          const cdp=await context.newCDPSession(page);
          await cdp.send('Network.enable');
          await cdp.send('Network.emulateNetworkConditions',{offline:false,latency:120,downloadThroughput:1000000,uploadThroughput:250000,connectionType:'cellular3g'});
        }
        const started=Date.now();
        await page.goto(fixture.origin+`/?lang=${language}`,{timeout:90000});
        await heading(page,language).waitFor({timeout:90000});
        assert.equal(await page.locator('html').getAttribute('dir'),language==='ar'?'rtl':'ltr');
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${language} mobile viewport must not overflow`);
        const cta=page.locator('.hp-cta-actions .hp-btn-primary');
        await cta.scrollIntoViewIfNeeded();
        const ctaBounds=await cta.boundingBox();
        assert.ok(ctaBounds&&ctaBounds.x>=0&&ctaBounds.x+ctaBounds.width<=320&&ctaBounds.height>=44,`${language} CTA remains visible and tappable`);
        assert.ok([...requested].some(file=>compactOnly.has(file)), `${language} must load the homepage fallback`);
        assert.equal([...requested].some(file=>fullOnly.has(file)),false,`${language} must not fetch full English at mount`);
        assert.ok([...requested].some(file=>files(new RegExp(`^src/locales/generated/home-${language}\\.json$`)).has(file)));
        const cold={ms:Date.now()-started,requestAssets:requested.size,...await timings(page)};
        requested.clear();
        const warmStarted=Date.now();
        await page.reload({timeout:90000});
        await heading(page,language).waitFor({timeout:90000});
        assert.equal([...requested].some(file=>fullOnly.has(file)),false,`${language} warm must remain compact`);
        assert.deepEqual(errors,[]);
        samples.push({language,width:320,syntheticSlowSaveData:language==='ht',cold,warm:{ms:Date.now()-warmStarted,requestAssets:requested.size,...await timings(page)}});
      }finally{await context.close()}
    }

    // Hold one real full English shard during a language switch. Choosing
    // the currently displayed language again must cancel the pending switch.
    const context=await browser.newContext({viewport:{width:1440,height:900}});
    await context.addInitScript(()=>localStorage.setItem('oxs:language','ht'));
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await context.route('**/*',route=>new URL(route.request().url()).origin===fixture.origin?route.continue():route.abort());
    let releaseShard,noteHeld;
    const blocked=new Promise(resolve=>{releaseShard=resolve});
    const held=new Promise(resolve=>{noteHeld=resolve});
    const heldAsset=[...fullOnly][0];
    await context.route(`**${heldAsset}`,async route=>{noteHeld();await blocked;await route.continue()});
    const choose=async nativeName=>{
      await page.locator('[data-nav-preferences="desktop-guest"] button[aria-haspopup="listbox"]').click();
      await page.getByRole('option').filter({hasText:nativeName}).first().click();
    };
    try {
      await page.goto(fixture.origin+'/?lang=ht');
      await heading(page,'ht').waitFor();
      await choose('English');
      assert.ok(await Promise.race([held.then(()=>true),delay(15000,false,{ref:false})]),'full English starts only on language switch');
      await choose('Kreyòl ayisyen');
      const completed=page.waitForResponse(response=>new URL(response.url()).pathname===heldAsset);
      releaseShard();
      await completed;
      await page.waitForFunction(()=>localStorage.getItem('oxs:language')==='ht');
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await page.locator('html').getAttribute('lang'),'ht');
      await heading(page,'ht').waitFor();
      await choose('English');
      await heading(page,'en').waitFor();
      assert.equal(await page.locator('html').getAttribute('lang'),'en');
      assert.deepEqual(errors,[]);
    }finally{releaseShard();await context.close()}
    console.log(JSON.stringify({localeBootstrap:samples,fullEnglishBuildGzip:gzipSet(full),compactEnglishBuildGzip:gzipSet(compact)}));
  }finally{await browser.close();await fixture.close()}
});

test('offline first English switch keeps Haitian Creole preference through the honest offline reload and recovery', {timeout:120000}, async () => {
  const fixture=await startPwaFixture();
  fixture.state.user=null;
  const browser=await chromium.launch(chromeOptions);
  const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'allow'});
  const page=await context.newPage();
  const ht=require('../src/locales/ht.json'), en=require('../src/locales/en.json');
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await context.route('**/*',route=>new URL(route.request().url()).origin===fixture.origin?route.continue():route.abort());
  const chooseEnglish=async ()=>{
    await page.locator('[data-nav-preferences="desktop-guest"] button[aria-haspopup="listbox"]').click();
    await page.getByRole('option').filter({hasText:'English'}).first().click();
  };
  const showHt=()=>page.getByRole('heading',{name:ht.hero.title.replace(/\s+/g,' '),exact:true}).waitFor();
  try{
    // Do not write the preference in an init script: doing so would mask
    // an erroneous write of the failed English choice on reload.
    await page.goto(fixture.origin+'/?lang=ht');
    await showHt();
    await page.waitForFunction(()=>navigator.serviceWorker.controller?.state==='activated');
    await context.setOffline(true);
    await chooseEnglish();
    await page.getByText(`${ht.common.errorLoading}. ${ht.common.retry}`,{exact:true}).waitFor({timeout:30000});
    assert.equal(await page.locator('html').getAttribute('lang'),'ht');
    assert.equal(await page.evaluate(()=>localStorage.getItem('oxs:language')),'ht');
    assert.equal(new URL(page.url()).searchParams.get('lang'),'ht');
    await showHt();
    assert.deepEqual(errors,[],'optional locale failure is handled rather than unhandled');
    // The application deliberately never caches private document HTML.
    // Offline navigation yields the existing honest 503 page, not a fake
    // application success, and the last verified preference survives it.
    const offlineResponse=await page.reload();
    assert.equal(offlineResponse.status(),503);
    assert.equal(await page.evaluate(()=>localStorage.getItem('oxs:language')),'ht');
    await context.setOffline(false);
    await page.reload();
    await showHt();
    assert.equal(await page.evaluate(()=>localStorage.getItem('oxs:language')),'ht');
    await chooseEnglish();
    await page.getByRole('heading',{name:en.hero.title.replace(/\s+/g,' '),exact:true}).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'),'en');
    assert.equal(await page.evaluate(()=>localStorage.getItem('oxs:language')),'en');
    assert.deepEqual(errors,[]);
  }finally{await context.setOffline(false);await context.close();await browser.close();await fixture.close()}
});

test('rare route preload registries stay off the guest shell and denied private deep links', {timeout:120000}, async () => {
  const fs = require('node:fs'), path = require('node:path');
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname,'../dist/.vite/manifest.json'),'utf8'));
  const names = ['Media','Career','Discovery','Logistics','Capital'];
  const keys = Object.fromEntries(names.map(name => [name, 'src/utils/deferred'+name+'Routes.js']));
  const groupAssets = Object.fromEntries(names.map(name => [name,'/'+manifest[keys[name]].file]));
  const staticClosure = new Set();
  const visit = key => { if(staticClosure.has(key)) return; staticClosure.add(key); for(const next of manifest[key].imports || []) visit(next); };
  visit('index.html');
  for(const name of names) {
    assert.ok(!staticClosure.has(keys[name]), name+' must not be a static shell import');
    assert.ok(manifest[keys[name]].dynamicImports?.length, name+' has actual dynamic page import entries');
  }
  const fixture=await startPwaFixture();
  const baseUser={...fixture.state.user};
  fixture.state.user=null;
  const browser=await chromium.launch(chromeOptions);
  try {
    for(const [route,heading,expected,finalPath] of [
      ['/', catalogs.en.hero.title, null, '/'],
      ['/franchise/my-locations', null, null, '/login'],
      ['/media/messages', null, null, '/login'],
      ['/logistics/orders', null, null, '/login'],
      ['/invest/opportunities/fixture', null, null, '/login'],
      ['/lender/dashboard', null, null, '/login'],
      ['/blog',catalogs.en.blog.title,'Discovery','/blog'],
      ['/careers/salaries',catalogs.en.careers.mk.salaries.insightTitle,'Career','/careers/salaries'],
      ['/media',catalogs.en.media.landing.discoverTitle,'Media','/media'],
    ]) {
      const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
      const page=await context.newPage();
      const assets=new Set(), errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      page.on('request',request=>assets.add(new URL(request.url()).pathname));
      await context.route('**/*',r=>new URL(r.request().url()).origin===fixture.origin?r.continue():r.abort());
      try {
        await page.goto(fixture.origin+route+'?lang=en');
        await page.waitForURL(url=>url.pathname===finalPath);
        if(heading) await page.getByRole('heading',{name:heading.replace(/\s+/g,' '),exact:true}).first().waitFor();
        else await page.locator('input[type="email"]').first().waitFor();
        for(const name of names) assert.equal(assets.has(groupAssets[name]),name===expected,route+': '+name);
        assert.deepEqual(errors,[]);
      } finally { await context.close(); }
    }
    // Actual permitted synthetic account, not only a static manifest proof:
    // selecting Invest downloads its small registry and exact directory page.
    fixture.state.user=baseUser;
    fixture.state.readResponses['/api/me/access']={
      accountId:String(baseUser.id),flags:{accessProjection:true},
      access:{personal:['customer'],organizations:[],invest:{investEnabled:true,investCommitmentsEnabled:false}},
    };
    fixture.state.readResponses['/api/invest/opportunities']={items:[]};
    const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
    const page=await context.newPage(),assets=new Set(),errors=[];
    page.on('request',req=>assets.add(new URL(req.url()).pathname));
    page.on('pageerror',err=>errors.push(err.message));
    await context.route('**/*',r=>new URL(r.request().url()).origin===fixture.origin?r.continue():r.abort());
    try {
      await page.goto(fixture.origin+'/invest?lang=en');
      await page.getByRole('heading',{name:catalogs.en.invest.directory.title,exact:true}).waitFor();
      assert.equal(assets.has(groupAssets.Capital),true);
      for(const name of names.filter(name=>name!=='Capital')) assert.equal(assets.has(groupAssets[name]),false,name);
      assert.ok([...assets].some(asset=>/\/InvestDirectoryPage-[^/]+\.js$/.test(asset)));
      assert.deepEqual(errors,[]);
    } finally { await context.close(); }
  } finally { await browser.close(); await fixture.close(); }
});

// The synthetic GET fixture exercises the populated list, not only the usual empty state.
// Confirm is a client-side first click; no delete or notification mutation is issued.
test('Saved search actions keep accessible names and 44px targets on narrow screens', { timeout: 90000 }, async () => {
  const fixture = await startPwaFixture();
  fixture.state.user = { ...fixture.state.user, role: 'customer', default_mode: 'customer' };
  fixture.state.readResponses['/api/me/access'] = {
    accountId: String(fixture.state.user.id), flags: { accessProjection: true, accessRequests: true },
    access: { personal: ['customer'], organizations: [] },
  };
  fixture.state.readResponses['/api/saved-searches'] = { searches: [
    { id: 'fixture-saved-search', name: 'Fixture saved search', search_type: 'job', query: 'synthetic review search', notify: true },
  ] };
  const browser = await chromium.launch(chromeOptions);
  try {
    for (const width of [320, 390, 1440]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
      await context.addInitScript(() => localStorage.setItem('oxs:language', 'en'));
      let attemptedMutation = false;
      await context.route('**/*', route => {
        const request = route.request(); const url = new URL(request.url());
        if (url.origin !== fixture.origin) return route.abort();
        if (url.pathname.startsWith('/api/saved-searches') && !['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
          attemptedMutation = true; return route.abort();
        }
        return route.continue();
      });
      try {
        const page = await context.newPage(); await page.goto(fixture.origin + '/saved-searches');
        const row = page.locator('li').filter({ hasText: 'Fixture saved search' }); await row.waitFor();
        const remove = row.getByRole('button', { name: catalogs.en.savedSearch.delete, exact: true });
        const mute = row.getByRole('button', { name: catalogs.en.savedSearch.muteAlerts, exact: true });
        const run = row.locator('a[href^="/jobs?"]');
        for (const action of [remove, mute, run]) {
          const box = await action.boundingBox();
          assert.ok(box && box.width >= 43.5 && box.height >= 43.5, `44px action target at ${width}`);
        }
        await remove.click();
        await row.getByRole('button', { name: catalogs.en.savedSearch.confirmDelete, exact: true }).waitFor();
        assert.equal(attemptedMutation, false);
        await run.click(); await page.waitForURL(url => url.pathname === '/jobs');
        assert.equal(new URL(page.url()).searchParams.get('q'), 'synthetic review search');
      } finally { await context.close(); }
    }
  } finally { await browser.close(); await fixture.close(); }
});
