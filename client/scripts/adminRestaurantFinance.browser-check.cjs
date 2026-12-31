const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname,'..');
const catalogs=Object.fromEntries(['en','ar'].map(lang=>[lang,{
  translation:JSON.parse(fs.readFileSync(path.join(root,`src/locales/${lang}.json`))),
  common:JSON.parse(fs.readFileSync(path.join(root,`src/i18n/locales/${lang}/common.json`))),
  credit:JSON.parse(fs.readFileSync(path.join(root,`src/i18n/locales/${lang}/credit.json`)))
}]));
const mockApi=`const get=async(url,opts={})=>{const params=opts.params||{};window.reads.push({url,params});const key=Object.hasOwn(window.fx,url+':'+(params.status||''))?url+':'+params.status:url;const entry=window.fx[key];if(entry?.delay)await new Promise(r=>setTimeout(r,entry.delay));if(!entry||entry.error)throw Object.assign(new Error(entry?.error||'Unmocked fixture read: '+url),{response:{data:{message:entry?.error}}});return {data:entry.data};};const forbidden=async(...args)=>{window.writes.push(args);throw new Error('No mutations permitted');};export default {get,post:forbidden,put:forbidden,patch:forbidden,delete:forbidden};`;
test('admin restaurant payouts, payroll, top-ups and wallet credit: scoped money and read-only confirmation smoke', {timeout:120000},async()=>{
  const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
    import React from 'react';import {createRoot} from 'react-dom/client';
    import {MemoryRouter} from 'react-router-dom';import i18n from 'i18next';import {initReactI18next} from 'react-i18next';
    import Payouts from './src/admin/pages/super/RestaurantPayouts';import PayRuns from './src/admin/pages/super/RestaurantPayRuns';import Topups from './src/admin/pages/super/RestaurantTopupApprovals';import Credit from './src/admin/pages/super/RestaurantCreditAdmin';
    i18n.use(initReactI18next).init({lng:'en',resources:window.catalogs,interpolation:{escapeValue:false}});
    window.i18n=i18n;const root=createRoot(document.getElementById('root'));
    const pages={payouts:Payouts,payruns:PayRuns,topups:Topups,credit:Credit};
    window.render=(kind,key)=>{const Page=pages[kind];root.render(<MemoryRouter><Page key={key}/></MemoryRouter>);};
  `},bundle:true,write:false,jsx:'automatic',outdir:'fixture',format:'esm',loader:{'.css':'css'},define:{'import.meta.env':'{}'},plugins:[{name:'mock-admin',setup(b){
    b.onResolve({filter:/lib\/adminApi$/},()=>({path:'api',namespace:'fixture'}));
    b.onResolve({filter:/stepup\/stepUpPrompt$/},()=>({path:'stepup',namespace:'fixture'}));
    b.onResolve({filter:/^\.\.\/\.\.\/\.\.\/\.\.\/i18n$/},()=>({path:'i18n',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:a.path==='api'?mockApi:a.path==='stepup'?'export async function requestStepUpCode(){throw new Error("Unrequested step-up");}':'export {default} from "i18next";',loader:'js',resolveDir:root}));
  }}]});
  const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
  const server=http.createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(js);}
    res.setHeader('content-type','text/html; charset=utf-8');res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--font-body:Arial,sans-serif;--color-bg:#f8f8f5;--color-surface:white;--color-border-strong:#d8d9d8;--color-text:#16213e;--color-text-muted:#465164;--color-action:#b33e00;--color-action-hover:#9a3412;--color-on-action:white;--tone-primary-bg:#fff0df;--tone-primary-fg:#9a3412}.dark{--color-bg:#0b1220;--color-surface:#162133;--color-border-strong:#475569;--color-text:#e2e8f0;--color-text-muted:#cbd5e1;--tone-primary-bg:#503714;--tone-primary-fg:#fde68a;--color-action:#fb923c;--color-action-hover:#fdba74;--color-on-action:#1a110b}html{font-family:Arial;background:var(--color-bg);color:var(--color-text)}body{margin:0}*{box-sizing:border-box}button,input,select,textarea{font:inherit;color:inherit;background:var(--color-surface);border:1px solid var(--color-border-strong);padding:8px;border-radius:8px}button:disabled{opacity:.5}.fixed{position:fixed}.inset-0{inset:0}.z-50{z-index:50}.bg-black\\/70{background:rgb(0 0 0 / 70%)}.flex,.inline-flex{display:flex}.flex-wrap{flex-wrap:wrap}.flex-col{flex-direction:column}.flex-col-reverse{flex-direction:column-reverse}.items-center{align-items:center}.justify-center{justify-content:center}.justify-between{justify-content:space-between}.gap-2,.gap-3,.gap-4,.gap-5{gap:10px}.p-4,.p-5{padding:16px}.w-full{width:100%}.max-w-lg{max-width:32rem}.min-w-0{min-width:0}.shrink-0{flex-shrink:0}.overflow-x-auto{overflow-x:auto}.space-y-3>*+*,.space-y-5>*+*{margin-block-start:10px}svg{max-width:100%}.h-4,.h-5{height:20px;width:20px}.grid{display:grid}.block{display:block}.rounded-xl{border-radius:12px}.text-fg-gray-muted{color:var(--color-text-muted)}${css}</style></head><body><div id="root"></div><script>window.catalogs=${JSON.stringify(catalogs)};window.fx={};window.reads=[];window.writes=[];</script><script type="module" src="/fixture.js"></script></body></html>`);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1360,height:900}});
  await page.route('**/*',r=>r.request().url().startsWith(`http://127.0.0.1:${server.address().port}/`)?r.continue():r.abort());
  page.setDefaultTimeout(8000);const errors=[];page.on('pageerror',e=>errors.push(e.message));let key=0;
  async function show(kind,fx){await page.evaluate(({kind,fx,key})=>{window.fx=fx;window.reads=[];window.writes=[];window.render(kind,key);},{kind,fx,key:++key});}
  async function layout(kind){
    await page.setViewportSize({width:390,height:900});await page.evaluate(async()=>{document.documentElement.className='dark';document.documentElement.dir='rtl';await window.i18n.changeLanguage('ar');});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,kind+' overflow');
    await page.screenshot({path:`/tmp/admin-restaurant-${kind}-390-rtl.png`,fullPage:true});
    await page.evaluate(async()=>{document.documentElement.className='';document.documentElement.dir='ltr';await window.i18n.changeLanguage('en');});await page.setViewportSize({width:1360,height:900});
  }
  const fmt=(n,c)=>new Intl.NumberFormat('en',{style:'currency',currency:c}).format(n/10**new Intl.NumberFormat('en',{style:'currency',currency:c}).resolvedOptions().maximumFractionDigits);
  const payout={id:17,restaurant_id:4,restaurant_name:'Fixture Kyoto',amount_cents:1234,currency_code:'JPY',status:'requested'};
  const listPayouts={payouts:[payout],total:1};
  const runs=[{id:41,restaurant_id:4,restaurant_name:'Fixture Kyoto',status:'finalized',currency_code:'JPY',totals:{total_pay_cents:1234,currency:'USD'},linked_payout_cents:0,payout_link_count:0},{id:42,restaurant_id:5,restaurant_name:'Fixture Kuwait',status:'paid',currency_code:'KWD',totals:{total_pay_cents:1005,currency:'USD'},linked_payout_cents:1005,payout_link_count:1}];
  const walletA={accountId:'101',restaurantId:'4',restaurantName:'Fixture Kyoto',customerName:'Fixture Customer A',currencyCode:'JPY',balanceCents:1234,reservedCents:10,availableBalanceCents:1224,status:'active'};
  const walletB={accountId:'102',restaurantId:'5',restaurantName:'Fixture Kuwait',customerName:'Fixture Customer B',currencyCode:'KWD',balanceCents:1005,reservedCents:5,availableBalanceCents:1000,status:'active'};
  const overview={wallets:[walletA,walletB],restaurants:[{id:'4',name:'Fixture Kyoto'},{id:'5',name:'Fixture Kuwait'}],pagination:{page:1,total:2,totalPages:1},summary:{totalWallets:2,totalRestaurants:2,activeWallets:2,currencyCount:2,totalBalanceCents:2239,totalAvailableCents:2224,totalReservedCents:15,pendingLoadRequests:0,activeHolds:0,currencyBreakdown:[{currency:'JPY',walletCount:1,balanceCents:1234,reservedCents:10,availableCents:1224},{currency:'KWD',walletCount:1,balanceCents:1005,reservedCents:5,availableCents:1000}]},pendingRequests:[],recentActivity:[]};
  try{
    await page.goto(`http://127.0.0.1:${server.address().port}`);await page.waitForFunction(()=>window.render);
    await show('payouts',{'/admin/restaurant-payouts:requested':{data:listPayouts},'/admin/restaurant-payouts:completed':{error:'Synthetic unavailable'},'/admin/restaurant-payouts:approved':{data:{payouts:[],total:0}}});
    await page.getByText('Fixture Kyoto',{exact:false}).waitFor();assert.ok((await page.locator('.admin-queue-row').innerText()).includes(fmt(1234,'JPY')));
    await page.getByRole('button',{name:'Approve & pay',exact:true}).click();
    const payoutDialog=page.getByRole('dialog');await payoutDialog.waitFor();assert.ok((await payoutDialog.innerText()).includes(fmt(1234,'JPY')));assert.ok((await payoutDialog.innerText()).includes('Fixture Kyoto'));
    await page.keyboard.press('Escape');await payoutDialog.waitFor({state:'detached'});assert.equal(await page.evaluate(()=>window.writes.length),0);
    await layout('payouts');await page.getByRole('button',{name:'Completed',exact:true}).click();await page.getByText('Synthetic unavailable').waitFor();assert.equal(await page.getByText('Fixture Kyoto',{exact:false}).count(),0);
    await page.getByRole('button',{name:'Approved',exact:true}).click();await page.getByText('No payouts in this state.').waitFor();
    await show('payruns',{'/admin/restaurant-pay-runs':{data:{payRuns:runs,total:2}},'/admin/restaurant-pay-runs/41':{data:{payRun:{...runs[0],payoutLinks:[],lines:[]}},delay:300},'/admin/restaurant-pay-runs/42':{error:'Run 42 unavailable'}});
    await page.getByText(/Fixture Kyoto.*Pay run 41/).waitFor();
    const runA=page.locator('.admin-payrun-row').filter({hasText:'Fixture Kyoto'}),runB=page.locator('.admin-payrun-row').filter({hasText:'Fixture Kuwait'});
    assert.ok((await runA.innerText()).includes(fmt(1234,'JPY')));assert.ok((await runB.innerText()).includes(fmt(1005,'KWD')));
    await runA.getByRole('button',{name:'Show detail'}).click();await runB.getByRole('button',{name:'Show detail'}).click();
    await runB.getByRole('alert').waitFor();await page.waitForTimeout(350);
    assert.equal(await runA.getByText('No payouts linked to this run yet.').count(),0);
    assert.equal(await runB.getByText('Run 42 unavailable').count(),1);
    await layout('payruns');
    const readsBeforeInvalid = await page.evaluate(()=>window.reads.filter(r=>r.url==='/admin/restaurant-pay-runs').length);
    await page.getByLabel('Restaurant id').fill('abc');await page.getByText('Could not load pay runs.',{exact:true}).waitFor();
    assert.equal(await page.locator('.admin-payrun-row').count(),0);
    assert.equal(await page.evaluate(()=>window.reads.filter(r=>r.url==='/admin/restaurant-pay-runs').length),readsBeforeInvalid);
    await page.getByLabel('Restaurant id').fill('');await page.getByText(/Fixture Kyoto.*Pay run 41/).waitFor();
    const apps={applications:[{restaurantId:4,restaurantName:'Fixture Kyoto',restaurantCurrency:'JPY',status:'pending',restaurantStatus:'active',version:2}],total:1};
    await show('topups',{'/admin/restaurant-topups/applications:pending':{data:apps},'/admin/restaurant-topups/applications:approved':{error:'Topup read unavailable'},'/admin/restaurant-topups/topups/1001':{data:{topup:{id:'1001',restaurantId:'5',restaurantName:'Fixture Kuwait',amountCents:1005,currency:'KWD',status:'succeeded'}}}});
    await page.getByText('Fixture Kyoto',{exact:true}).waitFor();await page.getByRole('button',{name:'Reject',exact:true}).click();
    const topupDialog=page.getByRole('dialog');await topupDialog.waitFor();assert.equal(await topupDialog.getByRole('button',{name:'Reject',exact:true}).isDisabled(),true);
    await page.keyboard.press('Escape');await topupDialog.waitFor({state:'detached'});
    await page.getByRole('button',{name:'Claw back a top-up'}).click();await topupDialog.waitFor();
    await topupDialog.getByLabel(/Top-up ID/).fill('1001');await topupDialog.getByRole('button',{name:'Preview top-up'}).click();
    await topupDialog.getByText('Amount: 1.005 KWD').waitFor();assert.equal(await topupDialog.getByRole('button',{name:'Claw back top-up'}).isDisabled(),true);
    await topupDialog.getByLabel(/Reason/).fill('Synthetic reason only');assert.equal(await topupDialog.getByRole('button',{name:'Claw back top-up'}).isEnabled(),true);
    await topupDialog.getByLabel(/Top-up ID/).fill('1002');assert.equal(await topupDialog.getByRole('button',{name:'Claw back top-up'}).isDisabled(),true);
    await page.keyboard.press('Escape');await topupDialog.waitFor({state:'detached'});assert.equal(await page.evaluate(()=>window.writes.length),0);
    await layout('topups');await page.getByRole('button',{name:'Approved',exact:true}).click();await page.getByText('Topup read unavailable').waitFor();
    assert.equal(await page.getByText('No applications here').count(),0);assert.equal(await page.getByRole('button',{name:'Reject',exact:true}).count(),0);
    await show('credit',{'/admin/super/restaurant-credit/overview':{data:overview},'/admin/super/restaurant-credit/wallets/101':{data:{wallet:walletA,holds:[],ledger:[],payments:[],loadRequests:[],transfers:[]},delay:350},'/admin/super/restaurant-credit/wallets/102':{error:'Wallet 102 unavailable'},'/admin/super/oxsteed-credit/restaurant-conversion-policies':{data:{policies:[]}},'/food/admin/credit-funding/submissions':{data:{submissions:[{id:'f1',restaurantId:'5',restaurantName:'Funding Fixture Kuwait',amountCents:1005,currencyCode:'KWD',proofStatus:'available'},{id:'f2',restaurantId:'5',restaurantName:'Legacy synthetic proof',amountCents:200,currencyCode:'KWD',proofStatus:'legacy_unverified'}]}},'/food/admin/credit-funding/submissions/f1/proof':{data:{url:'/fixture-private-proof?sig=synthetic'}}});
    await page.getByRole('button',{name:'Fixture Customer A'}).waitFor();
    await page.getByText('Funding Fixture Kuwait',{exact:true}).waitFor();
    assert.ok((await page.getByText('Funding Fixture Kuwait',{exact:true}).locator('..').innerText()).includes(fmt(1005,'KWD')));
    await page.getByText(catalogs.en.translation.adminCreditFundingProofUnavailable,{exact:true}).waitFor();
    const popupPromise=page.waitForEvent('popup');
    await page.getByRole('button',{name:catalogs.en.translation.adminCreditFundingOpenProof,exact:true}).click();
    const proofTab=await popupPromise;
    await proofTab.waitForURL('**/fixture-private-proof?sig=synthetic');
    assert.equal(await proofTab.evaluate(()=>window.opener===null),true);
    await proofTab.close();
    assert.ok(await page.evaluate(()=>window.reads.some(r=>r.url==='/food/admin/credit-funding/submissions/f1/proof')));

    assert.ok((await page.locator('.admin-credit-metrics').innerText()).includes('Multiple'));
    const nativeTable=page.locator('table').filter({hasText:'JPY'});assert.ok((await nativeTable.innerText()).includes(fmt(1234,'JPY')));assert.ok((await nativeTable.innerText()).includes(fmt(1005,'KWD')));
    await page.getByRole('button',{name:'Fixture Customer A'}).click();await page.getByRole('button',{name:'Fixture Customer B'}).click();await page.getByText('Wallet 102 unavailable').waitFor();await page.waitForTimeout(400);
    assert.equal(await page.locator('aside').getByRole('heading',{name:'Fixture Customer A'}).count(),0);
    await layout('wallet-credit');
    await show('credit',{'/admin/super/restaurant-credit/overview':{error:'Credit overview unavailable'},'/food/admin/credit-funding/submissions':{error:'Funding read unavailable'}});
    await page.getByText('Credit overview unavailable',{exact:true}).waitFor();await page.getByRole('alert').filter({hasText:'Funding read unavailable'}).waitFor();
    assert.equal(await page.getByText(catalogs.en.translation.adminRestaurantCreditNoWallets,{exact:true}).count(),0);
    assert.equal(await page.getByText(catalogs.en.translation.adminRestaurantCreditNoPendingRequests,{exact:true}).count(),0);
    assert.equal(await page.getByText(catalogs.en.translation.adminCreditFundingEmpty,{exact:true}).count(),0);
    assert.deepEqual(await page.evaluate(()=>window.writes),[]);assert.deepEqual(errors,[]);
  }catch(error){await page.screenshot({path:'/tmp/admin-restaurant-finance-failure.png',fullPage:true});throw error;}finally{await browser.close();server.closeAllConnections?.();await new Promise(r=>server.close(r));}
});
