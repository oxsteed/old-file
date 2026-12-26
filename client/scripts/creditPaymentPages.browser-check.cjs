// Isolated operator-workspace verification. Every payout, quote
// and review record is synthetic; no real financial read, mutation or network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname,'..');



const catalog=require('../src/locales/en.json');
const entry=`import React,{useState,useEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route} from 'react-router-dom';
import {AuthContext} from './src/context/AuthContext';
import Checkout from './src/pages/CheckoutPage';
import QR from './src/pages/PayByQrPage';
import Invoice from './src/pages/PublicInvoiceView';
function App(){const [user,setUser]=useState(window.fixtureUser);window.switchUser=setUser;return <AuthContext.Provider value={{user}}><BrowserRouter><Routes><Route path="/checkout/:cartId" element={<Checkout/>}/><Route path="/pay/:code" element={<QR/>}/><Route path="/pay/:code/success" element={<QR/>}/><Route path="/invoice/p/:token" element={<Invoice/>}/></Routes></BrowserRouter></AuthContext.Provider>;}
createRoot(document.getElementById('root')).render(<App/>);`;
const authMock=`import React,{createContext,useContext} from 'react';export const AuthContext=createContext({});export const useAuth=()=>useContext(AuthContext);`;
const mocks={
 'react-i18next':`const t=(key,opts={})=>{const value=key.split('.').reduce((x,k)=>x?.[k],window.catalog);return String(typeof value==='string'?value:opts.defaultValue??key).replace(/\\{\\{(\\w+)\\}\\}/g,(_,key)=>opts[key]??'');};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang}});`,
 '../api/axios':'export default {get:(...args)=>window.fixtureApi("get",...args),post:(...args)=>window.fixtureApi("post",...args)};',
 '../../api/invoices':`export default {getInvoiceCardEligibility:(...args)=>window.fixtureApi('cardEligibility',...args),createInvoiceCardPaymentIntent:(...args)=>window.fixtureApi('invoiceIntent',...args),confirmInvoiceCardPayment:(...args)=>window.fixtureApi('invoiceConfirm',...args),getInvoiceCreditEligibility:(...args)=>window.fixtureApi('creditEligibility',...args),payInvoiceWithCredit:(...args)=>window.fixtureApi('invoiceCredit',...args)};`,
 './src/context/AuthContext':authMock,
 '../context/AuthContext':`export {useAuth} from './src/context/AuthContext';`,
 '../hooks/useAuth':`export {useAuth} from './src/context/AuthContext';`,
 '../components/PageShell':'export default function Shell({children}){return <main>{children}</main>}',
 '../components/PageMeta':'export default ()=>null;',
 '../components/OrderErrorBoundary':'export default ({children})=>children;',
 '../components/DirectPaymentRecordModal':'export default ()=>null;',
 '../components/BonusTenderToggle.jsx':'export default ()=>null;',
 '../components/AddressAutocomplete':'export default ({value,onChange,...p})=><input value={value} onChange={e=>onChange(e.target.value)} autoComplete={p.autoComplete} required={p.required}/>',
 '@stripe/stripe-js':'export const loadStripe=async()=>({});',
 '@stripe/react-stripe-js':`import React,{useEffect} from 'react';export const Elements=({children})=><div>{children}</div>;export const CardElement=({onChange})=>{useEffect(()=>{onChange?.({complete:true});},[]);return <div data-testid="hosted-card">Synthetic hosted card</div>;};export const ExpressCheckoutElement=({onReady})=>{useEffect(()=>onReady?.({availablePaymentMethods:{}}),[]);return null;};export const useStripe=()=>({confirmCardPayment:(...args)=>window.fixtureApi('stripeConfirm',...args),confirmPayment:(...args)=>window.fixtureApi('stripeExpressConfirm',...args)});export const useElements=()=>({getElement:()=>({synthetic:true})});`,
 'react-hot-toast':'export default {success:message=>window.toasts.push({kind:"success",message}),error:message=>window.toasts.push({kind:"error",message})};',
};
async function fixture(){
 const result=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,outfile:'app.js',jsx:'automatic',define:{'import.meta.env':'{}'},plugins:[{name:'credit-payment-isolated',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=result.outputFiles.find(f=>f.path.endsWith('.js')).text,css=result.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const index=fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
 const tokens=[index.match(/:root\s*\{[^}]*\}/)?.[0],index.match(/html:not\(\.dark\),\s*\[data-theme="light"\]\s*\{[^}]*\}/)?.[0]].join('\n');
 const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:390,height:844}}),errors=[],unexpected=[];
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
 await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname!=='localhost'){unexpected.push(u.href);return route.abort();}if(u.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:js});
 const lang=u.searchParams.get('lang')||'en',theme=u.searchParams.get('theme')||'light',cat=require(path.join(root,'src/locales',lang+'.json'));
 return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" class="${theme==='dark'?'dark':''}" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokens}*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(cat).replace(/</g,'\\u003c')};window.calls=[];window.toasts=[];window.pending={};window.modes={};window.fixtureUser=${JSON.stringify(u.searchParams.has('guest')?null:{id:'fixture-buyer',email:'fixture@example.test'})};window.scenario=${JSON.stringify(u.searchParams.get('scenario')||'')};window.currency=${JSON.stringify(u.searchParams.get('currency')||'USD')};window.invoiceBalance=1234;window.invoiceStatus='sent';
 const read=async key=>{if(window.modes[key]==='delay')await new Promise(resolve=>window.pending[key]=resolve);if(window.modes[key]==='fail')throw Error('fixture unavailable');};



 const cart=(id,params)=>({cartId:id,currency:window.currency,items:[{id:1,name:'Fixture '+id,quantity:1,totalPrice:1234}],subtotal:1234,total:1234,tax:0,shipping:0,discount:0,fees:0,taxIsEstimate:false,shippingIsEstimate:false,taxBlockedCode:window.scenario==='tax'?'checkout_digital_tax_counsel_gated':null,pickupAvailable:true,pickupLocations:[{known:true,sellerBusinessId:1,name:'Fixture vendor',address:{street:'Fixture street',city:'Fixture city',country:'US'}}]});
 const invoice=token=>({id:token==='invoice2'?2:1,invoice_number:'INV-'+token,status:window.invoiceStatus,currency_code:window.currency,subtotal:'12.34',total:'12.34',amount_paid:window.invoiceBalance===0?'12.34':'0.00',tax_amount:'0.00',issue_date:'2026-12-01',line_items:[{description:'Fixture zero quantity',quantity:0,unit_price:'5.00'},{description:'Fixture item',quantity:1,unit_price:'12.34'}]});
 window.fixtureApi=async(name,...args)=>{window.calls.push({name,args});const url=args[0];
 if(name==='get'){
  if(url.includes('/carts/')){const id=url.split('/')[2];await read('cart-'+id);return {data:{data:cart(id,args[1]?.params)}};}
  if(url.includes('/qr-payments/')&&url.endsWith('/receipt')){if(window.scenario==='receipt404'){const err=Error('not found');err.response={status:404};throw err;}return {data:{status:'succeeded',currency:window.currency,amount_cents:1234,recipient_name:'Fixture recipient'}};}
  if(url.includes('/qr-payments/')){return {data:{ready:true,currency:window.currency,recipient_name:'Fixture recipient',amount_cents:window.scenario==='fixed'?1234:null,credit_enabled:true,label:'Fixture QR'}};}
  if(url.includes('/businesses/invoices/public/')){const token=url.split('/').at(-1);await read('invoice-'+token);return {data:{invoice:invoice(token),business:{business_name:'Fixture business '+token}}};}
 }
 if(name==='post'){
  if(url.includes('/qr-payments/')){await read('qr-checkout');if(args[1].payment_method==='credit')return {data:{status:'paid',payment_method:'oxsteed_credit'}};throw Error('Synthetic card checkout not redirected');}
  if(url.endsWith('/payment-intent')){await read('cart-intent');return {data:{success:true,data:{orderId:44,clientSecret:'synthetic-secret',paymentIntentId:'synthetic-intent',publishableKey:'synthetic-key',currency:window.currency,subtotal:1234,total:1234,charge_total:1234,tax:0,shipping:0,taxIsEstimate:false,shippingIsEstimate:false}}};}
  if(url.endsWith('/confirm')){await read('cart-confirm');return {data:{success:true,data:{orderId:44,status:'paid'}}};}
  if(url.endsWith('/promo-quote')){await read('cart-promo');return {data:{data:{discount:100,discountedTotal:1134}}};}
 }
 if(name==='stripeConfirm'||name==='stripeExpressConfirm')return {paymentIntent:{status:'succeeded'}};
 if(name==='cardEligibility'||name==='creditEligibility')return {data:{eligible:window.currency==='USD',balanceCents:window.invoiceBalance,currency:'USD'}};
 if(name==='invoiceIntent')return {data:{data:{invoiceId:Number(url),clientSecret:'synthetic-invoice-secret',paymentIntentId:'synthetic-invoice-intent',amountCents:window.invoiceBalance,publishableKey:'synthetic-key'}}};
 if(name==='invoiceConfirm'){await read('invoice-confirm');window.invoiceStatus='paid';window.invoiceBalance=0;return {data:{success:true,data:{paymentIntentId:'synthetic-invoice-intent',status:'paid'}}};}
 if(name==='invoiceCredit'){await read('invoice-credit');window.invoiceStatus='partial';return {data:{success:true,data:{invoice:{status:'partial'},amountCents:args[1].amountCents}}};}
 throw Error('Unexpected synthetic API '+name+' '+url);};</script><script src="/app.js"></script></body></html>`});});
 return {browser,page,errors,unexpected};
}

test('QR guest/card versus signed-in credit, exact open amount, idempotency and independently scoped receipt',{timeout:60000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();const Q=catalog.qrPay;
 try{
  await page.goto('http://localhost/pay/fixture?guest&currency=KWD');await page.getByText('Fixture recipient',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:Q.payWithCredit,exact:true}).count(),0);
  const amount=page.locator('#pbq-amount');await amount.fill('1.2345');await page.locator('.pbq-btn-primary').click();await page.getByRole('alert').waitFor();
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='post').length),0);
  await amount.fill('1.234');await page.getByLabel(Q.emailLabel).fill('fixture@example.test');await page.locator('.pbq-btn-primary').click();await page.getByRole('alert').waitFor();
  let posts=await page.evaluate(()=>window.calls.filter(c=>c.name==='post'));assert.deepEqual(posts[0].args.slice(0,2),['/qr-payments/pay/fixture/checkout',{amount_cents:1234,payer_email:'fixture@example.test'}]);
  await page.locator('.pbq-btn-primary').click();await page.waitForFunction(()=>window.calls.filter(c=>c.name==='post').length===2);
  posts=await page.evaluate(()=>window.calls.filter(c=>c.name==='post'));assert.equal(posts[0].args[2].headers['Idempotency-Key'],posts[1].args[2].headers['Idempotency-Key']);
  await page.goto('http://localhost/pay/fixture?currency=JPY&scenario=fixed');await page.getByText('Fixture recipient',{exact:true}).waitFor();assert.match(await page.locator('.pbq-amount-display').innerText(),/¥1,234/);
  await page.getByRole('button',{name:Q.payWithCredit,exact:true}).click();await page.getByText(Q.creditPaidConfirmed,{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.name==='post').args.slice(0,2)),['/qr-payments/pay/fixture/checkout',{payment_method:'credit'}]);
  await page.goto('http://localhost/pay/deactivated/success?session_id=synthetic-receipt&currency=JPY');await page.getByText(Q.successTitle,{exact:true}).waitFor();assert.match(await page.locator('.pbq-receipt').innerText(),/¥1,234/);
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.name==='get').map(c=>c.args)),[['/qr-payments/pay/deactivated/receipt',{params:{session_id:'synthetic-receipt'}}]]);
  await page.goto('http://localhost/pay/deactivated/success?session_id=missing&scenario=receipt404');await page.getByText(Q.receiptUnavailable,{exact:true}).waitFor();assert.equal(await page.getByText(Q.stillConfirmingBody,{exact:true}).count(),0);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});

test('public invoice actual currency, guest/online gates, zero vs missing, scoped card confirmation and exact credit retry',{timeout:60000},async()=>{
 const {browser,page,errors,unexpected}=await fixture(),I=catalog.invoices,P=catalog.publicInvoice;
 try{
  await page.goto('http://localhost/invoice/p/invoice1?currency=KWD');await page.getByText('Fixture business invoice1',{exact:true}).waitFor();assert.match(await page.locator('.piv-amount-card').innerText(),/KWD\s*12\.340/);assert.match(await page.locator('.piv-details-grid').innerText(),/Dec 1, 2026/);
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>['creditEligibility','cardEligibility','invoiceIntent'].includes(c.name)).length),0);
  assert.match(await page.locator('tbody tr').first().innerText(),/0/);
  await page.goto('http://localhost/invoice/p/invoice1?guest');await page.getByText('Fixture business invoice1',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>['creditEligibility','cardEligibility','invoiceIntent'].includes(c.name)).length),0);
  assert.equal(await page.getByRole('link',{name:P.loginToPayCredit}).count(),1);
  await page.goto('http://localhost/invoice/p/invoice1');await page.locator('.invoice-stripe-card-cta').waitFor();
  await page.evaluate(()=>window.modes['invoice-confirm']='fail');await page.locator('.invoice-stripe-card-cta').click();await page.getByText(I.stripeConfirmRetry,{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='stripeConfirm').length),1);
  await page.evaluate(()=>window.modes['invoice-confirm']='');await page.locator('.invoice-stripe-card-cta').click();await page.getByText(P.paymentReceivedTitle,{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='stripeConfirm').length),1);
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.name==='invoiceConfirm').map(c=>c.args)),[['1',{paymentIntentId:'synthetic-invoice-intent'}],['1',{paymentIntentId:'synthetic-invoice-intent'}]]);
  await page.goto('http://localhost/invoice/p/invoice1');await page.locator('.invoice-credit-pay-btn').waitFor();
  await page.getByRole('radio',{name:I.creditPayPartial,exact:true}).check();const amount=page.locator('.invoice-credit-pay-partial-field input');
  await amount.fill('1.234');assert.equal(await page.locator('.invoice-credit-pay-btn').isDisabled(),true);await amount.fill('1.23');
  await page.evaluate(()=>window.modes['invoice-credit']='fail');await page.locator('.invoice-credit-pay-btn').click();await page.waitForFunction(()=>window.toasts.some(t=>t.kind==='error'));
  await page.evaluate(()=>window.modes['invoice-credit']='');await page.locator('.invoice-credit-pay-btn').click();await page.waitForFunction(()=>window.toasts.some(t=>t.kind==='success'));
  const payments=await page.evaluate(()=>window.calls.filter(c=>c.name==='invoiceCredit').map(c=>c.args));assert.equal(payments[0][1].amountCents,123);assert.deepEqual(payments[0],payments[1]);
  // Same browser navigation: old invoice and online children must be unmounted.
  await page.evaluate(()=>{window.modes['invoice-invoice2']='delay';history.pushState({},'', '/invoice/p/invoice2');dispatchEvent(new PopStateEvent('popstate'));});await page.waitForFunction(()=>Boolean(window.pending['invoice-invoice2']));assert.equal(await page.getByText('Fixture business invoice1',{exact:true}).count(),0);assert.equal(await page.locator('.invoice-credit-pay-btn').count(),0);
  await page.evaluate(()=>window.pending['invoice-invoice2']());await page.getByText('Fixture business invoice2',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});

test('checkout cart/account scoped state, exact KWD and JPY render, tax gate and provider-success recovery',{timeout:60000},async()=>{
 const {browser,page,errors,unexpected}=await fixture(),C=catalog.checkout;
 try{
  await page.goto('http://localhost/checkout/cart1?currency=JPY&scenario=tax');await page.getByText('Fixture cart1',{exact:true}).waitFor();await page.locator('button[role=radio]').nth(1).click();assert.match(await page.locator('.ox-checkout__item-price').innerText(),/¥1,234/);
  assert.equal(await page.locator('.ox-checkout__mobile-bar button').isDisabled(),true);assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='post').length),0);
  await page.goto('http://localhost/checkout/cart1?currency=KWD');await page.getByText('Fixture cart1',{exact:true}).waitFor();await page.locator('button[role=radio]').nth(1).click();assert.match(await page.locator('.ox-checkout__item-price').innerText(),/KWD\s*1\.234/);
  await page.evaluate(()=>window.modes['cart-intent']='delay');const primary=page.locator('.ox-checkout__mobile-bar button');await primary.click();await page.waitForFunction(()=>Boolean(window.pending['cart-intent']));assert.equal(await primary.isDisabled(),true);await page.evaluate(()=>window.pending['cart-intent']());await page.getByTestId('hosted-card').waitFor();
  const posted=await page.evaluate(()=>window.calls.find(c=>c.name==='post'&&c.args[0].endsWith('/payment-intent')).args[1]);assert.equal(posted.cartId,'cart1');assert.equal(posted.fulfillmentMethod,'pickup');assert.equal(posted.useCredit,false);assert.equal(posted.email,'fixture@example.test');
  await page.evaluate(()=>window.modes['cart-confirm']='fail');await primary.click();await page.getByText(C.cardPayConfirmRetry.replace('{{order}}','44'),{exact:true}).waitFor();assert.equal(await primary.isDisabled(),false);assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='stripeConfirm').length),1);
  await page.evaluate(()=>window.modes['cart-confirm']='');await primary.click();await page.getByText(C.cardPaySuccess.replace('{{order}}','44'),{exact:false}).waitFor();assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='stripeConfirm').length),1);
  // Cart change on an existing React route cannot retain an earlier payment intent or draft.
  await page.evaluate(()=>{window.modes['cart-cart2']='delay';history.pushState({},'', '/checkout/cart2');dispatchEvent(new PopStateEvent('popstate'));});await page.waitForFunction(()=>Boolean(window.pending['cart-cart2']));assert.equal(await page.getByText('Fixture cart1',{exact:true}).count(),0);assert.equal(await page.getByTestId('hosted-card').count(),0);
  await page.evaluate(()=>window.pending['cart-cart2']());await page.getByText('Fixture cart2',{exact:true}).waitFor();
  const street=page.getByLabel(new RegExp(C.addressStreet));await street.fill('Fixture address 123');await page.evaluate(()=>{window.modes['cart-cart2']='';window.switchUser({id:'another-fixture',email:'other@example.test'});});await page.waitForFunction(()=>document.querySelector('[autocomplete=street-address]')?.value==='');assert.equal(await street.inputValue(),'');
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});

test('payment pages: mobile 320/390, Arabic RTL light/dark, five languages and desktop',{timeout:120000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();try{
  for(const lang of ['en','es','fr','ht','ar'])for(const theme of ['light','dark'])for(const [route,width,selector] of [['checkout/cart1',390,'.ox-checkout__card'],['pay/fixture',320,'.pbq-form'],['invoice/p/invoice1',320,'.piv-panel']]){
   await page.setViewportSize({width,height:900});await page.goto(`http://localhost/${route}?lang=${lang}&theme=${theme}&guest`);await page.locator(selector).first().waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,`${route} ${lang} ${theme} overflow`);
   if(lang==='ar'&&theme==='dark')await page.screenshot({path:`/tmp/credit-phase1-${route.split('/')[0]}-ar-dark.png`});
  }
  await page.setViewportSize({width:1360,height:900});for(const [route,selector] of [['checkout/cart1','.ox-checkout__card'],['pay/fixture','.pbq-form'],['invoice/p/invoice1','.piv-panel']]){await page.goto(`http://localhost/${route}?guest`);await page.locator(selector).first().waitFor();await page.screenshot({path:`/tmp/credit-phase1-${route.split('/')[0]}-desktop.png`});}
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});
