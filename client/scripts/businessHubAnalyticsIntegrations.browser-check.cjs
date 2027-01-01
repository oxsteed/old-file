const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const postcss=require('postcss'),tailwind=require('@tailwindcss/postcss');

test('Business Hub analytics and owner integrations: read-only synthetic workflows, scope, mobile and RTL',{timeout:150000},async()=>{
 const root=path.resolve(__dirname,'..'),outdir='/tmp/ox-bh-analytics-integrations-fixture';
 const hub=fs.readFileSync(path.join(root,'src/pages/BusinessHubPage.jsx'),'utf8');
 assert.ok(hub.includes("tab === 'analytics' && bizId && canViewFinanceHub"));
 assert.ok(hub.includes("tab === 'integrations' && bizId && currentRole === 'owner'"));
 assert.ok(hub.includes('<BusinessIntegrations key={workspaceScopeKey}'));
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
 import React,{useState}from'react';import{createRoot}from'react-dom/client';import i18n from'i18next';import{I18nextProvider}from'react-i18next';import{Toaster}from'react-hot-toast';
 import{BusinessAnalyticsTab}from'./src/components/businessHub/BusinessAnalyticsTab';import{BusinessIntegrations}from'./src/components/businessHub/BusinessIntegrations';import './src/styles/BusinessHubPage.css';
 const lang=new URLSearchParams(location.search).get('lang')||'en';document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.dataset.theme=lang==='ar'?'dark':'light';document.documentElement.classList.toggle('dark',lang==='ar');
 function Fixture(){const[room,setRoom]=useState('analytics'),[biz,setBiz]=useState(4);window.fixtureRoom=setRoom;window.fixtureBusiness=setBiz;return <main className="bh-page">{room==='analytics'?<BusinessAnalyticsTab businessId={biz} viewerId="fixture-viewer" onInvoices={()=>{window.fixtureInvoices=true}}/>:<BusinessIntegrations businessId={biz}/>}<Toaster/></main>}
 fetch('/lang/'+lang+'.json').then(r=>r.json()).then(resources=>i18n.init({lng:lang,resources:{[lang]:resources},interpolation:{escapeValue:false}})).then(()=>createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><Fixture/></I18nextProvider>));
 `},bundle:true,write:false,jsx:'automatic',format:'esm',outdir,entryNames:'main',loader:{'.css':'css','.js':'jsx','.svg':'dataurl','.png':'dataurl','.webp':'dataurl','.woff2':'dataurl'},define:{'import.meta.env':'{}'},
 plugins:[{name:'fixture-api-only',setup(p){
   p.onResolve({filter:/\/axios$/},()=>({path:'mock-axios',namespace:'fixture'}));
   p.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'jsx',resolveDir:root,contents:`
   async function request(method,path,body,config={}){const u=new URL('/api'+path,location.origin);for(const [k,v]of Object.entries(config.params||{}))if(v!==undefined)u.searchParams.set(k,v);const res=await fetch(u,{method,signal:config.signal,headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const data=await res.json();if(!res.ok){const e=new Error('fixture error');e.response={data,status:res.status};throw e;}return {data};}
   export default {get:(p,c)=>request('GET',p,undefined,c),post:(p,b,c)=>request('POST',p,b,c),patch:(p,b,c)=>request('PATCH',p,b,c),delete:(p,c)=>request('DELETE',p,undefined,c)};
   `}));
 }}]});
 const theme=(await postcss([tailwind({base:root,optimize:false})]).process(fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./components/businessHub/**/*.jsx";'),{from:path.join(root,'src/index.css')})).css;
 const files=new Map(bundle.outputFiles.map(f=>['/'+path.relative(outdir,f.path),f.contents]));
 const server=http.createServer((req,res)=>{
  const p=new URL(req.url,'http://localhost').pathname;
  if(files.has(p)){res.writeHead(200,{'Content-Type':p.endsWith('.css')?'text/css':'text/javascript'});return res.end(files.get(p));}
  if(p==='/theme.css'){res.writeHead(200,{'Content-Type':'text/css'});return res.end(theme);}
  if(/^\/lang\/(en|ar)\.json$/.test(p)){const lang=path.basename(p,'.json');res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({translation:JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json'))),common:JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'common.json'))),attention:JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'attention.json')))}));}
  if(p==='/'){res.writeHead(200,{'Content-Type':'text/html'});return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/main.css"><div id="root"></div><script type="module" src="/main.js"></script>');}
  res.writeHead(404);res.end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});
  for(const [lang,width] of [['en',1150],['ar',320]]){
   const page=await browser.newPage({viewport:{width,height:900}}),errors=[],writes=[],calls=[];
   page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(14000);
   let overview='error',invoice='error',integration='error',webhooks='empty',deliveries='error',receipt='error',versions='error',checklist='error',compare='error',delayHistory=false;
   const longUrl='https://fixture-webhook.invalid/'+ 'synthetic-path/'.repeat(12);
   const webhook={id:1,url:longUrl,events:['appointment.created'],environment:'test',health:'pending',secret_last4:'abcd'};
   const delivery={id:1,event_type:'appointment.created',webhook_url:longUrl,status:'failed',attempt_number:1,created_at:'2030-01-01T00:00:00Z',error_category:'timeout',error_message:'Fixture timeout'};
   const health=[{id:1,integration_type:'sms_notifications',environment:'production',is_connected:false},{id:2,integration_type:'sms_notifications',environment:'test',is_connected:false}];
   const integrations={stripe_connected:false,stripe_ready_for_checkout:false,webhooks_enabled:false,sms_enabled:false,calendar_sync_enabled:false,integrations_health:[],api_key_masked:'fixture••••abcd'};
   await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),p=url.pathname,m=request.method();
    if(url.origin!==origin)return route.abort();if(!p.startsWith('/api/'))return route.continue();calls.push({p,m,search:url.search});
    const json=(data,status=200)=>route.fulfill({status,json:data});if(m!=='GET'){writes.push({p,m});return json({error:'Forbidden synthetic write'},403);}
    if(p.endsWith('/analytics')){
      if(url.searchParams.get('view')==='invoice-revenue'){
       if(invoice==='error')return json({},503);if(invoice==='malformed')return json({summary:{},monthly:null});
       const c=url.searchParams.get('currencyCode')||'USD',offset=Number(url.searchParams.get('offset')||0);
       return json({accounts:['USD','JPY'],currency_code:c,summary:{revenue:c==='JPY'?'12345':'90071992547409.93',paid_invoices:1},
         monthly:[{month:'2030-01',revenue:'123.45',paid_invoices:1}],invoices:[{id:1,invoice_number:offset?'FIXTURE-2':'FIXTURE-1',revenue:'123.45'}],hasMore:offset===0});
      }
      if(overview==='error')return json({},503);if(overview==='malformed')return json({});
      return json({basis:'paid_invoice_gross_only',currency_code:'USD',accounts:['USD'],mtd:{revenue:'0',expenses:null,profit:null},ytd:{revenue:'90071992547409.93'},invoices:{outstanding_total:'3.5'},jobs:{completed_6m:null},monthly:[]});
    }
    if(p.endsWith('/integrations')){
      if(integration==='error')return json({},503);if(integration==='malformed')return json({});
      return json({...integrations,integrations_health:webhooks==='normal'?health:[],webhooks_enabled:webhooks==='normal'});
    }
    if(p.endsWith('/webhooks'))return json(webhooks==='normal'?[webhook]:[]);
    if(p.endsWith('/memberships'))return json({data:[]});
    if(p.endsWith('/webhooks/deliveries')){
      if(delayHistory&&p.includes('/businesses/4/'))await new Promise(r=>setTimeout(r,450));
      if(deliveries==='error')return json({},503);if(deliveries==='empty')return json({deliveries:[],total:0,page:1});
      if(deliveries==='malformed')return json({});
      return json({deliveries:[{...delivery,webhook_url:p.includes('/businesses/5/')?'https://second-fixture.invalid':longUrl}],total:1,page:1});
    }
    if(p.endsWith('/webhooks/deliveries/1'))return receipt==='error'?json({},503):json({delivery:{...delivery,response_body:'Synthetic response',headers_sent:{'x-fixture':'synthetic'}}});
    if(p.endsWith('/config/versions'))return versions==='error'?json({},503):json({versions:[{version:1,created_at:'2030-01-01T12:00:00Z',config:{fixture:'one'}},{version:2,created_at:'2030-01-02T12:00:00Z',config:{fixture:'two'}}],total:2});
    if(p.endsWith('/promote/checklist'))return checklist==='error'?json({},503):json({promotable:false,checks:[{key:'fixture',status:'failed',detail:'Fixture check'}]});
    if(p.endsWith('/config/compare'))return compare==='error'?json({},503):json({from:{version:1},to:{version:2},diff:{added:[],removed:[],changed:[{key:'fixture',from:'one',to:'two'}]}});
    return json({error:'Unknown fixture read'},404);
   });
   await page.goto(origin+'/?lang='+lang);await page.waitForFunction(()=>typeof window.fixtureRoom==='function');
   const catalog=require('../src/locales/'+lang+'.json'),bat=page.locator('.bat-container'),bi=page.locator('.bi-container');
   const measured=async(container,label)=>{
     const b=await container.evaluate(el=>({page:document.documentElement.scrollWidth,w:innerWidth,controls:[...el.querySelectorAll('button,input:not([type=checkbox]),select')].map(x=>{const r=x.getBoundingClientRect();return {w:r.width,h:r.height,label:x.textContent||x.getAttribute('aria-label')};})}));
     assert.ok(b.page<=b.w,`${label} document overflow ${b.page}/${b.w}`);assert.ok(b.controls.every(c=>c.w>=44&&c.h>=44),`${label} touch targets ${JSON.stringify(b.controls.filter(c=>c.w<44||c.h<44))}`);
   };
   await bat.getByRole('alert').waitFor();assert.equal(await bat.locator('.bat-stats-grid').count(),0);
   overview='malformed';await Promise.all([page.waitForResponse(r=>r.url().endsWith('/analytics')),bat.getByRole('alert').getByRole('button').click()]);await bat.getByRole('alert').waitFor();
   overview='normal';await bat.getByRole('alert').getByRole('button').click();await bat.locator('.bat-stats-grid').waitFor();
   assert.ok((await bat.locator('dd').allTextContents()).includes('—'));assert.equal(await bat.getByText(catalog.businessAnalytics.noData,{exact:true}).count(),1);
   await measured(bat,'overview '+lang);
   await bat.getByRole('button',{name:catalog.businessAnalytics.invoiceRevenue,exact:true}).click();await bat.getByRole('alert').waitFor();
   invoice='malformed';await Promise.all([page.waitForResponse(r=>r.url().includes('view=invoice-revenue')),bat.getByRole('alert').getByRole('button').click()]);await bat.getByRole('alert').waitFor();
   invoice='normal';await bat.getByRole('alert').getByRole('button').click();await bat.getByRole('button',{name:'FIXTURE-1'}).waitFor();
   if(lang==='en')await bat.getByText('$90,071,992,547,409.93',{exact:true}).waitFor();
   await bat.getByLabel(catalog.helperEarningsV2.currency,{exact:true}).selectOption('JPY');
   await bat.getByLabel(catalog.helperEarningsV2.currency,{exact:true}).waitFor();
   if(lang==='en')await bat.getByText('¥12,345',{exact:true}).waitFor();
   await bat.getByRole('button',{name:catalog.helperEarningsV2.next,exact:true}).click();await bat.getByRole('button',{name:'FIXTURE-2'}).waitFor();
   assert.ok(calls.some(c=>c.search.includes('currencyCode=JPY')&&c.search.includes('offset=20')));
   await bat.getByRole('button',{name:'FIXTURE-2'}).click();assert.equal(await page.evaluate(()=>window.fixtureInvoices),true);
   await measured(bat,'invoice drillthrough '+lang);
   await page.evaluate(()=>window.fixtureRoom('integrations'));await bi.getByRole('alert').waitFor();
   assert.equal(await bi.locator('.bi-btn-primary').count(),0);assert.equal(await bi.locator('.bi-stripe-connect-card').count(),0);
   integration='malformed';await Promise.all([page.waitForResponse(r=>r.url().endsWith('/integrations')),bi.getByRole('alert').getByRole('button').click()]);await bi.getByRole('alert').waitFor();
   integration='normal';await bi.getByRole('alert').getByRole('button').click();await bi.locator('.bi-stripe-connect-card').waitFor();await bi.locator('.bi-empty').waitFor();
   // Connected/not connected only after authoritative fixture response.
   assert.equal(await bi.locator('.bi-stripe-connect-card .bi-btn-primary').count(),1);
   webhooks='normal';await page.evaluate(()=>window.fixtureRoom('analytics'));await bat.waitFor();await page.evaluate(()=>window.fixtureRoom('integrations'));await bi.locator('.bi-webhook-url').filter({hasText:'fixture-webhook.invalid'}).waitFor();
   await bi.locator('[data-track="ui.f5d8f073bf.4"]').click();await bi.locator('#bi-webhook-url').waitFor();await measured(bi,'add-webhook form '+lang);
   assert.ok(await bi.locator('.bi-event-checkboxes .bi-checkbox-label').first().evaluate(e=>e.getBoundingClientRect().height>=44));
   await bi.locator('[data-track="ui.f5d8f073bf.8"]').click();
   await bi.locator('[data-track="ui.f5d8f073bf.17"]').click();await bi.getByRole('alert').waitFor();
   deliveries='empty';await bi.getByRole('alert').getByRole('button').click();await bi.getByText(catalog.businessHub.integrations.deliveryEmpty,{exact:true}).waitFor();
   deliveries='normal';await bi.locator('.bi-delivery-filters select').nth(1).selectOption('failed');await bi.locator('button.bi-delivery-item').waitFor();
   await bi.locator('button.bi-delivery-item').click();await bi.getByRole('alert').waitFor();receipt='normal';await bi.getByRole('alert').getByRole('button').first().click();
   await bi.getByText('Synthetic response',{exact:true}).waitFor();assert.equal(await bi.locator('[data-track="ui.f5d8f073bf.23"]').count(),1); // do not replay
   await bi.locator('[data-track="ui.f5d8f073bf.22"]').click();
   await bi.locator('[data-track="ui.f5d8f073bf.26"]').first().click();await bi.getByRole('alert').waitFor();versions='normal';await bi.getByRole('alert').getByRole('button').click();await bi.locator('#bi-compare-from').waitFor();
   await bi.locator('#bi-compare-from').selectOption('1');await bi.locator('#bi-compare-to').selectOption('2');await bi.locator('[data-track="ui.f5d8f073bf.30"]').click();
   await bi.getByRole('alert').waitFor();compare='normal';await bi.getByRole('alert').getByRole('button').click();await bi.getByText(/~ fixture:/).waitFor();
   await bi.locator('[data-track="ui.f5d8f073bf.27"]').click();await bi.getByRole('alert').waitFor();checklist='normal';await bi.getByRole('alert').getByRole('button').click();await bi.getByText('Fixture check',{exact:true}).waitFor();
   await measured(bi,'integrations long diagnostic rows '+lang);
   // Tenant scope changes clear the local history, even if an old read arrives later.
   delayHistory=true;await Promise.all([page.waitForRequest(r=>r.url().includes('/businesses/4/webhooks/deliveries?')),bi.locator('.bi-delivery-filters select').nth(1).selectOption('delivered')]);
   await page.evaluate(()=>window.fixtureBusiness(5));await bi.locator('[data-track="ui.f5d8f073bf.17"]').waitFor();await bi.locator('[data-track="ui.f5d8f073bf.17"]').click();
   await bi.getByText('https://second-fixture.invalid',{exact:true}).waitFor();await page.waitForTimeout(550);assert.equal(await bi.locator('.bi-delivery-item').filter({hasText:longUrl}).count(),0);
   assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);await page.close();
  }
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
});
