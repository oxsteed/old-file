const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
test('customer dashboard counts, business eligibility and linked scope, active/global compliance rules, zero live mutations',async()=>{
 const api=`
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 const fail=()=>{throw Error('fixture read unavailable')};
 const counts={activeRequests:42,totalRequests:55,atRiskShipments:4,totalShipments:22,pendingAllocations:109,activeClaims:5,refundCases:3,totalDeliveries:132,totalAllocations:120,releasedAllocations:11,inTransitDeliveries:12,failedDeliveries:2,scheduledDeliveries:7,warehousedOrders:6};
 const requests=[{id:11,business_id:10,reference:'REQ-A',title:'Alpha request',status:'open',quote_count:0},{id:22,business_id:'20',reference:'REQ-B',title:'Beta request',status:'quoted',quote_count:1},{id:33,business_id:30,reference:'REQ-X',title:'Other business request',status:'open',converted_to:'procurement'}];
 const alloc=[{id:5,reference:'ALC-5',recipient_name:'Fixture recipient',buyer_name:'Fixture buyer',warehouse_name:'Fixture warehouse',status:'allocated',allocated_qty:0}];
 const lane=[{id:'9',name:'Port A to Port B',origin_country:'US',destination_country:'HT',risk_tier:'managed',customs_complexity:2,requires_business_verification:true},{id:'8',name:'Unknown risk lane',origin_country:'US',destination_country:'DO',risk_tier:null}];
 const rules=[{id:1,lane_id:null,country_code:null,rule_type:'global_document',severity:'restricted',is_active:true,notes:'Global published rule'},{id:2,lane_id:'9',country_code:'HT',lane_name:'Port A to Port B',rule_type:'lane_document',severity:'managed',is_active:true,notes:'Lane-specific published rule'},{id:3,lane_id:'9',country_code:'HT',rule_type:'obsolete_rule',severity:'prohibited',is_active:false,notes:'Inactive rule note'},{id:4,lane_id:8,country_code:'DO',rule_type:'other_lane',severity:'restricted',is_active:true,notes:'Other lane rule'}];
 export const getDashboardCounts=async () => {await wait(60);if(window.failCounts)fail();return {counts}};
 export const listSourcingRequests=async()=>{if(window.failRequests)fail();return {requests}};
 export const listOrders=async()=>({orders:[{id:1,reference:'PO-1',product_title:'Fixture order',total_landed_usd:'1234.05',status:'warehoused'}]});
 export const listShipments=async()=>({shipments:[{id:2,reference:'SHIP-2',status:'exception'}]});
 export const listAllocations=async()=>({data:alloc,total:120});
 export const listDeliveries=async()=>({data:[{id:4,recipient_name:'Fixture recipient',status:'in_transit',delivery_city:'Fixture city'}],total:window.scopeMismatch?135:132});
 export const listMyClaims=async()=>({data:[{id:1,reference:'CLAIM-1',status:'closed'}]});
 export const listRefundCases=async()=>({data:[{id:1,status:'refunded'}]});
 export const getBusinessProcurementAccess=async()=>{await wait(60);if(window.failAccess)fail();return {businesses:window.noAccess?[]:[{business_id:10,business_name:'Alpha LLC',is_owner:true,status:'active'},{business_id:'20',business_name:'Beta LLC',role:'manager',status:'active'},{business_id:30,business_name:'Unauthorized LLC',role:'member',status:'active',permissions:[]}]}};
 export const listRecurringPrograms=async()=>({data:[{id:1,business_id:10,business_name:'Alpha LLC',title:'Fixture program',status:'active',cadence:'monthly',budget_max_usd:'1200.50',target_qty:20}]});
 export const listLanes=async()=>({data:lane});
 export const listTradeRules=async()=>{if(window.failRules)fail();return {data:rules}};
 export const createRecurringProgram=async()=>{window.writes++;fail()};
 export const updateRecurringProgramStatus=createRecurringProgram;
 `;
 const mocks={
   '../../api/logistics':api,
   '../../context/AuthContext':'export const useAuth=()=>({user:{id:"fixture-user",role:"customer"}});',
   '../../components/PageShell':'export default ({children})=>children;',
   '../../components/PageMeta':'export default ()=>null;',
   '../../components/SectionLoadError':'export default ({onRetry})=><div role="alert">Fixture access unavailable <button onClick={onRetry}>Retry</button></div>;',
   '../../components/logistics/CampaignBrowser':'export default ()=> <section data-testid="campaign-browser">Campaign browser fixture</section>;',
   '../../components/logistics/AllocationPreview':'export default ({id,open,onClose})=>open?<dialog open>Allocation preview {id}<button onClick={onClose}>Close</button></dialog>:null;',
   './LogisticsNav':'export default ()=>null;',
   'react-hot-toast':'export default {error(){},success(){}};',
   'react-i18next':`const t=(key,o={},third={})=>{let v=key.split('.').reduce((a,b)=>a?.[b],window.catalog);const opt=typeof o==='string'?third:o;return String(v??(typeof o==='string'?o:opt.defaultValue??key)).replace(/{{(.*?)}}/g,(_,x)=>opt[x.trim()]??'')};export const useTranslation=()=>({t,i18n:{language:'en',dir:()=>document.documentElement.dir||'ltr'}});`,
 };
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route} from 'react-router-dom';import Buyer from './src/pages/logistics/BuyerDashboardPage';import Distributor from './src/pages/logistics/DistributorResellerPage';import Distribution from './src/pages/logistics/DistributionPage';import Procurement from './src/pages/logistics/BusinessProcurementPage';import Compliance from './src/pages/logistics/CompliancePage';import Home from './src/pages/logistics/LogisticsHomePage';createRoot(document.getElementById('root')).render(<BrowserRouter><Routes><Route path="/logistics/buyer" element={<Buyer/>}/><Route path="/logistics/distributor" element={<Distributor/>}/><Route path="/logistics/distribution" element={<Distribution/>}/><Route path="/logistics/business-procurement" element={<Procurement/>}/><Route path="/logistics/compliance" element={<Compliance/>}/><Route path="/logistics" element={<Home/>}/></Routes></BrowserRouter>);`},bundle:true,write:false,jsx:'automatic',format:'esm',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));b.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}));}}]});
 const css=['src/index.css','src/styles/logistics/LogisticsHomePage.css','src/styles/logistics/LogisticsWorkspaces.css','src/components/logistics/LogisticsLayout.css','src/styles/logistics/LogisticsStatusPill.css','src/styles/LogisticsExperience.css','src/styles/logistics/MarketplaceDashboard.css'].map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n');
 const catalog=JSON.parse(fs.readFileSync(path.join(root,'src/locales/en.json'),'utf8'));
 const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents);return;}const p=new URL(req.url,'http://localhost').searchParams;res.setHeader('Content-Type','text/html;charset=utf-8');res.end(`<html class="${p.has('dark')?'dark':''}" data-theme="${p.has('dark')?'dark':'light'}" dir="${p.has('rtl')?'rtl':'ltr'}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};window.writes=0;window.failCounts=${p.has('countsError')};window.failRequests=${p.has('requestsError')};window.failAccess=${p.has('accessError')};window.noAccess=${p.has('noAccess')};window.failRules=${p.has('rulesError')};window.scopeMismatch=${p.has('scopeMismatch')};</script><script type="module" src="/app.js"></script></body></html>`);});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});
  page.on('pageerror',e=>console.error('fixture page error',e.message));
  const base='http://127.0.0.1:'+server.address().port;
  await page.goto(base+'/logistics/buyer?countsError');
  await page.locator('.lxm-buyer .lxm-metric strong').first().waitFor();
  await page.getByText('Alpha request',{exact:true}).waitFor();
  assert.match(await page.locator('.lxm-buyer .lxm-metrics').innerText(),/—/);
  assert.equal(await page.getByText('No sourcing requests yet.',{exact:true}).count(),0);
  const countsRetry=page.locator('.lxm-buyer').getByRole('button',{name:'Try again',exact:true}).first();
  await countsRetry.waitFor(); // initial delayed counts read must actually fail before retry
  await page.evaluate(()=>window.failCounts=false);
  await countsRetry.click();
  await page.locator('.lxm-buyer .lxm-metric strong').first().getByText('42',{exact:true}).waitFor();
  assert.match(await page.locator('.lxm-buyer .lxm-metrics').innerText(),/8/);
  assert.equal(await page.getByText('Claims / refunds open',{exact:true}).count(),0);
  assert.match(await page.locator('.lxm-buyer .lxm-record-list').nth(1).innerText(),/\$1,234\.05 USD/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:'/tmp/logistics-buyer-dashboard-mobile.png',fullPage:true});
  await page.goto(base+'/logistics/distributor?dark&rtl');
  await page.locator('.lxm-distributor .lxm-metric strong').first().getByText('109',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(await page.locator('.lxm-content').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(10, 15, 26)');
  await page.goto(base+'/logistics/distribution');
  await page.locator('.lxm-distribution .lxm-metric strong').first().getByText('120',{exact:true}).waitFor();
  assert.match(await page.locator('.lxm-flow-record').first().innerText(),/Allocated qty:\s*0/);
  await page.getByRole('button',{name:'Preview',exact:true}).first().click();
  await page.getByText('Allocation preview 5',{exact:false}).waitFor();
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await page.goto(base+'/logistics/distribution?scopeMismatch');
  await page.locator('.lxm-distribution .lxm-metric strong').nth(2).getByText('135',{exact:true}).waitFor();
  assert.equal(await page.locator('.lxm-distribution .lxm-metric strong').nth(3).innerText(),'—');
  await page.goto(base+'/logistics/business-procurement?accessError');
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByRole('button',{name:'New recurring program',exact:true}).count(),0);
  assert.equal(await page.getByText('Business Procurement is not enabled for this account',{exact:true}).count(),0);
  await page.evaluate(()=>window.failAccess=false);
  await page.getByRole('button',{name:'Try again',exact:true}).click();
  await page.getByRole('button',{name:'New recurring program',exact:true}).click();
  await page.locator('#lx-program-business').selectOption('10');
  await page.locator('#lx-program-title').fill('Fixture draft');
  assert.match(await page.locator('#lx-program-linked').innerText(),/Alpha request/);
  assert.doesNotMatch(await page.locator('#lx-program-linked').innerText(),/Beta request|Other business request/);
  await page.locator('#lx-program-linked').selectOption('11');
  await page.locator('#lx-program-business').selectOption('20');
  assert.equal(await page.locator('#lx-program-linked').inputValue(),'');
  assert.match(await page.locator('#lx-program-linked').innerText(),/Beta request/);
  assert.doesNotMatch(await page.locator('#lx-program-linked').innerText(),/Alpha request|Other business request/);
  assert.equal(await page.locator('#lx-program-title').inputValue(),'Fixture draft');
  assert.equal(await page.evaluate(()=>window.writes),0);
  await page.screenshot({path:'/tmp/logistics-procurement-mobile.png',fullPage:true});
  await page.goto(base+'/logistics/business-procurement?noAccess');
  await page.getByText('Business Procurement is not enabled for this account',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'New recurring program',exact:true}).count(),0);
  await page.goto(base+'/logistics/compliance?rulesError');
  await page.getByRole('alert').waitFor();
  await page.getByText('Port A to Port B',{exact:true}).first().waitFor();
  assert.equal(await page.getByText('No trade rules found for these filters.',{exact:true}).count(),0);
  await page.evaluate(()=>window.failRules=false);
  await page.getByRole('button',{name:'Try again',exact:true}).click();
  await page.getByText('Global published rule',{exact:true}).waitFor();
  await page.locator('#lx-compliance-lane').selectOption('9');
  await page.locator('#lx-compliance-country').fill('HT');
  await page.getByText('Lane-specific published rule',{exact:true}).waitFor();
  assert.ok(await page.getByText('Global published rule',{exact:true}).isVisible());
  assert.equal(await page.getByText('Other lane rule',{exact:true}).count(),0);
  assert.equal(await page.getByText('Inactive rule note',{exact:true}).isVisible(),false);
  await page.locator('.lxm-inactive-rules summary').click();
  assert.ok(await page.getByText('Inactive rule note',{exact:true}).isVisible());
  assert.equal(await page.locator('.lxm-lane-card[data-risk=unknown]').count(),1);
  assert.equal(await page.evaluate(()=>window.writes),0);
  await page.screenshot({path:'/tmp/logistics-compliance-mobile.png',fullPage:true});
  await page.goto(base+'/logistics?accessError');
  await page.getByTestId('campaign-browser').waitFor();
  await page.getByText('Fixture access unavailable').waitFor();
  assert.equal(await page.evaluate(()=>window.writes),0);
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
