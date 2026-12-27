'use strict';
// Standalone synthetic rehearsal. No DB URLs, network connections or user
// credentials. Install PGlite in a disposable test-only directory and supply
// its absolute module path. It is intentionally not a runtime dependency.
const assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs');
const root = path.resolve(__dirname, '../..');
if (!process.env.PGLITE_TEST_MODULE || !path.isAbsolute(process.env.PGLITE_TEST_MODULE)) {
  console.error('PGLITE_TEST_MODULE must be the absolute path to an isolated test module'); process.exit(2);
}
const { PGlite } = require(process.env.PGLITE_TEST_MODULE);
const {generateExplicitKeyring}=require(path.join(root,'server/utils/encryptionKeyring.js'));const {userContactColumns,generateUserId}=require(path.join(root,'server/security/contactFields.js'));const {verifyUserContactReadiness,reindexVerifiedUserContactBatch,explicitContactKeyState}=require(path.join(root,'server/services/userContactReadiness.js'));
(async()=>{const db=new PGlite();try{
const kek='a'.repeat(64), env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,version:'fixture1'})),OXSTEED_BLIND_INDEX_KEY:'b'.repeat(64)};const old={...env,OXSTEED_BLIND_INDEX_KEY:'c'.repeat(64)};
await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY,email text,phone text,email_encrypted text,email_blind_index text,phone_encrypted text,phone_blind_index text,deleted_at timestamptz);CREATE UNIQUE INDEX uq_users_email_blind_index_active ON users (email_blind_index) WHERE email_blind_index IS NOT NULL AND deleted_at IS NULL;`);
await db.exec(fs.readFileSync(path.join(root,'server/migrations/20261227022101_user_internal_system_classification.sql'),'utf8'));await db.exec(fs.readFileSync(path.join(root,'server/migrations/20261217200000_encryption_rotation_runs.sql'),'utf8'));
const u=userContactColumns(generateUserId(),{email:'fixture@example.test',phone:'+15550101111'},old),v=userContactColumns(generateUserId(),{email:'system@oxsteed.internal',phone:null},env),deleted=userContactColumns(generateUserId(),{email:'deleted@example.test',phone:null},env);
const insert=async(x,d=null)=>db.query(`INSERT INTO users(id,email,phone,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index,deleted_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[x.id,x.email,x.phone,x.email_encrypted,x.email_blind_index,x.phone_encrypted,x.phone_blind_index,d]);await insert(u);await insert(v);await insert(deleted,new Date().toISOString());
const state=explicitContactKeyState(env);const report={mode:'sweep',keyring:{mode:'explicit-wrapped',kekSource:'OXSTEED_KEK',activeKeyIds:{contact:state.contactKeyId}},plaintextSecrets:{surfaces:{userContactBlindIndexes:{errors:0,remainingPlaintext:0,converted:2}}}};
const run=(await db.query('INSERT INTO encryption_rotation_runs(mode,errors,report) VALUES($1,0,$2::jsonb) RETURNING id::text',['sweep',JSON.stringify(report)])).rows[0].id;
const query=async(sql,params)=>{const result=await db.query(sql,params);return {...result,rowCount:result.affectedRows??result.rows.length};};const adapter={query};const pool={connect:async()=>({query,release(){}})};
let proof=await verifyUserContactReadiness(pool,{sweepRunId:run,env,batchSize:1});assert(!proof.ready&&proof.censusComplete);assert.equal(proof.counts.active_rows,'2');assert.equal(proof.counts.deleted_rows,'1');assert.equal(proof.counts.integrity.email.indexMismatch,'1');assert.equal(proof.counts.integrity.phone.indexMismatch,'1');assert(!JSON.stringify(proof).includes(u.email));console.log('PASS actual persisted synthetic sweep zero count still rejected on stale non-null BI and complete census');
const dry=await reindexVerifiedUserContactBatch(adapter,{env,batchSize:10,apply:false});assert.equal(dry.summary.wouldUpdate,1);assert.equal(dry.summary.updated,0);assert.equal((await db.query('SELECT email_blind_index FROM users WHERE id=$1',[u.id])).rows[0].email_blind_index,u.email_blind_index);console.log('PASS real dry run no mutation');
const apply=await reindexVerifiedUserContactBatch(adapter,{env,batchSize:10,apply:true});assert.equal(apply.summary.updated,1);const stored=(await db.query('SELECT email_encrypted,phone_encrypted,email_blind_index FROM users WHERE id=$1',[u.id])).rows[0];assert.equal(stored.email_encrypted,u.email_encrypted);assert.equal(stored.phone_encrypted,u.phone_encrypted);assert.notEqual(stored.email_blind_index,u.email_blind_index);console.log('PASS actual verified reindex changes only blind indexes, preserves ciphertext');
proof=await verifyUserContactReadiness(pool,{sweepRunId:run,env,batchSize:1});assert(proof.ready&&proof.censusComplete);assert.equal(proof.counts.active_unclassified,'0');console.log('PASS actual complete authenticated census after valid reindex');
// CAS must lose to concurrent fresh canonical contact writer. Introduce a stale
// but valid cipher+index for this row, then simulate writer between read/update.
await db.query('UPDATE users SET email_blind_index=$2,phone_blind_index=$3 WHERE id=$1',[u.id,u.email_blind_index,u.phone_blind_index]);
const fresh=userContactColumns(u.id,{email:'new@example.test',phone:null},env);let mutated=false;
const raceDb={query:async(sql,params)=>{if(sql.startsWith('UPDATE users')&&!mutated){mutated=true;await db.query('UPDATE users SET email=$2,phone=$3,email_encrypted=$4,email_blind_index=$5,phone_encrypted=$6,phone_blind_index=$7 WHERE id=$1',[fresh.id,fresh.email,fresh.phone,fresh.email_encrypted,fresh.email_blind_index,fresh.phone_encrypted,fresh.phone_blind_index]);}return query(sql,params)}};
const raced=await reindexVerifiedUserContactBatch(raceDb,{env,batchSize:10,apply:true});assert.equal(raced.summary.skippedConcurrent,1);assert.equal((await db.query('SELECT email_blind_index FROM users WHERE id=$1',[u.id])).rows[0].email_blind_index,fresh.email_blind_index);console.log('PASS real CAS concurrent canonical writer wins');
await db.query('UPDATE users SET email_encrypted=$2 WHERE id=$1',[u.id,v.email_encrypted]);const invalid=await reindexVerifiedUserContactBatch(adapter,{env,batchSize:10,apply:true});assert.equal(invalid.summary.unverified,1);assert.equal((await db.query('SELECT email_encrypted FROM users WHERE id=$1',[u.id])).rows[0].email_encrypted,v.email_encrypted);console.log('PASS corrupted/wrong AAD ciphertext left untouched');
proof=await verifyUserContactReadiness(pool,{sweepRunId:run,env});assert(!proof.ready&&proof.reasons.includes('email_corrupt'));console.log('PASS corrupt current snapshot blocked');
const absent=await verifyUserContactReadiness(pool,{sweepRunId:'999',env});assert(!absent.ready&&!absent.censusComplete);console.log('PASS missing persisted run proof refused');
}finally{await db.close()}})().catch(e=>{console.error(e.message);process.exitCode=1});
