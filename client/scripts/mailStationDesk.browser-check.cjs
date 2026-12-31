const test=require('node:test');const assert=require('node:assert/strict');const path=require('node:path');
const {build}=require('esbuild');const {chromium}=require('playwright-core');
test('actual Mail Station desk separates operator/admin, physical assignments, and canonical commands',{timeout:90000},async()=>{
 const root=path.resolve(__dirname,'..');
 const mock={
  '../../context/AuthContext':"export const useAuth=()=>({user:{id:'synthetic',role:new URLSearchParams(location.search).get('role')||'customer'}});",
  'react-i18next':"export const useTranslation=()=>({t:(key,opts)=>key+(opts?.count!=null?':'+opts.count:'')});",
  '../../api/axios':"export default {get:(p,opts)=>window.fixtureGet(p,opts),post:(p,b)=>window.fixturePost(p,b)};",
  '../../components/SectionLoadError':"export default ({onRetry})=><button onClick={onRetry}>retry</button>;"
 };
 const result=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import Desk from './src/pages/oxsteed-mail/MailStationDesk';createRoot(document.getElementById('root')).render(<Desk mode={new URLSearchParams(location.search).get('mode')||'operator'}/>);`},bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'mock',setup(b){b.onResolve({filter:/.*/},a=>mock[a.path]?{path:a.path,namespace:'fixture'}:undefined);b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mock[a.path],loader:'jsx',resolveDir:root}));}}]});
 const browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu']}:{channel:'chrome',headless:true});
 const station={id:'station-a',name:'Synthetic Station',tier:'station',verified:true};
 const desk={station,canPropose:true,proposal:{revision:1,status:'approved',slot_codes:['R1/S1/01']},capacity:1,occupied:0,slots:[{id:'slot-a',code:'R1/S1/01',active:true}],queue:[{id:'shipment-a',tracking_code:'TEST-CUSTODY',canPlace:true,queue:'sorting'},{id:'shipment-b',tracking_code:'TEST-INTAKE',queue:'intake',contents_category:'general'},{id:'shipment-c',tracking_code:'TEST-DISPATCH',queue:'dispatch'}],releases:[]};
 const calls=[];
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.exposeFunction('fixtureGet',async(p,opts)=>{calls.push(['GET',p,opts]);if(p.endsWith('/admin/proposals'))return {data:{proposals:[{id:'proposal-a',station_id:station.id,name:station.name,tier:station.tier,slot_codes:['R1/S1/01'],verified:true}],nextCursor:null}};return {data:p.endsWith('/station-a')?desk:{stations:[station]}};});
  await page.exposeFunction('fixturePost',async(p,b)=>{calls.push(['POST',p,b]);return {data:{ok:true}};});
  await page.route('http://127.0.0.1/**',r=>new URL(r.request().url()).pathname==='/fixture.js'?r.fulfill({contentType:'text/javascript',body:result.outputFiles[0].text}):r.fulfill({contentType:'text/html',body:'<meta name="viewport" content="width=device-width"><div id="root"></div><script type="module" src="/fixture.js"></script>'}));
  await page.goto('http://127.0.0.1/');
  await page.getByLabel('mailStation.chooseStation').selectOption('station-a');
  await page.getByText('TEST-CUSTODY',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'mailStation.propose'}).isDisabled(),true);
  await page.getByLabel('mailStation.attestReadiness').check();
  await page.getByRole('button',{name:'mailStation.propose'}).click();
  await page.waitForFunction(()=>document.body.textContent.includes('mailStation.saved'));
  assert.deepEqual(calls.find(c=>c[0]==='POST'&&c[1].endsWith('/proposals'))[2],{revision:1,slotCodes:['R1/S1/01'],readinessAttested:true});
  await page.getByLabel('mailStation.slot',{exact:true}).selectOption('slot-a');
  await page.getByRole('button',{name:'mailStation.assign'}).click();
  await page.waitForFunction(()=>document.querySelector('button:not([disabled])'));
  const place=calls.find(c=>c[0]==='POST'&&c[1].endsWith('/place'));assert.equal(place[2].shipmentId,'shipment-a');
  await page.getByLabel('mailStation.weightGrams').fill('125');
  await page.getByLabel('mailStation.inspectParcel').check();
  await page.getByRole('button',{name:'mailStation.intakeAction'}).click();
  assert.deepEqual(calls.find(c=>c[0]==='POST'&&c[1].endsWith('/intake'))[2],{actualWeightGrams:125,contentsCategory:'general'});
  await page.getByRole('button',{name:'mailStation.confirmDispatch'}).click();
  assert.ok(calls.some(c=>c[0]==='POST'&&c[1]==='/parcels/shipments/shipment-c/confirm-handoff'));
  assert.ok(!calls.some(c=>c[1].includes('/admin/')));
  await page.goto('http://127.0.0.1/?mode=admin&role=customer');
  assert.equal(await page.locator('section').count(),0);
  await page.goto('http://127.0.0.1/?mode=admin&role=super_admin');
  await page.getByRole('button',{name:'mailStation.approve'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'mailStation.approve'}).isDisabled(),true);
  await page.getByLabel('mailStation.verifyReadiness').check();
  await page.getByRole('button',{name:'mailStation.approve'}).click();
  assert.deepEqual(calls.find(c=>c[0]==='POST'&&c[1].endsWith('/decision'))[2],{approve:true,readinessVerified:true});
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
