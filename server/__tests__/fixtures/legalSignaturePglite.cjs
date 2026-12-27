'use strict';
// Synthetic disposable in-memory PostgreSQL; no app DB, credentials or
// external services. Real migrations 145 -> 162 -> 587 -> staged shadow.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite'),root=path.resolve(__dirname,'../..');
const {generateExplicitKeyring}=require(path.join(root,'utils/encryptionKeyring'));
const fields=require(path.join(root,'security/legalSignatureFields'));
const store=require(path.join(root,'services/legalSignatureStore'));
const production=require(path.join(root,'services/legalSignatureReadiness'));
const synthetic=production.createLegalSignatureReadiness({writerActive:true,mirrorProtected:()=>true,schemaReady:()=>true});
const kek='71'.repeat(32),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,version:'legalsqlfixture'}))};
const db=new PGlite();
const query=async(sql,params=[])=>{const r=await db.query(sql,params);return {rows:r.rows,rowCount:r.affectedRows??r.rows.length};};
const pool={query,connect:async()=>({query,release(){}})};
const uid='00000000-0000-4000-8000-000000000002',doc='00000000-0000-4000-8000-000000000003',doc2='00000000-0000-4000-8000-000000000004';
const id='00000000-0000-4000-8000-000000000005',id2='00000000-0000-4000-8000-000000000006';
let checks=0;const check=(condition,label)=>{assert.ok(condition,label);checks++;};
const migrate=name=>db.exec(fs.readFileSync(path.join(root,'migrations',name),'utf8'));
(async()=>{
 await db.exec('CREATE TABLE users(id UUID PRIMARY KEY)');
 await query('INSERT INTO users VALUES ($1)',[uid]);
 await migrate('145_legal_documents.sql');
 await query("INSERT INTO legal_documents(id,category,title,current_content) VALUES ($1,'terms_of_service','Synthetic','Fixture'),($2,'privacy_policy','Synthetic','Fixture')",[doc,doc2]);
 await query("INSERT INTO user_legal_acceptances(id,user_id,document_id,version_number,signature_first_name,signature_last_name,cannot_delete_until) VALUES ($1,$2,$3,1,'  historical Ω  ',NULL,'2099-01-01')",[id,uid,doc]);
 await migrate('162_user_legal_acceptances.sql');
 await migrate('587_legal_acceptance_type_columns.sql');
 const legacy=(await query('SELECT * FROM user_legal_acceptances WHERE id=$1',[id])).rows[0];
 check(legacy.document_type===null&&legacy.first_name===legacy.signature_first_name&&legacy.last_name===null,'actual 587 preserves taxonomy and copies names');
 const input={userId:uid,documentType:'contractor_agreement',versionNumber:1,firstName:'New',lastName:'Fixture',ipAddress:null,userAgent:null};
 await assert.rejects(store.insertAcceptance(pool,input,{dualWrite:false}),e=>e.code==='23502'&&e.column==='document_id');checks++;
 // Synthetic already-existing row with both real document bindings. A
 // historic document ID remains untouched by modern revocation/restore.
 await query("INSERT INTO user_legal_acceptances(id,user_id,document_id,document_type,version_number,signature_first_name,signature_last_name,first_name,last_name,deleted_at,cannot_delete_until) VALUES ($1,$2,$3,'contractor_agreement',1,'old','', 'different 写','Modern','2025-01-01','2099-02-01')",[id2,uid,doc2]);
 await migrate('20261227034800_user_legal_acceptance_signature_encryption.sql');await migrate('20261227034800_user_legal_acceptance_signature_encryption.sql');
 await assert.rejects(store.insertAcceptance(pool,input,{dualWrite:true,env}),e=>e.code==='23502'&&e.column==='document_id');checks++;
 await assert.rejects(query("UPDATE user_legal_acceptances SET first_name_encrypted='plaintext' WHERE id=$1",[id]),e=>e.code==='23514');checks++;
 const pre=await production.verifyLegalSignatures(pool,{env,batchSize:1});
 check(pre.checked===2&&pre.missing===8&&!pre.activationCandidate,'all retained including revoked census, missing distinct from null');
 await assert.rejects(production.backfillLegalSignatures(pool,{apply:true,env}),/not ready/);checks++;
 const dry=await production.backfillLegalSignatures(pool,{env});check(dry.missingRows==='2'&&dry.converted===0,'dry run only counts');
 const swept=await synthetic.backfillLegalSignatures(pool,{env,apply:true,batchSize:1,maxBatches:4});
 check(swept.converted===2&&swept.missingRows==='0','bounded real SQL stages all four exact copies');
 const proof=await production.verifyLegalSignatures(pool,{env,batchSize:1});
 check(proof.checked===2&&proof.matching===8&&proof.coverageComplete&&!proof.activationCandidate,'actual full census complete but activation blocked');
 const rotatedEnv={...env,OXSTEED_DEK_KEYRING:JSON.stringify([
   ...generateExplicitKeyring({newKekHex:kek,version:'legalrotated'}),
   ...JSON.parse(env.OXSTEED_DEK_KEYRING).map(entry=>({...entry,status:'retired'}))
 ])};
 const retired=await production.verifyLegalSignatures(pool,{env:rotatedEnv,batchSize:1});
 check(retired.matching===8&&retired.retired===8&&!retired.coverageComplete,'readable retired generation is not current coverage');
 const rows=(await query('SELECT * FROM user_legal_acceptances ORDER BY id')).rows;
 check(fields.decryptName(rows[0],'signature_first_name',rows[0].signature_first_name_encrypted,env)==='  historical Ω  '&&fields.decryptName(rows[0],'signature_last_name',rows[0].signature_last_name_encrypted,env)===null,'exact old whitespace and null');
 check(fields.decryptName(rows[1],'signature_first_name',rows[1].signature_first_name_encrypted,env)==='old'&&fields.decryptName(rows[1],'first_name',rows[1].first_name_encrypted,env)==='different 写','divergent copies preserved');
 const restore=await store.restoreAcceptance(pool,{...input,id:id2},{dualWrite:true,env});
 check(restore.rows[0].id===id2,'actual same-row restore succeeds');
 const restored=(await query('SELECT * FROM user_legal_acceptances WHERE id=$1',[id2])).rows[0];
 check(restored.deleted_at===null&&restored.document_id===doc2&&restored.signature_first_name==='old'&&restored.signature_last_name===''&&restored.first_name==='New'&&restored.last_name==='Fixture'&&restored.cannot_delete_until.toISOString()===rows[1].cannot_delete_until.toISOString(),'restore preserves old identity, evidence, hold');
 check(fields.decryptName(restored,'first_name',restored.first_name_encrypted,env)==='New'&&fields.decryptName(restored,'signature_last_name',restored.signature_last_name_encrypted,env)==='','restore atomic exact ciphertext');
 // Independent old fields cannot be overwritten by a sibling, a different
 // record, or a current plaintext whose authenticated shadow disagrees.
 await query('UPDATE user_legal_acceptances SET first_name_encrypted=$1, last_name_encrypted=NULL WHERE id=$2',[rows[0].first_name_encrypted,id2]);
 const invalid=await production.verifyLegalSignatures(pool,{env});
 check(invalid.invalid===1&&invalid.missing===1&&!invalid.coverageComplete,'wrong binding failure and missing count');
 const sweep=await synthetic.backfillLegalSignatures(pool,{env,apply:true});
 check(sweep.errors===1&&sweep.converted===0,'partial row corrupt shadow not repaired');
 const bad=(await query('SELECT * FROM user_legal_acceptances WHERE id=$1',[id2])).rows[0];
 check(bad.first_name_encrypted===rows[0].first_name_encrypted&&bad.last_name_encrypted===null,'no present corrupt overwrite or sibling fill');
 await assert.rejects(store.restoreAcceptance(pool,{...input,id:id2,firstName:'Changed'},{dualWrite:true,env}),/review required/);checks++;
 check((await query('SELECT first_name FROM user_legal_acceptances WHERE id=$1',[id2])).rows[0].first_name==='New','failed staged restore no plaintext overwrite');
 await query('UPDATE user_legal_acceptances SET first_name_encrypted=$1,last_name_encrypted=$2 WHERE id=$3',[fields.encryptName(restored,'first_name','Mismatch',env),restored.last_name_encrypted,id2]);
 const mismatch=await production.verifyLegalSignatures(pool,{env});check(mismatch.mismatch===1&&!mismatch.coverageComplete,'valid AAD but drift blocks readiness');
 console.log('Legal signature synthetic PostgreSQL assertions:',checks);
})().catch(err=>{console.error(err.message);process.exitCode=1;}).finally(()=>db.close());
