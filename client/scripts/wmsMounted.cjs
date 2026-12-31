'use strict';
// Invoked only by scripts/test-wms-foundation.sh. Real warehouse pages and
// capability guard. The surrounding shell and login use a synthetic identity.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');

async function mount(app,staff,clientViewer=null,includeChunkMetadata=false) {
  const catalog=Object.fromEntries(['en','ar','fr','ht','es'].map(lang=>{
    const data=JSON.parse(fs.readFileSync(path.join(root,'src/locales/'+lang+'.json'),'utf8'));
    return [lang,Object.fromEntries(Object.entries(data).filter(([k])=>
      k.startsWith('logistics') || ['common','adminWarehouseOps'].includes(k)))];
  }));
  const bundle=await build({
    stdin:{resolveDir:root,loader:'jsx',contents:`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {BrowserRouter,Routes,Route} from 'react-router-dom';
      import i18n from 'i18next';
      import {initReactI18next} from 'react-i18next';
      import WarehousingPage from './src/pages/logistics/WarehousingPage';
      import LogisticsOperatorGuard from './src/components/LogisticsOperatorGuard';
      import WarehouseOpsDashboard from './src/admin/pages/logistics/WarehouseOpsDashboard';
      const resources=Object.fromEntries(Object.entries(window.catalog).map(([lang,translation])=>[lang,{translation}]));
      i18n.use(initReactI18next).init({lng:document.documentElement.lang,resources,interpolation:{escapeValue:false}});
      function App(){
        const [,update]=React.useState(0);
        window.switchUser=who=>{window.viewer=who;update(n=>n+1)};
        return <BrowserRouter><Routes>
          <Route path="/logistics/warehousing" element={<WarehousingPage/>}/>
          <Route path="/logistics/operations/warehouse-ops" element={<LogisticsOperatorGuard><WarehouseOpsDashboard/></LogisticsOperatorGuard>}/>
        </Routes></BrowserRouter>
      }
      createRoot(document.getElementById('root')).render(<App/>);
    `},
    bundle:true,write:false,jsx:'automatic',format:'esm',outdir:'fixture',splitting:true,metafile:true,entryNames:'fixture',chunkNames:'chunk-[name]-[hash]',loader:{'.css':'css'},define:{'import.meta.env':'{}'},
    plugins:[{name:'synthetic',setup(b){
      const mocks={
        AuthContext:'export const useAuth=()=>({user:window.viewer});',
        // Both legacy and nested auth hooks share the same synthetic viewer.
        useAuth:'export const useAuth=()=>({user:window.viewer});export default useAuth;',
        PageShell:'export default ({children})=>children;',
        SessionRecoveryPanel:'export default ()=>null;',
        PageLoadingState:'export default ()=>null;',
        axios:`import axios from 'axios'; export default axios.create({baseURL:'/api'});`,
        vortex:'export const getMyBusinesses=()=>{},getMyMembership=()=>{};',
      };
      b.onResolve({filter:/^\./},args=>{
        const key=path.basename(args.path);
        if(Object.hasOwn(mocks,key))return {path:key,namespace:'mock'};
      });
      b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));
    }}],
  });
  const jsFiles=new Map(bundle.outputFiles.filter(f=>f.path.endsWith('.js')).map(f=>['/'+path.basename(f.path),f.contents]));
  assert.ok(jsFiles.has('/fixture.js'));
  const css=bundle.outputFiles.filter(f=>f.path.endsWith('.css')).map(f=>f.text).join('\n');
  const custodyEntry=Object.entries(bundle.metafile.outputs).find(([f,d])=>f.endsWith('.js')&&d.entryPoint?.endsWith('/WarehouseCustody.jsx'));
  assert.ok(custodyEntry,'warehouse custody must remain a split entry');
  const custodyChunk='/'+path.basename(custodyEntry[0]);
  const base=fs.readFileSync(path.join(root,'src/index.css'),'utf8');
  for(const [url,contents] of jsFiles)app.get(url,(_req,res)=>res.type('js').send(Buffer.from(contents)));
  app.get('/api/logistics/allocations',(req,res)=>res.json({total:0,data:[]}));
  app.get('/api/logistics/warehouses',(req,res)=>res.json({data:[{id:1,name:'Port',country:'HT'}]}));
  app.get('/api/logistics/dashboard/warehouse-counts',(req,res)=>res.json({counts:{totalWarehouses:1,openReceipts:0,totalAllocations:0,totalDeliveries:0}}));
  app.get('/logistics/warehousing',(req,res)=>{
    const lang=Object.hasOwn(catalog,req.query.lang)?req.query.lang:'en';
    const viewer=clientViewer||{id:staff,role:'employee',internal_access_route:'operations',logistics_role:'warehouse_operator'};
    res.type('html').send(`<!doctype html><html lang="${lang}" dir="${lang==='ar'?'rtl':'ltr'}" class="${req.query.dark?'dark':''}">
      <head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${base}\n${css}\nbody{margin:0;padding:12px;font-family:system-ui}</style></head>
      <body><div id="root"></div><script>window.viewer=${JSON.stringify(viewer)};window.catalog=${JSON.stringify({[lang]:catalog[lang]}).replace(/</g,'\\u003c')}</script>
      <script type="module" src="/fixture.js"></script></body></html>`);
  });
  return includeChunkMetadata?{catalog,custodyChunk}:catalog;
}

