const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild');const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
test('actual dashboard dispatcher and body journeys render from scoped synthetic reads',{timeout:180000},async()=>{
 const locales={};for(const lang of ['en','ar']) locales[lang]=JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json')));
 const mocks={
  i18n:`import i18next from 'i18next'; export const LANGUAGES=[{code:'en'},{code:'ar'}]; export const detectInitialLanguage=()=> 'en'; export const ensureLanguageLoaded=async()=>{};export const ensureLegalContentLoaded=async()=>{};export const initializeEnglishFallback=()=>{};const i18n=i18next.createInstance();export const i18nReady=i18n.init({initImmediate:false,lng:'en',fallbackLng:'en',resources:{en:{translation:window.catalog.en,common:window.catalog.en},ar:{translation:window.catalog.ar,common:window.catalog.ar}},interpolation:{escapeValue:false}});export default i18n;`,
  chrome:`import React from 'react';export default function PageShell({children}){return <><header data-test-chrome="nav">Fixture navbar</header>{children}<footer data-test-chrome="footer">Fixture footer</footer></>}`,
  navbar:`import React from 'react';export default function Navbar(){return <header data-test-chrome='nav'>Fixture navbar</header>}`,
  footer:`import React from 'react';export default function Footer(){return <footer data-test-chrome='footer'>Fixture footer</footer>}`,
  socket:`export const useSocket=()=>({socket:null,connected:false,connectionState:'offline'});export default useSocket;export const registerReconnectListener=()=>()=>{};`,
  stripe:`export const loadStripe=()=>Promise.resolve(null);`,
 };
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
 import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
 import {BrowserRouter,Routes,Route} from 'react-router-dom';import {HelmetProvider} from 'react-helmet-async';import {I18nextProvider} from 'react-i18next';import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
 import SmartDashboard from './src/pages/SmartDashboard';import MyBookingsPage from './src/pages/MyBookingsPage';
 import {AuthContext} from './src/context/AuthContext';import {LanguageContext} from './src/context/LanguageContext';import {ThemeContext} from './src/context/ThemeContext';
 import {advanceAuthEpoch} from './src/api/authSessionEpoch';import {LAUNCH_VISIBILITY} from './src/utils/launchScope';LAUNCH_VISIBILITY.personalLifeDashboard=window.legacyLife; import i18n,{i18nReady,LANGUAGES} from './src/i18n';
 const queryClient=new QueryClient({defaultOptions:{queries:{retry:false}}});
 function App(){const [user,setUser]=useState(window.actor);window.switchActor=u=>{advanceAuthEpoch();setUser(u);};return <HelmetProvider><QueryClientProvider client={queryClient}><I18nextProvider i18n={i18n}><AuthContext.Provider value={{user,initialized:true,loading:false,isOnboardingComplete:true,isHelperOnboardingComplete:true,refreshUser:async()=>{},setUser}}><LanguageContext.Provider value={{language:window.lang,availableLanguages:LANGUAGES}}><ThemeContext.Provider value={{isDark:window.lang==='ar',theme:window.lang==='ar'?'dark':'light'}}><BrowserRouter><Routes><Route path="/dashboard" element={<SmartDashboard/>}/><Route path="/my-bookings" element={<MyBookingsPage/>}/><Route path="*" element={<h1>Destination</h1>}/></Routes></BrowserRouter></ThemeContext.Provider></LanguageContext.Provider></AuthContext.Provider></I18nextProvider></QueryClientProvider></HelmetProvider>}
 i18nReady.then(()=>i18n.changeLanguage(window.lang)).then(()=>createRoot(document.getElementById('root')).render(<App/>));
 `},bundle:true,write:false,outdir:'fixture',jsx:'automatic',loader:{'.css':'css','.svg':'dataurl','.png':'dataurl','.webp':'dataurl','.jpg':'dataurl','.woff':'dataurl','.woff2':'dataurl'},define:{'import.meta.env':'{}'},plugins:[{name:'fixture-boundaries',setup(p){
 p.onResolve({filter:/(?:^|\/)i18n$/},()=>({path:'i18n',namespace:'fixture'}));
 p.onResolve({filter:/(?:^|\/)Navbar(?:\.jsx)?$/},()=>({path:'navbar',namespace:'fixture'}));
 p.onResolve({filter:/(?:^|\/)Footer(?:\.jsx)?$/},()=>({path:'footer',namespace:'fixture'}));
 p.onResolve({filter:/(?:^|\/)PageShell(?:\.jsx)?$/},()=>({path:'chrome',namespace:'fixture'}));
 p.onResolve({filter:/(?:^|\/)useSocket(?:\.js)?$/},()=>({path:'socket',namespace:'fixture'}));
 p.onResolve({filter:/^@stripe\/stripe-js(?:\/pure)?$/},()=>({path:'stripe',namespace:'fixture'}));
 p.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));
 }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')),css=bundle.outputFiles.find(f=>f.path.endsWith('.css'));
 // Compile actual app tokens/utilities once, without full Vite build.
 const postcss=require('postcss'),tailwind=require('@tailwindcss/postcss');
 const base=await postcss([tailwind({base:root,optimize:false})]).process(fs.readFileSync(path.join(root,'src/index.css'),'utf8'),{from:path.join(root,'src/index.css')});
 const actor=(mode,id='fixture-a')=>({id,role:mode==='helper'?'helper':mode==='admin'?'admin':mode==='business_support_agent'?'support_agent':'user',default_mode:mode,first_name:id==='fixture-b'?'Second Account':'Fixture Account',last_name:'Example',email_verified:true,onboarding_completed:true,country:'US'});
 const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost');
  if(u.pathname==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(js.contents);}
  if(u.pathname==='/app.css'){res.setHeader('Content-Type','text/css');return res.end(css?.contents||'');}
  if(u.pathname==='/base.css'){res.setHeader('Content-Type','text/css');return res.end(base.css);}
  if(u.pathname.startsWith('/api/')||u.pathname.startsWith('/socket.io/')){res.writeHead(503);return res.end('{}');}
  const lang=u.searchParams.get('lang')==='ar'?'ar':'en';const mode=u.searchParams.get('mode')||'customer';
  res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(`<!DOCTYPE html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" class="${lang==='ar'?'dark':''}" data-theme="${lang==='ar'?'dark':'light'}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(locales).replace(/</g,'\\u003c')};window.actor=${JSON.stringify(actor(mode))};window.lang=${JSON.stringify(lang)};window.legacyLife=${u.searchParams.get('life')!=='off'};</script><script src="/app.js"></script></body></html>`);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;
 let browser;
 try{
 browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1280,height:900},timezoneId:'America/New_York'});page.setDefaultTimeout(12000);
 const errors=[],requests=[];let mode='customer',projected=true,fail=false,denyMembership=false,account='fixture-a';let rentalRows=[];const rentalOffsets=[];
 page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE ERROR',e.stack);});
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(u.origin!==origin)return route.abort();if(!u.pathname.startsWith('/api/'))return route.continue();
  requests.push([req.method(),u.pathname]);
  if(req.method()!=='GET')return route.fulfill({status:405,json:{}});
  const p=u.pathname.slice(4), ok=data=>route.fulfill({json:data}),bad=()=>route.fulfill({status:503,json:{code:'fixture_unavailable'}});
  if(p==='/me/access')return projected?ok({accountId:account,access:{personal:['customer']},flags:{accessProjection:true}}):route.fulfill({status:503,json:{code:'feature_disabled'}});
  if(p==='/jobs/me/list')return fail?bad():ok({jobs:[]});
  if(p==='/food/my/orders')return ok({orders:[],stats:{active:0}});
  if(p==='/food/customer/wallets')return ok({wallets:[]});
  if(p==='/oxsteed-credit/account')return ok({account:{availableBalanceCents:0,currencyCode:'JPY'}});
  if(p==='/life/dashboard-snapshot')return ok({summary:{finances:{net:0,total_income:0,total_expenses:0},goals:{total:0},home_tasks:{pending:0}},pulse:{pulse_score:0,no_data:true},homes:[]});
  if(p==='/life/pulse')return ok({pulse_score:61,score_breakdown:{}});
  if(p==='/life/summary')return ok({finances:{net:0,total_income:0,total_expenses:0}});
  if(p==='/planned-needs')return fail?bad():ok({planned_needs:[{id:1,title:'Fixture planned need',name:'Fixture planned need',due_date:'2026-12-31',amount:25}]});
  if(p==='/planned-needs/projection')return ok({projected_fixed_expenses:123.45});
  if(p==='/planned-needs/suggestions')return ok({suggestions:[]});
  if(p==='/life/expenses')return ok({expenses:[]});
  if(p==='/life/goals')return ok({goals:[]});
  if(p==='/life/home-tasks')return ok({home_tasks:[]});
  if(p==='/vehicles/my')return ok({vehicles:[]});
  if(p==='/house/my')return ok([]);
  if(p==='/tool-rentals/me')return fail?bad():ok({tools:Array.from({length:8},(_,i)=>({id:i+1,title:'Fixture tool '+(i+1),name:'Fixture tool '+(i+1),status:'active',is_active:true,available:true,daily_rate:'12.34',currency:'USD'})),hasMore:false});
  if(p==='/tool-rentals/bookings/owner')return ok([]);
  if(p==='/tool-rentals/bookings/my'){const offset=Number(u.searchParams.get('offset')||0);rentalOffsets.push(offset);return ok(rentalRows.slice(offset,offset+30));}
  if(p==='/bookings'||p==='/bookings/sponsorships/mine')return ok({data:[]});
  if(p==='/me/businesses')return ok({data:{items:[{business_id:41,business_name:'Fixture workspace',role:mode.replace('business_',''),status:'active',business_kind:'service'},{business_id:42,business_name:'Pending workspace',role:mode.replace('business_',''),status:'pending'}]}});
  if(p==='/businesses/41/me'&&denyMembership)return route.fulfill({status:403,json:{}});
  if(p==='/businesses/41/me')return ok({data:{business_id:41,role:mode.replace('business_',''),permissions:[]}});
  if(p.startsWith('/businesses/41/'))return ok({data:{sections:{},tasks:[]}});
  if(p==='/bids/me')return ok({bids:[]});
  return bad();
 });
 const goto=async (m,projection=true,lang='en',extra='',url='/dashboard')=>{mode=m;projected=projection;account='fixture-a';await page.goto(origin+url+'?mode='+m+'&lang='+lang+extra);try{await page.locator('main').first().waitFor();}catch(e){console.error('BODY',await page.locator('body').innerText(),requests.slice(-20));throw e;}};
 const noOverflow=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'no horizontal overflow');
 await goto('customer');await page.locator('.ox-customer-dashboard').waitFor();await page.getByText('$0.00',{exact:true}).first().waitFor();assert.doesNotMatch(await page.locator('main').innerText(),/\$\$/);await noOverflow();
 await page.screenshot({path:'/tmp/account-dashboard-customer.png',fullPage:true});
 await goto('customer',true,'en','&life=off');await page.locator('.customer-launch-dashboard').waitFor();await page.getByText('¥0',{exact:true}).first().waitFor();
 await goto('tool_owner',false,'en','&life=off&tab=skills');await page.locator('.ox-tool-dashboard').waitFor();assert.equal(await page.locator('a[href="/dashboard?tab=skills"]').count(),0);
 for(const [m,destination] of [['business_support_agent','/support/agent'],['admin','/admin']]){
  mode=m;projected=false;await page.goto(origin+'/dashboard?mode='+m);await page.waitForURL(origin+destination);assert.equal(new URL(page.url()).pathname,destination);
 }
 await goto('life_only',false);await page.locator('.ox-life-dashboard').waitFor();await page.getByText('Fixture planned need',{exact:false}).first().waitFor();await page.getByText('Dec 31, 2026',{exact:true}).waitFor();await page.getByText('$123.45',{exact:true}).waitFor();await noOverflow();
 await page.screenshot({path:'/tmp/account-dashboard-life.png',fullPage:true});
 await goto('tool_owner',false);await page.locator('.ox-tool-dashboard').waitFor();await page.locator('div.text-sm.font-semibold.truncate').filter({hasText:/^Fixture tool 1$/}).waitFor();await page.getByRole('button',{name:/load more/i}).click();await page.locator('div.text-sm.font-semibold.truncate').filter({hasText:/^Fixture tool 8$/}).waitFor();
 await page.screenshot({path:'/tmp/account-dashboard-tool.png',fullPage:true});
 await page.locator('a[href="/dashboard?tab=skills"]').first().click();await page.locator('.ox-customer-dashboard').waitFor();
 const editButton=page.getByRole('button',{name:/add tool/i}).first();await editButton.click();
 const dialog=page.getByRole('dialog');await dialog.waitFor();const closeButton=dialog.getByRole('button',{name:'Close',exact:true});
 assert.ok(await closeButton.evaluate(e=>e===document.activeElement&&e.getBoundingClientRect().width>=44&&e.getBoundingClientRect().height>=44));
 await page.keyboard.press('Shift+Tab');assert.ok(await dialog.evaluate(e=>e.contains(document.activeElement)));
 await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});assert.ok(await editButton.evaluate(e=>e===document.activeElement));
 for(const m of ['business_manager','business_representative','business_employee']){await goto(m,false);await page.locator('.ox-business-role-dashboard').waitFor();await page.getByText('Pending workspace',{exact:true}).waitFor();assert.equal(await page.locator('a[href*="/business/42/"]').count(),0);await page.locator('a[href*="/business/41/workspace"]').first().waitFor();}
 denyMembership=true;await goto('business_manager',false);await page.getByRole('alert').first().waitFor();assert.equal(await page.locator('a[href*="/business/41/workspace"]').count(),0);denyMembership=false;
 await goto('helper',false);await page.locator('.ox-helper-dashboard').waitFor();assert.ok(await page.locator('.helper-dashboard-overview-area__tabs button').evaluateAll(nodes=>nodes.every(e=>e.scrollWidth<=e.clientWidth+1&&e.getBoundingClientRect().height>=44)));
 await page.screenshot({path:'/tmp/account-dashboard-helper.png',fullPage:true});
 // Owner deep link is presentation only; direct reload/back and a different
 // account with empty scoped data cannot gain an owner's bookings.
 await page.goto(origin+'/my-bookings?mode=tool_owner&tab=my-tools');
 const ownerTab=page.getByRole('button',{name:/My Tools Rented/i});
 await ownerTab.waitFor();assert.match(await ownerTab.getAttribute('class'),/\bactive\b/);
 await page.reload();await ownerTab.waitFor();assert.match(await ownerTab.getAttribute('class'),/\bactive\b/);
 await page.getByRole('button',{name:/Service Bookings/i}).click();
 // Wait for the actual tab navigation to create its history entry before
 // testing Back; a fast fixture can otherwise pop the preceding document.
 await page.waitForURL(url=>url.pathname==='/my-bookings'&&!url.searchParams.has('tab'));
 await page.locator('button.my-bookings-tab.active').filter({hasText:/Service Bookings/}).waitFor();
 await page.goBack();
 await page.waitForURL(url=>url.pathname==='/my-bookings'&&url.searchParams.get('tab')==='my-tools');
 await page.locator('button.my-bookings-tab.active').filter({hasText:/My Tools Rented/}).waitFor();assert.match(await ownerTab.getAttribute('class'),/\bactive\b/);
 await page.goForward();
 await page.waitForURL(url=>url.pathname==='/my-bookings'&&!url.searchParams.has('tab'));
 await page.locator('button.my-bookings-tab.active').filter({hasText:/Service Bookings/}).waitFor();
 await page.goBack();
 await page.waitForURL(url=>url.pathname==='/my-bookings'&&url.searchParams.get('tab')==='my-tools');
 await page.locator('button.my-bookings-tab.active').filter({hasText:/My Tools Rented/}).waitFor();
 await page.goto(origin+'/my-bookings?mode=customer&tab=my-tools');await ownerTab.waitFor();assert.match(await ownerTab.innerText(),/0/);
 await page.goto(origin+'/my-bookings?mode=customer&tab=my-tools&bookingId=200');await page.locator('button.my-bookings-tab.active').filter({hasText:/Tools I Rented/}).waitFor();assert.match(await page.getByRole('button',{name:/Tools I Rented/i}).getAttribute('class'),/\bactive\b/);
 // Exact PostgreSQL BIGINT strings, including one beyond MAX_SAFE_INTEGER,
 // must locate the correct invoice once across paginated responses.
 rentalRows=Array.from({length:31},(_,i)=>({id:String(i+1),tool_id:i+1,customer_id:'fixture-a',owner_id:'fixture-owner',name:'Fixture invoice rental '+i,start_date:'2099-01-01',end_date:'2099-01-03',created_at:'2098-12-01',currency:'USD',total_price:20,status:'invoice_sent',invoice_id:i+10,invoice_number:'INV-'+i,invoice_total_amount:20,invoice_currency:'USD'}));
 rentalRows[30]={...rentalRows[30],id:'9007199254740993'};
 for(const id of ['1','9007199254740993']){
   rentalOffsets.length=0;
   await page.goto(origin+'/my-bookings?mode=customer&bookingId='+id+'&openPayment=1');
   const card=page.locator('[id="booking-'+id+'"]');
   await card.waitFor();await page.waitForFunction(id=>document.getElementById('booking-'+id)?.classList.contains('booking-card--deep-linked'),id);
   await page.waitForFunction(id=>document.activeElement===document.querySelector('[id="booking-'+id+'"] [data-payment-reference]'),id);
   assert.deepEqual(rentalOffsets,id==='1'?[0]:[0,30]);
   assert.equal(new URL(page.url()).searchParams.has('bookingId'),false);
 }
 rentalRows=[];
 await page.setViewportSize({width:320,height:850});await goto('life_only',false,'ar');await page.locator('.ox-life-dashboard').waitFor();await page.addStyleTag({content:'html{font-size:20px!important}'});await noOverflow();await page.screenshot({path:'/tmp/account-dashboard-life-ar-320.png',fullPage:true});
 for(const [m,selector] of [['customer','.ox-customer-dashboard'],['tool_owner','.ox-tool-dashboard'],['helper','.ox-helper-dashboard'],['business_manager','.ox-business-role-dashboard']]){
  await page.setViewportSize({width:390,height:850});await goto(m,m==='customer','ar');await page.locator(selector).waitFor();await page.addStyleTag({content:'html{font-size:20px!important}'});await noOverflow();
  await page.screenshot({path:'/tmp/account-dashboard-'+m+'-ar-390.png',fullPage:true});
 }
 fail=true;await goto('life_only',false);await page.getByRole('alert').first().waitFor();assert.equal(await page.getByText('Fixture planned need',{exact:true}).count(),0);
 await goto('tool_owner',false);await page.getByRole('alert').first().waitFor();assert.equal(await page.locator('div.text-sm.font-semibold.truncate').filter({hasText:/^Fixture tool 1$/}).count(),0);
 await goto('customer',true);await page.locator('.ox-customer-dashboard').waitFor();account='fixture-b';await page.evaluate(u=>window.switchActor(u),actor('customer','fixture-b'));await page.getByText(/Second Account/).first().waitFor();assert.equal(await page.getByText(/Fixture Account/).count(),0);
 assert.equal(requests.filter(([m])=>m!=='GET').length,0,'fixture performs no write');
 assert.deepEqual(errors,[]);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
