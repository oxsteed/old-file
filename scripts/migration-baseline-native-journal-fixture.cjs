'use strict';
// Actual native PostgreSQL fixture only: Linux network namespace contains
// loopback, temporary PGDATA and random fixture credential. No live mode.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const active=require('./migration-baseline-active-units.cjs'),legacy=require('../server/services/logicalMigrationCatalog'),j=require('./migration-baseline-synthetic-journal.cjs').__testOnly;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const J='oxsteed_baseline_control';
const projection=require('./migration-baseline-runtime-projection.cjs');
async function main(){
 const [mode,out]=process.argv.slice(2);assert.equal(mode,'--prove-disposable-native-journal');assert.equal(process.argv.length,4);
 assert.equal(process.platform,'linux');assert(process.getuid()>0);
 assert.equal(process.env.PRACTICE_NATIVE_DISPOSABLE,'true');
 assert.equal(process.env.OXSTEED_MIGRATION_STRATEGY,'fresh-baseline');
 assert.equal(process.env.OXSTEED_BASELINE_PROVISIONER_ROLE,'baseline_fixture_owner');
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
 const identityRaw=exec(`SELECT (${projection.identitySql})::text;`),identity=JSON.parse(identityRaw);
 assert.equal(exec('SELECT session_user;'),owner);
 assert.equal(identity.database,db);assert.equal(identity.role,owner);assert.equal(identity.data,path.join(root,'baseline-pgdata'));assert.equal(identity.version,'160016');
 const targetIdentity=hash(identityRaw),operationId=crypto.randomUUID();
 const verified=active.verifySyntheticUnits(fs.readFileSync(path.resolve(__dirname,'../docs/migration-consolidation/candidate-1640/active-unit-manifest.json')),active.PIN);
 function readJournal(){
  return JSON.parse(exec(`SELECT jsonb_build_object('header',(SELECT jsonb_build_object('epoch',epoch,'cutoffFilename',cutoff_filename,'historicalManifestSha256',historical_manifest_sha256,'authority',authority,'state',state,'manifestSha256',manifest_sha256,'operationId',operation_id,'targetIdentity',target_identity,'validationReceiptSha256',validation_receipt_sha256) FROM ${J}.epoch),'legacyRows',(SELECT count(*) FROM public._migrations),'units',(SELECT jsonb_agg(jsonb_build_object('ordinal',ordinal,'unitId',unit_id,'sha256',sha256,'operationId',operation_id,'status',status) ORDER BY ordinal) FROM ${J}.unit),'journalOwnerOnly',${projection.tableOwnerOnly} AND ${projection.schemaOwnerOrAppUsage});`));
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
 const acl=JSON.parse(exec(`SELECT jsonb_build_object('legacyWriterConnectDenied',NOT pg_catalog.has_database_privilege('baseline_legacy_writer',current_database(),'CONNECT'),'runtimeAppJournalWriteDenied', NOT pg_catalog.has_schema_privilege('baseline_runtime_app','${J}','USAGE') AND NOT pg_catalog.has_table_privilege('baseline_runtime_app','${J}.epoch','INSERT,UPDATE,DELETE,TRUNCATE') AND NOT pg_catalog.has_table_privilege('baseline_runtime_app','${J}.unit','INSERT,UPDATE,DELETE,TRUNCATE'),'runtimeAppSchemaCreateDenied', NOT pg_catalog.has_database_privilege('baseline_runtime_app',current_database(),'CREATE') AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname NOT IN('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_temp_%' AND n.nspname NOT LIKE 'pg_toast%' AND pg_catalog.has_schema_privilege('baseline_runtime_app',n.oid,'CREATE')),'runtimeAppMigrationWriteDenied',NOT pg_catalog.has_table_privilege('baseline_runtime_app','public._migrations','INSERT,UPDATE,DELETE,TRUNCATE'));`));
 assert(Object.values(acl).every(x=>x===true));
 function asRole(role,password,sql){
  return cp.spawnSync(psql,['-X','-qAt','-v','ON_ERROR_STOP=1','-v','VERBOSITY=sqlstate','--no-password','-h',root,'-p','5432','-U',role,'-d',db],{input:sql,encoding:'utf8',env:{...process.env,PGPASSWORD:password},timeout:10000});
 }
 const denied=asRole('baseline_legacy_writer',legacyPassword,'SELECT 1;');
 assert(denied.status!==0&&/permission denied for database|42501/i.test(denied.stderr||''),'Legacy writer CONNECT was not denied');
 const app=asRole('baseline_runtime_app',appPassword,'SELECT current_user;');
 assert.equal(app.status,0);assert.equal(app.stdout.trim(),'baseline_runtime_app');
 for(const sql of ['CREATE SCHEMA baseline_forbidden_schema;','SET ROLE baseline_fixture_owner;','CREATE TABLE public.baseline_forbidden_test(id int);','DELETE FROM public._migrations WHERE false;','UPDATE oxsteed_baseline_control.epoch SET state=state WHERE false;',"INSERT INTO oxsteed_baseline_control.unit VALUES(999,'forbidden','none','12345678-1234-1234-1234-123456789abc','applied');"]){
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
 const historicalServer=process.env.OXSTEED_BASELINE_HISTORICAL_SERVER;
 assert(historicalServer&&path.isAbsolute(historicalServer)&&fs.realpathSync(historicalServer)===historicalServer);
 assert.equal(path.basename(historicalServer),'server');
 assert.equal(path.basename(path.dirname(historicalServer)),'migration-baseline-legacy-runtime-71bf50');
 for(const name of ['package.json','package-lock.json']){
  assert.equal(hash(fs.readFileSync(path.join(oldServer,name))),hash(fs.readFileSync(path.join(historicalServer,name))),`Exact historical ${name} differs from prepared install`);
 }
 const historicalModules=path.join(historicalServer,'node_modules');
 assert.equal(fs.realpathSync(historicalModules),historicalModules);
 assert.equal(fs.statSync(historicalModules).uid,process.getuid());
 assert.notEqual(historicalModules,path.join(server,'node_modules'));
 const historicalLock=JSON.parse(fs.readFileSync(path.join(oldServer,'package-lock.json'),'utf8'));
 // Verify the installed security-sensitive dependency is genuinely the old
 // locked version, not the patched current module tree. npm ci enforces the
 // full original manifest and lock before the network namespace starts.
 assert.equal(JSON.parse(fs.readFileSync(path.join(historicalModules,'ws','package.json'),'utf8')).version,historicalLock.packages['node_modules/ws'].version);
 fs.symlinkSync(historicalModules,path.join(oldServer,'node_modules'),'dir');
 function migrationStartup(dir,user,password){
  const env={...process.env,NODE_ENV:'test',DATABASE_URL:`postgresql://${user}:${password}@127.0.0.1:5432/${db}?sslmode=disable`};
  for(const k of ['PGPASSWORD','MIGRATION_DATABASE_URL','PRACTICE_DEPLOYMENT','OXSTEED_RUNTIME_MODE','OXSTEED_MIGRATION_STRATEGY','OXSTEED_BASELINE_PROVISIONER_ROLE'])delete env[k];
  return cp.spawnSync(process.execPath,[path.join(dir,'migrate.js')],{cwd:dir,env,encoding:'utf8',timeout:20000,maxBuffer:2*1024*1024});
 }
 console.log('Native proof: exact prior migration entrypoint refusal');
 const oldProcess=migrationStartup(oldServer,'baseline_legacy_writer',legacyPassword);
 assert(oldProcess.status!==0&&!oldProcess.error&&/42501|permission denied for database/i.test((oldProcess.stdout||'')+(oldProcess.stderr||'')),'Exact old runner did not prove actual CONNECT denial');
 assert.equal(JSON.stringify(readJournal()),durableBefore,'Old runner changed baseline journal');
 // The newly mounted source guard also refuses even an authenticated
 // fixture owner before its old DDL loop. This is a disposable DB only.
 console.log('Native proof: current migration entrypoint refusal');
 const newProcess=migrationStartup(server,owner,process.env.PGPASSWORD);
 assert(newProcess.status!==0&&!newProcess.error&&/LEGACY_BASELINE_TARGET_REFUSED|Legacy migration runner refuses baseline/i.test((newProcess.stdout||'')+(newProcess.stderr||'')),'New legacy runner did not refuse baseline target');
 assert.equal(JSON.stringify(readJournal()),durableBefore,'New runner changed baseline journal');
 fs.rmSync(oldRoot,{recursive:true,force:true});
 console.log('Native proof: restricted fresh runtime read-only admission');
 exec(projection.projectionSql);
 const deniedRead=asRole('baseline_runtime_app',appPassword,`SELECT * FROM ${J}.epoch;`);
 assert(deniedRead.status!==0&&/permission denied|42501/i.test(deniedRead.stderr||''),'App has raw journal access');
 const denialAgain=asRole('baseline_runtime_app',appPassword,`UPDATE ${J}.epoch SET state=state WHERE false;`);
 assert(denialAgain.status!==0&&/permission denied|42501/i.test(denialAgain.stderr||''),'App has raw journal write');
 const appEnv={...process.env,NODE_ENV:'test',OXSTEED_RUNTIME_ROLE:'web',OXSTEED_MIGRATION_STRATEGY:'fresh-baseline',OXSTEED_BASELINE_NATIVE_RECEIPT:path.join(out,'full-candidate-evidence.json'),DATABASE_URL:`postgresql://baseline_runtime_app:${appPassword}@127.0.0.1:5432/${db}?sslmode=disable`};
 for(const k of ['PGPASSWORD','OXSTEED_BASELINE_PROVISIONER_ROLE','MIGRATION_DATABASE_URL'])delete appEnv[k];
 const startup=env=>cp.spawnSync(process.execPath,[path.join(server,'scripts/prepare-runtime-schema.cjs')],{cwd:server,env,encoding:'utf8',timeout:20000,maxBuffer:2*1024*1024});
 const layoutApi=require('../server/services/migrationRuntimeLayout');
 const manifestFile=path.join(repo,'docs/migration-consolidation/historical-migration-inventory-1640.json');
 const currentLayout=layoutApi.loadLayout({legacyDir:path.join(repo,'server/migrations'),manifestFile});
 const tailAdapter={
  execute:async sql=>Number(exec(sql)),
  readSnapshot:async()=>{
   const q=readJournal();
   const rows=JSON.parse(exec("SELECT coalesce(jsonb_agg(jsonb_build_object('filename',filename,'status',status,'checksum',checksum) ORDER BY filename),'[]'::jsonb) FROM public._migrations"));
   return {legacyLedgerPresent:true,legacyRows:rows,baselineJournalPresent:true,journalHeader:q.header,journalRows:q.units,userSchemaObjectCount:Number(exec("SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN('pg_catalog','information_schema','oxsteed_baseline_control') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'")),targetIdentity,...acl,nativeCatalogAclVerified:true,independentReceiptSha256:receipt.receiptSha256,journalOwnerOnly:q.journalOwnerOnly};
  }
 };
 const tailRunner=require('./migration-baseline-synthetic-tail.cjs').__testOnly;
 const readiness=require('../server/services/migrationFreshReadiness');
 const receiptBytes=fs.readFileSync(path.join(out,'full-candidate-evidence.json'));
 const readProjection=()=>{
  const p=asRole('baseline_runtime_app',appPassword,`BEGIN READ ONLY; SELECT ${J}.runtime_readiness(); COMMIT;`);
  assert.equal(p.status,0,'Restricted projection refused');return JSON.parse(p.stdout.trim());
 };
 // Prove the actual CLI and classifier refuse an incomplete current tail,
 // not merely a missing connection or malformed environment.
 if(currentLayout.tail.length){
  assert.throws(()=>readiness.assessFreshRuntimeEvidence({layout:currentLayout,unitManifest:verified.manifest,evidence:readProjection(),receiptBytes}),{code:'BASELINE_LOGICAL_SCHEMA_NOT_READY'});
  const premature=startup(appEnv);
  assert(premature.status!==0&&!premature.error,'Incomplete genuine tail admitted');
  assert.equal(JSON.stringify(readJournal()),durableBefore,'Incomplete-tail admission changed the journal');
 }
 console.log('Native proof: exact current genuine tail applied before restricted admission');
 const current=await tailRunner.runSyntheticTail({layout:currentLayout,unitManifest:verified.manifest,adapter:tailAdapter});
 const currentCount=currentLayout.tail.length;
 const groups=require('../server/services/migrationBaselineRuntimePlan').freshTailUnits(currentLayout);
 const currentUnits=groups.length;
 assert.deepEqual(groups.flat(),currentLayout.tail);
 assert(currentUnits+27<100);
 assert.equal(current.newTailUnitsApplied,currentUnits);assert.equal(current.genuineTailApplied,currentCount);
 assert.equal(current.activeFreshUnits,27+currentUnits);assert.equal(current.genuineHistoricalMarkers,0);
 const currentReplay=await tailRunner.runSyntheticTail({layout:currentLayout,unitManifest:verified.manifest,adapter:tailAdapter});
 assert.equal(currentReplay.newTailUnitsApplied,0);assert.equal(currentReplay.genuineTailApplied,currentCount);
 const expectedCurrent=currentLayout.tail.map(u=>({filename:u.filename,status:'applied',checksum:u.sha256}));
 assert.deepEqual((await tailAdapter.readSnapshot()).legacyRows,expectedCurrent);
 const afterCurrent=JSON.stringify(readJournal());
 const freshProcess=startup(appEnv);
 assert.equal(freshProcess.status,0,'Restricted actual schema prep refused');
 const freshLine=(freshProcess.stdout||'').split('\n').find(l=>l.includes('"migrationStrategy":"fresh-baseline"'));
 assert(freshLine,'Fresh startup admission result missing');
 const freshReport=JSON.parse(freshLine);
 assert.equal(freshReport.activeBaselineUnits,27);assert.equal(freshReport.logicalHistoricalSatisfied,1640);assert.equal(freshReport.genuineHistoricalApplied,0);assert.equal(freshReport.genuineTailApplied,currentCount);assert.equal(freshReport.expected,27+currentUnits);assert.equal(freshReport.productionActivationAuthorized,false);
 const freshDenied=startup({...appEnv,OXSTEED_RUNTIME_ROLE:'combined'});
 assert(freshDenied.status!==0&&!freshDenied.error,'Combined fresh runtime startup must remain refused');
 assert.equal(JSON.stringify(readJournal()),afterCurrent,'Fresh read-only admission mutated journal');

 // Prove one genuinely new future unit on an exact split layout. Copy
 // verified original bytes to a disposable archive; never edit repository.
 const splitRoot=fs.mkdtempSync(path.join(root,'future-tail-'));
 const legacyDir=path.join(splitRoot,'archive'),tailDir=path.join(splitRoot,'tail');
 fs.mkdirSync(legacyDir,{mode:0o700});fs.mkdirSync(tailDir,{mode:0o700});
 const tailFilename='20991231235959_synthetic_tail.sql';
 try{
  for(const u of currentLayout.history)fs.writeFileSync(path.join(legacyDir,u.filename),currentLayout.readSql(u.filename),{mode:0o600});
  for(const u of currentLayout.tail)fs.writeFileSync(path.join(tailDir,u.filename),currentLayout.readSql(u.filename),{mode:0o600});
  fs.writeFileSync(path.join(tailDir,tailFilename),'CREATE TABLE public.baseline_synthetic_tail_fixture(id integer PRIMARY KEY);\n',{mode:0o600,flag:'wx'});
  const layout=layoutApi.loadLayout({legacyDir,tailDir,manifestFile});
  assert.equal(layout.tail.length,currentCount+1);assert.equal(layout.tail.at(-1).filename,tailFilename);
  console.log('Native proof: genuine future-tail marker and no-op replay');
  const tail=await tailRunner.runSyntheticTail({layout,unitManifest:verified.manifest,adapter:tailAdapter});
  assert.equal(tail.newTailUnitsApplied,1);assert.equal(tail.genuineTailApplied,currentCount+1);assert.equal(tail.activeFreshUnits,28+currentUnits);assert.equal(tail.genuineHistoricalMarkers,0);
  const replay=await tailRunner.runSyntheticTail({layout,unitManifest:verified.manifest,adapter:tailAdapter});
  assert.equal(replay.newTailUnitsApplied,0);assert.equal(replay.genuineTailApplied,currentCount+1);
  assert.equal(exec("SELECT pg_catalog.to_regclass('public.baseline_synthetic_tail_fixture') IS NOT NULL;"),'t');
  const tailFresh=readiness.assessFreshRuntimeEvidence({layout,unitManifest:verified.manifest,evidence:readProjection(),receiptBytes});
  assert.equal(tailFresh.activeBaselineUnits,27);assert.equal(tailFresh.genuineHistoricalApplied,0);assert.equal(tailFresh.genuineTailApplied,currentCount+1);assert.equal(tailFresh.expected,28+currentUnits);
  assert.deepEqual((await tailAdapter.readSnapshot()).legacyRows,[...expectedCurrent,{filename:tailFilename,status:'applied',checksum:layout.tail.at(-1).sha256}]);
 }finally{fs.rmSync(splitRoot,{recursive:true,force:true});}
 const authProof=require('./migration-baseline-reserved-auth-proof.cjs').proveReservedAuth({root,repo,owner,password:process.env.PGPASSWORD,db});
 const report={...receipt,...authProof,...acl,applicationProvisionerEntrypointVerified:true,actualNativeJournalReadbackVerified:true,actualCompletedUnitReplayDenied:true,actualLegacyWriterConnectionDeniedVerified:true,actualLegacySourceStartupDeniedVerified:true,actualLegacySourceCommit:oldCommit,actualLegacyContainerImageStartupVerified:false,actualNewLegacyRunnerRefusalVerified:true,actualAppLoginVerified:true,actualFreshReadOnlySchemaAdmissionVerified:true,actualFreshCombinedStartupRefused:true,actualFreshTailLogicalReadinessVerified:true,actualFullApplicationBootVerified:false,actualFutureTailVerified:true,actualTailReplayNoAdditionalMarker:true,actualCurrentTailFileCount:currentCount,actualCurrentTailUnitCount:currentUnits,actualIncompleteCurrentTailRefused:currentCount>0,actualTailFileCount:currentCount+1,actualTailUnitCount:currentUnits+1,activeFreshUnitsWithSyntheticTail:28+currentUnits,actualRuntimeActivationAuthorized:false};
 fs.writeFileSync(path.join(out,'native-journal-evidence.json'),JSON.stringify(report)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(report));
}
module.exports={main};
if(require.main===module){console.error('Use the explicitly gated application provisioner entrypoint');process.exitCode=1;}
