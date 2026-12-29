'use strict';
// Disposable PG16 + local object fixture only. Exercise the physical purge
// entrypoint, then independently inspect every world-scoped relation and the
// private local object files. No production or real bucket access.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {validateFixtureDsn,actualFixtureIdentity}=require('./verifyPracticeNativeFixture.cjs');
const {normalizeWorldId}=require('../practice/worldScope');
const {fixtureObjectPath,assertSafeKey,BUCKET}=require('./practiceMountedLocalDependencies.cjs');
const quote=name=>'"'+String(name).replace(/"/g,'""')+'"';

async function main(){
  const env=process.env;
  assert.ok(process.argv.includes('--verify-disposable-cleanup')&&env.PRACTICE_NATIVE_DISPOSABLE==='true'&&env.PRACTICE_NO_EGRESS_NET===fs.readlinkSync('/proc/self/ns/net'));
  assert.ok(/^fixture-[0-9a-f]{32}$/.test(env.PRACTICE_NATIVE_MARKER));
  assert.equal(env.OXSTEED_APP_MODE,'practice');
  assert.equal(env.AWS_S3_BUCKET,BUCKET);
  assert.equal(env.AWS_S3_ENDPOINT,'https://practice-store.test:9444');
  const [oldWorld,newWorld,otherWorld,oldKey,otherKey]=process.argv.slice(3);
  assert.ok([oldWorld,newWorld,otherWorld].every(normalizeWorldId)&&new Set([oldWorld,newWorld,otherWorld]).size===3);
  assertSafeKey(oldKey);assertSafeKey(otherKey);
  assert.ok(oldKey.startsWith('practice-worlds/'+oldWorld+'/')&&otherKey.startsWith('practice-worlds/'+otherWorld+'/'));
  const root=fs.realpathSync(env.PRACTICE_DISPOSABLE_ROOT);
  const oldObject=fixtureObjectPath(root,oldKey),otherObject=fixtureObjectPath(root,otherKey);
  assert.ok(fs.existsSync(oldObject)&&fs.existsSync(otherObject));
  const preservedObject=fs.readFileSync(otherObject);
  const ownerDsn=validateFixtureDsn(env.PRACTICE_NATIVE_OWNER_URL,'practice_fixture_owner');
  assert.equal(env.MIGRATION_DATABASE_URL,ownerDsn);
  const {Client}=require('pg');
  const owner=new Client({connectionString:ownerDsn,connectionTimeoutMillis:3000,statement_timeout:30000});
  await owner.connect();
  try{
    await actualFixtureIdentity(owner,'practice_fixture_owner',env.PRACTICE_NATIVE_MARKER);
    const worlds=()=>owner.query('SELECT practice_world_id AS id,status FROM practice_worlds ORDER BY practice_world_id');
    const before=(await worlds()).rows;
    assert.equal(before.find(r=>r.id===oldWorld)?.status,'retired');
    assert.deepEqual(before.filter(r=>r.status==='active').map(r=>r.id).sort(),[newWorld,otherWorld].sort());
    assert.equal(before.length,3);
    const triggers=()=>owner.query(`SELECT t.tgrelid::text AS rel,t.tgname,t.tgenabled FROM pg_catalog.pg_trigger t
      JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' ORDER BY t.tgrelid,t.tgname`);
    const beforeTriggers=(await triggers()).rows;
    assert.ok(beforeTriggers.length>0);
    const tables=await owner.query(`SELECT n.nspname AS schema_name,c.relname AS relation_name
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attname='practice_world_id' AND NOT a.attisdropped
      WHERE c.relkind IN ('r','p') AND c.relname<>'_migrations'
      AND n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname !~ '^pg_(toast|temp|toasted_temp)_'
      ORDER BY n.nspname,c.relname`);
    assert.ok(tables.rows.length>1000);
    async function coreCounts(world){const out={};for(const table of ['users','practice_world_personas','practice_inbox_messages','food_orders'])
      out[table]=(await owner.query('SELECT count(*)::int AS n FROM '+quote(table)+' WHERE practice_world_id=$1',[world])).rows[0].n;return out;}
    const oldCounts=await coreCounts(oldWorld),otherCounts=await coreCounts(otherWorld),newCounts=await coreCounts(newWorld);
    assert.equal(oldCounts.users,12);assert.equal(otherCounts.users,12);assert.equal(newCounts.users,12);
    assert.ok(oldCounts.practice_inbox_messages>0&&otherCounts.practice_inbox_messages>0);
    const cleanup=require('../../scripts/practice-world-cleanup');
    const result=await cleanup.main(env);
    assert.equal(result.examined,1);assert.equal(result.results.length,1);
    assert.equal(result.results[0].worldId,oldWorld);assert.equal(result.results[0].deleted,true);
    assert.ok(result.results[0].rowCount>0&&result.results[0].uploadCount>0);
    for(const table of tables.rows){
      const count=await owner.query('SELECT count(*)::int AS n FROM '+quote(table.schema_name)+'.'+quote(table.relation_name)+' WHERE practice_world_id=$1',[oldWorld]);
      assert.equal(count.rows[0].n,0,'retired fixture world row survived physical purge');
    }
    const after=(await worlds()).rows;
    assert.deepEqual(after.map(r=>r.id).sort(),[newWorld,otherWorld].sort());assert.ok(after.every(r=>r.status==='active'));
    assert.deepEqual(await coreCounts(otherWorld),otherCounts);assert.deepEqual(await coreCounts(newWorld),newCounts);
    assert.deepEqual((await triggers()).rows,beforeTriggers,'all original public trigger modes must be restored');
    assert.ok(!fs.existsSync(oldObject));assert.deepEqual(fs.readFileSync(otherObject),preservedObject);
    // No other obsolete objects remain under the old prefix.
    for(const f of fs.readdirSync(path.join(root,'objects'))){
      const row=JSON.parse(fs.readFileSync(path.join(root,'objects',f),'utf8'));
      assert.ok(!row.key.startsWith('practice-worlds/'+oldWorld+'/'));
    }
    console.log(JSON.stringify({ready:true,fixture:'physical-cleanup',retiredWorldRowsRemoved:true,checkedRelations:tables.rows.length,deletedObjects:result.results[0].uploadCount,
      activeWorldsPreserved:true,activeObjectPreserved:true,triggerModesRestored:true}));
  }finally{await owner.end();}
}
if(require.main===module)main().catch(error=>{console.error('Disposable physical-cleanup fixture failed:',error.code||error.name);process.exitCode=1;});
