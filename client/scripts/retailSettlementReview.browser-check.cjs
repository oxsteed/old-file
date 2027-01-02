const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const entry="import React from 'react';import {createRoot} from 'react-dom/client';import Panel from './src/components/businessHub/RetailSettlementReviewPanel'; const root=createRoot(document.getElementById('root')); window.render=(admin,scope)=>root.render(<Panel admin={admin} businessId={scope} scopeKey={scope}/>);window.render(true,'admin')";
const api=`export default {get:async(url)=>{window.calls.push({method:'GET',url});return {data:{payoutEnabled:false,enabled:window.enabled,entries:[{businessName:'Synthetic seller',orderId:'10',suborderId:'11',grossMinor:'2500',currencyCode:'USD',reviewable:true,evidenceHash:'a'.repeat(64),reviews:[],settlementWorksheet:window.enabled?{state:'modeled_return_window_open',payoutEnabled:false,payableMinor:null,basisDigest:'b'.repeat(64),policyRevision:1,refundedMerchandiseMinor:'500',modeledRetainedFeeMinor:'60',modeledFeeReversalMinor:'15',modeledReserveMinor:'194',modeledNetAfterReserveMinor:'1746',modeledReturnWindowEndsAt:'2027-01-02T00:00:00Z',modeledReserveWindowEndsAt:'2027-01-04T00:00:00Z'}:{state:'disabled',payoutEnabled:false,payableMinor:null}}]}}},post:async(url,body)=>{window.calls.push({method:'POST',url,body})}};`;
const mocks={'../../api/axios':api,'../../context/AuthContext':"export const useAuth=()=>({user:{id:window.actor}});",'../../api/authSessionEpoch':"export const currentAuthEpoch=()=>window.epoch;export const isCurrentAuthEpoch=e=>e===window.epoch;",'react-i18next':"export const useTranslation=()=>({i18n:{language:'en'}});"};
test('mounted review-only admin and seller scoped entrypoint; explicit verification and stale actor fence',{timeout:45000},async()=>{
 const bundle=await build({stdin:{resolveDir:root,contents:entry,loader:'jsx'},bundle:true,write:false,jsx:'automatic',plugins:[{name:'boundary',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx'}));}}]});
 const browser=await chromium.launch(process.env.MARKETPLACE_TEST_CHROMIUM?{executablePath:process.env.MARKETPLACE_TEST_CHROMIUM,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{channel:'chrome',headless:true});
 try{
 const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>route.request().url()==='http://localhost/fixture.js'?route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text}):route.request().url()==='http://localhost/'?route.fulfill({contentType:'text/html',body:'<div id="root"></div><script>window.enabled=false;window.epoch=1;window.actor="admin";window.calls=[];</script><script src="/fixture.js"></script>'}):route.abort());
 await page.goto('http://localhost/');await page.getByText('Review disabled',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Propose evidence review'}).count(),0);
 await page.evaluate(()=>{window.enabled=true});await page.getByRole('button',{name:'Reload',exact:true}).click();
 await page.getByText('Settlement illustration only — not owed or paid',{exact:true}).waitFor();
 await page.getByText('Modeled fee reversal',{exact:true}).waitFor();
 await page.getByText('$0.15',{exact:true}).waitFor();
 await page.getByText('$17.46',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:/pay now|transfer|release funds/i}).count(),0);
 await page.getByRole('button',{name:'Propose evidence review',exact:true}).click();
 const form=page.locator('fieldset');assert.equal(await form.getByRole('button').isEnabled(),false);
 await form.getByRole('checkbox').check();await form.getByLabel('Current password (if set)').fill('synthetic-password');await form.getByLabel('Authenticator code').fill('123456');
 await form.getByRole('button').click();
 await page.waitForFunction(()=>window.calls.some(c=>c.method==='POST'));
 assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.method==='POST')),{method:'POST',url:'/credit-cashback/admin/retail-settlement-reviews/11/propose',body:{confirm:true,evidenceHash:'a'.repeat(64),currentPassword:'synthetic-password',totpCode:'123456'}});
 await page.getByRole('button',{name:'Propose evidence review',exact:true}).click();await form.getByRole('checkbox').check();await form.getByLabel('Authenticator code').fill('123456');
 await page.evaluate(()=>{window.epoch=2});await form.getByRole('button').click();
 assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='POST').length),1);
 await page.evaluate(()=>{window.actor='merchant';window.render(false,'4')});
 await page.waitForFunction(()=>window.calls.some(c=>c.url==='/businesses/4/retail-settlement-statement'));
 await page.getByText('Synthetic seller',{exact:true}).waitFor();
 await page.getByText('Settlement illustration only — not owed or paid',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Propose evidence review'}).count(),0);assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
