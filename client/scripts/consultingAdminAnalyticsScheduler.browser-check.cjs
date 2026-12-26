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
import Analytics from './src/admin/pages/ConsultingAnalyticsDashboard';
import Scheduler from './src/admin/pages/ConsultingScheduler';
import GrantGuard from './src/admin/lib/GrantGuard';
createRoot(document.getElementById('root')).render(<BrowserRouter><Routes>
<Route path="/admin/consulting/analytics" element={<GrantGuard grant="view_growth_insights"><Analytics/></GrantGuard>}/>
<Route path="/admin/consulting/scheduler" element={<GrantGuard grant="manage_operations"><Scheduler/></GrantGuard>}/>
</Routes></BrowserRouter>);
`;
const api = `
const response=data=>({data});
const consultants=[{consultant_id:'a',id:'a',first_name:'Fixture Alpha',last_name:'Consultant',total_sessions:12,completed_sessions:9,avg_rating:4.5,feedback_count:7,completion_rate:75,role:'consultant'},{consultant_id:'b',id:'b',first_name:'Fixture Beta',last_name:'Consultant',total_sessions:10,completed_sessions:8,avg_rating:4.8,feedback_count:6,completion_rate:80,role:'consultant'}];
const revenue=(id)=>({consultant_id:id,totals:{completed_payments:5,pending_payments:2,refunded_payments:1,total_revenue_cents:'1234567890123456789',currency:'USD'},...(window.legacy?{}:{by_currency:[
{currency:'USD',total_revenue_cents:id==='a'?'101':'1234567890123456789',pending_revenue_cents:'202',refunded_revenue_cents:'303',completed_payments:2,pending_payments:1,refunded_payments:1},
{currency:'JPY',total_revenue_cents:'12345',pending_revenue_cents:'0',refunded_revenue_cents:'0',completed_payments:1,pending_payments:0,refunded_payments:0},
{currency:'KWD',total_revenue_cents:'1234',pending_revenue_cents:'3',refunded_revenue_cents:'0',completed_payments:1,pending_payments:0,refunded_payments:0}],unknown_currency_counts:{completed_payments:1,pending_payments:1,refunded_payments:0}})});
const rows=[{id:71,first_name:'Fixture Pending',last_name:'Client',email:'pending@example.invalid',service_tier:'initial',status:'pending',created_at:window.today},{id:72,first_name:'Fixture Scheduled',last_name:'Client',email:'scheduled@example.invalid',service_tier:'foundation',status:'scheduled',scheduled_at:window.today,consultant_id:'a',meeting_url:'https://example.invalid/meeting',reminder_sent:false}];
export default {
 async get(url,options){
 window.requests.push({method:'GET',url,options});
 if(url==='/admin/permission-grants/me')return response({scopes:window.grants});
 if(url.endsWith('/platform-stats')) return response({allTime:{total_intake_forms:18,scheduled_forms:12,completed_forms:10},ratings:{platform_avg_rating:4.71,total_feedback:11},thisMonth:{intake_forms:3,scheduled_sessions:2,completed_sessions:1}});
 if(url.endsWith('/consultants/top'))return response(consultants);
 if(url.endsWith('/conversion-funnel')){if(window.fail)throw Error('Fixture independent read failure');return response([]);}
 if(url.endsWith('/feedback-trends'))return response([{week_start:'2026-12-21',total_feedback:7,avg_rating:4.8,positive_count:6,negative_count:1}]);
 if(url.endsWith('/a/revenue')&&window.delay)await new Promise(r=>window.pending.alpha=r);
 if(url.endsWith('/revenue'))return response(revenue(url.split('/').at(-2)));
 if(url==='/consulting/admin/requests?limit=200')return response({requests:rows,total:2});
 if(url==='/consulting/admin/consultants')return response(consultants);
 if(url==='/scheduling/sessions/by-consulting/71'){const e=Error('Not found');e.response={status:404};throw e;}
 if(url==='/scheduling/sessions/by-consulting/72')return response({scheduled:{id:900,status:'confirmed'}});
 throw Error('Unexpected read '+url);
 },
 async patch(url,body){window.requests.push({method:'PATCH',url,body});return response({success:true});},
 async post(url,body){window.requests.push({method:'POST',url,body});return response({success:true});}
};`;
const translation=`const resolve=(obj,parts)=>{if(!obj)return undefined;if(!parts.length)return obj;return obj[parts.join('.')]??resolve(obj[parts[0]],parts.slice(1));};const t=(key,o={})=>{const value=resolve(window.catalog,key.split('.'));return typeof value==='string'?value.replace(/\\{\\{(\\w+)\\}\\}/g,(_,k)=>o[k]??''):(o.defaultValue??key);};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang,resolvedLanguage:document.documentElement.lang,dir:()=>document.documentElement.dir}});export default {t};`;
const mocks={
 'react-i18next':translation,'../../hooks/useAuth':'export const useAuth=()=>({user:window.fixtureUser,loading:false});',
 '../../api/axios':api,'./adminApi':api,
 '../../components/SessionRecoveryPanel':'export default function Stub(){return null;}',
};
async function fixture(){
 const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',define:{'import.meta.env':'{}'},plugins:[{name:'consulting-fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'cofixture'}:undefined);b.onLoad({filter:/.*/,namespace:'cofixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const indexPath=path.join(root,'src/index.css'), index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./admin/pages/ConsultingAnalyticsDashboard.jsx";\n@source "./admin/pages/ConsultingScheduler.jsx";\n@source "./admin/lib";');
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
  res.end('<!doctype html><html lang="'+lang+'" dir="'+dir+'" class="'+(dark?'dark':'')+'" data-theme="'+(dark?'dark':'light')+'"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script>window.catalog={};window.fixtureUser={id:"fixture-admin",role:"admin"};window.grants='+JSON.stringify(u.searchParams.has('noFinance')?['manage_operations','view_growth_insights']:['manage_operations','view_growth_insights','view_financials'])+';window.requests=[];window.pending={};window.fail='+u.searchParams.has('fail')+';window.today='+JSON.stringify(new Date().toISOString())+';window.legacy='+u.searchParams.has('legacy')+';window.delay='+u.searchParams.has('delay')+';</script>'+(u.searchParams.has('visual')?'<script src="/catalog.js?lang='+lang+'"></script>':'')+'<script src="/app.js"></script></body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve)); const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({channel:'chrome',headless:true});
 const page=await browser.newPage({viewport:{width:1180,height:900},timezoneId:"America/New_York"}), errors=[],unexpected=[];
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():(unexpected.push(r.request().url()),r.abort()));
 return {page,browser,server,origin,errors,unexpected};
}
const analytics='/admin/consulting/analytics',scheduler='/admin/consulting/scheduler';
const click=async(page,key,role='button')=>page.getByRole(role,{name:key,exact:true}).click();
test('consulting admin analytics grants, independent reads, exact currency groups and scheduler actions', {timeout:180000}, async()=>{
 const f=await fixture(),{page,origin}=f;
 const goto=async p=>page.goto(origin+p);
 const writes=()=>page.evaluate(()=>window.requests.filter(x=>x.method!=='GET'));
 const requests=()=>page.evaluate(()=>window.requests);
 const revenueRows=page.locator('tbody tr');
 const row=name=>page.getByRole('row').filter({hasText:name});
 const dialog=page.getByRole('dialog');
 try{
  await goto(analytics+'?noFinance&fail');await page.getByText('18',{exact:true}).waitFor();
  await click(page,'analytics.consultants','tab');await row('Fixture Alpha').waitFor();assert.equal(await page.getByRole('button',{name:'analytics.consultantRevenue.viewRevenue'}).count(),0);
  assert.equal((await requests()).filter(x=>x.url.endsWith('/revenue')).length,0);
  await click(page,'analytics.conversion','tab');await page.getByText('common.failedToLoad').waitFor();
  await click(page,'analytics.feedback','tab');await page.getByText('4.80',{exact:true}).waitFor();
  await goto(analytics+'?delay');await click(page,'analytics.consultants','tab');await row('Fixture Alpha').getByRole('button').click();
  await page.waitForFunction(()=>typeof window.pending.alpha==='function');await row('Fixture Beta').getByRole('button').click();
  await page.locator('bdi.co-amount').first().waitFor();
  const values=await page.locator('bdi.co-amount').allTextContents();
  assert.deepEqual(values.map(v=>v.replace(/\u00a0/g,' ')),['USD 12,345,678,901,234,567.89','USD 2.02','USD 3.03','JPY 12,345','JPY 0','JPY 0','KWD 1.234','KWD 0.003','KWD 0.000']);
  await page.getByText('consultingUx.revenueUnknownCurrency').waitFor();
  assert.equal(await page.locator('.co-state').filter({hasText:'consultingUx.revenueUnknownCurrency'}).count(),1);
  await page.evaluate(()=>window.pending.alpha());await page.waitForTimeout(100);
  assert.deepEqual(await page.locator('bdi.co-amount').allTextContents(),values);
  await goto(analytics+'?legacy');await click(page,'analytics.consultants','tab');await row('Fixture Beta').getByRole('button').click();await page.getByText('consultingUx.revenueLegacyScope').waitFor();assert.equal(await page.locator('bdi.co-amount').count(),0);
  await goto(scheduler);await page.getByRole('heading',{name:'Fixture Pending Client'}).waitFor();
  await page.getByRole('button',{name:'adminConsultingScheduler.scheduleModal.confirm',exact:true}).click();
  await dialog.locator('input[type=date]').waitFor();await dialog.locator('input[type=date]').fill('2099-01-02');await dialog.getByRole('button',{name:'09:30',exact:true}).click();
  await dialog.locator('input[type=url]').fill('https://example.invalid/new-meeting');await dialog.locator('select').selectOption('b');
  await dialog.getByRole('button',{name:'adminConsultingScheduler.scheduleModal.confirm',exact:true}).click();await dialog.waitFor({state:'hidden'});
  assert.deepEqual((await writes())[0],{method:'PATCH',url:'/consulting/admin/requests/71/status',body:{status:'scheduled',scheduled_at:'2099-01-02T14:30:00.000Z',meeting_url:'https://example.invalid/new-meeting',consultant_id:'b'}});
  await row('Fixture Scheduled').getByRole('button',{name:'adminConsultingScheduler.scheduled.edit'}).click();
  await dialog.getByText('consultingUx.changeRequestOnly').waitFor();assert.equal(await dialog.locator('input[type=date]').count(),0);assert.equal(await dialog.getByRole('button',{name:'09:30',exact:true}).count(),0);
  await dialog.locator('input[type=url]').fill('https://example.invalid/revised');await dialog.locator('select').selectOption('b');
  await dialog.getByRole('button',{name:'consultingUx.saveSessionDetails'}).click();await dialog.waitFor({state:'hidden'});
  assert.deepEqual((await writes())[1],{method:'PATCH',url:'/consulting/admin/requests/72/status',body:{status:'scheduled',meeting_url:'https://example.invalid/revised',consultant_id:'b'}});
  await click(page,'consultingUx.createSessionRequest');await dialog.waitFor();
  await dialog.locator('input').nth(0).fill('Fixture');await dialog.locator('input').nth(1).fill('New');await dialog.locator('input[type=email]').fill('new@example.invalid');
  await dialog.locator('input[type=date]').fill('2099-02-03');await dialog.locator('select').nth(1).selectOption('10:00');
  await dialog.getByRole('button',{name:'consultingUx.createSessionRequest'}).click();await dialog.waitFor({state:'hidden'});
  assert.deepEqual((await writes())[2],{method:'POST',url:'/consulting/admin/sessions/create',body:{first_name:'Fixture',last_name:'New',email:'new@example.invalid',service_tier:'initial',scheduled_date:'2099-02-03',scheduled_time:'10:00',meeting_url:'',consultant_id:'',description:'',scheduled_at:'2099-02-03T15:00:00.000Z'}});
  await row('Fixture Scheduled').getByRole('button',{name:'adminConsultingScheduler.scheduled.remind'}).click();await dialog.waitFor();assert.equal((await writes()).length,3);await dialog.getByRole('button',{name:'common.confirm'}).click();await dialog.waitFor({state:'hidden'});
  assert.deepEqual((await writes())[3],{method:'POST',url:'/consulting/admin/sessions/72/send-reminder',body:undefined});
  assert.ok((await requests()).some(r=>r.url==='/scheduling/sessions/by-consulting/71'));assert.ok((await requests()).some(r=>r.url==='/scheduling/sessions/by-consulting/72'));
  for(const [width,lang,dark] of [[1180,'en',false],[390,'en',true],[320,'ar',true]]){
   await page.setViewportSize({width,height:900});
   const query='?visual&lang='+lang+(dark?'&dark':'');
   for(const [route,name] of [[analytics,'analytics'],[scheduler,'scheduler']]){
    await goto(route+query);
    if(name==='analytics'){await page.getByRole('tab').nth(1).click();await row('Fixture Beta').getByRole('button').click();await page.locator('bdi.co-amount').first().waitFor();}
    else await page.getByRole('heading',{name:'Fixture Pending Client'}).waitFor();
    await page.evaluate(()=>document.documentElement.style.fontSize='20px');
    await page.screenshot({path:'/tmp/consulting-admin-'+name+'-'+width+(dark?'-dark':'')+'-'+lang+'.png',fullPage:true});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,name+' overflow at '+width+' '+lang);
   }
  }
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await f.browser.close();await new Promise(r=>f.server.close(r));}
});
