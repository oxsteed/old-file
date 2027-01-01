'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createRequire}=require('node:module');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const root=path.resolve(__dirname,'../..');
const deps=process.env.STATION_COUNTER_CLIENT_DEPS || path.join(root,'client/node_modules');
const req=createRequire(path.join(deps,'../package.json'));
const {build}=req('esbuild'),{chromium}=req('playwright-core');
const read=file=>{const p=path.join(root,file);return fs.existsSync(p)?fs.readFileSync(p,'utf8'):
 execFileSync('git',['show','HEAD:'+file],{cwd:root,maxBuffer:16*1024*1024}).toString();};
const langData=Object.fromEntries(['ht','fr','en','es','ar'].map(l=>{
 const {oxsteedParcels,oxsteedMail,common}=JSON.parse(read('client/src/locales/'+l+'.json'));return [l,{translation:{oxsteedParcels,oxsteedMail,common}}];
}));
const fixture={
 '../api/axios':`
 export default {
 async get(url){ if(url==='/parcels/mail/box')return {data:{enabled:false,box:null,stations:[]}}; if(url==='/parcels/stations')return {data:{stations:[{id:'a',name:'Mache A',country_code:'HT'},{id:'b',name:'Mache B',country_code:'HT'}]}};
 if(url==='/parcels/shipments/mine')return {data:{userId:'fixture',shipments:[]}};
 if(url==='/parcels/driver/offers')throw {response:{status:403,data:{code:'parcel_driver_required'}}};
 throw Error('unexpected fixture read');},
 async post(url){if(url==='/parcels/quote')return {data:{quote:{currency:'HTG',distanceKnown:true,totalMinor:0,baseMinor:0,distanceMinor:0,weightMinor:0,urgencyMinor:0,handlingOriginMinor:0,handlingDestMinor:0,insuranceMinor:0,storageFreeDays:2,storageFeePerDayMinor:0}}};
 if(url==='/parcels/shipments'&&window.allowFixtureCreate){window.fixtureCreates++;await new Promise(r=>setTimeout(r,window.createDelay));return {data:{shipment:{tracking_code:'OXL-AB12345678'}}};}
 throw Error('all other writes blocked');}
 };`,
 '../components/SectionLoadError':`export default ()=>null;`,
 '../context/AuthContext':`export const useAuth=()=>({user:{id:'fixture',role:'helper'}});`,
 '../api/delivery':`export const deliveryMoney=(n,l,c)=>new Intl.NumberFormat(l,{style:'currency',currency:c}).format(n/100);`,
};
test('Parcel assisted speech uses actual Creole voice, never French substitution or false mutation error',async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'oxsteed-parcel-voice-'));
 let browser,server;
 try{
  for(const name of ['OxsteedParcelsPage.jsx','OxsteedMailBox.jsx','parcelStationReference.js','creditVoice.js','logistics/hub/retailStationCopy.js','oxsteed-mail/MailPhysicalDelivery.jsx','oxsteed-mail/MailExpansionHub.jsx','oxsteed-mail/MailStationDesk.jsx','oxsteed-mail/MailAssisted.jsx','oxsteed-mail/MailBusiness.jsx','oxsteed-mail/MailInternational.jsx','oxsteed-mail/MailSettlement.jsx','oxsteed-mail/mailSettlementText.js','oxsteed-mail/MailDigital.jsx']){
   const p=path.join(temp,'src/pages',name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,read('client/src/pages/'+name));
  }
  fs.symlinkSync(deps,path.join(temp,'node_modules'),'dir');
  const bundle=await build({stdin:{resolveDir:temp,loader:'jsx',contents:`
   import React from 'react';import {createRoot} from 'react-dom/client';import i18n from 'i18next';import {initReactI18next} from 'react-i18next';import Parcel from './src/pages/OxsteedParcelsPage.jsx';
   i18n.use(initReactI18next).init({resources:window.resources,lng:'ht',fallbackLng:'en',interpolation:{escapeValue:false}}).then(()=>{
    window.changeLanguage=lang=>i18n.changeLanguage(lang);
    createRoot(document.getElementById('root')).render(<Parcel/>);});
  `},bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'fixture',setup(b){
   b.onResolve({filter:/.*/},a=>{const key=a.path.replace(/^\.\.\/\.\.\//,"../");return fixture[key]?{path:key,namespace:'fixture'}:undefined;});
   b.onResolve({filter:/\.css$/},()=>({path:'css',namespace:'empty'}));
   b.onLoad({filter:/.*/,namespace:'empty'},()=>({contents:'',loader:'js'}));
   b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:fixture[a.path],loader:'jsx',resolveDir:temp}));
  }}]});
  server=http.createServer((r,s)=>{
   if(r.url==='/app.js'){s.setHeader('Content-Type','text/javascript');return s.end(bundle.outputFiles[0].contents);}
   s.setHeader('Content-Type','text/html;charset=utf-8');s.end(`<!doctype html><html lang="ht"><body><div id="root"></div><script>
   window.resources=${JSON.stringify(langData).replace(/</g,'\\u003c')};window.allowFixtureCreate=true;window.fixtureCreates=0;window.createDelay=0;
   window.voices=[{lang:'fr-FR'}];window.spoken=[];window.speechThrows=false;
   const synth=new EventTarget();synth.getVoices=()=>window.voices;synth.cancel=()=>{};synth.speak=u=>{if(window.speechThrows)throw Error('device unavailable');window.lastUtterance=u;window.spoken.push({text:u.text,lang:u.lang,voice:u.voice?.lang});};
   Object.defineProperty(window,'speechSynthesis',{value:synth});window.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
   </script><script type="module" src="/app.js"></script></body></html>`);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
  const page=await browser.newPage();page.setDefaultTimeout(10000);
  const origin='http://127.0.0.1:'+server.address().port;
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  await page.goto(origin+'/parcels');
  const ht=langData.ht.translation.oxsteedParcels;
  const notice=page.getByText(ht.voiceNoCreole,{exact:true});
  await page.getByRole('checkbox',{name:ht.assisted,exact:true}).check();
  await notice.waitFor();
  await page.getByLabel(ht.recipientName,{exact:true}).fill('Synthetic recipient');
  await page.getByLabel(ht.recipientAccountId,{exact:true}).fill('synthetic-account');
  await page.getByLabel(ht.originStation,{exact:true}).selectOption('a');
  await page.getByLabel(ht.destStation,{exact:true}).selectOption('b');
  await page.locator('#parcel-send select').filter({has:page.locator('option[value=HTG]')}).selectOption('HTG');
  await page.getByRole('checkbox',{name:ht.attestation,exact:true}).check();
  const create=async()=>{
   await page.getByRole('button',{name:ht.getQuote,exact:true}).click();
   await page.locator('.dpx-quote-summary').waitFor();
   await page.getByRole('button',{name:ht.sendButton,exact:true}).click();
   await page.getByText(ht.success,{exact:true}).waitFor();
  };
  // Purely local synthetic create results exercise the existing success speech
  // handler without actual order, account, funds, provider or custody.
  await create(); assert.equal(await page.evaluate(()=>window.spoken.length),0);
  assert.equal(await page.getByText(ht.error,{exact:true}).count(),0);
  await page.evaluate(()=>{window.voices.push({lang:'ht-HT'});speechSynthesis.dispatchEvent(new Event('voiceschanged'));});
  await notice.waitFor({state:'detached'});
  await create();
  assert.deepEqual(await page.evaluate(()=>window.spoken),[{text:ht.createdSpoken,lang:'ht-HT',voice:'ht-HT'}]);
  await page.evaluate(()=>window.lastUtterance.onerror());await notice.waitFor();
  await page.evaluate(()=>window.speechThrows=true);
  await create();await notice.waitFor();
  assert.equal(await page.getByText(ht.error,{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.fixtureCreates),3);
  // Switching off assistance hides the warning and prevents subsequent speech.
  await page.getByRole('checkbox',{name:ht.assisted,exact:true}).uncheck();await notice.waitFor({state:'detached'});
  await create();
  assert.equal(await page.evaluate(()=>window.spoken.length),1);
  await page.getByRole('checkbox',{name:ht.assisted,exact:true}).check();
  await page.evaluate(()=>{window.speechThrows=false;window.createDelay=400;});
  await page.getByRole('button',{name:ht.getQuote,exact:true}).click();
  await page.locator('.dpx-quote-summary').waitFor();
  await page.getByRole('button',{name:ht.sendButton,exact:true}).click();
  await page.evaluate(()=>window.changeLanguage('fr'));
  await page.waitForFunction(()=>window.fixtureCreates===5);
  await page.waitForTimeout(550);
  assert.equal(await page.evaluate(()=>window.spoken.length),1,'old language speech suppressed');
 }finally{await browser?.close();if(server)await new Promise(r=>server.close(r));fs.rmSync(temp,{recursive:true,force:true});}
});
