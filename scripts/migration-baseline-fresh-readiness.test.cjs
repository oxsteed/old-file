'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const r=require('../server/services/migrationFreshReadiness');
const {loadLayout}=require('../server/services/migrationRuntimeLayout'),p=require('../server/services/migrationBaselineRuntimePlan'),legacy=require('../server/services/logicalMigrationCatalog');
const root=path.resolve(__dirname,'..'),doc=path.join(root,'docs/migration-consolidation');
const manifest=p.parsePinnedUnitManifest(fs.readFileSync(path.join(doc,'candidate-1640/active-unit-manifest.json')),r.PIN);
const layout=loadLayout({legacyDir:path.join(root,'server/migrations'),manifestFile:path.join(doc,'historical-migration-inventory-1640.json')});
const receipt=Buffer.from(JSON.stringify({kind:'synthetic-full-source-baseline-parity-proof',fullSyntheticSchemaAndSourceSeedParityVerified:true,legacyHistoryRows:0,seedTables:77,totalSeedRows:14604,sequenceStateExact:true,sequenceCount:813,materializedViewStateExact:true,materializedViewCount:2,baselineActivationAuthorized:false,exactTransformedBytesVerified:true,orderedObjectIdentityCount:15918,arrayCastRewrites:1037,...r.PINNED_PARITY}));
const digest=crypto.createHash('sha256').update(receipt).digest('hex'),op='12345678-1234-1234-1234-123456789abc',target='a'.repeat(64);
const evidence=()=>({actualRestrictedRole:'baseline_runtime_app',actualRestrictedRoleProof:true,actualTargetIdentity:target,journalProjectionExecuteOnly:true,legacyLedgerPresent:true,legacyRows:layout.tail.map(t=>({filename:t.filename,status:'applied',checksum:t.sha256})),baselineJournalPresent:true,userSchemaObjectCount:1000,journalOwnerOnly:true,legacyWriterConnectDenied:true,runtimeAppJournalWriteDenied:true,runtimeAppSchemaCreateDenied:true,runtimeAppMigrationWriteDenied:true,journalHeader:{epoch:'1640-v1',cutoffFilename:legacy.CUTOFF,historicalManifestSha256:legacy.MANIFEST_SHA256,authority:'synthetic-only',state:'complete',manifestSha256:r.PIN,operationId:op,targetIdentity:target,validationReceiptSha256:digest},journalRows:manifest.units.map(u=>({ordinal:u.ordinal,unitId:u.id,sha256:u.sha256,operationId:op,status:'applied'}))});
const assess=(x=evidence(),bytes=receipt)=>r.assessFreshRuntimeEvidence({layout,unitManifest:manifest,evidence:x,receiptBytes:bytes});
test('read-only completed journal gives 27 baseline units plus exact current tail and zero genuine historic marks',()=>{
 const x=assess();
 const units=p.freshTailUnits(layout);
 assert.equal(x.expected,27+units.length);
 assert.ok(x.expected<100);
 assert.deepEqual(units.flat(),layout.tail);
 assert.equal(x.activeBaselineUnits,27);assert.equal(x.genuineTailApplied,layout.tail.length);assert.equal(x.logicalHistoricalSatisfied,1640);assert.equal(x.genuineHistoricalApplied,0);assert.equal(x.physicalHistoricalArchiveFiles,1640);assert.equal(x.productionActivationAuthorized,false);
});
test('wrong role, receipt, target, missing fence and altered source proof fail closed',()=>{
 for(const override of [{actualRestrictedRole:'wrong'},{actualRestrictedRoleProof:false},{actualTargetIdentity:'b'.repeat(64)},{journalProjectionExecuteOnly:false},{runtimeAppJournalWriteDenied:false},{journalOwnerOnly:false}]){
  assert.throws(()=>assess({...evidence(),...override}));
 }
 assert.throws(()=>assess(evidence(),Buffer.concat([receipt,Buffer.from('\n')])),/RECEIPT_JOURNAL_BINDING/);
 assert.throws(()=>assess(evidence(),Buffer.from(JSON.stringify({...JSON.parse(receipt),staticGraphProjection:'a'.repeat(64)}))),/PINNED_NATIVE_PARITY/);
 if(layout.tail.length){
  const units=p.freshTailUnits(layout);
  const missing=evidence();
  // An entirely absent final logical unit is valid pending history, not a partially committed group.
  missing.legacyRows.splice(-units.at(-1).length);
  assert.throws(()=>assess(missing),/LOGICAL_SCHEMA_NOT_READY/);
  // Removing only one member of a reviewed group must independently fail closed.
  const group=units.find(unit=>unit.length>1);
  assert.ok(group,'expected at least one reviewed multi-file tail unit');
  const partial=evidence();
  partial.legacyRows=partial.legacyRows.filter(row=>row.filename!==group[0].filename);
  assert.throws(()=>assess(partial),/BASELINE_TAIL_PARTIAL_GROUP/);
  const wrong=evidence();wrong.legacyRows[0].checksum='0'.repeat(64);
  assert.throws(()=>assess(wrong),/TAIL_CHECKSUM_OR_STATUS/);
 }
 const bad=evidence();bad.journalHeader.state='applying';assert.throws(()=>assess(bad),layout.tail.length?/TAIL_BEFORE_JOURNAL_COMPLETE/:/LOGICAL_SCHEMA_NOT_READY/);
});
test('schema admission transaction is read-only and rolls back on invalid proof',async()=>{
 const queries=[],client={query:async sql=>{queries.push(sql);return{rows:sql.startsWith('SELECT')?[{evidence:evidence()}]:[]};},release:()=>queries.push('release')};
 const pool={connect:async()=>client};
 await r.verifyFreshRuntimeReadOnly({pool,layout,unitManifest:manifest,receiptBytes:receipt});
 assert.deepEqual(queries,['BEGIN READ ONLY',"SET LOCAL statement_timeout='10s'",'SELECT oxsteed_baseline_control.runtime_readiness() AS evidence','COMMIT','release']);
 queries.length=0;await assert.rejects(r.verifyFreshRuntimeReadOnly({pool,layout,unitManifest:manifest,receiptBytes:Buffer.from('{}')}));assert.equal(queries.at(-2),'ROLLBACK');
});
