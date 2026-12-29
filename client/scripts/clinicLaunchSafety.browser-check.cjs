'use strict';
// Actual clinic components mounted with isolated synthetic API fixtures.
// No real account, clinical record, money, provider, or external request.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http');
const {createRequire}=require('node:module'),{execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..');
const deps=process.env.CLINIC_TEST_CLIENT_DEPS||path.join(root,'client/node_modules');
const req=createRequire(path.join(deps,'../package.json'));
const {build}=req('esbuild'),{chromium}=req('playwright-core');
const read=file=>{const p=path.join(root,file);return fs.existsSync(p)?fs.readFileSync(p,'utf8'):
 execFileSync('git',['show','HEAD:'+file],{cwd:root,maxBuffer:16*1024*1024}).toString();};
const locales=Object.fromEntries(['en','fr','ht','es','ar'].map(lang=>{
 const {clinic,common}=JSON.parse(read('client/src/locales/'+lang+'.json'));return [lang,{translation:{clinic,common}}];
}));
const words=locales.en.translation.clinic;
test('default-off clinic gate, no self-provisioning, reception profile/reminder minimization and cash-only billing UI',async()=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'oxsteed-clinic-ui-'));let browser,server;
 try{
  const sourceFiles=['src/pages/clinic/ClinicLaunchGate.jsx','src/pages/clinic/ClinicHomePage.jsx','src/pages/clinic/ClinicWorkspacePage.jsx',
   'src/pages/clinic/clinicSafetyPresentation.js','src/utils/clinicPrivacy.mjs','src/utils/sessionStorage.js','src/utils/clinicPendingOperation.mjs','src/pages/clinic/ClinicWorkspace.css','src/index.css'];
  for(const file of sourceFiles){const dest=path.join(temp,file);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,read('client/'+file));}
  fs.symlinkSync(deps,path.join(temp,'node_modules'),'dir');
  const clinicApiNames=[...new Set(['listMyClinics',
   ...read('client/src/pages/clinic/ClinicWorkspacePage.jsx').match(/import \{([^}]+)\} from '\.\.\/\.\.\/api\/clinic';/)[1]
    .split(',').map(s=>s.trim()).filter(s=>/^[A-Za-z]\w*$/.test(s))])];
  // Explicit core functions are also provided; all other requested reads
  // are synthetic empty projections, all unrecognized mutations fail.
  for(const name of ['listQueue','listStaleVisits','listPatients','listPatientVisits','getPatient','registerPatient','updatePatient',
   'listAppointments','listOverdueAppointments','listDueReminders','listPatientReminders','createReminder','listInvoices','getInvoice',
   'getBillingSettings','getReconciliation','recordPayment','voidPayment'])if(!clinicApiNames.includes(name))clinicApiNames.push(name);
  const clinicMock=`
   const fixture=()=>({id:'fixture-clinic',name:'Fixture clinic',role:window.clinicRole,default_currency:'HTG',timezone:'America/Port-au-Prince'});
   const patient=()=>({id:'fixture-patient',patientCode:'P-001',firstName:'Synthetic',lastName:'Patient',sex:'unknown',phone:'+50934567890',
    bloodType:'A+',allergies:'PRIVATE-ALLERGY',chronicConditions:'PRIVATE-CONDITION',notes:'PRIVATE-NOTES'});
   const manual={id:'legacy-pay',tender:'oxsteed_credit',tenderCurrency:'USD',tenderAmount:1,invoiceAmount:130,
    status:'completed',reference:'SYNTHETIC-REF',settlementVerified:false,settlementMethod:'manual_unverified'};
   const invoice=(legacy)=>({id:legacy?'legacy':'cash',invoiceNumber:legacy?'LEGACY-1':'CASH-2',patientCode:'P-001',currency:'HTG',
    status:legacy?'requires_reconciliation':'issued',recordedStatus:legacy?'paid':'issued',total:130,
    requiresReconciliation:legacy,settlementVerified:!legacy,recordedAmountPaid:legacy?130:0,amountPaid:legacy?null:0,balance:legacy?null:130,
    discountPercent:0,discountReason:null,lines:[],payments:legacy?[manual]:[]});
   async function call(name,args){
    window.calls.push([name,args]);
    if(name==='listMyClinics')return [fixture()];
    if(name==='listPatients')return [patient()];
    if(name==='getPatient')return patient();
    if(name==='listPatientVisits')return [{id:'synthetic-visit',visitDate:'2030-01-01',queueToken:17,status:'waiting',chiefComplaint:'PRIVATE-COMPLAINT',diagnosis:'PRIVATE-DIAGNOSIS',vitals:{pulse:777}}];
    if(name==='registerPatient')return patient();
    if(name==='updatePatient')return {...patient(),firstName:args[2].firstName};
    if(name==='listPatientReminders')return [{id:'r2',kind:'follow_up',dueDate:'2030-01-01',status:'scheduled',message:'PRIVATE-REMINDER'}];
    if(name==='listDueReminders')return [{id:'r1',kind:'follow_up',dueDate:'2030-01-01',status:'scheduled',patientCode:'P-001',phone:'+50934567890',message:'PRIVATE-REMINDER'}];
    if(name==='createReminder')return {id:'synthetic'};
    if(name==='listInvoices')return [invoice(true),invoice(false)];
    if(name==='getInvoice')return invoice(args[1]==='legacy');
    if(name==='getBillingSettings')return {defaultCurrency:'HTG',creditSettlementAvailable:false};
    if(name==='getReconciliation')return {date:'2030-01-01',tenders:[{tender:'oxsteed_credit',tenderCurrency:'USD',invoiceCurrency:'HTG',payments:1,tenderTotal:1,settlementVerified:false,settlementMethod:'manual_unverified'}],
     invoices:[{currency:'HTG',status:'requires_reconciliation',recordedStatus:'paid',count:1,recordedPaid:130,settlementVerified:false}],
     unverifiedOutstanding:[{currency:'HTG',count:1,recordedTotal:130,balance:null,settlementVerified:false}],outstanding:[]};
    if(name==='recordPayment')return {payment:{id:'synthetic-payment',invoiceId:args[1],operationId:args[2].operationId},invoice:invoice(false),replayed:false};
    if(name==='voidPayment')return {synthetic:true};
    if(name.startsWith('list'))return [];
    throw Error('unexpected synthetic call '+name);
   }
   `+clinicApiNames.map(name=>'export const '+name+'=(...args)=>call('+JSON.stringify(name)+',args);').join('\n');
  const mocks={
   '../../api/clinic':clinicMock,
   '../../api/axios':`export default {get:async(path)=>{window.availabilityReads++;if(path!=='/clinic/availability')throw Error('unexpected endpoint');return {data:window.availability}}};`,
   '../../context/AuthContext':`export const useAuth=()=>({user:window.viewer});`,
   '../../components/PageShell':`export default function PageShell({children}){return <main>{children}</main>}`,
  };
  const bundle=await build({stdin:{resolveDir:temp,loader:'jsx',contents:`
   import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route,Link} from 'react-router-dom';
   import {registerClinicRecordingStop,clinicTelemetryPrivate,clinicPrivateTransport} from './src/utils/clinicPrivacy.mjs';
   window.telemetryPrivate=clinicTelemetryPrivate;window.transportCalls=[];
   window.fixtureTransport=clinicPrivateTransport({send:async e=>{window.transportCalls.push(e);return {statusCode:200}},flush:async()=>true});
   if(new URLSearchParams(location.search).has('defer'))registerClinicRecordingStop(()=>new Promise((resolve,reject)=>{window.releaseReplayStop=resolve;window.rejectReplayStop=reject;}));
   import i18n from 'i18next';import {initReactI18next} from 'react-i18next';
   import Gate from './src/pages/clinic/ClinicLaunchGate.jsx';import Home from './src/pages/clinic/ClinicHomePage.jsx';
   import Workspace from './src/pages/clinic/ClinicWorkspacePage.jsx';
   i18n.use(initReactI18next).init({resources:window.locales,lng:document.documentElement.lang,fallbackLng:'en',interpolation:{escapeValue:false}}).then(()=>{
    createRoot(document.getElementById('root')).render(<BrowserRouter><Routes>
     <Route path="/fixture-public" element={<Link to="/clinic?available">Enter clinic fixture</Link>}/><Route path="/clinic" element={<Gate><Home/></Gate>}/><Route path="/clinic/:clinicId" element={<Gate><Workspace/></Gate>}/>
    </Routes></BrowserRouter>);});
  `},bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'fixture',setup(b){
   b.onResolve({filter:/.*/},a=>mocks[a.path]?{path:a.path,namespace:'fixture'}:undefined);
   b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:temp}));
   b.onResolve({filter:/\.css$/},()=>({path:'css',namespace:'empty'}));b.onLoad({filter:/.*/,namespace:'empty'},()=>({contents:'',loader:'js'}));
  }}]});
  const css=sourceFiles.filter(f=>f.endsWith('.css')).map(f=>fs.readFileSync(path.join(temp,f),'utf8')).join('\n');
  server=http.createServer((r,s)=>{
   if(r.url==='/app.js'){s.setHeader('Content-Type','text/javascript');return s.end(bundle.outputFiles[0].contents);}
   const params=new URL(r.url,'http://localhost').searchParams;
   const lang=Object.hasOwn(locales,params.get('lang'))?params.get('lang'):'en';
   s.setHeader('Content-Type','text/html;charset=utf-8');
   s.end(`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>
     window.locales=${JSON.stringify(locales).replace(/</g,'\\u003c')};window.viewer={id:'synthetic'};
     if(${params.has('practice')})window.viewer.practice_world_id='synthetic-world';
     if(${params.has('impersonated')})sessionStorage.setItem('oxs:impersonation_token','synthetic-marker');else sessionStorage.removeItem('oxs:impersonation_token');
     window.clinicRole=${JSON.stringify(params.get('role')||'receptionist')};
     window.availability={available:${params.has('available')},provisioningAvailable:false};window.availabilityReads=0;window.calls=[];
   </script><script type="module" src="/app.js"></script></body></html>`);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(12000);
  const origin='http://127.0.0.1:'+server.address().port;
  await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
  // A real SPA transition must stop replay before even the availability
  // probe. The transport drops delayed replay/error envelopes during and
  // after transition, including after navigating back. Fresh documents
  // outside clinic retain ordinary telemetry.
  await page.goto(origin+'/fixture-public?available&defer');
  await page.getByRole('link',{name:'Enter clinic fixture'}).waitFor();
  assert.equal(await page.evaluate(()=>window.telemetryPrivate()),false);
  await page.evaluate(()=>window.fixtureTransport.send('ordinary fixture'));
  assert.deepEqual(await page.evaluate(()=>window.transportCalls),['ordinary fixture']);
  await page.getByRole('link',{name:'Enter clinic fixture'}).click();
  await page.waitForFunction(()=>typeof window.releaseReplayStop==='function');
  assert.equal(await page.evaluate(()=>window.availabilityReads),0);
  assert.equal(await page.evaluate(()=>window.calls.length),0);
  await page.evaluate(()=>window.fixtureTransport.send('late synthetic replay'));
  assert.deepEqual(await page.evaluate(()=>window.transportCalls),['ordinary fixture']);
  await page.evaluate(()=>window.releaseReplayStop());
  await page.getByText(words.launch.provisioningUnavailable,{exact:true}).waitFor();
  assert.equal(await page.locator('.clinic-home[data-track-private]').count(),1);
  await page.goBack();
  await page.getByRole('link',{name:'Enter clinic fixture'}).waitFor();
  assert.equal(await page.evaluate(()=>window.telemetryPrivate()),true);
  await page.evaluate(()=>window.fixtureTransport.send('late private error'));
  assert.deepEqual(await page.evaluate(()=>window.transportCalls),['ordinary fixture']);
  await page.goto(origin+'/fixture-public?available&defer');
  await page.getByRole('link',{name:'Enter clinic fixture'}).click();
  await page.waitForFunction(()=>typeof window.rejectReplayStop==='function');
  await page.evaluate(()=>window.rejectReplayStop(new Error('Fixture replay stop failure')));
  await page.getByText(words.launch.unavailable,{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.availabilityReads),0);
  assert.equal(await page.evaluate(()=>window.calls.length),0);
  for(const url of ['/clinic','/clinic/fixture-clinic']){
    await page.goto(origin+url);
    await page.getByText(words.launch.unavailable,{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.calls.length),0);
    assert.equal(await page.evaluate(()=>window.telemetryPrivate()),true);
    await page.evaluate(()=>window.fixtureTransport.send('direct private fixture'));
    assert.deepEqual(await page.evaluate(()=>window.transportCalls),[]);
    await page.evaluate(()=>window.availability={available:'true',provisioningAvailable:false});
    await page.getByRole('button',{name:locales.en.translation.common.retry,exact:true}).click();
    await page.getByText(words.launch.unavailable,{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.calls.length),0);
  }
  for(const mode of ['practice','impersonated']){
    await page.goto(origin+'/clinic/fixture-clinic?available&'+mode);
    await page.getByText(words.launch.unavailable,{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.availabilityReads),0);
    assert.equal(await page.evaluate(()=>window.calls.length),0);
  }
  await page.goto(origin+'/clinic?available');
  await page.getByText(words.launch.provisioningUnavailable,{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:words.home.createTitle,exact:true}).count(),0);
  assert.equal(await page.getByRole('form').count(),0);
  await page.getByRole('button',{name:/Fixture clinic/}).click();
  await page.getByRole('heading',{name:'Fixture clinic'}).waitFor();
  assert.equal(await page.locator('.clinic-work[data-track-private]').count(),1);
  await page.getByRole('button',{name:words.tabs.patients,exact:true}).click();
  await page.getByRole('button',{name:words.patients.registerButton,exact:true}).click();
  const reg=page.locator('form').filter({has:page.getByRole('heading',{name:words.patients.registerTitle})});
  for(const key of ['bloodType','allergies','chronicConditions','notes'])
    assert.equal(await reg.getByText(words.patient[key],{exact:true}).count(),0);
  await reg.getByLabel(words.patient.firstName,{exact:true}).fill('Synthetic');
  await reg.getByLabel(words.patient.lastName,{exact:true}).fill('Patient');
  await reg.getByRole('checkbox',{name:words.patients.registerAndCheckin,exact:true}).uncheck();
  await reg.getByRole('button',{name:words.patients.registerButton,exact:true}).click();
  await page.getByRole('button',{name:words.chart.editProfile,exact:true}).waitFor();
  await page.getByRole('button',{name:words.chart.editProfile,exact:true}).click();
  const profile=page.locator('form').filter({has:page.getByRole('heading',{name:words.chart.profileTitle})});
  for(const key of ['bloodType','allergies','chronicConditions','notes'])
    assert.equal(await profile.getByText(words.patient[key],{exact:true}).count(),0);
  await profile.getByLabel(words.patient.firstName,{exact:true}).fill('Changed');
  await profile.getByRole('button',{name:words.chart.saveProfile,exact:true}).click();
  await profile.waitFor({state:'detached'});
  for(const name of ['registerPatient','updatePatient']){
    const arg=await page.evaluate(n=>window.calls.find(x=>x[0]===n)[1].at(-1),name);
    for(const field of ['bloodType','allergies','chronicConditions','notes'])assert.equal(Object.hasOwn(arg,field),false);
    assert.ok(arg.firstName);
  }
  await page.getByRole('button',{name:/2030-01-01/}).first().click();
  assert.equal(await page.getByRole('button',{name:words.chart.printVisitSummary,exact:true}).count(),0);
  assert.equal(await page.getByText(words.chart.diagnosis,{exact:true}).count(),0);
  assert.equal(await page.getByText(words.chart.prescriptions,{exact:true}).count(),0);
  assert.equal(await page.getByText(words.chart.labOrders,{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.calls.some(x=>['listVisitPrescriptions','listVisitLabOrders'].includes(x[0]))),false);
  assert.equal(await page.getByText(words.reminders.message,{exact:true}).count(),0);
  assert.equal(await page.getByText('PRIVATE-REMINDER',{exact:true}).count(),0);
  const follow=page.locator('form').filter({has:page.getByRole('button',{name:words.reminders.schedule,exact:true})});
  await follow.getByLabel(words.reminders.dueDate,{exact:true}).fill('2030-01-01');
  await follow.getByRole('button',{name:words.reminders.schedule,exact:true}).click();
  await page.waitForFunction(()=>window.calls.some(x=>x[0]==='createReminder'));
  const reminderPayload=await page.evaluate(()=>window.calls.find(x=>x[0]==='createReminder')[1].at(-1));
  assert.equal(Object.hasOwn(reminderPayload,'message'),false);
  assert.equal(reminderPayload.kind,'follow_up');
  await page.getByRole('button',{name:words.tabs.appointments,exact:true}).click();
  const link=page.getByRole('link',{name:words.reminders.whatsapp,exact:true});
  await link.waitFor();
  assert.equal(await link.getAttribute('href'),'https://wa.me/50934567890');
  assert.equal(await link.getAttribute('referrerpolicy'),'no-referrer');
  assert.match(await link.getAttribute('rel'),/noreferrer/);
  assert.equal(await page.getByText(/PRIVATE-REMINDER/).count(),0);
  // New owner session fixture, not the reception client's private state.
  await page.goto(origin+'/clinic/fixture-clinic?available&role=owner');
  await page.getByRole('button',{name:words.tabs.billing,exact:true}).click();
  await page.getByText(words.safety.creditUnavailable,{exact:true}).waitFor();
  const legacy=page.locator('li').filter({hasText:'LEGACY-1'});
  await legacy.getByRole('button',{name:words.billing.open,exact:true}).click();
  await page.getByRole('heading',{name:/LEGACY-1/}).waitFor();
  assert.equal(await page.getByRole('button',{name:words.billing.recordPayment,exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:words.billing.voidInvoice,exact:true}).count(),0);
  await page.getByRole('button',{name:words.safety.voidReference,exact:true}).waitFor();
  assert.equal(await page.locator('.clinic-print-sheet[data-track-private]').count(),1);
  assert.match(await page.locator('.clinic-print-sheet').textContent(),new RegExp(words.safety.requiresReconciliation));
  assert.doesNotMatch(await page.locator('.clinic-print-sheet').textContent(),/Paid:\s*130|Balance:\s*0/);
  await page.getByRole('button',{name:words.billing.back,exact:true}).click();
  const cash=page.locator('li').filter({hasText:'CASH-2'});
  await cash.getByRole('button',{name:words.billing.open,exact:true}).click();
  const tender=page.locator('select').filter({has:page.locator('option[value=cash_htg]')});
  await tender.waitFor();
  assert.deepEqual(await tender.locator('option').evaluateAll(rows=>rows.map(o=>o.value)),['cash_htg']);
  assert.equal(await page.getByLabel(words.billing.reference,{exact:true}).count(),0);
  await page.getByLabel(words.billing.amount,{exact:true}).fill('20');
  await page.getByRole('button',{name:words.billing.recordPayment,exact:true}).click();
  await page.waitForFunction(()=>window.calls.some(x=>x[0]==='recordPayment'));
  const pay=await page.evaluate(()=>window.calls.find(x=>x[0]==='recordPayment')[1].at(-1));
  assert.match(pay.operationId,/^[a-f0-9-]{36}$/);
  assert.deepEqual({tender:pay.tender,amount:pay.amount},{tender:'cash_htg',amount:20});
  // Five-locale off screen, no medical component mounting, no mobile overflow.
  for(const lang of ['en','fr','ht','es','ar']){
    await page.setViewportSize({width:320,height:780});
    await page.goto(origin+'/clinic/fixture-clinic?lang='+lang);
    await page.getByText(locales[lang].translation.clinic.launch.unavailable,{exact:true}).waitFor();
    assert.equal(await page.evaluate(()=>window.calls.length),0);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  }
 }finally{await browser?.close();if(server)await new Promise(r=>server.close(r));fs.rmSync(temp,{recursive:true,force:true});}
});
