'use strict';
const crypto=require('crypto');
const pool=require('../db');
const {withTransaction}=require('../utils/transaction');
const {AppError}=require('../middleware/errorHandler');
const {encrypt,decrypt}=require('../utils/encryption');
const {requireCapability}=require('./oxsteedMailCapabilities');
const mail=require('./oxsteedMailService');
const settlement=require('./oxsteedMailSettlementService');
const {codeFor}=mail;
const fail=(message,code,status=409)=>{throw new AppError(message,status,code);};
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const requireUUID=v=>{if(!uuid(v))fail('Invalid identifier','mail_forward_invalid',400);return v;};
const text=(v,max)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>max)fail('Invalid value','mail_forward_invalid',400);return v.trim();};
const integer=(v,min,max)=>{if(!Number.isSafeInteger(v)||v<min||v>max)fail('Invalid amount','mail_forward_invalid',400);return v;};
const carrierCode=v=>{if(typeof v!=='string'||!/^[A-Z][A-Z0-9_]{2,31}$/.test(v))fail('Invalid carrier code','mail_forward_invalid',400);return v;};
const secretFor=(code,env=process.env)=>{const v=env['OXSTEED_MAIL_CARRIER_'+carrierCode(code)+'_HMAC_SECRET'];return typeof v==='string'&&/^[a-f0-9]{64,128}$/i.test(v)&&v.length%2===0?Buffer.from(v,'hex'):null;};
const addressCtx=id=>({purpose:'identity',table:'oxsteed_mail_forward_routes',column:'facility_address_ciphertext',rowId:id});
const CATEGORIES=new Set(['general','clothing','electronics','food_nonperishable','merchant_stock','other']);
async function gate(client){await requireCapability(client,'international');}
async function activeAccount(client,id){
 const {rows}=await client.query('SELECT id FROM users WHERE id=$1 AND deleted_at IS NULL AND is_active IS TRUE AND COALESCE(is_banned,FALSE) IS FALSE FOR SHARE',[id]);
 if(!rows[0])fail('Account is unavailable','mail_forward_account',403);
}
async function operationsActor(client,actor){
 const {rows}=await client.query(`SELECT id FROM users u WHERE u.id=$1 AND u.deleted_at IS NULL AND u.is_active IS TRUE AND COALESCE(u.is_banned,FALSE) IS FALSE AND (u.role='super_admin' OR (u.role='admin' AND EXISTS(SELECT 1 FROM admin_permission_grants g WHERE g.grantee_id=u.id AND g.permissions ? 'manage_operations' AND g.region_id IS NULL AND g.revoked_at IS NULL AND g.expires_at>NOW()))) FOR SHARE OF u`,[actor]);
 if(!rows[0])fail('Operations administrator required','mail_forward_conflict',403);
}
async function ownBox(client,userId,lock=false){
 const {rows}=await client.query('SELECT id,station_id,revision FROM oxsteed_mail_boxes WHERE user_id=$1'+(lock?' FOR SHARE':''),[userId]);
 if(!rows[0])fail('Create an OxSteed Box first','mail_box_unavailable',404);return rows[0];
}
const routeSql=`SELECT r.*,c.code,c.name AS carrier_name,c.carrier_user_id,c.status AS carrier_status,c.approved_at AS carrier_approved_at
 FROM oxsteed_mail_forward_routes r JOIN oxsteed_mail_carriers c ON c.id=r.carrier_id`;
