'use strict';
const {mockQuery,resetMocks}=require('./setup');
jest.dontMock('../utils/transaction');
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const fs=require('fs'), path=require('path');
const mod=process.env.PASS6_PGLITE_MODULE;
const run=mod?test:test.skip;
const uid='00000000-0000-4000-8000-000000000001';
const other='00000000-0000-4000-8000-000000000002';
const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
run('pass6 real PostgreSQL typed operations, rollback and prior schedule preservation',async()=>{
 const {PGlite}=require(mod),pg=new PGlite();
 try {
  resetMocks();mockQuery.mockImplementation((sql,args)=>pg.query(sql,args));
  await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,deleted_at timestamptz);
    INSERT INTO users VALUES('${uid}',NULL),('${other}',NULL);
    CREATE TABLE purchase_orders(id integer PRIMARY KEY); CREATE TABLE supplier_products(id integer PRIMARY KEY);
    CREATE TABLE delivery_vehicles(id bigint PRIMARY KEY); CREATE TABLE delivery_jobs(id bigint PRIMARY KEY,helper_user_id uuid,internal_driver_user_id uuid,status text,reference text);
    INSERT INTO delivery_jobs VALUES(1,'${uid}',NULL,'assigned','FIXTURE');
    CREATE TABLE property_work_orders(id uuid PRIMARY KEY,business_id int,request_id uuid,number text,status varchar(12),completed_at timestamptz);
    CREATE TABLE property_maintenance_request_events(request_id uuid, actor_id uuid,event_type text,note text,metadata jsonb);
    CREATE TABLE consultants(id bigint primary key,user_id uuid); INSERT INTO consultants VALUES(1,'${uid}');
    CREATE TABLE consultant_availability(consultant_id uuid,day_of_week int,start_time time,end_time time, CHECK(end_time>start_time),UNIQUE(consultant_id,day_of_week));
    INSERT INTO consultant_availability VALUES('${uid}',1,'09:00','10:00');`);
  await pg.exec(file('20261220010000_logistics_marketplace_returns_routes.sql'));
  // Apply the original registered-device, assignment and event DDL using the
  // production table definitions, not simplified parameter-type mocks.
  const trackingDDL=file('576_delivery_tracking.sql');
  for(const table of ['delivery_tracking_devices','delivery_tracking_assignments','delivery_tracking_events']){
    const ddl=trackingDDL.match(new RegExp('CREATE TABLE IF NOT EXISTS '+table+'[\\s\\S]*?;'))[0];await pg.exec(ddl);
  }
  await pg.exec(file('20261126033843_delivery_device_transfer_strands.sql'));
  const returns=require('../services/logisticsMarketplaceReturnsRoutesService');
  await pg.exec(`INSERT INTO logistics_return_cases(reference,owner_user_id,reason) VALUES('R1','${uid}','test'),('R2','${uid}','test');`);
  expect((await returns.transitionReturnCase(1,uid,{status:'cancelled'})).status).toBe('cancelled');
  expect((await returns.transitionReturnCase(2,other,{status:'dropped_off',isOperator:true})).status).toBe('dropped_off');
  await pg.exec(`INSERT INTO delivery_tracking_devices(kind,driver_user_id) VALUES('driver_phone','${uid}'),('driver_phone','${uid}'),('driver_phone','${uid}');
    INSERT INTO delivery_tracking_assignments(delivery_job_id,device_id,driver_user_id) VALUES(1,1,'${uid}'),(1,2,'${uid}'),(1,3,'${uid}');`);
  const tracking=require('../services/deliveryTrackingService');
  await tracking.setDeviceStatus({deviceId:1,actorUserId:uid,status:'paused'});
  await tracking.setDeviceStatus({deviceId:2,actorUserId:uid,status:'revoked'});
  expect((await pg.query('SELECT status,ended_reason FROM delivery_tracking_assignments ORDER BY id')).rows.slice(0,2)).toEqual([{status:'paused',ended_reason:null},{status:'revoked',ended_reason:'device_revoked'}]);
  expect((await pg.query('SELECT event_type FROM delivery_tracking_events ORDER BY id')).rows.map(r=>r.event_type)).toEqual(['tracking_paused','tracking_stopped']);
  expect((await pg.query('SELECT source FROM delivery_device_transfer_strands')).rows).toEqual([{source:'lost'}]);
  await pg.exec("ALTER TABLE delivery_tracking_events ADD CONSTRAINT fail_event CHECK(false) NOT VALID");
  await expect(tracking.setDeviceStatus({deviceId:3,actorUserId:uid,status:'paused'})).rejects.toThrow();
  expect((await pg.query('SELECT status FROM delivery_tracking_devices WHERE id=3')).rows[0].status).toBe('active');
  const work=require('../services/propertyManager/workService');
  const woIds=[uid,other,'00000000-0000-4000-8000-000000000003'];
  for(const id of woIds)await pg.query("INSERT INTO property_work_orders VALUES($1,1,$1,'WO-FIXTURE','issued',NULL)",[id]);
  expect((await work.closeWorkOrder(1,uid,uid,{status:'completed'})).completed_at).toBeTruthy();
  expect((await work.closeWorkOrder(1,other,uid,{status:'cancelled'})).completed_at).toBeNull();
  await pg.exec("ALTER TABLE property_maintenance_request_events ADD CONSTRAINT fail_wo_event CHECK(false) NOT VALID");
  await expect(work.closeWorkOrder(1,woIds[2],uid,{status:'cancelled'})).rejects.toThrow();
  expect((await pg.query('SELECT status FROM property_work_orders WHERE id=$1',[woIds[2]])).rows[0].status).toBe('issued');
  const consulting=require('../controllers/allPhasesConsultingController');
  const bad=res(); await consulting.setConsultantAvailability({body:{consultant_id:uid,schedule:[{day_of_week:2,start_time:'09:00',end_time:'10:00'},{day_of_week:3,start_time:'12:00',end_time:'11:00'}]}},bad);
  expect(bad.status).toHaveBeenCalledWith(400);
  await pg.exec('ALTER TABLE consultant_availability ADD CONSTRAINT fail_second CHECK(day_of_week<>3)');
  const failed=res(); await consulting.setConsultantAvailability({body:{consultant_id:uid,schedule:[{day_of_week:2,start_time:'09:00',end_time:'10:00'},{day_of_week:3,start_time:'10:00',end_time:'11:00'}]}},failed);
  expect(failed.status).toHaveBeenCalledWith(500);
  expect((await pg.query('SELECT day_of_week FROM consultant_availability')).rows).toEqual([{day_of_week:1}]);
  const ok=res(); await consulting.setConsultantAvailability({body:{consultant_id:uid,schedule:[{day_of_week:2,start_time:'09:00',end_time:'10:00'}]}},ok);
  expect(ok.json).toHaveBeenCalledWith({message:'Availability updated'});
  expect((await pg.query('SELECT day_of_week FROM consultant_availability')).rows).toEqual([{day_of_week:2}]);
 } finally {await pg.close(); }
},90000);

run('PN51/52 publication and hold expiry, NS51 durable retry on real UUID appointments',async()=>{
 const {PGlite}=require(mod), pg=new PGlite();
 const send=require('../services/notificationService').sendNotification;
 try{
  resetMocks();send.mockClear();mockQuery.mockImplementation((sql,args)=>pg.query(sql,args));
  await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,city text,state text,zip_code text,first_name text,is_active bool,deleted_at timestamptz);
   INSERT INTO users VALUES('${uid}','Dayton','OH','45402','Owner',true,NULL),('${other}',NULL,NULL,NULL,'Other',true,NULL);
   CREATE TABLE jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),client_id uuid,title text,description text,category_name text,status text,budget_min numeric,budget_max numeric,location_city text,location_state text,location_zip text,scheduled_date date,expires_at timestamptz,planned_need_id integer,held_for_helper_id uuid,held_at timestamptz,hold_expires_at timestamptz,metadata jsonb,updated_at timestamptz DEFAULT now());
   CREATE TABLE planned_needs(id integer PRIMARY KEY,user_id uuid,title text,description text,category text,estimated_cost numeric,due_date date,lead_time_days integer,preferred_helper_id uuid,preferred_helper_status text,helper_notified_at timestamptz,published_at timestamptz,published_job_id uuid,status text,is_paused bool,updated_at timestamptz DEFAULT now());
   INSERT INTO planned_needs(id,user_id,title,category,due_date,lead_time_days,status,is_paused)
     VALUES(1,'${uid}','Due','other',CURRENT_DATE,7,'planned',false),(2,'${other}','No address','other',CURRENT_DATE,7,'planned',false),(3,'${uid}','Paused','other',CURRENT_DATE,7,'planned',true),(4,'${uid}','Direct','other',CURRENT_DATE,7,'planned',false);
   CREATE TABLE businesses(id integer PRIMARY KEY,user_id uuid);
   INSERT INTO businesses VALUES(7,'${uid}');
   CREATE TABLE business_booking_rules(business_id int,auto_cancel_no_show_hours int);
   CREATE TABLE business_appointments(id uuid PRIMARY KEY,business_id int,customer_id uuid,status text,end_time timestamptz,no_show_marked_at timestamptz,updated_at timestamptz,payment_status text,cancelled_by text,cancelled_at timestamptz,cancellation_reason text,cancellation_fee_cents int);
   INSERT INTO business_appointments VALUES('${uid}',7,'${other}','confirmed',now()-interval '4 hours',NULL,now(),'unpaid',NULL,NULL,NULL,0),('${other}',7,'${uid}','confirmed',now()-interval '4 hours',NULL,now(),'unpaid',NULL,NULL,NULL,0);`);
  const scheduler=require('../jobs/plannedNeedsScheduler');
  expect(await scheduler.tryPublishPlannedNeed({id:4})).toMatchObject({published:true});
  expect(await scheduler.tryPublishPlannedNeed({id:2})).toMatchObject({published:false,reason:'missing customer location'});
  expect(await scheduler.tryPublishPlannedNeed({id:3})).toMatchObject({published:false,reason:'not eligible under lock'});
  expect(await scheduler.runPlannedNeedsScheduler()).toMatchObject({published:1,publicationFailures:0});
  expect((await pg.query('SELECT planned_need_id,location_city FROM jobs ORDER BY planned_need_id')).rows).toEqual([{planned_need_id:1,location_city:'Dayton'},{planned_need_id:4,location_city:'Dayton'}]);
  await pg.exec(`UPDATE jobs SET held_for_helper_id='${other}',hold_expires_at=now()-interval '1 hour' WHERE planned_need_id=1; UPDATE jobs SET held_for_helper_id='${other}',hold_expires_at=now()+interval '1 hour' WHERE planned_need_id=4;`);
  const discoveryFailure={query:async(sql,args)=>{if(sql.includes('ph.is_active  AS helper_is_active'))throw Error('failed candidate discovery');return pg.query(sql,args);}};
  expect(await scheduler.runPlannedNeedsScheduler(discoveryFailure)).toMatchObject({publicationFailures:1,holdExpiryFailures:0});
  expect((await pg.query('SELECT planned_need_id,held_for_helper_id FROM jobs ORDER BY planned_need_id')).rows).toEqual([{planned_need_id:1,held_for_helper_id:null},{planned_need_id:4,held_for_helper_id:other}]);
  await pg.exec(file('20261231055900_business_no_show_notice_retry.sql'));
  const worker=require('../jobs/businessAppointmentNoShowSweeper');
  let failLookup=true;
  mockQuery.mockImplementation((sql,args)=>{if(failLookup&&sql.includes('WHERE ba.no_show_notice_pending')){failLookup=false;throw Error('synthetic lookup outage');}return pg.query(sql,args);});
  expect(await worker.sweepNoShows()).toMatchObject({marked:2});
  expect(send).not.toHaveBeenCalled();
  expect((await pg.query('SELECT count(*)::int AS n FROM business_appointments WHERE no_show_notice_pending')).rows[0].n).toBe(2);
  // PostgreSQL preserves microseconds that node-pg Date objects truncate.
  await pg.exec("UPDATE business_appointments SET no_show_marked_at='2030-01-01 00:00:00.123456+00' WHERE no_show_notice_pending");
  expect(await worker.sweepNoShows()).toMatchObject({marked:0});
  expect(send).toHaveBeenCalledTimes(3);
  expect((await pg.query('SELECT count(*)::int AS n FROM business_appointments WHERE no_show_notice_pending')).rows[0].n).toBe(0);
  await worker.sweepNoShows();expect(send).toHaveBeenCalledTimes(3);
 }finally{await pg.close();}
},90000);

