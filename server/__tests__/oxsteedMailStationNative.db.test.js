'use strict';
jest.unmock('pg');jest.unmock('../utils/transaction');
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
const crypto=require('crypto');
const {Pool}=require('pg');
const db=require('../db');
const station=require('../services/oxsteedMailStationService');
const url=process.env.MAIL_STATION_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(!['127.0.0.1','localhost','[::1]'].includes(u.hostname)||u.pathname!=='/mail_station_test')throw new Error('Disposable mail_station_test required');}
(url?describe:describe.skip)('Mail station native physical capacity and reconciliation',()=>{
 let pool,owner,other,admin,sid,otherSid,box,parcel,second,slot1,slot2,placement;
 const uuid=()=>crypto.randomUUID();
 const query=(sql,args)=>pool.query(sql,args);
 const req=(extra={})=>({stationId:sid,userId:owner,...extra});
 async function createParcel(status='dropped_off'){
   const id=uuid();
   await query(`INSERT INTO logistics_shipments(id,tracking_code,sender_user_id,recipient_user_id,recipient_name,origin_station_id,dest_station_id,contents_category,weight_grams,total_minor,payment_mode,pickup_code_hash,idempotency_key,status,mail_box_id)
    VALUES($1,$2,$3,$4,'Synthetic recipient',$5,$6,'general',100,0,'credit_escrow',$7,$8,$9,$10)`,[id,'T-'+id.slice(0,20),owner,other,sid,otherSid,'0'.repeat(64),id,status,box]);
   if(status==='dropped_off')await query("INSERT INTO logistics_custody_events(shipment_id,event_type,actor_user_id,actor_role,station_id) VALUES($1,'intake',$2,'origin_station',$3)",[id,owner,sid]);
   return id;
 }
 beforeAll(async()=>{
   pool=new Pool({connectionString:url,max:8});
   db.query.mockImplementation((...args)=>pool.query(...args));db.connect.mockImplementation(()=>pool.connect());
   owner=uuid();other=uuid();admin=uuid();sid=uuid();otherSid=uuid();box=uuid();
   for(const [id,role] of [[owner,'customer'],[other,'customer'],[admin,'super_admin']])await query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active) VALUES($1,$2,'synthetic-hash','Synthetic','Mail',$3,TRUE)",[id,id+'@example.test',role]);
   for(const [id,user] of [[sid,owner],[otherSid,other]])await query("INSERT INTO credit_stations(id,owner_user_id,name,country_code,tier,status,latitude,longitude,training_completed_at,identity_verified_at) VALUES($1,$2,'Synthetic station','HT','station','active',18.5,-72.3,NOW(),NOW())",[id,user]);
   await query('INSERT INTO oxsteed_mail_boxes(id,user_id,station_id) VALUES($1,$2,$3)',[box,other,otherSid]);
   await query("UPDATE logistics_parcel_config SET value='true'::jsonb WHERE key IN ('enabled','station_parcels_enabled','mail_boxes_enabled')");
   await query("UPDATE logistics_parcel_config SET value='7'::jsonb WHERE key='storage_free_days'");
   await query("UPDATE logistics_parcel_config SET value='30'::jsonb WHERE key='storage_hold_days'");
   await query("UPDATE oxsteed_mail_capabilities SET enabled=TRUE,approved_at=NOW(),approved_by=$1,readiness_ref='SYNTHETIC-STATION' WHERE capability_key='stationOps'",[admin]);
 },30000);
 afterAll(async()=>{if(pool)await pool.end();});
 test('only operator can propose, only independently authorized admin approves actual slots',async()=>{
   expect((await station.listStations(owner)).stations.map(s=>s.id)).toContain(sid);
   await expect(station.desk(req({userId:other}))).rejects.toMatchObject({status:404});
   const p=await station.propose(req({revision:0,slotCodes:['R1/S1/01','R1/S1/02'],readinessAttested:true}));
   expect((await station.desk(req())).capacity).toBe(0);
   expect(await station.propose(req({revision:0,slotCodes:['R1/S1/02','R1/S1/01'],readinessAttested:true}))).toMatchObject({replayed:true,proposalId:p.proposalId});
   await expect(station.decide(req({proposalId:p.proposalId,approve:true,readinessVerified:true}))).rejects.toMatchObject({status:403});
   expect((await station.listProposals({userId:admin})).proposals.some(x=>x.id===p.proposalId)).toBe(true);
   await station.decide(req({userId:admin,proposalId:p.proposalId,approve:true,readinessVerified:true}));
   const desk=await station.desk(req());expect(desk.capacity).toBe(2);expect(desk.occupied).toBe(0);
   [slot1,slot2]=desk.slots.map(s=>s.id);
 });
 test('canonical custody required; competing placements serialize and same retry replays',async()=>{
   parcel=await createParcel();second=await createParcel();const expected=await createParcel('created');
   await expect(station.place(req({shipmentId:expected,slotId:slot1}))).rejects.toMatchObject({code:'mail_station_not_in_custody'});
   await expect(station.place(req({stationId:otherSid,userId:other,shipmentId:parcel,slotId:slot1}))).rejects.toMatchObject({code:'mail_station_not_in_custody'});
   const outcomes=await Promise.allSettled([station.place(req({shipmentId:parcel,slotId:slot1})),station.place(req({shipmentId:second,slotId:slot1}))]);
   expect(outcomes.filter(x=>x.status==='fulfilled')).toHaveLength(1);expect(outcomes.filter(x=>x.status==='rejected')[0].reason.code).toBe('mail_station_occupied_slot');
   if(outcomes[1].status==='fulfilled')[parcel,second]=[second,parcel];
   placement=outcomes.find(x=>x.status==='fulfilled').value.placementId;
   expect(await station.place(req({shipmentId:parcel,slotId:slot1}))).toMatchObject({placementId:placement,replayed:true});
   const desk=await station.desk(req());expect(desk.occupied).toBe(1);expect(desk.queue.find(x=>x.id===expected).queue).toBe('intake');
 });
 test('physical missing observation does not change custody; occupied slot cannot be removed',async()=>{
   await station.observe(req({placementId:placement,state:'missing'}));
   expect((await station.desk(req())).slots.find(s=>s.id===slot1).observed_state).toBe('missing');
   expect((await query('SELECT status FROM logistics_shipments WHERE id=$1',[parcel])).rows[0].status).toBe('dropped_off');
   await expect(station.release(req({placementId:placement,physicalRemovalConfirmed:true}))).rejects.toMatchObject({code:'mail_station_still_in_custody'});
   const p=await station.propose(req({revision:1,slotCodes:['R1/S1/02'],readinessAttested:true}));
   await expect(station.decide(req({userId:admin,proposalId:p.proposalId,approve:true,readinessVerified:true}))).rejects.toMatchObject({code:'mail_station_occupied_slot'});
   await station.decide(req({userId:admin,proposalId:p.proposalId,approve:false}));
 });
 test('existing custody operations continue while new activation paused; relocation requires current placement',async()=>{
   await query("UPDATE oxsteed_mail_capabilities SET enabled=FALSE WHERE capability_key='stationOps'");
   await expect(station.propose(req({revision:2,slotCodes:['R1/S1/01'],readinessAttested:true}))).rejects.toMatchObject({code:'mail_capability_unavailable'});
   await expect(station.place(req({shipmentId:parcel,slotId:slot2}))).rejects.toMatchObject({code:'mail_station_revision_conflict'});
   const moved=await station.place(req({shipmentId:parcel,slotId:slot2,currentPlacementId:placement}));
   expect((await station.desk(req())).releases[0].release_reason).toBe('relocated');
   placement=moved.placementId;
 });
 test('release refuses unknown custody exit, confirms actual event and never updates canonical shipment',async()=>{
   await query("UPDATE logistics_shipments SET status='in_transit' WHERE id=$1",[parcel]);
   await expect(station.release(req({placementId:placement,physicalRemovalConfirmed:true}))).rejects.toMatchObject({code:'mail_station_custody_evidence_missing'});
   await query("INSERT INTO logistics_custody_events(shipment_id,event_type,actor_user_id,actor_role,station_id) VALUES($1,'dispatched',$2,'origin_station',$3)",[parcel,owner,sid]);
   await expect(station.release(req({placementId:placement,physicalRemovalConfirmed:false}))).rejects.toMatchObject({status:400});
   const before=(await query('SELECT status,escrow_state,total_minor FROM logistics_shipments WHERE id=$1',[parcel])).rows[0];
   expect(await station.release(req({placementId:placement,physicalRemovalConfirmed:true}))).toEqual({released:true});
   expect(await station.release(req({placementId:placement,physicalRemovalConfirmed:true}))).toEqual({released:true,replayed:true});
   expect((await query('SELECT status,escrow_state,total_minor FROM logistics_shipments WHERE id=$1',[parcel])).rows[0]).toEqual(before);
   const desk=await station.desk(req());expect(desk.occupied).toBe(0);expect(desk.releases[0].exit_event).toBe('dispatched');
 });
});
