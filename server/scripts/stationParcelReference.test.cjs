'use strict';
const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Pool}=require('pg');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const socket=process.env.STATION_PARCEL_TEST_SOCKET;
assert.equal(process.env.NODE_ENV,'test');
assert.match(socket||'',/^\/tmp\/oxsteed-parcel-ref\.[a-zA-Z0-9]+$/);
const pool=new Pool({host:socket,port:5432,user:'synthetic',database:'postgres',max:3});
const db=require.resolve('../db');require.cache[db]={id:db,filename:db,loaded:true,exports:pool};
const svc=require('../services/oxsteedLogisticsService');
const desk=randomUUID(),sender=randomUUID(),recipient=randomUUID(),other=randomUUID(),stranger=randomUUID(),origin=randomUUID(),dest=randomUUID(),
 inactive=randomUUID(),outsideDirectory=randomUUID(),foreignStation=randomUUID();
const code=i=>'OXL-'+i.toString(16).toUpperCase().padStart(10,'0');
const ids={};
const now=Date.now();
const query=(text,args)=>pool.query(text,args);
let reference;
before(async()=>{
 // Narrow projection of real tables used by the existing service's SELECTs.
 // No wallet, funding, payment or stock tables exist in this fixture.
 await query(`
  CREATE TABLE credit_stations(id uuid PRIMARY KEY,owner_user_id uuid,name text,country_code text,territory text,
    latitude numeric,longitude numeric,status text);
  CREATE TABLE logistics_parcel_config(key text PRIMARY KEY,value jsonb);
  INSERT INTO logistics_parcel_config VALUES('enabled','true'),('station_parcels_enabled','true');
  CREATE TABLE logistics_shipments(id uuid PRIMARY KEY,tracking_code text UNIQUE,sender_user_id uuid,recipient_user_id uuid,
   driver_user_id uuid,origin_station_id uuid,dest_station_id uuid,status text,service_type text,currency text,created_at timestamptz,
   delivered_at timestamptz,updated_at timestamptz,arrived_dest_at timestamptz,pending_handoff text,pending_handoff_by uuid,
   total_minor bigint,declared_value_minor bigint,insurance_minor bigint,recipient_fee_minor bigint,sender_paid_minor bigint,
   payment_mode text,recipient_name text,recipient_phone text,landmark_note text,price_breakdown jsonb,storage_fee_paid_minor bigint,
   pickup_code_hash text,idempotency_key text,idempotency_fingerprint text,escrow_state text);
  CREATE TABLE logistics_custody_events(shipment_id uuid,event_type text,actor_role text,station_id uuid,note text,created_at timestamptz);
  CREATE TABLE logistics_mail_driver_splits(shipment_id uuid PRIMARY KEY,linehaul_driver_user_id uuid,linehaul_pay_minor bigint,last_mile_pay_minor bigint,consented_at timestamptz);
  CREATE TABLE logistics_escrow_entries(shipment_id uuid,kind text,amount_minor bigint,currency text,payee_user_id uuid,created_at timestamptz);
 `);
 async function station(id,owner,name,status='active'){
   await query("INSERT INTO credit_stations(id,owner_user_id,name,country_code,territory,status) VALUES($1,$2,$3,'HT','Ouest',$4)",[id,owner,name,status]);
 }
 await station(dest,desk,'A000 Central Station');
 await station(origin,other,'A001 Origin Station');
 await station(foreignStation,other,'A002 Foreign Station');
 await station(inactive,desk,'A003 Inactive Station','inactive');
 for(let i=3;i<200;i++)await station(randomUUID(),other,'B'+String(i).padStart(3,'0'));
 await station(outsideDirectory,desk,'ZZZ Outside Directory');
 async function shipment(i,{site=dest,status='at_dest_station',pending=null,ownerSender=sender,ownerRecipient=recipient,days=0}={}){
   const id=randomUUID();ids[i]=id;
   await query(`INSERT INTO logistics_shipments(id,tracking_code,sender_user_id,recipient_user_id,origin_station_id,dest_station_id,status,service_type,currency,created_at,
     arrived_dest_at,pending_handoff,pending_handoff_by,total_minor,declared_value_minor,insurance_minor,recipient_fee_minor,sender_paid_minor,
     payment_mode,recipient_name,recipient_phone,landmark_note,price_breakdown,storage_fee_paid_minor,pickup_code_hash,idempotency_key,idempotency_fingerprint,escrow_state)
    VALUES($1,$2,$3,$4,$5,$6,$7,'station_station','USD',$8,$9,$10,$11,1000,5000,50,0,1000,'credit_escrow','Synthetic private name',
     'private phone','private landmark','{}',0,'private pickup hash','private idem','private fingerprint','held')`,
    [id,code(i),ownerSender,ownerRecipient,origin,site,status,new Date(now+i*2000),new Date(now-days*86400000),pending,pending?other:null]);
 }
 // 101 scoped recent items put older tracking reference outside LIMIT 100.
 for(let i=1;i<=101;i++)await shipment(i);
 await shipment(102,{site:outsideDirectory});
 await shipment(103,{site:inactive});
 await shipment(104,{pending:'last_mile_release'});
 await shipment(105,{status:'delivered'});
 await shipment(106,{site:foreignStation,ownerSender:other,ownerRecipient:other});
 await shipment(107,{days:3650});
 reference=await import(pathToFileURL(path.resolve(__dirname,'../../client/src/pages/parcelStationReference.js')).href);
});
after(()=>pool.end());

