'use strict';
// Actual restricted operational production, commerce and finance on a
// uniquely disposable migrated PostgreSQL database. Upstream source allocation,
// rate approval, job authorization and provisioned roles are synthetic fixture
// premises; no finished output/QA, payment or material proof is fabricated.
jest.unmock('pg');jest.unmock('../db');jest.unmock('../utils/transaction');
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const crypto=require('crypto');
const fs=require('node:fs');const path=require('node:path');
const url=process.env.HUB_COMPOSED_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(process.env.NODE_ENV!=='test'||u.search||u.hash||!['postgres:','postgresql:'].includes(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/hub_composed_test')throw Error('Disposable local hub_composed_test required');process.env.DATABASE_URL=url;}
else if(process.env.HUB_COMPOSED_REQUIRE_DB_TESTS==='true')throw Error('Hub composed isolated database URL required');
(url?describe:describe.skip)('Composed Hub production, commerce and finance on native PostgreSQL',()=>{
 let roleEnabled=false,opsRoles=false,merchantRuntime,operatorRuntime;let pool,credit,finance,access,tx,admin,buyer,merchant,operator,business,operatorBusiness,site,station,product,offer,partner,shipment,rentalPartner,tenant,client,warehouse,svc,plan,variant,sku,stockBin,binPath,lpnCode,reviewer,marketId,orderId,worker,job,sourceOrder,rawSku,rawProduct,rawVariant;
 const oldEnv={};const set=(k,v)=>{oldEnv[k]=process.env[k];process.env[k]=v;};
 const id=()=>crypto.randomUUID();
 const row=async(sql,params=[])=>{const {rows}=await pool.query(sql,params);return rows[0];};
 async function user(role='customer'){const uid=id();await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,country,didit_status,didit_verified_at,didit_document_country) VALUES($1,$2,'synthetic-unusable','Hub','Fixture',$3,true,'HT','verified',NOW(),'HT')",[uid,uid+'@example.invalid',role]);return uid;}
 beforeAll(async()=>{
  pool=require('../db');const actual=await row('SELECT current_database() AS name');expect(actual.name).toBe('hub_composed_test');
  credit=require('../services/oxsteedCreditService');finance=require('../services/hubFinanceService');access=require('../services/access/featureRegistry');
  const {withTransaction}=require('../utils/transaction');tx=(fn,args)=>withTransaction(pool,db=>fn(db,args),'hub_finance_native');
  set('OXSTEED_HUB_OPERATIONS_ENABLED','true');set('WMS_RUNTIME_ENABLED','true');set('OXSTEED_HUB_TRIAL','false');set('OXSTEED_HUB_COMMERCE_ENABLED','true');
  admin=await user('admin');buyer=await user();merchant=await user();operator=await user();reviewer=await user();worker=await user('helper');
  await pool.query("INSERT INTO feature_flags(key,is_enabled) VALUES('oxsteed_credit_enabled',true) ON CONFLICT(key) DO UPDATE SET is_enabled=true");
  await pool.query("INSERT INTO platform_features(key,sector,access_level,requires_license) VALUES('creditWallet','money','public',false) ON CONFLICT(key) DO UPDATE SET access_level='public'");
  await pool.query("UPDATE platform_sectors SET access_level='public' WHERE key='oxsteed_credit'");
  await pool.query("UPDATE platform_feature_countries SET countries='{}' WHERE feature_key='creditWallet'");
  for(const actor of [buyer,merchant])await pool.query("INSERT INTO platform_feature_grants(feature_key,user_id,source,granted_by,expires_at) VALUES('creditWallet',$1,'admin',$2,NOW()+INTERVAL '1 day')",[actor,admin]);
  access.invalidate();await access.getRegistry();
  business=(await row("INSERT INTO businesses(user_id,business_name) VALUES($1,'Fixture Seller') RETURNING id",[merchant])).id;
  operatorBusiness=(await row("INSERT INTO businesses(user_id,business_name) VALUES($1,'Fixture Operator') RETURNING id",[operator])).id;
  partner=(await row("INSERT INTO oxsteed_credit_partners(restaurant_id,business_id,status,settlement_currency_code,created_by) VALUES(NULL,$1,'active','HTG',$2) RETURNING id",[business,admin])).id;
  await pool.query("INSERT INTO oxsteed_credit_partner_agreements(partner_id,version,status,starts_at,allowed_order_types,allowed_categories,requires_customer_entitlement,created_by,approved_by) VALUES($1,1,'active',NOW()-INTERVAL '1 day','{products}','{}',false,$2,$2)",[partner,admin]);
  await pool.query("INSERT INTO credit_participants(partner_id,participant_type,business_id,status,didit_verified,didit_verified_at,allowed_surfaces) VALUES($1,'product_seller',$2,'active',true,NOW(),'{products}')",[partner,business]);
  rentalPartner=(await row("INSERT INTO oxsteed_credit_partners(restaurant_id,business_id,status,settlement_currency_code,created_by) VALUES(NULL,$1,'active','HTG',$2) RETURNING id",[operatorBusiness,admin])).id;
  await pool.query("INSERT INTO oxsteed_credit_partner_agreements(partner_id,version,status,starts_at,allowed_order_types,allowed_categories,requires_customer_entitlement,created_by,approved_by) VALUES($1,1,'active',NOW()-INTERVAL '1 day','{rentals}','{}',false,$2,$2)",[rentalPartner,admin]);
  await pool.query("INSERT INTO credit_participants(partner_id,participant_type,business_id,status,didit_verified,didit_verified_at,allowed_surfaces) VALUES($1,'rental_seller',$2,'active',true,NOW(),'{rentals}')",[rentalPartner,operatorBusiness]);
  await credit.loadCustomerCredit({customerId:merchant,amountCents:100000,currencyCode:'HTG',idempotencyKey:'hub-fixture-rental-load-'+merchant,actorUserId:admin,reason:'Disposable native fixture',referenceType:'test_seed',referenceId:merchant});
  await credit.loadCustomerCredit({customerId:buyer,amountCents:100000,currencyCode:'HTG',idempotencyKey:'hub-fixture-load-'+buyer,actorUserId:admin,reason:'Disposable native fixture',referenceType:'test_seed',referenceId:buyer});
  warehouse=(await row("INSERT INTO warehouses(code,name,country) VALUES($1,'Synthetic Hub','HT') RETURNING id",[id()])).id;
  tenant=(await row("INSERT INTO wms_tenants(operator_business_id) VALUES($1) RETURNING id",[operatorBusiness])).id;
  client=(await row("INSERT INTO wms_clients(tenant_id,owner_kind,business_id) VALUES($1,'merchant',$2) RETURNING id",[tenant,business])).id;
  site=(await row('INSERT INTO wms_custodies(tenant_id,client_id,warehouse_id) VALUES($1,$2,$3) RETURNING id',[tenant,client,warehouse])).id;
  await pool.query('INSERT INTO wms_portal_grants(custody_id,user_id,can_request,can_read_charges) VALUES($1,$2,true,true)',[site,merchant]);
  await pool.query('INSERT INTO hub_ops_sites(custody_id,enabled,approved_by,approved_at) VALUES($1,true,$2,NOW())',[site,admin]);
  station=(await row("INSERT INTO credit_stations(owner_user_id,name,country_code,status,latitude,longitude,training_completed_at,identity_verified_at) VALUES($1,'Synthetic Station','HT','active',18.5,-72.3,NOW(),NOW()) RETURNING id",[operator])).id;
  await pool.query('INSERT INTO hub_commerce_sites(custody_id,origin_station_id,enabled,approved_by,approved_at) VALUES($1,$2,true,$3,NOW())',[site,station,admin]);

  await pool.query("UPDATE businesses SET tca_registered=false WHERE id=$1",[business]);
  await pool.query("INSERT INTO hub_commerce_destinations(custody_id,station_id,enabled,shelf_capacity) VALUES($1,$2,true,2)",[site,station]);
  await pool.query("INSERT INTO wms_assignments(custody_id,user_id,can_review,can_configure) VALUES($1,$2,true,true)",[site,operator]);
  await pool.query("INSERT INTO wms_dispatch_grants VALUES($1,$2,true,true,true)",[site,operator]);
  await pool.query("INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick) VALUES($1,1,'FIFO',false,false)",[site]);
  product=(await row("INSERT INTO business_products(business_id,name,sku,price_cents,is_active) VALUES($1,'Synthetic soap','SOAP-PRODUCT',500,true) RETURNING id",[business])).id;
  variant=(await row("INSERT INTO business_product_variants(product_id,variant_name,sku) VALUES($1,'Bar','SOAP-BAR') RETURNING id",[product])).id;
  await pool.query("INSERT INTO wms_commerce_grants VALUES($1,$2,true)",[site,merchant]);
  await pool.query("INSERT INTO wms_commerce_hold_grants VALUES($1,$2,true)",[site,operator]);
  const floor=require('../services/warehouseCustodyService'), op={userId:operator,country:'HT'};
  const command=v=>floor.post(pool,op,site,{requestId:id(),...v});
  await command({kind:'zone',code:'Z'});
  const zone=(await row('SELECT id FROM wms_zones WHERE custody_id=$1',[site])).id;
  for(const [code,bucket] of [['IN','receiving'],['S','stock'],['QA','quarantine'],['OUT','staging']])await command({kind:'bin',zoneId:zone,code,bucket,aisle:'A',rack:'R',level:'1',coldChain:false,fastPick:false});
  const bins=(await pool.query('SELECT id,code FROM wms_bins WHERE custody_id=$1',[site])).rows;
  stockBin=bins.find(b=>b.code==='S').id;binPath='Z|A|R|1|OUT';
  await command({kind:'sku',sku:null,barcode:'0009',variantId:variant,baseUom:'EA',lengthMm:'1',widthMm:'1',heightMm:'1',weightG:'1',trackLot:true,trackExpiry:false,trackSerial:false,conversions:[]});
  sku=(await row('SELECT id FROM wms_custody_items WHERE custody_id=$1 AND variant_id=$2',[site,variant])).id;
  // Starting material SKU is distinct from the manufactured bar. No
  // finished-bar receipt, plan, QA release or output is inserted by setup.
  rawProduct=(await row("INSERT INTO business_products(business_id,name,sku,price_cents,is_active) VALUES($1,'Raw soap base','RAW-PRODUCT',20,true) RETURNING id",[business])).id;
  rawVariant=(await row("INSERT INTO business_product_variants(product_id,variant_name,sku) VALUES($1,'Base','RAW-BAR') RETURNING id",[rawProduct])).id;
  await command({kind:'sku',sku:null,barcode:'0008',variantId:rawVariant,baseUom:'EA',lengthMm:'1',widthMm:'1',heightMm:'1',weightG:'1',trackLot:true,trackExpiry:false,trackSerial:false,conversions:[]});
  rawSku=(await row('SELECT id FROM wms_custody_items WHERE custody_id=$1 AND variant_id=$2',[site,rawVariant])).id;
  await pool.query("INSERT INTO wms_assignments(custody_id,user_id,can_review,can_configure) VALUES($1,$2,true,false)",[site,reviewer]);
  await pool.query("INSERT INTO wms_assembly_grants(custody_id,user_id,actor_mode,can_draft_bom,can_plan_batch) VALUES($1,$2,'merchant',true,true)",[site,merchant]);
  await pool.query("INSERT INTO wms_assembly_grants(custody_id,user_id,actor_mode,can_approve_bom,can_issue_batch,can_record_output,can_review_quality,can_release_output) VALUES($1,$2,'operator',true,true,true,false,false),($1,$3,'operator',false,false,false,true,true)",[site,operator,reviewer]);
  const pallet=id(),workstation=id(),rate=id();
  await pool.query("INSERT INTO wms_capacity_resources(id,tenant_id,warehouse_id,kind,total_units) VALUES($1,$2,$3,'pallet',1),($4,$2,$3,'workstation',1)",[pallet,tenant,warehouse,workstation]);
  await pool.query("INSERT INTO wms_capacity_entitlements(resource_id,tenant_id,client_id,custody_id,warehouse_id,active,can_reserve,can_cancel) VALUES($1,$2,$3,$4,$5,true,true,true),($6,$2,$3,$4,$5,true,true,true)",[pallet,tenant,client,site,warehouse,workstation]);
  await pool.query("INSERT INTO wms_capacity_operator_grants(custody_id,user_id,can_confirm,can_occupy,can_cancel,can_release,can_expire) VALUES($1,$2,true,true,true,true,true)",[site,operator]);
  const seed=async fn=>{const db=await pool.connect();try{await db.query('BEGIN');await db.query('SET LOCAL session_replication_role=replica');await fn(db);await db.query('COMMIT');}catch(e){await db.query('ROLLBACK');throw e;}finally{db.release();}};
  // Synthetic already-reviewed rate card with historical effective date;
  // actual reservation quote, funding and transition run normally.
  const pricing=await row("SELECT id,version FROM pricing_rules WHERE channel='logistics' AND status='active' ORDER BY version DESC LIMIT 1");
  await seed(async db=>{
   await db.query("INSERT INTO wms_rate_drafts(id,custody_id,request_id,created_by,country,currency,decimals,valid_from,valid_until,receive_lpn,putaway_lpn,pick_unit,pack_order,ship_order,on_hand_lpn_day,created_at) VALUES($1,$2,$3,$4,'HT','HTG',2,current_date-2,current_date+3,0,0,0,0,0,0,now()-interval '3 days')",[rate,site,id(),admin]);
   await db.query("INSERT INTO wms_capacity_rate_terms(draft_id,custody_id,resource_id,created_by,unit_minor,period_seconds) VALUES($1,$2,$3,$4,200,3600),($1,$2,$5,$4,300,3600)",[rate,site,pallet,admin,workstation]);
   await db.query("INSERT INTO wms_rate_cards(draft_id,custody_id,version,approval_id,approved_by,pricing_rule_id,pricing_rule_version,registry_version,approved_at) VALUES($1,$2,1,$3,$4,$5,$6,1,now()-interval '3 days')",[rate,site,id(),reviewer,pricing?.id||1,pricing?.version||1]);
  });
  // Separate approved restricted operational roles in this disposable DB.
  const opsSql=fs.readFileSync(path.join(__dirname,'../staging/wms/hub-operations-runtime-roles.sql'),'utf8');
  let provision=opsSql;
  for(const role of ['oxsteed_hub_merchant','oxsteed_hub_operator']){
    const exists=await row('SELECT rolcanlogin,rolpassword FROM pg_authid WHERE rolname=$1',[role]);
    if(exists){expect(exists).toMatchObject({rolcanlogin:false,rolpassword:null});provision=provision.replace(new RegExp('CREATE ROLE '+role+'[^;]+;'),'');}
  }
  await pool.query(provision);
  const merchantPassword=crypto.randomBytes(32).toString('hex'),operatorPassword=crypto.randomBytes(32).toString('hex');
  await pool.query(`SET password_encryption='scram-sha-256'; ALTER ROLE oxsteed_hub_merchant LOGIN PASSWORD '${merchantPassword}'; ALTER ROLE oxsteed_hub_operator LOGIN PASSWORD '${operatorPassword}'`);opsRoles=true;
  const mUrl=new URL(url),oUrl=new URL(url);mUrl.username='oxsteed_hub_merchant';mUrl.password=merchantPassword;oUrl.username='oxsteed_hub_operator';oUrl.password=operatorPassword;
  set('HUB_MERCHANT_DATABASE_URL',mUrl.toString());set('HUB_OPERATOR_DATABASE_URL',oUrl.toString());
  const ops=require('../services/hubOperationsService'),rt=require('../services/hubOperationsRuntime');
  merchantRuntime=rt.runtime('merchant');operatorRuntime=rt.runtime('operator');
  const send=(user,kind,input,requestId=id())=>ops.execute(ops.roleFor(kind)==='merchant'?merchantRuntime:operatorRuntime,{userId:user,country:'HT'},site,{kind,input,requestId});
  const view=user=>ops.workspace(user===merchant?merchantRuntime:operatorRuntime,{userId:user,country:'HT'},site,user===merchant?'merchant':'operator');
  const n=Date.now()-30000,iso=t=>new Date(t).toISOString();
  const rent=(resourceId,acceptedMinor)=>send(merchant,'rent',{resourceId,acceptedMinor,rateDraftId:rate,units:'1',startsAt:iso(n),endsAt:iso(n+3600000)});
  const slot=await rent(pallet,'200'),bench=await rent(workstation,'300');
  for(const [r,amount] of [[slot,'200'],[bench,'300']]){
    await expect(send(operator,'confirm',{reservationId:r.id})).rejects.toMatchObject({code:'hub_funding_required'});
    await tx(finance.fundRental,{reservationId:r.id,actorUserId:merchant,acceptedMinor:amount,currency:'HTG'});
    await send(operator,'confirm',{reservationId:r.id});await send(operator,'occupy',{reservationId:r.id});
  }
  // Source merchant order: upstream supplier allocation and physical
  // delivery are synthetic facts, but source purchase uses real Credit.
  const supplier=await user(),supplierBusiness=(await row("INSERT INTO businesses(user_id,business_name) VALUES($1,'Synthetic Raw Supplier') RETURNING id",[supplier])).id;
  const sourcePartner=(await row("INSERT INTO oxsteed_credit_partners(restaurant_id,business_id,status,settlement_currency_code,created_by) VALUES(NULL,$1,'active','HTG',$2) RETURNING id",[supplierBusiness,admin])).id;
  await pool.query("INSERT INTO oxsteed_credit_partner_agreements(partner_id,version,status,starts_at,allowed_order_types,allowed_categories,requires_customer_entitlement,created_by,approved_by) VALUES($1,1,'active',NOW()-INTERVAL '1 day','{products}','{}',false,$2,$2)",[sourcePartner,admin]);
  await pool.query("INSERT INTO credit_participants(partner_id,participant_type,business_id,status,didit_verified,didit_verified_at,allowed_surfaces) VALUES($1,'product_seller',$2,'active',true,NOW(),'{products}')",[sourcePartner,supplierBusiness]);
  const sourceClient=(await row("INSERT INTO wms_clients(tenant_id,owner_kind,business_id) VALUES($1,'merchant',$2) RETURNING id",[tenant,supplierBusiness])).id;
  const sourceSite=(await row('INSERT INTO wms_custodies(tenant_id,client_id,warehouse_id) VALUES($1,$2,$3) RETURNING id',[tenant,sourceClient,warehouse])).id;
  await pool.query('INSERT INTO hub_ops_sites(custody_id,enabled,approved_by,approved_at) VALUES($1,true,$2,NOW())',[sourceSite,admin]);
  await pool.query('INSERT INTO hub_commerce_sites(custody_id,origin_station_id,enabled,approved_by,approved_at) VALUES($1,$2,true,$3,NOW())',[sourceSite,station,admin]);
  const sourceProduct=(await row("INSERT INTO marketplace_products(source,name,price_cents,currency) VALUES('internal','Synthetic Base Supply',20,'HTG') RETURNING id")).id;
  const sourceOffer=id(),sourceBusinessProduct=id();sourceOrder=id();
  await seed(async db=>{
   await db.query("INSERT INTO wms_commerce_offers(id,business_product_id,revision,request_id,actor_id,currency,decimals,unit_minor) VALUES($1,$2,1,$3,$4,'HTG',2,20)",[sourceOffer,sourceBusinessProduct,id(),supplier]);
   await db.query("INSERT INTO hub_marketplace_listings(marketplace_product_id,custody_id,business_product_id,offer_id,plan_id,lot) VALUES($1,$2,$3,$4,$5,'RAW1')",[sourceProduct,sourceSite,sourceBusinessProduct,sourceOffer,id()]);
  });
  await pool.query("INSERT INTO hub_marketplace_orders(id,custody_id,buyer_user_id,seller_business_id,marketplace_product_id,offer_id,station_id,quantity,unit_minor,tax_minor,tax_snapshot,total_minor,expires_at,state,package_code) VALUES($1,$2,$3,$4,$5,$6,$7,100,20,0,'{}',2000,NOW()+INTERVAL '30 minutes','allocated','RAWBOX')",[sourceOrder,sourceSite,merchant,supplierBusiness,sourceProduct,sourceOffer,station]);
  const sourceMarket=(await row("INSERT INTO marketplace_orders(customer_id,total_cents,subtotal_cents,tax_cents,shipping_cents,currency_code,status,payment_method,fulfillment_method,tax_snapshot,hub_marketplace_order_id) VALUES($1,2000,2000,0,0,'HTG','pending','hub_credit_hold','pickup','{}',$2) RETURNING id",[merchant,sourceOrder])).id;
  await pool.query("INSERT INTO marketplace_order_items(order_id,product_id,quantity,unit_price_cents,total_price_cents) VALUES($1,$2,100,20,2000)",[sourceMarket,sourceProduct]);
  const sourceShipment=(await row("INSERT INTO logistics_shipments(tracking_code,sender_user_id,recipient_user_id,recipient_name,origin_station_id,dest_station_id,contents_category,weight_grams,currency,total_minor,payment_mode,escrow_state,status,pickup_code_hash,idempotency_key,hub_marketplace_order_id) VALUES($1,$2,$3,'Synthetic',$4,$4,'general',100,'HTG',0,'credit_escrow','held','at_dest_station','synthetic-not-usable',$5,$6) RETURNING id",[id().slice(0,20),supplier,merchant,station,id(),sourceOrder])).id;
  await pool.query('UPDATE hub_marketplace_orders SET canonical_marketplace_order_id=$2 WHERE id=$1',[sourceOrder,sourceMarket]);
  await tx(finance.holdOrder,{orderId:sourceOrder,custodyId:sourceSite,buyerUserId:merchant,expiresAt:new Date(Date.now()+3600000)});
  await pool.query("UPDATE hub_marketplace_orders SET state='at_station',shipment_id=$2 WHERE id=$1",[sourceOrder,sourceShipment]);
  await tx(async(db,args)=>{await finance.collectOrder(db,args);await db.query("UPDATE hub_marketplace_orders SET state='collected' WHERE id=$1",[sourceOrder]);
    for(const state of ['paid','processing','completed'])await db.query("UPDATE marketplace_orders SET status=$2 WHERE id=$1",[sourceMarket,state]);
    await db.query("UPDATE marketplace_orders SET delivered_at=NOW(),completed_at=NOW() WHERE id=$1",[sourceMarket]);
    await db.query("UPDATE logistics_shipments SET status='delivered',escrow_state='released',delivered_at=NOW() WHERE id=$1",[sourceShipment]);
  },{orderId:sourceOrder,custodyId:sourceSite,shipmentId:sourceShipment});
  // Actual ASN, source binding, Dock scheduling + arrival, inbound,
  // reconciliation, stock putaway, independent material allocation.
  const asn=await send(operator,'asn',{code:'SUPPLY',lines:[{skuId:rawSku,expected:'100',extra:'0',lot:'RAW1',expiry:null}]});
  const material=require('../services/hubMaterialProcurementService');
  await tx(material.bindSource,{custodyId:site,actorUserId:merchant,body:{orderId:sourceOrder,asnId:asn.id,skuId:rawSku,acceptedMinor:'2000',confirmed:true}});
  const staff=id(),carrier=id(),carrierUser=await user();const carrierBusiness=(await row("INSERT INTO businesses(user_id,business_name) VALUES($1,'Synthetic Carrier') RETURNING id",[carrierUser])).id;
  await pool.query("INSERT INTO dock_grants(id,custody_id,warehouse_id,user_id,mode,carrier_business_id,can_setup,active) VALUES($1,$2,$3,$4,'operator',NULL,true,true),($5,$2,$3,$6,'carrier',$7,false,true)",[staff,site,warehouse,operator,carrier,carrierUser,carrierBusiness]);
  await pool.query('INSERT INTO dock_facility_plan_grants VALUES($1,$2,$3,$4,true)',[staff,site,warehouse,operator]);
  await pool.query('INSERT INTO dock_gate_grants(grant_id,active,can_operate,can_stage_yard) VALUES($1,true,true,true)',[staff]);
  const dock=require('../services/dockScheduling'),gate=require('../services/dockGate'),opActor={userId:operator,country:'HT',mode:'operator'},carrierActor={userId:carrierUser,country:'HT',mode:'carrier'};
  const now=Date.now(),dockZone=new Date(now).getUTCHours()>=20?'Pacific/Honolulu':'UTC',day=iso(now).slice(0,10);
  await dock.execute(pool,opActor,staff,{kind:'publish',requestId:id(),revision:0,zone:dockZone,first:day,until:iso(now+864000000).slice(0,10),concurrent:1,labor:1,doors:[{code:'A',capabilities:['ambient']}],loads:[{code:'LIGHT',flow:'inbound',minutes:15,lead:0,workers:1,needs:['ambient']}],hours:[1,2,3,4,5,6,7].map(weekday=>({weekday,opens:0,closes:1440})),blackouts:[]});
  await pool.query("INSERT INTO dock_yard_spots(warehouse_id,code,active) VALUES($1,'Y1',true)",[warehouse]);
  const start=Math.ceil((now+60000)/900000)*900000;
  const window=await send(merchant,'window',{asnId:asn.id,startsAt:iso(start),endsAt:iso(start+3600000)});
  await send(operator,'invite',{windowId:window.id,grantId:carrier});
  const {slots}=await dock.slots(pool,carrierActor,carrier,{day,load:'LIGHT',appointmentId:null,windowId:window.id});
  const {planId:planDock,door,start:slotStart}=slots[0];
  const booking=await dock.execute(pool,carrierActor,carrier,{kind:'book',requestId:id(),day,load:'LIGHT',windowId:window.id,planId:planDock,door,start:slotStart});
  const receive={appointmentId:booking.appointmentId,palletId:slot.id,receipt:{lpn:'RAW-PALLET',reference:'RAWBOX',toBin:bins.find(b=>b.code==='IN').id,policyVersion:'1',lines:[{skuId:rawSku,quantity:'100',uom:'EA',lot:'RAW1',serial:null,expiry:null}]}};
  await expect(send(operator,'receive',receive)).rejects.toMatchObject({code:'hub_arrival'});
  const arrivalBody={requestId:id(),appointmentId:booking.appointmentId,expected:booking.eventId};
  const arrival=await gate.recordArrival(pool,opActor,staff,arrivalBody);
  expect((await gate.recordArrival(pool,opActor,staff,arrivalBody)).replay).toBe(true);
  const movement=async (routine,expected,stage,code)=>row(
    `SELECT * FROM public.${routine}($1,'HT','operator',$2,$3,$4,$5,$6,$7,$8)`,
    [operator,staff,id(),booking.appointmentId,arrival.eventId,expected,stage,code]);
  const yard=(prev,stage)=>movement('dock_record_yard',prev,stage,'Y1');
  const doorStep=(prev,stage,door='A')=>movement('dock_record_operation',prev,stage,door);
  const assigned=await yard(arrival.eventId,'spot_assigned');
  await expect(send(operator,'receive',receive)).rejects.toMatchObject({code:'hub_arrival'});
  const parked=await yard(assigned.event_id,'parked');
  await expect(doorStep(arrival.eventId,'door_assigned')).rejects.toBeTruthy();
  await yard(parked.event_id,'spot_cleared');
  await expect(doorStep(arrival.eventId,'door_assigned','WRONG')).rejects.toBeTruthy();
  const toDoor=await doorStep(arrival.eventId,'door_assigned');
  const atDoor=await doorStep(toDoor.event_id,'at_door');
  await expect(send(operator,'receive',receive)).rejects.toMatchObject({code:'hub_arrival'});
  const unloading=await doorStep(atDoor.event_id,'in_progress');
  await expect(send(operator,'receive',{...receive,palletId:bench.id})).rejects.toMatchObject({code:'hub_arrival'});
  await expect(send(buyer,'receive',receive)).rejects.toMatchObject({code:'hub_scope'});
  await pool.query('UPDATE dock_grants SET active=false WHERE id=$1',[carrier]);
  await expect(send(operator,'receive',receive)).rejects.toMatchObject({code:'hub_arrival'});
  await pool.query('UPDATE dock_grants SET active=true WHERE id=$1',[carrier]);
  const excessive={...receive,receipt:{...receive.receipt,lines:[{...receive.receipt.lines[0],quantity:'101'}]}};
  await expect(send(operator,'receive',excessive)).rejects.toBeTruthy();
  expect(await row('SELECT 1 FROM hub_ops_intakes WHERE appointment_id=$1',[booking.appointmentId])).toBeUndefined();
  const receiptKey=id();
  const receipts=await Promise.all([1,2].map(()=>send(operator,'receive',receive,receiptKey)));
  expect(receipts.filter(r=>r.replayed)).toHaveLength(1);
  const received=receipts[0];
  expect(receipts[1].id).toBe(received.id);
  await expect(send(operator,'receive',excessive,receiptKey)).rejects.toMatchObject({code:'hub_conflict'});
  const completed=await doorStep(unloading.event_id,'completed');
  await doorStep(completed.event_id,'departed');
  expect(await row('SELECT 1 FROM dock_door_claims WHERE arrival_id=$1',[arrival.eventId])).toBeUndefined();
  expect((await send(operator,'receive',receive,receiptKey)).replayed).toBe(true);
  await expect(send(operator,'receive',receive)).rejects.toMatchObject({code:'hub_arrival'});
  const desk=await view(operator);
  expect(desk.inbound.find(x=>x.id===asn.id)).toMatchObject({variance:'exact',can_reconcile:true});
  const line=desk.stock.find(x=>x.lpn_id===received.id);
  expect(line).toMatchObject({bucket:'receiving',receipt_outcome:null});
  const privateView=await view(merchant);
  expect(privateView.stock.find(x=>x.line_id===line.line_id)).toMatchObject({lpn_id:null,lpn:null,position_event:null,bin_id:null});
  await expect(ops.workspace(operatorRuntime,{userId:operator,country:'HT'},sourceSite,'operator')).rejects.toMatchObject({code:'hub_scope'});
  const put={lpnId:received.id,positionEvent:line.position_event,fromBin:bins.find(b=>b.code==='IN').id,toBin:stockBin,reason:'passed'};
  await expect(send(operator,'putaway',put)).rejects.toMatchObject({code:'hub_receipt_review'});
  await expect(send(operator,'putaway',{...put,reason:'damaged'})).rejects.toBeTruthy();
  expect((await view(operator)).stock.find(x=>x.lpn_id===received.id).available).toBe('0');
  await send(operator,'reconcile',{asnId:asn.id,lastReceipt:line.position_event,outcome:'exact'});
  expect((await view(operator)).stock.find(x=>x.line_id===line.line_id).receipt_outcome).toBe('exact');
  await tx(material.allocateReceipt,{custodyId:site,actorUserId:operator,body:{orderId:sourceOrder,lineId:line.line_id,packageCode:'RAWBOX',confirmed:true}});
  await send(operator,'putaway',put);
  // Synthetic accepted job assignment; real canonical labor hold and
  // capture after the actual issue/output, with job payment record.
  job=(await row("INSERT INTO jobs(client_id,assigned_helper_id,title,description,status) VALUES($1,$2,'Packaging','Synthetic authorized production work','in_progress') RETURNING id",[merchant,worker])).id;
  const workerPartner=(await row("INSERT INTO oxsteed_credit_partners(restaurant_id,status,settlement_currency_code,created_by) VALUES(NULL,'active','HTG',$1) RETURNING id",[admin])).id;
  await pool.query("INSERT INTO oxsteed_credit_partner_agreements(partner_id,version,status,starts_at,allowed_order_types,allowed_categories,requires_customer_entitlement,created_by,approved_by) VALUES($1,1,'active',NOW()-INTERVAL '1 day','{jobs}','{}',false,$2,$2)",[workerPartner,admin]);
  await pool.query("INSERT INTO credit_participants(partner_id,participant_type,user_id,status,didit_verified,didit_verified_at,allowed_surfaces) VALUES($1,'helper',$2,'active',true,NOW(),'{jobs}')",[workerPartner,worker]);
  const laborHold=await tx(async db=>(await require('../services/creditSpendAdapter').spendWithCreditInTransaction(db,{participantRef:{type:'helper',subjectId:worker},customerId:merchant,actorUserId:merchant,amountCents:1000,currency:'HTG',surface:'jobs',mode:'hold',orderType:'jobs',referenceType:'job_payment',referenceId:job,idempotencyKey:'composed-job-'+job,expiresAt:new Date(Date.now()+3600000)})).hold.hold,{});
  await pool.query("INSERT INTO job_credit_payments(job_id,customer_id,helper_id,credit_hold_id,amount_minor,currency,settlement_amount_minor,settlement_currency,status) VALUES($1,$2,$3,$4,1000,'HTG',1000,'HTG','held')",[job,merchant,worker,laborHold.id]);
  const recipe=await send(merchant,'recipe',{outputSkuId:sku,outputUnits:'100',components:[{skuId:rawSku,units:'100'}],checks:['weight','seal']});
  await send(operator,'approve',{draftId:recipe.id,version:'1'});
  plan=(await send(merchant,'plan',{bomDraftId:recipe.id,workstationReservationId:bench.id,batchCount:'1',inputs:[{lineId:line.line_id,units:'100'}],jobId:job})).id;
  await send(operator,'issue',{planId:plan});
  await send(operator,'output',{planId:plan,quarantineBinId:bins.find(b=>b.code==='QA').id,lines:[{units:'100',lot:'SOAP1',serial:null,expiry:null}]});
  expect((await view(reviewer)).batches.find(b=>b.id===plan).state).toBe('quarantine');
  expect((await view(reviewer)).stock.find(x=>x.sku_id===sku).available).toBe('0');
  const review={planId:plan,checks:['weight','seal'].map(checkCode=>({checkCode,passed:true}))};
  await expect(send(operator,'review',review)).rejects.toBeTruthy();
  await send(reviewer,'review',review);
  const positionEvent=(await view(reviewer)).batches.find(b=>b.id===plan).position_event;
  await send(reviewer,'qualityRelease',{planId:plan,positionEvent,destinationBinId:stockBin});
  expect((await view(merchant)).stock.find(x=>x.sku_id===sku).available).toBe('100');
  await tx(async db=>{
    const settled=await credit.captureCreditHoldInTransaction(db,{holdId:laborHold.id,amountCents:1000,currencyCode:'HTG',idempotencyKey:'composed-job-capture:'+job,actorType:'system',actorUserId:null,orderType:'jobs',referenceType:'job_payment',referenceId:job});
    expect(settled.transaction.status).toBe('posted');await db.query("UPDATE job_credit_payments SET status='captured',captured_at=NOW() WHERE job_id=$1",[job]);
  },{});
  await send(operator,'release',{reservationId:bench.id});await send(operator,'release',{reservationId:slot.id});
  const expenses=await tx(finance.statement,{custodyId:site,actorUserId:merchant});
  expect(expenses.totals).toMatchObject({rentalMinor:'500',materialsMinor:'2000',laborMinor:'1000',remainingInventoryCostMinor:'3000',recognizedCostMinor:'0'});
  const pre=await row("SELECT rolcanlogin,rolpassword FROM pg_authid WHERE rolname='oxsteed_hub_commerce'");
  if(pre)expect(pre).toMatchObject({rolcanlogin:false,rolpassword:null});
  const roleSql=fs.readFileSync(path.join(__dirname,'../staging/wms/hub-commerce-runtime-role.sql'),'utf8');
  await pool.query(pre?roleSql.replace(/CREATE ROLE oxsteed_hub_commerce[^;]+;/,''):roleSql);
  // PostgreSQL CI enforces SCRAM on loopback, not trust. Credentials
  // exist only on this disposable NOLOGIN role for this test process.
  const commercePassword=crypto.randomBytes(32).toString('hex');
  await pool.query(`SET password_encryption='scram-sha-256'; ALTER ROLE oxsteed_hub_commerce LOGIN PASSWORD '${commercePassword}'`);roleEnabled=true;
  const runtimeUrl=new URL(url);runtimeUrl.username='oxsteed_hub_commerce';runtimeUrl.password=commercePassword;set('HUB_COMMERCE_DATABASE_URL',runtimeUrl.toString());
  svc=require('../services/hubCommerceService');

 },120000);
 afterAll(async()=>{
  // Close every owned connection even if another cleanup fails, then restore
  // isolated role NOLOGIN and the test process's original environment.
  const closes=await Promise.allSettled([merchantRuntime?.close(),operatorRuntime?.close(),require('../services/hubCommerceRuntime').close?.()]);
  try {
    const resets=await Promise.allSettled([
      opsRoles?pool.query('ALTER ROLE oxsteed_hub_merchant NOLOGIN PASSWORD NULL; ALTER ROLE oxsteed_hub_operator NOLOGIN PASSWORD NULL'):null,
      roleEnabled?pool.query('ALTER ROLE oxsteed_hub_commerce NOLOGIN PASSWORD NULL'):null,
    ]);
    const failedReset=resets.find(result=>result.status==='rejected');if(failedReset)throw failedReset.reason;
  } finally {
    for(const [k,v] of Object.entries(oldEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await pool?.end();
  }
  const failed=closes.find(x=>x.status==='rejected');if(failed)throw failed.reason;
 });
 test('actual 100 produced and independently QA released, 10 sold through pickup, merchant statement',async()=>{
  const req={userId:merchant,custodyId:site,productId:product,variantId:variant,planId:plan,unitMinor:500,expectedRevision:0,requestId:id()};
  await expect(svc.publish({...req,userId:buyer})).rejects.toMatchObject({code:'hub_commerce_scope'});
  const p=await svc.publish(req);marketId=p.productId;offer=p.offerId;
  expect((await row('SELECT source,currency FROM marketplace_products WHERE id=$1',[marketId]))).toMatchObject({source:'hub_wms',currency:'HTG'});
  expect((await row('SELECT available FROM hub_marketplace_catalog WHERE marketplace_product_id=$1',[marketId])).available).toBe('100');
  const q=await svc.getQuote({userId:buyer,productId:marketId,stationId:station,quantity:10});expect(q.totalMinor).toBe(5000);expect(q.taxMinor).toBe(0);
  const input={userId:buyer,requestId:id(),productId:marketId,stationId:station,quantity:10,offerId:offer,totalMinor:5000,confirmed:true};
  await expect(svc.requestOrder({...input,totalMinor:1})).rejects.toMatchObject({code:'hub_commerce_quote'});
  const order=await svc.requestOrder(input);orderId=order.id;
  expect((await svc.requestOrder(input)).replayed).toBe(true);
  await expect(svc.allocate({userId:buyer,orderId})).rejects.toMatchObject({code:'hub_commerce_scope'});
  expect((await svc.allocate({userId:operator,orderId})).state).toBe('allocated');
  expect((await row('SELECT available FROM hub_marketplace_catalog WHERE marketplace_product_id=$1',[marketId])).available).toBe('90');
  const o=await row('SELECT * FROM hub_marketplace_orders WHERE id=$1',[orderId]);
  const task=await row('SELECT * FROM wms_next_pick WHERE order_id=$1',[o.wms_order_id]);
  const pick={userId:operator,orderId,action:'pick',requestId:id(),input:{taskId:task.id,bin:task.path,lpn:task.lpn,barcode:task.barcode,units:String(task.units),lot:task.lot,serial:null}};
  await expect(svc.dispatch(pick)).rejects.toMatchObject({code:'hub_commerce_state'});
  await expect(svc.authorize({userId:buyer,orderId,totalMinor:1,confirmed:true})).rejects.toMatchObject({code:'hub_commerce_quote'});
  expect((await svc.authorize({userId:buyer,orderId,totalMinor:5000,confirmed:true})).state).toBe('funds_held');
  await svc.authorize({userId:buyer,orderId,totalMinor:5000,confirmed:true});
  expect((await svc.dispatch({...pick,requestId:id()})).state).toBe('picked');
  expect((await svc.dispatch({userId:operator,orderId,action:'pack',requestId:id(),input:{packageCode:'BOX1'}})).state).toBe('packed');
  // Enable only synthetic disposable native parcel policy and admin FX;
  // actual canonical quote, sender wallet debit, escrow and retry are used.
  set('OXSTEED_CREDIT_SERVICE_ADMIN_ID',admin);
  await pool.query("UPDATE logistics_parcel_config SET value='true'::jsonb WHERE key IN ('enabled','station_parcels_enabled')");
  await pool.query("INSERT INTO credit_station_fx_rates(base_currency,quote_currency,rate_micros,spread_bps,updated_by) VALUES('USD','HTG',130000000,0,$1) ON CONFLICT(base_currency,quote_currency) DO UPDATE SET rate_micros=EXCLUDED.rate_micros,spread_bps=0",[admin]);
  const parcelArgs={userId:merchant,orderId,weightGrams:100};
  const parcelQuote=await svc.quoteParcel(parcelArgs);expect(parcelQuote.currency).toBe('HTG');expect(parcelQuote.totalMinor).toBeGreaterThan(0);
  const merchantBalance=()=>row("SELECT balance_cents FROM oxsteed_credit_accounts WHERE customer_id=$1 AND currency_code='HTG' AND account_type='customer_wallet'",[merchant]);
  const mb=await merchantBalance();
  await expect(svc.createParcel({...parcelArgs,expectedMinor:parcelQuote.totalMinor-1,confirmed:true})).rejects.toMatchObject({code:'hub_commerce_quote'});
  const created=await svc.createParcel({...parcelArgs,expectedMinor:parcelQuote.totalMinor,confirmed:true});
  shipment=created.shipment.id;
  expect((await svc.createParcel({...parcelArgs,expectedMinor:parcelQuote.totalMinor,confirmed:true})).replayed).toBe(true);
  expect(Number((await merchantBalance()).balance_cents)).toBe(Number(mb.balance_cents)-parcelQuote.totalMinor);
  const parcelRow=await row("SELECT escrow_state,hub_marketplace_order_id,total_minor FROM logistics_shipments WHERE id=$1",[shipment]);expect(parcelRow).toMatchObject({escrow_state:'held',hub_marketplace_order_id:orderId});expect(Number(parcelRow.total_minor)).toBe(parcelQuote.totalMinor);
  expect((await svc.dispatch({userId:operator,orderId,action:'stage',requestId:id(),input:{packageCode:'BOX1',lane:binPath}})).state).toBe('staged');
  expect((await svc.dispatch({userId:operator,orderId,action:'ship',requestId:id(),input:{packageCode:'BOX1',lane:binPath}})).state).toBe('shipped');
  const before=await require('./helpers/hubStationJourney').stationJourney({
    pool,user,shipment,orderId,buyer,operator,merchant,station,site
  });
  const after=await row("SELECT balance_cents,reserved_cents FROM oxsteed_credit_accounts WHERE customer_id=$1 AND currency_code='HTG' AND account_type='customer_wallet'",[buyer]);
  expect(Number(after.balance_cents)).toBe(Number(before.balance_cents)-5000);expect(Number(after.reserved_cents)).toBe(Number(before.reserved_cents)-5000);
  expect((await row('SELECT state FROM hub_marketplace_orders WHERE id=$1',[orderId])).state).toBe('collected');
  expect((await row('SELECT status FROM marketplace_orders WHERE hub_marketplace_order_id=$1',[orderId])).status).toBe('completed');
  expect((await row("SELECT count(*)::int n FROM hub_financial_orders WHERE order_id=$1 AND state='captured'",[orderId])).n).toBe(1);
  expect((await row('SELECT available FROM hub_marketplace_catalog WHERE marketplace_product_id=$1',[marketId])).available).toBe('90');
  const result=await tx(finance.statement,{custodyId:site,actorUserId:merchant});
  expect(result.batches.find(b=>b.plan_id===plan)).toMatchObject({produced_units:'100',sold_units:'10',on_hand_units:'90',available_units:'90',material_minor:'2000',labor_minor:'1000',recognized_cost_minor:'300',remaining_cost_minor:'2700'});
  expect(result.totals).toMatchObject({grossMinor:'5000',netSaleEarningsMinor:'5000',rentalMinor:'500',laborMinor:'1000',materialsMinor:'2000',recognizedCostMinor:'300',remainingInventoryCostMinor:'2700',shippingMinor:String(parcelQuote.totalMinor),profitMinor:String(4200-parcelQuote.totalMinor)});
  expect(result.totals).toMatchObject({linkedMaterialsAcquisitionMinor:'2000',linkedMaterialsAwaitingReceiptMinor:'0',linkedMaterialsIssuedMinor:'2000',linkedMaterialsRemainingRawMinor:'0'});
  expect(result.rawMaterials).toMatchObject({basis:'verified_linked_sources_only',reconciliationRequired:false});
  expect(result.blockers).toEqual([]);
  // The remaining 90 units cannot satisfy both requests. A retry of the
  // successful reservation must preserve the same hold, with no extra debit.
  const requests=await Promise.all([1,2].map(()=>svc.requestOrder({...input,requestId:id(),quantity:60,totalMinor:30000})));
  const attempts=await Promise.allSettled(requests.map(r=>svc.allocate({userId:operator,orderId:r.id})));
  expect(attempts.filter(x=>x.status==='fulfilled')).toHaveLength(1);
  expect(['wms_unavailable','hub_commerce_stock']).toContain(attempts.find(x=>x.status==='rejected').reason.code);
  const winner=requests[attempts.findIndex(x=>x.status==='fulfilled')];
  expect((await svc.allocate({userId:operator,orderId:winner.id})).replayed).toBe(true);
  expect((await row('SELECT available FROM hub_marketplace_catalog WHERE marketplace_product_id=$1',[marketId])).available).toBe('30');
  expect((await row('SELECT count(*)::int n FROM hub_financial_orders WHERE order_id=ANY($1::uuid[])',[requests.map(r=>r.id)])).n).toBe(0);
  // Synthetic numeric evidence only (no identifiers, secrets or contact data).
  console.info('Composed Hub verified synthetic totals', {grossMinor:result.totals.grossMinor,rentalMinor:result.totals.rentalMinor,
    recognizedCostMinor:result.totals.recognizedCostMinor,remainingInventoryCostMinor:result.totals.remainingInventoryCostMinor,
    shippingMinor:result.totals.shippingMinor,profitMinor:result.totals.profitMinor});
 },120000);
});
