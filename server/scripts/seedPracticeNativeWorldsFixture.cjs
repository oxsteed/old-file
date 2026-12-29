'use strict';
// Only for the independent native PG16 fixture. Uses the same world creation,
// persona seed, and encrypted inbox capture service called by the mounted app.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { validateFixtureDsn, actualFixtureIdentity } = require('./verifyPracticeNativeFixture.cjs');
const { PRACTICE_PERSONAS, withPracticeWorld } = require('../practice/worldScope');

let phase='fixture-preflight';
// PostgreSQL object identifiers in this synthetic-only fixture are safe
// diagnostics; never print error.message, detail, values, query text or DSNs.
const safeIdentifier=value=>typeof value==='string'&&/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(value)?value:undefined;
const fixtureCatalog=new Map();

function failureReport(error,knownCatalog=fixtureCatalog) {
  const code=typeof error?.code==='string'&&/^[A-Z0-9_]{1,40}$/.test(error.code)?error.code:'FIXTURE_FAILURE';
  const schema=safeIdentifier(error?.schema),table=safeIdentifier(error?.table),constraint=safeIdentifier(error?.constraint);
  const known=schema==='public'&&table?knownCatalog.get(table):undefined;
  // Output names only if independently observed in the verified disposable
  // database's own public-schema catalog, never arbitrary error strings.
  return {error:'Native synthetic world creation failed',phase,code,
    schema:known?schema:undefined,table:known?table:undefined,
    constraint:known&&known.has(constraint)?constraint:undefined};
}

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
  try {
    await actualFixtureIdentity(check,'practice_fixture_app',env.PRACTICE_NATIVE_MARKER);
    const {rows}=await check.query(`SELECT t.relname AS table_name,i.relname AS object_name
      FROM pg_catalog.pg_index x JOIN pg_catalog.pg_class t ON t.oid=x.indrelid
      JOIN pg_catalog.pg_class i ON i.oid=x.indexrelid JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname='public' AND x.indisunique
      UNION SELECT t.relname,c.conname FROM pg_catalog.pg_constraint c
      JOIN pg_catalog.pg_class t ON t.oid=c.conrelid JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
      WHERE n.nspname='public'`);
    for(const row of rows){
      const table=safeIdentifier(row.table_name),name=safeIdentifier(row.object_name);
      if(!table||!name)continue;
      if(!fixtureCatalog.has(table))fixtureCatalog.set(table,new Set());
      fixtureCatalog.get(table).add(name);
    }
    assert.ok(fixtureCatalog.size>0,'verified fixture constraint catalog is empty');
  }
  finally { await check.end(); }
  const { createOrResumeWorld }=require('../services/practiceWorldService');
  const { captureOutboundMessage }=require('../services/practiceInboxService');
  const pool=require('../db');
  try {
    const worlds=[];
    for(const label of ['A','B']){
      phase='create-world-'+label;
      const world=await createOrResumeWorld({linkId:crypto.randomUUID(),displayName:`Synthetic native world ${label}`,language:'en',country:'US'});
      assert.deepEqual(world.personas.map(row=>row.persona).sort(),[...PRACTICE_PERSONAS].sort());
      phase='capture-inbox-'+label;
      const capture=await withPracticeWorld(world.worldId,()=>captureOutboundMessage({
        channel:'sms',to:'+15550100000',body:`Synthetic native fixture ${env.PRACTICE_NATIVE_MARKER} ${label}`,
      }));
      assert.equal(capture.captured,true);
      worlds.push(world);
    }
    phase='compare-world-identities';
    assert.notEqual(worlds[0].worldId,worlds[1].worldId);
    assert.equal(new Set(worlds.flatMap(world=>world.personas.map(p=>p.userId))).size,24);
    console.log(JSON.stringify({ready:true,worlds:2,distinctSyntheticIdentities:24,encryptedInboxCaptures:2}));
  } finally { await pool.end(); }
}
if(require.main===module)main().catch(error=>{console.error(JSON.stringify(failureReport(error)));process.exitCode=1;});
module.exports={failureReport};
