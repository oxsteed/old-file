'use strict';
// Read-only admission for the native synthetic fresh-baseline fixture.
// Real production trust/role provisioning is not installed. A receipt is
// matched to an immutable journal; an arbitrary environment flag is not
// enough to authorize a live startup.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process');
const {loadLayout,readFile}=require('./migrationRuntimeLayout');
const {parsePinnedUnitManifest,classifyDatabase}=require('./migrationBaselineRuntimePlan');
const LEGACY=require('./logicalMigrationCatalog');
const PIN='2270e9aa2ba7d616edf88c5ee0e7845368e68ace998c5ec52376e23ea5b80fdc';
const ROOT=path.resolve(__dirname,'../..');
const PINNED_PARITY=Object.freeze({
 referenceNormalizedSchemaSha256:'d313ed7c67225e90fd7f2e0289c7d85a9a4844e853dc3146120c13f570f35005',
 candidateNormalizedSchemaSha256:'56b5593affa42bdad82dfe88e8f7b5d51d78352ac5de64105eaa7f581f88912e',
 catalogAclSha256:'92193d3f7a8dd5125e81560c719aaecad705eb65f5330bbc799f8b19263edd91',
 firstSourceProjection:'b7660cdf118d69afa0f85553cf218ea114fcb4f0b1db425a5bb0fc156c0d43d8',
 secondSourceProjection:'3d4caa4ac4590fb5c7e37ad1998834527601690f1fd3317904768de5ce0b97c5',
 staticCatalogProjection:'0719e2d41718c5c77a4f45a55b390de8de838dc0784d53e881805cac120a063e',
 staticGraphProjection:'087db4873f2a61bd0c9cf675d48081f10107e1c26d3f8bc0943b4eb38e87a848',
 systemReferenceDigest:'96cac45e29f12ddd31b3e5644ee3598e4b515766f46673897c89a2a854f8c85f',
 operationalReferenceDigest:'74fa1ebf660d1999340ea6f550629b8638f52f6771f92679ba84e617d86a1112',
 sourcePolicyReferenceDigest:'d94628252858d4e16610b75555b346d9f5a0ac7358ac9468647f99fca845c863',
 catalogHistoryNormalizedDigest:'cc7d8aa625fe97803c2c2429ee1f514fcd041dc8773f57d1ea1097de5f032f7a'
});
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function need(ok,code){if(!ok)throw Object.assign(Error('Fresh baseline read-only admission refused: '+code),{code});}
function assessFreshRuntimeEvidence({layout,unitManifest,evidence,receiptBytes}){
 need(Buffer.isBuffer(receiptBytes)&&receiptBytes.length<1024*1024,'BASELINE_RECEIPT_REQUIRED');
 const proof=JSON.parse(receiptBytes.toString('utf8'));
 need(proof.kind==='synthetic-full-source-baseline-parity-proof'&&proof.fullSyntheticSchemaAndSourceSeedParityVerified===true&&proof.legacyHistoryRows===0&&proof.seedTables===77&&proof.totalSeedRows===14604&&proof.sequenceStateExact===true&&proof.sequenceCount===813&&proof.materializedViewStateExact===true&&proof.materializedViewCount===2&&proof.baselineActivationAuthorized===false,'BASELINE_NATIVE_RECEIPT_INVALID');
 need(Object.entries(PINNED_PARITY).every(([k,v])=>proof[k]===v)&&proof.exactTransformedBytesVerified===true&&proof.orderedObjectIdentityCount===15918&&proof.arrayCastRewrites===1037,'BASELINE_PINNED_NATIVE_PARITY_MISMATCH');
 const digest=hash(receiptBytes);
 need(evidence?.actualRestrictedRole==='baseline_runtime_app'&&evidence?.actualRestrictedRoleProof===true&&evidence?.journalProjectionExecuteOnly===true&&evidence?.actualTargetIdentity===evidence?.journalHeader?.targetIdentity,'BASELINE_ACTUAL_ROLE_OR_DB_IDENTITY');
 need(evidence.journalHeader.validationReceiptSha256===digest&&evidence.journalHeader.manifestSha256===PIN&&unitManifest.sha256===PIN,'BASELINE_RECEIPT_JOURNAL_BINDING');
 const snapshot={...evidence,targetIdentity:evidence.actualTargetIdentity,nativeCatalogAclVerified:true,independentReceiptSha256:digest};
 const report=classifyDatabase({layout,unitManifest,snapshot,requestedMode:'fresh-baseline'});
 need(report.classification==='baseline-synthetic-proof-only'&&report.journal.headerComplete&&report.tail.tailComplete&&report.genuineHistoricalMarkers===0&&report.logicalHistoricalSatisfied===LEGACY.HISTORY_COUNT,'BASELINE_LOGICAL_SCHEMA_NOT_READY');
 return {ok:true,appliedMigrations:report.activeFreshUnits,expected:report.activeFreshUnits,applied:report.activeFreshUnits,pendingCount:0,unexpectedCount:0,
  migrationStrategy:'fresh-baseline',activeBaselineUnits:report.journal.unitApplied,logicalHistoricalSatisfied:report.logicalHistoricalSatisfied,genuineHistoricalApplied:0,genuineTailApplied:report.tail.genuineTailApplied,physicalHistoricalArchiveFiles:report.physicalHistoryFiles,
  syntheticSchemaAdmissionOnly:true,baselineActivationAuthorized:false,productionActivationAuthorized:false};
}
async function verifyFreshRuntimeReadOnly({pool,layout,unitManifest,receiptBytes}){
 const client=await pool.connect();let transaction=false;
 try{
  await client.query('BEGIN READ ONLY');transaction=true;
  await client.query("SET LOCAL statement_timeout='10s'");
  const {rows}=await client.query('SELECT oxsteed_baseline_control.runtime_readiness() AS evidence');
  need(rows.length===1&&rows[0]?.evidence,'BASELINE_PROJECTION_UNAVAILABLE');
  const result=assessFreshRuntimeEvidence({layout,unitManifest,evidence:rows[0].evidence,receiptBytes});
  await client.query('COMMIT');transaction=false;return result;
 }catch(error){if(transaction)await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
}
function validateFreshReadOnlyEnvironment(env){
 need(env.OXSTEED_MIGRATION_STRATEGY==='fresh-baseline'&&env.OXSTEED_RUNTIME_ROLE==='web'&&env.NODE_ENV==='test'&&env.PRACTICE_NATIVE_DISPOSABLE==='true'&&!env.OXSTEED_BASELINE_PROVISIONER_ROLE&&!env.MIGRATION_DATABASE_URL,'FRESH_BASELINE_APPLICATION_STARTUP_REFUSED');
 need(process.platform==='linux'&&process.getuid()>0&&env.PRACTICE_NO_EGRESS_NET===fs.readlinkSync('/proc/self/ns/net'),'BASELINE_SYNTHETIC_NETWORK_SCOPE');
 const ip=args=>cp.execFileSync('ip',args,{encoding:'utf8',timeout:3000}).trim();
 need(ip(['-o','link','show']).split('\n').length===1&&ip(['-4','route','show','default'])===''&&ip(['-6','route','show','default'])==='','BASELINE_SYNTHETIC_NETWORK_SCOPE');
 need(env.PRACTICE_DISPOSABLE_ROOT&&fs.realpathSync(env.PRACTICE_DISPOSABLE_ROOT)===env.PRACTICE_DISPOSABLE_ROOT&&fs.statSync(env.PRACTICE_DISPOSABLE_ROOT).uid===process.getuid(),'BASELINE_DISPOSABLE_ROOT');
 const url=new URL(env.DATABASE_URL);
 need(url.protocol==='postgresql:'&&url.hostname==='127.0.0.1'&&url.port==='5432'&&url.username==='baseline_runtime_app'&&url.pathname==='/baseline_reference_fixture'&&url.searchParams.get('sslmode')==='disable','BASELINE_RESTRICTED_FIXTURE_DSN');
 const p=env.OXSTEED_BASELINE_NATIVE_RECEIPT;
 need(typeof p==='string'&&path.isAbsolute(p)&&path.basename(p)==='full-candidate-evidence.json','BASELINE_NATIVE_RECEIPT_PATH');
 const stat=fs.lstatSync(p);need(stat.isFile()&&!stat.isSymbolicLink()&&stat.uid===process.getuid()&&(stat.mode&0o077)===0,'BASELINE_NATIVE_RECEIPT_PERMISSIONS');
 return p;
}
async function verifyFreshUsingEnvironment(env=process.env,{pool:provided}={}){
 const receiptPath=validateFreshReadOnlyEnvironment(env);
 const manifestPath=path.join(ROOT,'docs/migration-consolidation/candidate-1640/active-unit-manifest.json');
 const unitManifest=parsePinnedUnitManifest(readFile(manifestPath),PIN);
 const layout=loadLayout({legacyDir:path.join(ROOT,'server/migrations'),manifestFile:path.join(ROOT,'docs/migration-consolidation/historical-migration-inventory-1640.json')});
 const {Pool}=require('pg'),{buildDatabaseConnectionConfig}=require('../utils/databaseConfig');
 const pool=provided||new Pool({...buildDatabaseConnectionConfig(env.DATABASE_URL,env.NODE_ENV,env),max:1,connectionTimeoutMillis:5000,statement_timeout:10000,application_name:'oxsteed-fresh-baseline-readonly'});
 try{return await verifyFreshRuntimeReadOnly({pool,layout,unitManifest,receiptBytes:readFile(receiptPath)});}finally{if(!provided)await pool.end();}
}
module.exports={PIN,PINNED_PARITY,assessFreshRuntimeEvidence,verifyFreshRuntimeReadOnly,validateFreshReadOnlyEnvironment,verifyFreshUsingEnvironment};
