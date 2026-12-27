// Actual customer Direct components and production CSS loaded at loopback.
// No real holds, bookings, quote submissions, uploads, messages or payments.
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os'),http=require('node:http');
const {build}=require('esbuild');
const postcss=require('postcss'),tailwind=require('@tailwindcss/postcss');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const screenshots=process.env.DIRECT_SCREENSHOTS||fs.mkdtempSync(path.join(os.tmpdir(),'direct-experience-'));
const en=require('../src/locales/en.json'),ar=require('../src/locales/ar.json');
const idA='40000000-0000-4000-8000-000000000001',idB='40000000-0000-4000-8000-000000000002';
const actor={id:'fixture-customer',first_name:'Test',last_name:'Customer',email:'fixture@example.invalid',role:'customer'};
const service=(id,name,overrides={})=>({id,name,slug:name.toLowerCase().replaceAll(' ','-'),description:'Fixture description for Direct work',priceCents:12345,currencyCode:'CAD',typicalWorkdays:['Monday'],lifecycleStatus:'live',requestable:true,bookable:true,isBookable:true,...overrides});
const sA=service(idA,'Electrical repair'),sB=service(idB,'Plumbing fixture',{priceCents:0,currencyCode:'USD'});
const makeCategories=(a,b)=>[{id:'cat-a',slug:'electrical',name:'Electrical',iconKey:'wrench',lifecycleStatus:'live',visibleServiceCount:a.length,services:a},{id:'cat-b',slug:'plumbing',name:'Plumbing',iconKey:'wrench',lifecycleStatus:'live',visibleServiceCount:b.length,services:b}];
const toolsRows=[{id:'tool1',name:'Fixture drill',description:'Fixture equipment',categorySlug:'electrical',iconKey:'wrench',isOperationallyAvailable:true}];
const slot={start:'2027-04-12T15:00:00Z',end:'2027-04-12T16:00:00Z',freeAssigneeCount:1};
const fixture=`
import React,{useState,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter,Routes,Route,useNavigate,useLocation} from 'react-router-dom';
import Landing from './src/pages/DirectCatalogLanding.jsx';
import Directory from './src/pages/DirectCatalogDirectoryPage.jsx';
import Portal from './src/pages/DirectPortalPage.jsx';
import Booking from './src/pages/DirectBookSlotPage.jsx';
import {advanceAuthEpoch} from './src/api/authSessionEpoch';
function Navigation(){const navigate=useNavigate(),location=useLocation();useEffect(()=>{window.fixtureNavigate=navigate;window.fixturePath=location.pathname+location.search;},[navigate,location]);return null;}
function App(){const [user,setUser]=useState(window.initialUser);window.fixtureUser=user;window.switchActor=u=>{advanceAuthEpoch();setUser(u);};return <MemoryRouter initialEntries={[window.initialRoute]}><Navigation/><Routes>
  <Route path="/direct" element={<Landing/>}/><Route path="/direct/skills" element={<Directory view="skills"/>}/><Route path="/direct/services" element={<Directory view="services"/>}/><Route path="/direct/tools" element={<Directory view="tools"/>}/>
  <Route path="/direct/request-quote" element={<Portal view="request"/>}/><Route path="/direct/request-quote/thanks" element={<Portal view="thanks"/>}/><Route path="/direct/view-quote" element={<Portal view="lookup"/>}/><Route path="/direct/book-slot" element={<Booking/>}/>
  <Route path="/direct/quotes/:id" element={<Portal view="quote"/>}/><Route path="/direct/jobs/:id" element={<Portal view="job"/>}/><Route path="/direct/payments/:id/proof" element={<Portal view="proof"/>}/><Route path="/direct/history" element={<Portal view="history"/>}/><Route path="/direct/support" element={<Portal view="support"/>}/><Route path="/direct/account" element={<Portal view="account"/>}/><Route path="*" element={<p>Fixture destination</p>}/>
</Routes></MemoryRouter>;}
createRoot(document.getElementById('root')).render(<App/>);`;
const axios='export default {get:(url,config)=>window.mockApi("GET",url,config?.params),post:(url,body)=>window.mockApi("POST",url,body),patch:(url,body)=>window.mockApi("PATCH",url,body),delete:url=>window.mockApi("DELETE",url)};';
const mocks={
 'react-i18next':'export const useTranslation=()=>({t:window.t,i18n:{resolvedLanguage:document.documentElement.lang}});',
 '../context/AuthContext':'export const useAuth=()=>({user:window.fixtureUser,initialized:true,loading:false});',
 '../components/PageShell':'export default ({children})=><main id="main-content" className="fixture-shell">{children}</main>;',
 '../components/PageMeta':'export default ()=>null;',
 '../components/JsonLd':'export default ()=>null;export const buildItemList=rows=>rows;',
 '../components/AddressAutocomplete':'export default ({value,onChange,ariaLabel,inputClassName})=><input aria-label={ariaLabel} value={value} onChange={e=>onChange(e.target.value)} className={inputClassName}/>;',
 '../utils/routePrefetch':'export const routeLoaders={direct:()=>Promise.reject(Error("Unexpected lazy fallback"))};',
 './axios':axios,'../api/axios':axios,
 'react-hot-toast':'export default {success:message=>window.notices.push(message),error:message=>window.notices.push(message)};',
};
const stateScript=`
window.calls=[];window.notices=[];window.held={};window.fail={};window.services=[${JSON.stringify(sA)},${JSON.stringify(sB)}];window.toolRows=${JSON.stringify(toolsRows)};window.slot=${JSON.stringify(slot)};
window.makeCategories=(a,b)=>[{id:'cat-a',slug:'electrical',name:'Electrical',iconKey:'wrench',lifecycleStatus:'live',visibleServiceCount:a.length,services:a},{id:'cat-b',slug:'plumbing',name:'Plumbing',iconKey:'wrench',lifecycleStatus:'live',visibleServiceCount:b.length,services:b}];
window.t=(key,options={})=>{const raw=key.split('.').reduce((node,part)=>node?.[part],window.catalog)??options.defaultValue??key;if(options.returnObjects)return raw;return typeof raw==='string'?raw.replace(/{{\\s*([\\w.]+)\\s*}}/g,(_,name)=>String(options[name]??'')):key;};
const profile={companyName:'OxSteed Direct',headline:'Local service, managed by OxSteed',publicNote:'Browse our services and equipment.',minimumPriceCents:10099,availabilityText:'Monday through Thursday',baseCity:'Springfield, OH',serviceAreas:['Springfield']};
const record=id=>({id,status:'quoted',paymentStatus:'unpaid',quoteAmountCents:12345,quoteCurrencyCode:'CAD',serviceCategory:'Fixture '+id,serviceLocation:'Fixture address',details:'Scope '+id,photoAttachments:[{key:'work-photo',name:'Work photo'}],messages:[]});
window.mockApi=async(method,url,payload)=>{
 const key=method+':'+url+':'+(payload?.search??payload?.referenceId??'')+':'+(payload?.offset??'');
 window.calls.push({method,url,payload,actor:window.fixtureUser?.id??null,key});
 if(window.fail[key]){delete window.fail[key];throw {response:{status:503,data:{error:'Synthetic outage'}}};}
 if(window.held[key]===true)await new Promise(resolve=>window.held[key]=resolve);
 if(url==='/direct/profile')return {data:{profile,catalog:{categories:window.makeCategories([window.services[0]],[window.services[1]]),tools:window.toolRows}}};
 if(url==='/direct/catalog'){
  const query=payload?.search||'',cat=payload?.category||payload?.categorySlug||'',view=payload?.view,offset=payload?.offset||0,limit=payload?.limit||100;
  const all=window.services.filter(row=>!query||row.name.toLowerCase().includes(query.toLowerCase())).filter(row=>!cat||(cat==='electrical'?row.id!=='${idB}':row.id==='${idB}'));
  const rows=(view==='tools'?[]:all.slice(offset,offset+limit));
  return {data:{catalog:{categories:window.makeCategories(rows.filter(row=>row.id!=='${idB}'),rows.filter(row=>row.id==='${idB}')),tools:view==='services'?[]:window.toolRows,servicePagination:{total:all.length,offset,limit},toolPagination:{total:window.toolRows.length,offset,limit}}}};
 }
 if(url==='/direct/service-availability')return {data:{available:true}};
 if(url==='/direct/requests'&&method==='POST')return {data:{referenceId:'fixture-ref'}};
 if(url==='/direct/public/lookup')return {data:{quote:{referenceId:payload.referenceId,status:'quoted',paymentStatus:'unpaid',quoteAmountCents:12345,quoteCurrencyCode:'CAD',serviceLocation:'Private '+payload.referenceId,emailMasked:'f***@example.invalid'}}};
 if(url==='/direct/public/lookup/send-code')return {data:{challengeToken:'fixture-token',maskedEmail:'f***@example.invalid',expiresAt:new Date(Date.now()+600000).toISOString()}};
 if(url==='/direct/public/lookup/verify-code')return {data:{quote:{id:'fixture-A',referenceId:payload.referenceId,firstName:'Verified '+payload.referenceId,email:'private@example.invalid'}}};
 if(url.endsWith('/slots'))return {data:{serviceId:url.split('/').at(-2),slots:[window.slot]}};
 if(url.endsWith('/holds'))return {data:{hold:{holdToken:'fixture-hold'}}};
 if(url.endsWith('/book'))return {data:{success:true,requestId:'fixture-booking',status:'scheduled',startsAt:window.slot.start,endsAt:window.slot.end}};
 if(url==='/direct/history')return {data:{requests:[record('fixture-A'),record('fixture-B'),{...record('fixture-null'),quoteAmountCents:null}]}};
 if(url==='/direct/account')return {data:{locations:[]}};
 if(url==='/direct/uploads')return {data:{attachment:{key:'receipt',name:'receipt.png'}}};
 if(url.endsWith('/proof'))return {data:{request:record(url.split('/').at(-2))}};
 if(url.endsWith('/accept'))return {data:{request:{...record(url.split('/').at(-2)),status:'accepted'}}};
 if(url.startsWith('/direct/requests/')&&method==='GET'){const id=url.split('/').at(-1);return {data:{request:id==='fixture-booking'?{...record(id),status:'scheduled',scheduledStartAt:window.slot.start,scheduledEndAt:window.slot.end}:record(id)}};}
 throw Error('Unexpected fixture API '+method+' '+url);
};`;
let server,browser,origin;
test.before(async()=>{
 fs.mkdirSync(screenshots,{recursive:true});
 const bundle=await build({stdin:{resolveDir:root,contents:fixture,loader:'jsx'},bundle:true,write:false,outfile:'app.js',jsx:'automatic',define:{'import.meta.env':'{}'},loader:{'.svg':'dataurl','.png':'dataurl','.webp':'dataurl'},plugins:[{name:'direct-customer-fixture',setup(builder){builder.onResolve({filter:/.*/},({path:p})=>Object.hasOwn(mocks,p)?{path:p,namespace:'fixture'}:undefined);builder.onLoad({filter:/.*/,namespace:'fixture'},({path:p})=>({contents:mocks[p],loader:'jsx',resolveDir:root}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const index=path.join(root,'src/index.css');
 const base=(await postcss([tailwind({base:root})]).process(fs.readFileSync(index,'utf8'),{from:index})).css;
 server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(js);}
  if(url.pathname==='/app.css'){res.setHeader('Content-Type','text/css');return res.end(base+'\n'+css);}
  if(url.pathname.startsWith('/api/')){res.statusCode=500;return res.end('Unexpected API');}
  const lang=url.searchParams.get('_lang')==='ar'?'ar':'en',dark=url.searchParams.get('_dark')==='1',big=url.searchParams.get('_big')==='1',signedIn=url.searchParams.get('_actor')==='1';
  for(const p of ['_lang','_dark','_big','_actor'])url.searchParams.delete(p);
  res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" class="${dark?'dark':'light'}" data-theme="${dark?'dark':'light'}" style="font-size:${big?'20px':'16px'}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script>window.initialRoute=${JSON.stringify(url.pathname+url.search)};window.initialUser=${JSON.stringify(signedIn?actor:null)};window.catalog=${JSON.stringify(lang==='ar'?ar:en).replace(/</g,'\\u003c')};${stateScript}</script><script src="/app.js"></script></body></html>`);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+server.address().port;browser=await chromium.launch({channel:'chrome',headless:true});console.log('Screenshots:',screenshots);
});
test.after(async()=>{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));});
async function pageFor(t,{route='/direct',width=390,lang='en',dark=false,big=false,signedIn=false}={}){
 const context=await browser.newContext({viewport:{width,height:900}});const page=await context.newPage();page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',err=>errors.push(err.message));await page.route('**/*',route=>route.request().url().startsWith(origin)&&!route.request().url().includes('/api/')?route.continue():route.abort());t.after(async()=>{assert.deepEqual(errors,[]);await context.close();});const url=new URL(origin+route);url.searchParams.set('_lang',lang);url.searchParams.set('_dark',dark?'1':'0');url.searchParams.set('_big',big?'1':'0');url.searchParams.set('_actor',signedIn?'1':'0');await page.goto(url.href);await page.waitForFunction(()=>typeof window.fixtureNavigate==='function');return page;
}
const calls=page=>page.evaluate(()=>window.calls);
async function noOverflow(page,selector){const sizes=await page.locator(selector).evaluate(node=>({scroll:node.scrollWidth,width:node.clientWidth}));assert.ok(sizes.scroll<=sizes.width+1,JSON.stringify(sizes));}
test('Direct landing and directories have exact cents, server capabilities, stale search isolation and same-page retry',{timeout:60_000},async t=>{
 const page=await pageFor(t);
 await page.getByRole('heading',{name:sA.name,exact:true}).waitFor();
 assert.match(await page.locator('.direct-record-price').first().innerText(),/123\.45/);
 await page.getByRole('button',{name:'Plumbing',exact:true}).click();
 await page.getByRole('heading',{name:sB.name,exact:true}).waitFor();
 assert.match(await page.locator('.direct-record-price').first().innerText(),/0\.00/);
 await page.getByRole('link',{name:en.directCatalog.viewAllServices,exact:true}).click();
 // Landing and directory intentionally share the Plumbing result and search
 // label. Wait for the actual MemoryRouter destination and its scoped results
 // before filling; the still-mounted landing input otherwise races navigation.
 await page.waitForFunction(()=>window.fixturePath?.split('?')[0]==='/direct/services');
 const directory=page.locator('.direct-directory');
 await directory.getByRole('heading',{name:sB.name,exact:true}).waitFor();
 const search=directory.getByRole('searchbox',{name:en.directCatalog.searchServicesAria});
 await page.evaluate(()=>{window.held['GET:/direct/catalog:plumbing:0']=true;});
 await search.fill('plumbing');
 await page.waitForFunction(()=>typeof window.held['GET:/direct/catalog:plumbing:0']==='function');
 assert.equal(await page.getByRole('heading',{name:sB.name,exact:true}).count(),0);
 await page.evaluate(()=>{window.fail['GET:/direct/catalog:missing:0']=true;});
 await search.fill('missing');
 await page.getByRole('alert').waitFor();
 await page.evaluate(()=>window.held['GET:/direct/catalog:plumbing:0']());
 await page.getByRole('button',{name:en.directCatalog.retry,exact:true}).click();
 await page.getByText(en.directCatalog.noServices,{exact:true}).waitFor();
 assert.equal((await calls(page)).filter(c=>c.key==='GET:/direct/catalog:missing:0').length,2);
});
test('guest quote lookup invalidates verification and held responses when reference changes',{timeout:60_000},async t=>{
 const page=await pageFor(t,{route:'/direct/view-quote'});
 const ref=page.getByRole('textbox',{name:en.directPortal.lookup.fields.referenceId,exact:false});
 const zip=page.getByRole('textbox',{name:en.directPortal.lookup.fields.zipCode,exact:false});
 await ref.fill('OLD');await zip.fill('45502');
 await page.evaluate(()=>window.held['POST:/direct/public/lookup:OLD:']=true);
 await page.getByRole('button',{name:en.directPortal.lookup.actions.find,exact:true}).click();
 await page.waitForFunction(()=>typeof window.held['POST:/direct/public/lookup:OLD:']==='function');
 await ref.fill('NEW');
 await page.evaluate(()=>window.held['POST:/direct/public/lookup:OLD:']());
 await page.getByRole('button',{name:en.directPortal.lookup.actions.find,exact:true}).click();
 await page.getByText('Private NEW',{exact:true}).waitFor();
 await page.getByRole('button',{name:en.directPortal.lookup.actions.sendCode,exact:true}).click();
 const code=page.getByRole('textbox',{name:en.directPortal.lookup.fields.code,exact:true});await code.fill('123456');
 await page.getByRole('button',{name:en.directPortal.lookup.actions.unlock,exact:true}).click();
 await page.getByText('Verified NEW',{exact:true}).waitFor();
 await ref.fill('OTHER');
 assert.equal(await page.getByText('Verified NEW',{exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:en.directPortal.lookup.actions.unlock,exact:true}).count(),0);
 assert.ok(!(await calls(page)).some(call=>call.url==='/direct/requests'&&call.method==='POST'));
});
test('participant proof never sends work photos and requires actual receipt evidence',{timeout:60_000},async t=>{
 const page=await pageFor(t,{route:'/direct/payments/fixture-A/proof',signedIn:true});
 const submit=page.getByRole('button',{name:en.directPortal.case.actions.submitProof,exact:true});await submit.waitFor();
 await submit.click();assert.equal((await calls(page)).filter(c=>c.url.endsWith('/proof')).length,0);
 await page.getByRole('textbox',{name:en.directPortal.case.fields.receiptNumber,exact:true}).fill('receipt-fixture');
 await submit.click();await page.waitForFunction(()=>window.calls.some(c=>c.url.endsWith('/proof')));
 const body=(await calls(page)).find(c=>c.url.endsWith('/proof')).payload;
 assert.equal(body.confirmationCode,'receipt-fixture');assert.equal(body.proofAttachment,null);
});
test('booking trusts canonical service and abandons a held operation on actor change',{timeout:60_000},async t=>{
 const page=await pageFor(t,{route:'/direct/book-slot?serviceId='+idA+'&service=Wrong+name',signedIn:true});
 await page.getByText('Booking for '+sA.name,{exact:true}).waitFor();
 assert.equal(await page.getByText('Booking for Wrong name',{exact:true}).count(),0);
 await page.locator('.direct-booking .ox-explore-filter').click();
 await page.getByRole('textbox',{name:en.directPortal.request.fields.workLocation,exact:true}).fill('Fixture only');
 const submit=page.getByRole('button',{name:en.directCatalog.confirmBook,exact:true});
 await page.evaluate(id=>window.held['POST:/direct/catalog/services/'+id+'/holds::']=true,idA);
 await submit.click();
 await page.waitForFunction(id=>typeof window.held['POST:/direct/catalog/services/'+id+'/holds::']==='function',idA);
 await page.evaluate(id=>{window.switchActor(null);window.held['POST:/direct/catalog/services/'+id+'/holds::']();},idA);
 await page.getByRole('link',{name:en.auth.signIn,exact:true}).waitFor();
 assert.equal((await calls(page)).filter(c=>c.url.endsWith('/book')).length,0);
});
test('landing load-more failure retries the same offset and full directory pagination preserves exact scope',{timeout:60_000},async t=>{
 const page=await pageFor(t);
 await page.getByRole('heading',{name:sA.name,exact:true}).waitFor();
 await page.evaluate(()=>{window.services=Array.from({length:26},(_,i)=>({...window.services[0],id:'row-'+i,name:'Fixture service '+i}));});
 const search=page.getByRole('searchbox',{name:en.directCatalog.searchServicesAria});
 await search.fill('fixture service');
 await page.getByText('Fixture service 23',{exact:true}).waitFor();
 await page.evaluate(()=>window.fail['GET:/direct/catalog:fixture service:24']=true);
 await page.getByRole('button',{name:en.common.loadMore,exact:true}).click();
 await page.getByRole('alert').waitFor();
 await page.getByRole('button',{name:en.common.retry,exact:true}).click();
 await page.getByText('Fixture service 25',{exact:true}).waitFor();
 assert.equal((await calls(page)).filter(c=>c.key==='GET:/direct/catalog:fixture service:24').length,2);
 await page.getByRole('link',{name:en.directCatalog.viewAllServices,exact:true}).click();
 await page.getByText('Fixture service 23',{exact:true}).waitFor();
 await page.getByRole('button',{name:en.common.next,exact:true}).click();
 await page.getByText('Fixture service 25',{exact:true}).waitFor();
 assert.equal(await page.getByText('Fixture service 23',{exact:true}).count(),0);
 await page.getByRole('button',{name:en.common.previous,exact:true}).click();
 await page.getByText('Fixture service 23',{exact:true}).waitFor();
});
test('linked quote draft can remove a catalog selection without reattaching the URL service on submit',{timeout:60_000},async t=>{
 const page=await pageFor(t,{route:'/direct/request-quote?serviceId='+idA,signedIn:true});
 const chip=page.locator('.qc-chip.on');await chip.waitFor();await chip.click();
 const details=page.locator('.qc-direct-quick textarea').first();await details.fill('Fixture free-text request without a linked service');
 await page.getByRole('textbox',{name:en.directPortal.request.fields.serviceZipCode,exact:false}).fill('45502');
 await page.getByRole('textbox',{name:en.directPortal.request.fields.workLocation,exact:false}).fill('Fixture location');
 const send=page.getByRole('button',{name:en.quickDirect.send,exact:true});await send.click();
 await page.waitForFunction(()=>window.calls.some(c=>c.url==='/direct/requests'&&c.method==='POST'));
 const data=(await calls(page)).find(c=>c.url==='/direct/requests'&&c.method==='POST').payload;
 assert.equal(data.metadata.serviceId,undefined);assert.equal(data.metadata.serviceSlug,undefined);assert.deepEqual(data.metadata.serviceIds,[]);
});
test('instant booking thanks shows verified scheduled record, not queued quote; guest deep link is unconfirmed',{timeout:60_000},async t=>{
 const page=await pageFor(t,{route:'/direct/book-slot?serviceId='+idA,signedIn:true});
 await page.locator('.direct-booking .ox-explore-filter').click();
 await page.getByRole('textbox',{name:en.directPortal.request.fields.workLocation,exact:true}).fill('Fixture only');
 await page.getByRole('button',{name:en.directCatalog.confirmBook,exact:true}).click();
 await page.getByRole('heading',{name:en.directPortal.thanks.bookedTitle,exact:true}).waitFor();
 assert.ok((await calls(page)).some(c=>c.url==='/direct/requests/fixture-booking'&&c.method==='GET'));
 assert.equal(await page.getByRole('heading',{name:en.directPortal.thanks.title,exact:true}).count(),0);
 const guest=await pageFor(t,{route:'/direct/request-quote/thanks?booked=1&requestId=fixture-booking'});
 await guest.getByText(en.directPortal.thanks.bookingUnconfirmed,{exact:true}).waitFor();
 assert.equal((await calls(guest)).filter(c=>c.url==='/direct/requests/fixture-booking').length,0);
});
test('participant support discards old request data across a held thread switch',{timeout:60_000},async t=>{
 const page=await pageFor(t,{route:'/direct/support',signedIn:true});
 await page.getByText('Fixture fixture-A',{exact:true}).first().waitFor();
 await page.getByText('Scope fixture-A',{exact:true}).count();
 const message=page.getByRole('textbox',{name:en.directPortal.support.messageLabel,exact:true});
 await message.fill('Unsent old draft');
 await page.evaluate(()=>window.held['GET:/direct/requests/fixture-B::']=true);
 await page.getByRole('button',{name:/Fixture fixture-B/}).click();
 await page.waitForFunction(()=>typeof window.held['GET:/direct/requests/fixture-B::']==='function');
 assert.equal(await message.count(),0);
 await page.getByRole('button',{name:/Fixture fixture-A/}).click();
 await message.waitFor();assert.equal(await message.inputValue(),'');
 await page.evaluate(()=>window.held['GET:/direct/requests/fixture-B::']());
 assert.equal(await page.getByRole('heading',{name:en.directPortal.support.requestNumber.replace('{{id}}','fixture-B'),exact:true}).count(),0);
 assert.equal((await calls(page)).filter(c=>c.method==='POST').length,0);
});
test('responsive catalog and participant request/lookup/booking bodies: 320/390 Arabic RTL enlarged dark, desktop light',{timeout:120_000},async t=>{
 for(const width of [320,390,1440]){
  const lang=width===1440?'en':'ar',dark=width!==1440;
  const page=await pageFor(t,{width,lang,dark,big:dark,signedIn:true});
  await page.getByRole('heading',{name:sA.name,exact:true}).waitFor();await noOverflow(page,'.direct-catalog-content');await page.screenshot({path:path.join(screenshots,`landing-${width}.png`),fullPage:true});
  await page.evaluate(()=>window.fixtureNavigate('/direct/services'));
  await page.getByRole('heading',{name:sA.name,exact:true}).waitFor();await noOverflow(page,'.direct-directory');assert.equal(await page.locator('main').count(),1);assert.equal(await page.locator('#main-content').count(),1);await page.screenshot({path:path.join(screenshots,`services-${width}.png`),fullPage:true});
  await page.evaluate(id=>window.fixtureNavigate('/direct/request-quote?serviceId='+id),idA);await page.locator('.qc-direct-quick').waitFor();await page.screenshot({path:path.join(screenshots,`request-${width}.png`),fullPage:true});await noOverflow(page,'.direct-portal');
  await page.evaluate(()=>window.fixtureNavigate('/direct/view-quote'));await page.locator('.direct-portal input').first().waitFor();await noOverflow(page,'.direct-portal');await page.screenshot({path:path.join(screenshots,`lookup-${width}.png`),fullPage:true});
  await page.evaluate(id=>window.fixtureNavigate('/direct/book-slot?serviceId='+id),idA);await page.locator('.direct-booking .ox-explore-filter').first().waitFor();await noOverflow(page,'.direct-booking');await page.screenshot({path:path.join(screenshots,`booking-${width}.png`),fullPage:true});
  const short=await page.locator('.direct-booking button:visible,.direct-booking a:visible,.direct-booking input:visible').evaluateAll(nodes=>nodes.filter(node=>node.getBoundingClientRect().height<43.5).map(node=>[node.tagName,node.textContent,node.getBoundingClientRect().height]));assert.deepEqual(short,[]);
 }
});
