// Read-only admin page/queue fixtures and simulated scoped funding challenge.
// No real records, admin credentials, network requests, or money movements.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('@tailwindcss/postcss');
const { chromium } = require('playwright-core');
const {verifyLayout}=require('./uxAcceptanceVisual.cjs');
const root = path.resolve(__dirname, '..');
const entry = `
import React, {useState} from 'react';
import { createRoot } from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import PartnerLedger from './src/admin/pages/super/OxsteedCreditPartnerLedger';
import Overview from './src/admin/pages/super/oxsteedCredit/OverviewPage';
import Audit from './src/admin/pages/super/oxsteedCredit/AuditPage';
import StatementOperations from './src/admin/pages/super/StatementOperations';
import Partners from './src/admin/pages/super/oxsteedCredit/PartnersPage';
import Settlements from './src/admin/pages/super/oxsteedCredit/SettlementsPage';
import Entitlements from './src/admin/pages/super/OxsteedCreditEntitlements';
import CustomerDetail from './src/admin/pages/super/OxsteedCreditCustomerDetail';
import Funding from './src/admin/pages/super/CreditFundingSubmissionsSection';
import Ledger from './src/admin/pages/super/oxsteedCredit/LedgerPage';
import Disputes from './src/admin/pages/super/oxsteedCredit/DisputesPage';
import {IntegritySummary,money} from './src/admin/pages/super/oxsteedCredit/shared';
const partners=[
  {partnerId:'fixture-jpy',restaurantName:'Fixture JPY kitchen',settlementCurrencyCode:'JPY',status:'active'},
  {partnerId:'fixture-kwd',restaurantName:'Fixture KWD kitchen',settlementCurrencyCode:'KWD',status:'active'},
  {partnerId:'fixture-usd',restaurantName:'Fixture USD kitchen',settlementCurrencyCode:'USD',status:'active'},
];
const error=()=>{};
function Demo(){
 const [items,setItems]=useState(partners);
 window.replacePartners=ids=>setItems(partners.filter(p=>ids.includes(p.partnerId)));
 const route=window.location.pathname;
 if(route==='/overview') return <Overview/>;
 if(route==='/audit') return <Audit/>;
 if(route==='/statement-ops') return <StatementOperations/>;
 if(route==='/participants') return <Partners/>;
 if(route==='/settlements') return <Settlements/>;
 if(route==='/entitlements') return <Entitlements/>;
 if(route==='/customer') return <CustomerDetail account={{customerId:'fixture-customer',currencyCode:'KWD'}} onClose={()=>{}}/>;
 if(route==='/funding') return <Funding/>;
 if(route==='/ledger') return <Ledger/>;
 if(route==='/disputes') return <Disputes/>;
 if(route==='/integrity') return <><IntegritySummary integrity={{}}/><IntegritySummary integrity={{invalidEntryHashes:0,invalidHashChains:0,invalidAccountHashHeads:0}}/><p>{money('90071992547409911','JPY')}</p><p>{money(null,'USD')}</p></>;
 return <PartnerLedger partners={items} busy={false} onError={error} onNotice={message=>window.lastNotice=message}/>;
}
createRoot(document.getElementById('root')).render(<BrowserRouter><Demo/></BrowserRouter>);
`;
const api = `
function record(method,url,body,options){window.requests.push({method,url,body,options});}
function ledger(id){const currencyCode=id.split('-')[1].toUpperCase();return {ledgerCode:id,currencyCode,status:'active',totalFundedCents:3000,totalReleasedCents:0,payableAccount:{balanceCents:currencyCode==='JPY'?1234:12345,status:'active'},reserveAccount:{balanceCents:20,status:'active'}};}
export default {
 async get(url,options){
   record('GET',url,null,options);
   if(url.endsWith('/ledger')){
     const id=url.split('/').at(-2), mode=window.ledgerModes[id]||'success';
     if(mode==='delay') await new Promise(r=>window.pendingLedger[id]=r);
     if(mode==='failure') throw new Error('Fixture load failure');
     return {data:{ledger:ledger(id),funding:{records:[{id:'record-'+id,currencyCode:ledger(id).currencyCode,direction:'fund',amountCents:20,externalReference:'evidence '+id,createdAt:'2024-12-20T10:00:00Z'}]}}};
   }
   if(url.endsWith('/overview')) {if(window.location.pathname==='/participants'||window.location.pathname==='/ledger')return {data:{supportedCurrencies:['JPY','KWD'],summary:{currencyCode:'JPY'}}};if(window.failOverview) throw Error('fixture failure'); await new Promise(r=>window.pendingOverview=r);return {data:{summary:{currencyCode:'JPY',customerBalanceCents:1234,customerAvailableCents:1234,customerReservedCents:0,partnerPayableCents:3000,customerAccounts:1,partnerAccounts:1,inactiveAccounts:0},partnerCounts:{total:1,active:1},coverageAlerts:{pendingPartners:0,activePartnersWithoutAgreement:0,expiringAgreements:0},notificationHealth:{pending:0,sending:0,failed:0,failedNotifications:[]}}};}
   if(url.endsWith('/rail'))return {data:{rail:{enabled:true,frozen:false}}};
   if(url.endsWith('/audit-events')){if(window.failAudit) throw Error('fixture failure'); await new Promise(r=>window.pendingAudit=r);return {data:{auditEvents:window.location.search.includes('visual')?[{id:'fixture-audit',createdAt:'2026-01-02T00:00:00Z',actionType:'credit_fixture_audit',resourceType:'account',resourceId:'fixture-audit-record',reason:'Synthetic read-only event'}]:[],pagination:{hasMore:false}}};}
   if(url.endsWith('/participants')){
      const kind=options.params.type||'all';
      if(kind==='logistics')await new Promise(r=>window.pendingParticipant=r);
      if(kind==='invoice_seller')throw Error('fixture participant error');
      const participant=kind==='logistics'?{participantId:'late',businessName:'Late Logistics',participantType:'logistics',status:'pending'}:{participantId:'retail',businessName:'Fixture nonrestaurant',participantType:'business',status:'pending',diditVerified:false,allowedSurfaces:['direct']};
      return {data:{participants:[participant],pagination:{total:1,hasMore:false}}};
   }
   if(url.endsWith('/partners')||url.endsWith('/partners/directory')) return {data:{partners:[]}};
   if(url.endsWith('/agreements'))return {data:{agreements:[]}};
   if(url.endsWith('/accounts'))return {data:{accounts:[]}};
   if(url.endsWith('/accounts/fixture-customer'))return {data:{account:{customerId:'fixture-customer',name:'Fixture profile',currencyCode:'KWD',balanceCents:'1005',availableBalanceCents:'1005',reservedCents:0,ledgerVersion:7,status:'active'},transactions:[],holds:[],auditEvents:[],entitlements:[],disputes:[]}};
   if(url.endsWith('/eligible-partners'))return {data:{partners:[],pagination:{hasMore:false}}};
   if(url.endsWith('/entitlements')){if(window.failEntitlements)throw Error('fixture entitlements unavailable');return {data:{entitlements:[{id:'ent-1',customerName:'Fixture entitlement',customerId:'customer',businessName:'Fixture retailer',partnerId:'p-1',currencyCode:'JPY',status:'active',maxTransactionCents:1234}],total:1,hasMore:false}};}
   if(url.endsWith('/submissions'))return {data:{submissions:[]}};
   if(url.endsWith('/transactions'))return {data:{transactions:[{id:'txn-1',transactionType:'purchase',status:'posted',currencyCode:'JPY',amountCents:1234,partnerId:'partner-retail',referenceType:'invoice',referenceId:'inv-1'}],pagination:{hasMore:false}}};
   if(url.endsWith('/disputes'))return {data:{disputes:[{id:'dispute-1',customerId:'fixture-customer',partnerId:'partner-retail',currencyCode:'KWD',amountCents:1005,status:'open',description:'Fixture retail dispute',reasonCode:'other'}],pagination:{hasMore:false}}};
   if(url.endsWith('/settlements'))return {data:{settlements:[{id:'st-1',businessName:'Fixture settlement',status:'approved',currencyCode:'KWD',grossCents:1005,refundCents:0,netCents:1005,payoutStatus:'none'}],pagination:{hasMore:false}}};
   if(url.endsWith('/pending-actions')){if(window.failPayoutQueue)throw Error('queue unavailable');return {data:{pendingActions:[]}};}

   if(url.endsWith('/ops/runs')) return {data:{items:[{runId:'fixture-run-uuid',product:'restaurant',period:{from:'2024-12-01',to:'2024-12-31'},state:'running',expected:2,issued:1,failed:0}],total:1}};
   if(url.endsWith('/ops/failures')) throw Error('fixture failure');
   throw Error('unexpected GET '+url);
 },
 async post(url,body,options){record('POST',url,body,options);if(url.endsWith('/participants'))return {status:201,data:{participant:{status:'active'},replayed:true}};if(url.endsWith('/stepup-challenges'))return {data:{challenge:{id:'synthetic-challenge'}}};if(url.endsWith('/funding'))return {status:202,data:{}};throw Error('Unexpected POST '+url);}
};`;
const mockTranslation = `const t=(key,options={})=>{const value=window.catalog?.[key]??key.split('.').reduce((x,k)=>x?.[k],window.catalog||{}); return typeof value==='string' ? value.replace(/\\{\\{?(\\w+)\\}\\}?/g,(_,k)=>options[k]??'') : key+(options.currency?' '+options.currency:'')+(options.amount?' '+options.amount:'')+(options.id?' '+options.id:'');};export const useTranslation=()=>({t,i18n:{resolvedLanguage:'en',language:'en',dir:()=>document.documentElement.dir}});export default {t};`;
const mocks = {
  'react-i18next':mockTranslation, '../../../../i18n':mockTranslation, '../../../i18n':mockTranslation, '../../i18n':mockTranslation, '../i18n':mockTranslation,
  '../../../../lib/adminApi':api,'../../../lib/adminApi':api,'../../lib/adminApi':api,
  '../../../adminRouteManifest':`export const adminRoute=key=>({path:'/fixture/'+key});`,
  '../../../../hooks/useAuth':`export const useAuth=()=>({user:{id:'synthetic-admin',role:'super_admin'}});`,
  '../../../lib/GrantGuard':`export const useHasGrant=()=>({allowed:window.allowGrant===true,loading:false});`,
  '../../lib/GrantGuard':`export const useHasGrant=()=>({allowed:window.allowGrant===true});`,
};
async function fixture() {
  const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'isolated-credit-admin',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx'}));}}]});
  const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text, css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
  // Compile the same Tailwind design tokens/utilities used by the app, but
  // limit content discovery to super-admin source for this isolated fixture.
  const indexPath=path.join(root,'src/index.css');
  const index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "./admin/pages/super";');
  const themes=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[],unexpected=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const u=new URL(route.request().url());
    if(u.hostname!=='localhost'){unexpected.push(u.href);return route.abort();}
    if(u.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:js});
    const theme=u.searchParams.get('theme')||'light',dir=u.searchParams.get('dir')||'ltr';
    const lang=u.searchParams.get('lang')||'en';
    const locale=JSON.parse(fs.readFileSync(path.join(root,'src/locales',`${lang}.json`),'utf8'));
    const credit=JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'credit.json'),'utf8'));
    const catalog=u.searchParams.has('visual')?{...credit,statementOps:locale.statementOps}:{};
    return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="${lang}" dir="${dir}" class="${theme==='dark'?'dark':''}" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${themes}*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};window.requests=[];window.pendingLedger={};window.ledgerModes={};window.failOverview=${u.searchParams.has('fail')};window.failAudit=${u.searchParams.has('fail')};window.allowGrant=${u.searchParams.has('grant')};window.failEntitlements=${u.searchParams.has('fail')};window.failPayoutQueue=${u.searchParams.has('fail')};</script><script src="/app.js"></script></body></html>`});
  });
  return {browser,page,errors,unexpected};
}

test('failed and late partner ledger scope never displays prior ledger or permits funding; exact valid KWD challenge and 202 preserved', {timeout:120000}, async()=>{
  const {browser,page,errors,unexpected}=await fixture();
  try {
    await page.goto('http://localhost/partner');
    const selector=page.getByLabel('adminRestaurantPartner'),submit=page.locator('button[type=submit]').first();
    const amount=page.locator('input[inputmode=decimal]');
    await page.waitForFunction(()=>document.querySelector('button[type=submit]')?.disabled===false);
    assert.match(await page.locator('section.credit-admin-detail').innerText(),/1,234/);
    await amount.fill('10');
    await page.evaluate(()=>{window.ledgerModes['fixture-kwd']='delay';window.ledgerModes['fixture-usd']='failure';});
    await selector.selectOption('fixture-kwd');
    await page.waitForFunction(()=>Boolean(window.pendingLedger['fixture-kwd']));
    assert.equal(await submit.isDisabled(),true);
    assert.equal(await amount.inputValue(),'');
    assert.doesNotMatch(await page.locator('section.credit-admin-detail').innerText(),/1,234/);
    await selector.selectOption('fixture-usd');
    await page.getByRole('alert').filter({hasText:'adminUnableLoadRestaurantLedger'}).waitFor();
    await page.evaluate(()=>window.pendingLedger['fixture-kwd']());
    await page.waitForTimeout(50);
    assert.equal(await submit.isDisabled(),true);
    assert.doesNotMatch(await page.locator('section.credit-admin-detail').innerText(),/evidence fixture-kwd/);
    assert.equal(await page.evaluate(()=>window.requests.filter(r=>r.method==='POST').length),0);
    await page.evaluate(()=>{window.ledgerModes['fixture-kwd']='success';window.replacePartners(['fixture-kwd']);});
    await page.waitForFunction(()=>document.querySelector('button[type=submit]')?.disabled===false);
    assert.equal(await selector.inputValue(),'fixture-kwd');
    await amount.fill('1.005');
    await page.getByLabel('adminExternalReference').fill('synthetic evidence');
    await page.getByLabel('adminRequiredReason').fill('synthetic reason');
    await submit.click();
    await page.getByRole('dialog').waitFor();
    const first=await page.evaluate(()=>window.requests.filter(r=>r.method==='POST')[0]);
    assert.equal(first.body.amountCents,1005);
    assert.equal(first.body.currencyCode,'KWD');
    await page.getByRole('dialog').locator('input').fill('000000');
    await page.getByRole('dialog').locator('button[type=submit]').click();
    await page.waitForFunction(()=>window.lastNotice==='adminMakerCheckerQueued');
    const posts=await page.evaluate(()=>window.requests.filter(r=>r.method==='POST'));
    assert.equal(posts.length,2);
    assert.match(posts[1].url,/fixture-kwd\/funding$/);
    assert.equal(posts[1].body.amountCents,1005);
    assert.equal(posts[1].body.currencyCode,'KWD');
    assert.equal(posts[1].body.stepupChallengeId,'synthetic-challenge');
    assert.ok(posts[1].options.headers['Idempotency-Key']);
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  } finally{await browser.close();}
});

test('initial and failed credit overview/audit loads do not report healthy zero or empty; statement tabs keyboard and readonly grant', {timeout:120000}, async()=>{
  const {browser,page,errors,unexpected}=await fixture();
  try {
    await page.goto('http://localhost/overview');
    await page.getByRole('status').filter({hasText:'adminLoading'}).waitFor();
    assert.equal(await page.locator('.credit-admin-metric').count(),0);
    await page.evaluate(()=>window.pendingOverview());
    await page.locator('.credit-admin-metric').first().waitFor();
    assert.match(await page.locator('.credit-admin-metric').first().innerText(),/1,234/);
    await page.goto('http://localhost/overview?fail');
    await page.getByRole('alert').first().waitFor();
    assert.equal(await page.locator('.credit-admin-metric').count(),0);
    await page.goto('http://localhost/audit');
    await page.getByRole('status').filter({hasText:'adminLoading'}).waitFor();
    assert.equal(await page.getByText('adminNoCreditAuditEvents',{exact:true}).count(),0);
    await page.evaluate(()=>window.pendingAudit());
    await page.getByText('adminNoCreditAuditEvents',{exact:true}).waitFor();
    await page.goto('http://localhost/audit?fail');
    await page.getByRole('alert').first().waitFor();
    assert.equal(await page.getByText('adminNoCreditAuditEvents',{exact:true}).count(),0);
    for(const theme of ['light','dark']){
      await page.goto('http://localhost/statement-ops?theme='+theme+'&dir=rtl');
      await page.getByRole('tab',{name:'statementOps.tab_runs'}).waitFor();
      await page.locator('tbody tr').first().waitFor();
      assert.equal(await page.getByRole('button',{name:'statementOps.pause'}).count(),0);
      assert.equal(await page.getByRole('button',{name:'statementOps.cancel'}).count(),0);
      const runs=page.getByRole('tab',{name:'statementOps.tab_runs'});
      await runs.focus();await page.keyboard.press('ArrowLeft');
      assert.equal(await page.getByRole('tab',{name:'statementOps.tab_failures'}).getAttribute('aria-selected'),'true');
      await page.getByRole('alert').waitFor();
      assert.equal(await page.getByText('statementOps.failuresEmpty',{exact:true}).count(),0);
      assert.equal(await page.getByRole('tabpanel').count(),1);
      await page.keyboard.press('Home');
      await page.locator('tbody tr').first().waitFor();
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
      await page.goto(`http://localhost/statement-ops?theme=${theme}&dir=rtl&lang=ar&visual`);
      await page.locator('tbody tr').first().waitFor();
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
      await page.screenshot({path:`/tmp/oxsteed-credit-admin-statement-${theme}.png`});
    }
    await page.setViewportSize({width:1280,height:900});
    await page.goto('http://localhost/statement-ops?theme=light&lang=en&visual');
    await page.locator('tbody tr').first().waitFor();
    await page.screenshot({path:'/tmp/oxsteed-credit-admin-statement-desktop.png'});
    assert.deepEqual(await page.evaluate(()=>window.requests.filter(r=>r.method==='POST')),[]);
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  } finally{await browser.close();}
});

