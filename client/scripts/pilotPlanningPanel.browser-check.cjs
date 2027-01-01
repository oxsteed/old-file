'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const maker='maker',reviewer='reviewer',route='/pricing/admin/pilot-plans';
test('mounted Haiti pilot worksheet permits exact draft and independent review, never operational pricing',{timeout:60000},async()=>{
 const root=path.resolve(__dirname,'..');
 const code=`import React from 'react';import {createRoot} from 'react-dom/client';import Panel from './src/admin/pages/super/pricing/PilotPlanningPanel';import {Provider} from 'fixture-auth';createRoot(document.getElementById('root')).render(<Provider><Panel/></Provider>);`;
 const auth=`import React,{createContext,useContext,useState} from 'react';import {advance} from 'fixture-epoch';const C=createContext();export const useAuth=()=>useContext(C);export function Provider({children}){const [user,setUser]=useState({id:'maker',role:'super_admin'});window.actor=user?.id;window.switchActor=(id,role='super_admin')=>{advance();setUser(id?{id,role}:null);};return <C.Provider value={{user}}>{children}</C.Provider>;}`;
 const axios=`const call=(method,p,b,c)=>window.fixtureRequest(method,p,b,c,window.actor);export default {get:(p,c)=>call('GET',p,null,c),post:(p,b,c)=>call('POST',p,b,c)};`;
 const bundle=await build({stdin:{contents:code,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',plugins:[{name:'synthetic-planning',setup(b){
  b.onResolve({filter:/^(fixture-auth|fixture-epoch|react-i18next)$|(?:\/hooks\/useAuth|\/api\/axios|\/adminActionStepup|\/authSessionEpoch)$/},a=>({path:a.path.endsWith('/useAuth')?'fixture-auth':a.path.endsWith('/authSessionEpoch')?'fixture-epoch':a.path,namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='fixture-auth'?auth:a.path==='fixture-epoch'?"let epoch=0;export const currentAuthEpoch=()=>epoch;export const isCurrentAuthEpoch=v=>v===epoch;export const advance=()=>++epoch;":a.path==='react-i18next'?"export const useTranslation=()=>({t:k=>k,i18n:{language:'en'}})":a.path.endsWith('/axios')?axios:"export async function collectAdminActionStepup(){await window.syntheticStepup();return {stepupChallengeId:'fixture',stepupCode:'fixture'}}",loader:'jsx',resolveDir:root}));
 }}]});
 const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle.outputFiles[0].contents);}res.setHeader('Content-Type','text/html');res.end('<meta name="viewport" content="width=device-width"><div id="root"></div><script src="/bundle.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
  const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||process.env.CHROME_PATH;
  browser=await chromium.launch(executablePath?{executablePath,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(8000);
  let records=[],hold,delay=false;const writes=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
  const terms={dock_standalone:{unit:'HTG_minor_per_visit',suggestedMin:10000,suggestedMax:10000,max:100000000},
   procurement_fee_bps:{unit:'basis_points',suggestedMin:0,suggestedMax:200,max:200},credit_print_markup_bps:{unit:'basis_points',suggestedMin:0,suggestedMax:0,max:0}};
  const ok=data=>({data:{data}});
  await page.exposeFunction('syntheticStepup',()=>delay?new Promise(r=>hold=r):null);
  await page.exposeFunction('fixtureRequest',async(method,p,b,c,actor)=>{
   assert.equal(actor===maker||actor===reviewer,true);
   if(method==='GET'){assert.equal(p,route);return ok({country:'HT',mode:'planning_only',activationAllowed:false,terms,records});}
   writes.push({p,b,actor});assert.ok(b.requestId);assert.equal(b.stepupCode,'fixture');
   if(p===route+'/drafts'){assert.equal(actor,maker);assert.equal(b.serviceKey,'procurement_fee_bps');assert.equal(b.minValue,0);assert.equal(b.maxValue,125);
    records=[{id:'draft',serviceKey:b.serviceKey,revision:1,minValue:b.minValue,maxValue:b.maxValue,unit:'basis_points',createdBy:actor,isLatest:true,stage:'draft',activationAllowed:false}];return ok(records[0]);}
   assert.equal(p,route+'/drafts/draft/approve');assert.equal(actor,reviewer);records=[{...records[0],approvedBy:actor,stage:'reviewed_planning_only'}];return ok(records[0]);
  });
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
  await page.goto(origin);const region=page.getByRole('region',{name:'Haiti pilot pricing worksheet'});
  await region.getByLabel('Service').selectOption('credit_print_markup_bps');
  assert.equal(await region.getByLabel('Maximum · Basis points (100 = 1%)').getAttribute('readonly'),'');
  await region.getByLabel('Service').selectOption('procurement_fee_bps');
  await region.getByLabel('Maximum · Basis points (100 = 1%)').fill('201');
  await region.getByText('I reviewed these exact planning amounts and units; no payment or activation.').click();
  assert.equal(await region.getByRole('button',{name:'Save exact planning draft'}).isEnabled(),false);
  await region.getByLabel('Maximum · Basis points (100 = 1%)').fill('125');
  await region.getByText('I reviewed these exact planning amounts and units; no payment or activation.').click();
  await region.getByRole('button',{name:'Save exact planning draft'}).click();
  await region.getByText('Saved and confirmed by the server').waitFor();await region.getByText('The author cannot review their own draft.').waitFor();assert.equal(writes.length,1);
  await page.evaluate(()=>window.switchActor('reviewer'));await region.getByText('Awaiting independent review',{exact:false}).waitFor();
  await region.getByText('I reviewed these exact planning amounts and units; no payment or activation.').click();
  delay=true;await region.getByRole('button',{name:'Independently review exact draft'}).click();for(let i=0;i<30&&!hold;i++)await new Promise(r=>setTimeout(r,30));assert.ok(hold);
  await page.evaluate(()=>window.switchActor('maker'));hold();await new Promise(r=>setTimeout(r,100));assert.equal(writes.length,1);
  delay=false;await page.evaluate(()=>window.switchActor('reviewer'));await region.getByText('Awaiting independent review',{exact:false}).waitFor();
  await region.getByText('I reviewed these exact planning amounts and units; no payment or activation.').click();
  await region.getByRole('button',{name:'Independently review exact draft'}).click();await region.getByText('Reviewed planning only',{exact:false}).waitFor();assert.equal(writes.length,2);
  await page.evaluate(()=>window.switchActor('customer','customer'));assert.equal(await region.count(),0);assert.deepEqual(errors,[]);
 }finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
