'use strict';
// Explicit localhost-only native regression. Goods provider result and courier
// capture journal are synthetic; actual source/receipt/settlement services and
// buyer HTTP route run on a disposable migrated database, never a live account.
const assert=require('node:assert/strict'), crypto=require('node:crypto'), path=require('node:path');
const root=path.resolve(__dirname,'..'),dsn=process.env.STATEMENT_TEST_DATABASE_URL;
const url=new URL(dsn);
assert.equal(process.env.NODE_ENV,'test');assert.ok(['postgres:','postgresql:'].includes(url.protocol));assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname));assert.ok(['/credit_statement_test','/marketplace_courier_receipt_test'].includes(url.pathname));assert.equal(url.search,'');assert.equal(url.hash,'');
process.env.DATABASE_URL=dsn;
process.env.DELIVERY_SOURCE_BINDINGS_ENABLED='true';
process.env.MARKETPLACE_COURIER_RECEIPT_BRIDGE_ENABLED='true';
process.env.GROWTH_TRACKING_HARD_OFF='true';
process.env.JWT_SECRET='synthetic-union-test-not-a-real-secret';
const from=p=>require(path.join(root,p));
const pool=from('db'),source=from('services/deliverySourceBinding'),settle=from('services/marketplacePaymentSettlement'),stock=from('services/marketplaceStock'),fulfillment=from('services/marketplaceFulfillment'),delivery=from('controllers/localDeliveryController'),receipt=from('services/marketplaceCourierReceipt'),{pinDigest}=from('services/localDeliveryIntegrity'),{seedCapturedDeliveryPayment}=from('__tests__/helpers/seedCapturedDeliveryPayment');
const uid=()=>crypto.randomUUID(),key=()=>uid(),q=(s,a)=>pool.query(s,a),row=async(s,a)=>(await q(s,a)).rows[0];
async function tx(f){const c=await pool.connect();try{await c.query('BEGIN');const r=await f(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
async function makeUser(role){const id=uid();await q("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified,didit_status,didit_verified_at,default_mode) VALUES($1,$2,'x','Synthetic','Union',$3,true,true,'verified',now(),$4)",[id,id+'@example.invalid',role,role==='helper'?'helper':null]);return id;}
async function status(job,driver,body){const req={params:{id:String(job.id)},user:{id:driver,role:'helper',default_mode:'helper'},headers:{'idempotency-key':key()},body};let error,payload;const res={statusCode:200,status(c){this.statusCode=c;return this;},set(){return this;},json(p){payload=p;return this;}};await delivery.updateStatus(req,res,e=>{error=e;});if(error)throw error;return payload;}
const origin={address:'1 Origin Way',city:'Columbus',state:'OH',country:'US',postalCode:'43210',lat:40.123456,lng:-83.123456};
const destination={address:'2 Destination Way',city:'Columbus',state:'OH',country:'US',postalCode:'43211',lat:40.234567,lng:-83.234567};
async function paidGoods({buyer,owner,business,p,multi=false,other}){
 const order=await row("INSERT INTO marketplace_orders(customer_id,total_cents,subtotal_cents,status,fulfillment_method,currency_code,shipping_address) VALUES($1,10000,10000,'pending','shipping','USD',$2) RETURNING id",[buyer,JSON.stringify({street:destination.address,city:destination.city,state:destination.state,zip:destination.postalCode,country:'US'})]);
 const child=await row("INSERT INTO marketplace_suborders(order_id,seller_business_id,seller_owner_id,status,currency_code,subtotal_cents,total_cents) VALUES($1,$2,$3,'pending','USD',$4,$4) RETURNING id",[order.id,business.id,owner,multi?5000:10000]);
 const item=await row("INSERT INTO marketplace_order_items(order_id,product_id,suborder_id,quantity,unit_price_cents,total_price_cents) VALUES($1,$2,$3,$4,5000,$5) RETURNING id",[order.id,p.id,child.id,multi?1:2,multi?5000:10000]);
 if(multi){
  const child2=await row("INSERT INTO marketplace_suborders(order_id,seller_business_id,seller_owner_id,status,currency_code,subtotal_cents,total_cents) VALUES($1,$2,$3,'pending','USD',5000,5000) RETURNING id",[order.id,other.business.id,other.owner]);
  await q("INSERT INTO marketplace_order_items(order_id,product_id,suborder_id,quantity,unit_price_cents,total_price_cents) VALUES($1,$2,$3,1,5000,5000)",[order.id,other.p.id,child2.id]);
 }
 const pi='pi_union_goods_'+uid().replace(/-/g,'');
 await q("INSERT INTO marketplace_transactions(order_id,payment_intent_id,amount_cents,currency,status) VALUES($1,$2,10000,'usd','requires_payment_method')",[order.id,pi]);
 await tx(c=>stock.reserveStockForOrder(c,order.id,multi?[{product_id:p.id,quantity:1},{product_id:other.p.id,quantity:1}]:[{product_id:p.id,quantity:2}]));
 await tx(c=>settle.settleCardInTransaction(c,{orderId:order.id,customerId:buyer,paymentIntent:{id:pi,status:'succeeded',amount:10000,amount_received:10000,currency:'usd',metadata:{orderId:String(order.id),userId:buyer}}}));
 return {order,child,item,pi,binding:{type:'marketplace_suborder',id:String(child.id),leg:'dispatch'}};
}
async function createJob({binding,owner,driver}){
 const reference='DLV-UNION-'+uid().slice(0,8),requestHash=crypto.createHash('sha256').update(reference).digest('hex');
 return tx(async c=>{
  const ctx=await source.authorizeSource(c,binding,owner,{lock:true,origin,destination});
  const quote=(await c.query("INSERT INTO delivery_quotes(customer_user_id,request_hash,input_snapshot,price_snapshot,customer_total_cents,driver_payout_cents,currency,pricing_version,expires_at) VALUES($1,$2,$3,'{}',2500,1800,'USD','synthetic-union',now()+interval '1 hour') RETURNING id",[owner,requestHash,JSON.stringify({sourceRevision:source.sourceRevision(binding,ctx,requestHash),...(ctx.receiptManifest?{marketplaceReceiptManifestHash:ctx.receiptManifest.hash}:{})})])).rows[0];
  const j=(await c.query(`INSERT INTO delivery_jobs(reference,customer_user_id,helper_user_id,status,dispatch_state,fulfillment_source,origin_address,origin_city,origin_state,origin_country,origin_lat,origin_lng,origin_contact_name,origin_contact_phone,destination_address,destination_city,destination_state,destination_country,destination_lat,destination_lng,destination_contact_name,destination_contact_phone,distance_miles,duration_minutes,package_type,weight_lbs,pieces,price_snapshot,customer_total_cents,driver_payout_cents,proof_preference,proof_pin_digest,pickup_window_start,pickup_window_end,delivery_window_start,delivery_window_end,quote_id,quote_accepted_at,quote_accepted_by_user_id) VALUES($1,$2,$3,'assigned','assigned','marketplace','1 Origin Way','Columbus','OH','US',40.123456,-83.123456,'Synthetic Origin','5550101000','2 Destination Way','Columbus','OH','US',40.234567,-83.234567,'Synthetic Recipient','5550102000',8,45,'medium',20,2,'{}',2500,1800,'pin',$4,now()-interval '1 hour',now()+interval '1 hour',now()+interval '2 hours',now()+interval '3 hours',$5,now(),$2) RETURNING *`,[reference,owner,driver,pinDigest('123456',reference),quote.id])).rows[0];
  await c.query('UPDATE delivery_quotes SET delivery_job_id=$1,accepted_at=now(),accepted_by_user_id=$2 WHERE id=$3',[j.id,owner,quote.id]);
  await source.bindSource(c,binding,owner,j.id,{context:ctx,quoteId:quote.id});return {...j,source_binding_required:true};
 });
}
const pickup={status:'picked_up',pickupConfirmedPieces:2,pieceConditions:[{pieceIndex:1,acknowledged:true},{pieceIndex:2,acknowledged:true}]};
async function deliver(job,driver){await status(job,driver,pickup);await status(job,driver,{status:'in_transit'});await status(job,driver,{status:'delivered',proofType:'pin',proofValue:'123456'});}
(async()=>{
 assert.equal((await row('SELECT current_database() n')).n,url.pathname.slice(1));
 const buyer=await makeUser('customer'),owner=await makeUser('customer'),driver=await makeUser('helper'),stranger=await makeUser('customer');
 const business=await row("INSERT INTO businesses(user_id,business_name,address_street,address_city,address_state,address_zip,address_country) VALUES($1,$2,'1 Origin Way','Columbus','OH','43210','US') RETURNING id",[owner,'Synthetic goods '+owner]);
 const p=await row("INSERT INTO marketplace_products(name,price_cents,source,source_business_id,is_active,is_available,quantity_available,is_digital) VALUES($1,5000,'business',$2,true,true,10,false) RETURNING id",['Synthetic goods '+uid(),business.id]);
 const {order,child,item,pi,binding}=await paidGoods({buyer,owner,business,p});
 assert.equal((await row('SELECT status FROM marketplace_orders WHERE id=$1',[order.id])).status,'paid');
 assert.equal((await row('SELECT quantity_available FROM marketplace_products WHERE id=$1',[p.id])).quantity_available,8);
 assert.equal((await source.readSource(pool,binding,owner)).canRequest,true);
 assert.equal((await source.readSource(pool,binding,buyer)).canRequest,false);
 await assert.rejects(source.readSource(pool,binding,stranger),e=>e.statusCode===404||e.status===404);
 const job=await createJob({binding,owner,driver});
 const sealed=await row('SELECT * FROM marketplace_courier_manifests WHERE delivery_job_id=$1',[job.id]);
 assert.equal(sealed.lines[0].quantity,2);
 await assert.rejects(q('UPDATE marketplace_order_items SET quantity=1 WHERE id=$1',[item.id]),e=>e.code==='23514');
 await assert.rejects(q('UPDATE marketplace_courier_manifests SET manifest_hash=$2 WHERE delivery_job_id=$1',[job.id,'a'.repeat(64)]),e=>e.code==='23514');
 assert.equal((await receipt.readReceipt(pool,{orderId:order.id,suborderId:child.id,userId:buyer})).pending,true);
 await assert.rejects(status(job,driver,pickup),e=>e.code==='delivery_unpaid');
 assert.equal((await row('SELECT status FROM delivery_jobs WHERE id=$1',[job.id])).status,'assigned');
 await seedCapturedDeliveryPayment(pool,job);
 const parcel=()=>fulfillment.createParcel(pool,{orderId:order.id,suborderId:child.id,userId:owner,businessId:business.id,input:{clientRequestId:key(),lines:[{itemId:item.id,quantity:2}],carrier:'Synthetic',trackingNumber:'SYNTHETIC'}});
 await assert.rejects(parcel(),e=>e.code==='marketplace_delivery_bound');
 await assert.rejects(q('UPDATE marketplace_order_items SET fulfilled_quantity=2 WHERE id=$1',[item.id]),e=>e.code==='23514');
 assert.equal((await source.readSource(pool,binding,buyer)).verifiedDelivery,false);
 await deliver(job,driver);
 const projection=await source.readSource(pool,binding,buyer);
 assert.deepEqual({linked:projection.linked,status:projection.status,verified:projection.verifiedDelivery,jobId:projection.jobId},{linked:true,status:'delivered',verified:true,jobId:null});
 assert.equal((await source.readSource(pool,binding,owner)).jobId,String(job.id));
 assert.equal((await row('SELECT status FROM marketplace_orders WHERE id=$1',[order.id])).status,'paid');
 assert.equal(Number((await row('SELECT fulfilled_quantity FROM marketplace_order_items WHERE id=$1',[item.id])).fulfilled_quantity),0);
 assert.equal(Number((await row('SELECT count(*) n FROM marketplace_shipments WHERE suborder_id=$1',[child.id])).n),0);
 await assert.rejects(q("UPDATE marketplace_orders SET status='completed' WHERE id=$1",[order.id]),e=>e.code==='23514');
 await assert.rejects(parcel(),e=>e.code==='marketplace_delivery_bound');
 await assert.rejects(q("INSERT INTO marketplace_shipments(id,order_id,suborder_id,method,carrier,client_key,request_hash,created_by) VALUES($1,$2,$3,'shipping','Fixture',$4,$5,$6)",[uid(),order.id,child.id,key(),'a'.repeat(64),owner]),e=>e.code==='23514');
 const view=await receipt.readReceipt(pool,{orderId:order.id,suborderId:child.id,userId:buyer});assert.equal(view.eligible,true);
 const input={orderId:order.id,suborderId:child.id,userId:buyer,body:{confirmed:true,manifestHash:view.manifestHash,lines:view.lines}};
 await assert.rejects(receipt.confirmReceipt(pool,{...input,userId:owner}),e=>e.statusCode===404||e.status===404);
 await assert.rejects(receipt.confirmReceipt(pool,{...input,body:{...input.body,lines:[{itemId:String(item.id),quantity:1}]}}),e=>e.code==='marketplace_courier_receipt_review');
 assert.equal((await row('SELECT status FROM marketplace_orders WHERE id=$1',[order.id])).status,'paid');
 const express=from('node_modules/express'),supertest=from('node_modules/supertest'),{generateTokens}=from('middleware/auth');
 const app=express();app.use(express.json());app.use('/api/orders',from('routes/orders'));app.use((e,_req,res,_next)=>res.status(e.statusCode||e.status||500).json({code:e.code}));
 const http=supertest(app),endpoint='/api/orders/'+order.id+'/suborders/'+child.id+'/courier-receipt';
 const token=id=>generateTokens({id,email:id+'@example.invalid',role:'customer'}).accessToken,buyerToken=token(buyer),sellerToken=token(owner);
 assert.equal((await http.get(endpoint)).status,401);assert.equal((await http.get(endpoint).set('Authorization','Bearer '+sellerToken)).status,404);
 const mounted=await http.get(endpoint).set('Authorization','Bearer '+buyerToken);assert.equal(mounted.status,200);assert.equal(mounted.body.data.eligible,true);
 process.env.MARKETPLACE_COURIER_RECEIPT_BRIDGE_ENABLED='false';
 const mountedPosts=await Promise.all([http.post(endpoint).set('Authorization','Bearer '+buyerToken).send(input.body),http.post(endpoint).set('Authorization','Bearer '+buyerToken).send(input.body)]);
 assert.deepEqual(mountedPosts.map(r=>r.status),[200,200]);
 const [first,replay]=mountedPosts.map(r=>r.body.data);
 assert.equal(first.shipmentId,replay.shipmentId);assert.deepEqual([first.duplicate,replay.duplicate].sort(),[false,true]);
 assert.equal((await row('SELECT status FROM marketplace_orders WHERE id=$1',[order.id])).status,'completed');
 assert.equal((await row('SELECT fulfillment_state FROM marketplace_suborders WHERE id=$1',[child.id])).fulfillment_state,'received');
 assert.equal(Number((await row('SELECT fulfilled_quantity FROM marketplace_order_items WHERE id=$1',[item.id])).fulfilled_quantity),2);
 assert.equal(Number((await row('SELECT count(*) n FROM marketplace_courier_receipts WHERE delivery_job_id=$1',[job.id])).n),1);
 assert.equal(Number((await row('SELECT count(*) n FROM marketplace_shipments WHERE suborder_id=$1',[child.id])).n),1);
 assert.equal(Number((await row('SELECT quantity_available FROM marketplace_products WHERE id=$1',[p.id])).quantity_available),8);
 await assert.rejects(q('UPDATE marketplace_shipment_lines SET quantity=1 WHERE shipment_id=$1',[first.shipmentId]),e=>e.code==='23514');
 assert.equal((await receipt.readReceipt(pool,input)).confirmed,true);
 const goods=await row("SELECT amount_cents,status FROM marketplace_transactions WHERE order_id=$1 AND payment_intent_id=$2",[order.id,pi]);
 const courier=await row("SELECT amount_cents,status,customer_user_id FROM delivery_payments WHERE delivery_job_id=$1",[job.id]);
 assert.equal(Number(goods.amount_cents),10000);assert.equal(goods.status,'succeeded');assert.equal(Number(courier.amount_cents),2500);assert.equal(courier.status,'paid');assert.equal(courier.customer_user_id,owner);
 // Legacy accepted source has no manifest. Turning on new intake cannot
 // retrofit contents or break its exact older courier revision/custody.
 const legacy=await paidGoods({buyer,owner,business,p});
 const legacyJob=await createJob({binding:legacy.binding,owner,driver});
 assert.equal(Number((await row('SELECT count(*) n FROM marketplace_courier_manifests WHERE delivery_job_id=$1',[legacyJob.id])).n),0);
 process.env.MARKETPLACE_COURIER_RECEIPT_BRIDGE_ENABLED='true';
 await seedCapturedDeliveryPayment(pool,legacyJob);await deliver(legacyJob,driver);
 assert.equal((await source.readSource(pool,legacy.binding,buyer)).verifiedDelivery,true);
 assert.deepEqual(await receipt.readReceipt(pool,{orderId:legacy.order.id,suborderId:legacy.child.id,userId:buyer}),{available:false});
 assert.equal((await row('SELECT status FROM marketplace_orders WHERE id=$1',[legacy.order.id])).status,'paid');
 const otherBusiness=await row("INSERT INTO businesses(user_id,business_name,address_street,address_city,address_state,address_zip,address_country) VALUES($1,$2,'3 Origin Way','Columbus','OH','43210','US') RETURNING id",[stranger,'Other seller '+stranger]);
 const otherProduct=await row("INSERT INTO marketplace_products(name,price_cents,source,source_business_id,is_active,is_available,quantity_available,is_digital) VALUES($1,5000,'business',$2,true,true,10,false) RETURNING id",['Synthetic other '+uid(),otherBusiness.id]);
 const multi=await paidGoods({buyer,owner,business,p,multi:true,other:{owner:stranger,business:otherBusiness,p:otherProduct}});
 assert.equal((await source.readSource(pool,multi.binding,owner)).canRequest,false);
 assert.deepEqual(await receipt.readReceipt(pool,{orderId:multi.order.id,suborderId:multi.child.id,userId:buyer}),{available:false});
 console.log('PASS: actual goods settlement and courier proof; explicit authenticated buyer line receipt, replay, no stock/money duplication, legacy and multiseller refusal');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>pool.end());
