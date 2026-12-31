'use strict';
// Native synthetic loopback fixture only. Exact fixture directory/socket,
// role/database, server address and version must match before any DDL/DML.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {Pool}=require('pg');
const {generateExplicitKeyring,keyringStatus}=require('../utils/encryptionKeyring');
const {blindIndex}=require('../utils/blindIndex');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const {censusConfiguredUserContacts,runPrivateOwnerContactRepair,recordScopedContactVerification,verifyScopedContactVerification}=require('../services/userContactMissingPairRepair');
const {verifyOwnerContactRepairIntent,intentBytes}=require('./contactRepairOwnerIntent.cjs');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const root=process.argv[3],port=Number(process.argv[4]),pass=process.env.SYNTHETIC_FIXTURE_PASSWORD;
assert(process.argv.length===5&&process.argv[2]==='--native-owner-fixture'&&process.env.NODE_ENV==='synthetic-owner-fixture'
 &&/^\/tmp\/oxsteed-owner-contact-native\.[A-Za-z0-9]+$/.test(root)&&Number.isInteger(port)&&port>=1024&&port<=65535
 &&typeof pass==='string'&&/^[a-f0-9]{64}$/.test(pass));
const dir=fs.lstatSync(root);assert(dir.isDirectory()&&!dir.isSymbolicLink()&&(dir.mode&0o077)===0&&dir.uid===process.getuid());
const data=path.join(root,'data');
assert(fs.lstatSync(data).isDirectory()&&!fs.lstatSync(data).isSymbolicLink());
const env={OXSTEED_KEK:'a'.repeat(64),OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:'a'.repeat(64),version:'ownerfixture'})),ENCRYPTION_KEY:'b'.repeat(64),OXSTEED_BLIND_INDEX_KEY:'c'.repeat(64),OXSTEED_USERS_CONTACT_ENCRYPTED_READS:'false'};
const raw=Buffer.from(Object.entries(env).map(([k,v])=>k+'='+v).join('\n')+'\n');
const status=keyringStatus(env),expectedKeyProof={mode:status.mode,contactKeyId:status.activeKeyIds.contact,
 blindIndexKeySource:'dedicated',blindIndexProbe:blindIndex('contact-email','generic','oxsteed-users-contact-readiness-v1-public-probe',env)};
