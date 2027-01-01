'use strict';
// Actual gated ProductMarketplacePage and WarehousingPage entry components.
// Deliberately synthetic auth and API contracts; native financial/WMS and
// isolated trial journey acceptance run independently, not in these mocks.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fixture}=require('./productExploreAcceptance.browser-check.cjs');
const {warehouseFixture}=require('./logisticsWarehouseSourcing.browser-check.cjs');
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const ok=data=>({data:{data}});
const station=uid(21),offer=uid(22),order=uid(23),parcel=uid(24),site=uid(25),resource=uid(26),rate=uid(27);
async function close(f){await f.browser.close();f.server.closeAllConnections();await new Promise(r=>f.server.close(r));}
async function noOverflow(page){assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));}
function operationalOnly(calls){assert.ok(calls.length);assert.ok(calls.every(c=>/^\/logistics\/(?:hub-(?:commerce|operations|finance|materials)|dock-scheduling)(?:\/|$)/.test(c[1])),JSON.stringify(calls));}

for(const mixed of [false,true])test((mixed?'mixed trial and operational flags':'disabled operational marketplace')+' cannot fall through to trial or ordinary cart',{timeout:90000},async()=>{
 const f=await fixture({hubProduct:true,hub:mixed,trial:mixed});const {page,origin}=f,calls=[];
 try{
  await page.exposeFunction('hubRequest',(...args)=>{calls.push(args);throw Error('Disabled Hub API called');});
  await page.goto(origin+'/products');await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'OxSteed Hub · HTG'}).count(),0);
  await page.locator('.pcard').filter({hasText:'Fixture Drill'}).locator('.pcard-btn-cart').click();
  await page.waitForFunction(()=>window.reads.some(r=>r.path==='/marketplace/products/'+window.fixtureUuid(11)));
  await delay(150);
  assert.equal(await page.getByRole('heading',{name:'Station checkout (HTG)'}).count(),0);
  assert.equal(await page.getByRole('dialog',{name:'Add to shopping cart'}).count(),0);
  assert.deepEqual(calls,[]);assert.deepEqual(await page.evaluate(()=>window.writes),[]);
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await close(f);}
});

