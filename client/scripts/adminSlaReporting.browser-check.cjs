'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
test('mounted SLA reports display unknown outcomes, recorded deadlines and separate privacy deadline buckets',{timeout:60000},async()=>{
 const root=path.resolve(__dirname,'..');
 const en=JSON.parse(fs.readFileSync(path.join(root,'src/locales/en.json')));
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter,Routes,Route} from 'react-router-dom';import {createInstance} from 'i18next';import {I18nextProvider} from 'react-i18next';import Sla from './src/admin/pages/SupportSLADashboard';import Privacy from './src/admin/pages/AdminCCPARequestsPage';
 const i18n=createInstance();await i18n.init({lng:'en',resources:{en:{translation:${JSON.stringify(en)}}}});const root=createRoot(document.getElementById('root'));window.mountGlobal=()=>root.render(<I18nextProvider i18n={i18n}><MemoryRouter key='global' initialEntries={['/sla']}><Routes><Route path='/sla' element={<Sla/>}/></Routes></MemoryRouter></I18nextProvider>);window.mountPrivacy=()=>root.render(<I18nextProvider i18n={i18n}><MemoryRouter initialEntries={['/privacy']}><Privacy/></MemoryRouter></I18nextProvider>);root.render(<I18nextProvider i18n={i18n}><MemoryRouter initialEntries={['/sla/42']}><Routes><Route path='/sla/:businessId' element={<Sla/>}/></Routes></MemoryRouter></I18nextProvider>);`},bundle:true,write:false,metafile:true,format:'esm',jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},plugins:[{name:'fixture',setup(p){
 const mocks={
 // Keep the actual MarketplaceSlaPolicy component, but provide its actor/HTTP
 // boundary just like the existing adminApi fixture. Otherwise this standalone
 // report pulls the entire authenticated app and all locale shards into app.js.
 '../../hooks/useAuth':"export const useAuth=()=>({user:{id:'fixture-admin',role:'super_admin'},loading:false,verificationUnavailable:false});export default useAuth;",
 '../../api/axios':`window.policyCalls=[];export default {get:async(path)=>{window.policyCalls.push(path);if(path!=='/support/marketplace-sla-policy')throw Error('Unexpected policy read '+path);return {data:{data:{active:null,records:[],obligations:[]}}};},post:async()=>{throw Error('Unexpected policy mutation');}};`,
 '../../lib/adminApi':`window.calls=[];window.sla={stats:{overall_compliance:null,compliance_met:0,compliance_eligible:0,compliance_pending:2,compliance_unknown:3,avg_first_response_minutes:null,avg_resolution_hours:null,violation_count:0},trend:[],departments:[],violations:[]};
 export default {get:async(path,config)=>{window.calls.push({path,params:config?.params});return {data:structuredClone(path==='/support/sla'?window.sla:{requests:[{id:17,requestType:'access',email:'synthetic@example.invalid',userName:'Synthetic',status:'pending',submittedAt:new Date(Date.now()-86400000).toISOString(),dueAt:new Date(Date.now()-3600000).toISOString()}],pagination:{total:51,pages:3},slaStatus:{overdueCount:4,dueSoonCount:2,onTrackCount:7}})};}};`,
 '../components/SupportSubNav':'export default function SubNav(){return null}',
 '../components/LegalSubNav':'export default function SubNav(){return null}',
 '../lib/AdminErrorState':'export default function Error(){return null}',
 };
 p.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);
 p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));
 }}]});
 assert.ok(!Object.keys(bundle.metafile.inputs).some(name=>/(?:^|\/)src\/(?:i18n\/index\.js|locales\/generated\/)/.test(name)), 'Scoped fixture must use its own translation provider, not bundle the application locale graph');
 // Loopback-only exact fixture paths eliminate interception of incidental
 // navigation requests as HTML. The real assertions, not network idle/load,
 // determine whether React has mounted successfully.
 const app=bundle.outputFiles[0].contents;
 const server=http.createServer((req,res)=>{
   if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(app);}
   else if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script type="module" src="/app.js"></script>');}
   else {res.statusCode=404;res.end();}
 });
 let browser;
 try{
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 const origin='http://127.0.0.1:'+server.address().port;
 browser=await chromium.launch({channel:'chrome',headless:true});
 const context=await browser.newContext({viewport:{width:390,height:840},serviceWorkers:'block'});
 await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const response=await page.goto(origin,{waitUntil:'domcontentloaded',timeout:15000});
 assert.ok(response?.ok(),'mounted fixture document must load');
 console.log('SLA fixture bundle bytes:',app.length);
 const tr=en.adminSupportSla;
 await page.getByText(tr.firstResponseCompliance,{exact:true}).waitFor();
 await page.getByText(tr.storedDeadlines,{exact:true}).waitFor();
 await page.getByText('2 pending · 3 unknown deadline or outcome (excluded)',{exact:true}).waitFor();
 const dashboard=await page.locator('#root').innerText();assert.doesNotMatch(dashboard,/Target: (95%|1h|24h)|0m|0h/);
 assert.equal(await page.getByText(tr.notAvailable,{exact:true}).count(),3);
 assert.equal((await page.evaluate(()=>window.calls))[0].params.business_id,'42');
 await page.evaluate(()=>{window.sla.stats.avg_first_response_minutes=7;window.sla.stats.avg_resolution_hours=2;window.sla.stats.overall_compliance=50;window.sla.stats.compliance_met=1;window.sla.stats.compliance_eligible=2;});
 await page.getByRole('button',{name:tr.refresh}).click();
 await page.getByText('50%',{exact:true}).waitFor();await page.getByText('7m',{exact:true}).waitFor();await page.getByText('2h',{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.policyCalls),[],'business reports must not read global policy');
 await page.evaluate(()=>window.mountGlobal());
 const policy=page.locator('section').filter({has:page.getByRole('heading',{name:en.marketplaceSla.title,exact:true})});
 await policy.getByRole('status').getByText(en.marketplaceSla.disabled,{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.policyCalls),['/support/marketplace-sla-policy']);
 await page.evaluate(()=>window.mountPrivacy());
 // The real list response exposes slaStatus and pagination, not a fabricated stats object.
 const cc=en.adminCcpaRequests;
 for(const [label,value] of [[cc['sla.onTrack'],'7'],[cc['sla.dueSoon'],'2'],[cc['sla.overdue'],'4']]){
   const card=page.getByText(label,{exact:true}).locator('..');await card.getByText(value,{exact:true}).waitFor();
 }
 await page.getByText('synthetic@example.invalid',{exact:true}).waitFor();
 await page.getByText('1 days overdue',{exact:true}).waitFor();
 assert.doesNotMatch(await page.locator('#root').innerText(),/Invalid Date|NaN days/);
 assert.deepEqual(errors,[]);
 }finally{try{await browser?.close();}finally{if(server.listening){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}}}
});