async function activeRoute(client,id,{lock=false}={}){
 const {rows}=await client.query(routeSql+' WHERE r.id=$1'+(lock?' FOR SHARE OF r,c':''),[requireUUID(id)]);
 const r=rows[0];if(!r||r.status!=='active'||r.carrier_status!=='active'||!r.approved_at||!r.carrier_approved_at||!secretFor(r.code))fail('Forwarding route is unavailable','mail_forward_unavailable',503);
 await activeAccount(client,r.carrier_user_id);await mail.getStation(client,r.entry_station_id,{lock});return r;
}
function routeView(r){return {id:r.id,carrier:r.carrier_name,originCountry:r.origin_country,facility:r.facility_name,entryStationId:r.entry_station_id,maxWeightGrams:r.max_weight_grams,maxValueMinor:Number(r.max_value_minor)};}
function pricing(r,weight,declared,insured){
 if(weight>r.max_weight_grams||declared>Number(r.max_value_minor))fail('Parcel exceeds route limits','mail_forward_limits',400);
 const base=Number(r.base_minor),weightFee=Math.ceil(weight*Number(r.per_kg_minor)/1000),insurance=insured?Math.ceil(declared*r.insurance_bps/10000):0;
 return {baseMinor:base,weightFeeMinor:weightFee,insuranceMinor:insurance,totalMinor:base+weightFee+insurance};
}
const quoteView=m=>({id:m.id,status:m.status,customsStatus:m.customs_status,weightGrams:m.weight_grams,category:m.category,declaredMinor:Number(m.declared_minor),insured:m.insured,baseMinor:Number(m.base_minor),weightFeeMinor:Number(m.weight_fee_minor),insuranceMinor:Number(m.insurance_minor),totalMinor:Number(m.total_minor),currency:'USD',expiresAt:m.expires_at,shipmentId:m.shipment_id,settlementManaged:!!m.settlement_policy_id,createdAt:m.created_at});
async function directory(userId){
 await gate(pool);const box=await ownBox(pool,userId);
 const {rows}=await pool.query(routeSql+" WHERE r.status='active' AND c.status='active' AND r.approved_at IS NOT NULL AND c.approved_at IS NOT NULL ORDER BY r.origin_country,r.facility_name,r.id LIMIT 100");
 const routes=[];
 for(const r of rows){try{await activeRoute(pool,r.id);routes.push(routeView(r));}catch(e){if(!e.status)throw e;}}
 const {rows:[a]}=await pool.query('SELECT * FROM oxsteed_mail_forward_assignments WHERE box_id=$1',[box.id]);
 const route=a&&a.box_revision===box.revision&&routes.find(r=>r.id===a.route_id);
 let assignment=null;
 if(route){const r=await activeRoute(pool,route.id);assignment={routeId:r.id,revision:a.revision,boxRevision:a.box_revision,facilityAddress:decrypt(r.facility_address_ciphertext,addressCtx(r.id)),addressCode:codeFor(box.id)};}
 const {rows:manifests}=await pool.query('SELECT * FROM oxsteed_mail_forward_manifests WHERE customer_id=$1 ORDER BY created_at DESC,id DESC LIMIT 100',[userId]);
 return {routes,assignment,assignmentRevision:a?.revision||0,manifests:manifests.map(quoteView)};
}
async function assign({userId,routeId,revision}){
 integer(revision,0,2147483646);
 await withTransaction(pool,async c=>{await gate(c);await activeAccount(c,userId);const box=await ownBox(c,userId,true);const r=await activeRoute(c,routeId,{lock:true});
 if(r.carrier_user_id===userId)fail('Carrier cannot forward to its own account','mail_forward_conflict',403);
 await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['mail-forward:'+box.id]);
 const {rows:[a]}=await c.query('SELECT * FROM oxsteed_mail_forward_assignments WHERE box_id=$1 FOR UPDATE',[box.id]);
 if((a?.revision||0)!==revision)fail('Forwarding address changed; reload','mail_forward_changed');
 await c.query(`INSERT INTO oxsteed_mail_forward_assignments(box_id,route_id,box_revision) VALUES($1,$2,$3)
 ON CONFLICT(box_id) DO UPDATE SET route_id=EXCLUDED.route_id,box_revision=EXCLUDED.box_revision,revision=oxsteed_mail_forward_assignments.revision+1,updated_at=NOW()`,[box.id,r.id,box.revision]);},'mail_forward_assignment');
 return directory(userId);
}
async function quote({userId,requestKey,weightGrams,category,declaredMinor,insured,prohibitedAttested}){
 requireUUID(requestKey);integer(weightGrams,1,500000);integer(declaredMinor,0,100000000);
 if(!CATEGORIES.has(category)||typeof insured!=='boolean'||prohibitedAttested!==true)fail('Confirm eligible parcel contents','mail_forward_contents',400);
 return withTransaction(pool,async c=>{
 await gate(c);await activeAccount(c,userId);const box=await ownBox(c,userId,true);
 await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['mail-forward:'+box.id]);
 const {rows:[old]}=await c.query('SELECT * FROM oxsteed_mail_forward_manifests WHERE customer_id=$1 AND request_key=$2',[userId,requestKey]);
 if(old){if(old.weight_grams!==weightGrams||old.category!==category||Number(old.declared_minor)!==declaredMinor||old.insured!==insured)fail('Quote request already used','mail_forward_conflict');return quoteView(old);}
 const {rows:[a]}=await c.query('SELECT * FROM oxsteed_mail_forward_assignments WHERE box_id=$1 FOR SHARE',[box.id]);
 if(!a||a.box_revision!==box.revision)fail('Choose a current forwarding address','mail_forward_changed');
 const r=await activeRoute(c,a.route_id,{lock:true});
 await mail.getStation(c,box.station_id,{lock:true});
 const q=pricing(r,weightGrams,declaredMinor,insured);
 const settlementPolicyId=await settlement.activePolicy(c,r);
 const {rows:[m]}=await c.query(`INSERT INTO oxsteed_mail_forward_manifests(box_id,customer_id,route_id,assignment_revision,box_revision,entry_station_id,dest_station_id,weight_grams,category,declared_minor,insured,base_minor,weight_fee_minor,insurance_minor,total_minor,request_key,settlement_policy_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,[box.id,userId,r.id,a.revision,box.revision,r.entry_station_id,box.station_id,weightGrams,category,declaredMinor,insured,q.baseMinor,q.weightFeeMinor,q.insuranceMinor,q.totalMinor,requestKey,settlementPolicyId]);return quoteView(m);
 },'mail_forward_quote');
}
async function accept({userId,id,totalMinor}){
 requireUUID(id);integer(totalMinor,0,1000000000);
 return withTransaction(pool,async c=>{await gate(c);await activeAccount(c,userId);
 const {rows:[m]}=await c.query('SELECT * FROM oxsteed_mail_forward_manifests WHERE id=$1 AND customer_id=$2 FOR UPDATE',[id,userId]);
 if(!m)fail('Manifest unavailable','mail_forward_not_found',404);
 if(Number(m.total_minor)!==totalMinor)fail('Quote changed','mail_forward_changed');
 if(['accepted','carrier_received','in_transit','arrived_entry','handed_off'].includes(m.status))return quoteView(m);
 if(m.status!=='quoted'||new Date(m.expires_at)<=new Date())fail('Quote expired','mail_forward_expired');
 const box=await ownBox(c,userId,true),r=await activeRoute(c,m.route_id,{lock:true});
 const {rows:[a]}=await c.query('SELECT * FROM oxsteed_mail_forward_assignments WHERE box_id=$1 FOR SHARE',[box.id]);
 if(!a||a.route_id!==m.route_id||a.revision!==m.assignment_revision||box.revision!==m.box_revision||box.station_id!==m.dest_station_id||r.entry_station_id!==m.entry_station_id)fail('Forwarding address changed; obtain a new quote','mail_forward_changed');
 const {rows:[saved]}=await c.query("UPDATE oxsteed_mail_forward_manifests SET status='accepted' WHERE id=$1 RETURNING *",[id]);return quoteView(saved);
 },'mail_forward_accept');
}
const EVENT_NEXT={carrier_received:'accepted',in_transit:'carrier_received',arrived_entry:'in_transit'};
function eventPayload(body){
 if(!body||Object.keys(body).sort().join(',')!=='eventId,kind,manifestId,occurredAt')fail('Invalid carrier event','mail_forward_event',400);
 requireUUID(body.eventId);requireUUID(body.manifestId);
 if(!Object.hasOwn(EVENT_NEXT,body.kind)||typeof body.occurredAt!=='string'||!Number.isFinite(Date.parse(body.occurredAt))||new Date(body.occurredAt).toISOString()!==body.occurredAt)fail('Invalid carrier event','mail_forward_event',400);
 return JSON.stringify([body.eventId,body.manifestId,body.kind,body.occurredAt]);
}
function verifyEvent(code,body,timestamp,signature,now=Date.now(),env=process.env){
 const secret=secretFor(code,env);
 if(!secret||typeof timestamp!=='string'||!/^\d{10}$/.test(timestamp)||Math.abs(now-Number(timestamp)*1000)>300000||typeof signature!=='string'||!/^sha256=[a-f0-9]{64}$/.test(signature))fail('Invalid carrier signature','mail_forward_signature',401);
 const signed=crypto.createHmac('sha256',secret).update(code+'\n'+timestamp+'\n'+eventPayload(body)).digest();
 if(!crypto.timingSafeEqual(signed,Buffer.from(signature.slice(7),'hex')))fail('Invalid carrier signature','mail_forward_signature',401);
 if(Date.parse(body.occurredAt)>now+300000)fail('Invalid carrier event time','mail_forward_event',400);
}
async function ingest({code,body,timestamp,signature}){
 verifyEvent(code,body,timestamp,signature);
 return withTransaction(pool,async c=>{await gate(c);
 const {rows:[m]}=await c.query('SELECT * FROM oxsteed_mail_forward_manifests WHERE id=$1 FOR UPDATE',[body.manifestId]);
 if(!m)fail('Manifest unavailable','mail_forward_not_found',404);
 const r=await activeRoute(c,m.route_id,{lock:true});if(r.code!==code)fail('Manifest unavailable','mail_forward_not_found',404);
 await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['mail-forward-event:'+r.carrier_id+':'+body.eventId]);
 const {rows:[old]}=await c.query('SELECT * FROM oxsteed_mail_carrier_events WHERE carrier_id=$1 AND event_key=$2',[r.carrier_id,body.eventId]);
 if(old){if(old.manifest_id!==m.id||old.kind!==body.kind||new Date(old.occurred_at).toISOString()!==body.occurredAt)fail('Carrier event ID already used','mail_forward_conflict');return {accepted:true,replayed:true};}
 const {rows:[prev]}=await c.query('SELECT occurred_at FROM oxsteed_mail_carrier_events WHERE manifest_id=$1 ORDER BY occurred_at DESC,id DESC LIMIT 1',[m.id]);
 if(m.status!==EVENT_NEXT[body.kind]||Date.parse(body.occurredAt)<Math.max(new Date(m.created_at).getTime(),prev?new Date(prev.occurred_at).getTime():0))fail('Carrier event is out of sequence','mail_forward_event_order');
 if(body.kind==='in_transit'||body.kind==='arrived_entry')await settlement.assertFunded(c,m);
 await c.query('INSERT INTO oxsteed_mail_carrier_events(carrier_id,manifest_id,event_key,kind,occurred_at) VALUES($1,$2,$3,$4,$5)',[r.carrier_id,m.id,body.eventId,body.kind,body.occurredAt]);
 await c.query('UPDATE oxsteed_mail_forward_manifests SET status=$2 WHERE id=$1',[m.id,body.kind]);return {accepted:true,replayed:false};
 },'mail_forward_carrier_event');
}
async function createCarrier({actor,code,name,carrierUserId}){
 carrierCode(code);text(name,100);requireUUID(carrierUserId);
 if(actor===carrierUserId)fail('Carrier cannot approve itself','mail_forward_conflict',403);
 return withTransaction(pool,async c=>{await operationsActor(c,actor);await activeAccount(c,carrierUserId);
 const {rows:[r]}=await c.query('INSERT INTO oxsteed_mail_carriers(code,name,carrier_user_id) VALUES($1,$2,$3) RETURNING id,code,name,status',[code,name.trim(),carrierUserId]);return r;},'mail_forward_carrier_create');
}
async function setCarrierStatus({actor,id,active}){
 requireUUID(id);if(typeof active!=='boolean')fail('Invalid carrier state','mail_forward_invalid',400);
 return withTransaction(pool,async c=>{await operationsActor(c,actor);const {rows:[r]}=await c.query('SELECT * FROM oxsteed_mail_carriers WHERE id=$1 FOR UPDATE',[id]);
 if(!r)fail('Carrier unavailable','mail_forward_not_found',404);
 if(r.carrier_user_id===actor)fail('Carrier cannot approve itself','mail_forward_conflict',403);
 if(active){await activeAccount(c,r.carrier_user_id);if(!secretFor(r.code))fail('Carrier adapter credentials are unavailable','mail_forward_unavailable',503);}
 const {rows:[saved]}=await c.query('UPDATE oxsteed_mail_carriers SET status=$2,approved_by=$3,approved_at=NOW() WHERE id=$1 RETURNING id,code,name,status',[id,active?'active':'paused',actor]);return saved;},'mail_forward_carrier_status');
}
async function createRoute({actor,carrierId,originCountry,facilityName,facilityAddress,entryStationId,baseMinor,perKgMinor,insuranceBps,maxWeightGrams,maxValueMinor}){
 requireUUID(carrierId);requireUUID(entryStationId);text(facilityName,100);text(facilityAddress,500);
 if(typeof originCountry!=='string'||!/^[A-Z]{2}$/.test(originCountry)||originCountry==='HT')fail('Choose a foreign origin country','mail_forward_invalid',400);
 integer(baseMinor,0,10000000);integer(perKgMinor,0,1000000);integer(insuranceBps,0,10000);integer(maxWeightGrams,1,500000);integer(maxValueMinor,0,100000000);
 const id=crypto.randomUUID(),cipher=encrypt(facilityAddress.trim(),addressCtx(id));
 return withTransaction(pool,async c=>{await operationsActor(c,actor);await mail.getStation(c,entryStationId,{lock:true});
 const {rows:[r]}=await c.query(`INSERT INTO oxsteed_mail_forward_routes(id,carrier_id,origin_country,facility_name,facility_address_ciphertext,entry_station_id,base_minor,per_kg_minor,insurance_bps,max_weight_grams,max_value_minor)
 SELECT $1,id,$3,$4,$5,$6,$7,$8,$9,$10,$11 FROM oxsteed_mail_carriers WHERE id=$2 RETURNING id,status`,[id,carrierId,originCountry,facilityName.trim(),cipher,entryStationId,baseMinor,perKgMinor,insuranceBps,maxWeightGrams,maxValueMinor]);
 if(!r)fail('Carrier unavailable','mail_forward_not_found',404);return r;},'mail_forward_route_create');
}
async function setRouteStatus({actor,id,active}){
 requireUUID(id);if(typeof active!=='boolean')fail('Invalid route state','mail_forward_invalid',400);
 return withTransaction(pool,async c=>{await operationsActor(c,actor);const {rows:[r]}=await c.query(routeSql+' WHERE r.id=$1 FOR UPDATE OF r,c',[id]);
 if(!r)fail('Route unavailable','mail_forward_not_found',404);
 if(r.carrier_user_id===actor)fail('Carrier cannot approve its own route','mail_forward_conflict',403);
 if(active){if(r.carrier_status!=='active'||!r.carrier_approved_at||!secretFor(r.code))fail('Carrier is unavailable','mail_forward_unavailable',503);await mail.getStation(c,r.entry_station_id,{lock:true});}
 const {rows:[saved]}=await c.query('UPDATE oxsteed_mail_forward_routes SET status=$2,approved_by=$3,approved_at=NOW() WHERE id=$1 RETURNING id,status',[id,active?'active':'paused',actor]);return saved;},'mail_forward_route_status');
}
async function customs({actor,id,decision,reference}){
 requireUUID(id);if(!['held','cleared'].includes(decision)||typeof reference!=='string'||!/^[A-Z0-9][A-Z0-9._:-]{2,96}$/.test(reference))fail('Invalid customs decision','mail_forward_invalid',400);
 return withTransaction(pool,async c=>{await gate(c);await operationsActor(c,actor);
 const {rows:[m]}=await c.query('SELECT * FROM oxsteed_mail_forward_manifests WHERE id=$1 FOR UPDATE',[id]);
 if(!m)fail('Manifest unavailable','mail_forward_not_found',404);
 const r=await activeRoute(c,m.route_id,{lock:true});
 if(actor===m.customer_id||actor===r.carrier_user_id)fail('A party cannot clear its own customs','mail_forward_conflict',403);
 if(m.status!=='arrived_entry')fail('Carrier arrival is required before customs review','mail_forward_event_order');
 await c.query('INSERT INTO oxsteed_mail_customs_events(manifest_id,actor_id,decision,reference) VALUES($1,$2,$3,$4)',[id,actor,decision,reference]);
 const {rows:[saved]}=await c.query('UPDATE oxsteed_mail_forward_manifests SET customs_status=$2,customs_by=$3,customs_at=NOW(),customs_reference=$4 WHERE id=$1 RETURNING *',[id,decision,actor,reference]);return quoteView(saved);},'mail_forward_customs');
}
async function manifestAccess(client,id,actor,admin=false,lock=false){
 requireUUID(id);
 const {rows:[m]}=await client.query('SELECT m.*,c.carrier_user_id FROM oxsteed_mail_forward_manifests m JOIN oxsteed_mail_forward_routes r ON r.id=m.route_id JOIN oxsteed_mail_carriers c ON c.id=r.carrier_id WHERE m.id=$1'+(lock?' FOR UPDATE OF m':''),[id]);
 if(!m||(!admin&&m.customer_id!==actor&&m.carrier_user_id!==actor))fail('Manifest unavailable','mail_forward_not_found',404);return m;
}
async function getManifest({userId,id,admin=false}){
 await gate(pool);if(admin)await operationsActor(pool,userId);const m=await manifestAccess(pool,id,userId,admin);
 const {rows}=await pool.query('SELECT kind,occurred_at,received_at FROM oxsteed_mail_carrier_events WHERE manifest_id=$1 ORDER BY occurred_at,id',[id]);
 const history=admin?(await pool.query('SELECT decision,reference,actor_id,created_at FROM oxsteed_mail_customs_events WHERE manifest_id=$1 ORDER BY created_at,id',[id])).rows:undefined;
 return {...quoteView(m),events:rows,...(admin?{customsHistory:history}:{})};
}
async function listCarrier(userId){
 await gate(pool);
 const {rows}=await pool.query(`SELECT m.* FROM oxsteed_mail_forward_manifests m JOIN oxsteed_mail_forward_routes r ON r.id=m.route_id JOIN oxsteed_mail_carriers c ON c.id=r.carrier_id AND c.carrier_user_id=$1 WHERE m.status<>'quoted' ORDER BY m.created_at DESC,m.id DESC LIMIT 100`,[userId]);return rows.map(quoteView);
}
async function adminOverview(actor){
 await operationsActor(pool,actor);
 const [carriers,routes,manifests]=await Promise.all([
 pool.query('SELECT id,code,name,status,carrier_user_id,approved_at FROM oxsteed_mail_carriers ORDER BY created_at DESC LIMIT 100'),
 pool.query('SELECT id,carrier_id,origin_country,facility_name,entry_station_id,status,base_minor,per_kg_minor,insurance_bps,max_weight_grams,max_value_minor FROM oxsteed_mail_forward_routes ORDER BY created_at DESC LIMIT 100'),
 pool.query('SELECT * FROM oxsteed_mail_forward_manifests ORDER BY created_at DESC LIMIT 100')]);
 return {carriers:carriers.rows,routes:routes.rows,manifests:manifests.rows.map(quoteView)};
}
// Carrier account (not customer or admin) pays the canonical domestic leg.
// The review hash is verified by canonical Mail creation. The independent forwarding fee requires its pinned settlement evidence when configured; custody events never imply a fee payment.
function handoffInput(m){return {mailBoxCode:codeFor(m.box_id),originStationId:m.entry_station_id,serviceType:'station_station',weightGrams:m.weight_grams,declaredValueMinor:Number(m.declared_minor),contentsCategory:m.category,insurance:m.insured,currency:'USD',paymentMode:'credit_escrow',prohibitedAttested:true};}
async function prepareHandoff({userId,id}){
 await gate(pool);const m=await manifestAccess(pool,id,userId);if(m.carrier_user_id!==userId)fail('Carrier account required','mail_forward_conflict',403);
 await activeRoute(pool,m.route_id);
 const box=await ownBox(pool,m.customer_id);
 if(m.status!=='arrived_entry'||m.customs_status!=='cleared'||box.revision!==m.box_revision||box.station_id!==m.dest_station_id)fail('Customs clearance and unchanged destination required','mail_forward_handoff');
 await withTransaction(pool,async c=>{const locked=await manifestAccess(c,id,userId,false,true);await settlement.assertFunded(c,locked);},'mail_forward_handoff_funding');
 const logistics=require('./oxsteedLogisticsService');
 const q=await logistics.quote(handoffInput(m),userId);
 if(q.mailBox?.revision!==m.box_revision)fail('Recipient address changed','mail_forward_changed');return q;
}
async function handoff({userId,id,mailQuoteHash}){
 if(typeof mailQuoteHash!=='string'||!/^[a-f0-9]{64}$/.test(mailQuoteHash))fail('Review the final-leg quote','mail_forward_invalid',400);
 // Parent manifest lock ensures a concurrent customs hold cannot race
 // handoff. Canonical call runs its own transaction and is idempotent;
 // if the linkage commit fails, retry must resolve the same parcel.
 return withTransaction(pool,async c=>{
 let gateError=null;try{await gate(c);}catch(err){if(err.code!=='mail_capability_unavailable')throw err;gateError=err;}
 const m=await manifestAccess(c,id,userId,false,true);if(m.carrier_user_id!==userId)fail('Carrier account required','mail_forward_conflict',403);
 if(m.shipment_id)return quoteView(m);
 const key='mail-forward:'+m.id;
 const {rows:[existing]}=await c.query(`SELECT id,recipient_user_id,origin_station_id,dest_station_id,mail_box_id,payment_mode,weight_grams,declared_value_minor,contents_category FROM logistics_shipments WHERE sender_user_id=$1 AND idempotency_key=$2`,[userId,key]);
 if(existing){
  if(existing.recipient_user_id!==m.customer_id||existing.origin_station_id!==m.entry_station_id||existing.dest_station_id!==m.dest_station_id||existing.mail_box_id!==m.box_id||existing.payment_mode!=='credit_escrow'||existing.weight_grams!==m.weight_grams||Number(existing.declared_value_minor)!==Number(m.declared_minor)||existing.contents_category!==m.category)fail('Canonical parcel linkage conflict','mail_forward_handoff');
  if(m.status!=='arrived_entry'||m.customs_status!=='cleared')fail('Canonical parcel requires operations reconciliation','mail_forward_handoff');
  const {rows:[saved]}=await c.query("UPDATE oxsteed_mail_forward_manifests SET shipment_id=$2,status='handed_off' WHERE id=$1 RETURNING *",[id,existing.id]);return quoteView(saved);
 }
 if(gateError)throw gateError;
 if(m.status!=='arrived_entry'||m.customs_status!=='cleared')fail('Customs clearance and carrier arrival required','mail_forward_handoff');
 await settlement.assertFunded(c,m);
 // Avoid locking Box/station in this transaction; canonical creation
 // itself verifies the reviewed quote, Box revision and active Station.
 await activeRoute(c,m.route_id,{lock:true});
 const box=await ownBox(pool,m.customer_id);if(box.revision!==m.box_revision||box.station_id!==m.dest_station_id)fail('Recipient address changed','mail_forward_changed');
 const logistics=require('./oxsteedLogisticsService');
 const created=await logistics.createShipment({...handoffInput(m),senderUserId:userId,mailBoxRevision:m.box_revision,mailQuoteHash,idempotencyKey:key});
 const shipmentId=created?.shipment?.id;
 const {rows:[s]}=await c.query(`SELECT id FROM logistics_shipments WHERE id=$1 AND sender_user_id=$2 AND recipient_user_id=$3 AND origin_station_id=$4 AND dest_station_id=$5 AND mail_box_id=$6 AND idempotency_key=$7 AND payment_mode='credit_escrow'`,[shipmentId,userId,m.customer_id,m.entry_station_id,m.dest_station_id,m.box_id,key]);
 if(!s)fail('Canonical shipment linkage must be reconciled','mail_forward_handoff');
 const {rows:[saved]}=await c.query("UPDATE oxsteed_mail_forward_manifests SET shipment_id=$2,status='handed_off' WHERE id=$1 RETURNING *",[id,s.id]);return quoteView(saved);
 },'mail_forward_handoff');
}
module.exports={directory,assign,quote,accept,ingest,getManifest,listCarrier,adminOverview,createCarrier,setCarrierStatus,createRoute,setRouteStatus,customs,prepareHandoff,handoff,verifyEvent,eventPayload,pricing};
