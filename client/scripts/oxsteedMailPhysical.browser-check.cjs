'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),http=require('node:http');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
test('Mail physical route admin creates reviewed window; recipient explicitly consents to private home preference',async()=>{
 const fixture=`
 const start='2027-01-10T15:00:00.000Z',end='2027-01-10T17:00:00.000Z';
 const route={id:'home-a',stationId:'station-a',mode:'home',startsAt:start,endsAt:end,feeUsdMinor:250,maxWeightGrams:2000,capacity:10,radiusMeters:3000,status:'open'};
 let preference=null,revision=0;
 export default {
 async get(url){
  if(url.endsWith('/preference'))return {data:{revision,preference}};
  if(url.endsWith('/admin/routes'))return {data:{routes:[route]}};
  if(url.endsWith('/delivery/routes'))return {data:{routes:[route]}};
  if(url==='/parcels/stations')return {data:{stations:[{id:'station-a',name:'Test Station'}]}};
  if(url.endsWith('/capabilities/admin'))return {data:{capabilities:[{key:'home',enabled:true},{key:'community',enabled:true}]}};
  throw Error('unexpected read '+url);
 },
 async put(url,p){if(!url.endsWith('/preference'))throw Error('unexpected write');window.preferenceWrites.push(p);revision++;preference=p.routeId?{routeId:p.routeId,mode:'home',destination:p.destination}:null;return {data:{revision,preference}};},
 async post(url,p){window.routeWrites.push({url,p});return {data:{route}};}
 };
 `;
 const mocks={'../../api/axios':fixture,'../../components/SectionLoadError':"export default ({onRetry})=><div role='alert'><button onClick={onRetry}>Retry</button></div>"};
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import i18n from 'i18next';import {initReactI18next} from 'react-i18next';import MailPhysicalDelivery,{MailDeliveryAdmin} from './src/pages/oxsteed-mail/MailPhysicalDelivery';i18n.use(initReactI18next).init({resources:window.resources,lng:'en',fallbackLng:'en'}).then(()=>createRoot(document.getElementById('root')).render(<><MailPhysicalDelivery enabled/><MailDeliveryAdmin/></>));`},bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const catalog=JSON.parse(fs.readFileSync(path.join(root,'src/locales/en.json'),'utf8'));const m=catalog.oxsteedMail;
 const t=k=>m[k]??'oxsteedMail.'+k;
 const tCommon=k=>catalog.common[k]??'common.'+k;
 const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(bundle.outputFiles[0].contents);}res.setHeader('Content-Type','text/html');res.end(`<!doctype html><html><body><div id="root"></div><script>window.resources=${JSON.stringify({en:{translation:{oxsteedMail:m,common:catalog.common,oxsteedParcels:catalog.oxsteedParcels}}}).replace(/</g,'\\u003c')};window.preferenceWrites=[];window.routeWrites=[];</script><script type="module" src="/app.js"></script></body></html>`);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});const page=await browser.newPage();page.setDefaultTimeout(10000);
  const origin='http://127.0.0.1:'+server.address().port;await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());await page.goto(origin);
  const pref=page.locator('section[aria-labelledby=mail-delivery-pref]'),admin=page.locator('section').filter({has:page.getByRole('heading',{name:t('deliveryAdmin'),exact:true})});
  await pref.getByLabel(t('deliveryWindow'),{exact:true}).selectOption('home-a');
  await pref.getByLabel(t('latitude'),{exact:true}).fill('18.55');await pref.getByLabel(t('longitude'),{exact:true}).fill('-72.34');await pref.getByLabel(t('landmark'),{exact:true}).fill('Synthetic private gate');
  const consent=pref.getByRole('checkbox',{name:t('deliveryConsent')});
  await consent.check();await pref.getByLabel(t('landmark'),{exact:true}).fill('New private gate');
  assert.equal(await consent.isChecked(),false);assert.equal(await pref.getByRole('button',{name:t('saveDelivery')}).isDisabled(),true);
  await consent.check();await pref.getByRole('button',{name:t('saveDelivery')}).click();await pref.getByRole('button',{name:t('clearDelivery')}).waitFor();
  const first=await page.evaluate(()=>window.preferenceWrites[0]);assert.equal(first.routeId,'home-a');assert.equal(first.feeUsdMinor,250);assert.equal(first.consent,true);assert.equal(first.destination.landmark,'New private gate');
  await pref.getByRole('button',{name:t('clearDelivery')}).click();await page.waitForFunction(()=>window.preferenceWrites.length===2);assert.equal(await page.evaluate(()=>window.preferenceWrites[1].routeId),null);
  await admin.locator('select').first().selectOption('station-a');await admin.locator('select').nth(1).selectOption('home');
  const values={bookingClosesAt:'2027-01-10T09:00',startsAt:'2027-01-10T10:00',endsAt:'2027-01-10T12:00',feeUsdMinor:'250',maxWeightGrams:'2000',capacity:'10',radiusMeters:'3000'};
  for(const [k,v] of Object.entries(values))await admin.getByLabel(t(k),{exact:true}).fill(v);
  await admin.getByRole('button',{name:t('createDeliveryRoute')}).click();
  assert.equal(await admin.getByLabel(t('feeUsdMinor'),{exact:true}).isDisabled(),true);
  assert.equal(await page.evaluate(()=>window.routeWrites.length),0);
  await admin.getByRole('button',{name:tCommon('confirm'),exact:true}).click();await page.waitForFunction(()=>window.routeWrites.length===1);
  const created=await page.evaluate(()=>window.routeWrites[0]);assert.equal(created.url,'/parcels/mail/delivery/admin/routes');assert.equal(created.p.feeUsdMinor,250);assert.equal(created.p.capacity,10);assert.equal(created.p.radiusMeters,3000);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
