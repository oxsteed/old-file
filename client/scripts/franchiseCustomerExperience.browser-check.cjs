const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const fs = require('node:fs');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const postcss=require('postcss');
const tailwind=require('@tailwindcss/postcss');

test('Franchise intake, application, invitation, locations and territory current-scope states', {timeout:180000}, async()=>{
 const root=path.resolve(__dirname,'..');
 const bundle=await build({
   stdin:{resolveDir:root,loader:'jsx',contents:`
   import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route} from 'react-router-dom';import i18n from 'i18next';import {I18nextProvider} from 'react-i18next';import {AuthContext} from './src/context/AuthContext';import {HelmetProvider} from 'react-helmet-async';
   import Intake from './src/pages/FranchiseIntakePage';import Applicant from './src/pages/FranchiseApplicantDashboard';import Invitation from './src/pages/FranchiseTerritoryInvitationPage';import Locations from './src/pages/FranchiseMyLocations';import Territory from './src/pages/FranchiseTerritoryOpsPage';
   import {franchiseMoney,franchiseDate,franchiseDecimal} from './src/pages/FranchiseExperience';
   const lang=new URLSearchParams(location.search).get('lang')||'en';document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.classList.toggle('dark',lang==='ar');document.documentElement.classList.toggle('light',lang!=='ar');document.documentElement.dataset.theme=lang==='ar'?'dark':'light';
   const original={id:'fixture-owner',email:'owner@example.test',first_name:'Fixture',last_name:'Owner',country:'US',role:'customer'};
   function Fixture(){const [user,setUser]=useState(original);window.setFixtureUser=setUser;return <AuthContext.Provider value={{user,loading:false}}><HelmetProvider><BrowserRouter><Routes>
   <Route path="/franchise/apply" element={<Intake/>}/><Route path="/franchise/status" element={<Applicant/>}/><Route path="/franchise/invitations/:token" element={<Invitation/>}/><Route path="/franchise/my-locations" element={<Locations/>}/><Route path="/franchise/territory" element={<Territory/>}/>
   </Routes></BrowserRouter></HelmetProvider></AuthContext.Provider>}
   window.formatFixture={franchiseMoney,franchiseDate,franchiseDecimal};
   fetch('/lang/'+lang+'.json').then(r=>r.json()).then(legacy=>{return i18n.init({lng:lang,resources:{[lang]:{translation:legacy}},interpolation:{escapeValue:false}}).then(()=>createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><Fixture/></I18nextProvider>))});
   `},bundle:true,write:false,jsx:'automatic',outdir:'/tmp/franchise-customer-fixture',loader:{'.css':'css','.js':'jsx','.svg':'dataurl','.png':'dataurl','.webp':'dataurl'},define:{'import.meta.env':'{}'},
   plugins:[{name:'franchise-shell-fixtures',setup(p){
    const f={'locale-bootstrap':`import i18n from 'i18next';export default i18n;export const LANGUAGES=[];export const detectInitialLanguage=()=>document.documentElement.lang||'en';export const ensureLanguageLoaded=async()=>{};`,PageShell:`export default function PageShell({children}){return children}`,DashboardQuickLinks:`export const DASHBOARD_QUICK_LINKS={franchise:[{to:'/franchise/status'},{to:'/franchise/territory'}]};export default function Links(){return null}`,useAccessProjection:`export default function useAccessProjection(user){return {status:'ready',access:{personal:user?['franchise.operate']:[]},flags:{accessProjection:true}}}`};
    p.onResolve({filter:/^(\.\.\/)+i18n$/},()=>({path:'locale-bootstrap',namespace:'fixture'}));
    p.onResolve({filter:/\/(PageShell|DashboardQuickLinks|useAccessProjection)$/},({path:target})=>({path:target,namespace:'fixture'}));p.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:f[path.basename(args.path)],loader:'jsx',resolveDir:root}));
   }}]
 });
 // Real Tailwind theme and utilities; served separately so esbuild does not
 // serialize the massive locale catalogs or CSS into a CDP base64 response.
 const css=(await postcss([tailwind({base:root,optimize:false})]).process(fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./pages/Franchise*.jsx";\n@source "./components/TenantIdentity.jsx";'),{from:path.join(root,'src/index.css')})).css;
 const files=bundle.outputFiles;
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(pathname==='/fixture.js'||pathname==='/fixture.css'){const ext=pathname.endsWith('.js')?'.js':'.css';res.writeHead(200,{'Content-Type':ext==='.js'?'text/javascript':'text/css'});return res.end(files.find(f=>f.path.endsWith(ext)).contents)}
  if(pathname==='/theme.css'){res.writeHead(200,{'Content-Type':'text/css'});return res.end(css)}
  if(/^\/lang\/(en|ar)\.json$/.test(pathname)){res.writeHead(200,{'Content-Type':'application/json'});return res.end(fs.readFileSync(path.join(root,'src/locales',path.basename(pathname))))}
  if(pathname.startsWith('/franchise/')){res.writeHead(200,{'Content-Type':'text/html'});return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script defer src="/fixture.js"></script>')}
  res.writeHead(404);res.end();
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 const origin='http://127.0.0.1:'+server.address().port;
 let browser;const writes=[];let appsFail=false,appPaged=false,appsNone=false,handoffFixture=false,detailFail=false,locationsFail=false,statsFail=false,intakeFailure=403,initialState='invited';
 const A='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';
 const application=(id,brand)=>({id,desired_brand_name:brand,desired_city:'Columbus',desired_region:'OH',desired_country:'US',status:'approved',is_operator:true,owner_user_id:'fixture-owner',capital_currency:'KWD',available_capital_cents:'12345',liquid_capital_cents:0,submitted_at:id===A?'2026-12-02':'2026-12-01',checklist_total:0,checklist_completed:0});
 const apps=[application(A,'Territory Alpha'),application(B,'Territory Beta')];
 const bundleDetail=id=>({application:apps.find(a=>a.id===id),checklist:[],activity:[],interviews:[],document_checklist:[],documents:[],territory_areas:[],locations:[],territory_invitations:[],compliance_checklist:{done:0,total:0,items:[]},exception_summary:{total:0},location_health:{locations:[]},candidate_locations:{candidate_locations:[],by_status:{}},territory_capacity:{areas:[]},support_history:{history:[],total:0},expansion_notes:{notes:[]}});
 try{
 browser=await chromium.launch({channel:'chrome',headless:true});
 const page=await browser.newPage({viewport:{width:1400,height:1000},timezoneId:'America/Los_Angeles'});
 page.setDefaultTimeout(15000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url()),p=url.pathname,m=request.method();
  if(url.origin!==origin)return route.abort();
  if(!p.startsWith('/api/'))return route.continue();
  const fail=()=>route.fulfill({status:503,json:{error:'Fixture unavailable'}});
  const json=x=>route.fulfill({json:x});
  if(p==='/api/franchise/applications'&&m==='POST'){writes.push({p,m,body:request.postDataJSON()});return intakeFailure?route.fulfill({status:intakeFailure,json:{code:intakeFailure===403?'identity_not_verified':undefined,error:'Fixture refusal'}}):json({application:{id:A}})}
  if(p==='/api/franchise/my-applications'){if(appsFail)return fail();if(appsNone)return json({applications:[]});if(appPaged){const offset=Number(url.searchParams.get('offset')||0);return json({applications:offset===0?[apps[0]]:[apps[1]],total:2,limit:1,offset,has_more:offset===0});}return json({applications:apps});}
  if(p==='/api/franchise/my-handoffs')return json({handoffs:handoffFixture?[{id:'handoff-fixture',application_id:A,incoming_operator_id:'fixture-owner',status:'pending',outgoing_operator_name:'Old owner',incoming_operator_name:'Fixture Owner'}]:[]});
  if(p==='/api/franchise/my-applications/'+A+'/handoffs/handoff-fixture/accept'&&m==='POST'){writes.push({p,m,body:null});return json({handoff:{id:'handoff-fixture',incoming_accepted_at:'2026-12-01T12:00:00Z'}})}
  if(p==='/api/franchise/my-locations')return locationsFail?fail():json({locations:[{id:1,name:'Fixture own location',health:'healthy',milestones:{done:0,total:0},services:{available:0,total:0},exceptions:{open:0},launch_complete:false,open_tickets:[]}]});
  if(p==='/api/franchise/territory-stats'){const id=url.searchParams.get('application_id')||A;return statsFail&&id===B?fail():json({has_territory:true,application:{id,brand_name:id===A?'Territory Alpha':'Territory Beta',status:'approved',checklist_done:0,checklist_all:0},territory_kpis:{revenue_currency_code:(url.searchParams.get('currency')||'KWD').toUpperCase(),available_revenue_currencies:['KWD','USD'],revenue_30d_cents:12345,revenue_total_cents:0,helpers_total:0},locations:[],data_unavailable:[]})}
  if(p==='/api/franchise/territory-helpers')return json({helpers:[]});
  if(p.startsWith('/api/franchise/invitations/')){
   if(m==='POST'){writes.push({p,m,body:request.postDataJSON()});initialState=request.postDataJSON().response;return json({invitation:{id:'invite-1',email:'owner@example.test',role:'member',status:initialState,expires_at:'2099-01-01T00:00:00Z'}})}
   return json({invitation:{id:'invite-1',email:'owner@example.test',role:'member',status:initialState,expires_at:initialState==='expired'?'2020-01-01T00:00:00Z':'2099-01-01T00:00:00Z'},territory:{status:'approved',desired_brand_name:'Fixture invitation',desired_city:'Columbus'},inviter:{first_name:'Fixture',last_name:'Inviter'}});
  }
  const detail=p.match(/^\/api\/franchise\/my-applications\/([^/]+)(?:\/(.*))?$/);
  if(detail){const id=detail[1],sub=detail[2];if(!sub)return detailFail&&id===B?fail():json(bundleDetail(id));if(sub.startsWith('support-tickets'))return url.searchParams.get('status')==='closed'?fail():json({tickets:[],total:0});if(sub==='cases')return json({cases:[],total:0});if(sub==='coverage')return json({linked_business_id:null,days:[],locations:[]});if(sub==='coverage-trend')return json({linked_business_id:null,weeks:[]});if(sub==='escalations')return json({escalations:[]});if(sub==='corrective-actions')return json({corrective_actions:[]});if(sub==='training-modules')return json({training_modules:[]});}
  return fail();
 });
 async function narrow(width,screenshot){await page.setViewportSize({width,height:900});await page.evaluate(()=>{document.documentElement.style.fontSize='20px';window.scrollTo(0,0)});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),true,'No overflow at '+width+' '+page.url());if(process.env.FRANCHISE_SCREENSHOTS)await page.screenshot({path:'/tmp/'+screenshot+'.png'});}
 await page.goto(origin+'/franchise/apply');
 await page.locator('input[name=capital_currency]').waitFor();
 if(process.env.FRANCHISE_SCREENSHOTS)await page.screenshot({path:'/tmp/franchise-apply-desktop.png'});
 const formats=await page.evaluate(()=>[window.formatFixture.franchiseMoney('12345','KWD','en',{fixedHundredths:true}),window.formatFixture.franchiseMoney('12345','KWD','en'),window.formatFixture.franchiseDate('2026-12-01','en')]);
 assert.deepEqual(formats,['KWD 123.45','KWD 12.345','Dec 1, 2026']);
 assert.equal(await page.evaluate(()=>window.formatFixture.franchiseDecimal('90071992547409.90')),false);
 const quick=page.locator('.qc-franchise-interest');await quick.getByRole('button').click();await quick.locator('button[type=submit]').click();await page.getByRole('link',{name:'Complete identity verification'}).waitFor();assert.equal(writes.at(-1).body.lead_source,'express_interest');writes.length=0;await quick.locator('button[type=button]').click();
 const form=page.locator('form[data-track="ui.ecc5611e10.1"]');
 await form.locator('textarea[name=territory_summary]').fill('Fixture only');await form.locator('textarea[name=business_background]').fill('Fixture business');await form.locator('select[name=timeline_window]').selectOption({index:1});await form.locator('input[name=capital_currency]').fill('KWD');await form.locator('input[name=liquid_capital]').fill('0');await form.locator('input[name=available_capital]').fill('1.234');
 await form.locator('button[type=submit]').click();await page.getByText(/Enter valid nonnegative amounts/).waitFor();assert.equal(writes.length,0);
 await form.locator('input[name=available_capital]').fill('12.34');await form.locator('button[type=submit]').click();await page.getByRole('link',{name:'Complete identity verification'}).waitFor();assert.equal(writes[0].body.capital_currency,'KWD');assert.equal(writes[0].body.available_capital,'12.34');assert.equal(writes[0].body.liquid_capital,'0');
 intakeFailure=503;await form.locator('button[type=submit]').click();await page.getByText(/We could not confirm whether/).waitFor();assert.equal(await form.locator('button[type=submit]').isDisabled(),true);
 appPaged=true;await page.goto(origin+'/franchise/status');await page.getByText('Territory Alpha',{exact:false}).first().waitFor();await page.getByRole('button',{name:'Load More'}).click();await page.getByRole('button').filter({hasText:'Territory Beta'}).first().waitFor();appPaged=false;
 if(process.env.FRANCHISE_SCREENSHOTS)await page.screenshot({path:'/tmp/franchise-status-desktop.png'});
 await page.getByText('KWD 123.45',{exact:true}).first().waitFor();
 detailFail=true;await page.getByRole('button').filter({hasText:'Territory Beta'}).first().click();await page.getByText('Could not load this information.',{exact:false}).first().waitFor();
 appsFail=true;await page.reload();await page.getByRole('button',{name:'Try again'}).first().waitFor();appsFail=false;await page.getByRole('button',{name:'Try again'}).first().click();await page.getByText('Territory Alpha',{exact:false}).first().waitFor();
 appsNone=true;handoffFixture=true;await page.reload();await page.getByRole('button',{name:'Accept handoff'}).waitFor();await page.getByRole('button',{name:'Accept handoff'}).click();await page.getByRole('button',{name:'Accept handoff'}).waitFor({state:'detached'});assert.equal(writes.at(-1).p.endsWith('/handoff-fixture/accept'),true);appsNone=false;handoffFixture=false;
 await page.goto(origin+'/franchise/invitations/'+'a'.repeat(48));await page.getByRole('button',{name:'Accept invitation'}).waitFor();await page.evaluate(()=>window.setFixtureUser({id:'other',email:'other@example.test',role:'customer'}));await page.getByText(/This invite was sent to/).waitFor();assert.equal(await page.getByRole('button',{name:'Accept invitation'}).count(),0);await page.evaluate(()=>window.setFixtureUser({id:'fixture-owner',email:'owner@example.test',role:'customer'}));await page.getByRole('button',{name:'Accept invitation'}).click();await page.getByText('You accepted the invitation. Welcome to the territory.',{exact:true}).first().waitFor();assert.deepEqual(writes.at(-1).body,{response:'accepted'});
 initialState='expired';await page.reload();await page.getByText('This invitation has expired.').waitFor();assert.equal(await page.getByRole('button',{name:'Accept invitation'}).count(),0);
 locationsFail=true;await page.goto(origin+'/franchise/my-locations');await page.getByRole('button',{name:'Try again'}).waitFor();locationsFail=false;await page.getByRole('button',{name:'Try again'}).click();await page.getByText('Fixture own location').waitFor();
 await page.goto(origin+'/franchise/territory');await page.getByText('Territory Alpha').first().waitFor();await page.getByText('KWD 12.345',{exact:true}).waitFor();
 if(process.env.FRANCHISE_SCREENSHOTS)await page.screenshot({path:'/tmp/franchise-territory-desktop.png'});
 const tickets=page.locator('[data-franchise-section=TerritoryTickets]');await tickets.getByText('No support requests match this filter.').waitFor();await tickets.locator('#territory-tickets-status').selectOption('closed');await tickets.getByRole('button',{name:'Try again'}).waitFor();assert.equal(await tickets.getByText('No support requests match this filter.').count(),0);
 await page.locator('#candidate-proposed-name').fill('Unsaved fixture draft');await page.locator('#territory-revenue-currency').selectOption('USD');await page.getByText('USD 123.45',{exact:true}).waitFor();assert.equal(await page.locator('#candidate-proposed-name').inputValue(),'Unsaved fixture draft');await page.locator('#territory-revenue-currency').selectOption('KWD');await page.getByText('KWD 12.345',{exact:true}).waitFor();
 statsFail=true;await page.locator('#territory-application').selectOption(B);await page.getByRole('button',{name:'Try again'}).waitFor();assert.equal(await page.getByText('KWD 12.345',{exact:true}).count(),0);
 statsFail=false;
 for(const [route,marker] of [['/franchise/apply','input[name=capital_currency]'],['/franchise/status','.franchise-experience'],['/franchise/my-locations','.fr-doc-file'],['/franchise/invitations/'+'a'.repeat(48),'.ti-details'],['/franchise/territory','#territory-application']]){
  await page.goto(origin+route+'?lang=ar');await page.locator(marker).first().waitFor();
  await narrow(390,'franchise-'+route.split('/')[2]+'-ar-390');await narrow(320,'franchise-'+route.split('/')[2]+'-ar-320');
 const controls=await page.locator('.franchise-experience :is(button,input:not([type=checkbox]):not([type=radio]):not([type=file]),select,textarea):visible').evaluateAll(els=>els.map(el=>({height:el.getBoundingClientRect().height,width:el.getBoundingClientRect().width,text:el.textContent.slice(0,50)})));assert.ok(controls.every(x=>x.height>=44&&x.width>=44),'Touch targets '+JSON.stringify(controls.filter(x=>x.height<44||x.width<44)));
 }
 assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve))}
});
