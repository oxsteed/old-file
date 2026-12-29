'use strict';
const fs=require('node:fs'),path=require('node:path');
const {mockQuery}=require('./setup');
const stage=require('../security/shiftVersionWageProof');
const activation=require('../security/shiftVersionWageActivation');
const portal=require('../services/restaurantPortalSchedulePay');
const keyring=require('../utils/encryptionKeyring');
const PGLITE_MODULE=process.env.SHIFT_VERSION_WAGE_PGLITE_MODULE;
const owner='00000000-0000-4000-8000-000000000111',member='00000000-0000-4000-8000-000000000222',other='00000000-0000-4000-8000-000000000333';
const kek='71'.repeat(32),legacy='72'.repeat(32);
const fixture=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(fixture)};
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const migration='20261227055400_shift_version_wage_proof.sql';
const base={id:'9007199254740993',business_id:1,restaurant_id:'1',location_id:'2',shift_id:'9007199254740992',user_id:member,version_number:1,
  scopeMatched:true,source:'published',shift_date:'2026-12-27',start_time:'08:00:00',end_time:'12:00:00.123456',role_label:null,
  shift_fingerprint:'a'.repeat(64),currency_code:'HTG',jurisdiction_code:'CUSTOM',rule_snapshot:'{"weekly_overtime_hours": 40.00}',
  published_at:'1767225600.123456',cancelled_at:null,captured_at:'1767225600.123457',hourly_wage_cents:0};
