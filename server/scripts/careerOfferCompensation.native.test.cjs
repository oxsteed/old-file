'use strict';
// Native PG16 socket-only restricted synthetic rehearsal. Never uses DATABASE_URL.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {test}=require('node:test'),os=require('node:os'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const bin=process.env.CAREER_OFFER_NATIVE_PG_BIN;
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'31'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));Object.assign(process.env,env);
const plug=(module,exports)=>{const filename=require.resolve(module);require.cache[filename]={id:filename,filename,loaded:true,exports};};
assert.deepEqual(require('../security/careerOfferCompensationActivation'),{dualWrite:false,strictRead:false,ownerMaintenance:false});
const offMaintenance=require('../security/careerOfferCompensationMaintenance');
const offOffer=require('../security/careerOfferCompensation');
test('literal OFF blocks DB and dedicated key cannot reuse old or bootstrap material',async()=>{
 let queries=0;const db={query(){queries++;throw Error('unexpected');}};
 await assert.rejects(offMaintenance.verify(db,{env}),/disabled/);
 for(const mode of ['dry-run','apply','rotate'])await assert.rejects(offMaintenance.maintain(db,{mode,env}),/disabled/);
 assert.equal(queries,0);assert.equal(offOffer.mode.columns('of'),'of.*');
 const ring=require('../utils/encryptionKeyring'),legacy='32'.repeat(32),bootstrap={...env,ENCRYPTION_KEY:legacy};
 bootstrap.OXSTEED_DEK_KEYRING=JSON.stringify(ring.generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:legacy,version:'sourceoff'}));
 assert(offOffer.requireKeys(bootstrap).activePayrollKeyId);
 const bad={...bootstrap,OXSTEED_DEK_KEYRING:JSON.stringify(JSON.parse(bootstrap.OXSTEED_DEK_KEYRING).map(r=>r.purpose==='payroll'&&r.status==='active'?{...r,wrapped:ring.wrapDek(Buffer.from(env.OXSTEED_KEK,'hex'),r.keyId,r.purpose,Buffer.from(legacy,'hex'))}:r))};
 assert.throws(()=>offOffer.requireKeys(bad));
});
delete require.cache[require.resolve('../security/careerOfferCompensation')];
delete require.cache[require.resolve('../security/careerOfferCompensationMaintenance')];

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
test('native bounded compensation writer/read/census with actual restricted logins',{skip:!bin,timeout:120000},async()=>{
 const {Client}=require('pg'),temp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'offer-proof-'))),dir=path.join(temp,'db'),port=crypto.randomInt(54000,59000),clients=[];
 fs.chmodSync(temp,0o700);let started=false;
 const run=(file,args)=>execFileSync(path.join(bin,file),args,{env:{PATH:'/usr/bin:/bin',LC_ALL:'C',HOME:temp},stdio:['ignore','pipe','pipe'],timeout:30000});
 const connect=async user=>{const c=new Client({host:temp,port,user,database:'postgres'});await c.connect();clients.push(c);return c;};
 try{
  run('initdb',['-D',dir,'-U','fixture_owner','-A','trust','--no-locale','--encoding=UTF8']);run('pg_ctl',['-D',dir,'-l',path.join(temp,'log'),'-o',`-h '' -k ${temp} -p ${port} -c max_connections=8 -c shared_buffers=16MB`,'-w','start']);started=true;
  const pg=await connect('fixture_owner');const {rows:[native]}=await pg.query("SELECT current_setting('server_version_num')::int version,current_setting('data_directory') directory,inet_server_addr() address");assert(native.version>=160000&&native.version<170000);assert.equal(fs.realpathSync(native.directory),fs.realpathSync(dir));assert.equal(native.address,null);
  let db={query:pg.query.bind(pg)};
  const tx=async fn=>{await db.query('BEGIN');try{const v=await fn();await db.query('COMMIT');return v;}catch(e){await db.query('ROLLBACK');throw e;}};
  await pg.query('CREATE TABLE users(id UUID PRIMARY KEY); CREATE TABLE businesses(id INTEGER PRIMARY KEY,business_name TEXT); CREATE TABLE geo_postal_centroids(id INTEGER PRIMARY KEY); CREATE TABLE restaurant_locations(id BIGINT PRIMARY KEY,name TEXT);');
  for(const u of [A,B,C])await db.query('INSERT INTO users VALUES($1)',[u]);
  await pg.query(read('531_career_hiring.sql'));
  const phase=read('20261026170000_careers_phase0_fixes.sql');
  await pg.query(pick(phase,'ALTER TABLE career_openings','-- C-16'));
  await pg.query(pick(phase,'ALTER TABLE career_applications','-- ── Guest apply'));
  // Current application list includes interview confirmation/room flags.
  // Exact landed interview table segment, unrelated availability excluded.
  await pg.query(pick(read('20261110150000_careers_marketplace.sql'),'ALTER TABLE career_interviews','-- Weekly availability'));
  await pg.query('CREATE TABLE career_background_checks(id BIGSERIAL PRIMARY KEY,offer_id BIGINT,status TEXT,updated_at TIMESTAMPTZ); CREATE TABLE career_onboarding_runs(id BIGSERIAL PRIMARY KEY,application_id BIGINT);');
  const migration=read('20261227042000_career_offer_compensation_encryption.sql');await pg.query(migration);await pg.query(migration);
  await pg.query("INSERT INTO career_openings(id,employer_type,slug,title,currency_code,compensation_min,compensation_max,compensation_period) VALUES(1,'platform','fixture','Synthetic','JPY',0,100,'hourly')");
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
  await pg.query(`CREATE ROLE fixture_app LOGIN NOSUPERUSER;CREATE ROLE fixture_verify LOGIN NOSUPERUSER;CREATE ROLE fixture_filtered LOGIN NOSUPERUSER;
    GRANT SELECT,INSERT,UPDATE,DELETE ON career_offers,career_offer_compensation_private TO fixture_app;
    GRANT SELECT,UPDATE ON career_applications TO fixture_app;GRANT SELECT ON career_openings,businesses,career_interviews,career_onboarding_runs,career_background_checks,restaurant_locations TO fixture_app;
    GRANT SELECT,INSERT ON career_application_events TO fixture_app;GRANT USAGE,SELECT,UPDATE ON SEQUENCE career_offers_id_seq,career_application_events_id_seq TO fixture_app;
    GRANT SELECT(id,application_id,compensation,pay_cents,accepted_terms_snapshot) ON career_offers TO fixture_verify,fixture_filtered;GRANT SELECT(offer_id,compensation_encrypted,pay_cents_encrypted,snapshot_pay_encrypted) ON career_offer_compensation_private TO fixture_verify,fixture_filtered;`);
  const appDb=await connect('fixture_app'),verifyDb=await connect('fixture_verify'),filteredDb=await connect('fixture_filtered'),racerDb=await connect('fixture_app');db={query:appDb.query.bind(appDb)};
  const verify=opts=>maintenance.verify({query:verifyDb.query.bind(verifyDb)},opts);
  assert.equal((await db.query('SELECT rolsuper FROM pg_roles WHERE rolname=current_user')).rows[0].rolsuper,false);
  assert.equal((await verifyDb.query('SELECT rolsuper FROM pg_roles WHERE rolname=current_user')).rows[0].rolsuper,false);
  await assert.rejects(verifyDb.query('UPDATE career_offers SET compensation=NULL'));
  await assert.rejects(verifyDb.query('SELECT created_by FROM career_offers'));
  // Existing deployed trigger's implicit search path is not sufficient
  // activation proof. Staged schema hardening is synthetic only.
  await assert.rejects(verify({env}),/verification unavailable/);
  const hardened=fs.readFileSync(path.join(__dirname,'../staging/career-offer-compensation-trigger/harden.sql'),'utf8');await pg.query(hardened);await pg.query(hardened);
  assert.equal((await maintenance.maintain(db,{mode:'dry-run'})).before,6);
  assert.equal((await maintenance.maintain(db,{mode:'apply',env,batchSize:2,maxBatches:4})).converted,6);
  let proof=await verify({env});assert.equal(proof.zeroOfferCompensationCoverageDebt,true);assert.equal(proof.strictReadReady,false);assert.equal(proof.unsafeJsonPayRows,1);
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
  await db.query('DELETE FROM career_offers WHERE id=7');assert.equal((await verify({env})).strictReadReady,true);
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
  // TEMP shadow cannot intercept invalidation after the staged fixed
  // search path; a different connection exercises old writer scope.
  await racerDb.query('CREATE TEMP TABLE career_offer_compensation_private(offer_id bigint);INSERT INTO career_offer_compensation_private VALUES(9007199254740993)');
  await racerDb.query('SET search_path=pg_temp,public,pg_catalog');
  await racerDb.query('UPDATE public.career_offers SET compensation=4.44 WHERE id=$1',[id]);
  assert.equal((await racerDb.query('SELECT count(*)::int n FROM pg_temp.career_offer_compensation_private')).rows[0].n,1);
  assert.equal((await pg.query('SELECT count(*)::int n FROM public.career_offer_compensation_private WHERE offer_id=$1',[id])).rows[0].n,0);
  await racerDb.query('DROP TABLE pg_temp.career_offer_compensation_private;RESET search_path');
  // Legacy change invalidates only derived shadow; CAS refuses stale source.
  assert.equal((await verify({env})).missing,1);
  let raced=false;
  const racing={query:async(sql,p)=>{
   if(!raced&&sql.startsWith('INSERT INTO public.career_offer_compensation_private')){raced=true;await racerDb.query('UPDATE career_offers SET compensation=5.55 WHERE id=$1',[id]);}
   return db.query(sql,p);
  }};
  const cas=await maintenance.maintain(racing,{mode:'apply',env});assert.equal(cas.concurrent,1);
  assert.equal((await maintenance.maintain(db,{mode:'apply',env})).converted,1);
  assert.equal(offer.readStrict(await offer.lockedSource(db,id,app),env).compensation,'5.55');
  // Status-only update is not a compensation change.
  await db.query("UPDATE career_offers SET status='declined' WHERE id=$1",[id]);assert.equal((await verify({env})).missing,0);
  const previous=(await db.query('SELECT id::text,compensation::text,pay_cents::text,accepted_terms_snapshot::text,status FROM career_offers ORDER BY id')).rows;
  assert.equal((await verify({env,batchSize:1,maxBatches:1})).complete,false);
  const next={OXSTEED_KEK:env.OXSTEED_KEK};next.OXSTEED_DEK_KEYRING=JSON.stringify([...generateExplicitKeyring({newKekHex:next.OXSTEED_KEK,version:'next'}),...JSON.parse(env.OXSTEED_DEK_KEYRING).map(k=>({...k,status:'retired'}))]);
  const prior=await verify({env:next});assert.equal(prior.zeroOfferCompensationCoverageDebt,true);assert.equal(prior.strictReadReady,false);assert.equal(prior.retiredCiphertexts,3*previous.length);
  const oldKeyring=process.env.OXSTEED_DEK_KEYRING;process.env.OXSTEED_DEK_KEYRING=next.OXSTEED_DEK_KEYRING;
  await assert.rejects(offers.offerForCandidate(db,{offerId:id,userId:A}));process.env.OXSTEED_DEK_KEYRING=oldKeyring;
  assert.equal((await maintenance.maintain(db,{mode:'rotate',env:next})).converted,previous.length);
  proof=await verify({env:next});assert.equal(proof.zeroOfferCompensationCoverageDebt,true);assert.equal(proof.strictReadReady,true);assert.equal(proof.zeroRetiredOfferCompensationCiphertexts,true);
  assert.deepEqual((await db.query('SELECT id::text,compensation::text,pay_cents::text,accepted_terms_snapshot::text,status FROM career_offers ORDER BY id')).rows,previous);
  await pg.query('ALTER TABLE career_offers ENABLE ROW LEVEL SECURITY;CREATE POLICY fixture_hidden ON career_offers FOR SELECT TO fixture_filtered USING(false)');
  await assert.rejects(maintenance.verify({query:filteredDb.query.bind(filteredDb)},{env:next}),/verification unavailable/);
  await assert.rejects(maintenance.maintain({query:filteredDb.query.bind(filteredDb)},{mode:'dry-run'}),/maintenance unavailable/);
  await assert.rejects(maintenance.maintain({query:filteredDb.query.bind(filteredDb)},{mode:'apply',env:next}),/maintenance unavailable/);
  await pg.query('ALTER TABLE career_offers DISABLE ROW LEVEL SECURITY;ALTER TABLE career_offers DISABLE TRIGGER career_offer_compensation_private_invalidate');
  await assert.rejects(verify({env:next}),/verification unavailable/);
  await pg.query('ALTER TABLE career_offers ENABLE TRIGGER career_offer_compensation_private_invalidate');
  await db.query('DELETE FROM career_offers WHERE id=$1',[id]);assert.equal((await db.query('SELECT offer_id FROM career_offer_compensation_private WHERE offer_id=$1',[id])).rows.length,0);
  console.log('PASS actual 531+phase0 offer DDL and new migration twice; exact mirrors/nulls/BIGINT/JPY, approved candidate list/detail and foreign denial, actual create/accept, corruption rollback, CAS, bounded proof, rotation, FK');
 }finally{for(const c of clients.reverse())await c.end().catch(()=>{});if(started)run('pg_ctl',['-D',dir,'-m','fast','-w','stop']);fs.rmSync(temp,{recursive:true,force:true});}
});
