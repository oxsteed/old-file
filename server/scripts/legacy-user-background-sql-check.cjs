'use strict';
// Explicit disposable in-memory PostgreSQL-compatible verification only.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const pkg=process.env.LEGACY_USER_BACKGROUND_PGLITE_MODULE;
if(!pkg||!path.isAbsolute(pkg))throw Error('Supply absolute local PGlite package');
const {PGlite}=require(pkg);
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {FIELDS,encode,decode,backfillLegacyUserBackground,verifyLegacyUserBackground}=require('../security/legacyUserBackgroundArchive');
const env={OXSTEED_KEK:'23'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'pglitearchive'}));
const ids=['a','b','c','d','e','f','1','2'].map(ch=>ch.repeat(8)+'-'+ch.repeat(4)+'-4'+ch.repeat(3)+'-8'+ch.repeat(3)+'-'+ch.repeat(12));
const [A,B,C,D,E,F,G,H]=ids;
const source=(name)=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
async function main(){
 const db=new PGlite();
 const query=async(sql,params=[])=>{const r=await db.query(sql,params);return {...r,rowCount:r.affectedRows??r.rows.length};};
 const client={query};
 const activeFields='id,background_check_id,background_check_report_id,background_check_status,is_active,deleted_at,deletion_finalized_at';
 const getUser=async(id)=>(await query('SELECT '+activeFields+' FROM users WHERE id=$1',[id])).rows[0];
 const getArchive=async(id)=>(await query('SELECT * FROM user_legacy_background_identity WHERE user_id=$1',[id])).rows[0];
 async function seed(id,candidate,report,kind='active'){
   await query(`INSERT INTO users(id,email,password_hash,first_name,last_name,background_check_id,background_check_report_id)
      VALUES($1,$2,'fixture','Fixture','Person',$3,$4)`,[id,id+'@example.invalid',candidate,report]);
   if(kind==='retained')await query(`UPDATE users SET deleted_at=NOW(),is_active=FALSE,deletion_type='admin',
      deletion_scheduled_at=NOW()+INTERVAL '1 day',original_email_hash=$2 WHERE id=$1`,[id,'a'.repeat(64)]);
   if(kind==='self')await query(`UPDATE users SET deleted_at=NOW(),is_active=FALSE,deletion_type='self' WHERE id=$1`,[id]);
   if(kind==='expired')await query(`UPDATE users SET deleted_at=NOW(),is_active=FALSE,deletion_type='admin',
      deletion_scheduled_at=NOW()-INTERVAL '1 day',original_email_hash=$2 WHERE id=$1`,[id,'a'.repeat(64)]);
 }
 try{
  // Actual initial users table and enum definitions, deletion migration and
  // finalization marker. Local uuid helper replaces fixture extension only.
  const initial=source('001_initial_schema.sql');
  for(const type of ['user_role','subscription_status','background_check_status']){
    const ddl=initial.match(new RegExp('CREATE TYPE '+type+' AS ENUM \\([\\s\\S]*?\\);'))[0];
    await db.exec(ddl);
  }
  await db.exec('CREATE FUNCTION uuid_generate_v4() RETURNS UUID LANGUAGE SQL AS $$ SELECT gen_random_uuid() $$;');
  await db.exec(initial.match(/CREATE TABLE users \([\s\S]*?\n\);/)[0]);
  await db.exec(source('165_user_deletion_scheduling.sql'));
  await db.exec(source('20261031120000_users_deletion_finalized_at.sql'));
  await seed(A,' Fixture-A ',null);
  await seed(B,null,null);
  await seed(C,'','Report-C');
  await seed(D,null,'Retained-D','retained');
  await seed(E,'Self-unresolved',null,'self');
  await seed(F,null,'Expired-unresolved','expired');
  const snapshots=await Promise.all([A,B,C,D,E,F].map(getUser));
  const migration=source('20261227032200_legacy_user_background_identity_archive.sql');
  await db.exec(migration);await db.exec(migration);
  assert.equal((await query('SELECT count(*)::int AS n FROM user_legacy_background_identity')).rows[0].n,0);
  assert.equal((await backfillLegacyUserBackground(client,{env})).remaining,3);
  const pre=await verifyLegacyUserBackground(client,{env,batchSize:20,maxBatches:1});
  assert.equal(pre.missingArchives,3);assert.equal(pre.unresolvedDeletedOrIneligibleWithValues,2);
  // Actual SQL CAS: source changes after selection, before archive INSERT.
  let raced=false;
  const raceDb={query:async(sql,params)=>{
   const result=await query(sql,params);
   if(!raced&&sql.startsWith('SELECT u.id,u.background_check_id')&&sql.includes('a.user_id IS NULL')){
    raced=true;await query('UPDATE users SET background_check_id=$2 WHERE id=$1',[A,'Fixture-A-Changed']);
   }
   return result;
  }};
  const race=await backfillLegacyUserBackground(raceDb,{apply:true,env,batchSize:5,maxBatches:1});
  assert.equal(race.copied,2);assert.equal(race.concurrent,1);assert.equal(race.remaining,1);
  assert.equal(await getArchive(A),undefined);
  assert.equal((await backfillLegacyUserBackground(client,{apply:true,env})).copied,1);
  const archiveA=await getArchive(A),archiveC=await getArchive(C),archiveD=await getArchive(D);
  assert.equal(decode(A,FIELDS[0],archiveA.background_check_id_encrypted,env),'Fixture-A-Changed');
  assert.equal(decode(A,FIELDS[1],archiveA.background_check_report_id_encrypted,env),null);
  assert.equal(decode(C,FIELDS[0],archiveC.background_check_id_encrypted,env),'');
  assert.equal(decode(D,FIELDS[0],archiveD.background_check_id_encrypted,env),null);
  assert.equal(await getArchive(B),undefined);assert.equal(await getArchive(E),undefined);assert.equal(await getArchive(F),undefined);
  assert.deepEqual(await Promise.all([B,C,D,E,F].map(getUser)),snapshots.slice(1));
  // Other source/status fields unchanged apart from deliberate fixture race.
  assert.deepEqual(await getUser(A),{...snapshots[0],background_check_id:'Fixture-A-Changed'});
  assert.equal((await backfillLegacyUserBackground(client,{apply:true,env})).copied,0);
  // Source ID change invalidates only archive, then explicit owner rerun.
  await query('UPDATE users SET background_check_report_id=$2 WHERE id=$1',[A,'Updated-fixture-report']);
  assert.equal(await getArchive(A),undefined);
  assert.equal((await backfillLegacyUserBackground(client,{apply:true,env})).copied,1);
  // Transition into legitimate retained admin deletion keeps exact archive.
  const beforeRetain=await getArchive(A);
  await query(`UPDATE users SET deleted_at=NOW(),is_active=FALSE,deletion_type='admin',
    deletion_scheduled_at=NOW()+INTERVAL '1 day',original_email_hash=$2 WHERE id=$1`,[A,'a'.repeat(64)]);
  assert.deepEqual(await getArchive(A),beforeRetain);
  // Approved restore state transition: retained derived copy remains intact.
  await query(`UPDATE users SET deleted_at=NULL,is_active=TRUE,deletion_type=NULL,deletion_scheduled_at=NULL WHERE id=$1`,[A]);
  assert.deepEqual(await getArchive(A),beforeRetain);
  // Finalization/self transitions remove only the derived copy.
  await query('UPDATE users SET deletion_finalized_at=NOW() WHERE id=$1',[D]);
  assert.equal(await getArchive(D),undefined);
  assert.equal((await getUser(D)).background_check_report_id,'Retained-D');
  await query("UPDATE users SET deleted_at=NOW(),is_active=FALSE,deletion_type='self' WHERE id=$1",[C]);
  assert.equal(await getArchive(C),undefined);
  assert.equal((await getUser(C)).background_check_id,'');
  // Time expiry without row mutation remains visible, not an automatic proof.
  await seed(G,'Expiring-fixture',null,'retained');
  await query("UPDATE users SET deletion_scheduled_at=clock_timestamp()+INTERVAL '2 seconds' WHERE id=$1",[G]);
  assert.equal((await backfillLegacyUserBackground(client,{apply:true,env})).copied,1);
  assert(await getArchive(G));
  await new Promise(resolve=>setTimeout(resolve,2200));
  const expired=await verifyLegacyUserBackground(client,{env,batchSize:30,maxBatches:1});
  assert.equal(expired.ineligibleDerivedArchives,1);assert.equal(expired.zeroArchiveCoverageDebt,false);
  assert.equal(expired.unresolvedDeletedOrIneligibleWithValues,5);
  // Existing user hard deletion cascades derived archive (no new policy).
  await seed(H,'Cascade-fixture',null);
  await backfillLegacyUserBackground(client,{apply:true,env});assert(await getArchive(H));
  await query('DELETE FROM users WHERE id=$1',[H]);assert.equal(await getArchive(H),undefined);
  // Deliberate synthetic policy resolution only, never helper auto-erases old IDs.
  for(const id of [C,D,E,F,G])await query('UPDATE users SET background_check_id=NULL,background_check_report_id=NULL WHERE id=$1',[id]);
  assert.equal(await getArchive(G),undefined);
  let verified=await verifyLegacyUserBackground(client,{env,batchSize:30,maxBatches:1});
  assert.equal(verified.zeroArchiveCoverageDebt,true);assert.equal(verified.eligibleBothNull,1);
  assert.deepEqual(verified.verifiedCipherKeyIds,['background-pglitearchive']);
  assert.equal((await verifyLegacyUserBackground(client,{env,batchSize:1,maxBatches:1})).complete,false);
  // A ciphertext transplanted between fields is not authenticated.
  const valid=await getArchive(A);
  await query('UPDATE user_legacy_background_identity SET background_check_report_id_encrypted=$2 WHERE user_id=$1',[A,valid.background_check_id_encrypted]);
  verified=await verifyLegacyUserBackground(client,{env,batchSize:30,maxBatches:1});
  assert.equal(verified.invalidArchives,1);assert.equal(verified.zeroArchiveCoverageDebt,false);
  assert.equal((await backfillLegacyUserBackground(client,{apply:true,env})).copied,0);
  console.log('PASS: actual synthetic users/deletion schema, migration twice/no auto copy, exact typed null/empty, locked source CAS, transition/restore/invalidation, expiry census, FK cascade, no source/status change, fail-closed proof.');
 }finally{await db.close();}
}
main().catch(e=>{console.error(e instanceof assert.AssertionError?'Synthetic archive assertion failed':'Synthetic archive SQL fixture failed');process.exitCode=1;});
