const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const postcss=require('postcss'),tailwind=require('@tailwindcss/postcss');

test('Mounted calendar components: ordinary synthetic booking, retries, scoped views and mobile/RTL controls',{timeout:120000},async()=>{
 const root=path.resolve(__dirname,'..'),outdir='/tmp/ox-bh-calendar-components-fixture';
 const hub=fs.readFileSync(path.join(root,'src/pages/BusinessHubPage.jsx'),'utf8');
 for(const mounted of ['<AppointmentCalendarView','<BusinessCalendarView','<WaitlistManager'])assert.ok(hub.includes(mounted));
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
 import React,{useState} from 'react';import{createRoot}from'react-dom/client';import i18n from'i18next';import{I18nextProvider}from'react-i18next';import{Toaster}from'react-hot-toast';
 import{AppointmentCalendarView}from'./src/components/businessHub/AppointmentCalendarView';import{WaitlistManager}from'./src/components/businessHub/WaitlistManager';import BusinessCalendarView from'./src/components/calendar/BusinessCalendarView';import './src/styles/BusinessHubPage.css';
 const lang=new URLSearchParams(location.search).get('lang')||'en';document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.dataset.theme=lang==='ar'?'dark':'light';document.documentElement.classList.toggle('dark',lang==='ar');
 function Fixture(){const [businessId,setBusiness]=useState(4),[manage,setManage]=useState(true);window.fixtureBusiness=setBusiness;window.fixtureManage=setManage;return <main className="bh-page"><div className="bh-calendar-panel"><AppointmentCalendarView key={businessId} businessId={businessId} currency="EUR" timezone="UTC"/></div><div className="bh-calendar-panel"><BusinessCalendarView bizId={businessId} canManage={manage} timezone="UTC"/></div><div className="bh-calendar-panel"><WaitlistManager businessId={businessId}/></div><Toaster/></main>}
 fetch('/lang/'+lang+'.json').then(r=>r.json()).then(resources=>i18n.init({lng:lang,resources:{[lang]:resources},interpolation:{escapeValue:false}})).then(()=>createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><Fixture/></I18nextProvider>));
 `},bundle:true,write:false,jsx:'automatic',format:'esm',outdir,entryNames:'main',loader:{'.css':'css','.js':'jsx','.svg':'dataurl','.png':'dataurl','.webp':'dataurl','.woff2':'dataurl'},define:{'import.meta.env':'{}'},
 plugins:[{name:'fixture-api-only',setup(p){
   p.onResolve({filter:/\/axios$/},()=>({path:'mock-axios',namespace:'fixture'}));
   p.onResolve({filter:/^(\.\.\/)+i18n$/},()=>({path:'i18n',namespace:'fixture'}));
   p.onResolve({filter:/\/PrefetchLink$/},()=>({path:'prefetch',namespace:'fixture'}));
   p.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'jsx',resolveDir:root,contents:a.path==='prefetch'?`export default function PrefetchLink({to,children,...rest}){return <a href={to} {...rest}>{children}</a>}`:a.path==='i18n'?`import i18n from'i18next';export default i18n;export const LANGUAGES=[];export const detectInitialLanguage=()=>document.documentElement.lang||'en';export const ensureLanguageLoaded=async()=>{};`:`
   async function request(method,path,body,config={}){const u=new URL('/api'+path,location.origin);for(const [k,v]of Object.entries(config.params||{}))u.searchParams.set(k,v);const res=await fetch(u,{method,signal:config.signal,headers:{'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});const data=await res.json();if(!res.ok){const e=new Error('fixture error');e.response={data,status:res.status};throw e;}return {data};}
   export default {get:(p,c)=>request('GET',p,undefined,c),post:(p,b,c)=>request('POST',p,b,c),put:(p,b,c)=>request('PUT',p,b,c),delete:(p,c)=>request('DELETE',p,undefined,c)};
   `}));
 }}]});
 const theme=(await postcss([tailwind({base:root,optimize:false})]).process(fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./components/businessHub/**/*.jsx";\n@source "./components/calendar/BusinessCalendarView.jsx";'),{from:path.join(root,'src/index.css')})).css;
 const files=new Map(bundle.outputFiles.map(f=>['/'+path.relative(outdir,f.path),f.contents]));
 const server=http.createServer((req,res)=>{
  const p=new URL(req.url,'http://localhost').pathname;
  if(files.has(p)){res.writeHead(200,{'Content-Type':p.endsWith('.css')?'text/css':'text/javascript'});return res.end(files.get(p));}
  if(p==='/theme.css'){res.writeHead(200,{'Content-Type':'text/css'});return res.end(theme);}
  if(/^\/lang\/(en|ar)\.json$/.test(p)){const lang=path.basename(p,'.json');res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({translation:JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json'))),common:JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'common.json'))),attention:JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'attention.json')))}));}
  if(p==='/'){res.writeHead(200,{'Content-Type':'text/html'});return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/main.css"><div id="root"></div><script type="module" src="/main.js"></script>');}
  res.writeHead(404);res.end();
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try {
  browser=await chromium.launch({channel:'chrome',headless:true});
  for(const [lang,width] of [['en',1100],['ar',320]]){
   const page=await browser.newPage({viewport:{width,height:900}}),errors=[],writes=[],calls=[];
   page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(12000);
   let failWaitlist=true,failEvents=true,failAppointments=true,created=false,notified=false,delayWaitlist=false,delayEvents=false,eventCreated=false;
   const now=new Date(),today=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate(),10)),end=new Date(today.getTime()+3600000);
   const apt={id:11,service_id:1,service_name:'Fixture standard service',customer_name:'Synthetic customer',status:'confirmed',payment_status:'paid',start_time:today.toISOString(),end_time:end.toISOString(),final_price_cents:2500,currency_code:'EUR',staff_id:'fixture-staff'};
   const event={id:'event_77',raw_id:77,kind:'event',title:'Fixture team event',category:'team_meeting',status:'scheduled',starts_at:today.toISOString(),ends_at:end.toISOString(),location:'Fixture office'};
   const perms={all:true,canManageAll:true,canManageSelf:true,canCreate:true,canRecordPayment:true,userId:'fixture-staff'};
   await page.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url()),p=url.pathname,m=request.method();
    if(url.origin!==origin)return route.abort();if(!p.startsWith('/api/'))return route.continue();
    calls.push({p,m,query:url.search});
    const json=(data,status=200)=>route.fulfill({status,json:data});
    if(m!=='GET'){
      const body=request.postDataJSON();writes.push({p,m,body});
      if(p.endsWith('/appointments/staff-create')){created=true;return json({id:99});}
      if(p.endsWith('/appointments/99/status'))return json({error:'Synthetic confirmation unavailable'},503);
      if(p.endsWith('/waitlist/22')){notified=true;return json({});}
      if(p.endsWith('/calendar/events')&&m==='POST'){eventCreated=true;return json({event:{id:88}});}
      return json({error:'Unexpected synthetic write'},403);
    }
    if(p.endsWith('/services/1/calculate-price'))return json({final_price_cents:3000});
    if(p.endsWith('/services'))return json([{id:1,name:'Fixture standard service',duration_minutes:60,base_price_cents:2500,staff:[]}]);
    if(p.endsWith('/appointments/calendar'))return failAppointments?json({error:'Synthetic unavailable'},503):json({appointments:[apt,...(created?[{...apt,id:99,customer_name:'New fixture customer',status:'pending'}]:[])],permissions:perms});
    if(p.endsWith('/calendar')){
      if(p.includes('/businesses/4/')&&delayEvents){await new Promise(r=>setTimeout(r,500));}
      return failEvents?json({error:'Synthetic unavailable'},503):json({events:p.includes('/businesses/5/')?[{...event,title:'Second business event'}]:[event,...(eventCreated?[{...event,id:'event_88',raw_id:88,title:'New fixture event'}]:[])],appointments:[]});
    }
    if(p.endsWith('/waitlist')){
      if(p.includes('/businesses/4/')&&delayWaitlist)await new Promise(r=>setTimeout(r,500));
      return failWaitlist?json({error:'Synthetic unavailable'},503):json(p.includes('/businesses/5/')?[{id:23,customer_name:'Second business customer',status:url.searchParams.get('status')}]:url.searchParams.get('status')==='waiting'&&!notified?[{id:22,customer_name:'Waitlist fixture',status:'waiting',service_name:'Fixture standard service'}]:[]);
    }
    if(p.endsWith('/matches'))return json({candidates:[]});
    return json({error:'Unexpected synthetic read'},404);
   });
   await page.goto(origin+'/?lang='+lang);const copy=require('../src/locales/'+lang+'.json');
   const acv=page.locator('.acv-container'),bcv=page.locator('.bcv-root'),wait=page.locator('.bh-waitlist');
   await acv.getByRole('alert').waitFor();await bcv.getByRole('alert').waitFor();await wait.getByRole('alert').waitFor();
   assert.equal(await wait.locator('.bh-waitlist-list').count(),0);
   failWaitlist=failEvents=failAppointments=false;
   const eventReadsBeforeRetry=calls.filter(c=>c.p.endsWith('/calendar')&&!c.p.endsWith('/appointments/calendar')).length;
   await acv.getByRole('alert').getByRole('button').click();await acv.locator('.acv-day-apt-badge').first().waitFor();
   assert.equal(calls.filter(c=>c.p.endsWith('/calendar')&&!c.p.endsWith('/appointments/calendar')).length,eventReadsBeforeRetry,'appointment read retry must not refresh unrelated internal calendar');
   await bcv.getByRole('alert').getByRole('button').click();await wait.getByRole('alert').getByRole('button').click();
   await acv.locator('.acv-day-apt-badge').first().waitFor();await bcv.locator('.bcv-event-chip').first().waitFor();await wait.getByText('Waitlist fixture').waitFor();
   const bounds=await page.evaluate(()=>({body:document.documentElement.scrollWidth,width:innerWidth,nav:[...document.querySelectorAll('.acv-nav-btn')].map(el=>{const r=el.getBoundingClientRect();return {width:r.width,height:r.height,left:r.left,right:r.right};})}));
   assert.ok(bounds.body<=bounds.width,'calendar does not overflow document');for(const b of bounds.nav){assert.ok(b.width>=44&&b.height>=44&&b.left>=0&&b.right<=width);}
   const grid=acv.locator('.acv-grid-scroll');if(width===320){assert.ok(await grid.evaluate(el=>el.scrollWidth>el.clientWidth));await grid.focus();assert.ok(await grid.evaluate(el=>document.activeElement===el));}
   for(const control of [wait.locator('.bh-waitlist-btn').first(),bcv.locator('.bcv-day-add').first(),acv.locator('.acv-day-apt-badge').first(),acv.locator('.acv-day-select').first()])assert.ok(await control.evaluate(el=>el.getBoundingClientRect().height>=44&&el.getBoundingClientRect().width>=44));
   if(process.env.OXSTEED_CALENDAR_SCREENSHOTS){fs.mkdirSync(process.env.OXSTEED_CALENDAR_SCREENSHOTS,{recursive:true});await page.screenshot({path:path.join(process.env.OXSTEED_CALENDAR_SCREENSHOTS,`calendar-${lang}-${width}.png`),fullPage:true});}
   await acv.locator('.acv-btn-primary').click();const dialog=page.getByRole('dialog');await dialog.waitFor({state:'visible'});
   const service=dialog.locator('select').first();assert.ok((await service.textContent()).includes('€')||(await service.textContent()).includes('EUR'));
   await service.selectOption('1');await dialog.locator('input[type=text]').fill('New fixture customer');
   await page.keyboard.press('Escape');const confirm=page.getByRole('alertdialog');await confirm.waitFor();await confirm.getByRole('button').first().click();await confirm.waitFor({state:'detached'});
   await dialog.locator('button[type=submit]').click();await dialog.waitFor({state:'detached'});
   await page.getByText(`${copy.businessAppointments.appointmentCreated}. ${copy.businessAppointments.updateFailed}`,{exact:true}).waitFor();
   await acv.locator('.acv-day-apt-badge').first().waitFor();
   assert.deepEqual(writes.slice(0,2).map(w=>[w.p,w.m]),[['/api/businesses/4/appointments/staff-create','POST'],['/api/businesses/4/appointments/99/status','PUT']]);
   assert.equal(writes[0].body.base_price_cents,3000);assert.equal(writes[0].body.customer_name,'New fixture customer');assert.equal(writes[1].body.status,'confirmed');
   assert.equal(writes.filter(w=>w.p.endsWith('/staff-create')).length,1);
   await wait.locator('.bh-waitlist-btn').first().click();await wait.locator('.bh-waitlist-list').waitFor({state:'detached'});
   assert.deepEqual(writes.at(-1),{p:'/api/businesses/4/waitlist/22',m:'PUT',body:{status:'notified'}});
   await bcv.getByRole('button',{name:/Fixture team event/}).click();await dialog.waitFor();assert.equal(await dialog.locator('input').first().inputValue(),'Fixture team event');
   await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
   await bcv.locator('.bcv-toolbar-right .bcv-btn.primary').click();await dialog.waitFor();await dialog.locator('input').first().fill('New fixture event');
   await dialog.locator('.bcv-btn.primary').click();await dialog.waitFor({state:'detached'});
   const eventWrite=writes.find(w=>w.p.endsWith('/calendar/events'));assert.equal(eventWrite.body.title,'New fixture event');assert.equal(eventWrite.body.category,'team_meeting');
   assert.ok(Date.parse(eventWrite.body.ends_at)>Date.parse(eventWrite.body.starts_at));await bcv.getByText('New fixture event').waitFor();
   await page.evaluate(()=>window.fixtureManage(false));await bcv.locator('.bcv-day-add').first().waitFor({state:'detached'});assert.equal(await bcv.locator('.bcv-day-add').count(),0);
   await bcv.getByRole('button',{name:/Fixture team event/}).click();await dialog.waitFor();assert.equal(await dialog.locator('input').first().isDisabled(),true);assert.equal(await dialog.locator('.bcv-btn.primary').count(),0);await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
   delayEvents=delayWaitlist=true;
   await wait.locator('.bh-waitlist-filter').nth(1).click();
   await bcv.locator('.bcv-toolbar-nav button').last().click();
   await page.evaluate(()=>window.fixtureBusiness(5));
   await wait.getByText('Second business customer').waitFor();await bcv.getByText('Second business event').waitFor();
   await page.waitForTimeout(600);assert.equal(await wait.getByText('Waitlist fixture').count(),0);assert.equal(await bcv.getByText('Fixture team event',{exact:true}).count(),0);
   assert.deepEqual(errors,[]);await page.close();
  }
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
});
