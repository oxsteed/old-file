const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
test('printed terminal admin registers, pairs digest-only and permanently revokes with fresh proof',{timeout:60000},async()=>{
 const root=path.resolve(__dirname,'..');
 const mocks={
  '../../../lib/adminApi':"export default {get:(p,o)=>window.readTerminals(p,o),post:(p,b)=>window.mutateTerminal(p,b)};",
  '../../lib/creditPolicySurface':"export const creditAdminEpoch=()=>1;export const creditAdminCurrent=()=>true;",
  'react-i18next':"export const useTranslation=()=>({t:k=>k});"
 };
 const b=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import Terminal from './src/admin/pages/super/CreditPrintTerminals';createRoot(document.getElementById('root')).render(<Terminal/>);`},bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{channel:'chrome',headless:true});
 const calls=[];let rows=[];
 const id='counter-synthetic',cashier='11111111-1111-4111-8111-111111111111',participant='22222222-2222-4222-8222-222222222222',digest='a'.repeat(64);
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.exposeFunction('readTerminals',async()=>({data:{terminals:rows,nextCursor:null}}));
  await page.exposeFunction('mutateTerminal',async(p,body)=>{
   calls.push(body);let out;
   if(body.action==='register')out={id:body.id,cashierId:body.cashierId,participantId:body.participantId,name:body.name,refund:body.refund,reserve:body.reserve,state:'active',source:'database',revision:1,paired:false,pendingReservations:1};
   else out={...rows[0],revision:rows[0].revision+1,paired:body.action==='pair',state:body.action==='revoke'?'revoked':'active'};
   rows=[out];return {data:{terminal:out}};
  });
  await page.route('http://127.0.0.1/**',r=>new URL(r.request().url()).pathname==='/fixture.js'?r.fulfill({contentType:'text/javascript',body:b.outputFiles[0].text}):r.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width"><div id="root"></div><script type="module" src="/fixture.js"></script>'}));
  await page.goto('http://127.0.0.1/');
  const key=k=>'printTerminalAdmin.'+k;
  await page.getByLabel(key('id'),{exact:true}).fill(id);await page.getByLabel(key('name'),{exact:true}).fill('Synthetic merchant');
  await page.getByLabel(key('cashierId'),{exact:true}).fill(cashier);await page.getByLabel(key('participantId'),{exact:true}).fill(participant);
  await page.getByRole('button',{name:key('register'),exact:true}).click();
  await page.getByLabel(key('totp'),{exact:true}).fill('123456');
  assert.equal(await page.getByLabel(key('totp'),{exact:true}).getAttribute('type'),'password');
  await page.getByRole('button',{name:key('confirm'),exact:true}).click();
  await page.getByRole('button',{name:key('pair'),exact:true}).waitFor();
  assert.equal(calls.length,1);assert.equal(calls[0].action,'register');assert.equal(calls[0].totpCode,'123456');assert.equal(calls[0].padHash,undefined);
  await page.getByRole('button',{name:key('pair'),exact:true}).click();await page.getByLabel(key('hash'),{exact:true}).fill(digest);
  await page.getByLabel(key('totp'),{exact:true}).fill('654321');
  await page.getByRole('button',{name:key('confirm'),exact:true}).click();
  await page.getByText(key('paired'),{exact:false}).waitFor();
  assert.equal(calls[1].action,'pair');assert.equal(calls[1].padHash,digest);assert.equal(calls[1].revision,1);
  assert.ok(!String(await page.locator('body').innerText()).includes(digest));
  await page.getByRole('button',{name:key('revoke'),exact:true}).click();
  await page.getByText(key('revokeWarning'),{exact:true}).waitFor();await page.getByLabel(key('totp'),{exact:true}).fill('987654');
  await page.getByRole('button',{name:key('confirm'),exact:true}).click();
  await page.getByText(key('revoked'),{exact:false}).waitFor();
  assert.equal(calls[2].revision,2);assert.equal(calls[2].action,'revoke');assert.equal(await page.getByRole('button',{name:key('pair'),exact:true}).count(),0);
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
