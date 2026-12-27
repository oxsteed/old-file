'use strict';
// Synthetic isolated PostgreSQL, never DATABASE_URL.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require(process.env.VEHICLE_PLATE_PGLITE_MODULE||'@electric-sql/pglite');
const keyring=require('../utils/encryptionKeyring');
const {encryptPlate,PLATE_CONTEXT}=require('../security/phase2IdentityFields');
const {testOnly:{verifyPlateCoverage,buildPlateCasPlan},runOwnerPlateCoverage,applyPlateMigration}=require('../security/vehiclePlateCoverage');
const kek='31'.repeat(32),legacy='32'.repeat(32),blind='33'.repeat(32);
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_BLIND_INDEX_KEY:blind,OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy}))};
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222';
const ring=keyring.loadKeyring(env);
const plain='SYNTHETIC-PLATE-X1';
const good=encryptPlate(owner,plain,env);
const retiredRing={...ring,activeByPurpose:new Map(ring.activeByPurpose)};
retiredRing.activeByPurpose.set('background',ring.keys.get('background-bootstrap-1'));
const retired={...good,plate_encrypted:keyring._internals.encryptWithKeyring(retiredRing,plain,{...PLATE_CONTEXT,rowId:owner})};
async function migrate(db,name){await db.exec(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'));}
async function insert(db,id,values={}){
  const row={owner_user_id:owner,active:true,label:'Synthetic vehicle',plate:null,
    plate_encrypted:null,plate_blind_index:null,plate_last4:null,...values};
  await db.query(`INSERT INTO delivery_vehicles(id,owner_user_id,active,label,plate,plate_encrypted,plate_blind_index,plate_last4,vehicle_type,max_payload_lbs)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,'van',100)`,[id,...Object.values(row)]);
}
(async()=>{
  const db=new PGlite();
  try{
    await db.exec(`CREATE TABLE users(id UUID PRIMARY KEY);
      CREATE TABLE delivery_jobs(id BIGSERIAL PRIMARY KEY,customer_user_id UUID,created_at TIMESTAMPTZ DEFAULT NOW());
      CREATE TABLE w9_records(id bigint,signature_data text NOT NULL);
      CREATE TABLE work_agreement_signatures(id bigint,signature_data text NOT NULL);
      CREATE TABLE work_agreement_change_orders(id bigint);
      CREATE TABLE verify_identities(id bigint,birth_year int);`);
    await migrate(db,'570_local_delivery_operations.sql');
    await migrate(db,'20261120103300_group9_driver_enroll.sql');
    await migrate(db,'20261222201146_encryption_remainder_identity_fields.sql');
    await db.query('INSERT INTO users VALUES ($1),($2)',[owner,other]);
    const parts=good.plate_encrypted.split('.');
    const truncated=[...parts.slice(0,4),Buffer.from(parts[4],'base64url').subarray(0,12).toString('base64url')].join('.');
    const fixtureRows=[
      ['-9223372036854775808',{owner_user_id:null}],
      ['-1',{active:false}],
      ['0',{plate:''}],
      ['1',{plate:' '}],
      ['2',{plate:plain}],
      ['3',{owner_user_id:null,plate:plain}],
      ['4',{plate_blind_index:good.plate_blind_index}],
      ['5',good],
      ['6',{...good,plate:plain}],
      ['7',{...good,plate:plain.toLowerCase()}],
      ['8',retired],
      ['9',{...good,owner_user_id:other}],
      ['10',{...good,plate_encrypted:parts.map((p,i)=>i===1?'background-unknown':p).join('.')}],
      ['11',{...good,plate_encrypted:truncated}],
      ['12',{plate_encrypted:''}],
      ['13',encryptPlate(owner,'--',env)],
      ['14',{...good,label:'Van synthetic plate x1'}],
      ['15',{plate:plain,label:'Van '+plain}],
      ['16',{...good,plate_blind_index:'7'.repeat(64),plate_last4:null}],
      ['17',{...good,owner_user_id:null}],
      ['18',{...good,plate_encrypted:keyring._internals.encryptWithKeyring(ring,plain,{...PLATE_CONTEXT,purpose:'identity',rowId:owner})}],
      ['19',{plate_encrypted:'x'.repeat(4097)}],
      ['9223372036854775807',{...good,active:false}],
    ];
    for(const [id,row]of fixtureRows)await insert(db,id,row);
    const commands=[];
    const client={query:async(sql,args)=>{commands.push(sql);return db.query(sql,args);}};
    const report=await verifyPlateCoverage(client,{env,mode:'plan',limits:{batchSize:3}});
    assert.equal(report.complete,true);assert.equal(report.checked,23);
    assert.equal(report.zeroCoverageDebt,false);
    assert.equal(report.inactive,2);assert.equal(report.ownerless,3);
    assert.equal(report.absent,2);assert.equal(report.legacyEmpty,1);assert.equal(report.legacyWhitespace,1);
    assert.equal(report.missingCiphertext,3);assert.equal(report.missingOwner,2);assert.equal(report.orphanMetadata,1);
    assert.equal(report.activeGeneration,7);assert.equal(report.retiredGeneration,1);
    assert.equal(report.legacyMismatch,1);assert.equal(report.authenticationFailed,1);
    assert.equal(report.unknownGeneration,1);assert.equal(report.wrongPurpose,1);assert.equal(report.malformed,3);
    assert.equal(report.nonIndexable,1);assert.equal(report.possibleLabelMirror,2);
    assert.equal(report.indexMismatch,1);assert.equal(report.last4Missing,1);
    assert.equal(report.planRows,6);assert.equal(report.planBlankOnly,2);assert.equal(report.planLegacyOnly,1);
    assert.equal(report.planRetainedLegacy,1);assert.equal(report.planMetadataRepair,1);assert.equal(report.planGenerationRotation,1);
    assert.equal(report.manualReview,12);
    assert.equal(commands[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.equal(commands.at(-1),'COMMIT');
    assert.ok(!commands.some(sql=>/\b(?:INSERT|UPDATE|DELETE|ALTER)\b/.test(sql)));
    assert.ok(!JSON.stringify(report).includes(plain));assert.ok(!JSON.stringify(report).includes(owner));
    assert.ok(!JSON.stringify(report).includes('9223372036854775807'));
    const truncatedReport=await verifyPlateCoverage(client,{env,limits:{batchSize:2,maxRows:3}});
    assert.equal(truncatedReport.checked,3);assert.equal(truncatedReport.complete,false);
    assert.equal(truncatedReport.zeroCoverageDebt,false);
    const load=async id=>(await db.query('SELECT *,id::text AS id FROM delivery_vehicles WHERE id=$1',[id])).rows[0];
    for(const id of ['3','4','7','9','10','11','12','14','15','17','18'])assert.equal(buildPlateCasPlan(await load(id),env),null);
    // An older/retired cipher may be rotated, but active cipher is retained
    // when only index metadata is stale. CAS plans are never executed by
    // owner code; these SQL commands operate only on disposable fixtures.
    const stale=await load('16'), stalePlan=buildPlateCasPlan(stale,env);
    assert.equal(stalePlan.params[1],stale.plate_encrypted);
    await db.query("UPDATE delivery_vehicles SET label='Changed synthetic label' WHERE id=16");
    assert.equal((await db.query(stalePlan.sql,stalePlan.params)).affectedRows,0);
    const changedPlan=buildPlateCasPlan(await load('16'),env);
    assert.equal((await db.query(changedPlan.sql,changedPlan.params)).affectedRows,1);
    assert.equal((await load('16')).label,'Changed synthetic label');
    assert.equal((await load('16')).plate_encrypted,stale.plate_encrypted);
    const legacyPlan=buildPlateCasPlan(await load('2'),env);
    await db.query('UPDATE delivery_vehicles SET owner_user_id=$1 WHERE id=2',[other]);
    assert.equal((await db.query(legacyPlan.sql,legacyPlan.params)).affectedRows,0);
    await db.query('UPDATE delivery_vehicles SET owner_user_id=$1 WHERE id=2',[owner]);
    assert.equal((await db.query(legacyPlan.sql,legacyPlan.params)).affectedRows,1);
    for(const id of ['0','1','6','8']){
      const plan=buildPlateCasPlan(await load(id),env);
      assert.equal((await db.query(plan.sql,plan.params)).affectedRows,1);
    }
    assert.equal((await load('6')).plate_encrypted,good.plate_encrypted);
    // Isolate the known clean rows; do not resolve bad evidence in-place.
    await db.query('DELETE FROM delivery_vehicles WHERE id NOT IN (-9223372036854775808,-1,0,1,2,5,6,8,13,16,9223372036854775807)');
    const clean=await verifyPlateCoverage(client,{env,limits:{batchSize:2,maxRows:11}});
    assert.equal(clean.complete,true);assert.equal(clean.checked,11);assert.equal(clean.zeroCoverageDebt,true);
    assert.equal(clean.allPresentValuesIndexable,false);assert.equal(clean.nonIndexable,1);
    assert.equal(clean.sameOwnerTransplantDetectable,false);
    // Actual PG transaction forbids writes under read-only posture.
    let rejectedWrite=false;
    const probe={query:async(sql,args)=>{
      const result=await db.query(sql,args);
      if(sql.startsWith('BEGIN')){
        try{await db.query('DELETE FROM delivery_vehicles');}catch(err){rejectedWrite=/read-only/i.test(err.message);}
        await db.query('ROLLBACK');throw Error('synthetic read-only probe');
      }
      return result;
    }};
    await assert.rejects(verifyPlateCoverage(probe,{env}),/no usable proof/);assert.equal(rejectedWrite,true);
    assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM delivery_vehicles')).rows[0].n,11);
    await assert.rejects(runOwnerPlateCoverage({pool:{connect:()=>{throw Error('must not connect');}}}),/disabled/);
    assert.throws(applyPlateMigration,/inactive/);
    console.log('PASS: canonical migrations, exact BIGINT keyset, current/retired/BI/last4/labels, inert CAS, bounded completeness and read-only snapshot');
  }finally{await db.close();}
})().catch(err=>{console.error(err.message);process.exitCode=1;});
