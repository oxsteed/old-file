// Synthetic sourcing/order/checkout regression. No Stripe SDK network, real
// card data, actual orders, account records or payment mutations.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const en = require('../src/i18n/locales/en/common.json');
const C = en.logistics.checkout;
const R = en.logistics.requests;
const O = en.logistics.orders;
const entry = `import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route,useNavigate} from 'react-router-dom';
import Boundary from './src/components/logistics/LogisticsRouteBoundary';
import Checkout from './src/pages/logistics/CheckoutPage';
import NewRequest from './src/pages/logistics/NewRequestPage';
import RequestDetail from './src/pages/logistics/RequestDetailPage';
import Orders from './src/pages/logistics/OrdersPage';
import OrderDetail from './src/pages/logistics/OrderDetailPage';
function App(){window.navigate=useNavigate();return <Boundary><Routes><Route path="/logistics/checkout" element={<Checkout/>}/><Route path="/logistics/requests/new" element={<NewRequest/>}/><Route path="/logistics/requests/:id" element={<RequestDetail/>}/><Route path="/logistics/orders" element={<Orders/>}/><Route path="/logistics/orders/:id" element={<OrderDetail/>}/></Routes></Boundary>}
createRoot(document.getElementById('root')).render(<BrowserRouter><App/></BrowserRouter>);`;
const apiNames = [...fs.readFileSync(path.join(root,'src/api/logistics.js'),'utf8').matchAll(/export const (\w+)/g)].map(m=>m[1]);
const mockAPI = apiNames.map(name=>`export const ${name}=(...args)=>window.fixtureApi('${name}',...args);`).join('\n');
const stripeMock = `import React,{useEffect,useRef} from 'react';
export const Elements=({children})=>children;
export function CardElement({onReady,onChange,options}){
 const instance=useRef(null);
 useEffect(()=>{const card={id:++window.cardMounts};instance.current=card;window.cardElement=card;onReady?.(card);return()=>{if(window.cardElement===card)window.cardElement=null;};},[]);
 return <button type="button" id="mock-card" disabled={options.disabled} onClick={()=>onChange?.({complete:true})}>Synthetic card complete</button>;
}
const elements={getElement:()=>window.cardElement};
const stripe={confirmCardPayment:async(secret,options)=>{window.calls.push({name:'confirmCardPayment',secret,cardId:options.payment_method.card?.id}); if(!options.payment_method.card||options.payment_method.card!==window.cardElement)throw Error('card unmounted');return window.processorError?{error:{code:'synthetic-decline'}}:{paymentIntent:{status:'succeeded'}};}};
export const useElements=()=>window.stripeReady?elements:null;export const useStripe=()=>window.stripeReady?stripe:null;`;
const mocks = {
 'react-i18next':`const t=(key,opts={})=>{const v=key.split('.').reduce((x,k)=>x?.[k],window.catalog);return String(v??opts.defaultValue??key).replace(/\\{\\{(\\w+)\\}\\}/g,(_,k)=>opts[k]??'');};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang}});`,
 '../../context/AuthContext': 'export const useAuth=()=>({user:window.fixtureUser});',
 '../../api/logistics':mockAPI,
 '../../components/PageShell': 'export default function Shell({children}){return <main>{children}</main>}',
 '../../components/logistics/UnsavedChangesGuard':'export default ()=>null;',
 '../../components/quick/QuickCompose':`export default ()=>null;export const QuickModeToggle=({mode,onChange})=><button type="button" onClick={()=>onChange(mode==='detailed'?'quick':'detailed')}>Choose detailed</button>;`,
 'react-hot-toast':`export default {error: text=>window.lastToast=text,success: text=>window.lastToast=text};`,
 '@stripe/stripe-js':'export const loadStripe=async()=>null;',
 '@stripe/react-stripe-js':stripeMock,
 './LogisticsNav':'export default ()=>null;',
 '../ErrorBoundary':'export default function Boundary({children}){return children;}',
};
async function fixture({publishable=true}={}) {
 const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,outfile:'app.js',write:false,jsx:'automatic',define:{'import.meta.env.VITE_API_URL':'"/api"','import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY':publishable?'"pk_synthetic"':'""'},plugins:[{name:'synthetic-buyer',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const original=fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
 const tokens=[original.match(/:root\s*\{[^}]*\}/)?.[0],original.match(/html:not\(\.dark\),\s*\[data-theme="light"\]\s*\{[^}]*\}/)?.[0]].join('\n');
 const browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[],unexpected=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
 await page.route('**/*',route=>{const url=new URL(route.request().url());if(url.hostname!=='localhost'){unexpected.push(url.href);return route.abort();}if(url.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:js});
  const lang=url.searchParams.get('lang')||'en',theme=url.searchParams.get('theme')||'light',catalog=require(path.join(root,'src/i18n/locales',lang,'common.json'));
  return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" class="${theme==='dark'?'dark':''}" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokens}*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};window.fixtureUser={id:'fixture-buyer',role:'customer',country_code:'US'};window.calls=[];window.pending={};window.modes={};window.cardMounts=0;window.stripeReady=${!url.searchParams.has('stripeNotReady')};window.processorError=${url.searchParams.has('processorError')};window.serverStripe=${!url.searchParams.has('stripeDisabled')};window.resume=${url.searchParams.has('resume')};window.wrongScope=${url.searchParams.has('wrongScope')};window.terminalReplay=${url.searchParams.has('terminalReplay')};window.statusValue='processing';window.settledDeposit=${url.searchParams.has('settledDeposit')};window.wait=async key=>{if(window.modes[key]==='delay')await new Promise(r=>window.pending[key]=r);if(window.modes[key]==='fail')throw Error('synthetic failure');};
 const order=id=>({id,reference:'DEMO-'+id,product_title:'Fixture goods',total_landed_usd:id===1?null:0,total_product_usd:0,qty_ordered:2,status:'quoted',deposit_due_usd:20,deposit_paid_usd:5,final_due_usd:0,final_paid_usd:0,expected_arrival_date:'2026-01-05'});
 const subject=(args)=>({kind:args.orderId?'purchase_order':'pooled_participant',id:Number(args.orderId||args.participant_id),reference:'Fixture checkout',title:'Fixture goods',qty:2});
 const attempt=(payload,id=91)=>({...payload,id,buyer_user_id:'fixture-buyer',currency:'USD',status:window.statusValue,created_at:'2026-01-05T00:00:00Z',idempotency_key:'synthetic-attempt-key'});
 window.fixtureApi=async(name,...args)=>{window.calls.push({name,args});
 if(name==='getCheckoutContext'){const target=subject(args[0]);return {data:{subject:target,credit:{rail_enabled:true,eligible:true,balance_cents:20000},methods:{stripe:{enabled:window.serverStripe}},quote:{id:1,status:'accepted',currency:'USD',version:1,total_cents:15000,deposit_pct:.3,line_items:[{label:'Fixture goods',amount_cents:15000}],schedule:[{installment:'deposit',status:window.settledDeposit?'settled':'unpaid',amount_cents:4500,paid_cents:window.settledDeposit?4500:3000,outstanding_cents:window.settledDeposit?0:1500},{installment:'final',status:'unpaid',amount_cents:10500,paid_cents:0,outstanding_cents:10500}]},active_attempts:window.resume?[attempt({subject_type:target.kind,purchase_order_id:target.id,participant_id:null,installment:'deposit',method:'stripe',amount_cents:1500})]:[]}};}
 if(name==='createPaymentAttempt'){const payload={...args[0]};if(window.wrongScope)payload.purchase_order_id=999;const created=attempt(payload,91);if(window.terminalReplay)created.status='succeeded';window.lastAttempt=created;return {idempotent_replay:window.resume,data:{attempt:created,client_secret:window.terminalReplay?null:'synthetic-secret'}};}
 if(name==='getPaymentAttempt')return {data:{attempt:{...window.lastAttempt,status:window.statusValue,settled_at:window.statusValue==='succeeded'?'2026-01-05T00:00:00Z':null}}};
 if(name==='listLanes')return {data:[{id:11,name:'Fixture lane A',origin_country:'US',destination_country:'CA',risk_tier:'low'},{id:22,name:'Fixture lane B',origin_country:'US',destination_country:'FR',risk_tier:'low'}]};
 if(name==='checkLaneAccess'){await window.wait('lane-'+args[0]);return {data:{allowed:args[0]==='11'}};}
 if(name==='createSourcingRequest')return {data:{id:7}};
 if(name==='getSourcingRequest')return {data:{id:7,reference:'SR-7',title:'Fixture request',quotes:[{id:1,reference:'Q1',status:'quoted',unit_price_usd:null,freight_est_usd:0}],target_qty:0,target_unit:'unit',target_price_usd:0,budget_max_usd:null}};
 if(name==='listOrders'){const status=args[0].status||'all';await window.wait('orders-'+status);return {orders:[order(status==='draft'?3:status==='quoted'?2:1)],total:1};}
 if(name==='getOrder')return {data:order(Number(args[0]))};
 throw Error('Unexpected synthetic API '+name);};</script><script src="/app.js"></script></body></html>`});});
 return {browser,page,errors,unexpected};
}
const postCount=page=>page.evaluate(()=>window.calls.filter(c=>c.name==='createPaymentAttempt').length);
const confirmCount=page=>page.evaluate(()=>window.calls.filter(c=>c.name==='confirmCardPayment').length);
async function fillCard(page){await page.getByRole('radio',{name:new RegExp(C.method.stripe)}).check();await page.getByRole('button',{name:'Synthetic card complete'}).click();await page.getByRole('button',{name:C.confirm.continue}).click();await page.getByRole('checkbox').check();await page.getByRole('button',{name:/Confirm and pay/}).click();}

test('Stripe card remains mounted through confirmation; readiness, exact replay, processor status and scope verified without payment network',{timeout:120000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();try{
  await page.goto('http://localhost/logistics/checkout?po_id=1&stripeDisabled');await page.getByRole('radio',{name:new RegExp(C.method.stripe)}).waitFor();assert.equal(await page.getByRole('radio',{name:new RegExp(C.method.stripe)}).isDisabled(),true);assert.equal(await postCount(page),0);
  await page.goto('http://localhost/logistics/checkout?po_id=1&stripeNotReady');await page.getByRole('radio',{name:new RegExp(C.method.stripe)}).waitFor();assert.equal(await page.getByRole('radio',{name:new RegExp(C.method.stripe)}).isDisabled(),true);
  await page.goto('http://localhost/logistics/checkout?po_id=1&processorError');await page.getByRole('radio',{name:new RegExp(C.method.stripe)}).check();
  const next=page.getByRole('button',{name:C.confirm.continue});assert.equal(await next.isDisabled(),true);await page.getByRole('button',{name:'Synthetic card complete'}).click();await next.click();
  assert.equal(await page.locator('#mock-card').count(),1);assert.equal(await page.evaluate(()=>window.cardMounts),1);assert.equal(await postCount(page),0);
  await page.getByRole('checkbox').check();await page.getByRole('button',{name:/Confirm and pay/}).click();
  await page.getByText(C.errors.cardConfirmation,{exact:true}).waitFor();assert.equal(await confirmCount(page),1);assert.equal(await postCount(page),1);assert.equal(await page.getByText(C.status.failed,{exact:true}).count(),0);
  let calls=await page.evaluate(()=>window.calls);assert.equal(calls.find(c=>c.name==='createPaymentAttempt').args[0].amount_cents,1500);assert.equal(calls.find(c=>c.name==='confirmCardPayment').cardId,1);
  await page.evaluate(()=>window.statusValue='succeeded');await page.getByRole('button',{name:C.status.refresh}).click();await page.getByText(C.status.settled,{exact:true}).first().waitFor();
  await page.goto('http://localhost/logistics/checkout?po_id=1&resume');await fillCard(page);await page.getByRole('heading',{name:C.sections.status}).waitFor();calls=await page.evaluate(()=>window.calls);assert.equal(calls.find(c=>c.name==='createPaymentAttempt').args[1],'synthetic-attempt-key');assert.equal(await postCount(page),1);assert.equal(await confirmCount(page),1);
  await page.goto('http://localhost/logistics/checkout?po_id=1&resume&terminalReplay');await fillCard(page);await page.getByRole('heading',{name:C.sections.status}).waitFor();assert.equal(await confirmCount(page),0);
  await page.goto('http://localhost/logistics/checkout?po_id=1&resume&wrongScope');await fillCard(page);await page.getByText(C.errors.generic,{exact:true}).waitFor();assert.equal(await confirmCount(page),0);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});

test('checkout invalid explicit subject/installment fails closed until buyer deliberately chooses valid installment',{timeout:120000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();try{
  await page.goto('http://localhost/logistics/checkout?po_id=1&participant_id=2');await page.getByText(C.invalidSubject,{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.calls.length),0);
  await page.goto('http://localhost/logistics/checkout?po_id=1&orderId=3');await page.getByText(C.invalidSubject,{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.calls.length),0);
  await page.goto('http://localhost/logistics/checkout?po_id=1&installment=deposit&settledDeposit');await page.getByText(C.schedule.chooseInstallment,{exact:true}).last().waitFor();const picker=page.getByLabel(C.status.installment,{exact:true});assert.equal(await picker.inputValue(),'');assert.equal(await postCount(page),0);assert.equal(await page.getByRole('button',{name:C.confirm.continue}).isDisabled(),true);
  await picker.selectOption('final');await page.getByRole('radio',{name:new RegExp(C.method.credit)}).check();await page.getByRole('button',{name:C.confirm.continue}).click();await page.getByRole('checkbox').check();await page.getByRole('button',{name:/Confirm and pay/}).click();await page.getByRole('heading',{name:C.sections.status}).waitFor();const payload=await page.evaluate(()=>window.calls.find(c=>c.name==='createPaymentAttempt').args[0]);assert.equal(payload.installment,'final');assert.equal(payload.amount_cents,10500);assert.equal(await confirmCount(page),0);
  await page.goto('http://localhost/logistics/checkout?po_id=1&installment=wrong');await page.getByText(C.schedule.chooseInstallment,{exact:true}).last().waitFor();assert.equal(await page.getByLabel(C.status.installment,{exact:true}).inputValue(),'');assert.equal(await postCount(page),0);
  await page.goto('http://localhost/logistics/checkout?participant_id=7&installment=deposit');await page.getByRole('radio',{name:new RegExp(C.method.credit)}).check();await page.getByRole('button',{name:C.confirm.continue}).click();await page.getByRole('checkbox').check();await page.getByRole('button',{name:/Confirm and pay/}).click();await page.getByRole('heading',{name:C.sections.status}).waitFor();
  const participant=await page.evaluate(()=>window.calls.find(c=>c.name==='createPaymentAttempt').args[0]);assert.equal(participant.subject_type,'pooled_participant');assert.equal(participant.participant_id,7);assert.equal(participant.purchase_order_id,undefined);assert.equal(participant.installment,'deposit');assert.equal(participant.amount_cents,1500);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});

test('selected lane latest scope blocks stale permission; orders filters, Preview key and known zero remain distinct',{timeout:120000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();try{
  await page.goto('http://localhost/logistics/requests/new');await page.getByRole('button',{name:'Choose detailed'}).click();await page.getByLabel(R.titleLabel+' *',{exact:true}).fill('Fixture request');await page.getByLabel(R.categoryLabel+' *',{exact:true}).selectOption({index:1});
  await page.locator('[data-track="ui.7c5201362b.2"]').click();await page.evaluate(()=>window.modes['lane-11']='delay');const lane=page.getByLabel(R.lane,{exact:true});const next=page.locator('[data-track="ui.7c5201362b.6"]');await lane.selectOption('11');await page.waitForFunction(()=>Boolean(window.pending['lane-11']));assert.equal(await next.isDisabled(),true);
  await lane.selectOption('22');await page.getByText(/This lane is currently blocked/).waitFor();await page.evaluate(()=>window.pending['lane-11']());await page.waitForTimeout(50);assert.equal(await next.isDisabled(),true);assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='createSourcingRequest').length),0);
  await lane.selectOption('');assert.equal(await next.isEnabled(),true);await next.click();await page.getByRole('button',{name:R.submit,exact:true}).click();await page.getByRole('heading',{name:'Fixture request'}).waitFor();assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='createSourcingRequest').length),1);
  const requestPayload=await page.evaluate(()=>window.calls.find(c=>c.name==='createSourcingRequest').args[0]);assert.equal(requestPayload.lane_id,null);assert.equal(requestPayload.target_qty,null);assert.equal(requestPayload.deadline,null);
  await page.goto('http://localhost/logistics/orders');await page.getByText('DEMO-1',{exact:true}).waitFor();assert.equal(await page.locator('tbody tr td').nth(4).innerText(),'—');
  const filter=page.getByLabel(O.statusFilter,{exact:true});await page.evaluate(()=>window.modes['orders-draft']='delay');await filter.selectOption('draft');await page.waitForFunction(()=>Boolean(window.pending['orders-draft']));assert.equal(await page.getByText('DEMO-1',{exact:true}).count(),0);await filter.selectOption('quoted');await page.getByText('DEMO-2',{exact:true}).waitFor();await page.evaluate(()=>window.pending['orders-draft']());await page.waitForTimeout(50);assert.equal(await page.getByText('DEMO-3',{exact:true}).count(),0);assert.equal(await page.locator('tbody tr td').nth(4).innerText(),'$0.00');
  const preview=page.getByRole('button',{name:en.logistics.tables.preview,exact:true});await preview.focus();await page.keyboard.press('Enter');await page.getByRole('dialog').waitFor();assert.match(page.url(),/\/logistics\/orders$/);assert.match(await page.getByRole('dialog').innerText(),/\$15\.00/);assert.match(await page.getByRole('dialog').innerText(),/\$0\.00/);await page.keyboard.press('Escape');
  await page.getByRole('link',{name:O.openOrder.replace('{{ref}}','DEMO-2'),exact:true}).click();await page.getByRole('heading',{name:'Fixture goods'}).waitFor();assert.match(await page.locator('.lx-kv-divider').innerText(),/\$15\.00/);assert.match(await page.locator('.lx-kv-divider').innerText(),/\$0\.00/);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});

test('missing publishable Stripe configuration blocks card before creating an attempt',{timeout:120000},async()=>{
 const {browser,page,errors,unexpected}=await fixture({publishable:false});try{
  await page.goto('http://localhost/logistics/checkout?po_id=1');
  const card=page.getByRole('radio',{name:new RegExp(C.method.stripe)});await card.waitFor();
  assert.equal(await card.isDisabled(),true);assert.equal(await page.locator('#mock-card').count(),0);
  assert.equal(await postCount(page),0);assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});

test('buyer checkout, order list/detail and detailed request fit translated mobile and desktop themes',{timeout:120000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();try{
  for(const lang of ['en','es','fr','ht','ar'])for(const theme of ['light','dark'])for(const [route,width] of [['checkout?po_id=1',320],['orders',390],['orders/1',390],['requests/new',390]]){
   await page.setViewportSize({width,height:900});await page.goto(`http://localhost/logistics/${route}${route.includes('?')?'&':'?'}lang=${lang}&theme=${theme}`);
   if(route==='requests/new')await page.getByRole('button',{name:'Choose detailed'}).click();
   if(route==='orders')await page.locator('tbody tr').first().waitFor();
   if(route==='orders/1')await page.getByRole('heading',{name:'Fixture goods'}).waitFor();
   if(route.startsWith('checkout'))await page.getByRole('radiogroup').waitFor();
   const overflow=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth,offenders:[...document.querySelectorAll('body *')].filter(el=>{const rect=el.getBoundingClientRect();return (rect.right>innerWidth+1 || rect.left<-1)&&getComputedStyle(el).display!=='none';}).slice(0,12).map(el=>[el.tagName,el.className?.toString(),Math.round(el.getBoundingClientRect().width),Math.round(el.getBoundingClientRect().right),getComputedStyle(el).overflowX])}));
   assert.ok(overflow.width<=overflow.viewport+1,`${route} ${lang} ${theme} overflow ${JSON.stringify(overflow)}`);
   if(lang==='ar'&&theme==='dark')await page.screenshot({path:`/tmp/oxsteed-logistics-buyer-${route.replace(/[^a-z0-9]+/g,'-')}-ar-dark.png`});
  }
  await page.setViewportSize({width:1360,height:900});await page.goto('http://localhost/logistics/checkout?po_id=1&lang=en');await page.getByRole('radiogroup').waitFor();await page.screenshot({path:'/tmp/oxsteed-logistics-buyer-checkout-desktop.png'});
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});
