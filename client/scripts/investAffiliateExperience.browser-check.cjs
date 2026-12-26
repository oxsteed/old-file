// Synthetic affiliate, queue and referral tests. All network is intercepted;
// no actual links created, claims submitted, records or money moved.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const postcss = require('postcss');
const tailwind = require('@tailwindcss/postcss');
const { chromium } = require('playwright-core');
const root=path.resolve(__dirname,'..');
const langs=['en','es','fr','ht','ar'];
const catalogs=Object.fromEntries(langs.map(lang=>[lang,{translation:JSON.parse(fs.readFileSync(path.join(root,'src/locales',lang+'.json')))}]));
const EN=catalogs.en.translation, A=EN.affiliateDashboard, Q=EN.affiliateQueues;
const mockApi=`
const read=async(url,opts={})=>{
 window.requests.push({method:'GET',url,params:opts.params,user:window.fixtureUser?.id});
 const status=opts.params?.status||opts.params?.days||'';
 const entry=window.fx[url+':'+status]||window.fx[url];
 if(entry?.delay)await new Promise(r=>setTimeout(r,entry.delay));
 if(!entry||entry.error)throw Object.assign(Error('Synthetic unavailable'),{response:{status:entry?.status||500,data:{error:'Synthetic unavailable'}}});
 return {data:entry.data};
};
const write=method=>async(url,body,opts)=>{
 window.requests.push({method,url,body,opts,user:window.fixtureUser?.id});
 const entry=window.actions[method+' '+url];
 if(!entry)throw Error('Unmocked synthetic write '+url);
 if(entry.delay)await new Promise(r=>setTimeout(r,entry.delay));
 if(entry.error)throw Object.assign(Error('Synthetic mutation error'),{response:{status:entry.status||503,data:{}}});
 return {data:entry.data};
};
export default {get:read,post:write('POST'),patch:write('PATCH'),delete:write('DELETE')};
`;
const auth='export const useAuth=()=>({user:window.fixtureUser,loading:false});';
const mocks={
 '../api/axios':mockApi,'../../../lib/adminApi':mockApi,
 '../api/marketplaceApi':'export const marketplaceApi={searchProducts:async()=>({data:{products:[]}})};',
 '../context/AuthContext':auth,'../hooks/useAuth':auth,'../../../hooks/useAuth':auth,
 '../hooks/useAccessProjection':'export const ACCESS_PROJECTION_STATES={ready:"ready"};export default ()=>({status:"ready",access:{personal:["helper.offer_services"]}});',
 '../api/signupProvisioning':'export async function listMyProvisioningRequests(){return {requests:[]}};export async function createPartnerApplicationRequest(){throw Error("Unexpected mutation")}',
 '../../lib/GrantGuard':'export const useHasGrant=()=>({allowed:window.allowGrant,loading:false});',
 '../components/PageShell':'export default function PageShell({children}){return <div>{children}</div>}',
 '../components/PageMeta':'export default function PageMeta(){return null}',
 '../../i18n':'export {default} from "i18next";export const LANGUAGES=[];export const detectInitialLanguage=()=>"en";export const ensureLanguageLoaded=async()=>{};',
};
const entry=`
import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter} from 'react-router-dom';
import i18n from 'i18next';import {initReactI18next} from 'react-i18next';import {Toaster} from 'react-hot-toast';
import Affiliate from './src/pages/AffiliateDashboardPage';import Queues from './src/admin/pages/super/AffiliateQueues';import Referrals from './src/pages/ReferralsPage';
i18n.use(initReactI18next).init({lng:'en',resources:window.catalogs,interpolation:{escapeValue:false}});window.i18n=i18n;
const pages={affiliate:Affiliate,queues:Queues,referrals:Referrals};
function Demo(){const [view,setView]=useState({name:'affiliate',key:0});window.render=(name,key)=>setView({name,key});const Page=pages[view.name];return <MemoryRouter><Page key={view.key}/><Toaster/></MemoryRouter>}
createRoot(document.getElementById('root')).render(<Demo/>);
`;
async function fixture(){
 const bundle=await build({stdin:{contents:entry,loader:'jsx',resolveDir:root},bundle:true,write:false,outfile:'app.js',jsx:'automatic',define:{'import.meta.env':'{}'},plugins:[{name:'mock-affiliate',setup(b){
  b.onResolve({filter:/.*/},a=>{const k=mocks[a.path]?a.path:/\/i18n$/.test(a.path)?'../../i18n':/\/(api\/axios|lib\/adminApi)$/.test(a.path)?'../api/axios':/\/(context\/AuthContext|hooks\/useAuth)$/.test(a.path)?'../hooks/useAuth':undefined;return k?{path:k,namespace:'mock'}:undefined;});
  b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));
 }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const indexPath=path.join(root,'src/index.css'),index=fs.readFileSync(indexPath,'utf8').replace('@import "tailwindcss";','@import "tailwindcss" source(none);\n@source "./pages/AffiliateDashboardPage.jsx";\n@source "./admin/pages/super/AffiliateQueues.jsx";\n@source "./pages/ReferralsPage.jsx";\n@source "./components/ReferralPanel.jsx";');
 const themes=(await postcss([tailwind({base:root,optimize:false})]).process(index,{from:indexPath})).css;
 const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:1360,height:900}});
 const errors=[],unexpected=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(9000);
 await page.route('**/*',route=>{
  const u=new URL(route.request().url());if(u.hostname!=='localhost'){unexpected.push(u.href);return route.abort();}
  if(u.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:js});
  if(u.pathname==='/company-media/referral-neighbors-v1.webp')return route.fulfill({contentType:'image/webp',body:fs.readFileSync(path.join(root,'public/company-media/referral-neighbors-v1.webp'))});
  return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="en" dir="ltr" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${themes}*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}${css}</style></head><body><div id="root"></div><script>window.catalogs=${JSON.stringify(catalogs).replace(/</g,'\\u003c')};window.requests=[];window.fx={};window.actions={};window.fixtureUser={id:"fixture-a",role:"helper"};window.allowGrant=true;</script><script src="/app.js"></script></body></html>`});
 });
 return {browser,page,errors,unexpected};
}
const response=data=>({data:{success:true,data}});
const program=(id,type)=>({id,program_type:type,status:'active',commission_rate:5,total_commission_cents:'1005',pending_cents:'1005',earningsUnavailable:false});
const stats={total_programs:'2',lifetime_commission_cents:'9007199254740993123',pending_cents:'0',total_conversions:'0'};
const kit=(id)=>({id,name:'Fixture kit mixed',status:'active',items:[{id:1,available:true,effectiveAvailable:true,effectiveCurrency:'JPY',effectiveLineTotalCents:100},{id:2,available:true,effectiveAvailable:true,effectiveCurrency:'KWD',effectiveLineTotalCents:1005}],availability:{status:'full',availableCount:2,totalCount:2,estimatedTotalCents:1105}});
function programReads(id,label){
 const base='/affiliate/'+id;
 const order={id:label+'-order',status:'paid',item_count:1,total_quantity:1,program_total_cents:'1005'};
 const second={...order,id:label+'-other'};
 const detail=(record,reason)=>response({order:{...record,fulfillment_method:'shipping'},lines:[],commissions:[],escalations:[],delays:[],decision:{decision:'declined',reason}});
 return {
  [base+'/analytics/metrics']:{data:{metrics:[{metric_date:'2026-12-01',commission_earned:'10.05',total_clicks:1}]}},
  [base+'/analytics/funnel']:{data:{current_funnel:null}},
  [base+'/analytics/products']:{data:{top_products:[]}},
  [base+'/analytics/sources']:{data:{device_breakdown:[],top_referrers:[]}},
  [base+'/referral-links']:response([{id:id*10,label:label+' link',url:'https://fixture.example/ref/'+id,status:'active'}]),
  [base+'/referral-performance']:response({links:[],totals:{signups:0,pending:0,confirmed:0,reversed:0,earnedCents:0}}),
  [base+'/referral-attributions']:response([]),
  [base+'/statements']:response([]),[base+'/earnings-adjustments']:response([]),[base+'/statement-disputes']:response([]),
  [base+'/supplier-orders']:response([order,second]),
  [base+'/supplier-orders/'+order.id]:{...detail(order,'Stale detail'),delay:500},
  [base+'/supplier-orders/'+second.id]:detail(second,'Current detail'),
  [base+'/supplier-returns']:response([]),
  [base+'/kits']:response([kit(id)]),
  [base+'/catalog/items']:response({items:[{id:'p'+id,productId:'p'+id,name:label+' catalog KWD',unitPriceCents:'1005',currency:'KWD',program:{stockQuantity:null,leadTimeDays:null,paused:false},effectiveAvailable:true}],total:1}),
  [base+'/catalog/quality']:response({summary:{total:0,attention:0,info:0},checks:[]}),
  [base+'/offboarding']:response({status:'active',checks:[],summary:{open:0},canClose:false}),
 };
}
const fx={ '/affiliate/stats/all':response(stats),'/affiliate':response([program(1,'custom'),program(2,'home_depot')]),'/affiliate/schedule':response([]),'/affiliate/eligibility':{data:{data:{program_type:'custom',steps:[],rateConfigured:true,commissionRate:5,eligible:true}}},...programReads(1,'A'),...programReads(2,'B')};
test('affiliate partner sections, scoped periods and queue decisions, referral account isolation', {timeout:180000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();let key=0;
 const posts=()=>page.evaluate(()=>window.requests.filter(r=>r.method!=='GET'));
 const show=async(name,data,actions={},user={id:'fixture-a',role:'helper'},grant=true)=>page.evaluate(({name,data,actions,user,grant,key})=>{window.fx=data;window.actions=actions;window.fixtureUser=user;window.allowGrant=grant;window.requests=[];window.render(name,key);},{name,data,actions,user,grant,key:++key});
 const nav=async(section)=>page.getByRole('navigation',{name:A.workspace.sections}).getByRole('button',{name:A.workspace[section],exact:true}).click();
 const matrix=async(name)=>{
  await page.screenshot({path:'/tmp/invest-affiliate-'+name+'-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:900});
  for(const lang of langs)for(const dark of [false,true]){
    await page.evaluate(async({lang,dark})=>{document.documentElement.lang=lang;document.documentElement.dir=lang==='ar'?'rtl':'ltr';document.documentElement.className=dark?'dark':'';document.documentElement.dataset.theme=dark?'dark':'light';localStorage.setItem('oxs:language',lang);await window.i18n.changeLanguage(lang);},{lang,dark});
    await page.waitForTimeout(50);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' '+lang+' horizontal overflow');
    if(lang==='ar'&&dark)await page.screenshot({path:'/tmp/invest-affiliate-'+name+'-rtl-dark.png',fullPage:true});
  }
  await page.evaluate(async()=>{document.documentElement.lang='en';document.documentElement.dir='ltr';document.documentElement.className='';document.documentElement.dataset.theme='light';localStorage.setItem('oxs:language','en');await window.i18n.changeLanguage('en');});
  await page.setViewportSize({width:1360,height:900});
 };
 try{
  await page.goto('http://localhost/affiliate-fixture');await page.waitForFunction(()=>window.render);
  await show('affiliate',fx,{'POST /affiliate/calculate':{error:true}});
  await page.getByRole('heading',{name:A.title,exact:true}).waitFor();
  await page.getByRole('navigation',{name:A.workspace.sections}).waitFor();
  assert.ok((await page.locator('.affiliate-stats').innerText()).includes('90,071,992,547,409,931.23'));
  await matrix('overview');
  await nav('referrals');await page.getByText('A link',{exact:true}).waitFor();await matrix('referrals');
  // A delayed previous program list cannot overwrite the newly chosen program.
  await show('affiliate',{...fx,'/affiliate/1/referral-links':{...fx['/affiliate/1/referral-links'],delay:600}}, {'POST /affiliate/calculate':{error:true}});
  await page.getByRole('navigation',{name:A.workspace.sections}).waitFor();
  await page.waitForFunction(()=>window.requests.some(r=>r.url==='/affiliate/1/referral-links'));
  await page.getByLabel(A.workspace.selectProgram).selectOption('2');await page.getByRole('navigation',{name:A.workspace.sections}).waitFor();
  await nav('referrals');await page.getByText('B link',{exact:true}).waitFor();await page.waitForTimeout(650);assert.equal(await page.getByText('A link',{exact:true}).count(),0);
  await nav('fulfillment');await page.getByText('#B-order',{exact:true}).waitFor();
  const order=page.getByRole('row').filter({hasText:'#B-order'});assert.ok((await order.innerText()).includes('—'));await matrix('fulfillment');
  await order.getByRole('button',{name:A.supplierOrders.showDetail}).click();
  await page.getByRole('row').filter({hasText:'#B-other'}).getByRole('button',{name:A.supplierOrders.showDetail}).click();
  await page.getByText(/Current detail/).waitFor();await page.waitForTimeout(550);assert.equal(await page.getByText(/Stale detail/).count(),0);
  await nav('catalog');await page.getByText('B catalog KWD',{exact:true}).waitFor();
  assert.ok((await page.getByRole('row').filter({hasText:'B catalog KWD'}).innerText()).includes('KWD'));
  const mixed=page.getByRole('row').filter({hasText:'Fixture kit mixed'});assert.ok((await mixed.innerText()).includes('—'));assert.ok(!(await mixed.innerText()).includes('11.05'));
  await matrix('catalog');
  await nav('settings');await page.getByText(A.offboarding.description,{exact:true}).waitFor();await matrix('settings');
  await nav('earnings');await page.getByText(A.statements.empty,{exact:true}).waitFor();await matrix('earnings');
  await page.getByRole('button',{name:A.actions.requestPayout,exact:true}).first().click();const dialog=page.getByRole('dialog');await dialog.waitFor();
  await dialog.locator('input[type=month]').fill('2026-10');await dialog.getByRole('button',{name:A.actions.requestPayout,exact:true}).click();
  await page.waitForFunction(()=>window.requests.some(r=>r.method==='POST'&&r.url==='/affiliate/calculate'));
  await page.getByText(A.errors.calculatePayout,{exact:true}).waitFor();
  const first=(await posts()).at(-1);assert.deepEqual(first.body,{programId:2,periodStart:'2026-10-01T00:00:00.000Z',periodEnd:'2026-11-01T00:00:00.000Z'});
  await page.evaluate(()=>window.actions['POST /affiliate/calculate']={data:{success:true,data:{id:9,affiliate_program_id:2,status:'pending'}}});
  await dialog.getByRole('button',{name:A.actions.requestPayout,exact:true}).click();await page.waitForFunction(()=>window.requests.filter(r=>r.method==='POST').length===2);assert.deepEqual((await posts())[1],first);
  await page.getByRole('dialog').waitFor({state:'detached'});
  // Overview failure is not an invite/empty screen.
  await show('affiliate',{'/affiliate/stats/all':{error:true},'/affiliate':response([]),'/affiliate/schedule':response([])});
  await page.getByText(A.errors.loadOverview,{exact:true}).waitFor();assert.equal(await page.getByText(A.empty.title,{exact:true}).count(),0);

  const held=[{id:7,status:'disputed',commissionCents:'1005',partnerId:'admin-1',partnerFirstName:'Own commission',orderId:'order-7'},{id:8,status:'disputed',commissionCents:'1234',partnerId:'other',partnerFirstName:'Other commission',orderId:'order-8'}];
  const qfx={'/affiliate/correction-requests':response([]),'/affiliate/disputed-commissions:disputed':response(held)};
  await show('queues',qfx,{'POST /affiliate/disputed-commissions/8/decide':{data:{success:true,data:{...held[1],status:'confirmed',decision:'released'}}}},{id:'admin-1',role:'admin'},true);
  await page.getByRole('button',{name:Q.tab.held,exact:true}).click();await page.getByText(/Other commission/).waitFor();await matrix('admin-queue');
  assert.equal(await page.locator('option[value=all]').count(),0);
  const own=page.locator('.affiliate-queue-record').filter({hasText:'Own commission'}),other=page.locator('.affiliate-queue-record').filter({hasText:'Other commission'});
  assert.equal(await own.getByRole('button',{name:Q.release,exact:true}).count(),0);
  assert.ok(await other.getByRole('button',{name:Q.release,exact:true}).isDisabled());
  await other.getByRole('textbox').fill('Synthetic clearance');await other.getByRole('button',{name:Q.release,exact:true}).click();
  const qdialog=page.getByRole('dialog');assert.ok((await qdialog.innerText()).includes('#8'));await qdialog.getByRole('button',{name:Q.release,exact:true}).click();await page.waitForFunction(()=>window.requests.some(r=>r.method==='POST'));
  assert.deepEqual((await posts())[0].body,{decision:'released',note:'Synthetic clearance'});
  await show('queues',qfx,{}, {id:'admin-1',role:'admin'},false);await page.getByRole('button',{name:Q.tab.held,exact:true}).click();await page.getByText(/Other commission/).waitFor();assert.equal(await page.getByRole('button',{name:Q.release,exact:true}).count(),0);assert.deepEqual(await posts(),[]);

  await show('referrals',{}, {},null);await page.getByRole('link',{name:EN.referrals.signInCta}).waitFor();assert.equal(await page.locator('.referral-hero img').evaluate(el=>el.complete&&el.naturalWidth>0),true);
  await show('referrals',{'/referrals/me':{error:true}}, {},{id:'referrer-a',role:'helper'});await page.getByRole('alert').waitFor();
  await page.evaluate(()=>window.fx['/referrals/me']={data:{referral_code:'fixture-code',share_url:'https://fixture.example/join?ref=fixture-code',reward_type:'none',stats:{referrals_count:2,referral_conversions_count:0},referred_users:[]}});
  await page.getByRole('button',{name:EN.common.retry,exact:true}).click();await page.getByText('https://fixture.example/join?ref=fixture-code',{exact:true}).waitFor();await matrix('public-referrals');
  await page.evaluate(key=>{window.fx['/referrals/me']={error:true,delay:100};window.fixtureUser={id:'referrer-b',role:'helper'};window.render('referrals',key);},key);
  await page.getByRole('alert').waitFor();assert.equal(await page.getByText('https://fixture.example/join?ref=fixture-code',{exact:true}).count(),0);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }catch(error){console.error('fixture page errors:',errors, 'unexpected:',unexpected);await page.screenshot({path:'/tmp/invest-affiliate-failure.png',fullPage:true});throw error;}finally{await browser.close();}
});
