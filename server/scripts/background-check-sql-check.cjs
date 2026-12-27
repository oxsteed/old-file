'use strict';
// Synthetic in-memory PostgreSQL-compatible fixture. Requires an explicitly
// supplied local PGlite package; never loads actual database or provider clients.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const packagePath=process.env.BACKGROUND_PGLITE_MODULE;
if(!packagePath||!path.isAbsolute(packagePath))throw Error('Supply absolute local PGlite module path');
const {PGlite}=require(packagePath);
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'21'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'42'.repeat(32),CHECKR_WEBHOOK_SECRET:'fixture-secret'};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'pglitefixture'}));
const {insertBackgroundCheck,legacyIntegrity,strictValue,FIELDS,candidateIndex,encodeField}=require('../security/backgroundCheckIdentity');
const {backfillBackgroundChecks,verifyBackgroundChecks}=require('../security/backgroundCheckBackfill');
const userA='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',userB='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',userC='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CAND='Opaque-Fixture/A',INV='Invite-Fixture',report='Report-Fixture';
async function main(){
 const db=new PGlite(),events=[],queries=[];
 let inTx=false;
 const query=async(sql,params=[])=>{
   queries.push({sql,params});
   const result=await db.query(sql,params);
   if(sql==='BEGIN')inTx=true;
   if(sql==='COMMIT'||sql==='ROLLBACK')inTx=false;
   return {...result,rowCount:result.affectedRows??result.rows.length};
 };
 const client={query,release(){}},pool={query,connect:async()=>client};
 process.env={...env}; // only synthetic keys, no inherited connection settings
 const log={debug(){},info(){},error(){},warn(){}};
 const controllerPath=require.resolve('../controllers/verificationController');
 const gatePath=require.resolve('../security/backgroundCheckReadActivation');
 const helperPath=require.resolve('../security/backgroundCheckIdentity');
 const loggerPath=require.resolve('../utils/logger');
 const restoreLogger=require.cache[loggerPath];
 require.cache[loggerPath]={id:loggerPath,filename:loggerPath,loaded:true,exports:log};
 const originalLoad=Module._load;
 const direct={
   '../db':pool,
   stripe:()=>({}),
   'node-fetch':()=>{throw Error('External provider calls forbidden');},
   '../services/notificationService':{sendNotification:async data=>{assert.equal(inTx,false);events.push(data);}},
   '../utils/email':{sendEmail:async()=>{throw Error('External email forbidden');}},
   '../utils/emailTemplate':{renderOxSteedEmail:()=>({html:''})},
   '../utils/logger':log,
   '../middleware/errorHandler':{AppError:require('../utils/appError')},
   '../utils/i18n':{tNotif:key=>({title:key,body:key})},
   '../services/helperOnboarding':{isIdentityVerified:async()=>false},
 };
 function loadController(strict=false){
   // Source-mode test substitution only, real helper/query and transaction code.
   const gate=require.cache[gatePath],helper=require.cache[helperPath];
   if(strict){
     require.cache[gatePath]={...gate,exports:{BACKGROUND_CHECK_STRICT_READ:true}};
     delete require.cache[helperPath];
   }
   delete require.cache[controllerPath];
   Module._load=function(request,parent,isMain){
     if(parent?.filename===controllerPath&&Object.hasOwn(direct,request))return direct[request];
     return originalLoad.call(this,request,parent,isMain);
   };
   try{return require(controllerPath);}
   finally{
     Module._load=originalLoad;
     require.cache[gatePath]=gate;require.cache[helperPath]=helper;
   }
 }
 async function deliver(controller,id,candidate,rep,createdAt=Date.now()){
   const body=Buffer.from(JSON.stringify({id,type:'report.completed',created_at:new Date(createdAt).toISOString(),data:{object:{id:rep,candidate_id:candidate,adjudication:'clear'}}}));
   const req={body,headers:{'x-checkr-signature':crypto.createHmac('sha256',env.CHECKR_WEBHOOK_SECRET).update(body).digest('hex')}};
   let response,error;
   await controller.checkrWebhook(req,{json:data=>{response=data;}},err=>{error=err;});
   return {response,error};
 }
 const ddl=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
 try{
   // Real canonical background, receipt, badge and ordering schema; only
   // users/helper profiles fixture tables contain the specific projected fields.
   await db.exec(`CREATE TABLE users(id UUID PRIMARY KEY, background_check_status TEXT, background_check_passed BOOLEAN,
     background_check_passed_at TIMESTAMPTZ,background_check_expiry TIMESTAMPTZ,preferred_language TEXT);
     CREATE TABLE helper_profiles(user_id UUID PRIMARY KEY REFERENCES users(id),is_background_checked BOOLEAN);
     INSERT INTO users(id,background_check_status,preferred_language) VALUES ('${userA}','pending','en'),('${userB}','pending','en'),('${userC}','pending','en');
     INSERT INTO helper_profiles VALUES('${userA}',false),('${userB}',false),('${userC}',false);`);
   await db.exec(ddl('011_phase3_create_background_checks.sql'));
   await db.exec(ddl('207_webhook_event_receipts.sql'));
   await db.exec(ddl('522_webhook_event_ordering.sql'));
   await db.exec(ddl('797_webhook_event_watermarks.sql'));
   // Old nullable legacy record, no synthetic personal data.
   await query('INSERT INTO background_checks(id,user_id,checkr_candidate_id,checkr_invitation_id) VALUES($1,$2,$3,$4)',[-1,userC,'','Legacy-Invitation']);
   const migration=ddl('20261227023000_background_check_provider_id_encryption.sql');
   await db.exec(migration);await db.exec(migration);
   await insertBackgroundCheck(client,{userId:userA,candidateId:CAND,invitationId:INV},env);
   await insertBackgroundCheck(client,{userId:userB,candidateId:CAND.toLowerCase(),invitationId:'Other-Invite'},env);
   const a=(await query('SELECT * FROM background_checks WHERE user_id=$1',[userA])).rows[0];
   const b=(await query('SELECT * FROM background_checks WHERE user_id=$1',[userB])).rows[0];
   assert.notEqual(a.checkr_candidate_id_blind_index,b.checkr_candidate_id_blind_index);
   assert.equal(strictValue(a,FIELDS[2],env),null);
   assert.equal(legacyIntegrity(a,FIELDS[0],env),CAND);
   assert.throws(()=>strictValue({...a,id:b.id},FIELDS[0],env));
   await assert.rejects(query('UPDATE background_checks SET checkr_candidate_id_blind_index=$1 WHERE id=$2',[a.checkr_candidate_id_blind_index,b.id]));
   await assert.rejects(query('UPDATE background_checks SET checkr_invitation_id_present=false WHERE id=$1',[a.id]));
   // Owner proof classifies an empty string as present, null IDs as absent.
   const before=await backfillBackgroundChecks(client,{env});assert.equal(before.remaining,1);
   const prior=encodeField(-1,FIELDS[0],'',env);
   await query('UPDATE background_checks SET checkr_candidate_id_encrypted=$1,checkr_candidate_id_blind_index=$2 WHERE id=-1',[prior.checkr_candidate_id_encrypted,prior.checkr_candidate_id_blind_index]);
   let raced=false;
   const racing={query:async(sql,params)=>{
     const result=await query(sql,params);
     if(!raced&&sql.includes('SELECT id,checkr_candidate_id')&&sql.includes('IS NULL')){
       raced=true;await query('UPDATE background_checks SET checkr_invitation_id=$1 WHERE id=-1',['Updated-Legacy-Invitation']);
     }
     return result;
   }};
   const race=await backfillBackgroundChecks(racing,{apply:true,env,batchSize:1,maxBatches:1});
   assert.equal(race.converted,0);assert.equal(race.concurrent,1);assert.equal(race.remaining,1);
   assert.equal((await backfillBackgroundChecks(client,{apply:true,env})).converted,1);
   const legacy=(await query('SELECT * FROM background_checks WHERE user_id=$1',[userC])).rows[0];
   assert.equal(strictValue(legacy,FIELDS[0],env),'');
   assert.equal(strictValue(legacy,FIELDS[2],env),null);
   assert.equal(strictValue(legacy,FIELDS[1],env),'Updated-Legacy-Invitation');
   assert.equal(legacy.checkr_candidate_id_encrypted,prior.checkr_candidate_id_encrypted);
   assert.equal((await verifyBackgroundChecks(client,{batchSize:4,maxBatches:2,env})).zeroCoverageDebt,true);
   assert.equal((await verifyBackgroundChecks(client,{batchSize:1,maxBatches:1,env})).zeroCoverageDebt,false);
   const controller=loadController();
   // Wrong-row ciphertext must abort and roll back a real receipt before update.
   await query('UPDATE background_checks SET checkr_invitation_id_encrypted=$1 WHERE id=$2',[b.checkr_invitation_id_encrypted,a.id]);
   const rejected=await deliver(controller,'retry-event',CAND,report);
   assert(rejected.error);assert.equal((await query('SELECT count(*)::int AS n FROM webhook_event_receipts')).rows[0].n,0);
   assert.equal((await query('SELECT background_check_status FROM users WHERE id=$1',[userA])).rows[0].background_check_status,'pending');
   assert.equal(events.length,0);
   await query('UPDATE background_checks SET checkr_invitation_id_encrypted=$1 WHERE id=$2',[a.checkr_invitation_id_encrypted,a.id]);
   // Failure AFTER report SQL (during user projection) rolls back report + receipt.
   await db.exec("ALTER TABLE users ADD CONSTRAINT fixture_reject_pass CHECK(background_check_status <> 'passed')");
   assert((await deliver(controller,'retry-event',CAND,report)).error);
   assert.equal((await query('SELECT checkr_report_id FROM background_checks WHERE id=$1',[a.id])).rows[0].checkr_report_id,null);
   assert.equal((await query('SELECT count(*)::int AS n FROM webhook_event_receipts')).rows[0].n,0);
   await db.exec('ALTER TABLE users DROP CONSTRAINT fixture_reject_pass');
   const time=Date.now();
   const success=await deliver(controller,'retry-event',CAND,report,time);
   assert.deepEqual(success.response,{received:true});assert(!success.error);assert.equal(events.length,1);
   assert.equal((await query('SELECT status FROM webhook_event_receipts WHERE event_id=$1',['retry-event'])).rows[0].status,'processed');
   const saved=(await query('SELECT * FROM background_checks WHERE id=$1',[a.id])).rows[0];
   assert.equal(strictValue(saved,FIELDS[2],env),report);
   assert.equal((await query('SELECT background_check_status FROM users WHERE id=$1',[userA])).rows[0].background_check_status,'passed');
   assert.equal((await query('SELECT is_background_checked FROM helper_profiles WHERE user_id=$1',[userA])).rows[0].is_background_checked,true);
   assert.equal((await query('SELECT count(*)::int AS n FROM badges WHERE user_id=$1',[userA])).rows[0].n,1);
   assert.deepEqual((await deliver(controller,'retry-event',CAND,report,time)).response,{received:true,duplicate:true});
   assert.deepEqual((await deliver(controller,'old-event',CAND,'Older',time-60000)).response,{received:true});
   assert.equal(events.length,1);
   // Source-mode strict actually executes BI lookup without plaintext projection.
   const strictController=loadController(true);
   const strictResult=await deliver(strictController,'strict-event',CAND.toLowerCase(),'Strict report',time+1000);
   assert.deepEqual(strictResult.response,{received:true});
   const lock=queries.filter(q=>q.sql.includes('FOR UPDATE')).at(-1);
   assert(lock.sql.includes('WHERE checkr_candidate_id_blind_index=$1'));
   assert(!/\bcheckr_(?:candidate|report|invitation)_id\b|SELECT\s+\*/i.test(lock.sql));
   assert.equal(lock.params[0],candidateIndex(CAND.toLowerCase(),env));
   assert.equal((await query('SELECT checkr_report_id FROM background_checks WHERE id=$1',[a.id])).rows[0].checkr_report_id,report);
   assert.equal((await query('SELECT checkr_report_id FROM background_checks WHERE id=$1',[b.id])).rows[0].checkr_report_id,'Strict report');
   const proof=await verifyBackgroundChecks(client,{batchSize:5,maxBatches:1,env});
   assert.equal(proof.zeroCoverageDebt,true);
   assert.equal(proof.keyProof.activeBackgroundKeyId,'background-pglitefixture');
   assert.deepEqual(proof.verifiedCipherKeyIds,['background-pglitefixture']);
   const noKeyring={...env,OXSTEED_DEK_KEYRING:undefined};
   await assert.rejects(verifyBackgroundChecks(client,{env:noKeyring}));
   await assert.rejects(backfillBackgroundChecks(client,{apply:true,env:{...env,OXSTEED_BLIND_INDEX_KEY:undefined}}));
   // Prove changed BI key does not claim successful verification.
   assert.equal((await verifyBackgroundChecks(client,{batchSize:5,maxBatches:1,env:{...env,OXSTEED_BLIND_INDEX_KEY:'45'.repeat(32)}})).zeroCoverageDebt,false);
   console.log('PASS: real synthetic canonical DDL, additive migration twice, bound dual-write/BI uniqueness/nulls, exact authenticated controller receipt+rollback+retry+watermark+projections, strict SQL scope, owner proof.');
 }finally{
   Module._load=originalLoad;
   if(restoreLogger)require.cache[loggerPath]=restoreLogger;else delete require.cache[loggerPath];
   await db.close();
 }
}
main().catch(error=>{console.error(error instanceof assert.AssertionError?'Synthetic assertion failed':'Synthetic SQL fixture failed');process.exitCode=1;});
