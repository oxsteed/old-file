'use strict';
// Actual migrated parcel SQL and canonical service entrypoints in disposable PGlite.
// Only synthetic fixture identities and destination; encryption/wallet side effects
// are isolated stubs. The migrated native DB test covers real Credit balances.
const assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),{createRequire}=require('module'),crypto=require('crypto');
const test=require('node:test');
const modulePath=process.env.MAIL_RECOVERY_PGLITE_MODULE;
assert(modulePath&&path.isAbsolute(modulePath),'isolated PostgreSQL-compatible runtime required');
const {PGlite}=require(modulePath);
const root=path.resolve(__dirname,'..'),mig=name=>fs.readFileSync(path.join(root,'migrations',name),'utf8');
const ddl=(file,name)=>{const m=mig(file).match(new RegExp('CREATE TABLE IF NOT EXISTS '+name+' \\([\\s\\S]+?\\n\\);'));assert(m,name);return m[0]};
const load=(name,stubs={})=>{const f=path.join(root,name),local=createRequire(f),mod={exports:{}};new Function('require','module','exports',fs.readFileSync(f,'utf8'))(name=>Object.hasOwn(stubs,name)?stubs[name]:local(name),mod,mod.exports);return mod.exports};
const id=()=>crypto.randomUUID();
test('Mail recovery uses actual isolated schema, canonical custody and exact escrow legs',async()=>{
 const p=new PGlite();await p.waitReady;await p.exec("SET TIME ZONE 'UTC'");
 const db={query:async(s,a=[])=>{let r=await p.query(s,a);return {...r,rowCount:r.affectedRows??r.rows.length}}};
 const tx=async(pool,fn)=>{await p.exec('BEGIN');try{const r=await fn(db);await p.exec('COMMIT');return r}catch(e){await p.exec('ROLLBACK');throw e}};
 class AppError extends Error{constructor(message,status,code){super(message);this.status=status;this.code=code}}
 const stub={'../db':db,'../utils/transaction':{withTransaction:tx},'../middleware/errorHandler':{AppError},'./stationParcelReleaseFence':{wrap:(_,fn)=>fn}};
 const moves=[];
 try{
 await p.exec("CREATE TABLE users(id uuid PRIMARY KEY,is_active boolean DEFAULT TRUE,is_banned boolean DEFAULT FALSE,deleted_at timestamptz,role text DEFAULT 'customer')");
 await p.exec("CREATE TABLE admin_permission_grants(grantee_id uuid,permissions jsonb,region_id uuid,revoked_at timestamptz,expires_at timestamptz)");
 await p.exec(ddl('20261215230000_credit_cashback_stations.sql','credit_stations'));
 for(const name of ['20261217110000_oxsteed_logistics_parcels.sql','20261217120000_oxsteed_logistics_hardening.sql','20261217130000_oxsteed_logistics_escrow_exit.sql','20261217150100_logistics_bond_forfeiture.sql','20261231171400_oxsteed_mail_boxes.sql','20261231171500_oxsteed_mail_capabilities.sql','20261231171510_mail_physical_delivery_routes.sql','20270101113040_mail_delivery_recovery.sql'])await p.exec(mig(name));
 await p.exec("ALTER TABLE logistics_shipments ADD hub_marketplace_order_id uuid,ADD hub_marketplace_return_order_id uuid");
 const [sender,recipient,oldDriver,newDriver,originOwner,destOwner,admin,origin,dest,box,shipment,hub]=Array.from({length:12},()=>id());
 await db.query('INSERT INTO users(id) SELECT unnest($1::uuid[])',[[sender,recipient,oldDriver,newDriver,originOwner,destOwner,admin]]);
 await db.query("UPDATE users SET role='super_admin' WHERE id=$1",[admin]);
 await db.query("INSERT INTO credit_stations(id,owner_user_id,name,country_code,status,training_completed_at,identity_verified_at,latitude,longitude) VALUES($1,$2,'Synthetic origin','HT','active',NOW(),NOW(),18,-72),($3,$4,'Synthetic dest','HT','active',NOW(),NOW(),18,-72)",[origin,originOwner,dest,destOwner]);
 await db.query("INSERT INTO oxsteed_mail_boxes(id,user_id,station_id) VALUES($1,$2,$3)",[box,recipient,dest]);
 await db.query("UPDATE oxsteed_mail_capabilities SET enabled=true,approved_by=$1,approved_at=NOW(),readiness_ref='SYN-FIXTURE' WHERE capability_key='home'",[admin]);
 await db.query("INSERT INTO logistics_driver_profiles(user_id,bond_minor,bond_currency) VALUES($1,100000,'USD'),($2,100000,'USD')",[oldDriver,newDriver]);
 const cap=load('services/oxsteedMailCapabilities.js',stub);
 const mail=load('services/oxsteedMailService.js',{...stub,'./oxsteedMailCapabilities':cap});
 const enc={encrypt:v=>'synthetic:'+v,decrypt:v=>v.slice('synthetic:'.length)};
 const delivery=load('services/oxsteedMailDeliveryService.js',{...stub,'./oxsteedMailService':mail,'./oxsteedMailCapabilities':cap,'../utils/encryption':enc});
 const svc=load('services/oxsteedLogisticsService.js',{...stub,'./oxsteedMailService':mail,'./oxsteedMailDeliveryService':delivery,'./creditCashbackService':{walletMove:async(_,m)=>{moves.push(m);return {}},assertJournalPosted:()=>{}},'../utils/currencyPrecision':{minorUnitDecimals:()=>2}});
 const at=Date.now();
 const old=(await db.query("INSERT INTO oxsteed_mail_delivery_routes(station_id,mode,starts_at,booking_closes_at,ends_at,fee_usd_minor,max_weight_grams,capacity,radius_meters,approved_by) VALUES($1,'home',NOW()-INTERVAL '2 hours',NOW()-INTERVAL '3 hours',NOW()-INTERVAL '1 hour',100,1000,3,10000,$2) RETURNING *",[dest,admin])).rows[0];
 const next=(await delivery.adminCreateRoute(admin,{stationId:dest,mode:'home',startsAt:new Date(at+60000).toISOString(),bookingClosesAt:new Date(at+30000).toISOString(),endsAt:new Date(at+300000).toISOString(),feeUsdMinor:100,maxWeightGrams:1000,capacity:3,radiusMeters:10000})).route;
 const q={baseMinor:300,distanceMinor:120,weightMinor:150,urgencyMinor:0,mailDeliveryMinor:100,mailDriverShareBps:7000,handlingOriginMinor:75,handlingDestMinor:75,totalMinor:820,fxRateMicros:1000000,
  mailDelivery:{mode:'home',routeId:old.id,startsAt:old.starts_at,endsAt:old.ends_at,feeUsdMinor:100}};
 const insert=async(i,code,mailBox,route,driver,st,hubId)=>db.query("INSERT INTO logistics_shipments(id,tracking_code,sender_user_id,recipient_user_id,recipient_name,origin_station_id,dest_station_id,contents_category,weight_grams,currency,total_minor,sender_paid_minor,payment_mode,escrow_state,status,pickup_code_hash,idempotency_key,mail_box_id,mail_delivery_route_id,mail_destination_ciphertext,price_breakdown,driver_user_id,hub_marketplace_order_id,arrived_dest_at) VALUES($1,$2,$3,$4,'Synthetic',$5,$6,'general',100,'USD',820,820,'credit_escrow','held',$7,$8,$2,$9,$10,$11,$12,$13,$14,NOW())",[i,code,sender,recipient,origin,dest,st,'0'.repeat(64),mailBox,route,mailBox?enc.encrypt(JSON.stringify({latitude:18,longitude:-72,landmark:'Synthetic'})):null,JSON.stringify(q),driver,hubId]);
 await insert(shipment,'OXL-TEST',box,old.id,oldDriver,'at_dest_station',null);
 await insert(hub,'OXL-HUB',null,null,newDriver,'at_dest_station',id());
 await db.query("INSERT INTO logistics_custody_events(shipment_id,event_type,actor_user_id,actor_role,station_id) VALUES($1,'arrived_dest',$2,'dest_station',$3)",[shipment,destOwner,dest]);
 await assert.rejects(svc.outForDelivery({shipmentId:hub,userId:destOwner}),{code:'hub_station_pickup_required'});
 await svc.markException({shipmentId:shipment,userId:destOwner,note:'synthetic missed'});
 await assert.rejects(svc.resumeException({shipmentId:shipment,userId:destOwner}),{code:'mail_route_not_active'});
 assert((await delivery.recoveryOptions(recipient,shipment)).routes.some(r=>r.id===next.id));
 await svc.rebookMailShipment({shipmentId:shipment,userId:recipient,expectedRouteId:old.id,routeId:next.id,consent:true});
 assert((await svc.rebookMailShipment({shipmentId:shipment,userId:recipient,expectedRouteId:old.id,routeId:next.id,consent:true})).replayed);
 await svc.resumeException({shipmentId:shipment,userId:destOwner});
 const v=(await svc.getShipment({shipmentId:shipment,userId:oldDriver})).shipment;assert.deepEqual(v.mail_driver_split_preview,{linehaulPayMinor:399,lastMilePayMinor:70});
 await assert.rejects(svc.releaseMailDriver({shipmentId:shipment,userId:oldDriver,expectedAssignment:v.mail_driver_release_token,confirmSplit:false,expectedLinehaulMinor:399,expectedLastMileMinor:70}),{code:'mail_driver_split_consent_required'});
 await svc.releaseMailDriver({shipmentId:shipment,userId:oldDriver,expectedAssignment:v.mail_driver_release_token,confirmSplit:true,expectedLinehaulMinor:399,expectedLastMileMinor:70});
 const split=(await db.query('SELECT * FROM logistics_mail_driver_splits WHERE shipment_id=$1',[shipment])).rows[0];assert.equal(split.linehaul_driver_user_id,oldDriver);
 await assert.rejects(db.query('UPDATE logistics_mail_driver_splits SET last_mile_pay_minor=1 WHERE shipment_id=$1',[shipment]),/immutable/);
 await assert.rejects(svc.getShipment({shipmentId:shipment,userId:oldDriver}),{code:'parcel_not_found'});
 await assert.rejects(svc.resolveEscrow({shipmentId:shipment,adminUserId:oldDriver}),{code:'parcel_self_approve_forbidden'});
 assert((await svc.driverOffers({userId:newDriver})).offers.some(x=>x.id===shipment&&x.driver_pay_minor===70));
 await svc.driverAccept({shipmentId:shipment,userId:newDriver});
 await assert.rejects(svc.confirmHandoff({shipmentId:shipment,userId:destOwner}),{code:'mail_route_not_active'});
 const clock=Date.now;Date.now=()=>at+70000;try{await svc.confirmHandoff({shipmentId:shipment,userId:destOwner});}finally{Date.now=clock;}
 const code=await svc.issuePickupCode({shipmentId:shipment,userId:recipient});
 await svc.deliver({shipmentId:shipment,userId:newDriver,pickupCode:code.pickupCode});
 await svc.deliver({shipmentId:shipment,userId:newDriver,pickupCode:code.pickupCode});
 assert.equal(moves.filter(m=>m.toUserId===oldDriver).reduce((n,m)=>n+m.amountMinor,0),399);
 assert.equal(moves.filter(m=>m.toUserId===newDriver).reduce((n,m)=>n+m.amountMinor,0),70);
 const stored=(await db.query('SELECT status,price_breakdown,mail_delivery_route_id FROM logistics_shipments WHERE id=$1',[shipment])).rows[0];
 assert.equal(stored.status,'delivered');assert.equal(stored.price_breakdown.mailDelivery.routeId,old.id);assert.equal(stored.mail_delivery_route_id,next.id);
 // If a driver had already left before the missed-window exception,
 // rebooking is not allowed until the actual destination Station confirms
 // physical return. No synthetic delivery or reallocated custody.
 const missedInDriverCustody=id();
 await insert(missedInDriverCustody,'OXL-RETURN',box,old.id,oldDriver,'out_for_delivery',null);
 await svc.markException({shipmentId:missedInDriverCustody,userId:oldDriver,note:'synthetic route missed while outside'});
 await assert.rejects(svc.rebookMailShipment({shipmentId:missedInDriverCustody,userId:recipient,expectedRouteId:old.id,routeId:next.id,consent:true}),{code:'mail_rebook_unavailable'});
 await svc.arriveDest({shipmentId:missedInDriverCustody,userId:oldDriver});
 await assert.rejects(svc.confirmHandoff({shipmentId:missedInDriverCustody,userId:oldDriver}),{code:'parcel_handoff_self_confirm'});
 await svc.confirmHandoff({shipmentId:missedInDriverCustody,userId:destOwner});
 assert.equal((await db.query('SELECT status FROM logistics_shipments WHERE id=$1',[missedInDriverCustody])).rows[0].status,'at_dest_station');
 assert((await delivery.recoveryOptions(recipient,missedInDriverCustody)).routes.some(r=>r.id===next.id));

 console.log('PASS actual PGlite SQL/service path: Hub blocked, missed route recipient rebook, immutable split and replacement acceptance, actual handoffs/PIN, conserved recorded payment legs (wallet provider stub)');
 }finally{await p.close()}
});
