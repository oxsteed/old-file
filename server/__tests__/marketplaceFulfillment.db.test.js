'use strict';
jest.unmock('pg');
jest.unmock('../utils/transaction');
const crypto=require('node:crypto');
const {Pool}=require('pg');
const {withTransaction}=require('../utils/transaction');
const fulfillment=require('../services/marketplaceFulfillment');
const privacy=require('../services/marketplaceFulfillmentPrivacy');
const raw=process.env.MARKETPLACE_FULFILLMENT_FIXTURE_URL||process.env.STATEMENT_TEST_DATABASE_URL||'';
function disposable(value){try{const u=new URL(value);return ['postgres:','postgresql:'].includes(u.protocol)&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&['/credit_statement_test','/marketplace_fulfillment_test'].includes(u.pathname);}catch{return false;}}
const enabled=disposable(raw);
test('native marketplace fulfillment targets only disposable loopback database',()=>expect(disposable(raw)).toBe(enabled));
(enabled?describe:describe.skip)('independent marketplace seller fulfillment, real PostgreSQL',()=>{
 let pool;
 const users=[],businesses=[],products=[],orders=[];
 beforeAll(()=>{pool=new Pool({connectionString:raw,max:5,statement_timeout:10000,lock_timeout:5000});});
 afterAll(async()=>{if(!pool)return;
  if(orders.length)await pool.query('DELETE FROM marketplace_orders WHERE id=ANY($1::bigint[])',[orders]);
  if(products.length)await pool.query('DELETE FROM marketplace_products WHERE id=ANY($1::uuid[])',[products]);
  if(businesses.length)await pool.query('DELETE FROM businesses WHERE id=ANY($1::integer[])',[businesses]);
  if(users.length)await pool.query('DELETE FROM users WHERE id=ANY($1::uuid[])',[users]);
  await pool.end();
 });
 async function user(role='customer'){
  const id=crypto.randomUUID();users.push(id);
  await pool.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,didit_status,didit_verified_at) VALUES($1,$2,'x','Synthetic','Marketplace',$3,true,'verified',now())",[id,`marketplace-fixture-${id}@example.invalid`,role]);return id;
 }
 async function seller(){
  const owner=await user();
  const {rows:[business]}=await pool.query("INSERT INTO businesses(user_id,business_name,address_street,address_city,address_state,address_zip,address_country) VALUES($1,$2,'1 Synthetic','Springfield','OH','45501','US') RETURNING id",[owner,`Synthetic seller ${owner}`]);businesses.push(business.id);
  const {rows:[product]}=await pool.query("INSERT INTO marketplace_products(name,price_cents,source,is_active,is_available) VALUES($1,5000,'internal',true,true) RETURNING id",[`Synthetic product ${owner}`]);products.push(product.id);
  return {owner,business:business.id,product:product.id};
 }
 async function fixture(method='shipping',sellerCount=2){
  const buyer=await user(),sellers=await Promise.all(Array.from({length:sellerCount},()=>seller()));
  const total=sellerCount===2?15000:10000;
  const {rows:[order]}=await pool.query("INSERT INTO marketplace_orders(customer_id,total_cents,subtotal_cents,status,fulfillment_method,currency_code,shipping_address) VALUES($1,$2,$2,'pending',$3,'USD','{}') RETURNING id",[buyer,total,method]);orders.push(order.id);
  for(let i=0;i<sellers.length;i++){const s=sellers[i],qty=i===0?2:1;
   const {rows:[child]}=await pool.query("INSERT INTO marketplace_suborders(order_id,seller_business_id,seller_owner_id,status,subtotal_cents,total_cents) VALUES($1,$2,$3,'pending',$4,$4) RETURNING id",[order.id,s.business,s.owner,qty*5000]);s.child=child.id;
   const {rows:[item]}=await pool.query("INSERT INTO marketplace_order_items(order_id,product_id,suborder_id,quantity,unit_price_cents,total_price_cents) VALUES($1,$2,$3,$4,5000,$5) RETURNING id",[order.id,s.product,s.child,qty,qty*5000]);s.item=item.id;
  }
  await pool.query("UPDATE marketplace_orders SET status='paid' WHERE id=$1",[order.id]);
  return {buyer,sellers,order:order.id};
 }
 const accept=(f,s)=>fulfillment.accept(pool,{orderId:f.order,suborderId:s.child,userId:s.owner,businessId:s.business});
 const parcel=(f,s,key,qty,extra={})=>fulfillment.createParcel(pool,{orderId:f.order,suborderId:s.child,userId:s.owner,businessId:s.business,input:{clientRequestId:key,lines:[{itemId:s.item,quantity:qty}],...extra}});
 const receipt=(f,p,userId=f.buyer)=>fulfillment.confirmParcel(pool,{orderId:f.order,shipmentId:p.id,userId});
 test('A two parcels; B stays open; old-image guard, distinct tracking, replay and settled cancellation',async()=>{
  const f=await fixture(),[a,b]=f.sellers;
  await expect(fulfillment.accept(pool,{orderId:f.order,suborderId:b.child,userId:a.owner,businessId:a.business})).rejects.toMatchObject({statusCode:404});
  await accept(f,a);await accept(f,b);
  const [first,replay]=await Promise.all([parcel(f,a,'synthetic-parcel-first',1,{trackingNumber:'TRACK-A-ONE',carrier:'Fixture'}),parcel(f,a,'synthetic-parcel-first',1,{trackingNumber:'TRACK-A-ONE',carrier:'Fixture'})]);
  expect(first.shipment.id).toBe(replay.shipment.id);expect([first.duplicate,replay.duplicate].sort()).toEqual([false,true]);
  const second=await parcel(f,a,'synthetic-parcel-second',1,{trackingNumber:'TRACK-A-TWO',carrier:'Fixture'});
  await expect(parcel(f,a,'synthetic-parcel-excess',1)).rejects.toMatchObject({statusCode:409});
  await expect(pool.query("UPDATE marketplace_orders SET status='completed' WHERE id=$1",[f.order])).rejects.toMatchObject({code:'23514'});
  await expect(pool.query("UPDATE marketplace_orders SET tracking_number='old image' WHERE id=$1",[f.order])).rejects.toMatchObject({code:'23514'});
  await expect(receipt(f,first.shipment,a.owner)).rejects.toMatchObject({statusCode:404});
  const receipts=await Promise.all([receipt(f,first.shipment),receipt(f,first.shipment)]);expect(receipts.map(x=>x.duplicate).sort()).toEqual([false,true]);
  await receipt(f,second.shipment);
  const children=await fulfillment.readFulfillment(pool,f.order,{buyer:true});
  expect(children[0].fulfillment_state).toBe('received');expect(children[1].fulfillment_state).toBe('accepted');expect(children[0].shipments.map(p=>p.tracking_number).sort()).toEqual(['TRACK-A-ONE','TRACK-A-TWO']);
  expect(children[1].shipments).toHaveLength(0);
  const own=await fulfillment.listSellerOrders(pool,{businessId:a.business,userId:a.owner});
  expect(own[0].suborders).toHaveLength(1);expect(own[0].suborders[0].id).toBe(a.child);
  await expect(fulfillment.listSellerOrders(pool,{businessId:b.business,userId:a.owner})).rejects.toMatchObject({statusCode:404});
  expect((await pool.query('SELECT status FROM marketplace_orders WHERE id=$1',[f.order])).rows[0].status).toBe('processing');
  await expect(withTransaction(pool,c=>fulfillment.cancelSettledSuborder(c,{orderId:f.order,suborderId:b.child,userId:b.owner}))).rejects.toMatchObject({statusCode:409});
  // Simulated verified settlement handoff only. Actual money service is
  // tested separately; this fixture does not claim any provider refund.
  await withTransaction(pool,async c=>{await c.query("SELECT id FROM marketplace_orders WHERE id=$1 FOR UPDATE",[f.order]);await c.query("UPDATE marketplace_suborders SET status='refunded' WHERE id=$1",[b.child]);await fulfillment.cancelSettledSuborder(c,{orderId:f.order,suborderId:b.child,userId:b.owner});});
  expect((await pool.query('SELECT status FROM marketplace_orders WHERE id=$1',[f.order])).rows[0].status).toBe('completed');
  expect((await fulfillment.readFulfillment(pool,f.order,{buyer:true})).map(s=>s.fulfillment_state)).toEqual(['received','cancelled']);
  const buyerExport=await privacy.exportData(pool,f.buyer);
  expect(buyerExport.marketplace_shipments.map(p=>p.tracking_number).sort()).toEqual(['TRACK-A-ONE','TRACK-A-TWO']);
  expect(buyerExport.marketplace_shipments.every(p=>!('pickup_code_encrypted' in p)&&!('tracking_encrypted' in p)&&!('received_by' in p))).toBe(true);
  const merchantExport=await privacy.exportData(pool,a.owner);expect(merchantExport.marketplace_shipments).toHaveLength(0);expect(merchantExport.marketplace_fulfillment_activity).toHaveLength(2);
  expect((await privacy.erase(pool,f.buyer)).marketplace_shipment_private_fields).toBe(2);
  expect((await privacy.exportData(pool,f.buyer)).marketplace_shipments.every(p=>p.tracking_number===null)).toBe(true);

 });
 test('actual shipped custody stays recordable after financial reversal without reviving payment status',async()=>{
  const f=await fixture('shipping',1),[a]=f.sellers;await accept(f,a);
  const {shipment}=await parcel(f,a,'synthetic-shipped-refunded',2);
  await pool.query("UPDATE marketplace_orders SET status='refunded' WHERE id=$1",[f.order]);
  const result=await receipt(f,shipment);expect(result.order.status).toBe('refunded');
  const [child]=await fulfillment.readFulfillment(pool,f.order,{buyer:true});expect(child.status).toBe('refunded');expect(child.fulfillment_state).toBe('received');
 });
 test('pickup is buyer-visible encrypted code, exact seller staff verification, wrong attempts throttled, replay safe',async()=>{
  const f=await fixture('pickup',1),[a]=f.sellers;await accept(f,a);
  const p=await parcel(f,a,'synthetic-pickup-parcel',2);expect(p.shipment.pickup_code).toBeNull();
  const [child]=await fulfillment.readFulfillment(pool,f.order,{buyer:true});const [shipment]=child.shipments;expect(shipment.pickup_code).toMatch(/^\d{6}$/);expect(shipment.pickup_location).toMatchObject({address_street:'1 Synthetic',address_city:'Springfield'});
  const {rows:[stored]}=await pool.query('SELECT pickup_code_encrypted,pickup_location_encrypted FROM marketplace_shipments WHERE id=$1',[shipment.id]);expect(stored.pickup_code_encrypted).not.toBe(shipment.pickup_code);expect(stored.pickup_location_encrypted).not.toContain('1 Synthetic');
  await expect(receipt(f,shipment)).rejects.toMatchObject({code:'marketplace_pickup_verification_required'});
  const wrong=shipment.pickup_code==='000000'?'111111':'000000';
  const verify=code=>fulfillment.confirmParcel(pool,{orderId:f.order,shipmentId:shipment.id,userId:a.owner,businessId:a.business,code});
  for(let i=0;i<5;i++)await expect(verify(wrong)).rejects.toMatchObject({code:'marketplace_pickup_invalid'});
  await expect(verify(shipment.pickup_code)).rejects.toMatchObject({code:'marketplace_pickup_locked'});
  await pool.query("UPDATE marketplace_shipments SET pickup_locked_until=now()-interval '1 second' WHERE id=$1",[shipment.id]);
  const complete=await verify(shipment.pickup_code);expect(complete.order.status).toBe('completed');expect(complete.order.customer_id).toBeUndefined();
  expect((await verify(shipment.pickup_code)).duplicate).toBe(true);
  expect((await fulfillment.readFulfillment(pool,f.order,{buyer:true}))[0].shipments[0].pickup_code).toBeNull();
 });
});
