'use strict';
// Synthetic source proof only; no actual identity provider/session/DB/keys.
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),os=require('node:os'),crypto=require('node:crypto');
const bin=process.env.IDENTITY_NAME_NATIVE_PG_BIN;
const stripeSource=fs.readFileSync(path.join(__dirname,'../controllers/verificationController.js'),'utf8');
const diditSource=fs.readFileSync(path.join(__dirname,'../controllers/webhookController.js'),'utf8');
const stripeSql=stripeSource.match(/`(UPDATE identity_verifications\s+SET status = 'verified', verified_name = \$1,[\s\S]*?RETURNING user_id)`/)[1];
const diditSql=diditSource.match(/`(UPDATE identity_verifications\s+SET status = 'verified',\s+verified_name = \$1,[\s\S]*?RETURNING user_id)`/)[1];
const ownerSummary=fs.readFileSync(path.join(__dirname,'../services/access/identitySummary.js'),'utf8');
const sanctions=fs.readFileSync(path.join(__dirname,'../services/sanctionsScreeningService.js'),'utf8');
const routes=fs.readFileSync(path.join(__dirname,'../routes/verification.js'),'utf8');
const adminRoutes=fs.readFileSync(path.join(__dirname,'../routes/adminAccessControl.js'),'utf8');
const adminController=fs.readFileSync(path.join(__dirname,'../controllers/accessControlController.js'),'utf8');
const actualOwnerSql=stripeSource.match(/`(SELECT status, verified_name, last_error, created_at FROM identity_verifications[\s\S]*?LIMIT 1)`/)[1];
const migration=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const A='00000000-0000-4000-8000-000000000901',B='00000000-0000-4000-8000-000000000902';
test('source OFF, no provider/receipt or identity policy change; actual verified updates and readers preserved',()=>{
 const m=require('../security/identityVerifiedNamePrivate');a(Object.values(m.ACTIVATION).every(v=>v===false));
 for(const f of [m.stageWebhookWrite,m.ownerMaintenance,m.strictRead])a.throws(()=>f({approved:true}),/unavailable/);
 a(!stripeSource.includes('identityVerifiedNamePrivate'));a(!diditSource.includes('identityVerifiedNamePrivate'));
 a.match(stripeSql,/last_event_created_at <= \$3::timestamptz/);a.match(diditSql,/WHERE didit_session_id = \$3/);
 a.match(ownerSummary,/normalizeName\(verification.verified_name\) === accountName/);
 a.match(routes,/router.get\('\/identity\/status', authenticate, ctrl.getIdentityStatus\)/);
 a.match(adminRoutes,/router.use\(authenticate, requireAdmin\)/);
 a.match(adminRoutes,/const manage = requirePermission\('manage_settings'\)/);
 a.match(adminRoutes,/router.get\('\/identity\/:userId', manage, ctrl.getIdentitySummary\)/);
 a.match(adminController,/res.set\('Cache-Control', 'no-store'\)/);
 a.match(sanctions,/SELECT verified_name FROM identity_verifications\s+WHERE user_id = u.id AND status = 'verified'/);
});
test('native exact provider update SQL and source-shadow proof, duplicate/owner/provider/snapshot denial, old writer invalidation', {skip:!bin,timeout:120000},async()=>{
 a(path.isAbsolute(bin));const {Pool}=require(process.env.IDENTITY_NAME_PG_MODULE||'pg');
 const prev=process.env.NODE_ENV;process.env.NODE_ENV='test';
 const mp=require.resolve('../security/identityVerifiedNamePrivate');delete require.cache[mp];
 const {testOnly:s}=require(mp);
 const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
 const env={OXSTEED_KEK:'c1'.repeat(32),ENCRYPTION_KEY:'c2'.repeat(32)};
 env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY}));
 const keys=s.prepare(env);
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ivname-'))),data=path.join(root,'d'),socket=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});const clean={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(program,args)=>cp.execFileSync(path.join(bin,program),args,{env:clean,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let started=false,pool;
 try{
  run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale','--encoding=UTF8']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c max_connections=10`,'-w','start']);started=true;
  pool=new Pool({host:socket,port,user:'fixture_admin',database:'postgres',max:3});
  const {rows:[cluster]}=await pool.query("SELECT current_setting('server_version_num')::int version,current_setting('data_directory') directory,inet_server_addr() address");
  a(cluster.version>=160000&&cluster.version<170000);a.equal(fs.realpathSync(cluster.directory),fs.realpathSync(data));a.equal(cluster.address,null);
  await pool.query(`CREATE TABLE users(id uuid PRIMARY KEY,first_name TEXT,last_name TEXT);
   CREATE TABLE entity_ids(public_id TEXT PRIMARY KEY,entity_type TEXT,entity_key TEXT);`);
  await pool.query(migration('011_phase3_create_background_checks.sql'));
  await pool.query(migration('035_fix_didit.sql'));
  const entityMigration=migration('671_identity_verification_entities.sql');
  await pool.query(entityMigration.slice(0,entityMigration.indexOf('-- ── 2. duplicate_of')));
  await pool.query(migration('797_webhook_event_watermarks.sql'));
  await pool.query('INSERT INTO users VALUES($1),($2)',[A,B]);
  await pool.query(migration('20261231004510_identity_verified_name_private.sql'));
  await pool.query(`INSERT INTO identity_verifications(id,user_id,stripe_verification_session_id,didit_session_id,provider,provider_session_id,status)
   VALUES(1,$1,'vs_fixture_1',NULL,'stripe',NULL,'requires_input'),
   (2,$2,NULL,'didit-fixture-2','didit','didit-fixture-2','processing'),
   (3,$1,NULL,'didit-ambiguous','stripe',NULL,'processing'),
   (4,NULL,'vs_ownerless',NULL,'stripe',NULL,'processing'),
   (5,$1,NULL,'didit-duplicate','didit',NULL,'processing'),
   (6,$2,NULL,'didit-duplicate','didit',NULL,'processing'),
   (7,$1,'vs_missing_name',NULL,'stripe',NULL,'processing'),
   (8,$1,'vs_failure',NULL,'stripe',NULL,'processing')`,[A,B]);
  const tx=async(fn)=>{const c=await pool.connect();try{await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
  const read=async(c,id)=>(await c.query(s.select+' WHERE v.id=$1',[id])).rows[0];
  // Apply exact current source SQL only within isolated fixture, then bind its
  // one exact authorized transition in the SAME transaction. Existing live
  // webhook receipt and effects have not been made transactional.
  const apply=(sql,params,id,owner)=>tx(async c=>{
   const result=await c.query(sql,params);a.equal(result.rows.length,1);a.equal(result.rows[0].user_id,owner);
   const row=await read(c,id);await s.stageExact(c,row,keys);return row;
  });
  await apply(stripeSql,['Fixture Élodie  Name','vs_fixture_1','2026-01-01T12:00:00Z'],1,A);
  await apply(diditSql,['Fixture Other Name','passport','didit-fixture-2'],2,B);
  await pool.query("UPDATE identity_verifications SET created_at='2026-02-01' WHERE id IN(1,2)");
  await pool.query("UPDATE identity_verifications SET created_at='2026-01-01' WHERE id NOT IN(1,2)");
  const x=await read(pool,1),y=await read(pool,2);
  await pool.query("CREATE ROLE fixture_reader LOGIN NOSUPERUSER;CREATE ROLE fixture_filtered LOGIN NOSUPERUSER;GRANT SELECT ON identity_verifications,identity_verified_name_private TO fixture_reader,fixture_filtered");
  const readers=new Pool({host:socket,port,user:'fixture_reader',database:'postgres',max:1});
  const filtered=new Pool({host:socket,port,user:'fixture_filtered',database:'postgres',max:1});
  try{
    const client=await readers.connect();
    try{
      a.deepEqual((await client.query('SELECT current_user name,rolsuper FROM pg_roles WHERE rolname=current_user')).rows[0],{name:'fixture_reader',rolsuper:false});
      a.deepEqual(await s.ownerLatestProof(client,A,A,keys),(await pool.query(actualOwnerSql,[A])).rows[0]);
      a.deepEqual(await s.ownerLatestProof(client,B,B,keys),(await pool.query(actualOwnerSql,[B])).rows[0]);
      await a.rejects(s.ownerLatestProof(client,A,B,keys),/unavailable/);
      await pool.query('UPDATE identity_verified_name_private SET verified_name_encrypted=$2 WHERE verification_id=$1',[1,y.verified_name_encrypted]);
      await a.rejects(s.ownerLatestProof(client,A,A,keys),/unavailable/);
      a.equal((await s.coverageProof(client,keys)).invalid,1);
      await pool.query('UPDATE identity_verified_name_private SET verified_name_encrypted=$2 WHERE verification_id=$1',[1,x.verified_name_encrypted]);
      await pool.query("UPDATE identity_verifications SET provider_identity_hash=repeat('x',4096) WHERE id=1");
      await a.rejects(s.ownerLatestProof(client,A,A,keys),/unavailable/);
      a.equal((await s.coverageProof(client,keys)).invalid,1);
      await pool.query('UPDATE identity_verifications SET provider_identity_hash=NULL WHERE id=1');
      await tx(async c=>s.stageExact(c,await read(c,1),keys));
      // A fresh valid envelope is nondeterministic; preserve the original
      // equivalent ciphertext for the later older-event/trigger assertions.
      await pool.query('UPDATE identity_verified_name_private SET verified_name_encrypted=$2 WHERE verification_id=$1',[1,x.verified_name_encrypted]);
      const absent='00000000-0000-4000-8000-000000000903';
      a.equal(await s.ownerLatestProof(client,absent,absent,keys),null);
      a.deepEqual(await s.coverageProof(client,keys,{batchSize:1,maxRows:8}),{checked:8,current:2,retired:0,missing:0,invalid:0,absent:6,complete:true,ready:true,orphan:0});
      a.equal((await s.coverageProof(client,keys,{maxRows:3})).complete,false);
      await client.query('CREATE TEMP TABLE identity_verifications(id integer)');
      a.equal((await s.coverageProof(client,keys)).checked,8);
      // Same legacy latest-row order: do not fall back to an older verified
      // row when the latest row is nonverified with retained private name.
      await pool.query("INSERT INTO identity_verifications(id,user_id,status,verified_name,created_at) VALUES(9,$1,'processing','Retained fixture','2026-03-01')",[A]);
      await a.rejects(s.ownerLatestProof(client,A,A,keys),/unavailable/);
      a.equal((await s.coverageProof(client,keys)).invalid,1);
      await pool.query("UPDATE identity_verifications SET verified_name=NULL WHERE id=9");
      a.deepEqual(await s.ownerLatestProof(client,A,A,keys),(await pool.query(actualOwnerSql,[A])).rows[0]);
      await pool.query("UPDATE identity_verifications SET status='verified' WHERE id=9");
      await a.rejects(s.ownerLatestProof(client,A,A,keys),/unavailable/);
      await pool.query('DELETE FROM identity_verifications WHERE id=9');
      await pool.query("INSERT INTO identity_verifications(id,user_id,didit_session_id,provider,status,created_at) VALUES(9,$1,'didit-fixture-2','didit','processing','2026-01-01')",[A]);
      await a.rejects(s.ownerLatestProof(client,B,B,keys),/unavailable/);
      a.equal((await s.coverageProof(client,keys)).invalid,1);
      await pool.query('DELETE FROM identity_verifications WHERE id=9');
      // Current-generation proof; retained authenticated old identity key
      // is not a fallback for the strict owner read.
      const newer={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...JSON.parse(env.OXSTEED_DEK_KEYRING).map(k=>({...k,status:'retired'})),...generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'idfixture2'})])};
      const newKeys=s.prepare(newer);await a.rejects(s.ownerLatestProof(client,A,A,newKeys),/unavailable/);
      a.equal((await s.coverageProof(client,newKeys)).retired,2);
      await pool.query('ALTER TABLE identity_verifications ENABLE ROW LEVEL SECURITY;CREATE POLICY identity_filtered ON identity_verifications FOR SELECT TO fixture_filtered USING(FALSE)');
      const fc=await filtered.connect();try{await a.rejects(s.coverageProof(fc,keys),/unavailable/);}finally{fc.release();}
      await pool.query('ALTER TABLE identity_verifications DISABLE ROW LEVEL SECURITY');
      await pool.query('ALTER TABLE identity_verifications DISABLE TRIGGER trg_identity_verified_name_private_invalidate');
      await a.rejects(s.coverageProof(client,keys),/unavailable/);
      await pool.query('ALTER TABLE identity_verifications ENABLE TRIGGER trg_identity_verified_name_private_invalidate');
      await pool.query('ALTER TABLE identity_verified_name_private ALTER COLUMN verified_name_encrypted DROP NOT NULL');
      await a.rejects(s.coverageProof(client,keys),/unavailable/);
      await pool.query('ALTER TABLE identity_verified_name_private ALTER COLUMN verified_name_encrypted SET NOT NULL');
    }finally{client.release();}
  }finally{await readers.end();await filtered.end();}
  // Existing privileged audit service returns a name-match boolean only,
  // never the name, document identifier or provider/session binding.
  const {getDiditSummary}=require('../services/access/identitySummary');
  await pool.query("UPDATE users SET first_name='Fixture Élodie',last_name='Name',didit_status='verified' WHERE id=$1",[A]);
  await pool.query("UPDATE identity_verifications SET updated_at='2026-01-01'");
  await pool.query("UPDATE identity_verifications SET updated_at='2026-03-01' WHERE id=1");
  const summary=await getDiditSummary(pool,A);a.equal(summary.nameMatchesAccount,true);
  a(!JSON.stringify(summary).includes('Fixture Élodie'));a(!JSON.stringify(summary).includes('vs_fixture_1'));a(!Object.hasOwn(summary,'verified_name'));
  a.deepEqual(s.authenticate(x,x.verified_name_encrypted,keys),{matches:true,current:true});
  a.deepEqual(s.authenticate(y,y.verified_name_encrypted,keys),{matches:true,current:true});
  a.throws(()=>s.authenticate(y,x.verified_name_encrypted,keys),/unavailable/);
  a.equal(s.authenticate({...x,verified_name:'different fixture'},x.verified_name_encrypted,keys).matches,false);
  for(const patch of [{user_id:B},{stripe_verification_session_id:'vs_other'},{provider_session_id:'vs_other'},{document_type:'other'},
   {watermark_epoch:'123456.000000'},{status:'failed'},{person_public_id:'fixture-other'},{provider_identity_hash:'different'}]){
   a.throws(()=>s.authenticate({...x,...patch},x.verified_name_encrypted,keys),/unavailable/);
  }
  // Existing Stripe watermark retains newer status/name/shadow.
  a.equal((await pool.query(stripeSql,['Older fixture','vs_fixture_1','2025-01-01T12:00:00Z'])).rows.length,0);
  a.equal((await read(pool,1)).verified_name_encrypted,x.verified_name_encrypted);
  // Cross-provider default ambiguity, ownerless, missing-output artifact and
  // duplicate observed legacy Didit session never produce a private proof.
  await a.rejects(apply(diditSql,['Wrong provider fixture','passport','didit-ambiguous'],3,A),/unavailable/);
  await a.rejects(apply(stripeSql,['Ownerless fixture','vs_ownerless','2026-01-01'],4,null),/unavailable/);
  await a.rejects(apply(stripeSql,['undefined undefined','vs_missing_name','2026-01-01'],7,A),/unavailable/);
  await a.rejects(tx(async c=>{const r=await c.query(diditSql,['Ambiguous fixture','passport','didit-duplicate']);a.equal(r.rows.length,2);await s.stageExact(c,await read(c,5),keys);}),/unavailable/);
  // Shadow failure rolls back actual synthetic provider update; never leaves
  // false successful verified transition or partial encrypted evidence.
  await pool.query('ALTER TABLE identity_verified_name_private ADD CONSTRAINT deny_fixture CHECK(false) NOT VALID');
  await a.rejects(apply(stripeSql,['Fixture Failure','vs_failure','2026-01-01'],8,A),/unavailable/);
  a.equal((await read(pool,8)).status,'processing');a.equal((await read(pool,8)).verified_name,null);
  await pool.query('ALTER TABLE identity_verified_name_private DROP CONSTRAINT deny_fixture');
  // Old direct writer leaves permission boundary intact; status or provider
  // metadata edits invalidate (even if name unchanged), unrelated audit time
  // change preserves the sidecar.
  await pool.query('CREATE ROLE old_identity_writer NOLOGIN; GRANT SELECT,UPDATE ON identity_verifications TO old_identity_writer');
  const priv=(await pool.query("SELECT has_table_privilege('old_identity_writer','public.identity_verified_name_private','SELECT') AS rd,has_function_privilege('old_identity_writer','public.invalidate_identity_verified_name_private()','EXECUTE') AS fn")).rows[0];
  a.deepEqual(priv,{rd:false,fn:false});
  await tx(async c=>{await c.query('SET LOCAL ROLE old_identity_writer');await c.query('UPDATE identity_verifications SET updated_at=NOW() WHERE id=1');});
  a.equal((await read(pool,1)).verified_name_encrypted,x.verified_name_encrypted);
  await tx(async c=>{await c.query('SET LOCAL ROLE old_identity_writer');await c.query("UPDATE identity_verifications SET status='processing' WHERE id=1");});
  a.equal((await read(pool,1)).verified_name_encrypted,null);
  await pool.query('DELETE FROM users WHERE id=$1',[B]);
  a.equal((await pool.query('SELECT count(*)::int n FROM identity_verified_name_private WHERE verification_id=2')).rows[0].n,0);
 }finally{if(pool)await pool.end();if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch{}fs.rmSync(root,{recursive:true,force:true});delete require.cache[mp];if(prev===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=prev;}
});
