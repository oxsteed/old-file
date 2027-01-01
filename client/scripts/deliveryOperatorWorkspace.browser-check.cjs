// Synthetic operator-only dispatch/tracking workflows. No actual tracking, proof,
// recipient data, delivery writes or API network access.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname,'..');
const entry = `import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route,useNavigate} from 'react-router-dom';
import Dispatch from './src/pages/DeliveryDispatchPage';
import Tracking from './src/pages/DeliveryTrackingOpsPage';
function App(){const [user,setUser]=useState(window.mockUser);window.setFixtureUser=setUser;window.mockUser=user;window.navigate=useNavigate();return <Routes><Route path="/delivery/operations" element={<Dispatch/>}/><Route path="/delivery/operations/tracking/:id" element={<Tracking/>}/></Routes>}
createRoot(document.getElementById('root')).render(<BrowserRouter><App/></BrowserRouter>);`;
const api = `
const call=(name,args)=>{window.requests.push({name,args});};
const failure=()=>{throw Error('fixture load failure')};
const job=id=>({id:String(id),reference:'DEMO-'+id,status:'posted',dispatch_state:'internal_review',origin_city:'Fixture origin',destination_city:'Fixture destination',weight_lbs:4,distance_miles:15,pickup_window_start:'2025-01-06T10:00:00Z',delivery_window_end:'2025-01-06T11:00:00Z'});
const delay=async key=>{if(window.pendingModes[key]==='delay')await new Promise(r=>window.pending[key]=r);if(window.pendingModes[key]==='failure')failure();};
export const listInternalDeliveryQueue=async(page,limit)=>{call('queue',[page,limit]);await delay('queue-'+page);return {jobs:[job(page)],total:51};};
export const listDeliveryDrivers=async()=>{call('drivers',[]);return {drivers:window.drivers};};
export const listDeliveryVehicles=async()=>{call('vehicles',[]);return {vehicles:window.vehicles};};
export const listInternalDriverHandoffs=async id=>{call('handoffs',[id]);await delay('handoff-'+id);return {assignments:[{id:'synthetic-'+id,job_reference:'HANDOFF-'+id,job_status:'posted',status:'ended'}]};};
export const listInternalExceptions=async()=>{call('exceptions',[]);await delay('exceptions');return {byCode:[],jobs:[],delayedActiveCount:0};};
export const listInternalDisputes=async()=>{call('disputes',[]);await delay('disputes');return {disputes:[]};};
export const listInternalDriverDocuments=async()=>{call('documents',[]);await delay('documents');return {documents:[]};};
export const listInternalDriverPayouts=async()=>{call('payouts',[]);await delay('payouts');return {payouts:[]};};
export const listDeviceStrands=async()=>{call('strands',[]);await delay('strands');return {strands:[]};};
export const getExactTracking=async id=>{call('exact',[id]);await delay('exact-'+id);return {tracking:{job:job(id),assignment:{driver_user_id:'synthetic-driver',...(id==='1'?{vehicle_id:'fixture-vehicle'}:{})},...(id==='1'?{lastLocationAt:'2025-01-01T00:00:00Z',points:[{id:'location-one',latitude:10.123,longitude:20.456}]}:{points:[]})}};};
export const getInternalDelivery=async id=>{call('detail',[id]);return {job:job(id),stops:[{id:1,stop_type:'pickup',status:'completed'},{id:2,stop_type:'dropoff',status:'pending'},{id:3,stop_type:'dropoff',status:'skipped'}],rescheduleRequests:[],returns:[],issues:[],activity:[],dispatchAttempts:[],declines:[],payments:[]};};
export const getInternalDeliveryHandoffs=async id=>{call('job-handoffs',[id]);return {assignments:[],handoffScans:[]};};
export const listTrackingReviewQueue=async state=>{call('review',[state]);await delay('review-'+state);return {points:[{id:'point-'+state,delivery_job_id:'1',latitude:30.111,longitude:40.222,validation_notes:'NOTE-'+state}]};};
export const listTelematicsConnections=async()=>{call('connections',[]);return {connections:[{id:'connection-x',provider:'Fixture available vehicle',vehicleId:'fixture-vehicle',status:'active'},{id:'connection-y',provider:'Fixture unrelated vehicle',vehicleId:'other-fixture',status:'active'}]};};
export const listTrackingLinks=async id=>{call('links',[id]);return {links:[]};};
export const createTrackingLink=async(id,payload)=>{call('fixture-create-token',[id,payload]);return {link:{token:'SYNTHETIC-TOKEN-'+id}};};
const forbid=(...args)=>{call('FORBIDDEN_WRITE',args);throw Error('unexpected simulated financial/dispatch write');};
export const assignInternalDelivery=forbid,releaseDeliveryToMarketplace=forbid,transferInternalDelivery=forbid,createDeliveryVehicle=forbid,saveDeliveryDriver=forbid,reviewDeliveryReschedule=forbid,reviewDeliveryReturn=forbid,resolveDeliveryIssue=forbid,refundDeliveryPayment=forbid,uploadDeliveryProof=forbid,resolveInternalDispute=forbid,verifyInternalDriverDocument=forbid,adjustInternalDriverPayout=forbid,reconcileDeviceStrand=forbid,reviewTrackingPoint=forbid,createTelematicsConnection=forbid,pauseTelematicsConnection=forbid,resumeTelematicsConnection=forbid,revokeTelematicsConnection=forbid,reconcileTelematicsConnection=forbid,refreshTrackingEta=forbid,revokeTrackingLink=forbid;
export const deliveryDate=(v)=>v||'—',deliveryUnit=(v,u)=>v==null?'—':v+' '+u,deliveryMoney=(v)=>v==null?'—':(v/100).toFixed(2),deliveryError=(e,t,k='delivery.errors.status')=>t(k);
`;
const translation=`const t=(key,opts={})=>{const value=key.split('.').reduce((x,k)=>x?.[k],window.catalog||{});return typeof value==='string'?value.replace(/{{(\\w+)}}/g,(_,k)=>opts[k]??''):opts.defaultValue||key;};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang,dir:()=>document.documentElement.dir}});`;
const mocks={
 'react-i18next':translation,'../api/delivery':api,
 '../components/PageMeta':'export default function Page(){return null;}',
 '../components/PageShell':'export default function Page({children}){return children;}',
 '../context/AuthContext':'export const useAuth=()=>({user:window.mockUser});',
 '../hooks/useLiveRefresh':'export default function useLiveRefresh(callback){window.refreshQueue=callback;}',
 '../hooks/useSocket':`const subscriptions=new Map();const socket={on:(key,fn)=>subscriptions.set(key,fn),off:(key)=>subscriptions.delete(key)};window.emitTracking=(key,payload)=>subscriptions.get(key)?.(payload);export const useSocket=()=>({socket,connected:true,connectionState:'connected'});`,
};
async function fixture(){
 const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',define:{'import.meta.env.VITE_API_URL':'"/api"'},plugins:[{name:'operator-mocks',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx'}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const index=fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
 const themes=[index.match(/:root\s*\{[^}]*\}/)?.[0],index.match(/html:not\(\.dark\),\s*\[data-theme="light"\]\s*\{[^}]*\}/)?.[0]].join('\n');
 const browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:390,height:844}}),errors=[],unexpected=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
 await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname!=='localhost'){unexpected.push(u.href);return route.abort();}if(u.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:js});
 const lang=u.searchParams.get('lang')||'en',theme=u.searchParams.get('theme')||'light';
 const catalog=u.searchParams.has('visual')?{delivery:JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json'),'utf8')).delivery}:{};
 const user=u.searchParams.has('denied')?{id:'fixture-other',role:'customer'}:{id:'fixture-operator',role:'employee',internal_access_route:'operations',logistics_role:'logistics_coordinator'};
 const modes=u.searchParams.has('fail')?{exceptions:'failure',disputes:'failure',documents:'failure',payouts:'failure',strands:'failure'}:{};
 return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" class="${theme==='dark'?'dark':''}" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${themes}*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};window.mockUser=${JSON.stringify(user)};window.requests=[];window.pending={};window.pendingModes=${JSON.stringify(modes)};window.drivers=[{user_id:'driver-a',first_name:'Fixture A',active:true,approved:true,readiness:{state:'ready'},activeJobs:0,max_pieces:10,max_payload_lbs:300},{user_id:'driver-b',first_name:'Fixture B',active:true,approved:true,readiness:{state:'ready'},activeJobs:0,max_pieces:15,max_payload_lbs:400}];window.vehicles=[{id:'fixture-vehicle',label:'Fixture van',max_payload_lbs:500,active:true}];</script><script type="module" src="/app.js"></script></body></html>`});});
 return {browser,page,errors,unexpected};
}

