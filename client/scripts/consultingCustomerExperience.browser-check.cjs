// Local synthetic fixture only: real portal alias, intake, selector and API wrappers;
// Navbar/footer and external payment component are inert stubs, no live requests.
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
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route,useNavigate} from 'react-router-dom';
import Full from './src/pages/ConsultingFullPortal';
import Alias from './src/pages/ConsultingPortalPage';
import Intake from './src/pages/ConsultingIntakePage';
function Demo(){const [user,setUser]=useState(window.fixtureUser);const navigate=useNavigate();window.changeUser=id=>{window.fixtureUser={...window.fixtureUser,id,first_name:id};setUser(window.fixtureUser);};window.go=navigate;return <Routes><Route path="/consulting" element={<Alias/>}/><Route path="/consulting/portal" element={<Full/>}/><Route path="/consulting-intake" element={<Intake/>}/><Route path="*" element={<p>Fixture destination</p>}/></Routes>;}
createRoot(document.getElementById('root')).render(<BrowserRouter><Demo/></BrowserRouter>);
`;
const api = `
const response=data=>({data});
const session=actor=>({id:71,business_name:'Fixture engagement '+actor,service_tier:'foundation',progress_pct:47,current_phase:2,status:'pending',consultant_assigned_id:'fixture-consultant',consultant_name:'Fixture consultant',consultant_email:'fixture@example.invalid',scheduled_id:window.scheduleCreated?91:null,scheduled_status:window.scheduleCreated?'pending_confirmation':null,scheduled_date:'1970-01-01',scheduled_time:'00:00',is_paid:window.scheduleCreated});
export default {
 async get(url,options){
  window.requests.push({method:'GET',url,options});const actor=window.fixtureUser.id, mode=window.modes[url];
  if(mode==='fail')throw Error('fixture failure');if(mode==='delay')await new Promise(r=>window.pending[url]=r);
  if(url==='/consulting/portal/dashboard')return response({sessions:window.empty?[]:[session(actor)],purchases:[]});
  if(url==='/consulting/packages')return response([{id:1,service_tier:'initial',package_name:'Fixture session package',base_price:10029,currency:'USD'}]);
  if(url==='/consulting/sessions/71/action-items')return response([{id:12,title:'Fixture action item',status:'pending',client_visible:true,due_date:'2099-01-02'}]);
  if(url==='/consulting/business-launch/sessions/participating')return response({engagements:[]});
  if(url==='/scheduling/sessions/91')return response({scheduled:{id:91,status:'pending_confirmation',scheduled_date:'1970-01-01'},proposals:[],attendance:[]});
  if(url.includes('/next-available'))return response([{date:'2099-01-01',dayOfWeek:'Thursday'}]);
  if(url.includes('/available-slots'))return response({timezone:'America/New_York',client_timezone:'UTC',slots:[{slot_start:'14:00',slot_end:'16:00',client_slot_start:'19:00',client_slot_end:'21:00',client_date:'2099-01-01'}]});
  if(url==='/consulting/contractor/public')return response({consultants:[{user_id:'fixture-consultant',first_name:'Fixture',last_name:'Consultant',accepts_new_referrals:true,pricingSummary:{minimum_package_price_cents:10029,currency:'USD'}},{user_id:'fixture-unknown',first_name:'Unknown',last_name:'Price',accepts_new_referrals:false}]});
  if(url==='/consulting/contractor/public/fixture-consultant')return response({profile:{user_id:'fixture-consultant',first_name:'Fixture',last_name:'Consultant'}});
  if(url==='/consulting/contractor/public/fixture-other')return response({profile:{user_id:'fixture-other',first_name:'Other',last_name:'Consultant'}});
  if(url.includes('/quick-compose'))return response({voice:false});
  throw Error('Unexpected read '+url);
 },
 async post(url,body,options){
  window.requests.push({method:'POST',url,body,options});
  if(url==='/scheduling/sessions'){window.scheduleCreated=true;return response({id:91,session_id:71,status:'pending_confirmation',alreadyScheduled:true});}
  if(url==='/scheduling/sessions/91/book-slot')return response({id:91,status:'confirmed'});
  if(url==='/consulting/business-launch/submit')return response({id:'fixture-intake'});
  throw Error('Unexpected write '+url);
 }
};`;
const translation=`const t=(key,o={})=>{const value=window.catalog?.[key]??key.split('.').reduce((v,k)=>v?.[k],window.catalog);return typeof value==='string'?value.replace(/\\{\\{(\\w+)\\}\\}/g,(_,k)=>o[k]??''):(o.defaultValue??key);};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang,resolvedLanguage:document.documentElement.lang,dir:()=>document.documentElement.dir}});export default {t};`;
const mocks={
 'react-i18next':translation,'../context/AuthContext':'export const useAuth=()=>({user:window.fixtureUser});',
 '../api/axios':api,'./axios':api,
 '../components/Navbar':'export default function Navbar(){return <header data-fixture-navbar/>;}',
 '../components/Footer':'export default function Footer(){return <footer data-fixture-footer/>;}',
 '../components/PageShell':'export default function PageShell({children}){return <><header data-fixture-navbar/>{children}<footer data-fixture-footer/></>;}',
 '../components/PageMeta':'export default function PageMeta(){return null;}',
 '../components/ConsultingPaymentModal':'export default function Pay({isOpen}){return isOpen?<p role="dialog">Fixture payment modal</p>:null;}',
};
async function fixture(){
 const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',define:{'import.meta.env':'{}'},plugins:[{name:'consulting-fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'cofixture'}:undefined);b.onLoad({filter:/.*/,namespace:'cofixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const indexPath=path.join(root,'src/index.css'), index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./pages/ConsultingFullPortal.jsx";\n@source "./pages/ConsultingIntakePage.jsx";\n@source "./components";');
 const theme=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
 const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost');
  if(u.pathname==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(js);}
  if(u.pathname==='/style.css'){res.setHeader('Content-Type','text/css');return res.end(theme+'*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}'+css);}
  if(u.pathname==='/catalog.js'){
   const lang=u.searchParams.get('lang')||'en'; const all=JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json'),'utf8'));
   // Select only actual domain/common catalog; serve the JS over HTTP.
   const catalog={consulting:all.consulting,consultingPortal:all.consultingPortal,scheduling:all.scheduling,common:all.common,quickConsulting:all.quickConsulting,quickCompose:all.quickCompose,consultantConfidentiality:all.consultantConfidentiality,consultantDeliverable:all.consultantDeliverable};
   res.setHeader('Content-Type','text/javascript');return res.end('window.catalog='+JSON.stringify(catalog)+';');
  }
  const lang=u.searchParams.get('lang')||'en',dark=u.searchParams.has('dark'),dir=lang==='ar'?'rtl':'ltr';
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end('<!doctype html><html lang="'+lang+'" dir="'+dir+'" class="'+(dark?'dark':'')+'" data-theme="'+(dark?'dark':'light')+'"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script>window.catalog={};window.fixtureUser={id:"fixture-one",role:"customer",email:"fixture@example.invalid",first_name:"First",last_name:"Last",phone:"5550100",country:"US",state:"California"};window.requests=[];window.modes={};window.pending={};window.empty='+u.searchParams.has('empty')+';window.scheduleCreated='+u.searchParams.has('scheduled')+';'+(u.searchParams.has('fail')?'window.modes['+JSON.stringify(u.searchParams.get('fail'))+']="fail";':'')+'</script>'+(u.searchParams.has('visual')?'<script src="/catalog.js?lang='+lang+'"></script>':'')+'<script src="/app.js"></script></body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve)); const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch({channel:'chrome',headless:true});
 const page=await browser.newPage({viewport:{width:390,height:844}}), errors=[],unexpected=[];
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():(unexpected.push(r.request().url()),r.abort()));
 return {page,browser,server,origin,errors,unexpected};
}
test('consulting customer live components: exact fees, current account and addressed scope, idempotent scheduling, explicit intake and responsive layout', {timeout:180000}, async()=>{
 const f=await fixture(),{page,origin}=f;
 const goto=async p=>page.goto(origin+p);
 const posts=()=>page.evaluate(()=>window.requests.filter(x=>x.method==='POST'));
 try{
  await goto('/consulting?empty');await page.getByText('Fixture session package').waitFor();assert.ok(await page.getByText('$100.29',{exact:true}).isVisible());
  assert.equal(await page.getByText('$10,029',{exact:true}).count(),0);
  assert.equal(await page.getByRole('heading',{name:'consultingPortal.emptyTitle'}).count(),1);
  await goto('/consulting/portal?fail=/consulting/portal/dashboard');await page.getByRole('alert').waitFor();assert.equal(await page.getByRole('heading',{name:'consultingPortal.emptyTitle'}).count(),0);
  await goto('/consulting/portal');await page.getByText('Fixture engagement fixture-one').waitFor();
  await page.getByRole('button',{name:'consultingPortal.scheduleSession'}).click();
  await page.getByRole('dialog').waitFor();assert.equal(await page.getByText('Fixture payment modal').count(),0);
  assert.deepEqual((await posts())[0].body,{consultingSessionId:71,consultantId:'fixture-consultant'});
  // Closing via Escape restores the existing flow and does not book.
  await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});
  assert.equal((await posts()).length,1);
  await page.getByRole('button',{name:'consultingPortal.bookReschedule'}).click();
  await page.locator('[data-track="ui.1e38907353.1"]').first().click();
  await page.locator('[data-track="ui.1e38907353.2"]').first().click();
  assert.equal((await posts()).length,1);
  await page.getByRole('button',{name:'common.next',exact:true}).click();
  assert.equal((await posts()).length,1);
  await page.getByRole('button',{name:'scheduling.confirmBooking',exact:true}).click();
  await page.getByRole('dialog').waitFor({state:'hidden'});
  const book=(await posts()).find(x=>x.url==='/scheduling/sessions/91/book-slot');
  assert.deepEqual(book.body,{consultantId:'fixture-consultant',date:'2099-01-01',startTime:'14:00',durationMinutes:120,timezone:'America/New_York',meetingType:'zoom'});
  assert.equal(await page.getByRole('button',{name:'scheduling.proposeNewTime'}).count(),0);
  await page.evaluate(()=>{window.empty=false;window.modes['/consulting/portal/dashboard']='delay';window.changeUser('fixture-two');});
  await page.waitForFunction(()=>typeof window.pending['/consulting/portal/dashboard']==='function');
  assert.equal(await page.getByText('Fixture engagement fixture-one').count(),0);
  await page.evaluate(()=>{const resolve=window.pending['/consulting/portal/dashboard'];delete window.modes['/consulting/portal/dashboard'];window.changeUser('fixture-three');resolve();});
  await page.getByText('Fixture engagement fixture-three').waitFor();assert.equal(await page.getByText('Fixture engagement fixture-two').count(),0);
  // Real intake form, exact fixed server catalog and explicit choice.
  await goto('/consulting-intake?consultant=fixture-consultant');
  await page.getByText('consulting.intake.addressedTo',{exact:true}).waitFor();
  // Hold stale addressed profile while a second and third selection occur.
  await page.evaluate(()=>{window.modes['/consulting/contractor/public/fixture-other']='delay';window.go('/consulting-intake?consultant=fixture-other');});
  await page.waitForFunction(()=>typeof window.pending['/consulting/contractor/public/fixture-other']==='function');
  assert.equal(await page.getByText('consulting.intake.addressedTo',{exact:true}).count(),0);
  await page.evaluate(()=>{const resolve=window.pending['/consulting/contractor/public/fixture-other'];window.go('/consulting-intake?consultant=fixture-consultant');resolve();});
  await page.getByText('consulting.intake.addressedTo',{exact:true}).waitFor();
  const next=()=>page.getByRole('button',{name:'consulting.intake.buttons.next',exact:true}).click();
  await next();await page.locator('#co-intake-skill').selectOption({index:1});
  await page.locator('[name=target_market]').fill('Fixture market');
  await page.locator('[name=has_revenue][value=no]').check();await page.locator('[name=business_name_decided][value=no]').check();
  await page.locator('[name=operating_country]').selectOption('US');await page.locator('[name=operating_state]').selectOption({index:1});
  await next();await page.locator('#co-intake-select-all').check();await page.locator('input[type=checkbox]').nth(1).uncheck();
  await page.locator('[name=urgency][value=exploring]').check();await next();
  const packageInput=page.locator('[name=package_selected][value=foundation]');assert.equal(await packageInput.isChecked(),false);await packageInput.check();await next();
  assert.equal((await posts()).length,0);
  await page.getByRole('button',{name:'consulting.intake.buttons.submit',exact:true}).click();await page.getByText('Fixture destination').waitFor();
  const request=(await posts()).find(x=>x.url==='/consulting/business-launch/submit');
  assert.equal(request.body.package_selected,'foundation');assert.equal(request.body.package_price,750);assert.equal(request.body.consultant_id,'fixture-consultant');assert.equal(request.body.select_all_chosen,false);assert.equal(request.body.operating_country,'US');
  // 320/390 and desktop across dark/RTL; all content remains in viewport.
  for(const [width,search,route,shot] of [[320,'&lang=ar&dark','/consulting?empty','portal-empty-rtl'],[390,'&lang=fr','/consulting/portal?scheduled','portal-active-mobile'],[1440,'&lang=en','/consulting/portal?scheduled','portal-active-desktop'],[320,'&lang=ar&dark','/consulting-intake?','intake-rtl'],[390,'&lang=es','/consulting-intake?','intake-mobile'],[1440,'&lang=en','/consulting-intake?','intake-desktop']]){
   await page.setViewportSize({width,height:900});await goto(route+'&visual'+search);await page.locator('.consulting-experience h1').waitFor();await page.waitForTimeout(250);
   const dimensions=await page.evaluate(()=>({vw:innerWidth,scroll:document.documentElement.scrollWidth}));assert.ok(dimensions.scroll<=dimensions.vw+1,JSON.stringify({shot,...dimensions}));
   if(route.startsWith('/consulting-intake')){
    for(const id of ['email','first_name','last_name','phone']){const label=await page.locator('label[for="co-intake-'+id+'"]').innerText();assert.equal((label.match(/\*/g)||[]).length,1,shot+' '+id+' required marker');}
    assert.equal(await page.locator('.co-intake-mobile-stage').isVisible(),width<=480,shot+' current step compact label');
   }

   await page.screenshot({path:'/tmp/consulting-customer-'+shot+'.png',fullPage:false});
  }
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 } finally {await f.browser.close();await new Promise(r=>f.server.close(r));}
});
