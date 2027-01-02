const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const postcss=require('postcss');
const tailwind=require('@tailwindcss/postcss');

test('Business Hub invoice safe workflows: read-only roles, honest loading, authoritative detail, accessible dialogs',{timeout:180000},async()=>{
 const root=path.resolve(__dirname,'..');
 const outdir='/tmp/ox-business-hub-workflows-fixture';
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
 const business=(id,name,kind,role='owner')=>({id,business_id:id,user_id:role==='owner'?'fixture-owner':'other-owner',business_name:name,business_kind:kind,currency_code:kind==='restaurant'?'KWD':'USD',setup_status:'active',status:'active',is_owner:role==='owner',role,permissions:role==='owner'?['*']:['business.view','invoices.view'],is_listed:true,restaurant_id:kind==='restaurant'?1:null,restaurant_status:'active',restaurant_discovery_status:'visible',restaurant_accepts_online_orders:true,restaurant_is_accepting_orders_now:true,logo_url:origin+'/logo.svg'});
 const owned=[business(101,'Fixture Tenant Alpha','restaurant'),business(301,'Fixture Service Company','service')],managed=[business(202,'Fixture Managed Company','service','manager')];
 const now='2026-12-27T12:00:00Z';const section=data=>({status:'ok',asOf:now,data});
 const home={scope:{stores:[{locationId:1,name:'Fixture Downtown',timezone:'America/New_York',currencyCode:'KWD'}],assigned:false},sections:{identity:section({restaurantId:1,businessId:101,displayName:'Fixture Tenant Alpha',status:'active',currencyCode:'KWD',timezone:'America/New_York',effectiveRole:'owner'}),kpis:section({businessDate:'2026-12-27',currencyCode:'KWD',salesCents:0,orderCount:0,paidOrderCount:0,avgTicketCents:0,excludedByCurrency:[]}),truth:{status:'unavailable'},queue:{status:'unavailable'},kitchen:{status:'unavailable'},staff:{status:'unavailable'},inventory:{status:'unavailable'},money:{status:'forbidden'},stores:{status:'unavailable'},setup:{status:'unavailable'},support:{status:'unavailable'},exceptions:{status:'unavailable'}}};
 let invoiceFailure=true,matchingFailure=true,detailFailure=true,detailDelay=false,managedWrite=false,managedCredit=false,managedEmpty=false,ownerEmpty=false,ownerInvoiceDelay=false;
 let browser,listFail=false,portfolioFail=false,managedFail=false,ownedFail=false,emptyMerchant=false,emptyPortfolio=false,slowMerchant=false,homeFail=false,reportsFail=false,hubSalesFail=false;
 const calls=[],writes=[],errors=[];
 const paymentWrites=[];
 let payment={payment_review_version:'1.1'},stalePayment=false;
 try{
 browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1280,height:920}});page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url()),p=url.pathname,m=request.method();
  if(url.origin!==origin)return route.abort();
  if(!p.startsWith('/api/'))return route.continue();
  calls.push({p,m});
  if(m==='POST' && ['/api/businesses/301/invoices/sent/pay/proof','/api/businesses/301/invoices/sent/pay'].includes(p)){
    const body=request.postDataJSON();
    paymentWrites.push({p,body});
    if(stalePayment)return route.fulfill({status:409,json:{code:'invoice_review_changed'}});
    const invoice={id:'sent',business_id:301,currency_code:'USD',status:'sent',total:'24.68',amount_paid:'0.00'};
    if(p.endsWith('/proof')){
      payment={payment_review_version:'1.2',payment_proof_reference:body.paymentProofReference,
        payment_proof_attachment:body.paymentProofAttachment,payment_proof_submitted_by:'fixture-owner',
        payment_proof_submitted_at:'2026-12-29T06:30:00Z',payment_proof_binding_id:'00000000-0000-4000-8000-000000000001',
        payment_proof_amount_minor:String(Math.round(Number(body.amount)*100)),payment_proof_previous_paid_minor:'0',
        payment_proof_total_minor:'2468',payment_proof_currency_code:'USD',payment_proof_currency_minor_units:2};
      return route.fulfill({json:{invoice:{...invoice,...payment},pendingApproval:true}});
    }
    return route.fulfill({json:{invoice:{...invoice,...payment,mark_paid_confirmed_by:'fixture-owner',amount_paid:body.amount,status:'partial'}}});
  }
  if(m==='PUT' && /^\/api\/businesses\/301\/invoices\/(draft|sent)$/.test(p)){writes.push({p,m,body:request.postDataJSON()});return route.fulfill({json:{invoice:{id:p.split('/').pop()}}});}
  if(m!=='GET'){writes.push({p,m});return route.fulfill({status:403,json:{error:'Unexpected write in visual fixture'}})}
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
  if(p==='/api/businesses/managed')return managedFail?fail():json({businesses:managed.map(b=>({...b,permissions:managedWrite?['business.view','invoices.view','invoices.create']:managedCredit?['business.view','payments.view','credit.view']:['business.view','payments.view']}))});
  if(p==='/api/businesses/202')return json({business:managed[0]});
  if(p==='/api/businesses/101')return json({business:owned[0]});
  if(p==='/api/businesses/301')return json({business:owned[1]});
  if(p==='/api/businesses/attention')return json({totals:{total:0,affectedBusinesses:0},partialFailures:[]});
  if(p==='/api/businesses/invitations')return json({invitations:[]});
  if(p==='/api/businesses/301/credit-revenue'){const next=url.searchParams.get('offset')==='100';return json({businessId:'301',participants:[{participantId:'fixture',participantType:'business',status:'active'}],partners:[{partnerId:'10',settlementCurrencyCode:'JPY'},{partnerId:'11',settlementCurrencyCode:'KWD'}],settlements:next?[{id:'s3',currencyCode:'JPY',grossCents:7,netCents:6,periodStart:'2025-01-01',periodEnd:'2025-01-31',status:'paid'}]:[{id:'s1',currencyCode:'JPY',grossCents:1234,netCents:1200,periodStart:'2026-01-01',periodEnd:'2026-01-31',status:'paid'},{id:'s2',currencyCode:'KWD',grossCents:4567,netCents:4500,periodStart:'2026-01-01',periodEnd:'2026-01-31',status:'paid'}],totals:null,totalsScope:'all_business_settlements',totalsByCurrency:[{currencyCode:'JPY',receivedGrossCents:'1234',paidNetCents:'1200',pendingNetCents:'0',reversedNetCents:'0'},{currencyCode:'KWD',receivedGrossCents:'4567',paidNetCents:'4500',pendingNetCents:'0',reversedNetCents:'0'}],pagination:{limit:100,offset:next?100:0,hasMore:!next,nextOffset:next?null:100}});}
  const row=(id,status='draft',extra={})=>({id,invoice_number:'FIXTURE-'+id.toUpperCase(),client_name:'Fixture '+id,status,due_date:'2026-12-29T00:00:00Z',total:'24.68',amount_paid:'0.00',currency_code:'USD',currencyMinorUnits:2,sent_at:status==='draft'?null:'2026-12-27T00:00:00Z',...extra});
  const summary={draft:2,sent:1,paid:1,overdue:0,outstandingByCurrency:[{currency_code:'USD',outstanding_total:'24.68'}]};
  const pageData=rows=>({invoices:rows,summary:{...summary,...(rows.length?{}:{draft:0,sent:0,paid:0,overdue:0,outstandingByCurrency:[]})},pagination:{offset:0,limit:50,hasMore:false,nextOffset:null}});
  if(p==='/api/businesses/202/credit-revenue')return json({businessId:'202',participants:[],partners:[],settlements:[],totalsByCurrency:[],totalsScope:'all_business_settlements',pagination:{offset:0,limit:100,hasMore:false}});
  if(p==='/api/businesses/202/credit-topups')return json({topups:[{id:'read-funded',recipientCustomerId:'fixture-reader',amountCents:1234,currencyCode:'JPY',status:'pending'}],pagination:{offset:0,limit:20,hasMore:false}});
  if(p==='/api/businesses/202/invoices')return json(pageData(managedEmpty?[]:[row('reader')]));
  if(p==='/api/businesses/202/invoices/reader/payments')return matchingFailure?fail():json({invoice:{id:'reader',status:'draft',currencyCode:'USD',amountPaid:0},payments:[{id:'match1',paymentType:'manual_reference',paymentReference:'Fixture read link',amount:10,currencyCode:'USD'}],linkedTotal:10,remaining:14.68,fullyMatched:false,matchingAmountsAvailable:true});
  if(p==='/api/businesses/301/invoices'){if(ownerInvoiceDelay)await new Promise(r=>setTimeout(r,750));return invoiceFailure?fail():json(pageData(ownerEmpty?[]:[row('draft'),row('sent','sent'),row('paid','paid'),row('retained','draft',{sent_at:'2026-12-27T00:00:00Z'})]));}
  if(/^\/api\/businesses\/(301|202)\/invoices\/(draft|sent|reader)$/.test(p)){
    const id=p.split('/').pop(),biz=p.split('/')[3];if(detailDelay)await new Promise(r=>setTimeout(r,typeof detailDelay==='number'?detailDelay:750));if(detailFailure)return fail();
    const inv=row(id,id==='sent'?'sent':'draft',{business_id:biz,payment_review_version:'draft.1',updated_at:'2026-12-27T00:00:00Z',invoice_tax_rate:'0.00',notes:'Fixture note',line_items:[{description:'Authoritative first line',quantity:2,unit_price:12.34,type:'item',amount:24.68},{description:'Authoritative discount',quantity:1,unit_price:1,type:'discount',amount:1}]});
    return json({invoice:id==='sent'?{...inv,...payment}:inv});
  }
  if(p==='/api/businesses/301/credit-topups'){const next=url.searchParams.get('offset')==='20';return json({topups:next?[{id:'fixture-topup-old',recipientCustomerId:'fixture-owner',currencyCode:'JPY',amountCents:17,status:'pending'}]:[{id:'fixture-topup-1',recipientCustomerId:'fixture-owner',currencyCode:'JPY',amountCents:1234,status:'pending'},{id:'fixture-topup-2',recipientCustomerId:'fixture-owner',currencyCode:'KWD',amountCents:4567,status:'pending'},{id:'fixture-iqd',recipientCustomerId:'fixture-owner',currencyCode:'IQD',currencyMinorUnits:3,amountCents:1234,status:'pending'},{id:'fixture-aed',recipientCustomerId:'fixture-owner',currencyCode:'AED',currencyMinorUnits:2,amountCents:1234,status:'pending'},{id:'fixture-vuv',recipientCustomerId:'fixture-owner',currencyCode:'VUV',currencyMinorUnits:0,amountCents:1234,status:'pending'},{id:'fixture-topup-3',recipientCustomerId:'fixture-owner',currencyCode:null,amountCents:5000,status:'pending'}],pagination:{limit:20,offset:next?20:0,hasMore:!next,nextOffset:next?null:20}});}
  if(p.endsWith('/memberships'))return json({data:[{id:'fixture-member',user_id:'fixture-owner',user_email:'fixture@example.test',role:'employee',status:'active'}]});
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



 await navigate('/business-hub?biz=202&tab=invoices');
 const reader=page.getByText('FIXTURE-READER',{exact:true});
 await reader.waitFor();
 assert.equal(await page.getByRole('button',{name:'+ New Invoice',exact:true}).count(),0);
 for(const action of ['Edit','Send','Mark Paid','Delete'])assert.equal(await reader.locator('..').getByRole('button',{name:action,exact:true}).count(),0);
 await reader.locator('..').getByRole('button',{name:'Matched payments',exact:true}).click();
 await page.locator('.bh-invpay-panel').getByRole('alert').waitFor();
 assert.equal(await page.locator('.bh-invpay-form').count(),0);
 matchingFailure=false;
 await page.locator('.bh-invpay-panel').getByRole('button',{name:'Retry',exact:true}).click();
 await page.getByText('Fixture read link',{exact:true}).waitFor();
 assert.equal(await page.locator('.bh-invpay-form').count(),0);
 assert.equal(await page.locator('.bh-invpay-panel').getByRole('button',{name:/unlink/i}).count(),0);
 managedEmpty=true;await navigate('/business/202/workspace/invoices');
 await page.getByText('No invoices yet.',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'+ New Invoice',exact:true}).count(),0);
 managedEmpty=false;
 managedCredit=true;
 await navigate('/business/202/workspace/credit');
 await page.getByText('Funded Credit',{exact:true}).waitFor();
 await page.getByText('¥1,234',{exact:true}).waitFor();
 assert.equal(await page.getByTestId('wallet-topup').count(),0);
 assert.equal(await page.getByText('Credit revenue',{exact:true}).count(),1);
 managedCredit=false;
 await navigate('/business/202/workspace/credit');
 await page.locator('#bh-workspace-scope').waitFor();
 assert.equal(await page.getByText('Funded Credit',{exact:true}).count(),0);
 assert.equal(await page.getByTestId('wallet-topup').count(),0);

 await navigate('/business/301/workspace/invoices');
 await page.getByText('This section could not load. Nothing was removed; try again.',{exact:true}).waitFor();
 assert.equal(await page.getByText('No invoices yet.',{exact:true}).count(),0);
 assert.equal(await page.locator('.bh-kpi-grid').count(),0);
 invoiceFailure=false;
 await page.getByRole('button',{name:'Retry',exact:true}).click();
 const draft=page.getByText('FIXTURE-DRAFT',{exact:true}).locator('..');await draft.waitFor();
 const retained=page.getByText('FIXTURE-RETAINED',{exact:true}).locator('..');
 assert.equal(await retained.getByRole('button',{name:'Delete',exact:true}).count(),0);
 const paid=page.getByText('FIXTURE-PAID',{exact:true}).locator('..');
 assert.equal(await paid.getByRole('button',{name:'Edit',exact:true}).count(),0);
 assert.equal(await paid.getByRole('button',{name:'Mark Paid',exact:true}).count(),0);
 const edit=draft.getByRole('button',{name:'Edit',exact:true});
 await edit.click();
 await page.getByRole('dialog').getByRole('alert').waitFor();
 detailFailure=false;
 await page.getByRole('dialog').getByRole('button',{name:'Retry',exact:true}).click();
 let dialog=page.getByRole('dialog',{name:'Edit Invoice',exact:true});
 await dialog.waitFor();
 const actualLines=await dialog.getByLabel('Description',{exact:true}).evaluateAll(els=>els.map(e=>e.value));
 assert.deepEqual(actualLines,['Authoritative first line','Authoritative discount']);
 assert.equal(await dialog.evaluate(el=>el.contains(document.activeElement)),true);
 await page.keyboard.press('Shift+Tab');
 assert.equal(await page.evaluate(()=>document.activeElement.textContent.trim()),'Save Changes');
 await page.keyboard.press('Tab');
 assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'Close');
 await page.keyboard.press('Tab');
 assert.equal(await page.evaluate(()=>document.activeElement.id),'bh-invoice-client');
 await dialog.locator('#bh-invoice-client').fill('Changed fixture name');
 await page.keyboard.press('Escape');
 await page.getByRole('alertdialog').waitFor();
 await page.getByRole('alertdialog').getByRole('button',{name:'Keep editing',exact:true}).click();
 assert.equal(await dialog.locator('#bh-invoice-client').inputValue(),'Changed fixture name');
 await dialog.getByRole('button',{name:'Save Changes',exact:true}).click();
 await dialog.waitFor({state:'hidden'});await draft.waitFor();
 assert.equal(writes.length,1);
 assert.equal(writes[0].body.client_name,'Changed fixture name');
 assert.equal('line_items' in writes[0].body,false);
 assert.equal('invoice_tax_rate' in writes[0].body,false);
 assert.equal('status' in writes[0].body,false);assert.equal(writes[0].body.expected_edit_version,'draft.1');assert.equal(writes[0].body.expected_updated_at,'2026-12-27T00:00:00Z');

 await edit.click();await dialog.waitFor();
 await dialog.getByLabel('Description',{exact:true}).first().fill('Changed authoritative line');
 await dialog.getByRole('button',{name:'Save Changes',exact:true}).click();await dialog.waitFor({state:'hidden'});await draft.waitFor();
 assert.equal(writes.length,2);assert.equal(writes[1].body.line_items.length,2);
 assert.deepEqual(writes[1].body.line_items,[{description:'Changed authoritative line',quantity:2,unit_price:12.34,type:'item'},{description:'Authoritative discount',quantity:1,unit_price:1,type:'discount'}]);
 const sent=page.getByText('FIXTURE-SENT',{exact:true}).locator('..');
 await sent.getByRole('button',{name:'Edit',exact:true}).click();await dialog.waitFor();
 assert.equal(await dialog.getByLabel('Description',{exact:true}).count(),0);
 await dialog.locator('#bh-invoice-client').fill('Sent metadata only');
 await dialog.getByRole('button',{name:'Save Changes',exact:true}).click();await dialog.waitFor({state:'hidden'});await sent.waitFor();
 assert.deepEqual(Object.keys(writes[2].body).sort(),['client_company','client_email','client_name','due_date','expected_edit_version','expected_updated_at','notes']);
 assert.equal(writes[2].body.client_name,'Sent metadata only');assert.equal(writes[2].body.expected_edit_version,'1.1');

 // A proof is a pending request. Only a different finance member can
 // confirm the reviewed version, and retries must reread that version.
 const reviewButton=sent.getByRole('button',{name:'Mark Paid',exact:true});
 const review=page.getByRole('dialog',{name:'Review payment',exact:true});
 await reviewButton.click();await review.waitFor();
 const received=review.locator('#bh-invoice-amount');
 assert.equal(await received.inputValue(),'24.68');
 await review.getByRole('button',{name:'Submit proof'}).click();
 await review.getByRole('alert').waitFor();
 assert.equal(paymentWrites.length,0);
 await review.locator('#bh-invoice-proof').fill(' SYN-123 ');
 await review.locator('#bh-invoice-attachment').fill('Synthetic receipt');
 for(const invalid of ['0','5.005','25','1e1','']){
   await received.fill(invalid);await review.getByRole('button',{name:'Submit proof'}).click();
   await review.getByRole('alert').waitFor();
 }
 assert.equal(paymentWrites.length,0);
 await received.fill('5,00');
 await review.getByRole('button',{name:'Submit proof'}).click();await review.waitFor({state:'hidden'});
 assert.deepEqual(paymentWrites,[{p:'/api/businesses/301/invoices/sent/pay/proof',body:{
   expectedPaymentVersion:'1.1',amount:'5.00',paymentProofReference:'SYN-123',paymentProofAttachment:'Synthetic receipt'}}]);
 await reviewButton.click();await review.getByRole('status').waitFor();
 assert.equal(await review.getByRole('button',{name:'Confirm payment'}).count(),0);
 assert.equal(await received.inputValue(),'5.00');
 assert.equal(await received.getAttribute('readonly'),'');
 await page.keyboard.press('Escape');await review.waitFor({state:'hidden'});
 payment.payment_proof_submitted_by='other-finance-member';
 await reviewButton.click();await review.getByText('Synthetic receipt',{exact:true}).waitFor();
 const confirm=review.getByRole('button',{name:'Confirm payment',exact:true});
 assert.equal(await received.inputValue(),'5.00');
 assert.equal(await received.getAttribute('readonly'),'');
 stalePayment=true;
 await confirm.click();
 await review.getByRole('button',{name:'Retry',exact:true}).waitFor();
 assert.equal(await confirm.count(),0);
 stalePayment=false;payment.payment_review_version='1.3';payment.payment_proof_reference='REVISED';
 await review.getByRole('button',{name:'Retry',exact:true}).click();
 await review.getByText('REVISED',{exact:true}).waitFor();
 assert.equal(await received.inputValue(),'5.00');
 await confirm.click();await review.waitFor({state:'hidden'});
 assert.deepEqual(paymentWrites.slice(1),['1.2','1.3'].map(expectedPaymentVersion=>({
   p:'/api/businesses/301/invoices/sent/pay',body:{expectedPaymentVersion,amount:'5.00'}})));
 payment={payment_review_version:'1.4',status:'paid'};
 await reviewButton.click();await review.getByRole('status').waitFor();
 assert.equal(await confirm.count(),0);
 assert.equal(await review.locator('#bh-invoice-proof').count(),0);
 await page.keyboard.press('Escape');await review.waitFor({state:'hidden'});
 payment={payment_review_version:'1.5',business_id:202,payment_proof_reference:'WRONG BUSINESS',payment_proof_submitted_by:'other'};
 await reviewButton.click();await review.getByRole('button',{name:'Retry',exact:true}).waitFor();
 assert.equal(await review.getByText('WRONG BUSINESS',{exact:true}).count(),0);
 assert.equal(await confirm.count(),0);
 payment={payment_review_version:'1.6',amount_paid:'5.00',status:'partial',payment_proof_reference:'OLD UNBOUND',payment_proof_submitted_by:'other'};
 await review.getByRole('button',{name:'Retry',exact:true}).click();
 await received.waitFor();assert.equal(await received.inputValue(),'19.68');
 assert.equal(await confirm.count(),0); // historical proof requires fresh amount-bound submission
 await page.keyboard.press('Escape');await review.waitFor({state:'hidden'});
 payment={payment_review_version:'1.7'};

 // Clean and dirty exits restore focus and cannot write.
 await page.getByRole('button',{name:'+ New Invoice',exact:true}).click();
 let newDialog=page.getByRole('dialog',{name:'New Invoice',exact:true});await newDialog.waitFor();
 await page.keyboard.press('Escape');await newDialog.waitFor({state:'hidden'});
 assert.equal(await page.evaluate(()=>document.activeElement.textContent.trim()),'+ New Invoice');
 await page.getByRole('button',{name:'+ New Invoice',exact:true}).click();await newDialog.waitFor();
 await page.locator('.bh-workspace-dialog').click({position:{x:5,y:5}});
 await newDialog.waitFor({state:'hidden'});
 await page.getByRole('button',{name:'+ New Invoice',exact:true}).click();await newDialog.waitFor();
 await newDialog.locator('#bh-invoice-client').fill('Unsaved fixture');
 await newDialog.getByRole('button',{name:'Close',exact:true}).click();
 await page.getByRole('alertdialog').getByRole('button',{name:'Discard changes',exact:true}).click();
 await newDialog.waitFor({state:'hidden'});
 assert.equal(writes.length,3);

 // The loading dialog now offers both Close and Cancel. Verify the exact
 // keyboard cycle in a controlled, delayed synthetic detail request.
 detailDelay=3000;
 await edit.click();
 const loading=page.getByRole('dialog',{name:'Loading workspace…',exact:true});
 await loading.waitFor();
 const loadingCancel=loading.getByRole('button',{name:'Cancel',exact:true});
 const loadingClose=loading.getByRole('button',{name:'Close',exact:true});
 await loadingCancel.focus();
 await page.keyboard.press('Tab');assert.equal(await loadingClose.evaluate(el=>el===document.activeElement),true);
 await page.keyboard.press('Tab');assert.equal(await loadingCancel.evaluate(el=>el===document.activeElement),true);
 await page.keyboard.press('Shift+Tab');assert.equal(await loadingClose.evaluate(el=>el===document.activeElement),true);
 await page.keyboard.press('Escape');await loading.waitFor({state:'hidden'});
 // Clean backdrop click closes without activating the underlying workspace.
 await page.getByRole('button',{name:'+ New Invoice',exact:true}).click();
 const backdropDialog=page.getByRole('dialog',{name:'New Invoice',exact:true});await backdropDialog.waitFor();
 const backdropBounds=await backdropDialog.boundingBox();assert.ok(backdropBounds.x>5&&backdropBounds.y>5);
 await page.mouse.click(5,5);await backdropDialog.waitFor({state:'hidden'});
 assert.equal(writes.length,3);

 // Explicit route switch while authoritative detail is in flight.
 detailDelay=true;
 await edit.click();await page.getByRole('dialog').waitFor();
 await page.evaluate(()=>window.fixtureNavigate('/business/202/workspace/invoices'));
 await reader.waitFor();
 await page.waitForTimeout(900);
 assert.equal(await page.getByRole('dialog').count(),0);assert.equal(await page.getByText('FIXTURE-DRAFT',{exact:true}).count(),0);
 assert.equal(writes.length,3);
 // Delayed list belongs to the old tenant; no stale data may render.
 ownerInvoiceDelay=true;
 const listRequest=page.waitForRequest(req=>new URL(req.url()).pathname==='/api/businesses/301/invoices');
 await page.evaluate(()=>window.fixtureNavigate('/business/301/workspace/invoices'));await listRequest;
 await page.evaluate(()=>window.fixtureNavigate('/business/202/workspace/invoices'));await reader.waitFor();
 await page.waitForTimeout(900);
 assert.equal(await page.getByText('FIXTURE-DRAFT',{exact:true}).count(),0);
 ownerInvoiceDelay=false;
 // Same-tenant grant downgrade invalidates in-flight detail and closes controls.
 managedWrite=true;await navigate('/business/202/workspace/invoices');await reader.waitFor();
 await reader.locator('..').getByRole('button',{name:'Edit',exact:true}).click();await page.getByRole('dialog').waitFor();
 managedWrite=false;
 await page.evaluate(()=>window.dispatchEvent(new Event('oxsteed:access-changed')));
 await reader.waitFor();
 await page.waitForTimeout(900);
 assert.equal(await page.getByRole('button',{name:'Edit',exact:true}).count(),0);
 assert.equal(await page.getByRole('dialog').count(),0);
 detailDelay=false;

 // Mobile/RTL and synthetic keyboard viewport resize; no real keyboard automation.
 await page.setViewportSize({width:390,height:780});
 await navigate('/business/301/workspace/invoices?lang=ar');
 await page.locator('.bh-card-header .bh-btn.primary').first().click();
 const mobileDialog=page.getByRole('dialog');await mobileDialog.waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.dir),'rtl');
 const viewport=await page.evaluate(()=>{const v=new EventTarget();Object.assign(v,{height:410,width:390,offsetTop:100,offsetLeft:0});Object.defineProperty(window,'visualViewport',{configurable:true,value:v});window.fixtureViewport=v;return true});
 assert.equal(viewport,true);
 // Toggle a fresh dialog so it subscribes to the synthetic viewport.
 await page.keyboard.press('Escape');await mobileDialog.waitFor({state:'hidden'});
 await page.locator('.bh-card-header .bh-btn.primary').first().click();await mobileDialog.waitFor();
 await page.evaluate(()=>{window.fixtureViewport.height=360;window.fixtureViewport.offsetTop=110;window.fixtureViewport.dispatchEvent(new Event('resize'));});
 const bounds=await page.locator('.bh-workspace-dialog').evaluate(el=>({top:el.getBoundingClientRect().top,bottom:el.getBoundingClientRect().bottom,height:el.getBoundingClientRect().height,scroll:document.documentElement.scrollWidth,width:document.documentElement.clientWidth}));
 assert.ok(Math.abs(bounds.top-110)<2 && Math.abs(bounds.height-360)<2,JSON.stringify(bounds));
 assert.ok(bounds.scroll<=bounds.width,JSON.stringify(bounds));
 const undersized=await mobileDialog.locator('button:visible,input:visible,textarea:visible,select:visible').evaluateAll(els=>els.map(e=>({w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height})).filter(r=>r.w<43.9||r.h<43.9));
 assert.deepEqual(undersized,[]);
 await page.keyboard.press('Escape');await mobileDialog.waitFor({state:'hidden'});
 await page.setViewportSize({width:320,height:740});
 await page.evaluate(()=>{window.fixtureViewport.width=320;});
 await page.locator('.bh-card-header .bh-btn.primary').first().click();await mobileDialog.waitFor();
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth));
 const small320=await mobileDialog.locator('button:visible,input:visible,textarea:visible,select:visible').evaluateAll(els=>els.map(e=>({w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height})).filter(r=>r.w<43.9||r.h<43.9));
 assert.deepEqual(small320,[]);
 await page.keyboard.press('Escape');await mobileDialog.waitFor({state:'hidden'});
 assert.equal(writes.length,3);assert.equal(paymentWrites.length,3);assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r))}
});
