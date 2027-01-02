'use strict';
const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {Pool}=require('pg');
const crypto=require('node:crypto');
const socket=process.env.PARCEL_CONFIG_TEST_SOCKET;
assert.equal(process.env.NODE_ENV,'test');assert.match(socket||'',/^\/tmp\/oxsteed-parcel-config\.[a-zA-Z0-9]{8}$/);
const admin=new Pool({host:socket,port:5432,user:'synthetic',database:'postgres',max:2});
const app=new Pool({host:socket,port:5432,user:'parcel_config_app_fixture',database:'postgres',max:5,lock_timeout:1000});
const dbFile=require.resolve('../db');
require.cache[dbFile]={id:dbFile,filename:dbFile,loaded:true,exports:app};
const parcels=require('../services/oxsteedLogisticsService');
const migration=fs.readFileSync(require.resolve('../migrations/20261217110000_oxsteed_logistics_parcels.sql'),'utf8');
const table=migration.match(/CREATE TABLE IF NOT EXISTS logistics_parcel_config \([\s\S]*?\n\);/)[0];
const seeds=migration.match(/INSERT INTO logistics_parcel_config \(key, value\) VALUES[\s\S]*?ON CONFLICT \(key\) DO NOTHING;/)[0];
const put=(key,value)=>parcels.setConfig({key,value,actorUserId:null});
const update=(key,value)=>admin.query('UPDATE logistics_parcel_config SET value=$2::jsonb WHERE key=$1',[key,JSON.stringify(value)]);
async function begin(){const c=await app.connect();await c.query('BEGIN');return c;}
async function finish(c){try{await c.query('ROLLBACK');}finally{c.release();}}
const lockRead=c=>parcels.getConfig(c,{bookingService:'station_station',lockForBooking:true});
before(async()=>{
 const actual=(await admin.query("SELECT current_database() db,inet_server_addr() ip,current_setting('data_directory') dir")).rows[0];
 assert.equal(actual.db,'postgres');assert.equal(actual.ip,null);assert.equal(fs.realpathSync(actual.dir),fs.realpathSync(socket)+'/data');
 await admin.query('CREATE TABLE users(id uuid PRIMARY KEY);'+table+seeds);
 await admin.query('CREATE ROLE parcel_config_app_fixture LOGIN;GRANT USAGE ON SCHEMA public TO parcel_config_app_fixture;GRANT SELECT,INSERT,UPDATE ON logistics_parcel_config TO parcel_config_app_fixture');
 // Actual non-wallet booking schema, with nullable Mail-only fields in a
 // reduced fixture (no Mail objects or linked route can be instantiated).
 const stationMigration=fs.readFileSync(require.resolve('../migrations/20261215230000_credit_cashback_stations.sql'),'utf8');
 const tableOf=(src,name)=>src.match(new RegExp('CREATE TABLE IF NOT EXISTS '+name+' \\([\\s\\S]*?\\n\\);'))[0];
 await admin.query(tableOf(stationMigration,'credit_stations')+tableOf(stationMigration,'credit_station_fx_rates')
   +tableOf(migration,'logistics_shipments')+tableOf(migration,'logistics_custody_events'));
 const hardening=fs.readFileSync(require.resolve('../migrations/20261217120000_oxsteed_logistics_hardening.sql'),'utf8');
 await admin.query(hardening.match(/ALTER TABLE logistics_shipments[\s\S]*?;/)[0]);
 await admin.query(hardening.match(/ALTER TABLE logistics_shipments\n  DROP CONSTRAINT IF EXISTS logistics_shipments_escrow_state_check;[\s\S]*?pending_funding[\s\S]*?;/)[0]);
 await admin.query('ALTER TABLE logistics_shipments ADD COLUMN mail_box_id uuid, ADD COLUMN mail_delivery_route_id uuid,ADD COLUMN mail_destination_ciphertext text');
 await admin.query('GRANT SELECT ON users TO parcel_config_app_fixture; GRANT SELECT,UPDATE ON credit_stations,credit_station_fx_rates TO parcel_config_app_fixture; GRANT SELECT,INSERT,UPDATE ON logistics_shipments TO parcel_config_app_fixture; GRANT SELECT,INSERT ON logistics_custody_events TO parcel_config_app_fixture');

});
after(async()=>{await app.end();await admin.end();});
test('ordinary restricted actual setter and booking policy retain exact seeded price, lane and recovery semantics',async()=>{
 const role=(await app.query("SELECT current_user,has_table_privilege(current_user,'logistics_parcel_config','SELECT,INSERT,UPDATE') dml,has_table_privilege(current_user,'logistics_parcel_config','DELETE') del")).rows[0];
 assert.deepEqual(role,{current_user:'parcel_config_app_fixture',dml:true,del:false});
 assert.deepEqual(await parcels.getConfig(app,{bookingService:'station_station'}),parcels.DEFAULTS);
 await put('base_minor_usd',410);
 assert.equal((await parcels.quote({serviceType:'station_station',weightGrams:1000})).baseMinor,410);
 await admin.query("DELETE FROM logistics_parcel_config WHERE key='merchant_enabled'");
 await assert.rejects(parcels.getConfig(app,{bookingService:'merchant'}),{code:'parcel_service_disabled'});
 assert.equal((await parcels.getConfig(app,{bookingService:'station_station'})).base_minor_usd,410);
 await put('merchant_enabled',true);await put('base_minor_usd',300);
});
test('actual booking SHARE lock excludes first missing-lane UPSERT, existing fee update, raw writer; concurrent readers coexist',async()=>{
 await admin.query("DELETE FROM logistics_parcel_config WHERE key='merchant_enabled'");
 const a=await begin(),b=await begin();
 try{
  const ca=await lockRead(a),cb=await lockRead(b);
  assert.deepEqual(ca,cb);assert.equal(ca.merchant_enabled,false);
  assert.deepEqual(await parcels.getConfig(),ca);
  const locks=(await admin.query("SELECT mode,granted FROM pg_locks WHERE relation='logistics_parcel_config'::regclass AND pid=ANY($1::int[]) AND mode='ShareLock'",[[a.processID,b.processID]])).rows;
  assert.equal(locks.length,2);assert.ok(locks.every(x=>x.granted));
  await assert.rejects(put('merchant_enabled',true),{code:'55P03'});
  await assert.rejects(put('base_minor_usd',999),{code:'55P03'});
  await assert.rejects(app.query("INSERT INTO logistics_parcel_config(key,value) VALUES('merchant_enabled','true')"),{code:'55P03'});
  await a.query('COMMIT');
  await assert.rejects(put('base_minor_usd',999),{code:'55P03'});
  await b.query('COMMIT');
 }finally{await finish(b);await finish(a);}
 assert.equal((await put('merchant_enabled',true)).merchant_enabled,true);
 assert.equal((await put('base_minor_usd',999)).base_minor_usd,999);
 await put('base_minor_usd',300);
});
test('writer-first committed pause is read freshly after waiting, without a deadlock',async()=>{
 const writer=await begin(),reader=await begin();let pending;
 try{
  await writer.query("UPDATE logistics_parcel_config SET value='false'::jsonb WHERE key='enabled'");
  // Longer lock timeout via pool option temporarily cannot precede the
  // first SET TRANSACTION statement; SET LOCAL itself is not a read.
  await reader.query("SET LOCAL lock_timeout='3s'");
  pending=lockRead(reader).then(v=>({value:v}),error=>({error}));
  let waiting=false,deadline=Date.now()+1200;
  while(Date.now()<deadline){
   const r=await admin.query("SELECT 1 FROM pg_locks WHERE pid=$1 AND relation='logistics_parcel_config'::regclass AND mode='ShareLock' AND NOT granted",[reader.processID]);
   if(r.rows.length){waiting=true;break;}await new Promise(r=>setTimeout(r,10));
  }
  assert.equal(waiting,true);await writer.query('COMMIT');
  assert.equal((await pending).error?.code,'parcel_disabled');
 }finally{await finish(reader);await finish(writer);if(pending)await pending;}
 await put('enabled',true);
});
test('missing/malformed pricing, category and storage controls refuse new booking; existing valid lane and repair remain possible',async()=>{
 const denied=async()=>{const c=await begin();try{await assert.rejects(lockRead(c),{code:'parcel_config_unavailable'});}finally{await finish(c);}};
 await admin.query("DELETE FROM logistics_parcel_config WHERE key='insurance_rate_bps'");
 await denied();assert.equal((await put('insurance_rate_bps',300)).insurance_rate_bps,300); // admin may repair
 for(const [key,value,restore] of [['base_minor_usd','300',300],['driver_share_bps',10001,7000],['prohibited_categories',[null],parcels.DEFAULTS.prohibited_categories],['storage_hold_days',1,30]]){
  await update(key,value);await denied();await update(key,restore);
 }
 await assert.rejects(parcels.getConfig(app,{bookingService:'station_station',lockForBooking:true}),{code:'parcel_config_unavailable'});
});


