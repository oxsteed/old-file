const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');

test('employee schedule week, availability, swaps and ledger preserve server-owned data and honest failure states', {timeout:90000}, async()=>{
  const root=path.resolve(__dirname,'..'), resources=Object.fromEntries(['en','ar'].map(lang=>[lang,require(`../src/locales/${lang}.json`)]));
  const mocks={
    '../../api/restaurants':`export const getMySchedule=async()=>window.schedule;export const acknowledgeMyShift=async(_id,id)=>{window.writes.push({type:'ack',id});return{acknowledgement_state:'acknowledged',acknowledged_at:new Date().toISOString()}};`,
    '../../api/axios':`export default {get:async(url,config)=>{if(url.includes('availability')){if(window.failAvailability)throw Error('fixture');return{data:{windows:window.windows,saved_at:new Date().toISOString()}}}if(url.includes('shift-ledger/mine'))return{data:{events:[{id:31,event_type:'clock_in',occurred_at:'2026-12-25T14:00:00Z',actor_role:'employee'}]}};if(url.includes('shift-ledger-disputes')){if(window.failDisputes)throw Error('fixture');return{data:{disputes:[]}}}if(url.includes('swap-targets')){if(window.failTargets)throw Error('fixture');return{data:{members:[{user_id:'emp2',name:'Fixture teammate'}]}}}if(url.includes('shift-swaps'))return{data:{requests:[]}};if(url.endsWith('/shifts'))return{data:[{...window.schedule[0],user_id:'emp1',status:'published'},{...window.schedule[1],user_id:'other',status:'published'}]};return{data:{}}},put:async(url,body)=>{window.writes.push({type:'put',url,body});window.windows=body.windows;if(window.failReadback)window.failAvailability=true;return{data:{saved_at:new Date().toISOString()}}},post:async(url,body)=>{window.writes.push({type:'post',url,body});return{data:{}}}};`,
    '../../context/AuthContext':`export const useAuth=()=>({user:{id:'emp1'}});`,
    './foodShared':`export const apiErrorMessage=(_error,fallback)=>fallback;export const formatMinorUnits=(cents,currency)=>new Intl.NumberFormat('en',{style:'currency',currency}).format(cents/100);`,
    'react-i18next':`export const useTranslation=()=>({t:window.translate,i18n:{language:window.lang}});`,
  };
  const result=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from'react';import{createRoot}from'react-dom/client';import{MemoryRouter}from'react-router-dom';
    import Schedule from './src/pages/food/RestaurantMySchedulePanel';import Availability from './src/pages/food/RestaurantAvailabilityPanel';import Swaps from './src/pages/food/RestaurantSwapsPanel';import Ledger from './src/pages/food/RestaurantShiftLedgerPanel';
    const resources=${JSON.stringify(resources)};let rev=0;const root=createRoot(document.getElementById('root'));window.lang='en';window.writes=[];window.windows=[];const iso=(delta)=>new Date(Date.now()+delta*86400000).toISOString().slice(0,10);
    window.schedule=[{id:1,shift_date:iso(1),start_time:'11:00',end_time:'17:00',location_name:'Main Street',timezone:'America/New_York',role_label:'Server',expected_hours:6,acknowledgement_state:'needs_acknowledgement',changed_after_publish:true},{id:2,shift_date:iso(10),start_time:'09:00',end_time:'15:00',location_name:'Main Street',timezone:'America/New_York',role_label:'Cook',expected_hours:6,acknowledgement_state:'acknowledged'}];
    window.render=(view='schedule',lang='en')=>{window.lang=lang;window.translate=(key,args={})=>{let text=key.split('.').reduce((o,k)=>o?.[k],resources[lang])||key;return typeof text==='string'?Object.entries(typeof args==='object'&&args?args:{}).reduce((s,[k,v])=>s.replaceAll('{{'+k+'}}',String(v)),text):key};const Panel={schedule:Schedule,availability:Availability,swaps:Swaps,ledger:Ledger}[view];root.render(<MemoryRouter key={++rev} initialEntries={['/restaurants/7/portal?store=71&tab='+view]}><div className="food-experience food-experience--workforce ep-root"><Panel restaurant={{id:7,business_id:42,selected_location_id:71,timezone:'America/New_York',currency_code:'USD'}}/></div></MemoryRouter>)};window.render();`},bundle:true,write:false,jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'workforce-fixture',setup(p){p.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
  const css=['src/styles/FoodExperience.css','src/styles/FoodWorkforceExperience.css','src/pages/food/RestaurantEmployeePortalPage.css','src/pages/food/RestaurantScheduleExperience.css'].map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n');
  const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(result.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--font-body:Arial,sans-serif;--color-bg:#f8f8f5;--color-surface:#fff;--color-text:#16213e;--color-text-muted:#465164;--color-border:#ced1d9;--color-action:#c2410c;--color-on-action:#fff;--color-action-hover:#9a3412}html.dark{--color-bg:#0a0f1a;--color-surface:#111827;--color-text:#f1f5f9;--color-text-muted:#dbe4ef;--color-border-strong:#374151;--tone-primary-bg:#492a1e;--tone-primary-fg:#fed7aa}*{box-sizing:border-box}body{margin:0;font-family:Arial,sans-serif;background:var(--color-bg);color:var(--color-text)}button,input,select{font:inherit}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}${css}</style><div id="root"></div><script type="module" src="/app.js"></script>`)}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
  try{
    browser=await chromium.launch({channel:'chrome',headless:true});
    const page=await browser.newPage({viewport:{width:390,height:860}}), errors=[];
    page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByText('Changed after publishing',{exact:true}).waitFor();
    await page.getByRole('button',{name:'I saw this shift'}).click();
    await page.getByText('Confirmed',{exact:true}).waitFor();
    assert.equal(await page.locator('.ep-week-day').count(),7);
    assert.equal(await page.locator('.ep-upcoming-shift').getByText('America/New_York',{exact:true}).count(),1);
    assert.match(await page.getByRole('link',{name:'My availability'}).getAttribute('href'),/store=71/);
    await page.getByRole('button',{name:'Show all 2'}).click();
    assert.equal(await page.locator('.ep-shift-row').count(),2);
    await page.getByRole('button',{name:'Week view'}).click();
    const firstWeekDate=await page.locator('.ep-week-date').first().innerText();
    await page.getByRole('button',{name:'Next week'}).click();
    assert.equal(await page.locator('.ep-week-day').count(),7);
    assert.notEqual(await page.locator('.ep-week-date').first().innerText(),firstWeekDate);
    await page.getByRole('button',{name:'Previous week'}).click();
    assert.equal(await page.locator('.ep-week-date').first().innerText(),firstWeekDate);
    assert.equal(await page.getByText('Confirmed',{exact:true}).count(),1,'acknowledgement remains after navigation');
    await page.evaluate(()=>{document.documentElement.dir='rtl';document.documentElement.className='dark';window.render('schedule','ar')});
    await page.locator('.ep-week-day').first().waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    await page.screenshot({path:path.join(os.tmpdir(),'oxsteed-workforce-schedule-ar.png'),fullPage:true});
    await page.evaluate(()=>{document.documentElement.dir='ltr';document.documentElement.className='';window.render('availability')});
    const monday=page.locator('section[aria-label="Monday"]');
    await monday.getByRole('button',{name:'Add hours'}).click();
    await monday.getByLabel('Start').fill('10:00');
    await monday.getByLabel('End').fill('16:00');
    await page.evaluate(()=>window.failReadback=true);
    await page.getByRole('button',{name:'Save availability'}).click();
    await page.getByText(/editing is paused/).waitFor();
    assert.equal(await page.getByRole('button',{name:'Save availability'}).count(),0);
    await page.evaluate(()=>{window.failReadback=false;window.failAvailability=false});
    await page.getByRole('button',{name:'Retry'}).click();
    await monday.getByRole('button',{name:'Add hours'}).waitFor();
    assert.equal(await monday.getByLabel('Start').inputValue(),'10:00');
    await page.evaluate(()=>{window.failTargets=true;window.render('swaps')});
    await page.getByRole('alert').first().waitFor();
    assert.equal(await page.getByRole('button',{name:'Request swap',exact:true}).count(),0);
    await page.evaluate(()=>{window.failTargets=false});
    await page.getByRole('button',{name:'Retry'}).click();
    await page.getByLabel('My shift').selectOption('1');
    assert.equal(await page.getByLabel('My shift').locator('option[value="2"]').count(),0);
    await page.getByLabel('Swap with').selectOption('emp2');
    await page.getByRole('button',{name:'Request swap',exact:true}).click();
    await page.getByText(/Swap request sent/).waitFor();
    await page.evaluate(()=>{window.failDisputes=true;window.render('ledger')});
    await page.getByText(/Could not load your disputes/).first().waitFor();
    assert.equal(await page.getByRole('button',{name:'Dispute',exact:true}).isDisabled(),true);
    await page.evaluate(()=>window.failDisputes=false);
    await page.getByRole('button',{name:'Retry'}).click();
    await page.getByRole('button',{name:'Dispute',exact:true}).click();
    await page.getByLabel('Tell your manager what happened').fill('Fixture correction');
    await page.getByRole('button',{name:'Send dispute'}).click();
    await page.getByText(/Dispute sent/).waitFor();
    const writes=await page.evaluate(()=>window.writes);
    assert.deepEqual(writes.find(x=>x.type==='put').body.windows,[{day_of_week:1,start_time:'10:00',end_time:'16:00'}]);
    assert.equal(writes.filter(x=>x.type==='ack').length,1);
    assert.equal(writes.filter(x=>x.type==='post').length,2);
    assert.deepEqual(errors,[]);
  }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
});
