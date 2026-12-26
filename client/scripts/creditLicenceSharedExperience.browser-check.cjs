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
import Access from './src/admin/pages/super/oxsteedCredit/licence/AccessReviewSection';
import Compliance from './src/admin/pages/super/oxsteedCredit/licence/ComplianceSection';
import Consumer from './src/admin/pages/super/oxsteedCredit/licence/ConsumerSection';
import {advanceAuthEpoch} from './src/api/authSessionEpoch';
window.advanceEpoch=advanceAuthEpoch;
function Demo(){const [n,setN]=useState(0);window.reRender=()=>setN(x=>x+1);const Page=({'/access':Access,'/compliance':Compliance,'/consumer':Consumer})[location.pathname];return <Page/>;}
createRoot(document.getElementById('root')).render(<BrowserRouter><Demo/></BrowserRouter>);
`;
const api=`
const base='/admin/super/credit-licence';
const res=data=>({data});
const reports=[{id:'00000000-0000-4000-8000-000000000001',status:'draft',narrative:'This mock narrative is intentionally more than fifty characters long.',activity_from:'2026-12-01',activity_to:'2026-12-10',amount_minor:'99999',currency_code:'KWD'}];
const rows=[{id:'11',status:'open',period_label:'2026-Q4',item_count:2,undecided:2},{id:'12',status:'open',period_label:'2027-Q1',item_count:1,undecided:null},{id:'13',status:'open',period_label:'2027-Q2',item_count:1,undecided:0}];
const items=[{id:'101',review_id:'11',user_id:'admin-1',subject_type:'admin_role',subject_email:'me@example.invalid',snapshot:{role:'admin'}},{id:'102',review_id:'11',user_id:'admin-2',subject_type:'permission_grant',subject_email:'other@example.invalid',snapshot:{permissions:['view_financials']}}];
export default {
 async get(url,options){
  const path=url.slice(base.length);window.requests.push({method:'GET',url,options});
  const mode=window.modes[path];
  if(mode==='delay')await new Promise(r=>window.pending[path]=r);
  if(mode==='fail')throw Error('mock failure');
  if(mode==='malformed')return res({});
  if(path==='/access-reviews')return res({reviews:rows});
  if(path==='/access-reviews/11')return res({review:rows[0],items});
  if(path==='/access-reviews/12')return res({review:rows[1],items:[]});
  if(path==='/access-reviews/13')return res({review:rows[2],items:[]});
  if(path==='/sanctions/sources')return res({sources:[{id:'fixture-source',display_name:'Fixture list',fresh:false}],staleRequired:['fixture-source']});
  if(path==='/sanctions/search')return res({matches:[{id:'match-1',matched_name:options.params.q,source_id:'test',score:0.95}]});
  if(path==='/sanctions/custom')return res({entries:[]});
  if(path==='/safeguarding')return res({accounts:[],latest:[{id:'safe1',run_date:'2026-12-01',currency_code:'JPY',liabilities_minor:'9007199254740993000',safeguarded_minor:'9007199254740993000',difference_minor:'0',status:'balanced'},{id:'safe2',currency_code:'KWD',liabilities_minor:'1005',safeguarded_minor:'1005',difference_minor:'0',status:'balanced'},{id:'safe3',currency_code:null,liabilities_minor:'1005',status:'unknown'}]});
  if(path==='/kyc/requirements')return res({requirements:[]});
  if(path==='/sar')return res({reports});
  if(path==='/disputes/clocks')return res({disputes:[{id:'clock-1',status:'open',amount_minor:'1200',currency:'JPY',provisional_credit_minor:'0'}]});
  if(path==='/cashout-disputes')return res({disputes:[{id:'41',cashout_id:'51',amount_minor:'1005',currency:'KWD',status:'open',destination_id:'789'}]});
  if(path==='/disclosures')return res({versions:[]});
  if(path==='/wage-consent/summary')return res({required:false,counts:{consented:2}});
  if(path==='/business-holidays')return res({holidays:[]});
  throw Error('unexpected GET '+url);
 },
 async post(url,body,options){
  window.requests.push({method:'POST',url,body,options});
  if(url.endsWith('/oversight-actions')){if(window.failOversight){window.failOversight=false;throw Error('network lost');}return res({pendingAction:{id:'fixture-action'}});}
  if(url.endsWith('/refresh'))return res({rejected:true});
  if(url.endsWith('/decision'))return res({item:{id:'102'}});
  throw Error('unexpected POST '+url);
 },
 async patch(url,body,options){window.requests.push({method:'PATCH',url,body,options});return res({report:{id:'00000000-0000-4000-8000-000000000001',...body}});}
};`;
const mockTranslation=`const t=(key,options={})=>{const value=key.split('.').reduce((x,k)=>x?.[k],window.catalog||{});return typeof value==='string'?value.replace(/\\{\\{?(\\w+)\\}\\}?/g,(_,k)=>options[k]??''):key};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang,resolvedLanguage:document.documentElement.lang}});export default {t};`;
const mocks={
'react-i18next':mockTranslation,'../../../../i18n':mockTranslation,
'../../../../../lib/adminApi':api,'../../../../lib/adminApi':api,
'../../../../../hooks/useAuth':`export const useAuth=()=>({user:window.fixtureUser,loading:false});`,
'../../../../lib/GrantGuard':`export const useHasGrant=required=>({allowed:required==='view_financials'||window.allowGrant,loading:false});`,
'../../../adminRouteManifest':`export const adminRoute=key=>({path:'/fixture/'+key});`,
};
async function fixture() {
  const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'isolated-credit-admin',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
  const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text, css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
  // Compile the same Tailwind design tokens/utilities used by the app, but
  // limit content discovery to super-admin source for this isolated fixture.
  const indexPath=path.join(root,'src/index.css');
  const index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "./admin/pages/super";');
  const themes=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'America/New_York'});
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
    return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="${lang}" dir="${dir}" class="${theme==='dark'?'dark':''}" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${themes}*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};window.requests=[];window.pendingLedger={};window.ledgerModes={};window.failOverview=${u.searchParams.has('fail')};window.failAudit=${u.searchParams.has('fail')};window.allowGrant=${u.searchParams.has('grant')};window.fixtureUser={id:"admin-1",role:${JSON.stringify(u.searchParams.has("super")?"super_admin":"admin")}};window.modes={};window.pending={};window.failOversight=false;if(${u.searchParams.has("fail")})window.modes[${JSON.stringify(u.searchParams.get("fail"))}]="fail";</script><script src="/app.js"></script></body></html>`});
  });
  return {browser,page,errors,unexpected};
}

