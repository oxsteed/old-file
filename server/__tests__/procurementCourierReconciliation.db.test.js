'use strict';
// Real migrated PostgreSQL, exact canonical warehouse dispatch and funded
// courier state transitions. Synthetic provider settlement and identities
// are fixture premises; no provider or live customer is contacted.
jest.unmock('pg');jest.unmock('../db');jest.unmock('../utils/transaction');
// Jest's CommonJS loader cannot import the actual adapter's ESM-only
// dependency. Execute the real installed adapter in Node for *both*
// generation and verification, rather than the global always-true unit
// mock. Secrets and codes stay in synthetic child-process stdin.
jest.mock('@otplib/v12-adapter',()=>{
 const {execFileSync}=require('node:child_process'),path=require('node:path');
 const authenticator={options:{}};
 const call=(method,args=[])=>JSON.parse(execFileSync(process.execPath,['-e',
  `const fs=require('node:fs'),a=require('@otplib/v12-adapter').authenticator;
   const x=JSON.parse(fs.readFileSync(0,'utf8'));a.options=x.options;
   process.stdout.write(JSON.stringify(a[x.method](...x.args)))`],
  {cwd:path.resolve(__dirname,'..'),input:JSON.stringify({method,args,options:authenticator.options}),encoding:'utf8'}));
 authenticator.generateSecret=()=>call('generateSecret');
 authenticator.generate=secret=>call('generate',[secret]);
 authenticator.verify=input=>call('verify',[input]);
 return {authenticator};
});
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const crypto=require('node:crypto');
const raw=process.env.PROCUREMENT_RECONCILIATION_TEST_DATABASE_URL;
if(raw){
 const u=new URL(raw);
 if(process.env.NODE_ENV!=='test'||u.search||u.hash||!['postgres:','postgresql:'].includes(u.protocol)||
 !['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/procurement_reconciliation_test')
  throw Error('Disposable loopback procurement_reconciliation_test required');
 process.env.DATABASE_URL=raw;
}else if(process.env.PROCUREMENT_RECONCILIATION_REQUIRE_DB_TESTS==='true')throw Error('Native procurement fixture required');
(raw?describe:describe.skip)('procurement exact warehouse and courier evidence reconciliation',()=>{
 const uid=()=>crypto.randomUUID(),tag=()=>uid().slice(0,8).toUpperCase();
 let pool,oldEnv={};
 const set=(k,v)=>{oldEnv[k]=process.env[k];process.env[k]=v;};
 const q=(s,a=[])=>pool.query(s,a),row=async(s,a)=>(await q(s,a)).rows[0];
 const tx=async fn=>{const c=await pool.connect();try{await c.query('BEGIN');const v=await fn(c);await c.query('COMMIT');return v;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
 beforeAll(()=>{
  set('DELIVERY_SOURCE_BINDINGS_ENABLED','true');set('DELIVERY_PROCUREMENT_SOURCE_ENABLED','true');
  set('DELIVERY_PROCUREMENT_RECONCILIATION_ENABLED','true');set('WMS_RUNTIME_ENABLED','true');
  set('GROWTH_TRACKING_HARD_OFF','true'); // retain shared synthetic JWT key; adminAuth caches it at import
  set('ENCRYPTION_KEY',crypto.randomBytes(32).toString('hex'));set('STATEMENT_TEST_DATABASE_URL',raw);pool=require('../db');
 });
 afterAll(async()=>{try{await pool?.end();}finally{for(const [k,v] of Object.entries(oldEnv)){if(v===undefined)delete process.env[k];else process.env[k]=v;}require('../utils/encryptionKeyring').resetKeyringCacheForTests();}});
 test('scoped staged warehouse mapping + actual ship + separately funded courier PIN + independent review mirror once',async()=>{
  expect((await row('SELECT current_database() AS db')).db).toBe('procurement_reconciliation_test');
  const bcrypt=require('bcrypt'),password='Synthetic-only-fixture-password!',hash=await bcrypt.hash(password,4);
  const user=async(role='customer',logistics=null)=>{
   const who=uid(),contact=require('../security/contactFields').userContactColumns(who,{email:who+'@example.invalid'});
   await q(`INSERT INTO users(id,email,email_encrypted,email_blind_index,password_hash,first_name,last_name,role,is_active,country,email_verified,
      didit_status,didit_verified_at,didit_document_country,default_mode,logistics_role)
      VALUES($1,$2,$3,$4,$5,'Synthetic','Fixture',$6,true,'US',true,'verified',NOW(),'US',$7,$8)`,
      [who,contact.email,contact.email_encrypted,contact.email_blind_index,hash,role,role==='helper'?'helper':null,logistics]);
   return who;
  };
  const buyer=await user(),operator=await user('customer','warehouse_operator'),stranger=await user('customer','warehouse_operator'),
   driver=await user('helper'),reviewer=await user('super_admin');
  const {authenticator}=require('@otplib/v12-adapter'),secret=authenticator.generateSecret();
  await q('UPDATE users SET totp_enabled=true,totp_secret=$2 WHERE id=$1',
   [reviewer,require('../utils/encryption').encrypt(secret,{purpose:'tokens',table:'users',column:'totp_secret',rowId:reviewer})]);
  const business=(await row("INSERT INTO businesses(user_id,business_name) VALUES($1,'Synthetic procurement buyer') RETURNING id",[buyer])).id;
  const operatorBusiness=(await row("INSERT INTO businesses(user_id,business_name) VALUES($1,'Synthetic warehouse operator') RETURNING id",[operator])).id;
  const warehouse=(await row(`INSERT INTO warehouses(code,name,country,address,city,contact_name,contact_phone)
    VALUES($1,'Synthetic warehouse','US','10 Test Street, Columbus, OH 43215','Columbus','Synthetic Warehouse','6145550101') RETURNING id`,['WH'+tag()])).id;
  const tenant=(await row('INSERT INTO wms_tenants(operator_business_id) VALUES($1) RETURNING id',[operatorBusiness])).id;
  const client=(await row("INSERT INTO wms_clients(tenant_id,owner_kind,business_id) VALUES($1,'merchant',$2) RETURNING id",[tenant,business])).id;
  const custody=(await row('INSERT INTO wms_custodies(tenant_id,client_id,warehouse_id) VALUES($1,$2,$3) RETURNING id',[tenant,client,warehouse])).id;
  await q('INSERT INTO wms_assignments(custody_id,user_id,can_review,can_configure) VALUES($1,$2,true,true)',[custody,operator]);
  await q('INSERT INTO wms_dispatch_grants VALUES($1,$2,true,true,true)',[custody,operator]);
  await q("INSERT INTO wms_policies(custody_id,version,strategy,cold_chain,fast_pick) VALUES($1,1,'FIFO',false,false)",[custody]);
  const product=(await row("INSERT INTO business_products(business_id,name,sku,price_cents,is_active) VALUES($1,'Synthetic procurement goods','PROC-PRODUCT',500,true) RETURNING id",[business])).id;
  const variant=(await row("INSERT INTO business_product_variants(product_id,variant_name,sku) VALUES($1,'Fixture variant','PROC-VAR') RETURNING id",[product])).id;
  await q('INSERT INTO business_product_inventory(variant_id,stock_quantity,reserved_quantity) VALUES($1,0,0)',[variant]);
  const floor=require('../services/warehouseCustodyService'),wmsActor={userId:operator,country:'US'};
  const command=body=>floor.post(pool,wmsActor,custody,{requestId:uid(),...body});
  await command({kind:'zone',code:'Z'});
  const zone=(await row('SELECT id FROM wms_zones WHERE custody_id=$1',[custody])).id;
  for(const [code,bucket] of [['IN','receiving'],['S','stock'],['OUT','staging']])
   await command({kind:'bin',zoneId:zone,code,bucket,aisle:'A',rack:'R',level:'1',coldChain:false,fastPick:false});
  const bins=(await q('SELECT id,code FROM wms_bins WHERE custody_id=$1',[custody])).rows;
  await command({kind:'sku',sku:null,barcode:'0009',variantId:variant,baseUom:'EA',lengthMm:'1',widthMm:'1',heightMm:'1',weightG:'1',trackLot:true,trackExpiry:false,trackSerial:false,conversions:[]});
  const sku=(await row('SELECT id FROM wms_custody_items WHERE custody_id=$1 AND variant_id=$2',[custody,variant])).id;
  const lpnCode='PAL'+tag(),received=await command({kind:'receive',lpn:lpnCode,reference:'REC'+tag(),toBin:bins.find(b=>b.code==='IN').id,
    policyVersion:'1',container:'pallet',lines:[{skuId:sku,quantity:'8',uom:'EA',lot:'LOT1',serial:null,expiry:null}]});
  const lpn=(await row('SELECT id FROM wms_lpns WHERE receipt_id=$1',[received.operationId])).id;
  const receiptLine=(await row('SELECT id FROM wms_receipt_lines WHERE lpn_id=$1',[lpn])).id;
  const position=await row('SELECT position_event,bin_id FROM wms_lpn_positions WHERE lpn_id=$1',[lpn]);
  await command({kind:'putaway',lpnId:lpn,positionEvent:position.position_event,fromBin:position.bin_id,toBin:bins.find(b=>b.code==='S').id,reason:'passed'});
  await command({kind:'out_import',lines:[{order:'POOUT',barcode:'0009',units:'8',lot:'LOT1',serial:null}]});
  await command({kind:'out_wave',wave:'WAVE',orders:['POOUT']});
  const task=(await floor.outboundBoard(pool,wmsActor,custody,{order:'POOUT',after:null})).task;
  await command({kind:'out_pick',order:task.order_code,wave:'WAVE',taskId:task.id,bin:task.path,lpn:task.lpn,barcode:task.barcode,units:task.units,lot:task.lot,serial:task.serial});
  const wmsOrder=(await row("SELECT id FROM wms_out_orders WHERE custody_id=$1 AND code='POOUT'",[custody])).id;
  const pack={order:'POOUT',orderId:wmsOrder,packageCode:'PACK'+tag()};
  await command({kind:'out_pack',...pack});
  await command({kind:'out_stage',...pack,lane:'Z|A|R|1|OUT'});
  expect((await row('SELECT state FROM wms_out_status WHERE id=$1',[wmsOrder])).state).toBe('staged');
  const lane=(await row("INSERT INTO logistics_lanes(code,name,origin_country,destination_country) VALUES($1,'Synthetic lane','US','US') RETURNING id",['L'+tag()])).id;
  const supplier=(await row("INSERT INTO supplier_profiles(code,company_name,country) VALUES($1,'Synthetic supplier','US') RETURNING id",['S'+tag()])).id;
  const po=(await row(`INSERT INTO purchase_orders(reference,supplier_id,lane_id,buyer_user_id,buyer_business_id,status,qty_ordered,unit_cost_usd,currency,destination_country,destination_address)
    VALUES($1,$2,$3,$4,$5,'allocated',8,1,'USD','US','20 Test Street, Columbus, OH 43215') RETURNING id`,['PO-'+tag(),supplier,lane,buyer,business])).id;
  const quote=(await row(`INSERT INTO logistics_buyer_quotes(reference,subject_type,purchase_order_id,version,status,currency,subtotal_cents,total_cents,deposit_cents,final_cents,accepted_by_user_id,accepted_at)
    VALUES($1,'purchase_order',$2,1,'accepted','USD',800,800,200,600,$3,NOW()) RETURNING id`,['Q-'+tag(),po,buyer])).id;
  let finalAttempt;
  for(const [installment,cents] of [['deposit',200],['final',600]]){
   const a=await row(`INSERT INTO logistics_payment_attempts(idempotency_key,buyer_user_id,subject_type,purchase_order_id,quote_id,installment,amount_cents,currency,method,status,stripe_payment_intent_id,settled_at)
    VALUES($1,$2,'purchase_order',$3,$4,$5,$6,'USD','stripe','succeeded',$7,NOW()) RETURNING id`,[uid(),buyer,po,quote,installment,cents,'pi_synthetic_'+uid()]);
   if(installment==='final')finalAttempt=a.id;
  }
  const warehouseService=require('../services/warehouseService'),receipt=await warehouseService.createInventoryReceipt({purchase_order_id:po,warehouse_id:warehouse,expected_qty:8},operator);
  await warehouseService.receiveInventory(receipt.id,{receivedQty:8,shortageQty:0,damagedQty:0,actorUserId:operator});
  await warehouseService.reconcileReceipt(receipt.id,operator);
  const allocation=await warehouseService.createAllocation({inventory_receipt_id:receipt.id,allocated_qty:8,buyer_user_id:buyer,buyer_business_id:business,release_method:'ship_to_buyer'},operator);
  expect((await require('../services/logisticsStateMachine').applyTransition(pool,{entityType:'inventory_allocation',id:allocation.id,to:'ready',actorUserId:operator})).ok).toBe(true);
  const order=await warehouseService.createDeliveryOrder({allocation_id:allocation.id,recipient_user_id:buyer,recipient_name:'Synthetic Recipient',recipient_phone:'6145550102',
    delivery_address:'20 Test Street, Columbus, OH 43215',delivery_country:'US',delivery_city:'Columbus',method:'ship_to_buyer'},operator);

  // Exact source adapter and separately funded courier. The accepted quote
  // is a synthetic fixture, but all admission/pickup/receipt checks execute.
  const source=require('../services/deliverySourceBinding'),delivery=require('../controllers/localDeliveryController'),
    pinDigest=require('../services/localDeliveryIntegrity').pinDigest;
  const binding={type:'procurement_delivery_order',id:String(order.id),leg:'dispatch'},reference='DLV-'+tag(),requestHash=crypto.createHash('sha256').update(reference).digest('hex');
  const origin={address:'10 Test Street',city:'Columbus',state:'OH',country:'US',postalCode:'43215',lat:40.123456,lng:-83.123456};
  const destination={address:'20 Test Street',city:'Columbus',state:'OH',country:'US',postalCode:'43215',lat:40.234567,lng:-83.234567};
  const job=await tx(async c=>{
   const context=await source.authorizeSource(c,binding,buyer,{lock:true,origin,destination,operational:{proofPreference:'pin',
     originContact:{name:'Synthetic Warehouse',phone:'6145550101'},destinationContact:{name:'Synthetic Recipient',phone:'6145550102'}}});
   const accepted=(await c.query(`INSERT INTO delivery_quotes(customer_user_id,request_hash,input_snapshot,price_snapshot,customer_total_cents,driver_payout_cents,currency,pricing_version,expires_at)
    VALUES($1,$2,$3,'{}',2500,1800,'USD','synthetic-procurement',now()+interval '1 hour') RETURNING id`,[buyer,requestHash,JSON.stringify({sourceRevision:source.sourceRevision(binding,context,requestHash)})])).rows[0];
   const j=(await c.query(`INSERT INTO delivery_jobs(reference,customer_user_id,helper_user_id,status,dispatch_state,fulfillment_source,origin_address,origin_city,origin_state,origin_country,origin_lat,origin_lng,origin_contact_name,origin_contact_phone,
    destination_address,destination_city,destination_state,destination_country,destination_lat,destination_lng,destination_contact_name,destination_contact_phone,distance_miles,duration_minutes,package_type,weight_lbs,pieces,price_snapshot,customer_total_cents,driver_payout_cents,proof_preference,proof_pin_digest,
    pickup_window_start,pickup_window_end,delivery_window_start,delivery_window_end,quote_id,quote_accepted_at,quote_accepted_by_user_id)
    VALUES($1,$2,$3,'assigned','assigned','marketplace','10 Test Street','Columbus','OH','US',40.123456,-83.123456,'Synthetic Warehouse','6145550101','20 Test Street','Columbus','OH','US',40.234567,-83.234567,'Synthetic Recipient','6145550102',8,45,'medium',20,1,'{}',2500,1800,'pin',$4,now()-interval '1 hour',now()+interval '1 hour',now()+interval '2 hours',now()+interval '3 hours',$5,now(),$2) RETURNING *`,[reference,buyer,driver,pinDigest('123456',reference),accepted.id])).rows[0];
   await c.query('UPDATE delivery_quotes SET delivery_job_id=$1,accepted_at=now(),accepted_by_user_id=$2 WHERE id=$3',[j.id,buyer,accepted.id]);
   await source.bindSource(c,binding,buyer,j.id,{context,quoteId:accepted.id});return j;
  });
  await require('./helpers/seedCapturedDeliveryPayment').seedCapturedDeliveryPayment(pool,job);
  async function status(body){
   let err,payload;
   await delivery.updateStatus({params:{id:String(job.id)},user:{id:driver,role:'helper',default_mode:'helper'},headers:{'idempotency-key':uid()},body},
    {status(){return this;},set(){return this;},json(v){payload=v;return this;}},e=>{err=e;});
   if(err)throw err;return payload;
  }
  const pickup={status:'picked_up',pickupConfirmedPieces:1,pieceConditions:[{pieceIndex:1,acknowledged:true}]};
  await expect(status(pickup)).rejects.toMatchObject({code:'procurement_reconciliation_unavailable'});
  expect((await row('SELECT status FROM delivery_jobs WHERE id=$1',[job.id])).status).toBe('assigned');

  const rec=require('../services/procurementCourierReconciliation'),prepare={deliveryId:String(order.id),actor:operator,custodyId:custody,wmsOrderId:wmsOrder,receiptLineId:receiptLine,
   packageCode:pack.packageCode,confirmed:true};
  const review={deliveryId:String(order.id),actor:reviewer,wmsOrderId:wmsOrder,receiptLineId:receiptLine,confirmed:true};
  await expect(rec.read(pool,{deliveryId:String(order.id),actor:stranger})).rejects.toMatchObject({status:404});
  await expect(rec.read(pool,{deliveryId:String(order.id),actor:buyer})).rejects.toMatchObject({status:404});
  await expect(rec.prepare(pool,{...prepare,packageCode:'WRONG'})).rejects.toMatchObject({code:'procurement_reconciliation_unavailable'});
  await expect(q("UPDATE inventory_allocations SET status='released' WHERE id=$1",[allocation.id])).rejects.toMatchObject({code:'23514'});
  await expect(q("UPDATE delivery_orders SET status='assigned' WHERE id=$1",[order.id])).rejects.toMatchObject({code:'23514'});
  // Actual mounted authenticated route, including password verification.
  const express=require('express'),request=require('supertest'),{requireAuth,generateTokens}=require('../middleware/auth'),{rejectImpersonated}=require('../middleware/rejectImpersonated');
  const app=express();app.use(express.json());app.use('/reconciliation',requireAuth,rejectImpersonated,require('../routes/procurementCourierReconciliation'));
  app.use((e,_req,res,_next)=>res.status(e.status||e.statusCode||500).json({code:e.code}));
  const http=request(app),endpoint='/reconciliation/'+order.id,
    token=(id,role='customer')=>generateTokens({id,email:id+'@example.invalid',role}).accessToken;
  const operatorToken=token(operator),reviewerToken=token(reviewer,'super_admin');
  expect((await http.get(endpoint)).status).toBe(401);
  expect((await http.get(endpoint).set('Authorization','Bearer '+token(stranger))).status).toBe(404);
  const options=await http.get(endpoint).set('Authorization','Bearer '+operatorToken);
  expect(options.status).toBe(200);expect(options.body.data.options).toEqual([expect.objectContaining({wmsOrderId:wmsOrder,receiptLineId:receiptLine,quantity:'8'})]);
  const mapped=await http.post(endpoint+'/prepare').set('Authorization','Bearer '+operatorToken)
   .send({...prepare,currentPassword:password});
  expect(mapped.status).toBe(200);expect(mapped.body.data.state).toBe('mapped');
  await expect(status(pickup)).rejects.toMatchObject({code:'procurement_reconciliation_unavailable'});
  expect((await row('SELECT status FROM delivery_jobs WHERE id=$1',[job.id])).status).toBe('assigned');
  expect((await rec.prepare(pool,prepare)).state).toBe('mapped');
  await expect(rec.review(pool,review)).rejects.toMatchObject({code:'procurement_reconciliation_unavailable'});
  await command({kind:'out_ship',...pack,lane:'Z|A|R|1|OUT'});
  expect((await row('SELECT state FROM wms_out_status WHERE id=$1',[wmsOrder])).state).toBe('shipped');
  await expect(rec.review(pool,review)).rejects.toMatchObject({code:'procurement_reconciliation_unavailable'});
  await q("UPDATE inventory_receipts SET reconciled_at=reconciled_at+interval '1 second' WHERE id=$1",[receipt.id]);
  await expect(status(pickup)).rejects.toBeTruthy();
  await q('UPDATE inventory_receipts ir SET reconciled_at=r.receipt_reconciled_at FROM procurement_courier_reconciliations r WHERE ir.id=$1 AND r.delivery_job_id=$2',[receipt.id,job.id]);
  await status(pickup);
  await status({status:'in_transit'});
  await status({status:'delivered',proofType:'pin',proofValue:'123456'});
  expect((await source.readSource(pool,binding,buyer)).verifiedDelivery).toBe(true);
  expect((await row('SELECT status FROM inventory_allocations WHERE id=$1',[allocation.id])).status).toBe('ready');
  expect((await row('SELECT status FROM delivery_orders WHERE id=$1',[order.id])).status).toBe('pending');
  const movementCount=(await row('SELECT count(*)::int n FROM wms_movements WHERE custody_id=$1',[custody])).n;
  const paidBefore=await q('SELECT id,status,amount_cents FROM logistics_payment_attempts WHERE purchase_order_id=$1 ORDER BY id',[po]);
  const courierBefore=await row('SELECT amount_cents,status FROM delivery_payments WHERE delivery_job_id=$1',[job.id]);
  // Proposed refund reserves original goods funds; open delivery issues
  // also block review. Neither condition may be overridden by a PIN.
  const refund=(await row(`INSERT INTO logistics_refund_cases(reference,user_id,refund_reason,requested_amount_usd,
   refund_method,original_payment_attempt_id,amount_cents,status) VALUES($1,$2,'Synthetic review',1,'stripe',$3,100,'proposed') RETURNING id`,
   ['RF-'+tag(),buyer,String(finalAttempt)])).id;
  await expect(rec.review(pool,review)).rejects.toMatchObject({code:'procurement_reconciliation_unavailable'});
  await q("UPDATE logistics_refund_cases SET status='rejected' WHERE id=$1",[refund]);
  const issue=(await row("INSERT INTO delivery_issues(delivery_job_id,code,description,status) VALUES($1,'delay','Synthetic review','open') RETURNING id",[job.id])).id;
  await expect(rec.review(pool,review)).rejects.toMatchObject({code:'procurement_reconciliation_unavailable'});
  await q("UPDATE delivery_issues SET status='resolved' WHERE id=$1",[issue]);
  await expect(rec.review(pool,{...review,actor:operator})).rejects.toMatchObject({status:404});
  const reviewRequest=body=>http.post(endpoint+'/review').set('Authorization','Bearer '+reviewerToken)
    .send({...review,currentPassword:password,...body});
  const missing=await reviewRequest({});expect({status:missing.status,body:missing.body}).toMatchObject({status:401,body:{code:'reauth_totp_required'}});
  authenticator.options={window:1};
  const actualCode=authenticator.generate(secret);
  expect(authenticator.verify({secret,token:actualCode})).toBe(true);
  let wrongCode='000000';
  while(authenticator.verify({secret,token:wrongCode}))wrongCode=String(Number(wrongCode)+1).padStart(6,'0');
  const wrong=await reviewRequest({totpCode:wrongCode});expect({status:wrong.status,body:wrong.body}).toMatchObject({status:401,body:{code:'reauth_invalid'}});
  const done=await reviewRequest({totpCode:authenticator.generate(secret)});
  expect({status:done.status,code:done.body?.code,error:done.body?.error}).toMatchObject({status:200});
  expect(done.body.data).toMatchObject({state:'reconciled',allocationState:'delivered',deliveryState:'delivered'});
  expect((await rec.review(pool,review)).state).toBe('reconciled');
  const evidence=await row('SELECT * FROM procurement_courier_reconciliations WHERE delivery_job_id=$1',[job.id]);
  expect(evidence).toMatchObject({prepared_by:operator,reviewed_by:reviewer,wms_order_id:wmsOrder,receipt_line_id:receiptLine});
  expect(evidence.pin_proof_id).toBeTruthy();expect(evidence.ship_command_id).toBeTruthy();
  const ship=await row('SELECT actor_id,created_at FROM wms_operations WHERE id=$1',[evidence.ship_command_id]);
  expect(await row('SELECT status,released_by,released_at FROM inventory_allocations WHERE id=$1',[allocation.id])).toEqual({status:'delivered',released_by:ship.actor_id,released_at:ship.created_at});
  expect((await row('SELECT count(*)::int n FROM wms_movements WHERE custody_id=$1',[custody])).n).toBe(movementCount);
  expect((await q('SELECT id,status,amount_cents FROM logistics_payment_attempts WHERE purchase_order_id=$1 ORDER BY id',[po])).rows).toEqual(paidBefore.rows);
  expect(await row('SELECT amount_cents,status FROM delivery_payments WHERE delivery_job_id=$1',[job.id])).toEqual(courierBefore);
  await expect(q('UPDATE procurement_courier_reconciliations SET reviewed_by=$2 WHERE delivery_job_id=$1',[job.id,operator])).rejects.toMatchObject({code:'23514'});
  await expect(q('DELETE FROM procurement_courier_reconciliations WHERE delivery_job_id=$1',[job.id])).rejects.toMatchObject({code:'23514'});
  await expect(q("UPDATE delivery_orders SET status='pending' WHERE id=$1",[order.id])).rejects.toMatchObject({code:'23514'});
 },120000);
});
