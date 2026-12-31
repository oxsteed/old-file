'use strict';
// Native isolated approved-rate, actual WMS movement and canonical ledger
// acceptance test. Only historical reviewed rate/date fixtures are seeded;
// no invoice, source charge, payment, refund or consent is fabricated.
jest.unmock('pg');jest.unmock('../db');jest.unmock('../utils/transaction');
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const crypto=require('crypto');
const url=process.env.HUB_METER_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(process.env.NODE_ENV!=='test'||u.search||u.hash||!['postgres:','postgresql:'].includes(u.protocol)||!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/hub_meter_test')throw Error('Disposable local hub_meter_test required');process.env.DATABASE_URL=url;}
else if(process.env.HUB_METER_REQUIRE_DB_TESTS==='true')throw Error('Hub meter isolated database URL required');
(url?describe:describe.skip)('Native Hub metered invoices',()=>{
 const id=()=>crypto.randomUUID(),env={};
 let pool,tx,svc,credit,access,admin,drafter,approver,merchant,operator,outsider,site,tenant,client,warehouse,business,opBusiness,partner,rate,pallet,rawSku,bins;
 const set=(k,v)=>{env[k]=process.env[k];process.env[k]=v;};
 const row=async(sql,args=[])=>{const {rows}=await pool.query(sql,args);return rows[0];};
 async function user(role='customer'){const uid=id();await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,country,didit_status,didit_verified_at,didit_document_country) VALUES($1,$2,'synthetic-unusable','Hub','Meter',$3,true,'HT','verified',NOW(),'HT')",[uid,uid+'@example.invalid',role]);return uid;}
 async function seed(fn){const c=await pool.connect();try{await c.query('BEGIN');await c.query('SET LOCAL session_replication_role=replica');await fn(c);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
 beforeAll(async()=>{
  pool=require('../db');expect((await row('SELECT current_database() AS name')).name).toBe('hub_meter_test');
  const {withTransaction}=require('../utils/transaction');tx=(fn,args)=>withTransaction(pool,db=>fn(db,args),'hub_meter_native');
  svc=require('../services/hubMeterInvoiceService');credit=require('../services/oxsteedCreditService');access=require('../services/access/featureRegistry');
  set('OXSTEED_HUB_OPERATIONS_ENABLED','true');set('WMS_RUNTIME_ENABLED','true');set('OXSTEED_HUB_TRIAL','false');
  admin=await user('super_admin');drafter=await user();approver=await user();merchant=await user();operator=await user();outsider=await user();
  await pool.query("INSERT INTO feature_flags(key,is_enabled) VALUES('oxsteed_credit_enabled',true) ON CONFLICT(key) DO UPDATE SET is_enabled=true");
  await pool.query("INSERT INTO platform_features(key,sector,access_level,requires_license) VALUES('creditWallet','money','public',false) ON CONFLICT(key) DO UPDATE SET access_level='public'");
  await pool.query("UPDATE platform_sectors SET access_level='public' WHERE key='oxsteed_credit'");
  await pool.query("UPDATE platform_feature_countries SET countries='{}' WHERE feature_key='creditWallet'");
  await pool.query("INSERT INTO platform_feature_grants(feature_key,user_id,source,granted_by,expires_at) VALUES('creditWallet',$1,'admin',$2,NOW()+INTERVAL '1 day')",[merchant,admin]);
  access.invalidate();await access.getRegistry();
  business=(await row("INSERT INTO businesses(user_id,business_name) VALUES($1,'Fixture Meter Merchant') RETURNING id",[merchant])).id;
  opBusiness=(await row("INSERT INTO businesses(user_id,business_name) VALUES($1,'Fixture Meter Operator') RETURNING id",[operator])).id;
  partner=(await row("INSERT INTO oxsteed_credit_partners(restaurant_id,business_id,status,settlement_currency_code,created_by) VALUES(NULL,$1,'active','HTG',$2) RETURNING id",[opBusiness,admin])).id;
  await pool.query("INSERT INTO oxsteed_credit_partner_agreements(partner_id,version,status,starts_at,allowed_order_types,allowed_categories,requires_customer_entitlement,created_by,approved_by) VALUES($1,1,'active',NOW()-INTERVAL '1 day','{rentals}','{}',false,$2,$2)",[partner,admin]);
  await pool.query("INSERT INTO credit_participants(partner_id,participant_type,business_id,status,didit_verified,didit_verified_at,allowed_surfaces) VALUES($1,'rental_seller',$2,'active',true,NOW(),'{rentals}')",[partner,opBusiness]);
  await credit.loadCustomerCredit({customerId:merchant,amountCents:100000,currencyCode:'HTG',idempotencyKey:'meter-fixture-load-'+merchant,actorUserId:admin,reason:'Disposable native fixture',referenceType:'test_seed',referenceId:merchant});
  warehouse=(await row("INSERT INTO warehouses(code,name,country) VALUES($1,'Synthetic Meter Hub','HT') RETURNING id",[id()])).id;
  tenant=(await row('INSERT INTO wms_tenants(operator_business_id) VALUES($1) RETURNING id',[opBusiness])).id;
  client=(await row("INSERT INTO wms_clients(tenant_id,owner_kind,business_id) VALUES($1,'merchant',$2) RETURNING id",[tenant,business])).id;
  site=(await row('INSERT INTO wms_custodies(tenant_id,client_id,warehouse_id) VALUES($1,$2,$3) RETURNING id',[tenant,client,warehouse])).id;
  await pool.query('INSERT INTO wms_portal_grants(custody_id,user_id,can_request,can_read_charges) VALUES($1,$2,true,true)',[site,merchant]);
  await pool.query('INSERT INTO hub_ops_sites(custody_id,enabled,approved_by,approved_at) VALUES($1,true,$2,NOW())',[site,admin]);
  await pool.query('INSERT INTO wms_assignments(custody_id,user_id,can_review,can_configure) VALUES($1,$2,true,true)',[site,operator]);
  await pool.query("INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick) VALUES($1,1,'FIFO',false,false)",[site]);
  pallet=id();rate=id();
  await pool.query("INSERT INTO wms_capacity_resources(id,tenant_id,warehouse_id,kind,total_units) VALUES($1,$2,$3,'pallet',2)",[pallet,tenant,warehouse]);
  await pool.query("INSERT INTO wms_capacity_entitlements(resource_id,tenant_id,client_id,custody_id,warehouse_id,active,can_reserve,can_cancel) VALUES($1,$2,$3,$4,$5,true,true,true)",[pallet,tenant,client,site,warehouse]);
  await pool.query('INSERT INTO wms_capacity_operator_grants VALUES($1,$2,true,true,true,true,true)',[site,operator]);
  // A historically reviewed rate fixture: native approval normally requires
  // tomorrow/future UTC effective dates. Actual merchant acceptance, charge
  // consumption, invoice seal and payment are not bypassed.
  const pricing=await row("SELECT id,version FROM pricing_rules WHERE channel='logistics' AND status='active' ORDER BY version DESC LIMIT 1");
  await seed(async db=>{
   await db.query("INSERT INTO wms_rate_drafts(id,custody_id,request_id,created_by,country,currency,decimals,valid_from,valid_until,receive_lpn,putaway_lpn,pick_unit,pack_order,ship_order,on_hand_lpn_day,created_at) VALUES($1,$2,$3,$4,'HT','HTG',2,current_date-2,current_date+3,100,200,0,0,0,0,now()-interval '3 days')",[rate,site,id(),drafter]);
   await db.query("INSERT INTO wms_capacity_rate_terms(draft_id,custody_id,resource_id,created_by,unit_minor,period_seconds) VALUES($1,$2,$3,$4,50,3600)",[rate,site,pallet,drafter]);
   await db.query("INSERT INTO wms_rate_cards(draft_id,custody_id,version,approval_id,approved_by,pricing_rule_id,pricing_rule_version,registry_version,approved_at) VALUES($1,$2,1,$3,$4,$5,$6,1,now()-interval '3 days')",[rate,site,id(),approver,pricing?.id||1,pricing?.version||1]);
  });
  const product=(await row("INSERT INTO business_products(business_id,name,sku,price_cents,is_active) VALUES($1,'Meter Soap','METER-SOAP',500,true) RETURNING id",[business])).id;
  const variant=(await row("INSERT INTO business_product_variants(product_id,variant_name,sku) VALUES($1,'Bar','METER-BAR') RETURNING id",[product])).id;
  const floor=require('../services/warehouseCustodyService'),send=v=>floor.post(pool,{userId:operator,country:'HT'},site,{requestId:id(),...v});
  await send({kind:'zone',code:'Z'});
  const zone=(await row('SELECT id FROM wms_zones WHERE custody_id=$1',[site])).id;
  for(const [code,bucket] of [['IN','receiving'],['S','stock']])await send({kind:'bin',zoneId:zone,code,bucket,aisle:'A',rack:'R',level:'1',coldChain:false,fastPick:false});
  bins=Object.fromEntries((await pool.query('SELECT code,id FROM wms_bins WHERE custody_id=$1',[site])).rows.map(x=>[x.code,x.id]));
  await send({kind:'sku',sku:null,barcode:'0009',variantId:variant,baseUom:'EA',lengthMm:'1',widthMm:'1',heightMm:'1',weightG:'1',trackLot:false,trackExpiry:false,trackSerial:false,conversions:[]});
  rawSku=(await row('SELECT id FROM wms_custody_items WHERE custody_id=$1 AND variant_id=$2',[site,variant])).id;
 },120000);
 afterAll(async()=>{for(const [k,v] of Object.entries(env)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await pool?.end();});
 const balance=async()=>Number((await row("SELECT balance_cents FROM oxsteed_credit_accounts WHERE customer_id=$1 AND account_type='customer_wallet' AND currency_code='HTG'",[merchant])).balance_cents);
 const payable=async()=>Number((await row("SELECT balance_cents FROM oxsteed_credit_accounts WHERE partner_id=$1 AND account_type='partner_payable' AND currency_code='HTG'",[partner]))?.balance_cents||0);
 async function movement(lpnCode){
  const floor=require('../services/warehouseCustodyService'),send=v=>floor.post(pool,{userId:operator,country:'HT'},site,{requestId:id(),...v});
  const received=await send({kind:'receive',lpn:lpnCode,reference:lpnCode,toBin:bins.IN,policyVersion:'1',container:'pallet',lines:[{skuId:rawSku,quantity:'10',uom:'EA',lot:null,serial:null,expiry:null}]});
  const lpn=(await row('SELECT id FROM wms_lpns WHERE receipt_id=$1',[received.operationId])).id;
  const p=await row('SELECT position_event,bin_id FROM wms_lpn_positions WHERE lpn_id=$1',[lpn]);
  await send({kind:'putaway',lpnId:lpn,positionEvent:p.position_event,fromBin:p.bin_id,toBin:bins.S,reason:'passed'});
 }
 const period=()=>({periodStart:new Date().toISOString().slice(0,10),periodEnd:new Date(Date.now()+86400000).toISOString().slice(0,10)});
 test('reviewed opt-in actual meters, sealed itemization, no automatic debit, exact concurrent payment and protective refund',async()=>{
  const b=await balance(),p=await payable();
  const ops=require('../services/hubOperationsService');const n=Date.now()+60000;
  const avail={resourceId:pallet,startsAt:new Date(n).toISOString(),endsAt:new Date(n+3600000).toISOString(),units:'1'};
  await expect(ops.availability(pool,{userId:merchant,country:'HT'},site,avail)).rejects.toMatchObject({code:'hub_meter_policy_required'});
  await movement('PRECONSENT');
  const offerArgs={custodyId:site,actorUserId:admin,body:{cardId:rate,confirmed:true,taxTreatment:'approved_rate_includes_applicable_tax'}};
  await expect(tx(svc.offerPolicy,{...offerArgs,actorUserId:operator})).rejects.toMatchObject({code:'hub_meter_scope'});
  const offered=await tx(svc.offerPolicy,offerArgs);expect(offered.state).toBe('offered');expect(offered.rates.receive_lpn).toBe('100');
  const consent={custodyId:site,actorUserId:merchant,cardId:rate,body:{digest:offered.digest,confirmed:true}};
  await expect(tx(svc.acceptPolicy,{...consent,actorUserId:outsider})).rejects.toMatchObject({code:'hub_meter_scope'});
  await expect(tx(svc.acceptPolicy,{...consent,body:{digest:'0'.repeat(64),confirmed:true}})).rejects.toMatchObject({code:'hub_meter_terms'});
  expect((await tx(svc.acceptPolicy,consent)).state).toBe('accepted');expect((await tx(svc.acceptPolicy,consent)).replayed).toBe(true);
  // A separately reviewed card that would charge both storage-day
  // and paid pallet capacity is never eligible. Historical fixture only.
  const overlap=id();
  await seed(async db=>{
    await db.query("INSERT INTO wms_rate_drafts(id,custody_id,request_id,created_by,country,currency,decimals,valid_from,valid_until,receive_lpn,putaway_lpn,pick_unit,pack_order,ship_order,on_hand_lpn_day,created_at) VALUES($1,$2,$3,$4,'HT','HTG',2,current_date+4,current_date+7,0,0,0,0,0,10,NOW()-interval '3 days')",[overlap,site,id(),drafter]);
    await db.query("INSERT INTO wms_capacity_rate_terms(draft_id,custody_id,resource_id,created_by,unit_minor,period_seconds) VALUES($1,$2,$3,$4,50,3600)",[overlap,site,pallet,drafter]);
    await db.query("INSERT INTO wms_rate_cards(draft_id,custody_id,version,approval_id,approved_by,pricing_rule_id,pricing_rule_version,registry_version,approved_at) SELECT $1,custody_id,2,$2,$3,pricing_rule_id,pricing_rule_version,registry_version,NOW()-interval '3 days' FROM wms_rate_cards WHERE draft_id=$4",[overlap,id(),approver,rate]);
  });
  await expect(tx(svc.offerPolicy,{...offerArgs,body:{...offerArgs.body,cardId:overlap}})).rejects.toMatchObject({code:'hub_meter_policy'});
  const quote=await ops.availability(pool,{userId:merchant,country:'HT'},site,avail);
  expect(quote.metered).toBe(true);expect(quote.meterPolicy.digest).toBe(offered.digest);
  await expect(ops.execute(pool,{userId:merchant,country:'HT'},site,{kind:'rent',requestId:id(),input:{...avail,rateDraftId:rate,acceptedMinor:'50'}})).rejects.toMatchObject({code:'hub_quote'});
  const rental=await ops.execute(pool,{userId:merchant,country:'HT'},site,{kind:'rent',requestId:id(),input:{...avail,rateDraftId:rate,acceptedMinor:'50',meterPolicyDigest:offered.digest}});
  expect(rental.state).toBe('held');expect(await balance()).toBe(b);
  await movement('AFTERCONSENT');
  expect((await tx(svc.statementMeterCosts,{custodyId:site,actorUserId:merchant})).incomplete).toBe(true);
  const issue={custodyId:site,actorUserId:operator,body:{requestId:id(),...period(),confirmed:true}};
  await expect(tx(svc.createInvoice,{...issue,actorUserId:outsider})).rejects.toMatchObject({code:'hub_meter_scope'});
  const [a,c]=await Promise.all([tx(svc.createInvoice,issue),tx(svc.createInvoice,issue)]);
  expect(a.id).toBe(c.id);expect(a.totalMinor).toBe('300');
  expect(a.lines.map(x=>[x.meter,x.quantity,x.unitMinor,x.amountMinor])).toEqual([['receive_lpn','1','100','100'],['putaway_lpn','1','200','200']]);
  expect((await tx(svc.createInvoice,{...issue,body:{...issue.body,requestId:id()}})).state).toBe('no_unbilled');
  expect(await balance()).toBe(b);expect(await payable()).toBe(p);
  expect((await tx(svc.statementMeterCosts,{custodyId:site,actorUserId:merchant}))).toMatchObject({netMinor:'0',unpaidMinor:'300',unbilledMinor:'0',incomplete:false});
  const statement=async()=>tx(require('../services/hubFinanceService').statement,{custodyId:site,actorUserId:merchant});
  // This site has actual WMS raw stock and no produced/sold batches,
  // so the only scoped operating expense here is the sealed meter invoice.
  let report=await statement();expect(report.totals).toMatchObject({meterPaidMinor:'0',meterUnpaidMinor:'300',meterUnbilledMinor:'0',profitMinor:'-300'});
  expect(report.blockers).not.toContain('meter_reconciliation_required');

  await expect(pool.query("UPDATE hub_meter_invoices SET total_minor=1 WHERE id=$1",[a.id])).rejects.toBeTruthy();
  await expect(pool.query("DELETE FROM hub_meter_invoice_lines WHERE invoice_id=$1",[a.id])).rejects.toBeTruthy();
  const pay={custodyId:site,actorUserId:merchant,invoiceId:a.id,body:{digest:a.digest,acceptedMinor:'300',currency:'HTG',confirmed:true}};
  await expect(tx(svc.payInvoice,{...pay,body:{...pay.body,acceptedMinor:'299'}})).rejects.toMatchObject({code:'hub_meter_terms'});
  expect(await balance()).toBe(b);
  const paid=await Promise.all([tx(svc.payInvoice,pay),tx(svc.payInvoice,pay)]);expect(paid.every(x=>x.state==='paid')).toBe(true);
  expect(await balance()).toBe(b-300);expect(await payable()).toBe(p+300);
  report=await statement();expect(report.totals).toMatchObject({meterPaidMinor:'300',meterUnpaidMinor:'0',meterUnbilledMinor:'0',profitMinor:'-300'});
  expect(report.blockers).not.toContain('meter_reconciliation_required');
  expect((await row("SELECT count(*)::int AS n FROM oxsteed_credit_transactions WHERE reference_type='hub_meter_invoice' AND reference_id=$1 AND status='posted'",[a.id])).n).toBe(1);
  const purchase=await row('SELECT purchase_id FROM hub_meter_invoices WHERE id=$1',[a.id]);
  await tx(credit.refundCreditInTransaction,{purchaseTransactionId:purchase.purchase_id,amountCents:100,idempotencyKey:'meter-partial-'+a.id,actorUserId:admin,reason:'Synthetic partial adjustment'});
  expect((await tx(svc.workspace,{custodyId:site,actorUserId:merchant,mode:'merchant'})).invoices[0]).toMatchObject({state:'partially_refunded',paidMinor:'300',refundedMinor:'100'});
  // A paused Hub does not prevent contesting an existing charged invoice.
  process.env.OXSTEED_HUB_OPERATIONS_ENABLED='false';
  await tx(svc.disputeInvoice,{custodyId:site,actorUserId:merchant,invoiceId:a.id,body:{reasonCode:'incorrect_meter',confirmed:true}});
  expect((await tx(svc.workspace,{custodyId:site,actorUserId:merchant,mode:'merchant'})).canCreateNew).toBe(false);
  expect((await tx(svc.myInvoices,{actorUserId:merchant})).invoices).toHaveLength(1);
  expect((await tx(svc.myInvoices,{actorUserId:outsider})).invoices).toHaveLength(0);
  const review={custodyId:site,actorUserId:admin,invoiceId:a.id,body:{decision:'refund',digest:a.digest,confirmed:true}};
  await expect(tx(svc.reviewDispute,{...review,actorUserId:operator})).rejects.toMatchObject({code:'hub_meter_scope'});
  expect((await tx(svc.reviewDispute,review)).state).toBe('refunded');
  expect((await tx(svc.reviewDispute,review)).refundedMinor).toBe('300');
  expect(await balance()).toBe(b);expect(await payable()).toBe(p);
  expect(await tx(svc.statementMeterCosts,{custodyId:site,actorUserId:merchant})).toMatchObject({paidMinor:'300',refundedMinor:'300',netMinor:'0',unpaidMinor:'0',incomplete:false});
  process.env.OXSTEED_HUB_OPERATIONS_ENABLED='true';
  report=await statement();expect(report.totals).toMatchObject({meterPaidMinor:'0',meterUnpaidMinor:'0',meterUnbilledMinor:'0',profitMinor:'0'});
  expect(report.blockers).not.toContain('meter_reconciliation_required');
  // Synthetic historical expiry of the reviewed rate and prior consent
  // (not a production approval update). New actual warehouse activity
  // must remain visible as an uncovered gap rather than free or zero.
  await seed(async db=>{
    await db.query("UPDATE wms_rate_drafts SET valid_until=current_date WHERE id=$1",[rate]);
    await db.query("UPDATE hub_meter_policies SET offered_at=NOW()-INTERVAL '2 days',accepted_at=NOW()-INTERVAL '1 day' WHERE card_id=$1",[rate]);
  });
  await movement('UNCOVERED');
  const gap=await tx(svc.statementMeterCosts,{custodyId:site,actorUserId:merchant});
  expect(gap.uncoveredEvents).toBeGreaterThanOrEqual(2);expect(gap.incomplete).toBe(true);
  await expect(tx(svc.createInvoice,{...issue,body:{...issue.body,requestId:id()}})).rejects.toMatchObject({code:'hub_meter_uncovered_sources'});
  report=await statement();expect(report.totals.profitMinor).toBeNull();expect(report.blockers).toContain('meter_reconciliation_required');
 },120000);
});