async function parcelFixture(){
 const [sender,recipient,owner,a,b]=Array.from({length:5},()=>crypto.randomUUID());
 await admin.query('INSERT INTO users(id) VALUES($1),($2),($3)',[sender,recipient,owner]);
 await admin.query(`INSERT INTO credit_stations(id,owner_user_id,name,country_code,latitude,longitude,status)
  VALUES($1,$3,'Synthetic one','HT',18.5,-72.3,'active'),($2,$3,'Synthetic two','HT',18.6,-72.4,'active')`,[a,b,owner]);
 return {sender,recipient,a,b,input:{senderUserId:sender,recipientUserId:recipient,recipientName:'Synthetic recipient',
  originStationId:a,destStationId:b,serviceType:'station_station',weightGrams:1000,contentsCategory:'general',
  paymentMode:'prepaid_partner',partnerReference:'synthetic-unfunded',prohibitedAttested:true,currency:'USD',idempotencyKey:crypto.randomUUID()}};
}
const shipments=async f=>Number((await admin.query('SELECT count(*) FROM logistics_shipments WHERE sender_user_id=$1',[f.sender])).rows[0].count);
const waitBlocked=async writer=>{
 const start=Date.now();let blocked=false;
 while(!blocked&&Date.now()-start<800){
  blocked=(await admin.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) blocked",[writer.processID])).rows[0].blocked;
  if(!blocked)await new Promise(r=>setTimeout(r,5));
 }
 assert.ok(blocked,'expected actual independent booking backend blocked');
};
test('S07 actual plain quote requires active selected Stations; estimate without Station remains advisory',async()=>{
 const f=await parcelFixture();
 const estimate=await parcels.quote({serviceType:'station_station',weightGrams:1000},f.sender);
 assert.equal(estimate.distanceKnown,false);
 const q=await parcels.quote(f.input,f.sender);
 assert.equal(q.distanceKnown,true);
 assert.equal(q.stationQuoteRevision,undefined); // staged direct revision OFF
 await admin.query("UPDATE credit_stations SET status='suspended' WHERE id=$1",[f.b]);
 await assert.rejects(parcels.quote(f.input,f.sender),{code:'parcel_station_inactive'});
 await assert.rejects(parcels.createShipment(f.input),{code:'parcel_station_inactive'});
 assert.equal(await shipments(f),0);
 await admin.query("UPDATE credit_stations SET status='active' WHERE id=$1",[f.b]);
 const pending=await parcels.createShipment({...f.input,destStationId:f.a});
 assert.equal(pending.shipment.escrow_state,'pending_funding');assert.equal(pending.shipment.sender_paid_minor,0);
 const replay=await parcels.createShipment({...f.input,destStationId:f.a});
 assert.equal(replay.replayed,true);assert.equal(replay.shipment.id,pending.shipment.id);
 assert.equal(await shipments(f),1);
 assert.equal(Number((await admin.query("SELECT count(*) FROM logistics_custody_events WHERE shipment_id=$1 AND event_type='created'",[pending.shipment.id])).rows[0].count),1);
});
test('S07 writer-first Station suspension wins after exact booking row lock; no new shipment or value',async()=>{
 const f=await parcelFixture(),writer=await admin.connect();let pending;
 try{
  await writer.query('BEGIN');
  await writer.query("UPDATE credit_stations SET status='suspended' WHERE id=$1",[f.b]);
  pending=parcels.createShipment(f.input).then(value=>({value}),error=>({error}));
  await waitBlocked(writer);await writer.query('COMMIT');
  assert.equal((await pending).error?.code,'parcel_station_inactive');assert.equal(await shipments(f),0);
 }finally{await writer.query('ROLLBACK');if(pending)await pending;writer.release();}
});
test('S07 staged direct quote revision binds same current authenticated sender, station/config/FX facts under booking; existing OFF and replay unchanged',async()=>{
 const f=await parcelFixture();
 const activationPath=require.resolve('../security/parcelStationQuoteRevisionActivation');
 const servicePath=require.resolve('../services/oxsteedLogisticsService');
 assert.equal(require(activationPath).enabled,false);
 const activation=require.cache[activationPath],service=require.cache[servicePath];
 require.cache[activationPath]={id:activationPath,filename:activationPath,loaded:true,exports:Object.freeze({enabled:true})};
 delete require.cache[servicePath];const staged=require(servicePath);
 require.cache[activationPath]=activation;require.cache[servicePath]=service;
 const q=await staged.quote(f.input,f.sender);assert.match(q.stationQuoteRevision,/^[a-f0-9]{64}$/);
 await assert.rejects(staged.createShipment(f.input),{code:'parcel_quote_required'});
 await put('base_minor_usd',401);
 await assert.rejects(staged.createShipment({...f.input,stationQuoteRevision:q.stationQuoteRevision}),{code:'parcel_quote_changed'});
 assert.equal(await shipments(f),0);await put('base_minor_usd',300);
 const refreshed=await staged.quote(f.input,f.sender);
 await admin.query('UPDATE credit_stations SET latitude=latitude+0.001 WHERE id=$1',[f.b]);
 await assert.rejects(staged.createShipment({...f.input,stationQuoteRevision:refreshed.stationQuoteRevision}),{code:'parcel_quote_changed'});
 assert.equal(await shipments(f),0);
 const current=await staged.quote(f.input,f.sender);
 const created=await staged.createShipment({...f.input,stationQuoteRevision:current.stationQuoteRevision});
 assert.equal(created.shipment.escrow_state,'pending_funding');
 const replay=await staged.createShipment({...f.input,stationQuoteRevision:current.stationQuoteRevision});
 assert.equal(replay.replayed,true);assert.equal(replay.shipment.id,created.shipment.id);
 assert.equal(await shipments(f),1);
});
test('S07 booking reads committed FX revision before Station rows; same old-source ordinary quote cannot blindly reserve price',async()=>{
 const f=await parcelFixture();f.input.currency='HTG';
 await admin.query("INSERT INTO credit_station_fx_rates(base_currency,quote_currency,rate_micros,spread_bps) VALUES('USD','HTG',100000000,0) ON CONFLICT(base_currency,quote_currency) DO UPDATE SET rate_micros=100000000");
 const old=await parcels.quote(f.input,f.sender),writer=await admin.connect();let pending;
 try{
  await writer.query('BEGIN');await writer.query("UPDATE credit_station_fx_rates SET rate_micros=110000000 WHERE base_currency='USD' AND quote_currency='HTG'");
  pending=parcels.createShipment(f.input).then(value=>({value}),error=>({error}));
  await waitBlocked(writer);await writer.query('COMMIT');const r=await pending;
  assert.equal(r.error,undefined);assert.equal(r.value.quote.fxRateMicros,110000000);
  assert.notEqual(r.value.quote.totalMinor,old.totalMinor);assert.equal(r.value.shipment.escrow_state,'pending_funding');
  assert.equal(await shipments(f),1);
 }finally{await writer.query('ROLLBACK');if(pending)await pending;writer.release();}
});
test('S07 actual mounted /api/parcels quote and shipment handlers refuse suspended destination; authenticated sender cannot be forged',async()=>{
 const f=await parcelFixture();
 const {mountStationEligibility}=require('./stationEligibilityRouterFixture.cjs');
 const http=mountStationEligibility('oxsteedLogistics','/api/parcels',f.sender,{'../services/oxsteedLogisticsService':parcels});
 await admin.query("UPDATE credit_stations SET status='suspended' WHERE id=$1",[f.b]);
 const quote=await http.post('/api/parcels/quote').send(f.input);
 assert.equal(quote.status,409);assert.equal(quote.body.code,'parcel_station_inactive');
 const blocked=await http.post('/api/parcels/shipments').send(f.input);
 assert.equal(blocked.status,409);assert.equal(blocked.body.code,'parcel_station_inactive');assert.equal(await shipments(f),0);
 await admin.query("UPDATE credit_stations SET status='active' WHERE id=$1",[f.b]);
 const accepted=await http.post('/api/parcels/shipments').send({...f.input,senderUserId:f.recipient});
 assert.equal(accepted.status,201);assert.equal(await shipments(f),1);assert.equal(accepted.body.shipment.escrow_state,'pending_funding');
});
