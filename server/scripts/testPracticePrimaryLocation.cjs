'use strict';
// In-memory SQL rehearsal of the exact canonical default-store trigger from
// 963 + current launch gate + the original partial primary unique index.
// The actual full PG16 gate remains required.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {resolvePracticePrimaryLocation}=require('../practice/worldSeed');
const migration=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const A='89abcdef-0123-4567-89ab-cdef01234567',B='fedcba98-7654-4321-89ab-cdef02468135';

test('practice seed reuses canonical one-primary store without bypassing world or readiness', {skip:!process.env.PRACTICE_PGLITE_MODULE}, async()=>{
  const {PGlite}=require(process.env.PRACTICE_PGLITE_MODULE);
  const db=new PGlite();
  try{
    await db.exec(`CREATE TABLE food_restaurants(id bigint PRIMARY KEY,display_name text NOT NULL,
      address_street text,address_city text,address_state text,address_zip text,address_country text,
      latitude double precision,longitude double precision,timezone text,phone text,operating_hours jsonb);`);
    await db.exec(migration('319_restaurant_locations.sql'));
    await db.exec(`ALTER TABLE restaurant_locations ADD COLUMN practice_world_id uuid
        DEFAULT NULLIF(current_setting('app.practice_world_id',true),'')::uuid;
      CREATE TABLE restaurant_location_readiness(location_id bigint PRIMARY KEY,restaurant_id bigint,launched_at timestamptz);`);
    for(const table of ['food_orders','restaurant_pos_payments','restaurant_pos_shifts','restaurant_printer_jobs',
      'restaurant_inventory_items','restaurant_daily_counters'])await db.exec(`CREATE TABLE ${table}(restaurant_id bigint,location_id bigint)`);
    const old=migration('963_restaurant_store_menu.sql');
    const trigger=old.slice(old.indexOf('CREATE OR REPLACE FUNCTION restaurant_default_store_created()'),
      old.indexOf('-- F-02/F-17: store menu overrides'));
    assert.ok(trigger.includes('AFTER INSERT ON food_restaurants'));
    await db.exec(migration('20261215130000_restaurant_location_launch_gate.sql'));
    await db.exec(trigger);
    for(const [id,world] of [[101,A],[202,B]]){
      await db.query("SELECT set_config('app.practice_world_id',$1,false)",[world]);
      await db.query("INSERT INTO food_restaurants(id,display_name,address_country,timezone) VALUES($1,'Practice Sample Harbor Kitchen','US','America/Phoenix')",[id]);
      const first=await resolvePracticePrimaryLocation(db,id,world);
      assert.equal(await resolvePracticePrimaryLocation(db,id,world),first);
      const {rows}=await db.query('SELECT id,status,timezone,is_primary,practice_world_id FROM restaurant_locations WHERE restaurant_id=$1',[id]);
      assert.equal(rows.length,1);assert.equal(rows[0].id,first);
      assert.equal(rows[0].practice_world_id,world);assert.equal(rows[0].status,'paused');assert.equal(rows[0].timezone,'America/Phoenix');assert.equal(rows[0].is_primary,true);
      // Reproduce the original duplicate primary without changing uniqueness.
      await assert.rejects(db.query("INSERT INTO restaurant_locations(restaurant_id,name,is_primary,status) VALUES($1,'duplicate',TRUE,'active')",[id]),{code:'23505',constraint:'idx_restaurant_locations_one_primary'});
      // Existing launch gate keeps the automatically provisioned store paused.
      await assert.rejects(db.query("UPDATE restaurant_locations SET status='active' WHERE id=$1",[first]),{code:'23514'});
      assert.equal((await db.query('SELECT count(*)::int AS n FROM restaurant_location_readiness WHERE location_id=$1',[first])).rows[0].n,0);
      await assert.rejects(resolvePracticePrimaryLocation(db,id,world===A?B:A),/canonical primary location is unavailable/);
    }
    await assert.rejects(resolvePracticePrimaryLocation(db,999,A),/canonical primary location is unavailable/);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM restaurant_locations')).rows[0].n,2);
  }finally{await db.close();}
});
