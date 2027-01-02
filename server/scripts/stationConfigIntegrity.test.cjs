'use strict';
const { test,before,after }=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const crypto=require('node:crypto');
const {Pool}=require('pg');
const socket=process.env.STATION_CONFIG_TEST_SOCKET;
assert.equal(process.env.NODE_ENV,'test');
assert.match(socket||'',/^\/tmp\/oxsteed-station-config\.[a-zA-Z0-9]+$/);
const admin=new Pool({host:socket,port:5432,user:'synthetic',database:'postgres',max:2});
const app=new Pool({host:socket,port:5432,user:'config_app_fixture',database:'postgres',max:5,lock_timeout:1000});
const dbFile=require.resolve('../db');
require.cache[dbFile]={id:dbFile,filename:dbFile,loaded:true,exports:app};
const cashback=require('../services/creditCashbackService');
const stations=require('../services/creditStationsService');
const read=(name)=>fs.readFileSync(require.resolve('../migrations/'+name+'.sql'),'utf8');
const initial=read('20261215230000_credit_cashback_stations');
const seedSql=source=>source.match(/INSERT INTO credit_cashback_config \(key, value\) VALUES[\s\S]*?ON CONFLICT \(key\) DO NOTHING;/)[0];
const put=(key,value)=>cashback.setConfig({key,value,actorUserId:null});
const update=(key,value)=>admin.query('UPDATE credit_cashback_config SET value=$2::jsonb WHERE key=$1',[key,JSON.stringify(value)]);
async function begin(){
 const c=await app.connect();await c.query('BEGIN');return c;
}
async function finish(c){
 try{await c.query('ROLLBACK');}finally{c.release();}
}
before(async()=>{
 // The exact table and migration seed rows; no wallet/journal tables even
 // exist. Match the ordinary app pool's necessary config DML privileges
 // (SELECT + INSERT + UPDATE for its existing setConfig UPSERT), without
 // owner, superuser, DELETE, TRUNCATE or a newly granted production role.
 await admin.query('CREATE TABLE users(id uuid PRIMARY KEY);'+initial.match(/CREATE TABLE IF NOT EXISTS credit_cashback_config \([\s\S]*?\n\);/)[0]);
 for(const s of [initial,read('20261216020000_credit_cashback_stations_fix_round'),
   read('20261216160000_credit_stations_followups'),read('20261216180000_credit_stations_wash_and_float_liability')])await admin.query(seedSql(s));
 await admin.query('CREATE ROLE config_app_fixture LOGIN; GRANT USAGE ON SCHEMA public TO config_app_fixture; GRANT SELECT,INSERT,UPDATE ON credit_cashback_config TO config_app_fixture');
 // Exact existing preparatory Station schema, no wallet/journal/provider.
 const tableOf=name=>initial.match(new RegExp('CREATE TABLE IF NOT EXISTS '+name+' \\([\\s\\S]*?\\n\\);'))[0];
 for(const name of ['credit_stations','credit_station_inventory','credit_station_sessions','credit_station_reservations'])await admin.query(tableOf(name));
 await admin.query('GRANT SELECT ON users TO config_app_fixture; GRANT SELECT,UPDATE ON credit_stations TO config_app_fixture; GRANT SELECT,INSERT,UPDATE ON credit_station_inventory,credit_station_sessions,credit_station_reservations TO config_app_fixture');

});
after(async()=>{await app.end();await admin.end();});

test('old FOR SHARE row locking permits the first per-currency override UPSERT from the same ordinary app role',async()=>{
 const c=await begin();
 try{
   assert.deepEqual((await c.query('SELECT current_user,has_table_privilege(current_user,\'credit_cashback_config\',\'SELECT,INSERT,UPDATE\') AS dml,has_table_privilege(current_user,\'credit_cashback_config\',\'DELETE\') AS del')).rows[0],
     {current_user:'config_app_fixture',dml:true,del:false});
   const {rows}=await c.query('SELECT key,value FROM credit_cashback_config ORDER BY key FOR SHARE');
   assert.equal(rows.some(x=>x.key==='station_aml_daily_caps_minor'),false);
   // Same unchanged application setter as an old binary: no cooperative
   // advisory lock. Existing seeded rows are locked, this absent key is not.
   const stored=await put('station_aml_daily_caps_minor',{HTG:100});
   assert.deepEqual(stored.station_aml_daily_caps_minor,{HTG:100});
   assert.equal(rows.some(x=>x.key==='station_aml_daily_caps_minor'),false);
 }finally{await finish(c);}
 await admin.query("DELETE FROM credit_cashback_config WHERE key='station_aml_daily_caps_minor'");
});

