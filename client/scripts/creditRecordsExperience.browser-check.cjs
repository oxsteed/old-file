const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const catalog=Object.fromEntries(['en','ar'].map(l=>[l,JSON.parse(fs.readFileSync(path.join(root,`src/locales/${l}.json`)))]));
test('credit invoices receipts tax and helper payout scoped reads and exact mock actions',{timeout:120000},async()=>{
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
  import React from'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route,useNavigate}from'react-router-dom';import i18n from'i18next';import{initReactI18next}from'react-i18next';
  import Invoices from './src/pages/InvoicesPage';import Receipts from './src/pages/ReceiptsPage';import Tax from './src/pages/TaxReportsPage';import Payouts from './src/pages/helper/HelperPayoutsPage';
  const resources=Object.fromEntries(Object.entries(window.catalog).map(([lang,translation])=>[lang,{translation,common:translation}]));
  i18n.use(initReactI18next).init({lng:'en',resources,interpolation:{escapeValue:false}});window.i18n=i18n;
  function Harness(){const [,update]=React.useState(0);window.changeUser=u=>{window.user=u;update(v=>v+1);};window.nav=useNavigate();return <Routes><Route path="/invoices" element={<Invoices/>}/><Route path="/receipts" element={<Receipts/>}/><Route path="/tax-reports" element={<Tax/>}/><Route path="/helper/payouts" element={<Payouts/>}/><Route path="*" element={<p>Destination stub</p>}/></Routes>}
  const root=createRoot(document.getElementById('root'));window.render=(path,key)=>root.render(<MemoryRouter key={key} initialEntries={[path]}><Harness/></MemoryRouter>);
 `},bundle:true,write:false,jsx:'automatic',format:'esm',outdir:'fixture',loader:{'.css':'css'},define:{'import.meta.env':'{}'},plugins:[{name:'fixture',setup(b){
  const shell='export default function Shell({children}){return <div>{children}</div>}',empty='export default function Empty(){return null;}',auth='export const useAuth=()=>({user:window.user,hasHelperAccess:window.user?.role==="helper"});';
  const axios=`export default {get:(...a)=>window.httpFixture('get',...a),post:(...a)=>window.httpFixture('post',...a),put:(...a)=>window.httpFixture('put',...a),delete:(...a)=>window.httpFixture('delete',...a)};`;
  const mocks={'../components/PageShell':shell,'../components/PageMeta':empty,'../../components/PageMeta':empty,'../components/HelperWorkNotice':empty,'../../components/Navbar':empty,'../../components/Footer':empty,'../hooks/useAuth':auth,'../../hooks/useAuth':auth,'../api/axios':axios,'../../api/axios':axios,'../components/invoices/HelperStripeConnectBanner':empty,'../components/invoices/InvoiceStripeCardPay':'export default function Pay({invoiceId,balanceCents}){return <p data-testid="stripe-rail" data-invoice={invoiceId} data-balance={balanceCents??""}>Mock Stripe eligible check only</p>;}','../components/invoices/InvoiceOxsteedCreditPay':'export default function Pay({invoiceId,balanceCents}){return <p data-testid="credit-rail" data-invoice={invoiceId} data-balance={balanceCents??""}>Mock Credit eligible check only</p>;}','../../components/stepup/stepUpPrompt':'export const requestStepUpCode=opts=>window.stepUp(opts);'};
  b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:(a.path==='./axios'&&a.importer.includes('/src/api/')?{path:'api-axios',namespace:'fixture'}:undefined));
  b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='api-axios'?axios:mocks[a.path],loader:'jsx',resolveDir:root}));
 }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const base=fs.readFileSync(path.join(root,'src/index.css'),'utf8');
 const server=http.createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(js);}
 res.setHeader('content-type','text/html;charset=utf-8');res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${base}\n${css}\nhtml{font-family:Arial,sans-serif}body{margin:0}*{box-sizing:border-box}</style><div id="root"></div><script>window.catalog=${JSON.stringify(catalog)};window.calls=[];window.writes=[];window.fx={};</script><script type="module" src="/fixture.js"></script>`);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1400,height:1000},timezoneId:'America/New_York'});const baseURL=`http://127.0.0.1:${server.address().port}`;
 await page.route('**/*',route=>route.request().url().startsWith(baseURL+'/')?route.continue():route.abort());page.setDefaultTimeout(8000);const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.log(e.message);});let serial=0;
 const t=k=>k.split('.').reduce((o,key)=>o?.[key],catalog.en);
 const customer={id:'fixture-customer',role:'customer',email:'customer@example.invalid'},helper={id:'fixture-helper',role:'helper',email:'helper@example.invalid'},other={id:'other-fixture',role:'customer',email:'other@example.invalid'};
 const invoices=[
  {id:'1',source_id:1,invoice_kind:'business',invoice_number:'USD-RECEIVED',perspective:'received',currency_code:'USD',status:'partial',total:'20.00',amount_cents:'2000',amount_paid:'5.00',client_name:'Fixture Customer',counterparty_name:'Fixture Company',issued_at:'2026-01-01',due_at:'2026-12-01'},
  {id:'tr-1',source_id:1,invoice_kind:'tool_rental',invoice_number:'JPY-RENTAL',perspective:'received',currency:'JPY',status:'paid',total:'1234.00',amount_cents:'123400',amount_paid:'1234.00',detail_href:'/tool-rentals?rentalInvoiceId=1'},
  {id:'3',source_id:3,invoice_kind:'business',invoice_number:'KWD-ISSUED',perspective:'issued',currency_code:'KWD',status:'sent',total:'2.50',amount_cents:'250',amount_paid:'0.00',client_email:'synthetic-recipient@example.invalid'},
  {id:'4',source_id:4,invoice_kind:'tool_rental',invoice_number:'UNKNOWN-INVOICE',perspective:'received',status:'sent',total:'0.00',amount_cents:'0',amount_paid:'0.00'},
 ];
 const receipts=[{id:'rental-2',kind:'tool_rental',bookingId:'2',title:'Legacy rental',amount:0,currency:null,paidAt:'2026-01-01'},{id:'job-payment-9',kind:'helper_job',paymentId:'9',jobId:'44',title:'JPY fixture job',amount:1234,currency:'JPY',paidAt:'2026-02-01'}];
 const methodList=[{id:1,method_type:'bank_account',bank_name:'Fixture bank',account_last_four:'1234',status:'verified',is_primary:false},{id:2,method_type:'paypal',paypal_email:'fixture@example.invalid',status:'pending',is_primary:false}];
 try{
  await page.goto(baseURL);await page.waitForFunction(()=>window.render);
  await page.evaluate(({customer,invoices,receipts,methodList})=>{
   window.user=customer;window.fx={invoices,receipts,methodList};
   const response=data=>({data});
   const error=(status=500,code)=>Object.assign(Error('Mock error'),{response:{status,data:{code}}});
   const wait=ms=>new Promise(r=>setTimeout(r,ms));
   window.stepUp=async opts=>{window.stepUpCall=opts;await wait(200);return window.fx.cancelStep?null:'123456';};
   window.httpFixture=async(method,url,data,config)=>{
     const f=window.fx;window.calls.push({method,url,data,config,user:window.user.id});
     if(method==='get'){
       if(url==='/invoices'){
         const view=data.params.view;
         if(f.invoiceRace&&view==='issued')await wait(300);
         if(f.invoiceRace&&view==='received')throw error();
         const rows=(window.user.id==='other-fixture'?[]:f.invoices).filter(i=>view==='all'||i.perspective===view);
         return response({invoices:rows,total:rows.length,limit:50,offset:0,view});
       }
       if(url.startsWith('/invoices/')){
         await wait(150);
         const id=url.split('/').at(-1);if(window.user.id==='other-fixture')throw error(404);
         const invoice=f.invoices.find(i=>i.id===id);if(!invoice)throw error(404);return response({invoice});
       }
       if(url.startsWith('/receipts?')){
         const params=new URLSearchParams(url.split('?')[1]);const kind=params.get('kind');
         if(f.receiptMalformed)return response({data:null,total:0,limit:50,offset:0});
         if(f.receiptRace&&kind==='tool_rental')await wait(300);
         if(f.receiptRace&&kind==='helper_job')throw error();
         const rows=(window.user.id==='other-fixture'?[]:f.receipts).filter(r=>!kind||r.kind===kind);
         return response({data:rows,total:rows.length,limit:50,offset:0});
       }
       if(url==='/payments/9/refund-history'){
         if(f.refundError)throw error();
         return response({payment:{id:'9',currency:'JPY',refunded_amount:123,amount:1234,status:'captured'},attempts:[{id:'attempt',amount_cents:123,status:'succeeded',created_at:'2026-01-01',reason:'Fixture reason'}]});
       }
       if(url==='/tax/summary'){
         const year=data.params.year;if(f.taxError)throw error();
         if(f.taxMixed)return response({year,currencies:[{currency_code:'USD',helper_earnings:{gross_cents:12025},business_revenue:{revenue_cents:0},total_expense_cents:1250,net_income_cents:10775},{currency_code:'EUR',helper_earnings:{gross_cents:0},business_revenue:{revenue_cents:3550},total_expense_cents:3000,net_income_cents:550}],form_1099_required:null,disclaimer:'Synthetic mixed report'});
         return response({year:f.taxWrongYear?year-1:year,helper_earnings:{gross_cents:1000},business_revenue:{revenue_cents:0},total_expense_cents:200,net_income_cents:800,form_1099_required:false,expense_by_category:[{category:'Fixture travel',total_cents:200}],disclaimer:'Synthetic report disclaimer'});
       }
       if(url==='/helper-registration/onboarding/status'){if(f.onboardFail)throw error();return response({onboarding_step:f.onboardPending?'profile_complete':'active',id_verified:true,terms_accepted:true,w9_completed:true});}
       if(url==='/payments/connect/status'){if(f.connectFail)throw error();return response({connected:true,payouts_enabled:true});}
       if(url==='/payments/payout/balance'){if(f.balanceFail)throw error();return response({connected:true,configured:true,payouts_enabled:true,currency:'usd',available_cents:0,pending_cents:500,instant_available_cents:1200,instant_payout_max_cents:50000,instant_payout_amount_cents:1200,tax_identity:{ready:true}});}
       if(url==='/payouts/payout-methods'){if(f.methodsFail)throw error();return response({payout_methods:f.methodList});}
       if(url==='/main-app/payouts/summary'){return response({summary:{currencyCode:'KWD',availableCents:2500,pendingCents:0,paidCents:1000,minimumWithdrawalCents:100},balances:[{currencyCode:'KWD',availableCents:2500,pendingCents:0,paidCents:1000},{currencyCode:'JPY',availableCents:1000,pendingCents:0,paidCents:0}],requests:f.request?[f.request]:[]});}
       throw Error('Unexpected GET '+url);
     }
     const payload=data==null?data:JSON.parse(JSON.stringify(data));window.writes.push({method,url,payload,config,user:window.user.id});await wait(100);
     if(url==='/invoices/3/resend-email')return response({success:true});
     if(url==='/payments/payout/instant/stepup-challenges')return response({challenge:{id:'fixture-challenge'},delivery:'totp'});
     if(url==='/payments/payout/instant')return response({status:f.payoutFailed?'failed':'pending',amount_cents:1100});
     if(url==='/payouts/payout-methods/1'&&method==='put'){f.methodList[0].is_primary=true;return response({success:true,payout_method:f.methodList[0]});}
     if(url==='/main-app/payouts'){
       if(f.timelineFail)throw error(503);f.request={id:9,amountCents:payload.amountCents,currencyCode:payload.currencyCode,status:'pending',requestedAt:'2026-01-01T12:00:00Z'};return response({request:f.request,replayed:false,contract:{moneyMoved:false}});
     }
     throw Error('Unexpected synthetic mutation '+url);
   };
  },{customer,invoices,receipts,methodList});
  async function show(path,user=customer,flags={}){await page.evaluate(({path,user,flags,serial})=>{window.user=user;Object.assign(window.fx,flags);window.calls=[];window.writes=[];window.render(path,serial);},{path,user,flags,serial:++serial});}
  async function mobile(name){await page.setViewportSize({width:390,height:900});await page.evaluate(async()=>{document.documentElement.className='dark';document.documentElement.dir='rtl';document.documentElement.lang='ar';await window.i18n.changeLanguage('ar');});await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,name);assert.equal(await page.evaluate(()=>Array.from(document.querySelectorAll('.credit-records-page button,.credit-records-page a,.credit-records-page select,.credit-records-page input:not([type=radio])')).filter(e=>e.getBoundingClientRect().height>0&&e.getBoundingClientRect().height<43).length),0,name+' touch targets');await page.screenshot({path:`/tmp/credit-records-${name}-rtl.png`,fullPage:true});await page.evaluate(async()=>{document.documentElement.className='';document.documentElement.dir='ltr';document.documentElement.lang='en';await window.i18n.changeLanguage('en');});await page.setViewportSize({width:1400,height:1000});}
  await show('/invoices');await page.getByText('USD-RECEIVED',{exact:true}).waitFor();assert.equal(await page.getByText('JPY-RENTAL',{exact:true}).count(),1);const usdRow=page.locator('article').filter({hasText:'USD-RECEIVED'});assert.ok((await usdRow.innerText()).includes('Jan 1, 2026'));assert.ok((await usdRow.innerText()).includes('Dec 1, 2026'));assert.equal((await usdRow.innerText()).includes('Nov 30, 2026'),false);
  const rentalRow=page.locator('article').filter({hasText:'JPY-RENTAL'});assert.ok((await rentalRow.innerText()).includes('¥1,234'));const unknown=page.locator('article').filter({hasText:'UNKNOWN-INVOICE'});assert.ok((await unknown.innerText()).includes(t('creditRecords.currencyUnavailable')));assert.equal(await unknown.getByText('$0.00',{exact:true}).count(),0);
  assert.ok((await page.locator('main').innerText()).includes('KWD'));await mobile('invoices');
  await page.getByRole('button',{name:t('invoices.viewAriaLabel').replace('{{invoice}}','USD-RECEIVED'),exact:true}).click();await page.getByRole('dialog').waitFor();await page.getByTestId('stripe-rail').waitFor();assert.equal(await page.getByTestId('stripe-rail').getAttribute('data-invoice'),'1');assert.equal(await page.getByTestId('stripe-rail').getAttribute('data-balance'),'1500');assert.equal(await page.getByRole('dialog').getByRole('button',{name:t('invoices.resendEmail'),exact:true}).count(),0);await mobile('invoice-dialog');await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});
  await show('/invoices?invoiceId=tr-1');await page.getByRole('dialog').getByText('JPY-RENTAL',{exact:true}).waitFor();assert.equal(await page.getByTestId('credit-rail').count(),0);await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});
  await page.evaluate(()=>window.fx.invoiceRace=true);await page.getByRole('button',{name:t('invoices.viewIssued'),exact:true}).click();await page.getByRole('button',{name:t('invoices.viewReceived'),exact:true}).click();await page.getByRole('alert').waitFor();await page.waitForTimeout(350);assert.equal(await page.getByText('KWD-ISSUED',{exact:true}).count(),0);await page.evaluate(()=>window.fx.invoiceRace=false);await page.getByRole('button',{name:t('common.retry'),exact:true}).click();await page.getByText('USD-RECEIVED',{exact:true}).waitFor();
  await page.getByRole('button',{name:t('invoices.viewIssued'),exact:true}).click();await page.getByText('KWD-ISSUED',{exact:true}).waitFor();await page.getByRole('button',{name:t('invoices.resendEmail'),exact:true}).click();await page.waitForFunction(()=>window.writes.some(w=>w.url==='/invoices/3/resend-email'));
  await page.evaluate(u=>window.changeUser(u),other);await page.getByText(t('invoices.emptyTitle'),{exact:true}).waitFor();assert.equal(await page.getByText('KWD-ISSUED',{exact:true}).count(),0);
  await show('/receipts',customer,{receiptMalformed:true});await page.getByRole('alert').waitFor();assert.equal(await page.getByText(t('receipts.emptyTitle'),{exact:true}).count(),0);await page.evaluate(()=>window.fx.receiptMalformed=false);await page.getByRole('button',{name:t('common.retry'),exact:true}).click();await page.getByText('Legacy rental',{exact:true}).waitFor();assert.equal(await page.getByRole('link',{name:t('creditRecords.openBooking')}).getAttribute('href'),'/my-bookings?bookingId=2');
  await page.evaluate(()=>window.fx.refundError=true);await page.getByRole('button',{name:t('receipts.refundHistoryShow'),exact:true}).click();await page.getByText(t('receipts.refundHistoryLoadFailed'),{exact:true}).waitFor();await page.evaluate(()=>window.fx.refundError=false);await page.getByRole('button',{name:t('common.retry'),exact:true}).click();await page.getByText('¥123',{exact:true}).waitFor();assert.equal(await page.getByText('¥1.23',{exact:true}).count(),0);await mobile('receipts');
  await page.evaluate(()=>window.fx.receiptRace=true);const kind=page.getByLabel(t('receipts.filterKind'),{exact:true});await kind.selectOption('tool_rental');await kind.selectOption('helper_job');await page.getByRole('alert').waitFor();await page.waitForTimeout(350);assert.equal(await page.getByText('Legacy rental',{exact:true}).count(),0);await page.evaluate(()=>window.fx.receiptRace=false);
  await show('/tax-reports',customer,{taxWrongYear:true});await page.getByRole('alert').waitFor();assert.equal(await page.getByText(t('taxReports.netIncome'),{exact:true}).count(),0);await page.evaluate(()=>window.fx.taxWrongYear=false);await page.getByRole('button',{name:t('common.retry'),exact:true}).click();await page.getByText(t('creditRecords.taxCurrencyUnknown'),{exact:true}).waitFor();assert.equal(await page.getByText('$10.00',{exact:true}).count(),0);await page.getByText('10.00',{exact:true}).waitFor();await mobile('tax');
  await show('/tax-reports',customer,{taxMixed:true}); await page.getByText('$120.25',{exact:true}).waitFor(); await page.getByText('€35.50',{exact:true}).waitFor(); assert.equal(await page.getByText('$155.75',{exact:true}).count(),0);
  await show('/helper/payouts',helper,{onboardFail:true,methodsFail:true,balanceFail:false,connectFail:false});await page.getByText(t('creditRecords.instantPayoutTitle'),{exact:true}).waitFor();await page.getByText('$12.00',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:t('helperPayouts.instantButton').replace('{{amount}}','$12.00'),exact:true}).isDisabled(),true);
  await page.evaluate(()=>{window.fx.onboardFail=false;window.fx.methodsFail=false;});await show('/helper/payouts',helper);await page.getByText('Fixture bank',{exact:false}).waitFor();
  const instant=page.getByRole('button',{name:t('helperPayouts.instantButton').replace('{{amount}}','$12.00'),exact:true});await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent.includes('$12.00')&&!b.disabled));
  await page.evaluate(()=>window.fx.cancelStep=true);await instant.click();await page.waitForFunction(()=>window.stepUpCall);await instant.waitFor();await page.waitForTimeout(300);assert.equal(await page.evaluate(()=>window.writes.filter(w=>w.url==='/payments/payout/instant').length),0);
  await page.evaluate(()=>{window.fx.cancelStep=false;window.fx.payoutFailed=true;});await instant.click();await page.getByText(/Payout result: Failed/).waitFor();assert.deepEqual(await page.evaluate(()=>window.writes.find(w=>w.url==='/payments/payout/instant').payload),{stepupChallengeId:'fixture-challenge',stepupCode:'123456'});
  const methodRow=page.locator('li').filter({hasText:'Fixture bank'});await methodRow.getByRole('button',{name:t('helperPayouts.methods.setPrimary'),exact:true}).click();const confirm=page.getByRole('dialog');await confirm.waitFor();await confirm.getByLabel(t('helperPayouts.methods.totpLabel'),{exact:true}).fill('123456');await confirm.getByRole('button',{name:t('common.confirm'),exact:true}).click();await confirm.waitFor({state:'hidden'});assert.deepEqual(await page.evaluate(()=>window.writes.find(w=>w.url==='/payouts/payout-methods/1').payload),{is_primary:true,totp_code:'123456'});
  const timeline=page.locator('.helper-payout-timeline');await timeline.getByLabel(t('helperG4.payoutTimeline.currency'),{exact:true}).selectOption('JPY');await timeline.getByLabel(t('helperG4.payoutTimeline.amount'),{exact:true}).fill('123');await page.evaluate(()=>window.fx.timelineFail=true);await timeline.getByRole('button',{name:t('helperG4.payoutTimeline.submit'),exact:true}).click();await timeline.getByRole('alert').waitFor();await page.evaluate(()=>window.fx.timelineFail=false);await timeline.getByRole('button',{name:t('helperG4.payoutTimeline.submit'),exact:true}).click();await timeline.getByRole('status').waitFor();const payoutWrites=await page.evaluate(()=>window.writes.filter(w=>w.url==='/main-app/payouts'));assert.equal(payoutWrites.length,2);assert.equal(payoutWrites[0].payload.amountCents,123);assert.equal(payoutWrites[0].payload.currencyCode,'JPY');assert.equal(payoutWrites[0].payload.idempotencyKey,payoutWrites[1].payload.idempotencyKey);assert.equal(payoutWrites[1].config.headers['Idempotency-Key'],payoutWrites[0].payload.idempotencyKey);await mobile('payouts');
  await show('/helper/payouts',helper);await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent.includes('$12.00')&&!b.disabled));await page.evaluate(()=>{window.stepUpCall=null;window.stepUp=async opts=>{window.stepUpCall=opts;await new Promise(r=>setTimeout(r,500));return '123456';};});await instant.click();await page.waitForFunction(()=>window.stepUpCall);await page.evaluate(u=>window.changeUser(u),other);await page.waitForTimeout(650);assert.equal(await page.evaluate(()=>window.writes.filter(w=>w.url==='/payments/payout/instant').length),0);
  assert.deepEqual(errors,[]);
 }catch(err){await page.screenshot({path:'/tmp/credit-records-failure.png',fullPage:true});throw err;}finally{await browser.close();server.closeAllConnections?.();await new Promise(r=>server.close(r));}
});
