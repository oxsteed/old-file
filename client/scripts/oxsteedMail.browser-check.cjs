'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),http=require('node:http');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
test('portable Mail Box and send-by-address use the real parcel UI without disclosure or parallel shipment rail',async()=>{
 assert.match(fs.readFileSync(path.join(root,'src/App.jsx'),'utf8'),/<Route path="\/parcels\/mail" element=\{<Guarded><ProtectedRoute><RouteErrorBoundary><OxsteedParcelsPage mailEntry \/>/);
 const fixture=`
 const stations=[{id:'a',name:'Port-au-Prince',country_code:'HT',territory:'Ouest',tier:'station'},{id:'b',name:'Cap-Haitien',country_code:'HT',territory:'Nord',tier:'master'}];
 const code='OXB-123456781234123412341234567890AB';
 let box=null;
 export default {
 async get(url,options={}){
  if(url==='/parcels/mail/capabilities')return {data:{mailEnabled:true,capabilities:[]}};
  if(url==='/parcels/mail/box')return {data:{enabled:true,box,stations}};
  if(url==='/parcels/stations')return {data:{stations:[...stations,{id:'us',name:'Foreign',country_code:'US'}]}};
  if(url==='/parcels/shipments/mine'){
    const rows=[{id:'in',tracking_code:'INBOUND',status:'created',roles:['recipient'],mail_box_shipment:true},{id:'out',tracking_code:'OUTBOUND',status:'created',roles:['sender'],mail_box_shipment:true},{id:'old',tracking_code:'ORDINARY',status:'created',roles:['sender']}];
    if(options.params?.mailRole==='recipient')return {data:{userId:'fixture',shipments:options.params.cursor?[{id:'older',tracking_code:'OLDER-INBOUND',status:'cancelled',roles:['recipient'],mail_box_shipment:true}]:[rows[0]],nextMailCursor:options.params.cursor?null:'synthetic-cursor'}};
    return {data:{userId:'fixture',shipments:rows}};
  }
  if(url==='/parcels/driver/offers')throw {response:{status:403,data:{code:'parcel_driver_required'}}};
  throw Error('unrecognized read');
 },
 async put(url,body){if(url!=='/parcels/mail/box')throw Error('unexpected write');window.boxWrites.push(body);box={code,revision:(box?.revision||0)+1,station:stations.find(s=>s.id===body.stationId),available:true};return {data:{enabled:true,box,stations}};},
 async post(url,body){
  if(url==='/parcels/quote'){window.quotes.push(body);return {data:{quote:{currency:'USD',distanceKnown:true,totalMinor:900,baseMinor:300,distanceMinor:300,weightMinor:150,urgencyMinor:0,handlingOriginMinor:75,handlingDestMinor:75,insuranceMinor:0,storageFreeDays:7,storageFeePerDayMinor:50,mailBox:{station:stations[1],revision:4,quoteHash:'a'.repeat(64)}}}};}
  if(url==='/parcels/shipments'){window.sends.push(body);if(window.failOnce){window.failOnce=false;throw {response:{status:409,data:{code:'mail_box_changed'}}}}return {data:{shipment:{tracking_code:'OX-MAIL-TRACK',total_minor:900,currency:'USD'}}};}
  throw Error('unrecognized write');
 }};
 `;
 const mocks={'../api/axios':fixture,'../api/delivery':"export const deliveryMoney=(n,l,c)=>new Intl.NumberFormat(l,{style:'currency',currency:c}).format(n/100)",'../context/AuthContext':"export const useAuth=()=>({user:{id:'fixture',role:'customer'}})",'../components/SectionLoadError':"export default ({onRetry})=><div role='alert'><button onClick={onRetry}>Retry</button></div>;"};
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import i18n from 'i18next';import {initReactI18next} from 'react-i18next';import {BrowserRouter,Routes,Route} from 'react-router-dom';import Parcel from './src/pages/OxsteedParcelsPage.jsx';i18n.use(initReactI18next).init({resources:window.resources,lng:'en',fallbackLng:'en',interpolation:{escapeValue:false}}).then(()=>createRoot(document.getElementById('root')).render(<BrowserRouter><Routes><Route path='/parcels/mail' element={<Parcel mailEntry/>}/></Routes></BrowserRouter>));`},bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>{const key=a.path.replace(/^\.\.\/\.\.\//,"../");return mocks[key]?{path:key,namespace:'fixture'}:undefined;});b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));b.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}));}}]});
 const catalog=JSON.parse(fs.readFileSync(path.join(root,'src/locales/en.json'),'utf8'));
 const {oxsteedMail,oxsteedMailCapabilities,oxsteedParcels,common}=catalog;
 const css=['src/index.css','src/pages/OxsteedVerifyPage.css','src/styles/LogisticsExperience.css','src/styles/DriverParcelExperience.css'].map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n');
 const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(bundle.outputFiles[0].contents);}res.setHeader('Content-Type','text/html;charset=utf-8');res.end(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>window.resources=${JSON.stringify({en:{translation:{oxsteedMail,oxsteedMailCapabilities,oxsteedParcels,common}}}).replace(/</g,'\\u003c')};window.boxWrites=[];window.quotes=[];window.sends=[];window.copied='';window.printed='';window.failOnce=true;const originalAppend=document.body.append.bind(document.body);document.body.append=(...nodes)=>{originalAppend(...nodes);for(const n of nodes)if(n.tagName==='IFRAME')n.contentWindow.print=()=>{window.printed=n.contentDocument.body.innerText;n.contentWindow.dispatchEvent(new Event('afterprint'));};};Object.defineProperty(navigator,'clipboard',{value:{writeText(v){window.copied=v;return Promise.resolve()}}});</script><script type="module" src="/app.js"></script></body></html>`);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(10000);
  const origin='http://127.0.0.1:'+server.address().port;
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  await page.goto(origin+'/parcels/mail');const box=page.locator('#mail-box'),send=page.locator('#parcel-send'),mine=page.locator('#parcel-mine');
  const m=oxsteedMail,p=oxsteedParcels;
  await page.getByRole('heading',{level:1,name:m.title}).waitFor();
  await box.getByLabel(m.pickupStation,{exact:true}).selectOption('b');
  await box.getByRole('button',{name:m.create,exact:true}).click();
  const code='OXB-123456781234123412341234567890AB';
  await box.getByText(code,{exact:true}).waitFor();
  await box.getByRole('button',{name:m.copy,exact:true}).click();assert.equal(await page.evaluate(()=>window.copied),code);
  await box.getByRole('button',{name:m.print,exact:true}).click();const printed=await page.evaluate(()=>window.printed);assert.ok(printed.includes(code)&&printed.includes(m.pinWarning));assert.ok(!printed.includes('Cap-Haitien')&&!printed.includes('fixture'));
  await box.getByLabel(m.pickupStation,{exact:true}).selectOption('a');await box.getByRole('button',{name:m.change,exact:true}).click();
  await box.getByText('Port-au-Prince Ouest (HT)',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.boxWrites),[{stationId:'b',revision:0},{stationId:'a',revision:1}]);
  await send.getByRole('checkbox',{name:m.sendToBox}).check();
  assert.equal(await send.getByLabel(p.recipientAccountId,{exact:true}).count(),0);assert.equal(await send.getByLabel(p.recipientPhone,{exact:true}).count(),0);
  await send.getByLabel(m.address,{exact:true}).fill(code);
  await send.getByLabel(p.originStation,{exact:true}).selectOption('a');
  assert.equal(await send.getByLabel(p.originStation,{exact:true}).locator('option[value="us"]').count(),0);
  await send.getByRole('checkbox',{name:p.attestation}).check();
  await send.getByRole('button',{name:p.getQuote,exact:true}).click();
  await send.locator('.dpx-quote-summary').getByText('Cap-Haitien (HT)',{exact:false}).waitFor();
  await send.getByRole('button',{name:p.sendButton,exact:true}).click();
  await page.getByText(m.quoteChanged,{exact:true}).waitFor();assert.equal(await send.getByRole('button',{name:p.sendButton,exact:true}).isDisabled(),true);
  await send.getByRole('button',{name:p.getQuote,exact:true}).click();await send.locator('.dpx-quote-summary').waitFor();
  await send.getByRole('button',{name:p.sendButton,exact:true}).click();
  await send.getByText('OX-MAIL-TRACK',{exact:true}).waitFor();
  const sent=await page.evaluate(()=>window.sends[0]);
  assert.equal(sent.mailBoxCode,code);assert.equal(sent.mailBoxRevision,4);assert.equal(sent.mailQuoteHash,'a'.repeat(64));assert.equal(sent.recipientUserId,null);assert.equal(sent.destStationId,null);assert.equal(sent.serviceType,'station_station');
  await mine.getByLabel(m.mailbox,{exact:true}).selectOption('recipient');
  await mine.getByText('INBOUND',{exact:true}).waitFor();assert.equal(await mine.getByText('OUTBOUND',{exact:true}).count(),0);
  await mine.getByRole('button',{name:common.loadMore,exact:true}).click();await mine.getByText('OLDER-INBOUND',{exact:true}).waitFor();assert.ok(await mine.getByText('INBOUND',{exact:true}).isVisible());
  await mine.getByLabel(m.mailbox,{exact:true}).selectOption('sender');
  await mine.getByText('OUTBOUND',{exact:true}).waitFor();assert.equal(await mine.getByText('ORDINARY',{exact:true}).count(),0);
  await page.setViewportSize({width:320,height:720});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'small-screen address stays within viewport');
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});