test('fresh transaction-wide config lock excludes new and existing UPSERTs; concurrent confirmation readers and ordinary readers coexist',async()=>{
 const c1=await begin(),c2=await begin();
 try{
   const a=await cashback.assertEnabled(c1,{lockForConfirmation:true});
   const b=await cashback.assertEnabled(c2,{lockForConfirmation:true});
   assert.equal(a.station_aml_daily_cap_minor,500000);
   assert.equal(a.station_aml_daily_caps_minor,null);
   assert.deepEqual(a,b);
   assert.deepEqual(await cashback.getConfig(),a); // ordinary app pool SELECT does not wait
   const locks=(await admin.query(`SELECT pid,mode,granted FROM pg_locks WHERE relation='credit_cashback_config'::regclass
     AND pid=ANY($1::int[]) AND mode='ShareLock' ORDER BY pid`,[[c1.processID,c2.processID]])).rows;
   assert.equal(locks.length,2);assert.ok(locks.every(x=>x.granted));
   await assert.rejects(put('station_aml_daily_caps_minor',{HTG:100}),{code:'55P03'});
   await assert.rejects(put('station_customer_daily_cap_minor',100),{code:'55P03'});
   // A raw legacy SQL writer is fenced too, without knowing the helper.
   await assert.rejects(app.query("INSERT INTO credit_cashback_config(key,value) VALUES('station_pin_web_daily_caps_minor','{\"HTG\":100}'::jsonb)"),{code:'55P03'});
   await c1.query('COMMIT');
   // The other confirmation still holds the gate.
   await assert.rejects(put('station_customer_daily_cap_minor',100),{code:'55P03'});
   await c2.query('COMMIT');
 }finally{await finish(c2);await finish(c1);}
 const inserted=await put('station_aml_daily_caps_minor',{HTG:100});
 assert.deepEqual(inserted.station_aml_daily_caps_minor,{HTG:100});
 assert.equal((await put('station_customer_daily_cap_minor',100)).station_customer_daily_cap_minor,100);
 await admin.query("DELETE FROM credit_cashback_config WHERE key='station_aml_daily_caps_minor'");
 await put('station_customer_daily_cap_minor',200000);
});

test('writer already holding ROW EXCLUSIVE commits first, then locked confirmation reads the new explicit pause without a deadlock',async()=>{
 const writer=await begin(),reader=await begin();
 let pending;
 try{
   await writer.query("UPDATE credit_cashback_config SET value=false::text::jsonb WHERE key='enabled'");
   await reader.query("SET LOCAL lock_timeout='3s'");
   pending=cashback.assertEnabled(reader,{lockForConfirmation:true}).then(v=>({value:v}),error=>({error}));
   let waited=false;
   const deadline=Date.now()+1200;
   while(Date.now()<deadline){
     const {rows}=await admin.query(`SELECT 1 FROM pg_locks WHERE pid=$1 AND relation='credit_cashback_config'::regclass
       AND mode='ShareLock' AND NOT granted`,[reader.processID]);
     if(rows.length){waited=true;break;}
     await new Promise(r=>setTimeout(r,10));
   }
   assert.equal(waited,true);
   await writer.query('COMMIT');
   assert.equal((await pending).error?.code,'bonus_disabled');
 }finally{await finish(reader);await finish(writer);if(pending)await pending;}
 await put('enabled',true);
});

