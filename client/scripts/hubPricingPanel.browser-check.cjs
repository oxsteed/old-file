'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const site=id(1),resource=id(2),drafter=id(3),reviewer=id(4),draft=id(5),route='/pricing/admin/warehouse-rates';
test('PricingConfig Hub tab: scoped exact rate draft, independent approval and stale auth refusal',{timeout:60000},async()=>{
 const root=path.resolve(__dirname,'..');
 const code=`import React,{createContext,useContext,useState} from 'react';import {createRoot} from 'react-dom/client';import PricingConfig from './src/admin/pages/super/PricingConfig';
 import {useAuth,AuthProvider} from 'fixture-auth';createRoot(document.getElementById('root')).render(<AuthProvider><PricingConfig/></AuthProvider>);`;
 const auth=`import React,{createContext,useContext,useState} from 'react';import {advanceAuthEpoch} from 'fixture-epoch';const C=createContext();export const useAuth=()=>useContext(C);export function AuthProvider({children}){const [user,setUser]=useState({id:'${drafter}',role:'super_admin'});window.actor=user?.id;window.switchActor=(id,role='super_admin')=>{advanceAuthEpoch();setUser(id?{id,role}:null)};return <C.Provider value={{user}}>{children}</C.Provider>}`;
 const axios=`const call=(method,p,b,c)=>window.hubPricingRequest(method,p,b,c,window.actor);export default {get:(p,c)=>call('GET',p,null,c),post:(p,b,c)=>call('POST',p,b,c)};`;
 const bundle=await build({stdin:{contents:code,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',plugins:[{name:'synthetic-pricing',setup(b){
 b.onResolve({filter:/^(fixture-auth|fixture-epoch|react-i18next)$|(?:\/hooks\/useAuth|\/api\/axios|\/adminActionStepup|\/authSessionEpoch)$|^\.\/(?:pricing\/)?(?:General|Mail|Credit|Marketplace)PricingPanel$/},a=>({path:a.path.endsWith('/useAuth')?'fixture-auth':a.path.endsWith('/authSessionEpoch')?'fixture-epoch':a.path,namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='fixture-auth'?auth:a.path==='fixture-epoch'?"let epoch=0;export const currentAuthEpoch=()=>epoch;export const isCurrentAuthEpoch=v=>v===epoch;export const assertCurrentAuthEpoch=v=>{if(v!==epoch)throw Error('stale auth epoch');};export const advanceAuthEpoch=()=>++epoch;":a.path==='react-i18next'?"export const useTranslation=()=>({t:k=>k,i18n:{language:'en',resolvedLanguage:'en',dir:()=> 'ltr'}})":a.path.endsWith('/axios')?axios:a.path.endsWith('/adminActionStepup')?"export async function collectAdminActionStepup(){await window.syntheticStepup();return {stepupChallengeId:'fixture',stepupCode:'fixture'}}":"export default ()=>null",loader:'jsx',resolveDir:root}));
 b.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}));
 }}]});
 const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle.outputFiles[0].contents);}res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><body><div id="root"></div><script src="/bundle.js"></script></body></html>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;let browser;
 try{
  browser=await chromium.launch({headless:true,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})});
  const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(10000);
  const writes=[],reads=[],errors=[];let records=[],hold=null,delay=false;page.on('pageerror',e=>errors.push(e.message));
  const ok=data=>({data:{data}});
  await page.exposeFunction('syntheticStepup',()=>delay?new Promise(resolve=>{hold=resolve;}):null);
  await page.exposeFunction('hubPricingRequest',async(method,p,b,c,actor)=>{
   if(method==='GET'){reads.push(p);if(p===route+'/sites')return ok({records:[{id:site,business_name:'Synthetic Maker',warehouse_name:'Hub',can_draft:true,can_approve:true}]});if(p===route+'/'+site)return ok({records,resources:[{id:resource,kind:'pallet'}]});throw Error('Unexpected GET '+p);}
   writes.push({p,b,actor,c});
   assert.equal(b.stepupCode,'fixture');assert.ok(b.requestId);
   if(p===route+'/'+site+'/drafts'){assert.equal(actor,drafter);assert.deepEqual(b.capacityTerms,[{resourceId:resource,unitMinor:'13000',periodSeconds:86400}]);assert.equal(b.rates.receive_lpn,'10000');assert.equal(b.rates.pick_unit,'0');records=[{id:draft,created_by:actor,currency:'HTG',decimals:2,valid_from:b.validFrom,valid_until:b.validUntil,version:null,...b.rates,capacity_terms:[{resource_id:resource,unit_minor:'13000',period_seconds:86400}]}];return ok({id:draft,replay:false});}
   if(p===route+'/'+site+'/drafts/'+draft+'/approve'){assert.equal(actor,reviewer);records=[{...records[0],approved_by:actor,version:1}];return ok({id:draft,version:1});}
   throw Error('Unexpected POST '+p);
  });
  await page.route('**/*',r=>r.request().url().startsWith(url+'/')?r.continue():r.abort());
  await page.goto(url);await page.locator('#pricing-tab-hub').click();
  let region=page.getByRole('region',{name:'Hub facility pricing (Haiti)'});
  await region.getByLabel('Authorized site').selectOption(site);
  const fill=async()=>{await region.getByLabel('Effective from (UTC date)').fill('2099-02-01');await region.getByLabel('Effective until (exclusive UTC date)').fill('2099-03-01');
   for(const l of ['Receiving / LPN','Putaway / LPN','Picking / unit','Packing / order','Shipping / order','Storage / LPN-day'])await region.getByLabel(l+' (HTG)',{exact:true}).fill(l==='Receiving / LPN'?'100':'0');
   await region.getByLabel('HTG per unit / period').fill('130');await region.getByLabel('Billing period').selectOption('86400');
   await region.getByText('I checked the exact amounts, units, scope and effective dates.').first().click();};
  await fill();await region.getByRole('button',{name:'New rate draft (HTG)'}).click();await region.getByText('Saved; refreshed from server').waitFor();assert.equal(writes.length,1);
  assert.equal(await region.getByText('The author cannot approve their own draft.').count(),1);
  await page.evaluate(v=>window.switchActor(v),reviewer);await page.locator('#pricing-tab-hub').click();await region.getByLabel('Authorized site').selectOption(site);
  await region.getByText('Pending independent approval').waitFor();await region.getByText('I checked the exact amounts, units, scope and effective dates.').last().click();
  // A pending step-up cannot post under a subsequently changed account.
  delay=true;await region.getByRole('button',{name:'Approve exact draft'}).click();for(let i=0;i<30&&!hold;i++)await new Promise(r=>setTimeout(r,30));assert.ok(hold);
  await page.evaluate(v=>window.switchActor(v),drafter);hold();await new Promise(r=>setTimeout(r,100));assert.equal(writes.length,1);
  delay=false;await page.evaluate(v=>window.switchActor(v),reviewer);await page.locator('#pricing-tab-hub').click();await region.getByLabel('Authorized site').selectOption(site);await region.getByText('I checked the exact amounts, units, scope and effective dates.').last().click();await region.getByRole('button',{name:'Approve exact draft'}).click();await region.getByText('Saved; refreshed from server').waitFor();assert.equal(writes.length,2);await region.getByText('Approved version 1',{exact:false}).waitFor();
  await page.evaluate(()=>window.switchActor(null));assert.equal(await region.count(),0);assert.deepEqual(errors,[]);assert.ok(reads.every(x=>x.startsWith(route)));
 }finally{if(browser)await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