test('forwarding charge panel requires explicit confirmation, parks uncertain responses, and displays approved-provider readiness without secrets',async()=>{
 const fixture=`
 const pending={mode:'external_signed',state:'pending',amountMinor:151,currency:'USD',canPay:true,canCancel:true};
 let state={...pending,state:'unpaid'},rows=[{id:'carrier',name:'Synthetic carrier',code:'FIXTURE',revision:0,enabled:false,providerConfigured:true,providerMatchesApproval:false,creditReady:false}];
 export default {
 async get(url){if(url.endsWith('/admin/settlement'))return {data:{carriers:rows}};if(url.endsWith('/payment'))return {data:state};throw Error('unexpected read');},
 async post(url,body){window.writes.push({url,body});if(window.writes.length===1){state={...pending};throw Error('uncertain response');}return {data:{...pending,checkoutUrl:'https://checkout.example.com/pay?intent=opaque&signature=synthetic'}};},
 async put(url,body){window.approvals.push(body);rows=[{...rows[0],revision:1,enabled:true,mode:'external_signed',providerMatchesApproval:true}];return {data:{}};}
 };
 `;
 const mocks={'../../api/axios':fixture,'../../context/AuthContext':"export const useAuth=()=>({user:{id:'synthetic',role:'customer'}})"};
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import i18n from 'i18next';import {initReactI18next} from 'react-i18next';import MailSettlement,{MailSettlementAdmin} from './src/pages/oxsteed-mail/MailSettlement.jsx';i18n.use(initReactI18next).init({lng:'en',resources:{en:{translation:{}}}}).then(()=>createRoot(document.getElementById('root')).render(<><MailSettlement manifestId="manifest"/><MailSettlementAdmin/></>));`},bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'settlement-fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(bundle.outputFiles[0].contents);}res.setHeader('Content-Type','text/html;charset=utf-8');res.end('<html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script>window.writes=[];window.approvals=[]</script><script type="module" src="/app.js"></script></html>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
   browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
   const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(10000);
   const origin='http://127.0.0.1:'+server.address().port;await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
   await page.goto(origin+'/');
   const panel=page.getByRole('region',{name:'Overseas forwarding charges'});
   await panel.getByRole('checkbox').first().waitFor();
   const pay=panel.getByRole('button',{name:/checkout/i});assert.equal(await pay.isDisabled(),true);
   await panel.getByRole('checkbox').first().check();await pay.click();await panel.getByRole('alert').waitFor();
   assert.equal(await panel.getByRole('link').count(),0);assert.equal(await page.evaluate(()=>window.writes.length),1);
   await panel.getByRole('button',{name:'Refresh payment status'}).click();
   await panel.getByRole('checkbox').first().check();await pay.click();
   const link=panel.getByRole('link');await link.waitFor();
   assert.equal(await link.getAttribute('href'),'https://checkout.example.com/pay?intent=opaque&signature=synthetic');
   assert.match(await link.getAttribute('rel'),/noreferrer/);
   assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>x.body),[{totalMinor:151,currency:'USD',confirmed:true},{totalMinor:151,currency:'USD',confirmed:true}]);
   const admin=page.locator('section').last();await admin.getByRole('combobox').selectOption('external_signed');
   await admin.getByRole('textbox').fill('REVIEW-001');await admin.getByRole('checkbox').check();
   await admin.getByRole('button',{name:/approve/i}).click();
   await page.waitForFunction(()=>window.approvals.length===1);
   assert.deepEqual(await page.evaluate(()=>window.approvals[0]),{revision:0,enabled:true,mode:'external_signed',payeeBusinessId:null,readinessRef:'REVIEW-001',confirmed:true});
   assert.equal(await admin.getByRole('textbox').count(),1);
   await page.setViewportSize({width:320,height:720});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