test('missing master, malformed stored cap, missing seeded control, and lock/read errors fail closed; optional maps and explicit pause retain semantics',async()=>{
 const rejectLocked=async()=>{
   const c=await begin();
   try{await assert.rejects(cashback.assertEnabled(c,{lockForConfirmation:true}),{status:503,code:'bonus_config_unavailable'});}
   finally{await finish(c);}
 };
 await admin.query("DELETE FROM credit_cashback_config WHERE key='enabled'");
 await assert.rejects(cashback.getConfig(),{status:503,code:'bonus_config_unavailable'});
 await rejectLocked();
 await admin.query("INSERT INTO credit_cashback_config(key,value) VALUES('enabled','true')");
 for(const [key,value,restore] of [
   ['enabled','true',true],
   ['station_aml_daily_cap_minor','500000',500000],
   ['station_provisional_caps_minor',[],{HTG:1500000}],
   ['station_tier_daily_caps_minor',{starter:'200000'},{starter:200000,station:2000000,master:10000000}],
 ]){
   await update(key,value);
   await assert.rejects(cashback.getConfig(),{status:503,code:'bonus_config_unavailable'});
   await rejectLocked();
   await update(key,restore);
 }
 await admin.query("INSERT INTO credit_cashback_config(key,value) VALUES('station_aml_daily_caps_minor','{\"HTG\":\"100\"}')");
 await rejectLocked();
 await admin.query("DELETE FROM credit_cashback_config WHERE key='station_aml_daily_caps_minor'");
 await admin.query("DELETE FROM credit_cashback_config WHERE key='station_aml_daily_cap_minor'");
 // Ordinary non-confirming read retains the documented defaults; actual
 // confirmation cannot proceed without the seeded base control.
 assert.equal((await cashback.getConfig()).enabled,true);
 await rejectLocked();
 await admin.query("INSERT INTO credit_cashback_config(key,value) VALUES('station_aml_daily_cap_minor','500000')");
 assert.equal((await cashback.getConfig()).station_aml_daily_caps_minor,null);
 await put('enabled',false);
 await assert.rejects(cashback.assertEnabled(),{status:503,code:'bonus_disabled'});
 await put('enabled',true);
 await assert.rejects(cashback.getConfig({query:async()=>{throw Error('database unavailable');}}),{status:503,code:'bonus_config_unavailable'});
 // A pool-level call has no transaction-spanning lock authority.
 await assert.rejects(cashback.assertEnabled(app,{lockForConfirmation:true}),{status:503,code:'bonus_config_unavailable'});
});


