'use strict';
// Isolated real PostgreSQL SQL in PGlite. No production services, credentials,
// actual identity images, funding, providers/notifications or customer data.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {createRequire}=require('node:module');
const root=path.resolve(__dirname,'..');
const load=(name,stubs={})=>{
  const file=path.join(root,name),local=createRequire(file),mod={exports:{}};
  new Function('require','module','exports',fs.readFileSync(file,'utf8'))(
    name=>Object.hasOwn(stubs,name)?stubs[name]:local(name),mod,mod.exports);
  return mod.exports;
};
class AppError extends Error{constructor(message,status,code){super(message);this.statusCode=status;this.code=code;}}
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [operator,recipient,outsider,sender,otherOperator,station,anotherStation,identity,otherIdentity,box,shipment]=Array.from({length:11},(_,i)=>uid(i+1));
const mig=name=>fs.readFileSync(path.join(root,'migrations',name),'utf8');
const ddl=(file,name)=>{const match=mig(file).match(new RegExp('CREATE TABLE IF NOT EXISTS '+name+' \\([\\s\\S]+?\\n\\);'));assert.ok(match,name);return match[0];};
test('assisted claims: actual scoped SQL, one-use expiry/consent, recipient-only canonical PIN and no release bypass',async()=>{
 const native=process.env.STATEMENT_TEST_DATABASE_URL,modulePath=process.env.MAIL_ASSISTED_PGLITE_MODULE;assert.ok(native||(modulePath&&path.isAbsolute(modulePath)));
 const pg=native?await require("./mailNativeFixture.cjs").openMailNativeFixture(native):new (require(modulePath).PGlite)();
 const withTransaction=async(db,fn)=>{await pg.exec('BEGIN');try{const result=await fn(pg);await pg.exec('COMMIT');return result;}catch(err){await pg.exec('ROLLBACK');throw err;}};
 const common={'../db':pg,'../utils/transaction':{withTransaction},'../middleware/errorHandler':{AppError}};
 const capabilities=load('services/oxsteedMailCapabilities.js',common);
 const fence={wrap:(key,fn)=>fn};
 const mail=load('services/oxsteedMailService.js',{...common,'./stationParcelReleaseFence':fence});
 const logistics=load('services/oxsteedLogisticsService.js',{
   ...common,'./stationParcelReleaseFence':fence,'./oxsteedMailService':mail,'./oxsteedMailCapabilities':capabilities,'./oxsteedMailDeliveryService':Object.freeze({}),
   './creditCashbackService':new Proxy({},{get(){throw Error('Unexpected credit side effect');}}),
   '../utils/currencyPrecision':{minorUnitDecimals:()=>2}
 });
 const assisted=load('services/oxsteedMailAssistedService.js',{...common,'./oxsteedMailService':mail,'./oxsteedLogisticsService':logistics,'./oxsteedMailCapabilities':capabilities});
 const bad=(fn,code='mail_assisted_unavailable')=>assert.rejects(fn,{code});
 const pickupStart=()=>assisted.start({userId:operator,stationId:station,purpose:'pickup',trackingCode:'OXL-0123456789'});
 const claim=(inv,userId=recipient,consent=true)=>assisted.claim({userId,claimCode:inv.claimCode,reviewId:inv.session.id,consent});
 try{
  await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY, is_active boolean DEFAULT TRUE,is_banned boolean DEFAULT FALSE,deleted_at timestamptz,didit_status text,didit_verified_at timestamptz,didit_session_id text)');
  await pg.exec(ddl('20261215230000_credit_cashback_stations.sql','credit_stations'));
  await pg.exec(ddl('20261217110000_oxsteed_logistics_parcels.sql','logistics_parcel_config'));
  await pg.exec(ddl('20261217110000_oxsteed_logistics_parcels.sql','logistics_shipments'));
  for(const name of ['verify_identities','verify_consent_receipts','verify_tenants','verify_embeddings'])await pg.exec(ddl('20261217090000_oxsteed_verify.sql',name));
  await pg.exec(mig('20261231171400_oxsteed_mail_boxes.sql'));
  await pg.exec(mig('20261231171500_oxsteed_mail_capabilities.sql'));
  await pg.exec(mig('20261231171510_mail_physical_delivery_routes.sql'));
  await pg.exec(mig('20261231171530_mail_assisted_sessions.sql'));
  // Canonical recipient-only pickup now reads the optional immutable Mail
  // driver split. Keep the actual migration in this isolated fixture.
  await pg.exec(ddl('20261217110000_oxsteed_logistics_parcels.sql','logistics_custody_events'));
  await pg.exec(mig('20270101113040_mail_delivery_recovery.sql'));
  await pg.query("INSERT INTO users(id,didit_status,didit_verified_at,didit_session_id) SELECT id,'verified',now(),'synthetic' FROM unnest($1::uuid[]) ids(id)",[[operator,recipient,outsider,sender,otherOperator]]);
  await pg.query("INSERT INTO credit_stations(id,owner_user_id,name,country_code,status,identity_verified_at,training_completed_at,latitude,longitude) VALUES($1,$2,'Fixture A','HT','active',now(),now(),18,-72),($3,$4,'Fixture B','HT','active',now(),now(),18,-72)",[station,operator,anotherStation,otherOperator]);
  await pg.query("INSERT INTO verify_identities(id,user_id,oxsteed_id,tier) VALUES($1,$2,'SYN-ID-1',2),($3,$4,'SYN-ID-2',2)",[identity,recipient,otherIdentity,outsider]);
  await pg.query("INSERT INTO verify_consent_receipts(identity_id,purpose,policy_version) VALUES($1,'document_check','fixture'),($2,'document_check','fixture')",[identity,otherIdentity]);
  await pg.query("INSERT INTO verify_embeddings(identity_id,model_id,dimensions,ciphertext,iv,auth_tag) VALUES($1,'synthetic',8,'x','x','x'),($2,'synthetic',8,'x','x','x')",[identity,otherIdentity]);
  await pg.query("INSERT INTO oxsteed_mail_boxes(id,user_id,station_id) VALUES($1,$2,$3)",[box,recipient,station]);
  await pg.query("INSERT INTO logistics_shipments(id,tracking_code,sender_user_id,recipient_user_id,recipient_name,origin_station_id,dest_station_id,contents_category,weight_grams,total_minor,payment_mode,status,pickup_code_hash,idempotency_key,mail_box_id) VALUES($1,'OXL-0123456789',$2,$3,'Fixture',$4,$5,'general',1,0,'credit_escrow','at_dest_station',$6,'fixture',$7)",[shipment,sender,recipient,anotherStation,station,'0'.repeat(64),box]);
  await pg.exec("INSERT INTO logistics_parcel_config(key,value) VALUES('enabled','true'),('station_parcels_enabled','true'),('storage_free_days','7'),('storage_hold_days','30')");
  assert.equal((await assisted.mine(operator)).enabled,false);
  await bad(pickupStart,'mail_capability_unavailable');
  await pg.exec("UPDATE oxsteed_mail_capabilities SET enabled=true,approved_at=now(),readiness_ref='FIXTURE' WHERE capability_key='assisted'");
  await bad(()=>assisted.start({userId:outsider,stationId:station,purpose:'enrollment'}));
  await bad(()=>assisted.start({userId:otherOperator,stationId:anotherStation,purpose:'pickup',trackingCode:'OXL-0123456789'}));
  const route=(await pg.query("INSERT INTO oxsteed_mail_delivery_routes(station_id,mode,starts_at,booking_closes_at,ends_at,fee_usd_minor,max_weight_grams,capacity,radius_meters) VALUES($1,'home',now()+interval '1 hour',now(),now()+interval '2 hours',1,100,1,100) RETURNING id",[station])).rows[0];
  await pg.query('UPDATE logistics_shipments SET mail_delivery_route_id=$2 WHERE id=$1',[shipment,route.id]);
  await bad(pickupStart);
  await pg.query('UPDATE logistics_shipments SET mail_delivery_route_id=NULL WHERE id=$1',[shipment]);
  const inv=await pickupStart();assert.match(inv.claimCode,/^[A-F0-9-]{35}$/);
  assert.equal((await assisted.mine(outsider)).sessions.length,0);
  const saved=(await pg.query('SELECT claim_hash FROM oxsteed_mail_assisted_sessions WHERE id=$1',[inv.session.id])).rows[0];
  assert.equal(Buffer.from(saved.claim_hash).toString('hex'),crypto.createHash('sha256').update(inv.claimCode.replace(/-/g,'')).digest('hex'));
  assert.equal(JSON.stringify(await assisted.mine(operator)).includes(inv.claimCode),false);
  await bad(()=>claim(inv,operator));
  await bad(()=>claim(inv,outsider));
  await bad(()=>claim(inv,recipient,false),'mail_assisted_consent_required');
  await pg.query('UPDATE verify_identities SET tier=1 WHERE id=$1',[identity]);
  await bad(()=>claim(inv),'mail_assisted_verification_required');
  await pg.query('UPDATE verify_identities SET tier=2 WHERE id=$1',[identity]);
  await pg.query("UPDATE verify_consent_receipts SET revoked_at=now() WHERE identity_id=$1",[identity]);
  await bad(()=>claim(inv),'mail_assisted_verification_required');
  await pg.query("UPDATE verify_consent_receipts SET revoked_at=NULL WHERE identity_id=$1",[identity]);
  const preview=await assisted.review({userId:recipient,claimCode:inv.claimCode});
  assert.deepEqual([preview.review.stationName,preview.review.purpose],['Fixture A','pickup']);
  await bad(()=>assisted.review({userId:outsider,claimCode:inv.claimCode}));
  await bad(()=>assisted.claim({userId:recipient,claimCode:inv.claimCode,reviewId:uid(42),consent:true}),'mail_assisted_review_required');
  const accepted=await claim(inv);assert.equal(accepted.session.role,'recipient');assert.equal(accepted.session.status,'claimed');
  await bad(()=>claim(inv));await bad(()=>assisted.pickupCode({id:inv.session.id,userId:operator}));
  await bad(()=>assisted.pickupCode({id:inv.session.id,userId:outsider}));
  await bad(()=>logistics.issuePickupCode({shipmentId:shipment,userId:operator}),'parcel_forbidden');
  const pin=await assisted.pickupCode({id:inv.session.id,userId:recipient});
  assert.match(pin.pickupCode,/^\d{6}$/);
  const row=(await pg.query('SELECT pickup_code_hash,status,escrow_state FROM logistics_shipments WHERE id=$1',[shipment])).rows[0];
  assert.equal(row.pickup_code_hash,crypto.createHash('sha256').update(shipment+':'+pin.pickupCode).digest('hex'));
  assert.equal(row.status,'at_dest_station');assert.equal(row.escrow_state,'held');
  const publicView=JSON.stringify(await assisted.mine(operator));assert.equal(publicView.includes(pin.pickupCode),false);
  await assisted.revoke({id:inv.session.id,userId:recipient});
  await bad(()=>assisted.pickupCode({id:inv.session.id,userId:recipient}));
  const expired=await pickupStart();await pg.query("UPDATE oxsteed_mail_assisted_sessions SET expires_at=now()-interval '1 minute' WHERE id=$1",[expired.session.id]);
  await bad(()=>claim(expired));
  const enrol=await assisted.start({userId:operator,stationId:station,purpose:'enrollment'});
  await claim(enrol,outsider);
  await bad(()=>assisted.completeEnrollment({id:enrol.session.id,userId:operator}));
  await bad(()=>assisted.completeEnrollment({id:enrol.session.id,userId:outsider}),'mail_assisted_box_required');
  // Existing mailbox creation is performed by the authentic user, never by the operator.
  await mail.saveMine({userId:outsider,stationId:station,revision:0});
  assert.equal((await assisted.completeEnrollment({id:enrol.session.id,userId:outsider})).session.status,'completed');
  await pg.exec("UPDATE oxsteed_mail_capabilities SET enabled=false WHERE capability_key='assisted'");
  assert.equal((await assisted.mine(outsider)).enabled,false);
  assert.equal((await assisted.revoke({id:enrol.session.id,userId:outsider})).session.status,'revoked');
  await bad(pickupStart,'mail_capability_unavailable');
 }finally{await pg.close();}
});