test('real authorized recent reads are bounded, destination-scoped, active-only and do not expose pickup hashes or fees to a desk',async()=>{
 const list=await svc.listMine({userId:desk});
 const directory=await svc.listStations();
 assert.equal(list.userId,desk);assert.equal(list.shipments.length,100);
 assert.equal(directory.stations.length,200);
 assert.ok(!list.shipments.some(x=>x.id===ids[1]||x.id===ids[106]));
 assert.ok(!directory.stations.some(x=>x.id===outsideDirectory||x.id===inactive));
 const authorized=reference.authorizedParcelRows(list,desk);
 const stations=reference.activeStationRows(directory);
 const arrived=authorized.find(x=>x.id===ids[101]);
 assert.deepEqual(arrived.roles,['dest_station']);
 assert.equal(arrived.pending_handoff,null);assert.equal(arrived.pending_handoff_by_me,false);
 assert.equal(arrived.storage_hold_expired,false);
 for(const privateKey of ['pickup_code_hash','recipient_phone','total_minor','idempotency_key','price_breakdown','sender_user_id'])assert.equal(Object.hasOwn(arrived,privateKey),false);
 assert.deepEqual(reference.stationReference(arrived,stations),{code:code(101),location:'A000 Central Station · Ouest · HT'});
 for(const i of [102,103,104,105,107])assert.equal(reference.stationReference(authorized.find(x=>x.id===ids[i]),stations),null);
 assert.throws(()=>reference.authorizedParcelRows(list,other),/scoped/);
 assert.throws(()=>reference.authorizedParcelRows({...list,shipments:[{...arrived,roles:'dest_station'}]},desk),/scoped/);
 assert.throws(()=>reference.activeStationRows({stations:[{...stations[0],status:'inactive'}]}),/directory/);
 assert.equal(reference.stationReference({...arrived,pending_handoff:undefined},stations),null);
 assert.equal(reference.stationReference({...arrived,pending_handoff_by_me:undefined},stations),null);
 assert.equal(reference.stationReference({...arrived,storage_hold_expired:undefined},stations),null);
});

test('public exact tracking beyond the recent list reveals no identifier or authorized role; private detail requires known UUID and actual party',async()=>{
 const publicResult=await svc.trackPublic({trackingCode:'  '+code(1).toLowerCase()+'  '});
 assert.equal(publicResult.shipment.tracking_code,code(1));
 assert.equal(publicResult.shipment.status,'at_dest_station');
 for(const k of ['id','roles','dest_station_id','recipient_name','recipient_phone','pickup_code_hash','total_minor'])assert.equal(Object.hasOwn(publicResult.shipment,k),false);
 await assert.rejects(svc.getShipment({shipmentId:code(1),userId:desk}),{code:'parcel_not_found'});
 const privateResult=await svc.getShipment({shipmentId:ids[1],userId:desk});
 assert.deepEqual(privateResult.roles,['dest_station']);
 assert.equal(privateResult.shipment.id,ids[1]);
 assert.equal(privateResult.escrow.length,0);
 await assert.rejects(svc.getShipment({shipmentId:ids[101],userId:stranger}),{code:'parcel_not_found'});
});

test('reference is not pickup authority: desk cannot issue recipient code, nonparty cannot deliver, pending custody is blocked',async()=>{
 await assert.rejects(svc.issuePickupCode({shipmentId:ids[101],userId:desk}),{code:'parcel_forbidden'});
 await assert.rejects(svc.deliver({shipmentId:ids[101],userId:stranger,pickupCode:code(101)}),{code:'parcel_not_found'});
 await assert.rejects(svc.deliver({shipmentId:ids[104],userId:desk,pickupCode:code(104)}),{code:'parcel_handoff_pending'});
 assert.equal((await query("SELECT count(*)::int n FROM logistics_shipments WHERE pickup_code_hash='private pickup hash'")).rows[0].n,107);
 assert.equal((await query('SELECT count(*)::int n FROM logistics_escrow_entries')).rows[0].n,0);
 assert.equal((await query('SELECT count(*)::int n FROM logistics_custody_events')).rows[0].n,0);
});
