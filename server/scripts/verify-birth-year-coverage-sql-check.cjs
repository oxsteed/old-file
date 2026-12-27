'use strict';
// Isolated synthetic PostgreSQL only; never DATABASE_URL.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require(process.env.VERIFY_BIRTH_YEAR_PGLITE_MODULE||'@electric-sql/pglite');
const keyring=require('../utils/encryptionKeyring');
const {encryptBirthYear,BIRTH_YEAR_CONTEXT}=require('../security/phase2IdentityFields');
const {testOnly:{verifyBirthYearCoverage,buildBirthYearCasPlan},runOwnerVerifyBirthYearCoverage,applyVerifyBirthYearMigration}=require('../security/verifyBirthYearCoverage');
const kek='51'.repeat(32),legacy='52'.repeat(32);
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy}))};
const ring=keyring.loadKeyring(env);
const year=1987;
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const usr=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const ctx=n=>({...BIRTH_YEAR_CONTEXT,rowId:usr(n)});
const enc=n=>encryptBirthYear(usr(n),year,env);
const retiredRing={...ring,activeByPurpose:new Map(ring.activeByPurpose)};
retiredRing.activeByPurpose.set('identity',ring.keys.get('identity-bootstrap-1'));
function legacyV1(){
  const iv=crypto.randomBytes(16);
  const cipher=crypto.createCipheriv('aes-256-gcm',Buffer.from(legacy,'hex'),iv);
  const ct=Buffer.concat([cipher.update(String(year)),cipher.final()]);
  return [iv,cipher.getAuthTag(),ct].map(b=>b.toString('hex')).join(':');
}
async function migrate(db,name){await db.exec(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'));}
async function insert(db,n,values={}){
  await db.query('INSERT INTO users(id) VALUES($1) ON CONFLICT DO NOTHING',[usr(n)]);
  const row={user_id:usr(n),birth_year:null,birth_year_encrypted:null,
    age_attested_at:'2026-01-01 12:00:00.123456+00',entity_type:'person',status:'active',tier:0,
    created_at:'2026-01-01 12:00:00.123456+00',updated_at:'2026-01-01 12:00:00.123456+00',...values};
  await db.query(`INSERT INTO verify_identities(id,user_id,birth_year,birth_year_encrypted,age_attested_at,entity_type,status,tier,created_at,updated_at,oxsteed_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[n===0?'00000000-0000-0000-0000-000000000000':id(n),...Object.values(row),'synthetic-'+n]);
}
(async()=>{
  const db=new PGlite();
  try{
    await db.exec(`CREATE TABLE users(id UUID PRIMARY KEY);CREATE TABLE credit_stations(id uuid PRIMARY KEY);
      CREATE TABLE delivery_vehicles(id bigint,plate text);
      CREATE TABLE w9_records(id bigint,signature_data text NOT NULL);
      CREATE TABLE work_agreement_signatures(id bigint,signature_data text NOT NULL);
      CREATE TABLE work_agreement_change_orders(id bigint);`);
    await migrate(db,'20261217090000_oxsteed_verify.sql');
    await migrate(db,'20261217100000_oxsteed_verify_hardening.sql');
    await migrate(db,'20261222201146_encryption_remainder_identity_fields.sql');
    const parts=enc(8).split('.');
    const truncated=[...parts.slice(0,4),Buffer.from(parts[4],'base64url').subarray(0,12).toString('base64url')].join('.');
    const fixtures=[
      [0,{age_attested_at:null,entity_type:'business'}],
      [1,{}],
      [2,{birth_year:year}],
      [3,{birth_year_encrypted:enc(3)}],
      [4,{birth_year:year,birth_year_encrypted:enc(4)}],
      [5,{birth_year:year+1,birth_year_encrypted:enc(5)}],
      [6,{birth_year_encrypted:keyring._internals.encryptWithKeyring(retiredRing,String(year),ctx(6)),status:'suspended'}],
      [7,{birth_year_encrypted:enc(3),status:'revoked'}],
      [8,{birth_year_encrypted:truncated}],
      [9,{birth_year_encrypted:enc(9).split('.').map((p,i)=>i===1?'identity-unknown':p).join('.')}],
      [10,{birth_year_encrypted:keyring._internals.encryptWithKeyring(ring,String(year),{...ctx(10),purpose:'tax'})}],
      [11,{birth_year_encrypted:legacyV1()}],
      [12,{birth_year_encrypted:keyring._internals.encryptWithKeyring(ring,' '+year,ctx(12))}],
      [13,{birth_year_encrypted:'x'.repeat(4097)}],
      [14,{birth_year_encrypted:enc(14),status:'revoked'}],
    ];
    for(const[n,row]of fixtures)await insert(db,n,row);
    // Historical owner-change SQL shape, kept only as a synthetic bad-state
    // fixture. No actual recovery or previous-owner lookup is attempted.
    await db.query('INSERT INTO users(id) VALUES($1)',[usr(99)]);
    await db.query("UPDATE verify_identities SET user_id=$1,updated_at=now(),recovery_pin_hash=NULL,recovery_pin_set_at=NULL WHERE id=$2",[usr(99),id(14)]);
    const commands=[];
    const client={query:async(sql,args)=>{commands.push(sql);return db.query(sql,args);}};
    const report=await verifyBirthYearCoverage(client,{env,mode:'plan',limits:{batchSize:3}});
    assert.equal(report.complete,true);assert.equal(report.checked,15);
    assert.equal(report.zeroCoverageDebt,false);assert.equal(report.absentUnattested,1);assert.equal(report.missingAttested,1);
    assert.equal(report.missingCiphertext,1);assert.equal(report.activeGeneration,3);assert.equal(report.retiredGeneration,1);
    assert.equal(report.authenticationFailed,2);assert.equal(report.legacyMismatch,1);assert.equal(report.malformed,2);
    assert.equal(report.unknownGeneration,1);assert.equal(report.wrongPurpose,1);assert.equal(report.legacyV1Unbound,1);
    assert.equal(report.invalidCiphertextValue,1);assert.equal(report.planRows,3);assert.equal(report.manualReview,10);
    assert.equal(report.historicalTransferBindingProved,false);assert.equal(report.ageEligibilityAssessed,false);
    assert.ok(!JSON.stringify(report).includes(usr(99)));assert.ok(!JSON.stringify(report).includes(id(14)));
    assert.equal(commands[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.equal(commands.at(-1),'COMMIT');
    assert.ok(!commands.some(sql=>/\b(?:INSERT|UPDATE|DELETE|ALTER)\b/.test(sql)));
    const bounded=await verifyBirthYearCoverage(client,{env,limits:{batchSize:2,maxRows:3}});
    assert.equal(bounded.complete,false);assert.equal(bounded.checked,3);
    const load=async n=>(await db.query(`SELECT id::text AS id,user_id::text AS user_id,birth_year,birth_year_encrypted,
      age_attested_at::text AS age_attested_at,entity_type,status,tier,created_at::text AS created_at,updated_at::text AS updated_at
      FROM verify_identities WHERE id=$1`,[n===0?'00000000-0000-0000-0000-000000000000':id(n)])).rows[0];
    for(const n of [1,5,7,8,9,10,11,12,13,14])assert.equal(buildBirthYearCasPlan(await load(n),env),null);
    const original=await load(2),plan=buildBirthYearCasPlan(original,env);
    await db.query("UPDATE verify_identities SET updated_at=updated_at+INTERVAL '1 microsecond' WHERE id=$1",[id(2)]);
    assert.equal((await db.query(plan.sql,plan.params)).affectedRows,0);
    await db.query('UPDATE verify_identities SET updated_at=$2 WHERE id=$1',[id(2),original.updated_at]);
    assert.equal((await db.query(plan.sql,plan.params)).affectedRows,1);
    const result=await load(2);
    assert.equal(result.updated_at,original.updated_at);assert.equal(result.age_attested_at,original.age_attested_at);
    assert.equal(keyring.decryptValue(result.birth_year_encrypted,ctx(2),env),String(year));
    for(const n of [4,6]){
      const before=await load(n),p=buildBirthYearCasPlan(before,env);
      assert.equal((await db.query(p.sql,p.params)).affectedRows,1);
      const after=await load(n);
      assert.equal(after.status,before.status);assert.equal(after.updated_at,before.updated_at);
      if(n===4)assert.equal(after.birth_year_encrypted,before.birth_year_encrypted);
    }
    // Leave only independently known clean/absent synthetic rows.
    await db.query('DELETE FROM verify_identities WHERE id<>ALL($1::uuid[])',[[...([2,3,4,6].map(id)),'00000000-0000-0000-0000-000000000000']]);
    const clean=await verifyBirthYearCoverage(client,{env,limits:{batchSize:2,maxRows:5}});
    assert.equal(clean.complete,true);assert.equal(clean.checked,5);assert.equal(clean.zeroCoverageDebt,true);
    assert.equal(clean.activeGeneration,4);assert.equal(clean.absentUnattested,1);
    let readOnly=false;
    const probe={query:async(sql,args)=>{
      const result=await db.query(sql,args);
      if(sql.startsWith('BEGIN')){
        try{await db.query('DELETE FROM verify_identities');}catch(err){readOnly=/read-only/i.test(err.message);}
        await db.query('ROLLBACK');throw Error('synthetic read-only probe');
      }
      return result;
    }};
    await assert.rejects(verifyBirthYearCoverage(probe,{env}),/no usable proof/);assert.equal(readOnly,true);
    assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM verify_identities')).rows[0].n,5);
    await assert.rejects(runOwnerVerifyBirthYearCoverage({pool:{connect:()=>{throw Error('must not connect');}}}),/disabled/);
    assert.throws(applyVerifyBirthYearMigration,/inactive/);
    console.log('PASS: canonical Verify migrations, exact UUID/owner-bound birth-year auth, historical transfer quarantine, inert CAS and read-only bounded proof');
  }finally{await db.close();}
})().catch(err=>{console.error(err.message);process.exitCode=1;});