test('proof-only hard blockers; no new source writer/read/activation or generic rotation',async()=>{
  expect(activation).toEqual({ownerMaintenance:false});expect(Object.isFrozen(activation)).toBe(true);expect(stage.activationReady()).toBe(false);
  const pool={connect:jest.fn()};for(const mode of ['verify','apply','rotate'])await expect(stage.runOwnerMaintenance({pool,mode})).rejects.toThrow();
  expect(pool.connect).not.toHaveBeenCalled();
  const sql=load(migration).replace(/^--.*$/gm,'');expect(sql).not.toMatch(/CREATE TRIGGER|UPDATE|ALTER TABLE public\.business_staff_shift_versions|DROP TRIGGER/i);
  const r=require('../security/dataClassificationRegistry.json');
  expect(r.tables['public.business_staff_shift_versions'].hourly_wage_cents[1]).toBe('plaintext-debt');
  expect(r.tables['public.business_shift_version_wage_private'].hourly_wage_cents_encrypted[1]).toBe('encrypted');
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(c=>c.table==='public.business_shift_version_wage_private')).toBe(false);
});
test.each([null,0,1900,2147483647])('exact nullable historical wage %j',hourly_wage_cents=>{
  const keys=stage.prepareKeys(env),row={...base,hourly_wage_cents};
  const cipher=stage.testOnly.encode(row,keys);expect(stage.testOnly.read(row,cipher,keys)).toMatchObject({value:hourly_wage_cents,current:true});
  for(const changed of [{id:'9007199254740992'},{business_id:2},{restaurant_id:'3'},{location_id:null},{shift_id:'1'},{user_id:other},
    {version_number:2},{source:'edited'},{shift_date:'2026-12-28'},{end_time:'12:00:00'},{role_label:''},{shift_fingerprint:'b'.repeat(64)},
    {currency_code:'USD'},{currency_code:null},{jurisdiction_code:null},{rule_snapshot:'{"weekly_overtime_hours": 40}'},
    {published_at:null},{captured_at:'1767225600.123458'},{scopeMatched:false}]){
    expect(()=>stage.testOnly.read({...row,...changed},cipher,keys)).toThrow();
  }
});
test('invalid amount or owner/context never guessed',()=>{
  const keys=stage.prepareKeys(env);
  for(const changed of [{hourly_wage_cents:'100'},{hourly_wage_cents:-1},{hourly_wage_cents:1.1},{hourly_wage_cents:-0},{user_id:null},
    {scopeMatched:false},{rule_snapshot:'x'.repeat(65537)},{source:'unknown'},{captured_at:null}]){
    expect(()=>stage.testOnly.encode({...base,...changed},keys)).toThrow();
  }
});
(PGLITE_MODULE?test:test.skip)('actual canonical immutable capture/backfill, exact store/business precedence, currency/rules and portal scope retained',async()=>{
  const {PGlite}=require(PGLITE_MODULE),pg=new PGlite();
  const client={query:(sql,args)=>pg.query(sql,args)};
  const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
  const ddl=(name,re)=>load(name).match(re)[0];
  try{
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE businesses(id integer PRIMARY KEY);CREATE TABLE business_time_off_requests(id bigint PRIMARY KEY,user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE)');
    await pg.query('INSERT INTO users VALUES($1),($2),($3)',[owner,member,other]);await pg.exec('INSERT INTO businesses VALUES(1),(2)');
    await pg.exec(load('062_business_members.sql'));
    await pg.exec(ddl('946_staff_invites_onboarding.sql',/ALTER TABLE business_members\s+ADD COLUMN IF NOT EXISTS pay_rate_cents INTEGER;/));
    await pg.exec(ddl('946_staff_invites_onboarding.sql',/ALTER TABLE business_members\s+ADD COLUMN IF NOT EXISTS pay_rate_period VARCHAR\(10\);/));
    await pg.exec(ddl('951_restaurant_payroll_tips_labor.sql',/ALTER TABLE business_members\s+ADD COLUMN IF NOT EXISTS hourly_wage_cents INTEGER;/));
    await pg.exec(ddl('305_oxsteed_food.sql',/CREATE TABLE IF NOT EXISTS food_restaurants[\s\S]*?;/));
    await pg.query("INSERT INTO food_restaurants(id,business_id,owner_user_id,display_name,currency_code) VALUES(1,1,$1,'Synthetic','USD')",[owner]);
    await pg.exec(load('319_restaurant_locations.sql'));
    await pg.exec(ddl('963_restaurant_store_menu.sql',/CREATE UNIQUE INDEX IF NOT EXISTS restaurant_locations_restaurant_id_id[\s\S]*?;/));
    await pg.exec(ddl('20261105183000_phase1_pay_correctness.sql',/ALTER TABLE restaurant_locations\s+ADD COLUMN IF NOT EXISTS currency_code[\s\S]*?;/));
    await pg.exec("INSERT INTO restaurant_locations(id,restaurant_id,name,currency_code,timezone) VALUES(1,1,'Fixture','USD','America/New_York')");
    await pg.query(`INSERT INTO business_members(id,business_id,owner_id,member_id,role,invite_email,status,hourly_wage_cents,pay_rate_cents,pay_rate_period)
      VALUES(1,1,$1,$2,'representative','fixture@example.invalid','active',0,1900,'hour'),(2,1,$1,$3,'representative','other@example.invalid','active',2200,NULL,NULL)`,[owner,member,other]);
    await pg.exec(load('968_restaurant_location_memberships.sql'));await pg.exec(load('99912_staff_per_store_pay_rates.sql'));
    await pg.exec("INSERT INTO restaurant_location_memberships(restaurant_id,location_id,membership_id,pay_rate_cents,pay_rate_period) VALUES(1,1,1,2800,'hour')");
    await pg.exec(load('238_staff_schedules.sql'));
    await pg.exec(ddl('951_restaurant_payroll_tips_labor.sql',/ALTER TABLE business_staff_shifts\s+ADD COLUMN IF NOT EXISTS restaurant_id[\s\S]*?;/));
    await pg.exec(ddl('994_restaurant_payroll_hosting_scope.sql',/ALTER TABLE business_staff_shifts ADD COLUMN IF NOT EXISTS location_id[\s\S]*?;/));
    await pg.exec(ddl('99906_staff_schedule_publishing_time_off.sql',/ALTER TABLE business_staff_shifts\s+ADD COLUMN IF NOT EXISTS published_at[\s\S]*?;/));
    await pg.exec(load('20261107140000_shifts_cancelled_at.sql'));
    await pg.exec('ALTER TABLE business_staff_shifts ALTER COLUMN user_id DROP NOT NULL; ALTER TABLE business_staff_shifts DROP CONSTRAINT business_staff_shifts_user_id_fkey; ALTER TABLE business_staff_shifts ADD CONSTRAINT business_staff_shifts_user_id_fkey FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE SET NULL');
    await pg.exec(ddl('970_restaurant_labor_compliance.sql',/CREATE TABLE IF NOT EXISTS restaurant_labor_policies[\s\S]*?;/));
    await pg.exec(ddl('99913_labor_jurisdiction_rules.sql',/CREATE TABLE IF NOT EXISTS restaurant_labor_jurisdictions[\s\S]*?;/));
    await pg.exec(ddl('20261105183000_phase1_pay_correctness.sql',/CREATE TABLE IF NOT EXISTS restaurant_location_labor_policies[\s\S]*?;/));
    await pg.exec(ddl('20261107043000_group5_pay_math_edges.sql',/ALTER TABLE restaurant_labor_policies\s+ADD COLUMN IF NOT EXISTS doubletime_multiplier_bps[\s\S]*?;/));
    await pg.exec(ddl('20261107043000_group5_pay_math_edges.sql',/ALTER TABLE restaurant_location_labor_policies\s+ADD COLUMN IF NOT EXISTS doubletime_multiplier_bps[\s\S]*?;/));
    await pg.exec(ddl('99994_staff_minor_profiles_schedule_changes.sql',/CREATE TABLE IF NOT EXISTS business_staff_schedule_changes[\s\S]*?;/));
    await pg.exec(load('20261219095300_portal_shift_acknowledgements.sql'));
    await pg.exec("INSERT INTO restaurant_labor_jurisdictions(restaurant_id,location_id,jurisdiction_code,weekly_overtime_hours) VALUES(1,1,'US-CA',40)");
    await pg.exec("INSERT INTO restaurant_location_labor_policies(restaurant_id,location_id,overtime_threshold_hours) VALUES(1,1,40)");
    // Existing published shift gets honest labeled backfill from actual trigger migration.
    await pg.query("INSERT INTO business_staff_shifts(id,business_id,user_id,restaurant_id,location_id,shift_date,start_time,end_time,role_label,published_at) VALUES(100,1,$1,1,1,$2,'08:00','12:00','fixture',NOW())",[member,day(1)]);
    await pg.exec(load('20261222210000_portal_schedule_versions.sql'));
    await pg.exec(load(migration));await pg.exec(load(migration));
    await pg.query("INSERT INTO business_staff_shifts(id,business_id,user_id,restaurant_id,location_id,shift_date,start_time,end_time,role_label,published_at) VALUES(101,1,$1,1,1,$2,'08:00','12:00','fixture',NOW())",[member,day(2)]);
    await pg.exec("UPDATE restaurant_location_memberships SET pay_rate_period='month' WHERE membership_id=1");
    await pg.exec("UPDATE restaurant_locations SET currency_code='HTG' WHERE id=1");
    await pg.exec("UPDATE restaurant_location_labor_policies SET overtime_threshold_hours=35 WHERE restaurant_id=1 AND location_id=1");
    await pg.exec("UPDATE business_staff_shifts SET end_time='13:00' WHERE id=101");
    await pg.exec("UPDATE business_members SET hourly_wage_cents=NULL WHERE id=1");
    await pg.exec("UPDATE business_staff_shifts SET end_time='14:00' WHERE id=101");
    const original=(await pg.query('SELECT * FROM business_staff_shift_versions ORDER BY id')).rows;
    expect(original.map(r=>({source:r.source,wage:r.hourly_wage_cents,currency:r.currency_code}))).toEqual([
      {source:'backfill',wage:2800,currency:'USD'},{source:'published',wage:2800,currency:'USD'},
      {source:'edited',wage:0,currency:'HTG'},{source:'edited',wage:1900,currency:'HTG'}]);
    expect(original[0].rule_snapshot).toEqual({});expect(original[1].rule_snapshot.overtime_threshold_hours).toBe(40);
    expect(original[2].rule_snapshot.overtime_threshold_hours).toBe(35);
    await expect(pg.query('UPDATE business_staff_shift_versions SET hourly_wage_cents=99 WHERE shift_id=101')).rejects.toThrow(/immutable/);
    expect(await stage.testOnly.verify(client,{env,maxRows:1})).toMatchObject({complete:false,coverageComplete:false,activationReady:false});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({missing:4,coverageComplete:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:4});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({coverageComplete:true,activationReady:false,authenticatedCurrent:4});
    expect((await pg.query('SELECT * FROM business_staff_shift_versions ORDER BY id')).rows).toEqual(original);
    // Actual employee own-schedule query: unchanged latest frozen amount and currency.
    mockQuery.mockImplementation(client.query);
    const own=await portal.getMySchedule({restaurant:{id:1,business_id:1},userId:member,locationIds:[1]});
    const ownLatest=own.shifts.find(s=>Number(s.id)===101);expect(ownLatest).toMatchObject({hourly_wage_cents:1900,currency_code:'HTG'});
    const notOwn=await portal.getMySchedule({restaurant:{id:1,business_id:1},userId:other,locationIds:[1]});expect(notOwn.shifts).toHaveLength(0);
    // Reassigning a current shift must not invalidate the prior assignee's exact historical wage proof.
    await pg.query('UPDATE business_staff_shifts SET user_id=$1 WHERE id=101',[other]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({missing:1,authenticatedCurrent:4,coverageComplete:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({coverageComplete:true,activationReady:false});
    const after=(await pg.query('SELECT * FROM business_staff_shift_versions ORDER BY id')).rows;
    expect(after.slice(0,4)).toEqual(original);expect(after[4]).toMatchObject({source:'reassigned',user_id:other,hourly_wage_cents:2200,currency_code:'HTG'});
    const scope=await portal.getMySchedule({restaurant:{id:1,business_id:1},userId:member,locationIds:[1]});expect(scope.shifts.some(s=>Number(s.id)===101)).toBe(false);
    const get=async id=>(await pg.query(`SELECT w.id::text AS id,w.business_id,w.restaurant_id::text AS restaurant_id,w.location_id::text AS location_id,
      w.shift_id::text AS shift_id,w.user_id::text AS user_id,w.version_number,w.hourly_wage_cents,w.source,w.shift_date::text AS shift_date,
      w.start_time::text AS start_time,w.end_time::text AS end_time,w.role_label,w.shift_fingerprint,w.currency_code,w.jurisdiction_code,w.rule_snapshot::text AS rule_snapshot,
      extract(epoch FROM w.published_at)::text AS published_at,extract(epoch FROM w.cancelled_at)::text AS cancelled_at,
      extract(epoch FROM w.captured_at)::text AS captured_at,TRUE AS "scopeMatched",p.hourly_wage_cents_encrypted FROM business_staff_shift_versions w
      LEFT JOIN business_shift_version_wage_private p ON p.version_id=w.id WHERE w.id=$1`,[id])).rows[0];
    const keys=stage.prepareKeys(env),old=await get(original[0].id);
    const ring={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};ring.activeByPurpose.set('payroll',keys.ring.keys.get('payroll-bootstrap-1'));
    const textFields=['source','shift_date','start_time','end_time','role_label','shift_fingerprint','currency_code','jurisdiction_code','rule_snapshot'];
    const retired=keyring._internals.encryptWithKeyring(ring,'shift-version-wage:v1:'+JSON.stringify(old.hourly_wage_cents),
      {purpose:'payroll',table:'business_shift_version_wage_private',column:'hourly_wage_cents_encrypted',
        rowId:JSON.stringify(['shift-version-wage-proof-v1',old.id,String(old.business_id),old.restaurant_id,old.location_id,old.shift_id,old.user_id,old.version_number,
          ['published_at','cancelled_at','captured_at'].map(k=>[k,'timestamptz-epoch',old[k]]),textFields.map(k=>[k,old[k]])])});
    await pg.query('UPDATE business_shift_version_wage_private SET hourly_wage_cents_encrypted=$1 WHERE version_id=$2',[retired,old.id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({authenticatedRetired:1,coverageComplete:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({changed:1});
    await pg.exec("SET TIME ZONE 'Asia/Tokyo'; SET DateStyle='German, DMY'");
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({coverageComplete:true,activationReady:false});
    await pg.exec("SET TIME ZONE 'UTC'; SET DateStyle='ISO, YMD'");
    // New publication without a known assignee creates real immutable ownerless NULL evidence; no guessed person.
    await pg.query("INSERT INTO business_staff_shifts(id,business_id,user_id,restaurant_id,location_id,shift_date,start_time,end_time,published_at) VALUES(102,1,NULL,1,1,$1,'08:00','12:00',NOW())",[day(3)]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({ownerless:1,coverageComplete:false,activationReady:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({invalid:1,changed:0});
    await pg.query('DELETE FROM business_staff_shifts WHERE id=100');
    expect((await pg.query('SELECT COUNT(*)::int AS n FROM business_shift_version_wage_private')).rows[0].n).toBe(4);
    // Source guard disabled means proof cannot claim historical readiness.
    await pg.exec('ALTER TABLE business_staff_shift_versions DISABLE TRIGGER trg_shift_versions_immutable');
    await expect(stage.testOnly.verify(client,{env})).rejects.toThrow();
    // Disposable fixture only: a same-name changed guard must also block proof.
    await pg.exec('ALTER TABLE business_staff_shift_versions ENABLE TRIGGER trg_shift_versions_immutable');
    await pg.exec('CREATE OR REPLACE FUNCTION reject_shift_version_update() RETURNS trigger AS $$ BEGIN RETURN NEW; END; $$ LANGUAGE plpgsql');
    await expect(stage.testOnly.verify(client,{env})).rejects.toThrow();
  }finally{await pg.close();}
},30000);
