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
const fixtureTriggerFunctions=new Set();
const failureOperations=new WeakMap();
// Exact static signals from repository guards; output only fixed labels,
// never the underlying message or PG context (which can include row values).
const staticGuardSignals=Object.freeze([
  {code:'23514',constraint:'oxsteed_practice_world_foreign_key',message:'practice world foreign-key boundary violation',label:'practice-world-foreign-key'},
  {code:'23514',message:'location_launch_required',label:'restaurant-location-launch-required'},
  {code:'23514',constraint:'bids_currency_matches_job',trigger:'bids_currency_and_minor_units',label:'bid-currency-mismatch'},
]);

function failedOperation(sql,knownCatalog=fixtureCatalog) {
  const text=typeof sql==='string'?sql:sql?.text;
  if(typeof text!=='string')return undefined;
  // Recognize only a leading fixed DML verb and a verified public table.
  const match=/^\s*(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:public\.)?([A-Za-z_][A-Za-z0-9_]{0,62})\b/i.exec(text);
  if(!match||!knownCatalog.has(match[2].toLowerCase()))return undefined;
  return {verb:match[1].toUpperCase().replace(/\s+/g,' '),table:match[2].toLowerCase()};
}
function traceFixtureQuery(query,args,knownCatalog=fixtureCatalog) {
  const operation=failedOperation(args[0],knownCatalog);
  function record(error){
    if(error&&typeof error==='object'&&operation&&!failureOperations.has(error))failureOperations.set(error,operation);
    return error;
  }
  if(typeof args.at(-1)==='function'){
    const callback=args.at(-1);args=[...args.slice(0,-1),(error,...values)=>callback(record(error),...values)];
  }
  try {
    const result=query(...args);
    return result&&typeof result.catch==='function'?result.catch(error=>{throw record(error);}):result;
  }catch(error){throw record(error);}
}
function traceFixturePool(pool) {
  const originalConnect=pool.connect.bind(pool),originalQuery=pool.query.bind(pool);
  const wrap=client=>new Proxy(client,{get(target,prop){
    const value=Reflect.get(target,prop,target);
    return prop==='query'?(...args)=>traceFixtureQuery(value.bind(target),args):
      (typeof value==='function'?value.bind(target):value);
  }});
  // Preserve both application pool contracts. The wrapper only records an
  // allowlisted failed operation; results/errors/transaction context remain
  // the original values, with no retry or fallback.
  pool.connect=callback=>typeof callback==='function'
    ?originalConnect((error,client,release)=>callback(error,client?wrap(client):client,release))
    :originalConnect().then(wrap);
  pool.query=(...args)=>traceFixtureQuery(originalQuery,args);
}

function failureReport(error,knownCatalog=fixtureCatalog,knownFunctions=fixtureTriggerFunctions) {
  const code=typeof error?.code==='string'&&/^[A-Z0-9_]{1,40}$/.test(error.code)?error.code:'FIXTURE_FAILURE';
  const schema=safeIdentifier(error?.schema),table=safeIdentifier(error?.table),constraint=safeIdentifier(error?.constraint);
  const known=schema==='public'&&table?knownCatalog.get(table):undefined;
  const functionName=typeof error?.where==='string'
    ?/PL\/pgSQL function (?:public\.)?([A-Za-z_][A-Za-z0-9_]{0,62})\(/.exec(error.where)?.[1]:undefined;
  const triggerFunction=knownFunctions.has(functionName)?functionName:undefined;
  const guard=staticGuardSignals.find(signal=>signal.code===code
    && (!signal.constraint||signal.constraint===constraint)
    && (!signal.message||signal.message===error?.message)
    && (!signal.trigger||signal.trigger===triggerFunction))?.label;
  // Output names only if independently observed in the verified disposable
  // database's own public-schema catalog, never arbitrary error strings.
  return {error:'Native synthetic world creation failed',phase,code,
    schema:known?schema:undefined,table:known?table:undefined,
    constraint:known&&known.has(constraint)?constraint:undefined,
    triggerFunction,guard,operation:failureOperations.get(error)};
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
    const triggerRows=await check.query(`SELECT DISTINCT p.proname AS function_name
      FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
      JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND NOT t.tgisinternal`);
    for(const row of triggerRows.rows){const name=safeIdentifier(row.function_name);if(name)fixtureTriggerFunctions.add(name);}
    assert.ok(fixtureTriggerFunctions.size>0,'verified fixture trigger catalog is empty');
  }
  finally { await check.end(); }
  const { createOrResumeWorld }=require('../services/practiceWorldService');
  const { captureOutboundMessage }=require('../services/practiceInboxService');
  const pool=require('../db');
  traceFixturePool(pool);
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
module.exports={failureReport,failedOperation,traceFixtureQuery,traceFixturePool};
