const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname,'..');

test('food admin queue currencies, scoped detail race, denied refund and fraud review, analytics currencies and no writes', async () => {
 const api = `
 const delay=ms=>new Promise(r=>setTimeout(r,ms));
 const orders=[{id:1,restaurant_id:11,restaurant_name:'Alpha Bistro',total_cents:1234,currency_code:'USD',queue_number:7,fulfillment_type:'pickup',status:'completed',payment_status:'paid',created_at:'2026-01-01T12:00:00Z'},{id:2,restaurant_id:12,restaurant_name:'Beta Bistro',total_cents:1234,currency_code:'JPY',queue_number:8,fulfillment_type:'delivery',status:'accepted',payment_status:'paid'},{id:3,restaurant_id:13,restaurant_name:'Gamma Bistro',total_cents:1234,currency_code:'KWD',queue_number:9,fulfillment_type:'dine_in',status:'ready',payment_status:'paid'}];
 const get=async (url,o={})=>{
   window.reads.push({url,params:o.params||{}});
   if(url==='/api/admin/food-orders')return {data:{orders:orders.filter(r=>(!o.params.status||r.status===o.params.status)&&(!o.params.restaurant_id||String(r.restaurant_id)===o.params.restaurant_id)),total:orders.length}};
   if(url.startsWith('/api/admin/food-orders/')){const id=Number(url.split('/').pop());await delay(id===2?1200:80);if(id===2&&window.failB)throw Error('Fixture denied');return{data:{order:orders.find(r=>r.id===id),items:[]}};}
   if(url==='/food/admin/fraud-signals')return {data:{signals:[{id:1,signal_type:'velocity',severity:'warn',reviewed:false,restaurant_name:'Alpha Bistro'}],total:1}};
   if(url.endsWith('/reports/sales'))return {data:{currency:'USD',totals:{orders:1,revenue_cents:1234,refunds_cents:0,avg_ticket_cents:1234},currencies:[{currency:'USD',totals:{orders:1,revenue_cents:1234,refunds_cents:0,avg_ticket_cents:1234}},{currency:'JPY',totals:{orders:2,revenue_cents:1234,refunds_cents:0,avg_ticket_cents:617}},{currency:'KWD',totals:{orders:1,revenue_cents:1234,refunds_cents:0,avg_ticket_cents:1234}}]}};
   if(url==='/admin/restaurants/11')return {data:{restaurant:{id:11,display_name:'Alpha Bistro',business_name:'Alpha LLC',currency_code:'USD',status:'active'},support:{total:5,open_cases:2},wallets:{wallets:12,total_balance_cents:123456}}};
   if(url==='/admin/businesses/99')return {data:{business:{id:99,business_name:'Alpha Group',owner_id:'owner',is_active:true,restaurants:[{id:11,display_name:'Alpha Bistro',status:'active',is_verified:true}],recent_jobs:[]}}};
   if(url==='/admin/businesses/99/restaurant-pay-runs')return {data:{payRuns:[{id:1,restaurant_name:'Alpha Bistro',status:'finalized',totals:{total_pay_cents:1234,currency:'JPY'}}],total:1}};
   if(url==='/admin/super/restaurant-credit/overview')return {data:{wallets:[{restaurantId:11,currencyCode:'USD',balanceCents:1234}],restaurants:[{id:11,walletCount:2}]}};
   if(url==='/admin/restaurants/support/metrics')return {data:{metrics:{by_restaurant:[]}}};
   if(url==='/admin/food-orders')return {data:{orders:[orders[0]],total:1}};
   if(url==='/admin/featured-placements/featured')return {data:{items:[]}};
   if(url==='/admin/featured-placements')return {data:{items:o.params?.status==='requested'?[{id:88,status:'requested',business_name:'Alpha Group',restaurants:[{id:11,name:'Alpha Bistro'}]}]:[]}};
   if(url==='/admin/restaurants')return {data:{restaurants:[{id:11,display_name:'Alpha Bistro',currency_code:'USD',business_name:'Alpha LLC',status:'active',open_support_cases:2}],total:1}};
   throw Error('Unexpected fixture read '+url);
 };
 const post=async(url,body)=>{window.writes++;window.writeLog.push({url,body});if(window.allowVerify && url==='/admin/restaurants/11/verify')return {status:202,data:{}};throw Error('No fixture writes allowed')};
 export default {get,post};
 `;
 const mocks={
  axios:api,'../../lib/adminApi':api,'../../../lib/adminApi':api,'../lib/adminApi':api,
  '../lib/GrantGuard':"export const useHasGrant=(name)=>({allowed:window.grants.includes(name),loading:false});",
  '../lib/adminActionStepup':"export const collectAdminActionStepup=async()=>{window.writes++;throw Error('No stepup in read fixture');};",
  '../../api/csrfToken':"export const getCsrfToken=()=>null;",
  '../lib/formatters':"export const adminDateTime=(v)=>v||'—';export const adminMoney=(v,c)=>new Intl.NumberFormat('en',{style:'currency',currency:c}).format(v);",
  '../lib/AdminErrorState':"export default function ErrorState({message,onRetry}){return <div role='alert'>{message}<button onClick={onRetry}>Retry</button></div>}",
  '../lib/RsdPager':"export default ()=>null;export const serverErrorMessage=(e,f)=>e?.message||f;",
  'react-i18next':`const t=(key,o={},third={})=>{let v=key.split('.').reduce((a,b)=>a?.[b],window.catalog);let opt=typeof o==='string'?third:o;return String(v??(typeof o==='string'?o:opt.defaultValue??key)).replace(/{{(.*?)}}/g,(_,x)=>opt[x.trim()]??'');};export const useTranslation=()=>({t,i18n:{language:'en'}});`,
 };
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route,Link} from 'react-router-dom';import Orders from './src/admin/pages/AdminFoodOrders';import Detail from './src/admin/pages/AdminFoodOrderDetail';import Fraud from './src/admin/pages/FoodFraudSignals';import Analytics from './src/admin/pages/RestaurantAnalytics';import Restaurants from './src/admin/pages/AdminRestaurants';import Restaurant from './src/admin/pages/AdminRestaurantDetail';import Featured from './src/admin/pages/super/FeaturedPlacementReview';import Business360 from './src/admin/pages/Business360';createRoot(document.getElementById('root')).render(<BrowserRouter><nav><Link to="/admin/food-orders/1">Fixture A</Link> <Link to="/admin/food-orders/2">Fixture B</Link> <Link to="/admin/food-orders/3">Fixture C</Link></nav><Routes><Route path="/admin/food-orders" element={<Orders/>}/><Route path="/admin/food-orders/:id" element={<Detail/>}/><Route path="/fraud" element={<Fraud/>}/><Route path="/analytics" element={<Analytics/>}/><Route path="/admin/restaurants" element={<Restaurants/>}/><Route path="/admin/restaurants/:id" element={<Restaurant/>}/><Route path="/featured" element={<Featured/>}/><Route path="/business/:businessId" element={<Business360/>}/></Routes></BrowserRouter>);`},bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));b.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}));}}]});
 const css=['src/index.css','src/styles/FoodExperience.css','src/styles/AdminRestaurantExperience.css','src/admin/pages/FoodAdminOperations.css'].map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n');
 const catalog=JSON.parse(fs.readFileSync(path.join(root,'src/locales/en.json'),'utf8'));
 const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents);return;}const params=new URL(req.url,'http://localhost').searchParams;res.setHeader('Content-Type','text/html');res.end(`<html class="${params.get('theme')==='dark'?'dark':''}" data-theme="${params.get('theme')||'light'}" dir="${params.has('rtl')?'rtl':'ltr'}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};window.grants=${JSON.stringify(params.has('write')?['manage_financials','issue_refunds']:[])};window.writes=0;window.writeLog=[];window.allowVerify=false;window.reads=[];window.failB=false;</script><script type="module" src="/app.js"></script></body></html>`);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser;
 try {
  browser=await chromium.launch({headless:true,channel:'chrome'});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.on('pageerror',err=>console.error('fixture pageerror',err.message));
  const base='http://127.0.0.1:'+server.address().port;
  await page.goto(base+'/admin/food-orders');
  await page.getByText('Alpha Bistro',{exact:true}).waitFor();
  const queue=page.locator('.afood-order-table');
  assert.match(await queue.innerText(),/\$12\.34/);
  assert.match(await queue.innerText(),/JPY/);
  assert.match(await queue.innerText(),/KWD/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:'/tmp/admin-food-queue-mobile.png',fullPage:true});
  await page.getByLabel('Filter by status').selectOption('ready');
  await page.getByText('Gamma Bistro',{exact:true}).waitFor();
  assert.equal(await page.getByText('Alpha Bistro',{exact:true}).count(),0);
  await page.getByRole('link',{name:'Fixture A'}).click();
  await page.getByRole('heading',{name:'Order #1'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Issue refund',exact:true}).count(),0);
  await page.evaluate(()=>window.failB=true);
  await page.getByRole('link',{name:'Fixture B'}).click();
  await page.waitForURL('**/admin/food-orders/2');
  await page.getByRole('heading',{name:'Order #1'}).waitFor({state:'detached',timeout:600});
  await page.getByRole('link',{name:'Fixture C'}).click();
  await page.getByRole('heading',{name:'Order #3'}).waitFor();
  await page.waitForTimeout(1400);
  assert.equal(await page.getByRole('heading',{name:'Order #3'}).count(),1);
  await page.getByRole('link',{name:'Fixture B'}).click();
  await page.getByRole('heading',{name:'Order not found'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Issue refund',exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.writes),0);
  await page.goto(base+'/admin/food-orders/1?write');
  await page.getByRole('button',{name:'Issue refund',exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.writes),0);
  await page.goto(base+'/fraud');
  await page.getByText('velocity',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Mark reviewed'}).count(),0);
  await page.goto(base+'/fraud?write');
  await page.getByRole('button',{name:'Mark reviewed'}).waitFor();
  assert.equal(await page.evaluate(()=>window.writes),0);
  await page.goto(base+'/analytics');
  await page.getByLabel('Restaurant ids, comma separated').fill('11');
  await page.getByRole('button',{name:'Compare'}).click();
  await page.locator('.afood-report-table tbody tr').first().waitFor();
  assert.equal(await page.locator('.afood-report-table tbody tr').count(),3);
  assert.match(await page.locator('.afood-report-table').innerText(),/JPY/);
  assert.match(await page.locator('.afood-report-table').innerText(),/KWD/);
  await page.goto(base+'/admin/restaurants/11');
  await page.getByRole('heading',{name:'Alpha Bistro'}).waitFor();
  assert.match(await page.locator('.afood-summary-grid').innerText(),/12 wallets/);
  assert.doesNotMatch(await page.locator('.afood-summary-grid').innerText(),/123,456/);
  assert.equal(await page.evaluate(()=>window.writes),0);
  await page.goto(base+'/featured');
  await page.getByText('Alpha Group',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Approve',exact:true}).click();
  await page.locator('dialog[open]').waitFor();
  assert.equal(await page.locator('[data-featured-close]').evaluate(el=>document.activeElement===el),true);
  await page.keyboard.press('Escape');
  await page.locator('dialog').waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>window.writes),0);
  await page.goto(base+'/business/99');
  await page.getByRole('button',{name:/Restaurants/}).click();
  await page.locator('.afood-business-restaurant').waitFor();
  assert.match(await page.locator('.afood-business-restaurant').innerText(),/2 wallets/);
  assert.doesNotMatch(await page.locator('.afood-business-restaurant .afood-summary-grid > div').nth(1).innerText(),/\$12\.34 USD/);
  assert.equal(await page.evaluate(()=>window.writes),0);
  await page.goto(base+'/admin/food-orders?theme=dark&rtl');
  await page.getByText('Alpha Bistro',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(await page.locator('.afood-page').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(10, 15, 26)');
  await page.screenshot({path:'/tmp/admin-food-queue-dark-rtl.png',fullPage:true});
  // Exercise the actual confirmation dialog with synthetic API only. Cancel
  // and first click do not mutate; explicit confirmation carries exact id/body.
  await page.goto(base+'/admin/restaurants/11');
  await page.getByRole('heading',{name:'Alpha Bistro'}).waitFor();
  const verifyLabel=catalog.adminRestaurantDetail.verify;
  const verify=page.getByRole('button',{name:verifyLabel,exact:true});
  await verify.click();
  await page.getByRole('dialog').waitFor();
  assert.equal(await page.evaluate(()=>window.writes),0);
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>window.writes),0);
  await page.evaluate(()=>window.allowVerify=true);
  await verify.click();
  await page.getByRole('dialog').getByRole('button',{name:verifyLabel,exact:true}).click();
  await page.waitForFunction(()=>window.writes===1);
  assert.deepEqual(await page.evaluate(()=>window.writeLog),[{url:'/admin/restaurants/11/verify',body:{verified:true}}]);

 } finally { await browser?.close();await new Promise(r=>server.close(r)); }
});
