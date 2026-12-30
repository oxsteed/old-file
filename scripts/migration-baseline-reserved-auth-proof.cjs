'use strict';
// Synthetic clone only; never accepts an outside database or live DSN.
// The exact current app source tests actual controllers with mocked
// email/SMS/revocation; old recovery artifacts exist only in clone.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
function proveReservedAuth({root,repo,owner,password,db}){
 assert.equal(owner,'baseline_fixture_owner');assert.equal(db,'baseline_reference_fixture');assert.match(password,/^[a-f0-9]{64}$/);
 assert.equal(process.platform,'linux');assert.equal(process.env.PRACTICE_NATIVE_DISPOSABLE,'true');
 assert.equal(process.env.PRACTICE_NO_EGRESS_NET,fs.readlinkSync('/proc/self/ns/net'));
 assert.equal(root,process.env.PRACTICE_DISPOSABLE_ROOT);
 const psql='/usr/lib/postgresql/16/bin/psql',clone='baseline_auth_fixture';
 function control(sql){
  const result=cp.spawnSync(psql,['-X','-qAt','-v','ON_ERROR_STOP=1','--no-password','-h',root,'-p','5432','-U',owner,'-d','postgres'],{input:sql,encoding:'utf8',env:{...process.env,PGPASSWORD:password},timeout:30000});
  assert.equal(result.status,0,'Disposable auth clone control failed');
 }
 control(`CREATE DATABASE ${clone} TEMPLATE ${db};`);
 try{
  const server=path.join(repo,'server'),testPath='__tests__/baselineReservedIdentityAuth.db.test.js';
  const proof=path.join(root,'reserved-auth-test-result.json');
  const env={...process.env,NODE_ENV:'test',BASELINE_RESERVED_TEST_DATABASE_URL:`postgresql://${owner}:${password}@127.0.0.1:5432/${clone}?sslmode=disable`};
  for(const key of ['DATABASE_URL','MIGRATION_DATABASE_URL','PGPASSWORD','OXSTEED_MIGRATION_STRATEGY','OXSTEED_BASELINE_PROVISIONER_ROLE','OXSTEED_RUNTIME_ROLE'])delete env[key];
  const test=cp.spawnSync(process.execPath,[path.join(server,'node_modules/jest/bin/jest.js'),'--runInBand','--forceExit','--runTestsByPath',testPath,'--json','--outputFile',proof],{cwd:server,env,encoding:'utf8',timeout:120000,maxBuffer:4*1024*1024});
  if(test.status!==0||test.error){
   // Never emit Jest output: controller diagnostics might include the
   // synthetic reserved aliases/tokens. Names only, never assertion data.
   let summary={testRunFailed:true};
   try{const r=JSON.parse(fs.readFileSync(proof));summary={numTotalTests:r.numTotalTests,numPassedTests:r.numPassedTests,numFailedTests:r.numFailedTests,numPendingTests:r.numPendingTests,failedTitles:r.testResults.flatMap(t=>t.assertionResults.filter(a=>a.status==='failed').map(a=>a.title))};}catch{}
   console.error(JSON.stringify(summary));throw Error('Reserved identity clone native auth proof failed');
  }
  const result=JSON.parse(fs.readFileSync(proof));assert.equal(result.numTotalTests,2);assert.equal(result.numPassedTests,2);assert.equal(result.numFailedTests,0);assert.equal(result.numPendingTests,0);
  return {reservedIdentityCloneNativeAuthProof:true,reservedIdentityCount:2,reservedIdentityAuthTests:2,reservedIdentityLoginDenialVerified:true,reservedIdentityResetOtpDenialVerified:true,reservedIdentityFullAuthSurfaceVerified:false,actualProviderCalls:false};
 }finally{control(`DROP DATABASE ${clone} WITH (FORCE);`);}
}
module.exports={proveReservedAuth};
