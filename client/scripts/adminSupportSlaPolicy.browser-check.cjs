const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
test('mounted Super Admin SLA policy and scoped business editor require exact review, step-up, version and current actor',{timeout:90000},async()=>{
 const mocks={
  '../../../hooks/useAuth':`import {useSyncExternalStore} from 'react';export function useAuth(){return useSyncExternalStore(cb=>{window.actorListeners.add(cb);return()=>window.actorListeners.delete(cb)},()=>window.authState)}`,
  'react-i18next':`export const useTranslation=()=>({t:k=>k,i18n:{language:'en'}});`,
  '../../../lib/adminApi':`export default {
   get:async(path,config)=>{window.calls.push({method:'GET',path,params:config?.params});if(path.endsWith('/businesses'))return {data:{businesses:[{id:7,business_name:'Fixture Merchant'}]}};
   if(path.endsWith('/settings/sla'))return {data:{success:true,data:window.businessRows}};
   return {data:{clock:'elapsed',bounds:{claimMinutes:[1,10080],firstResponseMinutes:[1,10080],resolutionHours:[1,8760]},policies:window.policies}};},
   put:async(path,body,config)=>{window.calls.push({method:'PUT',path,body:{...body,currentPassword:body.currentPassword?'present':'',totpCode:body.totpCode?'present':''}});if(window.stale)throw Error('stale');if(body.reset){window.policies[0]={...window.policies[0],version:null,source:'legacy',override:null,effective:window.policies[0].baseline};return {data:{saved:{area:'safety',priority:'urgent'}}};}window.policies[0]={...window.policies[0],version:'fixture-v2',source:'override',override:{claimMinutes:body.claimMinutes,firstResponseMinutes:body.firstResponseMinutes,resolutionHours:body.resolutionHours},effective:{claimMinutes:body.claimMinutes,firstResponseMinutes:body.firstResponseMinutes,resolutionHours:body.resolutionHours}};return {data:{saved:{area:'safety',priority:'urgent'}}};},
   post:async(path,body)=>{window.calls.push({method:'POST',path,body:{...body,currentPassword:body.currentPassword?'present':'',totpCode:body.totpCode?'present':''}});window.businessRows=[{id:'fixture-b',priority:'normal',first_response_target_minutes:body.firstResponseTargetMinutes,resolution_target_hours:body.resolutionTargetHours,active:true,version_token:'v-new'}];return {data:{success:true,data:window.businessRows[0]}};}
  };`,
 };
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
 import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter}from'react-router-dom';import Page from './src/admin/pages/super/SupportSLAPolicyPage.jsx';import {advanceAuthEpoch}from'./src/api/authSessionEpoch';
 window.actorListeners=new Set();window.authState={user:{id:'fixture-super',role:'super_admin'},loading:false};window.switchRole=role=>{advanceAuthEpoch();window.authState={user:{id:'fixture-other',role},loading:false};for(const cb of window.actorListeners)cb();};
 window.calls=[];window.businessRows=[];window.policies=[{area:'safety',priority:'urgent',version:null,source:'legacy',override:null,effective:{claimMinutes:60,firstResponseMinutes:60,resolutionHours:12},baseline:{claimMinutes:60,firstResponseMinutes:60,resolutionHours:12}}];
 createRoot(document.getElementById('root')).render(<MemoryRouter><Page/></MemoryRouter>);`},bundle:true,write:false,format:'esm',jsx:'automatic',define:{'import.meta.env':'{}'},plugins:[{name:'fixture',setup(p){p.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 let browser;const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle.outputFiles[0].contents)}res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script type="module" src="/bundle.js"></script>')});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
  await page.goto('http://127.0.0.1:'+server.address().port);await page.getByRole('heading',{name:'SLA policy management',exact:true}).waitFor();
  const platform=page.locator('main > fieldset'),save=platform.getByRole('button',{name:'Save confirmed policy',exact:true});
  await platform.waitFor();assert.equal(await save.isDisabled(),true);
  await platform.getByLabel('First response (minutes)',{exact:true}).fill('61');await platform.getByRole('checkbox').check();await platform.getByLabel('Authenticator code',{exact:true}).fill('111111');assert.equal(await save.isDisabled(),true);
  await platform.getByLabel('First response (minutes)',{exact:true}).fill('60');await platform.getByLabel('Claim deadline (minutes)',{exact:true}).fill('30');assert.equal(await save.isDisabled(),true);
  await platform.getByRole('checkbox').check();await platform.getByLabel('Current password (if set)',{exact:true}).fill('synthetic-password');await save.click();await page.getByText('Policy updated.',{exact:true}).waitFor();
  assert.deepEqual((await page.evaluate(()=>window.calls.find(x=>x.method==='PUT'))).body,{confirm:true,expectedVersion:null,claimMinutes:30,firstResponseMinutes:60,resolutionHours:12,currentPassword:'present',totpCode:'present'});
  assert.equal(await platform.getByLabel('Authenticator code',{exact:true}).inputValue(),'');
  const reset=platform.getByRole('button',{name:'Reset to baseline',exact:true});
  await platform.getByRole('checkbox').check();await platform.getByLabel('Authenticator code',{exact:true}).fill('444444');
  await reset.click();
  await page.waitForFunction(()=>window.calls.some(x=>x.method==='PUT'&&x.body.reset));
  assert.deepEqual((await page.evaluate(()=>window.calls.find(x=>x.method==='PUT'&&x.body.reset))).body,
    {confirm:true,expectedVersion:'fixture-v2',reset:true,expectedBaseline:{claimMinutes:60,firstResponseMinutes:60,resolutionHours:12},currentPassword:'',totpCode:'present'});
  await page.waitForFunction(()=>window.policies[0].version===null);

  const biz=page.locator('section').filter({has:page.getByRole('heading',{name:'Business-specific targets',exact:true})});
  await biz.getByLabel('Business name',{exact:true}).fill('Fixture');await biz.getByRole('button',{name:'Search businesses',exact:true}).click();await biz.getByLabel('Select a business from results',{exact:true}).selectOption('7');
  const bsave=biz.getByRole('button',{name:'Confirm and save future target',exact:true});await bsave.waitFor();assert.equal(await bsave.isDisabled(),true);
  await biz.getByLabel('First response (minutes)',{exact:true}).fill('20');await biz.getByLabel('Resolution (hours)',{exact:true}).fill('2');await biz.getByRole('checkbox').check();assert.equal(await bsave.isDisabled(),true);
  await biz.getByLabel('Authenticator code',{exact:true}).fill('222222');await bsave.click();await biz.getByText('Target saved and activated.',{exact:true}).waitFor();
  const mutation=await page.evaluate(()=>window.calls.find(x=>x.method==='POST'));assert.equal(mutation.path,'/support/7/settings/sla');assert.equal(mutation.body.expectedTarget,null);assert.equal(mutation.body.totpCode,'present');
  await page.evaluate(()=>window.stale=true);await platform.getByRole('checkbox').check();await platform.getByLabel('Authenticator code',{exact:true}).fill('333333');await save.click();await page.getByRole('alert').waitFor();assert.equal(await save.isDisabled(),true);
  await page.evaluate(()=>window.switchRole('admin'));await page.getByRole('heading',{name:'SLA policy management',exact:true}).waitFor({state:'detached'});assert.equal(await page.locator('form').count(),0);assert.deepEqual(errors,[]);
 }finally{await browser?.close();await new Promise(r=>server.close(r))}
});
