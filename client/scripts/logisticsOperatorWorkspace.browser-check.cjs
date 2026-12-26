// Isolated operator-workspace verification. Every payout, quote
// and review record is synthetic; no real financial read, mutation or network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright-core');
const root = path.resolve(__dirname,'..');

const catalog = require('../src/locales/en.json');
const O = catalog.logistics.operations;
const S = catalog.logistics.staff;
const entry = `import React from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter,Routes,Route} from 'react-router-dom';
import Operations from './src/pages/logistics/OperationsWorkspacePage';
import Finance from './src/pages/logistics/OperationsFinancePage';
import Guard from './src/components/LogisticsOperatorGuard';
createRoot(document.getElementById('root')).render(<BrowserRouter><Routes><Route path="/logistics/operations" element={<Guard><Operations/></Guard>}/><Route path="/logistics/operations/finance" element={<Guard><Finance/></Guard>}/><Route path="/logistics/login" element={<h1>Fixture login</h1>}/></Routes></BrowserRouter>);`;
const mocks={
 'react-i18next':`const t=(key,opts={})=>{const value=key.split('.').reduce((x,k)=>x?.[k],window.catalog);return String(typeof value==='string'?value:opts.defaultValue??key).replace(/\\{\\{(\\w+)\\}\\}/g,(_,key)=>opts[key]??'');};export const useTranslation=()=>({t,i18n:{language:document.documentElement.lang}});`,
 '../../api/logistics': ['adminGetStats','createQuote','publishQuote','listStaffQuotes','listLogisticsReconciliation','resolveLogisticsReconciliation','listLogisticsExceptions','resolveLogisticsException','recordPlacementApproval','adminUpdateCampaignStatus'].map(name=>`export const ${name}=(...args)=>window.fixtureApi('${name}',...args);`).join('\n'),
 '../../api/delivery': ['listInternalDriverPayouts','approveInternalDriverPayout','markInternalDriverPayoutPaid','recordInternalDriverPayoutExternalEvidence','attestInternalDriverPayoutExternalEvidence','withdrawInternalDriverPayoutExternalEvidence','voidInternalDriverPayout'].map(name=>`export const ${name}=(...args)=>window.fixtureApi('${name}',...args);`).join('\n'),
 '../../components/PageShell':'export default function Shell({children}){return <main>{children}</main>}',
 '../../context/AuthContext':'export const useAuth=()=>({user:window.fixtureUser});',
 '../context/AuthContext':'export const useAuth=()=>({user:window.fixtureUser});',
 './LogisticsNav':'export default ()=>null;',
 './PageLoadingState':'export default ()=>null;',
 './SessionRecoveryPanel':'export default ()=>null;',
};
async function fixture(){
 const result=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,write:false,outfile:'app.js',jsx:'automatic',plugins:[{name:'operator-isolated',setup(b){b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'mock'}:undefined);b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));}}]});
 const js=result.outputFiles.find(f=>f.path.endsWith('.js')).text,css=result.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const index=fs.readFileSync(path.join(root,'src/index.css'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
 const tokens=[index.match(/:root\s*\{[^}]*\}/)?.[0],index.match(/html:not\(\.dark\),\s*\[data-theme="light"\]\s*\{[^}]*\}/)?.[0]].join('\n');
 const browser=await chromium.launch({channel:'chrome',headless:true}),page=await browser.newPage({viewport:{width:390,height:844}}),errors=[],unexpected=[];
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(10000);
 await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.hostname!=='localhost'){unexpected.push(u.href);return route.abort();}if(u.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:js});
 const lang=u.searchParams.get('lang')||'en',theme=u.searchParams.get('theme')||'light',cat=require(path.join(root,'src/locales',lang+'.json'));
 return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" class="${theme==='dark'?'dark':''}" data-theme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokens}*{box-sizing:border-box}body{margin:0;font-family:var(--font-body)}${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(cat).replace(/</g,'\\u003c')};window.calls=[];window.toasts=[];window.pending={};window.modes={};window.fixtureUser=${JSON.stringify(u.searchParams.get('role')==='customer'?{id:'buyer',role:'customer'}:u.searchParams.get('role')==='warehouse'?{id:'employee',role:'employee',logistics_role:'warehouse_operator',internal_access_route:'operations'}:{id:'operator-2',role:'admin',internal_access_route:'admin_portal'})}; if(${u.searchParams.has('failure')}){window.modes.stats='fail';window.modes.reconciliation='fail';}
 const read=async key=>{if(window.modes[key]==='delay')await new Promise(resolve=>window.pending[key]=resolve);if(window.modes[key]==='fail')throw Error('fixture unavailable');};

 const payout=(id,status,overrides={})=>({id,status,first_name:'Fixture Driver '+id,payout_cents:1234,approved_by_user_id:'operator-1',job_reference:'JOB-'+id,...overrides});
 window.payouts=[payout(1,'accrued'),payout(2,'approved'),payout(3,'approved',{external_evidence:{status:'pending_attestation',method:'bank',destination:'fixture-bank',reference:'external-3',amount_cents:1234,recorded_by_user_id:'operator-2'}}),payout(4,'approved',{external_evidence:{status:'pending_attestation',method:'bank',destination:'fixture-bank',reference:'external-4',amount_cents:1234,recorded_by_user_id:'operator-3'}}),payout(5,'paid',{payout_cents:'900719925474099312345'}),payout(6,'voided',{payout_cents:null})];
 window.quotes={};window.reconciliation=[{id:41,status:'pending',reference:'RECON-41',reason:'fixture discrepancy'},{id:42,status:'resolved',reference:'RECON-42',reason:'past review'}];window.exceptions=[{id:51,status:'open',reference:'EX-51',exception_type:'funding_shortfall'}];
 window.fixtureApi=async(name,...args)=>{
 window.calls.push({name,args});
 if(name==='adminGetStats'){await read('stats');return {data:{sourcingRequests:[{status:'open',count:'3'},{status:'closed',count:'90'}],pooledOrders:[],shipments:[{status:'customs_hold',count:'2'}],claims:[{status:'resolved',count:'10'},{status:'open',count:'1'}]}};}
 if(name==='listInternalDriverPayouts'){const status=args[0]||'all';const rows=window.payouts.filter(p=>status==='all'||p.status===status);await read('payout-'+status);return {payouts:rows,total:rows.length};}
 if(name.includes('InternalDriverPayout')){
 await read(name);const row=window.payouts.find(p=>p.id===args[0]);
 if(name==='approveInternalDriverPayout')row.status='approved';
 if(name==='markInternalDriverPayoutPaid')row.status='paid';
 if(name==='voidInternalDriverPayout')row.status='voided';
 if(name==='recordInternalDriverPayoutExternalEvidence')row.external_evidence={...args[1],status:'pending_attestation',amount_cents:args[1].amountCents,recorded_by_user_id:'operator-2'};
 if(name==='attestInternalDriverPayoutExternalEvidence'){row.status='paid';row.external_evidence.status='attested';}
 if(name==='withdrawInternalDriverPayoutExternalEvidence')row.external_evidence=null;
 return {success:true};}
 if(name==='listLogisticsReconciliation'){await read('reconciliation');return {data:{items:window.reconciliation}};}
 if(name==='listLogisticsExceptions'){await read('exceptions');return {data:{items:window.exceptions}};}
 if(name==='listStaffQuotes'){const id=args[0].purchase_order_id||args[0].participant_id;await read('quote-'+id);return {data:{quotes:window.quotes[id]||[{id:id+100,reference:'QUOTE-'+id,status:'draft',version:1,currency:'USD',total_cents:1234}]}};}
 if(name==='createQuote'){const q=args[0],id=q.purchase_order_id||q.participant_id;window.quotes[id]=[{id:id+100,reference:'QUOTE-'+id,status:'draft',version:1,currency:'USD',total_cents:q.line_items[0].amount_cents}];return {data:{quote:window.quotes[id][0]}};}
 if(name==='publishQuote'){const q=Object.values(window.quotes).flat().find(q=>q.id===args[0]);if(q)q.status='active';return {success:true};}
 if(name==='resolveLogisticsReconciliation'){window.reconciliation.find(i=>i.id===args[0]).status='resolved';return {success:true};}
 if(name==='resolveLogisticsException'){window.exceptions=[];return {success:true};}
 if(['recordPlacementApproval','adminUpdateCampaignStatus'].includes(name))return {success:true};
 throw Error('Unexpected synthetic API '+name);};</script><script src="/app.js"></script></body></html>`});});
 return {browser,page,errors,unexpected};
}

test('operator workspace role routes, independent payout/metric reads, exact amounts, stale filter and synthetic transitions',{timeout:60000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();
 try{
  const base='http://localhost/logistics/operations';
  await page.goto(base+'?role=customer');await page.getByRole('heading',{name:'Fixture login'}).waitFor();assert.equal(await page.evaluate(()=>window.calls.length),0);
  await page.goto(base+'?role=warehouse');await page.locator('.lx-driver-payout-card').first().waitFor();assert.equal(await page.locator('a[href="/logistics/operations/finance"]').count(),0);
  await page.goto(base+'/finance?role=warehouse');await page.getByRole('alert').waitFor();assert.equal(await page.evaluate(()=>window.calls.length),0);
  await page.goto(base+'?failure');await page.getByText(O.error,{exact:true}).waitFor();await page.locator('.lx-driver-payout-card').first().waitFor();
  await page.goto(base);const row=id=>page.locator('.lx-driver-payout-card').filter({hasText:'Fixture Driver '+id});await row(1).waitFor();
  assert.equal(await page.locator('.lx-kpi-value').first().innerText(),'3');assert.match(await row(5).innerText(),/\$9,007,199,254,740,993,123\.45/);assert.match(await row(6).innerText(),/—/);
  assert.equal(await row(5).getByRole('link').getAttribute('href'),'/delivery/payouts/5');
  await page.evaluate(()=>window.modes['payout-approved']='delay');
  await page.getByRole('button',{name:O.driverPayouts.filterApproved,exact:true}).click();await page.waitForFunction(()=>Boolean(window.pending['payout-approved']));assert.equal(await row(1).count(),0);
  await page.getByRole('button',{name:O.driverPayouts.filterAccrued,exact:true}).click();await row(1).waitFor();await page.evaluate(()=>window.pending['payout-approved']());await page.waitForTimeout(30);assert.equal(await row(2).count(),0);
  page.on('dialog',dialog=>dialog.accept());await row(1).getByRole('button',{name:O.driverPayouts.approve,exact:true}).click();await page.getByText(O.driverPayouts.approveDone,{exact:true}).waitFor();await page.getByText(O.driverPayouts.empty,{exact:true}).waitFor();
  await page.evaluate(()=>{window.modes['payout-approved']='';});
  await page.getByRole('button',{name:O.driverPayouts.filterApproved,exact:true}).click();await row(2).waitFor();
  await row(2).getByLabel(O.driverPayouts.destinationLabel,{exact:true}).fill('fixture bank');await row(2).getByLabel(O.driverPayouts.externalReferenceLabel,{exact:true}).fill('fixture reference');await row(2).getByLabel(O.driverPayouts.evidenceAmountLabel,{exact:true}).fill('12.341');await row(2).getByRole('button',{name:O.driverPayouts.recordEvidence,exact:true}).click();
  await page.getByText(O.driverPayouts.evidenceRequired,{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='recordInternalDriverPayoutExternalEvidence').length),0);
  await row(2).getByLabel(O.driverPayouts.evidenceAmountLabel,{exact:true}).fill('12.34');await row(2).getByRole('button',{name:O.driverPayouts.recordEvidence,exact:true}).click();await page.getByText(O.driverPayouts.recordEvidenceDone,{exact:true}).waitFor();await row(2).getByRole('button',{name:O.driverPayouts.withdrawEvidence,exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.name==='recordInternalDriverPayoutExternalEvidence').args),[2,{method:'bank',destination:'fixture bank',reference:'fixture reference',amountCents:1234,note:undefined}]);
  await row(2).getByRole('button',{name:O.driverPayouts.withdrawEvidence,exact:true}).click();await page.getByText(O.driverPayouts.withdrawDone,{exact:true}).waitFor();await row(2).getByLabel(O.driverPayouts.paymentReferenceLabel,{exact:true}).fill('tr_fixture');await row(2).getByRole('button',{name:O.driverPayouts.markPaid,exact:true}).click();await page.getByText(O.driverPayouts.markPaidDone,{exact:true}).waitFor();
  await row(4).getByRole('button',{name:O.driverPayouts.attestEvidence,exact:true}).click();await page.getByText(O.driverPayouts.attestDone,{exact:true}).waitFor();
  await row(1).getByRole('button',{name:O.driverPayouts.void,exact:true}).click();await page.getByText(O.driverPayouts.voidDone,{exact:true}).waitFor();
  await page.evaluate(()=>window.modes['payout-paid']='fail');await page.getByRole('button',{name:O.driverPayouts.filterPaid,exact:true}).click();await page.getByText(O.driverPayouts.loadFailed,{exact:true}).waitFor();assert.equal(await page.locator('.lx-driver-payout-card').count(),0);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});

test('staff finance independently scoped reads and synthetic quote, placement, review actions',{timeout:60000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();
 try{
  await page.goto('http://localhost/logistics/operations/finance?failure');const recon=page.getByRole('region',{name:S.reconciliation,exact:true}),exception=page.getByRole('region',{name:S.exceptions,exact:true});
  await recon.getByRole('alert').waitFor();await exception.getByText('EX-51',{exact:true}).waitFor();assert.equal(await recon.getByText(S.empty,{exact:true}).count(),0);
  await page.evaluate(()=>window.modes.reconciliation='');await recon.getByRole('button',{name:catalog.logistics.workspace.dataError.retry}).click();await recon.getByText('RECON-41',{exact:true}).waitFor();assert.equal(await recon.getByRole('button',{name:S.resolve,exact:true}).count(),1);
  const id=page.getByLabel(S.id,{exact:true});await id.fill('1');await page.evaluate(()=>window.modes['quote-1']='delay');const quoteEditor=page.locator('#quote-editor');await quoteEditor.getByRole('button',{name:S.refresh,exact:true}).click();await page.waitForFunction(()=>Boolean(window.pending['quote-1']));
  await id.fill('2');await quoteEditor.getByRole('button',{name:S.refresh,exact:true}).click();await quoteEditor.getByText('QUOTE-2',{exact:true}).waitFor();await page.evaluate(()=>window.pending['quote-1']());await page.waitForTimeout(50);assert.equal(await quoteEditor.getByText('QUOTE-1',{exact:true}).count(),0);
  await page.getByLabel(S.description,{exact:true}).fill('Synthetic goods');await page.getByLabel(S.amount,{exact:true}).fill('12.341');await page.getByLabel(S.deadline,{exact:true}).first().fill('2026-12-28T12:00');await page.getByLabel(S.finalDeadline,{exact:true}).fill('2027-01-05T12:00');await page.getByLabel(catalog.logistics.checkout.sections.terms,{exact:true}).fill('Fixture terms');
  const save=page.getByRole('button',{name:S.save,exact:true});assert.equal(await save.isDisabled(),true);await page.getByLabel(S.amount,{exact:true}).fill('12.34');await save.click();await quoteEditor.getByRole('button',{name:S.publish,exact:true}).click();
  await page.waitForFunction(()=>window.quotes[2]?.[0]?.status==='active');assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.name==='createQuote').args[0]),{subject_type:'purchase_order',purchase_order_id:2,participant_id:undefined,line_items:[{label:'Synthetic goods',amount_cents:1234}],deposit_pct:.3,deposit_due_at:'2026-12-28T12:00',final_due_at:'2027-01-05T12:00',cancellation_terms:'Fixture terms'});
  assert.deepEqual(await page.evaluate(()=>window.calls.find(c=>c.name==='publishQuote').args),[102]);
  const placement=page.locator('#placement');await placement.getByLabel(S.campaign,{exact:true}).fill('7');await placement.getByLabel(S.notes,{exact:true}).fill('Fixture placement');await placement.getByLabel(S.deadline,{exact:true}).fill('2027-01-10T12:00');await placement.getByRole('button',{name:S.placement,exact:true}).click();await placement.getByRole('button',{name:S.openDeposit,exact:true}).click();
  await recon.getByLabel(S.notes,{exact:true}).fill('Synthetic settlement note');await recon.getByRole('button',{name:S.resolve,exact:true}).click();await recon.getByText('RECON-41',{exact:true}).waitFor();await page.waitForFunction(()=>window.reconciliation[0].status==='resolved');await exception.getByLabel(S.notes,{exact:true}).fill('Synthetic exception review');await exception.getByRole('button',{name:S.resolve,exact:true}).click();await page.waitForFunction(()=>window.exceptions.length===0);
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>['recordPlacementApproval','adminUpdateCampaignStatus','resolveLogisticsReconciliation','resolveLogisticsException'].includes(c.name))),[
   {name:'recordPlacementApproval',args:['7','Fixture placement']},{name:'adminUpdateCampaignStatus',args:['7',{status:'deposit_phase',deposit_deadline:'2027-01-10T12:00',notes:'Fixture placement'}]},
   {name:'resolveLogisticsReconciliation',args:[41,'resolved','Synthetic settlement note']},{name:'resolveLogisticsException',args:[51,'Synthetic exception review']}]);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});

test('operator workspace responsive, five locales and light/dark contrast',{timeout:90000},async()=>{
 const {browser,page,errors,unexpected}=await fixture();try{
  for(const lang of ['en','es','fr','ht','ar'])for(const theme of ['light','dark'])for(const [route,width] of [['',390],['/finance',320]]){
   await page.setViewportSize({width,height:900});await page.goto(`http://localhost/logistics/operations${route}?lang=${lang}&theme=${theme}`);await page.locator(route?'.lx-operator-queue':'.lx-driver-payout-card').first().waitFor();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,`${route} ${lang} ${theme}`);
   assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.lx-operator-workspace button,.lx-operator-workspace a')].filter(e=>e.getBoundingClientRect().width>0).some(e=>e.getBoundingClientRect().height<43)),false,`${route} ${lang} ${theme} touch targets`);
   assert.equal(/logistics\.[a-z]/.test(await page.locator('main').innerText()),false,`${route} ${lang} ${theme} untranslated`);
   if(lang==='ar'&&theme==='dark')await page.screenshot({path:`/tmp/oxsteed-operator${route.replace('/','-')}-ar-dark.png`});
  }
  await page.setViewportSize({width:1360,height:900});await page.goto('http://localhost/logistics/operations');await page.locator('.lx-driver-payout-card').first().waitFor();await page.screenshot({path:'/tmp/oxsteed-operator-desktop.png'});
  await page.goto('http://localhost/logistics/operations/finance');await page.locator('.lx-operator-queue').first().waitFor();await page.screenshot({path:'/tmp/oxsteed-operator-finance-desktop.png'});
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
 }finally{await browser.close();}
});
