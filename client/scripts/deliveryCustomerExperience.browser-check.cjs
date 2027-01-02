const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const {verifyLayout}=require('./uxAcceptanceVisual.cjs');
const root=path.resolve(__dirname,'..');
const catalogs=Object.fromEntries(['en','ar'].map(l=>[l,{translation:JSON.parse(fs.readFileSync(path.join(root,`src/locales/${l}.json`)))}]));
const source=fs.readFileSync(path.join(root,'src/api/delivery.js'),'utf8');
const names=[...new Set([...source.matchAll(/export\s+(?:(?:async\s+)?function|const)\s+(\w+)/g)].map(m=>m[1]))];
const readNames=new Set(['estimateDelivery','estimateDeliveryPublic','getDeliveryPublicCaptchaConfig','listDeliveryJobs','quoteDelivery','getDelivery','getJobExceptions','listJobDocuments','listJobDisputes','getDriverProfile','listMyDriverPayouts','getDriverReadiness','listDriverVehicles','listDriverDocuments','getCustomerTrackingState','getDeliverySource','listMarketplaceCourierSources','getDeliveryAssignmentMessages','getDeliveryCreditReadiness','getHaitiDeliveryPlanningStatus','estimateHaitiDelivery']);
const moneyFns=`
export const deliveryLocale=(language='en')=>language==='ht'?'fr-HT':language;
export const deliveryMoney=(cents,language='en',currency='USD')=>cents==null?'—':new Intl.NumberFormat(deliveryLocale(language),{style:'currency',currency:currency||'USD'}).format(Number(cents)/100);
export const deliveryUnit=(value,unit,language='en')=>value==null?'—':new Intl.NumberFormat(deliveryLocale(language),{style:'unit',unit,maximumFractionDigits:1}).format(Number(value));
export const deliveryDate=(value,language='en')=>value?new Intl.DateTimeFormat(deliveryLocale(language),{dateStyle:'medium',timeStyle:'short'}).format(new Date(value)):'—';
export const deliveryError=(err,t,key='delivery.errors.status')=>t(key);
export const deliveryClaimReasons=()=>[];
`;
const moneyNames=new Set(['deliveryLocale','deliveryMoney','deliveryUnit','deliveryDate','deliveryError','deliveryClaimReasons']);
const apiMock=`
const located=(value,city)=>({...value,city,state:'MA',country:'US',lat:42.3,lng:city==='Boston'?-71.05:-71.10});
async function fixture(name,args){
 window.calls.push({name,args});const cfg=window.fx;
 if(name==='quoteDelivery'){
   const input=args[0];if(cfg.quoteError)throw new Error('Synthetic quote failed');
   return {quote:{id:'mock-quote',expiresAt:new Date(Date.now()+cfg.quoteTTL).toISOString(),origin:located(input.origin,'Boston'),destination:located(input.destination,'Cambridge'),pricing:{currency:'USD',quoteTtlMinutes:15,cents:{customerTotal:1700,deliverySubtotal:1500,platformFee:200,passThrough:0}},route:{distanceMiles:4,durationMinutes:15}}};
 }
 if(name==='estimateDelivery'||name==='estimateDeliveryPublic'){
  const input=args[0];return {estimate:{origin:located(input.origin,'Boston'),destination:located(input.destination,'Cambridge'),pricing:{currency:'USD',cents:{customerTotal:1700}},route:{distanceMiles:4,durationMinutes:15}}};
 }
 if(name==='listDeliveryJobs'){
   if(cfg.jobsError)throw new Error('Synthetic feed failure');
   return args[0]?.mine?{jobs:[],total:0}:cfg.jobs;
 }
 if(name==='getDelivery'){
  const entry=cfg.details?.[String(args[0])];if(entry?.delay)await new Promise(r=>setTimeout(r,entry.delay));
  if(entry?.status)throw Object.assign(new Error('Synthetic detail failure'),{response:{status:entry.status}});return entry?.data;
 }
 if(name==='getHaitiDeliveryPlanningStatus')return {success:true,currency:'HTG',bookable:false,planningAvailable:cfg.haitiPlanning===true};
 if(name==='estimateHaitiDelivery')return {success:true,estimate:{currency:'HTG',bookable:false,mode:'planning_only',finalAmountMinor:null,planningFareMinor:16504,expiresAt:new Date(Date.now()+120000).toISOString()}};
 if(name==='getDeliveryAssignmentMessages'){
   if(!cfg.assignmentChat)return {enabled:false,available:false};
   const actual=cfg.assignmentChat;
   if(args[1]?.expectedReservationId&&args[1].expectedReservationId!==actual.reservationId)throw Object.assign(new Error('Assignment changed'),{response:{status:409}});
   return actual;
 }
 if(name==='getDeliveryCreditReadiness')return {success:true,readiness:{mode:'readiness_only',paymentMethod:'credit',available:false,authorizationAllowed:false,charged:false,reasonCode:'delivery_credit_settlement_contract_required',amountCents:1700,currency:'USD'}};
 if(name==='createDelivery'){window.writes.push({name,args});if(cfg.lostSourceBooking){cfg.getDeliverySource={success:true,source:{linked:true,canRequest:false,status:'posted',jobId:'77',courierPayment:'required'}};throw new Error('Synthetic lost booking response');}return {success:true,job:{id:77,reference:'FIXTURE-POSTED'}};}
 if(name==='updateDriverProfile'){window.writes.push({name,args});return {profile:cfg.getDriverProfile?.profile};}
 if(!window.readNames.includes(name)){window.writes.push({name,args});throw new Error('Unrequested mutation '+name);}
 const value=cfg[name];if(value?.error)throw new Error('Synthetic read failed');return value;
}
`+moneyFns+names.filter(n=>!moneyNames.has(n)).map(n=>`export const ${n}=(...args)=>fixture('${n}',args);`).join('\n');
const mocks={
  '../components/PageShell':'export default function Shell({children}){return <main>{children}</main>}',
  '../components/PageMeta':'export default function Meta(){return null}',
  '../components/AddressAutocomplete':'export default function Input({value,onChange,placeholder,ariaLabel,inputClassName,required}){return <input value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} aria-label={ariaLabel} className={inputClassName} required={required}/>}',
  '../AddressAutocomplete':'export default function Input({value,onChange,placeholder,ariaLabel,inputClassName,required}){return <input value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} aria-label={ariaLabel} className={inputClassName} required={required}/>}',
  '../context/AuthContext':'export function useAuth(){return {user:window.fixtureUser}}',
  '../hooks/useProfilePrefill':'export const readLastSubmission=()=>null;export const rememberLastSubmission=()=>{};',
  '../hooks/useLiveRefresh':'export default function useLiveRefresh(){}',
  '../hooks/useSocket':'export function useSocket(){return {socket:null}}',
  '../../hooks/useCapabilities':'export function useCapabilities(){return {loading:false,isAvailable:()=>true}}',
  '../components/delivery/DeliveryTrackingCard':'export default function Tracking(){return <div data-testid="tracking-boundary"/>}',
  '../components/delivery/DriverTrackingControls':'export default function Tracking(){return <div data-testid="driver-tracking-boundary"/>}',
  '../components/delivery/DriverConnectionRecovery':'export default function Recovery(){return null}',
  '../components/delivery/DriverOfflineChecklist':'export default function Offline(){return null}',
  '../../api/quickCompose':'export const getQuickComposeConfig=async()=>({});export const suggestQuickFields=async()=>({});export const transcribeQuickAudio=async()=>({});',
};
test('delivery guest estimate, own request and job detail, scoped driver earnings and service area', {timeout:120000},async()=>{
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
  import React from 'react';import {createRoot} from 'react-dom/client';import{MemoryRouter,Routes,Route,useNavigate}from'react-router-dom';
  import i18n from'i18next';import{initReactI18next}from'react-i18next';
  import CourierSources from './src/components/delivery/MarketplaceCourierSources';import Landing from'./src/pages/DeliveryLandingPage';import Delivery from'./src/pages/DeliveryPage';import Detail from'./src/pages/DeliveryDetailPage';
  i18n.use(initReactI18next).init({lng:'en',resources:window.catalogs,interpolation:{escapeValue:false}});window.i18n=i18n;
  const root=createRoot(document.getElementById('root'));
  function Router({kind}){const nav=useNavigate();window.navigate=nav;return <Routes><Route path="/delivery" element={kind==='landing'?<Landing/>:<Delivery/>}/><Route path="/delivery/jobs/:id" element={<Detail/>}/><Route path="/source-orders" element={<CourierSources businessId={1}/>}/><Route path="/login" element={<p>Fixture login</p>}/></Routes>;}
  window.render=(kind,key,id)=>root.render(<MemoryRouter key={key} initialEntries={[kind==='detail'?'/delivery/jobs/'+id:kind==='source'?'/delivery?sourceType=marketplace_suborder&sourceId=101&leg=dispatch':kind==='restaurant-source'?'/delivery?sourceType=restaurant_order&sourceId=42&leg=dispatch':kind==='procurement-source'?'/delivery?sourceType=procurement_delivery_order&sourceId=28&leg=dispatch':kind==='source-orders'?'/source-orders':'/delivery']}><Router kind={kind}/></MemoryRouter>);
 `},bundle:true,write:false,outdir:'fixture',format:'esm',jsx:'automatic',loader:{'.css':'css'},define:{'import.meta.env':JSON.stringify({VITE_DELIVERY_SOURCE_BINDINGS_ENABLED:'true',VITE_DELIVERY_CREDIT_READINESS_ENABLED:'true'})},plugins:[{name:'delivery-fixture',setup(b){
   b.onResolve({filter:/api\/delivery$/},()=>({path:'delivery-api',namespace:'fixture'}));
   b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);
   b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='delivery-api'?apiMock:mocks[a.path],loader:'jsx',resolveDir:root}));
 }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const server=http.createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(js);}
  res.setHeader('content-type','text/html; charset=utf-8');
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--font-body:Arial,sans-serif;--color-bg:#f8f8f5;--color-surface:white;--color-border-strong:#d8d9d8;--color-text:#16213e;--color-text-muted:#465164;--color-action:#b33e00;--color-on-action:white;--color-action-hover:#9a3412}.dark{--color-bg:#0b1220;--color-surface:#162133;--color-border-strong:#475569;--color-text:#e2e8f0;--color-text-muted:#cbd5e1;--color-action:#fb923c;--color-action-hover:#fdba74;--color-on-action:#1a110b}html{font-family:Arial;background:var(--color-bg);color:var(--color-text)}body{margin:0}*{box-sizing:border-box}button,input,select,textarea{font:inherit}button{cursor:pointer}a{color:inherit}button:disabled{opacity:.5}.flex{display:flex}.flex-wrap{flex-wrap:wrap}.gap-3{gap:.65rem}.min-w-0{min-width:0}.flex-1{flex:1}.shrink-0{flex-shrink:0}.px-3{padding-inline:12px}.rounded-xl{border-radius:12px}${css}</style><div id="root"></div><script>window.catalogs=${JSON.stringify(catalogs)};window.fx={};window.calls=[];window.writes=[];window.readNames=${JSON.stringify([...readNames])};window.fixtureUser={id:'viewer',first_name:'Fixture',last_name:'Person',phone:'5550100111'};Object.defineProperty(navigator,'geolocation',{value:{getCurrentPosition:(_ok,fail)=>fail({code:1})}});</script><script type="module" src="/fixture.js"></script>`);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({...(process.env.DELIVERY_BROWSER_EXECUTABLE?{executablePath:process.env.DELIVERY_BROWSER_EXECUTABLE}:{channel:'chrome'}),headless:true});const page=await browser.newPage({viewport:{width:1280,height:900}});
 page.setDefaultTimeout(8000);await page.route('**/*',r=>r.request().url().startsWith(`http://127.0.0.1:${server.address().port}/`)?r.continue():r.abort());
 const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.log('Fixture browser error:',e.message);});let rev=0;
 const t=(key)=>key.split('.').reduce((o,k)=>o?.[k],catalogs.en.translation);
 async function show(kind,fx,id){await page.evaluate(({kind,fx,key,id})=>{window.calls=[];window.writes=[];window.fx=fx;window.render(kind,key,id);},{kind,fx,key:++rev,id});}
 async function layout(kind){
   if(kind==='landing')await verifyLayout(page,'delivery-landing-desktop');
   await page.setViewportSize({width:390,height:1000});await page.evaluate(async()=>{document.documentElement.className='dark';document.documentElement.dir='rtl';await window.i18n.changeLanguage('ar');});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,kind);
   await page.screenshot({path:`/tmp/delivery-customer-${kind}-390-rtl.png`,fullPage:true});
   if(kind==='landing'){await page.setViewportSize({width:320,height:844});await page.evaluate(()=>{document.documentElement.style.fontSize='20px';document.body.style.fontSize='20px';});await verifyLayout(page,'delivery-landing-320-ar');await page.evaluate(()=>{document.documentElement.style.fontSize='';document.body.style.fontSize='';});}
   await page.evaluate(async()=>{document.documentElement.className='';document.documentElement.dir='ltr';await window.i18n.changeLanguage('en');});await page.setViewportSize({width:1280,height:900});
 }
 const job={id:21,reference:'FIXTURE-OWN',customer_user_id:'viewer',origin_city:'Boston',origin_state:'MA',origin_address:'Fixture pickup',origin_lat:42.3,origin_lng:-71.05,destination_city:'Cambridge',destination_state:'MA',destination_address:'Fixture dropoff',destination_lat:42.4,destination_lng:-71.1,status:'assigned',currency:'USD',customer_total_cents:1700,distance_miles:4,weight_lbs:5,pieces:1,package_type:'small',service_level:'standard',proof_preference:'recipient_confirmation'};
 const fx={getDeliveryPublicCaptchaConfig:{enabled:false},jobs:{jobs:[job,{...job,id:99,reference:'FIXTURE-OTHER',customer_user_id:'other'}],total:2,canDrive:true,internalDriver:false},quoteTTL:1100,getDriverProfile:{profile:{approved:true,available:true,service_area:{states:['MA']},vehicle_type:'car'},activeVehicle:null},getDriverReadiness:{error:true},listDriverVehicles:{vehicles:[],activeVehicleId:null},listDriverDocuments:{documents:[]},listMyDriverPayouts:{payouts:[{payout_cents:1234,status:'paid'}],total:124,totals:{paidCents:42000,pendingCents:6000}},getJobExceptions:{events:[],openCount:0},listJobDocuments:{documents:[]},listJobDisputes:{disputes:[]},getCustomerTrackingState:{},details:{'21':{delay:150,data:{job,activity:[],proofs:[],extras:[],issues:[],payments:[],stops:[]}},'99':{data:{job:{...job,id:99,reference:'FIXTURE-OFFER',customer_user_id:'other',status:'posted',marketplace_available:true},activity:[],proofs:[],extras:[],issues:[],payments:[],stops:[]}}}};
 try{
   await page.goto(`http://127.0.0.1:${server.address().port}`);await page.waitForFunction(()=>window.render);
   await show('landing',fx);
   await page.getByRole('heading',{name:t('delivery.title'),exact:true}).waitFor();
   await layout('landing');
   await page.getByLabel(t('delivery.customer.pickup'),{exact:true}).fill('Fixture pickup Boston');
   await page.getByLabel(t('delivery.customer.dropoff'),{exact:true}).fill('Fixture dropoff Cambridge');
   await page.getByRole('button',{name:t('delivery.estimate.get'),exact:true}).click();
   await page.getByRole('button',{name:t('delivery.estimate.signInToBook'),exact:true}).click();await page.getByText('Fixture login').waitFor();
   assert.equal(await page.evaluate(()=>window.writes.length),0);
   await show('delivery',fx);
   const form=page.locator('.delivery-panel--form');
   await form.waitFor();assert.equal(await form.getByLabel(t('delivery.customer.timingAsap'),{exact:true}).isChecked(),true);
   assert.equal(await form.getByLabel(t('delivery.customer.pickup'),{exact:true}).inputValue(),'Fixture pickup Boston');
   await page.getByText('FIXTURE-OWN',{exact:true}).waitFor();assert.equal(await page.getByText('FIXTURE-OTHER',{exact:true}).count(),0);
   assert.equal(await page.locator('.delivery-my .delivery-route-preview').count(),1);
   // Separate Haiti read-only flow: no USD quote, no book/post mutation.
   const haiti=page.locator('details').filter({has:page.getByText('Haiti courier planning',{exact:true})});
   await haiti.locator('summary').click();await haiti.getByText('Planning is not available right now.',{exact:true}).waitFor();
   await haiti.locator('summary').click();
   await page.evaluate(()=>{window.fx.haitiPlanning=true;});
   await haiti.locator('summary').click();
   await haiti.getByLabel('Pickup street address in Haiti').fill('Fixture Haiti A');
   await haiti.getByLabel('Drop-off street address in Haiti').fill('Fixture Haiti B');
   await haiti.getByLabel('Weight (grams)').fill('1501');
   await haiti.getByRole('button',{name:'Calculate estimate'}).click();
   await haiti.getByText(/165.04/).waitFor();
   assert.equal(await haiti.locator('button').count(),1);
   assert.equal(await page.evaluate(()=>window.writes.length),0);
   assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.name==='estimateHaitiDelivery').args[0]),{originAddress:'Fixture Haiti A',destinationAddress:'Fixture Haiti B',weightGrams:1501});
   await haiti.getByLabel('Weight (grams)').fill('1502');assert.equal(await haiti.getByText(/165.04/).count(),0);
   await haiti.locator('summary').click();

   await form.getByLabel(t('delivery.operations.declaredValue'),{exact:true}).fill('25.00');
   await form.getByLabel(t('delivery.operations.dropoffContact'),{exact:true}).fill('Fixture recipient');
   await form.getByLabel(t('delivery.operations.dropoffPhone'),{exact:true}).fill('5550100222');
   await page.getByRole('button',{name:t('delivery.tabs.driving'),exact:true}).click();
   await page.getByText(t('delivery.driver.earningsTitle'),{exact:true}).waitFor();
   const earnings=page.locator('.delivery-earnings');assert.ok((await earnings.innerText()).includes('$420.00'));assert.ok((await earnings.innerText()).includes('$60.00'));assert.ok((await earnings.innerText()).includes('—'));
   await page.locator('#driver-service-area').getByRole('button',{name:t('delivery.driver.serviceAreaSave'),exact:true}).click();
   await page.waitForFunction(()=>window.writes.some(w=>w.name==='updateDriverProfile'));
   let service=await page.evaluate(()=>window.writes.find(w=>w.name==='updateDriverProfile').args[0].serviceArea);assert.deepEqual(service,{states:['MA']});
   await page.locator('#driver-service-area').getByLabel(t('delivery.driver.serviceAreaCenterLat'),{exact:true}).fill('42.3');
   await page.locator('#driver-service-area').getByLabel(t('delivery.driver.serviceAreaCenterLng'),{exact:true}).fill('-71.1');
   await page.locator('#driver-service-area').getByRole('button',{name:t('delivery.driver.serviceAreaSave'),exact:true}).click();await page.waitForFunction(()=>window.writes.filter(w=>w.name==='updateDriverProfile').length===2);
   service=await page.evaluate(()=>window.writes.filter(w=>w.name==='updateDriverProfile')[1].args[0].serviceArea);assert.deepEqual(service,{states:['MA'],center:{lat:42.3,lng:-71.1}});
   await layout('driver');
   await page.getByRole('button',{name:t('delivery.customer.title'),exact:true}).click();assert.equal(await form.getByLabel(t('delivery.operations.dropoffContact'),{exact:true}).inputValue(),'Fixture recipient');
   await form.getByRole('button',{name:t('delivery.customer.getQuote'),exact:true}).click();
   const post=page.getByRole('button',{name:t('delivery.customer.post'),exact:true});await post.waitFor();
   await page.waitForFunction(()=>document.querySelector('.delivery-panel--quote button')?.disabled===true);
   assert.equal(await post.isDisabled(),true);await page.getByText(t('delivery.customer.quoteExpired'),{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>window.writes.some(w=>w.name==='createDelivery')),false);
   await page.evaluate(()=>{window.fx.quoteTTL=120000;});
   await form.getByRole('button',{name:t('delivery.customer.getQuote'),exact:true}).click();await post.waitFor();assert.equal(await post.isEnabled(),true);
   await layout('quote');
   // Locale change can refresh own reads, but not change the priced stops/windows.
   await post.click();await page.waitForFunction(()=>window.writes.some(w=>w.name==='createDelivery'));
   const result=await page.evaluate(()=>({quote:window.calls.filter(c=>c.name==='quoteDelivery').at(-1).args[0],post:window.writes.find(w=>w.name==='createDelivery').args[0]}));
   assert.equal(result.post.quoteId,'mock-quote');assert.deepEqual(result.post.pickupWindow,result.quote.pickupWindow);assert.deepEqual(result.post.deliveryWindow,result.quote.deliveryWindow);assert.equal(result.post.declaredValueCents,2500);assert.ok(result.post.clientRequestId);
   await show('delivery',{...fx,jobsError:true});await page.locator('.delivery-my').getByRole('alert').waitFor();assert.equal(await page.getByText(t('delivery.myDeliveries.emptyActive'),{exact:true}).count(),0);
   await show('detail',fx,21);
   await page.getByRole('heading',{name:'FIXTURE-OWN',exact:true}).waitFor();await page.getByText('Fixture pickup',{exact:false}).first().waitFor();
   await page.getByRole('heading',{name:t('delivery.detail.documentsTitle'),exact:true}).waitFor();
   const creditPanel=page.locator('[aria-label="'+t('paymentRail.rails.credit.title')+'"]');
   await creditPanel.waitFor();
   assert.equal(await page.evaluate(()=>window.calls.some(c=>c.name==='getDeliveryCreditReadiness')),false,'readiness is explicit');
   await creditPanel.getByRole('button',{name:t('helperProfile.messenger.availabilityToggle'),exact:true}).click();
   await creditPanel.getByRole('status').waitFor();
   assert.match(await creditPanel.innerText(),/no[t]? reserve or deduct any funds|will not reserve or deduct any funds/);
   assert.ok((await creditPanel.innerText()).includes('$17.00'));
   assert.ok((await creditPanel.innerText()).includes(t('checkout.creditTenderUnavailable')));
   assert.equal(await page.evaluate(()=>window.writes.length),0,'readiness never initiates card or Credit payment');
   await layout('detail');
   await page.evaluate(()=>{window.fx.details['21']={status:410};});
   await page.getByRole('button',{name:t('delivery.helper.refresh'),exact:true}).first().click();
   await page.getByText(t('delivery.ui.accessExpired'),{exact:true}).waitFor();assert.equal(await page.getByRole('heading',{name:'FIXTURE-OWN',exact:true}).count(),0);assert.equal(await page.getByText('Fixture pickup',{exact:false}).count(),0);assert.equal(await page.getByRole('heading',{name:t('delivery.detail.documentsTitle'),exact:true}).count(),0);
   await show('detail',fx,99);await page.getByRole('heading',{name:'FIXTURE-OFFER',exact:true}).waitFor();
   assert.equal(await page.getByRole('heading',{name:t('delivery.detail.documentsTitle'),exact:true}).count(),0);
   assert.equal(await page.locator('[aria-label="'+t('paymentRail.rails.credit.title')+'"]').count(),0,'no other payer readiness');
   assert.equal(await page.evaluate(()=>window.calls.some(c=>['listJobDocuments','getJobExceptions','listJobDisputes','getDeliveryCreditReadiness'].includes(c.name))),false);
   // Inbox deep link pins the exact reservation; a replacement never silently
   // reopens a different assignment's messages or composer.
   const currentAssignment={enabled:true,available:true,reservationId:'42',messages:[{id:'m1',clientMessageId:'m1',mine:false,content:'Current synthetic assignment',createdAt:new Date().toISOString()}],nextBeforeId:null};
   await show('detail',{...fx,assignmentChat:currentAssignment},'21?chatAssignment=42');
   const assignment=page.locator('#delivery-assignment-chat');
   await assignment.getByText('Current synthetic assignment',{exact:true}).waitFor();
   assert.equal(await page.evaluate(()=>window.calls.find(c=>c.name==='getDeliveryAssignmentMessages').args[1].expectedReservationId),'42');
   await show('detail',{...fx,assignmentChat:{...currentAssignment,reservationId:'43'}},'21?chatAssignment=42');
   await assignment.getByRole('alert').waitFor();
   assert.equal(await assignment.getByText('Current synthetic assignment',{exact:true}).count(),0);
   assert.equal(await assignment.locator('textarea').count(),0);
   assert.equal(await assignment.getByRole('link').getAttribute('href'),'/delivery/jobs/21');
   // Source picker uses exact selected Business Hub scope; GET never creates a courier.
   const sourceMeta={type:'marketplace_suborder',id:'101',leg:'dispatch'};
   const sourceRoute={origin:{address:'Fixture origin',city:'Boston',state:'MA',country:'US',lat:42.3,lng:-71.05},destination:{address:'Fixture recipient address',city:'Cambridge',state:'MA',country:'US',lat:42.3,lng:-71.10}};
   await show('source-orders',{...fx,listMarketplaceCourierSources:{success:true,sources:[{id:'101'}]},getDeliverySource:{success:true,source:{canRequest:true,linked:false,route:sourceRoute}},quoteTTL:120000});
   await page.getByRole('button',{name:t('delivery.source.reviewOrders'),exact:true}).click();
   await page.getByRole('link',{name:t('delivery.source.sellerOrder')+' #101',exact:true}).click();
   await page.getByText(t('delivery.source.separatePayment'),{exact:true}).waitFor();
   const sourceForm=page.locator('.delivery-panel--form');await sourceForm.waitFor();
   assert.ok((await sourceForm.getByLabel(t('delivery.customer.pickup'),{exact:true}).inputValue()).includes('Fixture origin'));
   await sourceForm.getByLabel(t('delivery.operations.declaredValue'),{exact:true}).fill('25.00');
   await sourceForm.getByLabel(t('delivery.operations.pickupContact'),{exact:true}).fill('Fixture Sender');
   await sourceForm.getByLabel(t('delivery.operations.pickupPhone'),{exact:true}).fill('5550100111');
   await sourceForm.getByLabel(t('delivery.operations.dropoffContact'),{exact:true}).fill('Fixture recipient');
   await sourceForm.getByLabel(t('delivery.operations.dropoffPhone'),{exact:true}).fill('5550100222');
   assert.equal(await page.evaluate(()=>window.writes.length),0);
   await sourceForm.getByRole('button',{name:t('delivery.customer.getQuote'),exact:true}).click();
   const sourcePost=page.getByRole('button',{name:t('delivery.customer.post'),exact:true});await sourcePost.waitFor();
   assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.name==='quoteDelivery').args[0].source),sourceMeta);
   await sourcePost.click();await page.waitForFunction(()=>window.writes.some(w=>w.name==='createDelivery'));
   assert.deepEqual(await page.evaluate(()=>window.writes.find(w=>w.name==='createDelivery').args[0].source),sourceMeta);
   const separateCheckout=page.getByRole('link',{name:t('delivery.detail.payments'),exact:true});await separateCheckout.waitFor();
   assert.equal(await separateCheckout.getAttribute('href'),'/delivery/jobs/77');
   assert.equal(await page.evaluate(()=>window.writes.some(w=>w.name==='createDeliveryCheckout')),false);
   for(const [state,label] of [['required','delivery.ui.noPayments'],['pending','delivery.detail.paymentStates.pending'],['confirmed','delivery.detail.paymentStates.paid'],['review','delivery.ui.checkPayment']]){
     await show('source',{...fx,getDeliverySource:{success:true,source:{canRequest:false,linked:true,status:'posted',jobId:'77',courierPayment:state}}});
     await page.getByText(t('delivery.detail.paymentStatus')+': '+t(label),{exact:true}).waitFor();
     assert.equal(await page.evaluate(()=>window.writes.length),0);
     const action=page.getByRole('link',{name:t(state==='confirmed'?'delivery.operations.viewDelivery':'delivery.detail.payments'),exact:true});
     assert.equal(await action.getAttribute('href'),'/delivery/jobs/77');
   }

   // Simulate a committed booking whose HTTP acknowledgement is lost.
   // Server-projected existing identity recovers the same job, no second
   // booking or automatic payment. The request form disappears.
   await show('source',{...fx,lostSourceBooking:true,getDeliverySource:{success:true,source:{canRequest:true,linked:false,route:sourceRoute}},quoteTTL:120000});
   await sourceForm.waitFor();
   await sourceForm.getByLabel(t('delivery.operations.declaredValue'),{exact:true}).fill('25.00');
   await sourceForm.getByLabel(t('delivery.operations.pickupContact'),{exact:true}).fill('Fixture Sender');
   await sourceForm.getByLabel(t('delivery.operations.pickupPhone'),{exact:true}).fill('5550100111');
   await sourceForm.getByLabel(t('delivery.operations.dropoffContact'),{exact:true}).fill('Fixture recipient');
   await sourceForm.getByLabel(t('delivery.operations.dropoffPhone'),{exact:true}).fill('5550100222');
   await sourceForm.getByRole('button',{name:t('delivery.customer.getQuote'),exact:true}).click();
   await sourcePost.click();
   await page.getByText(t('delivery.detail.paymentStatus')+': '+t('delivery.ui.noPayments'),{exact:true}).waitFor();
   assert.equal(await sourceForm.count(),0);
   assert.equal(await separateCheckout.getAttribute('href'),'/delivery/jobs/77');
   assert.deepEqual(await page.evaluate(()=>window.writes.map(w=>w.name)),['createDelivery']);
   await show('source',{...fx,getDeliverySource:{success:true,source:{canRequest:false,linked:false}}});
   await page.getByText(t('delivery.source.unavailable'),{exact:true}).waitFor();assert.equal(await sourceForm.count(),0);
   assert.deepEqual(await page.evaluate(()=>window.writes),[]);
   await show('source',{...fx,getDeliverySource:{success:true,source:{canRequest:false,linked:true,status:'delivered',verifiedDelivery:true,jobId:'77'}}});
   const linkedJob=page.getByRole('link',{name:t('delivery.operations.viewDelivery'),exact:true});
   await linkedJob.waitFor();
   assert.equal(await linkedJob.getAttribute('href'),'/delivery/jobs/77');
   assert.equal(await sourceForm.count(),0);
   // Only a server-projected canonical positive bigint job identifier can
   // produce the protected detail-route link, never arbitrary path input.
   await show('source',{...fx,getDeliverySource:{success:true,source:{canRequest:false,linked:true,status:'delivered',verifiedDelivery:true,jobId:'77/../88'}}});
   await page.getByRole('heading',{name:t('delivery.source.linkedSource'),exact:true}).waitFor();
   await page.getByText(t('delivery.helper.status.delivered'),{exact:true}).waitFor();
   assert.equal(await linkedJob.count(),0);
   assert.equal(await sourceForm.count(),0);
   // Restaurant source requirements are pinned and never auto-posted.
   const foodRoute={...sourceRoute,restaurantOrder:{originContact:{name:'Fixture Restaurant',phone:'5550100111'},destinationContact:{name:'Fixture Recipient',phone:'5550100222'}}};
   await show('restaurant-source',{...fx,getDeliverySource:{success:true,source:{canRequest:true,linked:false,route:foodRoute}}});
   await page.locator('.delivery-panel--form').waitFor();
   assert.equal(await page.getByLabel(t('delivery.operations.contents'),{exact:true}).inputValue(),'food');
   assert.equal(await page.getByLabel(t('delivery.operations.proof'),{exact:true}).inputValue(),'pin');
   assert.equal(await page.getByLabel(t('delivery.operations.perishable'),{exact:true}).isChecked(),true);
   assert.equal(await page.getByLabel(t('delivery.operations.pickupPhone'),{exact:true}).inputValue(),'5550100111');
   assert.equal(await page.getByLabel(t('delivery.operations.dropoffPhone'),{exact:true}).inputValue(),'5550100222');
   assert.equal(await page.locator('.delivery-panel--form').getByLabel(t('delivery.customer.pickup'),{exact:true}).getAttribute('readonly'),'');
   assert.deepEqual(await page.evaluate(()=>window.writes),[]);
   // Actual procurement linked route pins contacts and PIN; display never dispatches.
   const procurementRoute={origin:{address:'Fixture warehouse',city:'Boston',state:'MA',country:'US'},destination:{address:'Fixture consignee',city:'Cambridge',state:'MA',country:'US'},procurementContacts:{originContact:{name:'Fixture Warehouse',phone:'5550100111'},destinationContact:{name:'Fixture Buyer',phone:'5550100222'}}};
   await show('procurement-source',{...fx,quoteTTL:120000,getDeliverySource:{success:true,source:{canRequest:true,linked:false,route:procurementRoute}}});
   const procurementForm=page.locator('.delivery-panel--form');await procurementForm.waitFor();
   assert.equal(await procurementForm.getByLabel(t('delivery.operations.proof'),{exact:true}).inputValue(),'pin');
   assert.equal(await procurementForm.getByLabel(t('delivery.operations.proof'),{exact:true}).isDisabled(),true);
   assert.equal(await procurementForm.getByLabel(t('delivery.operations.pickupContact'),{exact:true}).inputValue(),'Fixture Warehouse');
   assert.equal(await procurementForm.getByLabel(t('delivery.operations.dropoffContact'),{exact:true}).inputValue(),'Fixture Buyer');
   assert.deepEqual(await page.evaluate(()=>window.writes),[]);
   await show('procurement-source',{...fx,getDeliverySource:{success:true,source:{canRequest:false,linked:false}}});
   await page.getByText(t('delivery.source.unavailable'),{exact:true}).waitFor();assert.equal(await procurementForm.count(),0);
   // A driver cannot submit final proof with an outstanding additional stop.
   const driverJob={...job,id:72,reference:'FIXTURE-CUSTODY',customer_user_id:'other',status:'in_transit',picked_up_at:'2027-01-01T10:00:00Z',is_assigned_operator:true,proof_preference:'pin'};
   const stops=[{id:1,stop_order:1,stop_type:'pickup',is_core:true,status:'completed'},{id:3,stop_order:2,stop_type:'dropoff',status:'pending',address:'Additional Office'},{id:2,stop_order:3,stop_type:'dropoff',is_core:true,status:'pending'}];
   const driverFixture={...fx,details:{'72':{data:{job:driverJob,stops,activity:[],proofs:[],extras:[],issues:[],payments:[]}}}};
   await show('detail',driverFixture,72);
   await page.getByRole('heading',{name:'FIXTURE-CUSTODY',exact:true}).waitFor();
   await page.getByText(t('delivery.driver.finishStopsBeforeProof'),{exact:true}).waitFor();
   assert.equal(await page.getByRole('button',{name:t('delivery.detail.markDelivered'),exact:true}).count(),0);
   assert.equal(await page.getByRole('button',{name:t('delivery.driver.stopComplete'),exact:true}).count(),1);
   stops[1].status='completed';await show('detail',driverFixture,72);
   await page.getByRole('button',{name:t('delivery.detail.markDelivered'),exact:true}).waitFor();
   assert.equal(await page.getByText(t('delivery.driver.finishStopsBeforeProof'),{exact:true}).count(),0);
   assert.deepEqual(await page.evaluate(()=>window.writes),[]);assert.deepEqual(errors,[]);
 }catch(error){await page.screenshot({path:'/tmp/delivery-customer-failure.png',fullPage:true});throw error;}finally{await browser.close();server.closeAllConnections?.();await new Promise(r=>server.close(r));}
});
