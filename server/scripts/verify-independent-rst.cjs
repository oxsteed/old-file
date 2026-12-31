'use strict';
const path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const url=new URL(process.env.DATABASE_URL||'http://invalid');
assert.equal(process.env.NODE_ENV,'test');
assert.ok(['postgres:','postgresql:'].includes(url.protocol));
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
assert.equal(url.username,'oxsteed');
assert.ok(/^\/rst_audit_[a-f0-9]{16}$/.test(url.pathname),'Dedicated disposable database required');
assert.ok(!url.hash && [...url.searchParams].every(([k,v])=>k==='sslmode'&&v==='disable') && url.searchParams.getAll('sslmode').length<=1);
const expectedDatabase=url.pathname.slice(1);
const db=require(root+'/db');const depth=require(root+'/controllers/restaurantInventoryDepthController');
const host=require(root+'/controllers/restaurantHostingController');
async function one(sql,args=[]){return (await db.query(sql,args)).rows[0];}
async function call(fn,user,params={},body={},query={}){
 let status=200,payload=null,error;
 await fn({user:{id:user,role:'customer'},params,body,query,headers:{},connection:{remoteAddress:'127.0.0.1'},get(){return null;}},{status(s){status=s;return this;},json(k){payload=k;return this;},set(){return this;},setHeader(){return this;}},e=>{error=e;});
 return {status:error?.statusCode||error?.status||status,payload,error:error?.code||error?.message||null};
}
const log=(id,actual)=>console.log(id,JSON.stringify(actual));
async function main(){
 assert.equal((await one("SELECT current_database() AS name")).name,expectedDatabase);
 const owner=crypto.randomUUID(),manager=crypto.randomUUID(),employee=crypto.randomUUID();
 for(const id of [owner,manager,employee])await db.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,email_verified,is_active,display_name_preference) VALUES($1,$2,'dummy','PrivateFirst','PrivateLast','customer',TRUE,TRUE,'first_name')",[id,id+'@example.invalid']);
 const biz=await one("INSERT INTO businesses(user_id,business_name) VALUES($1,'Audit fixture') RETURNING id",[owner]);
 const restaurant=await one("INSERT INTO food_restaurants(business_id,owner_user_id,display_name,status) VALUES($1,$2,'Audit fixture','active') RETURNING id",[biz.id,owner]);
 const r=restaurant.id;const A=(await one("SELECT id FROM restaurant_locations WHERE restaurant_id=$1 AND is_primary",[r])).id;
 const B=(await one("INSERT INTO restaurant_locations(restaurant_id,name) VALUES($1,'Synthetic store B') RETURNING id",[r])).id;
 await db.query("INSERT INTO restaurant_location_readiness(location_id,restaurant_id,launched_at) SELECT id,restaurant_id,NOW() FROM restaurant_locations WHERE restaurant_id=$1 ON CONFLICT(location_id) DO UPDATE SET launched_at=NOW()",[r]);
 await db.query("UPDATE restaurant_locations SET status='active' WHERE restaurant_id=$1",[r]);
 for(const [id,role,loc] of [[manager,'manager',A],[employee,'employee',B]]){
   const m=await one("INSERT INTO business_members(business_id,owner_id,member_id,invite_email,role,status) VALUES($1,$2,$3,$4,$5,'active') RETURNING id",[biz.id,owner,id,id+'@example.invalid',role]);
   await db.query("INSERT INTO restaurant_location_memberships(restaurant_id,location_id,membership_id,status) VALUES($1,$2,$3,'active')",[r,loc,m.id]);
   await db.query("INSERT INTO membership_permission_overrides(membership_id,permission_id,effect) SELECT $1,id,'allow' FROM team_permissions WHERE code=ANY($2::text[]) ON CONFLICT DO NOTHING",[m.id,role==='manager'?['inventory.manage','inventory.update','inventory.view']:['inventory.view','inventory.update']]);
 }
 const base={restaurantId:r};
 async function item(loc,name,qty){return one("INSERT INTO restaurant_inventory_items(restaurant_id,location_id,name,quantity,created_by) VALUES($1,$2,$3,$4,$5) RETURNING id",[r,loc,name,qty,owner]);}
 async function setupSession(it,loc,opts={}){
   const c=await call(depth.createCountSession,owner,base,{name:'Synthetic count',locationId:loc,itemIds:[it.id],...opts});
   assert.equal(c.error,null,JSON.stringify(c));const session=c.payload.session.id;
   const line=(await one('SELECT id FROM restaurant_inventory_count_lines WHERE session_id=$1',[session])).id;return {restaurantId:r,sessionId:session,lineId:line};
 }
 const it=await item(B,'Audit milk',10);const s=await setupSession(it,B,{tolerancePct:100});
 await db.query('UPDATE restaurant_inventory_items SET quantity=15 WHERE id=$1',[it.id]); // synthetic receipt before physical count
 const counted=await call(depth.countLine,employee,s,{countedQuantity:15});
 const read=await call(depth.getCountSession,employee,s);
 log('RST-021',{writeExpected:counted.payload?.line.expected_quantity,readExpected:read.payload?.lines[0]?.expected_quantity,error:counted.error});
 assert.equal(counted.payload?.line.expected_quantity,null);
 const post=await call(depth.submitCountSession,employee,s);
 log('RST-020',{posted:post.payload?.session.status,quantity:(await one('SELECT quantity FROM restaurant_inventory_items WHERE id=$1',[it.id])).quantity,error:post.error});
 assert.equal(Number((await one('SELECT quantity FROM restaurant_inventory_items WHERE id=$1',[it.id])).quantity),15);
 const it2=await item(B,'Audit beans',10);const s2=await setupSession(it2,B,{tolerancePct:0});
 await call(depth.countLine,employee,s2,{countedQuantity:8});
 await call(depth.submitCountSession,employee,s2);
 const forbidden=await call(depth.getCountSession,manager,s2);
 const approve=await call(depth.approveCountSession,manager,s2);
 const s3=await setupSession(it2,B);
 const cancel=await call(depth.cancelCountSession,manager,s3);
 log('RST-019',{managerReadStatus:forbidden.status,managerApproveStatus:approve.status,approved:approve.payload?.session.status,managerCancelStatus:cancel.status,cancelled:cancel.payload?.session.status,quantity:(await one('SELECT quantity FROM restaurant_inventory_items WHERE id=$1',[it2.id])).quantity,errors:[approve.error,cancel.error]});
 assert.equal(approve.status,403);assert.equal(cancel.status,403);
 const exp=await item(A,'Expired audit stock',2);
 await db.query("INSERT INTO restaurant_inventory_lots(restaurant_id,inventory_item_id,location_id,quantity,received_quantity,expires_at) VALUES($1,$2,$3,2,2,NOW()-interval '1 day')",[r,exp.id,A]);
 const write=await call(depth.writeOffExpired,owner,base,{lotIds:[]});
 log('RST-022',{status:write.status,writtenOff:write.payload?.writtenOff?.map(x=>x.quantity),quantity:(await one('SELECT quantity FROM restaurant_inventory_items WHERE id=$1',[exp.id])).quantity,error:write.error});
 assert.equal(write.status,400);assert.equal(Number((await one('SELECT quantity FROM restaurant_inventory_items WHERE id=$1',[exp.id])).quantity),2);
 // Host link existing order: no table_id, a real seated party, then release.
 const table=await one("INSERT INTO restaurant_tables(restaurant_id,location_id,name,capacity) VALUES($1,$2,'Audit table',4) RETURNING id",[r,A]);
 const order=await one("INSERT INTO food_orders(restaurant_id,business_id,location_id,queue_number,order_source,fulfillment_type,status,payment_status,subtotal_cents,total_cents) VALUES($1,$2,$3,9001,'counter','dine_in','received','unpaid',100,100) RETURNING id",[r,biz.id,A]);
 const tp={...base,tableId:table.id};const seated=await call(host.setSeating,owner,tp,{partySize:2});
 const linked=await call(host.setSeating,owner,tp,{orderId:order.id});
 const detail=await call(host.getTableDetail,owner,tp);
 const release=await call(host.setSeating,owner,tp,{action:'release'});
 log('RST-006',{seat:seated.status,link:linked.status,detail:detail.status,tickets:detail.payload?.tickets?.length,release:release.status,releaseError:release.error,orderStatus:(await one('SELECT status FROM food_orders WHERE id=$1',[order.id])).status});
 assert.equal(detail.payload?.tickets?.length,1);assert.equal(release.status,409);
 console.log('five native regression assertions passed');
}
main().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>db.end());
