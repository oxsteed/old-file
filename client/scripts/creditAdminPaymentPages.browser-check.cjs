const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const langs = ['en', 'es', 'fr', 'ht', 'ar'];
const catalogs = Object.fromEntries(langs.map(lang => [lang, { translation: JSON.parse(fs.readFileSync(path.join(root, 'src/locales', lang + '.json'))) }]));
const mock = `
const get = async (url, options = {}) => {
  const params = options.params || {};
  window.reads.push({url, params});
  const entry = window.fx[url + ':' + (params.status || '')] || window.fx[url];
  if (entry?.delay) await new Promise(r => setTimeout(r, entry.delay));
  if (!entry || entry.error) throw Object.assign(new Error(entry?.error || 'Unmocked read: '+url), {response:{data:{error:entry?.error}}});
  return {data:entry.data};
};
const write = method => async (url, body) => {
  window.writes.push({method,url,body});
  const entry = window.actions[method+' '+url];
  if (!entry) throw new Error('Unmocked synthetic mutation '+url);
  if(entry.delay)await new Promise(r=>setTimeout(r,entry.delay));
  if(entry.error)throw new Error(entry.error);
  return {data:entry.data};
};
export default {get, post:write('POST'), patch:write('PATCH')};
`;
const fmt = (amount, currency, digits) => new Intl.NumberFormat('en', {style:'currency',currency,currencyDisplay:'code',minimumFractionDigits:digits,maximumFractionDigits:digits}).format(amount);
const text = async (locator) => (await locator.innerText()).replace(/\u00a0/g, ' ');
const expectAmount = async (locator, amount, currency, digits) => assert.ok((await text(locator)).includes(fmt(amount,currency,digits).replace(/\u00a0/g,' ')), await text(locator));

