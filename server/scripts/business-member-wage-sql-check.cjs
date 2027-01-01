'use strict';
// Disposable in-memory PostgreSQL-compatible fixture only. Actual extracted
// wage DDL, new migration, shift-version SQL and team membership helper.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002',C='00000000-0000-4000-8000-000000000003',D='00000000-0000-4000-8000-000000000004';
const id='9007199254740993',pending='9007199254740994';
const env={OXSTEED_KEK:'31'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));Object.assign(process.env,env);
const actual=require('../security/businessMemberWageActivation');assert.deepEqual(actual,{dualWrite:false,strictRead:false});
// Source gate mock is fixture-only; exact runtime source remains hard OFF.
const activation=require.resolve('../security/businessMemberWageActivation');
require.cache[activation]={id:activation,filename:activation,loaded:true,exports:Object.freeze({dualWrite:true,strictRead:true})};
const ownerActivation=require.resolve('../security/businessMemberWageMaintenanceActivation');
assert.deepEqual(require(ownerActivation),{ownerMaintenance:false});
require.cache[ownerActivation]={id:ownerActivation,filename:ownerActivation,loaded:true,exports:Object.freeze({ownerMaintenance:true})};
const wage=require('../security/businessMemberWage'),maintenance=require('../security/businessMemberWageMaintenance'),team=require('../services/team/membership');
const read=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
const pick=(sql,regex)=>{const m=sql.match(regex);assert(m);return m[0];};
(async()=>{
 const pg=new PGlite();
 try{
  const db={query:async(sql,args=[])=>{const r=await pg.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};}};
  await pg.exec('CREATE TABLE users(id UUID PRIMARY KEY); CREATE TABLE businesses(id INTEGER PRIMARY KEY); CREATE TABLE career_offers(id BIGINT PRIMARY KEY); INSERT INTO businesses VALUES(7),(8);');
  for(const user of [A,B,C,D])await db.query('INSERT INTO users VALUES($1)',[user]);
  await pg.exec(read('062_business_members.sql'));
  const staff=read('946_staff_invites_onboarding.sql'),rates=read('951_restaurant_payroll_tips_labor.sql');
  await pg.exec(pick(staff,/ALTER TABLE business_members\s+ADD COLUMN IF NOT EXISTS job_role[\s\S]*?ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;/));
  await pg.exec(pick(rates,/ALTER TABLE business_members\s+ADD COLUMN IF NOT EXISTS hourly_wage_cents INTEGER;[\s\S]*?END \$\$;/));
  await pg.exec(pick(read('20261026170700_careers_team_links.sql'),/ALTER TABLE business_members\s+ADD COLUMN IF NOT EXISTS employment_basis[\s\S]*?career_offer_id BIGINT[^;]*;/));
  await pg.exec("ALTER TABLE business_members ADD COLUMN role_updated_at TIMESTAMP DEFAULT NOW(), ADD COLUMN role_updated_by UUID; CREATE TABLE staff_offboarding_records(id BIGSERIAL PRIMARY KEY,business_id INTEGER,user_id UUID,removed_at TIMESTAMPTZ,rehired_at TIMESTAMPTZ,rehire_eligible BOOLEAN,rehire_note_code TEXT,rehired_membership_id BIGINT);");
  const migration=read('20261227040200_business_member_wage_encryption.sql');await pg.exec(migration);await pg.exec(migration);
  await db.query("SELECT setval(pg_get_serial_sequence('business_members','id'),9007199254741000)");
  await db.query("INSERT INTO business_members(id,business_id,owner_id,member_id,role,invite_email,status,hourly_wage_cents,pay_rate_cents,pay_rate_period) VALUES($1,7,$3,$4,'representative','a@fixture.invalid','active',0,1900,'hour'),($2,7,$3,$5,'representative','b@fixture.invalid','pending',NULL,2200,'hour')",[id,pending,A,B,C]);
  await assert.rejects(db.query('UPDATE business_members SET hourly_wage_cents=-1 WHERE id=$1',[id]));
  assert.equal((await maintenance.maintain(db,{mode:'dry-run'})).before,2);
  assert.equal((await maintenance.maintain(db,{mode:'apply',env,batchSize:1,maxBatches:5})).converted,2);
  let proof=await maintenance.verify(db,{env});assert.equal(proof.zeroMemberWageCoverageDebt,true);assert.equal(proof.authenticatedNulls,1);
  const ratesBefore=(await db.query('SELECT id::text AS id,hourly_wage_cents,pay_rate_cents,role_updated_at FROM business_members ORDER BY id')).rows;
  assert.equal(ratesBefore[0].hourly_wage_cents,0);
  // Real canonical team pending activation preserves COALESCE semantics.
  await pg.exec('BEGIN');
  const activated=await team.activateHireMembership(db,{businessId:7,ownerId:A,userId:C,email:'b@fixture.invalid',role:'representative',actorRole:'owner',payRateCents:3000,payRatePeriod:'week',grantedBy:A});
  await pg.exec('COMMIT');
  assert.equal(String(activated.member.id),pending);
  let source=await wage.lockedSource(db,pending,7);
  assert.deepEqual(wage.readStrict(source,env),{hourly_wage_cents:null,pay_rate_cents:3000});
  // Actual new hire writer obtains exact returned ID and authenticated null/0.
  await pg.exec('BEGIN');
  const added=await team.activateHireMembership(db,{businessId:8,ownerId:A,userId:D,email:'c@fixture.invalid',role:'representative',actorRole:'owner',payRateCents:0,payRatePeriod:'hour',grantedBy:A});
  await pg.exec('COMMIT');
  assert(BigInt(added.member.id)>9007199254740991n);
  source=await wage.lockedSource(db,added.member.id,8);
  assert.deepEqual(wage.readStrict(source,env),{hourly_wage_cents:null,pay_rate_cents:0});
  assert.throws(()=>wage.readStrict({...source,business_id:7},env));
  // Default-null insert helper protects nulls and keeps same transactional
  // semantics as other invite/access-code routes.
  await pg.exec('BEGIN');
  const {rows:[n]}=await db.query("INSERT INTO business_members(business_id,owner_id,member_id,role,invite_email,status) VALUES(8,$1,$2,'representative','d@fixture.invalid','pending') RETURNING id",[A,B]);
  await wage.writeActual(db,n.id,8,env);await pg.exec('COMMIT');
  assert.deepEqual(wage.readStrict(await wage.lockedSource(db,n.id,8),env),{hourly_wage_cents:null,pay_rate_cents:null});
  // Strict copy from historical tenure uses decrypt + compare and new row ID.
  await db.query("UPDATE business_members SET status='revoked' WHERE id=$1",[id]);
  await pg.exec('BEGIN');const pay=await wage.validateLockedPrior(db,id,7,env);
  const {rows:[copy]}=await db.query("INSERT INTO business_members(business_id,owner_id,member_id,role,invite_email,status,hourly_wage_cents,pay_rate_cents,pay_rate_period) VALUES(7,$1,$2,'representative','a@fixture.invalid','active',$3,$4,'hour') RETURNING id",[A,B,pay.hourly_wage_cents,pay.pay_rate_cents]);
  await wage.writeActual(db,copy.id,7,env);await pg.exec('COMMIT');
  assert.notEqual(String(copy.id),id);
  const copied=await wage.lockedSource(db,copy.id,7);
  assert.deepEqual(wage.readStrict(copied,env),{hourly_wage_cents:0,pay_rate_cents:1900});
  // Exact unchanged published-shift trigger and rate precedence.
  await pg.exec(`CREATE TABLE food_restaurants(id BIGINT PRIMARY KEY,currency_code TEXT);
  CREATE TABLE restaurant_locations(id BIGINT PRIMARY KEY,restaurant_id BIGINT,currency_code TEXT);
  CREATE TABLE restaurant_location_memberships(membership_id BIGINT,restaurant_id BIGINT,location_id BIGINT,status TEXT,pay_rate_cents INTEGER,pay_rate_period TEXT);
  CREATE TABLE restaurant_labor_jurisdictions(restaurant_id BIGINT,location_id BIGINT,is_active BOOLEAN,jurisdiction_code TEXT,weekly_overtime_hours NUMERIC,daily_overtime_hours NUMERIC,daily_doubletime_hours NUMERIC,min_rest_between_shifts_hours NUMERIC,meal_break_after_minutes INTEGER,meal_break_duration_minutes INTEGER,schedule_notice_hours NUMERIC);
  CREATE TABLE restaurant_labor_policies(restaurant_id BIGINT,overtime_threshold_hours NUMERIC,overtime_multiplier_bps INTEGER,doubletime_multiplier_bps INTEGER,break_after_minutes INTEGER,break_duration_minutes INTEGER);
  CREATE TABLE restaurant_location_labor_policies(LIKE restaurant_labor_policies INCLUDING ALL,location_id BIGINT);
  CREATE TABLE business_staff_shifts(id BIGINT PRIMARY KEY,business_id INTEGER,restaurant_id BIGINT,location_id BIGINT,user_id UUID,shift_date DATE,start_time TIME,end_time TIME,role_label VARCHAR(100),published_at TIMESTAMPTZ,cancelled_at TIMESTAMPTZ);
  CREATE TABLE business_staff_shift_acknowledgements(id BIGINT PRIMARY KEY);
  INSERT INTO food_restaurants VALUES(1,'USD');INSERT INTO restaurant_locations VALUES(1,1,'USD');`);
  await pg.exec(read('20261222210000_portal_schedule_versions.sql'));
  await db.query("INSERT INTO restaurant_location_memberships VALUES($1,1,1,'active',2800,'hour')",[copy.id]);
  await db.query("INSERT INTO business_staff_shifts VALUES(1,7,1,1,$1,'2026-12-27','08:00','12:00','fixture',NOW(),NULL)",[B]);
  await db.query('UPDATE restaurant_location_memberships SET pay_rate_cents=NULL WHERE membership_id=$1',[copy.id]);
  await pg.exec("UPDATE business_staff_shifts SET end_time='13:00' WHERE id=1");
  await db.query('UPDATE business_members SET hourly_wage_cents=NULL WHERE id=$1',[copy.id]);
  await pg.exec("UPDATE business_staff_shifts SET end_time='14:00' WHERE id=1");
  const versions=(await db.query('SELECT version_number,hourly_wage_cents,currency_code FROM business_staff_shift_versions ORDER BY version_number')).rows;
  assert.deepEqual(versions,[{version_number:1,hourly_wage_cents:2800,currency_code:'USD'},{version_number:2,hourly_wage_cents:0,currency_code:'USD'},{version_number:3,hourly_wage_cents:1900,currency_code:'USD'}]);
  await assert.rejects(db.query('UPDATE business_staff_shift_versions SET hourly_wage_cents=999 WHERE version_number=1'));
  // Legacy update clears derived only, no timestamp or unrelated fields;
  // CAS sees changed source and refuses installing a stale ciphertext.
  assert.equal((await maintenance.verify(db,{env})).missing,1);
  let raced=false;
  const racing={query:async(sql,p)=>{
    if(!raced&&sql.startsWith('INSERT INTO public.business_member_wage_private')){
      raced=true;await db.query('UPDATE business_members SET pay_rate_cents=2000 WHERE id=$1',[copy.id]);
    }
    return db.query(sql,p);
  }};
  const cas=await maintenance.maintain(racing,{mode:'apply',env});assert.equal(cas.concurrent,1);
  assert.equal((await maintenance.maintain(db,{mode:'apply',env})).converted,1);
  assert.deepEqual(wage.readStrict(await wage.lockedSource(db,copy.id,7),env),{hourly_wage_cents:null,pay_rate_cents:2000});
  // Mutating owner/editor is not a new tenant or wage; sidecar remains valid.
  await db.query('UPDATE business_members SET owner_id=$2 WHERE id=$1',[copy.id,C]);
  assert.equal((await maintenance.verify(db,{env})).zeroMemberWageCoverageDebt,true);
  // Corrupt prior refuses rate replacement, transaction rolls back.
  await db.query("UPDATE business_member_wage_private SET pay_rate_cents_encrypted='bad' WHERE membership_id=$1",[pending]);
  const original=(await db.query('SELECT pay_rate_cents FROM business_members WHERE id=$1',[pending])).rows;
  await pg.exec('BEGIN');await assert.rejects(wage.validateLockedPrior(db,pending,7,env));await pg.exec('ROLLBACK');
  assert.deepEqual((await db.query('SELECT pay_rate_cents FROM business_members WHERE id=$1',[pending])).rows,original);
  assert.equal((await maintenance.verify(db,{env})).invalid,1);
  await db.query('DELETE FROM business_member_wage_private WHERE membership_id=$1',[pending]);await maintenance.maintain(db,{mode:'apply',env});
  assert.equal((await maintenance.verify(db,{env,batchSize:1,maxBatches:1})).complete,false);
  const previous=(await db.query('SELECT id::text AS id,hourly_wage_cents,pay_rate_cents,role_updated_at FROM business_members ORDER BY id')).rows;
  const next={OXSTEED_KEK:env.OXSTEED_KEK};
  next.OXSTEED_DEK_KEYRING=JSON.stringify([...generateExplicitKeyring({newKekHex:next.OXSTEED_KEK,version:'next'}),...JSON.parse(env.OXSTEED_DEK_KEYRING).map(k=>({...k,status:'retired'}))]);
  const rotated=await maintenance.maintain(db,{mode:'rotate',env:next});assert.equal(rotated.converted,previous.length);
  proof=await maintenance.verify(db,{env:next});assert.equal(proof.zeroMemberWageCoverageDebt,true);assert.equal(proof.zeroRetiredMemberWageCiphertexts,true);
  assert.deepEqual((await db.query('SELECT id::text AS id,hourly_wage_cents,pay_rate_cents,role_updated_at FROM business_members ORDER BY id')).rows,previous);
  await db.query('DELETE FROM business_members WHERE id=$1',[n.id]);
  assert.equal((await db.query('SELECT membership_id FROM business_member_wage_private WHERE membership_id=$1',[n.id])).rows.length,0);
  console.log('PASS actual wage schema/new migration twice, team staged insert/activation, null/zero/exact BIGINT/tenant, history copy new ID, unchanged actual shift snapshot precedence and immutability, CAS, rollback, rotation, timestamp and FK scope');
 }finally{await pg.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