async function stationFixture(){
 const [owner,customer,station]=Array.from({length:3},()=>crypto.randomUUID());
 await admin.query('INSERT INTO users(id) VALUES($1),($2)',[owner,customer]);
 await admin.query("INSERT INTO credit_stations(id,owner_user_id,name,country_code,status) VALUES($1,$2,'Synthetic Station','HT','active')",[station,owner]);
 await admin.query("INSERT INTO credit_station_inventory(station_id,currency_code,balance_minor,reserved_minor) VALUES($1,'HTG',100000,0)",[station]);
 const start={stationId:station,kind:'cash_in',amountMinor:100,currencyCode:'HTG'};
 return {owner,customer,station,session:{...start,ownerUserId:owner},reservation:{...start,customerUserId:customer}};
}
async function counts(f){
 const {rows:[r]}=await admin.query(`SELECT (SELECT count(*) FROM credit_station_sessions WHERE station_id=$1)::int sessions,
  (SELECT count(*) FROM credit_station_reservations WHERE station_id=$1)::int reserves,
  (SELECT reserved_minor FROM credit_station_inventory WHERE station_id=$1 AND currency_code='HTG')::int reserved`,[f.station]);
 return r;
}
async function blockedBy(writer){
 const start=Date.now();let blocked=false;
 while(!blocked&&Date.now()-start<800){
  blocked=(await admin.query('SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) blocked',[writer.processID])).rows[0].blocked;
  if(!blocked)await new Promise(r=>setTimeout(r,5));
 }
 assert.ok(blocked,'actual new-work transaction must wait behind earlier writer');
}
test('S07 actual owner session and customer reserve retain their distinct scopes and no value movements',async()=>{
 const f=await stationFixture();
 await assert.rejects(stations.createSession({...f.session,ownerUserId:f.customer}),{code:'station_forbidden'});
 await assert.rejects(stations.reserve({...f.reservation,customerUserId:f.owner}),{code:'station_self_transaction'});
 const session=await stations.createSession(f.session);assert.equal(session.amountMinor,100);assert.equal(session.cashMinor,100);
 assert.equal(session.station.id,f.station);assert.equal(typeof session.consentToken,'string');
 const reserve=await stations.reserve(f.reservation);assert.equal(reserve.station_id,f.station);assert.equal(reserve.customer_user_id,f.customer);
 assert.deepEqual(await counts(f),{sessions:1,reserves:1,reserved:100});
 const row=(await admin.query("SELECT balance_minor FROM credit_station_inventory WHERE station_id=$1 AND currency_code='HTG'",[f.station])).rows[0];
 assert.equal(row.balance_minor,'100000');
});
test('S07 session/reservation lock complete current seeded policy before issuing new work',async()=>{
 const f=await stationFixture();
 const old=(await admin.query("SELECT value FROM credit_cashback_config WHERE key='station_customer_daily_cap_minor'")).rows[0].value;
 await admin.query("DELETE FROM credit_cashback_config WHERE key='station_customer_daily_cap_minor'");
 try{
  await assert.rejects(stations.createSession(f.session),{code:'bonus_config_unavailable'});
  await assert.rejects(stations.reserve(f.reservation),{code:'bonus_config_unavailable'});
  assert.deepEqual(await counts(f),{sessions:0,reserves:0,reserved:0});
 }finally{await put('station_customer_daily_cap_minor',old);}
});
test('S07 writer-first config pause defeats both new session and reservation after prior advisory read',async()=>{
 for(const kind of ['session','reservation']){
  const f=await stationFixture(),writer=await admin.connect();let pending;
  try{
   await writer.query('BEGIN');await writer.query("UPDATE credit_cashback_config SET value='false'::jsonb WHERE key='enabled'");
   pending=(kind==='session'?stations.createSession(f.session):stations.reserve(f.reservation)).then(value=>({value}),error=>({error}));
   await blockedBy(writer);await writer.query('COMMIT');assert.equal((await pending).error?.code,'bonus_disabled');
   assert.deepEqual(await counts(f),{sessions:0,reserves:0,reserved:0});
  }finally{await writer.query('ROLLBACK');if(pending)await pending;writer.release();await put('enabled',true);}
 }
});
test('S07 Station suspension/availability change wins against queued new owner session and customer reservation',async()=>{
 for(const kind of ['session','reservation']){
  const f=await stationFixture(),writer=await admin.connect();let pending;
  try{
   await writer.query('BEGIN');await writer.query("UPDATE credit_stations SET cash_in_available=false WHERE id=$1",[f.station]);
   pending=(kind==='session'?stations.createSession(f.session):stations.reserve(f.reservation)).then(value=>({value}),error=>({error}));
   await blockedBy(writer);await writer.query('COMMIT');assert.equal((await pending).error?.code,'station_kind_unavailable');
   assert.deepEqual(await counts(f),{sessions:0,reserves:0,reserved:0});
  }finally{await writer.query('ROLLBACK');if(pending)await pending;writer.release();}
 }
});
test('S07 actual mounted owner session and customer reservation handlers preserve actor boundary and locked pause',async()=>{
 const f=await stationFixture();
 const {mountStationEligibility}=require('./stationEligibilityRouterFixture.cjs');
 const fixture=(actor,impersonated=false)=>mountStationEligibility('creditCashbackStations','/api/credit-cashback',actor,{'../services/creditCashbackService':cashback,'../services/creditStationsService':stations},impersonated);
 const session='/api/credit-cashback/stations/'+f.station+'/sessions',reservation='/api/credit-cashback/stations/'+f.station+'/reserve';
 // The same mounted router now contains privileged settlement review routes.
 // A synthetic ordinary Station actor must be denied before touching any review service.
 const review='/api/credit-cashback/admin/retail-settlement-reviews';
 assert.equal((await fixture(f.owner).get(review)).status,403);
 assert.equal((await fixture(f.owner).post(review+'/'+f.station+'/propose').send({})).status,403);
 assert.equal((await fixture(f.owner).post(review+'/'+f.station+'/decide').send({})).status,403);
 const denied=await fixture(f.customer).post(session).send(f.session);assert.equal(denied.status,403);
 const impersonated=await fixture(f.owner,true).post(session).send(f.session);assert.equal(impersonated.status,403);assert.equal(impersonated.body.code,'impersonation_blocked');
 await put('enabled',false);
 try{
  const paused=await fixture(f.owner).post(session).send(f.session);assert.equal(paused.status,503);assert.equal(paused.body.code,'bonus_disabled');
  const held=await fixture(f.customer).post(reservation).send(f.reservation);assert.equal(held.status,503);assert.equal(held.body.code,'bonus_disabled');
  assert.deepEqual(await counts(f),{sessions:0,reserves:0,reserved:0});
 }finally{await put('enabled',true);}
 assert.equal((await fixture(f.owner).post(session).send(f.session)).status,201);
 assert.equal((await fixture(f.customer).post(reservation).send({...f.reservation,customerUserId:f.owner})).status,201);
 assert.equal(Number((await admin.query('SELECT count(*) FROM credit_station_reservations WHERE station_id=$1 AND customer_user_id=$2',[f.station,f.customer])).rows[0].count),1);
});
