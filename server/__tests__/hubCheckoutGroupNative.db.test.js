'use strict';
// Disposable native proof: actual restricted publication/allocation, exact
// independent holds, parcel escrow, pickup/return and group scope. Upstream
// already-reviewed QA identity and physical transit arrivals alone are
// synthetic fixture premises, never money or live providers.
jest.unmock('pg');jest.unmock('../db');jest.unmock('../utils/transaction');
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const url=process.env.HUB_GROUP_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(process.env.NODE_ENV!=='test'||u.search||u.hash||!['postgres:','postgresql:'].includes(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/hub_group_test')throw Error('Disposable local hub_group_test required');process.env.DATABASE_URL=url;}
else if(process.env.HUB_GROUP_REQUIRE_DB_TESTS==='true')throw Error('Hub group isolated database URL required');
(url?describe:describe.skip)('Hub split checkout groups native PostgreSQL',()=>{
 let pool,svc,credit,admin,buyer,reviewer,refunder,one,two,A,B,C,roleEnabled=false;
 const env={};const set=(k,v)=>{if(!Object.hasOwn(env,k))env[k]=process.env[k];process.env[k]=v;};
 const id=()=>crypto.randomUUID(),row=async(q,a=[])=>{const {rows}=await pool.query(q,a);return rows[0];};
 async function user(role='customer'){const uid=id();await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,country,didit_status,didit_verified_at,didit_document_country) VALUES($1,$2,'synthetic-invalid','Group','Fixture',$3,true,'HT','verified',NOW(),'HT')",[uid,uid+'@example.invalid',role]);return uid;}
 async function grantCredit(uid){await pool.query("INSERT INTO platform_feature_grants(feature_key,user_id,source,granted_by,expires_at) VALUES('creditWallet',$1,'admin',$2,NOW()+INTERVAL '1 day')",[uid,admin]);await credit.loadCustomerCredit({customerId:uid,amountCents:100000,currencyCode:'HTG',idempotencyKey:'group-fixture-load-'+uid,actorUserId:admin,reason:'Disposable native fixture',referenceType:'test_seed',referenceId:uid});}
 async function site(label,tca){
  const merchant=await user(),operator=await user();await grantCredit(merchant);
  const business=(await row("INSERT INTO businesses(user_id,business_name,tca_registered) VALUES($1,$2,$3) RETURNING id",[merchant,'Synthetic seller '+label,tca])).id;
  const operatorBusiness=(await row("INSERT INTO businesses(user_id,business_name) VALUES($1,$2) RETURNING id",[operator,'Synthetic operator '+label])).id;
  const partner=(await row("INSERT INTO oxsteed_credit_partners(restaurant_id,business_id,status,settlement_currency_code,created_by) VALUES(NULL,$1,'active','HTG',$2) RETURNING id",[business,admin])).id;
  await pool.query("INSERT INTO oxsteed_credit_partner_agreements(partner_id,version,status,starts_at,allowed_order_types,allowed_categories,requires_customer_entitlement,created_by,approved_by) VALUES($1,1,'active',NOW()-INTERVAL '1 day','{products}','{}',false,$2,$2)",[partner,admin]);
  await pool.query("INSERT INTO credit_participants(partner_id,participant_type,business_id,status,didit_verified,didit_verified_at,allowed_surfaces) VALUES($1,'product_seller',$2,'active',true,NOW(),'{products}')",[partner,business]);
  const warehouse=(await row("INSERT INTO warehouses(code,name,country) VALUES($1,$2,'HT') RETURNING id",[id(),'Synthetic warehouse '+label])).id;
  const tenant=(await row("INSERT INTO wms_tenants(operator_business_id) VALUES($1) RETURNING id",[operatorBusiness])).id;
  const client=(await row("INSERT INTO wms_clients(tenant_id,owner_kind,business_id) VALUES($1,'merchant',$2) RETURNING id",[tenant,business])).id;
  const custody=(await row('INSERT INTO wms_custodies(tenant_id,client_id,warehouse_id) VALUES($1,$2,$3) RETURNING id',[tenant,client,warehouse])).id;
  await pool.query('INSERT INTO wms_portal_grants(custody_id,user_id,can_request,can_read_charges) VALUES($1,$2,true,true)',[custody,merchant]);
  await pool.query('INSERT INTO hub_ops_sites(custody_id,enabled,approved_by,approved_at) VALUES($1,true,$2,NOW())',[custody,admin]);
  const station=(await row("INSERT INTO credit_stations(owner_user_id,name,country_code,status,latitude,longitude,training_completed_at,identity_verified_at) VALUES($1,$2,'HT','active',18.5,-72.3,NOW(),NOW()) RETURNING id",[operator,'Synthetic Station '+label])).id;
  await pool.query('INSERT INTO hub_commerce_sites(custody_id,origin_station_id,enabled,approved_by,approved_at) VALUES($1,$2,true,$3,NOW())',[custody,station,admin]);
  await pool.query("INSERT INTO hub_commerce_destinations(custody_id,station_id,enabled,shelf_capacity) VALUES($1,$2,true,4)",[custody,station]);
  await pool.query("INSERT INTO wms_assignments(custody_id,user_id,can_review,can_configure) VALUES($1,$2,true,true)",[custody,operator]);
  await pool.query("INSERT INTO wms_dispatch_grants VALUES($1,$2,true,true,true)",[custody,operator]);
  await pool.query("INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick) VALUES($1,1,'FIFO',false,false)",[custody]);
  await pool.query("INSERT INTO wms_commerce_grants VALUES($1,$2,true)",[custody,merchant]);
  await pool.query("INSERT INTO wms_commerce_hold_grants VALUES($1,$2,true)",[custody,operator]);
  const floor=require('../services/warehouseCustodyService');
  const command=v=>floor.post(pool,{userId:operator,country:'HT'},custody,{requestId:id(),...v});
  await command({kind:'zone',code:'Z'});
  const z=(await row('SELECT id FROM wms_zones WHERE custody_id=$1',[custody])).id;
  for(const [code,bucket] of [['IN','receiving'],['S','stock'],['OUT','staging']])await command({kind:'bin',zoneId:z,code,bucket,aisle:'A',rack:'R',level:'1',coldChain:false,fastPick:false});
  const bins=(await pool.query('SELECT id,code FROM wms_bins WHERE custody_id=$1',[custody])).rows;
  return {merchant,operator,business,partner,custody,station,command,stockBin:bins.find(b=>b.code==='S').id,inBin:bins.find(b=>b.code==='IN').id};
 }
 async function listing(s,label,barcode,unitMinor,lot){
  const product=(await row("INSERT INTO business_products(business_id,name,sku,price_cents,is_active) VALUES($1,$2,$3,$4,true) RETURNING id",[s.business,'Synthetic '+label,'PROD-'+label,unitMinor])).id;
  const variant=(await row("INSERT INTO business_product_variants(product_id,variant_name,sku) VALUES($1,$2,$3) RETURNING id",[product,label,'VAR-'+label])).id;
  await s.command({kind:'sku',sku:null,barcode,variantId:variant,baseUom:'EA',lengthMm:'1',widthMm:'1',heightMm:'1',weightG:'1',trackLot:true,trackExpiry:false,trackSerial:false,conversions:[]});
  const sku=(await row('SELECT id FROM wms_custody_items WHERE custody_id=$1 AND variant_id=$2',[s.custody,variant])).id;
  const lpnCode='PAL'+id().slice(0,6).toUpperCase();
  const received=await s.command({kind:'receive',lpn:lpnCode,reference:'SYNTHETIC-QA-'+barcode,toBin:s.inBin,policyVersion:'1',container:'pallet',lines:[{skuId:sku,quantity:'100',uom:'EA',lot,serial:null,expiry:null}]});
  const lpn=(await row('SELECT id FROM wms_lpns WHERE receipt_id=$1',[received.operationId])).id,position=await row('SELECT position_event,bin_id FROM wms_lpn_positions WHERE lpn_id=$1',[lpn]);
  await s.command({kind:'putaway',lpnId:lpn,positionEvent:position.position_event,fromBin:position.bin_id,toBin:s.stockBin,reason:'passed'});
  // Already independently QA-approved upstream origin fixture only.
  const plan=id(),f=await pool.connect();try{
   await f.query('BEGIN');await f.query('SET LOCAL session_replication_role=replica');
   await f.query("INSERT INTO wms_assembly_plans(id,custody_id,bom_draft_id,workstation_reservation_id,batch_count,output_units,actor_id,country,request_digest,fingerprint) VALUES($1,$2,$3,$4,1,100,$5,'HT',$6,$7)",[plan,s.custody,id(),id(),s.merchant,crypto.randomBytes(32),crypto.randomBytes(32)]);
   await f.query("INSERT INTO wms_assembly_outputs(plan_id,custody_id,actor_id,lpn_id,operation_id,fingerprint) VALUES($1,$2,$3,$4,$5,$6)",[plan,s.custody,s.operator,lpn,received.operationId,crypto.randomBytes(32)]);
   await f.query("INSERT INTO wms_assembly_quality_releases(plan_id,custody_id,actor_id,lpn_id,operation_id,position_event,destination_bin,fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[plan,s.custody,s.operator,lpn,id(),received.operationId,s.stockBin,crypto.randomBytes(32)]);
   await f.query("UPDATE wms_receipt_lines SET kind='assembly_output',assembly_plan_id=$2 WHERE lpn_id=$1",[lpn,plan]);await f.query('COMMIT');
  }catch(e){await f.query('ROLLBACK');throw e;}finally{f.release();}
  const published=await svc.publish({userId:s.merchant,custodyId:s.custody,productId:product,variantId:variant,planId:plan,unitMinor,expectedRevision:0,requestId:id()});
  return {...published,stationId:s.station,lot};
 }
 beforeAll(async()=>{
  pool=require('../db');expect((await row('SELECT current_database() db')).db).toBe('hub_group_test');
  credit=require('../services/oxsteedCreditService');svc=require('../services/hubCommerceService');
  set('OXSTEED_HUB_OPERATIONS_ENABLED','true');set('WMS_RUNTIME_ENABLED','true');set('OXSTEED_HUB_TRIAL','false');set('OXSTEED_HUB_COMMERCE_ENABLED','true');
  admin=await user('admin');reviewer=await user('super_admin');refunder=await user('super_admin');buyer=await user();
  await pool.query("INSERT INTO feature_flags(key,is_enabled) VALUES('oxsteed_credit_enabled',true) ON CONFLICT(key) DO UPDATE SET is_enabled=true");
  await pool.query("INSERT INTO platform_features(key,sector,access_level,requires_license) VALUES('creditWallet','money','public',false) ON CONFLICT(key) DO UPDATE SET access_level='public'");
  await pool.query("UPDATE platform_sectors SET access_level='public' WHERE key='oxsteed_credit'");await pool.query("UPDATE platform_feature_countries SET countries='{}' WHERE feature_key='creditWallet'");
  const access=require('../services/access/featureRegistry');access.invalidate();await access.getRegistry();await grantCredit(buyer);
  const pre=await row("SELECT rolcanlogin,rolpassword FROM pg_authid WHERE rolname='oxsteed_hub_commerce'");if(pre)expect(pre).toMatchObject({rolcanlogin:false,rolpassword:null});
  const sql=fs.readFileSync(path.join(__dirname,'../staging/wms/hub-commerce-runtime-role.sql'),'utf8');await pool.query(pre?sql.replace(/CREATE ROLE oxsteed_hub_commerce[^;]+;/,''):sql);
  const password=crypto.randomBytes(32).toString('hex');await pool.query("SET password_encryption='scram-sha-256'; ALTER ROLE oxsteed_hub_commerce LOGIN PASSWORD '"+password+"'");roleEnabled=true;
  const ru=new URL(url);ru.username='oxsteed_hub_commerce';ru.password=password;set('HUB_COMMERCE_DATABASE_URL',ru.href);
  one=await site('One',false);two=await site('Two',true);
  A=await listing(one,'Soap','1001',500,'SOAP1');B=await listing(one,'Cloth','1002',700,'CLOTH1');C=await listing(two,'Bowl','2001',1000,'BOWL1');
 },120000);
 afterAll(async()=>{try{await require('../services/hubCommerceRuntime').close?.();}finally{try{if(roleEnabled)await pool.query('ALTER ROLE oxsteed_hub_commerce NOLOGIN PASSWORD NULL');}finally{for(const [k,v] of Object.entries(env)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await pool?.end();}}});
 const wallet=async()=>{const r=await row("SELECT balance_cents,reserved_cents FROM oxsteed_credit_accounts WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code='HTG'",[buyer]);return [Number(r.balance_cents),Number(r.reserved_cents)];};
 const payable=async(s)=>Number((await row("SELECT balance_cents FROM oxsteed_credit_accounts WHERE account_type='partner_payable' AND partner_id=$1 AND currency_code='HTG'",[s.partner]))?.balance_cents||0);
 const available=async(p)=>Number((await row('SELECT available FROM hub_marketplace_catalog WHERE marketplace_product_id=$1',[p.productId])).available);
 const item=(p,quantity)=>({productId:p.productId,stationId:p.stationId,quantity});
 test('atomic exact multi-SKU/multi-merchant request, isolated WMS holds and pickup/refund outcomes',async()=>{
  const items=[item(A,2),item(B,1),item(C,3)],quote=await svc.getGroupQuote({userId:buyer,items});
  expect(quote).toMatchObject({splitMode:'per_listing',currency:'HTG',totalMinor:quote.items.reduce((n,x)=>n+x.totalMinor,0)});
  expect(quote.items.map(x=>x.sellerBusinessId)).toEqual([one.business,one.business,two.business]);expect(quote.items.map(x=>x.lot)).toEqual(['SOAP1','CLOTH1','BOWL1']);expect(quote.items[0].taxMinor).toBe(0);expect(quote.items[2].taxMinor).toBeGreaterThan(0);
  await expect(svc.getGroupQuote({userId:buyer,items:[items[0],items[0]]})).rejects.toMatchObject({code:'hub_commerce_group_duplicate'});
  await expect(svc.getGroupQuote({userId:buyer,items:[items[0],{...items[2],stationId:one.station}]})).rejects.toMatchObject({code:'hub_commerce_station'});
  const request={userId:buyer,requestId:id(),items,quoteFingerprint:quote.quoteFingerprint,totalMinor:quote.totalMinor,currency:'HTG',splitMode:'per_listing',confirmed:true};
  await expect(svc.requestGroup({...request,confirmed:false})).rejects.toMatchObject({code:'hub_commerce_group_terms'});
  await expect(svc.requestGroup({...request,quoteFingerprint:'f'.repeat(64)})).rejects.toMatchObject({code:'hub_commerce_group_quote'});
  expect((await row('SELECT count(*)::int n FROM hub_marketplace_checkout_groups')).n).toBe(0);expect((await row('SELECT count(*)::int n FROM hub_marketplace_orders')).n).toBe(0);
  const before=await wallet(),[g1,g2]=await Promise.all([svc.requestGroup(request),svc.requestGroup(request)]);
  expect(g1.id).toBe(g2.id);expect(g1.orders.map(x=>x.id)).toEqual(g2.orders.map(x=>x.id));expect([g1.replayed,g2.replayed].sort()).toEqual([false,true]);
  expect(g1.orders.map(x=>x.paymentState)).toEqual(['not_authorized','not_authorized','not_authorized']);expect(await wallet()).toEqual(before);expect(await Promise.all([A,B,C].map(available))).toEqual([100,100,100]);
  expect((await row('SELECT count(*)::int n FROM hub_marketplace_checkout_group_items')).n).toBe(3);
  expect((await row('SELECT count(*)::int n FROM marketplace_orders WHERE hub_marketplace_order_id IS NOT NULL')).n).toBe(3);
  await expect(svc.requestGroup({...request,items:[{...items[0],quantity:3},items[1],items[2]]})).rejects.toMatchObject({code:'hub_commerce_group_conflict'});
  await expect(svc.getGroup({userId:one.merchant,groupId:g1.id})).rejects.toMatchObject({code:'hub_commerce_group'});
  expect(await svc.listGroups({userId:two.merchant})).toEqual([]);
  const merchantOrders=await svc.listingOrders({userId:one.merchant});expect(merchantOrders).toHaveLength(2);expect(merchantOrders.every(x=>x.checkout_group_id===null)).toBe(true);
  expect((await svc.listingOrders({userId:buyer})).every(x=>x.checkout_group_id===g1.id)).toBe(true);
  // DB refuses incomplete group or modifying accepted child monetary/Station terms.
  await expect(pool.query("INSERT INTO hub_marketplace_checkout_groups(id,buyer_user_id,item_count,subtotal_minor,tax_minor,total_minor,quote_fingerprint) VALUES($1,$2,2,1,0,1,$3)",[id(),buyer,crypto.randomBytes(32)])).rejects.toMatchObject({code:'23514'});
  await expect(pool.query("UPDATE hub_marketplace_orders SET station_id=$2 WHERE id=$1",[g1.orders[0].id,two.station])).rejects.toMatchObject({code:'23514'});
  const [a,b,c]=g1.orders;await expect(svc.allocate({userId:one.operator,orderId:c.id})).rejects.toMatchObject({code:'hub_commerce_scope'});
  await Promise.all([svc.allocate({userId:one.operator,orderId:a.id}),svc.allocate({userId:two.operator,orderId:c.id})]);
  expect(await Promise.all([A,B,C].map(available))).toEqual([98,100,97]);
  await svc.cancelRequested({userId:buyer,orderId:b.id,confirmed:true});
  await svc.authorize({userId:buyer,orderId:a.id,totalMinor:a.totalMinor,confirmed:true});
  expect(await wallet()).toEqual([before[0],before[1]+a.totalMinor]);
  expect((await svc.getGroup({userId:buyer,groupId:g1.id})).orders.map(x=>x.state)).toEqual(['funds_held','cancelled','allocated']);
  let status=await svc.getGroup({userId:buyer,groupId:g1.id});expect(status.orders.map(x=>x.paymentState)).toEqual(['held','not_authorized','not_authorized']);expect(status.orders[0].heldMinor).toBe(a.totalMinor);
  // Simulate prior canonical authorization expiry/release independently.
  // Group status must not report money held after the hold actually releases.
  const h=await row("SELECT hold_id FROM hub_financial_orders WHERE order_id=$1 AND state='held'",[a.id]);
  await require('../utils/transaction').withTransaction(pool,db=>credit.releaseCreditHoldSystemInTransaction(db,{holdId:h.hold_id,reason:'Disposable prior authorization release'}),'group_expiry_fixture');
  expect((await svc.getGroup({userId:buyer,groupId:g1.id})).orders[0]).toMatchObject({paymentState:'authorization_expired',heldMinor:0,paidMinor:0});
  await svc.authorize({userId:buyer,orderId:a.id,totalMinor:a.totalMinor,confirmed:true,renew:true});

  await svc.authorize({userId:buyer,orderId:c.id,totalMinor:c.totalMinor,confirmed:true});
  await svc.dispatch({userId:two.operator,orderId:c.id,action:'cancel',requestId:id(),input:{}});
  expect(await wallet()).toEqual([before[0],before[1]+a.totalMinor]);expect(await available(C)).toBe(100);expect((await svc.getGroup({userId:buyer,groupId:g1.id})).orders[2].paymentState).toBe('released');
  expect(await payable(one)).toBe(0);expect(await payable(two)).toBe(0);
  // Only listing A ships. Actual WMS pick/pack/stage/ship and parcel escrow.
  const o=await row('SELECT wms_order_id FROM hub_marketplace_orders WHERE id=$1',[a.id]),task=await row('SELECT * FROM wms_next_pick WHERE order_id=$1',[o.wms_order_id]);
  const dispatch=(action,input)=>svc.dispatch({userId:one.operator,orderId:a.id,action,requestId:id(),input});
  await dispatch('pick',{taskId:task.id,bin:task.path,lpn:task.lpn,barcode:task.barcode,units:String(task.units),lot:task.lot,serial:null});
  await dispatch('pack',{packageCode:'GROUPBOX'});
  set('OXSTEED_CREDIT_SERVICE_ADMIN_ID',admin);
  await pool.query("UPDATE logistics_parcel_config SET value='true'::jsonb WHERE key IN ('enabled','station_parcels_enabled')");
  await pool.query("INSERT INTO credit_station_fx_rates(base_currency,quote_currency,rate_micros,spread_bps,updated_by) VALUES('USD','HTG',130000000,0,$1) ON CONFLICT(base_currency,quote_currency) DO UPDATE SET rate_micros=EXCLUDED.rate_micros,spread_bps=0",[admin]);
  const args={userId:one.merchant,orderId:a.id,weightGrams:100},parcelQuote=await svc.quoteParcel(args);
  const parcel=await svc.createParcel({...args,expectedMinor:parcelQuote.totalMinor,confirmed:true});
  await dispatch('stage',{packageCode:'GROUPBOX',lane:'Z|A|R|1|OUT'});await dispatch('ship',{packageCode:'GROUPBOX',lane:'Z|A|R|1|OUT'});
  // Synthetic physical arrival only; approved real merchant-paid escrow
  // and all subsequent custody/pickup/ledger gates still run normally.
  await pool.query("UPDATE logistics_shipments SET status='at_dest_station',arrived_dest_at=NOW() WHERE id=$1",[parcel.shipment.id]);
  await svc.shelve({userId:one.operator,orderId:a.id,shelfCode:'A1',packageCode:'GROUPBOX'});
  const logistics=require('../services/oxsteedLogisticsService'),{pickupCode}=await logistics.issuePickupCode({shipmentId:parcel.shipment.id,userId:buyer});
  await logistics.deliver({shipmentId:parcel.shipment.id,userId:one.operator,pickupCode});
  expect(await wallet()).toEqual([before[0]-a.totalMinor,before[1]]);
  expect(await payable(one)).toBe(a.totalMinor);expect(await payable(two)).toBe(0);
  expect((await svc.getGroup({userId:buyer,groupId:g1.id})).orders.map(x=>x.state)).toEqual(['collected','cancelled','cancelled']);expect((await svc.getGroup({userId:buyer,groupId:g1.id})).orders[0]).toMatchObject({paymentState:'paid',paidMinor:a.totalMinor,refundedMinor:0});
  await svc.requestReturn({userId:buyer,orderId:a.id,reasonCode:'damaged'});
  expect((await svc.getGroup({userId:buyer,groupId:g1.id})).orders[0].disputeState).toBe('open');
  await svc.reviewDispute({userId:reviewer,orderId:a.id,decision:'authorize_return'});
  const revArgs={userId:buyer,orderId:a.id,weightGrams:100,reverse:true},revQuote=await svc.quoteParcel(revArgs);
  const rev=await svc.createParcel({...revArgs,expectedMinor:revQuote.totalMinor,confirmed:true});
  await pool.query("UPDATE logistics_shipments SET status='at_dest_station',arrived_dest_at=NOW() WHERE id=$1",[rev.shipment.id]);
  const rc=await logistics.issuePickupCode({shipmentId:rev.shipment.id,userId:one.merchant});
  await logistics.deliver({shipmentId:rev.shipment.id,userId:one.operator,pickupCode:rc.pickupCode});
  await svc.acceptReturn({userId:one.operator,orderId:a.id,packageCode:'GROUPBOX'});
  await svc.refundReturn({userId:refunder,orderId:a.id,confirmed:true});
  expect((await svc.refundReturn({userId:refunder,orderId:a.id,confirmed:true})).replayed).toBe(true);
  const final=await svc.getGroup({userId:buyer,groupId:g1.id});expect(final.orders.map(x=>x.state)).toEqual(['refunded','cancelled','cancelled']);expect(final.totalMinor).toBe(quote.totalMinor);expect(final.orders[0]).toMatchObject({paymentState:'refunded',paidMinor:a.totalMinor,refundedMinor:a.totalMinor});
  expect(await wallet()).toEqual([before[0]-revQuote.totalMinor,before[1]]);expect(await payable(one)).toBe(0);expect(await payable(two)).toBe(0);
  expect(await Promise.all([A,B,C].map(available))).toEqual([98,100,100]); // returned stock awaits independent QA
  // Even when child-order list limits hide a group, stable buyer-scoped
  // cursor history can retrieve it independently. No outsider can use it.
  const q2=await svc.getGroupQuote({userId:buyer,items});
  const newer=await svc.requestGroup({...request,requestId:id(),quoteFingerprint:q2.quoteFingerprint,totalMinor:q2.totalMinor});
  expect((await svc.listGroups({userId:buyer})).map(x=>x.id)).toEqual([newer.id,g1.id]);
  expect((await svc.listGroups({userId:buyer,beforeGroupId:newer.id})).map(x=>x.id)).toEqual([g1.id]);
  expect(await svc.listGroups({userId:buyer,beforeGroupId:g1.id})).toEqual([]);
  await expect(svc.listGroups({userId:one.merchant,beforeGroupId:newer.id})).rejects.toMatchObject({code:'hub_commerce_group'});
  expect(await wallet()).toEqual([before[0]-revQuote.totalMinor,before[1]]);
 },120000);
});
