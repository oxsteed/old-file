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
    const raw=()=>tx(material.linkedMaterialInventory,{custodyId:site,merchantUserId:buyer});
    expect(await raw()).toMatchObject({acquisitionMinor:'301',awaitingReceiptMinor:'301',issuedMinor:'0',remainingRawMinor:'0',reconciliationRequired:false});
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
    expect(await raw()).toMatchObject({acquisitionMinor:'301',awaitingReceiptMinor:'0',issuedMinor:'0',remainingRawMinor:'301',reconciliationRequired:false});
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
    expect(await raw()).toMatchObject({acquisitionMinor:'301',issuedMinor:'301',remainingRawMinor:'0',reconciliationRequired:false});
    await tx(credit.refundCreditInTransaction,{purchaseTransactionId:purchase,amountCents:1,idempotencyKey:'material-native-refund-'+order,actorUserId:admin,reason:'synthetic partial refund'});
    expect(await cost(planA)).toEqual({complete:false,materialMinor:null,blockers:['source_unverified']});
    expect(await cost(planB)).toEqual({complete:false,materialMinor:null,blockers:['source_unverified']});
    expect(await raw()).toMatchObject({acquisitionMinor:null,issuedMinor:null,remainingRawMinor:null,reconciliationRequired:true});
  },120000);
  test('supplier attested USD material invoice atomically converts exact HTG principal and fee, then canonical invoice purchase; exact receipt and refund invalidate cost',async()=>{
    const supplier=require('../services/hubSupplierMaterialService');
    const fx=require('../services/oxsteedCreditCurrencyConversionService');
    set('BUSINESS_INVOICE_CREDIT_PAY_ENABLED','1');
    await pool.query("UPDATE platform_features SET access_level='public',requires_license=false WHERE key='businessInvoiceCreditPay'");
    require('../services/access/featureRegistry').invalidate();await require('../services/access/featureRegistry').getRegistry();
    const supplierUser=await user(),supplierBiz=(await row("INSERT INTO businesses(user_id,business_name) VALUES($1,'Synthetic invoice supplier') RETURNING id",[supplierUser])).id;
    const partner=(await row("INSERT INTO oxsteed_credit_partners(restaurant_id,business_id,status,settlement_currency_code,created_by) VALUES(NULL,$1,'active','USD',$2) RETURNING id",[supplierBiz,admin])).id;
    await pool.query("INSERT INTO oxsteed_credit_partner_agreements(partner_id,version,status,starts_at,allowed_order_types,allowed_categories,requires_customer_entitlement,created_by,approved_by,max_transaction_cents) VALUES($1,1,'active',NOW()-INTERVAL '1 day','{service}','{}',false,$2,$2,2)",[partner,admin]);
    const participant=(await row("INSERT INTO credit_participants(partner_id,participant_type,business_id,status,didit_verified,didit_verified_at,allowed_surfaces,max_ticket_cents) VALUES($1,'invoice_seller',$2,'active',true,NOW(),'{invoices}',100) RETURNING id",[partner,supplierBiz])).id;
    const merchant={id:buyer,email:buyer+'@example.invalid',role:'customer'},issuer={id:supplierUser,role:'customer'},op={id:operator,role:'customer'};
    const invoice=(await row("INSERT INTO business_invoices(user_id,business_id,invoice_number,client_name,client_email,status,subtotal,tax_amount,total,amount_paid,currency_code,line_items,sent_at) VALUES($1,$2,$3,'Synthetic',$4,'sent',0.03,0,0.03,0,'USD',$5::jsonb,NOW()) RETURNING id",[supplierUser,supplierBiz,id(),merchant.email,JSON.stringify([{description:'Synthetic raw materials',type:'item',quantity:3,unit_price:0.01}])])).id;
    const asn2=id();await seed(async c=>{
      await c.query("INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind) VALUES($1,$2,$3,$4,$5,'asn')",[asn2,site,operator,id(),digest()]);
      await c.query("INSERT INTO wms_asns(id,custody_id,code) VALUES($1,$2,'ASN-INVOICE')",[asn2,site]);
      await c.query("INSERT INTO wms_asn_lines(asn_id,custody_id,sku_id,expected,extra,lot) VALUES($1,$2,$3,3,0,'LOT-INVOICE')",[asn2,site,sku]);
    });
    const [candidate]=await Promise.all([tx(supplier.candidates,{custodyId:site,user:merchant,body:{invoiceId:String(invoice)}}),expect(tx(supplier.candidates,{custodyId:site,user:{...merchant,email:'wrong@example.invalid'},body:{invoiceId:String(invoice)}})).rejects.toMatchObject({code:'hub_supplier_scope'})]);
    expect(candidate).toMatchObject({originalMinor:'3',quantity:'3',currency:'USD',eligibleAsns:[expect.objectContaining({asn_id:asn2})]});
    const args={custodyId:site,user:merchant,body:{invoiceId:String(invoice),asnId:asn2,skuId:sku,invoiceDigest:candidate.invoiceDigest,acceptedOriginalMinor:'3',confirmed:true}};
    // Previously bound ASN of the legacy HTG rail cannot also be used
    // by a supplier invoice, even through a direct insert path.
    await expect(tx(supplier.propose,{...args,body:{...args.body,asnId:asn}})).rejects.toMatchObject({code:'23514'});
    const source=(await tx(supplier.propose,args)).sourceId;
    expect((await tx(supplier.propose,args)).replayed).toBe(true);
    await expect(pool.query('UPDATE hub_supplier_material_sources SET original_minor=1 WHERE id=$1',[source])).rejects.toBeTruthy();
    expect((await tx(supplier.supplierList,{user:issuer})).sources).toEqual([expect.objectContaining({source_id:source})]);
    expect((await tx(supplier.supplierList,{user:{id:outsider}})).sources).toEqual([]);
    const attest={sourceId:source,user:issuer,body:{invoiceDigest:candidate.invoiceDigest,packageCode:'SYNTHETIC-SEALED',confirmed:true}};
    await expect(tx(supplier.attest,{...attest,user:{id:outsider}})).rejects.toMatchObject({code:'hub_supplier_scope'});
    await tx(supplier.attest,attest);expect((await tx(supplier.attest,attest)).replayed).toBe(true);
    // Stored synthetic official-rate fixture: no vendor API/network.
    await pool.query("INSERT INTO credit_fx_reference_rates(source,base_currency,quote_currency,units_per_base,rate_date) VALUES('brh','USD','HTG',130,CURRENT_DATE) ON CONFLICT DO NOTHING");
    const live=await fx.createLiveRateCurrencyQuote({sourceCurrency:'HTG',targetCurrency:'USD',exactTargetMinorUnits:'3',customerId:buyer,actorUserId:buyer,reason:'Synthetic official quote fixture',idempotencyKey:'test-supplier-live-'+source});
    expect(live.quote).toMatchObject({targetAmountMinorUnits:3,sourceCurrencyCode:'HTG',targetCurrencyCode:'USD'});
    const q=(await fx.createCurrencyQuote({sourceCurrencyCode:'HTG',targetCurrencyCode:'USD',sourceAmountMinorUnits:390,targetAmountMinorUnits:3,feeAmountMinorUnits:2,rateNumerator:'1',rateDenominator:'130',provider:'synthetic-reviewed-fixture',providerQuoteReference:source,customerId:buyer,actorUserId:admin,reason:'Synthetic manual exact unit test',idempotencyKey:'test-supplier-quote-'+source})).quote;
    const quote=await tx(supplier.quotePreview,{custodyId:site,user:merchant,sourceId:source,body:{quoteId:q.id}});
    expect(quote).toMatchObject({sourceMinor:'390',targetMinor:'3',feeMinor:'2',totalHtgMinor:'392'});
    const priced=await tx(supplier.pricingPreview,{custodyId:site,user:merchant,sourceId:source,body:{quoteId:q.id,serviceRateBps:200}});
    expect(priced).toMatchObject({quoteEvidenceVerified:true,sourceEvidenceVerified:false,sourceCostMinor:'392',proposedServiceFeeMinor:'7',hypotheticalTotalHtgMinor:'399',actualFeeMinor:'0',activationAllowed:false});
    await expect(tx(supplier.pricingPreview,{custodyId:site,user:merchant,sourceId:source,body:{quoteId:q.id,serviceRateBps:201}})).rejects.toMatchObject({status:400});
    await expect(tx(supplier.pricingPreview,{custodyId:site,user:op,sourceId:source,body:{quoteId:q.id,serviceRateBps:200}})).rejects.toMatchObject({status:403});
    await expect(tx(supplier.pricingPreview,{custodyId:site,user:merchant,sourceId:source,body:{quoteId:q.id,serviceRateBps:200,fxFeeMinor:'0'}})).rejects.toMatchObject({status:400});
    const stillOpen=await pool.query('SELECT status FROM oxsteed_credit_currency_quotes WHERE id=$1',[q.id]);
    expect(stillOpen.rows[0].status).toBe('open');
    const pay={custodyId:site,user:merchant,sourceId:source,body:{quoteId:q.id,sourceMinor:'390',targetMinor:'3',feeMinor:'2',invoiceDigest:candidate.invoiceDigest,confirmed:true}};
    const balance=async()=>String((await row("SELECT balance_cents FROM oxsteed_credit_accounts WHERE customer_id=$1 AND currency_code='HTG' AND account_type='customer_wallet'",[buyer])).balance_cents);
    const before=await balance();
    // A zero-paid amount does not disprove an already-open card intent.
    // This synthetic stored reference never contacts a payment provider.
    await pool.query("UPDATE business_invoices SET stripe_payment_intent_id=$2 WHERE id=$1",[invoice,'pi_fixture_'+source]);
    await expect(tx(supplier.fund,pay)).rejects.toMatchObject({code:'hub_supplier_external_payment'});
    expect(await balance()).toBe(before);
    await pool.query("UPDATE business_invoices SET stripe_payment_intent_id=NULL WHERE id=$1",[invoice]);
    await expect(tx(supplier.fund,{...pay,body:{...pay.body,feeMinor:'0'}})).rejects.toMatchObject({code:'hub_supplier_quote'});
    // The canonical conversion fails closed on an unscreened synthetic
    // customer. Then seed the explicit fresh upstream reviewed result
    // using the same test-only pattern as existing native Credit suites.
    await expect(tx(supplier.fund,pay)).rejects.toMatchObject({code:'credit_sanctions_match'});
    expect(await balance()).toBe(before);
    await pool.query("INSERT INTO oxsteed_credit_sanctions_screenings(subject_type,subject_id,provider,result,payload_hash) VALUES('customer',$1,'manual_review','clear',$2),('partner',$3,'manual_review','clear',$4)",[buyer,'synthetic-reviewed-'+source,String(partner),'synthetic-partner-'+source]);
    // Valid FX but the approved agreement's exact ticket cap refuses the
    // subsequent canonical purchase; the conversion must roll back.
    await expect(tx(supplier.fund,pay)).rejects.toMatchObject({code:'credit_agreement_transaction_limit'});
    expect(await balance()).toBe(before);
    expect((await row("SELECT status FROM oxsteed_credit_currency_quotes WHERE id=$1",[q.id])).status).toBe('open');
    await pool.query('UPDATE oxsteed_credit_partner_agreements SET max_transaction_cents=100 WHERE partner_id=$1',[partner]);
    const paid=await Promise.all([tx(supplier.fund,pay),tx(supplier.fund,pay)]);
    expect(paid.map(x=>x.replayed).sort()).toEqual([false,true]);
    expect(paid[0].valuation).toMatchObject({material_minor:'392',original_minor:'3',fee_minor:'2',quote_id:q.id});
    expect(await balance()).toBe(String(BigInt(before)-392n));
    expect((await row("SELECT status,amount_paid::text FROM business_invoices WHERE id=$1",[invoice]))).toMatchObject({status:'paid',amount_paid:'0.03'});
    expect((await row("SELECT count(*)::int AS n FROM oxsteed_credit_transactions WHERE reference_type='business_invoice' AND reference_id=$1 AND transaction_type='purchase'",[String(invoice)])).n).toBe(1);
    // Independent physical receipt observation fixture; actual immutable
    // allocation and exact issue-cost proof executed below.
    const lpn2=id(),line=id(),receive=id(),bin=id(),reconcile=id();
    await seed(async c=>{
      await c.query("INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind,receipt_ref) VALUES($1,$2,$3,$4,$5,'receive','RCPT-INVOICE'),($6,$2,$3,$7,$8,'reconcile',NULL)",[receive,site,operator,id(),digest(),reconcile,id(),digest()]);
      await c.query("INSERT INTO wms_lpns(id,custody_id,policy_version,receipt_id,code,container,asn_id) VALUES($1,$2,1,$3,'LPN-INVOICE','pallet',$4)",[lpn2,site,receive,asn2]);
      await c.query("INSERT INTO wms_receipt_lines(id,custody_id,tenant_id,client_id,warehouse_id,lpn_id,operation_id,sku_id,uom,entered_quantity,book_delta,lot) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'EA','3',3,'LOT-INVOICE')",[line,site,tenant,targetClient,warehouse,lpn2,receive,sku]);
      await c.query("INSERT INTO wms_movements(id,custody_id,lpn_id,kind,destination_bin,reason) VALUES($1,$2,$3,'receive',$4,'receive')",[receive,site,lpn2,bin]);
      await c.query("INSERT INTO hub_ops_intakes(custody_id,lpn_id,pallet_id,appointment_id) VALUES($1,$2,$3,$4)",[site,lpn2,id(),id()]);
      await c.query("INSERT INTO wms_reconciliations(id,custody_id,asn_id,outcome) VALUES($1,$2,$3,'exact')",[reconcile,site,asn2]);
    });
    const alloc={custodyId:site,user:op,sourceId:source,body:{lineId:line,packageCode:'SYNTHETIC-SEALED',confirmed:true}};
    await expect(tx(supplier.allocate,{...alloc,body:{...alloc.body,packageCode:'wrong'}})).rejects.toMatchObject({code:'hub_supplier_scope'});
    await expect(pool.query("INSERT INTO hub_supplier_material_allocations(source_id,custody_id,line_id,lpn_id,operator_user_id,package_digest) VALUES($1,$2,$3,$4,$5,$6)",[source,site,line,lpn2,operator,'0'.repeat(64)])).rejects.toMatchObject({code:'23514'});
    expect(await tx(supplier.allocate,alloc)).toMatchObject({lineId:line,replayed:false});
    expect((await tx(supplier.allocate,alloc)).replayed).toBe(true);
    const plan=id(),move=id();
    await seed(async c=>{
      await c.query("INSERT INTO wms_assembly_plans(id,custody_id,bom_draft_id,workstation_reservation_id,batch_count,output_units,actor_id,country,request_digest,fingerprint) VALUES($1,$2,$3,$4,1,1,$5,'HT',$6,$7)",[plan,site,id(),id(),buyer,digest(),digest()]);
      await c.query("INSERT INTO wms_assembly_plan_inputs(plan_id,custody_id,line_id,lpn_id,sku_id,position_event,units) VALUES($1,$2,$3,$4,$5,$6,2)",[plan,site,line,lpn2,sku,receive]);
      await c.query('INSERT INTO wms_assembly_issues(plan_id,custody_id,actor_id) VALUES($1,$2,$3)',[plan,site,operator]);
      await c.query('INSERT INTO wms_assembly_issue_seals(plan_id,custody_id) VALUES($1,$2)',[plan,site]);
      await c.query("INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind) VALUES($1,$2,$3,$4,$5,'assembly_issue')",[move,site,operator,id(),digest()]);
      await c.query("INSERT INTO wms_movements(id,custody_id,lpn_id,kind,source_bin,destination_bin,reason,assembly_plan_id,assembly_line_id,assembly_units) VALUES($1,$2,$3,'assembly_issue',$4,$4,'assembly_component',$5,$6,2)",[move,site,lpn2,bin,plan,line]);
    });
    const cost=()=>tx(material.batchMaterialCost,{custodyId:site,planId:plan,merchantUserId:buyer});
    expect(await cost()).toEqual({complete:true,materialMinor:'261',blockers:[]});
    await tx(credit.refundCreditInTransaction,{purchaseTransactionId:paid[0].valuation.purchase_id,amountCents:1,idempotencyKey:'supplier-test-refund-'+source,actorUserId:admin,reason:'Synthetic partial refund'});
    expect(await cost()).toEqual({complete:false,materialMinor:null,blockers:['source_unverified']});
    expect((await tx(supplier.list,{custodyId:site,user:merchant,mode:'merchant'})).sources[0].state).toBe('source_unverified');
  },120000);
});
