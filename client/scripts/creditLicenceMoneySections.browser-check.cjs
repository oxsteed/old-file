// Synthetic licence oversight, bank export and FX fixture. No external
// network, real financial operations, credentials or personal records.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('@tailwindcss/postcss');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname, '..');
const langs = ['en','es','fr','ht','ar'];
const catalogs = Object.fromEntries(langs.map(lang=>[lang,{credit:JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales',lang,'credit.json')))}]));
const mockApi = `
const base='/admin/super/credit-licence';
export default {
 async get(url,opts={}){
  window.requests.push({method:'GET',url,params:opts.params});
  const key=url.slice(base.length)+':'+(opts.params?.status||'');
  const entry=window.fx[key]||window.fx[url.slice(base.length)];
  if(entry?.delay)await new Promise(r=>setTimeout(r,entry.delay));
  if(!entry||entry.error)throw Error('Synthetic unavailable');
  return {data:entry.data};
 },
 async post(url,body,options){
  window.requests.push({method:'POST',url,body,options});
  const entry=window.actions[url.slice(base.length)];
  if(!entry)throw Error('Unmocked synthetic mutation '+url);
  if(entry.delay)await new Promise(r=>setTimeout(r,entry.delay));
  if(entry.error)throw Error('Synthetic mutation failed');
  if(entry.bankUpdate){const row=window.fx['/bank-payouts:exported'].data.instructions.find(x=>x.id===entry.bankUpdate.id);Object.assign(row,entry.bankUpdate);}
  return {data:entry.data};
 }
};`;
const entry = `
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';import i18n from 'i18next';import {initReactI18next} from 'react-i18next';
import Dormancy from './src/admin/pages/super/oxsteedCredit/licence/DormancySection';import MoneyOut from './src/admin/pages/super/oxsteedCredit/licence/MoneyOutSection';import Fx from './src/admin/pages/super/oxsteedCredit/licence/FxLimitsSection';
i18n.use(initReactI18next).init({lng:'en',resources:window.catalogs,defaultNS:'credit',interpolation:{escapeValue:false}});
window.i18n=i18n;
const pages={dormancy:Dormancy,moneyout:MoneyOut,fx:Fx};
function Demo(){const [view,setView]=useState({name:'dormancy',key:0});window.render=(name,key)=>setView({name,key});const Page=pages[view.name];return <MemoryRouter><Page key={view.key}/></MemoryRouter>;}
createRoot(document.getElementById('root')).render(<Demo/>);
`;
const mocks={
  '../../../../lib/adminApi':mockApi,'../../../../../lib/adminApi':mockApi,
  '../../../../../hooks/useAuth':'export const useAuth=()=>({user:window.fixtureUser,loading:false});',
  '../../../../lib/GrantGuard':'export const useHasGrant=scope=>({allowed:scope==="view_financials"||window.allowGrant,loading:false});',
  '../../../../i18n':'export {default} from "i18next";',
  '../../../adminRouteManifest':'export const adminRoute=key=>({path:"/fixture/"+key});',
};
async function fixture(){
  const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'isolated-licence-money',setup(b){
    b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);
    b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));
  }}]});
  const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
  const indexPath=path.join(root,'src/index.css');
  const index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./admin/pages";');
  const themes=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:1360,height:900},acceptDownloads:true});
  const errors=[],unexpected=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(9000);
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.hostname!=='localhost'){unexpected.push(url.href);return route.abort();}
    if(url.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:js});
    return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="en" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${themes}*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}${css}</style></head><body><div id="root"></div><script>window.catalogs=${JSON.stringify(catalogs).replace(/</g,'\\u003c')};window.requests=[];window.fx={};window.actions={};window.fixtureUser={id:'admin-1',role:'admin'};window.allowGrant=true;</script><script src="/app.js"></script></body></html>`});
  });
  return {browser,page,errors,unexpected};
}
const EN=catalogs.en.credit;const C=EN.adminLicence;
const formatted=(amount,currency,digits)=>new Intl.NumberFormat('en',{style:'currency',currency,currencyDisplay:'code',minimumFractionDigits:digits,maximumFractionDigits:digits}).format(amount);
const normalize=s=>s.replace(/\u00a0/g,' ');
const amount=async(loc,n,c,d)=>assert.ok(normalize(await loc.innerText()).includes(normalize(formatted(n,c,d))),await loc.innerText());

test('licence money sections: same-corridor remittance, exact FX, bank maker/checker and read-only guard', {timeout:180000},async()=>{
  const {browser,page,errors,unexpected}=await fixture();
  let key=0;
  async function show(name,fx,actions={},grant=true){
    await page.evaluate(({name,fx,actions,grant,key})=>{window.fx=fx;window.actions=actions;window.allowGrant=grant;window.requests=[];window.render(name,key);},{name,fx,actions,grant,key:++key});
  }
  async function posts(){return page.evaluate(()=>window.requests.filter(r=>r.method==='POST'))}
  async function matrix(name){
    await page.screenshot({path:`/tmp/credit-licence-${name}-desktop.png`,fullPage:true});
    await page.setViewportSize({width:390,height:900});
    for(const lang of langs)for(const dark of [false,true]){
      await page.evaluate(async({lang,dark})=>{document.documentElement.className=dark?'dark':'';document.documentElement.dataset.theme=dark?'dark':'light';document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.lang=lang;await window.i18n.changeLanguage(lang);},{lang,dark});
      await page.waitForTimeout(80);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${name} ${lang} ${dark} overflow`);
      if(lang==='ar'&&dark)await page.screenshot({path:`/tmp/credit-licence-${name}-rtl-dark.png`,fullPage:true});
    }
    await page.evaluate(async()=>{document.documentElement.className='';document.documentElement.dataset.theme='light';document.documentElement.dir='ltr';document.documentElement.lang='en';await window.i18n.changeLanguage('en');});
    await page.setViewportSize({width:1360,height:900});await page.waitForTimeout(120);
  }
  const readyCase={id:'51',account_id:'900',status:'escheat_due',country_code:'HT',currency:'JPY',balance_minor:'1234',escheated_minor:null,deadline_at:'2026-12-01T00:00:00Z',source:'dormancy'};
  const escheated=[{...readyCase,id:'52',status:'escheated',balance_minor:'1900',escheated_minor:'1005',currency:'KWD',country_code:'KW'},{...readyCase,id:'53',status:'escheated',escheated_minor:'2000',currency:'KWD',country_code:'KW'},{...readyCase,id:'54',status:'escheated',escheated_minor:'500',currency:'JPY',country_code:'JP'}];
  const dorm=cases=>({summary:{enabled:true,byStatus:[{status:'escheated',currency:'KWD',count:2,total_minor:'3005'}]},policies:[{country_code:'KW',enabled:true,dormant_after_days:365,notice_period_days:60,authority_name:'Synthetic authority'}],cases});
  const dormFx={'/dormancy:escheat_due':{data:dorm([readyCase])},'/dormancy:escheated':{data:dorm(escheated)},'/dormancy:remitted':{data:dorm([{...escheated[0],status:'remitted'}])},'/dormancy:pending':{error:true}};
  const bankBase={id:'701',purpose:'cashout',status:'exported',country_code:'KW',currency_code:'KWD',amount_minor:'1005',payment_reference:'Fixture-701',first_confirmed_by:null,first_confirmed_outcome:null};
  const bankRows=[bankBase,{...bankBase,id:'702',payment_reference:'Fixture-702',first_confirmed_by:'admin-1',first_confirmed_outcome:'paid'},{...bankBase,id:'703',payment_reference:'Fixture-703',first_confirmed_by:'admin-2',first_confirmed_outcome:'paid'}];
  const cashouts=[{id:'91',status:'held_for_review',amount_minor:'1234',currency:'JPY',email:'fixture-91@example.test',review_reason:'partner_outcome_unknown'},{id:'92',status:'held_for_review',amount_minor:'0',currency:'USD',email:'fixture-92@example.test',review_reason:'manual_review'}];
  const bankFx={'/bank-payouts:pending_export':{data:{instructions:[]}},'/bank-payouts:exported':{data:{instructions:bankRows}},'/cashouts/held':{data:{cashouts}}};
  const fxRates={'/fx/reference-rates':{data:{rates:[{id:'1',source:'brh',base_currency:'USD',quote_currency:'HTG',units_per_base:'130.12345678',rate_date:'2026-12-01',fetched_at:'2026-12-02T00:00:00Z'}]}},
    '/limits':{data:{rules:[{id:'89',limitKey:'max_transaction',scope:'currency',scopeCode:'KWD',amountMinor:'1005',currencyCode:'KWD',active:true}],keys:['max_transaction','max_customer_balance'],codeDefaultsUsdMinor:{max_transaction:0},referenceRates:[{currencyCode:'KWD',unitsPerUsd:'0.30612345',source:'fixture',asOf:'2026-12-01'}]}}};
  try{
    await page.goto('http://localhost/credit-licence-fixture');await page.waitForFunction(()=>window.render);
    await show('dormancy',dormFx,{'/oversight-actions':{error:true}});
    await page.getByRole('row').filter({hasText:'51'}).waitFor();
    await page.getByRole('button',{name:C.escheat,exact:true}).click();
    await amount(page.getByRole('dialog'),1234,'JPY',0);
    await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'detached'});assert.equal((await posts()).length,0);
    await page.getByRole('button',{name:C.escheat,exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:EN.confirmAction,exact:true}).click();
    await page.getByText(C.actionFailed,{exact:true}).waitFor();
    await page.evaluate(()=>window.actions['/oversight-actions']={data:{pendingAction:{id:'pending-fixture',status:'pending'}}});
    await page.getByRole('button',{name:C.escheat,exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:EN.confirmAction,exact:true}).click();
    await page.getByText(C.requested,{exact:true}).waitFor();
    assert.deepEqual((await posts())[0].body,{actionType:'credit_escheat_execute',payload:{caseIds:['51']}});
    assert.deepEqual((await posts())[1],(await posts())[0]);
    await page.getByLabel(C.col.status).selectOption('escheated');await page.getByRole('checkbox',{name:C.col.select+' #52',exact:true}).waitFor();
    await matrix('dormancy');
    await page.getByRole('checkbox',{name:C.col.select+' #52',exact:true}).check();
    assert.ok(await page.getByRole('checkbox',{name:C.col.select+' #54',exact:true}).isDisabled());
    await page.getByRole('checkbox',{name:C.col.select+' #53',exact:true}).check();
    await page.getByRole('button',{name:C.remit,exact:true}).click();const dialog=page.getByRole('dialog');
    await amount(dialog,3.005,'KWD',3);await dialog.locator('input').fill('AUTH-FIXTURE');await dialog.getByRole('button',{name:EN.submitAction}).click();
    await page.waitForFunction(()=>window.requests.filter(r=>r.method==='POST').length===3);
    assert.deepEqual((await posts())[2].body,{actionType:'credit_escheat_remit',payload:{caseIds:['52','53'],countryCode:'KW',currencyCode:'KWD',authorityReference:'AUTH-FIXTURE'}});
    await page.getByLabel(C.col.status).selectOption('remitted');await page.getByRole('row').filter({hasText:'52'}).waitFor();
    assert.equal(await page.getByRole('button',{name:C.reclaim,exact:true}).count(),0);
    await page.getByLabel(C.col.status).selectOption('pending');await page.getByRole('alert').first().waitFor();
    assert.equal(await page.getByText(C.dormancyOff,{exact:true}).count(),0);

    await show('fx',fxRates,{'/oversight-actions':{data:{pendingAction:{id:'rate-fixture',status:'pending'}}}});
    await page.getByText('130.12345678',{exact:true}).waitFor();await page.getByText('0.30612345',{exact:true}).waitFor();
    await matrix('fx');
    await page.getByLabel(C.fxManualUnits).fill('131.12345678');await page.getByLabel(C.fxManualDate).fill('2026-12-01');await page.getByLabel(C.fxManualNote).fill('Synthetic official source');
    await page.getByRole('button',{name:C.fxManualSubmit,exact:true}).click();assert.ok((await page.getByRole('dialog').innerText()).includes('131.12345678'));
    await page.getByRole('dialog').getByRole('button',{name:EN.confirmAction}).click();await page.waitForFunction(()=>window.requests.some(r=>r.method==='POST'));
    assert.deepEqual((await posts())[0].body,{actionType:'credit_fx_reference_rate_entry',payload:{quoteCurrency:'HTG',unitsPerUsd:'131.12345678',rateDate:'2026-12-01',note:'Synthetic official source'}});
    assert.ok((await posts())[0].options.headers['Idempotency-Key']);

    await show('moneyout',bankFx,{
      '/bank-payouts/export':{data:{batch:{id:'30',count:1,total_minor:'1005'},csv:'synthetic,only\n',filename:'fixture-batch.csv'}},
      '/bank-payouts/701/confirm':{data:{instruction:{...bankBase,first_confirmed_outcome:'paid',first_confirmed_by:'admin-1'},settled:false},bankUpdate:{id:'701',first_confirmed_outcome:'paid',first_confirmed_by:'admin-1'}},
      '/bank-payouts/703/confirm':{data:{instruction:{...bankBase,id:'703',first_confirmed_by:null,first_confirmed_outcome:null},settled:false,conflict:true}},
    });
    await page.getByLabel(C.col.status).selectOption('exported');await page.getByText('Fixture-701',{exact:true}).waitFor();await matrix('moneyout');
    const row701=page.getByRole('row').filter({hasText:'Fixture-701'});
    const own=page.getByRole('row').filter({hasText:'Fixture-702'});assert.equal(await own.getByRole('button',{name:C.confirmPaid}).count(),0);
    await row701.getByRole('button',{name:C.confirmPaid}).click();await amount(page.getByRole('dialog'),1.005,'KWD',3);
    await page.getByRole('dialog').locator('input').fill('BANK-FIXTURE');await page.getByRole('dialog').getByRole('button',{name:EN.submitAction}).click();
    await page.getByText(C.bankFirstRecorded,{exact:true}).first().waitFor();
    assert.deepEqual((await posts())[0].body,{outcome:'paid',bankReference:'BANK-FIXTURE'});
    const row703=page.getByRole('row').filter({hasText:'Fixture-703'});
    await row703.getByRole('button',{name:C.confirmReturned}).click();assert.ok((await page.getByRole('dialog').innerText()).includes(C.bankConflictWarning));
    await page.getByRole('dialog').getByRole('button',{name:EN.submitAction}).click();await page.getByText(C.bankConflictRecorded,{exact:true}).waitFor();
    const unknown=page.getByRole('row').filter({hasText:'fixture-91@example.test'});
    assert.equal(await unknown.getByRole('button',{name:C.rejectCashout}).count(),0);
    await page.getByLabel(C.col.country,{exact:true}).fill('KW');await page.getByLabel(C.col.currency,{exact:true}).fill('KWD');
    await page.getByRole('button',{name:C.exportBatch,exact:true}).click();assert.ok((await page.getByRole('dialog').innerText()).includes('KW / KWD'));
    const download=page.waitForEvent('download');await page.getByRole('dialog').getByRole('button',{name:EN.confirmAction}).click();assert.equal((await download).suggestedFilename(),'fixture-batch.csv');
    assert.deepEqual((await posts()).at(-1).body,{countryCode:'KW',currencyCode:'KWD'});

    await show('fx',fxRates,{'/oversight-actions':{data:{pendingAction:{id:'unexpected-fixture',status:'pending'}}}});
    await page.getByLabel(C.fxManualUnits).fill('131.12345678');await page.getByLabel(C.fxManualDate).fill('2026-12-01');await page.getByLabel(C.fxManualNote).fill('Synthetic official source');
    await page.getByRole('button',{name:C.fxManualSubmit,exact:true}).click();
    await page.evaluate(key=>{window.allowGrant=false;window.render('fx',key);},key);
    await page.getByRole('dialog').getByRole('button',{name:EN.confirmAction}).click();
    await page.getByRole('dialog').waitFor({state:'detached'});
    assert.deepEqual(await posts(),[]);
    assert.equal(await page.getByRole('button',{name:C.fxManualSubmit,exact:true}).count(),0);

    await show('moneyout',bankFx,{},false);await page.getByLabel(C.col.status).selectOption('exported');await page.getByText('Fixture-701',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:C.exportBatch,exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:C.confirmPaid,exact:true}).count(),0);
    assert.equal(await page.getByRole('button',{name:C.requestRelease,exact:true}).count(),0);
    assert.deepEqual(await posts(),[]);
    assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
  } catch(error){await page.screenshot({path:'/tmp/credit-licence-money-failure.png',fullPage:true});throw error;}
  finally{await browser.close();}
});