test('credit admin money pages preserve scoped reads, exact amount display and synthetic recovery actions', {timeout:180000}, async () => {
  const bundle = await build({
    stdin:{resolveDir:root,loader:'jsx',contents:`
      import React from 'react'; import {createRoot} from 'react-dom/client';
      import {MemoryRouter} from 'react-router-dom'; import i18n from 'i18next'; import {initReactI18next} from 'react-i18next';
      import {Toaster} from 'react-hot-toast';
      import Payments from './src/admin/pages/PaymentsList';
      import Payouts from './src/admin/pages/super/Payouts';
      import Affiliate from './src/admin/pages/super/AffiliatePayouts';
      import Disputes from './src/admin/pages/super/PaymentDisputes';
      import Webhooks from './src/admin/pages/WebhookReceipts';
      import Consulting from './src/admin/pages/ConsultingPayments';
      await i18n.use(initReactI18next).init({lng:'en',resources:window.catalogs,interpolation:{escapeValue:false}});
      const root=createRoot(document.getElementById('root'));
      const pages={payments:Payments,payouts:Payouts,affiliate:Affiliate,disputes:Disputes,webhooks:Webhooks,consulting:Consulting};
      window.render=(name,key)=>{const Page=pages[name];root.render(<MemoryRouter><Page key={key}/><Toaster/></MemoryRouter>);};window.i18n=i18n;
    `},
    bundle:true,write:false,jsx:'automatic',outdir:'fixture',format:'esm',loader:{'.css':'css'},
    define:{'import.meta.env':'{}'},plugins:[{name:'synthetic-api',setup(b){
      b.onResolve({filter:/lib\/adminApi$|api\/axios$/},()=>({path:'api',namespace:'fixture'}));
      b.onResolve({filter:/stepup\/stepUpPrompt$/},()=>({path:'stepup',namespace:'fixture'}));
      b.onResolve({filter:/^\.\.\/\.\.\/i18n$/},()=>({path:'i18n',namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({
        contents:a.path==='api'?mock:a.path==='stepup'?'export async function requestStepUpCode(){return "123456";}':'export {default} from "i18next";',loader:'js',resolveDir:root,
      }));
    }}],
  });
  const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text;
  const css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
  const server=http.createServer((req,res)=>{
    if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(js);}
    res.setHeader('content-type','text/html; charset=utf-8');
    res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
      :root{--color-bg:#f8f8f5;--color-surface:#fff;--color-border:#d8d9d8;--color-border-strong:#d8d9d8;--color-text:#16213e;--color-text-muted:#465164;--color-primary:#b63b00}
      .dark{--color-bg:#101826;--color-surface:#1d293a;--color-border:#536075;--color-border-strong:#536075;--color-text:#f8fafc;--color-text-muted:#c5d0df;--color-primary:#fb923c}
      *{box-sizing:border-box}html{font-family:Arial,sans-serif;background:var(--color-bg);color:var(--color-text)}body{margin:0}p,h1,h2,h3,dl,dd{margin:0}
      button,input,select,textarea{font:inherit;background:var(--color-surface);color:inherit;border:1px solid var(--color-border);padding:8px;border-radius:8px}
      .fixed{position:fixed}.inset-0{inset:0}.z-50{z-index:50}.bg-black\\/60{background:#0009}.flex,.inline-flex{display:flex}.flex-wrap{flex-wrap:wrap}.flex-1{flex:1}.items-center{align-items:center}.justify-center{justify-content:center}.justify-end{justify-content:flex-end}.gap-2,.gap-3,.gap-4{gap:10px}.p-4,.p-6{padding:16px}.max-w-md{max-width:28rem}.w-full{width:100%}.text-fg-gray-muted{color:var(--color-text-muted)}.text-fg-white{color:var(--color-text)}.bg-white{background:var(--color-surface)}.space-y-2>*+*,.space-y-3>*+*{margin-block-start:10px}.hidden{display:none}.break-all{overflow-wrap:anywhere}.min-w-\\[720px\\]{min-width:720px}.min-w-\\[920px\\]{min-width:920px}
      ${css}</style></head><body><div id="root"></div><script>window.catalogs=${JSON.stringify(catalogs)};window.fx={};window.actions={};window.reads=[];window.writes=[];</script><script type="module" src="/fixture.js"></script></body></html>`);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1360,height:900}});
  const origin=`http://127.0.0.1:${server.address().port}`;
  await page.route('**/*', route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(8000);
  let key=0;
  async function show(name,fx,actions={}){
    await page.evaluate(({name,fx,actions,key})=>{window.fx=fx;window.actions=actions;window.reads=[];window.writes=[];window.render(name,key);},{name,fx,actions,key:++key});
    await page.locator('.ca-payment-workspace').waitFor();
  }
  async function matrix(name){
    await page.screenshot({path:`/tmp/credit-admin-${name}-desktop.png`,fullPage:true});
    await page.setViewportSize({width:390,height:900});
    for(const lang of langs)for(const dark of [false,true]){
      await page.evaluate(async({lang,dark})=>{document.documentElement.className=dark?'dark':'';document.documentElement.dir=lang==='ar'?'rtl':'ltr';await window.i18n.changeLanguage(lang);},{lang,dark});
      await page.waitForTimeout(40);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${name} ${lang} ${dark} horizontal overflow`);
      if(lang==='ar'&&dark)await page.screenshot({path:`/tmp/credit-admin-${name}-rtl-dark.png`,fullPage:true});
    }
    await page.evaluate(async()=>{document.documentElement.className='';document.documentElement.dir='ltr';await window.i18n.changeLanguage('en');});
    await page.setViewportSize({width:1360,height:900});
  }
  const pay={id:1,payer_name:'Fixture payer',payee_name:'Fixture payee',amount:'1234.00',platform_fee:'0.00',helper_payout:'1234.00',currency:'jpy',status:'captured'};
  const receipt=(id,provider)=>({id,event_id:'evt_fixture_'+id,event_type:'payment_intent.succeeded',provider,status:'failed',canReplay:provider==='stripe',attempts:1,last_seen_at:'2026-12-01T00:00:00Z'});
  const dispute={id:88,user_name:'Fixture dispute',status:'open',source_type:'payment',currency_code:'KWD',requested_refund_cents:'1005',reason:'Synthetic',opened_at:'2026-12-01T00:00:00Z'};
  const affiliate={id:7,affiliate_program_id:4,affiliate_first_name:'Fixture affiliate',payable_cents:'12345',status:'pending',period_start:'2026-12-01',period_end:'2026-12-07'};
  const fxConsulting={
    '/consulting/packages':{data:[]}, '/consulting/admin/dashboard-stats':{data:{revenue_currency:'USD',total_revenue_cents:'0',session_payout_currency:null,session_payouts_by_currency:[{currency:'USD',settled_cents:'100',pending_cents:'200'},{currency:'JPY',settled_cents:'1234',pending_cents:'0'}]}},
    '/consulting/admin/purchases':{data:[]},'/consulting/admin/payments':{data:[{id:11,payer_first_name:'Fixture consulting',amount_cents:'1005',currency:'KWD',status:'completed',stripe_payment_intent_id:'pi_fixture'}]},
    '/consulting/admin/invoices':{data:[{id:5,invoice_number:'Fixture-invoice',amount_cents:'1234',currency:'JPY',status:'sent',mark_paid_first_approver:'admin-a',mark_paid_second_approver:'admin-b'}]},
    '/consulting/admin/session-payouts':{data:[]},'/consulting/admin/session-payouts/missing':{data:[]},
  };
  try {
    await page.goto(origin);await page.waitForFunction(()=>window.render);
    await show('payments',{'/admin/payments':{data:{payments:[pay,{...pay,id:2,payer_name:'Fixture unknown',currency:null,amount:'999'}],total:2}},'/admin/payments:pending':{delay:250,data:{payments:[{...pay,payer_name:'Stale pending'}],total:1}},'/admin/payments:failed':{error:'Fixture unavailable'}});
    const payRow=page.getByRole('row').filter({hasText:'Fixture payer'});await payRow.waitFor();
    await expectAmount(payRow,1234,'JPY',0);await expectAmount(payRow,0,'JPY',0);
    assert.ok((await text(page.getByRole('row').filter({hasText:'Fixture unknown'}))).includes('—'));
    await matrix('payments');
    await page.locator('select').selectOption('pending');await page.locator('select').selectOption('failed');
    await page.getByText('Fixture unavailable').waitFor();await page.waitForTimeout(300);
    assert.equal(await page.getByText('Stale pending').count(),0);

    await show('payouts',{'/admin/payouts:completed':{data:{payouts:[{id:4,helper_name:'Fixture helper',amount:'9999',helper_payout:'1.005',currency:'KWD',status:'captured',payment_hold_status:'released'}],total:1,stats:[{currency:'KWD',completed:'1.005',pending:null,totalPaid:'1.005'}]}},'/admin/payouts:pending':{data:{payouts:[],total:0,stats:[]}}});
    await page.getByRole('button',{name:catalogs.en.translation.superPayouts.tabCompleted,exact:true}).click();
    const payoutRow=page.getByRole('row').filter({hasText:'Fixture helper'});await payoutRow.waitFor();await expectAmount(payoutRow,1.005,'KWD',3);
    assert.ok(!(await text(payoutRow)).includes('9999'));
    await page.getByRole('button',{name:catalogs.en.translation.superPayouts.details}).click();await page.getByRole('dialog').waitFor();await expectAmount(page.getByRole('dialog'),1.005,'KWD',3);
    await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'detached'});
    await matrix('payouts');

    await show('affiliate',{'/affiliate/payouts:pending':{data:{payouts:[affiliate],pagination:{total:1}}}},{
      'POST /affiliate/7/stepup-challenges':{data:{challenge:{id:'fixture-challenge'}}},
      'POST /affiliate/7/process':{data:{code:'money_movement_pending_approval'},delay:150}
    });
    await page.getByText('Fixture affiliate',{exact:true}).waitFor();await matrix('affiliate');
    await page.getByRole('button',{name:catalogs.en.translation.affiliatePayouts.process,exact:true}).click();
    await expectAmount(page.getByRole('dialog'),123.45,'USD',2);
    await page.getByRole('dialog').getByRole('button',{name:catalogs.en.translation.affiliatePayouts.process,exact:true}).click();
    await page.getByText(catalogs.en.translation.affiliatePayouts.queuedNotice).waitFor();
    assert.deepEqual(await page.evaluate(()=>window.writes),[{method:'POST',url:'/affiliate/7/stepup-challenges',body:{}},{method:'POST',url:'/affiliate/7/process',body:{stepupChallengeId:'fixture-challenge',stepupCode:'123456'}}]);

    await show('disputes',{'/admin/payment-disputes:open':{data:{disputes:[dispute],total:1}}},{
      'POST /admin/payment-disputes/stepup-challenges':{data:{challenge:{id:'fixture-dispute-challenge'}}},
      'POST /admin/payment-disputes/88/decision':{data:{dispute:{...dispute,status:'approved'}}}
    });
    await page.getByText(/Fixture dispute/).waitFor();await expectAmount(page.locator('.ca-list-card'),1.005,'KWD',3);await matrix('disputes');
    const dt=catalogs.en.translation.adminMoneyDisputes;
    await page.getByRole('button',{name:dt.decide,exact:true}).click();
    await page.getByLabel(dt.statusLabel).selectOption('approved');await page.getByLabel(dt.noteLabel).fill('Synthetic decision');
    assert.ok(await page.getByRole('button',{name:dt.reviewDecision}).isDisabled());
    await page.getByLabel(dt.noRefundReasonLabel).fill('No refund synthetic');
    await page.getByRole('button',{name:dt.reviewDecision}).click();await expectAmount(page.getByRole('dialog'),1.005,'KWD',3);
    await page.getByRole('dialog').getByRole('button',{name:dt.decide,exact:true}).click();
    await page.waitForFunction(()=>window.writes.length===2);
    assert.deepEqual(await page.evaluate(()=>window.writes.map(x=>x.body)),[{disputeId:88},{status:'approved',note:'Synthetic decision',noRefundReason:'No refund synthetic',stepupChallengeId:'fixture-dispute-challenge',stepupCode:'123456'}]);

    await show('webhooks',{'/admin/super/webhook-receipts':{data:{receipts:[receipt(1,'stripe'),receipt(2,'didit')],total:2}}},{
      'POST /admin/super/webhook-receipts/2/resolve':{data:{ok:true,code:'resolved'},delay:150},
    });
    await page.getByText('evt_fixture_1',{exact:false}).waitFor();await matrix('webhooks');
    const wt=catalogs.en.translation.adminWebhookReceipts;
    const before=await page.evaluate(()=>window.reads.length);
    await page.getByLabel(wt.restaurantIdPlaceholder).fill('-3');await page.getByText(wt.invalidRestaurant).waitFor();
    assert.equal(await page.locator('.ca-list-card').count(),0);assert.equal(await page.evaluate(()=>window.reads.length),before);
    await page.getByLabel(wt.restaurantIdPlaceholder).fill('');await page.getByText('evt_fixture_2',{exact:false}).waitFor();
    const first=page.locator('.ca-list-card').filter({hasText:'evt_fixture_1'}),second=page.locator('.ca-list-card').filter({hasText:'evt_fixture_2'});
    await first.getByRole('textbox').fill('First note');await second.getByRole('textbox').fill('Second note');
    assert.equal(await second.getByRole('button',{name:wt.replay,exact:true}).count(),0);
    await second.getByRole('button',{name:wt.resolve,exact:true}).click();
    assert.ok((await text(page.getByRole('dialog'))).includes('evt_fixture_2'));assert.ok((await text(page.getByRole('dialog'))).includes('Second note'));
    await page.getByRole('dialog').getByRole('button',{name:wt.resolve,exact:true}).click();
    await page.getByText(wt.resolveDone).waitFor();assert.deepEqual(await page.evaluate(()=>window.writes),[{method:'POST',url:'/admin/super/webhook-receipts/2/resolve',body:{note:'Second note'}}]);

    await show('consulting',fxConsulting,{'POST /consulting/admin/invoices/generate-manual':{error:'Synthetic retry',delay:100}});
    const ct=catalogs.en.translation.adminConsultingPayments;
    await page.getByText(ct.noPackages,{exact:true}).waitFor();await matrix('consulting');
    await page.getByRole('button',{name:ct.tabPayments,exact:true}).click();await expectAmount(page.getByRole('row').filter({hasText:'Fixture consulting'}),1.005,'KWD',3);
    await page.getByRole('button',{name:ct.tabInvoices,exact:true}).click();await expectAmount(page.getByRole('row').filter({hasText:'Fixture-invoice'}),1234,'JPY',0);
    await page.getByRole('button',{name:ct.generateInvoice,exact:true}).click();
    const dialog=page.getByRole('dialog');await dialog.waitFor();assert.equal(await dialog.getByRole('spinbutton').inputValue(),'');
    await dialog.getByLabel(ct.clientName).fill('Synthetic client');await dialog.getByLabel(ct.clientEmail).fill('fixture@example.test');await dialog.getByRole('spinbutton').fill('1234');
    await dialog.getByRole('button',{name:ct.generateAndSend}).click();await page.waitForFunction(()=>window.writes.length===1);
    await dialog.getByRole('button',{name:ct.generateAndSend}).click();await page.waitForFunction(()=>window.writes.length===2);
    const writes=await page.evaluate(()=>window.writes);
    assert.deepEqual(writes[0],writes[1]);assert.equal(writes[0].body.amount_cents,1234);assert.equal(writes[0].body.currency,'USD');assert.ok(writes[0].body.idempotency_key);
    await dialog.getByRole('button',{name:ct.generateAndSend}).waitFor();await page.waitForTimeout(150);await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
    assert.deepEqual(errors,[]);
  }catch(error){await page.screenshot({path:'/tmp/credit-admin-payment-pages-failure.png',fullPage:true});throw error;}
  finally{await browser.close();server.closeAllConnections?.();await new Promise(r=>server.close(r));}
});
