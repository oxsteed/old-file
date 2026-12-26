const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const {build} = require('esbuild');
const {chromium} = require('playwright-core');

test('POS tenant, shift, category and ticket stay visible; review uses server quote on mobile', {timeout:90000}, async () => {
  const root=path.resolve(__dirname,'..');
  const locales=Object.fromEntries(['en','ar'].map(lang=>[lang,require(`../src/locales/${lang}.json`)]));
  const mocks={
    '../../api/axios': `const api={interceptors:{request:{use:()=>1,eject:()=>{}}},get:async url=>{
      if(url.includes('/shifts'))return {data:{shifts:[{id:21,status:'open',is_mine:true,location_id:7,opened_at:'2026-12-25T10:15:00Z'}]}};
      if(url.includes('/bootstrap'))return {data:{membership:{canManage:!window.restricted,permissions:window.restricted?[]:['pos.use']}}};
      if(url.includes('/discounts'))return {data:{discounts:[]}};return {data:{}};
    },post:async(url,body)=>{window.writes.push({url,body});if(url.endsWith('/pos/orders'))return{data:{order:{id:42,queue_number:18,client_order_id:body.client_order_id,subtotal_cents:1200,tax_cents:150,service_fee_cents:100,tip_cents:0,total_cents:1450}}};if(url.includes('/payments'))return{data:{ok:true}};if(url.endsWith('/staff-session'))return {data:{token:'synthetic-session',expiresAt:new Date(Date.now()+3600000).toISOString(),staff:{label:'Fixture staff'}}};return {data:{}}},delete:async()=>({data:{}})};export default api;`,
    '../../api/food': `export const getFoodRestaurant=async()=>{if(window.menuReadFailed)throw Error('synthetic outage');return {restaurant:{id:3,display_name:'Fixture Kitchen',currency_code:'USD'},location:{id:7,name:'Main Street'},categories:[{id:1,name:'Mains'},{id:2,name:'Drinks'}],items:[{id:11,name:'Fixture chicken',category_id:1,price_cents:1200,is_available:true},{id:12,name:'Fixture salad',category_id:1,price_cents:500,is_available:false},{id:13,name:'Fixture juice',category_id:2,price_cents:400,is_available:true}]}};export const listRestaurantTables=async()=>({tables:[{id:8,name:'T4',capacity:4,status:'active'}]});export const formatFoodMoney=(value,currency='USD')=>new Intl.NumberFormat('en',{style:'currency',currency}).format(Number(value||0)/100);export const updateFoodMenuItem=async()=>({});`,
    './usePosSync': `export const isNetworkFailure=()=>false;export const usePosSync=()=>({degraded:false,failedOperations:0,pendingOperations:0,outboxCount:0,reportFailedOperation(){},queueOfflineCashCheckout(){return false}});`,
    '../../api/restaurantDisplaySocket':'export const subscribeRestaurantDisplay=()=>()=>{};',
    '../../components/PageShell':'export default ({children})=>children;',
    '../../components/EmptyState':'export default ({title})=><p>{title}</p>;',
    './OxSteedIcon':'export default ()=>null;',
    'react-hot-toast':'const toast=()=>{};toast.error=()=>{};toast.success=()=>{};export default toast;',
    'react-i18next':'export const useTranslation=()=>({t:window.translate});',
  };
  const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route}from'react-router-dom';import POS from './src/pages/food/RestaurantPOSPage.jsx';
  const locales=${JSON.stringify(locales)};let rev=0;const root=createRoot(document.getElementById('root'));window.writes=[];window.render=(lang='en')=>{window.translate=(key,opts)=>{const value=key.split('.').reduce((o,k)=>o?.[k],locales[lang]);let text=typeof value==='string'?value:typeof opts==='string'?opts:opts?.defaultValue||key;for(const [k,v] of Object.entries(typeof opts==='object'&&opts?opts:{}))text=text.replaceAll('{{'+k+'}}',String(v));return text};root.render(<MemoryRouter key={++rev} initialEntries={['/restaurants/pos/3']}><Routes><Route path="/restaurants/pos/:restaurantId" element={<POS/>}/></Routes></MemoryRouter>)};window.render();`},bundle:true,write:false,jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'pos-fixtures',setup(p){p.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
  const css=['src/styles/FoodPages.css','src/styles/FoodExperience.css','src/styles/FoodDeviceExperience.css','src/components/TenantIdentity.css','src/pages/food/RestaurantPOSExperience.css'].map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n');
  const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--font-body:Arial,sans-serif;--color-action:#c2410c;--color-on-action:#fff;--color-action-hover:#9a3412;--color-text:#16213e;--color-text-muted:#465164;--color-bg:#f8f8f5;--color-surface:#fff;--color-border:#d8d9d8;--color-border-strong:#c0c5cd}*{box-sizing:border-box}html.dark{--color-bg:#0a0f1a;--color-surface:#182333;--color-text:#f8fafc;--color-text-muted:#dbe4ef;--color-border:#344156;--color-border-strong:#546176;--tone-primary-bg:#492a1e;--tone-primary-fg:#fed7aa}body{margin:0;font-family:Arial,sans-serif}button,input,select{font:inherit}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}${css}</style><div id="root"></div><script type="module" src="/app.js"></script>`)}});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
  try{
    browser=await chromium.launch({channel:'chrome',headless:true});
    const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
    page.on('pageerror',err=>errors.push(err.message));page.setDefaultTimeout(10000);
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByRole('heading',{name:'Fixture Kitchen',exact:true}).waitFor();
    await page.getByText('Main Street',{exact:true}).waitFor();
    await page.getByText(locales.en.food.pos.shiftOpen,{exact:true}).waitFor();
    assert.equal(await page.locator('.fd-pos-item').count(),3);
    await page.getByRole('button',{name:'Drinks',exact:true}).click();
    assert.equal(await page.locator('.fd-pos-item').count(),1);
    await page.getByRole('button',{name:locales.en.food.pos.allItems,exact:true}).click();
    assert.equal(await page.locator('.fd-pos-item').count(),3);
    assert.equal(await page.locator('.fd-pos-item').filter({hasText:'Fixture salad'}).isDisabled(),true);
    await page.locator('.fd-pos-item').filter({hasText:'Fixture chicken'}).click();
    await page.locator('.fd-pos-ticket').getByText('Fixture chicken',{exact:true}).waitFor();
    assert.equal(await page.locator('.fd-pos-item').first().evaluate(e=>e.getBoundingClientRect().height>=56),true);
    await page.screenshot({path:path.join(os.tmpdir(),'oxsteed-pos-desktop-fixture.png'),fullPage:true});
    await page.setViewportSize({width:390,height:850});
    assert.equal(await page.locator('#fd-pos-ticket').isVisible(),true);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    await page.locator('.fd-pos-mobile-ticket').click();
    await page.getByRole('button',{name:locales.en.food.pos.payNow,exact:true}).click();
    const payment=page.getByRole('dialog',{name:locales.en.food.pos.payment});
    await payment.waitFor();
    await payment.getByRole('button',{name:locales.en.food.pos.reviewPayment,exact:true}).click();
    await payment.getByText('$14.50',{exact:true}).first().waitFor();
    assert.equal(await page.evaluate(()=>window.writes.filter(x=>x.url.endsWith('/pos/orders')).length),1);
    await payment.getByRole('button',{name:locales.en.food.pos.confirmPay,exact:true}).click();
    await payment.waitFor({state:'detached'});
    const writes=await page.evaluate(()=>window.writes);
    const order=writes.find(x=>x.url.endsWith('/pos/orders'));
    const tender=writes.find(x=>x.url.endsWith('/payments'));
    assert.equal(order.body.shift_id,21);assert.equal(order.body.location_id,7);
    assert.equal(tender.body.amountCents,1450);assert.equal(tender.body.idempotencyKey,`pos-payment:${order.body.client_order_id}`);
    await page.evaluate(()=>{document.documentElement.dir='rtl';document.documentElement.className='dark';window.render('ar')});
    await page.getByRole('heading',{name:'Fixture Kitchen',exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
    await page.locator('.fd-pos-item').filter({hasText:'Fixture juice'}).click();
    await page.screenshot({path:path.join(os.tmpdir(),'oxsteed-pos-ar-mobile-fixture.png'),fullPage:true});
    await page.evaluate(()=>{window.restricted=true;window.render('en')});
    await page.getByRole('heading',{name:'Fixture Kitchen',exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:locales.en.food.pos.payNow,exact:true}).isDisabled(),true);
    assert.deepEqual(errors,[]);
  }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
});
