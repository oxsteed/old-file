'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const maker='maker',reviewer='reviewer',route='/pricing/admin/operational-policies';
test('mounted operational book binds exact numeric drafts, previews and reviewer to current actor',{timeout:60000},async()=>{
 const root=path.resolve(__dirname,'..');
 const code=`import React from 'react';import {createRoot} from 'react-dom/client';import Panel from './src/admin/pages/super/pricing/OperationalPricingPanel';import {Provider} from 'fixture-auth';createRoot(document.getElementById('root')).render(<Provider><Panel/></Provider>);`;
 const auth=`import React,{createContext,useContext,useState} from 'react';import {advance} from 'fixture-epoch';const C=createContext();export const useAuth=()=>useContext(C);export function Provider({children}){const [user,setUser]=useState({id:'maker',role:'super_admin'});window.actor=user?.id;window.switchActor=(id,role='super_admin')=>{advance();setUser(id?{id,role}:null);};return <C.Provider value={{user}}>{children}</C.Provider>;}`;
 const axios=`const call=(method,p,b,c)=>window.fixtureRequest(method,p,b,c,window.actor);export default {get:(p,c)=>call('GET',p,null,c),post:(p,b,c)=>call('POST',p,b,c)};`;
 const bundle=await build({stdin:{contents:code,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',plugins:[{name:'synthetic-planning',setup(b){
  b.onResolve({filter:/^(fixture-auth|fixture-epoch|react-i18next)$|(?:\/hooks\/useAuth|\/api\/axios|\/adminActionStepup|\/authSessionEpoch)$/},a=>({path:a.path.endsWith('/useAuth')?'fixture-auth':a.path.endsWith('/authSessionEpoch')?'fixture-epoch':a.path,namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='fixture-auth'?auth:a.path==='fixture-epoch'?"let epoch=0;export const currentAuthEpoch=()=>epoch;export const isCurrentAuthEpoch=v=>v===epoch;export const advance=()=>++epoch;export const assertCurrentAuthEpoch=v=>{if(v!==epoch)throw Error('stale');};":a.path==='react-i18next'?"export const useTranslation=()=>({t:k=>k,i18n:{language:'en'}})":a.path.endsWith('/axios')?axios:"export async function collectAdminActionStepup(){await window.syntheticStepup();return {stepupChallengeId:'fixture',stepupCode:'fixture'}}",loader:'jsx',resolveDir:root}));
 }}]});
 const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');return res.end(bundle.outputFiles[0].contents);}res.setHeader('Content-Type','text/html');res.end('<meta name="viewport" content="width=device-width"><div id="root"></div><script src="/bundle.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;let browser;
 try{
  const executablePath=process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE||process.env.CHROME_PATH;
  browser=await chromium.launch(executablePath?{executablePath,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(8000);

  const fields=[{key:'svg',label:'SVG watermark-free export',unit:'USD minor units',min:50,max:100000}];
  const policies=[{key:'qr_export',label:'QR export',planningOnly:false,currency:'USD',fields,current:{source:'legacy',version:0,values:{svg:100}},hasPreview:true,previewFields:[{key:'format',label:'Export format',type:'text',defaultValue:'svg'}]},
    {key:'job_cancellation',label:'Cancellation',planningOnly:true,fields:[{key:'cap',label:'Cap',unit:'minor units',min:0,max:100000}],current:{source:'legacy',version:0,values:{cap:500}},hasPreview:false}];
  let records=[],hold,delay=false;const writes=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
  const ok=data=>({data:{data}});
  await page.exposeFunction('syntheticStepup',()=>delay?new Promise(r=>hold=r):null);
  await page.exposeFunction('fixtureRequest',async(method,p,b,c,actor)=>{
   assert.ok(['maker','reviewer'].includes(actor));
   if(method==='GET'){assert.equal(p,route);return ok({gateEnabled:false,policies,records});}
   if(p===route+'/preview'){assert.deepEqual(b,{policyKey:'qr_export',values:{svg:350},input:{format:'svg'}});return ok({mode:'nonbinding_preview',result:{amountCents:350,currency:'USD'}});}
   writes.push({p,b,actor});assert.ok(b.requestId);assert.equal(b.stepupCode,'fixture');
   if(p===route+'/drafts'){assert.equal(actor,maker);assert.deepEqual(b.values,{svg:350});assert.equal(b.effectiveFrom,null);records=[{id:'draft',policyKey:'qr_export',version:1,values:b.values,status:'draft',createdBy:actor}];}
   else{assert.equal(p,route+'/drafts/draft/approve');assert.equal(actor,reviewer);assert.equal(b.confirmed,true);records=[{...records[0],status:'active'}];}
   return ok({id:'draft'});
  });
  const unexpected=[];await page.route('**/*',r=>{if(r.request().url().startsWith(origin+'/'))return r.continue();unexpected.push(r.request().url());return r.abort();});
  await page.goto(origin);await page.getByText('Release gate paused; existing baseline prices remain in use').waitFor();
  await page.getByRole('combobox').selectOption('job_cancellation');await page.getByText('Planning only: this proposal cannot become a charge.').waitFor();assert.equal(await page.locator('input[type=datetime-local]').count(),0);
  await page.getByRole('combobox').selectOption('qr_export');const price=page.getByRole('textbox',{name:/SVG watermark-free export/});
  await price.fill('350.5');assert.equal(await page.getByRole('button',{name:'Save draft'}).isDisabled(),true);
  await price.fill('350');await page.getByRole('button',{name:'Calculate nonbinding preview'}).click();await page.getByText('Preview only — no charge or booking').waitFor();assert.match(await page.locator('pre').innerText(),/350/);assert.equal(writes.length,0);
  await page.getByRole('checkbox',{name:'Confirm exact terms and scope'}).check();await page.getByRole('button',{name:'Save draft'}).click();await page.getByText('The author cannot approve their own draft.').waitFor();assert.equal(writes.length,1);
  await page.evaluate(()=>window.switchActor('reviewer'));await page.getByRole('button',{name:'Approve exact draft'}).waitFor();
  await page.locator('article').getByRole('checkbox').check();delay=true;await page.getByRole('button',{name:'Approve exact draft'}).click();for(let i=0;i<30&&!hold;i++)await new Promise(r=>setTimeout(r,30));assert.ok(hold);
  await page.evaluate(()=>window.switchActor('maker'));hold();await new Promise(r=>setTimeout(r,100));assert.equal(writes.length,1);
  delay=false;await page.evaluate(()=>window.switchActor('reviewer'));await page.getByRole('button',{name:'Approve exact draft'}).waitFor();await page.locator('article').getByRole('checkbox').check();await page.getByRole('button',{name:'Approve exact draft'}).click();await page.getByText('v1 · active',{exact:false}).waitFor();assert.equal(writes.length,2);
  await page.evaluate(()=>window.switchActor('customer','customer'));await page.getByRole('heading',{name:'Operational price book'}).waitFor({state:'detached'});assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
