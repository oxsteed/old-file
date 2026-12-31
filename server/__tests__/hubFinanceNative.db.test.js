'use strict';
// Actual canonical Credit journal in a uniquely disposable migrated DB.
// Fixture setup supplies synthetic upstream warehouse allocation identities;
// no role, trigger, or ledger guard is disabled during financial operations.
jest.unmock('pg');jest.unmock('../db');jest.unmock('../utils/transaction');
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const crypto=require('crypto');
const url=process.env.HUB_FINANCE_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(process.env.NODE_ENV!=='test'||u.search||u.hash||!['postgres:','postgresql:'].includes(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/hub_finance_test')throw Error('Disposable local hub_finance_test required');process.env.DATABASE_URL=url;}
else if(process.env.HUB_FINANCE_REQUIRE_DB_TESTS==='true')throw Error('Hub finance isolated database URL required');
(url?describe:describe.skip)('Hub canonical financial settlement',()=>{
 let pool,credit,finance,access,tx,admin,buyer,merchant,operator,business,operatorBusiness,site,station,product,offer,partner,shipment,rentalPartner,tenant,client,warehouse;
 const oldEnv={};const set=(k,v)=>{oldEnv[k]=process.env[k];process.env[k]=v;};
 const id=()=>crypto.randomUUID();
 const row=async(sql,params=[])=>{const {rows}=await pool.query(sql,params);return rows[0];};
 async function user(role='customer'){const uid=id();await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,country,didit_status,didit_verified_at,didit_document_country) VALUES($1,$2,'synthetic-unusable','Hub','Fixture',$3,true,'HT','verified',NOW(),'HT')",[uid,uid+'@example.invalid',role]);return uid;}
 beforeAll(async()=>{
  pool=require('../db');const actual=await row('SELECT current_database() AS name');expect(actual.name).toBe('hub_finance_test');
  credit=require('../services/oxsteedCreditService');finance=require('../services/hubFinanceService');access=require('../services/access/featureRegistry');
  const {withTransaction}=require('../utils/transaction');tx=(fn,args)=>withTransaction(pool,db=>fn(db,args),'hub_finance_native');
  set('OXSTEED_HUB_OPERATIONS_ENABLED','true');set('WMS_RUNTIME_ENABLED','true');set('OXSTEED_HUB_TRIAL','false');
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
  product=(await row("INSERT INTO marketplace_products(source,name,price_cents,currency) VALUES('internal','Synthetic bars',500,'HTG') RETURNING id")).id;
  // Isolated upstream allocation fixture only. The production WMS offer
  // publishing/receipt entrypoints are exercised by commerce's own suite.
  // This test seeds an immutable offer identity without constructing every
  // warehouse assembly record; actual order/hold/ledger writes use normal FK/guards.
  offer=id();const seeded=await pool.connect();
  try{await seeded.query('BEGIN');await seeded.query('SET LOCAL session_replication_role=replica');
    await seeded.query("INSERT INTO wms_commerce_offers(id,business_product_id,revision,request_id,actor_id,currency,decimals,unit_minor) VALUES($1,$2,1,$3,$4,'HTG',2,500)",[offer,id(),id(),merchant]);
    await seeded.query('COMMIT');}catch(e){await seeded.query('ROLLBACK');throw e;}finally{seeded.release();}
  shipment=(await row("INSERT INTO logistics_shipments(tracking_code,sender_user_id,recipient_user_id,recipient_name,origin_station_id,dest_station_id,contents_category,weight_grams,currency,total_minor,payment_mode,escrow_state,status,pickup_code_hash,idempotency_key) VALUES($1,$2,$3,'Synthetic',$4,$4,'general',100,'HTG',0,'credit_escrow','held','at_dest_station','synthetic-not-usable',$5) RETURNING id",[id().slice(0,20),merchant,buyer,station,id()])).id;
 },120000);
 afterAll(async()=>{for(const [k,v] of Object.entries(oldEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await pool?.end();});
 async function balance(){const r=await row("SELECT balance_cents,reserved_cents FROM oxsteed_credit_accounts WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code='HTG'",[buyer]);return [Number(r.balance_cents),Number(r.reserved_cents)];}
 async function payable(){const r=await row("SELECT balance_cents FROM oxsteed_credit_accounts WHERE account_type='partner_payable' AND partner_id=$1 AND currency_code='HTG'",[partner]);return Number(r?.balance_cents||0);}
 async function order(taxMinor=0){const oid=id();await pool.query("INSERT INTO hub_marketplace_orders(id,custody_id,buyer_user_id,seller_business_id,marketplace_product_id,offer_id,station_id,quantity,unit_minor,tax_minor,tax_snapshot,total_minor,expires_at,state) VALUES($1,$2,$3,$4,$5,$6,$7,10,500,$8,'{}',$9,NOW()+INTERVAL '30 minutes','allocated')",[oid,site,buyer,business,product,offer,station,taxMinor,5000+taxMinor]);return oid;}
 const args=oid=>({orderId:oid,custodyId:site,buyerUserId:buyer,expiresAt:new Date(Date.now()+3600000)});
 test('concurrent exact holds reserve only; capture after collection settles once; full refund reconciles',async()=>{
  const oid=await order(500),before=await balance(),p=await payable();
  await expect(tx(finance.holdOrder,{...args(oid),buyerUserId:operator})).rejects.toMatchObject({code:'hub_finance_scope'});
  const [a,b]=await Promise.all([tx(finance.holdOrder,args(oid)),tx(finance.holdOrder,args(oid))]);expect(a.holdId).toBe(b.holdId);
  expect(await balance()).toEqual([before[0],before[1]+5500]);expect(await payable()).toBe(p);
  await expect(tx(finance.collectOrder,{orderId:oid,custodyId:site,shipmentId:shipment})).rejects.toMatchObject({code:'hub_finance_shipment'});
  await pool.query("UPDATE hub_marketplace_orders SET state='at_station',shipment_id=$2 WHERE id=$1",[oid,shipment]);
  const result=await tx(async(db,v)=>{const r=await finance.collectOrder(db,v);await db.query("UPDATE hub_marketplace_orders SET state='collected' WHERE id=$1",[oid]);return r;},{orderId:oid,custodyId:site,shipmentId:shipment});
  expect((await tx(finance.collectOrder,{orderId:oid,custodyId:site,shipmentId:shipment})).purchaseId).toBe(result.purchaseId);
  expect(await balance()).toEqual([before[0]-5500,before[1]]);expect(await payable()).toBe(p+5500);
  const beforeRefund=await tx(finance.statement,{custodyId:site,actorUserId:merchant});
  expect(beforeRefund.totals).toMatchObject({grossMinor:'5500',productSubtotalCapturedMinor:'5000',taxCapturedMinor:'500',taxLiabilityMinor:'500',merchantReceiptsMinor:'5500',netSaleEarningsMinor:'5000',heldMinor:'0'});
  await expect(tx(finance.cancelOrder,{orderId:oid,custodyId:site})).rejects.toMatchObject({code:'hub_finance_stage'});
  // Simulate an already-settled payout via the real journal, no provider.
  const purchaseRow=await row('SELECT * FROM oxsteed_credit_transactions WHERE id=$1',[result.purchaseId]);
  const {createSettlement,transitionSettlement}=require('../services/oxsteedCreditAdminService');
  const {settlement}=await createSettlement({partnerId:partner,agreementId:purchaseRow.agreement_id,
    periodStart:new Date(Date.now()-3600000),periodEnd:new Date(),idempotencyKey:'synthetic-payout-'+oid,
    actorUserId:admin,reason:'Synthetic settlement fixture',settlementTotals:{grossCents:5500,refundCents:0,feeCents:0}});
  await transitionSettlement({settlementId:settlement.id,targetStatus:'approved',actorUserId:admin,reason:'Synthetic approval'});
  await transitionSettlement({settlementId:settlement.id,targetStatus:'paid',actorUserId:admin,reason:'Synthetic settled payout',paymentReference:'bank:synthetic-'+oid});
  expect(await payable()).toBe(p);
  // An external canonical partial refund must neither be repeated nor
  // counted as a guessed tax apportionment in the statement.
  await tx(credit.refundCreditInTransaction,{purchaseTransactionId:result.purchaseId,amountCents:100,
    idempotencyKey:'synthetic-partial-'+oid,actorType:'admin',actorUserId:admin,reason:'Synthetic partial adjustment'});
  const partial=await tx(finance.statement,{custodyId:site,actorUserId:merchant});
  expect(partial.totals).toMatchObject({refundedMinor:'100',taxLiabilityMinor:null,netSaleEarningsMinor:null,profitMinor:null});
  expect(partial.blockers).toContain('partial_refund_tax_allocation_required');
  await pool.query("UPDATE hub_marketplace_orders SET state='return_received' WHERE id=$1",[oid]);
  const [r1,r2]=await Promise.all([tx(finance.cancelOrder,{orderId:oid,custodyId:site}),tx(finance.cancelOrder,{orderId:oid,custodyId:site})]);
  expect(r1.refundId).toBe(r2.refundId);expect(await balance()).toEqual(before);expect(await payable()).toBe(p-5500);
  await pool.query("UPDATE hub_marketplace_orders SET state='refunded' WHERE id=$1",[oid]);
  const report=await tx(finance.statement,{custodyId:site,actorUserId:merchant});expect(report.totals).toMatchObject({grossMinor:'5500',refundedMinor:'5500',productSubtotalCapturedMinor:'5000',taxCapturedMinor:'500',taxLiabilityMinor:'0',netSaleEarningsMinor:'0',heldMinor:'0'});
  await expect(tx(finance.statement,{custodyId:site,actorUserId:buyer})).rejects.toMatchObject({code:'hub_finance_scope'});
 });
 test('explicit renewal after release, then cancellation restores exactly once',async()=>{
  const oid=await order(),before=await balance(),h=await tx(finance.holdOrder,args(oid));
  await tx(credit.releaseCreditHoldSystemInTransaction,{holdId:h.holdId,reason:'Synthetic released authorization'});
  const fresh=await tx(finance.renewOrder,args(oid));expect(fresh.holdId).not.toBe(h.holdId);
  expect(await balance()).toEqual([before[0],before[1]+5000]);
  await pool.query("UPDATE hub_marketplace_orders SET state='cancelled' WHERE id=$1",[oid]);
  await tx(finance.cancelOrder,{orderId:oid,custodyId:site});await tx(finance.cancelOrder,{orderId:oid,custodyId:site});
  expect(await balance()).toEqual(before);
 });

 test('rental requires exact paid canonical funding before confirm, cancellation retries canonical refund',async()=>{
  const resource=id(),rate=id(),rid=id();
  await pool.query("INSERT INTO wms_capacity_resources(id,tenant_id,warehouse_id,kind,total_units) VALUES($1,$2,$3,'pallet',2)",[resource,tenant,warehouse]);
  await pool.query("INSERT INTO wms_capacity_entitlements(resource_id,tenant_id,client_id,custody_id,warehouse_id,active,can_reserve,can_cancel) VALUES($1,$2,$3,$4,$5,true,true,true)",[resource,tenant,client,site,warehouse]);
  // Seed only the accepted capacity quote upstream; this suite exercises
  // the real payment/transition guard, not the separate WMS rate reviewer.
  const f=await pool.connect();try{await f.query('BEGIN');await f.query('SET LOCAL session_replication_role=replica');
   await f.query("INSERT INTO wms_capacity_reservations(id,tenant_id,warehouse_id,resource_id,custody_id,client_id,actor_id,rate_draft_id,resource_kind,request_digest,units,starts_at,ends_at,currency,price_minor,pricing_version,status,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'pallet',$9,1,NOW()+interval '10 minutes',NOW()+interval '70 minutes','HTG',200,1,'held',NOW()+interval '5 minutes')",[rid,tenant,warehouse,resource,site,client,merchant,rate,crypto.randomBytes(32).toString('hex')]);
   await f.query('COMMIT');}catch(e){await f.query('ROLLBACK');throw e;}finally{f.release();}
  await expect(pool.query("UPDATE wms_capacity_reservations SET status='confirmed' WHERE id=$1",[rid])).rejects.toMatchObject({code:'23514'});
  const input={reservationId:rid,actorUserId:merchant,acceptedMinor:'200',currency:'HTG'};
  await expect(tx(finance.fundRental,{...input,acceptedMinor:'201'})).rejects.toMatchObject({code:'hub_finance_terms'});
  await expect(tx(finance.fundRental,{...input,actorUserId:buyer})).rejects.toMatchObject({code:'hub_finance_scope'});
  const [a,b]=await Promise.all([tx(finance.fundRental,input),tx(finance.fundRental,input)]);
  expect(a.purchaseId).toBe(b.purchaseId);
  await pool.query("UPDATE wms_capacity_reservations SET status='confirmed' WHERE id=$1",[rid]);
  await pool.query("UPDATE wms_capacity_reservations SET status='cancelled' WHERE id=$1",[rid]);
  expect(await finance.reconcileRentalRefunds({pool,limit:10})).toEqual({refunded:1,pending:0});
  expect(await finance.reconcileRentalRefunds({pool,limit:10})).toEqual({refunded:0,pending:0});
  const result=await tx(finance.cancelRental,{reservationId:rid});expect(result.state).toBe('refunded');expect(result.refundId).toBeTruthy();
  const wallet=await row("SELECT balance_cents FROM oxsteed_credit_accounts WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code='HTG'",[merchant]);
  expect(Number(wallet.balance_cents)).toBe(100000);
 });
});
