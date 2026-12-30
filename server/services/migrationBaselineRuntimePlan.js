'use strict';

// Read-only classifier for legacy archive and fresh synthetic journal.
// A valid plan is evidence, not authorization; actual provisioner and DB
// role fence must be verified independently. Runtime activation unavailable.
const {assertLayout,hash,H}=require('./migrationRuntimeLayout');
const legacy=require('./logicalMigrationCatalog');
const {filterReviewedFutureMigrations}=require('./migrationCompatibility');
const manifests=new WeakSet();
function need(ok,code){if(!ok)throw Object.assign(Error('Migration runtime plan refused: '+code),{code});}
function parsePinnedUnitManifest(raw,pinnedSha256){
 need(Buffer.isBuffer(raw)&&H.test(pinnedSha256)&&hash(raw)===pinnedSha256,'BASELINE_UNIT_MANIFEST_HASH');
 const m=JSON.parse(raw.toString('utf8'));
 need(m.version===1&&m.kind==='fresh-baseline-unit-manifest'&&m.cutoffFilename===legacy.CUTOFF&&m.historicalManifestSha256===legacy.MANIFEST_SHA256,'BASELINE_UNIT_MANIFEST_SHAPE');
 need(Array.isArray(m.units)&&m.units.length>0&&m.units.length<100,'BASELINE_ACTIVE_UNIT_COUNT');
 need(m.baselineActivationAuthorized===false,'BASELINE_MANIFEST_ACTIVATION_FLAG');
 const ids=new Set(),units=m.units.map((u,i)=>{
  need(u&&u.ordinal===i+1&&/^[a-z0-9][a-z0-9-]{0,79}$/.test(u.id)&&H.test(u.sha256)&&!ids.has(u.id),'BASELINE_UNIT_MANIFEST_ORDER');
  ids.add(u.id);return Object.freeze({ordinal:u.ordinal,id:u.id,sha256:u.sha256});
 });
 const value=Object.freeze({sha256:pinnedSha256,units:Object.freeze(units),cutoffFilename:legacy.CUTOFF});
 manifests.add(value);return value;
}
function assessTail(layout,rows){
 const expected=new Map(layout.tail.map(e=>[e.filename,e]));const seen=new Map();
 for(const r of rows){
  need(r&&expected.has(r.filename)&&!seen.has(r.filename),'BASELINE_MIXED_LEGACY_OR_UNKNOWN_TAIL');
  need(['applied','failed','applying'].includes(r.status)&&H.test(r.checksum||'')&&r.checksum===expected.get(r.filename).sha256,'BASELINE_TAIL_CHECKSUM_OR_STATUS');
  need(r.status!=='applying','BASELINE_TAIL_UNKNOWN_COMMIT');seen.set(r.filename,r);
 }
 let pending=false,applied=0,failed=0;
 for(const e of layout.tail){const r=seen.get(e.filename);if(!r){pending=true;continue;}
  need(!pending,'BASELINE_TAIL_NONCONTIGUOUS');if(r.status==='failed'){pending=true;failed++;}else applied++;}
 return Object.freeze({genuineTailApplied:applied,tailPending:layout.tail.length-applied,tailFailed:failed,tailComplete:applied===layout.tail.length});
}
function assessJournal(manifest,header,rows,target){
 need(manifests.has(manifest),'BASELINE_UNIT_MANIFEST_UNVERIFIED');
 need(header&&header.epoch==='1640-v1'&&header.manifestSha256===manifest.sha256&&header.cutoffFilename===legacy.CUTOFF&&header.historicalManifestSha256===legacy.MANIFEST_SHA256,'BASELINE_JOURNAL_HEADER');
 need(header.targetIdentity===target&&H.test(target),'BASELINE_TARGET_IDENTITY_MISMATCH');
 need(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(header.operationId||'')&&header.authority==='synthetic-only','BASELINE_JOURNAL_AUTHORITY_UNINSTALLED');
 need(['prepared','applying','complete','blocked'].includes(header.state),'BASELINE_JOURNAL_STATE');
 need(header.state!=='blocked','BASELINE_JOURNAL_BLOCKED');need(Array.isArray(rows),'BASELINE_JOURNAL_ROWS');
 const seen=new Set();let applied=0;
 for(const r of rows){
  const expected=manifest.units[r.ordinal-1];
  need(expected&&r.unitId===expected.id&&r.sha256===expected.sha256&&!seen.has(r.unitId)&&r.operationId===header.operationId,'BASELINE_JOURNAL_UNIT_MISMATCH');
  need(r.status==='applied','BASELINE_UNIT_UNKNOWN_COMMIT_OR_FAILED');
  need(r.ordinal===applied+1,'BASELINE_JOURNAL_NONCONTIGUOUS');seen.add(r.unitId);applied++;
 }
 need(header.state!=='complete'||applied===manifest.units.length,'BASELINE_JOURNAL_INCOMPLETE_RECEIPT');
 need(header.state!=='complete'||H.test(header.validationReceiptSha256||''),'BASELINE_JOURNAL_RECEIPT_MISSING');
 need(header.state!=='prepared'||applied===0,'BASELINE_JOURNAL_PREPARED_HAS_ROWS');
 return Object.freeze({unitApplied:applied,unitPending:manifest.units.length-applied,headerComplete:header.state==='complete',receiptSha256:header.validationReceiptSha256||null});
}
function classifyDatabase({layout,unitManifest,snapshot,requestedMode='legacy'}){
 assertLayout(layout);
 need(snapshot&&typeof snapshot.legacyLedgerPresent==='boolean'&&typeof snapshot.baselineJournalPresent==='boolean'
  &&Array.isArray(snapshot.legacyRows)&&Array.isArray(snapshot.journalRows)&&Number.isSafeInteger(snapshot.userSchemaObjectCount)&&snapshot.userSchemaObjectCount>=0,'MIGRATION_DB_CENSUS_REQUIRED');
 need(snapshot.legacyLedgerPresent||snapshot.legacyRows.length===0,'MIGRATION_LEDGER_ABSENCE_MIXED');
 need(snapshot.baselineJournalPresent||(!snapshot.journalHeader&&snapshot.journalRows.length===0),'BASELINE_JOURNAL_ABSENCE_MIXED');
 need(['legacy','fresh-baseline'].includes(requestedMode),'MIGRATION_MODE_INVALID');
 const common={baselineActivationAuthorized:false,runtimeActivationAllowed:false,physicalHistoryFiles:layout.history.length,postCutoffTailFiles:layout.tail.length};
 if(!snapshot.baselineJournalPresent){
  if(snapshot.legacyRows.length){
   need(requestedMode==='legacy','BASELINE_FORBIDDEN_EXISTING_LEGACY_LEDGER');
   const rows=filterReviewedFutureMigrations(snapshot.legacyRows,layout.catalog.files.map(e=>e.filename));
   const p=legacy.assessLegacyLedger(layout.catalog,rows);
   return {...common,classification:p.schemaComplete?'existing-legacy-complete':'partial-existing-legacy',legacy:p,baselineEligible:false};
  }
  need(snapshot.userSchemaObjectCount===0,'EMPTY_LEDGER_NONEMPTY_SCHEMA_REFUSED');
  if(requestedMode==='legacy')return {...common,classification:'empty-legacy-install',legacy:legacy.assessLegacyLedger(layout.catalog,[]),baselineEligible:false};
  need(manifests.has(unitManifest),'BASELINE_UNIT_MANIFEST_UNVERIFIED');
  need(unitManifest.units.length+layout.tail.length<100,'BASELINE_ACTIVE_UNIT_LIMIT');
  return {...common,classification:'empty-fresh-baseline-provisioner-required',activeFreshUnits:unitManifest.units.length+layout.tail.length,baselineEligibleForIndependentProvisionerReview:true,baselineEligible:false};
 }
 need(requestedMode==='fresh-baseline','LEGACY_RUNTIME_MUST_NOT_OPEN_BASELINE_DATABASE');
 need(snapshot.legacyLedgerPresent,'BASELINE_MIGRATION_LEDGER_ABSENT');
 const journal=assessJournal(unitManifest,snapshot.journalHeader,snapshot.journalRows,snapshot.targetIdentity);
 need(unitManifest.units.length+layout.tail.length<100,'BASELINE_ACTIVE_UNIT_LIMIT');
 const tail=assessTail(layout,snapshot.legacyRows);
 need(journal.headerComplete||snapshot.legacyRows.length===0,'BASELINE_TAIL_BEFORE_JOURNAL_COMPLETE');
 // Independent, actual DB privilege/identity proof must ultimately be
 // verified; these booleans are readback classification only.
 const fences=snapshot.legacyWriterConnectDenied===true&&snapshot.runtimeAppJournalWriteDenied===true&&snapshot.runtimeAppSchemaCreateDenied===true&&snapshot.runtimeAppMigrationWriteDenied===true;
 const ready=journal.headerComplete&&tail.tailComplete&&fences&&snapshot.nativeCatalogAclVerified===true&&snapshot.independentReceiptSha256===journal.receiptSha256&&snapshot.journalOwnerOnly===true;
 return {...common,classification:ready?'baseline-synthetic-proof-only':'baseline-incomplete-or-fence-unverified',
  logicalHistoricalSatisfied:journal.headerComplete?legacy.HISTORY_COUNT:0,genuineHistoricalMarkers:0,
  activeFreshUnits:unitManifest.units.length+layout.tail.length,journal,tail,rollbackFenceEvidence:fences,
  baselineEligible:false};
}
module.exports={parsePinnedUnitManifest,assessTail,assessJournal,classifyDatabase};
