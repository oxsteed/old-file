// Isolated buyer finance/payment history verification. Every record, estimate
// and refund case is synthetic; no real financial read, mutation or network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname,'..');
const catalog = {...require('../src/i18n/locales/en/common.json'),common:require('../src/locales/en.json').common};
const F = catalog.logistics.finance;
const P = catalog.logistics.checkout.payments;
const entry = `import React from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route} from 'react-router-dom';
import Finance from './src/pages/logistics/LogisticsFinancePage';
import Payments from './src/pages/logistics/LogisticsPaymentsPage';
createRoot(document.getElementById('root')).render(<BrowserRouter><Routes><Route path="/logistics/finance" element={<Finance/>}/><Route path="/logistics/payments" element={<Payments/>}/></Routes></BrowserRouter>);`;
const mocks={
 'react-i18next':`const t=(key,opts={})=>{const value=key.split('.').reduce((x,k)=>x?.[k],window.catalog);return String(typeof value==='string'?value:opts.defaultValue??key).replace(/\\{\\{(\\w+)\\}\\}/g,(_,key)=>opts[key]??'');};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang}});`,
 '../../api/logistics': ['listOrders','listLanes','listRefundCases','createRefundCase','previewLandedCost','listMyPaymentAttempts'].map(name=>`export const ${name}=(...args)=>window.fixtureApi('${name}',...args);`).join('\n'),
 '../../components/PageShell':'export default function Shell({children}){return <main>{children}</main>}',
 '../../context/AuthContext':'export const useAuth=()=>({user:{id:"synthetic-buyer",role:"customer"}});',
 './LogisticsNav':'export default ()=>null;',
 'react-hot-toast':'export default {success: message=>window.toasts.push({kind:"success",message}),error:message=>window.toasts.push({kind:"error",message})};',
};
async function fixture(){
 const result=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'finance-isolated',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=result.outputFiles.find(f=>f.path.endsWith('.js')).text,css=result.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const index=fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
 const tokens=[index.match(/:root\s*\{[^}]*\}/)?.[0],index.match(/html:not\(\.dark\),\s*\[data-theme="light"\]\s*\{[^}]*\}/)?.[0]].join('\n');
 const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:390,height:844}}),errors=[],unexpected=[];
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
 await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname!=='localhost'){unexpected.push(u.href);return route.abort();}if(u.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:js});
 const lang=u.searchParams.get('lang')||'en',theme=u.searchParams.get('theme')||'light',cat={...require(path.join(root,'src/i18n/locales',lang,'common.json')),common:require(path.join(root,'src/locales',lang+'.json')).common};
 return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" class="${theme==='dark'?'dark':''}" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokens}*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(cat).replace(/</g,'\\u003c')};window.calls=[];window.toasts=[];window.pending={};window.modes={};window.large=${u.searchParams.has('large')};window.independentFailure=${u.searchParams.has('failure')};if(window.independentFailure)window.modes.orders='fail';
 const read=async key=>{if(window.modes[key]==='delay')await new Promise(resolve=>window.pending[key]=resolve);if(window.modes[key]==='fail')throw Error('fixture unavailable');};
 const orders=()=>window.large?Array.from({length:100},(_,i)=>({id:i+1,reference:'LARGE-'+(i+1),status:'quoted',total_landed_usd:'999999999999.99',deposit_paid_usd:'0',qty_ordered:1})): [{id:1,reference:'DEMO-1',status:'quoted',total_landed_usd:null,deposit_paid_usd:'0',qty_ordered:2,product_title:'Fixture first'},{id:2,reference:'DEMO-2',status:'in_transit',total_landed_usd:'1234.56',deposit_paid_usd:'45.67',qty_ordered:1,product_title:'Fixture second'}];
 const attempt=(id,status,overrides={})=>({id,reference:'PAY-'+id,status,subject_type:'purchase_order',purchase_order_id:10,participant_id:null,installment:'deposit',method:'credit',currency:'USD',amount_cents:1234,created_at:'2026-01-05T00:00:00Z',...overrides});
 const paymentRows=[attempt(1,'pending',{amount_cents:0}),attempt(2,'processing',{subject_type:'pooled_participant',purchase_order_id:null,participant_id:20,installment:'final',method:'stripe',amount_cents:'900719925474099312345'}),attempt(3,'succeeded',{settled_at:'2026-01-05T10:00:00Z'}),attempt(4,'failed'),attempt(5,'canceled'),attempt(6,'refunded'),attempt(7,'superseded'),attempt(8,'processing',{purchase_order_id:10,participant_id:20,amount_cents:null}),attempt(9,'pending',{method:'future-method',installment:'unknown',currency:null}),attempt(10,'succeeded',{settled_at:null}),...Array.from({length:40},(_,i)=>attempt(i+11,'canceled'))];
 window.fixtureApi=async(name,...args)=>{window.calls.push({name,args});
 if(name==='listOrders'){await read('orders');return {orders:orders(),total:123};}
 if(name==='listLanes'){await read('lanes');return {data:[{id:4,name:'Fixture lane'}]};}
 if(name==='listRefundCases'){await read('refunds');return {data:[{id:1,reference:'REF-ZERO',status:'submitted',requested_amount_usd:'0.00'},{id:2,reference:'REF-UNKNOWN',status:'submitted',requested_amount_usd:null}]};}
 if(name==='previewLandedCost'){const p=args[0];await read('sim-'+p.unit_product_cost_usd);const cost=Number(p.unit_product_cost_usd);return {data:{qty:Number(p.qty),unitCost:{product:cost,landed:cost+2},totals:{landed:(cost+2)*Number(p.qty)},markupPct:0,fallback:cost===20}};}
 if(name==='createRefundCase'){await read('create-refund');return {success:true,data:{id:3,reference:'SYNTHETIC-CASE'}};}
 if(name==='listMyPaymentAttempts'){const offset=args[0].offset;await read('payments-'+offset);return {data:{attempts:offset===0?paymentRows:[attempt(51,'pending')],total:51,limit:50,offset}};}
 throw Error('Unexpected synthetic API '+name);};</script><script src="/app.js"></script></body></html>`});});
 return {browser,page,errors,unexpected};
}

test('finance loaded scope, exact large aggregates, independently failed read, stale simulator and positive refund case', {timeout:120000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();try{
  await page.goto('http://localhost/logistics/finance?failure');await page.getByRole('heading',{name:F.recentOrders}).first().waitFor();await page.getByRole('alert').first().waitFor();assert.equal(await page.locator('.lx-kpi-value').count(),0);
  await page.getByText('REF-ZERO',{exact:true}).waitFor();assert.equal(await page.getByLabel(F.simulator.lane,{exact:true}).isEnabled(),true);assert.equal(await page.getByLabel(F.refundForm.purchaseOrder,{exact:true}).isDisabled(),true);
  await page.goto('http://localhost/logistics/finance');await page.locator('.lx-kpi-value').first().waitFor();assert.equal(await page.locator('.lx-kpi-value').first().innerText(),'—');assert.equal(await page.locator('.lx-kpi-value').nth(1).innerText(),'$45.67');assert.match(await page.locator('.logistics-finance-scope').innerText(),/2.*123/);
  assert.equal(await page.getByRole('columnheader',{name:F.headers.remaining,exact:true}).count(),0);assert.match(await page.getByRole('link',{name:'DEMO-1',exact:true}).getAttribute('href'),/orders\/1$/);
  assert.match(await page.locator('article').filter({hasText:'REF-ZERO'}).innerText(),/\$0\.00/);assert.match(await page.locator('article').filter({hasText:'REF-UNKNOWN'}).innerText(),/—/);
  await page.getByLabel(F.simulator.productCost,{exact:true}).fill('10');await page.getByLabel(F.simulator.quantity,{exact:true}).fill('2');await page.getByLabel(F.simulator.lane,{exact:true}).selectOption('4');
  await page.evaluate(()=>window.modes['sim-10']='delay');const calculate=page.getByRole('button',{name:F.simulator.calculate,exact:true});await calculate.click();await page.waitForFunction(()=>Boolean(window.pending['sim-10']));await page.getByLabel(F.simulator.productCost,{exact:true}).fill('20');await page.evaluate(()=>window.pending['sim-10']());await page.waitForTimeout(50);assert.equal(await page.locator('.logistics-finance-total').count(),0);
  await calculate.click();await page.getByText(F.simulator.unavailable,{exact:true}).waitFor();assert.equal(await page.locator('.logistics-finance-total').count(),0);
  await page.getByLabel(F.simulator.productCost,{exact:true}).fill('30');await calculate.click();await page.locator('.logistics-finance-total').waitFor();assert.match(await page.locator('.logistics-finance-total').innerText(),/\$32\.00/);
  const refund=page.getByRole('button',{name:F.refundForm.submit,exact:true});await page.getByLabel(F.refundForm.purchaseOrder,{exact:true}).selectOption('1');await page.getByLabel(F.refundForm.reason,{exact:true}).fill('Synthetic review reason');const amount=page.getByLabel(F.refundForm.amount,{exact:true});for(const v of ['0','-1','1.234']){await amount.fill(v);assert.equal(await refund.isDisabled(),true);}
  await amount.fill('12.34');await page.getByLabel(F.refundForm.notes,{exact:true}).fill('Synthetic note');await page.evaluate(()=>window.modes.refunds='fail');await refund.click();await page.waitForFunction(()=>window.toasts.some(t=>t.kind==='success'));const payload=await page.evaluate(()=>window.calls.filter(c=>c.name==='createRefundCase').map(c=>c.args[0]));assert.deepEqual(payload,[{purchase_order_id:'1',refund_reason:'Synthetic review reason',requested_amount_usd:'12.34',notes:'Synthetic note'}]);assert.equal(await amount.inputValue(),'');assert.equal(await page.getByRole('button',{name:F.refundForm.submit,exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.toasts.filter(t=>t.kind==='error').length),0);
  await page.goto('http://localhost/logistics/finance?large');await page.locator('.lx-kpi-value').first().waitFor();assert.equal(await page.locator('.lx-kpi-value').first().innerText(),'$99,999,999,999,999.00');assert.match(await page.locator('.logistics-finance-scope').innerText(),/100.*123/);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});

test('payment history statuses and exact scopes, unknown currencies/methods, large USD cents, paginated stale scope', {timeout:120000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();try{
  await page.goto('http://localhost/logistics/payments');const row=id=>page.locator('tbody tr').filter({hasText:new RegExp('PAY-'+id+'(?![0-9])')});await row(1).waitFor();
  assert.match(await row(1).innerText(),/\$0\.00/);assert.match(await row(1).innerText(),new RegExp(P.awaitingBadge));assert.equal(await row(1).getByRole('link').getAttribute('href'),'/logistics/checkout?purchase_order_id=10&installment=deposit');
  assert.match(await row(2).innerText(),/\$9,007,199,254,740,993,123\.45/);assert.equal(await row(2).getByRole('link').getAttribute('href'),'/logistics/checkout?participant_id=20&installment=final');
  assert.match(await row(3).innerText(),new RegExp(P.settledBadge));
  for(const id of [4,5,6,7,10])assert.equal(await row(id).getByText(P.awaitingBadge,{exact:true}).count(),0);
  for(const id of [3,6,7,8,9,10])assert.equal(await row(id).getByRole('link').count(),0);
  assert.equal(await row(10).getByText(P.settledBadge,{exact:true}).count(),0);
  assert.equal(await row(9).getByText(catalog.common.unknown,{exact:true}).count(),2);assert.match(await row(8).innerText(),/—/);
  await page.evaluate(()=>window.modes['payments-50']='delay');const next=page.getByRole('button',{name:catalog.logistics.hub.nextPage,exact:true});await next.focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>Boolean(window.pending['payments-50']));assert.equal(await row(1).count(),0);await page.evaluate(()=>window.pending['payments-50']());await row(51).waitFor();assert.equal(await row(1).count(),0);assert.match(await page.locator('.logistics-finance-scope').innerText(),/51.*51/);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});

test('finance/payment history five locales and themes, mobile scrolling and desktop', {timeout:120000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();try{
  for(const lang of ['en','es','fr','ht','ar'])for(const theme of ['light','dark'])for(const [route,width] of [['finance',390],['payments',320]]){
   await page.setViewportSize({width,height:900});await page.goto(`http://localhost/logistics/${route}?lang=${lang}&theme=${theme}`);await page.locator('tbody tr').first().waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,`${route} ${lang} ${theme}`);
   if(lang==='ar'&&theme==='dark')await page.screenshot({path:`/tmp/oxsteed-logistics-${route}-ar-dark.png`});
  }
  await page.setViewportSize({width:1360,height:900});await page.goto('http://localhost/logistics/finance?lang=en');await page.locator('tbody tr').first().waitFor();await page.screenshot({path:'/tmp/oxsteed-logistics-finance-desktop.png'});
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});
