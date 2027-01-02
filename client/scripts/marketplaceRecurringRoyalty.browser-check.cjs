'use strict';
// Real React components and scope hooks; synthetic API only. No provider,
// production session, external request, charge, refund or payout.
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('playwright-core');
const client=path.resolve(__dirname,'..');
const esbuild=require(path.join(client,'node_modules/esbuild'));
test('buyer recurring controls and administrator royalty evidence mount without implicit billing or reversal',{timeout:30000},async()=>{
 const build=await esbuild.build({absWorkingDir:client,stdin:{contents:`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import Recurring from './src/components/marketplace/RecurringBillingEvidence.jsx';
 import Royalty from './src/admin/pages/super/MarketplaceRoyaltyReview.jsx';
 import {recurringRoyaltyCopy} from './src/components/marketplace/recurringRoyaltyCopy.js';
 import {advanceAuthEpoch} from './src/api/authSessionEpoch.js';
 const root=createRoot(document.getElementById('root'));
 const render=(order='21')=>root.render(<><Recurring key={order} orderId={order} enabled scopeKey={order}/><Royalty/></>);
 window.switchOrder=order=>{advanceAuthEpoch();render(order);};
 window.locales=['en','fr','ht','es','ar','bn','de','hi','id','it','ja','ko','pt','ru','sw','th','tr','ur','vi','zh'].map(k=>recurringRoyaltyCopy(k));
 render();
 `,resolveDir:client,loader:'jsx'},bundle:true,write:false,jsx:'automatic',platform:'browser',plugins:[{name:'synthetic-api',setup(b){
  b.onResolve({filter:/^(\.\.\/)+api\/axios$/},()=>({path:'buyer',namespace:'fixture'}));
  b.onResolve({filter:/^(\.\.\/)+lib\/adminApi$/},()=>({path:'admin',namespace:'fixture'}));
  b.onResolve({filter:/^react-i18next$/},()=>({path:'translations',namespace:'fixture'}));
  b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',contents:a.path==='translations'?"export const useTranslation=()=>({i18n:{language:'en'},t:key=>key});":`export default {get:(...args)=>window.fixture(${JSON.stringify(a.path)},'get',...args),post:(...args)=>window.fixture(${JSON.stringify(a.path)},'post',...args)};`}));
 }}]});
 const browser=await chromium.launch({headless:true,args:['--no-sandbox'],...(process.env.CHROME_EXECUTABLE?{executablePath:process.env.CHROME_EXECUTABLE}:{channel:'chrome'})});
 try{
 const page=await browser.newPage({viewport:{width:390,height:740}});
 await page.route('**/*',r=>r.abort());await page.setContent('<div id="root"></div>');
 await page.evaluate(()=>{
  window.calls=[];window.cancelTry=0;window.fixture=async(kind,method,url,body)=>{
   window.calls.push({kind,method,url,body});
   if(kind==='admin')return {data:{reversalEnabled:false,items:[{order_id:99,royalty_minor:50,marketing_minor:20,refunded_card_minor:0,observed_allocated_merchandise_minor:'125',settled_refund_count:2,unallocated_refund_count:1}]}};
   if(method==='get')return {data:{success:true,data:{enabled:true,items:url.includes('/21/')?[{apiProductId:'11',subscriptionRowId:'41',orderItemId:'31',monthlyMinor:800,currency:'USD',entitlementGranted:false,lastObservation:null}]:[]}}};
   if(url.endsWith('/cancel')&&++window.cancelTry===1)throw Error('unknown synthetic acknowledgement');
   return {data:{success:true,data:{status:url.endsWith('/cancel')?'ending':'paid_current',entitlementGranted:false,cancelAtPeriodEnd:url.endsWith('/cancel'),checkedAt:'2027-01-01T12:00:00Z'}}};
  };
 });
 await page.addScriptTag({content:build.outputFiles[0].text});
 const buyer=page.getByRole('region',{name:'Recurring billing evidence'}),admin=page.getByRole('region',{name:'Marketplace royalty review'});
 await buyer.getByText('Not verified',{exact:false}).waitFor();
 assert.equal(await page.evaluate(()=>window.locales.every(a=>a.length===25&&a.every(Boolean))&&new Set(window.locales.map(a=>a[0])).size===20),true);
 const cancel=buyer.getByRole('button',{name:'Request cancellation at period end'}),refresh=buyer.getByRole('button',{name:'Refresh provider evidence'}),confirm=buyer.getByRole('checkbox');
 assert.equal(await cancel.isDisabled(),true);
 await refresh.click();await buyer.getByText('Paid period observed',{exact:false}).waitFor();
 await confirm.check();await cancel.click();await buyer.getByRole('alert').waitFor();assert.equal(await cancel.isDisabled(),true);
 await refresh.click();await buyer.getByText('Paid period observed',{exact:false}).waitFor();
 await confirm.check();await cancel.click();await buyer.getByText('Cancellation confirmed by provider.').waitFor();
 const calls=await page.evaluate(()=>window.calls.filter(c=>c.kind==='buyer'&&c.method==='post'));
 assert.equal(calls.length,4);assert.equal(calls.filter(c=>c.url.endsWith('/cancel')).length,2);
 assert.ok(calls.filter(c=>c.url.endsWith('/cancel')).every(c=>c.body.confirmPeriodEnd===true&&c.body.orderItemId==='31'&&c.body.subscriptionRowId==='41'));
 await admin.getByText('125 USD ¢').waitFor();assert.equal(await admin.getByText('Original accrual; reversal unavailable.',{exact:false}).count(),1);
 await page.evaluate(()=>window.switchOrder('22'));await buyer.waitFor({state:'hidden'});
 assert.equal(await page.getByText('Cancellation confirmed by provider.').count(),0);
 }finally{await browser.close();}
});
