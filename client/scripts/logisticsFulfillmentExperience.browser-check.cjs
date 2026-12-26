const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {build}=require('esbuild');
const {chromium}=require('playwright-core');
const root=path.resolve(__dirname,'..');
const catalog=Object.fromEntries(['en','ar'].map(l=>[l,JSON.parse(fs.readFileSync(path.join(root,`src/locales/${l}.json`)))]));
const apiNames=[...fs.readFileSync(path.join(root,'src/api/logistics.js'),'utf8').matchAll(/export const (\w+)/g)].map(m=>m[1]);
const api=apiNames.map(name=>`export const ${name}=(...args)=>window.fixtureApi('${name}',...args);`).join('\n');
test('fulfillment marketplace and shipment scopes, forms, exact payloads and mobile states',{timeout:120000},async()=>{
 const bundle=await build({stdin:{resolveDir:root,loader:'jsx',contents:`
  import React from 'react';import {createRoot} from 'react-dom/client';import {MemoryRouter,Routes,Route,useNavigate} from 'react-router-dom';import i18n from 'i18next';import {initReactI18next} from 'react-i18next';
  import Market from './src/pages/logistics/MarketplaceReturnsRoutesPage';import List from './src/pages/logistics/ShipmentsPage';import Detail from './src/pages/logistics/ShipmentDetailPage';import Preview from './src/components/logistics/ShipmentPreview';
  const resources=Object.fromEntries(Object.entries(window.catalog).map(([lang,translation])=>[lang,{translation}]));
  i18n.use(initReactI18next).init({lng:'en',resources,interpolation:{escapeValue:false}});window.i18n=i18n;
  function PreviewHarness(){const [id,setId]=React.useState(1);window.previewId=setId;return <Preview open={id!==null} id={id} onClose={()=>setId(null)}/>}
  function RouteHarness(){const [,setVersion]=React.useState(0);window.changeUser=user=>{window.user=user;setVersion(v=>v+1);};window.nav=useNavigate();return <Routes><Route path="/logistics/marketplace" element={<Market/>}/><Route path="/logistics/shipments" element={<List/>}/><Route path="/logistics/shipments/:id" element={<Detail/>}/><Route path="/preview" element={<PreviewHarness/>}/><Route path="/logistics/buyer" element={<p>Buyer stub</p>}/></Routes>}
  const root=createRoot(document.getElementById('root'));window.render=(url,key)=>root.render(<MemoryRouter key={key} initialEntries={[url]}><RouteHarness/></MemoryRouter>);
 `},bundle:true,write:false,jsx:'automatic',format:'esm',outdir:'fixture',loader:{'.css':'css'},define:{'import.meta.env':'{}'},plugins:[{name:'fixture',setup(b){
  const mocks={'../../api/logistics':api,'../../api/axios':'export default {get:(...args)=>window.fixtureApi("document",...args)};','../../context/AuthContext':'export const useAuth=()=>({user:window.user});','../../components/PageShell':'export default function Shell({children}){return <main>{children}</main>}'};
  b.onResolve({filter:/.*/},a=>Object.hasOwn(mocks,a.path)?{path:a.path,namespace:'fixture'}:undefined);
  b.onLoad({filter:/.*/,namespace:'fixture'},a=>({contents:mocks[a.path],loader:'jsx',resolveDir:root}));
 }}]});
 const js=bundle.outputFiles.find(f=>f.path.endsWith('.js')).text,css=bundle.outputFiles.find(f=>f.path.endsWith('.css')).text;
 const base=fs.readFileSync(path.join(root,'src/index.css'),'utf8');
 const server=http.createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('content-type','text/javascript');return res.end(js);}
 res.setHeader('content-type','text/html;charset=utf-8');res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${base}\n${css}\nhtml{font-family:Arial,sans-serif}body{margin:0}*{box-sizing:border-box}</style><div id="root"></div><script>window.catalog=${JSON.stringify(catalog)};window.user={id:'owner',role:'user',logistics_role:'individual_buyer'};window.calls=[];window.writes=[];window.fx={};</script><script type="module" src="/fixture.js"></script>`);});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({channel:'chrome',headless:true});const page=await browser.newPage({viewport:{width:1360,height:1000}});const baseURL=`http://127.0.0.1:${server.address().port}`;
 await page.route('**/*',route=>route.request().url().startsWith(baseURL+'/')?route.continue():route.abort());page.setDefaultTimeout(8000);
 const errors=[];page.on('pageerror',e=>errors.push(e.message));let serial=0;
 const t=k=>k.split('.').reduce((o,key)=>o?.[key],catalog.en);
 const ship={freight_option:'sea_lcl',id:1,reference:'SHP-ONE',status:'planned',lane_name:'Fixture lane',origin_country:'US',destination_country:'HT',carrier:'Synthetic carrier',tracking_number:'TRACK-ONE',eta:null,total_cartons:0,total_weight_kg:'0.000',total_cbm:'0.0000',documents:[{id:7,filename:'synthetic.pdf',doc_type:'invoice',file_url:'private-storage-key'}],milestones:[{id:8,milestone:'planned',occurred_at:'2026-01-01T10:00:00Z',location:'Fixture station',notes:'Recorded note'}]};
 const nextShip={...ship,id:3,reference:'SHP-THREE',status:'exception',tracking_number:'THREE',carrier:'Other carrier',eta:'2026-01-02',documents:[],milestones:[]};
 const listings=Array.from({length:51},(_,i)=>({id:i+1,title:'Fixture listing '+(i+1),supplier_name:'Approved supplier',supplier_country:'HT',moq:0,moq_unit:'units',category:'Fixture category'}));
 const routes=[{id:11,title:'Active fixture route',origin_label:'A',destination_label:'B',status:'active',cadence:'weekly',weekday:0},{id:12,title:'Archived fixture route',origin_label:'A',destination_label:'C',status:'archived',cadence:'daily'}];
 try{
  await page.goto(baseURL);await page.waitForFunction(()=>window.render);
  await page.evaluate(({ship,nextShip,listings,routes})=>{
    const err=(status=500)=>Object.assign(Error('Synthetic unavailable'),{response:{status}});
    const wait=ms=>new Promise(r=>setTimeout(r,ms));window.fx={ship,nextShip,listings,routes,returns:[],returnError:true,routeError:false};window.fixtureApi=async(name,...args)=>{
      const f=window.fx;window.calls.push({name,args,user:window.user.id});
      if(name==='listMarketplaceListings'){const {limit,offset,q}=args[0];let selected=f.listings.filter(r=>!q||r.title.includes(q));return {data:selected.slice(offset,offset+limit),total:selected.length};}
      if(name==='listReturnCases'){await wait(150);if(f.returnError)throw err();return {data:f.returns};}
      if(name==='listRecurringRoutes'){if(f.routeError)throw err();return {data:f.routes};}
      if(name==='createReturnCase'){window.writes.push({name,args});await wait(200);const row={id:15+f.returns.length,reference:'RET-FIXTURE',status:'requested',...args[0]};f.returns=[row,...f.returns];return {data:row};}
      if(name==='createRecurringRoute'){window.writes.push({name,args});await wait(200);if(f.failRouteWrite)throw err();const row={id:16,status:'active',...args[0]};f.routes.push(row);return {data:row};}
      if(name==='updateRecurringRouteStatus'){window.writes.push({name,args});if(f.failStatus)throw err();const row=f.routes.find(r=>r.id===args[0]);row.status=args[1];return {data:row};}
      if(name==='listShipments'){const {status,limit,offset}=args[0];if(status==='planned'){await wait(250);return {shipments:[f.ship],total:1};}if(status==='exception'){if(f.shipError)throw err();return {shipments:[f.nextShip],total:1};}return {shipments:Array.from({length:limit},(_,i)=>({...f.ship,id:offset+i+1,reference:'Shipment #'+(offset+i+1)})).slice(0,Math.max(0,51-offset)),total:51};}
      if(name==='getShipment'){let id=String(args[0]);if(window.user.id==='other')throw err(404);if(id==='1'){await wait(250);return {data:f.ship};}if(id==='2')throw err(404);if(id==='3'){if(f.detailError)throw err();return {data:f.nextShip};}throw err(404);}
      if(name==='document'){if(f.documentError)throw err();return {data:{data:{download_url:'https://fixture.invalid/signed'}}};}
      throw Error('Unknown synthetic endpoint '+name);
    };
    window.open=()=>{const tab={opener:{},closed:false,close(){this.closed=true;},location:{replace(url){window.downloadTarget=url;}}};return tab;};
  },{ship,nextShip,listings,routes});
  async function show(url){await page.evaluate(({url,serial})=>{window.calls=[];window.writes=[];window.render(url,serial);},{url,serial:++serial});}
  async function mobile(name){await page.setViewportSize({width:390,height:950});await page.evaluate(async()=>{document.documentElement.className='dark';document.documentElement.dir='rtl';document.documentElement.lang='ar';await window.i18n.changeLanguage('ar');});await page.waitForTimeout(250);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,name);assert.equal(await page.evaluate(()=>Array.from(document.querySelectorAll('.lx-fulfillment button,.lx-fulfillment input,.lx-fulfillment select')).filter(e=>e.getBoundingClientRect().height>0 && e.getBoundingClientRect().height<43).length),0,name+' touch height');await page.screenshot({path:`/tmp/logistics-fulfillment-${name}-rtl.png`,fullPage:true});await page.evaluate(async()=>{document.documentElement.className='';document.documentElement.dir='ltr';document.documentElement.lang='en';await window.i18n.changeLanguage('en');});await page.setViewportSize({width:1360,height:1000});}
  await show('/logistics/marketplace');
  await page.getByText('Fixture listing 1',{exact:true}).waitFor();
  await page.getByText('51 approved listings',{exact:true}).waitFor();
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByText(t('logistics.marketplace.returnsEmpty'),{exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:t('logistics.marketplace.startReturn'),exact:true}).isDisabled(),true);
  await page.getByRole('button',{name:t('common.next'),exact:true}).click();await page.getByText('Fixture listing 51',{exact:true}).waitFor();
  await page.getByLabel(t('logisticsFulfillment.searchTitle')).fill('Fixture listing 9');
  await page.getByRole('button',{name:t('common.search'),exact:true}).click();await page.getByText('Fixture listing 9',{exact:true}).waitFor();
  await page.evaluate(()=>window.fx.returnError=false);await page.getByRole('button',{name:t('common.retry'),exact:true}).click();await page.getByText(t('logistics.marketplace.returnsEmpty'),{exact:true}).waitFor();
  const archived=page.locator('article').filter({hasText:'Archived fixture route'});assert.equal(await archived.getByRole('button').count(),0);
  await page.getByLabel(t('logisticsFulfillment.quantity'),{exact:true}).fill('2');
  await page.getByLabel(t('logistics.marketplace.returnReason')).selectOption('wrong_item');
  await page.getByRole('button',{name:t('logistics.marketplace.startReturn'),exact:true}).click();
  await page.getByText('RET-FIXTURE',{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.writes[0].args[0]),{reason:'wrong_item',quantity:2});
  await page.getByLabel(t('logisticsFulfillment.quantity'),{exact:true}).fill('0');const returnWriteCount=await page.evaluate(()=>window.writes.length);
  await page.getByRole('button',{name:t('logistics.marketplace.startReturn'),exact:true}).click();assert.equal(await page.evaluate(()=>window.writes.length),returnWriteCount);
  await page.getByLabel(t('logisticsFulfillment.quantity'),{exact:true}).fill('4');
  await page.getByLabel(t('logisticsFulfillment.orderId'),{exact:true}).fill('72');
  await page.getByLabel(t('logisticsFulfillment.productId'),{exact:true}).fill('83');
  await page.getByLabel(t('logisticsFulfillment.conditionNotes'),{exact:true}).fill(' Fixture condition ');
  await page.getByRole('button',{name:t('logistics.marketplace.startReturn'),exact:true}).click();await page.waitForFunction(()=>window.writes.length===2);
  assert.deepEqual(await page.evaluate(()=>window.writes[1].args[0]),{reason:'damaged',quantity:4,purchase_order_id:72,supplier_product_id:83,condition_notes:'Fixture condition'});await page.getByRole('button',{name:t('logistics.marketplace.startReturn'),exact:true}).waitFor();
  const active=page.locator('article').filter({hasText:'Active fixture route'});await page.evaluate(()=>window.fx.failStatus=true);
  await active.getByRole('button',{name:t('logistics.marketplace.pause')}).click();await page.getByRole('alert').waitFor();await active.getByRole('button',{name:t('logistics.marketplace.pause')}).waitFor();
  await page.evaluate(()=>window.fx.failStatus=false);await active.getByRole('button',{name:t('logistics.marketplace.pause')}).click();await active.getByRole('button',{name:t('logistics.marketplace.resume')}).waitFor();
  await page.getByLabel(t('logistics.marketplace.routeTitle')).fill('Fixture new route');await page.getByLabel(t('logistics.marketplace.origin'),{exact:true}).fill('Same');await page.getByLabel(t('logistics.marketplace.destination'),{exact:true}).fill('same');const before=await page.evaluate(()=>window.writes.length);
  await page.getByRole('button',{name:t('logistics.marketplace.createRoute')}).click();await page.getByText(t('logisticsFulfillment.invalidValues'),{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.writes.length),before);
  await page.getByLabel(t('logistics.marketplace.destination'),{exact:true}).fill('Different');
  await page.getByLabel(t('logisticsFulfillment.cadence'),{exact:true}).selectOption('daily');
  await page.evaluate(()=>window.fx.failRouteWrite=true);await page.getByRole('button',{name:t('logistics.marketplace.createRoute')}).click();
  const routeEditor=page.locator('form').filter({has:page.getByLabel(t('logistics.marketplace.routeTitle'))});await routeEditor.getByRole('alert').waitFor();
  assert.equal(await page.getByLabel(t('logistics.marketplace.routeTitle')).inputValue(),'Fixture new route');
  await page.evaluate(()=>window.fx.failRouteWrite=false);await page.getByRole('button',{name:t('logistics.marketplace.createRoute')}).click();
  await page.locator('article').filter({hasText:'Fixture new route'}).waitFor();assert.deepEqual(await page.evaluate(()=>window.writes.at(-1).args[0]),{title:'Fixture new route',origin_label:'Same',destination_label:'Different',cadence:'daily'});
  await mobile('marketplace');
  await show('/logistics/shipments');await page.getByText('51 shipments',{exact:true}).waitFor();
  await page.getByRole('button',{name:t('common.next'),exact:true}).click();await page.getByText('Shipment #51',{exact:true}).waitFor();
  const status=page.getByLabel(t('logistics.shipments.lifecycleLabel'));await status.selectOption('planned');await page.evaluate(()=>window.fx.shipError=true);await status.selectOption('exception');await page.getByRole('alert').waitFor();await page.waitForTimeout(300);assert.equal(await page.getByText('SHP-ONE',{exact:true}).count(),0);
  await page.evaluate(()=>window.fx.shipError=false);await page.getByRole('button',{name:t('common.retry')}).click();await page.getByText('SHP-THREE',{exact:true}).waitFor();
  await page.getByRole('button',{name:t('logistics.tables.preview'),exact:true}).click();await page.getByRole('dialog').waitFor();await page.getByText('Other carrier',{exact:true}).last().waitFor();await page.waitForFunction(()=>document.querySelector('[role=dialog]')?.contains(document.activeElement));await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});
  await mobile('shipments');
  await page.getByRole('link',{name:'Open shipment SHP-THREE'}).focus();await page.keyboard.press('Enter');await page.getByRole('heading',{name:'Fixture lane',exact:true}).waitFor();
  await show('/logistics/shipments/1');await page.waitForFunction(()=>window.calls.some(c=>c.name==='getShipment'));await page.evaluate(()=>window.nav('/logistics/shipments/2'));await page.getByRole('alert').waitFor();await page.waitForTimeout(300);assert.equal(await page.getByText('TRACK-ONE',{exact:true}).count(),0);
  await page.evaluate(()=>window.nav('/logistics/shipments/1'));await page.getByText('SHP-ONE',{exact:true}).waitFor();assert.equal(await page.getByText('0 kg',{exact:true}).count(),1);assert.equal(await page.locator('a[href="private-storage-key"]').count(),0);
  await page.evaluate(()=>window.fx.documentError=true);await page.getByRole('button',{name:t('logisticsFulfillment.downloadDocument'),exact:true}).click();await page.getByRole('alert').waitFor();assert.equal(await page.evaluate(()=>window.downloadTarget||null),null);await page.evaluate(()=>window.fx.documentError=false);await page.getByRole('button',{name:t('logisticsFulfillment.downloadDocument'),exact:true}).click();await page.waitForFunction(()=>window.downloadTarget);assert.equal(await page.evaluate(()=>window.downloadTarget),'https://fixture.invalid/signed');assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.name==='document').at(-1).args),['/logistics/shipments/1/documents/7/download']);
  await mobile('detail');
  await page.evaluate(()=>window.changeUser({id:'other',role:'user',logistics_role:'individual_buyer'}));await page.getByRole('alert').waitFor();assert.equal(await page.getByText('TRACK-ONE',{exact:true}).count(),0);
  await page.evaluate(()=>window.changeUser({id:'owner',role:'user',logistics_role:'individual_buyer'}));await page.getByText('SHP-ONE',{exact:true}).waitFor();
  await show('/preview');await page.waitForFunction(()=>window.calls.some(c=>c.name==='getShipment'));await page.evaluate(()=>window.previewId(2));await page.getByRole('alert').waitFor();await page.waitForTimeout(300);assert.equal(await page.getByText('TRACK-ONE',{exact:true}).count(),0);
  assert.deepEqual(errors,[]);
 }catch(err){await page.screenshot({path:'/tmp/logistics-fulfillment-failure.png',fullPage:true});throw err;}finally{await browser.close();server.closeAllConnections?.();await new Promise(r=>server.close(r));}
});
