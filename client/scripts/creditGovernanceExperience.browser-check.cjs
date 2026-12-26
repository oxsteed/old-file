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
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import Approvals from './src/admin/pages/super/oxsteedCredit/ApprovalsPage';
import AuditRequests from './src/admin/pages/super/oxsteedCredit/AuditRequestsPage';
import Compliance from './src/admin/pages/super/oxsteedCredit/CompliancePage';
import Health from './src/admin/pages/super/oxsteedCredit/HealthPage';
import Licence from './src/admin/pages/super/oxsteedCredit/LicencePage';
import Reconciliation from './src/admin/pages/super/oxsteedCredit/ReconciliationPage';
function Demo(){
 const [user,setUser]=useState(window.fixtureUser);window.changeUser=id=>{window.fixtureUser={id,role:'admin'};setUser(window.fixtureUser);};
 const pages={'/approvals':Approvals,'/requests':AuditRequests,'/compliance':Compliance,'/health':Health,'/licence':Licence,'/reconciliation':Reconciliation};
 const Page=pages[location.pathname];return <Page/>;
}
createRoot(document.getElementById('root')).render(<BrowserRouter><Demo/></BrowserRouter>);
`;
const api=`
const response=data=>({data});
const base='/admin/super/oxsteed-credit/';
const action=(id,maker,payload)=>({id,requestedBy:maker,payload,actionType:'credit_load',status:'pending',expiresAt:'2099-12-01T04:00:00Z'});
const ledger=(id,currency)=>({id,status:'balanced',currencyCode:currency,accountCount:1,entryCount:2,accountBalanceCents:'9007199254740993123',journalBalanceCents:'9007199254740993123',differenceCents:'0',metadata:{scope:'all_time_ledger'}});
const adjustment={id:'fixture-adjustment',currencyCode:'KWD',amountCents:1005,proposedBy:'different',proposedByName:'Fixture maker',beforeBalanceCents:null,customerId:'customer-fixture',reason:'test only'};
export default {
 async get(url,options){
  window.requests.push({method:'GET',url,options});
  const mode=window.modes[url];
  if(mode==='delay')await new Promise(r=>window.pending[url]=r);
  if(mode==='fail')throw Error('mock failure');
  if(mode==='malformed')return response({});
  if(url===base+'pending-actions')return response({pendingActions:[action('own-action','admin-1',{amountCents:100,currencyCode:'USD'}),action('other-action','admin-2',{amount_cents:1005,currency_code:'KWD'}),action('unknown-action','admin-2',{amount_cents:null})]});
  if(url==='/agent/credit-adjustments/pending')return response({adjustments:[adjustment],readOnly:!window.allowGrant,thresholdCents:0});
  if(url==='/audit-requests')return response({requests:[{id:'fixture-request',title:'Fixture audit',auditType:'financial',status:'unexpected',approvedCount:0,evidenceCount:2,receiptCount:0}]});
  if(url===base+'compliance-queue')return response({verifications:[],sanctions:[],cases:[{id:'fixture-case',caseType:'test',subjectType:'customer',subjectId:'synthetic-customer',severity:'high',status:'open',slaBreached:true}],counts:{pendingVerifications:0,pendingSanctions:0,openCases:51,slaBreachedCases:1}});
  if(url===base+'rail')return response({rail:{enabled:!window.disabledRail,frozen:window.frozenRail,prerequisites:{readyForProductionActivation:false}}});
  if(url===base+'overview')return response({supportedCurrencies:['USD','JPY','KWD'],workerHeartbeats:{'oxsteed-credit-notification-outbox':{lastRunAt:'2026-12-01T00:00:00Z',lastSuccessAt:'2026-12-01T00:00:00Z',runCount:1,consecutiveFailures:0}}});
  if(url===base+'reconciliation'){const offset=options.params.offset;return response({runs:[ledger('ledger-'+offset,options.params.currencyCode||'JPY')],pagination:{hasMore:offset===0,nextOffset:offset===0?50:null}});}
  if(url===base+'external-reconciliation'){const offset=options.params.offset;return response({runs:[{id:'stripe-'+offset,status:'completed',currencyCode:'KWD',topupsChecked:1,topupsMatched:1,payoutsChecked:0,payoutsMatched:0}],pagination:{hasMore:offset===0,nextOffset:offset===0?50:null}});}
  throw Error('unexpected GET '+url);
 },
 async post(url,body,options){
  window.requests.push({method:'POST',url,body,options});
  if(url===base+'stepup-challenges')return response({challenge:{id:'synthetic-challenge',expiresAt:'2099-12-01T04:00:00Z'}});
  if(url===base+'rail/unfreeze'){window.frozenRail=false;return response({freeze:null});}
  if(url.includes('/decision')||url.includes('/transition'))return response({});
  throw Error('unexpected POST '+url);
 }
};`;
const mockTranslation = `const t=(key,options={})=>{const value=window.catalog?.[key]??key.split('.').reduce((x,k)=>x?.[k],window.catalog||{}); return typeof value==='string' ? value.replace(/\\{\\{?(\\w+)\\}\\}?/g,(_,k)=>options[k]??'') : key;};export const useTranslation=()=>({t,i18n:{resolvedLanguage:document.documentElement.lang,language:document.documentElement.lang,dir:()=>document.documentElement.dir}});export default {t};`;
const mocks={
 'react-i18next':mockTranslation,'../../../../i18n':mockTranslation,
 '../../../../lib/adminApi':api,
 '../../../../hooks/useAuth':`export const useAuth=()=>({user:window.fixtureUser,loading:false});`,
 '../../../lib/GrantGuard':`export const useHasGrant=()=>({allowed:window.allowGrant,loading:false});`,
 '../../../adminRouteManifest':`export const adminRoute=key=>({path:'/fixture/'+key});`,
 '../../../../components/statements/AuditRequestDetail':`export default function Detail({requestId,onBack}){return <div><p>{requestId}</p><button onClick={onBack}>Back</button></div>;}`,
};
for(const name of ['Oversight','Consumer','MoneyOut','Dormancy','AccessReview','Reports','WindDown','Compliance','FxLimits'])mocks['./licence/'+name+'Section']=`export default function Content(){return <p>Fixture ${name} panel</p>;}`;
async function fixture() {
  const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'isolated-credit-admin',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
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
    return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="${lang}" dir="${dir}" class="${theme==='dark'?'dark':''}" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${themes}*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};window.requests=[];window.pendingLedger={};window.ledgerModes={};window.failOverview=${u.searchParams.has('fail')};window.failAudit=${u.searchParams.has('fail')};window.allowGrant=${u.searchParams.has('grant')};window.fixtureUser={id:"admin-1",role:${JSON.stringify(u.searchParams.has("super")?"super_admin":"admin")}};window.modes={};window.pending={};window.disabledRail=${u.searchParams.has("disabledRail")};window.frozenRail=${u.searchParams.has("frozenRail")};if(${u.searchParams.has("fail")})window.modes[${JSON.stringify(u.searchParams.get("fail"))}]="fail";</script><script src="/app.js"></script></body></html>`});
  });
  return {browser,page,errors,unexpected};
}

