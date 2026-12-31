'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {COLUMNS,EMPTY_TABLES,GENERATION_COLUMNS,censusInitialBlindIndexRoot:census}=require('./initialBlindIndexRootCensus.cjs');
const {tables}=require('../security/dataClassificationRegistry.json');
const history=[{filename:'00001_fixture.sql',status:'applied',checksum:'a'.repeat(64)}];
const scope={databaseName:'synthetic_db',roleName:'synthetic',schemaMigrationCount:1,
 migrationCatalogSha256:crypto.createHash('sha256').update(JSON.stringify([Object.values(history[0])])).digest('hex')};
function fake({scopeOverride={},extraColumn=false,missingMeta=false,drift=false,nonzero=false,metadata=false,nonempty=false}={}){
 const calls=[];let scopes=0;
 return {calls,query:async(sql,params)=>{
  calls.push(sql);
  if(sql.startsWith('SELECT current_database'))return{rows:[{db:'synthetic_db',active_role:'synthetic',login:'synthetic',recovery:false,ro:'on',isolation:'repeatable read',rls:'off',pid:drift?++scopes:1,...scopeOverride}]};
  if(sql.startsWith('SELECT filename'))return{rows:history};
  if(sql.includes('pg_catalog.pg_attribute'))return{rows:(sql.includes('ANY($1')?(missingMeta?GENERATION_COLUMNS.slice(1):GENERATION_COLUMNS):extraColumn?[...COLUMNS,'public.zz.new_blind_index']:COLUMNS).map(name=>({name,kind:'r'}))};
  if(sql.startsWith('SELECT count'))return{rows:[{n:sql.includes(' WHERE ')?(sql.includes('source_content_index_generation')&&metadata?1:sql.includes('email_blind_index')&&nonzero?1:0):nonempty?1:0}]};
  throw Error('Unexpected SQL');
 }};
}
test('reviewed persisted index inventory matches classification registry, includes clinic and evidence metadata',()=>{
 const actual=[];
 for(const [t,cs] of Object.entries(tables))for(const c of Object.keys(cs))if(c.endsWith('_blind_index'))actual.push(t+'.'+c);
 assert.deepEqual([...actual].sort(),COLUMNS);assert.equal(COLUMNS.length,20);
 assert.equal(EMPTY_TABLES.length,8);assert.equal(GENERATION_COLUMNS.length,9);
});
test('exact aggregate zero report cannot claim writer fence, cache, key or actual authority',async()=>{
 const d=fake(),r=await census(d,scope);assert.equal(r.databaseEmptyOfReviewedMaterial,true);
 assert.equal(r.columnsChecked,20);assert.equal(r.evidenceTablesChecked,8);
 assert.equal(r.externalWriterFenceVerified,false);assert.equal(r.redisAndCachesVerified,false);
 assert.equal(r.productionAuthorized,false);assert.equal(r.rootChangeAuthorized,false);
 assert(d.calls.every(s=>s.startsWith('SELECT')));
 assert.equal(d.calls.filter(s=>s.startsWith('SELECT count')).length,37);
});
test('counts never mask persisted hash, generation or evidence',async()=>{
 for(const opt of [{nonzero:true},{metadata:true},{nonempty:true}]){
  const r=await census(fake(opt),scope);assert.equal(r.databaseEmptyOfReviewedMaterial,false);
 }
});
test('wrong role, primary, txn, missing/new catalog, or backend switch refuses',async()=>{
 for(const opt of [{scopeOverride:{active_role:'other'}},{scopeOverride:{recovery:true}},{scopeOverride:{ro:'off'}},
  {scopeOverride:{rls:'on'}},{scopeOverride:{isolation:'read committed'}},{extraColumn:true},{missingMeta:true},{drift:true}]){
  await assert.rejects(census(fake(opt),scope),{code:'initial_blind_index_census_refused'});
 }
 await assert.rejects(census(fake(),{...scope,migrationCatalogSha256:'b'.repeat(64)}),{code:'initial_blind_index_census_refused'});
});
