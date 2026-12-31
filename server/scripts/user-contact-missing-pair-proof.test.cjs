'use strict';
process.env.NODE_ENV='test';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {generateExplicitKeyring,encryptValue}=require('../utils/encryptionKeyring');
const crypto=require('node:crypto');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const {repairMissingUserContacts,censusConfiguredUserContacts,testOnly}=require('../services/userContactMissingPairRepair');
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

const migrations=[{filename:'00001_fixture.sql',status:'applied',checksum:'a'.repeat(64)}];
const scope={databaseName:'synthetic_db',roleName:'synthetic',schemaMigrationCount:1,
 migrationCatalogSha256:crypto.createHash('sha256').update(JSON.stringify(migrations.map(r=>[r.filename,r.status,r.checksum]))).digest('hex')};
function readOnlyDb(rows,{scopeOverride={},catalog=migrations}={}){
 const d=db(rows),scopeCalls=[];
 const pool={connect:async()=>{
  const client=await d.pool.connect();
  return {release:client.release,query:async(sql,args)=>{
   scopeCalls.push(sql);
   if(sql.startsWith('SET LOCAL'))return {rows:[]};
   if(sql.startsWith('SELECT current_database()'))return {rows:[{database_name:'synthetic_db',
    active_role:'synthetic',session_role:'synthetic',recovery:false,read_only:'on',isolation:'repeatable read',
    row_security:'off',relation_kind:'r',...scopeOverride}]};
   if(sql.startsWith('SELECT filename,status,checksum'))return {rows:catalog};
   return client.query(sql,args);
  }};
 }};
 return {pool,scopeCalls,d};
}
test('configured aggregate census verifies exact scope and catalog before user SQL, count-only',async()=>{
 const row=fixture({email:'a@example.test',phone:'+15550101111'},{email_encrypted:null,email_blind_index:null});
 const d=readOnlyDb([row]);
 const report=await censusConfiguredUserContacts(d.pool,{env,expectedKeyProof,expectedScope:scope,batchSize:1});
 assert.equal(report.counts.missingPairs,1);assert.equal(report.readOnly,true);assert.equal(report.strictReadiness,false);
 assert.equal(report.productionAuthorized,false);assert.equal(report.scopeVerified,true);
 assert(!JSON.stringify(report).includes(row.email));assert(!JSON.stringify(report).includes(row.id));
 assert(!JSON.stringify(report).includes(expectedKeyProof.blindIndexProbe));
 assert(d.scopeCalls.every(s=>/^(?:BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY|SET LOCAL|SELECT|COMMIT)$/s.test(s)||s.startsWith('SET LOCAL')||s.startsWith('SELECT')));
 assert(d.scopeCalls.includes('SET LOCAL row_security = off'));assert.deepEqual(d.d.data[0],row);
 for(const override of [{database_name:'wrong'},{recovery:true},{read_only:'off'},{session_role:'wrong'},{row_security:'on'},{relation_kind:'v'}]){
  const bad=readOnlyDb([row],{scopeOverride:override});
  await assert.rejects(censusConfiguredUserContacts(bad.pool,{env,expectedKeyProof,expectedScope:scope}),{code:'contact_missing_pair_database_scope'});
  assert(!bad.scopeCalls.some(s=>s.startsWith('SELECT COUNT')));
  assert.equal(bad.scopeCalls.at(-1),'ROLLBACK');
 }
 const bad=readOnlyDb([row],{catalog:[{...migrations[0],checksum:'b'.repeat(64)}]});
 await assert.rejects(censusConfiguredUserContacts(bad.pool,{env,expectedKeyProof,expectedScope:scope}),{code:'contact_missing_pair_schema_scope'});
 assert(!bad.scopeCalls.some(s=>s.startsWith('SELECT COUNT')));
 await assert.rejects(censusConfiguredUserContacts(d.pool,{env,expectedKeyProof,expectedScope:scope,apply:true}),{code:'contact_missing_pair_input'});
});
test('configured census distinguishes retired authenticated contact, unknown, malformed, wrong purpose, tombstone and v1; no values returned',async()=>{
 const legacyEnv={ENCRYPTION_KEY:'b'.repeat(64)};
 const wrapped={...env,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacyEnv.ENCRYPTION_KEY,version:'fixture2'}))};
 const wrappedProof=testOnly.keyProof(wrapped);
 const asRow=(email,used=wrapped)=>({...userContactColumns(generateUserId(),{email,phone:null},used),
  deleted_at:null,pseudonymized_at:null,deletion_finalized_at:null,deletion_type:null,deletion_scheduled_at:null,
  original_email_hash:null,is_internal_contact_domain:false,expected_internal_contact_domain:false});
 const retired=asRow('retired@example.test',legacyEnv);
 const unknown=asRow('unknown@example.test');unknown.email_encrypted=unknown.email_encrypted.replace(/^v2\.[^.]+\./,'v2.unknown-key.');
 const malformed=asRow('malformed@example.test');malformed.email_encrypted='v2.invalid';malformed.email_blind_index='malformed';
 const wrong=asRow('wrong@example.test');wrong.email_encrypted=encryptValue(wrong.email,{purpose:'identity',table:'users',column:'email_encrypted',rowId:wrong.id},wrapped);
 const legacy=asRow('legacy@example.test');legacy.email_encrypted='0'.repeat(32)+':'+ '0'.repeat(32)+':00';
 const tomb=asRow('tomb@example.test');tomb.email='erased+synthetic@invalid.oxsteed.com';
 const corrupt=asRow('corrupt@example.test');corrupt.email_encrypted=unknown.email_encrypted.replace(/^v2\.[^.]+\./, 'v2.'+wrappedProof.contactKeyId+'.');
 const d=readOnlyDb([retired,unknown,malformed,wrong,legacy,tomb,corrupt]);
 const report=await censusConfiguredUserContacts(d.pool,{env:wrapped,expectedKeyProof:wrappedProof,expectedScope:scope});
 assert.equal(report.diagnostics.knownRetiredCipher,1);assert.equal(report.diagnostics.retiredAuthenticatedContactCipher,1);
 assert.equal(report.diagnostics.unknownGenerationCipher,1);assert.equal(report.diagnostics.malformedCipher,1);
 assert.equal(report.diagnostics.wrongPurposeCipher,1);assert.equal(report.diagnostics.legacyV1Cipher,1);
 assert.equal(report.diagnostics.activeTombstoneRows,1);assert.equal(report.diagnostics.currentAuthenticationFailure,1);
 assert.equal(report.diagnostics.malformedIndex,1);assert(report.blockersPresent);
 assert(!JSON.stringify(report).includes(retired.email));assert(!JSON.stringify(report).includes(retired.email_encrypted));
 assert(!JSON.stringify(report).includes(wrappedProof.contactKeyId));
});