test('governance records preserve amount, maker separation, grant and exact scoped challenge; errors are not empty', {timeout:120000}, async()=>{
 const {browser,page,errors,unexpected}=await fixture();
 try{
  await page.goto('http://localhost/approvals?grant');
  const own=page.locator('tr').filter({hasText:'own-action'.slice(0,8)});
  const other=page.locator('tr').filter({hasText:'other-action'.slice(0,8)});
  await other.waitFor();
  assert.equal(await own.getByRole('button',{name:'adminApprove'}).isDisabled(),true);
  assert.match(await other.innerText(),/1\.005/);
  await other.getByRole('button',{name:'adminApprove'}).click();
  await page.getByLabel('adminMakerCheckerCodePlaceholder').fill('123456');
  await page.getByRole('button',{name:'adminMakerCheckerConfirmApprove'}).click();
  await page.waitForFunction(()=>window.requests.some(r=>r.url.endsWith('/other-action/decision')));
  const posts=await page.evaluate(()=>window.requests.filter(r=>r.method==='POST'));
  assert.deepEqual(posts[0].body,{actionType:'pending_action_approve',pendingActionId:'other-action',amountCents:1005,currencyCode:'KWD'});
  assert.deepEqual(posts[1].body,{decision:'approve',stepupChallengeId:'synthetic-challenge',stepupCode:'123456'});
  await page.goto('http://localhost/approvals');
  await page.locator('tr').filter({hasText:'other-ac'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'adminApprove'}).first().isDisabled(),true);
  await page.goto('http://localhost/requests?fail=/audit-requests');
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByText('statements.auditRequests.noRequestsAdmin',{exact:true}).count(),0);
  await page.evaluate(()=>window.modes['/audit-requests']='ready');
  await page.getByRole('button',{name:'statements.auditRequests.retry'}).click();
  await page.getByRole('button',{name:'Fixture audit'}).click();
  await page.getByText('fixture-request',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Back'}).click();
  await page.getByRole('button',{name:'Fixture audit'}).waitFor();
  await page.goto('http://localhost/compliance?grant');
  await page.getByText('synthetic-customer',{exact:true}).waitFor();
  assert.equal(await page.getByText('adminComplianceSlaBreachedOnPage',{exact:true}).count(),1);
  await page.getByRole('button',{name:'adminReview'}).click();
  await page.getByRole('dialog').locator('input').fill('synthetic reason');
  await page.getByRole('dialog').locator('button[type=submit]').click();
  await page.getByRole('dialog').locator('input').fill('123456');
  await page.getByRole('dialog').locator('button[type=submit]').click();
  await page.waitForFunction(()=>window.requests.some(r=>r.url.endsWith('/fixture-case/transition')));
  const casePost=await page.evaluate(()=>window.requests.find(r=>r.url.endsWith('/fixture-case/transition')));
  assert.equal(casePost.body.toStatus,'investigating');
  assert.equal(casePost.body.stepupChallengeId,'synthetic-challenge');assert.ok(casePost.options.headers['Idempotency-Key']);
  await page.goto('http://localhost/health?grant&fail=/admin/super/oxsteed-credit/rail');
  await page.getByRole('alert').first().waitFor();
  assert.equal(await page.getByRole('button',{name:'adminFreezeRail'}).isDisabled(),true);
  await page.getByText('adminCreditMaintenanceWorkers',{exact:true}).waitFor();
  await page.goto('http://localhost/health?grant&super&disabledRail&frozenRail');
  await page.getByText('adminRailEnableRequiresChangeRequest',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'adminEnableRail'}).count(),0);
  assert.equal(await page.getByRole('link',{name:'adminEnableRail'}).count(),1);
  await page.getByLabel('adminRequiredAuditReason').fill('synthetic resolved finding');
  await page.getByRole('button',{name:'adminUnfreezeRail'}).click();
  await page.getByRole('dialog').locator('input').fill('123456');
  await page.getByRole('dialog').locator('button[type=submit]').click();
  await page.waitForFunction(()=>window.requests.some(r=>r.url.endsWith('/rail/unfreeze')));
  const railPosts=await page.evaluate(()=>window.requests.filter(r=>r.method==='POST'));
  assert.deepEqual(railPosts[0].body,{actionType:'credit_rail_unfreeze',amountCents:undefined,currencyCode:undefined});
  assert.deepEqual(railPosts[1].body,{reason:'synthetic resolved finding',stepupChallengeId:'synthetic-challenge',stepupCode:'123456'});
  await page.getByText('adminRailUnfreezeRecorded',{exact:true}).waitFor();
  await page.goto('http://localhost/reconciliation?grant');
  await page.getByText('ledger-0',{exact:true}).waitFor();
  await page.getByText('stripe-0',{exact:true}).waitFor();
  assert.match(await page.locator('tr').filter({hasText:'ledger-0'}).innerText(),/9,007,199,254,740,993,123/);
  await page.getByRole('button',{name:'adminLoadOlder'}).nth(1).click();
  await page.getByText('stripe-50',{exact:true}).waitFor();
  assert.equal(await page.getByText('ledger-0',{exact:true}).count(),1);
  assert.equal(await page.getByText('stripe-0',{exact:true}).count(),1);
  await page.evaluate(()=>window.modes['/admin/super/oxsteed-credit/reconciliation']='fail');
  await page.getByLabel('adminReconciliationCurrencyFilter').selectOption('KWD');
  await page.locator('table').first().getByRole('alert').waitFor();
  assert.equal(await page.getByText('ledger-0',{exact:true}).count(),0);
  assert.equal(await page.getByText('stripe-50',{exact:true}).count(),1);
  await page.goto('http://localhost/licence?dir=rtl');
  const tab=page.getByRole('tab',{name:'adminLicence.tabs.oversight'});
  await tab.focus();await page.keyboard.press('ArrowLeft');
  assert.equal(await page.getByRole('tab',{name:'adminLicence.tabs.consumer'}).getAttribute('aria-selected'),'true');
  await page.keyboard.press('End');
  assert.equal(await page.getByRole('tab',{name:'adminLicence.tabs.fx'}).getAttribute('aria-selected'),'true');
  for(const route of ['approvals','requests','compliance','health','licence','reconciliation']){
   await page.goto('http://localhost/'+route+'?dir=rtl&theme=dark&lang=ar&visual&grant&super');
   await page.waitForTimeout(150);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,route+' overflow');
   await page.screenshot({path:'/tmp/credit-governance-'+route+'-rtl.png'});
  }
  for(const scenario of [{width:320,height:844,q:'dir=rtl&theme=dark&lang=ar',name:'320-ar',large:true},{width:1360,height:900,q:'dir=ltr&theme=light&lang=en',name:'desktop',large:false}]){
    await page.setViewportSize({width:scenario.width,height:scenario.height});
    await page.goto('http://localhost/licence?visual&grant&super&'+scenario.q);
    await page.getByRole('tablist').waitFor();
    await verifyLayout(page,'credit-licence-shell-'+scenario.name,{large:scenario.large});
  }
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});
