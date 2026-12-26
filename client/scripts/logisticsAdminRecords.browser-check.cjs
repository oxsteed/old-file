// Isolated operator-workspace verification. Every payout, quote
// and review record is synthetic; no real financial read, mutation or network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname,'..');


const catalog=require('../src/locales/en.json');
const entry=`import React from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route} from 'react-router-dom';
import Campaigns from './src/admin/pages/logistics/CampaignsAdmin';
import Approvals from './src/admin/pages/logistics/OrganizerApprovalsAdmin';
import Orders from './src/admin/pages/logistics/PurchaseOrdersAdmin';
import Quotes from './src/admin/pages/logistics/QuotesManagement';
import Sourcing from './src/admin/pages/logistics/SourcingOpsAdmin';
createRoot(document.getElementById('root')).render(<BrowserRouter><Routes>
<Route path="/campaigns" element={<Campaigns/>}/><Route path="/approvals" element={<Approvals/>}/><Route path="/orders" element={<Orders/>}/><Route path="/quotes" element={<Quotes/>}/><Route path="/sourcing" element={<Sourcing/>}/></Routes></BrowserRouter>);`;
const mocks={
 'react-i18next':`const t=(key,opts={})=>{const value=key.split('.').reduce((x,k)=>x?.[k],window.catalog);return String(typeof value==='string'?value:opts.defaultValue??key).replace(/\\{\\{(\\w+)\\}\\}/g,(_,key)=>opts[key]??'');};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang}});`,
 '../../../api/logistics': ['adminListCampaigns','adminUpdateCampaignStatus','adminListPendingOrganizerApprovals','reviewCampaign','getCampaignApprovalHistory','adminTransitionPOStatus','getOrder','adminListQuotes','adminReviewQuote','adminListSourcingRequests','adminAssignSourcingOperator','adminUpdateSourcingRequestStatus','adminListRecurringPrograms'].map(name=>`export const ${name}=(...args)=>window.fixtureApi('${name}',...args);`).join('\n'),
 '../../../api/axios':'export default {get:(...args)=>window.fixtureApi("axiosGet",...args),post:(...args)=>window.fixtureApi("axiosPost",...args)};',
 '../../../context/AuthContext':'export const useAuth=()=>({user:{id:"fixture-reviewer",role:"admin"}});',
 '../../../components/logistics/CampaignPreview':'export default ()=>null;',
 '../../../components/logistics/OrderPreview':'export default ()=>null;',
 '../../../components/logistics/RequestPreview':'export default ()=>null;',
 'react-hot-toast':'export default {success:message=>window.toasts.push({kind:"success",message}),error:message=>window.toasts.push({kind:"error",message})};',
};
async function fixture(){
 const result=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'admin-record-isolated',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=result.outputFiles.find(f=>f.path.endsWith('.js')).text,css=result.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const index=fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
 const tokens=[index.match(/:root\s*\{[^}]*\}/)?.[0],index.match(/html:not\(\.dark\),\s*\[data-theme="light"\]\s*\{[^}]*\}/)?.[0]].join('\n');
 const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:390,height:844}}),errors=[],unexpected=[];
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
 await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname!=='localhost'){unexpected.push(u.href);return route.abort();}if(u.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:js});
 const lang=u.searchParams.get('lang')||'en',theme=u.searchParams.get('theme')||'light',cat=require(path.join(root,'src/locales',lang+'.json'));
 return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" class="${theme==='dark'?'dark':''}" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokens}*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(cat).replace(/</g,'\\u003c')};window.calls=[];window.toasts=[];window.pending={};window.modes={};if(${u.searchParams.has('failure')}){window.modes.quotes='fail';window.modes.history='fail';}
 const read=async key=>{if(window.modes[key]==='delay')await new Promise(resolve=>window.pending[key]=resolve);if(window.modes[key]==='fail')throw Error('fixture unavailable');};


 const campaign=(id,status,approval_state='approved',owner='fixture-organizer')=>({id,title:'CAMPAIGN-'+id,reference:'CAM-'+id,organizer_name:'Fixture organizer',organizer_user_id:owner,status,approval_state,target_moq:100,current_committed_qty:25,participant_count:4,close_date:'2027-01-04',lane_name:'Fixture lane',product_title:'Fixture product'});
 window.campaigns=[campaign(1,'open'),campaign(2,'draft','pending_review'),campaign(3,'draft','pending_review','fixture-reviewer')];
 window.orders=[{id:11,reference:'PO-11',status:'quoted',qty_ordered:7,total_landed_usd:'1234.56',product_title:'Fixture product',lane_name:'Fixture lane',supplier_name:'Fixture supplier'},{id:12,reference:'PO-12',status:'draft',qty_ordered:0,total_landed_usd:'0.00'},{id:13,reference:'PO-13',status:'draft',qty_ordered:1,total_landed_usd:null}];
 window.quotes=[{id:21,reference:'QUOTE-21',status:'submitted',qty_quoted:10,unit_price_usd:'1.2345',sample_available:true,sample_price_usd:'0.00',supplier_name:'Fixture supplier',lead_time_days:0}];
 window.requests=[{id:31,reference:'REQ-31',title:'Fixture request',status:'open',quote_count:0},{id:32,reference:'REQ-32',title:'Fixture other request',status:'draft',quote_count:null}];
 window.fixtureApi=async(name,...args)=>{window.calls.push({name,args});
 if(name==='adminListCampaigns'){const status=args[0].status||'all';const rows=window.campaigns.filter(c=>status==='all'||c.status===status);await read('campaigns-'+status);return {orders:rows,total:rows.length};}
 if(name==='adminUpdateCampaignStatus'){window.campaigns.find(c=>c.id===args[0]).status=typeof args[1]==='string'?args[1]:args[1].status;return {success:true};}
 if(name==='adminListPendingOrganizerApprovals')return{data:window.campaigns.filter(c=>c.approval_state==='pending_review')};
 if(name==='getCampaignApprovalHistory'){await read('history');return{data:[{id:1,decision:'submitted_for_review',reviewer_name:'Fixture submitter',created_at:'2026-01-05'}]};}
 if(name==='reviewCampaign'){window.campaigns.find(c=>c.id===args[0]).approval_state=args[1].decision;return {success:true};}
 if(name==='axiosGet'){const status=args[1].params.status||'all';await read('orders-'+status);return{data:{orders:window.orders.filter(o=>status==='all'||o.status===status),total:window.orders.length}};}
 if(name==='getOrder'){await read('order-'+args[0]);return {data:{...window.orders.find(o=>o.id===args[0]),buyer_name:'Fixture buyer',total_product_usd:'1000.00',customs_admin_usd:'0.00',last_mile_usd:null}};}
 if(name==='axiosPost'){await read('proof');return {data:{data:{fresh:true}}};}
 if(name==='adminTransitionPOStatus'){window.orders.find(o=>o.id===args[0]).status=args[1].to_status;return{success:true};}
 if(name==='adminListQuotes'){await read('quotes');return {data:window.quotes.filter(q=>!args[0].status||q.status===args[0].status)};}
 if(name==='adminReviewQuote'){window.quotes.find(q=>q.id===args[0]).status=args[1].action;return{success:true};}
 if(name==='adminListSourcingRequests')return{requests:window.requests,total:101};
 if(name==='adminListRecurringPrograms')return {data:[{id:1,title:'PROGRAM-1',status:'active',cadence:'weekly'}]};
 if(name==='adminAssignSourcingOperator'){window.requests.find(r=>r.id===args[0]).assigned_operator=args[1];return {success:true};}
 if(name==='adminUpdateSourcingRequestStatus'){await read('source-status');window.requests.find(r=>r.id===args[0]).status=args[1].status;return {success:true};}
 throw Error('Unexpected synthetic API '+name);};</script><script src="/app.js"></script></body></html>`});});
 return {browser,page,errors,unexpected};
}

test('admin scoped PO details and fresh-auth gate, quote precision and review, campaign progress/approval/history, sourcing partial action',{timeout:90000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();
 try{
  const A=catalog.adminPurchaseOrders,Q=catalog.logistics.admin.quotes,C=catalog.adminCampaigns,R=catalog.adminOrganizerApprovals,S=catalog.adminSourcingOps;
  await page.goto('http://localhost/orders');const po=id=>page.locator('tbody tr').filter({hasText:'PO-'+id});
  await po(11).waitFor();assert.match(await po(11).innerText(),/\$1,234\.56/);assert.match(await po(12).innerText(),/\$0\.00/);assert.match(await po(13).innerText(),/—/);
  await po(11).getByRole('button',{name:A.manage}).click();const dialog=page.getByRole('dialog');await dialog.getByText(/Fixture buyer/).waitFor();assert.match(await dialog.innerText(),/\$1,000\.00/);
  await dialog.getByLabel(A.modal.transitionTo).selectOption('approved');const apply=dialog.getByRole('button',{name:A.modal.applyTransition});
  assert.equal(await apply.isDisabled(),true);assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='adminTransitionPOStatus').length),0);
  await dialog.getByLabel(catalog.logistics.staff.poStepup).fill('123456');await page.evaluate(()=>window.modes.proof='fail');await apply.click();await dialog.getByRole('alert').waitFor();assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='adminTransitionPOStatus').length),0);
  await page.evaluate(()=>window.modes.proof='');await dialog.getByLabel(catalog.logistics.staff.poStepup).fill('654321');await apply.click();await dialog.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.name==='axiosPost').at(-1).args),['/admin/logistics/purchase-orders/stepup/verify',{code:'654321',purpose:'logistics_po_approve'}]);
  assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.name==='adminTransitionPOStatus').args),[11,{to_status:'approved',notes:''}]);
  await page.goto('http://localhost/quotes');await page.getByText('QUOTE-21',{exact:true}).waitFor();assert.match(await page.locator('tbody').innerText(),/\$1\.2345/);await page.getByRole('button',{name:Q.review,exact:true}).click();await dialog.getByLabel(Q.decision).selectOption('accepted');await dialog.getByLabel(Q.adminNotes).fill('Fixture quote review');await dialog.getByRole('button',{name:Q.submitDecision}).click();await dialog.waitFor({state:'hidden'});assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.name==='adminReviewQuote').args),[21,{action:'accepted',admin_notes:'Fixture quote review'}]);
  await page.goto('http://localhost/campaigns');await page.getByText('CAMPAIGN-1',{exact:true}).waitFor();assert.match(await page.locator('tbody tr').filter({hasText:'CAMPAIGN-1'}).innerText(),/25 \/ 100 units \(25%\)/);
  await page.evaluate(()=>window.modes['campaigns-open']='delay');await page.getByLabel(C.allStatuses).selectOption('open');await page.waitForFunction(()=>Boolean(window.pending['campaigns-open']));await page.getByLabel(C.allStatuses).selectOption('draft');await page.getByText('CAMPAIGN-2',{exact:true}).waitFor();await page.evaluate(()=>window.pending['campaigns-open']());await page.waitForTimeout(50);assert.equal(await page.getByText('CAMPAIGN-1',{exact:true}).count(),0);
  await page.locator('tbody tr').filter({hasText:'CAMPAIGN-2'}).getByRole('button',{name:C.manage}).click();assert.equal(await dialog.locator('option[value=open]').count(),0);await page.waitForFunction(()=>document.querySelector('[role=dialog]')?.contains(document.activeElement));await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
  await page.evaluate(()=>{window.modes['campaigns-open']='';});await page.getByLabel(C.allStatuses).selectOption('open');await page.getByText('CAMPAIGN-1',{exact:true}).waitFor();await page.locator('tbody tr').filter({hasText:'CAMPAIGN-1'}).getByRole('button',{name:C.manage}).click();await dialog.getByLabel(C.modal.transitionTo).selectOption('pledging');await dialog.getByRole('button',{name:C.modal.apply}).click();await dialog.waitFor({state:'hidden'});assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.name==='adminUpdateCampaignStatus').args),[1,'pledging']);
  await page.getByLabel(C.allStatuses).selectOption('pledging');await page.getByText('CAMPAIGN-1',{exact:true}).waitFor();await page.locator('tbody tr').filter({hasText:'CAMPAIGN-1'}).getByRole('button',{name:C.manage}).click();await dialog.getByLabel(C.modal.transitionTo).selectOption('deposit_phase');assert.equal(await dialog.getByRole('button',{name:C.modal.apply}).isDisabled(),true);await dialog.getByLabel(catalog.logistics.staff.deadline).fill('2027-01-10T12:00');await dialog.getByRole('button',{name:C.modal.apply}).click();await dialog.waitFor({state:'hidden'});assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.name==='adminUpdateCampaignStatus').at(-1).args),[1,{status:'deposit_phase',deposit_deadline:'2027-01-10T12:00'}]);

  await page.goto('http://localhost/approvals?failure');await page.getByText('CAMPAIGN-2',{exact:true}).waitFor();assert.equal(await page.locator('tbody tr').filter({hasText:'CAMPAIGN-3'}).getByRole('button',{name:catalog.common.approve,exact:true}).count(),0);
  await page.getByRole('button',{name:'CAMPAIGN-2',exact:true}).click();await page.getByRole('alert').waitFor();assert.equal(await page.getByText(catalog.logistics.campaigns.approval.noHistory,{exact:true}).count(),0);
  await page.evaluate(()=>window.modes.history='');await page.getByRole('button',{name:catalog.common.retry,exact:true}).click();await page.getByText(/Fixture submitter/).waitFor();
  await page.getByRole('button',{name:catalog.common.approve,exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:catalog.common.approve,exact:true}).click();await page.getByText('CAMPAIGN-2',{exact:true}).waitFor({state:'detached'});assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.name==='reviewCampaign').args),[2,{decision:'approve',reason:undefined}]);
  await page.goto('http://localhost/sourcing?failure');await page.getByText('REQ-31',{exact:true}).waitFor();await page.getByText('PROGRAM-1',{exact:true}).waitFor();assert.equal(await page.getByRole('alert').count(),1);
  const req=id=>page.locator('tbody tr').filter({hasText:'REQ-'+id});await req(31).getByRole('button',{name:S.manage}).click();await dialog.getByLabel(S.modal.assignOperator).fill('fixture-operator');await page.waitForFunction(()=>document.querySelector('[role=dialog]')?.contains(document.activeElement));await page.keyboard.press('Escape');await req(32).getByRole('button',{name:S.manage}).click();assert.equal(await dialog.getByLabel(S.modal.assignOperator).inputValue(),'');await page.waitForFunction(()=>document.querySelector('[role=dialog]')?.contains(document.activeElement));await page.keyboard.press('Escape');
  await req(31).getByRole('button',{name:S.manage}).click();await dialog.getByLabel(S.modal.assignOperator).fill('fixture-operator');await dialog.getByLabel(S.modal.updateStatus).selectOption('quoting');await page.evaluate(()=>window.modes['source-status']='fail');await dialog.getByRole('button',{name:S.modal.apply}).click();await dialog.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='adminAssignSourcingOperator').length),1);assert.equal(await page.evaluate(()=>window.toasts.some(t=>t.kind==='success')),true);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});

test('five record surfaces mobile RTL dark and desktop with 44px controls',{timeout:120000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();
 try{
  for(const lang of ['en','ar','fr','es','ht'])for(const theme of ['light','dark'])for(const route of ['campaigns','approvals','orders','quotes','sourcing']){
   await page.setViewportSize({width:390,height:900});await page.goto(`http://localhost/${route}?lang=${lang}&theme=${theme}`);await page.locator('tbody tr').first().waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,`${route} ${lang} ${theme} overflow`);
   assert.equal(/logistics\.[a-z]/.test(await page.locator('.lx-admin-records').innerText()),false,`${route} ${lang} ${theme} untranslated key`);
   assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.lx-admin-records button')].filter(e=>e.getBoundingClientRect().width>0).some(e=>e.getBoundingClientRect().height<43)),false,`${route} ${lang} ${theme} touch targets`);
   if(lang==='ar'&&theme==='dark')await page.screenshot({path:`/tmp/oxsteed-w4-${route}-ar-dark.png`});
  }
  await page.setViewportSize({width:1360,height:900});await page.goto('http://localhost/orders');await page.locator('tbody tr').first().waitFor();await page.screenshot({path:'/tmp/oxsteed-w4-orders-desktop.png'});
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});
