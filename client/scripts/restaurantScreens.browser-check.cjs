const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const exportsList=[...fs.readFileSync(path.join(root,'src/api/food.js'),'utf8').matchAll(/export (?:const|function) (\w+)/g)].map(m=>m[1]);
const foodMock=exportsList.map(name=>name==='formatFoodMoney'?`export const ${name}=(n,c='USD')=>new Intl.NumberFormat('en',{style:'currency',currency:c}).format(Number(n||0)/100);`:`export const ${name}=(...args)=>window.food('${name}',args);`).join('\n');
const catalogs=Object.fromEntries(['en','es','fr','ht','ar'].map(l=>[l,{translation:JSON.parse(fs.readFileSync(path.join(root,`src/locales/${l}.json`))),common:JSON.parse(fs.readFileSync(path.join(root,`src/i18n/locales/${l}/common.json`))),credit:JSON.parse(fs.readFileSync(path.join(root,`src/i18n/locales/${l}/credit.json`)))}]));
const fixture=`
import React from 'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route}from'react-router-dom';import i18n from'i18next';import{initReactI18next}from'react-i18next';import Screen from'./src/restaurantScreens/ManagedScreen';import Kiosk from'./src/pages/food/FoodKioskPage';import * as storage from'./src/restaurantScreens/storage';import{createScreenSync}from'./src/restaurantScreens/syncClient';
i18n.use(initReactI18next).init({lng:'en',resources:window.catalogs,interpolation:{escapeValue:false}});window.i18n=i18n;window.storage=storage;window.createScreenSync=createScreenSync;const root=createRoot(document.getElementById('root'));window.render=(route)=>root.render(<MemoryRouter key={route+Date.now()} initialEntries={[route]}><Routes><Route path='/restaurants/screens/:restaurantId/:screenRole' element={<Screen/>}/><Route path='/restaurants/kiosk/:restaurantId' element={<Kiosk/>}/></Routes></MemoryRouter>);
`;
const mockApi=`const request=(method,url,body,opts)=>window.request(method,url,body,opts);export default{get:(u,o)=>request('get',u,null,o),post:(u,b,o)=>request('post',u,b,o),put:(u,b,o)=>request('put',u,b,o),patch:(u,b,o)=>request('patch',u,b,o)};`;
test('screen control, managed workflow, offline durability, isolation and responsive layouts',{timeout:180000},async()=>{
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:fixture},bundle:true,write:false,outdir:'fixture',format:'esm',loader:{'.css':'css','.svg':'dataurl'},define:{'import.meta.env':'{}'},plugins:[{name:'screens-fixtures',setup(b){
  b.onResolve({filter:/api\/food$/},()=>({path:'food',namespace:'mock'}));b.onResolve({filter:/api\/axios$/},()=>({path:'api',namespace:'mock'}));b.onResolve({filter:/api\/restaurantDisplaySocket$/},()=>({path:'socket',namespace:'mock'}));b.onResolve({filter:/components\/PageShell$/},()=>({path:'shell',namespace:'mock'}));b.onResolve({filter:/context\/AuthContext$/},()=>({path:'auth',namespace:'mock'}));b.onResolve({filter:/\/FoodRestaurantPage$/},()=>({path:'item',namespace:'mock'}));b.onResolve({filter:/\/FoodOrderConfirmation$/},()=>({path:'confirmation',namespace:'mock'}));
  b.onLoad({filter:/.*/,namespace:'mock'},({path:p})=>({loader:'jsx',resolveDir:root,contents:{food:foodMock,api:mockApi,socket:`export const subscribeRestaurantDisplay=(id,fn)=>{window.listeners.add(fn);return()=>window.listeners.delete(fn);};`,shell:`export default function PageShell({children}){return children;}`,auth:`export const useAuth=()=>({user:window.user});`,item:`import React from'react';export function ItemModal({item,onAdd,onClose}){return <button onClick={()=>{onAdd({menuItemId:item.id,name:item.name,quantity:1,modifierIds:[],unitTotalCents:item.price_cents});onClose();}}>Add synthetic meal</button>;}`,confirmation:`import React from'react';export default function Confirmation({order,onDismiss}){return <div>Confirmed #{order.queue_number}<button onClick={onDismiss}>Start over</button></div>;}`}[p]}));
 }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css'))?.text||'';
 const styles=fs.readFileSync(path.join(root,'src/styles/FoodPages.css'),'utf8');
 // Read actual theme token blocks so visual fixtures follow production colors,
 // without loading Tailwind, external fonts, global page rules or services.
 const indexCss=fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
 const rootTheme=indexCss.match(/:root\s*\{[^}]*\}/)?.[0];
 const lightTheme=indexCss.match(/html:not\(\.dark\),\s*\[data-theme="light"\]\s*\{[^}]*\}/)?.[0];
 assert.ok(rootTheme?.includes('--font-body:') && lightTheme?.includes('--tone-error-fg:'),'complete semantic theme token declarations must exist');
 const fixtureTheme=`${rootTheme}\n${lightTheme}\n:root{--soft-bg:var(--color-surface-2)}`;
 const server=http.createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(js);}res.end(`<html><head><meta charset="utf-8"><style>${fixtureTheme}html{font-family:var(--font-body);color:var(--app-text);background:var(--app-bg)}body{margin:0}*{box-sizing:border-box}${styles}\n${css}</style></head><body><div id='root'></div><script>window.catalogs=${JSON.stringify(catalogs)};window.listeners=new Set();window.user={id:'synthetic-owner'};</script><script type='module' src='/fixture.js'></script></body></html>`);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({channel:'chrome',headless:true});const context=await browser.newContext(),page=await context.newPage();page.setDefaultTimeout(10000);let requests=[];const errors=[];page.on('pageerror',e=>errors.push(e.message));
 async function capture(name){const dir=process.env.SCREEN_CAPTURE_SOP?path.join(root,'public/sop/screenshots/restaurants/restaurant-screen-control'):'/tmp/restaurant-screens-review/sop';fs.mkdirSync(dir,{recursive:true});for(const [viewport,width,height] of [['desktop',1360,1000],['mobile',390,844]]){await page.setViewportSize({width,height});const target=name==='pair'?page.locator('.rs-form'):name==='review'?page.locator('.rs-card[role=region]'):page.locator('.rs-screen');await target.screenshot({path:path.join(dir,`${name}-${viewport}-screens-v2.jpg`),type:'jpeg',quality:80});}}
 try{
 await page.goto(`http://127.0.0.1:${server.address().port}`);await page.waitForFunction(()=>window.render);
 await page.evaluate(()=>{
 window.calls=[];window.rev=4;window.enabled=true;window.authError=false;window.total=1000;window.orders=[{id:1,queue_number:42,screen_revision:1,status:'preparing',kitchen_stage:'preparing',payment_status:'paid',fulfillment_type:'pickup',created_at:new Date().toISOString(),items:[{id:1,itemName:'Synthetic meal',quantity:1,stationLabel:'Grill',kitchenStatus:'queued',screenRevision:1,modifiers:['No onion']}]}];
 window.food=async(name,args)=>{window.calls.push({name,args});if(name==='placeFoodOrder'){if(!navigator.onLine)throw new Error('Network Error');return {order:{id:200,queue_number:200}};}if(name==='getFoodRestaurant')return {restaurant:{id:2,display_name:'Synthetic restaurant',currency_code:'USD'},menu:[{id:1,name:'Meals',items:[{id:1,name:'Synthetic meal',price_cents:1000,is_available:true}]}]};if(name==='quoteFoodOrder')return {quote:{totalCents:window.total,currencyCode:'USD',menuFingerprint:[{id:'1',name:'Synthetic meal',price:window.total,modifiers:[]}],lineItems:[{name:'Synthetic meal',quantity:1,lineTotalCents:window.total}]}};return {};};
 window.request=async(method,url,body)=>{window.calls.push({method,url,body});if(window.authError){const e=new Error('expired');e.response={status:401,data:{code:'invalid_device_credential'}};throw e;}if(!navigator.onLine)throw new Error('Network Error');
 if(url.endsWith('/control'))return {data:{enabled:window.enabled,currencyCode:'USD',devices:[{id:7,device_name:'Grill tablet',app_key:'kitchen',status:'paired',mode:'kitchen',config:{screenRole:'kitchen',stationLabel:'Grill'},connection:'online',config_version:2,configPending:true,last_seen_at:new Date().toISOString(),pending_operations:1}],locations:[{id:1,name:'Front counter'}],stations:[{id:1,station_label:'Grill'}],tickets:[{id:'00000000-0000-4000-8000-000000000001',expected_total_cents:1000,payload:{items:[{menuItemId:1,itemName:'Synthetic meal',quantity:1}]},status:'pending'}]}};
 if(url.endsWith('/enabled')){window.enabled=body.enabled;return {data:{enabled:window.enabled}};}
 if(url.endsWith('/pairing-codes'))return {data:{pairingCode:'SYNTH123'}};
 if(url.endsWith('/heartbeat'))return {data:{configChanged:(window.cfgVersion||1)>Number(body.configVersion)}};if(url.endsWith('/runtime-config'))return {data:{device:{id:7,mode:'kiosk',location_id:null,config_version:window.cfgVersion||1,config:{screenRole:'kiosk'}}}};
 if(url.endsWith('/snapshot')||url.endsWith('/screen-snapshot'))return {data:{enabled:window.enabled,creditCheckoutEnabled:window.creditEnabled===true,cursor:window.rev,deviceConfigVersion:window.cfgVersion||1,restaurant:{name:'Synthetic restaurant',acceptingOrders:window.accepting!==false},board:{restaurant:{display_name:'Synthetic restaurant'},preparing:window.orders.filter(o=>o.status!=='ready').map(o=>o.queue_number),ready:window.orders.filter(o=>o.status==='ready').map(o=>o.queue_number)},orders:structuredClone(window.orders),hasMore:false}};
 if(url.endsWith('/changes')||url.endsWith('/screen-changes'))return {data:{cursor:window.rev,events:[{revision:window.rev}],hasMore:false}};
 if(url.endsWith('/action')){const o=window.orders[0];if(url.includes('screen-items')){o.items[0].kitchenStatus=body.action==='start'?'preparing':'ready';o.items[0].screenRevision++;}else{if(body.action==='ready_for_check')o.kitchen_stage='quality_check';if(body.action==='finish_check'){o.status='ready';o.kitchen_stage='ready';}if(body.action==='hand_off')window.orders=[];o.screen_revision++;}window.rev++;return {data:{}};}
 if(url.endsWith('/offline-tickets'))return {data:{id:body.id,status:'pending'}};
 if(url.endsWith('/screen-orders'))return {data:{order:{id:99,queue_number:99}}};
 return {data:{}};};
 window.pair=(role)=>localStorage.setItem('oxsteed:screen-device:2',JSON.stringify({id:7,token:'synthetic-browser-device',role,config:{screenRole:role,stationLabel:role==='kitchen'?'Grill':null},configVersion:1,locationId:null}));
 window.wake=()=>{for(const fn of window.listeners)fn();};
 window.render('/restaurants/screens/2/control');
 });
 await page.getByRole('heading',{name:'In-store screen control center'}).waitFor();await page.getByText('Grill tablet',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Disable managed screens',exact:true}).click();await page.getByRole('button',{name:'Enable managed screens',exact:true}).waitFor();assert.equal(await page.getByRole('link',{name:'Kitchen station',exact:true}).getAttribute('href'),'/restaurants/kitchen/2');await page.getByRole('button',{name:'Enable managed screens',exact:true}).click();await page.getByRole('button',{name:'Disable managed screens',exact:true}).waitFor();
 await page.getByRole('button',{name:'Pair a screen',exact:true}).click();await page.getByLabel('Device name').fill('Pickup TV');await page.getByLabel('Screen role').selectOption('queue');await page.getByRole('button',{name:'Generate pairing code'}).click();await page.getByText('SYNTH123',{exact:true}).waitFor();

 await capture('pair');
 await page.getByRole('button',{name:'Review current items and total',exact:true}).click();
 await capture('review');await page.getByRole('button',{name:'Accept unpaid order',exact:true}).click();assert.ok(await page.evaluate(()=>window.calls.some(c=>c.url?.endsWith('/accept')&&c.body.approvedFingerprint)));
 fs.mkdirSync('/tmp/restaurant-screens-review',{recursive:true});
 for(const width of [320,390,768,1360,1600])for(const theme of ['light','dark'])for(const lang of ['en','fr','ar']){
 await page.setViewportSize({width,height:1000});await page.evaluate(async({theme,lang})=>{document.documentElement.className=theme==='dark'?'dark':'';document.documentElement.dir=lang==='ar'?'rtl':'ltr';await window.i18n.changeLanguage(lang);},{theme,lang});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,`control overflow ${width}/${theme}/${lang}`);
 const primaryContrast=await page.locator('.rs-control-actions > button').first().evaluate(button=>{
  const luminance=value=>{
   const rgb=value.match(/[\d.]+/g).slice(0,3).map(channel=>Number(channel)/255);
   const linear=rgb.map(channel=>channel<=0.04045?channel/12.92:((channel+0.055)/1.055)**2.4);
   return 0.2126*linear[0]+0.7152*linear[1]+0.0722*linear[2];
  };
  const computed=getComputedStyle(button),foreground=luminance(computed.color),background=luminance(computed.backgroundColor);
  return (Math.max(foreground,background)+0.05)/(Math.min(foreground,background)+0.05);
 });
 assert.ok(primaryContrast>=4.5,`control primary action contrast ${width}/${theme}/${lang}: ${primaryContrast}`);
 if(width===390&&lang==='ar')await page.screenshot({path:`/tmp/restaurant-screens-review/control-${width}-${theme}-ar.png`,fullPage:true});
 if((width===390||width===1360)&&lang==='en')await page.screenshot({path:`/tmp/restaurant-screens-review/control-${width}-${theme}.png`,fullPage:true});
 }

 for(const role of ['kitchen','queue','kiosk']){await page.evaluate(role=>{window.pair(role);window.render('/restaurants/screens/2/'+role);},role);await page.locator('.rs-screen').waitFor();for(const width of [320,390,768,1360,1600])for(const theme of ['light','dark'])for(const lang of ['en','fr','ar']){await page.setViewportSize({width,height:1000});await page.evaluate(async({theme,lang})=>{document.documentElement.className=theme==='dark'?'dark':'';document.documentElement.dir=lang==='ar'?'rtl':'ltr';await window.i18n.changeLanguage(lang);},{theme,lang});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,`${role} overflow ${width}/${theme}/${lang}`);}}
 await page.evaluate(async()=>{await window.i18n.changeLanguage('en');document.documentElement.dir='ltr';document.documentElement.className='';window.pair('kitchen');window.render('/restaurants/screens/2/kitchen');});
 await page.getByRole('button',{name:'Start preparation',exact:true}).waitFor();await capture('kitchen');await page.evaluate(()=>{Object.defineProperty(document.documentElement,'requestFullscreen',{configurable:true,value:()=>Promise.reject(new Error('blocked'))});});await page.getByRole('button',{name:'Fullscreen',exact:true}).click();await page.getByText('Fullscreen is unavailable. Use your browser’s fullscreen control.',{exact:true}).waitFor();await page.getByRole('button',{name:'Start preparation',exact:true}).click();await page.getByRole('button',{name:'Item ready',exact:true}).click();
 await page.evaluate(()=>{window.pair('expeditor');window.render('/restaurants/screens/2/expeditor');});await page.getByRole('button',{name:'Review assembly',exact:true}).click();await page.getByRole('button',{name:'Complete quality check',exact:true}).waitFor();await capture('expeditor');await page.getByRole('button',{name:'Complete quality check',exact:true}).click();await page.evaluate(()=>{window.pair('queue');window.render('/restaurants/screens/2/queue');});await page.getByText('42',{exact:true}).waitFor();await page.getByRole('button',{name:'Enable ready sound',exact:true}).click();assert.equal(await page.evaluate(()=>localStorage.getItem('oxsteed:queue:sound')),'1');await page.evaluate(()=>{window.pair('expeditor');window.render('/restaurants/screens/2/expeditor');});await page.getByRole('button',{name:'Confirm pickup handoff',exact:true}).click();await page.getByText('No active tickets for this screen.',{exact:true}).waitFor();

 // A keyboard-activated staff utility must not silently start a guest order.
 await page.evaluate(()=>{window.pair('kiosk');window.render('/restaurants/screens/2/kiosk');});
 await page.getByRole('button',{name:'Cashier',exact:true}).focus();
 await page.keyboard.press('Enter');
 await page.locator('.fd-cashier-panel').waitFor();
 assert.equal(await page.getByRole('button',{name:/Eat in/}).count(),0);
 await page.locator('.fd-cashier-panel').getByRole('button',{name:'Close',exact:true}).click();
 await page.getByRole('button',{name:'Touch to start your order',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:/Eat in/}).count(),0);

 await page.evaluate(()=>{window.pair('kiosk');window.render('/restaurants/screens/2/kiosk');});await page.locator('.fd-kiosk-start').waitFor();await page.evaluate(()=>{window.accepting=false;window.wake();});await page.getByText('Ordering is paused',{exact:true}).waitFor();await page.evaluate(()=>{window.accepting=true;window.wake();});await page.getByText('Touch to start your order',{exact:true}).waitFor();await page.getByText('Touch to start your order',{exact:true}).click();await page.getByRole('button',{name:/Eat in/}).click();await page.evaluate(()=>{window.cfgVersion=2;window.wake();});await page.getByText('Configuration will apply after the current guest session',{exact:false}).waitFor();assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('oxsteed:screen-device:2')).configVersion),1);await page.getByRole('button',{name:'Start over',exact:true}).click();await page.waitForFunction(()=>JSON.parse(localStorage.getItem('oxsteed:screen-device:2')).configVersion===2);await page.getByText('Touch to start your order',{exact:true}).click();await page.getByRole('button',{name:/Eat in/}).click();await page.locator('.fd-kiosk-item').click();await page.getByRole('button',{name:'Add synthetic meal',exact:true}).click();await page.locator('.fd-cartbar button').click();await page.getByLabel('Name for the order (optional)').fill('Previous synthetic guest');await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,'kiosk review fits mobile');
 await context.setOffline(true);await page.getByRole('button',{name:'Place order',exact:true}).click();await page.getByText(/Local ticket /).first().waitFor();await context.setOffline(false);await page.getByRole('button',{name:'Start over',exact:true}).click();await page.locator('.fd-kiosk-start').waitFor();await page.waitForFunction(()=>window.calls.some(c=>c.url?.endsWith('/offline-tickets')));assert.equal(await page.getByText(/Confirmed #/).count(),0,'background recovery never shows an earlier guest confirmation');
 const recovered=await page.evaluate(()=>window.calls.find(c=>c.url?.endsWith('/offline-tickets')).body);assert.ok(recovered.id);assert.equal(recovered.payload.paymentMode,'pay_at_counter');

 // A paid Credit attempt whose response is lost is recovered by reading the
 // receipt, even after the screen remounts. No credentials or debit are replayed.
 await page.evaluate(() => {
   window.creditEnabled = true;
   window.creditPosts = 0;
   const originalRequest = window.request;
   window.request = async (method, url, body, options) => {
     if (method === 'post' && url.endsWith('/screen-credit-orders')) {
       window.creditPosts++;
       window.creditAttempt = options.headers['Idempotency-Key'];
       if (body.credential !== 'synthetic-scanned-credit-card' || body.pin !== '6294') throw Error('incorrect fixture credentials');
       throw Error('simulated lost response after commit');
     }
     if (method === 'get' && url.endsWith(`/screen-credit-orders/${window.creditAttempt}`)) {
       return { data: { receipt: { orderId: '303', queueNumber: 30, amountCents: 1000, currencyCode: 'USD', paymentStatus: 'paid' } } };
     }
     return originalRequest(method, url, body, options);
   };
   window.pair('kiosk');
   window.render('/restaurants/screens/2/kiosk');
 });
 await page.getByText('Touch to start your order',{exact:true}).click();
 await page.getByRole('button',{name:/Eat in/}).click();
 await page.locator('.fd-kiosk-item').click();
 await page.getByRole('button',{name:'Add synthetic meal',exact:true}).click();
 await page.getByRole('button',{name:'Review order',exact:true}).click();
 await page.getByLabel('Scan your Credit card').fill('synthetic-scanned-credit-card');
 await page.getByLabel('Scan your Credit card').press('Enter');
 await page.getByLabel('Card PIN').fill('6294');
 await page.getByRole('button',{name:'Pay with OxSteed Credit'}).click();
 await page.getByRole('button',{name:'Check receipt'}).waitFor();
 assert.deepEqual(await page.evaluate(() => Object.values(sessionStorage)), [await page.evaluate(() => window.creditAttempt)]);
 assert.equal(await page.getByRole('button',{name:'Place order',exact:true}).count(),0);
 await page.evaluate(() => window.render('/restaurants/screens/2/kiosk'));
 await page.getByRole('button',{name:'Check receipt'}).click();
 await page.getByText('Payment confirmed',{exact:true}).waitFor();
 assert.equal(await page.evaluate(() => window.creditPosts),1);
 assert.deepEqual(await page.evaluate(() => Object.values(sessionStorage)),[]);
 await page.getByRole('button',{name:'Start over',exact:true}).click();
 await page.getByText('Touch to start your order',{exact:true}).waitFor();

 // Legacy URLs also preserve offline work as unpaid drafts, without an anonymous automatic production replay.
 await page.evaluate(()=>window.render('/restaurants/kiosk/2'));await page.getByText('Touch to start your order',{exact:true}).click();await page.getByRole('button',{name:/Eat in/}).click();await page.locator('.fd-kiosk-item').click();await page.getByRole('button',{name:'Add synthetic meal',exact:true}).click();await page.locator('.fd-cartbar button').click();await page.getByRole('button',{name:'Place order',exact:true}).waitFor();await context.setOffline(true);await page.getByRole('button',{name:'Place order',exact:true}).click();await page.getByText(/Local ticket /).first().waitFor();const legacyAttempts=await page.evaluate(()=>window.calls.filter(c=>c.name==='placeFoodOrder').length);await context.setOffline(false);await page.waitForTimeout(200);assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='placeFoodOrder').length),legacyAttempts);assert.equal((await page.evaluate(()=>window.storage.listOperations('public-kiosk:2')))[0].state,'pending');
 // Stop before testing the recovery library so only our explicit dispatch runs.
 await page.evaluate(()=>{window.render('/restaurants/screens/2/control');});await page.getByRole('heading',{name:'In-store screen control center'}).waitFor();
 const durability=await page.evaluate(async()=>{
 const s=window.storage,scope='test:2:isolated',id=crypto.randomUUID();await s.enqueueOperation(scope,{id,type:'unpaid_ticket',restaurantId:'2',payload:{items:[]}});await s.enqueueOperation(scope,{id,type:'unpaid_ticket',restaurantId:'2',payload:{items:[]}});let calls=0;await Promise.all([s.replayOperations(scope,async()=>{calls++;await new Promise(r=>setTimeout(r,100));return {ok:true};}),s.replayOperations(scope,async()=>{calls++;return {};})]);let financial=false;try{await s.enqueueOperation(scope,{id:crypto.randomUUID(),type:'refund'});}catch{financial=true;}return {calls,financial,rows:await s.listOperations(scope)};});
 assert.equal(durability.calls,1);assert.equal(durability.financial,true);assert.equal(durability.rows.length,1);

 const sibling=await context.newPage();await sibling.goto(`http://127.0.0.1:${server.address().port}`);await sibling.waitForFunction(()=>window.storage);let tabDispatches=0;await page.exposeFunction('recordDispatch',()=>{tabDispatches++;});await sibling.exposeFunction('recordDispatch',()=>{tabDispatches++;});
 await page.evaluate(async()=>{await window.storage.enqueueOperation('two-tabs',{id:crypto.randomUUID(),type:'kitchen_item',restaurantId:'2',payload:{action:'ready'}});});
 await Promise.all([page.evaluate(()=>window.storage.replayOperations('two-tabs',async()=>{await window.recordDispatch();await new Promise(r=>setTimeout(r,200));return {};})),sibling.evaluate(()=>window.storage.replayOperations('two-tabs',async()=>{await window.recordDispatch();await new Promise(r=>setTimeout(r,200));return {};}))]);assert.equal(tabDispatches,1);await sibling.close();
 await page.reload();await page.waitForFunction(()=>window.storage);assert.equal(await page.evaluate(async()=> (await window.storage.listOperations('test:2:isolated'))[0].state),'sent');
 // Missing/reordered notifications are safe: snapshot retry, pagination and stale response cancellation.
 const timing=await page.evaluate(async()=>{let snapshotCalls=0,states=[],wake;const c=window.createScreenSync({restaurantId:2,onState:s=>states.push(s),subscribe:(_id,fn)=>{wake=fn;return()=>{};},loadSnapshot:async(_id,_d,q)=>{snapshotCalls++;if(snapshotCalls===1){const e=new Error('changed');e.response={status:409,data:{code:'screen_snapshot_changed'}};throw e;}await new Promise(r=>setTimeout(r,30));return {cursor:10,orders:[{id:q.afterOrderId?2:1}],hasMore:!q.afterOrderId,nextOrderId:1};},loadChanges:async()=>({cursor:10,events:[],hasMore:false})});await new Promise(r=>setTimeout(r,150));wake();wake();await new Promise(r=>setTimeout(r,150));c.stop();return {snapshotCalls,orders:states.at(-1).snapshot.orders.length,status:states.at(-1).status};});assert.equal(timing.orders,2);assert.equal(timing.status,'online');

 const latency=await page.evaluate(async()=>{
 let revision=1,last=null,resolveNext;const waitFor=()=>new Promise(resolve=>{resolveNext=resolve;});let wake;
 const c=window.createScreenSync({restaurantId:2,subscribe:(_id,fn)=>{wake=fn;return()=>{};},onState:s=>{if(s.status==='online'&&s.cursor===revision){last=s;resolveNext?.();resolveNext=null;}},loadChanges:async(_id,_d,cursor)=>{await new Promise(r=>setTimeout(r,20));return {cursor:revision,events:cursor<revision?[{revision}]:[],hasMore:false};},loadSnapshot:async()=>{await new Promise(r=>setTimeout(r,40));return {cursor:revision,orders:[],hasMore:false};}});
 await waitFor();const samples=[];for(let i=0;i<20;i++){revision++;const start=performance.now(),next=waitFor();wake();wake();await next;samples.push(performance.now()-start);}samples.sort((a,b)=>a-b);
 await new Promise(r=>setTimeout(r,150));revision++;const start=performance.now();await waitFor();const fallback=performance.now()-start;c.stop();
 let states=[],release;const stopped=window.createScreenSync({restaurantId:2,subscribe:()=>()=>{},onState:s=>states.push(s),loadSnapshot:()=>new Promise(r=>{release=r;}),loadChanges:async()=>({cursor:1,events:[],hasMore:false})});stopped.stop();release({cursor:1,orders:[{id:'old-account'}],hasMore:false});await new Promise(r=>setTimeout(r,20));return {p95:Math.round(samples[18]),fallback:Math.round(fallback),staleResponses:states.length};
 });assert.ok(latency.p95<2000);assert.ok(latency.fallback<10000);assert.equal(latency.staleResponses,0);
 // An expiring device cannot use its cached private snapshot after a 401.
 await page.evaluate(()=>{window.request=async()=>{const e=new Error('expired');e.response={status:401,data:{code:'invalid_device_credential'}};throw e;};window.user=null;localStorage.setItem('oxsteed:screen-device:2',JSON.stringify({id:7,token:'synthetic-expired',role:'kitchen',config:{screenRole:'kitchen'}}));window.render('/restaurants/screens/2/kitchen');});
 await page.getByRole('heading',{name:'This device needs authorization before it can synchronize.'}).waitFor();
 console.log(JSON.stringify({healthyNetworkP95Ms:latency.p95,pollingFallbackMs:latency.fallback,staleResponses:latency.staleResponses}));

 const profile=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'oxsteed-screen-restart-'));let restarted;
 try{restarted=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:true});let tab=await restarted.newPage();await tab.goto(`http://127.0.0.1:${server.address().port}`);await tab.waitForFunction(()=>window.storage);await tab.evaluate(()=>window.storage.stageTicket('restart-proof',{id:'synthetic-staged',type:'unpaid_ticket',restaurantId:'2',payload:{items:[{name:'Unpaid meal'}]}}));await restarted.close();restarted=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:true});tab=await restarted.newPage();await tab.goto(`http://127.0.0.1:${server.address().port}`);await tab.waitForFunction(()=>window.storage);const persisted=await tab.evaluate(()=>window.storage.listRestaurantOperations('2'));assert.equal(persisted[0].id,'synthetic-staged');assert.equal(persisted[0].state,'submitting');}finally{await restarted?.close();fs.rmSync(profile,{recursive:true,force:true});}
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({layouts:120,offlineDurability:true,duplicateDispatch:durability.calls,snapshotRetry:timing.snapshotCalls,screenshots:'/tmp/restaurant-screens-review'}));
 }catch(error){await page.screenshot({path:'/tmp/restaurant-screens-browser-failure.png',fullPage:true});console.log((await page.locator('body').innerText()).slice(0,3000));throw error;}finally{await browser.close();await new Promise(r=>server.close(r));}
});
