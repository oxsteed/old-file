'use strict';
const crypto=require('crypto');
const pool=require('../db');
const {withTransaction}=require('../utils/transaction');
const {AppError}=require('../middleware/errorHandler');
const {encrypt,decrypt}=require('../utils/encryption');
const {requireCapability,getCapabilities}=require('./oxsteedMailCapabilities');
const fail=(message,code,status=409)=>{throw new AppError(message,status,code);};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid=v=>typeof v==='string'&&UUID.test(v);
const ctx=(table,column,rowId)=>({purpose:'identity',table,column,rowId});
const prefCtx=id=>ctx('oxsteed_mail_delivery_preferences','destination_ciphertext',id);
const routeCtx=id=>ctx('oxsteed_mail_delivery_routes','community_point_ciphertext',id);
const shipmentCtx=id=>ctx('logistics_shipments','mail_destination_ciphertext',id);
const routeView=r=>({id:r.id,stationId:r.station_id,mode:r.mode,startsAt:r.starts_at,endsAt:r.ends_at,bookingClosesAt:r.booking_closes_at,feeUsdMinor:r.fee_usd_minor,maxWeightGrams:r.max_weight_grams,capacity:r.capacity,radiusMeters:r.radius_meters,status:r.status});
const activeMode=mode=>['home','community'].includes(mode);
function coordinates(input){
 const latitude=Number(input?.latitude),longitude=Number(input?.longitude);
 if(input?.latitude===''||input?.longitude===''||input?.latitude==null||input?.longitude==null||!Number.isFinite(latitude)||Math.abs(latitude)>90||!Number.isFinite(longitude)||Math.abs(longitude)>180)fail('Provide valid destination coordinates','mail_destination_invalid',400);
 const landmark=typeof input.landmark==='string'?input.landmark.trim():'';
 if(!landmark||landmark.length>500)fail('Provide a private delivery meeting point or landmark','mail_destination_invalid',400);
 return {latitude,longitude,landmark};
}
function distanceMeters(a,b){
 const rad=Math.PI/180,dLat=(Number(b.latitude)-Number(a.latitude))*rad,dLon=(Number(b.longitude)-Number(a.longitude))*rad;
 const h=Math.sin(dLat/2)**2+Math.cos(Number(a.latitude)*rad)*Math.cos(Number(b.latitude)*rad)*Math.sin(dLon/2)**2;
 return 6371000*2*Math.asin(Math.sqrt(Math.min(1,h)));
}
function assertCoverage(route,station,point){
 const distance=distanceMeters(station,point);
 if(!Number.isFinite(distance)||distance>route.radius_meters)fail('Destination is outside the approved route coverage','mail_route_coverage',409);
}
async function lastMileEnabled(client){
 const {rows}=await client.query("SELECT value FROM logistics_parcel_config WHERE key='last_mile_enabled'");
 return rows[0]?.value===true;
}
async function ownBox(client,userId,lock=false){
 const {rows}=await client.query(`SELECT b.* FROM oxsteed_mail_boxes b JOIN users u ON u.id=b.user_id AND u.deleted_at IS NULL AND u.is_active IS TRUE AND COALESCE(u.is_banned,FALSE) IS FALSE WHERE b.user_id=$1 ${lock?'FOR UPDATE OF b':''}`,[userId]);
 if(!rows[0])fail('Create an OxSteed Box first','mail_box_unavailable',404);return rows[0];
}
async function getRoute(client,id,lock=false){
 if(!uuid(id))fail('Choose a delivery window','mail_route_invalid',400);
 const {rows}=await client.query(`SELECT * FROM oxsteed_mail_delivery_routes WHERE id=$1 ${lock?'FOR UPDATE':''}`,[id]);
 if(!rows[0])fail('Delivery window is unavailable','mail_route_unavailable',404);return rows[0];
}
async function availableRoutes(client,stationId){
 const {rows}=await client.query(`SELECT r.*,(SELECT COUNT(*)::int FROM logistics_shipments s WHERE s.mail_delivery_route_id=r.id AND s.status NOT IN ('cancelled','returned','lost')) AS reserved FROM oxsteed_mail_delivery_routes r WHERE station_id=$1 AND status='open' AND booking_closes_at>NOW() ORDER BY starts_at,id LIMIT 200`,[stationId]);
 return rows.filter(r=>r.reserved<r.capacity);
}
async function getPreference(userId){
 const box=await ownBox(pool,userId);
 const {rows}=await pool.query('SELECT p.*,r.mode FROM oxsteed_mail_delivery_preferences p LEFT JOIN oxsteed_mail_delivery_routes r ON r.id=p.route_id WHERE p.box_id=$1',[box.id]);
 const p=rows[0];
 const caps=await getCapabilities(pool);
 return {revision:p?.revision||0,preference:p?.route_id?{routeId:p.route_id,revision:p.revision,boxRevision:p.box_revision,mode:p.mode,destination:p.destination_ciphertext?JSON.parse(decrypt(p.destination_ciphertext,prefCtx(box.id))):null}:null,boxRevision:box.revision,capabilities:caps};
}
async function listRoutes(userId){
 const box=await ownBox(pool,userId);
 if(!await lastMileEnabled(pool))return {routes:[]};
 const rows=await availableRoutes(pool,box.station_id);
 const {capabilities}=await getCapabilities(pool);const active=new Set(capabilities.filter(c=>c.enabled).map(c=>c.key));
 const out=[];
 for(const r of rows){
  if(!active.has(r.mode))continue;
  out.push({...routeView(r),remaining:r.capacity-r.reserved,communityPoint:r.community_point_ciphertext?JSON.parse(decrypt(r.community_point_ciphertext,routeCtx(r.id))):null});
 }
 return {routes:out};
}
async function savePreference(userId,input){
 if(!Number.isInteger(input.revision)||input.revision<0)fail('Reload delivery preference','mail_preference_changed');
 return withTransaction(pool,async client=>{
  const box=await ownBox(client,userId,true);
  const {rows}=await client.query('SELECT * FROM oxsteed_mail_delivery_preferences WHERE box_id=$1 FOR UPDATE',[box.id]);
  const old=rows[0];if((old?.revision||0)!==input.revision)fail('Delivery preference changed','mail_preference_changed');
  if(input.routeId==null){if(old)await client.query('UPDATE oxsteed_mail_delivery_preferences SET route_id=NULL,destination_ciphertext=NULL,box_revision=$2,revision=revision+1,updated_at=NOW() WHERE box_id=$1',[box.id,box.revision]);return {preference:null,revision:old?old.revision+1:0};}
  if(input.consent!==true)fail('Consent to this delivery window and posted fee is required','mail_delivery_consent',400);
  const route=await getRoute(client,input.routeId,true);
  await requireCapability(client,route.mode);
  if(!await lastMileEnabled(client))fail('Last-mile delivery is paused','mail_capability_unavailable');
  if(route.station_id!==box.station_id||route.status!=='open'||new Date(route.booking_closes_at)<=new Date()||input.feeUsdMinor!==route.fee_usd_minor)fail('Delivery window or price changed','mail_route_unavailable');
  const station=await require('./oxsteedMailService').getStation(client,box.station_id,{lock:true});
  let cipher=null;
  if(route.mode==='home'){
   const point=coordinates(input.destination);assertCoverage(route,station,point);
   cipher=encrypt(JSON.stringify(point),prefCtx(box.id));
  }
  const {rows:[saved]}=await client.query(`INSERT INTO oxsteed_mail_delivery_preferences(box_id,route_id,box_revision,destination_ciphertext) VALUES($1,$2,$3,$4)
  ON CONFLICT(box_id) DO UPDATE SET route_id=EXCLUDED.route_id,box_revision=EXCLUDED.box_revision,destination_ciphertext=EXCLUDED.destination_ciphertext,revision=oxsteed_mail_delivery_preferences.revision+1,updated_at=NOW() RETURNING revision`,[box.id,route.id,box.revision,cipher]);
  return {preference:{routeId:route.id,revision:saved.revision,boxRevision:box.revision,mode:route.mode}};
 },'mail_delivery_preference');
}
async function resolveBooking(client,box,input,{lock=false}={}){
 const mode=input.mailDeliveryMode||'station';
 if(mode==='station')return null;
 if(!activeMode(mode))fail('Delivery mode is invalid','mail_delivery_invalid',400);
 const capability=await requireCapability(client,mode);
 const {rows}=await client.query('SELECT * FROM oxsteed_mail_delivery_preferences WHERE box_id=$1'+(lock?' FOR SHARE':''),[box.id]);
 const pref=rows[0];if(!pref?.route_id||pref.box_revision!==box.revision)fail('Recipient has not chosen an available delivery window','mail_route_unavailable');
 const route=await getRoute(client,pref.route_id,lock);
 if(route.mode!==mode||route.station_id!==box.station_id||route.status!=='open'||new Date(route.booking_closes_at)<=new Date()||input.weightGrams>route.max_weight_grams)fail('Recipient delivery window is unavailable for this parcel','mail_route_unavailable');
 const reserved=await client.query("SELECT COUNT(*)::int AS n FROM logistics_shipments WHERE mail_delivery_route_id=$1 AND status NOT IN ('cancelled','returned','lost')",[route.id]);
 if(reserved.rows[0].n>=route.capacity)fail('Delivery window is full','mail_route_full');
 const point=route.mode==='home'?JSON.parse(decrypt(pref.destination_ciphertext,prefCtx(box.id))):JSON.parse(decrypt(route.community_point_ciphertext,routeCtx(route.id)));
 assertCoverage(route,box.station,point);
 return {route,point,preferenceRevision:pref.revision,capabilityRevision:capability.revision};
}
function bookingTerms(booking){return booking?{mode:booking.route.mode,routeId:booking.route.id,startsAt:booking.route.starts_at,endsAt:booking.route.ends_at,feeUsdMinor:booking.route.fee_usd_minor,preferenceRevision:booking.preferenceRevision,capabilityRevision:booking.capabilityRevision}:null;}
function encryptForShipment(booking,id){return booking?encrypt(JSON.stringify(booking.point),shipmentCtx(id)):null;}
function revealDestination(row,roles,viewer){
 if(!row.mail_destination_ciphertext||!row.mail_delivery_route_id||!Array.isArray(roles))return null;
 // Only owner recipient or the actual assigned driver after confirmed last-mile custody.
 if(!(roles.includes('recipient')&&row.recipient_user_id===viewer)&&!(roles.includes('driver')&&row.driver_user_id===viewer&&row.status==='out_for_delivery'&&!row.pending_handoff))return null;
 return JSON.parse(decrypt(row.mail_destination_ciphertext,shipmentCtx(row.id)));
}
// Original paid tariff snapshot stays immutable. A recipient-approved
// same-fee reschedule changes only the operational booking and route pointer.
function effectiveBooking(row){
 if(!row?.mail_delivery_route_id)return null;
 const original=row.price_breakdown?.mailDelivery;
 const recovered=row.price_breakdown?.mailDeliveryRecovery;
 const terms=recovered?.routeId===row.mail_delivery_route_id?recovered:original;
 if(!terms||terms.routeId!==row.mail_delivery_route_id||!activeMode(terms.mode)
    ||terms.mode!==original?.mode||terms.feeUsdMinor!==original?.feeUsdMinor
    ||!Number.isFinite(Date.parse(terms.startsAt))||!Number.isFinite(Date.parse(terms.endsAt))
    ||Date.parse(terms.startsAt)>=Date.parse(terms.endsAt))return null;
 return terms;
}
function windowExpired(row){const terms=effectiveBooking(row);return Boolean(row?.mail_delivery_route_id&&(!terms||Date.parse(terms.endsAt)<=Date.now()));}
function canRebook(row){
 const state=row.status==='exception'?row.exception_from_status:row.status;
 return Boolean(row.mail_delivery_route_id&&windowExpired(row)&&!row.pending_handoff
   &&['dropped_off','at_dest_station','in_transit'].includes(state)
   &&(row.status==='exception'||state!=='in_transit'));
}
async function checkRelease(client,row){
 if(!row.mail_delivery_route_id)return;
 const booked=effectiveBooking(row);
 const now=Date.now(),start=Date.parse(booked?.startsAt),end=Date.parse(booked?.endsAt);
 if(!booked||now<start||now>=end)fail('The scheduled delivery window is not active','mail_route_not_active');
}
async function eligibleRecoveryRoute(client,row,route,{lock=false}={}){
 const booked=effectiveBooking(row);
 if(!booked||!route||route.id===row.mail_delivery_route_id||route.station_id!==row.dest_station_id
    ||!route.approved_by||route.mode!==booked.mode||route.fee_usd_minor!==booked.feeUsdMinor||route.status!=='open'
    ||new Date(route.booking_closes_at)<=new Date()||new Date(route.starts_at)<=new Date()
    ||Number(row.actual_weight_grams||row.weight_grams)>route.max_weight_grams)return null;
 await requireCapability(client,route.mode);
 if(!await lastMileEnabled(client))fail('Last-mile delivery is paused','mail_capability_unavailable');
 const station=await require('./oxsteedMailService').getStation(client,row.dest_station_id,{lock});
 const point=route.mode==='home'
   ? JSON.parse(decrypt(row.mail_destination_ciphertext,shipmentCtx(row.id)))
   : JSON.parse(decrypt(route.community_point_ciphertext,routeCtx(route.id)));
 try{assertCoverage(route,station,point);}catch(error){if(error.code==='mail_route_coverage')return null;throw error;}
 const {rows:[reserved]}=await client.query("SELECT COUNT(*)::int AS n FROM logistics_shipments WHERE mail_delivery_route_id=$1 AND status NOT IN ('cancelled','returned','lost')",[route.id]);
 if(reserved.n>=route.capacity)return null;
 return {route,point};
}
async function recoveryOptions(userId,shipmentId){
 if(!uuid(shipmentId))fail('Shipment not found','parcel_not_found',404);
 const {rows:[row]}=await pool.query('SELECT * FROM logistics_shipments WHERE id=$1 AND recipient_user_id=$2 AND mail_delivery_route_id IS NOT NULL',[shipmentId,userId]);
 if(!row)fail('Shipment not found','parcel_not_found',404);
 if(!canRebook(row))return {routes:[]};
 const candidates=await availableRoutes(pool,row.dest_station_id),routes=[];
 for(const candidate of candidates){
  const eligible=await eligibleRecoveryRoute(pool,row,candidate);
  if(eligible)routes.push({...routeView(candidate),...(candidate.mode==='community'?{communityPoint:eligible.point}:{})});
 }
 return {routes};
}
// Caller holds the parcel row FOR UPDATE. Capacity is serialized on the
// new route row, sharing the lock used by ordinary shipment booking.
async function rebook(client,row,userId,input){
 if(row.recipient_user_id!==userId)fail('Shipment not found','parcel_not_found',404);
 if(!canRebook(row))fail('This shipment does not have a recoverable missed window','mail_rebook_unavailable');
 if(input.consent!==true||input.expectedRouteId!==row.mail_delivery_route_id)fail('Review and consent to the current recovery booking','mail_rebook_changed');
 const route=await getRoute(client,input.routeId,true);
 const eligible=await eligibleRecoveryRoute(client,row,route,{lock:true});
 if(!eligible)fail('Alternate route is unavailable or changes the paid terms','mail_rebook_unavailable');
 const from=effectiveBooking(row);
 const terms={mode:route.mode,routeId:route.id,startsAt:route.starts_at,endsAt:route.ends_at,
   feeUsdMinor:route.fee_usd_minor,fromRouteId:from.routeId,rebookedAt:new Date().toISOString()};
 return {routeId:route.id,terms,encryptedDestination:encrypt(JSON.stringify(eligible.point),shipmentCtx(row.id)),
   evidence:JSON.stringify({fromRouteId:from.routeId,toRouteId:route.id,startsAt:terms.startsAt,endsAt:terms.endsAt,feeUsdMinor:terms.feeUsdMinor})};
}
async function assertAdmin(client,actor){
 const {rows}=await client.query(`SELECT u.id FROM users u WHERE u.id=$1 AND u.deleted_at IS NULL AND u.is_active IS TRUE AND COALESCE(u.is_banned,FALSE) IS FALSE AND (u.role='super_admin' OR (u.role='admin' AND EXISTS(SELECT 1 FROM admin_permission_grants g WHERE g.grantee_id=u.id AND g.permissions ? 'manage_operations' AND g.region_id IS NULL AND g.revoked_at IS NULL AND g.expires_at>NOW())))`,[actor]);
 if(!rows[0])fail('Operations administrator required','mail_route_forbidden',403);
}
async function adminListRoutes(actor){await assertAdmin(pool,actor);const {rows}=await pool.query('SELECT * FROM oxsteed_mail_delivery_routes ORDER BY starts_at DESC,id LIMIT 200');return {routes:rows.map(routeView)};}
async function adminCreateRoute(actor,input){
 return withTransaction(pool,async client=>{
  await assertAdmin(client,actor);
  if(!activeMode(input.mode))fail('Delivery mode is invalid','mail_delivery_invalid',400);
  await requireCapability(client,input.mode);
  const station=await require('./oxsteedMailService').getStation(client,input.stationId,{lock:true});
  const {startsAt,endsAt,bookingClosesAt,feeUsdMinor,maxWeightGrams,capacity,radiusMeters}=input;
  if(![startsAt,endsAt,bookingClosesAt].every(x=>typeof x==='string'&&/(?:Z|[+-]\d{2}:\d{2})$/.test(x)))fail('Delivery times need an explicit timezone','mail_route_invalid',400);
  const start=new Date(startsAt),end=new Date(endsAt),cutoff=new Date(bookingClosesAt);
  if(!Number.isFinite(+start)||!Number.isFinite(+end)||!Number.isFinite(+cutoff)||+cutoff<=Date.now()||+cutoff>=+start||+start<=Date.now()||+end<=+start||+end-+start>86400000||+start>Date.now()+90*86400000||!Number.isSafeInteger(feeUsdMinor)||feeUsdMinor<=0||feeUsdMinor>1000000||!Number.isSafeInteger(maxWeightGrams)||maxWeightGrams<1||maxWeightGrams>500000||!Number.isSafeInteger(capacity)||capacity<1||capacity>1000||!Number.isSafeInteger(radiusMeters)||radiusMeters<1||radiusMeters>50000)fail('Invalid route window, price, weight or capacity','mail_route_invalid',400);
  const id=crypto.randomUUID();let cipher=null;
  if(input.mode==='community'){const point=coordinates(input.communityPoint);assertCoverage({radius_meters:radiusMeters},station,point);cipher=encrypt(JSON.stringify(point),routeCtx(id));}
  const {rows:[row]}=await client.query(`INSERT INTO oxsteed_mail_delivery_routes(id,station_id,mode,starts_at,ends_at,booking_closes_at,fee_usd_minor,max_weight_grams,capacity,radius_meters,community_point_ciphertext,approved_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,[id,station.id,input.mode,start,end,cutoff,feeUsdMinor,maxWeightGrams,capacity,radiusMeters,cipher,actor]);
  return {route:routeView(row)};
 },'mail_route_create');
}
async function adminCloseRoute(actor,id){return withTransaction(pool,async client=>{
 await assertAdmin(client,actor);
 const {rows}=await client.query("UPDATE oxsteed_mail_delivery_routes SET status='closed' WHERE id=$1 RETURNING *",[uuid(id)?id:null]);
 if(!rows[0])fail('Route not found','mail_route_unavailable',404);return {route:routeView(rows[0])};
 },'mail_route_close');
}
module.exports={getPreference,listRoutes,savePreference,resolveBooking,bookingTerms,encryptForShipment,revealDestination,effectiveBooking,windowExpired,canRebook,recoveryOptions,rebook,checkRelease,adminListRoutes,adminCreateRoute,adminCloseRoute};
