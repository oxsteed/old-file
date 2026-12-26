const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const catalog=Object.fromEntries(['en','ar'].map(l=>[l,JSON.parse(fs.readFileSync(path.join(root,`src/locales/${l}.json`)))]));
test('logistics admin fulfillment actual API wrappers, role scope, honest reads and safe actions',{timeout:120000},async()=>{
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
  import React from'react';import{createRoot}from'react-dom/client';import{MemoryRouter,Routes,Route,useNavigate}from'react-router-dom';import i18n from'i18next';import{initReactI18next}from'react-i18next';
  import Shipments from './src/admin/pages/logistics/ShipmentsAdmin';import Ops from './src/admin/pages/logistics/ShipmentOpsAdmin';import Review from './src/admin/pages/logistics/ComplianceReviewAdmin';import Customs from './src/admin/pages/logistics/CustomsAdmin';import WarehouseOps from './src/admin/pages/logistics/WarehouseOpsDashboard';import Warehouses from './src/admin/pages/logistics/WarehousesAdmin';import Allocations from './src/admin/pages/logistics/AllocationsAdmin';
  const resources=Object.fromEntries(Object.entries(window.catalog).map(([lang,translation])=>[lang,{translation}]));
  i18n.use(initReactI18next).init({lng:'en',resources,interpolation:{escapeValue:false}});window.i18n=i18n;
  function App(){const [,update]=React.useState(0);window.changeUser=user=>{window.user=user;update(v=>v+1);};window.nav=useNavigate();return <Routes><Route path="/shipments" element={<Shipments/>}/><Route path="/shipment-ops" element={<Ops/>}/><Route path="/review" element={<Review/>}/><Route path="/customs" element={<Customs/>}/><Route path="/warehouse-ops" element={<WarehouseOps/>}/><Route path="/warehouses" element={<Warehouses/>}/><Route path="/allocations" element={<Allocations/>}/></Routes>}
  const root=createRoot(document.getElementById('root'));window.render=(path,key)=>root.render(<MemoryRouter key={key} initialEntries={[path]}><App/></MemoryRouter>);
 `},bundle:true,write:false,jsx:'automatic',format:'esm',outdir:'fixture',loader:{'.css':'css'},define:{'import.meta.env':'{}'},plugins:[{name:'fixtures',setup(b){
  const axiosMock=`export default {get:(url,config)=>window.httpFixture('get',url,config),post:(url,data,config)=>window.httpFixture('post',url,data,config)};`;
  const authMock='export const useAuth=()=>({user:window.user});';
  b.onResolve({filter:/.*/},a=>{
    if(a.path==='../../../context/AuthContext'||a.path==='../../context/AuthContext')return {path:'auth',namespace:'mock'};
    if(a.path==='../../../api/axios'||(a.path==='./axios'&&a.importer.includes('/src/api/')))return {path:'axios',namespace:'mock'};
  });
  b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='auth'?authMock:axiosMock,loader:'jsx',resolveDir:root}));
 }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text,base=fs.readFileSync(path.join(root,'src/index.css'),'utf8');
 const server=http.createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(js);}
 res.setHeader('content-type','text/html;charset=utf-8');res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${base}\n${css}\nhtml{font-family:Arial,sans-serif}body{margin:0}*{box-sizing:border-box}</style><div id="root"></div><script>window.catalog=${JSON.stringify(catalog)};window.calls=[];window.writes=[];window.fx={};</script><script type="module" src="/fixture.js"></script>`);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1400,height:1000}});const baseURL=`http://127.0.0.1:${server.address().port}`;
 await page.route('**/*',route=>route.request().url().startsWith(baseURL+'/')?route.continue():route.abort());page.setDefaultTimeout(8000);
 const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.log(e.message);});let serial=0;
 const t=k=>k.split('.').reduce((o,key)=>o?.[key],catalog.en);
 const admin={id:'admin-fixture',role:'admin'},reviewer={id:'reviewer-fixture',role:'employee',logistics_role:'compliance_reviewer',internal_access_route:'compliance'},sourcing={id:'source-fixture',role:'employee',logistics_role:'sourcing_operator',internal_access_route:'operations'};
 const ship={id:1,reference:'SHP-FIXTURE',status:'arrived_destination',origin_country:'US',destination_country:'HT',carrier:'Real carrier fixture',freight_option:'sea_lcl',tracking_number:'FIXTURE-TRACKING',eta:null,total_weight_kg:0,total_cbm:0,documents:[],milestones:[]};
 const exception={...ship,id:2,reference:'EXCEPTION-FIXTURE',status:'exception'};
 const allocation={id:31,warehouse_name:'Warehouse fixture',buyer_name:'Fixture buyer',allocated_qty:12,receipt_ref:'REC-FIXTURE',status:'ready'};
 const warehouse={id:11,code:'WH-FIX',name:'Warehouse fixture',country:'HT',is_active:true,total_sqft:0,active_receipts:'35'};
 const receipt={id:21,reference:'REC-FIXTURE',warehouse_id:11,warehouse_name:'Warehouse fixture',status:'expected',expected_qty:7,received_qty:0,shortage_qty:0,damaged_qty:0};
 try{
  await page.goto(baseURL);await page.waitForFunction(()=>window.render);
  await page.evaluate(({ship,exception,allocation,warehouse,receipt,admin})=>{
   window.user=admin;window.fx={ship,exception,allocation,warehouse,receipt};
   const response=data=>({data:{success:true,...data}});
   const err=(status=500)=>Object.assign(Error('Synthetic request failed'),{response:{status,data:{error:'Synthetic action denied'}}});
   const wait=ms=>new Promise(r=>setTimeout(r,ms));
   window.httpFixture=async(method,url,data)=>{
    const f=window.fx;window.calls.push({method,url,data,user:window.user.id});
    if(method==='get'){
      const params=data?.params||{};
      if(url==='/logistics/capabilities')return response({data:{warehouse:{manage:window.user.role==='admin'}}});
      if(url==='/logistics/shipments'){
        if(f.shipError)throw err();
        if(f.race&&params.status==='arrived_destination')await wait(300);
        if(f.race&&params.status==='exception')throw err();
        const rows=[f.ship,f.exception].filter(r=>!params.status||r.status===params.status);
        const totals={completed:101,arrived_destination:21,customs_hold:10,customs_cleared:9,exception:8};
        return response({shipments:rows.slice(params.offset||0,(params.offset||0)+(params.limit||50)),total:params.status?(totals[params.status]||rows.length):501});
      }
      if(url.startsWith('/logistics/shipments/')){
       await wait(150);
       if(f.detailDenied||window.user.id==='denied')throw err(404);
       let item=[f.ship,f.exception].find(r=>String(r.id)===url.split('/').at(-1));if(!item)throw err(404);
       return response({data:item,availableActions:{actions:item.status==='arrived_destination'?[{to:'customs_hold'},{to:'customs_cleared'}]:item.status==='customs_hold'?[{to:'customs_cleared'}]:[]}});
      }
      if(url==='/admin/logistics/restrictions'){if(f.ruleError)throw err();return response({data:[{id:1,category:'Fixture category',risk_tier:'restricted',is_purchasable:false,requires_approval:true,country_code:'HT'}]});}
      if(url==='/logistics/warehouses')return response({data:[f.warehouse]});
      if(url==='/logistics/inventory-receipts'){if(f.receiptError)throw err();return response({data:[f.receipt],total:4});}
      if(url==='/logistics/dashboard/warehouse-counts'){if(f.countError)throw err();return {data:{counts:{totalWarehouses:48,openReceipts:701,totalAllocations:301,totalDeliveries:901}}};}
      if(url==='/logistics/allocations'){
        if(f.allocationError)throw err();
        if(params.warehouse_id)return response({data:[],total:77});
        return response({data:params.status&&params.status!==f.allocation.status?[]:[f.allocation],total:params.status?(params.status===f.allocation.status?1:0):201});
      }
      if(url==='/logistics/allocations/31'){if(f.allocationDetailDenied)throw err(404);return response({data:f.allocation});}
      if(url==='/logistics/deliveries')return response({data:f.delivery?[f.delivery]:[],total:f.delivery?1:0});
      throw Error('Unexpected GET '+url);
    }
    const payload=data instanceof FormData?Object.fromEntries(Array.from(data.entries()).map(([k,v])=>[k,v instanceof File?v.name:v])):data==null?data:JSON.parse(JSON.stringify(data));
    window.writes.push({method,url,payload,user:window.user.id});await wait(150);
    if(url==='/admin/logistics/shipments/1/milestone'){if(f.writeDenied)throw err(403);f.ship={...f.ship,status:data.milestone};return response({data:f.ship});}
    if(url==='/admin/logistics/shipments/1/documents'){if(f.writeDenied)throw err(403);return response({data:{id:88,shipment_id:1}});}
    if(url==='/admin/logistics/warehouses'){return response({data:{id:99,...data}});}
    if(url==='/logistics/inventory-receipts/21/receive'){if(f.writeDenied)throw err(403);f.receipt={...f.receipt,...data,status:data.shortage_qty>0||data.damaged_qty>0?'discrepancy':'receiving'};return response({data:f.receipt});}
    if(url==='/logistics/inventory-receipts/21/reconcile'){f.receipt={...f.receipt,status:'reconciled'};return response({data:f.receipt});}
    if(url==='/logistics/allocations/31/release'){if(f.fundingBlocked)throw err(422);f.allocation={...f.allocation,status:'released'};return response({data:f.allocation});}
    if(url==='/logistics/deliveries'){f.delivery={id:41,reference:'DO-FIXTURE',status:'pending',...data};return response({data:f.delivery});}
    throw Error('Unexpected POST '+url);
   };
  },{ship,exception,allocation,warehouse,receipt,admin});
  async function show(path,user=admin,flags={}){await page.evaluate(({path,user,flags,serial})=>{window.user=user;Object.assign(window.fx,flags);window.calls=[];window.writes=[];window.render(path,serial);},{path,user,flags,serial:++serial});}
  async function mobile(name){await page.setViewportSize({width:390,height:950});await page.evaluate(async()=>{document.documentElement.className='dark';document.documentElement.dir='rtl';document.documentElement.lang='ar';await window.i18n.changeLanguage('ar');});await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,name);assert.equal(await page.evaluate(()=>Array.from(document.querySelectorAll('.lx-admin-fulfillment td')).some(e=>{const r=e.getBoundingClientRect();return r.width>0&&(r.left < -1 || r.right>innerWidth+1); })),false,name+' visible cells');assert.equal(await page.evaluate(()=>Array.from(document.querySelectorAll('.lx-admin-fulfillment button,.lx-admin-fulfillment input:not([type=hidden]),.lx-admin-fulfillment select')).filter(e=>e.getBoundingClientRect().height>0&&e.getBoundingClientRect().height<43).length),0,name+' 44px controls');await page.screenshot({path:`/tmp/logistics-admin-fulfillment-${name}-rtl.png`,fullPage:true});await page.evaluate(async()=>{document.documentElement.className='';document.documentElement.dir='ltr';document.documentElement.lang='en';await window.i18n.changeLanguage('en');});await page.setViewportSize({width:1400,height:1000});}
  // Actual total=501, completed=101, customs 21+10+9 and exceptions=8.
  await show('/shipment-ops');await page.getByText('SHP-FIXTURE',{exact:true}).waitFor();await page.getByText('400',{exact:true}).waitFor();assert.equal(await page.getByText('40',{exact:true}).count(),1);await page.getByText('Sea freight (LCL)',{exact:true}).first().waitFor();await mobile('shipment-ops');
  // Independent rule failure must not empty the customs queue.
  await show('/review',reviewer,{ruleError:true});await page.getByText('SHP-FIXTURE',{exact:true}).waitFor();await page.getByRole('alert').waitFor();await page.evaluate(()=>window.fx.ruleError=false);await page.getByRole('button',{name:t('common.retry'),exact:true}).click();await page.getByText(t('logisticsAdminFulfillment.purchaseBlocked'),{exact:true}).waitFor();await mobile('compliance-review');
  await show('/customs',reviewer);await page.getByText('SHP-FIXTURE',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:t('adminCustoms.review'),exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.writes.length),0);await mobile('customs-read-only');
  await show('/customs',admin);await page.getByText('SHP-FIXTURE',{exact:true}).waitFor();
  await page.getByRole('button',{name:t('adminCustoms.review'),exact:true}).first().click();await page.getByLabel(t('adminCustoms.modal.action'),{exact:true}).selectOption('hold');await page.getByLabel(t('adminCustoms.modal.notes'),{exact:true}).fill('Synthetic customs note');
  await page.evaluate(()=>window.fx.writeDenied=true);await page.getByRole('button',{name:t('adminCustoms.modal.apply'),exact:true}).click();await page.getByRole('dialog').getByRole('alert').waitFor();assert.equal(await page.getByText(t('logisticsAdminFulfillment.actionSaved'),{exact:true}).count(),0);await page.evaluate(()=>window.fx.writeDenied=false);await page.getByRole('button',{name:t('adminCustoms.modal.apply'),exact:true}).click();
  await page.getByText(t('logisticsAdminFulfillment.actionSaved'),{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.writes.at(-1)),{method:'post',url:'/admin/logistics/shipments/1/milestone',payload:{milestone:'customs_hold',location:'Customs',notes:'Synthetic customs note'},user:admin.id});
  await show('/shipments',admin,{race:true});await page.getByText('SHP-FIXTURE',{exact:true}).waitFor();const filter=page.getByLabel(t('logistics.shipments.lifecycleLabel'));
  await filter.selectOption('arrived_destination');await filter.selectOption('exception');await page.getByRole('alert').waitFor();await page.waitForTimeout(350);assert.equal(await page.getByText('SHP-FIXTURE',{exact:true}).count(),0);await page.evaluate(()=>window.fx.race=false);await filter.selectOption('customs_hold');await page.getByText('SHP-FIXTURE',{exact:true}).waitFor();
  assert.ok((await page.locator('tbody').innerText()).includes('Real carrier fixture'));assert.ok((await page.locator('tbody').innerText()).includes('0 kg / 0 m³'));
  await page.getByRole('button',{name:t('logistics.admin.shipments.update'),exact:true}).click();await page.getByRole('dialog').waitFor();await page.getByLabel(t('logistics.admin.shipments.milestoneStatus')).waitFor();assert.equal(await page.getByLabel(t('logistics.admin.shipments.milestoneStatus')).locator('option[value="customs_hold"]').count(),0);
  await page.getByRole('button',{name:t('logistics.admin.shipments.uploadDocument'),exact:true}).click();await page.getByLabel(t('logistics.admin.shipments.documentType')).selectOption('commercial_invoice');await page.getByLabel(t('logistics.admin.shipments.file'),{exact:true}).setInputFiles({name:'fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF synthetic')});await page.getByRole('button',{name:t('logistics.admin.shipments.upload'),exact:true}).click();await page.getByText(t('logistics.admin.shipments.documentUploaded'),{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.writes[0].payload),{file:'fixture.pdf',doc_type:'commercial_invoice'});
  await page.getByRole('button',{name:t('logistics.admin.shipments.update'),exact:true}).click();await page.getByLabel(t('logistics.admin.shipments.milestoneStatus')).waitFor();await page.evaluate(()=>window.changeUser({id:'denied',role:'admin'}));await page.getByRole('dialog').waitFor({state:'hidden'});assert.equal(await page.getByLabel(t('logistics.admin.shipments.milestoneStatus')).count(),0);await mobile('shipments');
  // Count errors independent from real warehouse rows and per-warehouse counts.
  await show('/warehouse-ops',admin,{countError:true});await page.getByText('Warehouse fixture',{exact:true}).waitFor();await page.getByText('77',{exact:true}).waitFor();await page.getByRole('alert').waitFor();assert.equal(await page.getByText('701',{exact:true}).count(),0);await page.evaluate(()=>window.fx.countError=false);await page.getByRole('button',{name:t('common.retry'),exact:true}).click();await page.getByText('701',{exact:true}).waitFor();await mobile('warehouse-ops');
  await show('/warehouses');await page.getByText('Warehouse fixture',{exact:true}).waitFor();await page.getByRole('button',{name:t('adminWarehouses.addWarehouse'),exact:true}).click();await page.getByLabel(t('logisticsAdminFulfillment.warehouseCode'),{exact:true}).fill('WH-NEW');await page.getByLabel(t('adminWarehouses.form.name'),{exact:true}).fill('New synthetic warehouse');await page.getByLabel(t('adminWarehouses.form.country'),{exact:true}).fill('ht');await page.getByLabel(t('logisticsAdminFulfillment.areaSqft'),{exact:true}).fill('0');await page.getByRole('button',{name:t('adminWarehouses.createWarehouse'),exact:true}).click();await page.getByText(t('adminWarehouses.warehouseCreated'),{exact:true}).waitFor();let created=await page.evaluate(()=>window.writes[0].payload);assert.equal(created.code,'WH-NEW');assert.equal(created.country,'HT');assert.equal(created.total_sqft,0);assert.equal(Object.hasOwn(created,'capacity_cbm'),false);
  await page.getByRole('button',{name:t('adminWarehouses.tabs.receipts'),exact:true}).click();await page.getByText('REC-FIXTURE',{exact:true}).waitFor();await page.getByRole('button',{name:t('adminWarehouses.receive'),exact:true}).click();
  await page.getByLabel(t('adminWarehouses.receiveModal.fields.received_qty'),{exact:true}).fill('-1');assert.equal(await page.getByRole('button',{name:t('adminWarehouses.receiveModal.confirmReceipt'),exact:true}).isDisabled(),true);
  await page.getByLabel(t('adminWarehouses.receiveModal.fields.received_qty'),{exact:true}).fill('0');await page.getByLabel(t('adminWarehouses.receiveModal.fields.shortage_qty'),{exact:true}).fill('7');await page.getByLabel(t('adminWarehouses.receiveModal.fields.damaged_qty'),{exact:true}).fill('0');
  await page.getByRole('button',{name:t('adminWarehouses.receiveModal.confirmReceipt'),exact:true}).click();await page.getByText(t('adminWarehouses.inventoryReceived'),{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.writes.at(-1).payload),{received_qty:0,shortage_qty:7,damaged_qty:0,notes:''});await page.getByRole('button',{name:t('adminWarehouses.reconcile'),exact:true}).click();
  await page.getByLabel(t('adminWarehouses.reconcileDialog.reasonLabel'),{exact:false}).fill('Synthetic reconciliation');await page.getByRole('dialog').getByRole('button',{name:t('adminWarehouses.reconcile'),exact:true}).click();await page.getByText(t('adminWarehouses.receiptReconciled'),{exact:true}).waitFor();await mobile('warehouses');
  await show('/allocations',sourcing);await page.getByText('REC-FIXTURE',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:t('adminAllocations.release'),exact:true}).count(),0);
  await show('/allocations',admin,{fundingBlocked:true});await page.getByText('REC-FIXTURE',{exact:true}).waitFor();await page.getByRole('button',{name:t('adminAllocations.release'),exact:true}).click();await page.getByText(t('logisticsAdminFulfillment.releaseMessage'),{exact:true}).waitFor();
  const release=page.getByRole('dialog').getByRole('button',{name:t('adminAllocations.release'),exact:true});await release.click();await page.getByRole('dialog').getByRole('alert').waitFor();assert.equal(await page.getByText(t('adminAllocations.allocationReleased'),{exact:true}).count(),0);await page.evaluate(()=>window.fx.fundingBlocked=false);await release.click();await page.getByText(t('adminAllocations.allocationReleased'),{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.writes.at(-1).url),'/logistics/allocations/31/release');
  await page.getByRole('button',{name:t('adminAllocations.tabs.deliveries'),exact:true}).click();await page.getByRole('button',{name:t('adminAllocations.newDeliveryOrder'),exact:true}).click();await page.getByLabel(t('adminAllocations.form.allocation'),{exact:true}).locator('option[value="31"]').waitFor({state:'attached'});await page.getByLabel(t('adminAllocations.form.allocation'),{exact:true}).selectOption('31');await page.getByLabel(t('adminAllocations.form.recipientName'),{exact:true}).fill('Synthetic recipient');await page.getByLabel(t('adminAllocations.form.recipientAddress'),{exact:true}).fill('Synthetic address');await page.getByLabel(t('adminAllocations.form.notes'),{exact:true}).fill('Synthetic delivery note');await page.getByRole('button',{name:t('adminAllocations.createDeliveryOrder'),exact:true}).click();await page.getByText('DO-FIXTURE',{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.writes.at(-1).payload),{allocation_id:31,recipient_name:'Synthetic recipient',delivery_address:'Synthetic address',method:'courier',delivery_notes:'Synthetic delivery note'});await mobile('allocations');
  assert.deepEqual(errors,[]);
 }catch(err){await page.screenshot({path:'/tmp/logistics-admin-fulfillment-failure.png',fullPage:true});throw err;}finally{await browser.close();server.closeAllConnections?.();await new Promise(r=>server.close(r));}
});
