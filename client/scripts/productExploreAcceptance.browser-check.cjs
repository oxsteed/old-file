// Synthetic local React route fixture: actual product explorer, API serialization,
// query client, product/detail/review/gallery/cart components + real theme/CSS.
// Auth/network shell and unrelated review-report workflow mocked; no live requests.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild'),postcss=require('postcss'),tailwind=require('@tailwindcss/postcss'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const entry=`
import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route}from'react-router-dom';import {QueryClient,QueryClientProvider}from'@tanstack/react-query';import Page from './src/pages/ProductMarketplacePage';import MarketplaceOrder from './src/pages/MarketplaceOrderPage';
const client=new QueryClient({defaultOptions:{queries:{retry:false}}});createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><BrowserRouter><Routes><Route path="/products" element={<Page/>}/><Route path="/marketplace/orders/:orderId" element={<MarketplaceOrder/>}/><Route path="/login" element={<p>Fixture login</p>}/><Route path="/cart/:id" element={<p>Fixture cart route</p>}/></Routes></BrowserRouter></QueryClientProvider>);
`;
const api=`
const response=data=>({data});
const reject=(status=503)=>Promise.reject(Object.assign(Error('Synthetic API failure'),{response:{status,data:{error:'Synthetic failure'}}}));
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const picture='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80"><rect width="120" height="80" fill="#f4d3a6"/><path d="M24 58l42-42 18 18-42 42z" fill="#a33d09"/></svg>');
const products=[{id:uuid(11),name:'Fixture Drill',description:'Synthetic power drill',category:'tools',price_cents:1299,currency:'USD',is_available:true,avg_rating:'4.5',rating_count:2,product_image_url:picture,skills:[{id:1,name:'Woodworking'}]},{id:uuid(12),name:'Fixture JPY hammer',description:'Synthetic yen hammer',category:'hand-tools',price_cents:500,currency:'JPY',is_available:true},{id:uuid(13),name:'Fixture KWD measure',description:'Synthetic dinar measure',category:'measuring',price_cents:1234,currency:'KWD',is_available:true},{id:uuid(14),name:'Fixture unknown currency',description:'Synthetic unknown',category:'hardware',price_cents:20,currency:null,is_available:true},{id:uuid(15),name:'Fixture last result',description:'Synthetic next page',category:'tools',price_cents:100,currency:'USD',is_available:true}];
const cart=(id,actor,name='Fixture cart')=>({id,helper_id:actor,name,status:'draft',is_template:false,currency:'USD',items:[]});
if(window.hubFixtureProduct)Object.assign(products[0],{source:"hub_wms",currency:"HTG",price_cents:500});if(window.hubFixtureGroupProducts)Object.assign(products[1],{source:"hub_wms",currency:"HTG",price_cents:700});window.fixtureProducts=products;window.fixtureUuid=uuid;window.fixtureCarts=[cart(uuid(90),uuid(2),'Other account private cart')];if(localStorage.getItem('fixtureYenDraft')==='1')window.fixtureCarts.push({...cart(uuid(91),uuid(1),'Fixture yen draft'),currency:'JPY'});
const actor=()=>window.fixtureUser?.id;
const parse=url=>new URL(url,'http://fixture.invalid');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
export default {
 async get(url,config={}){
 const u=parse(url);if(u.pathname.startsWith('/logistics/hub-commerce/retail/'))for(const [key,value] of Object.entries(config.params||{}))u.searchParams.set(key,String(value));window.reads.push({path:u.pathname,query:Object.fromEntries(u.searchParams),actor:actor()});
 if(u.pathname.startsWith('/logistics/hub'))return window.hubRequest('GET',u.pathname+(u.pathname.endsWith('/groups')?u.search:''),undefined,actor());
 if(u.pathname.startsWith('/carts/orders/')||u.pathname.startsWith('/orders/'))return window.hubRequest('GET',u.pathname,undefined,actor());
 if(u.pathname==='/job-kits')return response({kits:[]});
 if(u.pathname==='/user-skills/me')return window.skillsFail?reject():response({skills:[{id:1,skill_id:1,skill_name:'Woodworking'}]});
 if(u.pathname==='/marketplace/products/categories')return window.categoryFail?reject():response({categories:['tools','hand-tools','measuring','hardware']});
 if(u.pathname==='/marketplace/products/recommended'){const a=actor();if(window.recommendationDelay)await wait(650);return window.recommendationFail?reject():response({data:[{...products[0],name:a===uuid(1)?'Fixture A recommendation':'Fixture B recommendation'}]});}
 if(u.pathname.endsWith('/browse')||u.pathname.endsWith('/search')){
  if(window.browseDelay)await new Promise(r=>{window.releaseFixtureBrowse=r;});
  if(window.browseFail)return reject();
  const q=u.searchParams.get('q')||'',currency=u.searchParams.get('currency'),cat=u.searchParams.get('category'),page=Number(u.searchParams.get('page')||1);
  if(q==='slow')await wait(650);
  let list=q==='slow'?[{...products[0],name:'Slow fixture result'}]:q==='fast'?[{...products[0],name:'Fast fixture result'}]:products.filter(p=>!q||p.name.toLowerCase().includes(q.toLowerCase()));
  if(currency)list=list.filter(p=>p.currency===currency);if(cat)list=list.filter(p=>p.category===cat);
  const min=u.searchParams.get('minPriceMinor'),max=u.searchParams.get('maxPriceMinor');
  if(min!==null)list=list.filter(p=>p.price_cents>=Number(min));if(max!==null)list=list.filter(p=>p.price_cents<=Number(max));
  const size=4,offset=(page-1)*size;
  return response({data:list.slice(offset,offset+size),pagination:{page,limit:size,total:list.length,hasMore:offset+size<list.length}});
 }
 const productMatch=u.pathname.match(/^\\/marketplace\\/products\\/([^/]+)(?:\\/(related|frequently-bought|reviews))?$/);
 if(productMatch){
  const product=products.find(p=>p.id===productMatch[1]);
  if(productMatch[2]==='related')return window.relatedFail?reject():response({data:[products[1]]});
  if(productMatch[2]==='frequently-bought')return response({data:[]});
  if(productMatch[2]==='reviews'){
   if(window.reviewFail)return reject();
   const page=Number(u.searchParams.get('page')||1);
   return response({data:[{id:uuid(page+500),first_name:'Fixture',last_name:page===1?'Reviewer':'Second reviewer',rating:4,review_text:'Synthetic review '+page,created_at:'2026-12-24T10:00:00Z',is_verified_purchase:page===1}],pagination:{page,limit:1,total:2,hasMore:page===1}});
  }
  if(window.detailFail)return reject();
  if(!product)return reject(404);
  return response({...product,...(window.fixtureRetailVariant&&product.id===uuid(11)?window.fixtureRetailVariant:{}),price_cents:window.changedPrice&&product.id===uuid(11)?1399:product.price_cents});
 }
 if(u.pathname==='/carts')return window.cartFail?reject():response({carts:window.fixtureCarts.filter(c=>c.helper_id===actor())});
 if(u.pathname.startsWith('/carts/')){const c=window.fixtureCarts.find(c=>c.id===u.pathname.split('/')[2]&&c.helper_id===actor());return c?response(c):reject(404);}
 return reject(404);
 },
 async post(url,body){
 const a=actor();window.writes.push({url,body,actor:a});
 if(url.startsWith('/logistics/hub'))return window.hubRequest('POST',url,body,a);
 if(url==='/carts'){
  if(window.delayCreate)await wait(650);
  const c=cart(uuid(100+window.fixtureCarts.length),a,body.name);window.fixtureCarts.push(c);return response(c);
 }
 if(/\\/carts\\/[^/]+\\/items$/.test(url)){
  if(window.addFail){window.addFail=false;return reject(400);}
  const c=window.fixtureCarts.find(c=>c.id===url.split('/')[2]&&c.helper_id===a);
  const product=products.find(p=>p.id===body.productId);
  if(!c||!product||c.currency!==product.currency)return reject(409);
  const row={id:uuid(900+c.items.length),product_id:product.id,quantity:body.quantity,unit_price_cents:product.price_cents};c.items.push(row);return response(row);
 }
 return reject(403);
 }
};
`;
const translation=`const resolve=(obj,parts)=>{if(!obj)return undefined;if(!parts.length)return obj;return obj[parts.join('.')]??resolve(obj[parts[0]],parts.slice(1));};const t=(k,o={})=>{const key=k.replace(/^common:/,'');const val=resolve(window.catalog,key.split('.'))??resolve(window.commonCatalog,key.split('.'));return typeof val==='string'?val.replace(/\\{\\{(\\w+)\\}\\}/g,(_,n)=>o[n]??''):(o.defaultValue??key);};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang,resolvedLanguage:document.documentElement.lang,dir:()=>document.documentElement.dir}});export default{t};`;
const auth=`import{useSyncExternalStore}from'react';let revision=0;const listeners=new Set();window.changeFixtureActor=(id,helper=false)=>{window.fixtureUser=id?{id,role:'customer'}:null;window.fixtureHelper=helper;revision++;for(const l of listeners)l();};export function useAuth(){useSyncExternalStore(l=>{listeners.add(l);return()=>listeners.delete(l);},()=>revision);return{user:window.fixtureUser,hasHelperAccess:window.fixtureHelper};}export default useAuth;`;
const mocks={
 'react-i18next':translation,'../hooks/useAuth':auth,'../api/axios':api,'./axios':api,'../../../api/axios':api,
 '../components/Navbar':'export default function Nav(){return <nav aria-label="Fixture navbar"/>}',
 '../components/Footer':'export default function Footer(){return <footer aria-label="Fixture footer"/>}',
 '../components/PageMeta':'export default function Meta(){return null}',
 './ReviewReportModal':'export default function ReviewReportModal(){return null}',
 'sonner':`export const toast=Object.fromEntries(['error','success','info'].map(k=>[k,text=>window.toasts.push({kind:k,text})]));`
};
async function fixture({hub=false,hubProduct=false,hubGroupProducts=false,trial=false}={}){
 const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',define:{'import.meta.env':'{}','import.meta.env.VITE_HUB_TRIAL':JSON.stringify(trial?'true':'false'),'import.meta.env.VITE_HUB_COMMERCE':JSON.stringify(hub?'true':'false'),'import.meta.env.VITE_HUB_OPERATIONS':JSON.stringify(hub?'true':'false')},plugins:[{name:'product-fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const indexPath=path.join(root,'src/index.css'),index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./pages/ProductMarketplacePage.jsx";\n@source "./components/ProductCard.jsx";\n@source "./components/ProductDetailModal.jsx";\n@source "./components/DiyKitPicker.jsx";\n@source "./components/SuggestDropdown.jsx";');
 const theme=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(js);}
  if(url.pathname==='/style.css'){res.setHeader('Content-Type','text/css');return res.end(theme+'*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}'+css);}
  if(url.pathname==='/catalog.js'){res.setHeader('Content-Type','text/javascript');const lang=url.searchParams.get('lang')||'en';return res.end('window.catalog='+fs.readFileSync(path.join(root,'src/locales',lang+'.json'),'utf8')+';window.commonCatalog='+fs.readFileSync(path.join(root,'src/i18n/locales',lang,'common.json'),'utf8')+';');}
  const lang=url.searchParams.get('lang')||'en',dark=url.searchParams.has('dark'),dir=lang==='ar'?'rtl':'ltr';
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end('<!doctype html><html lang="'+lang+'" dir="'+dir+'" class="'+(dark?'dark':'')+'" data-theme="'+(dark?'dark':'light')+'"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script>window.fixtureUser={id:"00000000-0000-4000-8000-000000000001",role:"customer"};window.hubFixtureProduct='+hubProduct+';window.hubFixtureGroupProducts='+hubGroupProducts+';window.fixtureHelper=false;window.categoryFail='+url.searchParams.has('categoryFail')+';window.browseFail='+url.searchParams.has('browseFail')+';window.browseDelay='+url.searchParams.has('browseDelay')+';window.reads=[];window.writes=[];window.toasts=[];localStorage.setItem("oxs:lastCart",JSON.stringify({id:"00000000-0000-4000-8000-000000000090",name:"Other account private cart"}));</script><script src="/catalog.js?lang='+lang+'"></script><script src="/app.js"></script></body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;
 const browser=await chromium.launch(process.env.HOME_TEST_CHROME?{executablePath:process.env.HOME_TEST_CHROME,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1280,height:900}}),errors=[],unexpected=[];
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 await page.route('**/*',r=>r.request().url().startsWith(origin+'/')||r.request().url().startsWith('data:')?r.continue():(unexpected.push(r.request().url()),r.abort()));
 return{page,browser,server,origin,errors,unexpected};
}
async function widthCheck(page,label){assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),label+' overflow');}
async function targets(page,label,selector='.ox-products-page button,.ox-products-overlay button'){
 const tiny=await page.locator(selector).evaluateAll(els=>els.filter(e=>{const r=e.getBoundingClientRect();return r.width&&r.height&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&(r.width<43.5||r.height<43.5);}).map(e=>({text:e.textContent.trim(),width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height})));
 assert.deepEqual(tiny,[],label+' small targets');
}
module.exports={fixture};
if(require.main===module){
const dir='/tmp/product-explore-acceptance';fs.mkdirSync(dir,{recursive:true});
test('product explorer uses actual current queries, precise money, accessible detail, account-scoped cart and reliable pending add',{timeout:240000},async()=>{
 const f=await fixture(),{page,origin}=f;
 try{
  await page.goto(origin+'/products');await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();
  assert.equal(await page.getByText('Other account private cart',{exact:false}).count(),0);
  assert.ok(await page.getByText('$12.99',{exact:true}).isVisible());
  assert.ok(await page.getByText('¥500',{exact:true}).isVisible());
  assert.ok(await page.getByText(/KWD\s+1\.234/).isVisible());
  assert.ok(await page.locator('.pcard').filter({hasText:'Fixture unknown currency'}).locator('.pcard-btn-cart').isDisabled());
  await page.getByRole('button',{name:'Load more products',exact:true}).click();
  await page.getByRole('heading',{name:'Fixture last result',exact:true}).waitFor();
  await page.screenshot({path:dir+'/desktop-loaded.png',fullPage:true});await widthCheck(page,'desktop');await targets(page,'desktop','.ox-products-page .pcard-actions button,.ox-products-category,.ox-products-result-actions button');
  const search=page.locator('.ox-products-hero-search input');
  await search.fill('x');await page.getByText('Enter at least two characters to search.',{exact:true}).waitFor();
  await search.fill('slow');await page.waitForFunction(()=>window.reads.some(r=>r.query.q==='slow'));
  await search.fill('fast');await page.getByRole('heading',{name:'Fast fixture result',exact:true}).waitFor();await new Promise(r=>setTimeout(r,650));assert.equal(await page.getByText('Slow fixture result',{exact:true}).count(),0);
  await search.fill('');await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();
  const currency=page.getByLabel('Currency',{exact:true});await currency.selectOption('JPY');
  await page.getByLabel('Min Price',{exact:true}).fill('0');await page.getByLabel('Max Price',{exact:true}).fill('1000');
  await page.getByRole('heading',{name:'Fixture JPY hammer',exact:true}).waitFor();
  await page.waitForFunction(()=>window.reads.some(r=>r.query.currency==='JPY'&&r.query.minPriceMinor==='0'&&r.query.maxPriceMinor==='1000'));
  assert.equal(await page.getByRole('heading',{name:'Fixture Drill',exact:true}).count(),0);
  await page.getByLabel('Min Price',{exact:true}).fill('0.5');await page.getByText('Enter a valid amount and range for the selected currency.',{exact:true}).first().waitFor();
  await page.locator('.ox-products-sidebar').getByRole('button',{name:'Clear All',exact:true}).click();await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();
  await page.evaluate(()=>{window.detailFail=true;});
  await page.getByRole('button',{name:'View Fixture Drill',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Fixture Drill',exact:true});
  await dialog.getByRole('alert').waitFor();
  await page.evaluate(()=>{window.detailFail=false;window.relatedFail=true;window.reviewFail=true;});
  await dialog.getByRole('button',{name:'Retry',exact:true}).click();await dialog.getByText('$12.99',{exact:true}).waitFor();
  await dialog.locator('.pig-main-image-button').click();await page.getByRole('dialog',{name:'Fixture Drill',exact:true}).nth(1).waitFor();await page.keyboard.press('Escape');assert.equal(await page.getByRole('dialog',{name:'Fixture Drill',exact:true}).count(),1);assert.ok(await dialog.locator('.pig-main-image-button').evaluate(e=>e===document.activeElement));
  await dialog.getByText('Reviews could not load.',{exact:true}).waitFor();
  assert.equal(await dialog.getByText('No reviews yet',{exact:true}).count(),0);
  await page.evaluate(()=>{window.relatedFail=false;window.reviewFail=false;});
  await dialog.locator('.rps-container').getByRole('button',{name:'Retry',exact:true}).click();await dialog.getByRole('heading',{name:'Fixture JPY hammer',exact:true}).waitFor();
  await dialog.locator('.prs-container').getByRole('button',{name:'Retry',exact:true}).click();await dialog.getByText('Fixture Reviewer',{exact:true}).waitFor();
  await dialog.locator('.prs-container').getByRole('button',{name:'Load More',exact:true}).click();await dialog.getByText('Fixture Second reviewer',{exact:true}).waitFor();
  await dialog.getByLabel('Quantity',{exact:true}).fill('1000');assert.ok(await dialog.locator('.pdm-add-to-cart-btn').isDisabled());await dialog.getByLabel('Quantity',{exact:true}).fill('2');
  await dialog.locator('.pdm-add-to-cart-btn').click();const cartDialog=page.getByRole('dialog',{name:'Add to shopping cart',exact:true});await cartDialog.getByText('Fixture Drill',{exact:true}).waitFor();assert.match(await cartDialog.locator('.ox-products-pending').textContent(),/2/);
  await cartDialog.getByLabel('Cart Name',{exact:true}).fill('Fixture chosen cart');
  await page.evaluate(()=>window.addFail=true);
  await cartDialog.getByRole('button',{name:'Create cart and add item',exact:true}).click();await cartDialog.getByText('The item could not be added. Review the cart and try again.',{exact:true}).waitFor();
  assert.equal((await page.evaluate(()=>window.writes.filter(w=>w.url==='/carts'))).length,1);
  await cartDialog.getByRole('button',{name:'Add to Cart',exact:true}).click();await cartDialog.waitFor({state:'hidden'});
  const writes=await page.evaluate(()=>window.writes);
  assert.equal(writes.filter(w=>w.url==='/carts').length,1);
  assert.deepEqual(writes.filter(w=>w.url.endsWith('/items')).map(w=>w.body.quantity),[2,2]);
  assert.ok(writes.every(w=>!w.url.includes('000000000090')));
  await page.getByText(/Fixture chosen cart · USD/).waitFor();
  await page.evaluate(()=>{window.changedPrice=true;});
  await page.locator('.pcard').filter({hasText:'Fixture Drill'}).locator('.pcard-btn-cart').click();
  await page.getByRole('dialog',{name:'Fixture Drill',exact:true}).getByText('$13.99',{exact:true}).waitFor();assert.equal((await page.evaluate(()=>window.writes)).length,writes.length);
  await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});
  await page.evaluate(()=>window.changeFixtureActor(window.fixtureUuid(1),true));
  await page.getByRole('heading',{name:'Fixture A recommendation',exact:true}).waitFor();
  await page.evaluate(()=>window.changeFixtureActor(window.fixtureUuid(2),true));
  await page.getByRole('heading',{name:'Fixture B recommendation',exact:true}).waitFor();
  assert.equal(await page.getByText(/Fixture chosen cart/).count(),0);assert.equal(await page.getByText(/Other account private cart/).count(),0);
  await page.evaluate(()=>window.changeFixtureActor(null,false));await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await f.browser.close();f.server.closeAllConnections();await new Promise(r=>f.server.close(r));}
});

test('product explorer loaded responsive, theme, RTL, larger text and named retry states',{timeout:180000},async()=>{
 const f=await fixture(),{page,origin}=f;
 try{
  for(const [lang,dark,width]of [['en',false,1280],['en',true,390],['ar',true,320]]){
   await page.setViewportSize({width,height:900});
   await page.goto(origin+'/products?lang='+lang+(dark?'&dark':''));await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();
   if(width===320)await page.evaluate(()=>document.documentElement.style.fontSize='20px');
   await widthCheck(page,'loaded '+width);await targets(page,'loaded '+width,'.ox-products-category,.pcard-actions button,.ox-products-result-actions button');
   await page.screenshot({path:dir+'/loaded-'+lang+'-'+width+'.png',fullPage:true});
   if(width<1024){await page.locator('.ox-products-mobile-filter').click();await page.getByRole('dialog').waitFor();await widthCheck(page,'drawer '+width);await targets(page,'drawer '+width,'.ox-products-overlay button');await page.screenshot({path:dir+'/filter-'+lang+'-'+width+'.png'});await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});assert.ok(await page.locator('.ox-products-mobile-filter').evaluate(e=>e===document.activeElement));}
   await page.locator('.pcard-detail-button').first().click();await page.getByRole('dialog',{name:'Fixture Drill',exact:true}).waitFor();await page.locator('.pdm-price').waitFor();await widthCheck(page,'detail '+width);await targets(page,'detail '+width,'.ox-products-dialog-header button,.pdm-cart-section button,.pig-main-image-button');await page.screenshot({path:dir+'/detail-'+lang+'-'+width+'.png'});
  }
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await f.browser.close();f.server.closeAllConnections();await new Promise(r=>f.server.close(r));}
});

test('product explorer fails honestly, never submits an incompatible or stale cart intent across actor changes',{timeout:180000},async()=>{
 const f=await fixture(),{page,origin}=f;
 try{
  await page.goto(origin+'/products?categoryFail&browseFail&browseDelay');
  await page.locator('.ox-products-grid[aria-busy=true]').waitFor();await page.screenshot({path:dir+'/loading.png'});await page.evaluate(()=>{window.browseDelay=false;window.releaseFixtureBrowse();});
  await page.getByText('Categories could not load.',{exact:true}).waitFor();await page.getByText('Products could not load. Try again.',{exact:true}).waitFor();
  assert.equal(await page.locator('.pcard').count(),0);
  await page.screenshot({path:dir+'/unavailable.png',fullPage:true});
  await page.evaluate(()=>{window.categoryFail=false;window.browseFail=false;window.browseDelay=false;});
  await page.locator('.ox-products-category-panel').getByRole('button',{name:'Retry',exact:true}).click();
  await page.locator('.ox-products-results').getByRole('button',{name:'Retry',exact:true}).click();await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();
  await page.locator('.ox-products-category').filter({hasText:/^.*Tools$/}).first().click();
  await page.waitForFunction(()=>window.reads.some(r=>r.query.category==='tools'));
  await page.locator('.ox-products-sidebar').getByRole('button',{name:'Clear All',exact:true}).click();
  const search=page.locator('.ox-products-hero-search input');await search.fill('no fixture matches');await page.getByText('No products found matching your filters',{exact:true}).waitFor();await page.screenshot({path:dir+'/confirmed-empty.png'});
  await page.locator('.ox-products-sidebar').getByRole('button',{name:'Clear All',exact:true}).click();await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();
  await page.locator('.pcard').filter({hasText:'Fixture JPY hammer'}).locator('.pcard-btn-cart').click();
  const cart=page.getByRole('dialog',{name:'Add to shopping cart',exact:true});await cart.getByText('New carts use USD. Choose an existing draft cart in this product’s currency, if you have one.',{exact:true}).waitFor();
  assert.equal(await cart.getByRole('button',{name:'Create cart and add item',exact:true}).count(),0);assert.equal((await page.evaluate(()=>window.writes)).length,0);
  await page.keyboard.press('Escape');await cart.waitFor({state:'hidden'});
  await page.evaluate(()=>localStorage.setItem('fixtureYenDraft','1'));
  await page.reload();await page.getByRole('heading',{name:'Fixture JPY hammer',exact:true}).waitFor();
  await page.locator('.pcard').filter({hasText:'Fixture JPY hammer'}).locator('.pcard-btn-cart').click();
  await cart.getByText('Online marketplace checkout currently supports USD only. You can save these items in a matching draft cart, but you cannot check out this cart online.',{exact:true}).waitFor();
  await cart.getByLabel('Choose a draft cart',{exact:true}).selectOption('00000000-0000-4000-8000-000000000091');
  await cart.getByRole('button',{name:'Add to Cart',exact:true}).click();await cart.waitFor({state:'hidden'});
  assert.equal((await page.evaluate(()=>window.writes)).length,1);assert.ok((await page.evaluate(()=>window.writes))[0].url.endsWith('/items'));
  // A previously selected yen draft still requires the disclosure before adding another item.
  await page.locator('.pcard').filter({hasText:'Fixture JPY hammer'}).locator('.pcard-btn-cart').click();
  await cart.getByText(/Online marketplace checkout currently supports USD only/).waitFor();
  assert.equal((await page.evaluate(()=>window.writes)).length,1);
  await page.keyboard.press('Escape');await cart.waitFor({state:'hidden'});
  await page.evaluate(()=>{window.writes=[];});
  await page.locator('.pcard').filter({hasText:'Fixture Drill'}).locator('.pcard-btn-cart').click();await cart.waitFor();
  await cart.getByLabel('Cart Name',{exact:true}).fill('Fixture old actor pending');
  await page.evaluate(()=>window.changedPrice=true);await cart.getByRole('button',{name:'Create cart and add item',exact:true}).click();
  await cart.getByText('The price changed. Review the updated price before adding.',{exact:true}).waitFor();assert.ok((await cart.locator('.ox-products-pending').textContent()).includes('$13.99'));
  assert.equal((await page.evaluate(()=>window.writes)).length,0);
  await page.evaluate(()=>window.delayCreate=true);
  await cart.getByRole('button',{name:'Create cart and add item',exact:true}).click();await page.waitForFunction(()=>window.writes.some(w=>w.url==='/carts'));
  await page.evaluate(()=>window.changeFixtureActor(window.fixtureUuid(2),true));await page.getByRole('heading',{name:'Fixture B recommendation',exact:true}).waitFor();
  await new Promise(r=>setTimeout(r,850));const writes=await page.evaluate(()=>window.writes);assert.equal(writes.length,1);assert.equal(writes[0].actor,'00000000-0000-4000-8000-000000000001');
  assert.equal(await page.getByText(/Fixture old actor pending/).count(),0);
  await page.locator('.ox-products-sort select').selectOption('newest');await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();await page.waitForFunction(()=>window.reads.some(r=>r.query.sortBy==='newest'));
  assert.equal(await page.getByRole('heading',{name:'Fixture B recommendation',exact:true}).count(),0);
  await page.locator('.ox-products-sort select').selectOption('price_asc');
  await page.waitForFunction(()=>window.reads.some(r=>r.query.sortBy==='price_asc'&&r.query.currency==='USD'));
  assert.equal(await page.getByRole('heading',{name:'Fixture KWD measure',exact:true}).count(),0);
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await f.browser.close();f.server.closeAllConnections();await new Promise(r=>f.server.close(r));}
});


test('MP51 skill and recommendation failures recover independently without removing general cards or leaking another actor',{timeout:90000},async()=>{
 const f=await fixture(),{page,origin}=f;
 try{
  await page.goto(origin+'/products');await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();
  await page.evaluate(()=>{window.skillsFail=true;window.recommendationFail=true;window.changeFixtureActor(window.fixtureUuid(1),true);});
  const skills=page.locator('.ox-products-skill-panel');
  await skills.getByRole('alert').waitFor();
  await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();
  assert.equal(await page.locator('.pcard').count(),4);
  await page.evaluate(()=>{window.skillsFail=false;});
  await skills.getByRole('button',{name:'Retry',exact:true}).click();
  const recommendations=page.locator('.ox-products-results').getByRole('alert').filter({hasText:'Products could not load. Try again.'});
  await recommendations.waitFor();
  assert.equal(await page.locator('.pcard').count(),4);
  assert.equal(await page.getByRole('heading',{name:'Fixture Drill',exact:true}).count(),1);
  await page.evaluate(()=>{window.recommendationFail=false;});
  await recommendations.getByRole('button',{name:'Retry',exact:true}).click();
  await page.getByRole('heading',{name:'Fixture A recommendation',exact:true}).waitFor();
  await page.evaluate(()=>{window.recommendationDelay=true;window.changeFixtureActor(window.fixtureUuid(2),true);});
  await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'Fixture A recommendation',exact:true}).count(),0);
  await page.getByRole('heading',{name:'Fixture B recommendation',exact:true}).waitFor();
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await f.browser.close();f.server.closeAllConnections();await new Promise(r=>f.server.close(r));}
});

}
