const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const fs = require('node:fs');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');

test('franchise HQ and royalty workspaces: scope, exact stored values, maker-checker, mobile dark RTL', { timeout: 120_000 }, async () => {
  const root = path.resolve(__dirname, '..');
  const bundle = await build({
    stdin: { resolveDir: root, loader: 'jsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { BrowserRouter, Routes, Route } from 'react-router-dom';
      import i18n from 'i18next';
      import { I18nextProvider } from 'react-i18next';
      import { AuthContext } from './src/context/AuthContext';
      import HQ from './src/admin/pages/super/FranchiseHQPage.jsx';
      import Royalty from './src/admin/pages/super/FranchiseRoyaltyFailuresPage.jsx';
      const language = new URLSearchParams(location.search).get('lang') || 'en';
      document.documentElement.lang = language;
      document.documentElement.dir = language === 'ar' ? 'rtl' : 'ltr';
      document.documentElement.classList.toggle('dark', language === 'ar');
      fetch('/lang/' + language + '.json').then(r => r.json()).then(legacy => {
        return i18n.init({ lng: language, resources: { [language]: { translation: legacy } }, interpolation: { escapeValue: false } }).then(() => {
          createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><AuthContext.Provider value={{user:{id:'admin-2',role:'super_admin'}}}><BrowserRouter><Routes>
          <Route path="/hq" element={<HQ />} /><Route path="/royalty" element={<Royalty />} />
          </Routes></BrowserRouter></AuthContext.Provider></I18nextProvider>);
        });
      });
    ` },
    bundle: true, write: false, jsx: 'automatic', outdir: '/tmp/franchise-admin-fixture', loader: { '.css': 'css' }, define: { 'import.meta.env': '{}' },
    // The fixture supplies real legacy catalog JSON in each language via
    // loopback. Do not also bundle every unrelated lazy production locale;
    // consumers of the bootstrap share the initialized test i18next instance.
    plugins: [{ name:'fixture-locale-bootstrap', setup(builder) {
      builder.onResolve({filter:/^(\.\.\/)+i18n$/}, () => ({path:'locale-bootstrap',namespace:'fixture'}));
      builder.onLoad({filter:/^locale-bootstrap$/,namespace:'fixture'}, () => ({resolveDir:root,contents:`
        import i18n from 'i18next';
        export default i18n;
        export const LANGUAGES=[];
        export const detectInitialLanguage=()=>document.documentElement.lang||'en';
        export const ensureLanguageLoaded=async()=>{};
      `}));
    }}],
  });
  const files = bundle.outputFiles;
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname;
    if (pathname === '/fixture.js' || pathname === '/fixture.css') {
      const ext = pathname.endsWith('.js') ? '.js' : '.css';
      response.writeHead(200, {'Content-Type': ext === '.js' ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8'});
      return response.end(files.find(f => f.path.endsWith(ext)).contents);
    }
    if (pathname === '/lang/en.json' || pathname === '/lang/ar.json') {
      response.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'});
      return response.end(fs.readFileSync(path.join(root, 'src/locales', path.basename(pathname))));
    }
    if (pathname === '/hq' || pathname === '/royalty') {
      response.writeHead(200, {'Content-Type':'text/html; charset=utf-8'});
      return response.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>body{margin:0;font-family:system-ui,sans-serif}.dark{color-scheme:dark}</style><div id="root"></div><script defer src="/fixture.js"></script>');
    }
    response.writeHead(404); response.end();
  });
  await new Promise((resolve, reject) => { server.once('error',reject); server.listen(0,'127.0.0.1',resolve); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const apps = ['a','b'].map((id,i) => ({id,first_name:'Alex',last_name:'Owner',email:id+'@example.test',desired_brand_name:'Fixture '+id.toUpperCase(),desired_country:'US',desired_region:'OH',desired_city:'Columbus',status:'approved',agreement_status:'signed',training_status:'completed',launch_readiness_status:'ready',owner_user_id:'owner-'+id,launch_requested_by:'admin-'+(i+1),available_capital_cents:0,liquid_capital_cents:0,capital_currency:'KWD',checklist_total:1,checklist_completed:1}));
  const detail = app => ({ application:{...app},agreement:{agreement_version:'v1',currency:'KWD',initial_fee_cents:12345,royalty_bps:500,marketing_fee_bps:100,term_years:10,territory_exclusive:true,signed_by_name:'Alex Owner',signed_by_email:'alex@example.test'},checklist:[{id:'c',label:'Launch readiness',owner_role:'HQ',status:'completed'}],notes:[],activity:[] });
  let browser, failB = false, holdB = false, releaseB, failList = false, failRoyalty = false;
  const writes = [], royaltyQueries = [];
  try {
    browser = await chromium.launch({channel:'chrome',headless:true});
    const page = await browser.newPage({viewport:{width:1440,height:1050}});
    page.setDefaultTimeout(15000);
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (!url.pathname.startsWith('/api/')) return route.continue();
      const { pathname } = url, method = request.method();
      if (pathname === '/api/franchise/applications' && method === 'GET') {
        const current = Number(url.searchParams.get('page'));
        assert.equal(url.searchParams.get('limit'),'50');
        return route.fulfill(failList ? {status:503,json:{error:'Fixture list failure'}} : {json:{data:current===1?apps:[apps[1]],pagination:{page:current,limit:50,total:51,pages:2}}});
      }
      const match = pathname.match(/^\/api\/franchise\/applications\/([ab])(\/agreement)?$/);
      if (match) {
        const app = apps.find(item => item.id === match[1]);
        if (method === 'GET') {
          if (app.id === 'b' && holdB) await new Promise(resolve => {releaseB=resolve;});
          if (app.id === 'b' && failB) return route.fulfill({status:503,json:{error:'Fixture detail failure'}});
          return route.fulfill({json:detail(app)});
        }
        writes.push({id:app.id,method,payload:request.postDataJSON()});
        if (method === 'PATCH') Object.assign(app,request.postDataJSON());
        return route.fulfill({json:detail(app)});
      }
      if (pathname === '/api/admin/super/franchise-royalty-failures') {
        royaltyQueries.push(Object.fromEntries(url.searchParams));
        const status = url.searchParams.get('status');
        if (failRoyalty) return route.fulfill({status:503,json:{error:'Fixture royalty failure'}});
        return route.fulfill({json:{status,offset:Number(url.searchParams.get('offset')),total:status==='open'?1:0,failures:status==='open'?[{id:'royalty-1',source_type:'order',source_id:'fixture-a',amount_cents:'9007199254740993',attempts:0,error:'Fixture recorded failure',created_at:'2026-12-01T12:00:00Z'}]:[]}});
      }
      return route.fulfill({status:503,json:{error:'Fixture ancillary source unavailable'}});
    });
    const viewportCheck = async (width, screenshot) => {
      await page.setViewportSize({width,height:900});
      await page.evaluate(() => window.scrollTo(0,0));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, 'No horizontal viewport overflow '+width);
      const sizes = await page.locator('.frhq-workspace button:visible').evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().height));
      assert.ok(sizes.length && sizes.every(height => height >= 44), '44px controls '+width+' '+JSON.stringify(sizes.filter(h=>h<44)));
      if (screenshot && process.env.FRANCHISE_SCREENSHOTS) await page.screenshot({path:'/tmp/'+screenshot+'.png'});
    };
    await page.goto(origin+'/hq');
    const approve = page.getByRole('button',{name:'Approve launch'});
    await approve.waitFor();
    await viewportCheck(1440,'franchise-admin-hq-desktop');
    const initialFee = page.locator('input[inputmode=decimal]').first();
    assert.equal(await initialFee.inputValue(),'123.45');
    await page.getByRole('button',{name:'Save agreement',exact:true}).click();
    await page.waitForFunction(()=>!document.querySelector('.frhq-queue-list button:disabled'));
    assert.equal(writes.at(-1).payload.initial_fee,'123.45');
    assert.ok(!('signed_by_name' in writes.at(-1).payload));
    assert.ok(!('signed_by_email' in writes.at(-1).payload));
    assert.ok(!('application_agreement_status' in writes.at(-1).payload));
    await initialFee.fill('1.234');
    await page.getByRole('button',{name:'Save agreement',exact:true}).click();
    assert.equal(writes.length,1);
    await approve.click();
    await page.getByRole('button',{name:'Approve launch'}).waitFor({state:'hidden'});
    assert.deepEqual(writes.at(-1),{id:'a',method:'PATCH',payload:{status:'launched'}});
    const b = page.getByRole('button',{name:/Fixture B/});
    await b.click();
    await page.getByRole('button',{name:'Save agreement',exact:true}).waitFor();
    assert.equal(await approve.count(),0);
    await page.getByRole('button',{name:/Fixture A/}).click();
    await page.getByRole('button',{name:'Save agreement',exact:true}).waitFor();
    holdB = true;
    await b.click();
    for (let attempt=0; !releaseB && attempt<1500; attempt++) await new Promise(resolve=>setTimeout(resolve,10));
    assert.equal(typeof releaseB,'function');
    await page.getByRole('button',{name:/Fixture A/}).click();
    await page.getByRole('heading',{name:'Fixture A',exact:true}).waitFor();
    holdB = false;
    const lateB = page.waitForResponse(response => new URL(response.url()).pathname === '/api/franchise/applications/b');
    releaseB();
    await lateB;
    assert.equal(await page.getByRole('heading',{name:'Fixture B',exact:true}).count(),0);
    failB = true;
    await b.click();
    await page.getByRole('alert').filter({hasText:/Failed to load franchise/i}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Save agreement',exact:true}).count(),0);
    failB = false;
    await page.getByRole('alert').filter({hasText:/Failed to load franchise/i}).getByRole('button').click();
    await page.getByRole('button',{name:'Save agreement',exact:true}).waitFor();
    await page.getByRole('button',{name:'Next',exact:true}).click();
    await page.getByText('Showing 51 to 51 of 51 entries',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:/Fixture A/}).count(),0);
    await page.getByRole('button',{name:'Previous',exact:true}).click();
    await page.getByRole('button',{name:/Fixture A/}).waitFor();
    failList = true;
    await page.locator('.frhq-workspace > div > section').first().getByRole('button',{name:'Refresh'}).click();
    await page.locator('.frhq-queue').getByRole('alert').filter({hasText:'Failed to load franchise applications'}).waitFor();
    assert.equal(await page.getByRole('button',{name:/Fixture [AB]/}).count(),0);
    failList = false;
    await page.goto(origin+'/hq?lang=ar');
    await page.locator('input[inputmode=decimal]').first().waitFor();
    assert.equal(await page.locator('html').getAttribute('dir'),'rtl');
    await viewportCheck(390,'franchise-admin-hq-ar-dark-390');
    await viewportCheck(320,'franchise-admin-hq-ar-dark-320');

    await page.setViewportSize({width:1440,height:1000});
    await page.goto(origin+'/royalty');
    await page.getByText('9,007,199,254,740,993',{exact:true}).waitFor();
    await viewportCheck(1440,'franchise-admin-royalty-desktop');
    assert.equal(royaltyQueries.at(-1).limit,'50');
    assert.equal(royaltyQueries.at(-1).offset,'0');
    failRoyalty = true;
    await page.locator('#royalty-failure-status').selectOption('parked');
    await page.getByRole('alert').waitFor();
    assert.equal(await page.getByText('9,007,199,254,740,993',{exact:true}).count(),0);
    failRoyalty = false;
    await page.getByRole('alert').getByRole('button').click();
    await page.getByText('No royalty failures in this status.').waitFor();
    assert.equal(royaltyQueries.at(-1).status,'parked');
    await page.goto(origin+'/royalty?lang=ar');
    await page.locator('.frhq-royalty-table tbody tr').waitFor();
    await viewportCheck(390,'franchise-admin-royalty-ar-dark-390');
    await viewportCheck(320,'franchise-admin-royalty-ar-dark-320');
    assert.equal(writes.length,2);
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections?.();
    await new Promise(resolve => server.close(resolve));
  }
});
