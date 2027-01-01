'use strict';
// S10 source-only route-component rehearsal. No live auth, API, provider, money or printer.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {createRequire}=require('node:module');
const fs=require('node:fs'), path=require('node:path'), os=require('node:os'), http=require('node:http');
const root=path.resolve(__dirname,'../../..');
const deps=process.env.STATION_COUNTER_CLIENT_DEPS || path.join(root,'client/node_modules');
const req=createRequire(path.join(deps,'../package.json'));
const {build}=req('esbuild'),{chromium}=req('playwright-core');
const read=file=>execFileSync('git',['show','HEAD:'+file],{cwd:root,maxBuffer:16*1024*1024}).toString();
const langs=['ht','fr','en','es','ar'];
const resources=Object.fromEntries(langs.map(lang=>{
 const {oxsteedParcels,common}=JSON.parse(read('client/src/locales/'+lang+'.json'));
 return [lang,{translation:{oxsteedParcels,common}}];
}));
const parcel=lang=>resources[lang].translation.oxsteedParcels;
const fixtures={
 '../api/axios':`
 const delay=()=>new Promise(r=>setTimeout(r,250));
 const desk={id:'desk',tracking_code:'OXL-AB12345678',status:'at_dest_station',roles:['dest_station'],dest_station_id:'b',
 pending_handoff:null,pending_handoff_by_me:false,storage_hold_expired:false,recipient_name:'PRIVATE-NAME',recipient_phone:'PRIVATE-PHONE',total_minor:1234,currency:'HTG'};
 export default {
 async get(url){if(url==='/parcels/mail/box')return {data:{enabled:false,box:null,stations:[]}};await delay(); if(window.offline)throw Error('offline');
 if(url==='/parcels/stations')return {data:{stations:[{id:'a',name:'Mache A',territory:'Ouest',country_code:'HT'},{id:'b',name:'Maché B',territory:'Ouest',country_code:'HT'}]}};
 if(url==='/parcels/shipments/mine')return {data:{userId:'fixture',shipments:[desk]}};
 if(url==='/parcels/driver/offers')throw {response:{status:403,data:{code:'parcel_driver_required'}}};
 if(url.startsWith('/parcels/track/'))return {data:{shipment:{tracking_code:desk.tracking_code,status:'at_dest_station'},custody:[{event_type:'arrived_dest',created_at:'2026-12-29T03:10:00Z'}]}};
 throw Error('unexpected read');},
 async post(url,body){if(url!=='/parcels/quote'){window.writes++;throw Error('all writes blocked');}
 window.quotes.push(body);await delay();if(window.offline)throw Error('offline');return {data:{quote:{currency:'HTG',distanceKnown:true,totalMinor:1234,baseMinor:500,distanceMinor:234,weightMinor:200,urgencyMinor:0,handlingOriginMinor:100,handlingDestMinor:100,insuranceMinor:100,storageFreeDays:2,storageFeePerDayMinor:100}}};}
 };`,
 '../components/SectionLoadError':`import React from 'react';import {useTranslation} from 'react-i18next';export default function({onRetry}){const {t}=useTranslation();return <div role="alert"><button onClick={onRetry}>{t('common.retry')}</button></div>;}`,
 '../context/AuthContext':`export const useAuth=()=>({user:{id:'fixture',role:'helper'}});`,
 '../api/delivery':`export const deliveryMoney=(minor,lang,currency)=>new Intl.NumberFormat(lang,{style:'currency',currency}).format(minor/100);`,
};
test('S10 actual parcel component: multilingual desk, private tracking print and low-bandwidth failure, without writes',async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'oxsteed-counter-'));
 let server,browser;
 try{
  // Materialize immutable source files only, including styles, the parcel
  // components and the existing shared language voice helper, so sparse local worktrees and protected CI use the same source.
  const sourceFiles=['src/pages/OxsteedParcelsPage.jsx','src/pages/OxsteedMailBox.jsx','src/pages/oxsteed-mail/MailPhysicalDelivery.jsx','src/pages/oxsteed-mail/MailExpansionHub.jsx','src/pages/oxsteed-mail/MailStationDesk.jsx','src/pages/oxsteed-mail/MailAssisted.jsx','src/pages/oxsteed-mail/MailBusiness.jsx','src/pages/oxsteed-mail/MailInternational.jsx','src/pages/oxsteed-mail/MailSettlement.jsx','src/pages/oxsteed-mail/mailSettlementText.js','src/pages/oxsteed-mail/MailDigital.jsx','src/pages/oxsteed-mail/MailExpansion.css','src/pages/oxsteed-mail/MailBusiness.css','src/pages/parcelStationReference.js','src/pages/creditVoice.js','src/pages/logistics/hub/retailStationCopy.js','src/index.css',
    'src/pages/OxsteedVerifyPage.css','src/styles/LogisticsExperience.css','src/styles/DriverParcelExperience.css'];
  for(const file of sourceFiles){const dest=path.join(temp,file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,read('client/'+file));}
  fs.symlinkSync(deps,path.join(temp,'node_modules'),'dir');
  const bundle=await build({stdin:{resolveDir:temp,loader:'jsx',contents:`
    import React from 'react';import {createRoot} from 'react-dom/client';import i18n from 'i18next';import {initReactI18next} from 'react-i18next';import Parcel from './src/pages/OxsteedParcelsPage.jsx';
    i18n.use(initReactI18next).init({resources:window.resources,lng:'ht',fallbackLng:'en',interpolation:{escapeValue:false}}).then(()=>{
    window.changeLanguage=async lang=>{await i18n.changeLanguage(lang);document.documentElement.lang=lang;document.documentElement.dir=i18n.dir();};
    createRoot(document.getElementById('root')).render(<Parcel/>);});
  `},bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'fixture',setup(b){
    b.onResolve({filter:/.*/},a=>{const key=a.path.replace(/^\.\.\/\.\.\//,"../");return fixtures[key]?{path:key,namespace:'fixture'}:undefined;});
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:fixtures[a.path],loader:'jsx',resolveDir:temp}));
    b.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}));
  }}]});
  const css=sourceFiles.filter(f=>f.endsWith('.css')).map(f=>fs.readFileSync(path.join(temp,f),'utf8')).join('\n');
  server=http.createServer((r,s)=>{
   if(r.url==='/app.js'){s.setHeader('Content-Type','text/javascript');return s.end(bundle.outputFiles[0].contents);}
   s.setHeader('Content-Type','text/html;charset=utf-8');
   s.end(`<!doctype html><html lang="ht" dir="ltr"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>window.resources=${JSON.stringify(resources).replace(/</g,'\\u003c')};window.quotes=[];window.writes=0;window.offline=false;
   window.voices=[{lang:'fr-FR'}];window.spoken=0;
   const synth=new EventTarget();synth.getVoices=()=>window.voices;synth.cancel=()=>{};
   synth.speak=()=>{window.spoken++;throw Error('audio playback is blocked in this read-only fixture');};
   Object.defineProperty(window,'speechSynthesis',{value:synth});window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};</script><script type="module" src="/app.js"></script></body></html>`);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:320,height:790},timezoneId:'America/Port-au-Prince'});
  page.setDefaultTimeout(8000);
  const origin='http://127.0.0.1:'+server.address().port;
  await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  await page.goto(origin+'/parcels');
  // Real updated parcel component must refuse a French-only device as Creole
  // speech and show the translated written fallback, never play audio here.
  const assisted=page.getByRole('checkbox',{name:parcel('ht').assisted,exact:true});
  await assisted.check();
  const voiceNotice=page.getByText(parcel('ht').voiceNoCreole,{exact:true});
  await voiceNotice.waitFor();
  await page.evaluate(()=>{window.voices.push({lang:'ht-HT'});speechSynthesis.dispatchEvent(new Event('voiceschanged'));});
  await voiceNotice.waitFor({state:'detached'});
  await assisted.uncheck();
  assert.equal(await page.evaluate(()=>window.spoken),0);
  const mine=page.locator('#parcel-mine');
  await mine.getByRole('button',{name:parcel('ht').printReference,exact:true}).waitFor();
  const code=mine.getByRole('searchbox');await code.fill('OXL-AB12345678');
  // Trap printer failure followed by a successful synthetic print; no browser
  // native dialog, file download or physical printing.
  await page.evaluate(()=>{
   const append=document.body.append.bind(document.body);window.printFails=true;
   document.body.append=(...nodes)=>{append(...nodes);const f=nodes[0];if(f.tagName!=='IFRAME')return;
    f.contentWindow.print=()=>{if(window.printFails)throw Error('printer offline');
    const doc=f.contentDocument;window.printed={lang:doc.documentElement.lang,dir:doc.documentElement.dir,text:doc.body.innerText,
      controls:doc.querySelectorAll('input,button,script,img').length};f.contentWindow.dispatchEvent(new Event('afterprint'));};};
  });
  await mine.getByRole('button',{name:parcel('ht').printReference,exact:true}).click();
  await page.getByText(parcel('ht').printUnavailable,{exact:true}).waitFor();
  assert.equal(await page.locator('.dpx-reference-frame').count(),0);
  await page.evaluate(()=>{window.printFails=false;return window.changeLanguage('fr');});
  await mine.getByRole('button',{name:parcel('fr').printReference,exact:true}).click();
  const slip=await page.evaluate(()=>window.printed);
  assert.deepEqual([slip.lang,slip.dir,slip.controls],['fr','ltr',0]);
  assert.ok(slip.text.includes(parcel('fr').referenceHelp));
  assert.match(slip.text,/OXL-AB12345678/);
  assert.doesNotMatch(slip.text,/PRIVATE-NAME|PRIVATE-PHONE|12[.,]34/);
  await page.evaluate(()=>window.changeLanguage('ht'));
  await mine.getByRole('button',{name:parcel('ht').printReference,exact:true}).click();
  assert.equal((await page.evaluate(()=>window.printed)).lang,'ht');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  // Failed refresh cannot leave a stale printable authorization-looking card.
  await page.evaluate(()=>window.offline=true);
  await mine.getByRole('button',{name:resources.ht.translation.common.refresh,exact:true}).click();
  await mine.getByRole('alert').waitFor();
  assert.equal(await mine.getByRole('button',{name:parcel('ht').printReference,exact:true}).count(),0);
  await page.evaluate(()=>window.offline=false);
  await mine.getByRole('button',{name:resources.ht.translation.common.refresh,exact:true}).click();
  await mine.getByRole('button',{name:parcel('ht').printReference,exact:true}).waitFor();
  // Public tracking timestamp on a correctly configured Haiti device.
  await page.locator('#parcel-track input').fill('OXL-AB12345678');
  await page.locator('#parcel-track').getByRole('button',{name:parcel('ht').trackButton,exact:true}).click();
  const local=await page.evaluate(()=>new Date('2026-12-29T03:10:00Z').toLocaleString('ht'));
  await page.locator('#parcel-track').getByText(local,{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>Intl.DateTimeFormat().resolvedOptions().timeZone),'America/Port-au-Prince');
  // Slow quote, network cutoff, recovery and fail-closed account requirement.
  const text=parcel('ht'),send=page.getByRole('button',{name:text.sendButton,exact:true});
  await page.getByLabel(text.recipientName,{exact:true}).fill('Fixture');
  await page.getByLabel(text.originStation,{exact:true}).selectOption('a');
  await page.getByLabel(text.destStation,{exact:true}).selectOption('b');
  await page.locator('#parcel-send select').filter({has:page.locator('option[value=HTG]')}).selectOption('HTG');
  const attest=page.getByRole('checkbox',{name:text.attestation,exact:true});await attest.check();
  await page.getByRole('button',{name:text.getQuote,exact:true}).click();
  await page.locator('.dpx-quote-summary').waitFor();
  assert.ok(await send.isDisabled(),'actual journey still requires recipient account, even with no phone or street address');
  assert.equal(await page.getByLabel(text.recipientPhone,{exact:true}).inputValue(),'');
  await page.getByLabel(text.recipientAccountId,{exact:true}).fill('recipient-fixture');
  // Form change invalidates previous quote.
  assert.ok(await send.isDisabled());
  await page.evaluate(()=>window.offline=true);
  await page.getByRole('button',{name:text.getQuote,exact:true}).click();
  await page.getByText(text.error,{exact:true}).waitFor();
  assert.ok(await send.isDisabled());
  await page.evaluate(()=>window.offline=false);
  await page.getByRole('button',{name:text.getQuote,exact:true}).click();
  await page.locator('.dpx-quote-summary').waitFor();
  assert.ok(await send.isEnabled());
  // Do NOT click send: it enters existing escrow-backed create path.
  assert.equal(await page.evaluate(()=>window.writes),0);
  const q=await page.evaluate(()=>window.quotes.at(-1));
  assert.equal(q.recipientPhone,null);assert.equal(q.currency,'HTG');
  for(const lang of ['en','es','ar','fr','ht']){
    await page.evaluate(lang=>window.changeLanguage(lang),lang);
    await page.getByRole('heading',{name:parcel(lang).title,exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  }
 }finally{
  await browser?.close();
  if(server)await new Promise(r=>server.close(r));
  fs.rmSync(temp,{recursive:true,force:true});
 }
});

test('S10 existing credit voice helper refuses French-only Creole speech; localized critical keys exist',async()=>{
 const {speechLangFor,pickVoice,creoleVoiceMissing}=await import('data:text/javascript;base64,'+
   Buffer.from(read('client/src/pages/creditVoice.js')).toString('base64'));
 const french={lang:'fr-FR'},creole={lang:'ht-HT'};
 assert.equal(speechLangFor('ht'),'ht-HT');
 assert.equal(creoleVoiceMissing([french],'ht'),true);
 assert.equal(pickVoice([french],'ht'),null);
 assert.equal(creoleVoiceMissing([french,creole],'ht'),false);
 assert.equal(pickVoice([french,creole],'ht'),creole);
 assert.equal(pickVoice([french,creole],'fr'),french);
 for(const lang of langs){
  for(const key of ['title','referenceTitle','referenceHelp','printUnavailable','deskHelp','recipientAccountId','recipientPhone',
    'attestation','getQuote','quoteRequired','sendButton','error','recipientCodeOnly','voiceNoCreole']){
   assert.equal(typeof parcel(lang)[key],'string',lang+':'+key);
   assert.ok(parcel(lang)[key].trim().length>0,lang+':'+key);
  }
 }
});
