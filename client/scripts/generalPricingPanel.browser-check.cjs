// Actual admin panel, local synthetic API only. No real price or credentials.
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),http=require('node:http');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..'),catalog=JSON.parse(fs.readFileSync(path.join(root,'src/locales/en.json'),'utf8'));
const row={id:'1',channel:'job',country:null,currency:null,feeType:'commission',rateBps:710,maxRateBps:1500,minMinorUsd:100,maxMinorUsd:null,version:2,status:'superseded',effectiveFrom:'2020-01-01T00:00:00Z',effectiveTo:'2099-01-01T00:00:00Z',stripeTaxCode:'txcd_20030000'};
const scheduled={...row,id:'2',version:3,rateBps:800,status:'active',effectiveFrom:'2099-01-01T00:00:00Z',effectiveTo:null};
const planning={...row,id:'3',version:1,status:'draft',country:'HT',currency:'HTG'};
const globalDraft={...row,id:'4',version:4,status:'draft',effectiveFrom:'2099-02-01T00:00:00Z',effectiveTo:null};
const entry=`import React from 'react';import{createRoot}from'react-dom/client';import Panel from './src/admin/pages/super/pricing/GeneralPricingPanel';import{advanceAuthEpoch}from './src/api/authSessionEpoch';window.advance=advanceAuthEpoch;window.catalog=${JSON.stringify(catalog)};window.calls=[];window.book=${JSON.stringify([scheduled,row])};window.pending=${JSON.stringify([planning,globalDraft])};createRoot(document.getElementById('root')).render(<Panel/>);`;
const mocks={
 'react-i18next':`const get=(o,p)=>p.reduce((v,k)=>v?.[k],o);const t=k=>get(window.catalog,k.split('.'))||k;export const useTranslation=()=>({t,i18n:{language:'en'}});`,
 '../../../../api/axios':`export default {get:async(u,o)=>{window.calls.push({method:'GET',url:u,params:o?.params,epoch:o?._authEpoch});return{data:u.endsWith('/audit')?{audit:[]}:{rules:o?.params?.status==='draft'?window.pending:window.book}}},post:async(u,b,o)=>{window.calls.push({method:'POST',url:u,body:b,epoch:o?._authEpoch});if(u==='/pricing/quote')return{data:{channel:b.channel,currency:b.currency,feeMinor:710,customerPaysMinor:10000,sellerReceivesMinor:9290,cashbackMinor:200,ruleVersion:2}};if(u.endsWith('/drafts')){const d={...window.book[1],...b.changes,id:'5',status:'draft',effectiveFrom:b.effectiveFrom||new Date().toISOString()};window.pending.push(d);return{data:{draft:d,impact:[]}};}if(u.endsWith('/approve')){const id=u.split('/').at(-2),r=window.pending.find(p=>p.id===id);if(r.country||r.currency)throw Error('Scoped approval');window.pending=window.pending.filter(p=>p.id!==id);return{data:{rule:{...r,status:'active'}}};}throw Error('Unexpected '+u);}};`,
 '../../../lib/adminActionStepup':`export async function collectAdminActionStepup(){if(window.pauseChallenge)await new Promise(r=>window.releaseChallenge=r);return{stepupChallengeId:'synthetic',stepupCode:'000000'};}`,
};
test('actual general pricing editor: scopes, future/current windows, planning-only draft, quote and stale auth step-up',{timeout:90000},async()=>{
 const result=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,jsx:'automatic',outfile:'app.js',define:{'import.meta.env':'{}'},plugins:[{name:'synthetic',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=result.outputFiles[0].text;
 const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(js);}else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><div id="root"></div><script src="/app.js"></script>');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH,headless:true}:{channel:'chrome',headless:true});
 try{
  const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  await page.goto(origin);await page.getByText('Published and scheduled rules',{exact:true}).waitFor();
  assert.equal(await page.getByRole('cell',{name:/job Scheduled/}).count(),1);
  assert.equal(await page.getByRole('cell',{name:/job Current/}).count(),1);
  assert.equal(await page.getByRole('button',{name:'Approve',exact:true}).count(),1);
  const form=page.locator('form').first(),calculator=page.locator('form').nth(1);
  await form.getByLabel('Country / Currency').selectOption('planning');
  await form.getByLabel('Country',{exact:true}).fill('HT');
  await form.getByLabel('Currency',{exact:true}).fill('HTG');
  await form.getByLabel('Rate (basis points)',{exact:true}).fill('555');
  await form.getByLabel('Minimum fee (minor units) · HTG',{exact:true}).fill('200');
  await form.getByRole('button',{name:'Create draft'}).click();
  await page.getByText('Planning proposal saved. Publication remains disabled.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Approve',exact:true}).count(),1);
  const draftCall=await page.evaluate(()=>window.calls.find(c=>c.method==='POST'&&c.url.endsWith('/drafts')));
  assert.deepEqual(draftCall.body.changes,{rateBps:555,minMinorUsd:200,country:'HT',currency:'HTG'});
  await calculator.getByRole('button',{name:'Calculate published estimate'}).click();
  await calculator.getByText('710 HTG',{exact:true}).waitFor();
  await calculator.getByLabel('Amount (minor units)').fill('20000');
  assert.equal(await calculator.getByText('710 HTG',{exact:true}).count(),0);
  await page.getByRole('button',{name:'Approve',exact:true}).click();
  await page.getByText('Draft approved for its displayed future effective date.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Approve',exact:true}).count(),0);
  await page.evaluate(()=>window.pauseChallenge=true);
  await form.getByRole('button',{name:'Create draft'}).click();
  await page.waitForFunction(()=>typeof window.releaseChallenge==='function');
  await page.evaluate(()=>{window.advance();window.releaseChallenge();});
  await page.waitForTimeout(100);
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.method==='POST').map(c=>c.url)),['/pricing/admin/drafts','/pricing/quote','/pricing/admin/drafts/4/approve']);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
