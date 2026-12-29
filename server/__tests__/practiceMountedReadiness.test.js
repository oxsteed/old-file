'use strict';
jest.mock('../db',()=>({query:jest.fn()}));
const {execFileSync}=require('node:child_process');
const path=require('node:path');
const {getRelease,getReleaseMetadata}=require('../utils/release');
const {getCreditRailPrerequisites,assertCreditRailEnabled,createCreditHoldInTransaction}=require('../services/oxsteedCreditService');
const {parseReport}=require('../scripts/reportPracticeMountedStartupFailure.cjs');
const customer='89abcdef-0123-4567-89ab-cdef01234567';

test('unmonitored production-configured practice cannot enable Credit or create a hold',async()=>{
  const previous={...process.env};
  Object.assign(process.env,{NODE_ENV:'production',OXSTEED_APP_MODE:'practice',SENTRY_ENABLED:'false',
    REDIS_URL:'redis://practice-redis:6379',OXSTEED_CREDIT_LEDGER_HMAC_SECRET:'a'.repeat(64)});
  delete process.env.SENTRY_DSN;
  try{
    const prereq=getCreditRailPrerequisites();
    expect(prereq).toMatchObject({sharedRedisConfigured:true,dedicatedLedgerSecretConfigured:true,
      serverErrorMonitoringConfigured:false,readyForProductionActivation:false});
    const client={query:jest.fn(async sql=>String(sql).includes('FROM feature_flags')?{rows:[{is_enabled:false}]}:{rows:[]})};
    await expect(assertCreditRailEnabled(client,{bypassFreeze:true})).rejects.toMatchObject({code:'credit_rail_suspended'});
    // Production rule cache is intentionally absent in this unit fixture;
    // exercise the subsequent real suspended-rail choke point using the
    // existing non-production limit rule fallback, never the provider.
    process.env.NODE_ENV='test';
    await expect(createCreditHoldInTransaction(client,{customerId:customer,actorUserId:customer,partnerId:1,
      amountCents:100,currencyCode:'USD',idempotencyKey:'synthetic-practice-hold'})).rejects.toMatchObject({code:'credit_rail_suspended'});
    expect(client.query.mock.calls.some(([sql])=>/\b(?:INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/i.test(sql))).toBe(false);
    expect(client.query.mock.calls.some(([sql])=>String(sql).includes('FROM feature_flags'))).toBe(true);
  }finally{process.env=previous;}
});
test('mounted fixture release identity is actual checked-out SHA; absent identity is not silently accepted',()=>{
  const root=path.resolve(__dirname,'../..');
  const actual=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
  expect(actual).toMatch(/^[a-f0-9]{40}$/);
  const env={COMMIT_SHA:actual,GIT_SHA:actual,SOURCE_COMMIT:actual};
  expect(getRelease(env)).toBe(actual);
  expect(getReleaseMetadata(env)).toMatchObject({release:actual,gitSha:actual});
  expect(getRelease({},path.join(root,'nonexistent-practice-release-fixture'))).toBeNull();
});
test('startup diagnostic reports only verified fixed failure categories, never payloads or arbitrary paths',()=>{
  const root=path.resolve(__dirname,'../..');
  const records=[
    {msg:'Practice database isolation verified before traffic'},
    {msg:'Fatal server error',error:'Application dependencies are not ready: '+JSON.stringify({
      release:{ok:false,error:'release identifier is missing'},creditRail:{ok:false,error:'Server error monitoring is required before enabling OxSteed Credit'},
      disk:{ok:false,requiredForTraffic:false},unknown:{ok:false,error:'SECRET_VALUE'}}),
      stack:' at '+root+'/server/index.js:1200:1 SECRET_STACK'},
  ].map(JSON.stringify).join('\n');
  const report=parseReport(records,root);
  expect(report.failedChecks).toEqual(['release','creditRail']);
  expect(report.signals).toEqual(['release-identifier-required','credit-monitoring-required']);
  expect(JSON.stringify(report)).not.toContain('SECRET');
  expect(JSON.stringify(report)).not.toContain(root);
});

test('mounted practice fixture matches deployed combined worker topology without fake delegated readiness',()=>{
  const root=path.resolve(__dirname,'../..');
  const read=relative=>execFileSync('git',['show',`HEAD:${relative}`],{cwd:root,encoding:'utf8'});
  const compose=read('docker-compose.practice.yml').split('  practice-app:')[1];
  const fixture=require('node:fs').readFileSync(path.join(root,'scripts/provision-practice-mounted-ci.sh'),'utf8');
  expect(compose).toMatch(/OXSTEED_RUNTIME_ROLE: combined/);
  expect(compose).toMatch(/OXSTEED_MANAGED_WORKER: "false"/);
  const role=fixture.match(/OXSTEED_RUNTIME_ROLE=(\w+) OXSTEED_MANAGED_WORKER=(\w+)/);
  expect(role?.slice(1)).toEqual(['combined','false']);
  const {runtimeRole,runsBackgroundWorkers,usesManagedWorkerHandoff}=require('../utils/runtimeRole');
  const env={OXSTEED_RUNTIME_ROLE:role[1],OXSTEED_MANAGED_WORKER:role[2]};
  expect(runtimeRole(env)).toBe('combined');
  expect(runsBackgroundWorkers(env)).toBe(true);
  expect(usesManagedWorkerHandoff(env)).toBe(false);
  expect(fixture).not.toMatch(/BACKGROUND_READINESS_(?:FALLBACK_)?URL=/);
  expect(fixture).toContain('x.checks?.workers?.ok!==true||x.checks?.workers?.mode!=="combined"');
});
