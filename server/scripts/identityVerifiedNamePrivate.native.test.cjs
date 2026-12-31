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
const A='00000000-0000-4000-8000-000000000901',B='00000000-0000-4000-8000-000000000902';
test('source OFF, no provider/receipt or identity policy change; actual verified updates and readers preserved',()=>{
 const m=require('../security/identityVerifiedNamePrivate');a(Object.values(m.ACTIVATION).every(v=>v===false));
 for(const f of [m.stageWebhookWrite,m.ownerMaintenance,m.strictRead])a.throws(()=>f({approved:true}),/unavailable/);
 a(!stripeSource.includes('identityVerifiedNamePrivate'));a(!diditSource.includes('identityVerifiedNamePrivate'));
 a.match(stripeSql,/last_event_created_at <= \$3::timestamptz/);a.match(diditSql,/WHERE didit_session_id = \$3/);
 a.match(ownerSummary,/normalizeName\(verification.verified_name\) === accountName/);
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
  run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c max_connections=10`,'-w','start']);started=true;
  pool=new Pool({host:socket,port,user:'fixture_admin',database:'postgres',max:3});
  await pool.query(`CREATE TABLE users(id uuid PRIMARY KEY);
   CREATE TABLE identity_verifications(id serial PRIMARY KEY,user_id uuid REFERENCES users(id) ON DELETE CASCADE,stripe_verification_session_id varchar(255) UNIQUE,didit_session_id varchar(255),provider text NOT NULL DEFAULT 'stripe',provider_session_id text,person_public_id text,provider_identity_hash text,status varchar(30),document_type varchar(50),verified_name varchar(255),last_event_created_at timestamptz,updated_at timestamptz,created_at timestamptz DEFAULT NOW());`);
  await pool.query('INSERT INTO users VALUES($1),($2)',[A,B]);
  await pool.query(fs.readFileSync(path.join(__dirname,'../migrations/20261231004510_identity_verified_name_private.sql'),'utf8'));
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
  const x=await read(pool,1),y=await read(pool,2);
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