test('licence actor/read scopes, exact amounts, SAR partial patch and cashout oversight with verified same-intent key', {timeout:120000}, async()=>{
 const {browser,page,errors,unexpected}=await fixture();
 try {
  await page.goto('http://localhost/access?grant');
  const review1=page.locator('tr').filter({hasText:'2026-Q4'});
  const review2=page.locator('tr').filter({hasText:'2027-Q1'});
  await review1.getByRole('button',{name:'adminLicence.open'}).click();
  await page.getByText('me@example.invalid',{exact:true}).waitFor();
  const own=page.locator('tr').filter({hasText:'me@example.invalid'});
  assert.equal(await own.getByRole('button',{name:'adminLicence.keep'}).count(),0);
  assert.equal(await own.getByText('adminLicence.ownAccessReview',{exact:true}).count(),1);
  assert.equal(await review2.getByRole('button',{name:'adminLicence.requestCompletion'}).count(),0);
  const other=page.locator('tr').filter({hasText:'other@example.invalid'});
  await other.getByRole('button',{name:'adminLicence.revoke'}).click();
  await page.getByRole('dialog').locator('input').fill('mock reason');
  await page.getByRole('dialog').locator('button[type=submit]').click();
  await page.waitForFunction(()=>window.requests.some(r=>r.method==='POST'&&r.url.endsWith('/items/102/decision')));
  const decision=await page.evaluate(()=>window.requests.find(r=>r.method==='POST'&&r.url.endsWith('/items/102/decision')));
  assert.deepEqual(decision.body,{decision:'revoke',note:'mock reason'});
  await page.goto('http://localhost/access');
  await page.locator('tr').filter({hasText:'2026-Q4'}).getByRole('button',{name:'adminLicence.open'}).click();
  await page.getByText('other@example.invalid',{exact:true}).waitFor();
  assert.equal(await page.locator('tr').filter({hasText:'other@example.invalid'}).getByRole('button',{name:'adminLicence.keep'}).isDisabled(),true);
  await page.goto('http://localhost/access?grant');
  await page.locator('tr').filter({hasText:'2026-Q4'}).getByRole('button',{name:'adminLicence.open'}).click();
  await page.locator('tr').filter({hasText:'other@example.invalid'}).getByRole('button',{name:'adminLicence.revoke'}).click();
  await page.getByRole('dialog').locator('input').fill('mock reason');
  await page.evaluate(()=>window.advanceEpoch());
  await page.getByRole('dialog').locator('button[type=submit]').click();
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>window.requests.filter(r=>r.method==='POST').length),0);
  await page.goto('http://localhost/access?grant');
  await page.locator('tr').filter({hasText:'2026-Q4'}).waitFor();
  await page.evaluate(()=>{window.modes['/access-reviews/11']='delay';window.modes['/access-reviews/12']='fail';});
  await page.locator('tr').filter({hasText:'2026-Q4'}).getByRole('button',{name:'adminLicence.open'}).click();
  await page.waitForFunction(()=>window.pending['/access-reviews/11']);
  await page.locator('tr').filter({hasText:'2027-Q1'}).getByRole('button',{name:'adminLicence.open'}).click();
  await page.getByRole('alert').first().waitFor();
  await page.evaluate(()=>window.pending['/access-reviews/11']());
  await page.waitForTimeout(80);
  assert.equal(await page.getByText('me@example.invalid',{exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'adminLicence.keep'}).count(),0);
  await page.goto('http://localhost/compliance?grant');
  await page.getByText('Fixture list',{exact:true}).waitFor();
  assert.match(await page.locator('tr').filter({hasText:'JPY'}).innerText(),/9,007,199,254,740,993,000/);
  assert.match(await page.locator('tr').filter({hasText:'JPY'}).innerText(),/Dec 1, 2026/);
  assert.match(await page.locator('tr').filter({hasText:'KWD'}).innerText(),/1\.005/);
  await page.getByRole('button',{name:'adminLicence.refresh'}).click();
  await page.getByText('adminLicence.sourceRefreshRejected',{exact:true}).waitFor();
  await page.getByLabel('adminLicence.searchName').fill('first');
  await page.evaluate(()=>window.modes['/sanctions/search']='delay');
  await page.getByRole('button',{name:'adminLicence.search'}).click();
  await page.waitForFunction(()=>window.pending['/sanctions/search']);
  await page.getByLabel('adminLicence.searchName').fill('second');
  await page.evaluate(()=>window.pending['/sanctions/search']());
  await page.waitForTimeout(80);
  assert.equal(await page.getByText('first',{exact:true}).count(),0);
  await page.getByRole('button',{name:'adminLicence.editDraft'}).click();
  await page.getByLabel('adminLicence.sarAmountMinor').fill('');
  await page.getByRole('button',{name:'adminLicence.saveDraft'}).click();
  await page.getByText('adminLicence.sarCannotClear',{exact:true}).waitFor();
  await page.getByLabel('adminLicence.sarAmountMinor').fill('0');
  await page.getByRole('button',{name:'adminLicence.saveDraft'}).click();
  await page.waitForFunction(()=>window.requests.some(r=>r.method==='PATCH'));
  assert.deepEqual(await page.evaluate(()=>window.requests.find(r=>r.method==='PATCH').body),{amountMinor:0});
  await page.goto('http://localhost/compliance?fail=/sanctions/sources');
  await page.getByRole('alert').first().waitFor();
  assert.equal(await page.getByText('adminLicence.sourcesFresh',{exact:true}).count(),0);
  await page.goto('http://localhost/consumer?grant');
  await page.getByRole('button',{name:'adminLicence.resolveDispute'}).click();
  await page.getByLabel('adminLicence.col.result').selectOption('resolved_reissued');
  await page.getByLabel('adminLicence.resolutionHelp').fill('synthetic result for test');
  await page.evaluate(()=>window.failOversight=true);
  await page.getByRole('button',{name:'adminLicence.submitRequest'}).click();
  await page.getByRole('alert').first().waitFor();
  await page.getByRole('button',{name:'adminLicence.submitRequest'}).click();
  await page.waitForFunction(()=>window.requests.filter(r=>r.method==='POST').length===2);
  const posts=await page.evaluate(()=>window.requests.filter(r=>r.method==='POST'));
  assert.deepEqual(posts[0].body,{actionType:'credit_cashout_dispute_resolve',payload:{disputeId:'41',outcome:'resolved_reissued',resolution:'synthetic result for test',destinationId:'789'}});
  assert.equal(posts[0].options.headers['Idempotency-Key'],posts[1].options.headers['Idempotency-Key']);
  await page.goto('http://localhost/consumer?fail=/wage-consent/summary');
  await page.getByRole('alert').first().waitFor();
  assert.equal(await page.getByText('adminLicence.wageOptional',{exact:true}).count(),0);
  for(const route of ['access','consumer','compliance']){
    await page.goto('http://localhost/'+route+'?grant&dir=rtl&theme=dark&lang=ar&visual');
    await page.locator('table').first().waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,route+' overflow');
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('.licence-experience button,.licence-experience input,.licence-experience textarea,.licence-experience select')].filter(x=>x.getBoundingClientRect().height<43.9).map(x=>x.outerHTML)),[]);
    await page.screenshot({path:'/tmp/credit-licence-shared-'+route+'-rtl.png'});
  }
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 } finally{await browser.close();}
});
