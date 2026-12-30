const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');

test('actual restaurant page remounts across account scopes, invalidates edited coordinates and clears guest order draft', {timeout:90000}, async()=>{
 const root=path.resolve(__dirname,'..');
 const fixture={
   restaurant:{id:42,name:'Fixture Kitchen',display_name:'Fixture Kitchen',status:'active',currency_code:'USD',currency:'USD',fulfillment_modes:['pickup','delivery'],accepts_online_orders:true,accepting_orders:true,is_open:true,address_country:'US',address_city:'Example',timezone:'America/New_York',settings:{}},
   location:{id:7},menu:[{id:1,name:'Menu',items:[{id:12,name:'Fixture Soup',price_cents:1200,is_available:true}]}],uncategorizedItems:[],locations:[]
 };
 const lang=require('../src/locales/en.json');
 const common=require('../src/i18n/locales/en/common.json');
 const mocks={
   '../../context/AuthContext':`import {createContext} from 'react'; export const AuthContext=createContext({}); export const useAuth=()=>({user:window.account,loading:false});`,
   '../../components/Navbar':'export default ()=>null;',
   '../../components/Footer':'export default ()=>null;',
   '../../components/PageMeta':'export default ()=>null;',
   '../../components/JsonLd':'export default ()=>null;export const buildBreadcrumbList=()=>null;',
   './components/RestaurantMediaFeed':'export default ()=>null;',
   './RequestCreditModal':'export default ()=>null;',
   './PublicReservationRequest':'export default ()=>null;',
   '../../components/media/MediaProfilePreview':'export default ()=>null;',
   './useLiveFoodOrder':'export const useLiveFoodOrder=()=>({order:null});',
   '../../hooks/useRecentlyViewed':'export const recordView=()=>{};',
   '../../utils/pwaInstall':'export const notifyMoneyMoment=()=>false;',
   '../../utils/pushPrompt':'export const notifyPushMoment=()=>{};',
   'react-hot-toast':'const toast=()=>{};toast.error=toast.success=()=>{};export default toast;',
 };
 const api=`
 export default {
   get:async url=>{
     if(url==='/food/restaurants/42')return {data:window.fixture};
     if(url.includes('favorite'))return {data:{favorites:[]}};
     if(url.includes('orders'))return {data:{orders:[]}};
     if(url.includes('promotions'))return {data:{promotions:[]}};
     return {data:{}};
   },
   post:async(url,body)=>{
     if(url.endsWith('/orders/quote')){
       window.quotes.push(body);
       return {data:{quote:{quoteId:'fixture-quote',restaurantId:42,currencyCode:'USD',expiresAt:new Date(Date.now()+600000).toISOString(),subtotalCents:1200,taxCents:0,serviceFeeCents:0,deliveryFeeCents:0,discountCents:0,tipCents:0,totalCents:1200}}};
     }
     if(url==='/food/restaurants/42/orders'){
       window.orders.push(body);
       return {data:{order:{id:104,queue_number:104,status:'received',total_cents:1200,currency_code:'USD'},trackingToken:'synthetic-token',payment:{mode:'pay_at_restaurant'}}};
     }
     throw new Error('Unexpected synthetic mutation '+url);
   }
 };`;
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
   import React from 'react';
   import {createRoot} from 'react-dom/client';
   import {MemoryRouter,Route,Routes} from 'react-router-dom';
   import i18n from 'i18next';import {initReactI18next,I18nextProvider} from 'react-i18next';
   import FoodRestaurantPage from './src/pages/food/FoodRestaurantPage.jsx';
   import {foodCheckoutScope,saveCheckout,loadCheckout} from './src/pages/food/foodCheckoutStorage.js';
   window.fixture=${JSON.stringify(fixture)};window.quotes=[];window.orders=[];
   const instance=i18n.createInstance();
   instance.use(initReactI18next).init({lng:'en',fallbackLng:'en',resources:{en:{translation:${JSON.stringify(lang)},common:${JSON.stringify(common)}}},interpolation:{escapeValue:false}});
   const root=createRoot(document.getElementById('root'));
   window.readDraft=id=>loadCheckout(foodCheckoutScope('42','7',id),'draft');
   window.seed=(id,name,step='details',mode='delivery')=>saveCheckout(foodCheckoutScope('42','7',id),'draft',{
     cartItems:[{id:'12::',menuItemId:12,name:'Fixture Soup',qty:1,unitCents:1200,modifierIds:[],modifierNames:[]}],
     cartOpen:true,cartStep:step,deliveryMode:mode,addressLine1:'101 '+name,addressCity:name,addressState:'OH',addressZip:'43210',addressLat:0,addressLng:-83,guestName:name,guestPhone:'5550000000',pickupContactName:name
   });
   function App(){return <I18nextProvider i18n={instance}><MemoryRouter initialEntries={['/restaurants/42']}><Routes><Route path="/restaurants/:restaurantId" element={<FoodRestaurantPage/>}/></Routes></MemoryRouter></I18nextProvider>;}
   window.showAccount=id=>{window.account=id?{id,first_name:id,last_name:'Fixture',email:id+'@example.invalid'}:null;root.render(<App/>);};
 `},bundle:true,write:false,jsx:'automatic',define:{'import.meta.env':'{}'},loader:{'.css':'empty','.svg':'dataurl','.png':'dataurl'},plugins:[{name:'food-fixture',setup(p){
   p.onResolve({filter:/(^|\/)axios$/},a=>a.path==='axios'?null:{path:'api',namespace:'mock'});
   p.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'mock'}:undefined);
   p.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='api'?api:mocks[a.path],loader:'jsx',resolveDir:root}));
 }}]});
 const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(bundle.outputFiles[0].contents);}res.end('<div id="root"></div><script src="/app.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
   browser=await chromium.launch({channel:'chrome',headless:true});
   const page=await browser.newPage(),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   const origin=`http://127.0.0.1:${server.address().port}`;
   await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
   await page.goto(origin);
   await page.waitForFunction(()=>!!window.showAccount);
   await page.evaluate(()=>{window.seed('account-A','City A');window.seed('account-B','City B');window.showAccount('account-A');});
   const city=page.locator('input[autocomplete="address-level2"]');
   await city.waitFor();
   assert.equal(await city.inputValue(),'City A');
   assert.equal(await page.evaluate(()=>window.readDraft('account-A').addressLat),0);
   await city.fill('Edited city');
   await page.waitForFunction(()=>window.readDraft('account-A').addressCity==='Edited city');
   assert.equal(await page.evaluate(()=>window.readDraft('account-A').addressLat),null);
   await page.evaluate(()=>window.showAccount('account-B'));
   await page.waitForFunction(()=>document.querySelector('input[autocomplete="address-level2"]')?.value==='City B');
   assert.equal(await page.evaluate(()=>window.readDraft('account-A').addressCity),'Edited city');
   await page.evaluate(()=>window.showAccount('account-A'));
   await page.waitForFunction(()=>document.querySelector('input[autocomplete="address-level2"]')?.value==='Edited city');
   // Actual success flow through a synthetic API; never reach external network.
   await page.evaluate(()=>{window.seed(null,'Guest Sample','payment','pickup');window.showAccount(null);});
   const place=page.locator('.rp-place-btn');
   await place.waitFor();
   await page.waitForFunction(()=>!document.querySelector('.rp-place-btn')?.disabled);
   await place.click();
   await page.waitForFunction(()=>window.orders.length===1);
   await page.waitForFunction(()=>window.readDraft(null)===null);
   await page.reload();await page.waitForFunction(()=>!!window.showAccount);
   await page.evaluate(()=>window.showAccount(null));
   await page.waitForSelector('.rp-hero-wrap',{state:'attached'});
   assert.equal(await page.evaluate(()=>window.readDraft(null)),null);
   assert.deepEqual(errors,[]);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
