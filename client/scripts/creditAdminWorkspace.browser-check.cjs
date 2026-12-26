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
const root = path.resolve(__dirname, '..');
const entry = `
import React, {useState} from 'react';
import { createRoot } from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import PartnerLedger from './src/admin/pages/super/OxsteedCreditPartnerLedger';
import Overview from './src/admin/pages/super/oxsteedCredit/OverviewPage';
import Audit from './src/admin/pages/super/oxsteedCredit/AuditPage';
import StatementOperations from './src/admin/pages/super/StatementOperations';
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
   if(url.endsWith('/overview')) {if(window.failOverview) throw Error('fixture failure'); await new Promise(r=>window.pendingOverview=r);return {data:{summary:{currencyCode:'JPY',customerBalanceCents:1234,customerAvailableCents:1234,customerReservedCents:0,partnerPayableCents:3000,customerAccounts:1,partnerAccounts:1,inactiveAccounts:0},partnerCounts:{total:1,active:1},coverageAlerts:{pendingPartners:0,activePartnersWithoutAgreement:0,expiringAgreements:0},notificationHealth:{pending:0,sending:0,failed:0,failedNotifications:[]}}};}
   if(url.endsWith('/rail'))return {data:{rail:{enabled:true,frozen:false}}};
   if(url.endsWith('/audit-events')){if(window.failAudit) throw Error('fixture failure'); await new Promise(r=>window.pendingAudit=r);return {data:{auditEvents:[],pagination:{hasMore:false}}};}
   if(url.endsWith('/partners')) return {data:{partners:[]}};
   if(url.endsWith('/ops/runs')) return {data:{items:[{runId:'fixture-run-uuid',product:'restaurant',period:{from:'2024-12-01',to:'2024-12-31'},state:'running',expected:2,issued:1,failed:0}],total:1}};
   if(url.endsWith('/ops/failures')) throw Error('fixture failure');
   throw Error('unexpected GET '+url);
 },
 async post(url,body,options){record('POST',url,body,options);if(url.endsWith('/stepup-challenges'))return {data:{challenge:{id:'synthetic-challenge'}}};if(url.endsWith('/funding'))return {status:202,data:{}};throw Error('Unexpected POST '+url);}
};`;
const mockTranslation = `const t=(key,options={})=>{const value=key.split('.').reduce((x,k)=>x?.[k],window.catalog||{}); return typeof value==='string' ? value.replace(/\\{\\{?(\\w+)\\}\\}?/g,(_,k)=>options[k]??'') : key+(options.currency?' '+options.currency:'');};export const useTranslation=()=>({t,i18n:{resolvedLanguage:'en',language:'en',dir:()=>document.documentElement.dir}});export default {t};`;
const mocks = {
  'react-i18next':mockTranslation, '../../../../i18n':mockTranslation, '../../../i18n':mockTranslation, '../../i18n':mockTranslation, '../i18n':mockTranslation,
  '../../../../lib/adminApi':api,'../../../lib/adminApi':api,'../../lib/adminApi':api,
  '../../../adminRouteManifest':`export const adminRoute=key=>({path:'/fixture/'+key});`,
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
    return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="${lang}" dir="${dir}" class="${theme==='dark'?'dark':''}" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${themes}*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};window.requests=[];window.pendingLedger={};window.ledgerModes={};window.failOverview=${u.searchParams.has('fail')};window.failAudit=${u.searchParams.has('fail')};window.allowGrant=${u.searchParams.has('grant')};</script><script src="/app.js"></script></body></html>`});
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
