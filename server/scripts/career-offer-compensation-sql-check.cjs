'use strict';
// Real PostgreSQL-compatible isolated in-memory fixture. Never uses DATABASE_URL.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'31'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));Object.assign(process.env,env);
const plug=(module,exports)=>{const filename=require.resolve(module);require.cache[filename]={id:filename,filename,loaded:true,exports};};
assert.deepEqual(require('../security/careerOfferCompensationActivation'),{dualWrite:false,strictRead:false,ownerMaintenance:false});
plug('../security/careerOfferCompensationActivation',Object.freeze({dualWrite:true,strictRead:true,ownerMaintenance:true}));
plug('../db',{query:async()=>{throw Error('Fixture forbids external db');}});
const notices=[];
plug('../services/careers/notify',{notifyApplicant:async(_db,_app,v)=>notices.push(v),notifyHiringTeam:async(_db,_app,v)=>notices.push(v),notifyUser:async()=>{},hiringWorkspaceUrl:()=>'/fixture'});
plug('../services/careers/ageGate',{assertAdult:async()=>{},isIdentityVerified:async()=>true});
plug('../services/careers/retention',{stampDecision:async()=>{},anonymizeApplication:async()=>{}});
const offer=require('../security/careerOfferCompensation'),maintenance=require('../security/careerOfferCompensationMaintenance'),offers=require('../services/careers/offers'),applications=require('../services/careers/applications');
const read=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
const pick=(sql,begin,end)=>{const i=sql.indexOf(begin),j=sql.indexOf(end,i);assert(i>=0&&j>i);return sql.slice(i,j);};
const A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002',C='00000000-0000-4000-8000-000000000003',id='9007199254740993',app='9007199254740995';
(async()=>{
 const pg=new PGlite();
 try{
  // PGlite returns native BIGINT in some versions; emulate the app's pg
  // default wire types (BIGINT and NUMERIC text) while leaving JSON numeric.
  const db={query:async(sql,args=[])=>{
    const r=await pg.query(sql,args);
    for(const row of r.rows)for(const f of r.fields||[])if([20,1700].includes(f.dataTypeID)&&row[f.name]!=null)row[f.name]=String(row[f.name]);
    return {...r,rowCount:r.affectedRows??r.rows.length};
  }};
  const tx=async fn=>{await pg.exec('BEGIN');try{const v=await fn();await pg.exec('COMMIT');return v;}catch(e){await pg.exec('ROLLBACK');throw e;}};
  await pg.exec('CREATE TABLE users(id UUID PRIMARY KEY); CREATE TABLE businesses(id INTEGER PRIMARY KEY,business_name TEXT); CREATE TABLE geo_postal_centroids(id INTEGER PRIMARY KEY); CREATE TABLE restaurant_locations(id BIGINT PRIMARY KEY,name TEXT);');
  for(const u of [A,B,C])await db.query('INSERT INTO users VALUES($1)',[u]);
  await pg.exec(read('531_career_hiring.sql'));
  const phase=read('20261026170000_careers_phase0_fixes.sql');
  await pg.exec(pick(phase,'ALTER TABLE career_openings','-- C-16'));
  await pg.exec(pick(phase,'ALTER TABLE career_applications','-- ── Guest apply'));
  await pg.exec('CREATE TABLE career_background_checks(id BIGSERIAL PRIMARY KEY,offer_id BIGINT,status TEXT,updated_at TIMESTAMPTZ); CREATE TABLE career_onboarding_runs(id BIGSERIAL PRIMARY KEY,application_id BIGINT);');
  const migration=read('20261227042000_career_offer_compensation_encryption.sql');await pg.exec(migration);await pg.exec(migration);
  await pg.exec(fs.readFileSync(path.join(__dirname,'../staging/career-offer-compensation-trigger/harden.sql'),'utf8'));
  await pg.exec("INSERT INTO career_openings(id,employer_type,slug,title,currency_code,compensation_min,compensation_max,compensation_period) VALUES(1,'platform','fixture','Synthetic','JPY',0,100,'hourly')");
  for(const [i,u,e] of [[app,A,'a'],['2',B,'b'],['3',C,'c']])await db.query("INSERT INTO career_applications(id,opening_id,user_id,applicant_email,first_name,last_name,stage) VALUES($1,1,$2,$3,'Synthetic','Fixture','offer')",[i,u,e+'@fixture.invalid']);
  // Real stored history deliberately has disagreeing mirrors, SQL null,
  // JSON null, missing, explicit null, and zero snapshot pay key.
  const fixtures=[
   [id,app,'123.45','12344','{"pay_cents":12300,"title":"Synthetic"}'],
   ['5','2',null,'0',null],
   ['6','2','0.00',null,'null'],
   ['7','2','9999999999.99','9223372036854775807','{"title":"Synthetic"}'],
   ['8','2','10.00','1000','{"pay_cents":null}'],
   ['9','2','10.00','1000','{"pay_cents":0}'],
  ];
  for(const [i,a,c,p,s] of fixtures)await db.query("INSERT INTO career_offers(id,application_id,title,currency_code,compensation,compensation_period,pay_cents,pay_period,status,accepted_terms_snapshot,created_by) VALUES($1,$2,'Synthetic','JPY',$3,'hourly',$4,'hourly','accepted',$5,$6)",[i,a,c,p,s,C]);
  assert.equal((await maintenance.maintain(db,{mode:'dry-run'})).before,6);
  assert.equal((await maintenance.maintain(db,{mode:'apply',env,batchSize:2,maxBatches:4})).converted,6);
  let proof=await maintenance.verify(db,{env});assert.equal(proof.zeroOfferCompensationCoverageDebt,true);assert.equal(proof.strictReadReady,false);assert.equal(proof.unsafeJsonPayRows,1);
  assert.deepEqual(proof.snapshotStates,{'sql-null':1,'json-null':1,missing:1,null:1,number:2});
  const rows=(await db.query(`SELECT ${offer.readProjection('of')} FROM career_offers of ${offer.join('of')} WHERE of.id=$1`,[id])).rows;
  assert.deepEqual(offer.hydrate(rows[0],{env}).accepted_terms_snapshot,{pay_cents:12300,title:'Synthetic'});
  assert.equal(offer.hydrate(rows[0],{env}).compensation,'123.45');assert.equal(offer.hydrate(rows[0],{env}).pay_cents,'12344');
  const candidate=await offers.offerForCandidate(db,{offerId:id,userId:A});
  assert.equal(candidate.compensation,'123.45');assert.equal(candidate.pay_cents,'12344');assert.equal(candidate.currency_code,'JPY');assert.equal(candidate.created_by,undefined);
  assert(!Object.keys(candidate).some(k=>k.includes('_encrypted')||k.startsWith('compensation_')&&k!=='compensation_period'));
  await assert.rejects(offers.offerForCandidate(db,{offerId:id,userId:B}),e=>e.statusCode===404||e.status===404);
  const mine=await applications.listMine(db,A);assert.equal(mine.length,1);assert.equal(mine[0].offers.length,1);assert.equal(mine[0].offers[0].pay_cents,12344);
  assert(!Object.keys(mine[0].offers[0]).some(k=>k.includes('_encrypted')||k.startsWith('__')));
  await assert.rejects(applications.listMine(db,B)); // Historical out-of-range JSON numeric is explicit readiness blocker.
  await db.query('DELETE FROM career_offers WHERE id=7');assert.equal((await maintenance.verify(db,{env})).strictReadReady,true);
  // Actual create and accept service calls with fixture-only notification
  // and identity dependencies, no provider and no external DB.
  const appShape={id:'3',stage:'offer',opening_period:'hourly',opening_title:'Synthetic',opening_currency:'JPY',employer_type:'platform',opening_location_ids:[],compensation_min:0,compensation_max:100,required_credentials:[],user_id:C,locale:'en'};
  await db.query("SELECT setval(pg_get_serial_sequence('career_offers','id'),9007199254741000)");
  const created=await tx(()=>offers.createOffer(db,{app:appShape,access:{kind:'platform'},actor:{id:A},body:{pay:'12.34',pay_period:'hourly',start_date:'2099-01-01'},settings:{}}));
  assert.equal(created.pay_cents,'1234');assert.equal(created.compensation,'12.34');assert(BigInt(created.id)>9007199254740991n);
  assert.deepEqual(offer.readStrict(await offer.lockedSource(db,created.id,'3'),env).snapshot_pay,{kind:'sql-null'});
  const before=notices.length;
  await assert.rejects(tx(()=>offers.decideOffer(db,{offerId:created.id,user:{id:B},decision:'accept'})),e=>e.statusCode===404||e.status===404);
  assert.equal(notices.length,before);
  // Corruption blocks authorized mutation before any status/snapshot or notification.
  const original=(await db.query('SELECT pay_cents_encrypted FROM career_offer_compensation_private WHERE offer_id=$1',[created.id])).rows[0];
  await db.query("UPDATE career_offer_compensation_private SET pay_cents_encrypted='v2.bad.bad.bad.bad' WHERE offer_id=$1",[created.id]);
  await assert.rejects(tx(()=>offers.decideOffer(db,{offerId:created.id,user:{id:C},decision:'accept'})));
  assert.equal((await db.query('SELECT status FROM career_offers WHERE id=$1',[created.id])).rows[0].status,'pending');assert.equal(notices.length,before);
  await db.query('UPDATE career_offer_compensation_private SET pay_cents_encrypted=$2 WHERE offer_id=$1',[created.id,original.pay_cents_encrypted]);
  const accepted=await tx(()=>offers.decideOffer(db,{offerId:created.id,user:{id:C},decision:'accept'}));
  assert.equal(accepted.offer.status,'accepted');assert.equal(accepted.offer.accepted_terms_snapshot.pay_cents,1234);assert.equal(accepted.offer.currency_code,'JPY');
  assert.deepEqual(offer.readStrict(await offer.lockedSource(db,created.id,'3'),env).snapshot_pay,{kind:'number',value:1234});
  // Legacy change invalidates only derived shadow; CAS refuses stale source.
  await db.query('UPDATE career_offers SET compensation=4.44 WHERE id=$1',[id]);
  assert.equal((await maintenance.verify(db,{env})).missing,1);
  let raced=false;
  const racing={query:async(sql,p)=>{
   if(!raced&&sql.startsWith('INSERT INTO public.career_offer_compensation_private')){raced=true;await db.query('SET LOCAL search_path=pg_catalog,public,pg_temp');await db.query('UPDATE career_offers SET compensation=5.55 WHERE id=$1',[id]);await db.query('SET LOCAL search_path=pg_catalog,pg_temp');}
   return db.query(sql,p);
  }};
  const cas=await maintenance.maintain(racing,{mode:'apply',env});assert.equal(cas.concurrent,1);
  assert.equal((await maintenance.maintain(db,{mode:'apply',env})).converted,1);
  assert.equal(offer.readStrict(await offer.lockedSource(db,id,app),env).compensation,'5.55');
  // Status-only update is not a compensation change.
  await db.query("UPDATE career_offers SET status='declined' WHERE id=$1",[id]);assert.equal((await maintenance.verify(db,{env})).missing,0);
  const previous=(await db.query('SELECT id::text,compensation::text,pay_cents::text,accepted_terms_snapshot::text,status FROM career_offers ORDER BY id')).rows;
  assert.equal((await maintenance.verify(db,{env,batchSize:1,maxBatches:1})).complete,false);
  const next={OXSTEED_KEK:env.OXSTEED_KEK};next.OXSTEED_DEK_KEYRING=JSON.stringify([...generateExplicitKeyring({newKekHex:next.OXSTEED_KEK,version:'next'}),...JSON.parse(env.OXSTEED_DEK_KEYRING).map(k=>({...k,status:'retired'}))]);
  assert.equal((await maintenance.maintain(db,{mode:'rotate',env:next})).converted,previous.length);
  proof=await maintenance.verify(db,{env:next});assert.equal(proof.zeroOfferCompensationCoverageDebt,true);assert.equal(proof.strictReadReady,true);assert.equal(proof.zeroRetiredOfferCompensationCiphertexts,true);
  assert.deepEqual((await db.query('SELECT id::text,compensation::text,pay_cents::text,accepted_terms_snapshot::text,status FROM career_offers ORDER BY id')).rows,previous);
  await db.query('DELETE FROM career_offers WHERE id=$1',[id]);assert.equal((await db.query('SELECT offer_id FROM career_offer_compensation_private WHERE offer_id=$1',[id])).rows.length,0);
  console.log('PASS actual 531+phase0 offer DDL and new migration twice; exact mirrors/nulls/BIGINT/JPY, approved candidate list/detail and foreign denial, actual create/accept, corruption rollback, CAS, bounded proof, rotation, FK');
 }finally{await pg.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
