'use strict';
// Run only against a freshly cloned disposable migrated audit database.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {Pool}=require('pg');
const url=require('./pass6ScheduleDbGuard.cjs').nativeUrl(process.env.PASS6_SCHEDULE_DATABASE_URL);
process.env.NODE_ENV='test';
const pool=new Pool({connectionString:url.href});
const dbPath=require.resolve('../db');
require.cache[dbPath]={id:dbPath,filename:dbPath,loaded:true,exports:pool};
const notifications=[];
const notifPath=require.resolve('../services/notificationService');
require.cache[notifPath]={id:notifPath,filename:notifPath,loaded:true,exports:{sendNotification:async n=>{notifications.push(n);return {success:true};}}};
const q=(s,p)=>pool.query(s,p);
const one=async(s,p)=>(await q(s,p)).rows[0];
const res=()=>({statusCode:200,status(n){this.statusCode=n;return this;},json(body){this.body=body;return this;}});
(async()=>{
 let failures=0;
 const check=async(name,fn)=>{try{await fn();console.log('PASS',name);}catch(e){failures++;console.error('FAIL',name,e.message,e.code||'');}};
 await q(fs.readFileSync(path.join(__dirname,'../migrations/20261231055900_business_no_show_notice_retry.sql'),'utf8'));
 const owner=crypto.randomUUID(),other=crypto.randomUUID(),helper=crypto.randomUUID(),prefix='pass6-'+owner.slice(0,8);
 for(const [id,city] of [[owner,'Dayton'],[other,null],[helper,'Dayton']])await q("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified,city,state,zip_code) VALUES($1,$2,'fixture','Pass6','Fixture','customer',true,true,$3,'OH','45402')",[id,id+'@example.invalid',city]);
 const biz=(await one("INSERT INTO businesses(user_id,business_name,business_kind,is_active,timezone) VALUES($1,$2,'service',true,'UTC') RETURNING id",[owner,prefix])).id;
 await check('LT61 requested cancel and drop-off through real service, race guarded',async()=>{
  const svc=require('../services/logisticsMarketplaceReturnsRoutesService');
  const ids=[];for(let i=0;i<3;i++)ids.push((await one("INSERT INTO logistics_return_cases(reference,owner_user_id,reason) VALUES($1,$2,'fixture') RETURNING id",[prefix+i,owner])).id);
  assert.equal((await svc.transitionReturnCase(ids[0],owner,{status:'cancelled'})).status,'cancelled');
  assert.equal((await svc.transitionReturnCase(ids[1],helper,{status:'dropped_off',isOperator:true})).status,'dropped_off');
  const race=await Promise.allSettled([svc.transitionReturnCase(ids[2],owner,{status:'cancelled'}),svc.transitionReturnCase(ids[2],helper,{status:'dropped_off',isOperator:true})]);
  assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
 });
 await check('LT62 device and assignment pause/revoke and strand ledger',async()=>{
  const svc=require('../services/deliveryTrackingService');
  for(const status of ['paused','revoked']){
   const job=(await one("INSERT INTO delivery_jobs(reference,customer_user_id,helper_user_id,status,origin_address,origin_lat,origin_lng,destination_address,destination_lat,destination_lng,distance_miles,package_type,price_snapshot,customer_total_cents,driver_payout_cents) VALUES($1,$2,$3,'assigned','Fixture origin',39,-84,'Fixture destination',39,-84,1,'small','{}',100,80) RETURNING id",[prefix+status,owner,helper])).id;
   const device=(await one("INSERT INTO delivery_tracking_devices(kind,driver_user_id) VALUES('driver_phone',$1) RETURNING id",[helper])).id;
   await q("INSERT INTO delivery_tracking_assignments(delivery_job_id,device_id,driver_user_id) VALUES($1,$2,$3)",[job,device,helper]);
   await svc.setDeviceStatus({deviceId:device,actorUserId:helper,status});
   const a=await one('SELECT status,ended_reason,ended_at FROM delivery_tracking_assignments WHERE device_id=$1',[device]);assert.equal(a.status,status);
   assert.equal(!!a.ended_at,status==='revoked');assert.equal(a.ended_reason,status==='revoked'?'device_revoked':null);
   assert.equal((await one("SELECT event_type FROM delivery_tracking_events WHERE delivery_job_id=$1",[job])).event_type,status==='revoked'?'tracking_stopped':'tracking_paused');
   if(status==='revoked')assert.ok(await one("SELECT id FROM delivery_device_transfer_strands WHERE old_device_id=$1 AND source='lost'",[device]));
  }
 });
 await check('WO61 issued orders close with correct timestamps and events',async()=>{
  const svc=require('../services/propertyManager/workService');
  const vendor=(await one("INSERT INTO property_vendors(business_id,name) VALUES($1,'Fixture vendor') RETURNING id",[biz])).id;
  for(const status of ['completed','cancelled']){
   const req=(await one("INSERT INTO property_maintenance_requests(business_id,owner_id,issue_category,title,description) VALUES($1,$2,'general','Fixture','Fixture') RETURNING id",[biz,owner])).id;
   const wo=(await one("INSERT INTO property_work_orders(business_id,request_id,vendor_id,number,scope,not_to_exceed_cents) VALUES($1,$2,$3,$4,'Fixture',0) RETURNING id",[biz,req,vendor,prefix+status])).id;
   const closed=await svc.closeWorkOrder(biz,wo,owner,{status});assert.equal(closed.status,status);assert.equal(!!closed.completed_at,status==='completed');
   assert.equal((await one("SELECT count(*)::int AS n FROM property_maintenance_request_events WHERE request_id=$1 AND event_type=$2",[req,'work_order_'+status])).n,1);
  }
 });
 await check('CS51 replacement validates and retains old slots on failure',async()=>{
  await q("INSERT INTO consultants(user_id,role) VALUES($1,'advisor')",[owner]);
  await q("INSERT INTO consultant_availability(consultant_id,day_of_week,start_time,end_time) VALUES($1,1,'09:00','10:00')",[owner]);
  const ctrl=require('../controllers/allPhasesConsultingController');
  const bad=res();await ctrl.setConsultantAvailability({body:{consultant_id:owner,schedule:[{day_of_week:2,start_time:'10:00',end_time:'11:00'},{day_of_week:3,start_time:'12:00',end_time:'11:00'}]}},bad);
  assert.equal(bad.statusCode,400);assert.equal((await one('SELECT day_of_week FROM consultant_availability WHERE consultant_id=$1',[owner])).day_of_week,1);
  const ok=res();await ctrl.setConsultantAvailability({body:{consultant_id:owner,schedule:[{day_of_week:2,start_time:'10:00',end_time:'11:00'}]}},ok);
  assert.equal(ok.statusCode,200);assert.equal((await one('SELECT day_of_week FROM consultant_availability WHERE consultant_id=$1',[owner])).day_of_week,2);
 });
 await check('PN51/52 published eligible plans and isolated hold expiry',async()=>{
  const scheduler=require('../jobs/plannedNeedsScheduler');
  const ids=[];for(const [u,paused] of [[owner,false],[other,false],[owner,true],[owner,false]])ids.push((await one("INSERT INTO planned_needs(user_id,title,category,due_date,lead_time_days,is_paused) VALUES($1,$2,'other',CURRENT_DATE,7,$3) RETURNING id",[u,prefix,paused])).id);
  assert.equal((await scheduler.tryPublishPlannedNeed({id:ids[3]})).published,true);
  assert.equal((await scheduler.tryPublishPlannedNeed({id:ids[1]})).reason,'missing customer location');
  assert.equal((await scheduler.tryPublishPlannedNeed({id:ids[2]})).published,false);
  assert.equal((await scheduler.runPlannedNeedsScheduler()).publicationFailures,0);
  assert.equal((await one('SELECT count(*)::int AS n FROM jobs WHERE planned_need_id=ANY($1::int[])',[ids])).n,2);
  await q("UPDATE jobs SET held_for_helper_id=$1,hold_expires_at=now()-interval '1 hour' WHERE planned_need_id=$2",[helper,ids[0]]);
  const result=await scheduler.runPlannedNeedsScheduler({query:(sql,args)=>{if(sql.includes('ph.is_active  AS helper_is_active'))throw Error('injected discovery failure');return q(sql,args);}});
  assert.equal(result.publicationFailures,1);assert.equal(result.holdExpiryFailures,0);
  assert.equal((await one('SELECT held_for_helper_id FROM jobs WHERE planned_need_id=$1',[ids[0]])).held_for_helper_id,null);
 });
 await check('NS51 UUID auto-no-show durable flag and distinct recipients',async()=>{
  const service=(await one("INSERT INTO business_services(business_id,name,base_price_cents,duration_minutes,is_active) VALUES($1,'Fixture',100,60,true) RETURNING id",[biz])).id;
  const ids=[];for(const user of [owner,other])ids.push((await one("INSERT INTO business_appointments(business_id,service_id,customer_id,start_time,end_time,status) VALUES($1,$2,$3,now()-interval '4 hours',now()-interval '3 hours','confirmed') RETURNING id",[biz,service,user])).id);
  const worker=require('../jobs/businessAppointmentNoShowSweeper');
  const prior=pool.query.bind(pool);let fail=true;
  pool.query=(sql,args)=>{if(fail&&typeof sql==='string'&&sql.includes('WHERE ba.no_show_notice_pending')){fail=false;throw Error('injected lookup failure');}return prior(sql,args);};
  try{await worker.sweepNoShows();}finally{pool.query=prior;}
  assert.equal((await one('SELECT count(*)::int AS n FROM business_appointments WHERE id=ANY($1::uuid[]) AND no_show_notice_pending',[ids])).n,2);
  await worker.sweepNoShows();
  const calls=notifications.filter(n=>ids.includes(n.data?.appointment_id));assert.equal(calls.length,3);
  assert.equal((await one('SELECT count(*)::int AS n FROM business_appointments WHERE id=ANY($1::uuid[]) AND no_show_notice_pending',[ids])).n,0);
 });
 if(failures)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>pool.end());
