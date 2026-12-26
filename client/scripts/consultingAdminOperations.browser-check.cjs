// Synthetic admin routes, actual components; no live requests or authentication.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('@tailwindcss/postcss');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const entry = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route} from 'react-router-dom';
import Dashboard from './src/admin/pages/ConsultingDashboard';
import Sessions from './src/admin/pages/ConsultingSessionsAdmin';
import GrantGuard from './src/admin/lib/GrantGuard';
createRoot(document.getElementById('root')).render(<BrowserRouter><Routes>
<Route path="/admin/consulting" element={<GrantGuard grant="manage_operations"><Dashboard/></GrantGuard>}/>
<Route path="/admin/consulting/sessions" element={<GrantGuard grant="manage_operations"><Sessions/></GrantGuard>}/>
</Routes></BrowserRouter>);
`;
const api = `
const response=data=>({data});
const consultants=[{consultant_id:'a',id:'a',first_name:'Fixture Alpha',last_name:'Consultant',total_sessions:12,completed_sessions:9,avg_rating:4.5,feedback_count:7,completion_rate:75,role:'consultant'},{consultant_id:'b',id:'b',first_name:'Fixture Beta',last_name:'Consultant',total_sessions:10,completed_sessions:8,avg_rating:4.8,feedback_count:6,completion_rate:80,role:'consultant'}];
const rows=[{id:71,first_name:'Fixture Pending',last_name:'Client',email:'pending@example.invalid',service_tier:'initial',status:'pending',created_at:window.today,areas_of_help:[]},{id:72,first_name:'Fixture Scheduled',last_name:'Client',email:'scheduled@example.invalid',service_tier:'foundation',status:'scheduled',scheduled_at:window.today,consultant_id:'a',consultant_assigned_id:'a',meeting_url:'https://example.invalid/meeting',reminder_sent:false,areas_of_help:[]}];
export default {
 async get(url,options){
 window.requests.push({method:'GET',url,options});
 if(url==='/admin/permission-grants/me')return response({scopes:window.grants});
 if(url==='/consulting/admin/dashboard-stats'){if(window.fail)throw Error('Stats unavailable');return response({pending_requests:'1',scheduled_sessions:'1',completed_sessions:'0',total_clients:'2',total_revenue_cents:'12345',revenue_currency:'USD',avg_nps:'0',cancellation_rate:0,active_packages:'2'});}
 if(url==='/consulting/admin/requests?limit=200')return response({requests:rows,total:2});
 if(url==='/consulting/admin/consultants')return response(consultants.map(c=>({...c,user_id:c.id})));
 if(url==='/consulting/contractor/admin/profiles')return response({profiles:[{user_id:'fixture-admin',first_name:'Own',last_name:'Profile',approval_status:'pending'},{user_id:'a',first_name:'Other',last_name:'Profile',approval_status:'pending'}]});
 if(url==='/consulting/contractor/admin/cut-requests')return response({requests:[]});
 if(url.startsWith('/consulting/admin/sessions?'))return response({data:rows,pagination:{total:2,pages:1,page:1}});
 if(url==='/scheduling/sessions/by-consulting/71'){const e=Error('Not found');e.response={status:404};throw e;}
 if(url==='/scheduling/sessions/by-consulting/72'){if(window.fail){const e=Error('Unknown appointment');e.response={status:500};throw e;}return response({scheduled:{id:900,status:'confirmed'}});}
 if(url.endsWith('/deliverables')){if(window.fail)throw Error('Deliverables unavailable');return response({deliverables:[]});}
 if(url.endsWith('/change-requests'))return response({changeRequests:[]});
 if(url.endsWith('/history'))return response({events:[]});
 if(url.endsWith('/participants'))return response({participants:[],core:[]});
 if(url.endsWith('/confidentiality'))return response({parties:[{userId:'a',role:'consultant',firstName:'Fixture',lastName:'Consultant',acknowledgedAt:window.today}]});
 if(url.endsWith('/closeout'))return response({checklist:[],archiveEligible:false,followUps:[],feedbackRequests:[]});
 if(url.endsWith('/action-items'))return response([]);
 throw Error('Unexpected read '+url);
 },
 async patch(url,body){window.requests.push({method:'PATCH',url,body});return response({success:true});},
 async post(url,body){window.requests.push({method:'POST',url,body});return response({success:true});}
};`;
const translation=`const resolve=(obj,parts)=>{if(!obj)return undefined;if(!parts.length)return obj;return obj[parts.join('.')]??resolve(obj[parts[0]],parts.slice(1));};const t=(key,o={})=>{const value=resolve(window.catalog,key.split('.'));return typeof value==='string'?value.replace(/\\{\\{(\\w+)\\}\\}/g,(_,k)=>o[k]??''):(o.defaultValue??key);};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang,resolvedLanguage:document.documentElement.lang,dir:()=>document.documentElement.dir}});export default {t};`;
const mocks={
 'react-i18next':translation,'../../hooks/useAuth':'export const useAuth=()=>({user:window.fixtureUser,loading:false});',
 '../../api/axios':api,'./axios':api,'../api/axios':api,'./adminApi':api,
 '../../components/ActionItemsPanel':'export default function Panel(){return null;}', '../../components/SessionRecoveryPanel':'export default function Stub(){return null;}',
};
async function fixture(){
 const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',define:{'import.meta.env':'{}'},plugins:[{name:'consulting-operations-fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'cofixture'}:undefined);b.onLoad({filter:/.*/,namespace:'cofixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const indexPath=path.join(root,'src/index.css'), index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./admin/pages/ConsultingDashboard.jsx";\n@source "./admin/pages/ConsultingSessionsAdmin.jsx";\n@source "./admin/lib";');
 const theme=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
 const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost');
  if(u.pathname==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(js);}
  if(u.pathname==='/style.css'){res.setHeader('Content-Type','text/css');return res.end(theme+'*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}'+css);}
  if(u.pathname==='/catalog.js'){
   const lang=u.searchParams.get('lang')||'en'; const all=JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json'),'utf8'));
   // Select only actual domain/common catalog; serve the JS over HTTP.
   const catalog=all;
   res.setHeader('Content-Type','text/javascript');return res.end('window.catalog='+JSON.stringify(catalog)+';');
  }
  const lang=u.searchParams.get('lang')||'en',dark=u.searchParams.has('dark'),dir=lang==='ar'?'rtl':'ltr';
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end('<!doctype html><html lang="'+lang+'" dir="'+dir+'" class="'+(dark?'dark':'')+'" data-theme="'+(dark?'dark':'light')+'"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script>window.catalog={};window.fixtureUser={id:"fixture-admin",role:"admin"};window.grants='+JSON.stringify(u.searchParams.has('noFinance')?['manage_operations','view_growth_insights']:['manage_operations','view_growth_insights','view_financials','review_access_requests'])+';window.requests=[];window.pending={};window.fail='+u.searchParams.has('fail')+';window.today='+JSON.stringify(new Date().toISOString())+';window.legacy='+u.searchParams.has('legacy')+';window.delay='+u.searchParams.has('delay')+';</script>'+(u.searchParams.has('visual')?'<script src="/catalog.js?lang='+lang+'"></script>':'')+'<script src="/app.js"></script></body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve)); const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({channel:'chrome',headless:true});
 const page=await browser.newPage({viewport:{width:1180,height:900},timezoneId:"America/New_York"}), errors=[],unexpected=[];
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():(unexpected.push(r.request().url()),r.abort()));
 return {page,browser,server,origin,errors,unexpected};
}

const dashboard='/admin/consulting', sessions='/admin/consulting/sessions';
const click=async(page,key)=>page.getByRole('button',{name:key,exact:true}).click();
test('consulting request dashboard, session list and session detail use current records and canonical actions',{timeout:240000},async()=>{
 const f=await fixture(),{page,origin}=f;
 const goto=p=>page.goto(origin+p);
 const writes=()=>page.evaluate(()=>window.requests.filter(x=>x.method!=='GET'));
 try{
  await goto(dashboard);await page.getByText('Fixture Pending Client',{exact:true}).waitFor();
  await page.getByText(/USD\s+123\.45/).waitFor();
  await page.getByText('Other Profile',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'adminConsultingDashboard.profileApprovals.approve',exact:true}).count(),1);
  await click(page,'adminConsultingDashboard.profileApprovals.approve');
  await click(page,'common.confirm');
  await page.waitForFunction(()=>window.requests.some(x=>x.url.endsWith('/profiles/a/decision')));
  assert.deepEqual((await writes()).find(x=>x.url.endsWith('/profiles/a/decision')).body,{action:'approve',note:null});
  await click(page,'adminConsultingDashboard.row.markContacted');await click(page,'common.confirm');
  await page.waitForFunction(()=>window.requests.some(x=>x.url.endsWith('/requests/71/status')));
  assert.deepEqual((await writes()).find(x=>x.url.endsWith('/requests/71/status')).body,{status:'contacted'});
  await goto(dashboard+'?fail');await page.getByText('Fixture Pending Client',{exact:true}).waitFor();
  await page.getByText('common.failedToLoad',{exact:true}).waitFor();
  assert.equal(await page.getByText(/USD\s+123\.45/).count(),0);
  await goto(sessions);await page.getByRole('button',{name:'Fixture Scheduled Client',exact:true}).waitFor();
  await click(page,'Fixture Scheduled Client');await page.getByRole('dialog').waitFor();
  await page.getByText('consultantConfidentiality.ackDone',{exact:true}).waitFor();
  assert.equal(await page.getByRole('dialog').getByText('Fixture Scheduled Client',{exact:true}).count()>0,true);
  await goto(sessions+'?fail');await click(page,'Fixture Scheduled Client');
  await page.getByRole('dialog').getByText('common.failedToLoad',{exact:true}).first().waitFor();
  assert.equal((await writes()).length,0);
  await goto(sessions);await click(page,'adminConsultingSessions.actions.newSession');
  const form=page.getByRole('dialog');
  await form.getByLabel('adminConsultingSessions.newSession.fields.firstName',{exact:true}).fill('New Fixture');
  await form.getByLabel('adminConsultingSessions.newSession.fields.lastName',{exact:true}).fill('Client');
  await form.getByLabel('adminConsultingSessions.newSession.fields.email',{exact:true}).fill('new@example.invalid');
  await form.getByLabel('adminConsultingSessions.newSession.fields.sessionDate',{exact:true}).fill('2027-03-02');
  await form.getByLabel('adminConsultingSessions.newSession.fields.sessionTime',{exact:true}).selectOption('10:00');
  await click(page,'adminConsultingSessions.actions.createSession');
  await page.waitForFunction(()=>window.requests.some(x=>x.url==='/consulting/admin/sessions/create'));
  const create=(await writes()).find(x=>x.url==='/consulting/admin/sessions/create').body;
  assert.equal(create.status,'scheduled');assert.equal(create.scheduled_at,'2027-03-02T15:00:00.000Z');
  for(const [width,lang,dark] of [[1180,'en',false],[390,'en',true],[320,'ar',true]]){
   await page.setViewportSize({width,height:900});
   for(const [route,name] of [[dashboard,'dashboard'],[sessions,'sessions']]){
    await goto(route+'?visual&lang='+lang+(dark?'&dark':''));
    await page.getByText('Fixture Pending Client',{exact:true}).waitFor();
    if(width===320)await page.evaluate(()=>document.documentElement.style.fontSize='20px');
    await page.screenshot({path:'/tmp/consulting-admin-'+name+'-'+width+'-'+lang+'.png',fullPage:true});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),name+' overflow '+width);
    if(name==='sessions'){
     await click(page,'Fixture Scheduled Client');await page.getByRole('dialog').waitFor();
     await page.getByRole('dialog').getByText('Fixture Scheduled Client',{exact:true}).first().waitFor();
     await page.screenshot({path:'/tmp/consulting-admin-detail-'+width+'-'+lang+'.png',fullPage:true});
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),name+' detail overflow '+width);
    }
   }
  }
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await f.browser.close();f.server.closeAllConnections();await new Promise(r=>f.server.close(r));}
});
