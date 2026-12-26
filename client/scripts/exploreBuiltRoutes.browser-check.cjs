// Built-entry verification of actual App routes, shell and accessibility.
// All listing data and API reads are synthetic, and off-origin requests abort.
const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const { startPwaFixture } = require('./pwa-fixture-server.cjs');
const en = require('../src/locales/en.json');

test('built Explore routes use one real main and preserve common navigation across search interactions', { timeout: 120000 }, async () => {
  const fixture = await startPwaFixture();
  const state = fixture.state;
  const helper = (q) => ({
    id:'fixture-helper', businessName:'Built helper '+q, ownerName:'Built provider',
    avatar:'', rating:4.5, reviewCount:2, jobsCompleted:3, verified:false, backgroundChecked:false,
    categories:['Cleaning'], skills:[], licenses:[], insurance:[], topServices:[],
    startingPrice:1, startingPriceExact:'1.234', startingPriceExactUnit:'hour', currencyCode:'KWD',
    startingPriceUnit:'flat', responseTime:'1h', responseMinutes:60, city:'Fixture City', state:'OH',
    shortBio:'Synthetic listing only', availableToday:true,
  });
  state.readHandlers['/api/helpers'] = url => ({ helpers:[helper(url.searchParams.get('query')||'initial')], businesses:[], total:1, page:1 });
  state.readHandlers['/api/jobs'] = url => ({ jobs:[{
    id:'fixture-job', title:'Built job '+(url.searchParams.get('q')||'initial'), description:'Synthetic job only',
    status:'published', category_name:'Cleaning', currency_code:'JPY', budget_min_cents:1200, budget_max_cents:1200,
    location_city:'Fixture City', location_state:'OH', bid_count:0, created_at:new Date().toISOString(),
  }], total:1, page:1, limit:12 });
  state.readHandlers['/api/discover'] = url => {
    const q=url.searchParams.get('q')||'initial';
    return {results:[{ type:'helper', id:'fixture-discover', title:'Built discovery '+q, subtitle:'Synthetic provider', url:'/helpers/fixture-helper', meta:'Fixture City, OH' }], total:1, offset:0, limit:20, hasMore:false, query:q, expandedTerms:[]};
  };
  state.readResponses['/api/discover/popular']={results:[]};
  state.readResponses['/api/marketplace/products/categories']={categories:['tools']};
  const products = q => ({data:[{
    id:'10000000-0000-4000-8000-000000000123', name:'Built product '+q, description:'Synthetic listing only', price_cents:1234, currency:'KWD',
    category:'tools', is_available:true, rating_count:0, in_carts_count:0,
  }],pagination:{total:1,page:1,limit:12,hasMore:false}});
  state.readHandlers['/api/marketplace/products/browse']=()=>products('initial');
  state.readHandlers['/api/marketplace/products/search']=url=>products(url.searchParams.get('q')||'initial');
  state.readResponses['/api/marketplace/products/recommended']=products('initial');
  state.readResponses['/api/carts']={carts:[]};
  state.readResponses['/api/user-skills/me']={skills:[]};
  state.readResponses['/api/life/saved-helpers']={saved_helpers:[]};
  const browser = await chromium.launch({channel:'chrome',headless:true});
  try {
    const context = await browser.newContext({viewport:{width:390,height:880},serviceWorkers:'block'});
    await context.addInitScript(()=>{
      localStorage.setItem('oxs:language','en');
      localStorage.setItem('theme','light');
      localStorage.setItem('oxsteed_cookie_consent',JSON.stringify({version:'2026-10-13',essential:true,analytics:false,marketing:false,functional:false}));
    });
    await context.route('**/*', r=>new URL(r.request().url()).origin===fixture.origin?r.continue():r.abort());
    const page=await context.newPage(),errors=[];
    page.on('pageerror', e=>errors.push(e.message));
    page.setDefaultTimeout(15000);
    const routes=[
      { route:'/discover?q=initial', path:'/discover', title:'Built discovery initial', next:'Built discovery fixture', queryPath:'/api/discover', param:'q', input:()=>page.getByRole('searchbox',{name:en.discover.searchLabel,exact:true}), submit:()=>page.getByRole('button',{name:en.discover.searchButton,exact:true}).click() },
      { route:'/helpers', path:'/helpers', title:'Built helper initial', next:'Built helper fixture', queryPath:'/api/helpers', param:'query', input:()=>page.getByRole('combobox',{name:'Search helpers'}) },
      { route:'/jobs', path:'/jobs', title:'Built job initial', next:'Built job fixture', queryPath:'/api/jobs', param:'q', input:()=>page.getByRole('combobox',{name:'Search jobs'}) },
      { route:'/products', path:'/products', title:'Built product initial', next:'Built product fixture', queryPath:'/api/marketplace/products/search', param:'q', input:()=>page.getByRole('combobox',{name:en.marketplace.searchPlaceholder}) },
    ];
    for(const r of routes){
      await page.goto(fixture.origin+r.route);
      try { await page.getByText(r.title,{exact:true}).first().waitFor(); } catch (error) { console.log(JSON.stringify({route:r.path,url:page.url(),body:(await page.locator('body').innerText()).slice(0,1600),errors,lastRequests:state.requests.slice(-20).map(x=>x.path)})); throw error; }
      assert.equal(new URL(page.url()).pathname,r.path);
      assert.equal(await page.locator('main').count(),1,r.path+' one main landmark');
      assert.equal(await page.locator('#main-content').count(),1,r.path+' one skip target');
      assert.equal(await page.locator('.ox-navbar').count(),1,r.path+' original navbar');
      assert.equal(await page.locator('.site-footer').count(),1,r.path+' original footer');
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,r.path+' mobile overflow');
      await r.input().fill('fixture');
      if(r.submit)await r.submit();
      await page.getByText(r.next,{exact:true}).first().waitFor();
      assert.ok(state.requests.some(req=>req.path===r.queryPath&&new URLSearchParams(req.search).get(r.param)==='fixture'),r.path+' actual search URL');
      await page.locator('.skip-nav').first().focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(()=>document.activeElement?.id==='main-content');
      assert.equal(await page.locator('main').getByText(r.next,{exact:true}).count()>0,true,r.path+' results inside target');
    }
    assert.deepEqual(errors,[]);
    assert.ok(!state.writes.some(p=>p==='/api/jobs'||p.startsWith('/api/carts/')||p.startsWith('/api/cart-checkout/')),'no job or cart/checkout writes');
    await context.close();
  } finally { await browser.close(); await fixture.close(); }
});
