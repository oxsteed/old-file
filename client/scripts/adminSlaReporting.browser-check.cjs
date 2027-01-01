'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
test('mounted SLA reports display unknown outcomes, recorded deadlines and separate privacy deadline buckets',{timeout:60000},async()=>{
 const root=path.resolve(__dirname,'..');
 const en=JSON.parse(fs.readFileSync(path.join(root,'src/locales/en.json')));
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter,Routes,Route} from 'react-router-dom';import {createInstance} from 'i18next';import {I18nextProvider} from 'react-i18next';import Sla from './src/admin/pages/SupportSLADashboard';import Privacy from './src/admin/pages/AdminCCPARequestsPage';
 const i18n=createInstance();await i18n.init({lng:'en',resources:{en:{translation:${JSON.stringify(en)}}}});const root=createRoot(document.getElementById('root'));window.mountPrivacy=()=>root.render(<I18nextProvider i18n={i18n}><MemoryRouter initialEntries={['/privacy']}><Privacy/></MemoryRouter></I18nextProvider>);root.render(<I18nextProvider i18n={i18n}><MemoryRouter initialEntries={['/sla/42']}><Routes><Route path='/sla/:businessId' element={<Sla/>}/></Routes></MemoryRouter></I18nextProvider>);`},bundle:true,write:false,metafile:true,format:'esm',jsx:'automatic',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},plugins:[{name:'fixture',setup(p){
 const mocks={
 '../../lib/adminApi':`window.calls=[];window.sla={stats:{overall_compliance:null,compliance_met:0,compliance_eligible:0,compliance_pending:2,compliance_unknown:3,avg_first_response_minutes:null,avg_resolution_hours:null,violation_count:0},trend:[],departments:[],violations:[]};
 export default {get:async(path,config)=>{window.calls.push({path,params:config?.params});return {data:structuredClone(path==='/support/sla'?window.sla:{requests:[{id:17,requestType:'access',email:'synthetic@example.invalid',userName:'Synthetic',status:'pending',submittedAt:new Date(Date.now()-86400000).toISOString(),dueAt:new Date(Date.now()-3600000).toISOString()}],pagination:{total:51,pages:3},slaStatus:{overdueCount:4,dueSoonCount:2,onTrackCount:7}})};}};`,
 // This fixture mounts only the business-specific SLA route. Importing the real
 // auth provider here would also bundle the application's full locale graph;
 // the global marketplace policy must never use auth on this scoped route.
 '../../hooks/useAuth':'export function useAuth(){throw new Error("Global marketplace policy must not mount inside scoped SLA fixture")}',
 '../components/SupportSubNav':'export default function SubNav(){return null}',
 '../components/LegalSubNav':'export default function SubNav(){return null}',
 '../lib/AdminErrorState':'export default function Error(){return null}',
 };
 p.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);
 p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));
 }}]});
 assert.ok(!Object.keys(bundle.metafile.inputs).some(name=>/(?:^|\/)src\/(?:i18n\/index\.js|locales\/generated\/)/.test(name)), 'Scoped fixture must use its own translation provider, not bundle the application locale graph');
 const browser=await chromium.launch({channel:'chrome',headless:true});
 try{
 const page=await browser.newPage({viewport:{width:390,height:840}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('http://sla.test/**',route=>new URL(route.request().url()).pathname==='/app.js'?route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text}):route.fulfill({contentType:'text/html',body:'<div id="root"></div><script type="module" src="/app.js"></script>'}));
 await page.goto('http://sla.test');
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
 }finally{await browser.close();}
});
