'use strict';
// Exercise the real vendor adapter against a local synthetic hash-only
// endpoint. No actual image, external provider account or production data.
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {validateFixtureDsn,actualFixtureIdentity}=require('./verifyPracticeNativeFixture.cjs');
const {normalizeWorldId,withPracticeWorld}=require('../practice/worldScope');
const {assertSafeKey,BUCKET}=require('./practiceMountedLocalDependencies.cjs');
async function main(){
  const env=process.env;
  const [flag,world,key]=process.argv.slice(2);
  assert.equal(flag,'--check-disposable-local-hash');assert.ok(normalizeWorldId(world));
  assertSafeKey(key);assert.ok(key.startsWith('practice-worlds/'+world+'/'));
  assert.ok(env.PRACTICE_NATIVE_DISPOSABLE==='true'&&env.PRACTICE_NO_EGRESS_NET===fs.readlinkSync('/proc/self/ns/net'));
  assert.ok(/^fixture-[0-9a-f]{32}$/.test(env.PRACTICE_NATIVE_MARKER));
  assert.equal(env.OXSTEED_APP_MODE,'practice');assert.equal(env.AWS_S3_BUCKET,BUCKET);
  assert.equal(env.AWS_S3_ENDPOINT,'https://practice-store.test:9444');assert.equal(env.CSAM_VENDOR,'thorn');
  assert.equal(env.CSAM_THORN_BASE_URL,'https://practice-store.test:9445');assert.ok(/^[a-f0-9]{64}$/.test(env.CSAM_THORN_API_KEY));
  assert.equal(env.DATABASE_URL,validateFixtureDsn(env.PRACTICE_NATIVE_APP_URL,'practice_fixture_app'));
  for(const k of ['MIGRATION_DATABASE_URL','PRACTICE_NATIVE_OWNER_URL','PRACTICE_NATIVE_STANDARD_PROBE_URL'])assert.ok(!env[k]);
  const {Client}=require('pg'),client=new Client({connectionString:env.DATABASE_URL,connectionTimeoutMillis:3000});
  await client.connect();
  try{await actualFixtureIdentity(client,'practice_fixture_app',env.PRACTICE_NATIVE_MARKER);}finally{await client.end();}
  const pool=require('../db');
  const countFile=path.join(fs.realpathSync(env.PRACTICE_DISPOSABLE_ROOT),'hash-fixture-count');
  const count=()=>fs.existsSync(countFile)?fs.readFileSync(countFile,'utf8').split('\n').filter(x=>x==='1').length:0;
  const before=count();
  try{
    const worldState=await withPracticeWorld(world,()=>pool.query('SELECT status FROM practice_worlds WHERE practice_world_id=$1',[world]));
    assert.equal(worldState.rows[0]?.status,'active');
    const verdict=await withPracticeWorld(world,()=>require('../services/csamCheckService').checkVideo(crypto.randomUUID(),key));
    assert.equal(verdict,'pass');assert.equal(count(),before+1);
    console.log(JSON.stringify({ready:true,localHashOnly:true,adapter:'thorn-fixture'}));
  }finally{await pool.end();}
}
if(require.main===module)main().catch(error=>{console.error('Disposable local hash adapter check failed:',error.code||error.name);process.exitCode=1;});