test('operator tracking resets exact route, token and provider filters; denied role never loads or subscribes', {timeout:120000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();try{
  await page.goto('http://localhost/delivery/operations/tracking/1?denied');await page.getByRole('heading',{name:'delivery.ui.permission'}).waitFor();assert.deepEqual(await page.evaluate(()=>window.requests),[]);
  await page.goto('http://localhost/delivery/operations/tracking/1');await page.getByText('10.123',{exact:false}).waitFor();
  await page.getByRole('button',{name:'delivery.tracking.ops.tabs.provider'}).click();await page.getByText('Fixture available vehicle',{exact:true}).waitFor();assert.equal(await page.getByText('Fixture unrelated vehicle',{exact:true}).count(),0);
  await page.getByRole('button',{name:'delivery.tracking.ops.tabs.links'}).click();await page.getByRole('button',{name:'delivery.tracking.ops.links.create'}).click();await page.getByText('SYNTHETIC-TOKEN-1',{exact:true}).waitFor();
  await page.evaluate(()=>{window.pendingModes['exact-2']='delay';window.navigate('/delivery/operations/tracking/2');});
  await page.waitForFunction(()=>Boolean(window.pending['exact-2']));assert.equal(await page.getByText('SYNTHETIC-TOKEN-1',{exact:true}).count(),0);assert.equal(await page.getByText('10.123',{exact:false}).count(),0);
  await page.evaluate(()=>window.pending['exact-2']());
  await page.getByText('delivery.tracking.ops.health.idle',{exact:true}).waitFor();
  // An earlier route request that resolves after navigating must not populate
  // the current job or leave its bearer link available.
  await page.evaluate(()=>{delete window.pending['exact-1'];window.pendingModes['exact-1']='delay';window.navigate('/delivery/operations/tracking/1');});
  await page.waitForFunction(()=>Boolean(window.pending['exact-1']));
  await page.evaluate(()=>{window.pendingModes['exact-2']='success';window.navigate('/delivery/operations/tracking/2');});
  await page.getByText('delivery.tracking.ops.health.idle',{exact:true}).waitFor();
  await page.evaluate(()=>window.pending['exact-1']());
  await page.waitForTimeout(50);
  assert.equal(await page.getByText('10.123',{exact:false}).count(),0);
  assert.equal(await page.getByText('SYNTHETIC-TOKEN-1',{exact:true}).count(),0);

  await page.getByRole('button',{name:'delivery.tracking.ops.tabs.provider'}).click();assert.equal(await page.getByText('Fixture available vehicle',{exact:true}).count(),0);assert.equal(await page.getByText('Fixture unrelated vehicle',{exact:true}).count(),0);
  await page.getByRole('checkbox',{name:'delivery.tracking.ops.provider.showAll'}).check();await page.getByText('Fixture unrelated vehicle',{exact:true}).waitFor();
  await page.evaluate(()=>window.setFixtureUser({id:'fixture-other',role:'customer'}));await page.getByRole('heading',{name:'delivery.ui.permission'}).waitFor();
  assert.equal(await page.getByText('Fixture unrelated vehicle',{exact:true}).count(),0);
  const before=await page.evaluate(()=>window.requests.length);await page.evaluate(()=>window.emitTracking('tracking:ops:location_updated',{deliveryJobId:'2'}));await page.waitForTimeout(1600);assert.equal(await page.evaluate(()=>window.requests.length),before);
  assert.equal(await page.evaluate(()=>window.requests.filter(r=>r.name==='FORBIDDEN_WRITE').length),0);assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});

test('dispatch queues distinguish failed vs empty, preserve scoped handoff and paging, disable disappeared driver selection', {timeout:120000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();try{
  await page.goto('http://localhost/delivery/operations?fail');await page.getByRole('heading',{name:'DEMO-1'}).waitFor();
  for(const [id,empty] of [['exceptions','exceptionsEmpty'],['disputes','disputesEmpty'],['documents','docVerifyEmpty'],['payouts','payoutAdjustEmpty'],['devices','deviceStrandsEmpty']]){const panel=page.locator('#dispatch-'+id);await panel.getByRole('alert').waitFor();assert.equal(await panel.getByText('delivery.dispatch.'+empty,{exact:true}).count(),0);}
  await page.evaluate(()=>window.pendingModes.exceptions='success');await page.locator('#dispatch-exceptions').getByRole('button',{name:'delivery.helper.refresh'}).click();await page.getByText('delivery.dispatch.exceptionsEmpty',{exact:true}).waitFor();
  const card=page.locator('.delivery-dispatch-grid article').first(),assign=card.getByRole('button',{name:'delivery.dispatch.assign'});
  await card.getByLabel('delivery.dispatch.driver').selectOption('driver-a');await card.getByLabel('delivery.dispatch.vehicle').selectOption('fixture-vehicle');assert.equal(await assign.isEnabled(),true);
  await page.evaluate(()=>{window.drivers=window.drivers.filter(d=>d.user_id!=='driver-a');window.refreshQueue();});await page.waitForFunction(()=>document.querySelector('.delivery-dispatch-grid select')?.value==='');assert.equal(await assign.isDisabled(),true);
  await page.evaluate(()=>{window.drivers.push({user_id:'driver-a',first_name:'Fixture A',approved:true,active:true});window.refreshQueue();});await page.locator('#dispatch-capacity article').filter({hasText:'Fixture A'}).waitFor();
  await page.evaluate(()=>window.pendingModes['handoff-driver-a']='delay');
  const capacity=page.locator('#dispatch-capacity');const driverA=capacity.locator('article').filter({hasText:'Fixture A'}),driverB=capacity.locator('article').filter({hasText:'Fixture B'});
  await driverA.getByRole('button',{name:'delivery.dispatch.handoffsView'}).click();await page.waitForFunction(()=>Boolean(window.pending['handoff-driver-a']));
  await driverB.getByRole('button',{name:'delivery.dispatch.handoffsView'}).click();await page.getByText('HANDOFF-driver-b',{exact:false}).waitFor();await page.evaluate(()=>window.pending['handoff-driver-a']());await page.waitForTimeout(50);assert.equal(await page.getByText('HANDOFF-driver-a',{exact:false}).count(),0);
  const review=card.getByRole('button',{name:'delivery.ui.review'});
  await review.focus();await page.keyboard.press('Enter');
  const reviewPanel=page.locator('#dispatch-review');await reviewPanel.waitFor();
  assert.equal(await reviewPanel.evaluate(node=>document.activeElement===node),true);
  await reviewPanel.getByRole('heading',{name:'delivery.driver.stopsTitle'}).waitFor();
  assert.equal(await reviewPanel.getByText('delivery.driver.stopTypes.pickup · delivery.driver.stopCompleted',{exact:true}).count(),1);
  assert.equal(await reviewPanel.getByText('delivery.driver.stopTypes.dropoff · delivery.offline.states.pending',{exact:true}).count(),1);
  assert.equal(await reviewPanel.getByText('delivery.driver.stopTypes.dropoff · delivery.driver.stopSkipped',{exact:true}).count(),1);
  await reviewPanel.getByRole('button',{name:'delivery.tracking.ops.common.close'}).click();
  await reviewPanel.waitFor({state:'detached'});
  await page.waitForFunction(()=>document.activeElement?.getAttribute('data-track')==='ui.49bdb74b31.19');
  await page.evaluate(()=>window.pendingModes['queue-2']='delay');await page.getByRole('button',{name:'delivery.dispatch.queueNext'}).click();await page.waitForFunction(()=>Boolean(window.pending['queue-2']));assert.equal(await page.getByRole('heading',{name:'DEMO-1'}).count(),0);await page.evaluate(()=>window.pending['queue-2']());await page.getByRole('heading',{name:'DEMO-2'}).waitFor();
  assert.equal(await page.evaluate(()=>window.requests.filter(r=>r.name==='FORBIDDEN_WRITE').length),0);assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});

test('operator layouts wrap in five languages and themes with actual synthetic data', {timeout:120000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();try{
  for(const lang of ['en','es','fr','ht','ar'])for(const theme of ['light','dark']){
   for(const [route,width] of [['/delivery/operations',390],['/delivery/operations/tracking/1',320]]){
    await page.setViewportSize({width,height:900});await page.goto(`http://localhost${route}?lang=${lang}&theme=${theme}&visual`);
    await page.waitForFunction(()=>document.querySelector('.delivery-operator-workspace')?.textContent.includes('DEMO-1'));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
    if(lang==='ar'&&theme==='dark')await page.screenshot({path:`/tmp/oxsteed-delivery-operator-${width}-ar-dark.png`});
   }
  }
  await page.setViewportSize({width:1280,height:900});await page.goto('http://localhost/delivery/operations?lang=en&visual');await page.getByRole('heading',{name:'DEMO-1'}).waitFor();await page.screenshot({path:'/tmp/oxsteed-delivery-operator-dispatch-desktop.png'});
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});
