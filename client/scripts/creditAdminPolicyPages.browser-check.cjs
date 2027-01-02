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
const entry=`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import Reserves from './src/admin/pages/super/oxsteedCredit/ReservesPage';
import Quotes from './src/admin/pages/super/oxsteedCredit/CurrencyQuotesPage';
import Cards from './src/admin/pages/super/oxsteedCredit/CardsPage';
import Customers from './src/admin/pages/super/oxsteedCredit/CustomersPage';
import Stations from './src/admin/pages/CreditCashbackStationsAdmin';
function Demo(){const [user,setUser]=useState(window.fixtureUser);window.changeUser=id=>{window.fixtureUser={id,role:'admin'};setUser(window.fixtureUser);};
const Page={'/reserves':Reserves,'/quotes':Quotes,'/cards':Cards,'/customers':Customers,'/stations':Stations}[location.pathname];return <Page/>;}
createRoot(document.getElementById('root')).render(<BrowserRouter><Demo/></BrowserRouter>);
`;
const api=`
const response=data=>({data}),base='/admin/super/oxsteed-credit/';
export default {
 async get(url,options){
  window.requests.push({method:'GET',url,options});
  const mode=window.modes[url+(options?.params?.currencyCode||'')]||window.modes[url];
  if(mode==='delay')await new Promise(r=>window.pending[url+(options?.params?.currencyCode||'')]=r);
  if(mode==='fail')throw Error('mock failure');
  if(url===base+'overview')return response({supportedCurrencies:['USD','JPY','KWD']});
  if(url===base+'reserve-policies'){let currencyCode=options.params.currencyCode;return response({policies:[{id:currencyCode,partnerId:null,currencyCode,ratioBps:0,floorCents:currencyCode==='KWD'?1005:100}]});}
  if(url===base+'cards')return response({cards:location.search.includes('visual')?[{id:'synthetic-metadata-card',customerId:'11111111-1111-4111-8111-111111111111',cardType:'virtual',nickname:'Synthetic metadata only',status:'active',currencyCode:'KWD',credentialLast4:'0000',issuedAt:'2026-01-02T12:00:00Z'}]:[]});
  if(url===base+'accounts')return response({accounts:[],total:0,hasMore:false});
  if(url.startsWith(base+'customers/'))return response({recipient:{customerId:url.split('/').pop(),displayName:'Fixture customer'}});
  if(url==='/credit-cashback/admin/report')return response({config:{enabled:true},reconciliation:[]});
  if(url==='/credit-cashback/admin/stations')return response({stations:[{id:'1',name:'Fixture station',country_code:'HT',bond_state:'pending',bond_minor:1005,bond_collected_minor:0,bond_currency:'KWD',tier:'basic',status:'pending'}],floatLines:[],fxRates:[],volumeBonuses:[],amlFlags:[],complaints:[]});
  if(url==='/credit-cashback/admin/liquidity-forecast')return response({stations:[]});
  if(url==='/credit-cashback/admin/mystery-checks')return response({checks:[]});
  if(url==='/credit-cashback/admin/retail-seller-payables')return response({sellers:[]});
  if(url==='/credit-cashback/admin/retail-settlement-reviews')return response({entries:[],enabled:false,payoutEnabled:false,hasMore:false});
  throw Error('unexpected GET '+url);
 },
 async post(url,body,options){window.requests.push({method:'POST',url,body,options});if(url===base+'stepup-challenges')return response({challenge:{id:'synthetic-challenge'}});if(url===base+'cards/issue-virtual')return response({card:{id:'synthetic-card',credential:'SYNTHETIC-SECRET-NOT-A-CARD'}});if(url===base+'currency-quotes')return response({pendingAction:{id:'test-pending'}});return response({});},
 async put(url,body,options){window.requests.push({method:'PUT',url,body,options});return response({});}
};`;
const mockTranslation = `const t=(key,options={})=>{const value=window.catalog?.[key]??key.split('.').reduce((x,k)=>x?.[k],window.catalog||{}); return typeof value==='string' ? value.replace(/\\{\\{?(\\w+)\\}\\}?/g,(_,k)=>options[k]??'') : key;};export const useTranslation=()=>({t,i18n:{resolvedLanguage:document.documentElement.lang,language:document.documentElement.lang,dir:()=>document.documentElement.dir}});export default {t,get language(){return document.documentElement.lang;},get resolvedLanguage(){return document.documentElement.lang;},dir:()=>document.documentElement.dir};`;
const auth='export const useAuth=()=>({user:window.fixtureUser,loading:false});';
const grant='export const useHasGrant=()=>({allowed:window.allowGrant,loading:false});';
const mocks={
 'react-i18next':mockTranslation,'../../../../i18n':mockTranslation,'../../../i18n':mockTranslation,'../../i18n':mockTranslation,
 '../../../../lib/adminApi':api,'../../../lib/adminApi':api,'../../api/axios':api,
 '../../../../hooks/useAuth':auth,'../../../hooks/useAuth':auth,'../../hooks/useAuth':auth,'../../context/AuthContext':auth,
 '../../../lib/GrantGuard':grant,'../../lib/GrantGuard':grant,
 '../../../adminRouteManifest':'export const adminRoute=key=>({path:"/fixture/"+key});',
 '../../../components/AddressAutocomplete':'export default function AddressAutocomplete(){return null;}',
 '../../../components/credit/CardHistory':'export default function CardHistory(){return null;}',
 '../OxsteedCreditCustomerDetail':'export default function Detail(){return null;}',
 '../../../../components/SuggestDropdown':'export const SuggestDropdown=()=>null;',
 '../../components/SectionLoadError':'export default function ErrorState({onRetry}){return <button onClick={onRetry}>Read failed; retry</button>;}',
};
async function fixture() {
  const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'isolated-credit-admin',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
  const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text, css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
  // Compile the same Tailwind design tokens/utilities used by the app, but
  // limit content discovery to super-admin source for this isolated fixture.
  const indexPath=path.join(root,'src/index.css');
  const index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "./admin/pages";');
  const themes=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  const errors=[],unexpected=[];page.setDefaultTimeout(9000);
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

test('reserve exact scope and explicit zero; station bond omission; read-only access; FX exact quote; card step-up and one-time synthetic credential', {timeout:120000}, async()=>{
 const {browser,page,errors,unexpected}=await fixture();
 try{
  await page.goto('http://localhost/reserves?grant');
  await page.getByLabel('adminReservePolicyCurrency', {exact:true}).selectOption('KWD');
  await page.waitForFunction(()=>document.querySelector('tbody')?.textContent.includes('KWD'));
  const ratio=page.getByLabel('adminReservePolicyRatio',{exact:true}),floor=page.getByLabel('adminReservePolicyFloorMinorUnits',{exact:true}),queue=page.getByRole('button',{name:'adminReservePolicyQueueUpdate'});
  await page.waitForFunction(()=>[...document.querySelectorAll('input')].some(x=>x.value==='1005'));
  assert.equal(await ratio.inputValue(),'0');assert.equal(await floor.inputValue(),'1005');
  await floor.fill('');assert.equal(await queue.isDisabled(),true);
  await floor.fill('0');await queue.click();
  await page.getByRole('button',{name:'confirmAction',exact:true}).click();
  await page.locator('[role=dialog] input').fill('123456');
  await page.getByRole('button',{name:'submitAction',exact:true}).click();
  await page.waitForFunction(()=>window.requests.some(x=>x.method==='PUT'));
  const mutation=await page.evaluate(()=>window.requests.find(x=>x.method==='PUT'));
  assert.deepEqual(mutation.body,{currencyCode:'KWD',partnerId:null,ratioBps:0,floorCents:0,stepupChallengeId:'synthetic-challenge',stepupCode:'123456'});
  assert.ok(mutation.options.headers['Idempotency-Key']);
  await page.evaluate(()=>window.modes['/admin/super/oxsteed-credit/reserve-policiesJPY']='delay');
  await page.getByLabel('adminReservePolicyCurrency',{exact:true}).selectOption('JPY');
  await page.waitForFunction(()=>window.pending['/admin/super/oxsteed-credit/reserve-policiesJPY']);
  assert.equal(await queue.isDisabled(),true);
  await page.getByLabel('adminReservePolicyCurrency',{exact:true}).selectOption('KWD');
  await page.waitForFunction(()=>document.querySelector('tbody')?.textContent.includes('KWD'));
  await page.evaluate(()=>window.pending['/admin/super/oxsteed-credit/reserve-policiesJPY']());await page.waitForTimeout(100);
  assert.equal(await floor.inputValue(),'1005');
  await page.goto('http://localhost/reserves?visual&lang=ar&dir=rtl&theme=dark&grant');
  await page.getByRole('table').waitFor();await page.screenshot({path:'/tmp/credit-admin-reserves-rtl.png',fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(await page.evaluate(()=>Math.max(...[...document.querySelectorAll('.credit-admin-subnav a')].map(x=>x.getBoundingClientRect().height))<=70),true);
  await page.setViewportSize({width:1360,height:900});
  await page.goto('http://localhost/reserves?visual&grant');await page.getByRole('table').waitFor();
  await page.screenshot({path:'/tmp/credit-admin-reserves-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  await page.goto('http://localhost/cards');
  await page.getByRole('table').waitFor();assert.equal(await page.getByText('cards.customerUuid',{exact:true}).count(),0);
  await page.goto('http://localhost/customers');
  await page.getByRole('table').waitFor();assert.equal(await page.getByText('adminGrantAdjustFreezeCredit',{exact:true}).count(),0);
  await page.goto('http://localhost/quotes?grant');
  const quoteButton=page.getByRole('button',{name:'adminCurrencyQuotes.createButton',exact:true});
  await page.getByRole('button',{name:'adminCurrencyQuotes.modeManual',exact:true}).click();
  await page.getByPlaceholder('adminCurrencyQuotes.customerPlaceholder').fill('11111111-1111-4111-8111-111111111111');
  await page.getByText('adminCurrencyQuotes.customerResolved',{exact:true}).waitFor();
  await page.getByPlaceholder('adminCurrencyQuotes.reasonPlaceholder').fill('fixture');
  await page.getByLabel('adminCurrencyQuotes.sourceCurrency').selectOption('USD');
  await page.getByLabel('adminCurrencyQuotes.targetCurrency').selectOption('JPY');
  await page.getByLabel('adminCurrencyQuotes.sourceAmount',{exact:true}).fill('1.005');
  await page.getByLabel('adminCurrencyQuotes.targetAmount',{exact:true}).fill('150');
  await page.getByLabel('adminCurrencyQuotes.feeAmount',{exact:true}).fill('0');
  await page.getByLabel('adminCurrencyQuotes.rateNumerator',{exact:true}).fill('150');
  await page.getByLabel('adminCurrencyQuotes.rateDenominator',{exact:true}).fill('1');
  await page.getByLabel('adminCurrencyQuotes.provider',{exact:true}).fill('fixture');
  await page.getByLabel('adminCurrencyQuotes.providerReference',{exact:true}).fill('fixture-ref');
  await quoteButton.click();
  await page.getByText('adminCurrencyQuotes.sourceAmountInvalid',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.requests.filter(x=>x.method==='POST').length),0);
  await page.getByLabel('adminCurrencyQuotes.sourceAmount',{exact:true}).fill('1.05');
  await quoteButton.click();await page.getByRole('button',{name:'confirmAction',exact:true}).click();
  await page.locator('[role=dialog] input').fill('123456');await page.getByRole('button',{name:'submitAction',exact:true}).click();
  await page.waitForFunction(()=>window.requests.some(x=>x.url.endsWith('/currency-quotes')&&x.method==='POST'));
  const quote=await page.evaluate(()=>window.requests.find(x=>x.url.endsWith('/currency-quotes')&&x.method==='POST').body);
  assert.equal(quote.sourceAmountMinorUnits,105);assert.equal(quote.targetAmountMinorUnits,150);assert.equal(quote.feeAmountMinorUnits,0);assert.equal(quote.sourceCurrencyCode,'USD');assert.equal(quote.targetCurrencyCode,'JPY');
  await page.goto('http://localhost/cards?grant');
  await page.getByPlaceholder('cards.customerUuidPlaceholder').fill('11111111-1111-4111-8111-111111111111');
  const issue=page.getByRole('button',{name:'cards.issueVirtual',exact:true});await issue.click();
  await page.getByRole('button',{name:'cards.stepup.cancel',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.requests.filter(x=>x.url.endsWith('/cards/issue-virtual')).length),0);
  await issue.click();await page.getByRole('dialog').locator('input').fill('123456');await page.getByRole('button',{name:'cards.stepup.verify',exact:true}).click();
  await page.getByText('SYNTHETIC-SECRET-NOT-A-CARD',{exact:true}).waitFor();
  const issuance=await page.evaluate(()=>window.requests.find(x=>x.url.endsWith('/cards/issue-virtual')));
  assert.equal(issuance.body.customerId,'11111111-1111-4111-8111-111111111111');assert.equal(issuance.body.stepupChallengeId,'synthetic-challenge');assert.ok(issuance.options.headers['Idempotency-Key']);
  await page.getByRole('button',{name:'adminClear',exact:true}).click();assert.equal(await page.getByText('SYNTHETIC-SECRET-NOT-A-CARD',{exact:true}).count(),0);
  await page.goto('http://localhost/stations?grant');
  const verify=page.getByRole('button',{name:'cashback.verifyStation',exact:true});
  await verify.click();
  await page.waitForFunction(()=>window.requests.some(x=>x.url.endsWith('/verify')));
  const bond=await page.evaluate(()=>window.requests.find(x=>x.url.endsWith('/verify')).body);
  assert.equal(Object.hasOwn(bond,'bondMinor'),false);assert.equal(Object.hasOwn(bond,'bondCurrency'),false);
  await page.getByLabel('cashback.bondAmount',{exact:true}).fill('0.0001');await verify.click();
  await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>window.requests.filter(x=>x.url.endsWith('/verify')).length),1);
  await page.getByLabel('cashback.bondAmount',{exact:true}).fill('0');await verify.click();
  await page.waitForFunction(()=>window.requests.filter(x=>x.url.endsWith('/verify')).length===2);
  assert.equal(await page.evaluate(()=>window.requests.filter(x=>x.url.endsWith('/verify'))[1].body.bondMinor),0);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }catch(err){console.log('DEBUG',errors,await page.locator('body').innerText().catch(()=>''),await page.evaluate(()=>window.requests).catch(()=>[]));await page.screenshot({path:'/tmp/credit-admin-policy-failed.png',fullPage:true}).catch(()=>{});throw err;}finally{await browser.close();}
});

test('low-touch cards route fits a loaded metadata-only record without exposing credentials or controls', {timeout:120000}, async()=>{
 const {browser,page,errors,unexpected}=await fixture();
 try {
  for(const scenario of [{width:320,height:844,q:'dir=rtl&theme=dark&lang=ar',name:'320-ar',large:true},{width:1360,height:900,q:'dir=ltr&theme=light&lang=en',name:'desktop',large:false}]){
    await page.setViewportSize({width:scenario.width,height:scenario.height});
    await page.goto('http://localhost/cards?visual&'+scenario.q);
    await page.getByText('Synthetic metadata only',{exact:true}).waitFor();
    const desc=await page.evaluate(()=>window.catalog.cards.adminDescription);
    assert.equal(await page.getByText(desc,{exact:true}).count(),1,'Duplicate description removed from route wrapper');
    const labels=await page.evaluate(()=>({freeze:window.catalog.cards.freeze,revoke:window.catalog.cards.revoke,issue:window.catalog.cards.issueVirtual}));
    for(const name of Object.values(labels))assert.equal(await page.getByRole('button',{name,exact:true}).count(),0);
    assert.equal(await page.getByText('SYNTHETIC-SECRET-NOT-A-CARD',{exact:true}).count(),0);
    await verifyLayout(page,'credit-cards-'+scenario.name,{large:scenario.large});
    assert.equal(await page.evaluate(()=>window.requests.filter(r=>r.method==='POST').length),0);
  }
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 } finally {await browser.close();}
});
