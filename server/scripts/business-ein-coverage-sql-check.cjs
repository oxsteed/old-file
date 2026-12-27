'use strict';
// Fresh synthetic PostgreSQL-compatible fixture only. No server/db import.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {encryptEin,decryptEin}=require('../security/businessEin');
const {verifyBusinessEinCoverage,testOnly}=require('../security/businessEinCoverage');
const {buildEinCasPlan}=testOnly;
async function main(){
 const modulePath=process.env.BUSINESS_EIN_PGLITE_MODULE;
 if(!modulePath||!path.isAbsolute(modulePath))throw new Error('Supply absolute local PGlite fixture module');
 const {PGlite}=require(modulePath);
 const db=new PGlite();
 const query=async(sql,params=[])=>{const x=await db.query(sql,params);return{rows:x.rows,rowCount:x.affectedRows??x.rows.length};};
 const adapter={query};
 const kek='1'.repeat(64),bi='2'.repeat(64);
 const old={OXSTEED_KEK:kek,OXSTEED_BLIND_INDEX_KEY:bi,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,version:'fixture1'}))};
 const env={...old,OXSTEED_DEK_KEYRING:JSON.stringify([...generateExplicitKeyring({newKekHex:kek,version:'fixture2'}),...JSON.parse(old.OXSTEED_DEK_KEYRING).map(x=>({...x,status:'retired'}))])};
 const value='TEST-1234',other='TEST-4321',user='11111111-1111-4111-8111-111111111111';
 const row=(id,parts={})=>({id,ein:null,ein_encrypted:null,ein_blind_index:null,ein_last4:null,...parts});
 try{
  const ddl=fs.readFileSync(path.join(__dirname,'../migrations/034_trial_identity_businesses.sql'),'utf8').match(/CREATE TABLE IF NOT EXISTS businesses \([\s\S]*?\n\);/)[0];
  await db.exec(`CREATE TABLE users(id UUID PRIMARY KEY); INSERT INTO users VALUES('${user}'); ${ddl}`);
  await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261221224500_business_ein_encryption.sql'),'utf8'));
  const fixtures=[
   row(-1),row(1,encryptEin(1,value,env)),row(2,{ein:value}),row(3,{ein:''}),
   row(4,{...encryptEin(4,value,{...env,OXSTEED_BLIND_INDEX_KEY:'3'.repeat(64)}),ein:value}),
   row(5,encryptEin(5,value,old)),row(6,{ein_last4:'1234'}),
   row(7,encryptEin(1,value,env)),row(8,{...encryptEin(8,value,env),ein:other}),
   row(9,{...encryptEin(9,value,env),ein_blind_index:null,ein_last4:null})
  ];
  for(const r of fixtures)await query('INSERT INTO businesses(id,user_id,business_name,ein,ein_encrypted,ein_blind_index,ein_last4) VALUES($1,$2,$3,$4,$5,$6,$7)',[r.id,user,'Synthetic business',r.ein,r.ein_encrypted,r.ein_blind_index,r.ein_last4]);
  const initial=await verifyBusinessEinCoverage(adapter,{mode:'plan',batchSize:2,maxBatches:6,env});
  assert.equal(initial.checked,10);assert.equal(initial.complete,true);assert.equal(initial.zeroCoverageDebt,false);
  assert.equal(initial.activeGeneration,4);assert.equal(initial.retiredGeneration,1);
  assert.equal(initial.indexMismatch,1);assert.equal(initial.indexMissing,1);assert.equal(initial.last4Missing,1);
  assert.equal(initial.legacyMismatch,1);assert.equal(initial.orphanMetadata,1);assert.equal(initial.invalidCiphertext,1);
  assert.equal(initial.planRows,5);assert.equal(initial.manualReview,3);assert.equal(initial.absent,1);
  const partial=await verifyBusinessEinCoverage(adapter,{batchSize:2,maxBatches:1,env});
  assert.equal(partial.complete,false);assert.equal(partial.zeroCoverageDebt,false);
  // The test-only plan never writes itself. Execute its exact CAS only in
  // this disposable database to prove stale metadata/cipher/plaintext races.
  const load=async(id)=>(await query('SELECT id,ein,ein_encrypted,ein_blind_index,ein_last4 FROM businesses WHERE id=$1',[id])).rows[0];
  const stale=await load(4),plan=buildEinCasPlan(stale,env);
  assert.equal(plan.params[1],stale.ein_encrypted);
  await query('UPDATE businesses SET ein_last4=$1 WHERE id=$2',['0000',4]);
  assert.equal((await query(plan.sql,plan.params)).rowCount,0);
  assert.equal((await load(4)).ein_last4,'0000');
  // A conflicting retained legacy or foreign cipher has no plan.
  for(const id of [6,7,8])assert.equal(buildEinCasPlan(await load(id),env),null);
  for(const id of [2,3,4,5,9]){
   const p=buildEinCasPlan(await load(id),env);
   assert(p);assert.equal((await query(p.sql,p.params)).rowCount,1);
  }
  const repaired=await verifyBusinessEinCoverage(adapter,{batchSize:3,maxBatches:4,env});
  assert.equal(repaired.retiredGeneration,0);assert.equal(repaired.indexMismatch,0);
  assert.equal(repaired.planRows,0);assert.equal(repaired.manualReview,3);assert.equal(repaired.zeroCoverageDebt,false);
  assert.deepEqual(await load(6),fixtures.find(x=>x.id===6));
  assert.deepEqual(await load(7),fixtures.find(x=>x.id===7));
  assert.deepEqual(await load(8),fixtures.find(x=>x.id===8));
  assert.equal(decryptEin(await load(2),env),value);
  assert.equal((await load(3)).ein,null);
  // A second fresh database proves complete coverage with the unmodified
  // full-table query; the quarantined rows above remain untouched.
  const cleanDb=new PGlite();
  try {
   await cleanDb.exec(`CREATE TABLE users(id UUID PRIMARY KEY); INSERT INTO users VALUES('${user}'); ${ddl}`);
   await cleanDb.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261221224500_business_ein_encryption.sql'),'utf8'));
   for(const id of [-1,1,2,3,4,5,9]){
    const r=await load(id);
    await cleanDb.query('INSERT INTO businesses(id,user_id,business_name,ein,ein_encrypted,ein_blind_index,ein_last4) VALUES($1,$2,$3,$4,$5,$6,$7)',[id,user,'Synthetic clean business',r.ein,r.ein_encrypted,r.ein_blind_index,r.ein_last4]);
   }
   const clean=await verifyBusinessEinCoverage(cleanDb,{batchSize:3,maxBatches:3,env});
   assert.equal(clean.zeroCoverageDebt,true);assert.equal(clean.checked,7);
  }finally{await cleanDb.close();}
  console.log('PASS synthetic PostgreSQL: canonical EIN DDL, exact keyset, authenticated current/retired, stale BI/metadata, CAS race, plan-only quarantines, complete versus incomplete proof.');
 }finally{await db.close();}
}
main().catch(e=>{console.error(e instanceof assert.AssertionError?'Synthetic EIN assertion failed':'Synthetic EIN SQL fixture failed');process.exitCode=1;});
