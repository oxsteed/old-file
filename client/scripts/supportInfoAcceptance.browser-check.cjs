const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild'),postcss=require('postcss'),tailwind=require('@tailwindcss/postcss'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..'),dir='/tmp/support-info-acceptance';fs.mkdirSync(dir,{recursive:true});
const entry=`
import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route}from'react-router-dom';
import Safety from './src/pages/SafetyPage';import Faqs from './src/pages/FaqsPage';import Status from './src/pages/StatusPage';import Verify from './src/pages/OxsteedVerifyPage';
createRoot(document.getElementById('root')).render(<BrowserRouter><Routes><Route path="/safety" element={<Safety/>}/><Route path="/faqs" element={<Faqs/>}/><Route path="/status" element={<Status/>}/><Route path="/verify" element={<Verify/>}/></Routes></BrowserRouter>);
`;
const translation=`const resolve=(obj,parts)=>{if(!obj)return undefined;if(!parts.length)return obj;return obj[parts.join('.')]??resolve(obj[parts[0]],parts.slice(1));};const t=(k,o={})=>{const key=k.replace(/^common:/,'');const val=resolve(window.catalog,key.split('.'))??resolve(window.commonCatalog,key.split('.'));return typeof val==='string'?val.replace(/\\{\\{(\\w+)\\}\\}/g,(_,n)=>o[n]??''):(o.defaultValue??key);};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang,resolvedLanguage:document.documentElement.lang,dir:()=>document.documentElement.dir}});export default{t};`;
const auth=`import{useSyncExternalStore}from'react';import {advanceAuthEpoch}from'./src/api/authSessionEpoch.js';let revision=0;const listeners=new Set();window.switchFixtureActor=id=>{window.fixtureActor=id;advanceAuthEpoch();revision++;listeners.forEach(l=>l());};export function useAuth(){useSyncExternalStore(l=>{listeners.add(l);return()=>listeners.delete(l);},()=>revision);return{user:{id:window.fixtureActor}};}`;
const api=`
const wait=ms=>new Promise(r=>setTimeout(r,ms));const err=()=>Promise.reject(Object.assign(Error('synthetic'),{response:{status:503,data:{error:{unexpected:'Synthetic object'}}}}));const res=data=>({data});const idFor=a=>a==='actor-a'?'OXP-1111-2222-3333':'OXP-4444-5555-6666';const station={id:'station-1',name:'Synthetic station'};
const subject='OXP-9000-0000-0001';const job={id:'print-1',oxsteedId:subject,tier:2,priceMinor:1234,currencyCode:'KWD',paymentStatus:'due',status:'queued',stationId:station.id};
const cap={...(window.missingAssistedCapability?{}:{assistedSettlementAvailable:false}),enrollmentEnabled:true,credentialConfigured:true,printedCardAvailable:true,printedCardNextFree:false,printedCardNextPriceMinor:1234,printedCardCurrency:'KWD',walletAppleAvailable:false,walletGoogleAvailable:false,faceEnrollmentAvailable:false};
export default{
 async get(url,options={}){const actor=window.fixtureActor;window.reads.push({url,actor,params:options.params});
  if(url==='/verify/me'){
   if(window.delayIdentity)await wait(650);
   if(window.primaryFail)return err();
   if(actor==='actor-b')return res({identity:null,capabilities:cap});
   return res({identity:{id:'identity-a',oxsteedId:idFor(actor),tier:2,status:'active',recoveryPinSet:true},capabilities:window.unknownPrice?{...cap,printedCardNextPriceMinor:null,printedCardCurrency:null}:cap,consents:[],credentials:window.credentials||[],trustedPersons:[{oxsteed_id:'OXP-7777-8888-9999'}]});
  }
  if(url==='/credit-cashback/pin')return res(window.pinMalformed?{}:{pinSet:true,pinLocked:false});
  if(url==='/verify/recovery')return window.secondaryFail?err():res({requests:[]});
  if(url==='/verify/print-jobs')return window.secondaryFail?err():res({jobs:[]});
  if(url==='/verify/print-jobs/station-queue')return window.secondaryFail?err():res(actor==='actor-a'?{stations:[station],jobs:window.printed?[]:[job]}:{stations:[],jobs:[]});
  if(url==='/verify/recovery/station-pending'){
   if(window.secondaryFail)return err();
   if(actor!=='actor-a')return res({stations:[],requests:[]});
   const asked=options.params?.oxsteedId;
   if(asked==='OXP-0000-0000-0001'){await wait(650);return res({stations:[station],requests:[{id:'old-request',oxsteedId:asked,method:'station_procedure',status:'pending'}]});}
   if(asked==='OXP-0000-0000-0002')return res({stations:[station],requests:[{id:'own-request',oxsteedId:asked,method:'station_procedure',status:'pending',requestedByMe:true}]});
   if(asked==='OXP-0000-0000-0003')return err();
   return res({stations:[station],requests:[]});
  }
  return err();
 },
 async post(url,body){const actor=window.fixtureActor;window.writes.push({url,body,actor});
   if(url==='/verify/print-jobs/print-1/printed'){await wait(200);window.printed=true;return res({job:{...job,status:'printed',paymentStatus:'paid_at_station'},printedCard:{oxsteedId:subject,tier:2,qrToken:'fixture-printed-token',notGovernmentId:true,priceMinor:1234,currencyCode:'KWD',paymentStatus:'paid_at_station'}});}
   if(url==='/verify/credentials/verify'){await wait(200);return res({valid:true,claims:{sub:'OXP-9999-2222-1111'},currentTier:2,onlineChecked:true,offlineChecked:true});}
   if(url==='/verify/credentials'){return res({credential:{id:'cred-1',kind:body.kind,claims:{sub:idFor(actor)}},token:'fixture-personal-token'});}
   return err();
 }
};
`;
const mocks={'react-i18next':translation,'../context/AuthContext':auth,'../api/axios':api,'../../api/axios':api,'./Navbar':'export default function Nav(){return <nav aria-label="Fixture navbar"/>}','./Footer':'export default function Footer(){return <footer aria-label="Fixture footer"/>}','../components/PageMeta':'export default function Meta(){return null}'};
async function fixture(){
 const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',define:{'import.meta.env':'{}'},plugins:[{name:'support-fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const indexPath=path.join(root,'src/index.css'),index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./pages/StatusPage.jsx";\n@source "./pages/FaqsPage.jsx";\n@source "./pages/SafetyPage.jsx";\n@source "./pages/OxsteedVerifyPage.jsx";\n@source "./components/pins";\n@source "./components/PageShell.jsx";');
 const theme=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
 const checks=[],states={web:'ok',api:'ok',database:'ok',payments:'ok',credit:'ok',verify:'ok','search-maps':'ok',disk:'ok'};
 const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/health'||url.pathname==='/api/health'||url.pathname.startsWith('/api/health/probes/')){
   const key=url.pathname==='/health'?'web':url.pathname==='/api/health'?'api':url.pathname.split('/').at(-1);
   checks.push(key);const status=states[key];
   if(status==='slow')await new Promise(r=>setTimeout(r,800));
   if(status==='network'){req.socket.destroy();return;}
   if(status==='malformed'){res.setHeader('Content-Type','text/html');return res.end('<p>not a probe</p>');}
   res.statusCode=['ok','slow'].includes(status)?200:503;res.setHeader('Content-Type','application/json');
   return res.end(JSON.stringify({status:status==='slow'?'ok':status,...(url.pathname.includes('/probes/')?{component:key}:{})}));
  }
  if(url.pathname==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(js);}
  if(url.pathname==='/style.css'){res.setHeader('Content-Type','text/css');return res.end(theme+'*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}'+css);}
  if(url.pathname==='/icons/icon-192.png'){res.setHeader('Content-Type','image/png');return res.end(fs.readFileSync(path.join(root,'public/icons/icon-192.png')));}
  if(url.pathname==='/catalog.js'){res.setHeader('Content-Type','text/javascript');const lang=url.searchParams.get('lang')||'en';return res.end('window.catalog='+fs.readFileSync(path.join(root,'src/locales',lang+'.json'),'utf8')+';window.commonCatalog='+fs.readFileSync(path.join(root,'src/i18n/locales',lang,'common.json'),'utf8')+';');}
  const lang=url.searchParams.get('lang')||'en',dark=url.searchParams.has('dark'),dir=lang==='ar'?'rtl':'ltr';
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end('<!doctype html><html lang="'+lang+'" dir="'+dir+'" class="'+(dark?'dark':'')+'" data-theme="'+(dark?'dark':'light')+'" style="font-size:'+(url.searchParams.has('large')?'20':'16')+'px"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script>window.fixtureActor="actor-a";window.missingAssistedCapability=' + url.searchParams.has('missingAssistedCapability') + ';window.reads=[];window.writes=[];window.pinMalformed='+url.searchParams.has('pinMalformed')+';window.primaryFail='+url.searchParams.has('primaryFail')+';window.secondaryFail='+url.searchParams.has('secondaryFail')+';window.unknownPrice='+url.searchParams.has('unknownPrice')+';</script><script src="/catalog.js?lang='+lang+'"></script><script src="/app.js"></script></body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[],unexpected=[];
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 await page.route('**/*',r=>r.request().url().startsWith(origin+'/')||r.request().url().startsWith('data:')?r.continue():(unexpected.push(r.request().url()),r.abort()));
 return{page,browser,server,origin,errors,unexpected,checks,states};
}
const close=async f=>{await f.browser.close();f.server.closeAllConnections();await new Promise(r=>f.server.close(r));};
async function layout(page,label,selector){
 assert.equal(await page.locator('main').count(),1,label+' main');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),label+' overflow');
 const tiny=await page.locator(selector+' :is(button,input:not([type=checkbox]),select,textarea,a.ox-explore-action,a.ox-explore-filter)').evaluateAll(els=>els.filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&(r.width<43.5||r.height<43.5);}).map(e=>({text:e.textContent,width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height})));
 assert.deepEqual(tiny,[],label+' touch targets');
}
test('Safety/Faqs original content and routes, search and keyboard accordion, responsive actual UI',{timeout:180000},async()=>{
 const f=await fixture(),{page,origin}=f;
 try{
  await page.goto(origin+'/safety');await page.getByRole('heading',{name:'Safety Center',exact:true}).waitFor();
  assert.equal(await page.getByRole('link',{name:'Report an issue'}).getAttribute('href'),'/support/report');
  const section=page.getByRole('button',{name:'If something goes wrong',exact:true});await section.focus();await page.keyboard.press('Enter');await page.locator('.fm-acc-body').getByText(/contact local emergency services first/).waitFor();assert.equal(await section.getAttribute('aria-expanded'),'true');
  await page.screenshot({path:dir+'/safety-desktop.png',fullPage:true});
  await page.goto(origin+'/faqs');const search=page.getByLabel('Search questions');await search.fill('cannot-find-any-question');await page.getByText('No questions match your search and topic. Try a different search.').waitFor();
  await page.getByRole('button',{name:'Clear filters'}).click();await page.getByRole('button',{name:'Food & ordering'}).click();
  assert.equal(await page.locator('.ox-info-acc-item').count(),4);
  await search.fill('payment');assert.ok(await page.locator('.ox-info-acc-item').count()>=1);
  await page.getByRole('button',{name:'Which payment methods can I use?'}).focus();await page.keyboard.press('Enter');await page.getByText(/methods that restaurant has set up/).waitFor();
  await page.getByRole('button',{name:'Clear search'}).click();assert.equal(await page.locator('.ox-info-acc-item').count(),4);
  await page.screenshot({path:dir+'/faqs-desktop.png',fullPage:true});
  for(const [w,lang,dark,large]of[[390,'en',false,false],[320,'ar',true,true]]){
   await page.setViewportSize({width:w,height:900});
   for(const route of ['safety','faqs']){
    await page.goto(origin+'/'+route+'?lang='+lang+(dark?'&dark':'')+(large?'&large':''));
    await page.locator('.support-info h1').waitFor();await layout(page,route+' '+lang+' '+w,'.support-info');
    await page.locator(route==='safety'?'.fm-acc-button':'.ox-info-acc-item button').first().click();
    await layout(page,route+' expanded '+lang+' '+w,'.support-info');
    await page.screenshot({path:dir+'/'+route+'-'+lang+'-'+w+'.png',fullPage:true});
   }
  }
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await close(f);}
});
test('Status: real probe contract, fresh all-down, unknown/malformed/network, single in-flight request and responsive fallback',{timeout:180000},async()=>{
 const f=await fixture(),{page,origin,states,checks}=f;
 try{
  await page.goto(origin+'/status');await page.getByRole('heading',{name:'Core systems operational',exact:true}).waitFor();
  assert.equal(await page.getByRole('link',{name:'Independent status page'}).getAttribute('href'),'https://status.oxsteed.com/');
  assert.equal(await page.locator('.support-status__card').count(),8);
  assert.match(await page.locator('.support-status__hero').textContent(),/Last updated/);
  Object.keys(states).forEach(k=>states[k]='critical');
  await page.getByRole('button',{name:'Refresh',exact:true}).click();await page.getByRole('heading',{name:'OxSteed is experiencing an outage'}).waitFor();
  await page.getByRole('button',{name:'Refresh',exact:true}).waitFor();await page.waitForFunction(()=>!document.querySelector('.support-status__masthead button')?.disabled);
  assert.doesNotMatch(await page.locator('.support-status__meta').textContent(),/Not checked yet/);
  Object.assign(states,{web:'network',api:'malformed',database:'unknown',payments:'unknown',credit:'unknown',verify:'unknown','search-maps':'unknown',disk:'unknown'});
  await page.getByRole('button',{name:'Refresh',exact:true}).click();await page.getByRole('heading',{name:'Status unknown',exact:true}).waitFor();
  await page.waitForFunction(()=>!document.querySelector('.support-status__masthead button')?.disabled);
  assert.equal(await page.locator('.support-status__card .support-status-badge--unknown').count(),8);
  await page.screenshot({path:dir+'/status-unknown.png',fullPage:true});
  Object.keys(states).forEach(k=>states[k]='slow');const before=checks.length;
  await page.getByRole('button',{name:'Refresh',exact:true}).click();assert.equal(await page.getByRole('button',{name:'Refresh',exact:true}).isDisabled(),true);
  await page.waitForFunction(()=>!document.querySelector('.support-status__masthead button')?.disabled);
  assert.equal(checks.length-before,8);
  Object.keys(states).forEach(k=>states[k]='ok');
  for(const [w,lang,dark,large]of[[1280,'en',false,false],[390,'en',false,false],[320,'ar',true,true]]){
   await page.setViewportSize({width:w,height:900});
   await page.goto(origin+'/status?lang='+lang+(dark?'&dark':'')+(large?'&large':''));
   await page.locator('.support-status__hero--operational').waitFor();
   await layout(page,'status '+lang+' '+w,'.support-status');
   await page.screenshot({path:dir+'/status-'+lang+'-'+w+'.png',fullPage:true});
  }
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await close(f);}
});
test('Verify: actor scope, exact print price, station recipient card, stale/private recovery lookup and real gate/error states',{timeout:180000},async()=>{
 const f=await fixture(),{page,origin}=f;
 try{
  await page.goto(origin+'/verify');
  await page.locator('.verify-hero-summary').getByText('OXP-1111-2222-3333',{exact:true}).waitFor();
  assert.equal(await page.locator('main').count(),1);
  assert.match(await page.locator('#verify-credentials').textContent(),/KWD\s+1\.234/);
  const print=page.locator('#verify-station-print'),mark=print.getByRole('button',{name:'Mark printed'});
  await print.locator('#verify-assisted-settlement-unavailable').waitFor();assert.equal(await print.locator('#verify-assisted-settlement-unavailable').textContent(),'Unavailable');
  assert.equal(await print.getByRole('button',{name:'Settle as pass',exact:true}).count(),0);
  assert.equal(await mark.isDisabled(),true);
  await print.getByLabel('Current password',{exact:true}).fill('synthetic-pass');
  assert.equal(await mark.isDisabled(),true,'paid print requires attestation');
  await print.getByLabel('Payment collected in person').check();
  assert.equal(await mark.isDisabled(),false);
  await mark.click();
  await page.getByRole('heading',{name:'Card for station customer'}).waitFor();
  const card=page.locator('.verify-issued').filter({hasText:'Card for station customer'});
  assert.match(await card.textContent(),/OXP-9000-0000-0001/);assert.doesNotMatch(await card.textContent(),/OXP-1111-2222-3333/);
  assert.equal(await card.locator('.verify-qr canvas').count(),1);
  assert.equal((await page.evaluate(()=>window.writes)).filter(w=>w.url.endsWith('/printed')).length,1);
  await card.getByRole('button',{name:'Close',exact:true}).click();await card.waitFor({state:'hidden'});
  const station=page.locator('#verify-station-recovery'),lookup=station.locator('form input').first();
  await lookup.fill('OXP-0000-0000-0001');await station.getByRole('button',{name:'Find pending request'}).click();
  await lookup.fill('OXP-0000-0000-0002');await station.getByRole('button',{name:'Find pending request'}).click();
  await station.getByText(/Your own request: another operator must decide/).waitFor();
  await station.getByLabel('Current password',{exact:true}).fill('synthetic-pass');
  assert.equal(await station.getByRole('button',{name:'Approve'}).isDisabled(),true);
  await page.waitForTimeout(750);assert.equal(await station.getByText(/OXP-0000-0000-0001/).count(),0);
  await lookup.fill('OXP-0000-0000-0003');await station.getByRole('button',{name:'Find pending request'}).click();await station.getByRole('alert').waitFor();
  assert.equal(await station.getByRole('button',{name:'Approve'}).count(),0);
  const verify=page.locator('#verify-check');await verify.locator('textarea').fill('synthetic-token');await verify.getByRole('button',{name:'Verify'}).click();
  await verify.getByText(/Valid credential.*OXP-9999-2222-1111/).waitFor();await verify.locator('textarea').fill('new-token');assert.equal(await verify.getByText(/Valid credential/).count(),0);
  await page.evaluate(()=>{window.secondaryFail=true;window.delayIdentity=true;window.switchFixtureActor('actor-b');});
  await page.getByRole('heading',{name:'Identity overview'}).waitFor();
  assert.equal(await page.getByText('OXP-1111-2222-3333',{exact:true}).count(),0);
  await page.getByText('No OxSteed Verify identity enrolled yet.').waitFor();
  assert.equal(await page.locator('#verify-station-print').count(),0);assert.equal(await page.locator('#verify-station-recovery').count(),0);
  assert.equal(await page.getByRole('button',{name:'Enroll',exact:true}).isDisabled(),true);
  await page.goto(origin+'/verify?unknownPrice&pinMalformed&secondaryFail');
  await page.getByText('Price unavailable',{exact:true}).first().waitFor();
  assert.equal(await page.getByRole('button',{name:'Printed card at a station',exact:true}).isDisabled(),true);
  await page.getByText('Some verification lists could not load. Nothing was changed.').waitFor();
  assert.equal(await page.getByText('Station PIN is not set yet.',{exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'Set station PIN',exact:true}).count(),0);
  await page.screenshot({path:dir+'/verify-partial-error.png',fullPage:true});
  await page.goto(origin+'/verify?primaryFail');await page.getByRole('alert').first().waitFor();assert.equal(await page.getByText('No OxSteed Verify identity enrolled yet.',{exact:true}).count(),0);
  await page.goto(origin+'/verify?missingAssistedCapability');
  await page.locator('#verify-assisted-settlement-unavailable').waitFor();
  assert.equal(await page.getByRole('button',{name:'Settle as pass',exact:true}).count(),0);
  assert.equal(await page.locator('#verify-station-print').getByRole('button',{name:'Mark printed'}).count(),1);
  assert.equal((await page.evaluate(()=>window.writes)).filter(w=>w.url.includes('/assisted-sessions/')).length,0);
  for(const [w,lang,dark,large]of[[1280,'en',false,false],[390,'en',false,false],[320,'ar',true,true]]){
   await page.setViewportSize({width:w,height:900});
   await page.goto(origin+'/verify?lang='+lang+(dark?'&dark':'')+(large?'&large':''));
   await page.locator('.verify-hero-summary').getByText('OXP-1111-2222-3333',{exact:true}).waitFor();
   await page.locator('#verify-station-print').waitFor();
   await layout(page,'verify '+lang+' '+w,'.oxsteed-verify-page');
   await page.screenshot({path:dir+'/verify-'+lang+'-'+w+'.png',fullPage:true});
  }
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await close(f);}
});
