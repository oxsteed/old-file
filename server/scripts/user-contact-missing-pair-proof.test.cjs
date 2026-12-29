'use strict';
process.env.NODE_ENV='test';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const {repairMissingUserContacts,testOnly}=require('../services/userContactMissingPairRepair');
const kek='a'.repeat(64),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,version:'fixture1'})),ENCRYPTION_KEY:'b'.repeat(64)};
const expectedKeyProof=testOnly.keyProof(env);
function fixture(contact,override={}){
  return {...userContactColumns(generateUserId(),{phone:null,...contact},env),deleted_at:null,pseudonymized_at:null,
    deletion_finalized_at:null,deletion_type:null,deletion_scheduled_at:null,original_email_hash:null,
    is_internal_contact_domain:false,expected_internal_contact_domain:false,...override};
}
function db(rows,{mutateAtUpdate}={}){
  let snapshot=null;const calls=[];
  const data=rows.map(r=>({...r})).sort((a,b)=>a.id.localeCompare(b.id));
  const pool={connect:async()=>({release(){},query:async(sql,args)=>{
    calls.push(sql);
    if(sql.startsWith('BEGIN')){snapshot=data.map(x=>({...x}));return{rows:[]};}
    if(sql==='COMMIT')return{rows:[]};
    if(sql==='ROLLBACK'){data.splice(0,data.length,...snapshot);return{rows:[]};}
    if(sql.startsWith('SELECT COUNT'))return{rows:[{total:data.length,active:data.length,deleted:0,deleted_material:0}]};
    if(sql.startsWith('SELECT id::text'))return {rows:data.filter(r=>!args[0]||r.id>args[0]).slice(0,args[1]).map(r=>({...r}))};
    if(sql.startsWith('UPDATE public.users')){
      if(mutateAtUpdate) return{rowCount:0};
      const row=data.find(r=>r.id===args[4]);
      for(const [i,key] of ['email_encrypted','email_blind_index','phone_encrypted','phone_blind_index'].entries())if(row[key]===null)row[key]=args[i];
      return{rowCount:1};
    }
    throw Error('Unexpected fixture SQL');
  }})};
  return {pool,data,calls};
}
const run=(d,opts={})=>testOnly.run(d.pool,{env,expectedKeyProof,batchSize:1,...opts});
test('source remains hard OFF, preserved fallback and dedicated modes are distinct',async()=>{
  await assert.rejects(repairMissingUserContacts(),{code:'contact_missing_pair_owner_maintenance_inactive'});
  assert.equal(expectedKeyProof.blindIndexKeySource,'derived-from-encryption-key');
  assert.equal(testOnly.keyProof({...env,OXSTEED_BLIND_INDEX_KEY:'c'.repeat(64)}).blindIndexKeySource,'dedicated');
  assert.throws(()=>testOnly.keyProof({...env,OXSTEED_USERS_CONTACT_ENCRYPTED_READS:'true'}),{code:'contact_missing_pair_key_or_gate'});
  const d=db([fixture({email:'a@example.test'})]);
  await assert.rejects(run(d,{env:{...env,OXSTEED_BLIND_INDEX_KEY:'c'.repeat(64)}}),{code:'contact_missing_pair_key_continuity'});
  assert.equal(d.calls.length,0);
});
test('both NULL and valid-cipher/missing-index repairs preserve both present companions exactly',async()=>{
  const row=fixture({email:'a@example.test',phone:'+15550101111'},{email_encrypted:null,email_blind_index:null});
  const other=fixture({email:'b@example.test',phone:'+15550101111'},{phone_blind_index:null});
  const d=db([row,other]),dry=await run(d);
  assert.equal(dry.counts.missingPairs,1);assert.equal(dry.counts.missingIndexes,1);assert.equal(dry.updatedRows,0);
  const done=await run(d,{apply:true,approvedCounts:dry.counts});assert.equal(done.updatedRows,2);
  const a=d.data.find(r=>r.id===row.id),b=d.data.find(r=>r.id===other.id);
  assert.equal(a.phone_encrypted,row.phone_encrypted);assert.equal(a.phone_blind_index,row.phone_blind_index);
  assert.equal(b.phone_encrypted,other.phone_encrypted);assert.equal(b.email_encrypted,other.email_encrypted);
  assert.equal(a.phone,row.phone);assert.equal((await run(d)).counts.verifiedRows,2);
  assert.equal(done.strictReadiness,false);assert(!JSON.stringify(done).includes(row.email));
});
test('corrupt or disagreeing present companion, wrong scope, canonical, lifecycle and classification count as blocking',async()=>{
  const row=fixture({email:'a@example.test',phone:'+15550101111'},{email_encrypted:null,email_blind_index:null,phone_blind_index:'f'.repeat(64)});
  const bad=fixture({email:'b@example.test'},{email_encrypted:null}); // HMAC alone cannot prove row-bound source
  const erased=fixture({email:'c@example.test'},{pseudonymized_at:'2026-01-01'});
  const classification=fixture({email:'d@example.test'},{is_internal_contact_domain:null});
  const invalid=fixture({email:'e@example.test'},{email:'not-email'});
  const Aad=fixture({email:'f@example.test'},{email_encrypted:classification.email_encrypted});
  const d=db([row,bad,erased,classification,invalid,Aad]);const dry=await run(d);
  assert.equal(dry.counts.indexMismatch,1);assert.equal(dry.counts.missingCipherWithIndex,1);
  assert.equal(dry.counts.erasedOrRetiring,1);assert.equal(dry.counts.classificationMismatch,1);
  assert.equal(dry.counts.invalidCanonical,1);assert.equal(dry.counts.invalidCipher,1);
  await assert.rejects(run(d,{apply:true,approvedCounts:dry.counts}),{code:'contact_missing_pair_apply_evidence'});
  assert.equal(d.calls.filter(x=>x.startsWith('UPDATE')).length,0);
});
test('concurrent CAS aborts entire bounded operation and absent approval fails closed',async()=>{
 const a=fixture({email:'a@example.test'},{email_encrypted:null,email_blind_index:null});
 const d=db([a],{mutateAtUpdate:true});const dry=await run(d);
 await assert.rejects(run(d,{apply:true}),{code:'contact_missing_pair_apply_evidence'});
 await assert.rejects(run(d,{apply:true,approvedCounts:dry.counts}),{code:'contact_missing_pair_concurrent_change'});
 assert.equal(d.data[0].email_encrypted,null);assert.equal(d.calls.at(-1),'ROLLBACK');
});