test('cross-sector credit overlap preserves nonrestaurant identity, exact money, current participant and failed queue scopes', {timeout:120000}, async()=>{
 const {browser,page,errors,unexpected}=await fixture();
 try {
  await page.goto('http://localhost/participants?grant');
  await page.getByText('Fixture nonrestaurant',{exact:true}).waitFor();
  const filter=page.getByLabel('adminParticipantTypeFilter');
  await filter.selectOption('logistics');
  await page.waitForFunction(()=>typeof window.pendingParticipant==='function');
  assert.equal(await page.getByText('adminRequestActivation',{exact:true}).count(),0);
  assert.equal(await page.getByText('adminNoParticipants',{exact:true}).count(),0);
  await filter.selectOption('invoice_seller');
  await page.getByText('adminParticipantsLoadFailed',{exact:true}).waitFor();
  await page.evaluate(()=>window.pendingParticipant());
  assert.equal(await page.getByText('Late Logistics',{exact:true}).count(),0);
  await page.getByLabel('adminBusinessIdRequired').fill('19');
  await page.getByRole('button',{name:'adminEnrollParticipant'}).click();
  await page.getByText('adminParticipantCurrentStatus',{exact:true}).waitFor();
  const request=await page.evaluate(()=>window.requests.find(r=>r.method==='POST'));
  assert.equal(request.body.businessId,'19');
  assert.equal(request.body.subjectUserId,undefined);
  await page.goto('http://localhost/participants');
  await page.getByText('Fixture nonrestaurant',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'adminEnrollParticipant'}).count(),0);
  assert.equal(await page.getByText('adminRequestActivation',{exact:true}).count(),0);
  for(const [route,text,pattern] of [
    ['entitlements','Fixture retailer',/JPY\s*1,234/],
    ['customer','Fixture profile',/KWD\s*1\.005/],
    ['ledger','partner-retail',/JPY\s*1,234/],
    ['disputes','Fixture retail dispute',/KWD\s*1\.005/],
    ['settlements','Fixture settlement',/KWD\s*1\.005/],
    ['funding','adminCreditFundingEmpty',/adminCreditFundingEmpty/],
  ]){
    await page.goto('http://localhost/'+route+'?dir=rtl&theme=dark');
    await page.getByText(text,{exact:false}).first().waitFor();
    assert.match(await page.locator('body').innerText(),pattern,route);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,route);
    assert.equal(await page.evaluate(()=>window.requests.filter(r=>r.method!=='GET').length),0,route);
  }
  await page.goto('http://localhost/settlements?fail');
  await page.getByText('adminPendingPayoutStateUnknown',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'adminSettlementPayout.queueButton'}).isDisabled(),true);
  await page.goto('http://localhost/entitlements?fail');
  await page.getByRole('alert').first().waitFor();
  assert.equal(await page.getByText('adminNoAccessMatches',{exact:true}).count(),0);
  await page.goto('http://localhost/integrity');
  await page.getByText('adminHashIntegrityIncomplete',{exact:true}).waitFor();
  assert.equal(await page.getByText('adminHashIntegrityVerified',{exact:true}).count(),1);
  assert.match(await page.locator('body').innerText(),/90,071,992,547,409,911/);
  assert.equal(await page.getByText('—',{exact:true}).count(),1);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});