run('WH1 overview stays bounded with exact scoped totals at 12,001 inventory lines',async()=>{
 const {PGlite}=require(mod),pg=new PGlite();
 try{
  resetMocks();
  const queries=[];mockQuery.mockImplementation((sql,args)=>{queries.push(sql);if(sql.includes('FROM wms_assignments a'))return {rows:[{id:uid,user_id:other,business_id:null}]};return pg.query(sql,args);});
  await pg.exec(`CREATE TABLE wms_custody_items(custody_id uuid,item_id int);
    CREATE TABLE wms_line_balances(custody_id uuid,lpn_id int,line_id int);
    CREATE TABLE wms_bins(custody_id uuid); CREATE TABLE wms_zones(custody_id uuid);
    INSERT INTO wms_custody_items VALUES('${uid}',1),('${other}',1);
    INSERT INTO wms_line_balances VALUES('${uid}',1,1),('${other}',1,1);`);
  const service=require('../services/warehouseCustodyService');
  const actor={userId:other,country:'US'};
  const before=await service.snapshot(require('../db'),actor,uid);
  expect(before.totals).toMatchObject({items:'1',lines:'1',containers:'1'});
  await pg.exec(`INSERT INTO wms_custody_items SELECT '${uid}',i FROM generate_series(2,12001)i;
    INSERT INTO wms_line_balances SELECT '${uid}',i,i FROM generate_series(2,12001)i;`);
  const after=await service.snapshot(require('../db'),actor,uid);
  expect(after.totals).toMatchObject({items:'12001',lines:'12001',containers:'12001'});
  expect(JSON.stringify(after).length-JSON.stringify(before).length).toBeLessThan(20);
  expect(queries.filter(q=>q.includes('wms_line_balances')).every(q=>q.includes('count(*)'))).toBe(true);
 }finally{await pg.close();}
},90000);
