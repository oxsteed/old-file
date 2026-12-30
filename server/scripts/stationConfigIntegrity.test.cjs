'use strict';
const { test,before,after }=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {Pool}=require('pg');
const socket=process.env.STATION_CONFIG_TEST_SOCKET;
assert.equal(process.env.NODE_ENV,'test');
assert.match(socket||'',/^\/tmp\/oxsteed-station-config\.[a-zA-Z0-9]+$/);
const admin=new Pool({host:socket,port:5432,user:'synthetic',database:'postgres',max:2});
const app=new Pool({host:socket,port:5432,user:'config_app_fixture',database:'postgres',max:5,lock_timeout:250});
const dbFile=require.resolve('../db');
require.cache[dbFile]={id:dbFile,filename:dbFile,loaded:true,exports:app};
const cashback=require('../services/creditCashbackService');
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
