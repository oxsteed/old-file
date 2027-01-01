const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const postcss=require('postcss');
const tailwind=require('@tailwindcss/postcss');

test('Business Hub canonical navigation and scoped service/sector room states',{timeout:180000},async()=>{
 const root=path.resolve(__dirname,'..');
 const outdir='/tmp/ox-bh-navigation-rooms-fixture';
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
  useAccessProjection:`export const ACCESS_CHANGED_EVENT='oxsteed:access-changed';export function notifyAccessChanged(){};export const ACCESS_PROJECTION_STATES={ready:'ready'};export default function(use){const pending=new URLSearchParams(location.search).get('projection')==='loading';return pending?{status:'loading'}:{status:'ready',flags:{accessProjection:true,accessRequests:true},access:{personal:['customer'],organizations:[{id:'101',role:'owner'}]}}}`,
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
 const business=(id,name,kind,role='owner')=>({id,business_id:id,user_id:role==='owner'?'fixture-owner':'other-owner',business_name:name,business_kind:kind,setup_status:'active',status:'active',is_owner:role==='owner',role,permissions:role==='owner'?['*']:['business.view','payments.view','messages.view_assigned','calendar.view_self','team.view','team.invite'],is_listed:true,restaurant_id:kind==='restaurant'?1:null,restaurant_status:'active',restaurant_discovery_status:'visible',restaurant_accepts_online_orders:true,restaurant_is_accepting_orders_now:true,logo_url:origin+'/logo.svg'});
 const owned=[business(101,'Fixture Tenant Alpha','restaurant'),business(301,'Fixture Service Company','service'),business(401,'Fixture Property A','service'),business(402,'Fixture Property B','service')],managed=[business(202,'Fixture Managed Company','service','manager')];
 owned[1].currency_code='HTG';owned[1].active_template='trades_pro';owned[2].active_template='property_manager';owned[3].active_template='property_manager';owned.push({...business(102,'Fixture Restaurant Other','restaurant'),restaurant_id:2});
 const now='2026-12-27T12:00:00Z';const section=data=>({status:'ok',asOf:now,data});
 const home={scope:{stores:[{locationId:1,name:'Fixture Downtown',timezone:'America/New_York',currencyCode:'KWD'}],assigned:false},sections:{identity:section({restaurantId:1,businessId:101,displayName:'Fixture Tenant Alpha',status:'active',currencyCode:'KWD',timezone:'America/New_York',effectiveRole:'owner'}),kpis:section({businessDate:'2026-12-27',currencyCode:'KWD',salesCents:0,orderCount:0,paidOrderCount:0,avgTicketCents:0,excludedByCurrency:[]}),truth:{status:'unavailable'},queue:{status:'unavailable'},kitchen:{status:'unavailable'},staff:{status:'unavailable'},inventory:{status:'unavailable'},money:{status:'forbidden'},stores:{status:'unavailable'},setup:{status:'unavailable'},support:{status:'unavailable'},exceptions:{status:'unavailable'}}};
 let serviceState='error',bookingState='error',tradesState='error',propertyState='error',maintenanceState='error',filterState='error',teamState='error';
 let allowContentWrites=false, hoursState='ready', profileState='error', profileWriteFail=true, hoursWriteFail=true, serviceWriteFail=true;
 let hoursRows=[{day_of_week:1,is_closed:false,start_time:'08:30',end_time:'17:30'}];
 let serviceRow={id:1,currency_code:'HTG',name:'Fixture authorized catalog service',price:12,base_price_cents:1200,duration_minutes:60,allow_online_booking:false,preparation_minutes:15,staff_count:0,price_unit:'flat',is_active:true};
 let profileRow={...owned[1],description:'Synthetic full editable profile',address_country:'US',profile_version:1};
 let browser,listFail=false,portfolioFail=false,managedFail=false,ownedFail=false,emptyMerchant=false,emptyPortfolio=false,slowMerchant=false,homeFail=false,reportsFail=false,hubSalesFail=false;
 const calls=[],writes=[],errors=[];
 try{
 browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1280,height:920}});page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url()),p=url.pathname,m=request.method();
  if(url.origin!==origin)return route.abort();
  if(!p.startsWith('/api/'))return route.continue();
  calls.push({p,m});
  if(m!=='GET'){
    const payload=request.postDataJSON();
    writes.push({p,m,payload});
    if(allowContentWrites && m==='PUT' && p==='/api/businesses/301'){
      assert.equal(String(payload.expected_profile_version),String(profileRow.profile_version));
      if(profileWriteFail)return route.fulfill({status:503,json:{error:'Fixture profile save failed'}});
      profileRow={...profileRow,...payload,profile_version:profileRow.profile_version+1};return route.fulfill({json:{business:profileRow}});
    }
    if(allowContentWrites && m==='PUT' && p==='/api/businesses/301/hours'){
      if(hoursWriteFail)return route.fulfill({status:503,json:{error:'Fixture hours save failed'}});
      hoursRows=payload.hours;return route.fulfill({json:{hours:hoursRows}});
    }
    if(allowContentWrites && m==='PUT' && p==='/api/businesses/301/services/1'){
      if(serviceWriteFail)return route.fulfill({status:503,json:{error:'Fixture service save failed'}});
      serviceRow={...serviceRow,...payload};return route.fulfill({json:{service:serviceRow}});
    }
    return route.fulfill({status:403,json:{error:'No unauthorized writes in visual fixture'}});
  }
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
  if(p==='/api/businesses/102')return json({business:owned[4]});
  if(/^\/api\/businesses\/(101|102)\/staff\/locations$/.test(p)){const id=Number(p.split('/')[3]);return json({locations:[{id:id*10,name:'Fixture Store '+id,restaurant_id:id-100,timezone:'America/New_York'}]});}
  if(/^\/api\/businesses\/(101|102)\/staff\//.test(p))return json(p.endsWith('/shifts')?[]:{});
  if(/^\/api\/businesses\/(101|102)\/members$/.test(p))return json({members:[{id:'staff-'+p.split('/')[3],user_id:'fixture-staff-'+p.split('/')[3],status:'active',first_name:'Fixture Staff '+p.split('/')[3]}]});
  if(p==='/api/careers/employer/openings')return json({openings:[],locations:[],access:{is_owner:true}});
  if(p==='/api/careers/employer/settings')return json({settings:{}});
  if(p==='/api/businesses/301')return json({business:owned[1]});
  if(p==='/api/businesses/401')return json({business:owned[2]});
  if(p==='/api/businesses/402')return json({business:owned[3]});
  if(/^\/api\/maintenance-requests\/business\/(401|402)\/properties$/.test(p)) {
    if(propertyState==='error')return fail();
    return json({properties:[{id:p.includes('/401/')?'p-a':'p-b',label:p.includes('/401/')?'Fixture Property Alpha':'Fixture Property Beta'}]});
  }
  if(/^\/api\/maintenance-requests\/business\/(401|402)$/.test(p)){
    const a=p.endsWith('/401'),filter=url.searchParams.get('property_id'),offset=Number(url.searchParams.get('offset'));
    if(a && maintenanceState==='error')return fail();
    if(a && filter && filterState==='delay')await new Promise(r=>setTimeout(r,650));
    if(a && filter && filterState==='error')return fail();
    if(a && filter && filterState==='malformed')return json({unexpected:true});
    const empty=a&&filter&&filterState==='empty';
    const name=a?(filter?'Fixture Filtered Request':offset?'Fixture Page Two':'Fixture Unfiltered Request'):'Fixture Tenant B Request';
    return json({requests:empty?[]:[{id:a?'request-a':'request-b',title:name,description:'Synthetic request only',status:'reported',property_id:a?'p-a':'p-b',created_at:'2026-12-26T00:00:00Z',convert_blocked_reason:'estimate_required'}],stats:{total:empty?0:filter?1:a?101:1,open_count:empty?0:1,actual_cost_total:0},limit:100,offset});
  }
  if(p.endsWith('/team/role-templates'))return json({templates:[],members:[],history:[],catalog:{permissions:[]}});
  if(p==='/api/businesses/401/memberships'){
    if(teamState==='error')return fail();
    if(teamState==='malformed')return json({unexpected:true});
    if(teamState==='delay')await new Promise(r=>setTimeout(r,650));
    return json({scope:'all',data:[{id:'team-a',first_name:'Fixture Team Alpha',last_name:'Member',user_email:'alpha@example.test',role:'employee',status:'active'}]});
  }
  if(p==='/api/businesses/402/memberships')return json({scope:'all',data:[{id:'team-b',first_name:'Fixture Team Beta',last_name:'Member',user_email:'beta@example.test',role:'employee',status:'active'}]});

  if(p==='/api/businesses/attention')return json({totals:{total:0,affectedBusinesses:0},partialFailures:[]});
  if(p==='/api/businesses/invitations')return json({invitations:[]});
  if(p==='/api/businesses/301/profile-edit'){
    if(profileState==='delay')await new Promise(r=>setTimeout(r,650));
    return profileState==='error'?fail():json({business:profileRow});
  }
  if(p==='/api/businesses/401/profile-edit')return json({business:{...owned[2],description:'Synthetic property profile',address_country:'US',profile_version:1}});
  if(p==='/api/businesses/301/hours')return hoursState==='error'?fail():hoursState==='malformed'?json({unexpected:true}):json({hours:hoursRows});
  if(p==='/api/businesses/301/services/manage')return serviceState==='error'?fail():serviceState==='malformed'?json({unexpected:true}):json(serviceState==='empty'?[]:[serviceRow]);
  if(p==='/api/businesses/301/services') {
    if(serviceState==='error')return fail();
    if(serviceState==='malformed')return json({unexpected:true});
    if(serviceState==='empty')return json({success:true,data:[]});
    return json({success:true,data:[serviceRow]});
  }
  if(p==='/api/trades-operations/business/301') {
    if(tradesState==='error')return fail();
    if(tradesState==='malformed')return json({metrics:{}});
    return json({settings:{},diagnostics:[],recommendations:[],trustRecords:[],metrics:{open_requests:0,critical_recommendations:0,follow_up_due:0,overdue_sla:0,open_recommendation_value:0,active_trust_records:0}});
  }
  if(p==='/api/businesses/301/credit-revenue'){const next=url.searchParams.get('offset')==='100';return json({businessId:'301',participants:[{participantId:'fixture',participantType:'business',status:'active'}],partners:[{partnerId:'10',settlementCurrencyCode:'JPY'},{partnerId:'11',settlementCurrencyCode:'KWD'}],settlements:next?[{id:'s3',currencyCode:'JPY',grossCents:7,netCents:6,periodStart:'2025-01-01',periodEnd:'2025-01-31',status:'paid'}]:[{id:'s1',currencyCode:'JPY',grossCents:1234,netCents:1200,periodStart:'2026-01-01',periodEnd:'2026-01-31',status:'paid'},{id:'s2',currencyCode:'KWD',grossCents:4567,netCents:4500,periodStart:'2026-01-01',periodEnd:'2026-01-31',status:'paid'}],totals:null,totalsScope:'all_business_settlements',totalsByCurrency:[{currencyCode:'JPY',receivedGrossCents:'1234',paidNetCents:'1200',pendingNetCents:'0',reversedNetCents:'0'},{currencyCode:'KWD',receivedGrossCents:'4567',paidNetCents:'4500',pendingNetCents:'0',reversedNetCents:'0'}],pagination:{limit:100,offset:next?100:0,hasMore:!next,nextOffset:next?null:100}});}
  if(p==='/api/businesses/202/invoices'){const next=url.searchParams.get('offset')==='50';return json({invoices:next?[{id:'i2',invoice_number:'FIXTURE-02',client_name:'Other invoice',status:'sent',total:'4.56',amount_paid:'0.00',currency_code:'KWD'}]:[{id:'i1',invoice_number:'FIXTURE-01',client_name:'Fixture Client',status:'draft',due_date:'2026-12-28',total:1234,amount_paid:0,line_items:[],currency_code:'JPY'}],summary:{draft:1,sent:0,paid:0,overdue:0,outstandingByCurrency:[{currency_code:'JPY',outstanding_total:'1134'},{currency_code:'KWD',outstanding_total:'4.00'}]},pagination:{limit:50,offset:next?50:0,hasMore:!next,nextOffset:next?null:50}});}
  if(p==='/api/businesses/202/invoices/i1/payments')return json({invoice:{id:'i1',status:'draft',currencyCode:'JPY',amountPaid:100},payments:[{id:'match1',paymentType:'manual_reference',paymentReference:'JPY fixture link',amount:100,currencyCode:'JPY'},{id:'match2',paymentType:'manual_reference',paymentReference:'KWD fixture link',amount:1.23,currencyCode:'KWD'}],linkedTotal:null,remaining:null,fullyMatched:null,matchingAmountsAvailable:false});
  if(p==='/api/businesses/301/invoices')return json({invoices:[{id:'other',invoice_number:'OTHER-01',client_name:'Other fixture',status:'sent',total:'7.00',amount_paid:'0.00',currency_code:'USD'},{id:'malformed',invoice_number:'INVALID-01',client_name:'Invalid fixture',status:'draft',total:'123oops',amount_paid:null,currency_code:'ZZZ'}],summary:{sent:1,draft:1,paid:0,overdue:0,outstandingByCurrency:[{currency_code:'USD',outstanding_total:'7.00'}]}});
  if(p==='/api/businesses/301/credit-topups'){const next=url.searchParams.get('offset')==='20';return json({topups:next?[{id:'fixture-topup-old',recipientCustomerId:'fixture-owner',currencyCode:'JPY',amountCents:17,status:'pending'}]:[{id:'fixture-topup-1',recipientCustomerId:'fixture-owner',currencyCode:'JPY',amountCents:1234,status:'pending'},{id:'fixture-topup-2',recipientCustomerId:'fixture-owner',currencyCode:'KWD',amountCents:4567,status:'pending'},{id:'fixture-iqd',recipientCustomerId:'fixture-owner',currencyCode:'IQD',currencyMinorUnits:3,amountCents:1234,status:'pending'},{id:'fixture-aed',recipientCustomerId:'fixture-owner',currencyCode:'AED',currencyMinorUnits:2,amountCents:1234,status:'pending'},{id:'fixture-vuv',recipientCustomerId:'fixture-owner',currencyCode:'VUV',currencyMinorUnits:0,amountCents:1234,status:'pending'},{id:'fixture-topup-3',recipientCustomerId:'fixture-owner',currencyCode:null,amountCents:5000,status:'pending'}],pagination:{limit:20,offset:next?20:0,hasMore:!next,nextOffset:next?null:20}});}
  if(p.endsWith('/memberships'))return json({scope:'all',data:[{id:'fixture-member',user_id:'fixture-owner',user_email:'fixture@example.test',role:'employee',status:'active'}]});
  if(p.endsWith('/team/job-roles'))return json({job_roles:[]});
  if(p.endsWith('/members/offboarding'))return json({records:[]});
  if(p.endsWith('/operations-summary'))return json({data:{timezone:'America/New_York',partial:false,sections:{bookings:{available:true,status:'ready',today:0},messages:{available:true,status:'ready',unanswered:0},invoices:{available:true,status:'ready',overdue:0}},tasks:[],canViewAnalytics:true}});
  if(p.endsWith('/analytics'))return json({analytics:{open_jobs:0,unread_messages:0,member_count:1}});
  if(p.endsWith('/messages'))return json({conversations:[]});
  if(p.endsWith('/appointments'))return json({total:0,appointments:[]});
  if(p.endsWith('/queue-board'))return json({preparing:[],ready:[]});
  if(p.endsWith('/orders'))return json({summary:{new_orders:0},orders:[]});
  return fail();
 });
 const navigate=async route=>{await page.goto(origin+route);};
 async function checkViewport(width,name){await page.setViewportSize({width,height:920});await page.evaluate(()=>{document.documentElement.style.fontSize='20px';window.scrollTo(0,0)});if(process.env.MERCHANT_SCREENSHOTS)await page.screenshot({path:'/tmp/'+name+'.png'});const overflow=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,visibleOverflow:[...document.querySelectorAll('body *')].filter(el=>el.clientWidth>0&&el.scrollWidth>el.clientWidth+2&&getComputedStyle(el).overflowX==='visible').slice(0,25).map(el=>({tag:el.tagName,cls:typeof el.className==='string'?el.className:'svg',text:el.textContent?.trim().slice(0,30),width:el.clientWidth,scroll:el.scrollWidth})),offenders:[...document.querySelectorAll('body *')].filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&(r.right>innerWidth+1||r.left<-1)&&getComputedStyle(el).position!=='fixed'}).slice(0,22).map(el=>({tag:el.tagName,cls:typeof el.className==='string'?el.className:'svg',text:el.textContent?.trim().slice(0,40),rect:[el.getBoundingClientRect().left,el.getBoundingClientRect().right],scroll:el.scrollWidth}))}));assert.equal(overflow.scroll<=overflow.width,true,'No overflow '+name+' '+JSON.stringify(overflow));const small=await page.locator(':is(.ros-shell,.bh-page,.business-owner-experience,.fd-inventory-workspace) :is(button,select,input:not([type=checkbox]):not([type=radio]):not([type=file]),textarea):visible').evaluateAll(els=>els.map(el=>({w:el.getBoundingClientRect().width,h:el.getBoundingClientRect().height,cls:el.className,text:el.textContent?.trim().slice(0,25)})).filter(x=>x.w<43.9||x.h<43.9));assert.deepEqual(small,[],'44px interactive controls '+name+' '+JSON.stringify(small));}



 const nav=()=>page.locator('.bh-workspace-navigation');
 const chooseRoom=async id=>{const button=nav().locator('[data-workspace-tab="'+id+'"]');await button.waitFor();await button.click();};
 await navigate('/business-hub?biz=202&tab=invoices');
 await page.getByText('FIXTURE-01',{exact:true}).waitFor();
 assert.match(await nav().locator('.bh-role-pill').innerText(),/manager/i);
 const managedLabels=await nav().locator('.bh-tabs button').allTextContents();
 assert.equal(managedLabels.length,new Set(managedLabels).size);
 assert.ok(managedLabels.includes('Invoices'));assert.ok(managedLabels.includes('Calendar'));assert.ok(managedLabels.includes('Messages'));
 assert.equal(managedLabels.includes('Services'),false);
 assert.equal(await nav().locator('.bh-tabs button[aria-current="page"]').innerText(),'Invoices');
 assert.equal(await page.locator('.bh-role-menu').count(),0);
 await page.setViewportSize({width:390,height:780});
 const mobile=nav().locator('.bh-mobile-tab-select select');
 await mobile.waitFor();
 assert.deepEqual(await mobile.locator('option').allTextContents(),managedLabels);
 assert.equal(await nav().locator('.bh-tabs').isVisible(),false);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
 const menuToggle=nav().locator('.bh-mobile-navigation-toggle');
 await menuToggle.click();
 assert.equal(await menuToggle.getAttribute('aria-expanded'),'true');
 assert.equal(await nav().locator('.bh-tabs').isVisible(),true);
 // The mobile disclosure exposes the same authorization projection, not a
 // separately curated list. It closes and restores focus on Escape or choice.
 assert.deepEqual(await nav().locator('.bh-tabs button').allTextContents(),managedLabels);
 await nav().locator('[data-workspace-tab="calendar"]').focus();
 await page.keyboard.press('Escape');
 assert.equal(await menuToggle.getAttribute('aria-expanded'),'false');
 assert.equal(await menuToggle.evaluate(el=>document.activeElement===el),true);
 await menuToggle.click();
 await nav().locator('[data-workspace-tab="calendar"]').click();
 await page.waitForURL('**/business/202/workspace/calendar');
 assert.equal(await mobile.inputValue(),'calendar');
 assert.equal(await menuToggle.getAttribute('aria-expanded'),'false');
 assert.equal(await nav().locator('.bh-tabs').isVisible(),false);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
 await page.setViewportSize({width:1280,height:920});

 // Preserve the original honest invalid-room route contract after extraction:
 // name the unavailable room, retain URL and load only an authorized fallback.
 await navigate('/business/301/workspace/fixture-unknown-room');
 const unknownRoom=nav().getByRole('alert');
 await unknownRoom.getByText('That section does not exist here',{exact:true}).waitFor();
 assert.match(await unknownRoom.innerText(),/fixture-unknown-room/);
 assert.ok(page.url().endsWith('/business/301/workspace/fixture-unknown-room'));
 assert.equal(await nav().locator('.bh-tabs button[aria-current="page"]').count(),1);
 await navigate('/business-hub?biz=301&tab=fixture-unknown-room');
 await nav().getByRole('alert').getByText('That section does not exist here',{exact:true}).waitFor();
 assert.equal(new URL(page.url()).searchParams.get('tab'),'fixture-unknown-room');
 await chooseRoom('services');
 await page.waitForURL('**/business/301/workspace/services');

 await navigate('/business/301/workspace/services');
 const catalog=page.locator('.bst-services-container');
 const failed=catalog.getByRole('alert');
 await failed.waitFor();
 assert.equal(await catalog.count(),1);
 assert.equal(await page.locator('[data-workspace-room=service-catalog]').count(),0);
 assert.equal(await catalog.locator('.bst-empty').count(),0);
 serviceState='malformed';await catalog.getByRole('button',{name:'Retry',exact:true}).click();await failed.waitFor();
 assert.equal(await catalog.locator('.bst-empty').count(),0);
 serviceState='empty';await catalog.getByRole('button',{name:'Retry',exact:true}).click();await catalog.locator('.bst-empty').waitFor();
 serviceState='ready';await navigate('/business/301/workspace/services');
 await catalog.getByText('Fixture authorized catalog service',{exact:true}).waitFor();
 const ownerLabels=await nav().locator('.bh-tabs button').allTextContents();
 assert.equal(ownerLabels.length,new Set(ownerLabels).size);
 assert.ok(ownerLabels.includes('Trades Ops'));
 await chooseRoom('trades-ops');
 await page.waitForURL('**/business/301/workspace/trades-ops');
 const tradeFail=page.getByText('This section could not load. Nothing was removed; try again.',{exact:true}).first();
 await tradeFail.waitFor();
 assert.equal(await page.getByRole('heading',{name:'Technical-service operating system',exact:true}).count(),0);
 tradesState='malformed';await tradeFail.locator('..').getByRole('button',{name:'Retry',exact:true}).click();await tradeFail.waitFor();
 tradesState='ready';await tradeFail.locator('..').getByRole('button',{name:'Retry',exact:true}).click();
 await page.getByRole('heading',{name:'Technical-service operating system',exact:true}).waitFor();
 assert.equal(await nav().locator('.bh-tabs button[aria-current="page"]').innerText(),'Trades Ops');
 // RTL mobile same real current workspace choices, one selector, no overflow.
 await page.setViewportSize({width:320,height:740});
 await navigate('/business/301/workspace/services?lang=ar');
 await page.getByText('Fixture authorized catalog service',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.dir),'rtl');
 assert.deepEqual(await nav().locator('.bh-mobile-tab-select select option').allTextContents(),await nav().locator('.bh-tabs button').allTextContents());
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
 // Extracted maintenance and team workflows use the actual Hub and scoped reads.
 await page.setViewportSize({width:1280,height:920});
 await navigate('/business/401/workspace/maintenance');
 const readError=page.getByText('This section could not load. Nothing was removed; try again.',{exact:true});
 await readError.first().waitFor();
 assert.equal(await page.locator('.bh-maint-card').count(),0);
 propertyState='ready';maintenanceState='ready';
 await page.getByRole('button',{name:'Retry',exact:true}).first().click();
 await page.getByRole('button',{name:'Retry',exact:true}).first().click();
 await page.getByText('Fixture Unfiltered Request',{exact:true}).waitFor();
 const propertyPicker=page.locator('.bh-card-header select').filter({has:page.locator('option[value="p-a"]')});
 await propertyPicker.selectOption('p-a');
 await readError.first().waitFor();
 assert.equal(await page.locator('.bh-maint-card').count(),0);
 filterState='malformed';await page.getByRole('button',{name:'Retry',exact:true}).first().click();
 await readError.first().waitFor();assert.equal(await page.locator('.bh-maint-card').count(),0);
 filterState='empty';await page.getByRole('button',{name:'Retry',exact:true}).first().click();
 await page.locator('.bh-empty').waitFor();
 filterState='ready';await propertyPicker.selectOption('');
 await page.getByText('Fixture Unfiltered Request',{exact:true}).waitFor();
 await page.locator('.bh-maint-pager button').last().click();
 await page.getByText('Fixture Page Two',{exact:true}).waitFor();
 filterState='delay';await propertyPicker.selectOption('p-a');
 await page.evaluate(()=>window.fixtureNavigate('/business/402/workspace/maintenance'));
 await page.getByText('Fixture Tenant B Request',{exact:true}).waitFor();
 await page.waitForTimeout(750);
 assert.equal(await page.getByText('Fixture Filtered Request',{exact:true}).count(),0);
 await page.setViewportSize({width:390,height:780});
 await checkViewport(390,'business-hub-maintenance');
 await navigate('/business/401/workspace/team');
 await readError.first().waitFor();
 assert.equal(await page.locator('.bh-team-table').count(),0);
 teamState='malformed';await page.getByRole('button',{name:'Retry',exact:true}).first().click();await readError.first().waitFor();
 assert.equal(await page.locator('.bh-team-table').count(),0);
 teamState='ready';await page.getByRole('button',{name:'Retry',exact:true}).first().click();
 await page.getByText('Fixture Team Alpha Member',{exact:true}).waitFor();
 assert.ok(await page.locator('.bh-team-table select').count()>0);
 const inviteBtn=page.getByRole('button',{name:'+ Invite',exact:true});
 await inviteBtn.click();
 const inviteDialog=page.getByRole('dialog',{name:'Invite Team Member'});
 await inviteDialog.waitFor();
 assert.equal(await inviteDialog.getByLabel('Email *',{exact:true}).count(),1);
 assert.equal(await inviteDialog.locator('select[name=invite_role] option[value=manager]').count(),1);
 assert.equal(await inviteDialog.locator('input[name=invite_pay_rate]').count(),1);
 assert.equal(await page.evaluate(()=>document.activeElement?.tagName),'H2');
 await page.keyboard.press('Shift+Tab');
 assert.ok(await inviteDialog.evaluate(el=>el.contains(document.activeElement)));
 await page.keyboard.press('Escape');await inviteDialog.waitFor({state:'hidden'});
 assert.equal(await inviteBtn.evaluate(el=>el===document.activeElement),true);
 const roleSelect=page.locator('.bh-team-table select').first();
 await roleSelect.focus();await roleSelect.selectOption('manager');
 const roleDialog=page.getByRole('dialog',{name:'Change member role'});
 await roleDialog.waitFor();
 await roleDialog.getByRole('button',{name:'Confirm change',exact:true}).click();
 await roleDialog.getByRole('alert').getByText('A reason is required.',{exact:true}).waitFor();
 await roleDialog.getByLabel('Reason *',{exact:true}).fill('Synthetic reason for cancelled action');
 await page.keyboard.press('Escape');await roleDialog.waitFor({state:'hidden'});
 assert.equal(await roleSelect.evaluate(el=>el===document.activeElement),true);
 assert.equal(await roleSelect.inputValue(),'employee');
 await navigate('/business/202/workspace/team');
 await page.locator('.bh-team-table').waitFor();
 assert.equal(await page.locator('.bh-team-table select').count(),0);
 await page.getByRole('button',{name:'+ Invite',exact:true}).click();
 await inviteDialog.waitFor();
 assert.equal(await inviteDialog.locator('select[name=invite_role] option[value=manager]').count(),0);
 assert.equal(await inviteDialog.locator('input[name=invite_pay_rate]').count(),0);
 await inviteDialog.getByRole('button',{name:'Cancel',exact:true}).click();
 await inviteDialog.waitFor({state:'hidden'});
 await navigate('/business/401/workspace/team');
 await page.getByText('Fixture Team Alpha Member',{exact:true}).waitFor();

 teamState='delay';const pendingTeamRequest=page.waitForRequest(r=>r.url().endsWith('/api/businesses/401/memberships'));
 await page.evaluate(()=>window.dispatchEvent(new Event('oxsteed:access-changed')));await pendingTeamRequest;
 await page.evaluate(()=>window.fixtureNavigate('/business/402/workspace/team'));
 await page.getByText('Fixture Team Beta Member',{exact:true}).waitFor();
 await page.waitForTimeout(750);assert.equal(await page.getByText('Fixture Team Alpha Member',{exact:true}).count(),0);
 await page.setViewportSize({width:320,height:740});
 await navigate('/business/402/workspace/team?lang=ar');
 await page.getByText('Fixture Team Beta Member',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.dir),'rtl');
 await checkViewport(320,'business-hub-team-rtl');
 await page.keyboard.press('Tab');
 assert.ok(await page.evaluate(()=>document.activeElement!==document.body));
 // Extracted legacy content presentation keeps active calendar hours and
 // the current launch policy: dormant tax/goals are neither opened nor fetched.
 await page.setViewportSize({width:1280,height:920});
 await navigate('/business/301/workspace/calendar');
 await page.locator('details.bh-calendar-panel').filter({has:page.locator('summary').filter({hasText:/^Business Hours$/})}).locator('summary').click();
 await page.getByText('08:30 – 17:30',{exact:true}).waitFor();
 assert.ok(await page.locator('details.bh-calendar-panel').filter({has:page.locator('summary').filter({hasText:/^Business Hours$/})}).getByRole('button',{name:'Edit',exact:true}).count()>0);
 assert.deepEqual(writes,[]);
 allowContentWrites=true;
 // Previously failed Hours read looked like a successful empty schedule.
 hoursState='error';await navigate('/business/301/workspace/calendar');
 const hoursPanel=page.locator('details.bh-calendar-panel').filter({has:page.locator('summary').filter({hasText:/^Business Hours$/})});
 await hoursPanel.locator('summary').click();
 await hoursPanel.getByRole('button',{name:'Retry',exact:true}).waitFor();
 assert.equal(await hoursPanel.getByRole('button',{name:'Edit',exact:true}).count(),0);
 hoursState='malformed';await hoursPanel.getByRole('button',{name:'Retry',exact:true}).click();
 await hoursPanel.getByRole('button',{name:'Retry',exact:true}).waitFor();
 assert.equal(await hoursPanel.getByRole('button',{name:'Edit',exact:true}).count(),0);
 hoursState='ready';await hoursPanel.getByRole('button',{name:'Retry',exact:true}).click();
 await hoursPanel.getByText('08:30 – 17:30',{exact:true}).waitFor();
 await hoursPanel.getByRole('button',{name:'Edit',exact:true}).click();
 const hDialog=page.getByRole('dialog',{name:'Edit Hours',exact:true});
 await hDialog.waitFor();
 const mon=hDialog.getByRole('group',{name:'Monday',exact:true});
 await mon.getByLabel('Start Time',{exact:true}).fill('09:00');
 await hDialog.getByRole('button',{name:'Save Hours',exact:true}).click();
 await hDialog.getByRole('alert').getByText('Fixture hours save failed',{exact:true}).waitFor();
 assert.equal(await mon.getByLabel('Start Time',{exact:true}).inputValue(),'09:00');
 hoursWriteFail=false;await hDialog.getByRole('button',{name:'Save Hours',exact:true}).click();
 await hDialog.waitFor({state:'hidden'});await hoursPanel.getByText('09:00 – 17:30',{exact:true}).waitFor();
 const hourWrites=writes.filter(w=>w.p.endsWith('/hours'));
 assert.equal(hourWrites.length,2);assert.equal(hourWrites[1].payload.hours.length,7);
 assert.deepEqual(hourWrites[1].payload.hours[1],{day_of_week:1,is_closed:false,start_time:'09:00',end_time:'17:30'});
 await page.setViewportSize({width:390,height:780});await hoursPanel.getByRole('button',{name:'Edit',exact:true}).click();await hDialog.waitFor();
 await mon.getByLabel('End Time',{exact:true}).fill('18:00');
 await page.keyboard.press('Escape');await page.getByRole('alertdialog').waitFor();
 await page.getByRole('alertdialog').getByRole('button',{name:'Discard changes',exact:true}).click();
 await hDialog.waitFor({state:'hidden'});assert.equal(writes.filter(w=>w.p.endsWith('/hours')).length,2);
 await navigate('/business/301/workspace/services');
 await catalog.getByText(serviceRow.name,{exact:true}).waitFor();
 await catalog.getByRole('button',{name:'Edit service',exact:true}).click();
 const serviceDialog=page.getByRole('dialog',{name:'Edit Service',exact:true});
 await serviceDialog.waitFor();
 await serviceDialog.locator('input[name=name]').fill('Fixture updated catalog service');
 await serviceDialog.getByRole('button',{name:'Save',exact:true}).click();
 await serviceDialog.getByRole('alert').getByText('Fixture service save failed',{exact:true}).waitFor();
 serviceWriteFail=false;await serviceDialog.getByRole('button',{name:'Save',exact:true}).click();
 await serviceDialog.waitFor({state:'hidden'});await catalog.getByText('Fixture updated catalog service',{exact:true}).waitFor();
 assert.deepEqual(writes.filter(w=>w.p.endsWith('/services/1')).map(w=>[w.payload.name,w.payload.base_price_cents]),[['Fixture updated catalog service',1200],['Fixture updated catalog service',1200]]);
 await catalog.getByRole('button',{name:'Edit service',exact:true}).click();await serviceDialog.waitFor();
 await serviceDialog.locator('input[name=name]').fill('Cancelled service edit');
 await page.keyboard.press('Escape');await page.getByRole('alertdialog').waitFor();
 await page.getByRole('alertdialog').getByRole('button',{name:'Discard changes',exact:true}).click();
 await serviceDialog.waitFor({state:'hidden'});assert.equal(writes.filter(w=>w.p.endsWith('/services/1')).length,2);
 // Profile failure must retain the dirty draft and not adopt the failed save as baseline.
 await page.setViewportSize({width:1280,height:920});
 await navigate('/business/301/workspace/profile');
 await page.getByText('Failed to load business profile.',{exact:false}).waitFor();
 profileState='ready';await page.getByRole('button',{name:'Try again',exact:true}).click();
 await page.locator('.bpe-studio').waitFor();
 await page.getByRole('button',{name:/Business Identity/}).click();
 await page.locator('#bh-business-name').fill('Fixture updated editable profile');
 const profileSave=page.getByRole('button',{name:'Save Profile',exact:true});
 await profileSave.click();await page.getByText('Fixture profile save failed',{exact:true}).waitFor();
 assert.ok(await profileSave.isEnabled());assert.equal(await page.locator('#bh-business-name').inputValue(),'Fixture updated editable profile');
 profileWriteFail=false;const profileReadback=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/businesses/301/profile-edit');await profileSave.click();await (await profileReadback).finished();
 await page.locator('.bpe-studio').waitFor();await page.getByRole('button',{name:/Business Identity/}).click();
 assert.equal(await page.locator('#bh-business-name').inputValue(),'Fixture updated editable profile');
 assert.equal(await profileSave.isEnabled(),false);
 assert.deepEqual(writes.filter(w=>w.p==='/api/businesses/301').map(w=>w.payload.business_name),['Fixture updated editable profile','Fixture updated editable profile']);
 await page.locator('#bh-business-name').fill('Cancelled profile draft');
 await page.getByRole('button',{name:'Discard',exact:true}).click();
 assert.equal(await page.locator('#bh-business-name').inputValue(),'Fixture updated editable profile');
 assert.equal(await profileSave.isEnabled(),false);
 allowContentWrites=false;
 profileState='delay';
 const delayedProfile=page.waitForRequest(r=>r.url().endsWith('/api/businesses/301/profile-edit'));
 await navigate('/business/301/workspace/profile');await delayedProfile;
 await page.evaluate(()=>window.fixtureNavigate('/business/401/workspace/profile'));
 await page.locator('.bpe-studio').waitFor();
 await page.getByRole('button',{name:/Business Identity/}).click();
 await page.waitForFunction(()=>document.querySelector('#bh-business-name')?.value==='Fixture Property A');
 await page.waitForTimeout(750);assert.equal(await page.locator('#bh-business-name').inputValue(),'Fixture Property A');
 profileState='ready';
 async function checkContentDialogViewport(name){
   await page.evaluate(()=>{document.documentElement.style.fontSize='20px'});
   const panel=page.getByRole('dialog');await panel.waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.dir),'rtl');
   const sizes=await panel.evaluate(el=>({rect:el.getBoundingClientRect().toJSON(),controls:[...el.querySelectorAll('button,input:not([type=checkbox]),select,textarea')].filter(node=>node.getClientRects().length).map(node=>{const r=node.getBoundingClientRect();return [r.width,r.height]})}));
   assert.ok(sizes.rect.left>=-1 && sizes.rect.right<=320.5 && sizes.rect.bottom<=740.5,name+' viewport '+JSON.stringify(sizes.rect));
   assert.ok(sizes.controls.every(([w,h])=>w>=43.9&&h>=43.9), name+' touch controls '+JSON.stringify(sizes.controls));
   const viewport=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,scrollX:window.scrollX,offsetLeft:window.visualViewport?.offsetLeft,offenders:[...document.querySelectorAll('body *')].filter(el=>{const r=el.getBoundingClientRect();return r.width>0&&(r.right>innerWidth+1||r.left<-1)&&getComputedStyle(el).position!=='fixed'}).slice(0,20).map(el=>({tag:el.tagName,cls:typeof el.className==='string'?el.className:'svg',text:el.textContent?.trim().slice(0,32),rect:[el.getBoundingClientRect().left,el.getBoundingClientRect().right]}))}));
   assert.ok(viewport.scroll<=viewport.width,name+' root overflow '+JSON.stringify(viewport));
   assert.equal(await panel.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(17, 24, 39)');

   if(process.env.MERCHANT_SCREENSHOTS)await page.screenshot({path:'/tmp/'+name+'.png'});
   await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});
 }
 await page.setViewportSize({width:320,height:740});await navigate('/business/301/workspace/calendar?lang=ar');
 await page.locator('details.bh-calendar-panel').filter({has:page.locator('.bh-content-hours')}).locator('summary').click();
 await page.locator('.bh-content-hours button').click();await checkContentDialogViewport('business-hours-ar-320');
 assert.ok(await page.locator('.acv-calendar-header .acv-nav-btn').evaluateAll(nodes=>nodes.every(node=>{const r=node.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1&&r.width>=43.9&&r.height>=43.9})));
 await navigate('/business/301/workspace/services?lang=ar');
 await catalog.locator('.bst-service-actions button').first().click();await checkContentDialogViewport('business-service-ar-320');
 await page.setViewportSize({width:1280,height:920});
 for(const hidden of ['tax','goals']){
   await navigate('/business/301/workspace/'+hidden);
   await page.locator('.bh-workspace-navigation').waitFor();
   assert.equal(await page.locator('.bh-tabs button[aria-current=page]').innerText()===(hidden==='tax'?'Tax':'Goals'),false);
   assert.equal(await page.getByRole('heading',{name:'Quarterly Tax Estimates',exact:true}).count(),0);
   assert.equal(await page.getByRole('heading',{name:'Goals',exact:true}).count(),0);
 }
 assert.equal(calls.some(row=>/^\/api\/businesses\/301\/(tax|goals)(?:\/|$)/.test(row.p)),false);
 // Restaurant staff is a mounted Hub room, not a second restaurant scheduler.
 // A local unsaved shift form must reset on a current-tenant switch without
 // touching the shared staff API or changing grants. Reuse the mounted room.
 await navigate('/business/101/workspace/staff');
 const staff=page.locator('.food-restaurant-scheduler');
 await staff.waitFor();
 await staff.locator('select').filter({has:page.locator('option[value="1010"]')}).selectOption('1010');
 await staff.locator('[data-track="ui.34ed3b0a4c.2"]').click();
 await staff.locator('input[type=datetime-local]').first().waitFor();
 await staff.locator('input[type=datetime-local]').first().fill('2026-12-28T09:00');
 await page.evaluate(()=>window.fixtureNavigate('/business/102/workspace/staff'));
 await page.waitForURL('**/business/102/workspace/staff');
 await page.getByText('Fixture Restaurant Other',{exact:true}).first().waitFor();
 await staff.waitFor();
 assert.equal(await staff.locator('input[type=datetime-local]').count(),0,'old tenant unsaved shift must not remain');
 await staff.locator('select').filter({has:page.locator('option[value="1020"]')}).selectOption('1020');
 await staff.locator('[data-track="ui.34ed3b0a4c.2"]').click();
 await staff.locator('input[type=datetime-local]').first().waitFor();
 assert.equal(await staff.locator('input[type=datetime-local]').first().inputValue(),'');
 // Existing shared Hiring component is mounted only under its current grant.
 await page.evaluate(()=>window.fixtureNavigate('/business/102/workspace/hiring'));
 await page.waitForURL('**/business/102/workspace/hiring');
 await page.locator('.ox-careers').first().waitFor();
 await page.waitForFunction(()=>document.querySelector('.ox-careers')?.querySelector('h2'));
 assert.equal(await staff.count(),0);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
 assert.equal(writes.length,6);assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r))}
});