test('low-touch credit customer ledger, oversight summary and audit routes fit real Arabic and English loaded records', {timeout:120000}, async()=>{
 const {browser,page,errors,unexpected}=await fixture();
 try {
   for(const scenario of [{width:320,height:844,q:'dir=rtl&theme=dark&lang=ar',name:'320-ar',large:true},{width:1360,height:900,q:'dir=ltr&theme=light&lang=en',name:'desktop',large:false}]){
     await page.setViewportSize({width:scenario.width,height:scenario.height});
     for(const route of ['customer','ledger','overview','audit']){
       await page.goto('http://localhost/'+route+'?visual&'+scenario.q);
       if(route==='overview' || route==='audit'){
         await page.waitForFunction(key=>typeof window[key]==='function',route==='overview'?'pendingOverview':'pendingAudit');
         await page.evaluate(key=>window[key](),route==='overview'?'pendingOverview':'pendingAudit');
       }
       if(route==='overview'){await page.locator('.credit-admin-metric').first().waitFor();const title=await page.evaluate(()=>window.catalog.adminPartnerAgreementHealth);await page.getByRole('heading',{name:title,exact:true}).waitFor();}
       if(route==='audit'){await page.getByText('credit_fixture_audit',{exact:true}).waitFor();const title=await page.evaluate(()=>window.catalog.adminCreditControlTrail);await page.getByRole('heading',{name:title,exact:true}).waitFor();}
       if(route==='customer')await page.getByText('Fixture profile',{exact:false}).first().waitFor();
       if(route==='ledger')await page.getByText('partner-retail',{exact:false}).first().waitFor();
       await verifyLayout(page,'credit-'+route+'-'+scenario.name,{large:scenario.large});
       assert.deepEqual(await page.evaluate(()=>window.requests.filter(r=>r.method!=='GET')),[]);
     }
   }
   assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 } finally{await browser.close();}
});
