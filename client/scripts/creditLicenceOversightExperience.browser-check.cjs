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
const entry=`
import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import Licence from './src/admin/pages/super/oxsteedCredit/LicencePage';
function Demo(){const [user,setUser]=useState(window.fixtureUser);window.changeUser=id=>{window.fixtureUser={id,role:'admin'};setUser(window.fixtureUser);};return <Licence/>;}
createRoot(document.getElementById('root')).render(<BrowserRouter><Demo/></BrowserRouter>);
`;
const api=`
const response=data=>({data}),base='/admin/super/credit-licence';
const mk=(id,requestedBy,status='pending',expiresAt='2099-01-01T00:00:00Z')=>({id,actionType:'credit_escheat_remit',status,requestedBy,expiresAt,payload:{caseIds:['5'],countryCode:'HT',currencyCode:'HTG',authorityReference:'fixture'}});
export default {
 async get(url,options){
  window.requests.push({method:'GET',url,options});const mode=window.modes[url+(options?.params?.status||'')]||window.modes[url];
  if(mode==='delay')await new Promise(r=>window.pending[url+(options?.params?.status||'')]=r);
  if(mode==='fail')throw Error('mock failure');
  if(url===base+'/oversight-actions/types')return response({actionTypes:['credit_escheat_remit','credit_escheat_execute','credit_wind_down_start']});
  if(url===base+'/oversight-actions')return response({pendingActions:options?.params?.status==='approved'?[]:[mk('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','admin-1'),mk('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','admin-2'),mk('cccccccc-cccc-4ccc-8ccc-cccccccccccc','admin-2','pending','2020-01-01T00:00:00Z')]});
  if(url===base+'/report-packs')return response({types:['msb_call_report'],packs:[{id:'12',pack_type:'msb_call_report',period_from:'2026-01-01',period_to:'2026-01-02',sha256:'fixture-sha',generated_at:'2026-01-03',files:['report.csv']}]});
  if(url===base+'/report-packs/12/files/report.csv')return response(new Blob(['fixture,csv'],{type:'text/csv'}));
  if(url===base+'/audit-anchors')return response({anchors:[{anchor_date:'2026-01-01',payload_sha256:'fixture-sha',email_status:'sent',r2_status:'stored',last_verification:{ok:true},last_verified_at:'2026-01-02'}]});
  if(url===base+'/audit-anchors/2026-01-01')return response({anchor_date:'2026-01-01',payload_sha256:'fixture-sha',payload:{count:0}});
  if(url===base+'/wind-down')return response({plan:location.search.includes('active')?{id:'12',status:'active',redemption_deadline:'2099-01-01',holder_count:1,reason:'Synthetic fixture'}:null,byStatus:location.search.includes('active')?[{status:'notified',currency:'KWD',holders:1,snapshot_minor:'9007199254740993123',redeemed_minor:'0'}]:[],redeemable:{totals:[{account_type:'customer_wallet',currency:'JPY',holders:1,total_minor:'9007199254740993123',reserved_minor:'0'}]}});
  if(url===base+'/wind-down/12/holders')return response({holders:[{id:'1',account_type:'customer_wallet',status:'notified',currency_code:'JPY',snapshot_balance_minor:'1000',redeemed_minor:'0'}]});
  throw Error('unexpected GET '+url);
 },
 async post(url,body,options){window.requests.push({method:'POST',url,body,options});if(window.failMakerOnce&&url===base+'/oversight-actions'){window.failMakerOnce=false;throw Error('Mock uncertain response');}if(url==='/admin/super/oxsteed-credit/stepup-challenges')return response({challenge:{id:'synthetic-challenge'}});return response({pendingAction:{id:'synthetic-pending'}});}
};`;
const mockTranslation = `const t=(key,options={})=>{const value=window.catalog?.[key]??key.split('.').reduce((x,k)=>x?.[k],window.catalog||{}); return typeof value==='string' ? value.replace(/\\{\\{?(\\w+)\\}\\}?/g,(_,k)=>options[k]??'') : key;};export const useTranslation=()=>({t,i18n:{resolvedLanguage:document.documentElement.lang,language:document.documentElement.lang,dir:()=>document.documentElement.dir}});export default {t};`;
const auth='export const useAuth=()=>({user:window.fixtureUser,loading:false});';
const grant='export const useHasGrant=scope=>({allowed:scope==="view_financials"||window.allowGrant,loading:false});';
const mocks={
 'react-i18next':mockTranslation,'../../../../i18n':mockTranslation,
 '../../../../lib/adminApi':api,'../../../../../lib/adminApi':api,
 '../../../../hooks/useAuth':auth,'../../../../../hooks/useAuth':auth,
 '../../../lib/GrantGuard':grant,'../../../../lib/GrantGuard':grant,
 '../../../adminRouteManifest':'export const adminRoute=key=>({path:"/fixture/"+key});',
};
for(const name of ['Consumer','MoneyOut','Dormancy','AccessReview','Compliance','FxLimits'])mocks['./licence/'+name+'Section']='export default function Content(){return <p>Fixture panel</p>;}';
async function fixture() {
  const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'isolated-credit-admin',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
  const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text, css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
  // Compile the same Tailwind design tokens/utilities used by the app, but
  // limit content discovery to super-admin source for this isolated fixture.
  const indexPath=path.join(root,'src/index.css');
  const index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "./admin/pages";');
  const themes=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844},acceptDownloads:true});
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

