'use strict';
// Disposable fully migrated native DB. The fixture supplies synthetic
// already-reviewed WMS and logistics evidence, not real goods. Actual
// Credit load/hold/capture/refund and all material source/allocation
// triggers run normally, without bypassing their constraints.
jest.unmock('pg');jest.unmock('../db');jest.unmock('../utils/transaction');
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const crypto=require('crypto');
const url=process.env.HUB_MATERIAL_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(process.env.NODE_ENV!=='test'||u.search||u.hash||!['postgres:','postgresql:'].includes(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/hub_material_test')throw Error('Disposable local hub_material_test required');process.env.DATABASE_URL=url;}
else if(process.env.HUB_MATERIAL_REQUIRE_DB_TESTS==='true')throw Error('Hub material isolated database URL required');
(url?describe:describe.skip)('Hub material source procurement and allocation',()=>{
  const id=()=>crypto.randomUUID(),digest=()=>crypto.randomBytes(32);
  let pool,credit,finance,material,tx,admin,buyer,seller,operator,outsider,site,sourceSite,order,purchase,sku,asn,receipt,lpn,planA,planB,tenant,targetClient,warehouse;
  const old={};const set=(k,v)=>{old[k]=process.env[k];process.env[k]=v;};
  const row=async(sql,params=[])=>{const {rows}=await pool.query(sql,params);return rows[0];};
  async function user(role='customer'){const uid=id();await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,country,didit_status,didit_verified_at,didit_document_country) VALUES($1,$2,'synthetic-unusable','Hub','Materiel',$3,true,'HT','verified',NOW(),'HT')",[uid,uid+'@example.invalid',role]);return uid;}
  // Only upstream synthetic WMS/QA and physical observations are seeded
  // with existing deferred warehouse FKs/trigger input adapters bypassed.
  // All new material guards and canonical financial entries run normally.
  async function seed(fn){const c=await pool.connect();try{await c.query('BEGIN');await c.query('SET LOCAL session_replication_role=replica');await fn(c);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
  beforeAll(async()=>{
    pool=require('../db');expect((await row('SELECT current_database() AS name')).name).toBe('hub_material_test');
    credit=require('../services/oxsteedCreditService');finance=require('../services/hubFinanceService');material=require('../services/hubMaterialProcurementService');
    const access=require('../services/access/featureRegistry'),{withTransaction}=require('../utils/transaction');tx=(fn,args)=>withTransaction(pool,db=>fn(db,args),'hub_material_native');
    set('OXSTEED_HUB_OPERATIONS_ENABLED','true');set('WMS_RUNTIME_ENABLED','true');set('OXSTEED_HUB_TRIAL','false');
    admin=await user('admin');buyer=await user();seller=await user();operator=await user();outsider=await user();
    await pool.query("INSERT INTO feature_flags(key,is_enabled) VALUES('oxsteed_credit_enabled',true) ON CONFLICT(key) DO UPDATE SET is_enabled=true");
    await pool.query("INSERT INTO platform_features(key,sector,access_level,requires_license) VALUES('creditWallet','money','public',false) ON CONFLICT(key) DO UPDATE SET access_level='public'");
    await pool.query("UPDATE platform_sectors SET access_level='public' WHERE key='oxsteed_credit'");
    await pool.query("UPDATE platform_feature_countries SET countries='{}' WHERE feature_key='creditWallet'");
    await pool.query("INSERT INTO platform_feature_grants(feature_key,user_id,source,granted_by,expires_at) VALUES('creditWallet',$1,'admin',$2,NOW()+INTERVAL '1 day')",[buyer,admin]);
    access.invalidate();await access.getRegistry();
    const b=(await row("INSERT INTO businesses(user_id,business_name) VALUES($1,'Material Supplier') RETURNING id",[seller])).id;
    const customer=(await row("INSERT INTO businesses(user_id,business_name) VALUES($1,'Material Buyer') RETURNING id",[buyer])).id;
    const op=(await row("INSERT INTO businesses(user_id,business_name) VALUES($1,'Material Operator') RETURNING id",[operator])).id;
    const partner=(await row("INSERT INTO oxsteed_credit_partners(restaurant_id,business_id,status,settlement_currency_code,created_by) VALUES(NULL,$1,'active','HTG',$2) RETURNING id",[b,admin])).id;
    await pool.query("INSERT INTO oxsteed_credit_partner_agreements(partner_id,version,status,starts_at,allowed_order_types,allowed_categories,requires_customer_entitlement,created_by,approved_by) VALUES($1,1,'active',NOW()-INTERVAL '1 day','{products}','{}',false,$2,$2)",[partner,admin]);
    await pool.query("INSERT INTO credit_participants(partner_id,participant_type,business_id,status,didit_verified,didit_verified_at,allowed_surfaces) VALUES($1,'product_seller',$2,'active',true,NOW(),'{products}')",[partner,b]);
    await credit.loadCustomerCredit({customerId:buyer,amountCents:10000,currencyCode:'HTG',idempotencyKey:'material-fixture-load-'+buyer,actorUserId:admin,reason:'Disposable material fixture',referenceType:'test_seed',referenceId:buyer});
    warehouse=(await row("INSERT INTO warehouses(code,name,country) VALUES($1,'Material Test Hub','HT') RETURNING id",[id()])).id;
    tenant=(await row('INSERT INTO wms_tenants(operator_business_id) VALUES($1) RETURNING id',[op])).id;
    const sellerClient=(await row("INSERT INTO wms_clients(tenant_id,owner_kind,business_id) VALUES($1,'merchant',$2) RETURNING id",[tenant,b])).id;
    targetClient=(await row("INSERT INTO wms_clients(tenant_id,owner_kind,business_id) VALUES($1,'merchant',$2) RETURNING id",[tenant,customer])).id;
    sourceSite=(await row('INSERT INTO wms_custodies(tenant_id,client_id,warehouse_id) VALUES($1,$2,$3) RETURNING id',[tenant,sellerClient,warehouse])).id;
    site=(await row('INSERT INTO wms_custodies(tenant_id,client_id,warehouse_id) VALUES($1,$2,$3) RETURNING id',[tenant,targetClient,warehouse])).id;
    await pool.query('INSERT INTO hub_ops_sites(custody_id,enabled,approved_by,approved_at) VALUES($1,true,$2,NOW()),($3,true,$2,NOW())',[site,admin,sourceSite]);
    await pool.query('INSERT INTO wms_portal_grants(custody_id,user_id,can_request,can_read_charges) VALUES($1,$2,true,true)',[site,buyer]);
    await pool.query('INSERT INTO wms_assignments(custody_id,user_id) VALUES($1,$2)',[site,operator]);
    const station=(await row("INSERT INTO credit_stations(owner_user_id,name,country_code,status,latitude,longitude,training_completed_at,identity_verified_at) VALUES($1,'Material Station','HT','active',18.5,-72.3,NOW(),NOW()) RETURNING id",[operator])).id;
    await pool.query('INSERT INTO hub_commerce_sites(custody_id,origin_station_id,enabled,approved_by,approved_at) VALUES($1,$2,true,$3,NOW())',[sourceSite,station,admin]);
    const product=(await row("INSERT INTO marketplace_products(source,name,price_cents,currency) VALUES('internal','Material fixture',100,'HTG') RETURNING id")).id;
    const offer=id(),bp=id(),item=id();order=id();sku=id();asn=id();
    await seed(async c=>{
      await c.query("INSERT INTO wms_commerce_offers(id,business_product_id,revision,request_id,actor_id,currency,decimals,unit_minor) VALUES($1,$2,1,$3,$4,'HTG',2,100)",[offer,bp,id(),seller]);
      await c.query("INSERT INTO hub_marketplace_listings(marketplace_product_id,custody_id,business_product_id,offer_id,plan_id,lot) VALUES($1,$2,$3,$4,$5,'LOT-A')",[product,sourceSite,bp,offer,id()]);
      await c.query("INSERT INTO wms_items(id,tenant_id,client_id,sku,barcode,length_mm,width_mm,height_mm,weight_g,base_uom,track_lot,track_serial,track_expiry) VALUES($1,$2,$3,'STOCK-A','BAR-A',10,10,10,10,'EA',true,false,false)",[item,tenant,targetClient]);
      await c.query('INSERT INTO wms_skus(id,custody_id,tenant_id,client_id,warehouse_id,item_id) VALUES($1,$2,$3,$4,$5,$6)',[sku,site,tenant,targetClient,warehouse,item]);
      await c.query("INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind) VALUES($1,$2,$3,$4,$5,'asn')",[asn,site,operator,id(),digest()]);
      await c.query("INSERT INTO wms_asns(id,custody_id,code) VALUES($1,$2,'ASN-A')",[asn,site]);
      await c.query("INSERT INTO wms_asn_lines(asn_id,custody_id,sku_id,expected,extra,lot) VALUES($1,$2,$3,3,0,'LOT-A')",[asn,site,sku]);
    });
    await pool.query("INSERT INTO hub_marketplace_orders(id,custody_id,buyer_user_id,seller_business_id,marketplace_product_id,offer_id,station_id,quantity,unit_minor,tax_minor,tax_snapshot,total_minor,expires_at,state,package_code) VALUES($1,$2,$3,$4,$5,$6,$7,3,100,1,'{}',301,NOW()+INTERVAL '30 minutes','allocated','PKG-MATERIAL')",[order,sourceSite,buyer,b,product,offer,station]);
    const market=(await row("INSERT INTO marketplace_orders(customer_id,total_cents,subtotal_cents,tax_cents,shipping_cents,currency_code,status,payment_method,fulfillment_method,tax_snapshot,hub_marketplace_order_id) VALUES($1,301,300,1,0,'HTG','pending','hub_credit_hold','pickup','{}',$2) RETURNING id",[buyer,order])).id;
    await pool.query("INSERT INTO marketplace_order_items(order_id,product_id,quantity,unit_price_cents,total_price_cents) VALUES($1,$2,3,100,300)",[market,product]);
    const shipment=(await row("INSERT INTO logistics_shipments(tracking_code,sender_user_id,recipient_user_id,recipient_name,origin_station_id,dest_station_id,contents_category,weight_grams,currency,total_minor,payment_mode,escrow_state,status,pickup_code_hash,idempotency_key,hub_marketplace_order_id) VALUES($1,$2,$3,'Synthetic',$4,$4,'general',100,'HTG',0,'credit_escrow','held','at_dest_station','synthetic-not-usable',$5,$6) RETURNING id",[id().slice(0,20),seller,buyer,station,id(),order])).id;
    await pool.query('UPDATE hub_marketplace_orders SET canonical_marketplace_order_id=$2 WHERE id=$1',[order,market]);
    await tx(finance.holdOrder,{orderId:order,custodyId:sourceSite,buyerUserId:buyer,expiresAt:new Date(Date.now()+3600000)});
    await pool.query("UPDATE hub_marketplace_orders SET state='at_station',shipment_id=$2 WHERE id=$1",[order,shipment]);
    purchase=(await tx(async(db,args)=>{
      const paid=await finance.collectOrder(db,args);
      await db.query("UPDATE hub_marketplace_orders SET state='collected' WHERE id=$1",[order]);
      await db.query("UPDATE marketplace_orders SET status='paid' WHERE id=$1",[market]);
      await db.query("UPDATE marketplace_orders SET status='processing' WHERE id=$1",[market]);
      await db.query("UPDATE marketplace_orders SET status='completed',completed_at=now(),delivered_at=now() WHERE id=$1",[market]);
      await db.query("UPDATE logistics_shipments SET status='delivered',escrow_state='released',delivered_at=now() WHERE id=$1",[shipment]);
      return paid;
    },{orderId:order,custodyId:sourceSite,shipmentId:shipment})).purchaseId;
  },120000);
  afterAll(async()=>{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await pool?.end();});
  const bind=(over={})=>tx(material.bindSource,{custodyId:site,actorUserId:buyer,body:{orderId:order,asnId:asn,skuId:sku,acceptedMinor:'301',confirmed:true},...over});
  const alloc=(over={})=>tx(material.allocateReceipt,{custodyId:site,actorUserId:operator,body:{orderId:order,lineId:receipt,packageCode:'PKG-MATERIAL',confirmed:true},...over});
  test('real captured source binds once, only independent operator exact receipt and exact cumulative issued cost; refund invalidates',async()=>{
    await expect(bind({actorUserId:outsider})).rejects.toMatchObject({code:'hub_material_scope'});
    await expect(bind({body:{orderId:order,asnId:asn,skuId:sku,acceptedMinor:'300',confirmed:true}})).rejects.toMatchObject({code:'hub_material_purchase'});
    expect((await tx(material.eligibleOrders,{custodyId:site,actorUserId:buyer})).orders).toEqual([expect.objectContaining({orderId:order,quantity:'3',materialMinor:'301',lot:'LOT-A'})]);
    const linked=await bind();expect(linked.purchaseId).toBe(purchase);expect((await bind()).replayed).toBe(true);
    await expect(pool.query('UPDATE hub_material_sources SET material_minor=1 WHERE order_id=$1',[order])).rejects.toBeTruthy();
    lpn=id();receipt=id();const receive=id(),bin=id(),reconcile=id();
    await seed(async c=>{
      await c.query("INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind,receipt_ref) VALUES($1,$2,$3,$4,$5,'receive','RCPT-A'),($6,$2,$3,$7,$8,'reconcile',NULL)",[receive,site,operator,id(),digest(),reconcile,id(),digest()]);
      await c.query("INSERT INTO wms_lpns(id,custody_id,policy_version,receipt_id,code,container,asn_id) VALUES($1,$2,1,$3,'LPN-A','pallet',$4)",[lpn,site,receive,asn]);
      await c.query("INSERT INTO wms_receipt_lines(id,custody_id,tenant_id,client_id,warehouse_id,lpn_id,operation_id,sku_id,uom,entered_quantity,book_delta,lot) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'EA','3',3,'LOT-A')",[receipt,site,tenant,targetClient,warehouse,lpn,receive,sku]);
      await c.query("INSERT INTO wms_movements(id,custody_id,lpn_id,kind,destination_bin,reason) VALUES($1,$2,$3,'receive',$4,'receive')",[receive,site,lpn,bin]);
      await c.query('INSERT INTO hub_ops_intakes(custody_id,lpn_id,pallet_id,appointment_id) VALUES($1,$2,$3,$4)',[site,lpn,id(),id()]);
    });
    await expect(alloc()).rejects.toMatchObject({code:'23514'});
    await seed(c=>c.query("INSERT INTO wms_reconciliations(id,custody_id,asn_id,outcome) VALUES($1,$2,$3,'exact')",[reconcile,site,asn]));
    await expect(alloc({actorUserId:buyer})).rejects.toMatchObject({code:'hub_material_scope'});
    await expect(alloc({body:{orderId:order,lineId:receipt,packageCode:'WRONG',confirmed:true}})).rejects.toMatchObject({code:'hub_material_package'});
    const funded=await alloc();expect(funded.lineId).toBe(receipt);expect(funded.materialMinor).toBeUndefined();expect(funded.purchaseId).toBeUndefined();
    expect((await alloc()).replayed).toBe(true);
    await expect(pool.query('DELETE FROM hub_material_allocations WHERE order_id=$1',[order])).rejects.toBeTruthy();
    planA=id();planB=id();
    await seed(async c=>{
      for(const [plan,units] of [[planA,1],[planB,2]]){
        const move=id();
        await c.query("INSERT INTO wms_assembly_plans(id,custody_id,bom_draft_id,workstation_reservation_id,batch_count,output_units,actor_id,country,request_digest,fingerprint) VALUES($1,$2,$3,$4,1,1,$5,'HT',$6,$7)",[plan,site,id(),id(),buyer,digest(),digest()]);
        await c.query("INSERT INTO wms_assembly_plan_inputs(plan_id,custody_id,line_id,lpn_id,sku_id,position_event,units) VALUES($1,$2,$3,$4,$5,$6,$7)",[plan,site,receipt,lpn,sku,receive,units]);
        await c.query('INSERT INTO wms_assembly_issues(plan_id,custody_id,actor_id) VALUES($1,$2,$3)',[plan,site,operator]);
        await c.query('INSERT INTO wms_assembly_issue_seals(plan_id,custody_id) VALUES($1,$2)',[plan,site]);
        await c.query("INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind) VALUES($1,$2,$3,$4,$5,'assembly_issue')",[move,site,operator,id(),digest()]);
        await c.query("INSERT INTO wms_movements(id,custody_id,lpn_id,kind,source_bin,destination_bin,reason,assembly_plan_id,assembly_line_id,assembly_units) VALUES($1,$2,$3,'assembly_issue',$4,$4,'assembly_component',$5,$6,$7)",[move,site,lpn,bin,plan,receipt,units]);
      }
    });
    const cost=planId=>tx(material.batchMaterialCost,{custodyId:site,planId,merchantUserId:buyer});
    expect(await cost(planA)).toEqual({complete:true,materialMinor:'100',blockers:[]});
    expect(await cost(planB)).toEqual({complete:true,materialMinor:'201',blockers:[]});
    await tx(credit.refundCreditInTransaction,{purchaseTransactionId:purchase,amountCents:1,idempotencyKey:'material-native-refund-'+order,actorUserId:admin,reason:'synthetic partial refund'});
    expect(await cost(planA)).toEqual({complete:false,materialMinor:null,blockers:['source_unverified']});
    expect(await cost(planB)).toEqual({complete:false,materialMinor:null,blockers:['source_unverified']});
  },120000);
});