function exactSixteen(){
 return Array.from({length:16},(_,i)=>fixture({email:'synthetic-'+i+'@example.test',phone:i<9?'+1555010'+String(1000+i):null},{
   email_encrypted:null,email_blind_index:null,phone_encrypted:null,phone_blind_index:null}));
}
function operatorDb(rows,{scopeOverride={},mutateAtUpdate=false,loseCommit=false,failReadback=false,successorRows=0}={}){
 const d=db(rows,{mutateAtUpdate}),calls=[],releases=[];let sessions=0;
 const pool={connect:async()=>{const session=++sessions,client=await d.pool.connect();let writing=false;return {
   release(error){releases.push({session,destroy:Boolean(error)});client.release();},
   async query(sql,args){
     calls.push({session,sql});
     if(sql.startsWith('BEGIN'))writing=sql.includes('SERIALIZABLE');
     if(sql.startsWith('SET LOCAL')||sql.startsWith('LOCK TABLE'))return{rows:[]};
     if(sql.startsWith('SELECT current_database()'))return{rows:[{database_name:'synthetic_db',active_role:'synthetic',session_role:'synthetic',
       recovery:false,backend_pid:session+100,read_only:writing?'off':'on',isolation:writing?'serializable':'repeatable read',row_security:'off',relation_kind:'r',
       ...(session===1?scopeOverride:{}),...(session===2&&failReadback?{recovery:true}:{})}]};
     if(sql.startsWith('SELECT filename,status,checksum'))return{rows:migrations};
     if(sql.startsWith('SELECT count(*)::bigint AS total FROM public.user_contact_successor_indexes'))return{rows:[{total:successorRows}]};
     const result=await client.query(sql,args);
     if(loseCommit&&session===1&&sql==='COMMIT')throw Error('fixture actual COMMIT acknowledgement lost');
     return result;
   }
 };}};
 return{pool,data:d.data,calls,releases};
}
function operationIntent(approvedCounts,patch={}){
 return {operationNonce:'0'.repeat(64),sourceBase:'696759f976d8e221e59554764e31942e4c6389b8',
   ownerApprovalDigest:'1'.repeat(64),configDigest:'2'.repeat(64),backupDigest:'3'.repeat(64),fleetFenceDigest:'4'.repeat(64),
   expectedScope:scope,expectedKeyProof,approvedCounts,syntheticOnly:true,...patch};
}
async function runOperator(d,intent,stamps,opts={}){
 return testOnly.operatorFixture(d.pool,{env,expectedScope:scope,intent,batchSize:5,
   journal:async metadata=>{stamps.push(metadata);return true;},...opts});
}
test('operator fixture exact 16 users / 25 missing pairs uses scoped serializable CAS, separate readback and journal transitions',async()=>{
 const rows=exactSixteen(),pre=await run(db(rows)),d=operatorDb(rows),stamps=[];
 assert.equal(pre.counts.activeRows,16);assert.equal(pre.counts.missingPairs,25);assert.equal(pre.counts.repairableRows,16);
 const result=await runOperator(d,operationIntent(pre.counts),stamps);
 assert.equal(result.updatedRows,16);assert.equal(result.counts.verifiedRows,16);assert.equal(result.counts.missingPairs,0);
 assert.equal(result.independentReadbackVerified,true);assert.equal(result.productionAuthorized,false);
 assert.deepEqual(stamps.map(x=>x.state),['intent-recorded','commit-pending','commit-acknowledged','readback-verified']);
 assert(d.calls.some(x=>x.session===1&&x.sql.startsWith('LOCK TABLE')));
 assert.equal(d.calls.filter(x=>x.session===1&&x.sql.startsWith('UPDATE public.users')).length,16);
 assert(d.calls.some(x=>x.session===2&&x.sql.includes('REPEATABLE READ READ ONLY')));
 assert(!JSON.stringify(stamps).includes(rows[0].email));assert(!JSON.stringify(stamps).includes(expectedKeyProof.blindIndexProbe));
 assert.equal(d.data.filter(r=>r.email_encrypted&&r.email_blind_index).length,16);
 assert.equal(d.data.filter(r=>r.phone_encrypted&&r.phone_blind_index).length,9);
});
test('operator intent, classification, scope, successor or changed counts fail before any DML',async()=>{
 const rows=exactSixteen(),pre=await run(db(rows));
 for(const [data,options,patch] of [
   [rows,{}, {syntheticOnly:false}],
   [rows,{}, {approvedCounts:{...pre.counts,missingPairs:24}}],
   [rows,{scopeOverride:{active_role:'wrong'}}, {}],
   [rows,{successorRows:1},{}],
   [rows.map((r,i)=>i===0?{...r,is_internal_contact_domain:null}:r),{},{}]
 ]){
  const d=operatorDb(data,options);
  await assert.rejects(runOperator(d,operationIntent(pre.counts,patch),[]));
  assert.equal(d.calls.filter(x=>x.sql.startsWith('UPDATE public.users')).length,0);
 }
 await assert.rejects(repairMissingUserContacts({},operationIntent(pre.counts)),{code:'contact_missing_pair_owner_maintenance_inactive'});
});
test('CAS rolls back; actual lost COMMIT ack and failed independent readback stay reconciliation-required without replay',async()=>{
 const rows=exactSixteen(),pre=await run(db(rows));
 const d=operatorDb(rows,{mutateAtUpdate:true}),s=[];
 await assert.rejects(runOperator(d,operationIntent(pre.counts),s),{code:'contact_missing_pair_concurrent_change'});
 assert.equal(s.at(-1).state,'rolled-back');
 assert.equal(d.data.filter(r=>r.email_encrypted).length,0);
 for(const opt of [{loseCommit:true},{failReadback:true}]){
   const d=operatorDb(rows,opt),s=[];
   await assert.rejects(runOperator(d,operationIntent(pre.counts),s),{code:'contact_missing_pair_operator_commit_or_readback_uncertain'});
   assert.equal(s.at(-1).state,'reconciliation-required-no-retry');
   assert(!d.calls.some(x=>x.sql==='ROLLBACK'));
   assert.equal(d.calls.filter(x=>x.sql.startsWith('UPDATE public.users')).length,16);
   assert.equal(d.data.filter(r=>r.email_encrypted).length,16);
 }
});