test('licence oversight, reports and wind-down: scoped reads, independent approval, exact synthetic writes and exports', {timeout:120000}, async()=>{
 const {browser,page,errors,unexpected}=await fixture();
 const clickTab=id=>page.getByRole('tab',{name:'adminLicence.tabs.'+id,exact:true}).click();
 const countPosts=()=>page.evaluate(()=>window.requests.filter(x=>x.method==='POST').length);
 try{
  await page.goto('http://localhost/licence?grant');
  await page.getByText('adminLicence.ownRequest',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'adminLicence.approve',exact:true}).count(),1);
  assert.equal(await page.getByRole('button',{name:'adminLicence.reject',exact:true}).count(),1);
  await page.getByRole('button',{name:'adminLicence.approve',exact:true}).click();
  await page.getByRole('button',{name:'cancel',exact:true}).click();
  assert.equal(await countPosts(),0);
  await page.getByRole('button',{name:'adminLicence.approve',exact:true}).click();
  await page.getByRole('button',{name:'confirmAction',exact:true}).click();
  await page.locator('[role=dialog] input').fill('123456');
  await page.getByRole('button',{name:'submitAction',exact:true}).click();
  await page.waitForFunction(()=>window.requests.some(r=>r.url.endsWith('/decision')));
  const decisions=await page.evaluate(()=>window.requests.filter(r=>r.method==='POST'));
  assert.deepEqual(decisions[0].body,{actionType:'pending_action_approve',pendingActionId:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'});
  assert.deepEqual(decisions[1].body,{decision:'approve',stepupChallengeId:'synthetic-challenge',stepupCode:'123456'});
  const type=page.locator('select').first();await type.selectOption('credit_escheat_remit');
  const payload=page.locator('textarea');
  assert.deepEqual(JSON.parse(await payload.inputValue()),{caseIds:[],countryCode:'',currencyCode:'',authorityReference:''});
  await payload.fill('{"unsafe":9007199254740993}');await page.getByRole('button',{name:'adminLicence.submitRequest',exact:true}).click();
  await page.getByText('adminLicence.unsafeNumber',{exact:true}).waitFor();assert.equal(await countPosts(),2);
  await payload.fill('{"unsafe":1.0000000000000001}');await page.getByRole('button',{name:'adminLicence.submitRequest',exact:true}).click();
  await page.getByText('adminLicence.unsafeNumber',{exact:true}).waitFor();assert.equal(await countPosts(),2);
  const remit={caseIds:['5'],countryCode:'HT',currencyCode:'HTG',authorityReference:'fixture'};
  await page.evaluate(()=>window.failMakerOnce=true);await payload.fill(JSON.stringify(remit));await page.getByRole('button',{name:'adminLicence.submitRequest',exact:true}).click();
  await page.getByRole('button',{name:'confirmAction',exact:true}).click();
  await page.waitForFunction(()=>window.requests.filter(r=>r.method==='POST').length===3);
  const maker=await page.evaluate(()=>window.requests.filter(r=>r.method==='POST')[2]);
  assert.deepEqual(maker.body,{actionType:'credit_escheat_remit',payload:remit});assert.ok(maker.options.headers['Idempotency-Key']);
  await page.getByText('adminLicence.actionFailed',{exact:true}).waitFor();
  await page.getByRole('button',{name:'adminLicence.submitRequest',exact:true}).click();await page.getByRole('button',{name:'confirmAction',exact:true}).click();
  await page.waitForFunction(()=>window.requests.filter(r=>r.method==='POST').length===4);
  const retry=await page.evaluate(()=>window.requests.filter(r=>r.method==='POST')[3]);assert.equal(retry.options.headers['Idempotency-Key'],maker.options.headers['Idempotency-Key']);
  // A delayed old filter response cannot make a different queue actionable.
  const status=page.getByLabel('adminLicence.col.status',{exact:true});
  await page.evaluate(()=>window.modes['/admin/super/credit-licence/oversight-actionsapproved']='delay');await status.selectOption('approved');
  await page.waitForFunction(()=>window.pending['/admin/super/credit-licence/oversight-actionsapproved']);
  assert.equal(await page.getByRole('button',{name:'adminLicence.approve',exact:true}).count(),0);
  await status.selectOption('pending');await page.getByRole('button',{name:'adminLicence.approve',exact:true}).waitFor();
  await page.evaluate(()=>window.pending['/admin/super/credit-licence/oversight-actionsapproved']());await page.waitForTimeout(100);
  assert.equal(await page.getByRole('button',{name:'adminLicence.approve',exact:true}).count(),1);
  await page.goto('http://localhost/licence');
  await page.getByText('adminLicence.queueTitle',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'adminLicence.approve',exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'adminLicence.submitRequest',exact:true}).count(),0);
  await clickTab('reports');
  const dl=page.waitForEvent('download');await page.getByRole('button',{name:'adminLicence.downloadFile',exact:true}).click();
  assert.equal((await dl).suggestedFilename(),'msb_call_report-2026-01-01-2026-01-02-report.csv');
  await page.getByRole('button',{name:'adminLicence.viewAnchor',exact:true}).click();
  await page.locator('[data-anchor="2026-01-01"]').waitFor();assert.equal(await countPosts(),0);
  await page.goto('http://localhost/licence?grant');await clickTab('reports');
  await page.locator('select').selectOption('msb_call_report');
  const dates=page.locator('input[type=date]');await dates.nth(0).fill('2026-12-01');await dates.nth(1).fill('2026-01-01');
  const generate=page.getByRole('button',{name:'adminLicence.generate',exact:true});
  assert.equal(await generate.isDisabled(),true);await dates.nth(1).fill('2026-12-02');await generate.click();
  await page.waitForFunction(()=>window.requests.some(r=>r.method==='POST'&&r.url.endsWith('/report-packs')));
  assert.deepEqual(await page.evaluate(()=>window.requests.find(r=>r.method==='POST').body),{packType:'msb_call_report',from:'2026-12-01',to:'2026-12-02'});
  await page.goto('http://localhost/licence?grant');
  await page.evaluate(()=>window.modes['/admin/super/credit-licence/wind-down']='fail');await clickTab('windDown');
  await page.getByText('adminLicence.loadFailed',{exact:true}).first().waitFor();
  assert.equal(await page.getByRole('button',{name:'adminLicence.windDownStart',exact:true}).count(),0);assert.equal(await page.getByText('adminLicence.windDownNone',{exact:true}).count(),0);
  await page.goto('http://localhost/licence?grant&active');await clickTab('windDown');
  await page.getByRole('button',{name:'adminLicence.viewHolders',exact:true}).click();
  await page.getByText('JPY 1,000',{exact:true}).waitFor();
  await page.getByRole('button',{name:'adminLicence.issueRedemptions',exact:true}).click();await page.getByRole('button',{name:'cancel',exact:true}).click();assert.equal(await countPosts(),0);
  await page.getByRole('button',{name:'adminLicence.issueRedemptions',exact:true}).click();await page.getByRole('button',{name:'confirmAction',exact:true}).click();
  await page.waitForFunction(()=>window.requests.some(r=>r.method==='POST'));
  assert.deepEqual(await page.evaluate(()=>window.requests.find(r=>r.method==='POST').body),{actionType:'credit_wind_down_issue_redemptions',payload:{planId:'12'}});
  await page.getByRole('button',{name:'adminLicence.notifyHolders',exact:true}).click();await page.getByRole('button',{name:'confirmAction',exact:true}).click();
  await page.waitForFunction(()=>window.requests.some(r=>r.url.endsWith('/notify')));
  assert.deepEqual(await page.evaluate(()=>window.requests.find(r=>r.url.endsWith('/notify')).body),{limit:500});
  await page.goto('http://localhost/licence?grant&active&visual&lang=ar&dir=rtl&theme=dark');
  await page.getByRole('tab').nth(7).click();await page.locator('table').first().waitFor();
  await page.screenshot({path:'/tmp/credit-licence-winddown-mobile.png',fullPage:true});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(await page.evaluate(()=>[...document.querySelectorAll('[role=tab]')].every(b=>b.getBoundingClientRect().height>=44)),true);
  await page.setViewportSize({width:1360,height:900});
  await page.goto('http://localhost/licence?grant&visual');await page.locator('table').first().waitFor();
  await page.screenshot({path:'/tmp/credit-licence-oversight-desktop.png',fullPage:true});
  await page.getByRole('tab').nth(6).click();await page.locator('table').first().waitFor();
  await page.screenshot({path:'/tmp/credit-licence-reports-desktop.png',fullPage:true});
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }catch(err){console.log('DEBUG',errors,await page.locator('body').innerText().catch(()=>''),await page.evaluate(()=>window.requests).catch(()=>[]));await page.screenshot({path:'/tmp/credit-licence-oversight-failed.png',fullPage:true}).catch(()=>{});throw err;}finally{await browser.close();}
});
