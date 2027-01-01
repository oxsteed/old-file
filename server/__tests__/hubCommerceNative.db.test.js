'use strict';
// Actual canonical Credit journal in a uniquely disposable migrated DB.
// Fixture setup supplies synthetic upstream warehouse allocation identities;
// no role, trigger, or ledger guard is disabled during financial operations.
jest.unmock('pg');jest.unmock('../db');jest.unmock('../utils/transaction');
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const crypto=require('crypto');
const fs=require('node:fs');const path=require('node:path');
const url=process.env.HUB_COMMERCE_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(process.env.NODE_ENV!=='test'||u.search||u.hash||!['postgres:','postgresql:'].includes(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/hub_commerce_test')throw Error('Disposable local hub_commerce_test required');process.env.DATABASE_URL=url;}
else if(process.env.HUB_COMMERCE_REQUIRE_DB_TESTS==='true')throw Error('Hub finance isolated database URL required');
(url?describe:describe.skip)('Hub operational commerce on native PostgreSQL',()=>{
 let roleEnabled=false;let pool,credit,finance,access,tx,admin,buyer,merchant,operator,business,operatorBusiness,site,station,product,offer,partner,shipment,rentalPartner,tenant,client,warehouse,svc,plan,variant,sku,stockBin,binPath,lpnCode,reviewer,marketId,orderId;
 const oldEnv={};const set=(k,v)=>{oldEnv[k]=process.env[k];process.env[k]=v;};
 const id=()=>crypto.randomUUID();
 const row=async(sql,params=[])=>{const {rows}=await pool.query(sql,params);return rows[0];};
 async function user(role='customer'){const uid=id();await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,country,didit_status,didit_verified_at,didit_document_country) VALUES($1,$2,'synthetic-unusable','Hub','Fixture',$3,true,'HT','verified',NOW(),'HT')",[uid,uid+'@example.invalid',role]);return uid;}
 beforeAll(async()=>{
  pool=require('../db');const actual=await row('SELECT current_database() AS name');expect(actual.name).toBe('hub_commerce_test');
  credit=require('../services/oxsteedCreditService');finance=require('../services/hubFinanceService');access=require('../services/access/featureRegistry');
  const {withTransaction}=require('../utils/transaction');tx=(fn,args)=>withTransaction(pool,db=>fn(db,args),'hub_finance_native');
  set('OXSTEED_HUB_OPERATIONS_ENABLED','true');set('WMS_RUNTIME_ENABLED','true');set('OXSTEED_HUB_TRIAL','false');set('OXSTEED_HUB_COMMERCE_ENABLED','true');
  admin=await user('admin');buyer=await user();merchant=await user();operator=await user();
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
  await pool.query('INSERT INTO business_product_inventory(variant_id,stock_quantity,reserved_quantity) VALUES($1,0,0)',[variant]);
  await pool.query("INSERT INTO wms_commerce_grants VALUES($1,$2,true)",[site,merchant]);
  await pool.query("INSERT INTO wms_commerce_hold_grants VALUES($1,$2,true)",[site,operator]);
  const floor=require('../services/warehouseCustodyService'), op={userId:operator,country:'HT'};
  const command=v=>floor.post(pool,op,site,{requestId:id(),...v});
  await command({kind:'zone',code:'Z'});
  const zone=(await row('SELECT id FROM wms_zones WHERE custody_id=$1',[site])).id;
  for(const [code,bucket] of [['IN','receiving'],['S','stock'],['OUT','staging']])await command({kind:'bin',zoneId:zone,code,bucket,aisle:'A',rack:'R',level:'1',coldChain:false,fastPick:false});
  const bins=(await pool.query('SELECT id,code FROM wms_bins WHERE custody_id=$1',[site])).rows;
  stockBin=bins.find(b=>b.code==='S').id;binPath='Z|A|R|1|OUT';
  await command({kind:'sku',sku:null,barcode:'0009',variantId:variant,baseUom:'EA',lengthMm:'1',widthMm:'1',heightMm:'1',weightG:'1',trackLot:true,trackExpiry:false,trackSerial:false,conversions:[]});
  sku=(await row('SELECT id FROM wms_custody_items WHERE custody_id=$1 AND variant_id=$2',[site,variant])).id;
  // Actual canonical receipt + movement. Only upstream QA identity is seeded
  // under replica mode in this isolated disposable fixture, not operations under test.
  lpnCode='PAL'+id().slice(0,6).toUpperCase();
  const received=await command({kind:'receive',lpn:lpnCode,reference:'Synthetic',toBin:bins.find(b=>b.code==='IN').id,policyVersion:'1',container:'pallet',lines:[{skuId:sku,quantity:'100',uom:'EA',lot:'SOAP1',serial:null,expiry:null}]});
  const lpn=(await row('SELECT id FROM wms_lpns WHERE receipt_id=$1',[received.operationId])).id;
  const position=await row('SELECT position_event,bin_id FROM wms_lpn_positions WHERE lpn_id=$1',[lpn]);
  await command({kind:'putaway',lpnId:lpn,positionEvent:position.position_event,fromBin:position.bin_id,toBin:stockBin,reason:'passed'});
  plan=id();const fixture=await pool.connect();
  try{
   await fixture.query('BEGIN');await fixture.query('SET LOCAL session_replication_role=replica');
   await fixture.query("INSERT INTO wms_assembly_plans(id,custody_id,bom_draft_id,workstation_reservation_id,batch_count,output_units,actor_id,country,request_digest,fingerprint) VALUES($1,$2,$3,$4,1,100,$5,'HT',$6,$7)",[plan,site,id(),id(),merchant,crypto.randomBytes(32),crypto.randomBytes(32)]);
   await fixture.query("INSERT INTO wms_assembly_outputs(plan_id,custody_id,actor_id,lpn_id,operation_id,fingerprint) VALUES($1,$2,$3,$4,$5,$6)",[plan,site,operator,lpn,received.operationId,crypto.randomBytes(32)]);
   await fixture.query("INSERT INTO wms_assembly_quality_releases(plan_id,custody_id,actor_id,lpn_id,operation_id,position_event,destination_bin,fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[plan,site,operator,lpn,id(),received.operationId,stockBin,crypto.randomBytes(32)]);
   await fixture.query("UPDATE wms_receipt_lines SET kind='assembly_output',assembly_plan_id=$2 WHERE lpn_id=$1",[lpn,plan]);
   await fixture.query('COMMIT');
  }catch(e){await fixture.query('ROLLBACK');throw e;}finally{fixture.release();}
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
  try{await require('../services/hubCommerceRuntime').close?.();}
  finally{
   try{if(roleEnabled)await pool.query('ALTER ROLE oxsteed_hub_commerce NOLOGIN PASSWORD NULL');}
   finally{for(const [k,v] of Object.entries(oldEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await pool?.end();}
  }
 });
 test('native WMS publish, allocation, funded dispatch, Station shelf and exact recipient pickup capture once',async()=>{
  const req={userId:merchant,custodyId:site,productId:product,variantId:variant,planId:plan,unitMinor:500,expectedRevision:0,requestId:id()};
  await expect(svc.publish({...req,userId:buyer})).rejects.toMatchObject({code:'hub_commerce_scope'});
  const p=await svc.publish(req);marketId=p.productId;offer=p.offerId;
  expect((await row('SELECT source,currency FROM marketplace_products WHERE id=$1',[marketId]))).toMatchObject({source:'hub_wms',currency:'HTG'});
  expect((await row('SELECT available FROM hub_marketplace_catalog WHERE marketplace_product_id=$1',[marketId])).available).toBe('100');
  // Same canonical publication enters the legacy Business Hub as a scoped
  // projection only. No private custody link or legacy stock/currency,
  // including when the canonical market row or feature switch is paused.
  const products=require('../controllers/businessProductsController');
  const callProduct=(fn,businessId=business,body={})=>new Promise((resolve,reject)=>fn(
    {params:{businessId,productId:product,variantId:variant},query:{},body,user:{id:merchant},businessRole:'owner'},
    {json:resolve},reject));
  const projection=async()=>{
    const list=await callProduct(products.listProducts);
    const detail=(await callProduct(products.getProduct)).data;
    const item=list.data.find(p=>p.id===product);
    expect(item).toBeDefined();expect(detail).toBeDefined();
    for(const value of [item,detail]){expect(value.inventorySource).toBe('wms');expect(value.currencyCode).toBe('HTG');expect(value.price).toBeNull();expect(value).not.toHaveProperty('custodyId');}
    return [item,detail];
  };
  for(const value of await projection())expect(value).toMatchObject({isPublished:true,availableStock:100,priceRangeMinor:{min:'500',max:'500'}});
  expect((await callProduct(products.listProducts,operatorBusiness)).data).toEqual([]);
  await expect(callProduct(products.getProduct,operatorBusiness)).rejects.toMatchObject({status:404});
  // The canonical view itself does not filter marketplace active. The
  // projection must not present a disabled listing as sellable.
  await pool.query('UPDATE marketplace_products SET is_active=false WHERE id=$1',[marketId]);
  try {for(const value of await projection())expect(value).toMatchObject({isPublished:false,availableStock:null,priceRangeMinor:null});}
  finally{await pool.query('UPDATE marketplace_products SET is_active=true WHERE id=$1',[marketId]);}
  await pool.query('UPDATE marketplace_products SET source_business_id=$2 WHERE id=$1',[marketId,operatorBusiness]);
  try{for(const value of await projection())expect(value).toMatchObject({isPublished:false,availableStock:null,priceRangeMinor:null});}
  finally{await pool.query('UPDATE marketplace_products SET source_business_id=$2 WHERE id=$1',[marketId,business]);}
  process.env.OXSTEED_HUB_COMMERCE_ENABLED='false';
  try{
    for(const value of await projection())expect(value).toMatchObject({isPublished:false,availableStock:null,priceRangeMinor:null});
    await expect(callProduct(products.updateVariantInventory,business,{quantityChange:1})).rejects.toMatchObject({status:409,code:'warehouse_managed_product'});
    await expect(callProduct(products.createVariant,business,{variantName:'Forbidden',sku:'FORBIDDEN'})).rejects.toMatchObject({status:409,code:'warehouse_managed_product'});
    await expect(callProduct(products.updateProduct,business,{price:1})).rejects.toMatchObject({status:409,code:'warehouse_managed_product'});
    await expect(callProduct(products.deleteProduct)).rejects.toMatchObject({status:409,code:'warehouse_managed_product'});
    // The actual DB trigger independently rejects bypassed legacy DML.
    await expect(pool.query('UPDATE business_product_inventory SET stock_quantity=1 WHERE variant_id=$1',[variant])).rejects.toMatchObject({code:'23514'});
    expect((await row('SELECT stock_quantity FROM business_product_inventory WHERE variant_id=$1',[variant])).stock_quantity).toBe(0);
  }finally{process.env.OXSTEED_HUB_COMMERCE_ENABLED='true';}

  // Actual published inventory, exact current offer and independent
  // fee proposal/consent. No preview becomes a charge or ledger movement.
  const fees=require('../services/hubMerchantFeeService'),feeAdmin=await user('super_admin');
  const feeTxCount=async()=>Number((await row('SELECT count(*)::int n FROM oxsteed_credit_transactions')).n);
  const ledgerBefore=await feeTxCount();
  await expect(tx(fees.adminSites,{actorUserId:feeAdmin})).rejects.toMatchObject({code:'hub_fee_pending'});
  set('OXSTEED_HUB_MERCHANT_FEE_PREVIEWS_ENABLED','true');
  const offerBody={requestId:id(),rateBps:333,taxTreatment:'proposed_rate_includes_applicable_fee_tax',confirmed:true};
  await expect(tx(fees.offer,{actorUserId:merchant,custodyId:site,body:offerBody})).rejects.toBeDefined();
  const proposal=await tx(fees.offer,{actorUserId:feeAdmin,custodyId:site,body:offerBody});
  expect(proposal).toMatchObject({rateBps:333,decision:'offered',actualFeeMinor:'0',postingStatus:'pending_signed_reversal_and_settlement'});
  expect((await tx(fees.offer,{actorUserId:feeAdmin,custodyId:site,body:offerBody})).replayed).toBe(true);
  await expect(tx(fees.workspace,{actorUserId:buyer,custodyId:site})).rejects.toMatchObject({code:'hub_fee_scope'});
  const merchantFees=await tx(fees.workspace,{actorUserId:merchant,custodyId:site});
  expect(merchantFees.proposals[0].digest).toBe(proposal.digest);
  expect(merchantFees.reconciliation).toMatchObject({status:'no_orders',orderCount:'0',postedFeeHtgMinor:'0',activationAllowed:false});
  const previewBody={requestId:id(),digest:proposal.digest,productId:marketId,offerId:offer,quantity:3};
  await expect(tx(fees.createPreview,{actorUserId:buyer,custodyId:site,proposalId:proposal.id,body:previewBody})).rejects.toMatchObject({code:'hub_fee_scope'});
  await expect(tx(fees.createPreview,{actorUserId:merchant,custodyId:site,proposalId:proposal.id,body:{...previewBody,offerId:id()}})).rejects.toMatchObject({code:'hub_fee_offer'});
  const hypothetical=await tx(fees.createPreview,{actorUserId:merchant,custodyId:site,proposalId:proposal.id,body:previewBody});
  expect(hypothetical).toMatchObject({quantity:3,subtotalMinor:'1500',buyerTaxMinor:'0',proposedFeeMinor:'49',actualFeeMinor:'0'});
  expect((await tx(fees.createPreview,{actorUserId:merchant,custodyId:site,proposalId:proposal.id,body:previewBody})).replayed).toBe(true);
  const refund={referenceId:'partial_sim',period:'2027-02',merchandiseMinor:'750',buyerTaxMinor:'0',shippingMinor:'0',depositMinor:'0'};
  const refundArgs={actorUserId:merchant,custodyId:site,previewId:hypothetical.id,body:{salePeriod:'2027-01',refunds:[refund]}};
  expect(await tx(fees.simulateRecordedRefund,refundArgs)).toMatchObject({previewId:hypothetical.id,proposedFeeMinor:'49',proposedFeeReversalMinor:'24',proposedNetFeeMinor:'25',actualFeeMinor:'0',activationAllowed:false});
  await expect(tx(fees.simulateRecordedRefund,{...refundArgs,actorUserId:buyer})).rejects.toMatchObject({code:'hub_fee_scope'});
  const draft={actorUserId:feeAdmin,custodyId:site,body:{merchandiseMinor:'1500',buyerTaxMinor:'100',shippingMinor:'50',depositMinor:'200',rateBps:500,salePeriod:'2027-01',refunds:[refund,{...refund,referenceId:'full_sim',period:'2027-03',buyerTaxMinor:'100',shippingMinor:'50',depositMinor:'200'}]}};
  expect(await tx(fees.simulateDraft,draft)).toMatchObject({proposedFeeMinor:'75',proposedFeeReversalMinor:'75',proposedNetFeeMinor:'0',actualFeeMinor:'0'});

  await expect(pool.query('UPDATE hub_merchant_fee_previews SET actual_fee_minor=1 WHERE id=$1',[hypothetical.id])).rejects.toBeDefined();
  await expect(tx(fees.decide,{actorUserId:merchant,custodyId:site,proposalId:proposal.id,body:{decision:'accepted_preview_only',digest:'0'.repeat(64),confirmed:true}})).rejects.toMatchObject({code:'hub_fee_terms'});
  const acknowledged=await tx(fees.decide,{actorUserId:merchant,custodyId:site,proposalId:proposal.id,body:{decision:'accepted_preview_only',digest:proposal.digest,confirmed:true}});
  expect(acknowledged).toMatchObject({decision:'accepted_preview_only',actualFeeMinor:'0',postingStatus:'pending_signed_reversal_and_settlement'});
  expect(await feeTxCount()).toBe(ledgerBefore);
  // Even after merchant acknowledgment, real checkout and canonical
  // collection stay zero-fee: no proposed amount is charged.
  const q=await svc.getQuote({userId:buyer,productId:marketId,stationId:station,quantity:10});expect(q.totalMinor).toBe(5000);expect(q.taxMinor).toBe(0);
  // Ordinary retail inventory is intentionally a distinct product/variant.
  // Never relax the existing WMS exclusivity fence to manufacture an alias.
  const ordinary=(await row("INSERT INTO business_products(business_id,name,sku,price_cents,is_active) VALUES($1,'Synthetic soap retail','SOAP-RETAIL',777,true) RETURNING id",[business])).id;
  const ordinaryVariant=(await row("INSERT INTO business_product_variants(product_id,variant_name,sku) VALUES($1,'Retail bar','SOAP-RETAIL-BAR') RETURNING id",[ordinary])).id;
  const published=await require('../services/businessProductMarketplaceSync').publishBusinessProduct(ordinary,{businessId:business});
  const ordinaryId=published.marketplaceProductId,ordinaryBefore=await row('SELECT quantity_available,reserved_quantity,price_cents,currency FROM marketplace_products WHERE id=$1',[ordinaryId]);
  const retailArgs={userId:buyer,productId:ordinaryId,variantId:ordinaryVariant,quantity:10};
  await expect(svc.retailStationOptions(retailArgs)).rejects.toMatchObject({code:'hub_commerce_retail_station_unavailable'});
  const bridgeArgs={userId:merchant,requestId:id(),retailProductId:ordinaryId,retailVariantId:ordinaryVariant,hubProductId:marketId,hubVariantId:variant,confirmed:true};
  await expect(svc.proposeRetailBridge({...bridgeArgs,userId:buyer})).rejects.toMatchObject({code:'hub_commerce_scope'});
  const bridge=await svc.proposeRetailBridge(bridgeArgs);
  expect((await svc.proposeRetailBridge(bridgeArgs)).replayed).toBe(true);
  await expect(svc.retailStationOptions(retailArgs)).rejects.toMatchObject({code:'hub_commerce_retail_station_unavailable'});
  await expect(svc.decideRetailBridge({userId:merchant,bridgeId:bridge.id,decision:'approved',confirmed:true})).rejects.toMatchObject({code:'hub_commerce_scope'});
  await svc.decideRetailBridge({userId:feeAdmin,bridgeId:bridge.id,decision:'approved',confirmed:true,admin:true});
  await expect(svc.retailStationOptions({...retailArgs,variantId:id()})).rejects.toMatchObject({code:'hub_commerce_retail_station_unavailable'});
  await pool.query("UPDATE logistics_parcel_config SET value='true'::jsonb WHERE key IN ('enabled','station_parcels_enabled','mail_boxes_enabled')");
  const mail=require('../services/oxsteedMailService');
  const own=(await mail.saveMine({userId:buyer,stationId:station,revision:0})).box;
  const options=await svc.retailStationOptions(retailArgs);
  expect(options).toMatchObject({productId:marketId,retailSourceProductId:ordinaryId,retailVariantId:ordinaryVariant,retailBridgeId:bridge.id,currency:'HTG',mailBoxStation:{stationId:station,revision:own.revision}});
  expect(options.mailBoxStation).not.toHaveProperty('code');expect(options.mailBoxStation).not.toHaveProperty('id');
  const choice={retailSourceProductId:ordinaryId,retailVariantId:ordinaryVariant,retailBridgeId:bridge.id,mailBoxPickup:true,mailBoxRevision:own.revision};
  await expect(svc.getQuote({userId:buyer,productId:marketId,stationId:station,quantity:10,...choice,mailBoxRevision:own.revision+1})).rejects.toMatchObject({code:'hub_commerce_mail_box_changed'});
  await expect(svc.getQuote({userId:buyer,productId:marketId,stationId:station,quantity:10,...choice,retailBridgeId:id()})).rejects.toMatchObject({code:'hub_commerce_retail_station_unavailable'});
  const alternateQuote=await svc.getQuote({userId:buyer,productId:marketId,stationId:station,quantity:10,...choice});
  expect(alternateQuote.totalMinor).toBe(5000);expect(alternateQuote.currency).toBe('HTG');expect(alternateQuote).not.toHaveProperty('mailBoxId');
  const input={userId:buyer,requestId:id(),productId:marketId,stationId:station,quantity:10,offerId:offer,totalMinor:5000,confirmed:true,...choice};
  await expect(svc.requestOrder({...input,totalMinor:1})).rejects.toMatchObject({code:'hub_commerce_quote'});
  const order=await svc.requestOrder(input);orderId=order.id;
  expect((await svc.requestOrder(input)).replayed).toBe(true);
  const pinned=await row('SELECT retail_bridge_id_snapshot,mail_box_revision_snapshot FROM hub_marketplace_orders WHERE id=$1',[orderId]);expect(pinned).toMatchObject({retail_bridge_id_snapshot:bridge.id,mail_box_revision_snapshot:own.revision});
  await expect(svc.requestOrder({...input,mailBoxRevision:own.revision+1})).rejects.toMatchObject({code:'hub_commerce_conflict'});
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
  const parcelQuote=await svc.quoteParcel(parcelArgs);expect(parcelQuote.currency).toBe('HTG');expect(parcelQuote.totalMinor).toBeGreaterThan(0);expect(parcelQuote.mailQuoteHash).toMatch(/^[a-f0-9]{64}$/);const mailQuote={mailQuoteHash:parcelQuote.mailQuoteHash,mailBoxRevision:parcelQuote.mailBoxRevision};
  const merchantBalance=()=>row("SELECT balance_cents FROM oxsteed_credit_accounts WHERE customer_id=$1 AND currency_code='HTG' AND account_type='customer_wallet'",[merchant]);
  const mb=await merchantBalance();
  await expect(svc.createParcel({...parcelArgs,...mailQuote,expectedMinor:parcelQuote.totalMinor-1,confirmed:true})).rejects.toMatchObject({code:'hub_commerce_quote'});
  const created=await svc.createParcel({...parcelArgs,...mailQuote,expectedMinor:parcelQuote.totalMinor,confirmed:true});
  shipment=created.shipment.id;
  expect((await svc.createParcel({...parcelArgs,...mailQuote,expectedMinor:parcelQuote.totalMinor,confirmed:true})).replayed).toBe(true);
  expect(Number((await merchantBalance()).balance_cents)).toBe(Number(mb.balance_cents)-parcelQuote.totalMinor);
  const parcelRow=await row("SELECT escrow_state,hub_marketplace_order_id,total_minor,mail_box_id,dest_station_id,recipient_user_id FROM logistics_shipments WHERE id=$1",[shipment]);expect(parcelRow).toMatchObject({escrow_state:'held',hub_marketplace_order_id:orderId,dest_station_id:station,recipient_user_id:buyer});expect(parcelRow.mail_box_id).toBe(mail.idFor(own.code));expect(Number(parcelRow.total_minor)).toBe(parcelQuote.totalMinor);
  expect((await svc.dispatch({userId:operator,orderId,action:'stage',requestId:id(),input:{packageCode:'BOX1',lane:binPath}})).state).toBe('staged');
  expect((await svc.dispatch({userId:operator,orderId,action:'ship',requestId:id(),input:{packageCode:'BOX1',lane:binPath}})).state).toBe('shipped');
  const before=await require('./helpers/hubStationJourney').stationJourney({
    pool,user,shipment,orderId,buyer,operator,merchant,station,site,
    // Preserve the prior explicit Hub-only Station admission fence at
    // actual destination custody, before the verified collection commits.
    beforeCollection:async()=>{
      const logistics=require('../services/oxsteedLogisticsService');
      expect((await row('SELECT status FROM logistics_shipments WHERE id=$1',[shipment])).status).toBe('at_dest_station');
      await expect(logistics.outForDelivery({shipmentId:shipment,userId:operator})).rejects.toMatchObject({code:'hub_station_pickup_required'});
      // Even a stale pre-fix pending release must not move the parcel.
      await pool.query("UPDATE logistics_shipments SET pending_handoff='last_mile_release',pending_handoff_by=$2,pending_handoff_at=NOW() WHERE id=$1",[shipment,merchant]);
      try{
        await expect(logistics.confirmHandoff({shipmentId:shipment,userId:operator})).rejects.toMatchObject({code:'hub_station_pickup_required'});
        expect((await row('SELECT status FROM logistics_shipments WHERE id=$1',[shipment])).status).toBe('at_dest_station');
      }finally{
        await pool.query("UPDATE logistics_shipments SET pending_handoff=NULL,pending_handoff_by=NULL,pending_handoff_at=NULL WHERE id=$1",[shipment]);
      }
    }
  });
  const after=await row("SELECT balance_cents,reserved_cents FROM oxsteed_credit_accounts WHERE customer_id=$1 AND currency_code='HTG' AND account_type='customer_wallet'",[buyer]);
  expect(Number(after.balance_cents)).toBe(Number(before.balance_cents)-5000);expect(Number(after.reserved_cents)).toBe(Number(before.reserved_cents)-5000);
  expect((await row('SELECT state FROM hub_marketplace_orders WHERE id=$1',[orderId])).state).toBe('collected');
  expect((await row('SELECT status FROM marketplace_orders WHERE hub_marketplace_order_id=$1',[orderId])).status).toBe('completed');
  expect(await row('SELECT quantity_available,reserved_quantity,price_cents,currency FROM marketplace_products WHERE id=$1',[ordinaryId])).toEqual(ordinaryBefore);
  expect((await svc.listingOrders({userId:buyer,orderId}))[0]).toMatchObject({id:orderId,mail_box_pickup:true,retail_source:true,shipment_id:shipment,state:'collected'});
  expect(await svc.listingOrders({userId:merchant,orderId})).toEqual([]);
  expect((await row('SELECT count(*)::int n FROM oxsteed_mail_station_placements WHERE shipment_id=$1',[shipment])).n).toBe(0);
  expect((await row("SELECT count(*)::int n FROM hub_financial_orders WHERE order_id=$1 AND state='captured'",[orderId])).n).toBe(1);
  expect(await row('SELECT fee_bps,fee_minor,fee_state,fee_transaction_id FROM hub_financial_orders WHERE order_id=$1',[orderId])).toMatchObject({fee_bps:0,fee_minor:'0',fee_state:'not_due',fee_transaction_id:null});
  await expect(pool.query("UPDATE hub_financial_orders SET fee_state='accrued' WHERE order_id=$1",[orderId])).rejects.toMatchObject({code:'23514'});
  expect((await tx(fees.workspace,{actorUserId:merchant,custodyId:site})).reconciliation)
    .toMatchObject({status:'zero_for_linked_records',orderCount:'1',attemptCount:'1',linkedJournalCount:'0',postedFeeHtgMinor:'0',activationAllowed:false});

  expect((await row('SELECT available FROM hub_marketplace_catalog WHERE marketplace_product_id=$1',[marketId])).available).toBe('90');
  const notices=(await pool.query("SELECT user_id,data,action_url FROM notifications WHERE type='hub_order_update' ORDER BY user_id,data->>'event'")).rows;
  expect(notices).toHaveLength(8);
  for(const userId of [buyer,merchant])expect(notices.filter(n=>n.user_id===userId).map(n=>n.data.event).sort()).toEqual(['allocated','at_station','collected','requested']);
  expect(notices.every(n=>Object.keys(n.data).join(',')==='event'&&n.action_url==='/products?hubOrders=1')).toBe(true);

 },120000);
 test('fenced automatic expiry restores only untouched exact WMS reservations and never a live authorization or uncertain pick',async()=>{
  const make=async()=>{const q=await svc.getQuote({userId:buyer,productId:marketId,stationId:station,quantity:2});
   const r=await svc.requestOrder({userId:buyer,requestId:id(),productId:marketId,stationId:station,quantity:2,offerId:offer,totalMinor:q.totalMinor,confirmed:true});
   await svc.allocate({userId:operator,orderId:r.id});return {id:r.id,total:q.totalMinor};};
  const available=async()=>Number((await row('SELECT available FROM hub_marketplace_catalog WHERE marketplace_product_id=$1',[marketId])).available);
  const past=async oid=>pool.query("UPDATE hub_marketplace_orders SET expires_at=NOW()-interval '1 minute' WHERE id=$1",[oid]);
  const initial=await available(), expired=await make(), live=await make(), uncertain=await make(), released=await make();
  await svc.authorize({userId:buyer,orderId:live.id,totalMinor:live.total,confirmed:true});
  await svc.authorize({userId:buyer,orderId:uncertain.id,totalMinor:uncertain.total,confirmed:true});
  await svc.authorize({userId:buyer,orderId:released.id,totalMinor:released.total,confirmed:true});
  const f=await row('SELECT hold_id FROM hub_financial_orders WHERE order_id=$1',[released.id]);
  // Canonical Credit expiry/release can win before WMS compensation.
  await tx(credit.releaseCreditHoldSystemInTransaction,{holdId:f.hold_id,reason:'Disposable fixture simulates preceding canonical hold release'});
  const u=await row('SELECT wms_order_id FROM hub_marketplace_orders WHERE id=$1',[uncertain.id]);
  const task=await row('SELECT * FROM wms_next_pick WHERE order_id=$1',[u.wms_order_id]);
  await expect(svc.dispatch({userId:operator,orderId:uncertain.id,action:'pick',requestId:id(),input:{taskId:task.id,bin:'WRONG|A|R|1|S',lpn:task.lpn,barcode:task.barcode,units:String(task.units),lot:task.lot,serial:null}})).rejects.toBeDefined();
  expect((await row('SELECT count(*)::int n FROM hub_marketplace_dispatch_permits WHERE order_id=$1',[uncertain.id])).n).toBe(1);
  // Existing preference semantics: merchant opts out of this type, buyer
  // disables in-app entirely. An untouched request may expire, but a
  // recorded allocation intent with unknown result must not be cancelled.
  await pool.query("INSERT INTO notification_type_opt_outs(user_id,notification_type,channel) VALUES($1,'hub_order_update','in_app') ON CONFLICT DO NOTHING",[merchant]);
  await pool.query("INSERT INTO notification_preferences(user_id,in_app_notifications) VALUES($1,false) ON CONFLICT(user_id) DO UPDATE SET in_app_notifications=false",[buyer]);
  const noticeBefore=(await row("SELECT count(*)::int n FROM notifications WHERE type='hub_order_update'")).n;
  const requestOnly=async()=>{const q=await svc.getQuote({userId:buyer,productId:marketId,stationId:station,quantity:1});return svc.requestOrder({userId:buyer,requestId:id(),productId:marketId,stationId:station,quantity:1,offerId:offer,totalMinor:q.totalMinor,confirmed:true});};
  const untouched=await requestOnly(), intent=await requestOnly(), manual=await requestOnly();
  expect((await svc.listingOrders({userId:buyer})).find(o=>o.id===manual.id).can_cancel_request).toBe(true);
  expect((await svc.listingOrders({userId:merchant})).find(o=>o.id===manual.id).can_cancel_request).toBe(false);
  await expect(svc.cancelRequested({userId:merchant,orderId:manual.id,confirmed:true})).rejects.toMatchObject({code:'hub_commerce_scope'});
  await expect(svc.cancelRequested({userId:buyer,orderId:manual.id,confirmed:false})).rejects.toMatchObject({code:'hub_commerce_terms'});
  expect((await svc.cancelRequested({userId:buyer,orderId:manual.id,confirmed:true})).state).toBe('cancelled');
  expect((await svc.cancelRequested({userId:buyer,orderId:manual.id,confirmed:true})).replayed).toBe(true);
  await pool.query('UPDATE hub_marketplace_orders SET allocation_actor_id=$2 WHERE id=$1',[intent.id,operator]);
  expect((await svc.listingOrders({userId:buyer})).find(o=>o.id===intent.id).can_cancel_request).toBe(false);
  await expect(svc.cancelRequested({userId:buyer,orderId:intent.id,confirmed:true})).rejects.toMatchObject({code:'hub_commerce_state'});
  for(const o of [expired,live,uncertain,released,untouched,intent])await past(o.id);
  expect(await available()).toBe(initial-8);
  const job=require('../jobs/hubReservationExpiry');
  expect((await job.runHubReservationExpiry()).cancelled).toBe(3);
  expect((await job.runHubReservationExpiry()).cancelled).toBe(0);
  expect(await available()).toBe(initial-4);
  expect(await row('SELECT state FROM hub_marketplace_orders WHERE id=$1',[expired.id])).toMatchObject({state:'cancelled'});
  expect(await row("SELECT reason FROM wms_out_steps s JOIN hub_marketplace_orders o ON o.wms_order_id=s.order_id WHERE o.id=$1 AND s.phase='cancelled'",[expired.id])).toMatchObject({reason:'hub_expired'});
  expect(await row('SELECT state FROM hub_marketplace_orders WHERE id=$1',[live.id])).toMatchObject({state:'funds_held'});
  expect(await row('SELECT state FROM hub_marketplace_orders WHERE id=$1',[uncertain.id])).toMatchObject({state:'funds_held'});
  expect(await row('SELECT state FROM hub_financial_orders WHERE order_id=$1',[released.id])).toMatchObject({state:'released'});
  expect(await row('SELECT state FROM hub_marketplace_orders WHERE id=$1',[untouched.id])).toMatchObject({state:'cancelled'});
  expect(await row('SELECT state FROM hub_marketplace_orders WHERE id=$1',[intent.id])).toMatchObject({state:'requested'});
  expect((await row("SELECT count(*)::int n FROM notifications WHERE type='hub_order_update'")).n).toBe(noticeBefore);
 },120000);
});
// END_NATIVE_FIXTURE
