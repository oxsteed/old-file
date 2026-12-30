'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {validateFreshBootstrapEntry,bootstrapFreshBaseline}=require('../server/scripts/bootstrap-fresh-baseline.cjs');
const args=['--prove-disposable-native-journal','/tmp/fixture/migration-baseline-native-journal-1640'];
const env={OXSTEED_MIGRATION_STRATEGY:'fresh-baseline',OXSTEED_BASELINE_PROVISIONER_ROLE:'baseline_fixture_owner',PRACTICE_NATIVE_DISPOSABLE:'true',PRACTICE_NO_EGRESS_NET:'net:[123]',PRACTICE_DISPOSABLE_ROOT:'/tmp/fixture',NODE_ENV:'test'};
test('explicit gated provisioner command yields disposable-only plan, never production admission',()=>{
 const p=validateFreshBootstrapEntry(env,args,'linux');
 assert.equal(p.syntheticOnly,true);assert.equal(p.baselineActivationAuthorized,false);
 for(const [override,code] of [
  [{OXSTEED_MIGRATION_STRATEGY:''},'BASELINE_EXPLICIT_PROVISIONER_REQUIRED'],
  [{OXSTEED_BASELINE_PROVISIONER_ROLE:'app'},'BASELINE_EXPLICIT_PROVISIONER_REQUIRED'],
  [{PRACTICE_NATIVE_DISPOSABLE:''},'BASELINE_DISPOSABLE_ISOLATION_REQUIRED'],
  [{NODE_ENV:'production'},'BASELINE_DISPOSABLE_ISOLATION_REQUIRED'],
  [{DATABASE_URL:'synthetic-denied'},'BASELINE_ORDINARY_CONNECTION_REFUSED'],
  [{OXSTEED_RUNTIME_ROLE:'combined'},'BASELINE_APPLICATION_STARTUP_REFUSED']
 ])assert.throws(()=>validateFreshBootstrapEntry({...env,...override},args,'linux'),{code});
 assert.throws(()=>validateFreshBootstrapEntry(env,args,'darwin'),{code:'BASELINE_DISPOSABLE_ISOLATION_REQUIRED'});
 assert.throws(()=>validateFreshBootstrapEntry(env,['--actual',args[1]],'linux'),{code:'BASELINE_EXPLICIT_DISPOSABLE_COMMAND_REQUIRED'});
});
test('a caller-supplied synthetic plan cannot invoke actual native process admission',async()=>{
 await assert.rejects(bootstrapFreshBaseline({env,args}));
});
