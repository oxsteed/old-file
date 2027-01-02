const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const entry=`import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter,Route,Routes} from 'react-router-dom';
import Seller from './src/components/marketplace/MarketplaceFulfillmentPanel';
import Buyer from './src/pages/MarketplaceOrderPage';
const root=createRoot(document.getElementById('root'));
window.render=(view,businessId=4,selected='')=>root.render(view==='seller'?<MemoryRouter key={String(businessId)+selected} initialEntries={['/business?tab=products'+(selected?'&marketplaceOrder='+selected:'')]}><Seller businessId={businessId} scopeKey={String(businessId)}/></MemoryRouter>:<MemoryRouter key='buyer' initialEntries={['/order/10']}><Routes><Route path="/order/:orderId" element={<Buyer/>}/></Routes></MemoryRouter>);
window.render('seller');`;
const api=`
const response=data=>({data:{success:true,data}});
export default {
 get:async (url,config)=>{
  window.calls.push({url,params:config?.params,method:'GET'});
  if(url==='/businesses/4/marketplace-orders')return {data:{success:true,canManage:true,data:[{order_id:10,fulfillment_method:'shipping',suborders:[window.a]}]}};
  if(url==='/businesses/5/marketplace-orders')return {data:{success:true,canManage:false,data:[{order_id:10,fulfillment_method:'shipping',suborders:[window.a]}]}};
  if(url==='/businesses/8/marketplace-orders')throw Object.assign(Error('denied'),{response:{status:403}});
  if(url==='/carts/orders/10')return response({order:{id:10,status:'processing',currency_code:'USD',total_cents:15000,subtotal_cents:15000,tax_cents:0,shipping_cents:0,fulfillment_method:'shipping',created_at:'2027-01-01T00:00:00Z'},items:[],suborders:[window.a,window.b],delays:[]});
  if(url==='/orders/10/return')return response([]);
  throw Error('Unknown GET '+url);
 },
 post:async(url,body)=>{
  window.calls.push({url,body,method:'POST'});
  if(url.endsWith('/accept')){window.a.fulfillment_state='accepted';return response({});}
  if(url.endsWith('/shipments')){window.a.items[0].shipped_quantity+=body.lines[0].quantity;window.a.fulfillment_state='shipping';window.a.status='processing';window.a.shipments.push({id:'parcel-two',method:'shipping',tracking_number:body.trackingNumber,created_at:'2027-01-01T01:00:00Z',lines:body.lines,received_at:null});return response({});}
  if(url==='/orders/10/shipments/parcel-one/confirm'){window.a.shipments[0].received_at='2027-01-01T02:00:00Z';window.a.items[0].received_quantity=1;return response({});}
  throw Error('Unexpected POST '+url);
 }
};`;
const mocks={'react-i18next':"export const useTranslation=()=>({t:key=>key,i18n:{language:'en'}});",'../../api/axios':api,'../api/axios':api,'../hooks/useAuth':"export const useAuth=()=>({user:{id:'buyer'}});",'../components/Navbar':'export default function Navbar(){return null;}','../components/Footer':'export default function Footer(){return null;}'};
test('mounted seller exact variant and independent buyer parcel confirmation, no parent confirmation', {timeout:90000},async()=>{
 const bundle=await build({stdin:{resolveDir:root,contents:entry,loader:'jsx'},bundle:true,write:false,jsx:'automatic',define:{'import.meta.env':'{}'},plugins:[{name:'fixture-boundary',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx'}));}}]});
 const browser=await chromium.launch(process.env.MARKETPLACE_TEST_CHROMIUM ? {executablePath:process.env.MARKETPLACE_TEST_CHROMIUM,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{
  if(route.request().url()==='http://localhost/fixture.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});
  if(route.request().url()!=='http://localhost/')return route.abort();
  return route.fulfill({contentType:'text/html',body:`<!doctype html><meta name="viewport" content="width=device-width"><div id="root"></div><script>
  window.calls=[];
  window.a={id:1,status:'paid',fulfillment_state:'awaiting_acceptance',items:[{id:11,product_name:'Fixture drill',variant_label_snapshot:'Blue 12V',variant_sku_snapshot:'SKU-12V',quantity:2,shipped_quantity:1,received_quantity:0}],shipments:[{id:'parcel-one',method:'shipping',tracking_number:'TRACK-ONE',created_at:'2027-01-01T00:00:00Z',received_at:null}]};
  window.b={id:2,status:'paid',fulfillment_state:'awaiting_acceptance',items:[{id:12,product_name:'Other seller item',quantity:1,shipped_quantity:0,received_quantity:0}],shipments:[]};
  </script><script src="/fixture.js"></script>`});
 });
 try {
  await page.goto('http://localhost/');await page.getByText('SKU-12V',{exact:true}).waitFor();assert.equal(await page.getByText('Other seller item',{exact:false}).count(),0);
  await page.getByRole('button',{name:'Accept order',exact:true}).click();await page.getByRole('spinbutton').fill('1');
  await page.getByLabel('lifePages.order.trackingNumber').fill('TRACK-TWO');
  await page.getByRole('button',{name:'Record parcel',exact:true}).click();await page.getByText('TRACK-TWO',{exact:true}).waitFor();
  const posted=await page.evaluate(()=>window.calls.find(c=>c.url.endsWith('/shipments')&&c.method==='POST'));
  assert.deepEqual(posted.body.lines,[{itemId:'11',quantity:1}]);assert.match(posted.body.clientRequestId,/^marketplace-parcel:/);
  await page.evaluate(()=>window.render('seller',4,'10'));await page.getByRole('button',{name:'logistics.hub.clearFilters'}).waitFor();await page.waitForFunction(()=>window.calls.some(c=>c.params?.marketplaceOrder==='10'));await page.getByRole('button',{name:'logistics.hub.clearFilters'}).click();await page.waitForFunction(()=>window.calls.at(-1)?.params?.marketplaceOrder===undefined);
  await page.evaluate(()=>window.render('seller',5));await page.getByText('SKU-12V',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Record parcel',exact:true}).count(),0);
  await page.evaluate(()=>window.render('seller',8));await page.getByRole('alert').waitFor();assert.equal(await page.getByText('TRACK-TWO',{exact:true}).count(),0);
  await page.evaluate(()=>window.render('buyer'));await page.getByText('Other seller item',{exact:false}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Confirm receipt of this parcel',exact:true}).count(),2);assert.equal(await page.getByRole('button',{name:'lifePages.order.confirmDelivery',exact:true}).count(),0);
  await page.getByRole('button',{name:'Confirm receipt of this parcel',exact:true}).first().click();
  await page.waitForFunction(()=>window.calls.some(x=>x.url.endsWith('/parcel-one/confirm')));
  await page.waitForFunction(()=>document.querySelectorAll('button').length>0&&[...document.querySelectorAll('button')].filter(b=>b.textContent==='Confirm receipt of this parcel').length===1);
  assert.equal(await page.getByText('Seller order #2 · Awaiting acceptance',{exact:true}).count(),1);
  assert.equal(await page.evaluate(()=>window.calls.some(c=>c.url.endsWith('/confirm-delivery'))),false);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
