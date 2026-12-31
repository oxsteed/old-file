'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const fixture=`
import React from 'react';import {createRoot} from 'react-dom/client';import Material from './src/pages/logistics/hub/HubMaterialProcurement';import './src/pages/logistics/hub/trial.css';
window.actor='merchant';window.mode='merchant';window.lang='en';window.site='site-one';window.calls=[];const app=createRoot(document.getElementById('root'));
window.switchScope=(mode,site='site-one',lang='en')=>{window.actor=mode;window.mode=mode;window.lang=lang;window.site=site;app.render(<div className="hub-trial" dir={lang==='ar'?'rtl':'ltr'}><Material site={site} mode={mode}/></div>);};
window.switchScope('merchant');`;
const api=`
const order={orderId:'order-source',productId:'product',supplierBusinessId:100,quantity:'3',lot:'LOT-A',materialMinor:'301',currency:'HTG',eligibleAsns:[{asn_id:'asn-one',sku_id:'sku-one',code:'ASN-A',barcode:'SKU-A'}]};
const source={orderId:'order-source',custodyId:'site-one',asnId:'asn-one',skuId:'sku-one',quantity:'3',lot:'LOT-A',currency:'HTG',state:'awaiting_receipt',eligibleReceipt:{line_id:'receipt-one',lpn_code:'LPN-A',quantity:'3',lot:'LOT-A'}};
let linked=false,allocated=false;
export default {
get:async(url,opts)=>{if(url.includes('site-two'))return{data:{data:url.endsWith('eligible-orders')?{orders:[]}:{sources:[]}}};
if(url.endsWith('eligible-orders'))return {data:{data:{orders:linked?[]:[order]}}};
return {data:{data:{sources:linked?[{...source,state:allocated?'allocated':'awaiting_receipt',lineId:allocated?'receipt-one':null,...(window.mode==='merchant'?{materialMinor:'301',purchaseId:'purchase'}:{})}]:[]}}};},
post:async(url,body)=>{window.calls.push({url,body});if(url.endsWith('/bind'))linked=true;else if(url.endsWith('/allocate'))allocated=true;else throw Error('unexpected path');return{data:{data:{orderId:source.orderId}}};}}
`;
const mocks={'../../../api/axios':api,'../../../hooks/useAuth':"export function useAuth(){return {user:{id:window.actor}}}",'react-i18next':"export const useTranslation=()=>({i18n:{language:window.lang}})"};
test('mounted merchant exact paid order binding, independent operator receipt match and scoped reset',{timeout:45000},async()=>{
 const bundle=await build({stdin:{contents:fixture,resolveDir:root,loader:'jsx'},bundle:true,write:false,outfile:'bundle.js',jsx:'automatic',plugins:[{name:'material-fixture',setup(b){b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).contents,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).contents;
 const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');return res.end(js);}if(req.url==='/bundle.css'){res.setHeader('Content-Type','text/css');return res.end(css);}res.setHeader('Content-Type','text/html');res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/bundle.css"><div id="root"></div><script src="/bundle.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
  const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
  browser=await chromium.launch(executablePath?{executablePath,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(8000);await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  await page.goto(origin);await page.locator('select').first().selectOption('order-source');
  await page.locator('select').nth(1).selectOption('asn-one');
  assert.equal(await page.locator('input[type=number],input[inputmode=decimal]').count(),0);
  await page.getByRole('button',{name:'Bind paid order to inbound notice'}).click();assert.equal(await page.evaluate(()=>window.calls.length),0);
  await page.locator('input[name=confirmed]').check();await page.getByRole('button',{name:'Bind paid order to inbound notice'}).click();
  await page.getByText('Waiting for exact receipt and independent confirmation',{exact:true}).waitFor();
  assert.deepEqual((await page.evaluate(()=>window.calls))[0].body,{orderId:'order-source',asnId:'asn-one',skuId:'sku-one',acceptedMinor:'301',confirmed:true});
  await page.evaluate(()=>window.switchScope('operator'));
  await page.locator('input[name=packageCode]').fill('PKG-A');
  assert.equal(await page.getByText('HTG 3.01',{exact:true}).count(),0);
  await page.getByRole('button',{name:'Confirm exact receipt allocation'}).click();assert.equal(await page.evaluate(()=>window.calls.length),1);
  await page.locator('input[name=confirmed]').check();await page.getByRole('button',{name:'Confirm exact receipt allocation'}).click();
  await page.getByText('Exact received line confirmed',{exact:true}).waitFor();
  assert.deepEqual((await page.evaluate(()=>window.calls))[1].body,{orderId:'order-source',lineId:'receipt-one',packageCode:'PKG-A',confirmed:true});
  await page.evaluate(()=>window.switchScope('merchant','site-two','ar'));
  await page.getByText('مشتريات المواد المتحقق منها',{exact:true}).waitFor();
  await page.getByText('لا توجد مصادر مواد مرتبطة.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  assert.equal(await page.locator('input[name=packageCode]').count(),0);
  assert.equal(await page.getByText('LOT-A',{exact:false}).count(),0);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
