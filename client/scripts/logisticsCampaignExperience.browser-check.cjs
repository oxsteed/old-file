const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const {verifyLayout}=require('./uxAcceptanceVisual.cjs');
const root=path.resolve(__dirname,'..');
const catalog=Object.fromEntries(['en','ar'].map(l=>[l,JSON.parse(fs.readFileSync(path.join(root,`src/locales/${l}.json`)))]));
const apiNames=[...fs.readFileSync(path.join(root,'src/api/logistics.js'),'utf8').matchAll(/export const (\w+)/g)].map(m=>m[1]);
const api=apiNames.map(name=>`export const ${name}=(...args)=>window.fixtureApi('${name}',...args);`).join('\n');
test('campaign browser, draft partial edits, lane scope, organizer and allocation read states', {timeout:120000},async()=>{
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
  import React,{useLayoutEffect} from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route,useNavigate}from'react-router-dom';import i18n from'i18next';import{initReactI18next}from'react-i18next';
  import Campaigns from './src/pages/logistics/CampaignsPage';import New from './src/pages/logistics/NewCampaignPage';import Edit from './src/pages/logistics/EditCampaignPage';import Detail from './src/pages/logistics/CampaignDetailPage';import Organizer from './src/pages/logistics/OrganizerDashboardPage';import Allocation from './src/pages/logistics/AllocationDetailPage';
  const resources=Object.fromEntries(Object.entries(window.catalog).map(([lang,translation])=>[lang,{translation}]));
  i18n.use(initReactI18next).init({lng:'en',resources,interpolation:{escapeValue:false}});window.i18n=i18n;
  function RouteHarness({serial}){const navigate=useNavigate();window.nav=navigate;useLayoutEffect(()=>{window.committedRouteSerial=serial;},[serial]);return <Routes><Route path="/logistics/campaigns" element={<Campaigns/>}/><Route path="/logistics/campaigns/new" element={<New/>}/><Route path="/logistics/campaigns/:id/edit" element={<Edit/>}/><Route path="/logistics/campaigns/:id" element={<Detail/>}/><Route path="/logistics/organizer" element={<Organizer/>}/><Route path="/logistics/allocations/:id" element={<Allocation/>}/><Route path="/logistics/distribution" element={<p>Distribution stub</p>}/><Route path="/login" element={<p>Login stub</p>}/></Routes>;}
  const root=createRoot(document.getElementById('root'));window.render=(url,key)=>root.render(<MemoryRouter key={key} initialEntries={[url]}><RouteHarness serial={key}/></MemoryRouter>);
 `},bundle:true,write:false,jsx:'automatic',format:'esm',outdir:'fixture',loader:{'.css':'css'},define:{'import.meta.env':'{}'},plugins:[{name:'campaign-fixture',setup(b){
  const mocks={'../../api/logistics':api,'../../context/AuthContext':'export const useAuth=()=>({user:window.user});','../../components/PageShell':'export default function Shell({children}){return <main>{children}</main>}', '../../components/PageMeta':'export default function Meta(){return null}'};
  b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);
  b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));
 }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const base=fs.readFileSync(path.join(root,'src/index.css'),'utf8');
 const server=http.createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(js);}
  res.setHeader('content-type','text/html;charset=utf-8');res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${base}\n${css}\nhtml{font-family:Arial,sans-serif}body{margin:0}*{box-sizing:border-box}</style><div id="root"></div><script>window.catalog=${JSON.stringify(catalog)};window.calls=[];window.writes=[];window.user={id:'owner',role:'user',logistics_role:'individual_buyer',country_code:'US'};window.fx={};</script><script type="module" src="/fixture.js"></script>`);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1360,height:1000}});
 await page.route('**/*',route=>route.request().url().startsWith(`http://127.0.0.1:${server.address().port}/`)?route.continue():route.abort());
 page.setDefaultTimeout(8000);const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.log('Fixture browser error',e.message);});let serial=0;
 const t=k=>k.split('.').reduce((o,key)=>o?.[key],catalog.en);
 const open={id:42,title:'Fixture approved campaign',lane_id:7,lane_name:'Fixture lane',origin_country:'US',destination_country:'US',organizer_user_id:'organizer',status:'open',approval_state:'approved',target_moq:100,current_committed_qty:20,participant_count:2,unit_landed_cost_usd:12.5,deposit_pct:0.4};
 const draft={id:41,title:'Fixture draft campaign',lane_id:7,lane_name:'Fixture lane',origin_country:'US',destination_country:'US',organizer_user_id:'owner',status:'draft',approval_state:'draft',target_moq:100,current_committed_qty:0,unit_landed_cost_usd:0,deposit_pct:0.375,available_actions:{actions:['edit_draft','submit_for_review'],blockers:[]}};
 const lane={id:7,name:'Fixture lane',origin_country:'US',destination_country:'US'};
 const rows=Array.from({length:220},(_,i)=>({...open,id:100+i,title:`Fixture campaign ${i}`,product_title:i===140?'Unique late product':'Ordinary product'}));
 const own=Array.from({length:13},(_,i)=>({...draft,id:200+i,title:`Fixture owner ${i+1}`,approval_state:i===0?'revisions_requested':'draft',moq_pct:0,participant_count:0}));
 const counts={totalCampaigns:13,activeCampaigns:2,committedUnits:20,needingMomentum:1,handoffDeliveries:3,openCommitments:1,totalShipments:4,totalDeliveries:5};
 async function init(){
  await page.goto(`http://127.0.0.1:${server.address().port}`);await page.waitForFunction(()=>window.render);
  await page.evaluate(({draft,open,lane,rows,own,counts})=>{
   window.fx={draft,open,lane,rows,own,counts,lanesError:false,scopeDelay:false};window.fixtureApi=async(name,...args)=>{
    window.calls.push({name,args});const f=window.fx;
    if(name==='listLanes'){if(f.lanesError)throw Error('synthetic lane failure');return {data:[f.lane]};}
    if(name==='listCampaigns'){const {limit=20,offset=0,lane_id,status}=args[0]||{};const selected=f.rows.filter(r=>(!lane_id||String(r.lane_id)===String(lane_id))&&(!status||r.status===status));return {orders:selected.slice(offset,offset+Math.min(limit,100)),total:selected.length};}
    if(name==='getCampaign'){if(String(args[0])==='41'){if(f.draftError)throw Error('synthetic draft failure');return {data:f.draft};}if(String(args[0])==='42'){if(f.campaignError)throw Error('synthetic campaign failure');return {data:f.open};}throw Object.assign(Error('none'),{response:{status:404}});}
    if(name==='updateCampaign'){window.writes.push({name,args});f.draft={...f.draft,...args[1]};return {data:f.draft};}
    if(name==='createCampaign'){window.writes.push({name,args});return {data:{id:41}};}
    if(name==='checkLaneAccess'){const country=args[1].country;const delay=country==='US'?250:20;await new Promise(r=>setTimeout(r,delay));if(country==='GB')throw Error('synthetic lane check failure');return {data:{allowed:country==='US',reason:country==='US'?null:'buyer_country_not_allowed'}};}
    if(name==='joinCampaign'){window.writes.push({name,args});return {data:{id:1,status:'pledged'}};}
    if(name==='getDashboardCounts')return {counts:f.counts};
    if(name==='listOrganizerCampaigns'){const {limit,offset}=args[0];return {orders:f.own.slice(offset,offset+limit),total:f.own.length};}
    if(name==='getMyParticipation')return {data:[{id:1,pooled_order_id:42,order_title:'Fixture participation',committed_qty:3,status:'pledged'}]};
    if(name==='listShipments'){if(f.shipError)throw Error('synthetic unavailable');return {shipments:[]};}
    if(name==='listDeliveries')return {data:[]};
    if(name==='getCampaignApprovalHistory')return {data:[{reason:'Fixture revision note',reviewer_name:'Fixture reviewer'}]};
    if(name==='getAllocation'){if(String(args[0])==='1'){await new Promise(r=>setTimeout(r,300));return {data:{id:1,reference:'ALC-ONE',recipient_name:'First fixture recipient',allocated_qty:0,status:'pending'}};}if(String(args[0])==='2')throw Object.assign(Error('denied'),{response:{status:404}});}
    throw Error('Unmocked API '+name);
   };
  },{draft,open,lane,rows,own,counts});
 }
 // React createRoot.render schedules work; when reopening the same draft,
 // a visible title can still belong to the old keyed router. Await the new
 // RouteHarness's layout commit before waiting for the newly loaded form.
 async function show(url,user={id:'owner',role:'user',logistics_role:'individual_buyer',country_code:'US'}){
  const next=++serial;
  await page.evaluate(({url,user,serial})=>{window.user=user;window.calls=[];window.writes=[];window.render(url,serial);},{url,user,serial:next});
  await page.waitForFunction(expected=>window.committedRouteSerial===expected,next);
 }
 async function layout(name){await verifyLayout(page,'logistics-'+name+'-desktop');await page.setViewportSize({width:390,height:1000});await page.evaluate(async()=>{document.documentElement.className='dark';document.documentElement.dir='rtl';document.documentElement.lang='ar';await window.i18n.changeLanguage('ar');});if(name==='allocation')await page.getByRole('heading',{name:'ALC-ONE',exact:true}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,name);await page.screenshot({path:`/tmp/logistics-campaign-${name}-390-rtl.png`,fullPage:true});await page.setViewportSize({width:320,height:844});await page.evaluate(()=>{document.documentElement.style.fontSize='20px';document.body.style.fontSize='20px';});await verifyLayout(page,'logistics-'+name+'-320-ar');await page.evaluate(()=>{document.documentElement.style.fontSize='';document.body.style.fontSize='';});await page.evaluate(async()=>{document.documentElement.className='';document.documentElement.dir='ltr';document.documentElement.lang='en';await window.i18n.changeLanguage('en');});await page.setViewportSize({width:1360,height:1000});}
 try{
  await init();
  await show('/logistics/campaigns?q=Unique%20late%20product');
  await page.getByText('Fixture campaign 140',{exact:true}).waitFor();
  await page.getByText(/Searching the first 200 of 220 campaigns/).waitFor();
  assert.ok(await page.evaluate(()=>window.calls.some(c=>c.name==='listCampaigns'&&c.args[0].offset===100&&c.args[0].limit===100)));
  await layout('browser');
  await show('/logistics/campaigns?lane_id=abc');await page.getByText(t('logisticsCampaignRedesign.invalidFilter'),{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.calls.some(c=>c.name==='listCampaigns')),false);
  await page.evaluate(()=>window.fx.lanesError=true);await show('/logistics/campaigns');await page.getByRole('alert').waitFor();assert.equal(await page.getByLabel(t('logistics.hub.laneLabel')).isDisabled(),true);await page.evaluate(()=>window.fx.lanesError=false);
  await show('/logistics/campaigns/41/edit');
  const title=page.getByLabel(/Campaign title/);await title.waitFor();assert.equal(await title.inputValue(),draft.title);
  assert.equal(await page.getByLabel('Deposit percentage',{exact:true}).inputValue(),'0.375');
  await page.getByText(t('logisticsCampaignRedesign.pricingUnknown'),{exact:true}).waitFor();await layout('draft');
  await title.fill('Changed title only');await page.getByRole('link',{name:t('common.cancel'),exact:true}).click();await page.getByRole('dialog').waitFor();await page.getByRole('button',{name:t('logistics.forms.unsavedChanges.stay'),exact:true}).click();assert.equal(await title.inputValue(),'Changed title only');await page.getByRole('button',{name:t('logistics.campaigns.edit.saveChanges'),exact:true}).click();
  await page.waitForFunction(()=>window.writes.some(w=>w.name==='updateCampaign'));
  assert.deepEqual(await page.evaluate(()=>window.writes),[{name:'updateCampaign',args:['41',{title:'Changed title only'}]}]);
  await show('/logistics/campaigns/41/edit');
  await title.waitFor();assert.equal(await title.inputValue(),'Changed title only');
  const unitCost=page.getByLabel('Unit product cost (USD)',{exact:true});
  assert.equal(await unitCost.inputValue(),'');
  const saveDraft=page.getByRole('button',{name:t('logistics.campaigns.edit.saveChanges'),exact:true});
  assert.equal(await saveDraft.isDisabled(),true);
  await unitCost.fill('0');assert.equal(await unitCost.inputValue(),'0');
  await saveDraft.click();
  await page.waitForFunction(()=>window.writes.some(w=>w.name==='updateCampaign'));
  assert.deepEqual(await page.evaluate(()=>window.writes),[{name:'updateCampaign',args:['41',{unit_product_cost_usd:0}]}]);
  await page.evaluate(()=>window.fx.draftError=true);await show('/logistics/campaigns/41/edit');await page.getByRole('alert').waitFor();assert.equal(await title.count(),0);await page.evaluate(()=>window.fx.draftError=false);await page.getByRole('button',{name:t('common.retry'),exact:true}).click();await title.waitFor();
  await show('/logistics/campaigns/new');await title.waitFor();await layout('new');await title.fill('New draft fixture');await page.getByLabel(/Trade lane/).selectOption('7');await page.getByLabel(/Minimum quantity/).fill('25');await page.getByRole('button',{name:t('logistics.campaigns.new.saveDraft'),exact:true}).click();await page.waitForFunction(()=>window.writes.some(w=>w.name==='createCampaign'));assert.equal(await page.evaluate(()=>window.writes[0].args[0].target_moq),25);
  await show('/logistics/campaigns/42',{id:'buyer',role:'user',logistics_role:'individual_buyer',country_code:'US'});
  await page.getByRole('heading',{name:open.title,exact:true}).waitFor();assert.ok((await page.locator('main').innerText()).includes('40%'));assert.ok((await page.locator('main').innerText()).includes('$5.00'));
  await page.getByRole('button',{name:t('logistics.campaigns.joinCampaign'),exact:true}).click();
  const confirm=page.getByRole('button',{name:t('logistics.campaignDetail.join.confirm'),exact:true}),country=page.getByLabel(t('logistics.campaignDetail.join.destCountry'),{exact:true});
  await confirm.waitFor();assert.equal(await confirm.isDisabled(),true);await country.fill('CA');await page.waitForTimeout(350);assert.equal(await confirm.isDisabled(),true);assert.equal(await page.evaluate(()=>window.writes.length),0);
  await country.fill('GB');await page.getByRole('alert').first().waitFor();assert.equal(await confirm.isDisabled(),true);await country.fill('US');await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Confirm Commitment')?.disabled);assert.equal(await confirm.isEnabled(),true);
  await page.getByLabel(t('logistics.campaignDetail.join.committedQty'),{exact:true}).fill('3');await layout('detail');
  await page.waitForFunction(()=>!Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Confirm Commitment')?.disabled);await confirm.click();await page.waitForFunction(()=>window.writes.some(w=>w.name==='joinCampaign'));assert.deepEqual(await page.evaluate(()=>window.writes[0].args),[42,{committed_qty:3,delivery_preference:'warehouse_pickup',destination_country:'US'}].map((v,i)=>i===0?String(v):v));
  await page.evaluate(()=>window.fx.open={...window.fx.open,deposit_pct:0,unit_landed_cost_usd:0});await show('/logistics/campaigns/42');await page.getByRole('heading',{name:open.title,exact:true}).waitFor();await page.getByText('Deposit per unit (0%)',{exact:true}).waitFor();assert.ok((await page.locator('main').innerText()).includes('$0.00'));
  await page.evaluate(()=>window.fx.shipError=true);await show('/logistics/organizer');await page.getByText('Fixture owner 1',{exact:true}).waitFor();await page.getByText('Fixture revision note',{exact:false}).waitFor();assert.equal(await page.getByText('Fixture participation',{exact:true}).count(),1);await page.getByRole('alert').first().waitFor();await layout('organizer');
  await page.getByRole('button',{name:t('common.next'),exact:true}).click();await page.getByText('Fixture owner 13',{exact:true}).waitFor();assert.equal(await page.getByText('Fixture owner 1',{exact:true}).count(),0);
  await show('/logistics/allocations/1');await page.waitForFunction(()=>window.calls.some(c=>c.name==='getAllocation'));await page.evaluate(()=>window.nav('/logistics/allocations/2'));await page.getByRole('alert').waitFor();await page.waitForTimeout(350);assert.equal(await page.getByText('First fixture recipient',{exact:true}).count(),0);
  await page.evaluate(()=>window.nav('/logistics/allocations/1'));await page.getByRole('heading',{name:'ALC-ONE',exact:true}).waitFor();assert.ok((await page.locator('.lx-allocation-record').innerText()).includes('0'));await layout('allocation');
  assert.deepEqual(errors,[]);
 }catch(error){await page.screenshot({path:'/tmp/logistics-campaign-failure.png',fullPage:true});throw error;}finally{await browser.close();server.closeAllConnections?.();await new Promise(r=>server.close(r));}
});