test('operational marketplace exact HTG confirmation, order history, private pickup, return, and actor-scoped delayed read',{timeout:90000},async()=>{
 const f=await fixture({hub:true,hubProduct:true});const {page,origin}=f,calls=[];
 let status='requested',orderExists=false,late=false,releaseLate;
 const row=()=>({id:order,state:status,quantity:10,unit_minor:'500',total_minor:'5125',tax_minor:'125',station_name:'Fixture Station',product_name:'Fixture Soap',mine:true,expires_at:new Date(Date.now()+3600000).toISOString(),shipment_id:['collected','return_requested','at_station'].includes(status)?parcel:null});
 try{
  await page.exposeFunction('hubRequest',async(method,path,body,actor)=>{
   calls.push([method,path,body,actor]);
   if(method==='GET'&&path.endsWith('/stations'))return ok([{id:station,name:'Fixture Station'}]);
   if(method==='POST'&&path.endsWith('/quote'))return ok({productId:uid(11),offerId:offer,stationId:station,stationName:'Fixture Station',quantity:body.quantity,unitMinor:500,subtotalMinor:5000,taxMinor:125,totalMinor:5125,currency:'HTG',shippingMinor:0});
   if(method==='POST'&&path.endsWith('/orders')){orderExists=true;return ok({id:order,state:'requested'});}
   if(method==='GET'&&path.endsWith('/orders')){
    if(late&&actor===uid(1)){await new Promise(r=>releaseLate=r);return ok([{...row(),product_name:'Private previous actor'}]);}
    return ok(actor===uid(1)&&orderExists?[row()]:[]);
   }
   if(method==='POST'&&path.endsWith('/authorize')){status='funds_held';return ok({id:order});}
   if(method==='POST'&&path.endsWith('/return')){status='return_requested';return ok({id:order});}
   throw Error('Unexpected synthetic Hub command '+path);
  });
  await page.setViewportSize({width:390,height:844});await page.goto(origin+'/products');
  await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();
  await page.locator('.pcard').filter({hasText:'Fixture Drill'}).locator('.pcard-btn-cart').click();
  const checkout=page.getByRole('region',{name:'Station checkout (HTG)'});await checkout.waitFor();
  await checkout.getByLabel('Select pickup Station').selectOption(station);await checkout.getByLabel('Quantity').fill('10');
  await checkout.getByRole('button',{name:'Review exact quote'}).click();
  await checkout.getByText(/51[.,]25/).waitFor();
  const confirm=checkout.getByRole('button',{name:'Confirm order request (no charge yet)'});assert.ok(await confirm.isDisabled());
  await checkout.getByRole('checkbox').check();await confirm.click();await checkout.getByRole('status').waitFor();
  assert.deepEqual(calls.find(c=>c[0]==='POST'&&c[1].endsWith('/orders'))[2],{productId:uid(11),offerId:offer,stationId:station,quantity:10,totalMinor:5125,requestId:calls.find(c=>c[0]==='POST'&&c[1].endsWith('/orders'))[2].requestId,confirmed:true});
  await checkout.getByRole('button',{name:'Close',exact:true}).click();
  const desk=page.getByRole('region',{name:'Hub orders'});await desk.getByRole('heading',{name:'Fixture Soap × 10'}).waitFor();
  assert.ok(!await desk.getByRole('link',{name:/pickup code/}).count());
  status='allocated';await desk.getByRole('button',{name:'Reload'}).click();
  const authorize=desk.getByRole('button',{name:'Authorize exact Credit hold'});await authorize.waitFor();assert.ok(await authorize.isDisabled());
  await desk.getByRole('checkbox').check();await authorize.click();await desk.getByText(/Funds are held, not paid/).waitFor();
  assert.deepEqual(calls.find(c=>c[1].endsWith('/authorize'))[2],{totalMinor:5125,confirmed:true});
  status='collected';await desk.getByRole('button',{name:'Reload'}).click();
  const privateLink=desk.getByRole('link',{name:/pickup code/});await privateLink.waitFor();assert.match(await privateLink.getAttribute('href'),/^\/parcels(?:[/?#]|$)/);
  await desk.getByRole('button',{name:'Request return',exact:true}).click();await desk.getByRole('button',{name:'Quote return parcel'}).waitFor();
  assert.equal(await desk.locator('input[name=pin],input[name=ticket]').count(),0);
  await noOverflow(page);
  late=true;await desk.getByRole('button',{name:'Reload'}).click();await page.waitForFunction(()=>window.reads.filter(r=>r.path.endsWith('/hub-commerce/orders')).length>=5);
  await page.evaluate(()=>window.changeFixtureActor(window.fixtureUuid(2),false));
  await page.getByRole('button',{name:'OxSteed Hub · HTG'}).click();
  await page.getByRole('region',{name:'Hub orders'}).waitFor();releaseLate?.();await delay(150);
  assert.equal(await page.getByText('Private previous actor').count(),0);assert.equal(await page.getByRole('heading',{name:'Fixture Soap × 10'}).count(),0);
  late=false;for(const [lang,width] of [['ar',320],['ht',390]]){await page.setViewportSize({width,height:844});await page.goto(origin+'/products?lang='+lang);await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();await page.locator('.pcard').filter({hasText:'Fixture Drill'}).locator('.pcard-btn-cart').click();const title=lang==='ar'?'الدفع للاستلام من المحطة (HTG)':'Peman ak retrè nan estasyon (HTG)';await page.getByRole('region',{name:title}).waitFor();await noOverflow(page);if(lang==='ar')assert.equal(await page.locator('html').getAttribute('dir'),'rtl');}
  operationalOnly(calls);assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{releaseLate?.();await close(f);}
});

test('warehouse mixed flags expose neither operational nor trial tabs',{timeout:90000},async()=>{
 const f=await warehouseFixture({hub:true,trial:true});const {page,base}=f,calls=[];
 try{await page.exposeFunction('hubRequest',(...args)=>{calls.push(args);throw Error('Unexpected Hub API');});
  await page.goto(base+'/logistics/warehousing');await page.getByText('Fixture warehouse',{exact:true}).waitFor();
  assert.equal(await page.locator('#warehouse-views-hubOperations,#warehouse-views-hub').count(),0);
  assert.deepEqual(calls,[]);assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await close(f);}
});

test('warehouse buyer without custody sees orders but not privileged Station controls; superadmin gets only authorized admin surface',{timeout:90000},async()=>{
 const f=await warehouseFixture({hub:true});const {page,base}=f,calls=[];
 try{await page.exposeFunction('hubRequest',async(method,path,body,actor)=>{calls.push([method,path,body,actor]);
  if(path==='/logistics/hub-operations/merchant')return ok({sites:[]});
  if(path==='/logistics/hub-operations/onboarding')return ok({businesses:[],warehouses:[],requests:[]});
  if(path==='/logistics/hub-commerce/orders')return ok(actor==='initial'?[{id:order,quantity:10,product_name:'Buyer without Hub custody',station_name:'Fixture Station',state:'requested',total_minor:'5125',mine:true}]:[]);
  if(path==='/logistics/hub-commerce/disputes')return ok([]);
  if(path==='/logistics/hub-operations/admin/onboarding')return ok({requests:[]});
  throw Error('Unexpected Hub API '+path);
 });
 await page.goto(base+'/logistics/warehousing');await page.locator('#warehouse-views-hubOperations').click();
 await page.getByRole('heading',{name:'Buyer without Hub custody × 10'}).waitFor();
 await page.getByText('No approved operational custody available',{exact:true}).waitFor();
 assert.equal(await page.getByRole('heading',{name:'Hub Station configuration'}).count(),0);
 assert.equal(await page.getByText('Review Hub custody requests',{exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'Operator',exact:true}).count(),0);
 assert.ok(!calls.some(c=>c[1].includes('/disputes')||c[1].includes('/admin/')));
 await page.evaluate(()=>window.setUser('regular-admin','admin'));await page.locator('#warehouse-views-hubOperations').click();
 await page.getByText('Review Hub custody requests',{exact:true}).waitFor();assert.equal(await page.getByRole('heading',{name:'Hub Station configuration'}).count(),0);
 await page.evaluate(()=>window.setUser('root-admin','super_admin'));await page.locator('#warehouse-views-hubOperations').click();
 await page.getByRole('heading',{name:'Hub Station configuration'}).waitFor();assert.equal(await page.getByRole('heading',{name:'Buyer without Hub custody × 10'}).count(),0);
 await page.getByRole('heading',{name:'Disputes',exact:true}).waitFor();
 assert.ok(!calls.some(c=>c[0]==='POST'));operationalOnly(calls);assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await close(f);}
});

test('operational warehouse mounts gated custody, exact availability terms, and ignores old actor responses',{timeout:90000},async()=>{
 const f=await warehouseFixture({hub:true});const {page,base}=f,calls=[];
 let late=true,requested=false;
 const data={site,mode:'merchant',currency:'HTG',rentals:[],stock:[],items:[],recipes:[],batches:[],inbound:[],rates:[{id:resource,draft_id:rate,kind:'pallet',period_seconds:3600,unit_minor:'200',valid_from:'2026-01-01',valid_until:'2027-01-01'}],jobs:[]};
 try{
  await page.exposeFunction('hubRequest',async(method,path,body,actor)=>{
   calls.push([method,path,body,actor]);
   if(path==='/logistics/hub-commerce/orders')return ok([]);
   if(path==='/logistics/hub-operations/onboarding'){if(method==='POST'){requested=true;return ok({id:uid(31),status:'pending'});}return ok({businesses:[{id:2,business_name:'Fixture enterprise'}],warehouses:[{id:1,name:'Fixture warehouse'}],requests:requested?[{id:uid(31),status:'pending'}]:[]});}
   if(path==='/logistics/hub-operations/merchant'){
    if(actor==='initial'&&late){await delay(650);return ok({sites:[{id:site,business_name:'Private old custody',warehouse_name:'Fixture'}]});}
    return ok({sites:[{id:site,business_name:'Fixture current custody',warehouse_name:'Fixture'}]});
   }
   if(path.endsWith('/availability'))return ok({priceMinor:'400',rateDraftId:rate,availableUnits:'2',requestedAvailable:true,metered:false,meterPolicy:null,depositMinor:'0',depositRequired:false,currency:'HTG'});
   if(path.endsWith('/commands'))return ok({id:uid(28),state:'held',replayed:false});
   if(path==='/logistics/hub-operations/merchant/'+site)return ok(data);
   if(path.startsWith('/logistics/hub-finance/statements/'))return ok({currency:'HTG',totals:{grossMinor:'5125',netSaleEarningsMinor:'5000',taxLiabilityMinor:'125',profitMinor:null,linkedMaterialsAcquisitionMinor:'392',linkedMaterialsAwaitingReceiptMinor:'0',linkedMaterialsIssuedMinor:'261',linkedMaterialsRemainingRawMinor:'131'},rawMaterials:{basis:'verified_linked_sources_only',reconciliationRequired:false},sales:[],rentals:[],batches:[{plan_id:uid(29),produced_units:'100',sold_units:'10',on_hand_units:'90',in_transit_units:'0'}],blockers:['material_cost_evidence_missing'],partnerBalances:[{account_id:uid(30),balance_minor:'-300'}]});
   throw Error('Unexpected synthetic Hub path '+path);
  });
  await page.goto(base+'/logistics/warehousing');await page.locator('#warehouse-views-hubOperations').click();
  await delay(100);await page.evaluate(()=>window.setUser('new'));late=false;
  await page.locator('#warehouse-views-hubOperations').click();await page.getByText('Fixture current custody · Fixture').waitFor({state:'attached'});
  const h=page.locator('.hub-trial');await h.getByText('HTG 2.00',{exact:true}).waitFor();
  const onboarding=h.locator('details').filter({hasText:'Request Hub custody'});await onboarding.locator('summary').click();await onboarding.locator('select[name=business]').selectOption('2');await onboarding.locator('select[name=warehouse]').selectOption('1');await onboarding.getByRole('button',{name:'Request access'}).click();await onboarding.getByText(/Pending review/).waitFor();assert.equal(calls.find(c=>c[0]==='POST'&&c[1].endsWith('/onboarding'))[2].businessId,2);
  await h.locator('input[name=start]').fill('2026-12-31T12:00');await h.locator('input[name=periods]').fill('2');
  await h.getByRole('button',{name:'Check availability and exact quote'}).click();await h.getByText('HTG 4.00',{exact:true}).waitFor();
  await h.getByRole('button',{name:'Hold slot',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('.hub-trial [role=status]')?.textContent.includes('Recorded'));
  const rent=calls.find(c=>c[1].endsWith('/commands'))[2];assert.equal(rent.kind,'rent');assert.equal(rent.input.resourceId,resource);assert.equal(rent.input.acceptedMinor,'400');assert.equal(rent.input.rateDraftId,rate);assert.equal(rent.input.units,'1');
  await delay(600);assert.equal(await page.getByText('Private old custody',{exact:false}).count(),0);await noOverflow(page);
  await h.getByRole('button',{name:'Statement',exact:true}).click();const statement=h.getByRole('region',{name:'Hub financial statement'});await statement.waitFor();await statement.locator('dl').first().waitFor();
  const metric=label=>statement.locator('dl div').filter({has:page.getByText(label,{exact:true})}).locator('dd');
  assert.equal(await metric('Hub operating margin (verified scope)').innerText(),'Not yet verified');assert.equal(await metric('Collected gross').innerText(),'HTG 51.25');assert.equal(await metric('Net tax collected (not proof of remittance)').innerText(),'HTG 1.25');assert.equal(await metric('On hand').innerText(),'90');assert.equal(await metric('Deposits reserved (not an expense)').innerText(),'Not yet verified');assert.equal(await metric('Metered invoices unpaid (liability, not paid)').innerText(),'Not yet verified');assert.equal(await metric('Verified inventory disposition loss').innerText(),'Not yet verified');await statement.getByText('Material cost evidence missing',{exact:true}).waitFor();assert.equal(await metric('Verified linked material acquisition paid').innerText(),'HTG 3.92');assert.equal(await metric('Linked paid materials awaiting verified receipt').innerText(),'HTG 0.00');assert.equal(await metric('Linked material book cost issued to production').innerText(),'HTG 2.61');assert.equal(await metric('Remaining linked raw material book cost').innerText(),'HTG 1.31');await statement.getByText('Linked materials only; these are acquisition and inventory values, not additional expenses or total warehouse stock.',{exact:true}).waitFor();await statement.getByText(/HTG −3\.00/).waitFor();
  for(const [lang,width] of [['ar',320],['ht',390]]){await page.setViewportSize({width,height:844});await page.goto(base+'/logistics/warehousing?lang='+lang);await page.locator('#warehouse-views-hubOperations').click();await page.locator('.hub-trial input[name=start]').waitFor();await noOverflow(page);if(lang==='ar')assert.equal(await page.locator('html').getAttribute('dir'),'rtl');}
  operationalOnly(calls);assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await close(f);}
});


test('operator actual Dock/Yard panel records only explicit observed events and retries uncertain arrival with same operation ID',{timeout:90000},async()=>{
 const f=await warehouseFixture({hub:true});const {page,base}=f,calls=[];
 const grant=uid(40),appointment=uid(41),placement=uid(42),arrivalId=uid(43),prefix='/logistics/dock-scheduling/operator/'+grant;
 let arrival=false,door='scheduled',yard='scheduled',doorEvent=placement,yardEvent=placement,arrivalAttempts=0;
 const record=(type,body,eventId,replay=false)=>({eventId,appointmentId:appointment,placementId:placement,recordedAt:'2026-12-31T12:00:00Z',replay});
 try{await page.exposeFunction('hubRequest',async(method,path,body,actor)=>{
  calls.push([method,path,body,actor]);
  if(path==='/logistics/hub-operations/merchant'||path==='/logistics/hub-operations/operator')return ok({sites:[]});
  if(path==='/logistics/hub-operations/onboarding')return ok({businesses:[],warehouses:[],requests:[]});
  if(path==='/logistics/hub-commerce/orders')return ok([]);
  if(path==='/logistics/dock-scheduling/operator')return ok([{id:grant,warehouse:'Fixture Dock',operator_name:'Fixture Operator',client_name:'Fixture Client',zone:'UTC'}]);
  if(path===prefix+'/board')return ok({id:grant,day:body.day,zone:'UTC',planId:uid(45),doors:['A'],loads:[],intents:[],appointments:[{id:appointment,expected:placement,door:'A',load:'LIGHT',carrier:'Fixture Carrier',start:body.day+'T12:00:00Z',end:body.day+'T12:15:00Z',future:true}],operational:{canArrive:true,canOperate:true,canStageYard:true,spots:['Y1'],arrivals:arrival?[{appointmentId:appointment,placementId:placement,arrivalId,recordedAt:'2026-12-31T12:00:00Z'}]:[]}});
  if(path===prefix+'/operation-summary'||path===prefix+'/yard-summary'){
   const isYard=path.includes('yard-summary');return ok({id:grant,appointmentId:appointment,placementId:placement,arrivalId:arrival?arrivalId:null,expected:isYard?yardEvent:doorEvent,state:isYard?yard:door,assignedDoor:door==='scheduled'||door==='arrived'?null:'A',spot:yard==='scheduled'||yard==='arrived'?null:'Y1',parkingSeconds:null,dwellSeconds:null,serviceSeconds:null});
  }
  if(path===prefix+'/arrival'){
   assert.equal(body.appointmentId,appointment);assert.equal(body.expected,placement);arrivalAttempts++;
   if(arrivalAttempts===1){arrival=true;door=yard='arrived';doorEvent=yardEvent=arrivalId;throw Error('synthetic uncertain committed arrival');}
   assert.deepEqual(body,calls.find(c=>c[1]===prefix+'/arrival')[2]);return ok(record('arrival',body,arrivalId,true));
  }
  if(path===prefix+'/yard-operation'||path===prefix+'/operation'){
   const isYard=path.endsWith('/yard-operation');assert.equal(body.arrivalId,arrivalId);assert.equal(body.expected,isYard?yardEvent:doorEvent);assert.equal(body.appointmentId,appointment);
   const eventId=uid(50+calls.length);if(isYard){yard=body.stage;yardEvent=eventId;assert.equal(body.spot,'Y1');}else{door=body.stage;doorEvent=eventId;assert.equal(body.door,'A');}return ok(record('stage',body,eventId));
  }
  throw Error('Unexpected Dock API '+path);
 });
 await page.goto(base+'/logistics/warehousing');await page.evaluate(()=>window.setUser('operator','employee',{internal_access_route:'operations',logistics_role:'warehouse_operator'}));
 await page.locator('#warehouse-views-hubOperations').click();const h=page.locator('.hub-trial');const details=h.locator('details').filter({hasText:'Dock schedule'});await details.locator('summary').click();await details.getByRole('button',{name:'Operator',exact:true}).click();
 await details.locator('select[name=grant]').selectOption(grant);await details.getByRole('button',{name:'Physical operations',exact:true}).click();
 const panel=details.getByRole('region',{name:'Physical operations'});await panel.getByText('Scheduled only',{exact:true}).first().waitFor();
 assert.ok(!calls.some(c=>c[1]===prefix+'/arrival'));await panel.getByRole('button',{name:'Record observed arrival'}).click();
 const retry=panel.getByRole('button',{name:'Retry the same operation'});await retry.waitFor();assert.ok(await details.locator('select[name=grant]').isDisabled());await retry.click();
 await panel.getByText(/Staff-attested evidence.*Arrived/).waitFor();await panel.getByLabel('Provisioned yard spot').selectOption('Y1');
 await panel.getByRole('button',{name:'Assign yard spot',exact:true}).click();await panel.getByRole('button',{name:'Record parked',exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:'Assign booked door',exact:true}).count(),0);
 await panel.getByRole('button',{name:'Record parked',exact:true}).click();await panel.getByRole('button',{name:'Record spot cleared',exact:true}).click();
 for(const action of ['Assign booked door','At door','Start service','Complete service','Record departure'])await panel.getByRole('button',{name:action,exact:true}).click();
 await panel.getByRole('button',{name:'Close',exact:true}).click();assert.equal(await panel.count(),0);assert.equal(await details.locator('select[name=grant]').isDisabled(),false);
 assert.deepEqual(calls.filter(c=>c[1]===prefix+'/operation'||c[1]===prefix+'/yard-operation').map(c=>c[2].stage),['spot_assigned','parked','spot_cleared','door_assigned','at_door','in_progress','completed','departed']);
 assert.equal(arrivalAttempts,2);operationalOnly(calls);assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await close(f);}
});


test('canonical marketplace detail uses HTG and directs Hub pickup and returns to authenticated live desk, without generic controls',{timeout:90000},async()=>{
 const f=await fixture({hub:true});const {page,origin}=f,calls=[];
 const canonical=uid(80),standard=uid(81);let retailReceived=false;
 try{await page.exposeFunction('hubRequest',async(method,path,body,actor)=>{
  calls.push([method,path,body,actor]);
  if(path==='/carts/orders/'+canonical)return ok({order:{id:canonical,currency_code:'HTG',hub_marketplace_order_id:order,status:'processing',total_cents:5125,subtotal_cents:5000,tax_cents:125,shipping_cents:0,fulfillment_method:'pickup',pickup_code:'STALE-PRIVATE-CODE'},items:[{id:1,product_name:'Fixture Soap',quantity:10,unit_price_cents:500,total_price_cents:5000}],fulfillment:{status:'none'},payment:null,delays:[],cashback:null});
  if(path==='/carts/orders/'+standard){
    const received=retailReceived?1:0,receivedAt=retailReceived?'2026-12-31T12:00:00Z':null;
    const item={id:2,product_name:'Fixture Widget',quantity:1,unit_price_cents:2500,total_price_cents:2500,returnable_quantity:received,received_quantity:received,fulfilled_quantity:1,suborder_id:7,seller_business_id:7};
    return ok({order:{id:standard,currency_code:'USD',status:retailReceived?'completed':'processing',total_cents:2500,subtotal_cents:2500,tax_cents:0,shipping_cents:0,fulfillment_method:'pickup',delivered_at:receivedAt},items:[item],
      suborders:[{id:7,seller_name:'Fixture seller',status:retailReceived?'completed':'processing',fulfillment_state:retailReceived?'received':'shipping',items:[item],shipments:[{id:uid(82),method:'pickup',received_at:receivedAt,pickup_code:retailReceived?null:'123456'}]}],
      fulfillment:{status:'full'},payment:{status:'succeeded',currency:'USD',amount_cents:2500},delays:[],cashback:null});
  }
  if(path==='/orders/'+standard+'/return')return ok([]);
  if(path==='/logistics/hub-commerce/orders')return ok([{id:order,quantity:10,product_name:'Fixture Soap',station_name:'Fixture Station',state:'at_station',total_minor:'5125',mine:true,shipment_id:parcel,expires_at:new Date(Date.now()+3600000).toISOString()}]);
  throw Error('Unexpected endpoint '+path);
 });
 await page.goto(origin+'/marketplace/orders/'+canonical);await page.getByRole('heading',{name:'Hub Station order record'}).waitFor();
 const main=page.locator('main');assert.match(await main.innerText(),/HTG[\s\u00a0]*51\.25/);assert.ok(!(await main.innerText()).includes('$51.25'));assert.ok(!(await main.innerText()).includes('STALE-PRIVATE-CODE'));
 assert.equal(await main.getByRole('button',{name:/confirm delivery|request (?:a )?return/i}).count(),0);assert.equal(await main.getByText(/payment reference/i).count(),0);assert.ok(!calls.some(c=>c[1].includes('/return')));
 await main.getByRole('link',{name:'Open Hub Orders'}).click();await page.getByRole('region',{name:'Hub orders'}).getByRole('heading',{name:'Fixture Soap × 10'}).waitFor();assert.match(page.url(),/\/products\?hubOrders=1/);
 await page.goto(origin+'/marketplace/orders/'+standard);await page.getByText('Fixture Widget',{exact:true}).waitFor();
 assert.match(await page.locator('main').innerText(),/\$25\.00/);
 // Retail pickup is not buyer-confirmable: merchant PIN verification is
 // the original proof authority. Prepared stock is not received stock.
 assert.equal(await page.getByRole('button',{name:/confirm delivery|confirm receipt/i}).count(),0);
 assert.equal(await page.getByRole('button',{name:/request (?:a )?return/i}).count(),0);
 assert.ok(await page.getByText('123456',{exact:true}).count());
 assert.ok(calls.some(c=>c[1]==='/orders/'+standard+'/return'));
 retailReceived=true;await page.reload();await page.getByRole('button',{name:/request (?:a )?return/i}).waitFor();
 assert.equal(await page.getByRole('button',{name:/confirm delivery|confirm receipt/i}).count(),0);
 assert.equal(await page.getByText('123456',{exact:true}).count(),0);
 assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);assert.ok(!calls.some(c=>c[0]==='POST'));
 }finally{await close(f);}
});


test('Hub buyer cancel is explicit and current-evidence gated, reconciles uncertain outcome, and never offers cancellation to another actor',{timeout:90000},async()=>{
 const f=await fixture({hub:true});const {page,origin}=f,calls=[];const first=uid(91),second=uid(92),blocked=uid(93),other=uid(94);
 const make=(id,name,mine,can_cancel_request)=>({id,product_name:name,quantity:1,total_minor:'500',station_name:'Fixture Station',state:'requested',mine,can_cancel_request});
 const rows=[make(first,'Cancellable request',true,true),make(second,'Uncertain committed request',true,true),make(blocked,'Allocation proof exists',true,false),make(other,'Other actor request',false,true)];
 try{await page.exposeFunction('hubRequest',async(method,path,body,actor)=>{calls.push([method,path,body,actor]);
  if(method==='GET'&&path==='/logistics/hub-commerce/orders')return ok(rows);
  if(method==='POST'&&path.endsWith('/cancel')){assert.deepEqual(body,{confirmed:true});const row=rows.find(r=>path.endsWith('/'+r.id+'/cancel'));assert.ok(row.mine&&row.can_cancel_request);row.state='cancelled';row.can_cancel_request=false;if(row.id===second)throw Error('synthetic committed response lost');return ok({id:row.id,state:'cancelled'});}
  throw Error('Unexpected cancellation endpoint '+path);
 });await page.goto(origin+'/products?hubOrders=1');const desk=page.getByRole('region',{name:'Hub orders'});
 const card=name=>desk.locator('article').filter({has:page.getByRole('heading',{name:name+' × 1',exact:true})});
 await card('Cancellable request').waitFor();assert.equal(await card('Allocation proof exists').getByRole('button',{name:'Cancel order request'}).count(),0);assert.equal(await card('Other actor request').getByRole('button',{name:'Cancel order request'}).count(),0);
 const c1=card('Cancellable request'),button=c1.getByRole('button',{name:'Cancel order request'});assert.ok(await button.isDisabled());assert.equal(calls.filter(c=>c[0]==='POST').length,0);await c1.getByRole('checkbox').check();await button.click();await button.waitFor({state:'hidden'});assert.match(await c1.innerText(),/Cancelled/i);
 const c2=card('Uncertain committed request'),b2=c2.getByRole('button',{name:'Cancel order request'});await c2.getByRole('checkbox').check();await b2.click();await desk.getByRole('alert').waitFor();await b2.waitFor({state:'hidden'});assert.match(await c2.innerText(),/Cancelled/i);
 assert.deepEqual(calls.filter(c=>c[0]==='POST').map(c=>c[1]),['/logistics/hub-commerce/orders/'+first+'/cancel','/logistics/hub-commerce/orders/'+second+'/cancel']);operationalOnly(calls);assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await close(f);}
});

test('ordinary retail variant opens approved separate HTG Mail Station checkout without cart writes',{timeout:90000},async()=>{
 const f=await fixture({hub:true});const {page,origin}=f,calls=[];
 const variant=uid(62), bridge=uid(63), hubProduct=uid(64), retailProduct=uid(11);
 const approved={retailSourceProductId:retailProduct,retailVariantId:variant,retailBridgeId:bridge,productId:hubProduct,productName:'Separate Hub offer',currency:'HTG',quantity:1,stations:[{id:station,name:'Fixture Station'}],mailBoxStation:{stationId:station,name:'Fixture Station',revision:7}};
 try{
  await page.exposeFunction('hubRequest',async(method,path,body)=>{
   calls.push([method,path,body]);
   if(path.includes('/retail/')&&path.endsWith('/options'))return ok(approved);
   if(path.endsWith('/stations'))return ok(approved.stations);
   if(path.endsWith('/quote'))return ok({...approved,offerId:offer,stationId:station,stationName:'Fixture Station',unitMinor:500,subtotalMinor:500,taxMinor:0,totalMinor:500,mailBoxPickup:body.mailBoxPickup,mailBoxRevision:body.mailBoxRevision});
   if(method==='POST'&&path.endsWith('/orders'))return ok({id:order,state:'requested'});
   if(method==='GET'&&path.endsWith('/orders'))return ok([]);
   throw Error('Unexpected endpoint '+path);
  });
  await page.setViewportSize({width:390,height:844});await page.goto(origin+'/products');
  await page.getByRole('heading',{name:'Fixture Drill',exact:true}).waitFor();
  await page.evaluate(({variant})=>{window.fixtureRetailVariant={source:'business',business_product_id:window.fixtureUuid(65),business_variant_selection_required:true,business_variants:[{variantId:variant,variantLabel:'Fixture size',variantSku:'X',unitPriceCents:1299,available:0}]};},{variant});
  await page.getByRole('button',{name:'View Fixture Drill',exact:true}).click();
  const detail=page.getByRole('dialog',{name:'Fixture Drill',exact:true});await detail.locator('select').selectOption(variant);
  await detail.getByRole('button',{name:'Haiti Station checkout (HTG)'}).click();
  const checkout=page.getByRole('region',{name:'Station checkout (HTG)'});await checkout.getByText('Separate Hub offer',{exact:true}).waitFor();
  await checkout.getByLabel(/Use my Mail Box Station/).check();
  await checkout.getByRole('button',{name:'Review exact quote'}).click();
  await checkout.getByText(/5[.,]00/).waitFor();
  await checkout.getByRole('checkbox').last().check();
  await checkout.getByRole('button',{name:'Confirm order request (no charge yet)'}).click();
  await checkout.getByRole('status').waitFor();
  const quote=calls.find(c=>c[1].endsWith('/quote'))[2],request=calls.find(c=>c[0]==='POST'&&c[1].endsWith('/orders'))[2];
  for(const body of [quote,request])assert.deepEqual({productId:body.productId,retailSourceProductId:body.retailSourceProductId,retailVariantId:body.retailVariantId,retailBridgeId:body.retailBridgeId,mailBoxPickup:body.mailBoxPickup,mailBoxRevision:body.mailBoxRevision},{productId:hubProduct,retailSourceProductId:retailProduct,retailVariantId:variant,retailBridgeId:bridge,mailBoxPickup:true,mailBoxRevision:7});
  assert.equal(request.totalMinor,500);assert.deepEqual(await page.evaluate(()=>window.reads.find(r=>r.path.includes('/retail/')).query),{variantId:variant,quantity:'1'});assert.equal(await checkout.getByRole('button',{name:/add.*basket/i}).count(),0);assert.deepEqual(await page.evaluate(()=>window.writes.filter(w=>w.url.startsWith('/carts'))),[]);await noOverflow(page);
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await close(f);}
});

test('pallet inspection requires explicit disposition, quarantines damage and retries the same operation',{timeout:90000},async()=>{
 const f=await warehouseFixture({hub:true});const {page,base}=f,calls=[];
 const prefix='/logistics/hub-operations/operator',sku=uid(70),receiving=uid(71),stock=uid(72),qa=uid(73);
 const line={sku_id:sku,bin_id:receiving,bucket:'receiving',on_hand:'2',available:'0',lpn_id:uid(74),lpn:'PALLET-A',position_event:uid(75),line_id:uid(76)};
 try{
  await page.exposeFunction('hubRequest',async(method,path,body)=>{
   if(path==='/logistics/hub-operations/merchant')return ok({sites:[]});
   if(path==='/logistics/hub-operations/onboarding')return ok({businesses:[],warehouses:[],requests:[]});
   if(path==='/logistics/hub-commerce/orders')return ok([]);
   if(path===prefix)return ok({sites:[{id:site,business_name:'Synthetic workshop',warehouse_name:'Synthetic warehouse'}]});
   if(path===prefix+'/'+site)return ok({site,rates:[],rentals:[],recipes:[],jobs:[],batches:[],items:[{id:sku,barcode:'Fixture',base_uom:'EA'}],
    bins:[{id:stock,bucket:'stock',code:'Sellable'},{id:qa,bucket:'quarantine',code:'Hold'}],
    stock:calls.length>1?[]:[line,{...line,line_id:uid(77)},{...line,lpn:'PALLET-B',lpn_id:uid(78),position_event:uid(79),line_id:uid(80),receipt_outcome:'exact'}],
    inbound:[{id:uid(81),code:'Inbound',window_id:uid(82),grant_id:uid(83),appointment_id:uid(84),last_receipt:uid(85),lines:[{sku_id:sku,expected:3,received:2}],variance:'short',can_reconcile:false}]});
   if(path===prefix+'/'+site+'/commands'&&method==='POST'){
    calls.push(body);
    if(calls.length===1)throw Error('synthetic lost confirmation');
    return ok({id:uid(86),replayed:true});
   }
   throw Error('Unexpected receiving path '+path);
  });
  await page.goto(base+'/logistics/warehousing');
  await page.evaluate(()=>window.setUser('operator','employee',{internal_access_route:'operations',logistics_role:'warehouse_operator'}));
  await page.locator('#warehouse-views-hubOperations').click();
  const h=page.locator('.hub-trial');
  await h.getByRole('button',{name:'Operator',exact:true}).click();
  await h.getByRole('button',{name:'Receiving',exact:true}).click();
  await h.getByText(/An authorized reviewer/).waitFor();
  const forms=h.locator('form:has(select[name=reason])'),pending=forms.first(),ready=forms.last();
  assert.equal(await forms.count(),2);
  assert.equal(await pending.locator('option[value=passed]').count(),0);
  assert.ok(await ready.locator('button').isDisabled());
  await ready.locator('select[name=reason]').selectOption('passed');
  await ready.locator('select[name=bin]').selectOption(stock);
  await ready.locator('select[name=reason]').selectOption('damaged');
  assert.equal(await ready.locator('select[name=bin]').inputValue(),'');
  assert.equal(await ready.locator('option[value="'+stock+'"]').count(),0);
  await pending.locator('select[name=reason]').selectOption('damaged');
  await pending.locator('select[name=bin]').selectOption(qa);
  await pending.locator('button').click();
  await h.getByRole('button',{name:'Retry same request'}).click();
  await forms.first().waitFor({state:'detached'});
  assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
  assert.equal(calls[0].kind,'putaway');
  assert.deepEqual(calls[0].input,{lpnId:line.lpn_id,positionEvent:line.position_event,fromBin:receiving,toBin:qa,reason:'damaged'});
  assert.deepEqual(f.errors,[]);assert.deepEqual(f.unexpected,[]);
 }finally{await close(f);}
});
