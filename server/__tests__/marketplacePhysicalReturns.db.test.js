'use strict';
// Real disposable PostgreSQL only; no external payment/notification request.
jest.unmock('pg');
const crypto=require('crypto');
const url=process.env.STATEMENT_TEST_DATABASE_URL;
const permitted=(()=>{try{const u=new URL(url);return ['postgres:','postgresql:'].includes(u.protocol)&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&u.pathname==='/credit_statement_test';}catch{return false;}})();
if(permitted)process.env.DATABASE_URL=url;
const pool=require('../db');
const svc=require('../services/affiliateSupplierReturns');
const native=permitted?describe:describe.skip;
test('physical return fixture only accepts disposable loopback database',()=>expect(permitted).toBe(Boolean(url&&permitted)));
native('seller-scoped return receipt and settlement',()=>{
 afterAll(()=>pool.end());
 const q=async(sql,args=[])=> (await pool.query(sql,args)).rows;
 const one=async(sql,args=[])=> (await q(sql,args))[0];
 async function user(){
  const id=crypto.randomUUID();await q(`INSERT INTO users(id,email,password_hash,first_name,last_name,role,email_verified,is_active,referral_code)
   VALUES($1,$2,'synthetic-fixture','Test','Return','helper',true,true,$3)`,[id,id+'@example.test',crypto.randomBytes(6).toString('hex')]);return id;
 }
 async function business(owner){
  return (await one(`INSERT INTO businesses(user_id,business_name,is_primary,is_active,is_listed)
   VALUES($1,'Return test seller',false,true,false) RETURNING id`,[owner])).id;
 }
 async function createReturn(order,buyer,sub,line,qty){
  const client=await pool.connect();
  try{
   await client.query('BEGIN');
   await client.query('SELECT id FROM marketplace_orders WHERE id=$1 FOR UPDATE',[order]);
   const lines=await svc.validateReturnLines(client,{orderId:order,lines:[{itemId:String(line),quantity:qty}]});
   const scope=svc.scopeRequestLines(lines);
   expect(scope.suborderId).toEqual(String(sub));
   const r=(await client.query(`INSERT INTO order_return_requests(order_id,user_id,reason,seller_suborder_id,scope_version)
     VALUES($1,$2,'Synthetic inspection',$3,1) RETURNING id`,[order,buyer,sub])).rows[0];
   await client.query('INSERT INTO order_return_request_lines(return_request_id,order_item_id,quantity) VALUES($1,$2,$3)',[r.id,line,qty]);
   await client.query('COMMIT');return r.id;
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
 }
 test('other seller stays private; confirmed receipt, replay, exact partial refund and independent return',async()=>{
  const [a,b,buyer]=await Promise.all([user(),user(),user()]);
  const [ba,bb]=await Promise.all([business(a),business(b)]);
  const order=(await one(`INSERT INTO marketplace_orders(customer_id,total_cents,subtotal_cents,status,payment_method)
   VALUES($1,4000,4000,'pending','card') RETURNING id`,[buyer])).id;
  const subA=(await one(`INSERT INTO marketplace_suborders(order_id,seller_business_id,seller_owner_id,subtotal_cents,total_cents,status)
   VALUES($1,$2,$3,3000,3000,'pending') RETURNING id`,[order,ba,a])).id;
  const subB=(await one(`INSERT INTO marketplace_suborders(order_id,seller_business_id,seller_owner_id,subtotal_cents,total_cents,status)
   VALUES($1,$2,$3,1000,1000,'pending') RETURNING id`,[order,bb,b])).id;
  async function item(sub,qty){
   const p=(await one(`INSERT INTO marketplace_products(source,name,price_cents,affiliate_url,is_active,is_available,quantity_available,quantity_sold)
      VALUES('internal','Synthetic return product',1000,NULL,true,true,5,$1) RETURNING id`,[qty])).id;
   const id=(await one(`INSERT INTO marketplace_order_items(order_id,suborder_id,product_id,quantity,unit_price_cents,total_price_cents,fulfilled_quantity)
      VALUES($1,$2,$3,$4,1000,$4*1000,$4) RETURNING id`,[order,sub,p,qty])).id;
   await q(`INSERT INTO marketplace_stock_reservations(order_id,product_id,quantity,status) VALUES($1,$2,$3,'committed')`,[order,p,qty]);
   return {id,p};
  }
  const a1=await item(subA,2),a2=await item(subA,1),b1=await item(subB,1);
  const pi='pi_test_'+crypto.randomUUID();
  const txn=(await one(`INSERT INTO marketplace_transactions(order_id,payment_intent_id,amount_cents,status) VALUES($1,$2,4000,'succeeded') RETURNING id`,[order,pi])).id;
  await q("UPDATE marketplace_orders SET status='paid' WHERE id=$1",[order]);
  await q("UPDATE marketplace_orders SET status='processing' WHERE id=$1",[order]);
  const shipId=crypto.randomUUID();
  await q(`INSERT INTO marketplace_shipments(id,order_id,suborder_id,method,client_key,request_hash,created_by,received_at,received_by)
   VALUES($1,$2,$3,'shipping',$4,$5,$6,now(),$7)`,[shipId,order,subA,crypto.randomUUID(),'a'.repeat(64),a,buyer]);
  await q('INSERT INTO marketplace_shipment_lines(shipment_id,suborder_id,order_item_id,quantity) VALUES($1,$2,$3,2),($1,$2,$4,1)',[shipId,subA,a1.id,a2.id]);
  await q("UPDATE marketplace_suborders SET fulfillment_state='received',status='completed' WHERE id=$1",[subA]);
  const request=await createReturn(order,buyer,subA,a1.id,2);
  await expect(createReturn(order,buyer,subA,a1.id,1)).rejects.toThrow();
  const unrelated=await createReturn(order,buyer,subA,a2.id,1);
  await expect(createReturn(order,buyer,subB,b1.id,1)).rejects.toThrow();
  expect(await svc.getMerchantReturnDetail(pool,bb,request)).toBeNull();
  expect((await svc.getMerchantReturnDetail(pool,ba,request)).lines).toHaveLength(1);
  await expect(svc.decideSupplierReturn({pool,program:{businessId:ba},returnId:request,userId:b,decision:'approved'})).rejects.toThrow();
  await svc.decideSupplierReturn({pool,program:{businessId:ba},returnId:request,userId:a,decision:'approved'});
  await svc.shipReturnBack({pool,orderId:order,userId:buyer,returnId:request,trackingNumber:'synthetic-return'});
  const receipt={pool,program:{businessId:ba},returnId:request,userId:a,receiptId:crypto.randomUUID(),lines:[{orderItemId:String(a1.id),quantity:1,disposition:'restock'}]};
  expect((await svc.receiveSupplierReturn(receipt)).partial).toBe(true);
  expect((await svc.receiveSupplierReturn(receipt)).replayed).toBe(true);
  expect(Number((await one('SELECT quantity_sold FROM marketplace_products WHERE id=$1',[a1.p])).quantity_sold)).toBe(1);
  await expect(svc.getReturnRefundPlan(pool,{orderId:order,returnId:request})).rejects.toThrow();
  const complete=await svc.receiveSupplierReturn({...receipt,receiptId:crypto.randomUUID(),lines:[{orderItemId:String(a1.id),quantity:1,disposition:'discard'}]});
  expect(complete.return.status).toBe('received');
  expect(Number((await one('SELECT quantity_sold FROM marketplace_products WHERE id=$1',[a1.p])).quantity_sold)).toBe(1);
  const client=await pool.connect();
  try{
   await client.query('BEGIN');
   await client.query('SELECT id FROM marketplace_orders WHERE id=$1 FOR UPDATE',[order]);
   const plan=await svc.getReturnRefundPlan(client,{orderId:order,returnId:request});
   expect(plan).toMatchObject({cashAmountCents:2000,totalApprovalCents:2000});
   const refund=(await client.query(`INSERT INTO marketplace_transaction_refunds(order_id,transaction_id,payment_intent_id,amount_cents,reason,idempotency_key,status)
    VALUES($1,$2,$3,2000,'Synthetic verified refund',$4,'pending') RETURNING id`,[order,txn,pi,crypto.randomUUID()])).rows[0];
   await svc.reserveReturnRefund(client,{orderId:order,returnId:request,refundId:refund.id,plan});
   await expect(svc.markReturnRefunded(client,{orderId:order,returnId:request,refundId:refund.id,amountMinor:2000,actorId:a})).rejects.toThrow();
   // A settled synthetic provider result, not a real refund request.
   await client.query("UPDATE marketplace_transaction_refunds SET status='succeeded',provider_refund_id=$2,settled_at=now() WHERE id=$1",[refund.id,'re_test_'+crypto.randomUUID()]);
   expect((await svc.markReturnRefunded(client,{orderId:order,returnId:request,refundId:refund.id,amountMinor:2000,actorId:a})).status).toBe('refunded');
   await client.query('COMMIT');
  }catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
  expect((await one('SELECT status FROM order_return_requests WHERE id=$1',[unrelated])).status).toBe('requested');
 });
});
