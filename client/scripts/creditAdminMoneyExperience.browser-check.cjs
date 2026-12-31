const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {build}=require('esbuild'),{chromium}=require('playwright-core');
const {verifyLayout}=require('./uxAcceptanceVisual.cjs');
const root=path.resolve(__dirname,'..');
test('money admin scope, precise amounts, dual approval and exact synthetic backfill/withdrawals',async()=>{
 const auth=`import React,{createContext,useContext,useState} from 'react';const C=createContext();export const useAuth=()=>useContext(C);export function AuthProvider({children}){const [user,setUser]=useState({id:'checker-synthetic',role:'super_admin'});window.user=user.id;window.changeUser=setUser;return <C.Provider value={{user}}>{children}</C.Provider>}`;
 const api=`const wait=ms=>new Promise(r=>setTimeout(r,ms));const log=(m,u,o)=>window.calls.push([m,u,o]);const fail=()=>{throw Error('fixture read failed')};
 const approvals=[{id:'A-1',movementType:'restaurant_payout',referenceKey:'fixture payout',status:'pending',amountCents:1005,currencyCode:'KWD',requestedBy:'maker-synthetic',resolvedSubject:'Other maker request',requestedAt:'2026-01-01'},{id:'A-2',movementType:'restaurant_payout',referenceKey:'fixture own',status:'pending',amountCents:1234,currencyCode:'JPY',requestedBy:'checker-synthetic',resolvedSubject:'Own request'},{id:'A-3',movementType:'job_refund',referenceKey:'fixture refund',status:'pending',amountCents:250000,currencyCode:'JPY',requestedBy:'maker-synthetic',resolvedSubject:'Pending provider refund'}];
 const fees=[{id:10,operation_type:'withdrawal',currency_code:'KWD',fixed_cents:0,percentage_bps:25,min_fee_cents:0,max_fee_cents:null}];
 const withdrawals=[{id:'W-1',customerEmail:'fixture@example.invalid',currencyCode:'KWD',amountCents:1005,feeCents:0,netAmountCents:1005,status:'requested'}];
 const backfill=[{id:5,entry_id:82,restaurant_id:9,entry_type:'credit',reference_type:'fixture',amount_cents:1234,currency_code:'JPY',attempts:1,created_at:'2026-01-01'}];
 export default {
 get:async(url,o={})=>{log('get',url,o.params);const p=o.params||{};
 if(url.endsWith('/super/money')){await wait(p.period==='7d'?120:30);if(window.failMoney)fail();return{data:{period:p.period,summary:{trackedRevenuePeriodCents:p.period==='7d'?111:222,gmvPeriodCents:null,trackedRevenueLifetimeCents:222},channels:[{key:'franchise',category:'configured_program',trackingStatus:'configured_program_economics',label:'Fixture franchise',periodCents:0,lifetimeCents:0,count:0,byCurrency:[{currency:'KWD',signedInitialFeesCents:1005,pendingInitialFeesCents:0,signedAgreements:1}]}],controls:{pricingOverrides:0,feeSettings:{}},diagnostics:{activeSubscriptions:0},recentMovements:[{id:1,source:'ledger',currency:'JPY',amount_cents:1234,description:'Known yen'}, {id:2,source:'ledger',amount_cents:1005,description:'Unknown currency'}]}}}
 if(url.endsWith('/money-approvals')){await wait(30);if(window.failApprovals)fail();return{data:{approvals:approvals.map(a=>window.stressApproval?{...a,referenceKey:'SCOPE-'+('X'.repeat(180)),requestedBy:a.requestedBy==='maker-synthetic'?'maker-'+('x'.repeat(90)):a.requestedBy}:a),total:approvals.length}};}
 if(url.endsWith('/backfill/parked')){await wait(30);if(window.failBackfill)fail();return{data:{rows:backfill,total:backfill.length}};}
 if(url.endsWith('/withdrawals')){await wait(p.status==='all'?130:30);if(window.failWithdrawals)fail();return{data:{withdrawals:withdrawals.filter(w=>!p.status||p.status===w.status),total:1}};}
 if(url.endsWith('/restaurant-conversions'))return{data:{conversions:[],total:0}};
 if(url.endsWith('/fee-schedule')){if(window.failFees)fail();return{data:{schedule:fees}};}
 throw Error('Unexpected get '+url);},
 post:async(url,p,o)=>{log('post',url,p);if(url.endsWith('/stepup-challenges/money-approval')){const a=approvals.find(r=>r.id===p.approvalId);return{data:{challenge:{id:'challenge-A',subjectType:'money_movement_approval',subjectId:a.id,actionType:'money_movement_approve',amountCents:a.amountCents,currencyCode:a.currencyCode}}};}
 if(url.includes('/money-approvals/')&&url.endsWith('/approve'))return{data:{approval:{status:url.includes('/A-3/')?'approved':'executed'}}};
 if(url.includes('/money-approvals/')&&url.endsWith('/reject'))return{data:{success:true}};
 if(url.endsWith('/backfill/requeue'))return{data:{requeued:1}};
 if(url.endsWith('/stepup-challenges'))return{data:{challenge:{id:'challenge-W',actionType:p.actionType,amountCents:p.amountCents||1,currencyCode:p.currencyCode||'USD',expiresAt:'2099-01-01'}}};
 if(url.includes('/withdrawals/')&&url.endsWith('/approve'))return{status:202,data:{pending:true}};
 if(url.includes('/withdrawals/')&&url.endsWith('/reject'))return{status:200,data:{success:true}};
 throw Error('Unexpected post '+url);},put:async(url,p,o)=>{log('put',url,p);return{status:202,data:{pending:true}}}};`;
 const mocks={
  '../../../hooks/useAuth':auth,'fixture-auth':auth,'../../../lib/adminApi':api,
  '../../lib/AuditQueuePager':'export default ()=>null;',
  '../../components/GovernedKpiPanel':'export default ()=> <div>Governed KPI fixture</div>;',
  '../../../components/stepup/stepUpPrompt':"export async function requestStepUpCode(){return '123456';}",
  './shared':'export const CreditSubNav=()=> <nav aria-label="Credit sub-navigation">Credit nav fixture</nav>',
  '../../../lib/creditErrors':'export const safeCreditErrorMessage=(err,fallback)=>fallback;',
  'react-i18next':`const tr=(ns,key,o={})=>{const c=ns==='credit'?window.credit:window.catalog;const v=key.split('.').reduce((a,k)=>a?.[k],c);return String(typeof v==='string'?v:o.defaultValue||key).replace(/\\{\\{(\\w+)\\}\\}/g,(_,k)=>o[k]??'')};const commonT=(k,o)=>tr('common',k,o),creditT=(k,o)=>tr('credit',k,o);export const useTranslation=ns=>({t:ns==='credit'?creditT:commonT,i18n:{language:document.documentElement.lang,resolvedLanguage:document.documentElement.lang}});`
 };
 const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{BrowserRouter,Routes,Route}from'react-router-dom';import{AuthProvider}from'fixture-auth';import Money from'./src/admin/pages/super/MoneyPage';import Approvals from'./src/admin/pages/super/MoneyApprovals';import Backfill from'./src/admin/pages/super/oxsteedCredit/BackfillPage';import MoneyOut from'./src/admin/pages/super/oxsteedCredit/MoneyOutPage';createRoot(document.getElementById('root')).render(<AuthProvider><BrowserRouter><Routes><Route path="/money" element={<Money/>}/><Route path="/approvals" element={<Approvals/>}/><Route path="/backfill" element={<Backfill/>}/><Route path="/out" element={<MoneyOut/>}/></Routes></BrowserRouter></AuthProvider>);`;
 const bundle=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path==='../../../hooks/useAuth'?'fixture-auth':a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));b.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}));}}]});
 const css=['src/index.css','src/styles/CreditAdminExperience.css'].map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n');
 const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');return res.end(bundle.outputFiles[0].contents)}const params=new URL(req.url,'http://x').searchParams,lang=params.get('lang')||'en',dark=params.has('dark');const catalog=JSON.parse(fs.readFileSync(path.join(root,'src/locales/'+lang+'.json'),'utf8')),credit=JSON.parse(fs.readFileSync(path.join(root,'src/i18n/locales/'+lang+'/credit.json'),'utf8'));res.setHeader('Content-Type','text/html;charset=utf-8');res.end(`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" class="${dark?'dark':''}" data-theme="${dark?'dark':'light'}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};window.credit=${JSON.stringify(credit).replace(/</g,'\\u003c')};window.calls=[];window.stressApproval=${params.has('stressApproval')};window.failApprovals=${params.has('failApprovals')};window.failBackfill=${params.has('failBackfill')};window.failFees=${params.has('failFees')};window.failMoney=${params.has('failMoney')};</script><script src="/app.js"></script></body></html>`)});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});const base='http://127.0.0.1:'+server.address().port;
  await page.goto(base+'/approvals?failApprovals');await page.getByRole('alert').waitFor();assert.equal(await page.getByText('No money movements are waiting for approval.').count(),0);await page.evaluate(()=>window.failApprovals=false);await page.getByRole('button',{name:'Refresh'}).click();await page.getByText('Other maker request').waitFor();assert.match(await page.locator('tr').filter({hasText:'Other maker request'}).innerText(),/KWD\s*1\.005/);assert.equal(await page.locator('tr').filter({hasText:'Own request'}).getByRole('button',{name:'Approve'}).isDisabled(),true);assert.equal(await page.locator('tr').filter({hasText:'Own request'}).getByRole('button',{name:'Reject'}).isDisabled(),true);
  await page.locator('tr').filter({hasText:'Other maker request'}).getByRole('button',{name:'Approve'}).click();await page.waitForFunction(()=>window.calls.some(([m,u])=>m==='post'&&u.endsWith('/A-1/approve')));assert.deepEqual(await page.evaluate(()=>window.calls.find(([m,u])=>m==='post'&&u.endsWith('/A-1/approve'))[2]),{stepupChallengeId:'challenge-A',stepupCode:'123456'});
  await page.getByText('Money movement approved and executed.').waitFor();await page.getByText('Pending provider refund').waitFor();assert.match(await page.locator('tr').filter({hasText:'Pending provider refund'}).innerText(),/JPY\s*2,500/);await page.locator('tr').filter({hasText:'Pending provider refund'}).getByRole('button',{name:'Approve'}).click();await page.getByText('Processing…',{exact:true}).waitFor();assert.equal(await page.getByText('Money movement approved and executed.').count(),0);
  await page.goto(base+'/backfill?failBackfill');await page.getByRole('alert').waitFor().catch(()=>{});assert.equal(await page.getByRole('button',{name:'Requeue all parked'}).isDisabled(),true);await page.evaluate(()=>window.failBackfill=false);await page.getByRole('button',{name:/refresh/i}).click();await page.getByText('JPY 1,234',{exact:true}).waitFor().catch(()=>{});await page.getByRole('button',{name:'Select all rows'}).click();await page.getByRole('button',{name:'Requeue selected (1)'}).click();await page.getByRole('button',{name:'Confirm requeue'}).click();await page.waitForFunction(()=>window.calls.some(([m,u])=>m==='post'&&u.endsWith('/backfill/requeue')));assert.deepEqual(await page.evaluate(()=>window.calls.find(([m,u])=>m==='post'&&u.endsWith('/backfill/requeue'))[2]),{ids:['5'],all:false});
  await page.goto(base+'/out?failFees');await page.getByText('Could not load the fee schedule.').waitFor();await page.getByText('fixture@example.invalid',{exact:false}).waitFor();await page.getByRole('button',{name:'Approve',exact:true}).click();await page.getByPlaceholder('6-digit authenticator code').fill('123456');await page.getByRole('button',{name:'Confirm approval'}).click();await page.waitForFunction(()=>window.calls.some(([m,u])=>m==='post'&&u.endsWith('/W-1/approve')));assert.deepEqual(await page.evaluate(()=>window.calls.find(([m,u])=>m==='post'&&u.endsWith('/W-1/approve'))[2]),{stepupChallengeId:'challenge-W',stepupCode:'123456'});await page.getByText('fixture@example.invalid',{exact:false}).waitFor();assert.match(await page.locator('.ca-money-out').innerText(),/KWD\s*1\.005/);
  await page.goto(base+'/money');await page.getByText('Known yen').waitFor();assert.match(await page.locator('.ca-money-overview').innerText(),/JPY\s*1,234/);assert.match(await page.locator('.ca-money-overview').innerText(),/Currency unavailable/);
  const assertNoOverflow=async route=>{
    const metrics=await page.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth,offenders:[...document.querySelectorAll('.credit-admin-experience *')].map(e=>({tag:e.tagName,cls:typeof e.className==='string'?e.className:'',left:e.getBoundingClientRect().left,right:e.getBoundingClientRect().right,scrollWidth:e.scrollWidth,clientWidth:e.clientWidth})).filter(e=>e.left<-1||e.right>innerWidth+1||e.scrollWidth>e.clientWidth+2).slice(0,8)}));
    assert.ok(metrics.width<=metrics.viewport,route+' '+JSON.stringify(metrics));
  };
  for(const [route,ready] of [['approvals','Other maker request'],['backfill','JPY'],['out','fixture@example.invalid'],['money','Known yen']]){
    await page.setViewportSize({width:320,height:844});await page.goto(base+'/'+route+'?lang=ar&dark'+(route==='approvals'?'&stressApproval':''));
    await page.locator('.credit-admin-experience').first().waitFor();await assertNoOverflow(route+' initial');
    await page.getByText(ready,{exact:false}).first().waitFor();
    if(route==='approvals')await page.getByText('SCOPE-'+('X'.repeat(180)),{exact:true}).first().waitFor();
    await page.evaluate(()=>document.fonts.ready);await assertNoOverflow(route+' loaded');
    // User font preferences must not turn the untranslated configuration
    // identifier in the review note into a page-wide horizontal scroller.
    await page.addStyleTag({content:'html{font-size:20px}body{font-family:sans-serif;font-size:20px}'});
    await page.evaluate(()=>document.fonts.ready);await assertNoOverflow(route+' enlarged text');
    if(['backfill','out'].includes(route)) await verifyLayout(page,'credit-'+route+'-320-ar');
    if(route==='approvals'){
      const policyNote=page.locator('.ca-money-approvals > p').filter({hasText:'money_dual_approval_threshold_cents'});
      await policyNote.waitFor();
      assert.equal(await policyNote.evaluate(e=>e.scrollWidth<=e.clientWidth),true,'configuration identifier must wrap without hiding the note');
    }
  }
  for(const [route,ready] of [['backfill','JPY'],['out','fixture@example.invalid']]){await page.setViewportSize({width:1360,height:900});await page.goto(base+'/'+route+'?lang=en');await page.getByText(ready,{exact:false}).first().waitFor();await verifyLayout(page,'credit-'+route+'-desktop');}
  assert.deepEqual(errors,[]);
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
});
