'use strict';
// Synthetic embedded PostgreSQL fixture only; never DATABASE_URL.
process.env.NODE_ENV='test';
process.env.ENCRYPTION_KEY='42'.repeat(32); // initialization for synthetic hashIP
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {PGlite}=require(process.env.W9_SIGNATURE_PGLITE_MODULE||'@electric-sql/pglite');
const keyring=require('../utils/encryptionKeyring');
const {encryptSignature,SIGNATURE_CONTEXTS}=require('../security/phase2IdentityFields');
const {hashIP}=require('../utils/encryption');
const {testOnly:{verifyW9SignatureCoverage,buildW9SignatureCasPlan},runOwnerW9SignatureCoverage,applyW9SignatureMigration}=require('../security/w9SignatureCoverage');
const kek='41'.repeat(32),legacy='42'.repeat(32);
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy}))};
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222';
const evidence='  SYNTHETIC-OPAQUE-EVIDENCE  '; // not a real signature/filing
const ring=keyring.loadKeyring(env),context={...SIGNATURE_CONTEXTS.w9,rowId:owner};
const good=encryptSignature('w9',owner,evidence,env);
const retiredRing={...ring,activeByPurpose:new Map(ring.activeByPurpose)};
retiredRing.activeByPurpose.set('tax',ring.keys.get('tax-bootstrap-1'));
const retired=keyring._internals.encryptWithKeyring(retiredRing,evidence,context);
const fakeTin=keyring._internals.encryptWithKeyring(ring,'SYNTHETIC-TAX-FIXTURE',{...context,column:'tin_encrypted'});
function legacyV1(){
  const iv=crypto.randomBytes(16);
  const cipher=crypto.createCipheriv('aes-256-gcm',Buffer.from(legacy,'hex'),iv);
  const ct=Buffer.concat([cipher.update(evidence),cipher.final()]);
  return [iv,cipher.getAuthTag(),ct].map(b=>b.toString('hex')).join(':');
}
async function migrate(db,name){await db.exec(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'));}
async function insert(db,id,values={}){
  const row={user_id:owner,signature_data:null,signature_data_encrypted:null,
    signed_at:'2026-01-01 12:00:00.123456+00',year_applicable:2026,created_at:'2026-01-01 12:00:00.123456+00',...values};
  await db.query(`INSERT INTO w9_records(id,user_id,signature_data,signature_data_encrypted,signed_at,year_applicable,created_at,
    legal_name,tax_classification,tin_encrypted,address,ip_address) VALUES($1,$2,$3,$4,$5,$6,$7,
    'synthetic name','synthetic class',$8,'synthetic address','fixture-ip')`,[id,...Object.values(row),fakeTin]);
}
(async()=>{
  const db=new PGlite();
  try{
    await db.exec(`CREATE TABLE users(id UUID PRIMARY KEY);
      CREATE TABLE markets(id int PRIMARY KEY);
      CREATE TABLE reviews(id int PRIMARY KEY);
      CREATE TABLE push_subscriptions(id int PRIMARY KEY,user_id uuid);
      CREATE TABLE disputes(id int PRIMARY KEY);
      CREATE FUNCTION update_updated_at() RETURNS trigger AS $$ BEGIN RETURN NEW; END; $$ LANGUAGE plpgsql;
      CREATE TABLE delivery_vehicles(id bigint,plate text);
      CREATE TABLE work_agreement_signatures(id bigint,signature_data text NOT NULL);
      CREATE TABLE work_agreement_change_orders(id bigint);
      CREATE TABLE verify_identities(id bigint,birth_year int);`);
    await migrate(db,'025_merge_legacy_unique_fields.sql');
    await migrate(db,'20261222201146_encryption_remainder_identity_fields.sql');
    await db.query('INSERT INTO users VALUES($1),($2)',[owner,other]);
    // Separate observed schema mismatch reproduction: execute the actual
    // current writer INSERT shape with synthetic parameters, no real filing.
    const source=fs.readFileSync(path.join(__dirname,'../controllers/helperRegistrationController.js'),'utf8');
    const writer=source.match(/\`(INSERT INTO w9_records[\s\S]*?VALUES \([^\`]+\))\`/)[1];
    const observedHash=hashIP('192.0.2.9');
    assert.equal(observedHash.length,64);
    const schema=(await db.query("SELECT character_maximum_length FROM information_schema.columns WHERE table_schema='public' AND table_name='w9_records' AND column_name='ip_address'")).rows[0];
    assert.equal(schema.character_maximum_length,45);
    await assert.rejects(db.query(writer,[owner,'synthetic name',null,'synthetic class',null,fakeTin,'synthetic address',good,observedHash,'synthetic agent',2026]),err=>err.code==='22001');
    assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM w9_records')).rows[0].n,0);
    console.log('PASS: separate canonical W9 writer mismatch reproduces SQLSTATE 22001 (64-char digest vs VARCHAR45)');
    const parts=good.split('.');
    const truncated=[...parts.slice(0,4),Buffer.from(parts[4],'base64url').subarray(0,12).toString('base64url')].join('.');
    const fixtures=[
      ['-2147483648',{signature_data:evidence}],
      ['-1',{signature_data_encrypted:good}],
      ['0',{signature_data:''}],
      ['1',{signature_data:'  '}],
      ['2',{}],
      ['3',{user_id:null,signature_data:evidence}],
      ['4',{user_id:null,signature_data_encrypted:good}],
      ['5',{signature_data:evidence,signature_data_encrypted:good}],
      ['6',{signature_data:evidence.trim(),signature_data_encrypted:good}],
      ['7',{signature_data_encrypted:retired}],
      ['8',{signature_data_encrypted:parts.map((p,i)=>i===1?'tax-unknown':p).join('.')}],
      ['9',{user_id:other,signature_data_encrypted:good}],
      ['10',{signature_data_encrypted:keyring._internals.encryptWithKeyring(ring,evidence,{...context,purpose:'identity'})}],
      ['11',{signature_data_encrypted:fakeTin}],
      ['12',{signature_data_encrypted:truncated}],
      ['13',{signature_data_encrypted:legacyV1()}],
      ['14',{signature_data_encrypted:keyring._internals.encryptWithKeyring(ring,'',context)}],
      ['15',{signature_data:'x'.repeat(1024*1024+1)}],
      ['16',{signature_data_encrypted:'x'.repeat(2*1024*1024+1)}],
      ['17',{signature_data:'',signature_data_encrypted:good}],
      ['18',{signed_at:'infinity',signature_data_encrypted:good}],
      ['2147483647',{signature_data_encrypted:good}],
    ];
    for(const[id,row]of fixtures)await insert(db,id,row);
    const commands=[];
    const client={query:async(sql,args)=>{commands.push(sql);return db.query(sql,args);}};
    const report=await verifyW9SignatureCoverage(client,{env,mode:'plan',limits:{batchSize:3}});
    assert.equal(report.complete,true);assert.equal(report.checked,22);assert.equal(report.zeroCoverageDebt,false);
    assert.equal(report.ownerless,2);assert.equal(report.missingBoth,1);assert.equal(report.missingCiphertext,4);
    assert.equal(report.activeGeneration,5);assert.equal(report.retiredGeneration,1);
    assert.equal(report.unknownGeneration,1);assert.equal(report.wrongPurpose,1);
    assert.equal(report.authenticationFailed,2);assert.equal(report.legacyMismatch,2);
    assert.equal(report.legacyV1Unbound,1);assert.equal(report.malformed,1);
    assert.equal(report.oversizedLegacy,1);assert.equal(report.oversizedCiphertext,1);
    assert.equal(report.invalidCiphertextValue,1);assert.equal(report.invalidEvidenceMetadata,1);
    assert.equal(report.planRows,3);assert.equal(report.manualReview,17);
    assert.equal(report.sameOwnerTransplantDetectable,false);assert.equal(report.legalValidityAssessed,false);
    assert.ok(!JSON.stringify(report).includes(evidence));assert.ok(!JSON.stringify(report).includes(owner));
    assert.equal(commands[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.equal(commands.at(-1),'COMMIT');
    assert.ok(!commands.some(sql=>/tin_encrypted|legal_name|ssn_last4|\b(?:INSERT|UPDATE|DELETE|ALTER)\b/.test(sql)));
    const truncatedReport=await verifyW9SignatureCoverage(client,{env,limits:{batchSize:2,maxRows:3}});
    assert.equal(truncatedReport.checked,3);assert.equal(truncatedReport.complete,false);assert.equal(truncatedReport.zeroCoverageDebt,false);
    const load=async id=>(await db.query('SELECT id::text AS id,user_id::text AS user_id,signature_data,signature_data_encrypted,signed_at::text AS signed_at,year_applicable,created_at::text AS created_at FROM w9_records WHERE id=$1',[id])).rows[0];
    for(const id of ['0','1','2','3','4','6','8','9','10','11','12','13','14','15','16','17','18'])assert.equal(buildW9SignatureCasPlan(await load(id),env),null);
    const first=await load('-2147483648'),plan=buildW9SignatureCasPlan(first,env);
    await db.query("UPDATE w9_records SET signed_at=signed_at+INTERVAL '1 microsecond' WHERE id=$1",[first.id]);
    assert.equal((await db.query(plan.sql,plan.params)).affectedRows,0);
    await db.query('UPDATE w9_records SET signed_at=$2 WHERE id=$1',[first.id,first.signed_at]);
    assert.equal((await db.query(plan.sql,plan.params)).affectedRows,1);
    const migrated=await load(first.id);
    assert.equal(migrated.signed_at,first.signed_at);assert.equal(migrated.created_at,first.created_at);assert.equal(migrated.year_applicable,first.year_applicable);
    assert.equal(keyring.decryptValue(migrated.signature_data_encrypted,context,env),evidence);
    for(const id of ['5','7']){
      const old=await load(id),p=buildW9SignatureCasPlan(old,env);
      assert.equal((await db.query(p.sql,p.params)).affectedRows,1);
      const next=await load(id);assert.equal(next.signed_at,old.signed_at);
      assert.equal(keyring.decryptValue(next.signature_data_encrypted,context,env),evidence);
      if(id==='5')assert.equal(next.signature_data_encrypted,good);
    }
    await db.query('DELETE FROM w9_records WHERE id NOT IN (-2147483648,-1,5,7,2147483647)');
    const clean=await verifyW9SignatureCoverage(client,{env,limits:{batchSize:2,maxRows:5}});
    assert.equal(clean.complete,true);assert.equal(clean.checked,5);assert.equal(clean.zeroCoverageDebt,true);
    assert.equal(clean.activeGeneration,5);assert.equal(clean.tinCoverageAssessed,false);
    let readOnly=false;
    const probe={query:async(sql,args)=>{
      const result=await db.query(sql,args);
      if(sql.startsWith('BEGIN')){
        try{await db.query('DELETE FROM w9_records');}catch(err){readOnly=/read-only/i.test(err.message);}
        await db.query('ROLLBACK');throw Error('synthetic read-only probe');
      }
      return result;
    }};
    await assert.rejects(verifyW9SignatureCoverage(probe,{env}),/no usable proof/);assert.equal(readOnly,true);
    assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM w9_records')).rows[0].n,5);
    await assert.rejects(runOwnerW9SignatureCoverage({pool:{connect:()=>{throw Error('must not connect');}}}),/disabled/);
    assert.throws(applyW9SignatureMigration,/inactive/);
    console.log('PASS: canonical W9 migrations, exact SERIAL/owner-bound auth/mirrors, inert legal CAS and read-only bounded proof');
  }finally{await db.close();}
})().catch(err=>{console.error(err.message);process.exitCode=1;});
