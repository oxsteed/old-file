const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const exportsList=[...fs.readFileSync(path.join(root,'src/api/food.js'),'utf8').matchAll(/export (?:const|function) (\w+)/g)].map(m=>m[1]);
const foodMock=exportsList.map(name=>name==='formatFoodMoney'?`export const ${name}=(n,c='USD')=>new Intl.NumberFormat('en',{style:'currency',currency:c}).format(Number(n||0)/100);`:`export const ${name}=(...args)=>window.food('${name}',args);`).join('\n');
const catalogs=Object.fromEntries(['en','es','fr','ht','ar'].map(l=>[l,{translation:JSON.parse(fs.readFileSync(path.join(root,`src/locales/${l}.json`))),common:JSON.parse(fs.readFileSync(path.join(root,`src/i18n/locales/${l}/common.json`)))}]));
const fixture=`
import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route}from'react-router-dom';import i18n from'i18next';import{initReactI18next}from'react-i18next';import Kitchen from'./src/pages/food/FoodKitchenPage';import Queue from'./src/pages/food/FoodQueueBoardPage';import Kiosk from'./src/pages/food/FoodKioskPage';import * as storage from'./src/restaurantScreens/storage';import{createScreenSync}from'./src/restaurantScreens/syncClient';
i18n.use(initReactI18next).init({lng:'en',resources:window.catalogs,interpolation:{escapeValue:false}});window.i18n=i18n;window.storage=storage;window.createScreenSync=createScreenSync;const root=createRoot(document.getElementById('root'));window.render=(route)=>root.render(<MemoryRouter key={route+Date.now()} initialEntries={[route]}><Routes><Route path='/restaurants/kitchen/:restaurantId' element={<Kitchen/>}/><Route path='/restaurants/queue/:restaurantId' element={<Queue/>}/><Route path='/restaurants/kiosk/:restaurantId' element={<Kiosk/>}/></Routes></MemoryRouter>);
`;
const mockApi=`const request=(method,url,body,opts)=>window.request(method,url,body,opts);export default{get:(u,o)=>request('get',u,null,o),post:(u,b,o)=>request('post',u,b,o),put:(u,b,o)=>request('put',u,b,o),patch:(u,b,o)=>request('patch',u,b,o)};`;
test('legacy kitchen and queue lifecycle plus kiosk touch menu remain responsive',{timeout:180000},async()=>{
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:fixture},bundle:true,write:false,outdir:'fixture',format:'esm',loader:{'.css':'css','.svg':'dataurl'},define:{'import.meta.env':'{}'},plugins:[{name:'screens-fixtures',setup(b){
  b.onResolve({filter:/api\/food$/},()=>({path:'food',namespace:'mock'}));b.onResolve({filter:/api\/axios$/},()=>({path:'api',namespace:'mock'}));b.onResolve({filter:/api\/restaurantDisplaySocket$/},()=>({path:'socket',namespace:'mock'}));b.onResolve({filter:/components\/PageShell$/},()=>({path:'shell',namespace:'mock'}));b.onResolve({filter:/context\/AuthContext$/},()=>({path:'auth',namespace:'mock'}));b.onResolve({filter:/\/FoodRestaurantPage$/},()=>({path:'item',namespace:'mock'}));b.onResolve({filter:/\/FoodOrderConfirmation$/},()=>({path:'confirmation',namespace:'mock'}));
  b.onLoad({filter:/.*/,namespace:'mock'},({path:p})=>({loader:'jsx',resolveDir:root,contents:{food:foodMock,api:mockApi,socket:`export const subscribeRestaurantDisplay=(id,fn)=>{window.listeners.add(fn);return()=>window.listeners.delete(fn);};`,shell:`export default function PageShell({children}){return children;}`,auth:`export const useAuth=()=>({user:window.user});`,item:`import React from'react';export function ItemModal({item,onAdd,onClose}){return <button onClick={()=>{onAdd({menuItemId:item.id,name:item.name,quantity:1,modifierIds:[],unitTotalCents:item.price_cents});onClose();}}>Add synthetic meal</button>;}`,confirmation:`import React from'react';export default function Confirmation({order,onDismiss}){return <div>Confirmed #{order.queue_number}<button onClick={onDismiss}>Start over</button></div>;}`}[p]}));
 }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css'))?.text||'';
 const styles=fs.readFileSync(path.join(root,'src/styles/FoodPages.css'),'utf8');
 const server=http.createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(js);}res.setHeader('content-type','text/html');res.end(`<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--color-action:#c2410c;--color-action-hover:#9a3412;--color-on-action:#fff;--font-body:Arial,sans-serif;--primary-color:#9a3412;--app-text:#142036;--muted-text:#475569;--card-bg:#fff;--border-color:#dbe3ef;--soft-bg:#f1f5f9;--app-bg:#f7f9fc}html{font-family:Arial;color:var(--app-text);background:var(--app-bg)}.dark{--primary-color:#fb923c;--app-text:#e2e8f0;--muted-text:#cbd5e1;--card-bg:#162133;--border-color:#475569;--soft-bg:#1e293b;--app-bg:#0b1220}body{margin:0}*{box-sizing:border-box}${styles}\n${css}</style></head><body><div id='root'></div><script>window.catalogs=${JSON.stringify(catalogs)};window.listeners=new Set();window.user={id:'synthetic-owner'};</script><script type='module' src='/fixture.js'></script></body></html>`);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({channel:'chrome',headless:true});const context=await browser.newContext(),page=await context.newPage();page.setDefaultTimeout(10000);let requests=[];const errors=[];page.on('pageerror',e=>errors.push(e.message));

 const artifactDir=process.env.DEVICE_SERVICE_ARTIFACT_DIR || '/tmp/device-service-screens';
 fs.mkdirSync(artifactDir,{recursive:true});
 const capture=async(name)=>page.screenshot({path:path.join(artifactDir,name+'.png'),fullPage:true});
 try {
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(()=>window.render);
  await page.evaluate(()=>{
    window.calls=[];window.feedError=false;
    const now=Date.now(), meal={id:11,itemName:'Synthetic chicken',quantity:1,kitchenStatus:'queued',modifiers:['No onion'],stationLabel:'Grill'};
    const restaurant={id:2,display_name:'Synthetic Kitchen',currency_code:'USD'};
    window.orders=[
      {id:1,queue_number:110,status:'received',fulfillment_type:'pickup',created_at:new Date(now).toISOString(),items:[meal]},
      {id:2,queue_number:104,status:'preparing',kitchen_stage:'preparing',fulfillment_type:'pickup',created_at:new Date(now-25*60000).toISOString(),items:[{...meal,id:12,kitchenStatus:'preparing'}]},
      {id:3,queue_number:107,status:'preparing',kitchen_stage:'quality_check',fulfillment_type:'delivery',created_at:new Date(now-5*60000).toISOString(),items:[{...meal,id:13,kitchenStatus:'ready'}]},
      {id:4,queue_number:105,status:'ready',fulfillment_type:'pickup',created_at:new Date(now-10*60000).toISOString(),items:[{...meal,id:14,kitchenStatus:'ready'}]}
    ];
    window.food=async(name,args)=>{
      window.calls.push({name,args});
      if(name==='getRestaurantKitchenFeed'){
        if(window.feedError)throw new Error('Synthetic offline');
        return {restaurant,orders:structuredClone(window.orders),workflow:{requireQualityCheck:true,handoffDisplaySeconds:15}};
      }
      if(name==='getFoodQueueBoard')return {restaurant,preparing:[104,106,107],ready:[105,108],externalPaymentCount:6};
      if(name==='getFoodRestaurant')return {restaurant,menu:[{id:1,name:'Meals',items:[{id:1,name:'Synthetic chicken',price_cents:1200,is_available:true,image_url:'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2010%2010%22%3E%3Crect%20width%3D%2210%22%20height%3D%2210%22%20fill%3D%22%23cfbea8%22%2F%3E%3C%2Fsvg%3E'}]},{id:2,name:'Sides',items:[{id:2,name:'Synthetic side',price_cents:500,is_available:true}]}]};
      if(name==='quoteFoodOrder')return {quote:{totalCents:1200,currencyCode:'USD'}};
      if(name==='performRestaurantKitchenOrderAction'){let order=window.orders.find(x=>x.id===args[1]);if(args[2]?.action==='acknowledge')order.status='accepted';return {};}
      if(name==='performRestaurantKitchenItemAction')return {};
      if(name==='placeFoodOrder')throw Error('Unexpected order submission');
      return null;
    };
    window.request=async()=>({data:{}});
    window.wake=()=>window.listeners.forEach(fn=>fn());
    window.render('/restaurants/kitchen/2');
  });
  await page.setViewportSize({width:1440,height:1000});
  await page.getByRole('heading',{name:'Synthetic Kitchen',exact:true}).waitFor();
  assert.equal(await page.locator('.fd-kds-col').count(),4);
  for(const stage of ['new','preparing','quality','ready'])assert.equal(await page.locator(`[data-stage="${stage}"] .fd-kds-card`).count(),1);
  assert.equal(await page.locator('[data-stage="preparing"] [data-urgency="late"]').count(),1);
  const action=page.locator('[data-stage="new"] .fd-kds-order-actions button').first();
  assert.ok((await action.boundingBox()).height>=56);
  await capture('legacy-kds-desktop');
  // Enter on an explicit action dispatches only that action, not the global selected ticket shortcut.
  await action.focus();await page.keyboard.press('Enter');
  await page.waitForFunction(()=>window.calls.some(c=>c.name==='performRestaurantKitchenOrderAction'&&c.args[2].action==='acknowledge'));
  assert.ok(await page.evaluate(()=>window.calls.filter(c=>c.name==='performRestaurantKitchenOrderAction').length===1));
  await page.evaluate(()=>{window.feedError=true;window.wake();});
  await page.locator('.fd-display-offline-banner').waitFor();
  assert.equal(await page.locator('.fd-kds-card').count(),4,'last known tickets retained');
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(async()=>{document.documentElement.dir='rtl';document.documentElement.className='dark';await window.i18n.changeLanguage('ar');});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  await capture('legacy-kds-mobile-rtl');
  await page.evaluate(async()=>{await window.i18n.changeLanguage('en');document.documentElement.dir='ltr';document.documentElement.className='';window.render('/restaurants/queue/2');});
  await page.setViewportSize({width:1440,height:900});
  await page.getByText('108',{exact:true}).waitFor();
  assert.equal(await page.locator('.fd-ready .fd-queue-number').count(),2);
  assert.equal(await page.locator('.fd-preparing .fd-queue-number').count(),3);
  assert.equal(await page.getByText(/external payment order/i).count(),0);
  await capture('legacy-queue-desktop');
  await page.setViewportSize({width:390,height:844});
  await page.evaluate(async()=>{document.documentElement.dir='rtl';document.documentElement.className='dark';await window.i18n.changeLanguage('ar');});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  await capture('legacy-queue-mobile-rtl');
  await page.evaluate(async()=>{await window.i18n.changeLanguage('en');document.documentElement.dir='ltr';document.documentElement.className='';window.render('/restaurants/kiosk/2');});
  await page.getByText('Touch to start your order',{exact:true}).click();
  await page.getByRole('button',{name:/Eat in/}).click();
  assert.equal(await page.locator('.fd-kiosk-categories button').count(),2);
  assert.equal(await page.locator('.fd-kiosk-item-photo img').count(),1);
  assert.ok((await page.locator('.fd-kiosk-categories button').first().boundingBox()).height>=56);
  await page.getByRole('button',{name:'Sides',exact:true}).click();
  await page.getByRole('button',{name:/Synthetic side/}).waitFor();
  await page.locator('.fd-kiosk-item').first().click();
  await page.getByRole('button',{name:'Add synthetic meal',exact:true}).click();
  await page.locator('.fd-cartbar button').waitFor();
  await page.evaluate(()=>window.scrollTo(0,0));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
  await capture('legacy-kiosk-menu-mobile');
  await page.locator('.fd-cartbar button').click();
  await page.getByLabel('Name for the order (optional)').fill('Synthetic guest');
  await page.getByRole('button',{name:'Start over',exact:true}).click();
  await page.getByText('Touch to start your order',{exact:true}).waitFor();
  assert.equal(await page.getByText('Synthetic guest',{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='placeFoodOrder').length),0);
  assert.deepEqual(errors,[]);
 } finally {await browser.close();await new Promise(r=>server.close(r));}
});
