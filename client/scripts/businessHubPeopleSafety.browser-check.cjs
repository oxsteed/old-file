const test=require('node:test'),assert=require('node:assert/strict');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const root=path.resolve(__dirname,'..');
const catalogs=JSON.parse(fs.readFileSync(path.join(root,'src/locales/en.json')));
test('Hiring opening switch and delayed pagination cannot carry an applicant into a different opening; labor profile must be current and schedule publishing exact',{timeout:100000},async()=>{
 const apiSource=fs.readFileSync(path.join(root,'src/api/careers.js'),'utf8');
 const explicit={
  listEmployerOpenings:'async()=>({openings:window.openings,locations:[],access:{is_owner:true,scope:{mode:"business"},can_approve_above_range:true}})',
  getCareerSettings:'async()=>({})',
  getCareerApplication:'async(id)=>{window.cardReads.push(id);return window.apps.find(a=>String(a.id)===String(id))}',
  listCareerApplications:'async(id,params)=>{if(params.cursor)return new Promise(r=>window.releasePage=()=>r({applications:[window.apps[2]],next_cursor:null}));return {applications:window.apps.filter(a=>a.opening_id===Number(id)&&a.id!==103&&(!params.stage||a.stage===params.stage)),next_cursor:params.stage?null:"fixture-page"}}',
  createCareerOffer:'async(...args)=>{window.offerCalls.push(args);return {}}',
  bulkCareerStage:'async(...args)=>{window.bulkCalls.push(args);return {moved:[]}}'
 };
 const careerMock=[...apiSource.matchAll(/export (?:const|(?:async )?function) (\w+)/g)].map(m=>`export const ${m[1]}=${explicit[m[1]]||'async()=>({})'};`).join('\n');
 const axios=`export default {
 get:async(path,config)=>{if(path.endsWith('/labor-profile')){if(path.includes('/A/'))return new Promise(r=>window.releaseA=()=>r({data:{profile:{minor_band:'under_16',minor_until:'2030-01-01',updated_at:'2026-10-01T00:00:00Z'}}}));if(path.includes('/C/'))throw Error('read down');return {data:{profile:{minor_band:'age_16_17',minor_until:'2030-02-01',updated_at:'2026-11-01T00:00:00Z'}}};}
 if(path.endsWith('/rollout'))return {data:{stores:[],summary:{total_stores:0,configured:0,unconfigured_default:0}}};
 if(path.endsWith('/schedule-changes'))throw Error('read down');
 if(path.endsWith('/staff/locations'))return {data:{locations:[{id:1,name:'Store One',restaurant_id:10},{id:2,name:'Store Two',restaurant_id:10}]}};
 if(path.endsWith('/staff/shifts'))return {data:window.fixtureShifts};
 if(path.endsWith('/members'))return {data:{members:[{user_id:'A',status:'active',first_name:'Worker A'}]}};
 return {data:{requests:[],templates:[],balances:[],per_person:[]}};},
 put:async(path,body)=>{window.puts.push({path,body});return {data:{profile:{updated_at:'2026-12-01T00:00:00Z'}}}},
 post:async(path,body)=>{window.posts.push({path,body});return {data:{published:1}}},
 };`;
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
 import React from'react';import{createRoot}from'react-dom/client';import {BrowserRouter}from'react-router-dom';import i18n from'i18next';import{I18nextProvider}from'react-i18next';
 import HiringPipelineBoard from './src/components/careers/HiringPipelineBoard.jsx';import StaffLaborRulesPanel from './src/components/businessHub/StaffLaborRulesPanel.jsx';import {StaffScheduler}from './src/components/businessHub/StaffScheduler.jsx';
 await i18n.init({lng:'en',resources:{en:{translation:${JSON.stringify({careers:catalogs.careers,businessHub:catalogs.businessHub,common:catalogs.common,food:{common:catalogs.food.common}})}}},interpolation:{escapeValue:false}});
 window.cardReads=[];window.offerCalls=[];window.bulkCalls=[];window.puts=[];window.posts=[];
 window.openings=[{id:11,title:'Opening Alpha',status:'open',compensation_min:10,compensation_max:12,compensation_period:'hourly',currency_code:'USD',team_role:'employee',location_ids:[],timezone:'America/New_York',employer_type:'business'},{id:22,title:'Opening Beta',status:'open',compensation_min:40,compensation_max:45,compensation_period:'hourly',currency_code:'USD',team_role:'employee',location_ids:[],timezone:'America/Los_Angeles',employer_type:'business'}];
 window.apps=[{id:101,opening_id:11,stage:'received',display_name:'Applicant Alpha',created_at:'2026-12-01T00:00:00Z'},{id:102,opening_id:22,stage:'screening',display_name:'Applicant Beta',created_at:'2026-12-01T00:00:00Z'},{id:103,opening_id:11,stage:'received',display_name:'Late Old Page',created_at:'2026-12-01T00:00:00Z'}];
 const d=new Date();d.setDate(d.getDate()-((d.getDay()+6)%7));const day=(d)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');const next=new Date(d);next.setDate(d.getDate()+7);
 window.fixtureShifts=[{id:1,user_id:'A',location_id:1,shift_start:day(d)+'T09:00:00',shift_end:day(d)+'T17:00:00',published:false,user_name:'Worker A'},{id:2,user_id:'A',location_id:2,shift_start:day(d)+'T09:00:00',shift_end:day(d)+'T17:00:00',published:false,user_name:'Sibling store shift'},{id:3,user_id:'A',location_id:1,shift_start:day(next)+'T09:00:00',shift_end:day(next)+'T17:00:00',published:false,user_name:'Next week shift'}];
 const root=createRoot(document.getElementById('root'));window.fixtureRender=kind=>root.render(<I18nextProvider i18n={i18n}><BrowserRouter>{kind==='hire'?<HiringPipelineBoard businessId={7}/>:kind==='labor'?<StaffLaborRulesPanel businessId={7} staffMembers={[{user_id:'A'},{user_id:'B'},{user_id:'C'}]} staffName={m=>m.user_id}/>:<StaffScheduler businessId={7} isManager={true} restaurantExperience={true}/>}</BrowserRouter></I18nextProvider>);window.fixtureRender('hire');
 `},bundle:true,write:false,jsx:'automatic',format:'esm',loader:{'.css':'empty'},define:{'import.meta.env':'{}'},plugins:[{name:'synthetic API',setup(p){
 p.onResolve({filter:/\/api\/careers$/},()=>({path:'careers',namespace:'fixture'}));
 p.onResolve({filter:/\/api\/axios$/},()=>({path:'axios',namespace:'fixture'}));
 p.onResolve({filter:/\/hooks\/useAuth$/},()=>({path:'auth',namespace:'fixture'}));
 p.onResolve({filter:/\/admin\/lib\/ConfirmDialog$/},()=>({path:'stub',namespace:'fixture'}));
 p.onResolve({filter:/\/(EmployerApplicationExtras|OpeningEditor|TalentPanel|SettingsPanel|PaidPanel|ReportsPanel|TeamInboxPanel|SchedulingPanel|AnalyticsPanel|SourcingPanel|CompanyPagePanel|PlanPanel|AgencyPanel)$/},()=>({path:'stub',namespace:'fixture'}));
 p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:({careers:careerMock,axios,auth:'export const useAuth=()=>({user:{id:"manager"}});',stub:'export default ()=>null;'})[a.path],loader:'jsx',resolveDir:root}));
 }}]});
 let browser,server=http.createServer((rq,rs)=>{if(rq.url.startsWith('/app.js')){rs.setHeader('Content-Type','application/javascript');return rs.end(bundle.outputFiles[0].contents)}rs.setHeader('Content-Type','text/html');rs.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/app.js"></script>')});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(10000);
   page.on('pageerror',e=>console.log('PAGE ERROR',e.message)); await page.goto('http://127.0.0.1:'+server.address().port+'/?application=101');
  await page.getByRole('heading',{name:'Applicant Alpha',exact:true}).waitFor().catch(async e=>{console.log(await page.locator('body').innerText());throw e});
  await page.locator('[data-track="ui.96d807cc13.5"]').click();assert.equal(await page.locator('#of-title-101').inputValue(),'Opening Alpha');
  await page.getByLabel(catalogs.careers.talent.opening,{exact:true}).selectOption('22');
  await page.getByRole('button',{name:'Applicant Beta',exact:true}).waitFor();assert.equal(await page.locator('#of-title-101').count(),0);
  await page.getByRole('button',{name:'Applicant Beta',exact:true}).click();await page.locator('[data-track="ui.96d807cc13.5"]').click();assert.equal(await page.locator('#of-title-102').inputValue(),'Opening Beta');assert.equal(await page.locator('#of-pay-102').inputValue(),'40');
  await page.getByLabel(catalogs.careers.talent.opening,{exact:true}).selectOption('11');
  await page.getByRole('button',{name:'Applicant Alpha',exact:true}).waitFor();await page.getByRole('checkbox').first().check();
  await page.getByRole('button',{name:catalogs.careers.loadMore,exact:true}).click();await page.waitForFunction(()=>window.releasePage);
  await page.getByLabel(catalogs.careers.employer.stageFilter,{exact:true}).selectOption('screening');await page.evaluate(()=>window.releasePage());await page.waitForTimeout(100);
  assert.equal(await page.getByText('Late Old Page',{exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:catalogs.careers.employer.bulkMove,exact:true}).count(),0);assert.deepEqual(await page.evaluate(()=>window.offerCalls),[]);
  await page.evaluate(()=>window.fixtureRender('labor'));
  const staff=page.locator('[data-track="business.staff.labor.staff"]'),band=page.locator('[data-track="business.staff.labor.band"]'),save=page.locator('[data-track="business.staff.labor.save"]');
  await staff.selectOption('A');await page.waitForFunction(()=>window.releaseA);assert.equal(await save.isDisabled(),true);
  await staff.selectOption('B');await page.waitForFunction(()=>document.querySelector('[data-track="business.staff.labor.band"]')?.value==='age_16_17');await page.evaluate(()=>window.releaseA());await page.waitForTimeout(100);
  assert.equal(await band.inputValue(),'age_16_17');await save.click();await page.waitForFunction(()=>window.puts.length===1);assert.deepEqual(await page.evaluate(()=>window.puts[0]),{path:'/businesses/7/staff/members/B/labor-profile',body:{minor_band:'age_16_17',minor_until:'2030-02-01',expected_updated_at:'2026-11-01T00:00:00Z'}});
  await staff.selectOption('C');await page.waitForTimeout(100);assert.equal(await save.isDisabled(),true);
  await page.evaluate(()=>window.fixtureRender('staff'));await page.locator('.food-restaurant-scheduler select').first().selectOption('1');
  await page.locator('[data-track="ui.34ed3b0a4c.8"]').click();await page.waitForFunction(()=>window.posts.length===1);
  assert.deepEqual(await page.evaluate(()=>window.posts[0]),{path:'/businesses/7/staff/shifts/publish',body:{shift_ids:[1]}});
  assert.equal(await page.locator('[data-track="ui.34ed3b0a4c.1"]').getAttribute('href'),'/restaurants/10/portal?store=1');
  await page.locator('[data-track="ui.34ed3b0a4c.17"]').click();assert.equal(await page.locator('select').filter({has:page.getByRole('option',{name:'Worker A'})}).first().isDisabled(),true);
 }finally{if(browser)await browser.close();server.close()}
});
