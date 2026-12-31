'use strict';
// Exact native upgrade proof for the reviewed 525cf57 -> PR #1665 SQL delta.
// The protected job owns this fresh synthetic PostgreSQL/PostGIS service.
// This is not a production migration entrypoint and admits no arbitrary DSN.
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const fixtureUrl='postgresql://oxsteed:migration-rehearsal-password@127.0.0.1:5432/credit_card_security_test?sslmode=disable';
const baselineCount=1654, tailCount=30;
const baseCutoff='20261231004510_identity_verified_name_private.sql';
const firstTail='20261231055900_business_no_show_notice_retry.sql';
const lastTail='20261231171310_guest_inquiry_digest_batches.sql';
const baselineDigest='2ad21086b8f16fca135f0e6e11bac59d03adb0a4a670a90dd5a92ccaa9fa15cb';
const tailDigest='ca6ce552ce81a0d3c2b3c401c3bc8c11ecf012ee81d69ce4e1ef0962233370a3';
const digest=rows=>crypto.createHash('sha256').update(JSON.stringify(rows.map(x=>[x.filename,x.sha256]))).digest('hex');
function exactCatalog(){
 const {files}=require('../server/services/migrationLegacyAdmission').loadStandardLegacyLayout().catalog;
 const baseline=files.slice(0,baselineCount),tail=files.slice(baselineCount);
 assert.equal(files.length,baselineCount+tailCount);
 assert.equal(baseline.at(-1).filename,baseCutoff);
 assert.equal(tail[0].filename,firstTail);
 assert.equal(tail.at(-1).filename,lastTail);
 assert.equal(digest(baseline),baselineDigest,'Landed 525cf57 catalog changed');
 assert.equal(digest(tail),tailDigest,'Reviewed 30-tail catalog changed');
 return {baseline,tail,files};
}
function checkLedger(actual,expected){
 assert.equal(actual.length,expected.length,'Exact applied ledger length');
 const byName=new Map(actual.map(x=>[x.filename,x]));
 for(const f of expected){
  const row=byName.get(f.filename);
  assert.ok(row&&row.status==='applied'&&row.checksum===f.sha256&&row.error===null&&row.applied_at,
    'Missing, failed or mismatched migration: '+f.filename);
 }
}
async function main(){
 const {baseline,files}=exactCatalog();
 if(process.argv.length===3&&process.argv[2]==='--source-only'){
  console.log(JSON.stringify({sourceOnly:true,baselineCount,tailCount,baselineDigest,tailDigest,nativeVerified:false}));return;
 }
 assert.deepEqual(process.argv.slice(2),['--prove-disposable-native']);
 assert.equal(process.env.NODE_ENV,'test');
 assert.equal(process.env.DATABASE_URL,fixtureUrl);
 for(const name of ['MIGRATION_DATABASE_URL','PGHOST','PGSERVICE','PGDATABASE','PGUSER','PRACTICE_DEPLOYMENT','OXSTEED_RUNTIME_MODE','OXSTEED_RUNTIME_ROLE','OXSTEED_MIGRATION_STRATEGY'])
  assert.ok(!process.env[name],'Unexpected target override: '+name);
 for(const location of [root,path.join(root,'server')])assert.ok(!fs.existsSync(path.join(location,'.env')),'Refuse dotenv override');
 const {Client}=require('../server/node_modules/pg');
 const db=new Client({connectionString:fixtureUrl,connectionTimeoutMillis:5000,statement_timeout:30000});
 const ledger=async()=> (await db.query('SELECT filename,status,checksum,error,applied_at::text,started_at::text,id FROM _migrations ORDER BY filename')).rows;
 const invoke=through=>{
  // Minimal environment; only the named protected synthetic service.
  execFileSync(process.execPath,[path.join(root,'server','migrate.js'),...(through?['--through',through]:[])],{
   cwd:path.join(root,'server'),env:{PATH:process.env.PATH,HOME:process.env.HOME,LANG:'C',NODE_ENV:'test',DATABASE_URL:fixtureUrl},
   timeout:10*60*1000,maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe'],
  });
 };
 try{
  await db.connect();
  const identity=(await db.query(`SELECT current_database() AS db,current_user AS role,current_setting('server_version_num')::int AS version,
    EXISTS(SELECT 1 FROM pg_extension WHERE extname='postgis') AS postgis,
    to_regclass('public._migrations') IS NULL AS no_ledger,
    NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='public' AND c.relkind IN ('r','p','m') AND NOT EXISTS
      (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e')) AS no_application_tables`)).rows[0];
  assert.equal(identity.db,'credit_card_security_test');assert.equal(identity.role,'oxsteed');
  assert.ok(identity.version>=160000&&identity.version<170000&&identity.postgis&&identity.no_ledger&&identity.no_application_tables,'Not fresh PG16/PostGIS fixture');
  invoke(baseCutoff);
  const before=await ledger();checkLedger(before,baseline);
  invoke();
  const after=await ledger();checkLedger(after,files);
  const oldNames=new Set(baseline.map(x=>x.filename));
  assert.deepEqual(after.filter(x=>oldNames.has(x.filename)),before,'Old applied migration markers were modified');
  invoke(); // Re-run exact runner; verifies all historical/new checksum skips.
  assert.deepEqual(await ledger(),after,'Rerun changed applied marker history');
  const invalid=(await db.query(`SELECT count(*)::int n FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
     JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND (NOT i.indisvalid OR NOT i.indisready)`)).rows[0].n;
  assert.equal(invalid,0,'Invalid public index');
  // Preserve the existing generic rehearsal's explicit state-guard checks.
  const guards=await db.query(require('./migration-rehearsal.cjs').buildVerifySql());
  for(const result of (Array.isArray(guards)?guards:[guards])){
   for(const row of result.rows){
    if(row.trigger_name)assert.equal(Number(row.found),1,'Missing enabled guard: '+row.trigger_name);
    else if(Number(row.unexpected_rows)>0)console.log('Synthetic legacy state note: '+row.table_name);
   }
  }
  console.log(JSON.stringify({nativeVerified:true,baselineCount,tailCount,finalCount:files.length,
   baselineDigest,tailDigest,oldMarkersUnchanged:true,checksumRerunUnchanged:true,invalidPublicIndexes:invalid}));
 }finally{await db.end();}
}
if(require.main===module)main().catch(error=>{console.error('Exact PR1665 migration rehearsal refused/failed: '+error.message);
 // Only this synthetic target is admitted. Runner diagnostics may be useful in CI.
 if(error.stderr)console.error(String(error.stderr).slice(-16000));process.exitCode=1;});
module.exports={exactCatalog,checkLedger};