const marker=['00001_fixture.sql','applied','a'.repeat(64)];
const expectedScope={databaseName:'private_owner_contact_fixture',roleName:'synthetic_owner',schemaMigrationCount:1,migrationCatalogSha256:sha(JSON.stringify([marker]))};
const pool=new Pool({host:'127.0.0.1',port,user:expectedScope.roleName,password:pass,database:expectedScope.databaseName,ssl:false,max:2,connectionTimeoutMillis:5000,statement_timeout:15000});
async function target(){
 const {rows:[r]}=await pool.query(`SELECT current_database() db,current_user usr,host(inet_server_addr()) addr,
 current_setting('data_directory') datadir,current_setting('listen_addresses') listen,current_setting('server_version_num')::int AS version`);
 assert(r.db===expectedScope.databaseName&&r.usr===expectedScope.roleName&&r.addr==='127.0.0.1'&&r.datadir===data&&r.listen==='127.0.0.1'&&r.version>=160000&&r.version<170000);
}
function authorize(counts,override={}){
 const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
 const context={operationNonce:crypto.randomBytes(32).toString('hex'),sourceBase:'1'.repeat(40),ownerApprovalDigest:'2'.repeat(64),configDigest:sha(raw),backupDigest:'3'.repeat(64),fleetFenceDigest:'4'.repeat(64),recoveryDigest:'5'.repeat(64),operatorSourceDigest:'6'.repeat(64),expectedDbAddress:'127.0.0.1',expectedScope,approvedCounts:counts,expectedKeyProof,...override};
 const intent={...context,version:1,purpose:'users-contact-missing-pairs-only',expiresAt:Date.now()+300000};
 return {token:verifyOwnerContactRepairIntent({intent,signature:crypto.sign(null,intentBytes(intent),privateKey),publicKey:publicKey.export({type:'spki',format:'pem'}),expectedPublicKeySha256:sha(publicKey.export({type:'spki',format:'der'})),expectedContext:context}),nonce:context.operationNonce};
}
(async()=>{
 try{
  await target();
  await pool.query(`CREATE TABLE public.users(id uuid PRIMARY KEY,email text UNIQUE,phone text,phone_number text,
 email_encrypted text,email_blind_index text,phone_encrypted text,phone_blind_index text,deleted_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz,deletion_type text,deletion_scheduled_at timestamptz,original_email_hash text);
 CREATE UNIQUE INDEX uq_users_email_blind_index_active ON public.users(email_blind_index) WHERE email_blind_index IS NOT NULL AND deleted_at IS NULL;
 CREATE TABLE public._migrations(filename text PRIMARY KEY,status text,checksum text);`);
  await pool.query('INSERT INTO public._migrations VALUES($1,$2,$3)',marker);
  for(const n of ['20261227025501_user_internal_system_classification.sql','20261227051400_users_contact_successor_indexes.sql','20261217200000_encryption_rotation_runs.sql'])await pool.query(fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8'));
  for(let i=0;i<16;i++){
   const row=userContactColumns(generateUserId(),{email:'synthetic-'+i+'@example.invalid',phone:i<9?'+1555010'+String(1000+i):null},env);
   await pool.query('INSERT INTO users(id,email,phone,phone_number) VALUES($1,$2,$3,$4)',[row.id,row.email,row.phone,'unrelated']);
  }
  const first=await censusConfiguredUserContacts(pool,{env,expectedKeyProof,expectedScope});
  assert.equal(first.counts.missingPairs,25);assert.equal(first.counts.repairableRows,16);
  const journalRoot=path.join(root,'owner-journal');fs.mkdirSync(journalRoot,{mode:0o700});
  await assert.rejects(runPrivateOwnerContactRepair(pool,{authority:{},configBytes:raw,journalRoot}));
  const wrong=authorize(first.counts,{configDigest:'0'.repeat(64)});
  await assert.rejects(runPrivateOwnerContactRepair(pool,{authority:wrong.token,configBytes:raw,journalRoot}),{code:'contact_missing_pair_owner_config_digest'});
  const auth=authorize(first.counts);
  const result=await runPrivateOwnerContactRepair(pool,{authority:auth.token,configBytes:raw,journalRoot,batchSize:5});
  assert.equal(result.updatedRows,16);assert.equal(result.counts.verifiedRows,16);assert.equal(result.counts.missingPairs,0);
  assert.equal(result.independentReadbackVerified,true);assert.equal(result.activationChanged,false);
  assert.equal(result.productionAuthorized,true); // authentic synthetic coordinator intent, NOT actual owner permission
  assert.deepEqual((await pool.query("SELECT count(*)::int AS n FROM users WHERE phone_number='unrelated'")).rows[0],{n:16});
  assert.deepEqual(fs.readdirSync(path.join(journalRoot,auth.nonce)).sort(),['01-intent-recorded.json','02-commit-pending.json','03-commit-acknowledged.json','04-readback-verified.json']);
  await assert.rejects(runPrivateOwnerContactRepair(pool,{authority:auth.token,configBytes:raw,journalRoot}));
  const final=await censusConfiguredUserContacts(pool,{env,expectedKeyProof,expectedScope});assert.equal(final.counts.missingPairs,0);
  const evidence={env,expectedKeyProof,expectedScope,expectedCounts:final.counts,repairIntentDigest:result.intentDigest,batchSize:3};
  const usersBefore=(await pool.query('SELECT to_jsonb(u) AS row FROM public.users u ORDER BY id')).rows;
  const verified=await recordScopedContactVerification(pool,evidence);
  assert(verified.recorded&&!verified.globalSweep&&!verified.strictReadiness&&!verified.activationChanged);
  assert.deepEqual((await pool.query('SELECT to_jsonb(u) AS row FROM public.users u ORDER BY id')).rows,usersBefore);
  assert.deepEqual((await pool.query('SELECT mode,converted,skipped_concurrent,errors FROM encryption_rotation_runs')).rows,[{mode:'contact_verify',converted:0,skipped_concurrent:0,errors:0}]);
  assert((await verifyScopedContactVerification(pool,{...evidence,runId:verified.runId})).independentVerification);
  await assert.rejects(recordScopedContactVerification(pool,evidence),{code:'contact_missing_pair_verification_receipt_already_exists'});
  await assert.rejects(verifyScopedContactVerification(pool,{...evidence,runId:'9999'}),{code:'contact_missing_pair_verification_receipt_missing'});
  await assert.rejects(verifyScopedContactVerification(pool,{...evidence,repairIntentDigest:'0'.repeat(64),runId:verified.runId}),{code:'contact_missing_pair_verification_receipt_invalid'});
  await pool.query('UPDATE encryption_rotation_runs SET created_at=now()-interval \'25 hours\' WHERE id=$1',[verified.runId]);
  await assert.rejects(verifyScopedContactVerification(pool,{...evidence,runId:verified.runId}),{code:'contact_missing_pair_verification_receipt_invalid'});
  await pool.query('UPDATE encryption_rotation_runs SET created_at=now() WHERE id=$1',[verified.runId]);
  await pool.query('UPDATE users SET email_blind_index=NULL WHERE id=(SELECT id FROM users LIMIT 1)');
  await assert.rejects(verifyScopedContactVerification(pool,{...evidence,runId:verified.runId}),{code:'contact_missing_pair_verification_census_changed'});
  console.log('PASS contact-only persisted verification: independent native census, same users, duplicate/stale/wrong receipt and changed rows refused; no global sweep or activation');
  console.log('PASS synthetic native private owner adapter: signed count-bound 25-pair repair, two real sessions, journal, exact unchanged fields, one-use refusal; no live data');
 }finally{await pool.end();raw.fill(0);}
})().catch(e=>{console.error('Private native owner fixture refused',e?.code||e?.name||'failure');process.exitCode=1;});
