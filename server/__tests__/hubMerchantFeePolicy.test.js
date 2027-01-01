'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const svc=require('../services/hubMerchantFeeService');
const migration=fs.readFileSync(path.join(__dirname,'../migrations/20261231195240_hub_merchant_fee_previews.sql'),'utf8');
const source=fs.readFileSync(path.join(__dirname,'../services/hubMerchantFeeService.js'),'utf8');

test('proposed fee uses exact floor minor arithmetic and binds immutable proposal revision',()=>{
 expect(svc.quoteAmount('1500',333)).toBe('49');
 expect(svc.quoteAmount('1',1)).toBe('0');
 expect(svc.quoteAmount('2147483647',9999)).toBe(String(2147483647n*9999n/10000n));
 expect(()=>svc.quoteAmount('2147483648',1)).toThrow();
 expect(()=>svc.quoteAmount('100',0)).toThrow();
 const p={id:crypto.randomUUID(),custody_id:crypto.randomUUID(),seller_business_id:42,merchant_user_id:crypto.randomUUID(),revision:1,rate_bps:333};
 expect(svc.hash(p)).toMatch(/^[a-f0-9]{64}$/);
 for(const [k,val] of Object.entries({rate_bps:334,revision:2,merchant_user_id:crypto.randomUUID(),custody_id:crypto.randomUUID(),seller_business_id:43}))expect(svc.hash({...p,[k]:val})).not.toBe(svc.hash(p));
});
test('proposal acceptance cannot post a fee or change a canonical balance',()=>{
 expect(migration).toMatch(/CHECK\(posting_status='pending_signed_reversal_and_settlement'\)/);
 expect(migration).toMatch(/CHECK\(actual_fee_minor=0\)/);
 expect(migration).toMatch(/CHECK\(fee_bps=0 AND fee_minor=0 AND fee_state='not_due' AND fee_transaction_id IS NULL\)/);
 expect(migration).toMatch(/CHECK\(proposed_fee_minor=floor\(subtotal_minor::numeric\*rate_bps\/10000\)/);
 expect(migration).toMatch(/OLD.decision<>'offered'/);
 expect(migration).toMatch(/NEW.decided_by IS DISTINCT FROM owner_id/);
 expect(migration).toMatch(/wms_immutable\(\)/);
 expect(source).not.toMatch(/postJournalTransaction|spendWithCredit|captureCreditHold|oxsteed_credit_accounts|INSERT INTO hub_financial_orders|UPDATE hub_marketplace_orders/);
});

const modulePath=process.env.HUB_MERCHANT_FEE_PGLITE_MODULE;
(modulePath?test:test.skip)('actual proposal/preview SQL and service on minimal isolated PostgreSQL schema',async()=>{
 const {PGlite}=require(modulePath),db=new PGlite();
 const old=Object.fromEntries(['OXSTEED_HUB_OPERATIONS_ENABLED','WMS_RUNTIME_ENABLED','OXSTEED_HUB_TRIAL','OXSTEED_HUB_MERCHANT_FEE_PREVIEWS_ENABLED'].map(k=>[k,process.env[k]]));
 const id=()=>crypto.randomUUID(),site=id(),owner=id(),operator=id(),admin=id(),outsider=id(),tenant=id(),client=id(),product=id(),offer=id();
 const tx=async(fn,args)=>{await db.exec('BEGIN');try{const r=await fn(db,args);await db.exec('COMMIT');return r;}catch(e){await db.exec('ROLLBACK');throw e;}};
 try{
  Object.assign(process.env,{OXSTEED_HUB_OPERATIONS_ENABLED:'true',WMS_RUNTIME_ENABLED:'true',OXSTEED_HUB_TRIAL:'false',OXSTEED_HUB_MERCHANT_FEE_PREVIEWS_ENABLED:'false'});
  await db.exec(`
   CREATE TABLE users(id uuid PRIMARY KEY,role text,country text,is_active boolean DEFAULT true,deleted_at timestamptz,is_banned boolean DEFAULT false,is_restricted boolean DEFAULT false,is_suspended boolean DEFAULT false);
   CREATE TABLE businesses(id integer PRIMARY KEY,user_id uuid,business_name text,is_active boolean DEFAULT true,deleted_at timestamptz);
   CREATE TABLE warehouses(id integer PRIMARY KEY,name text,country text,is_active boolean DEFAULT true);
   CREATE TABLE wms_tenants(id uuid PRIMARY KEY,operator_business_id integer,active boolean DEFAULT true);
   CREATE TABLE wms_clients(id uuid PRIMARY KEY,business_id integer,active boolean DEFAULT true,owner_kind text DEFAULT 'merchant');
   CREATE TABLE wms_custodies(id uuid PRIMARY KEY,client_id uuid,tenant_id uuid,warehouse_id integer,active boolean DEFAULT true);
   CREATE TABLE hub_ops_sites(custody_id uuid PRIMARY KEY,enabled boolean DEFAULT true,approved_at timestamptz DEFAULT now());
   CREATE TABLE hub_commerce_sites(custody_id uuid PRIMARY KEY,enabled boolean DEFAULT true,approved_at timestamptz DEFAULT now());
   CREATE TABLE wms_assignments(custody_id uuid,user_id uuid);
   CREATE TABLE marketplace_products(id uuid PRIMARY KEY,name text,is_active boolean DEFAULT true,source text DEFAULT 'hub_wms');
   CREATE TABLE wms_commerce_offers(id uuid PRIMARY KEY);
   CREATE TABLE hub_marketplace_catalog(custody_id uuid,merchant_user_id uuid,seller_business_id integer,marketplace_product_id uuid,offer_id uuid,unit_minor bigint,tca_registered boolean,currency text);
   CREATE TABLE hub_marketplace_orders(id uuid PRIMARY KEY,custody_id uuid,seller_business_id integer,fee_bps integer,total_minor bigint);
   CREATE TABLE hub_financial_orders(order_id uuid,custody_id uuid,seller_business_id integer,amount_minor bigint,purchase_id uuid,fee_bps integer,fee_minor bigint,fee_state text,fee_transaction_id uuid);
   CREATE TABLE oxsteed_credit_transactions(id uuid PRIMARY KEY,status text,transaction_type text,currency_code text,amount_cents bigint,reference_type text,reference_id text);
   CREATE FUNCTION wms_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'immutable' USING ERRCODE='23514'; END $$;
   CREATE FUNCTION hub_ops_lock_site(site uuid,actor uuid,mode text) RETURNS boolean LANGUAGE sql AS $$ SELECT mode='merchant' AND EXISTS(SELECT 1 FROM wms_custodies c JOIN wms_clients cl ON cl.id=c.client_id JOIN businesses b ON b.id=cl.business_id WHERE c.id=site AND b.user_id=actor) $$;
  `);
  await db.exec(migration);
  await db.query("INSERT INTO users(id,role,country) VALUES($1,'customer','HT'),($2,'customer','HT'),($3,'super_admin','HT'),($4,'customer','HT')",[owner,operator,admin,outsider]);
  await db.query("INSERT INTO businesses(id,user_id,business_name) VALUES(1,$1,'Merchant'),(2,$2,'Operator')",[owner,operator]);
  await db.query("INSERT INTO warehouses VALUES(1,'Hub','HT',true)");
  await db.query('INSERT INTO wms_tenants(id,operator_business_id) VALUES($1,2)',[tenant]);
  await db.query('INSERT INTO wms_clients(id,business_id) VALUES($1,1)',[client]);
  await db.query('INSERT INTO wms_custodies(id,client_id,tenant_id,warehouse_id) VALUES($1,$2,$3,1)',[site,client,tenant]);
  await db.query('INSERT INTO hub_ops_sites(custody_id) VALUES($1)',[site]);
  await db.query('INSERT INTO hub_commerce_sites(custody_id) VALUES($1)',[site]);
  await db.query("INSERT INTO marketplace_products(id,name) VALUES($1,'Synthetic item')",[product]);
  await db.query('INSERT INTO wms_commerce_offers VALUES($1)',[offer]);
  await db.query("INSERT INTO hub_marketplace_catalog VALUES($1,$2,1,$3,$4,500,false,'HTG')",[site,owner,product,offer]);
  const orderId=id(),purchaseId=id(),unrelatedOrder=id(),unrelatedTx=id(),directFee=id(),purchaseFee=id();
  await db.query("INSERT INTO hub_marketplace_orders VALUES($1,$2,1,0,1500),($3,$4,2,0,2000)",[orderId,site,unrelatedOrder,id()]);
  await db.query("INSERT INTO hub_financial_orders VALUES($1,$2,1,1500,$3,0,0,'not_due',NULL)",[orderId,site,purchaseId]);
  await db.query("INSERT INTO oxsteed_credit_transactions VALUES($1,'posted','purchase','HTG',1500,'hub_marketplace_order',$2),($3,'posted','fee','HTG',99,'hub_marketplace_order',$4)",[purchaseId,orderId,unrelatedTx,unrelatedOrder]);
  const request={actorUserId:admin,custodyId:site,body:{requestId:id(),rateBps:333,taxTreatment:'proposed_rate_includes_applicable_fee_tax',confirmed:true}};
  await expect(tx(svc.offer,request)).rejects.toMatchObject({code:'hub_fee_pending'});
  process.env.OXSTEED_HUB_MERCHANT_FEE_PREVIEWS_ENABLED='true';
  const clean=await tx(svc.workspace,{actorUserId:owner,custodyId:site});
  expect(clean.reconciliation).toMatchObject({status:'zero_for_linked_records',orderCount:'1',attemptCount:'1',postedFeeHtgMinor:'0',linkedJournalCount:'0',activationAllowed:false});
  await db.query("INSERT INTO oxsteed_credit_transactions VALUES($1,'posted','fee','HTG',25,'hub_marketplace_order',$2),($3,'posted','fee','HTG',40,'oxsteed_credit_purchase',$4)",[directFee,orderId,purchaseFee,purchaseId]);
  // Both recognized references are counted, including the purchase-linked
  // transaction only once, even though two evidence paths identify it.
  const anomalous=await tx(svc.workspace,{actorUserId:owner,custodyId:site});
  expect(anomalous.reconciliation).toMatchObject({status:'requires_review',linkedJournalCount:'2',postedFeeCount:'2',postedFeeHtgMinor:'65'});
  expect((await tx(svc.adminSites,{actorUserId:admin})).sites[0].reconciliation).toEqual(anomalous.reconciliation);
  await db.query("DELETE FROM oxsteed_credit_transactions WHERE id IN ($1,$2)",[directFee,purchaseFee]);
  const p=await tx(svc.offer,request);expect(p).toMatchObject({decision:'offered',actualFeeMinor:'0'});
  const v={actorUserId:owner,custodyId:site,proposalId:p.id,body:{requestId:id(),digest:p.digest,productId:product,offerId:offer,quantity:3}};
  await expect(tx(svc.createPreview,{...v,actorUserId:outsider})).rejects.toMatchObject({code:'hub_fee_scope'});
  const preview=await tx(svc.createPreview,v);expect(preview).toMatchObject({subtotalMinor:'1500',proposedFeeMinor:'49',buyerTaxMinor:'0',actualFeeMinor:'0'});
  expect((await tx(svc.createPreview,v)).replayed).toBe(true);
  const refund={referenceId:'partial_sim',period:'2027-02',merchandiseMinor:'750',buyerTaxMinor:'0',shippingMinor:'0',depositMinor:'0'};
  const refundArgs={actorUserId:owner,custodyId:site,previewId:preview.id,body:{salePeriod:'2027-01',refunds:[refund]}};
  const simulated=await tx(svc.simulateRecordedRefund,refundArgs);
  expect(simulated).toMatchObject({previewId:preview.id,proposedFeeMinor:'49',proposedFeeReversalMinor:'24',proposedNetFeeMinor:'25',actualFeeMinor:'0',activationAllowed:false,feeTaxAllocation:null});
  expect(simulated.periods[1]).toMatchObject({period:'2027-02',signedFeeMinor:'-24'});
  await expect(tx(svc.simulateRecordedRefund,{...refundArgs,actorUserId:outsider})).rejects.toMatchObject({code:'hub_fee_scope'});
  await expect(tx(svc.simulateRecordedRefund,{...refundArgs,body:{...refundArgs.body,rateBps:500}})).rejects.toMatchObject({code:'hub_fee_input'});
  const draft={actorUserId:admin,custodyId:site,body:{merchandiseMinor:'1500',buyerTaxMinor:'100',shippingMinor:'50',depositMinor:'200',rateBps:500,salePeriod:'2027-01',refunds:[refund,{...refund,referenceId:'full_sim',period:'2027-03',buyerTaxMinor:'100',shippingMinor:'50',depositMinor:'200'}]}};
  expect(await tx(svc.simulateDraft,draft)).toMatchObject({proposedFeeMinor:'75',proposedFeeReversalMinor:'75',proposedNetFeeMinor:'0',actualFeeMinor:'0'});
  await expect(tx(svc.simulateDraft,{...draft,actorUserId:owner})).rejects.toMatchObject({code:'hub_fee_scope'});
  expect((await db.query('SELECT count(*)::int n FROM hub_merchant_fee_previews')).rows[0].n).toBe(1);

  const decision={actorUserId:owner,custodyId:site,proposalId:p.id,body:{digest:p.digest,decision:'accepted_preview_only',confirmed:true}};
  expect(await tx(svc.decide,decision)).toMatchObject({decision:'accepted_preview_only',actualFeeMinor:'0'});
  expect((await tx(svc.decide,decision)).replayed).toBe(true);
  await expect(db.query("UPDATE hub_financial_orders SET fee_state='accrued'")).rejects.toMatchObject({code:'23514'});
  await expect(db.query("UPDATE hub_merchant_fee_proposals SET rate_bps=99 WHERE id=$1",[p.id])).rejects.toMatchObject({code:'23514'});
  await expect(db.query("UPDATE hub_merchant_fee_previews SET proposed_fee_minor=1 WHERE id=$1",[preview.id])).rejects.toMatchObject({code:'23514'});
  const next=await tx(svc.offer,{...request,body:{...request.body,requestId:id(),rateBps:500}});
  expect(next.revision).toBe(2);
  await expect(tx(svc.createPreview,{...v,body:{...v.body,requestId:id()}})).rejects.toMatchObject({code:'hub_fee_stale'});
  expect((await db.query('SELECT fee_bps,fee_minor,fee_state,fee_transaction_id FROM hub_financial_orders')).rows).toEqual([{fee_bps:0,fee_minor:0,fee_state:'not_due',fee_transaction_id:null}]);
 }finally{for(const [k,v] of Object.entries(old)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await db.close();}
},30000);
