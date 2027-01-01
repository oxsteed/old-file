'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
test('Credit pricing shows effective quote, dormant rows and drafts; maker queues but does not activate, old admin challenge cannot send',async()=>{
 const mocks={
  '../../../../hooks/useAuth':`import React,{useState,useEffect}from'react';import{advanceAuthEpoch}from'./src/api/authSessionEpoch';export function useAuth(){const [user,set]=useState({id:'admin-a',role:'super_admin'});useEffect(()=>{window.changeAdmin=()=>{advanceAuthEpoch();window.actor='admin-b';set({id:'admin-b',role:'super_admin'});};},[]);return{user};}`,
  'react-i18next':`export const useTranslation=()=>({i18n:{language:window.language}});`,
  '../../../../lib/adminApi':`export default new Proxy({}, {get:(_,method)=>async(url,body,cfg)=>{const config=method==='get'?body:cfg;window.calls.push({method,url,body,config,actor:window.actor});if(method==='get'&&url.endsWith('/quote'))return{data:{quote:{operationType:body.params.operationType,currencyCode:body.params.currencyCode,amountCents:body.params.amountCents,feeCents:75,source:'schedule'}}};if(method==='get')return{data:{schedule:window.rows,creatableCurrencies:['HTG']}};if(method==='post'&&url.endsWith('/draft-preview')){const proposedFeeCents=body.fixedCents+Math.round(body.amountCents*body.percentageBps/10000);return{data:{terms:{create:true,operationType:'transfer',currencyCode:body.currencyCode,expectedVersion:'absent',fixedCents:body.fixedCents,percentageBps:body.percentageBps,minFeeCents:body.minFeeCents,maxFeeCents:body.maxFeeCents,isActive:body.isActive},amountCents:body.amountCents,current:{feeCents:0,source:'none',currencyCode:body.currencyCode,amountCents:body.amountCents},proposedFeeCents,effectiveAfterApprovalCents:body.isActive?proposedFeeCents:0}};}if(method==='post'&&url.endsWith('/drafts'))return{status:202,data:{pendingAction:{id:'pending-new-currency',status:'pending'}}};if(method==='post'){if(window.delay){await new Promise(r=>window.release=r);}return{data:{challenge:{id:'synthetic-challenge',actionType:'pending_action_request',expiresAt:'2030-01-01T00:00:00Z'}}};}if(method==='put')return{status:202,data:{pendingAction:{id:'pending-fixture',status:'pending'}}};throw Error('Unexpected');}});`
 };
 const entry=`import React from'react';import{createRoot}from'react-dom/client';import Panel from './src/admin/pages/super/pricing/CreditPricingPanel.jsx';createRoot(document.getElementById('root')).render(<Panel/>);`;
 const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,jsx:'automatic',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})});
 try{
  const page=await browser.newPage({viewport:{width:320,height:720}});page.setDefaultTimeout(10000);
  const origin='https://fixture.invalid';
  await page.route('**/*',r=>r.request().url()===origin+'/'?r.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}input,textarea{max-width:100%}article{overflow-wrap:anywhere}</style><div id="root"></div>'}):r.abort());
  await page.goto(origin);await page.evaluate(()=>{window.actor='admin-a';window.language='en';window.calls=[];const common={currency_code:'USD',fixed_cents:'25',percentage_bps:100,min_fee_cents:'0',max_fee_cents:'500',is_active:true,version:'a'.repeat(64)};window.rows=[{...common,id:'fee-effective',operation_type:'transfer',connectedToOperation:true},{...common,id:'fee-dormant',operation_type:'conversion',connectedToOperation:false}];});await page.addScriptTag({content:bundle.outputFiles[0].text});
  await page.getByRole('heading',{name:'Credit pricing'}).waitFor();await page.getByText('Not connected to a live charge through this schedule').waitFor();
  assert.equal(await page.getByRole('button',{name:'Review draft'}).count(),1);
  await page.getByRole('button',{name:'Get current quote'}).click();await page.getByText(/Current applied quote \(not draft\)/).waitFor();
  assert.match(await page.getByText(/Current applied quote \(not draft\)/).innerText(),/0\.75/);
  await page.getByRole('button',{name:'Review draft'}).click();
  await page.getByLabel('Fixed (minor units)',{exact:true}).fill('30');
  await page.getByLabel('Maximum (minor units, blank = no cap)',{exact:true}).fill('');
  await page.getByLabel('Reason for change').fill('Synthetic fee review');
  await page.getByRole('button',{name:'Issue verification code'}).click();
  await page.getByLabel('Verification code',{exact:true}).fill('123456');
  await page.getByRole('button',{name:'Queue for independent approval'}).click();
  await page.getByText(/Draft queued, not active/).waitFor();
  const put=await page.evaluate(()=>window.calls.find(c=>c.method==='put'));
  assert.deepEqual([put.body.fixedCents,put.body.maxFeeCents,put.body.expectedVersion,put.body.stepupCode],[30,null,'a'.repeat(64),'123456']);
  assert.ok(put.config.headers['Idempotency-Key']);assert.equal(typeof put.config._authEpoch,'number');
  assert.equal(await page.evaluate(()=>window.rows[0].fixed_cents),'25');
  await page.getByRole('button',{name:'Review draft'}).click();await page.getByLabel('Reason for change').fill('Synthetic stale admin');await page.evaluate(()=>window.delay=true);
  await page.getByRole('button',{name:'Issue verification code'}).click();await page.waitForFunction(()=>typeof window.release==='function');
  await page.evaluate(()=>{window.changeAdmin();window.release();});await page.getByRole('button',{name:'Review draft'}).waitFor();
  assert.equal(await page.getByLabel('Verification code',{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='put').length),1);
  await page.evaluate(()=>window.delay=false);
  await page.getByLabel('Choose supported currency',{exact:true}).selectOption('HTG');
  await page.getByRole('button',{name:'Propose a new currency schedule'}).click();
  assert.equal(await page.getByLabel('Active schedule',{exact:true}).isChecked(),false);
  await page.getByLabel('Fixed (minor units)',{exact:true}).fill('55');
  await page.getByLabel('Reason for change').fill('Synthetic HTG tariff');
  assert.equal(await page.getByRole('button',{name:'Issue verification code'}).isDisabled(),true);
  await page.getByRole('button',{name:'Preview draft for sample amount'}).click();
  await page.getByText(/Hypothetical fee in draft.*0\.55.*Current effective fee.*0\.00.*Fee if.*0\.00/).waitFor();
  await page.getByLabel('Active schedule',{exact:true}).check();
  assert.equal(await page.getByRole('button',{name:'Issue verification code'}).isDisabled(),true,'editing invalidates preview');
  await page.getByRole('button',{name:'Preview draft for sample amount'}).click();
  await page.getByText(/Hypothetical fee in draft.*0\.55.*Current effective fee.*0\.00.*Fee if.*0\.55/).waitFor();
  await page.getByRole('button',{name:'Issue verification code'}).click();
  await page.getByLabel('Verification code',{exact:true}).fill('123456');
  await page.getByRole('button',{name:'Queue for independent approval'}).click();
  await page.getByText(/Draft queued, not active.*pending-new-currency/).waitFor();
  const create=await page.evaluate(()=>window.calls.find(c=>c.url.endsWith('/drafts')));
  assert.deepEqual([create.body.create,create.body.operationType,create.body.currencyCode,create.body.expectedVersion,create.body.fixedCents,create.body.isActive],[true,'transfer','HTG','absent',55,true]);
  assert.equal(create.actor,'admin-b');assert.ok(create.config.headers['Idempotency-Key']);
  assert.equal(await page.evaluate(()=>window.rows.some(r=>r.currency_code==='HTG')),false);

 }finally{await browser.close();}
});
