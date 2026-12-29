'use strict';
// Only for the independent native PG16 fixture. Uses the same world creation,
// persona seed, and encrypted inbox capture service called by the mounted app.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { validateFixtureDsn, actualFixtureIdentity } = require('./verifyPracticeNativeFixture.cjs');
const { PRACTICE_PERSONAS, withPracticeWorld } = require('../practice/worldScope');

async function main() {
  const env=process.env;
  assert.ok(process.argv.includes('--seed-disposable-native'));
  assert.equal(env.PRACTICE_NATIVE_DISPOSABLE,'true');
  assert.ok(env.PRACTICE_NO_EGRESS_NET && fs.readlinkSync('/proc/self/ns/net')===env.PRACTICE_NO_EGRESS_NET);
  assert.ok(/^fixture-[0-9a-f]{32}$/.test(env.PRACTICE_NATIVE_MARKER));
  assert.equal(env.OXSTEED_APP_MODE,'practice');
  assert.equal(env.DATABASE_URL,validateFixtureDsn(env.PRACTICE_NATIVE_APP_URL,'practice_fixture_app'));
  // This process does not receive the synthetic migration owner or ordinary
  // probe secrets, much less production secrets.
  for(const key of ['PRACTICE_NATIVE_OWNER_URL','MIGRATION_DATABASE_URL','PRACTICE_NATIVE_STANDARD_PROBE_URL'])assert.ok(!env[key]);
  const { Client }=require('pg');
  const check=new Client({connectionString:env.DATABASE_URL,connectionTimeoutMillis:3000});
  await check.connect();
  try { await actualFixtureIdentity(check,'practice_fixture_app',env.PRACTICE_NATIVE_MARKER); }
  finally { await check.end(); }
  const { createOrResumeWorld }=require('../services/practiceWorldService');
  const { captureOutboundMessage }=require('../services/practiceInboxService');
  const pool=require('../db');
  try {
    const worlds=[];
    for(const label of ['A','B']){
      const world=await createOrResumeWorld({linkId:crypto.randomUUID(),displayName:`Synthetic native world ${label}`,language:'en',country:'US'});
      assert.deepEqual(world.personas.map(row=>row.persona).sort(),[...PRACTICE_PERSONAS].sort());
      const capture=await withPracticeWorld(world.worldId,()=>captureOutboundMessage({
        channel:'sms',to:'+15550100000',body:`Synthetic native fixture ${env.PRACTICE_NATIVE_MARKER} ${label}`,
      }));
      assert.equal(capture.captured,true);
      worlds.push(world);
    }
    assert.notEqual(worlds[0].worldId,worlds[1].worldId);
    assert.equal(new Set(worlds.flatMap(world=>world.personas.map(p=>p.userId))).size,24);
    console.log(JSON.stringify({ready:true,worlds:2,distinctSyntheticIdentities:24,encryptedInboxCaptures:2}));
  } finally { await pool.end(); }
}
if(require.main===module)main().catch(error=>{console.error('Native synthetic world creation failed:',error.code||error.name);process.exitCode=1;});
