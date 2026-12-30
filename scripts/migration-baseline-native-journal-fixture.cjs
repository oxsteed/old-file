'use strict';
// Actual native PostgreSQL fixture only: Linux network namespace contains
// loopback, temporary PGDATA and random fixture credential. No live mode.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const active=require('./migration-baseline-active-units.cjs'),legacy=require('../server/services/logicalMigrationCatalog'),j=require('./migration-baseline-synthetic-journal.cjs').__testOnly;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const J='oxsteed_baseline_control';
async function main(){
 const [mode,out]=process.argv.slice(2);assert.equal(mode,'--prove-disposable-native-journal');assert.equal(process.argv.length,4);
 assert.equal(process.platform,'linux');assert(process.getuid()>0);
 assert.equal(process.env.PRACTICE_NATIVE_DISPOSABLE,'true');
 assert.equal(process.env.PRACTICE_NO_EGRESS_NET,fs.readlinkSync('/proc/self/ns/net'));
 const output=(bin,args)=>cp.execFileSync(bin,args,{encoding:'utf8'}).trim();
 assert.equal(output('ip',['-o','link','show']).split('\n').length,1);
 assert.equal(output('ip',['-4','route','show','default']),'');assert.equal(output('ip',['-6','route','show','default']),'');
 for(const key of ['DATABASE_URL','MIGRATION_DATABASE_URL','PGHOST','PGSERVICE','PGPORT','PGUSER','PGDATABASE','PGOPTIONS','PGPASSFILE'])assert(!process.env[key]);
 assert.match(process.env.PGPASSWORD||'',/^[a-f0-9]{64}$/);
 const root=process.env.PRACTICE_DISPOSABLE_ROOT;assert(root&&path.isAbsolute(root)&&fs.realpathSync(root)===root&&fs.statSync(root).uid===process.getuid());
 assert.equal(path.basename(out),'migration-baseline-native-journal-1640');assert.equal(fs.statSync(out).uid,process.getuid());
 const psql='/usr/lib/postgresql/16/bin/psql',db='baseline_reference_fixture',owner='baseline_fixture_owner';
 function exec(sql){
  const r=cp.spawnSync(psql,['-X','-qAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate','--no-password','-h',root,'-p','5432','-U',owner,'-d',db],{input:sql,encoding:'utf8',maxBuffer:8*1024*1024,timeout:180000});
  if(r.status!==0||r.error){const code=(r.stderr||'').match(/ERROR:\s*([A-Z0-9]{5})/)?.[1];throw Error('Native journal SQL failed (unknown completion): '+(code||'NO_ACK'));}
  return r.stdout.trim();
 }
 const identity=JSON.parse(exec("SELECT jsonb_build_object('database',current_database(),'role',session_user,'data',current_setting('data_directory'),'system',(SELECT system_identifier::text FROM pg_catalog.pg_control_system()),'version',current_setting('server_version_num'));"));
 assert.equal(identity.database,db);assert.equal(identity.role,owner);assert.equal(identity.data,path.join(root,'baseline-pgdata'));assert.equal(identity.version,'160016');
 const targetIdentity=hash(JSON.stringify(identity)),operationId=crypto.randomUUID();
 const verified=active.verifySyntheticUnits(fs.readFileSync(path.resolve(__dirname,'../docs/migration-consolidation/candidate-1640/active-unit-manifest.json')),active.PIN);
 function readJournal(){
  return JSON.parse(exec(`SELECT jsonb_build_object('header',(SELECT jsonb_build_object('epoch',epoch,'cutoffFilename',cutoff_filename,'historicalManifestSha256',historical_manifest_sha256,'authority',authority,'state',state,'manifestSha256',manifest_sha256,'operationId',operation_id,'targetIdentity',target_identity,'validationReceiptSha256',validation_receipt_sha256) FROM ${J}.epoch),'legacyRows',(SELECT count(*) FROM public._migrations),'units',(SELECT jsonb_agg(jsonb_build_object('ordinal',ordinal,'unitId',unit_id,'sha256',sha256,'operationId',operation_id,'status',status) ORDER BY ordinal) FROM ${J}.unit),'journalOwnerOnly',NOT EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(c.relacl,pg_catalog.acldefault('r',c.relowner))) a WHERE n.nspname='${J}' AND c.relkind='r' AND a.grantee<>c.relowner) AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_namespace n CROSS JOIN LATERAL pg_catalog.aclexplode(coalesce(n.nspacl,pg_catalog.acldefault('n',n.nspowner))) a WHERE n.nspname='${J}' AND a.grantee<>n.nspowner));`));
 }
 const adapter={
  classifyFresh:async()=>{
   const x=JSON.parse(exec(`SELECT jsonb_build_object('journalPresent',EXISTS(SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname='${J}'),'legacyPresent',pg_catalog.to_regclass('public._migrations') IS NOT NULL,'appObjectCount',(SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'));`));
   assert.equal(x.legacyPresent,false);return{...x,legacyRows:0,isolatedSynthetic:true,targetIdentity};
  },
  execute:async sql=>{const result=exec(sql);return sql.endsWith('RETURNING 1;')?Number(result):undefined;},
  independentProof:async()=>{
   const before=readJournal();assert.equal(before.header.state,'applying');assert.equal(before.units.length,27);assert.equal(before.legacyRows,0);assert.equal(before.journalOwnerOnly,true);
   // Fixed exported function from separate synthetic fixture shell; it
   // captures native re-dump/ACL and every source projection independently.
   const r=cp.spawnSync('/bin/bash',['-euo','pipefail','-c','capture_native_journal_parity'],{stdio:['ignore','inherit','inherit'],timeout:180000});
   assert.equal(r.status,0,'Independent native parity capture failed');
   const receipt=fs.readFileSync(path.join(out,'full-candidate-evidence.json')),v=JSON.parse(receipt);
   assert.equal(v.fullSyntheticSchemaAndSourceSeedParityVerified,true);assert.equal(v.legacyHistoryRows,0);assert.equal(v.baselineActivationAuthorized,false);
   return {allNativeParityVerified:true,legacyRows:0,unitCount:before.units.length,targetIdentity,operationId,receiptSha256:hash(receipt)};
  },
  readCompletedJournal:async()=>readJournal(),
 };
 const receipt=await j.runSyntheticJournal({adapter,verified,targetIdentity,historicalManifestSha256:legacy.MANIFEST_SHA256,operationId});
 // Actual replay against completed journal is rejected before unit SQL.
 const durableBefore=JSON.stringify(readJournal());
 assert.throws(()=>exec(j.unitSql(verified.units[0],operationId)),/Native journal SQL failed/);
 assert.equal(JSON.stringify(readJournal()),durableBefore);
 // Additional separate throwaway roles after reference parity capture.
 // Actual connection and write-denial checks, not naked assertion flags.
 const legacyPassword=crypto.randomBytes(32).toString('hex'),appPassword=crypto.randomBytes(32).toString('hex');
 exec(`CREATE ROLE baseline_legacy_writer LOGIN PASSWORD '${legacyPassword}'; CREATE ROLE baseline_runtime_app LOGIN PASSWORD '${appPassword}'; REVOKE CONNECT ON DATABASE ${db} FROM PUBLIC; GRANT CONNECT ON DATABASE ${db} TO baseline_runtime_app; REVOKE CREATE ON SCHEMA public FROM PUBLIC; REVOKE ALL ON public._migrations FROM PUBLIC; REVOKE ALL ON SCHEMA ${J} FROM PUBLIC;`);
 const acl=JSON.parse(exec(`SELECT jsonb_build_object('legacyWriterConnectDenied',NOT pg_catalog.has_database_privilege('baseline_legacy_writer',current_database(),'CONNECT'),'runtimeAppJournalWriteDenied', NOT pg_catalog.has_schema_privilege('baseline_runtime_app','${J}','USAGE') AND NOT pg_catalog.has_table_privilege('baseline_runtime_app','${J}.epoch','INSERT,UPDATE,DELETE,TRUNCATE') AND NOT pg_catalog.has_table_privilege('baseline_runtime_app','${J}.unit','INSERT,UPDATE,DELETE,TRUNCATE'),'runtimeAppSchemaCreateDenied', NOT pg_catalog.has_schema_privilege('baseline_runtime_app','public','CREATE'),'runtimeAppMigrationWriteDenied',NOT pg_catalog.has_table_privilege('baseline_runtime_app','public._migrations','INSERT,UPDATE,DELETE,TRUNCATE'));`));
 assert(Object.values(acl).every(x=>x===true));
 function asRole(role,password,sql){
  return cp.spawnSync(psql,['-X','-qAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate','--no-password','-h',root,'-p','5432','-U',role,'-d',db],{input:sql,encoding:'utf8',env:{...process.env,PGPASSWORD:password},timeout:10000});
 }
 const denied=asRole('baseline_legacy_writer',legacyPassword,'SELECT 1;');
 assert(denied.status!==0&&/permission denied for database|42501/i.test(denied.stderr||''),'Legacy writer CONNECT was not denied');
 const app=asRole('baseline_runtime_app',appPassword,'SELECT current_user;');
 assert.equal(app.status,0);assert.equal(app.stdout.trim(),'baseline_runtime_app');
 for(const sql of ['CREATE TABLE public.baseline_forbidden_test(id int);','DELETE FROM public._migrations WHERE false;','UPDATE oxsteed_baseline_control.epoch SET state=state WHERE false;',"INSERT INTO oxsteed_baseline_control.unit VALUES(999,'forbidden','none','12345678-1234-1234-1234-123456789abc','applied');"]){
  const x=asRole('baseline_runtime_app',appPassword,'BEGIN; '+sql+' ROLLBACK;');
  assert(x.status!==0&&/permission denied|42501/i.test(x.stderr||''),'Restricted app operation not denied');
 }
 // Run the *unchanged* previous migration entrypoint from the exact
 // historical release commit, with its genuine locked dependency set.
 // No old image is built; this tests real old Node startup, not a mock.
 const oldCommit='71bf50bb65499fbc973728596ff32303d1b32224';
 const repo=path.resolve(__dirname,'..');
 const oldRoot=fs.mkdtempSync(path.join(root,'old-runtime-'));
 const oldTar=path.join(oldRoot,'old-server.tar'),fd=fs.openSync(oldTar,'wx',0o600);
 try {
  const a=cp.spawnSync('git',['-C',repo,'archive','--format=tar',oldCommit,'server'],{stdio:['ignore',fd,'pipe'],timeout:30000});
  assert.equal(a.status,0,'Exact old runtime source extraction failed');
 } finally {fs.closeSync(fd);}
 const untar=cp.spawnSync('tar',['-xf',oldTar,'-C',oldRoot],{stdio:['ignore','ignore','pipe'],timeout:30000});
 assert.equal(untar.status,0);fs.unlinkSync(oldTar);
 const oldServer=path.join(oldRoot,'server'),server=path.join(repo,'server');
 assert.equal(hash(fs.readFileSync(path.join(oldServer,'package-lock.json'))),hash(fs.readFileSync(path.join(server,'package-lock.json'))),'Exact old dependencies changed');
 fs.symlinkSync(path.join(server,'node_modules'),path.join(oldServer,'node_modules'),'dir');
 function migrationStartup(dir,user,password){
  const env={...process.env,NODE_ENV:'test',DATABASE_URL:`postgresql://${user}:${password}@127.0.0.1:5432/${db}?sslmode=disable`};
  for(const k of ['PGPASSWORD','MIGRATION_DATABASE_URL','PRACTICE_DEPLOYMENT','OXSTEED_RUNTIME_MODE'])delete env[k];
  return cp.spawnSync(process.execPath,[path.join(dir,'migrate.js')],{cwd:dir,env,encoding:'utf8',timeout:20000,maxBuffer:2*1024*1024});
 }
 const oldProcess=migrationStartup(oldServer,'baseline_legacy_writer',legacyPassword);
 assert(oldProcess.status!==0&&!oldProcess.error&&/42501|permission denied for database/i.test((oldProcess.stdout||'')+(oldProcess.stderr||'')),'Exact old runner did not prove actual CONNECT denial');
 assert.equal(JSON.stringify(readJournal()),durableBefore,'Old runner changed baseline journal');
 // The newly mounted source guard also refuses even an authenticated
 // fixture owner before its old DDL loop. This is a disposable DB only.
 const newProcess=migrationStartup(server,owner,process.env.PGPASSWORD);
 assert(newProcess.status!==0&&!newProcess.error&&/LEGACY_BASELINE_TARGET_REFUSED|Legacy migration runner refuses baseline/i.test((newProcess.stdout||'')+(newProcess.stderr||'')),'New legacy runner did not refuse baseline target');
 assert.equal(JSON.stringify(readJournal()),durableBefore,'New runner changed baseline journal');
 fs.rmSync(oldRoot,{recursive:true,force:true});
 // Actual future-tail proof: one source-only synthetic additive unit,
 // after verified baseline journal, genuine _migrations entry only.
 const tailDir=fs.mkdtempSync(path.join(root,'future-tail-'));
 const tailFilename='20261229125400_synthetic_tail.sql';
 fs.writeFileSync(path.join(tailDir,tailFilename),'CREATE TABLE public.baseline_synthetic_tail_fixture(id integer PRIMARY KEY);\n',{mode:0o600});
 const layout=require('../server/services/migrationRuntimeLayout').loadLayout({legacyDir:path.join(repo,'server/migrations'),tailDir,manifestFile:path.join(repo,'docs/migration-consolidation/historical-migration-inventory-1640.json')});
 const tailAdapter={
  execute:async sql=>Number(exec(sql)),
  readSnapshot:async()=>{
   const q=readJournal();
   const rows=JSON.parse(exec("SELECT coalesce(jsonb_agg(jsonb_build_object('filename',filename,'status',status,'checksum',checksum) ORDER BY filename),'[]'::jsonb) FROM public._migrations"));
   return {legacyLedgerPresent:true,legacyRows:rows,baselineJournalPresent:true,journalHeader:q.header,journalRows:q.units,userSchemaObjectCount:Number(exec("SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN('pg_catalog','information_schema','oxsteed_baseline_control') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'")),targetIdentity,...acl,nativeCatalogAclVerified:true,independentReceiptSha256:receipt.receiptSha256,journalOwnerOnly:q.journalOwnerOnly};
  }
 };
 const tailRunner=require('./migration-baseline-synthetic-tail.cjs').__testOnly;
 const tail=await tailRunner.runSyntheticTail({layout,unitManifest:verified.manifest,adapter:tailAdapter});
 assert.equal(tail.newTailUnitsApplied,1);assert.equal(tail.genuineTailApplied,1);assert.equal(tail.activeFreshUnits,28);assert.equal(tail.genuineHistoricalMarkers,0);
 const replay=await tailRunner.runSyntheticTail({layout,unitManifest:verified.manifest,adapter:tailAdapter});
 assert.equal(replay.newTailUnitsApplied,0);assert.equal(replay.genuineTailApplied,1);
 assert.equal(exec("SELECT pg_catalog.to_regclass('public.baseline_synthetic_tail_fixture') IS NOT NULL;"),'t');
 const trows=(await tailAdapter.readSnapshot()).legacyRows;
 assert.deepEqual(trows,[{filename:tailFilename,status:'applied',checksum:layout.tail[0].sha256}]);
 fs.rmSync(tailDir,{recursive:true,force:true});
 const report={...receipt,...acl,actualNativeJournalReadbackVerified:true,actualCompletedUnitReplayDenied:true,actualLegacyWriterConnectionDeniedVerified:true,actualLegacySourceStartupDeniedVerified:true,actualLegacySourceCommit:oldCommit,actualLegacyContainerImageStartupVerified:false,actualNewLegacyRunnerRefusalVerified:true,actualAppLoginVerified:true,actualFutureTailVerified:true,actualTailReplayNoAdditionalMarker:true,actualTailUnitCount:tail.genuineTailApplied,activeFreshUnitsWithSyntheticTail:tail.activeFreshUnits,actualRuntimeActivationAuthorized:false};
 fs.writeFileSync(path.join(out,'native-journal-evidence.json'),JSON.stringify(report)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(report));
}
if(require.main===module)main().catch(e=>{console.error('Native journal fixture refused:',e.code||e.message);process.exitCode=1;});
