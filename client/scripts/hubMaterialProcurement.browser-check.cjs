'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const fixture=`
import React from 'react';import {createRoot} from 'react-dom/client';import Material from './src/pages/logistics/hub/HubMaterialProcurement';import {HubSupplierInbox} from './src/pages/logistics/hub/HubSupplierMaterials';import './src/pages/logistics/hub/trial.css';
window.actor='merchant';window.mode='merchant';window.lang='en';window.site='site-one';window.calls=[];const app=createRoot(document.getElementById('root'));
window.switchScope=(mode,site='site-one',lang='en')=>{window.actor=mode;window.mode=mode;window.lang=lang;window.site=site;app.render(<div className="hub-trial" dir={lang==='ar'?'rtl':'ltr'}>{mode==='supplier'?<HubSupplierInbox businessId={'supplier-biz'}/>:<Material site={site} mode={mode}/>}</div>);};
window.switchScope('merchant');`;
const api=`
const order={orderId:'order-source',productId:'product',supplierBusinessId:100,quantity:'3',lot:'LOT-A',materialMinor:'301',currency:'HTG',eligibleAsns:[{asn_id:'asn-one',sku_id:'sku-one',code:'ASN-A',barcode:'SKU-A'}]};
const source={orderId:'order-source',custodyId:'site-one',asnId:'asn-one',skuId:'sku-one',quantity:'3',lot:'LOT-A',currency:'HTG',state:'awaiting_receipt',eligibleReceipt:{line_id:'receipt-one',lpn_code:'LPN-A',quantity:'3',lot:'LOT-A'}};
let linked=false,allocated=false,proposed=false,attested=false,funded=false,receiptAllocated=false;
const sup={sourceId:'supplier-source',invoiceId:'321',quantity:'3',lot:'LOT-USD',originalMinor:'3',currency:'USD',invoiceDigest:'sample-digest'};
const quote={quoteId:'22',sourceMinor:'390',targetMinor:'3',feeMinor:'2',totalHtgMinor:'392',rateNumerator:'1',rateDenominator:'130',expiresAt:'2099-12-31T12:00:00Z',invoiceDigest:'sample-digest'};

