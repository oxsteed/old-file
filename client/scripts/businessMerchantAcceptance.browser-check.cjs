const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const postcss=require('postcss');
const tailwind=require('@tailwindcss/postcss');

test('merchant and Business Hub canonical workspace acceptance: tenant scope, permissions, honest states and responsive identity',{timeout:180000},async()=>{
 const root=path.resolve(__dirname,'..');
 const outdir='/tmp/ox-merchant-acceptance-fixture';
 const bundle=await build({
 stdin:{resolveDir:root,loader:'jsx',contents:`
 import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{BrowserRouter,Routes,Route,useNavigate}from'react-router-dom';import i18n from'i18next';import{I18nextProvider}from'react-i18next';import{AuthContext}from'./src/context/AuthContext';
 import Merchant from './src/pages/food/FoodMerchantPage';import Hub from './src/pages/BusinessHubPage';import Portfolio from './src/pages/BusinessOwnerDashboard';import Inventory from './src/pages/food/RestaurantInventoryPage';
 const lang=new URLSearchParams(location.search).get('lang')||'en';document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.dataset.theme=lang==='ar'?'dark':'light';document.documentElement.classList.toggle('dark',lang==='ar');document.documentElement.classList.toggle('light',lang!=='ar');sessionStorage.setItem('ox.food.onboarding.dismissed','1');
 const user={id:'fixture-owner',role:'customer',email:'fixture@example.test',country:'US',preferred_currency:'USD'};
 function NavigateProbe(){const navigate=useNavigate();window.fixtureNavigate=navigate;return null}
 function Fixture(){const[current,setCurrent]=useState(user);window.fixtureUser=setCurrent;return <AuthContext.Provider value={{user:current,loading:false}}><BrowserRouter><NavigateProbe/><Routes><Route path="/food/merchant" element={<Merchant/>}/><Route path="/restaurants/merchant" element={<Merchant/>}/><Route path="/business-hub" element={<Hub/>}/><Route path="/business/:businessId/workspace" element={<Hub/>}/><Route path="/business/:businessId/workspace/:tab" element={<Hub/>}/><Route path="/portfolio" element={<Portfolio/>}/><Route path="/restaurants/inventory/:restaurantId" element={<Inventory/>}/></Routes></BrowserRouter></AuthContext.Provider>}
 fetch('/lang/'+lang+'.json').then(r=>r.json()).then(resources=>i18n.init({lng:lang,resources:{[lang]:resources},interpolation:{escapeValue:false}})).then(()=>createRoot(document.getElementById('root')).render(<I18nextProvider i18n={i18n}><Fixture/></I18nextProvider>));
 `},
 bundle:true,write:false,jsx:'automatic',format:'esm',splitting:true,outdir,entryNames:'main',loader:{'.css':'css','.js':'jsx','.svg':'dataurl','.png':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff2':'dataurl','.gif':'dataurl'},define:{'import.meta.env':'{}'},
 plugins:[{name:'fixture-only-shell-and-context',setup(p){
  const mocks={'locale-bootstrap':`import i18n from'i18next';export default i18n;export const LANGUAGES=[];export const detectInitialLanguage=()=>document.documentElement.lang||'en';export const ensureLanguageLoaded=async()=>{};`,
  PageShell:`export default function PageShell({children,hideNav,hideFooter}){return <div data-hide-nav={String(!!hideNav)} data-hide-footer={String(!!hideFooter)}>{children}</div>}`,
  PageMeta:`export default function PageMeta(){return null}`,
  useAccessProjection:`import {useEffect,useState} from 'react';export const ACCESS_CHANGED_EVENT='oxsteed:access-changed';export function notifyAccessChanged(){};export const ACCESS_PROJECTION_STATES={ready:'ready'};let recovered=false;export default function(){const [didRecover,setDidRecover]=useState(recovered);useEffect(()=>{const retry=()=>{recovered=true;setDidRecover(true)};window.addEventListener(ACCESS_CHANGED_EVENT,retry);return()=>window.removeEventListener(ACCESS_CHANGED_EVENT,retry)},[]);const requested=new URLSearchParams(location.search).get('projection');if(requested==='loading')return {status:'loading'};if(requested==='temporary_failure'&&!didRecover)return {status:'temporary_failure'};return {status:'ready',flags:{accessProjection:true,accessRequests:true},access:{personal:['customer'],organizations:[{id:'101',role:'owner'}]}}}`,
  useCapabilities:`export function useCapabilities(){return {isAvailable:()=>false,capabilities:{}}};export function refreshCapabilities(){return Promise.resolve({})}`,
  LanguageContext:`export const useLanguage=()=>({language:document.documentElement.lang,setLanguage:()=>{},preferredLanguage:document.documentElement.lang,setPreferredLanguage:()=>{},availableLanguages:[{code:'en',name:'English',nativeName:'English'},{code:'ar',name:'Arabic',nativeName:'العربية'}]});`,
  ThemeContext:`export const useTheme=()=>({isDark:document.documentElement.dataset.theme==='dark',toggleTheme:()=>{}});`,
  restaurantDisplaySocket:`export const subscribeRestaurantDisplay=()=>()=>{};`};
  p.onResolve({filter:/^(\.\.\/)+i18n$/},()=>({path:'locale-bootstrap',namespace:'fixture'}));
  p.onResolve({filter:/\/(PageShell|PageMeta|useAccessProjection|useCapabilities|LanguageContext|ThemeContext|restaurantDisplaySocket)$/},args=>({path:args.path,namespace:'fixture'}));
  p.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:mocks[path.basename(args.path)],loader:'jsx',resolveDir:root}));
 }}]});
 const theme=(await postcss([tailwind({base:root,optimize:false})]).process(fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./pages/Business*.jsx";\n@source "./pages/food/*.jsx";\n@source "./components/businessHub/**/*.jsx";\n@source "./components/TenantIdentity.jsx";'),{from:path.join(root,'src/index.css')})).css;
 const files=new Map(bundle.outputFiles.map(f=>['/'+path.relative(outdir,f.path),f.contents]));
 const server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(files.has(pathname)){res.writeHead(200,{'Content-Type':pathname.endsWith('.css')?'text/css':'text/javascript'});return res.end(files.get(pathname))}
  if(pathname==='/theme.css'){res.writeHead(200,{'Content-Type':'text/css'});return res.end(theme)}
  if(/^\/lang\/(en|ar)\.json$/.test(pathname)){const lang=path.basename(pathname,'.json');res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({translation:JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json'))),common:JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'common.json'))),attention:JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'attention.json')))}))}
  if(pathname==='/logo.svg'){res.writeHead(200,{'Content-Type':'image/svg+xml'});return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" rx="12" fill="#315a35"/><text x="40" y="48" fill="white" font-size="32" text-anchor="middle">F</text></svg>')}
  if(['/food/merchant','/restaurants/merchant','/portfolio','/business-hub'].includes(pathname)||pathname.startsWith('/business/')||pathname.startsWith('/restaurants/inventory/')){res.writeHead(200,{'Content-Type':'text/html'});return res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/main.css"><div id="root"></div><script type="module" src="/main.js"></script>')}
  res.writeHead(404);res.end();
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
 const origin='http://127.0.0.1:'+server.address().port;
 const brand=(id,name,role='owner')=>({id,business_id:id+100,display_name:name,status:'active',currency_code:id===1?'KWD':'JPY',effective_role:role,permissions:role==='owner'?['*']:['orders.view'],is_accepting_orders_now:true,timezone:'America/New_York',logo_url:origin+'/logo.svg'});
 const restaurants=[brand(1,'Fixture Tenant Alpha'),brand(2,'Fixture Tenant Beta','employee')];
 const business=(id,name,kind,role='owner')=>({id,business_id:id,user_id:role==='owner'?'fixture-owner':'other-owner',business_name:name,business_kind:kind,setup_status:'active',status:'active',is_owner:role==='owner',role,permissions:role==='owner'?['*']:['business.view','business.edit_profile'],is_listed:true,restaurant_id:kind==='restaurant'?1:null,restaurant_status:'active',restaurant_discovery_status:'visible',restaurant_accepts_online_orders:true,restaurant_is_accepting_orders_now:true,logo_url:origin+'/logo.svg'});
 const owned=[business(101,'Fixture Tenant Alpha','restaurant'),business(301,'Fixture Service Company','service')],managed=[business(202,'Fixture Managed Company','service','manager')];
 const now='2026-12-27T12:00:00Z';const section=data=>({status:'ok',asOf:now,data});
 const home={scope:{stores:[{locationId:1,name:'Fixture Downtown',timezone:'America/New_York',currencyCode:'KWD'}],assigned:false},sections:{identity:section({restaurantId:1,businessId:101,displayName:'Fixture Tenant Alpha',status:'active',currencyCode:'KWD',timezone:'America/New_York',effectiveRole:'owner'}),kpis:section({businessDate:'2026-12-27',currencyCode:'KWD',salesCents:0,orderCount:0,paidOrderCount:0,avgTicketCents:0,excludedByCurrency:[]}),truth:{status:'unavailable'},queue:{status:'unavailable'},kitchen:{status:'unavailable'},staff:{status:'unavailable'},inventory:{status:'unavailable'},money:{status:'forbidden'},stores:{status:'unavailable'},setup:{status:'unavailable'},support:{status:'unavailable'},exceptions:{status:'unavailable'}}};
 let browser,listFail=false,portfolioFail=false,managedFail=false,ownedFail=false,emptyMerchant=false,emptyPortfolio=false,slowMerchant=false,homeFail=false,reportsFail=false,hubSalesFail=false;
 const calls=[],writes=[],errors=[];
 const customerThread={id:'ab123456-1234-4567-8123-123456789012',business_id:101,customer_id:'registered-buyer',
   customer_name:'Fixture Buyer',conversation_type:'customer',status:'active',permissions:{canReply:true,all:true},
   last_message_at:'2026-12-30T10:00:00Z',messages:[],unread_count:0};
 const ticket={status:'received',fulfillment_type:'pickup',order_source:'online',payment_status:'paid',
   created_at:'2026-12-30T10:00:00Z',items:[],currency_code:'KWD',subtotal_cents:500,total_cents:500};
 try{
 browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1280,height:920}});page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url()),p=url.pathname,m=request.method();
  if(url.origin!==origin)return route.abort();
  if(!p.startsWith('/api/'))return route.continue();
  calls.push({p,m});
  if(m==='POST'&&p==='/api/restaurants/1/ops/menu/scheduled'){const body=request.postDataJSON();writes.push({p,body});return route.fulfill({status:201,json:{id:'fixture-scheduled',...body,status:'pending'}})}
  if(m==='POST'&&p==='/api/restaurants/1/hubs/22/offline-sales/2201/resolve'){const body=request.postDataJSON();writes.push({p,body});return route.fulfill({json:{sale:{id:2201,status:body.action==='requeue'?'queued':'voided'}}})}
  if(m==='POST'&&p==='/api/businesses/101/messages/restaurants/1/orders/51'){
    assert.deepEqual(request.postDataJSON(),{});
    return route.fulfill({json:{businessId:101,orderId:'51',conversationId:customerThread.id}});
  }
  if(m!=='GET'){return route.fulfill({status:403,json:{error:'No other writes in visual fixture'}})}
  const fail=()=>route.fulfill({status:503,json:{error:'Fixture unavailable'}}),json=x=>route.fulfill({json:x});
  if(p==='/api/food/my/restaurants'){if(slowMerchant)await new Promise(r=>setTimeout(r,200));return listFail?fail():json({restaurants:emptyMerchant?[]:restaurants})}
  if(p==='/api/restaurants/1/merchant-home')return homeFail?fail():json(home);

  if(p==='/api/food/restaurants/1')return json({restaurant:restaurants[0]});
  if(p==='/api/restaurants/1/inventory/dashboard')return json({dashboard:{restaurant:{id:1,name:'Fixture Tenant Alpha',logo_url:origin+'/logo.svg',currency_code:'KWD',timezone:'America/New_York'},permissions:{can_view:true,can_update:false,can_manage:false},user:{id:'fixture-owner',role:'viewer'},location_scope:'all',locations:[],risk:{total_items:0,low_stock:0,expired_items:0,expiring_soon_items:0,pending_approvals:0,supplier_issues:0}}});
  if(p==='/api/restaurants/1/inventory/items')return json({items:[]});
  if(p==='/api/food/restaurants/1/locations')return json({locations:[{id:11,name:'Fixture Downtown',status:'active'},{id:22,name:'Fixture Uptown',status:'active'}]});
  if(p==='/api/restaurants/1/hubs')return json({hubs:[{id:11,name:'Fixture Hub Alpha',location_name:'Fixture Downtown',queued_sales:0,held_sales:1},{id:22,name:'Fixture Hub Beta',location_name:'Fixture Uptown',queued_sales:0,held_sales:1}]});
  if(/^\/api\/restaurants\/1\/hubs\/(11|22)\/offline-sales$/.test(p)){
    const id=p.includes('/22/')?22:11,filter=url.searchParams.get('status');if(hubSalesFail&&filter==='failed')return fail();
    if(id===22&&filter==='held')await new Promise(r=>setTimeout(r,120));
    return json({sales:filter==='queued'?[]:[{id:id*100+1,total_cents:id===11?'12345':1234,cash_tendered_cents:0,currency_code:id===11?'KWD':'JPY',status:filter||'held'}]});
  }
  if(p==='/api/food/restaurants/1/menu/manage')return json({menu:[{items:[{id:5,name:'Fixture KWD item',currency_code:'KWD'},{id:6,name:'Fixture JPY item',currency_code:'JPY'}]}],uncategorizedItems:[]});
  if(p==='/api/restaurants/1/ops/menu/scheduled')return json({changes:[]});
  if(p==='/api/restaurants/1/ops/menu/history')return json({changes:[]});
  if(p==='/api/restaurants/1/reports/sales')return reportsFail?fail():json({currencies:[{currency:'KWD',totals:{orders:1,revenue_cents:12345,avg_ticket_cents:12345},daily:[],by_source:[],by_fulfillment:[],payment_methods:[]}]});
  if(p==='/api/restaurants/1/reports/inventory')return reportsFail?fail():json({by_type:[],top_waste:[]});
  if(p==='/api/restaurants/1/reports/operations')return reportsFail?fail():json({checklists:{runs:0,completed:0},training:{assigned:0,completed:0},audits:{avg_score_pct:null}});
  if(p==='/api/me/businesses')return portfolioFail?fail():json({data:{items:emptyPortfolio?[]:owned}});
  if(p==='/api/businesses')return ownedFail?fail():json({businesses:owned});
  if(p==='/api/businesses/managed')return managedFail?fail():json({businesses:managed});
  if(p==='/api/businesses/202')return json({business:managed[0]});
  if(p==='/api/businesses/101')return json({business:owned[0]});
  if(p==='/api/businesses/301')return json({business:owned[1]});
  if(p==='/api/businesses/attention')return json({totals:{total:0,affectedBusinesses:0},partialFailures:[]});
  if(p==='/api/businesses/invitations')return json({invitations:[]});
  if(p.endsWith('/memberships'))return json({data:[{id:'fixture-member',user_id:'fixture-owner',user_email:'fixture@example.test',role:'employee',status:'active'}]});
  if(p.endsWith('/team/job-roles'))return json({job_roles:[]});
  if(p.endsWith('/members/offboarding'))return json({records:[]});
  if(p.endsWith('/operations-summary'))return json({data:{timezone:'America/New_York',partial:false,sections:{bookings:{available:true,status:'ready',today:0},messages:{available:true,status:'ready',unanswered:0},invoices:{available:true,status:'ready',overdue:0}},tasks:[],canViewAnalytics:true}});
  if(p.endsWith('/analytics'))return json({analytics:{open_jobs:0,unread_messages:0,member_count:1}});
  if(p==='/api/businesses/101/messages/unread-count')return json({businessId:101,unread:7});
  if(p.endsWith('/messages/guest-inquiries'))return json([]);
  if(p==='/api/businesses/101/messages/'+customerThread.id)return json(customerThread);
  if(p==='/api/businesses/101/messages')return json({conversations:[customerThread],total:1,permissions:{canReply:true,all:true}});
  if(p.endsWith('/messages'))return json({conversations:[],total:0});
  if(p==='/api/food/restaurants/1/orders')return json({orders:[
    {...ticket,id:50,guest_name:'Fixture Walk-in'},
    {...ticket,id:51,customer_id:customerThread.customer_id,customer_name:customerThread.customer_name},
  ]});
  if(p.endsWith('/appointments'))return json({total:0,appointments:[]});
  if(p.endsWith('/queue-board'))return json({preparing:[],ready:[]});
  if(p.endsWith('/orders'))return json({summary:{new_orders:0},orders:[]});
  return fail();
 });
 const navigate=async route=>{await page.goto(origin+route);};
 async function checkViewport(width,name){await page.setViewportSize({width,height:920});await page.evaluate(()=>{document.documentElement.style.fontSize='20px';window.scrollTo(0,0)});if(process.env.MERCHANT_SCREENSHOTS)await page.screenshot({path:'/tmp/'+name+'.png'});const overflow=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,visibleOverflow:[...document.querySelectorAll('body *')].filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+2&&getComputedStyle(el).overflowX==='visible').slice(0,25).map(el=>({tag:el.tagName,cls:typeof el.className==='string'?el.className:'svg',text:el.textContent?.trim().slice(0,30),width:el.clientWidth,scroll:el.scrollWidth})),offenders:[...document.querySelectorAll('body *')].filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&(r.right>innerWidth+1||r.left<-1)&&getComputedStyle(el).position!=='fixed'}).slice(0,22).map(el=>({tag:el.tagName,cls:typeof el.className==='string'?el.className:'svg',text:el.textContent?.trim().slice(0,40),rect:[el.getBoundingClientRect().left,el.getBoundingClientRect().right],scroll:el.scrollWidth}))}));assert.equal(overflow.scroll<=overflow.width,true,'No overflow '+name+' '+JSON.stringify(overflow));const small=await page.locator(':is(.ros-shell,.bh-page,.business-owner-experience,.fd-inventory-workspace) :is(button,select,input:not([type=checkbox]):not([type=radio]):not([type=file]),textarea):visible').evaluateAll(els=>els.map(el=>({w:el.getBoundingClientRect().width,h:el.getBoundingClientRect().height,cls:el.className,text:el.textContent?.trim().slice(0,25)})).filter(x=>x.w<43.9||x.h<43.9));assert.deepEqual(small,[],'44px interactive controls '+name+' '+JSON.stringify(small));}
 await navigate('/restaurants/merchant?business=101&tab=home');await page.getByText('Fixture Tenant Alpha',{exact:true}).first().waitFor();assert.equal(await page.locator('img[src$="/logo.svg"]').first().isVisible(),true);
 await page.locator('[role=tabpanel]').waitFor();if(process.env.MERCHANT_SCREENSHOTS)await page.screenshot({path:'/tmp/merchant-acceptance-desktop.png'});
 await page.locator('#merchant-tab-messages .ros-unread').waitFor();
 assert.match(await page.locator('#merchant-tab-messages').innerText(),/7/);
 for (const room of ['team','hiring','messages']) {
   await page.locator('#merchant-tab-'+room).click();
   await page.locator('#merchant-panel-'+room+' [data-bh-active-room="'+room+'"]').waitFor();
   assert.equal(new URL(page.url()).pathname,'/restaurants/merchant');
   assert.equal(await page.locator('#bh-workspace-scope').count(),0);
 }
 // Embedded rooms distinguish a temporary projection outage from denied access,
 // and retry the same restaurant/tab rather than silently showing another room.
 const beforeProjectionFailure=calls.length;
 await navigate('/restaurants/merchant?business=101&tab=messages&projection=temporary_failure');
 const unavailableRoom=page.locator('#merchant-panel-messages').getByRole('alert');
 await unavailableRoom.getByRole('button',{name:'Try again',exact:true}).waitFor();
 assert.equal(calls.slice(beforeProjectionFailure).some(x=>x.p==='/api/businesses/101/messages'),false);
 assert.equal(await page.locator('#merchant-panel-messages [data-bh-active-room]').count(),0);
 await unavailableRoom.getByRole('button',{name:'Try again',exact:true}).click();
 await page.locator('#merchant-panel-messages [data-bh-active-room="messages"]').waitFor();
 assert.equal(new URL(page.url()).searchParams.get('business'),'101');
 assert.equal(new URL(page.url()).searchParams.get('tab'),'messages');
 await page.locator('#merchant-tab-orders').click();
 await page.locator('.fd-order-list-select').filter({hasText:'Fixture Walk-in'}).click();
 const contact=page.locator('.fd-order-detail-section button[data-track-private]');
 await page.locator('.fd-order-detail h3').filter({hasText:'Fixture Walk-in'}).waitFor();
 assert.equal(await contact.count(),0);
 await page.locator('.fd-order-list-select').filter({hasText:'Fixture Buyer'}).click();
 await contact.click();
 await page.locator('#merchant-panel-messages .messages-page.workspace.has-thread').waitFor();
 assert.equal(new URL(page.url()).searchParams.get('conversationId'),customerThread.id);
 assert.equal(calls.filter(x=>x.m==='POST'&&x.p.includes('/101/messages/')).length,1);
 await page.locator('#merchant-tab-home').click();
 await page.locator('#merchant-panel-home').waitFor();
 assert.equal(new URL(page.url()).searchParams.has('conversationId'),false);
 homeFail=true;await navigate('/food/merchant?business=101&tab=home');await page.getByText('Fixture Tenant Alpha',{exact:true}).first().waitFor();homeFail=false;
 await page.evaluate(()=>window.fixtureNavigate('/restaurants/merchant?business=999'));await page.getByText('This workspace is not available',{exact:true}).waitFor();assert.equal(await page.getByText('Fixture Tenant Alpha',{exact:true}).count(),0);
 listFail=true;await page.evaluate(()=>window.fixtureNavigate('/restaurants/merchant?business=101'));await page.getByText(/We could not load your restaurants/).waitFor();assert.equal(await page.getByText('Fixture Tenant Alpha',{exact:true}).count(),0);listFail=false;await page.getByRole('button',{name:'Retry',exact:true}).click();await page.getByText('Fixture Tenant Alpha',{exact:true}).first().waitFor();
 emptyMerchant=true;await navigate('/food/merchant');await page.getByText('Fixture Tenant Alpha',{exact:true}).waitFor({state:'detached'});emptyMerchant=false;
 const before=calls.length;await navigate('/restaurants/merchant?business=102&tab=payouts');await page.getByText('Fixture Tenant Beta',{exact:true}).first().waitFor();assert.equal(await page.locator('#merchant-panel-payouts').count(),0);assert.equal(calls.slice(before).some(x=>/payout|credit.*ledger/.test(x.p)),false);
 assert.equal(await page.locator('#merchant-tab-messages,#merchant-tab-team,#merchant-tab-hiring').count(),0);
 assert.equal(calls.slice(before).some(x=>x.p.includes('/102/messages')),false);
 await navigate('/portfolio');await page.getByText('Fixture Tenant Alpha',{exact:true}).waitFor();await page.getByText('Fixture Service Company',{exact:true}).waitFor();assert.equal(await page.getByText('USD',{exact:true}).count(),0);if(process.env.MERCHANT_SCREENSHOTS)await page.screenshot({path:'/tmp/portfolio-acceptance-desktop.png'});
 portfolioFail=true;await page.reload();await page.getByRole('button',{name:'Try again'}).waitFor();assert.equal(await page.getByText(/Let's launch your first business/).count(),0);portfolioFail=false;await page.getByRole('button',{name:'Try again'}).click();await page.getByText('Fixture Tenant Alpha',{exact:true}).waitFor();
 emptyPortfolio=true;await page.reload();await page.getByText(/Let's launch your first business/).waitFor();emptyPortfolio=false;
 await navigate('/business/101/workspace/team');await page.getByText('Fixture Tenant Alpha',{exact:true}).first().waitFor();await page.locator('#bh-workspace-scope').waitFor();if(process.env.MERCHANT_SCREENSHOTS)await page.screenshot({path:'/tmp/business-hub-restaurant-acceptance-desktop.png'});
 await navigate('/business/301/workspace');await page.getByText('Fixture Service Company',{exact:true}).first().waitFor();await page.locator('.business-operations').waitFor();if(process.env.MERCHANT_SCREENSHOTS)await page.screenshot({path:'/tmp/business-hub-service-acceptance-desktop.png'});
 ownedFail=true;managedFail=true;await navigate('/business/202/workspace/team');await page.getByText('This workspace is not available',{exact:true}).waitFor();assert.equal(await page.getByText('Fixture Managed Company',{exact:true}).count(),0);assert.equal(await page.locator('.bh-mode-actions').count(),0);
 await navigate('/business-hub?biz=202');await page.getByText('This workspace is not available',{exact:true}).waitFor();assert.equal(new URL(page.url()).pathname,'/business-hub');
 // Verified owner seed remains available even when both lists fail.
 await navigate('/business/101/workspace/team');await page.getByText('Fixture Tenant Alpha',{exact:true}).first().waitFor();ownedFail=false;managedFail=false;
 await navigate('/business-hub?projection=loading');await page.getByRole('status').first().waitFor();assert.equal(await page.getByText(/helpers only/i).count(),0);
 await navigate('/restaurants/merchant?business=101&tab=operations&ops=store-hub');const storeHub=page.locator('.merchant-tool--store-hub');await storeHub.getByText('KWD 12.345',{exact:true}).waitFor();await storeHub.getByRole('row').filter({hasText:'Fixture Hub Beta'}).getByRole('button',{name:'Sales'}).click();await storeHub.getByText('¥1,234',{exact:true}).waitFor();assert.equal(await storeHub.getByText('KWD 12.345',{exact:true}).count(),0);
 hubSalesFail=true;await storeHub.getByRole('combobox',{name:'Filter by status'}).selectOption('failed');await storeHub.getByText('Could not load offline sales').waitFor();assert.equal(await storeHub.getByRole('button',{name:'Requeue'}).count(),0);hubSalesFail=false;await storeHub.getByRole('combobox',{name:'Filter by status'}).selectOption('held');await storeHub.getByText('¥1,234',{exact:true}).waitFor();await storeHub.getByRole('button',{name:'Requeue'}).click();await page.waitForFunction(()=>true);assert.deepEqual(writes.at(-1),{p:'/api/restaurants/1/hubs/22/offline-sales/2201/resolve',body:{action:'requeue'}});
 await navigate('/restaurants/merchant?business=101&tab=operations&ops=persona-ops');const persona=page.locator('.food-operator-persona-ops');const schedule=persona.locator('form[data-track="ui.f17c022f60.12"]');await schedule.waitFor();await schedule.locator('select').first().selectOption('5');await schedule.locator('input[inputmode=decimal]').fill('1.234');await schedule.locator('input[type=datetime-local]').fill('2099-01-01T12:00');await schedule.getByRole('button',{name:'Schedule a change'}).click();await schedule.locator('select').first().waitFor();await page.waitForTimeout(100);assert.equal(writes.at(-1).body.price_cents,1234);assert.equal(writes.at(-1).body.location_id,11);
 await schedule.locator('select').first().selectOption('6');await schedule.locator('input[inputmode=decimal]').fill('1.23');await schedule.locator('input[type=datetime-local]').fill('2099-01-01T12:00');const prior=writes.length;await schedule.getByRole('button',{name:'Schedule a change'}).click();await persona.getByText("Enter a valid amount using the item's currency precision.").waitFor();assert.equal(writes.length,prior);
 await schedule.locator('input[inputmode=decimal]').fill('123');await schedule.getByRole('button',{name:'Schedule a change'}).click();await page.waitForTimeout(100);assert.equal(writes.at(-1).body.price_cents,123);
 await navigate('/restaurants/merchant?business=101&tab=operations&ops=reports');await page.getByText('KWD 12.345',{exact:true}).first().waitFor();reportsFail=true;await page.locator('#rpt-from').fill('2020-01-01');await page.getByRole('alert').filter({hasText:'Could not load reports'}).first().waitFor();assert.equal(await page.getByText('KWD 12.345',{exact:true}).count(),0);reportsFail=false;await page.getByRole('alert').filter({hasText:'Could not load reports'}).getByRole('button',{name:'Retry',exact:true}).click();await page.getByText('KWD 12.345',{exact:true}).first().waitFor();
 await navigate('/restaurants/inventory/1');await page.getByText('Fixture Tenant Alpha',{exact:true}).first().waitFor();const depthTab=page.getByRole('button',{name:'Counts, expiry and replenishment'});await depthTab.click();await page.getByRole('alert').filter({hasText:'Could not load. Please try again.'}).first().waitFor();assert.equal(await page.getByRole('button',{name:'Add item',exact:true}).count(),0);
 if(process.env.MERCHANT_SCREENSHOTS)await page.screenshot({path:'/tmp/inventory-depth-acceptance-desktop.png'});
 for(const [route,marker,name] of [
 ['/restaurants/merchant?business=101&tab=home&lang=ar','.ti-identity','merchant'],['/portfolio?lang=ar','.food-owner-card','portfolio'],['/business/101/workspace/team?lang=ar','#bh-workspace-scope','hub-restaurant'],['/business/301/workspace?lang=ar','.business-operations','hub-service'],['/restaurants/merchant?business=101&tab=operations&ops=store-hub&lang=ar','.merchant-tool--store-hub','store-hub'],['/restaurants/merchant?business=101&tab=operations&ops=persona-ops&lang=ar','.food-operator-persona-ops','persona-ops'],['/restaurants/merchant?business=101&tab=operations&ops=reports&lang=ar','#rpt-from','reports'],['/restaurants/inventory/1?lang=ar','.fd-inventory-workspace','inventory']]){
  await navigate(route);await page.locator(marker).first().waitFor();await checkViewport(390,name+'-acceptance-ar-390');await checkViewport(320,name+'-acceptance-ar-320');
 }
 assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r))}
});
