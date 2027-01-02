const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter,Routes,Route} from 'react-router-dom';
import Buyer from './src/pages/MarketplaceOrderPage';
createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/order/10']}><Routes><Route path="/order/:orderId" element={<Buyer/>}/></Routes></MemoryRouter>);`;
const api=`const response=data=>({data:{success:true,data}});
export default {get:async(url)=>{window.calls.push({url,method:'GET'});
 if(url==='/carts/orders/10')return response({order:{id:10,status:window.confirmed?'completed':'paid',currency_code:'USD',total_cents:15000,subtotal_cents:15000,tax_cents:0,shipping_cents:0,fulfillment_method:'shipping',created_at:'2027-01-01T00:00:00Z'},items:[],suborders:[window.child,window.legacy],delays:[]});
 if(url==='/orders/10/return')return response([]);
 if(url==='/orders/10/suborders/1/courier-receipt')return response(window.confirmed?{available:true,confirmed:true}:{available:true,eligible:true,manifestHash:'a'.repeat(64),lines:[{itemId:'11',quantity:2},{itemId:'12',quantity:1}]});
 if(url==='/orders/10/suborders/2/courier-receipt')return response({available:false});
 throw Error('unknown GET '+url);
 },post:async(url,body)=>{window.calls.push({url,method:'POST',body});if(url!=='/orders/10/suborders/1/courier-receipt')throw Error('unexpected POST');
 if(!window.failed){window.failed=true;throw Object.assign(Error('review needed'),{response:{status:409}});}
 window.confirmed=true;return response({confirmed:true});}};`;
const mocks={'react-i18next':"export const useTranslation=()=>({t:k=>k,i18n:{language:'en'}});",'../../api/axios':api,'../api/axios':api,'../hooks/useAuth':"export const useAuth=()=>({user:{id:'buyer'}});",'../components/Navbar':'export default function Navbar(){return null;}','../components/Footer':'export default function Footer(){return null;}','../components/marketplace/ManualRefundEvidence':'export default function Manual(){return null;}','../shared/money.js':'export const formatMoney=(n,c)=>c+String(n);'};
async function run(active){
 const bundle=await build({stdin:{resolveDir:root,contents:entry,loader:'jsx'},bundle:true,write:false,jsx:'automatic',define:{'import.meta.env':JSON.stringify({VITE_MARKETPLACE_COURIER_RECEIPT_BRIDGE_ENABLED:String(active)})},plugins:[{name:'synthetic-api-boundary',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx'}));}}]});
 const browser=await chromium.launch(process.env.MARKETPLACE_TEST_CHROMIUM?{executablePath:process.env.MARKETPLACE_TEST_CHROMIUM,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{channel:'chrome',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.request().url()==='http://localhost/fixture.js'?r.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text}):r.request().url()==='http://localhost/'?r.fulfill({contentType:'text/html',body:`<!doctype html><div id="root"></div><script>
   window.calls=[];window.child={id:1,status:'paid',fulfillment_state:'awaiting_acceptance',items:[{id:11,product_name:'Fixture A',quantity:2,received_quantity:0},{id:12,product_name:'Fixture B',quantity:1,received_quantity:0}],shipments:[]};window.legacy={id:2,status:'paid',fulfillment_state:'awaiting_acceptance',items:[{id:13,product_name:'Legacy',quantity:1,received_quantity:0}],shipments:[]};
   </script><script src="/fixture.js"></script>`}):r.abort());
  await page.goto('http://localhost/');await page.getByText('Legacy',{exact:false}).first().waitFor();
  const button=page.getByRole('button',{name:'Confirm merchandise received',exact:true});
  if(!active){assert.equal(await button.count(),0);assert.equal(await page.evaluate(()=>window.calls.some(c=>c.url.includes('courier-receipt'))),false);return;}
  await button.waitFor();assert.equal(await button.count(),1);assert.equal(await button.isDisabled(),true);assert.equal(await page.getByRole('checkbox').count(),2);
  await page.getByRole('checkbox').first().check();assert.equal(await button.isDisabled(),true);
  await page.getByRole('checkbox').last().check();await button.click();await page.getByText('Receipt cannot be confirmed.',{exact:false}).waitFor();assert.equal(await page.getByRole('link',{name:'Contact support'}).count()>0,true);
  assert.equal(await page.getByText('Receipt confirmed',{exact:true}).count(),0);
  await button.click();await page.getByText('Receipt confirmed',{exact:true}).waitFor();
  const posts=await page.evaluate(()=>window.calls.filter(c=>c.method==='POST'));assert.equal(posts.length,2);assert.deepEqual(posts[0].body,posts[1].body);assert.deepEqual(posts[0].body,{confirmed:true,manifestHash:'a'.repeat(64),lines:[{itemId:'11',quantity:2},{itemId:'12',quantity:1}]});assert.deepEqual(errors,[]);
 }finally{await browser.close();}
}
test('actual buyer page explicit exact courier goods receipt, failed retry and legacy absence',()=>run(true));
test('default-off UI never requests or submits courier receipt',()=>run(false));
