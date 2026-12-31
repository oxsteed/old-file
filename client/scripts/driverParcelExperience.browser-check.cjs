const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');

test('driver own-data read failures and parcel current estimate, role/code controls, bond safety and mobile layout',async()=>{
 const deliveryApi=`
 const delay=ms=>new Promise(r=>setTimeout(r,ms));
 const payout={id:1,payout_cents:1234,status:'paid',delivery_job_id:8,job_reference:'JOB-8',payment_reference:'fixture-ref',created_at:'2026-10-01T12:00:00Z',adjustments:[],disputes:[],timeline:[{status:'paid',at:'2026-10-02T12:00:00Z'}],currency:'USD'};
 const fail=()=>{throw Error('fixture read failed')};
 const noWrite=async()=>{window.writes++;throw Error('fixture mutation prohibited')};
 export const deliveryMoney=(n,l,c='USD')=>n==null?'—':new Intl.NumberFormat(l||'en',{style:'currency',currency:c}).format(Number(n)/100);
 export const deliveryDate=v=>v||'—';
 export const deliveryError=(e,t,k)=>t(k);
 export const listMyDriverPayouts=async()=>{await delay(100);if(window.failPayout) fail();return {payouts:[payout],total:1,totals:{paidCents:1234,pendingCents:0}}};
 export const getMyDriverPayout=async id=>{await delay(id==='2'?900:60);if(id==='2')fail();return {payout:{...payout,id:Number(id)}}};
 export const getInternalDriverPayout=async id=>({payout:{...payout,id,driver:{first_name:'Fixture',last_name:'Driver'}}});
 export const downloadDeliveryReceipt=noWrite;
 export const getOpenDriverShift=async()=>{await delay(80);if(window.failShift)fail();return {shift:{id:1,startedAt:'2026-10-01T12:00:00Z'},summary:{jobsCompleted:2,distanceMiles:5,pieces:2,workedMinutes:60,earningsAccruedCents:900,exceptionsCount:1,activeJobs:window.activeJob?[{id:8,reference:'JOB-8',status:'in_transit'}]:[],openIssues:[{id:1,code:'issue',description:'Fixture issue'}],unsubmittedProofJobs:[]}}};
 export const listDriverShifts=async()=>({shifts:[]});
 export const getDriverShift=noWrite,startDriverShift=noWrite,closeDriverShift=noWrite;
 export const listMyWeeklyReports=async()=>{if(window.failReport)fail();return {reports:[{id:1,week_start:'2026-10-01',week_end:'2026-10-08',jobs_completed:1,earnings_accrued_cents:1234}]}};
 export const getMyWeeklyReport=async id=>({report:{id:Number(id),week_start:'2026-10-01',week_end:'2026-10-08',jobs_completed:1,earnings_accrued_cents:1234,earnings_paid_cents:0,payload:{jobs:[],adjustmentsNetCents:0}}});
 export const downloadMyWeeklyReport=noWrite;
 `;
 const parcelApi=`
 const delay=ms=>new Promise(r=>setTimeout(r,ms));
 const get=async(url)=>{
  if(url==='/parcels/mail/box')return {data:{enabled:false,box:null,stations:[]}};
  if(location.search.includes('desk')){
   if(url==='/parcels/stations'){
    if(window.failStationDirectory)throw Error('unavailable');
    if(window.malformedStationDirectory)return {data:{stations:{}}};
    return {data:{stations:[{id:'b',name:'Marché Central',territory:'Ouest',country_code:'HT'}]}};
   }
   if(url==='/parcels/shipments/mine'){
    const row={id:'desk',tracking_code:'OXL-AB12345678',recipient_name:'Private customer',
     recipient_phone:'555-0000',status:'at_dest_station',roles:['dest_station'],dest_station_id:'b',
     pending_handoff:null,pending_handoff_by_me:false,storage_hold_expired:false,currency:'USD',total_minor:5467};
    return {data:{userId:window.badMineScope?'other-user':'fixture-user',shipments:[row,
     {...row,id:'other',tracking_code:'OXL-AA12345678',roles:['recipient']},
     {...row,id:'transit',tracking_code:'OXL-BA12345678',status:'in_transit'},
     {...row,id:'pending',tracking_code:'OXL-CA12345678',pending_handoff:'last_mile'},
     {...row,id:'closed',tracking_code:'OXL-DA12345678',status:'delivered'},
     {...row,id:'missing',tracking_code:'OXL-EA12345678',dest_station_id:'unknown'},
     {...row,id:'driver',tracking_code:'OXL-FA12345678',roles:['driver']},
     {...row,id:'unknown-pending',tracking_code:'OXL-AB12345679',pending_handoff:undefined},
     {...row,id:'expired',tracking_code:'OXL-AB12345670',storage_hold_expired:true},
     {...row,id:'unknown-expiry',tracking_code:'OXL-AB12345671',storage_hold_expired:undefined},
     {...row,id:'unknown-handoff',tracking_code:'OXL-AB12345672',pending_handoff_by_me:undefined},
    ]}};
   }
  }
  if(url==='/parcels/stations')return {data:{stations:[{id:'a',name:'Origin Station',country_code:'US'},{id:'b',name:'Destination Station',country_code:'HT'}]}};
  if(url==='/parcels/shipments/mine')return {data:{userId:'fixture-user',shipments:[{id:'s',tracking_code:'SENDER-001',status:'created',roles:['sender'],currency:'USD',total_minor:1000},{id:'r',tracking_code:'RECIPIENT-001',status:'at_dest_station',roles:['recipient'],currency:'EUR',total_minor:1000}]}};
  if(url==='/parcels/driver/offers'){if(window.offerMode==='unregistered'){throw {response:{status:403,data:{code:'parcel_driver_required'}}}}if(window.offerMode==='error'){throw {response:{status:503}}}return {data:{offers:[],bondMinor:12345,bondReservedMinor:2345,bondAvailableMinor:10000,bondCurrency:'EUR'}}}
  if(url.startsWith('/parcels/track/'))return {data:{shipment:{tracking_code:url.split('/').pop(),status:'in_transit'},custody:[]}};
  throw Error('Unexpected fixture get');
 };
 const post=async(url,body)=>{if(url==='/parcels/quote'){window.quotes.push(body);await delay(750);return {data:{quote:{currency:body.currency,distanceKnown:window.quoteDistanceKnown!==false,totalMinor:1234,baseMinor:500,distanceMinor:234,weightMinor:200,urgencyMinor:0,handlingOriginMinor:100,handlingDestMinor:100,insuranceMinor:100,storageFreeDays:2,storageFeePerDayMinor:100}}};}window.writes++;throw Error('fixture mutation prohibited')};
 export default {get,post};
 `;
 const mocks={
  '../api/delivery':deliveryApi,'../api/axios':parcelApi,
  '../components/PageMeta':'export default ()=>null;',
  '../components/PageShell':'export default ({children})=>children;',
  '../components/SectionLoadError':'export default ({onRetry})=><div role="alert">Fixture section error <button onClick={onRetry}>Retry</button></div>;',
  '../context/AuthContext':'export const useAuth=()=>({user:{id:"fixture-user",role:"helper"}});',
  '../utils/logisticsWorkspaces':'export const canAccessOperationsWorkspace=()=>false;',
  'react-i18next':`const t=(key,o={},third={})=>{let v=key.split('.').reduce((a,b)=>a?.[b],window.catalog);const opt=typeof o==='string'?third:o;return String(v??(typeof o==='string'?o:opt.defaultValue??key)).replace(/{{(.*?)}}/g,(_,x)=>opt[x.trim()]??'')};export const useTranslation=()=>({t,i18n:{language:'en',dir:()=>document.documentElement.dir||'ltr'}});`,
 };
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserRouter,Routes,Route,Link} from 'react-router-dom';import History from './src/pages/DriverPayoutHistoryPage';import Detail from './src/pages/DriverPayoutDetailPage';import Shift from './src/pages/DriverShiftPage';import Weekly from './src/pages/DriverWeeklyReportPage';import Parcel from './src/pages/OxsteedParcelsPage';createRoot(document.getElementById('root')).render(<BrowserRouter><nav><Link to="/delivery/payouts/1">Fixture A</Link> <Link to="/delivery/payouts/2">Fixture B</Link></nav><Routes><Route path="/delivery/payouts" element={<History/>}/><Route path="/delivery/payouts/:payoutId" element={<Detail/>}/><Route path="/delivery/shifts" element={<Shift/>}/><Route path="/delivery/weekly-report" element={<Weekly/>}/><Route path="/parcels" element={<Parcel/>}/></Routes></BrowserRouter>);`},bundle:true,write:false,format:'esm',jsx:'automatic',plugins:[{name:'fixture',setup(b){b.onResolve({filter:/.*/},a=>{const key=a.path.replace(/^\.\.\/\.\.\//,"../");return mocks[key]?{path:key,namespace:'fixture'}:undefined;});b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));b.onLoad({filter:/\.css$/},()=>({contents:'',loader:'js'}));}}]});
 const css=['src/index.css','src/styles/DeliveryPage.css','src/pages/OxsteedVerifyPage.css','src/styles/LogisticsExperience.css','src/styles/DriverParcelExperience.css'].map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n');
 const catalog=JSON.parse(fs.readFileSync(path.join(root,'src/locales/en.json'),'utf8'));
 const server=http.createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents);return;}const p=new URL(req.url,'http://localhost').searchParams;res.setHeader('Content-Type','text/html');res.end(`<html class="${p.has('dark')?'dark':''}" data-theme="${p.has('dark')?'dark':'light'}" dir="${p.has('rtl')?'rtl':'ltr'}"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>window.catalog=${JSON.stringify(catalog).replace(/</g,'\\u003c')};window.writes=0;window.quotes=[];window.failPayout=${p.has('failure')};window.failReport=${p.has('failure')};window.failShift=${p.has('failure')};window.activeJob=${p.has('active')};window.offerMode=${JSON.stringify(p.get('offer')||'registered')};</script><script type="module" src="/app.js"></script></body></html>`);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser;
 try{
  browser=await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']}:{channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844}});
  page.on('pageerror',err=>console.error('fixture pageerror',err.message));
  const base='http://127.0.0.1:'+server.address().port;
  await page.goto(base+'/delivery/payouts?failure');
  await page.getByRole('alert').waitFor();
  assert.equal(await page.locator('.dpx-metric-grid').count(),0);
  await page.evaluate(()=>window.failPayout=false);
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  await page.locator('.dpx-payout-row').waitFor();
  assert.match(await page.locator('.dpx-metric-grid').innerText(),/\$12\.34\s+USD/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:'/tmp/logistics-driver-payout-mobile.png',fullPage:true});
  await page.getByRole('link',{name:'Fixture A'}).click();
  await page.locator('.dpx-payout-hero').waitFor();
  await page.getByRole('link',{name:'Fixture B'}).click();
  await page.waitForURL('**/delivery/payouts/2');
  await page.locator('.dpx-payout-hero').waitFor({state:'detached',timeout:600});
  await page.getByRole('alert').waitFor();
  assert.equal(await page.locator('.dpx-payout-hero').count(),0);
  await page.goto(base+'/delivery/shifts?failure');
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByRole('button',{name:'Start shift',exact:true}).count(),0);
  await page.evaluate(()=>{window.failShift=false;window.activeJob=true});
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  await page.getByRole('heading',{name:'Current shift'}).waitFor();
  assert.ok(await page.getByRole('button',{name:'Close shift'}).isDisabled());
  await page.evaluate(()=>window.activeJob=false);
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await page.getByRole('checkbox',{name:/confirm these open issues/}).waitFor();
  assert.ok(await page.getByRole('button',{name:'Close shift'}).isDisabled());
  await page.getByRole('checkbox',{name:/confirm these open issues/}).check();
  assert.ok(await page.getByRole('button',{name:'Close shift'}).isEnabled());
  assert.equal(await page.evaluate(()=>window.writes),0);
  await page.screenshot({path:'/tmp/logistics-driver-shift-mobile.png',fullPage:true});
  await page.goto(base+'/delivery/weekly-report?failure');
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByText(/No weekly reports yet/).count(),0);
  await page.evaluate(()=>window.failReport=false);
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  await page.getByRole('button',{name:'View',exact:true}).click();
  await page.locator('.dpx-metric-grid').waitFor();
  assert.match(await page.locator('.dpx-metric-grid').innerText(),/\$12\.34\s+USD/);
  await page.goto(base+'/parcels?offer=unregistered');
  await page.getByText('Register as a driver to see available runs.',{exact:true}).waitFor();
  assert.equal(await page.getByText('Fixture section error').count(),0);
  await page.getByLabel('Recipient name',{exact:true}).fill('Fixture Recipient');
  await page.getByLabel('Recipient OxSteed account ID',{exact:true}).fill('fixture-recipient');
  await page.getByLabel('Drop-off station',{exact:true}).selectOption('a');
  await page.getByLabel('Pickup station',{exact:true}).selectOption('b');
  await page.getByRole('checkbox',{name:/This parcel holds no prohibited/}).check();
  const send=page.getByRole('button',{name:'Send parcel',exact:true});
  assert.ok(await send.isDisabled());
  await page.getByRole('button',{name:'Get price',exact:true}).click();
  await page.getByLabel('Weight in kilograms').fill('2');
  await page.waitForTimeout(950);
  assert.equal(await page.locator('.dpx-quote-summary').count(),0);
  assert.ok(await send.isDisabled());
  await page.evaluate(()=>window.quoteDistanceKnown=false);
  await page.getByRole('button',{name:'Get price',exact:true}).click();
  await page.locator('.dpx-quote-summary').waitFor();
  assert.ok(await send.isDisabled());
  await page.evaluate(()=>window.quoteDistanceKnown=true);
  await page.getByRole('button',{name:'Get price',exact:true}).click();
  await page.locator('.dpx-quote-summary').waitFor();
  assert.ok(await send.isEnabled());
  assert.match(await page.locator('.dpx-quote-summary').innerText(),/Estimated total: \$12\.34/);
  await page.getByRole('checkbox',{name:/This parcel holds no prohibited/}).uncheck();
  assert.ok(await send.isDisabled());
  assert.equal(await page.getByRole('button',{name:'Get my pickup code'}).count(),1);
  assert.equal(await page.evaluate(()=>window.writes),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:'/tmp/logistics-parcels-mobile.png',fullPage:true});
  await page.goto(base+'/parcels?offer=registered&dark&rtl');
  await page.getByRole('button',{name:'Update driver bond'}).waitFor();
  assert.equal(await page.getByLabel('Bond amount',{exact:true}).inputValue(),'123.45');
  assert.equal(await page.getByLabel('Bond currency',{exact:true}).inputValue(),'EUR');
  await page.getByLabel('Bond amount',{exact:true}).fill('125.50');
  await page.evaluate(()=>window.offerMode='error');
  await page.locator('#parcel-driver').getByRole('button',{name:'Refresh',exact:true}).click();
  await page.getByText('Fixture section error').waitFor();
  assert.ok(await page.getByRole('button',{name:'Update driver bond'}).isDisabled());
  await page.evaluate(()=>window.offerMode='registered');
  await page.locator('#parcel-driver').getByRole('button',{name:'Retry',exact:true}).click();
  await page.getByRole('button',{name:'Update driver bond'}).waitFor();
  assert.equal(await page.getByLabel('Bond amount',{exact:true}).inputValue(),'125.50');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(await page.locator('.dpx-page').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(10, 15, 26)');
  await page.goto(base+'/parcels?offer=error');
  await page.getByText('Fixture section error').waitFor();
  assert.ok(await page.getByRole('button',{name:'Register as driver',exact:true}).isDisabled());
  assert.equal(await page.evaluate(()=>window.writes),0);
  await page.setViewportSize({width:320,height:780});
  await page.goto(base+'/parcels?desk&rtl&dark');
  const mine=page.locator('#parcel-mine');
  const lookup=mine.getByRole('searchbox');
  const print=mine.getByRole('button',{name:'Print tracking slip'});
  await lookup.waitFor();
  await print.first().waitFor();
  assert.equal(await print.count(),2);
  await lookup.fill('OXL-AA12345678'); // Recipient, no destination custody.
  await mine.getByText(/No matching parcel/).waitFor();
  assert.equal(await mine.locator('.dpx-parcel-record').count(),0);
  for(const code of ['OXL-AB','OXL-BA12345678','OXL-CA12345678','OXL-DA12345678','OXL-EA12345678','OXL-FA12345678','OXL-AB12345679','OXL-AB12345670','OXL-AB12345671','OXL-AB12345672']){
    await lookup.fill(code);
    assert.equal(await print.count(),0);
  }
  await lookup.fill(' oxl-ab12345678 ');
  await print.waitFor();
  assert.equal(await mine.locator('.dpx-parcel-record').count(),1);
  assert.match(await mine.innerText(),/Marché Central · Ouest · HT/);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  // Capture only the document submitted to print. No real printer or parcel.
  await page.evaluate(()=>{
    const append=document.body.append.bind(document.body);
    document.body.append=(...nodes)=>{
      append(...nodes);
      const frame=nodes[0];
      if(frame.tagName!=='IFRAME')return;
      frame.contentWindow.print=()=>{
        const doc=frame.contentDocument;
        window.slip={text:doc.body.innerText,dir:doc.documentElement.dir,codeDir:doc.querySelector('strong').dir,
          controls:doc.querySelectorAll('input,button,script,img').length};
        frame.contentWindow.dispatchEvent(new Event('afterprint'));
      };
    };
  });
  await mine.locator('.dpx-parcel-record-actions input').fill('private-draft');
  await print.click();
  const slip=await page.evaluate(()=>window.slip);
  assert.match(slip.text,/Marché Central · Ouest · HT/);
  assert.match(slip.text,/OXL-AB12345678/);
  assert.match(slip.text,/separate pickup code/);
  assert.doesNotMatch(slip.text,/Private customer|555-0000|54\.67|private-draft|OXL-AA/);
  assert.deepEqual([slip.dir,slip.codeDir,slip.controls],['rtl','ltr',0]);
  assert.equal(await page.locator('.dpx-reference-frame').count(),0);
  await page.evaluate(()=>window.failStationDirectory=true);
  await mine.getByRole('button',{name:'Refresh'}).click();
  await page.getByText('Fixture section error').waitFor();
  assert.equal(await print.count(),0);
  assert.equal(await mine.locator('.dpx-parcel-record').count(),0);
  await page.evaluate(()=>{window.failStationDirectory=false;window.malformedStationDirectory=true;});
  await mine.getByRole('button',{name:'Refresh'}).click();
  await page.getByText('Fixture section error').waitFor();
  assert.equal(await print.count(),0);
  await page.evaluate(()=>{window.malformedStationDirectory=false;window.badMineScope=true;});
  await mine.getByRole('button',{name:'Refresh'}).click();
  await mine.getByText('Fixture section error').waitFor();
  assert.equal(await print.count(),0);
  assert.equal(await mine.locator('.dpx-parcel-record').count(),0);
  await page.evaluate(()=>window.badMineScope=false);
  await mine.getByRole('button',{name:'Refresh'}).click();
  await print.waitFor();
  await mine.getByRole('button',{name:'Clear search'}).click();
  assert.equal(await print.count(),2);
  assert.equal(await page.evaluate(()=>window.writes),0);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