export default {
get:async(url,opts)=>{if(url.includes('site-two'))return{data:{data:url.endsWith('eligible-orders')?{orders:[]}:{sources:[]}}};
if(url.endsWith('/supplier/inbox'))return {data:{data:{sources:proposed?[{source_id:sup.sourceId,invoice_id:sup.invoiceId,invoice_digest:sup.invoiceDigest,quantity:sup.quantity,lot:sup.lot,original_minor:sup.originalMinor,attested_at:attested?'now':null,funded_at:funded?'now':null}]:[]}}};
if(url.endsWith('supplier-sources'))return {data:{data:{sources:proposed?[{...sup,state:receiptAllocated?'allocated':funded?'awaiting_receipt':attested?'awaiting_payment':'awaiting_supplier',eligibleReceipt:funded&&!receiptAllocated?{line_id:'receipt-usd',lpn_code:'LPN-USD'}:null,valuation:funded?{materialMinor:'392'}:null}]:[]}}};
if(url.endsWith('eligible-orders'))return {data:{data:{orders:linked?[]:[order]}}};
return {data:{data:{sources:linked?[{...source,state:allocated?'allocated':'awaiting_receipt',lineId:allocated?'receipt-one':null,...(window.mode==='merchant'?{materialMinor:'301',purchaseId:'purchase'}:{})}]:[]}}};},
post:async(url,body)=>{window.calls.push({url,body});if(url.endsWith('/supplier-candidates'))return {data:{data:{invoiceId:'321',supplierName:'Synthetic supplier',quantity:'3',originalMinor:'3',invoiceDigest:'sample-digest',eligibleAsns:[{asn_id:'asn-usd',sku_id:'sku-usd',code:'ASN-USD',lot:'LOT-USD'}]}}};
if(url.endsWith('/supplier-propose'))proposed=true;
else if(url.endsWith('/attest'))attested=true;
else if(url.endsWith('/live-quote')||url.endsWith('/quote'))return {data:{data:quote}};
else if(url.endsWith('/pricing-preview')||url.endsWith('/procurement-pricing-preview'))return {data:{data:{mode:'simulation_only',activationAllowed:false,actualFeeMinor:'0',quoteEvidenceVerified:url.includes('/supplier/'),sourceCostMinor:'392',proposedServiceFeeMinor:'7',hypotheticalTotalHtgMinor:'399'}}};
else if(url.endsWith('/fund'))funded=true;
else if(url.includes('/supplier/')&&url.endsWith('/allocate'))receiptAllocated=true;
else if(url.endsWith('/bind'))linked=true;else if(url.endsWith('/allocate'))allocated=true;else throw Error('unexpected path');return{data:{data:{orderId:source.orderId}}};}}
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
  // Real mounted supplemental supplier flow. Backend responses are synthetic;
  // native database regression owns the actual journal and receipt validation.
  await page.evaluate(()=>window.switchScope('merchant','site-one','en'));
  await page.getByRole('button',{name:'Supplier invoices and foreign currency'}).click();
  await page.getByText('Procurement fee planning',{exact:true}).click();
  await page.getByLabel('Supplier amount (minor units)').fill('3');
  await page.getByLabel('HTG principal (centimes)').fill('390');
  await page.getByLabel('FX fee (HTG centimes)').fill('2');
  await page.getByRole('spinbutton',{name:'Proposed fee (basis points, 100 = 1%)'}).fill('200');
  await page.getByRole('button',{name:'Calculate preview'}).click();
  await page.getByText('HTG 3.99',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls.find(x=>x.url.endsWith('/procurement-pricing-preview')).body),
    {supplierCurrency:'USD',supplierMinor:'3',verifiedTargetMinor:'3',fxSourcePrincipalMinor:'390',fxFeeMinor:'2',serviceRateBps:200});
  await page.getByText('Procurement fee planning',{exact:true}).click();
  await page.getByLabel('Invoice ID (from the invoice details or link)').fill('321');
  await page.getByRole('button',{name:'Find exact invoice'}).click();
  await page.getByLabel('Select inbound notice').selectOption('asn-usd');
  await page.getByText('I confirm this invoice covers this exact incoming lot. No payment yet.').click();
  await page.getByRole('button',{name:'Request supplier confirmation'}).click();
  await page.getByText('Awaiting supplier confirmation',{exact:true}).waitFor();
  await page.evaluate(()=>window.switchScope('supplier'));
  await page.getByRole('button',{name:'Material purchase requests'}).click();
  await page.getByLabel('Physical package code').fill('SEALED-USD');
  await page.getByText('I confirm this exact invoice, quantity, lot and physical package.').click();
  await page.getByRole('button',{name:'Confirm lot and package'}).click();
  await page.getByText('Supplier confirmed',{exact:true}).waitFor();
  await page.evaluate(()=>window.switchScope('merchant'));
  await page.getByRole('button',{name:'Supplier invoices and foreign currency'}).click();
  await page.getByRole('button',{name:'Get current exact HTG quote'}).click();
  await page.getByText('HTG 3.92',{exact:true}).waitFor();
  await page.getByRole('spinbutton',{name:'Proposed fee (basis points, 100 = 1%)'}).fill('200');
  await page.getByRole('button',{name:'Calculate preview'}).click();
  await page.getByText('HTG 3.99',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls.find(x=>x.url.includes('/supplier/')&&x.url.endsWith('/pricing-preview')).body),{quoteId:'22',serviceRateBps:200});
  assert.equal(await page.evaluate(()=>window.calls.some(x=>x.url.endsWith('/fund'))),false);
  await page.getByRole('button',{name:'Approve conversion and pay invoice'}).click();
  assert.equal(await page.evaluate(()=>window.calls.filter(x=>x.url.endsWith('/fund')).length),0);
  await page.getByText('I authorize this exact HTG debit (including conversion fee) and USD invoice payment together.').click();
  await page.getByRole('button',{name:'Approve conversion and pay invoice'}).click();
  await page.getByText('HTG 3.92',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls.find(x=>x.url.endsWith('/fund')).body),{quoteId:'22',sourceMinor:'390',targetMinor:'3',feeMinor:'2',invoiceDigest:'sample-digest',confirmed:true});
  await page.evaluate(()=>window.switchScope('operator'));
  await page.getByRole('button',{name:'Supplier invoices and foreign currency'}).click();
  await page.getByLabel('Physical package code').fill('SEALED-USD');
  await page.getByText('I independently checked the actual package, lot, exact quantity and reconciled receipt against this source. This records material cost only.').click();
  await page.getByRole('button',{name:'Confirm exact receipt allocation'}).click();
  assert.deepEqual(await page.evaluate(()=>window.calls.find(x=>x.url.includes('/supplier/')&&x.url.endsWith('/allocate')).body),{lineId:'receipt-usd',packageCode:'SEALED-USD',confirmed:true});

 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