module.exports=async function run({app,staff,merchant,house,unassigned}){
  const {catalog,custodyChunk}=await mount(app,staff,null,true);
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
  let browser;
  try {
    browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'}),headless:true});
    const origin='http://127.0.0.1:'+server.address().port;
    const page=await browser.newPage({viewport:{width:1366,height:940}});
    page.setDefaultTimeout(18000);
    const errors=[];
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    const moduleRequests=new Set();
    page.on('request',request=>{const url=new URL(request.url());if(url.origin===origin)moduleRequests.add(url.pathname);});
    let capabilityDenied=true;
    let drop=false, attempts=[],breakRead=false,breakRoute=false,releaseRead;
    let listFault=null, setupFault=null, setupHeld=false, signalSetup, releaseSetup, unassignedList=false;
    let destinationReads=0, holdDestination=false, heldDestination, releaseDestination, scaleBalances=false, scaleSeed, snapshotReads=0, delayedSearch, releaseSearch, hideBox200=false, directoryError=false, hideCoffee=false, itemDirectoryError=false, itemScanError=false;
    const pendingRead=new Promise(resolve=>{releaseRead=resolve;});
    await page.route('**/*',async route=>{
      const req=route.request();
      if(!req.url().startsWith(origin+'/'))return route.abort();
      if(capabilityDenied&&req.url().endsWith('/logistics/capabilities'))return route.fulfill({status:200,json:{data:{warehouse:{manage:false}}}});
      if(req.url().endsWith('/warehouse-custody')){
        if(unassignedList)return route.continue({headers:{...req.headers(),'x-fixture':unassigned}});
        if(listFault==='pending')return route.fulfill({status:503,json:{code:'wms_pending'}});
        if(listFault==='malformed'||listFault==='cross-viewer'){
          const response=await route.fetch(),payload=await response.json();
          if(listFault==='malformed')payload.data[0].warehouse_id=null;
          else payload.data[0].user_id=unassigned;
          return route.fulfill({response,json:payload});
        }
      }
      if(req.url().endsWith('/receiving/setup')){
        if(setupFault==='pending')return route.fulfill({status:503,json:{code:'wms_pending'}});
        if(setupFault==='scope'||setupFault==='malformed'){
          const response=await route.fetch(),payload=await response.json();
          if(setupFault==='scope')payload.data.scope.tenant_id=unassigned;
          else payload.data.policies=[{version:-1}];
          return route.fulfill({response,json:payload});
        }
        if(setupHeld&&req.url().endsWith('/warehouse-custody/'+merchant+'/receiving/setup')){
          setupHeld=false;const response=await route.fetch();const payload=await response.json();
          const wait=new Promise(r=>{releaseSetup=r;});signalSetup();await wait;
          // Even a malformed stale response cannot affect the newer selection.
          payload.data.scope.id=unassigned;return route.fulfill({response,json:payload});
        }
      }
      if(req.url().endsWith('/warehouse-custody/'+house+'/configuration'))snapshotReads++;
      if(breakRead&&req.url().endsWith('/warehouse-custody/'+house+'/balances/search')){
        breakRead=false;
        await pendingRead;
        return route.fulfill({status:503,json:{code:'synthetic_error'}});
      }
      if(scaleBalances&&req.url().endsWith('/warehouse-custody/'+merchant+'/balances/search')){
        const response=await route.fetch();
        const payload=await response.json();
        scaleSeed=scaleSeed||payload.data.containers[0];
        const {search,after}=req.postDataJSON();
        const all=Array.from({length:55},(_,i)=>({...scaleSeed,code:'SCALE-'+String(i+1).padStart(3,'0'),
          id:'synthetic-lpn-'+i,lines:scaleSeed.lines.map((line,j)=>({...line,line_id:'synthetic-line-'+i+'-'+j}))}))
          .filter(c=>c.code.includes(search.toUpperCase()));
        const remaining=all.filter(c=>after===null||c.code>after);
        payload.data={...payload.data,containers:remaining.slice(0,50),total:String(all.length),after,
          next_after:remaining.length>50?remaining[49].code:null};
        if(search==='SCALE-005' && delayedSearch){
          const wait=new Promise(resolve=>{releaseSearch=resolve;});delayedSearch();delayedSearch=null;await wait;
        }
        return route.fulfill({response,json:payload});
      }
      if(req.url().endsWith('/items/directory')&&hideCoffee){
        if(itemDirectoryError){itemDirectoryError=false;return route.fulfill({status:503,json:{code:'synthetic_error'}});}
        const response=await route.fetch(),payload=await response.json();
        payload.data.items=payload.data.items.filter(i=>i.barcode!=='001122');
        return route.fulfill({response,json:payload});
      }
      if(req.url().endsWith('/items/scan')&&itemScanError){
        itemScanError=false;return route.fulfill({status:503,json:{code:'synthetic_error'}});
      }
      if(req.url().endsWith('/containers/directory')&&hideBox200){
        if(directoryError){directoryError=false;return route.fulfill({status:503,json:{code:'synthetic_error'}});}
        const response=await route.fetch(), payload=await response.json();
        payload.data.containers=payload.data.containers.filter(c=>c.code!=='BOX-200');
        return route.fulfill({response,json:payload});
      }
      if(req.url().endsWith('/containers/scan')){
        destinationReads++;
        if(breakRoute){breakRoute=false;return route.fulfill({status:503,json:{code:'synthetic_error'}});}
        if(holdDestination){
          holdDestination=false;
          const res=await route.fetch();
          const pending=new Promise(resolve=>{releaseDestination=resolve;});
          heldDestination();
          await pending;
          return route.fulfill({response:res});
        }
      }
      if(req.url().endsWith('/commands')){
        attempts.push(req.postDataJSON());
        if(drop){drop=false;const result=await route.fetch();assert.equal(result.status(),201);return route.abort('failed');}
      }
      return route.continue();
    });
    const desk=page.locator('.wms');
    const field=n=>desk.locator('[name="'+n+'"]');
    let t;
    const tabs=['balances','notices','receive','putaway','floor','counts','locations','items','rules','activity'];
    const click=key=>page.viewportSize().width<=640&&tabs.includes(key)
      ?field('floorPanel').selectOption(key)
      :desk.getByRole('button',{name:t[key],exact:true}).click();
    const ready=()=>desk.locator('.wms-panel').waitFor();
    const open=async(lang,width,scope,dark=false)=>{
      t=catalog[lang].logistics.custody;
      await page.setViewportSize({width,height:880});
      await page.goto(origin+'/logistics/warehousing?lang='+lang+(dark?'&dark=1':''));
      await page.getByRole('link',{name:t.title,exact:true}).click();
      await page.waitForURL('**/logistics/operations/warehouse-ops');
      await click('open');
      await field('assignment').selectOption(scope);
      await ready();
    };
    const saved=async()=>{
      await desk.getByText(t.saved,{exact:true}).waitFor();
      await ready();
    };
    const layout=async tag=>{
      const report=await desk.evaluate(el=>({
        width:document.documentElement.scrollWidth,
        viewport:innerWidth,
        over:[...el.querySelectorAll('input,select,button,fieldset,section,details,dl')].filter(n=>n.getBoundingClientRect().right>innerWidth+1||n.getBoundingClientRect().left< -1).map(n=>n.outerHTML.slice(0,80)),
        unnamed:[...el.querySelectorAll('input,select,button')].filter(n=>n.tagName==='BUTTON'?
          !n.textContent.trim()&&!n.getAttribute('aria-label'):!n.labels?.length).map(n=>n.name),
        text:el.innerText,
      }));
      assert.ok(report.width<=report.viewport+1,JSON.stringify(report.over)+' '+tag+' '+report.width);
      assert.deepEqual(report.over,[]);
      assert.deepEqual(report.unnamed,[]);
      assert.doesNotMatch(report.text,/logistics\.custody\.|undefined|NaN/);
      if(process.env.WMS_SCREENSHOTS)await desk.screenshot({path:path.join(process.env.WMS_SCREENSHOTS,tag+'.png')});
    };

    // New readiness view uses actual scoped list/setup routes; inject fault
    // responses only to exercise user-facing boundaries. No operations before
    // a successful exact authenticated setup read.
    t=catalog.en.logistics.custody;
    // First enter with a real operator identity but an explicitly denied
    // capability. This must render the overview, not request/mount custody.
    await page.goto(origin+'/logistics/warehousing?lang=en');
    await page.getByRole('link',{name:t.title,exact:true}).click();
    await page.getByText(catalog.en.logisticsAdminFulfillment.readOnly,{exact:true}).waitFor();
    assert.equal(await desk.count(),0);
    assert.equal(moduleRequests.has(custodyChunk),false);
    capabilityDenied=false;
    await page.goto(origin+'/logistics/warehousing?lang=en');
    await page.getByRole('link',{name:t.title,exact:true}).click();
    listFault='pending';await click('open');
    assert.equal(moduleRequests.has(custodyChunk),true);
    await desk.getByText(t.runtimePending,{exact:true}).waitFor();
    assert.equal(await field('assignment').count(),0);
    assert.equal(await desk.getByText(t.unassigned,{exact:true}).count(),0);
    assert.equal(await desk.locator('.wms-panel').count(),0);
    listFault='cross-viewer';await click('refresh');
    await desk.getByRole('alert').waitFor();
    assert.equal(await field('assignment').count(),0);
    listFault='malformed';await desk.getByRole('alert').getByRole('button').click();
    await desk.getByRole('alert').waitFor();
    assert.equal(await field('assignment').count(),0);
    listFault=null;await desk.getByRole('alert').getByRole('button').click();
    setupFault='scope';await field('assignment').selectOption(house);
    await desk.getByRole('alert').waitFor();
    assert.equal(await desk.locator('.wms-readiness').count(),0);
    assert.equal(await desk.locator('.wms-panel').count(),0);
    setupFault='malformed';await desk.getByRole('alert').getByRole('button').click();
    await desk.getByRole('alert').waitFor();
    assert.equal(await desk.locator('.wms-panel').count(),0);
    setupFault='pending';await desk.getByRole('alert').getByRole('button').click();
    await desk.getByText(t.runtimePending,{exact:true}).waitFor();
    assert.equal(await desk.locator('.wms-panel').count(),0);
    setupFault=null;await click('refresh');await ready();
    const setupRegion=desk.getByRole('region',{name:t.setupStatus});
    await setupRegion.waitFor();
    assert.ok((await setupRegion.innerText()).includes(t.setupReadOnly));
    assert.equal(await setupRegion.locator('dd').count(),3);
    const houseSetup=await setupRegion.innerText();
    setupHeld=true;const holdSetup=new Promise(r=>{signalSetup=r;});
    await field('assignment').selectOption(merchant);await holdSetup;
    assert.equal(await desk.locator('.wms-panel').count(),0);
    await field('assignment').selectOption(house);await ready();
    const delayedSetup=page.waitForResponse(r=>r.url().endsWith('/warehouse-custody/'+merchant+'/receiving/setup'));
    releaseSetup();await delayedSetup;
    assert.equal(await setupRegion.innerText(),houseSetup);
    assert.equal(await desk.getByRole('alert').count(),0);
    await desk.getByText(t.empty,{exact:true}).waitFor();
    assert.equal(snapshotReads,0);
    breakRead=true;
    await click('refresh');
    await desk.locator('.lx-loading[role=status]').waitFor();
    assert.equal(await desk.getByText(t.empty,{exact:true}).count(),0);
    releaseRead();
    const failed=desk.getByRole('alert');
    await failed.waitFor();
    assert.equal(await desk.getByText(t.empty,{exact:true}).count(),0);
    await failed.getByRole('button').press('Enter');await ready();
    await desk.getByText(t.empty,{exact:true}).waitFor();
    await click('locations');
    await field('zone').fill('WEST');
    await click('createZone');await saved();
    await field('zoneId').selectOption({label:'WEST'});
    for(const [name,v] of Object.entries({aisle:'A',rack:'R',level:'2',bin:'OK1'}))await field(name).fill(v);
    await field('bucket').selectOption('stock');
    await click('createBin');await saved();
    await click('items');
    for(const [name,v] of Object.entries({sku:'COFFEE',barcode:'001122',lengthMm:'100',widthMm:'120',heightMm:'50',weightG:'250',pack:'CASE',numerator:'12'}))await field(name).fill(v);
    await field('trackLot').check();
    await click('createSku');await saved();
    const beforeReceive=snapshotReads;
    await click('receive');
    await field('reference').fill('WEB-1');
    assert.equal(snapshotReads,beforeReceive);
    await field('lpn').fill('BOX-100');
    await field('container').selectOption('carton');
    await field('toBin').selectOption({index:1});
    await field('skuId-0').selectOption({label:'COFFEE · 001122'});
    await field('uom-0').selectOption('CASE');await field('quantity-0').fill('1.5');
    await field('lot-0').fill('COF-A');
    await click('add');
    await field('skuId-1').selectOption({label:'COFFEE · 001122'});
    await field('lot-1').fill('COF-B');
    await layout('desktop-receive');
    drop=true;await click('post');await click('retry');
    await desk.getByText(t.replayed,{exact:true}).waitFor();
    assert.deepEqual(attempts.at(-1),attempts.at(-2));
    assert.equal(destinationReads,0);
    breakRoute=true;
    await field('lpnId').selectOption({label:'BOX-100'});
    const routeFailure=desk.getByRole('alert');
    await routeFailure.waitFor();
    assert.equal(await desk.getByRole('button',{name:t.move,exact:true}).isDisabled(),true);
    assert.equal(await field('reason').count(),0);
    assert.equal(destinationReads,1);
    await routeFailure.getByRole('button').click();
    await field('reason').selectOption('passed');await field('toBin').selectOption({index:1});
    await layout('desktop-putaway');await click('move');await saved();
    await desk.getByText('BOX-100',{exact:false}).first().waitFor();
    assert.match(await desk.innerText(),/18 EA/);
    await desk.locator('summary').first().click();
    await desk.locator('svg rect').first().waitFor({state:'attached'});
    await layout('desktop-balances');
    await click('notices');
    await desk.getByText(t.noAsn,{exact:true}).waitFor();
    await field('noticeCode').fill('WEB-ASN');
    await field('sku0').selectOption({label:'COFFEE · EA'});
    await field('expected0').fill('4');await field('lot0').fill('WEB-LOT');
    await layout('desktop-notice');await click('newAsn');await saved();
    hideCoffee=true;itemDirectoryError=true;
    await click('receive');
    await field('asnId').selectOption({label:'WEB-ASN'});
    await desk.getByRole('alert').waitFor();
    assert.equal(await field('scan-0').isEnabled(),true);
    await desk.getByRole('alert').getByRole('button').click();
    await field('skuId-0').locator('option').filter({hasText:'RICE · 001234'}).waitFor({state:'attached'});
    assert.doesNotMatch(await field('skuId-0').innerText(),/001122/);
    await field('reference').fill('WEB-2');await field('lpn').fill('BOX-200');
    await field('container').selectOption('carton');await field('toBin').selectOption({index:1});
    const before=attempts.length;
    itemScanError=true;await field('scan-0').fill('001122');await field('scan-0').press('Enter');
    await desk.getByRole('alert').waitFor();
    assert.equal(await field('quantity-0').count(),0);
    await desk.getByRole('alert').getByRole('button').click();
    await field('quantity-0').waitFor();
    assert.equal(attempts.length,before);
    hideCoffee=false;
    await field('quantity-0').fill('4');await field('lot-0').fill('WEB-LOT');
    await click('post');await saved();
    await field('scanLpn').fill('BOX-200');await field('scanLpn').press('Enter');
    await field('reason').selectOption('passed');
    await desk.getByText(t.asnPending,{exact:true}).waitFor();
    await click('notices');await click('reconcile');await saved();
    const beforeFloor=snapshotReads;
    hideBox200=true;directoryError=true;
    await click('floor');
    await desk.getByRole('alert').waitFor();
    assert.equal(await field('floorScan').isEnabled(),true);
    await desk.getByRole('alert').getByRole('button').click();
    await field('floorLpn').waitFor();
    assert.doesNotMatch(await field('floorLpn').innerText(),/BOX-200/);
    holdDestination=true;
    const held=new Promise(resolve=>{heldDestination=resolve;});
    await field('floorLpn').selectOption({label:'BOX-100'});
    await held;
    assert.equal(snapshotReads,beforeFloor);
    const commandsBeforeScan=attempts.length;
    await field('floorScan').fill('BOX-200');await field('floorScan').press('Enter');
    await field('operation').selectOption('inspect');
    assert.equal(attempts.length,commandsBeforeScan);
    const late=page.waitForResponse(r=>r.url().endsWith('/containers/scan')&&r.request().postDataJSON().code==='BOX-100');
    releaseDestination();
    await late;
    assert.equal(await field('operation').inputValue(),'inspect');
    assert.match(await desk.locator('.wms-panel .wms-record').first().innerText(),/BOX-200/);
    hideBox200=false;await click('confirmFloor');await saved();
    await click('putaway');await field('scanLpn').fill('BOX-200');await field('scanLpn').press('Enter');await field('scanLpn').press('Enter');
    await field('reason').selectOption('passed');await field('toBin').selectOption({index:1});
    await click('move');await saved();
    await click('counts');
    await field('countLine').selectOption({label:'BOX-200 · COFFEE · WEB-LOT'});
    await layout('desktop-count');
    await click('startCount');await saved();
    await field('observed').fill('4');await click('recordCount');await saved();
    await desk.locator('summary').first().click();
    await desk.getByText(t.matched,{exact:true}).waitFor();
    await click('rules');await layout('desktop-rules');
    await field('assignment').selectOption(merchant);await ready();
    assert.doesNotMatch(await desk.innerText(),/COF-A|BOX-100/);
    await click('activity');await desk.locator('summary').first().click();
    await layout('desktop-history');
    for(const [lang,width,dark] of [['fr',390,false],['ht',360,true],['es',390,false],['ar',320,true]]) {
      await open(lang,width,merchant,dark);
      await desk.getByRole('region',{name:t.setupStatus}).waitFor();
      assert.equal(await desk.getByRole('region',{name:t.setupStatus}).locator('dd').count(),3);
      await layout(lang+'-inventory');
      await click('receive');await field('skuId-0').selectOption({label:'Grain · Tracked · 000777'});
      await layout(lang+'-receive');
      if(lang==='ar'){
        await field('reference').fill('MOBILE-1');
        await field('lpn').fill('TOTE-RTL');
        await field('container').selectOption('tote');
        await field('toBin').selectOption({index:1});
        await field('lot-0').fill('LOT-M');
        await field('serial-0').fill('SN-M');
        await field('expiry-0').fill('2099-03-31');
        await click('post');await saved();
        await field('lpnId').selectOption({label:'TOTE-RTL'});
        await field('reason').selectOption('damaged');await field('toBin').selectOption({index:1});
        await layout('ar-inspect');
        await click('move');await saved();
        await field('query').fill('SN-M');
        await desk.getByText('TOTE-RTL',{exact:true}).waitFor();
        const held=desk.locator('.wms-record');
        assert.match(await held.innerText(),/TOTE-RTL/);
        assert.equal(await held.locator('.wms-badge').innerText(),t.quarantine);
        assert.deepEqual(await held.locator('dd').allTextContents(),['1 EA','0 EA','0 EA','1 EA']);
        await layout('ar-held');
      }
      await click('floor');
      await field('floorScan').fill('PALLET1');await field('floorScan').press('Enter');
      await field('operation').selectOption('transfer');
      await field('toBin').selectOption({index:1});await layout(lang+'-transfer');
      if(lang==='ar'){
        drop=true;await click('confirmFloor');await click('retry');
        await desk.getByText(t.replayed,{exact:true}).waitFor();await ready();
        assert.deepEqual(attempts.at(-1),attempts.at(-2));
      }
      await click('notices');await layout(lang+'-notices');
      await click('counts');await field('countLine').selectOption({index:1});await layout(lang+'-counts');
      await click('rules');await layout(lang+'-rules');
      await click('items');await layout(lang+'-items');
      await click('locations');await layout(lang+'-locations');
      await click('activity');await desk.locator('summary').first().click();await layout(lang+'-history');
    }
    // The screen can render a bounded page from a larger authorized synthetic
    // snapshot; labels are created only on demand and search includes every
    // returned container (including those not on the visible page).
    scaleBalances=true;
    await open('ar',320,merchant,true);
    assert.equal(await desk.locator('.wms-panel .wms-record').count(),50);
    assert.equal(await desk.locator('.wms-barcode').count(),0);
    assert.doesNotMatch(await desk.innerText(),/SCALE-055/);
    const pageWords=catalog.ar.logisticsAdminFulfillment;
    await desk.getByRole('button',{name:pageWords.nextPage,exact:true}).click();
    await desk.getByText('SCALE-055',{exact:true}).waitFor();
    assert.equal(await desk.locator('.wms-panel .wms-record').count(),5);
    assert.match(await desk.innerText(),/SCALE-055/);
    assert.equal(await desk.locator('.wms-barcode').count(),0);
    await desk.locator('.wms-panel summary').first().click();
    await desk.locator('.wms-barcode rect').first().waitFor({state:'attached'});
    assert.equal(await desk.locator('.wms-barcode').count(),1);
    await layout('ar-paged-balances');
    await field('query').fill('SCALE-002');
    await desk.getByText('SCALE-002',{exact:true}).waitFor();
    assert.equal(await desk.locator('.wms-panel .wms-record').count(),1);
    assert.match(await desk.innerText(),/SCALE-002/);
    assert.equal(await desk.locator('.wms-barcode').count(),0);
    const searchHeld=new Promise(resolve=>{delayedSearch=resolve;});
    await field('query').fill('SCALE-005');await searchHeld;
    assert.equal(await desk.locator('.wms-panel .wms-record').count(),0);
    await field('query').fill('SCALE-055');
    await desk.getByText('SCALE-055',{exact:true}).waitFor();
    const delayed=page.waitForResponse(r=>r.url().endsWith('/balances/search')&&r.request().postDataJSON().search==='SCALE-005');
    releaseSearch();await delayed;
    assert.match(await desk.innerText(),/SCALE-055/);
    assert.doesNotMatch(await desk.innerText(),/SCALE-005/);
    scaleBalances=false;
    await page.evaluate(id=>window.switchUser({id,role:'employee',internal_access_route:'operations',logistics_role:'warehouse_operator'}),unassigned);
    await desk.getByText(t.open,{exact:true}).waitFor();
    assert.doesNotMatch(await desk.innerText(),/PALLET1|COF-A|Merchant A/);
    unassignedList=true;await click('open');
    await desk.getByText(t.unassigned,{exact:true}).waitFor();
    assert.equal(await field('assignment').count(),0);
    assert.equal(await desk.locator('.wms-panel').count(),0);
    assert.equal(await desk.getByText(t.runtimePending,{exact:true}).count(),0);
    assert.deepEqual(errors,[]);
  } finally {
    if(browser)await browser.close();
    await new Promise(resolve=>server.close(resolve));
  }
};
module.exports.mount=mount;
