'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
test('real Mail hubs enforce recipient consent, secure download and admin metadata-only controls',async()=>{
 const fixture=`
 const root='/parcels/mail/digital';
 const caps={mailEnabled:true,capabilities:[{key:'digital',enabled:true,revision:7}]};
 const piece={shipmentId:'synthetic-shipment',trackingCode:'SYNTHETIC-TRACK',stationName:'Fixture Station'};
 const quote={...piece,revision:7,amountMinor:0,currency:'USD',consentVersion:'fixture-v1',retentionDays:30,consentExpiresHours:24};
 let consented=false,revoked=false,held=false;
 const scan=()=>({id:'synthetic-scan',trackingCode:piece.trackingCode,stationName:piece.stationName,state:revoked?'revoked':'ready',consentAt:'2026-12-31T12:00:00Z',retainUntil:'2027-01-30T12:00:00Z',uploadedAt:'2026-12-31T12:30:00Z',reviewState:held?'held':'pending',downloadable:!revoked&&!held,mimeType:'application/pdf'});
 const calls=(method,url,body,options)=>window.mailCalls.push({method,url,body,options});
 export default{
 async get(url,options){
  calls('GET',url,null,options);
  if(url==='/parcels/mail/capabilities'||url==='/parcels/mail/capabilities/admin')return {data:caps};
  if(url===root+'/mine')return {data:{enabled:true,eligible:consented?[]:[piece],scans:consented?[scan()]:[]}};
  if(url===root+'/shipments/synthetic-shipment/quote'){
    if(window.deferQuote)await new Promise(resolve=>{window.releaseQuote=resolve;});
    window.deferQuote=false;return {data:quote};
  }
  if(url===root+'/admin/review')return {data:{enabled:true,scans:[{...scan(),downloadable:true}]}};
  if(url===root+'/admin/review/synthetic-scan/audit')return {data:{events:[{action:'consented',created_at:'2026-12-31T12:00:00Z',actor_id:'synthetic-actor'}]}};
  if(url===root+'/scans/synthetic-scan/audit')return {data:{events:[{action:'downloaded',created_at:'2026-12-31T12:40:00Z'}]}};
  throw new Error('Unexpected GET '+url);
 },
 async post(url,body,options){
  calls('POST',url,body,options);
  if(url===root+'/shipments/synthetic-shipment/consent'){consented=true;return {data:{ok:true}}}
  if(url===root+'/scans/synthetic-scan/ticket')return {data:{token:'synthetic-one-time-ticket'}};
  if(url===root+'/scans/synthetic-scan/download')return {data:new Blob(['synthetic PDF bytes'],{type:'application/pdf'})};
  if(url===root+'/scans/synthetic-scan/revoke'){revoked=true;return {data:{ok:true}}}
  if(url===root+'/admin/review/synthetic-scan'){held=body.decision==='held';return {data:{ok:true}}}
  throw new Error('Unexpected POST '+url);
 }
 };
 `;
 const mocks={'../../api/axios':fixture,'../../context/AuthContext':"export const useAuth=()=>({user:{id:'synthetic-owner',role:'admin'}})",'../../components/SectionLoadError':"export default ({onRetry})=><button onClick={onRetry}>Retry</button>"};
 const catalog=JSON.parse(fs.readFileSync(path.join(root,'src/locales/en.json'),'utf8'));
 const {mailDigital,oxsteedMailCapabilities,common}=catalog;
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import i18n from 'i18next';import {initReactI18next} from 'react-i18next';import Hub from './src/pages/oxsteed-mail/MailExpansionHub.jsx';import Admin from './src/pages/oxsteed-mail/MailOperationsAdmin.jsx';i18n.use(initReactI18next).init({resources:window.resources,lng:'en',fallbackLng:'en',defaultNS:'common',ns:['common'],interpolation:{escapeValue:false}}).then(()=>createRoot(document.getElementById('root')).render(<><main id="recipient"><Hub/></main><aside id="admin"><Admin/></aside></>));`},bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));b.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}));}}]});
 const css=fs.readFileSync(path.join(root,'src/pages/oxsteed-mail/MailExpansion.css'),'utf8');
 const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(bundle.outputFiles[0].contents);}res.setHeader('Content-Type','text/html;charset=utf-8');res.end(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>window.mailCalls=[];window.deferQuote=false;window.resources=${JSON.stringify({en:{common:{mailDigital,oxsteedMailCapabilities,common}}}).replace(/</g,'\\u003c')};</script><script type="module" src="/app.js"></script></body></html>`);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844},acceptDownloads:true});page.setDefaultTimeout(10000);
  const origin='http://127.0.0.1:'+server.address().port;
  await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  const recipient=page.locator('#recipient'),admin=page.locator('#admin'),d=mailDigital,c=oxsteedMailCapabilities;
  await page.goto(origin);
  const digitalTab=recipient.getByRole('button',{name:c.name.digital,exact:true});
  await digitalTab.click();await recipient.getByText('SYNTHETIC-TRACK',{exact:true}).waitFor();
  // Pending quote is private to the selected panel. Switching away then
  // back must ignore a response belonging to the old panel instance.
  await page.evaluate(()=>{window.deferQuote=true;});
  await recipient.getByRole('button',{name:d.quote,exact:true}).click();
  await page.waitForFunction(()=>typeof window.releaseQuote==='function');
  await digitalTab.click();
  await page.evaluate(()=>window.releaseQuote());
  await digitalTab.click();await recipient.getByText('SYNTHETIC-TRACK',{exact:true}).waitFor();
  assert.equal(await recipient.getByRole('region',{name:d.quote}).count(),0);
  await recipient.getByRole('button',{name:d.quote,exact:true}).click();
  const quotePanel=recipient.getByRole('region',{name:d.quote});
  await quotePanel.waitFor();
  await quotePanel.getByText(d.price.replace('{{price}}','$0.00')).waitFor();
  await quotePanel.getByText(d.terms.replace('{{hours}}','24').replace('{{days}}','30')).waitFor();
  const accept=quotePanel.getByRole('button',{name:d.acceptConsent});
  assert.equal(await accept.isDisabled(),true);
  await quotePanel.getByRole('checkbox',{name:d.consentCheckbox}).check();
  await digitalTab.click();await digitalTab.click();
  await recipient.getByText('SYNTHETIC-TRACK',{exact:true}).waitFor();
  await recipient.getByRole('button',{name:d.quote,exact:true}).click();await quotePanel.waitFor();
  assert.equal(await accept.isDisabled(),true);
  assert.equal(await page.evaluate(()=>window.mailCalls.filter(x=>x.url.endsWith('/consent')).length),0);
  await quotePanel.getByRole('checkbox',{name:d.consentCheckbox}).check();await accept.click();
  await recipient.getByText(d.consentSaved,{exact:true}).waitFor();
  const consent=await page.evaluate(()=>window.mailCalls.find(x=>x.url.endsWith('/consent')));
  assert.deepEqual(consent.body,{accepted:true,revision:7,amountMinor:0,currency:'USD',consentVersion:'fixture-v1'});
  await recipient.getByRole('button',{name:d.download,exact:true}).waitFor();
  const downloaded=page.waitForEvent('download');
  await recipient.getByRole('button',{name:d.download,exact:true}).click();
  const file=await downloaded;assert.equal(file.suggestedFilename(),'oxsteed-mail-scan.pdf');
  const bytes=fs.readFileSync(await file.path(),'utf8');assert.equal(bytes,'synthetic PDF bytes');
  const calls=await page.evaluate(()=>window.mailCalls);
  const ticketIndex=calls.findIndex(x=>x.url.endsWith('/ticket')),downloadIndex=calls.findIndex(x=>x.url.endsWith('/download'));
  assert.ok(ticketIndex>=0&&downloadIndex>ticketIndex);
  assert.deepEqual(calls[downloadIndex].body,{token:'synthetic-one-time-ticket'});assert.deepEqual(calls[downloadIndex].options,{responseType:'blob'});
  assert.equal(await recipient.getByText('synthetic-one-time-ticket',{exact:true}).count(),0);
  await recipient.getByRole('button',{name:d.audit,exact:true}).click();await recipient.getByRole('region',{name:d.audit}).waitFor();
  await digitalTab.click();await digitalTab.click();await recipient.getByRole('button',{name:d.download,exact:true}).waitFor();
  assert.equal(await recipient.getByRole('region',{name:d.audit}).count(),0);
  await admin.getByRole('button',{name:c.operations,exact:true}).click();
  await admin.getByRole('button',{name:c.operationTabs.digital,exact:true}).click();
  await admin.getByText(d.adminDescription,{exact:true}).waitFor();await admin.getByText('SYNTHETIC-TRACK',{exact:true}).waitFor();
  // Even a defensive fixture that accidentally marks metadata downloadable
  // must not render owner document, upload or revocation actions for admin.
  for(const name of [d.download,d.upload,d.revoke,d.quote,d.acceptConsent])assert.equal(await admin.getByRole('button',{name,exact:true}).count(),0);
  await admin.getByRole('button',{name:d.audit,exact:true}).click();
  await admin.getByRole('region',{name:d.audit}).getByText(/synthetic-actor/).waitFor();
  await admin.getByRole('button',{name:d.hold,exact:true}).click();
  await admin.getByText(d.reviewSaved,{exact:true}).waitFor();
  const final=await page.evaluate(()=>window.mailCalls);
  assert.equal(final.filter(x=>x.url.endsWith('/ticket')).length,1);
  assert.equal(final.filter(x=>x.url.endsWith('/download')).length,1);
  assert.deepEqual(final.find(x=>x.method==='POST'&&x.url.includes('/admin/review/')).body,{decision:'held'});
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
