const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const postcss=require('postcss');
const tailwind=require('@tailwindcss/postcss');

test('Business Hub scoped CRM, product inventory and quote workflows',{timeout:180000},async()=>{
 const root=path.resolve(__dirname,'..');
 const outdir='/tmp/ox-bh-commerce-rooms-fixture';
 const bundle=await build({
 stdin:{resolveDir:root,loader:'jsx',contents:`
 import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{BrowserRouter,Routes,Route,useNavigate}from'react-router-dom';import i18n from'i18next';import{I18nextProvider}from'react-i18next';import{AuthContext}from'./src/context/AuthContext';
 import Hub from './src/pages/BusinessHubPage';
 const lang=new URLSearchParams(location.search).get('lang')||'en';document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.dataset.theme=lang==='ar'?'dark':'light';document.documentElement.classList.toggle('dark',lang==='ar');document.documentElement.classList.toggle('light',lang!=='ar');sessionStorage.setItem('ox.food.onboarding.dismissed','1');
 const user={id:'fixture-owner',role:'customer',email:'fixture@example.test',country:'US',preferred_currency:'USD'};
 function NavigateProbe(){const navigate=useNavigate();window.fixtureNavigate=navigate;return null}
 function Fixture(){const[current,setCurrent]=useState(user);window.fixtureUser=setCurrent;return <AuthContext.Provider value={{user:current,loading:false}}><BrowserRouter><NavigateProbe/><Routes><Route path="/business-hub" element={<Hub/>}/><Route path="/business/:businessId/workspace" element={<Hub/>}/><Route path="/business/:businessId/workspace/:tab" element={<Hub/>}/></Routes></BrowserRouter></AuthContext.Provider>}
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
 const biz=(id,name,role='owner')=>({id,user_id:role==='owner'?'fixture-owner':'other-owner',business_name:name,business_kind:'service',setup_status:'active',status:'active',is_owner:role==='owner',role,permissions:role==='owner'?['*']:['business.view','customers.view_assigned','customers.edit_notes','quotes.send'],is_listed:true});
 const owned=[biz(301,'Fixture Merchant'),biz(401,'Fixture Other Merchant')],managed=[biz(202,'Fixture Assigned CRM','representative')];
 const client=(id,display_name)=>({id,display_name,email:'fixture@example.test',status:'active',total_jobs:1,lifetime_value_cents:1200,tags:[],internal_notes:'Initial note'});
 let crmRows=[client('c1','Fixture Client Alpha'),client('c2','Fixture Client Beta')];
 let productRows=[{id:'p1',name:'Fixture Product Alpha',sku:'ALPHA',category:'Fixture',price:'12.00',currencyCode:'USD',inventorySource:'catalog',isActive:true,editVersion:'1',availableStock:4,totalStock:4,variants:[{id:'v1',name:'Fixture Variant',sku:'V1',stock:4,reorderLevel:5}]}];
 let quoteRows=[{id:'q1',title:'Fixture Draft Quote',client_name:'Fixture Client',status:'draft',currency_code:'USD',total_cents:2400,tax_rate:0,line_items:[{description:'Fixture line',quantity:2,unit_price_cents:1200}]},{id:'q2',title:'Fixture Sent Quote',client_name:'Fixture Client',status:'sent',currency_code:'USD',total_cents:1000,tokenOnFile:true}];
 let crmState='error',filterState='ready',productState='error',alertsState='error',historyState='error',quoteState='error';
 let crmFail=true,productFail=true,variantFail=true,quoteFail=true;
 const writes=[],errors=[],calls=[];let browser;
 try{
 browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1280,height:920}});page.setDefaultTimeout(20000);page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),p=url.pathname,m=req.method();
  if(url.origin!==origin)return route.abort();
  if(!p.startsWith('/api/'))return route.continue();
  calls.push({p,m,query:url.search});
  const fail=msg=>route.fulfill({status:503,json:{error:msg||'Fixture unavailable',message:msg||'Fixture unavailable'}});
  const json=data=>route.fulfill({json:data});
  if(m!=='GET'){
   const payload=req.postDataJSON();writes.push({p,m,payload});
   if(m==='PUT'&&p==='/api/businesses/301/clients/c1'){
    if(crmFail)return fail('Fixture client save failed');
    crmRows=crmRows.map(row=>row.id==='c1'?{...row,...payload}:row);return json({client:crmRows[0]});
   }
   if(m==='PUT'&&p==='/api/businesses/202/clients/assigned'){
    return json({client:{...client('assigned','Fixture assigned client'),...payload}});
   }
   if(m==='POST'&&p==='/api/businesses/301/products'){
    if(productFail)return fail('Fixture product create failed');
    const row={id:'p2',...payload,inventorySource:'catalog',isActive:true,availableStock:0,totalStock:0,variants:[]};productRows=[row,...productRows];return json({data:row});
   }
   if(m==='POST'&&p==='/api/businesses/301/products/p1/variants'){
    if(variantFail)return fail('Fixture variant create failed');
    productRows=productRows.map(row=>row.id==='p1'?{...row,availableStock:row.availableStock+payload.stock,totalStock:row.totalStock+payload.stock,variants:[...row.variants,{id:'v2',name:payload.variantName,sku:payload.sku,stock:payload.stock,reorderLevel:payload.reorderLevel}]}:row);
    return json({data:{id:'v2'}});
   }
   if(m==='PUT'&&p==='/api/businesses/301/quotes/q1'){
    if(quoteFail)return fail('Fixture quote save failed');
    quoteRows=quoteRows.map(row=>row.id==='q1'?{...row,...payload}:row);return json({quote:quoteRows[0]});
   }
   if(m==='POST'&&p==='/api/businesses/301/quotes/approved-q/convert'){
    quoteRows=quoteRows.map(row=>row.id==='approved-q'?{...row,status:'converted',invoice_id:71}:row);
    return json({id:71,business_id:301,currency_code:'USD'});
   }
   if(m==='POST'&&p==='/api/businesses/301/quotes'){
    quoteRows=[{id:'q3',status:'draft',currency_code:'USD',total_cents:500,...payload},...quoteRows];return json({quote:quoteRows[0]});
   }
   return route.fulfill({status:403,json:{error:'No unapproved fixture writes'}});
  }
  if(p==='/api/businesses')return json({businesses:owned});
  if(p==='/api/businesses/managed')return json({businesses:managed});
  if(['/api/businesses/301','/api/businesses/401','/api/businesses/202'].includes(p))return json({business:[...owned,...managed].find(row=>String(row.id)===p.split('/').at(-1))});
  if(p==='/api/businesses/attention')return json({totals:{total:0,affectedBusinesses:0},partialFailures:[]});
  if(p==='/api/businesses/301/clients'){
   if(crmState==='error')return fail();
   if(crmState==='malformed')return json({unexpected:true});
   const query=url.searchParams.get('search');if(query==='slow')await new Promise(r=>setTimeout(r,650));
   if(query==='slow')return json({clients:[client('old','Fixture late search')],total:1});
   if(query==='none'||url.searchParams.get('status')==='lead')return json({clients:[],total:0});
   return json({clients:crmRows,total:crmRows.length});
  }
  if(p==='/api/businesses/401/clients')return json({clients:[client('other','Fixture Other Tenant Client')],total:1});
  if(p==='/api/businesses/202/clients')return json({clients:[{...client('assigned','Fixture assigned client'),customer_id:'fixture-link'}],total:1});
  if(p==='/api/businesses/301/products'){
   if(productState==='error')return fail();
   if(productState==='malformed')return json({unexpected:true});
   return json({data:productRows,total:productRows.length});
  }
  if(p==='/api/businesses/301/products/alerts/low-stock'){
   if(alertsState==='error')return fail();return json({data:[{variantId:'v1',productId:'p1',productName:'Fixture Product Alpha',variantName:'Fixture Variant',sku:'V1',currentStock:4,reorderLevel:5}]});
  }
  if(p==='/api/businesses/301/products/p1')return json({data:productRows.find(row=>row.id==='p1')});
  if(p==='/api/businesses/301/products/p1/stock-history'){
   if(historyState==='error')return fail();
   if(historyState==='malformed')return json({unexpected:true});
   return json({data:[{id:'h1',variantName:'Fixture Variant',sku:'V1',changeType:'initial',quantityChange:4,reason:'Synthetic stock history',createdAt:'2026-12-27T12:00:00Z'}]});
  }
  if(p==='/api/businesses/401/products')return json({data:[{id:'other-product',name:'Fixture Other Tenant Product',category:'Fixture',sku:'OTHER',price:3,currencyCode:'USD',inventorySource:'catalog',availableStock:1,totalStock:1,variants:[]}],total:1});
  if(p==='/api/businesses/401/products/alerts/low-stock')return json({data:[]});
  if(p==='/api/businesses/301/quotes'){
   if(quoteState==='error')return fail();
   if(quoteState==='malformed')return json({unexpected:true});
   const query=url.searchParams.get('search')?.toLowerCase();
   const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||20);
   const filtered=query?quoteRows.filter(row=>row.title.toLowerCase().includes(query)):quoteRows;
   return json({quotes:filtered.slice(offset,offset+limit),newQuoteCurrency:'USD',total:filtered.length});
  }
  if(p==='/api/businesses/202/quotes')return json({quotes:[{id:'assigned-q',title:'Fixture Sales Quote',client_name:'Fixture',status:'draft',currency_code:'USD',total_cents:1000}],newQuoteCurrency:'USD',total:1});
  if(p==='/api/businesses/301/invoices/71')return json({invoice:{id:71,business_id:301,client_name:'Fixture Client',invoice_number:'INV-FIXTURE-71',currency_code:'USD',total:12,status:'draft',line_items:[{description:'Fixture approved service',quantity:1}]}});
  if(p==='/api/businesses/401/quotes')return json({quotes:[{id:'other-quote',title:'Fixture Other Tenant Quote',client_name:'Other',status:'draft',currency_code:'USD',total_cents:300,line_items:[]}],newQuoteCurrency:'USD',total:1});
  if(p==='/api/businesses/301/quote-standards')return json({defaults:{terms:'Fixture terms',version:1},templates:[]});
  if(p.endsWith('/operations-summary'))return json({data:{timezone:'America/New_York',partial:false,sections:{},tasks:[],canViewAnalytics:true}});
  if(p.endsWith('/analytics'))return json({analytics:{open_jobs:0,unread_messages:0,member_count:1}});
  if(p.endsWith('/invitations'))return json({invitations:[]});
  return fail();
 });
 const navigate=path=>page.goto(origin+path);
 const errorMessage=()=>page.getByText('This section could not load. Nothing was removed; try again.',{exact:true});
 const retry=()=>page.getByRole('button',{name:'Retry',exact:true});
 const assertDialogViewport=async(name)=>{
  const dialog=page.getByRole('dialog');await dialog.waitFor();
  const result=await dialog.evaluate(el=>({rect:el.getBoundingClientRect().toJSON(),controls:[...el.querySelectorAll('button,input:not([type=file]):not([type=checkbox]),select,textarea')].filter(node=>node.getClientRects().length).map(node=>({text:node.textContent?.trim().slice(0,22),w:node.getBoundingClientRect().width,h:node.getBoundingClientRect().height})),bg:getComputedStyle(el).backgroundColor}));
  assert.ok(result.rect.left>=-1&&result.rect.right<=page.viewportSize().width+1,name+' dialog bound '+JSON.stringify(result.rect));
  assert.ok(result.controls.every(row=>row.w>=43.9&&row.h>=43.9),name+' touch controls '+JSON.stringify(result.controls));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth),name+' root overflow');
  assert.equal(await dialog.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(17, 24, 39)');
  if(process.env.MERCHANT_SCREENSHOTS)await page.screenshot({path:'/tmp/'+name+'.png'});
 };
 // CRM primary error/malformed cannot masquerade as an empty client list.
 await navigate('/business/301/workspace/clients');await errorMessage().waitFor();assert.equal(await page.locator('.bct-summary,.bct-card').count(),0);
 crmState='malformed';await retry().click();await errorMessage().waitFor();assert.equal(await page.locator('.bct-summary').count(),0);
 crmState='ready';await retry().click();await page.getByText('Fixture Client Alpha',{exact:true}).waitFor();
 const search=page.getByRole('combobox',{name:'Search by name, email, phone, or tags',exact:true});
 const pendingSearch=page.waitForRequest(r=>new URL(r.url()).searchParams.get('search')==='slow');
 await search.fill('slow');await pendingSearch;await search.fill('none');
 await page.locator('.bct-empty').waitFor();await page.waitForTimeout(750);assert.equal(await page.getByText('Fixture late search',{exact:true}).count(),0);
 await search.fill('');await page.getByText('Fixture Client Alpha',{exact:true}).waitFor();
 await page.locator('.bct-controls .bct-status-pill').filter({hasText:/Lead/}).click();
 await page.locator('.bct-empty').waitFor();
 assert.equal(await page.locator('.bct-empty').getByRole('button',{name:/Add/}).count(),0);
 await page.locator('.bct-empty button').click();await page.getByText('Fixture Client Alpha',{exact:true}).waitFor();

 await page.getByRole('button',{name:/Fixture Client Alpha/}).click();
 const cDialog=page.getByRole('dialog',{name:'Edit client',exact:true});await cDialog.waitFor();
 await cDialog.locator('input').first().fill('Fixture Client Updated');
 await cDialog.getByRole('button',{name:'Save changes',exact:true}).click();await cDialog.getByRole('alert').getByText('Fixture client save failed',{exact:true}).waitFor();
 crmFail=false;await cDialog.getByRole('button',{name:'Save changes',exact:true}).click();await cDialog.waitFor({state:'hidden'});
 await page.getByText('Fixture Client Updated',{exact:true}).waitFor();
 assert.deepEqual(writes.filter(w=>w.p.endsWith('/clients/c1')).map(w=>w.payload.display_name),['Fixture Client Updated','Fixture Client Updated']);
 await navigate('/business/202/workspace/clients');await page.getByRole('button',{name:/Fixture assigned client/}).click();await cDialog.waitFor();
 assert.equal(await cDialog.getByRole('combobox',{name:'Status',exact:true}).count(),0);
 assert.equal(await cDialog.getByRole('button',{name:/Archive/}).count(),0);
 await cDialog.locator('textarea').fill('Synthetic assigned note');
 await cDialog.getByRole('button',{name:'Save changes',exact:true}).click();await cDialog.waitFor({state:'hidden'});
 const assignedWrite=writes.find(w=>w.p.endsWith('/clients/assigned'));
 assert.equal(assignedWrite.payload.internal_notes,'Synthetic assigned note');assert.ok(!('status' in assignedWrite.payload)&&!('customer_id' in assignedWrite.payload));
 await navigate('/business/401/workspace/clients');await page.getByText('Fixture Other Tenant Client',{exact:true}).waitFor();assert.equal(await page.getByText('Fixture Client Updated',{exact:true}).count(),0);
 // Products: independent catalog, low-stock and stock-history reads.
 await navigate('/business/301/workspace/products');await errorMessage().first().waitFor();
 assert.equal(await page.locator('.pm-table').count(),0);
 productState='malformed';await page.locator('.pm-products').getByRole('button',{name:'Retry',exact:true}).click();
 await page.locator('.pm-products').getByRole('button',{name:'Retry',exact:true}).waitFor();assert.equal(await page.locator('.pm-table').count(),0);
 productState='ready';await page.locator('.pm-products').getByRole('button',{name:'Retry',exact:true}).click();
 await page.getByRole('button',{name:'View Fixture Product Alpha',exact:true}).waitFor();
 assert.equal(await page.locator('.pm-table').getByText('USD 12.00',{exact:true}).count(),1);
 alertsState='ready';await page.locator('section[aria-label="Low Stock Alerts"]').getByRole('button',{name:'Retry',exact:true}).click();
 await page.locator('.pm-alerts').waitFor();
 await page.getByRole('button',{name:'View Fixture Product Alpha',exact:true}).click();
 const detail=page.locator('.pm-detail');await detail.getByRole('button',{name:'Retry',exact:true}).waitFor();
 assert.equal(await detail.getByText('No stock movements yet',{exact:true}).count(),0);
 historyState='malformed';await detail.getByRole('button',{name:'Retry',exact:true}).click();await detail.getByRole('button',{name:'Retry',exact:true}).waitFor();
 historyState='ready';await detail.getByRole('button',{name:'Retry',exact:true}).click();await detail.getByText('Synthetic stock history',{exact:true}).waitFor();
 await page.locator('.pm-header .pm-btn-primary').click();const pDialog=page.getByRole('dialog');await pDialog.waitFor();
 await pDialog.getByLabel('Name',{exact:true}).fill('Fixture Product Created');
 await pDialog.getByLabel('Category',{exact:true}).fill('Fixture');
 await pDialog.getByLabel('SKU',{exact:true}).fill('CREATED');
 await pDialog.getByLabel('Price · USD',{exact:true}).fill('8.50');
 await pDialog.getByRole('button',{name:'Create',exact:true}).click();await pDialog.getByRole('alert').getByText('Fixture product create failed',{exact:true}).waitFor();
 productFail=false;await pDialog.getByRole('button',{name:'Create',exact:true}).click();await pDialog.waitFor({state:'hidden'});
 await page.getByText('Fixture Product Created',{exact:true}).waitFor();
 assert.deepEqual(writes.filter(w=>w.p==='/api/businesses/301/products').map(w=>[w.payload.name,w.payload.price,w.payload.cost]),[['Fixture Product Created',8.5,undefined],['Fixture Product Created',8.5,undefined]]);
 await detail.getByRole('button',{name:'Add Variant',exact:true}).click();await pDialog.waitFor();
 await pDialog.getByLabel('Variant Name',{exact:true}).fill('Fixture New Variant');
 await pDialog.getByLabel('SKU',{exact:true}).fill('NEWV');
 await pDialog.getByLabel('Initial Stock',{exact:true}).fill('3');
 await pDialog.getByRole('button',{name:'Save',exact:true}).click();await pDialog.getByRole('alert').getByText('Fixture variant create failed',{exact:true}).waitFor();
 variantFail=false;await pDialog.getByRole('button',{name:'Save',exact:true}).click();await pDialog.waitFor({state:'hidden'});
 await detail.getByText('Fixture New Variant',{exact:true}).waitFor();
 assert.deepEqual(writes.filter(w=>w.p.endsWith('/p1/variants')).map(w=>[w.payload.variantName,w.payload.stock,w.payload.reorderLevel]),[['Fixture New Variant',3,10],['Fixture New Variant',3,10]]);
 await navigate('/business/401/workspace/products');await page.getByText('Fixture Other Tenant Product',{exact:true}).waitFor();assert.equal(await page.getByText('Fixture New Variant',{exact:true}).count(),0);
 // Quotes: scoped read and draft-only edit, preserving existing preview and payload.
 await navigate('/business/301/workspace/quotes');await errorMessage().waitFor();assert.equal(await page.locator('.bq-row').count(),0);
 quoteState='malformed';await retry().click();await errorMessage().waitFor();
 quoteState='ready';await retry().click();await page.getByText('Fixture Draft Quote',{exact:true}).waitFor();
 const draftQuote=page.locator('.bq-row').filter({hasText:'Fixture Draft Quote'}),sentQuote=page.locator('.bq-row').filter({hasText:'Fixture Sent Quote'});
 assert.equal(await sentQuote.getByRole('button',{name:'Edit Quote',exact:true}).count(),0);
 await draftQuote.getByRole('button',{name:'Edit Quote',exact:true}).click();await page.getByRole('heading',{name:'Edit Quote',exact:true}).waitFor();
 await page.getByLabel('Quote Title *',{exact:true}).fill('Fixture Updated Quote');
 assert.equal(await page.locator('.bq-totals').getByText(/24.00/).count(),2);
 await page.getByRole('button',{name:'Save Changes',exact:true}).click();await page.locator('.bq-workspace .bh-error').getByText('Fixture quote save failed',{exact:true}).waitFor();
 quoteFail=false;await page.getByRole('button',{name:'Save Changes',exact:true}).click();await page.getByText('Fixture Updated Quote',{exact:true}).waitFor();
 assert.deepEqual(writes.filter(w=>w.p.endsWith('/quotes/q1')).map(w=>[w.payload.title,w.payload.line_items[0].unit_price_cents,w.payload.line_items[0].quantity]),[['Fixture Updated Quote',1200,2],['Fixture Updated Quote',1200,2]]);
 await page.getByRole('button',{name:'New Quote',exact:true}).click();
 await page.getByLabel('Client Name *',{exact:true}).fill('Fixture New Quote Customer');
 await page.getByLabel('Quote Title *',{exact:true}).fill('Fixture Newly Created Quote');
 await page.getByLabel('Description',{exact:true}).fill('New fixture item');
 await page.getByLabel('Unit [USD]',{exact:true}).fill('5');
 await page.getByRole('button',{name:'Create Quote',exact:true}).click();await page.getByText('Fixture Newly Created Quote',{exact:true}).waitFor();
 const quoteCreate=writes.find(w=>w.p==='/api/businesses/301/quotes');
 assert.equal(quoteCreate.payload.line_items[0].unit_price_cents,500);assert.equal(quoteCreate.payload.expected_currency_code,'USD');
 await navigate('/business/401/workspace/quotes');await page.getByText('Fixture Other Tenant Quote',{exact:true}).waitFor();assert.equal(await page.getByText('Fixture Updated Quote',{exact:true}).count(),0);
 // A dedicated sender can reach quotes without profile or invoice edit powers.
 await navigate('/business/202/workspace/quotes');const senderRow=page.locator('.bq-row').filter({hasText:'Fixture Sales Quote'});await senderRow.waitFor();
 assert.equal(await senderRow.getByRole('button',{name:'Send',exact:true}).count(),1);
 assert.equal(await senderRow.getByRole('button',{name:'Edit Quote',exact:true}).count(),0);
 assert.equal(await senderRow.getByRole('button',{name:'Delete',exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'New Quote',exact:true}).count(),0);
 // Converted invoice opens via the scoped invoice API; issued records cannot be deleted.
 quoteRows=[{id:'approved-q',title:'Fixture Approved Quote',client_name:'Fixture',status:'approved',currency_code:'USD',total_cents:1200},...quoteRows,
   ...Array.from({length:41},(_,i)=>({id:'old-'+i,title:'Fixture Older Quote '+i,client_name:'Fixture',status:'draft',currency_code:'USD',total_cents:100}))];
 await navigate('/business/301/workspace/quotes');const approvedRow=page.locator('.bq-row').filter({hasText:'Fixture Approved Quote'});await approvedRow.waitFor();
 assert.equal(await approvedRow.getByRole('button',{name:'Delete',exact:true}).count(),0);
 await approvedRow.getByRole('button',{name:'Convert to Invoice'}).click();
 await page.getByText('INV-FIXTURE-71',{exact:false}).waitFor();
 await page.locator('.bq-workspace').getByRole('button',{name:'Close',exact:true}).click();
 await approvedRow.getByRole('button',{name:'Invoice details',exact:true}).click();
 await page.getByText('INV-FIXTURE-71',{exact:false}).waitFor();
 await page.locator('.bq-workspace').getByRole('button',{name:'Close',exact:true}).click();
 await page.locator('.bq-workspace').getByRole('button',{name:'Next',exact:true}).click();
 await page.getByText('Fixture Older Quote 20',{exact:true}).waitFor();
 await page.locator('.bq-workspace').getByRole('button',{name:'Next',exact:true}).click();
 await page.getByText('Fixture Older Quote 40',{exact:true}).waitFor();
 const quoteSearch=page.locator('.bq-workspace').getByRole('searchbox');
 await quoteSearch.fill('Fixture Older Quote 40');await page.locator('.bq-workspace').getByRole('button',{name:'Search',exact:true}).click();
 await page.getByText('Fixture Older Quote 40',{exact:true}).waitFor();
 assert.equal(await page.locator('.bq-row').count(),1);
 // Arabic mobile actual mounted forms; no new writes, dirty product/CRM cancellation.
 const before=writes.length;
 await page.setViewportSize({width:320,height:740});
 await navigate('/business/301/workspace/clients?lang=ar');await page.getByText('Fixture Client Updated',{exact:true}).waitFor();
 await page.getByRole('button',{name:/Fixture Client Updated/}).click();await page.evaluate(()=>{document.documentElement.style.fontSize='20px'});await assertDialogViewport('business-crm-ar-320');
 await page.getByRole('dialog').locator('input').first().fill('Cancelled CRM draft');await page.keyboard.press('Escape');await page.getByRole('alertdialog').locator('.bh-btn.danger').click();await page.getByRole('dialog').waitFor({state:'hidden'});
 await navigate('/business/301/workspace/products?lang=ar');await page.locator('.pm-header .pm-btn-primary').click();await page.evaluate(()=>{document.documentElement.style.fontSize='20px'});await assertDialogViewport('business-products-ar-320');
 await page.getByRole('dialog').locator('input').first().fill('Cancelled product draft');await page.keyboard.press('Escape');await page.getByRole('alertdialog').locator('.bh-btn.danger').click();await page.getByRole('dialog').waitFor({state:'hidden'});
 await navigate('/business/301/workspace/quotes?lang=ar');
 await page.locator('.bq-heading .bh-btn.primary').click();await page.locator('.bq-line').waitFor();
 await page.evaluate(()=>{document.documentElement.style.fontSize='20px'});
 const viewport=await page.evaluate(()=>({width:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,dir:document.documentElement.dir}));
 assert.equal(viewport.dir,'rtl');assert.equal(viewport.scroll,viewport.width);
 assert.ok(await page.locator('.bq-workspace :is(input,textarea,select,button)').evaluateAll(nodes=>nodes.filter(el=>el.getClientRects().length).every(el=>{const r=el.getBoundingClientRect();return r.width>=43.9&&r.height>=43.9})));
 assert.equal(await page.locator('.bq-heading h2').evaluate(el=>el===document.activeElement),true);
 if(process.env.MERCHANT_SCREENSHOTS){await page.locator('.bq-heading').scrollIntoViewIfNeeded();await page.screenshot({path:'/tmp/business-quotes-ar-320.png'});await page.locator('.bq-line').first().scrollIntoViewIfNeeded();await page.screenshot({path:'/tmp/business-quotes-lines-ar-320.png'});}
 // Make the draft explicitly dirty, and accept the newly required discard confirmation.
 await page.locator('.bq-fields input').first().fill('Discarded synthetic quote');
 const discard=page.waitForEvent('dialog').then(async d=>{assert.equal(d.type(),'confirm');await d.accept();});
 await Promise.all([discard,page.locator('.bq-workspace .bh-modal-actions .bh-btn').first().click()]);await page.locator('.bq-list').waitFor();
 assert.equal(writes.length,before);assert.equal(writes.length,11);assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r))}
});
