'use strict';
const {test,before,after}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {Pool}=require('pg');
const socket=process.env.PARCEL_CONFIG_TEST_SOCKET;
assert.equal(process.env.NODE_ENV,'test');assert.match(socket||'',/^\/tmp\/oxsteed-parcel-config\.[a-zA-Z0-9]{8}$/);
const admin=new Pool({host:socket,port:5432,user:'synthetic',database:'postgres',max:2});
const app=new Pool({host:socket,port:5432,user:'parcel_config_app_fixture',database:'postgres',max:5,lock_timeout:250});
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
