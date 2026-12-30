const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');

test('mounted cart hook serializes same-line mutations and merges overlapping acknowledged quantities', {timeout:60000},async()=>{
 const root=path.resolve(__dirname,'..');
 const mocks={
   '../api/marketplaceApi':`
   export const shareApi={};
   export const cartApi={
     getCart:async()=>({data:{id:'c',items:[{id:'A',quantity:1,unit_price_cents:100},{id:'B',quantity:1,unit_price_cents:200}]}}),
     updateItem:async(_,id,qty)=>{window.sent.push([id,qty]);return new Promise((resolve,reject)=>window.hold[id]={resolve:()=>resolve({data:{id,quantity:qty}}),reject});},
     removeItem:async(_,id)=>new Promise((resolve,reject)=>window.hold['remove-'+id]={resolve,reject}),
     addItem:async()=>({data:{id:'restored',quantity:2,product_name:'Restored item',source:'Fixture',unit_price_cents:100}})
   };
   `,
   sonner:'export const toast={error(){},success(){}};',
   i18next:'export default {t:key=>key};',
 };
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
 import React from 'react';import {createRoot} from 'react-dom/client';import {useShoppingCart} from './src/hooks/useShoppingCart.js';
 window.hold={};window.sent=[];
 function App(){const state=useShoppingCart('c');window.cart=state;return <div id="qty">{state.items.map(x=>x.quantity).join(',')}</div>}
 createRoot(document.getElementById('root')).render(<App/>);
 `},bundle:true,write:false,jsx:'automatic',plugins:[{name:'cart-fixture',setup(p){
 p.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'mock'}:undefined);
 p.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'js'}));
 }}]});
 const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(bundle.outputFiles[0].contents);}res.end('<div id="root"></div><script src="/app.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`);
  await page.waitForFunction(()=>window.cart?.items.length===2);
  await page.evaluate(()=>{void window.cart.updateItem('A',2);void window.cart.updateItem('B',2);});
  await page.waitForFunction(()=>window.hold.A&&window.hold.B);
  await page.evaluate(()=>window.hold.B.resolve());
  await page.waitForFunction(()=>window.cart.items[1].quantity===2);
  await page.evaluate(()=>window.hold.A.resolve());
  await page.waitForFunction(()=>window.cart.items[0].quantity===2);
  assert.deepEqual(await page.evaluate(()=>window.cart.items.map(x=>x.quantity)),[2,2]);
  await page.evaluate(()=>{void window.cart.updateItem('A',3);void window.cart.updateItem('A',4);});
  await page.waitForFunction(()=>window.sent.length===3);
  assert.equal(await page.evaluate(()=>window.cart.isItemPending('A')),true);
  await page.evaluate(()=>window.hold.A.resolve());
  await page.waitForFunction(()=>window.sent.length===4);
  await page.evaluate(()=>window.hold.A.resolve());
  await page.waitForFunction(()=>window.cart.items[0].quantity===4);
  assert.equal(await page.evaluate(()=>window.cart.calculateTotals().subtotal),800);
  await page.evaluate(()=>{void window.cart.removeItem('A').catch(()=>{});});
  await page.waitForFunction(()=>window.hold['remove-A']);
  await page.evaluate(()=>window.hold['remove-A'].reject(new Error('rejected')));
  await page.waitForFunction(()=>!window.cart.isItemPending('A'));
  assert.ok(await page.evaluate(()=>window.cart.items.some(x=>x.id==='A')));
  await page.evaluate(()=>{delete window.hold['remove-A'];void window.cart.removeItem('A');});
  await page.waitForFunction(()=>window.hold['remove-A']);
  await page.evaluate(()=>window.hold['remove-A'].resolve());
  await page.waitForFunction(()=>window.cart.items.every(x=>x.id!=='A'));
  await page.evaluate(()=>window.cart.addItem('product',2));
  assert.equal(await page.evaluate(()=>window.cart.items.find(x=>x.id==='restored').product_name),'Restored item');
  assert.deepEqual(errors,[]);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
