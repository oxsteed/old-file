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
// These consecutive source files can share a transaction on the synthetic
// fresh path. Each digest pins JSON [[filename, sha256], ...] in runner order.
// The legacy runner still executes and records every migration separately.
const reviewedGroups=[
 // Source-exact additional groups through the Jan 1 operational tails.
 ['20261230174831','20261230174834','13db59e6309571634f904a2ebc8311eb13b7f864abb4cf5600bc859082559601'], // reminder delivery/revision
 ['20261231003840','20261231004510','c482cf9bfc9371e4c0af3b3b011264e00059c06799b07fc1fafe6dd290be5fd4'], // private-data cohort fields
 ['20261231171030','20261231171033','7d1670df502cdd90d3589f88277d05e6ab5462e89651e74fb223a3c5cad4d3de'], // operations notices and clinic receipts
 ['20261231171040','20261231171043','7df2b47b6c1250486a6105d0b02ec4eeea76e8800fe458193a80cdc57ffaa54a'], // message retry and notices
 ['20261231171100','20261231171102','4b3061048457ef972cb71fa6976a04a1a07cc7a115f12b8f17c670810baeb301'], // support callback/playbook/outbox
 ['20261231195210','20261231195240','5db39cfe6927c8949ce3f8db053c3f3923e6d156937a4ad9dcf6de84de750297'], // Hub checkout and custody
 ['20270101013040','20270101014550','53564f301045bac3670de790e5558df677570e15a402e4756c21509f498a0971'], // operational pricing policies
 ['20270101062000','20270101064000','0bb8ac14ee5edc3f4cf904126d53418c096c84090662f6a1f11ac636887b934e'], // Business Hub workflow
 ['20270101113000','20270101113010','0564556b689c6fa90c2c5d2194189d95df08b4835d5f21cb0c7fd34d18142dcd'], // support SLA
 ['20270101113011','20270101113019','775fb02406690ee5cc7cb1d81e07bc1ba1f54ed5e85070c1a865b35ad8748527'], // marketplace workflow
 ['20270101113021','20270101113026','114c1dba5cb47f29611004e0223b1376bffbf75806554269ef5e6f05eb396ee9'], // marketplace finance
 ['20270101113030','20270101113040','1d4fedc42167462fc4eac00847ceb5666ecd9d692baa38916641e38577731d60'], // delivery and mail custody
 ['20270101113050','20270101113052','9522147feb81237883ad226c9df0ce75626c1ec34db90243b6cc4cf3f5ac2d63'], // courier binding/pricing
 ['20270101113059','20270101113120','9b7e02cf313bbdebdf59dd50031746f226283be96d6110cd74be8c2a32ed2fc5'], // courier messaging/custody
 ['20261231171400','20261231171520','60264321be7da7cec518b96164f8facb844fde8ff6ec026286ccfd4b806a4334'], // Mail and Station
 ['20261231171530','20261231171600','0a93664484eba95244062b3b142adf35b377e0980a9f3101bff3dc5c085383da'], // Mail services
 ['20261231184527','20261231191500','91ae14fb35efd0ea8f2673c51db95487a5d21cfec8628b1ae8c0f56d66ec1b31'], // Printed Credit
 ['20261231193010','20261231193014','a627f26308d963c9e9bc188976f362ea875528864647abd44899c62ac1d115d9'], // Assembly
 ['20261231193015','20261231193019','e33e8e1fba2cd8090e94c793caa68da8ca6a57dc60631fb41c19b04ae2264ec0'], // Dock and Yard
 ['20261231193020','20261231193029','3854f9d20b20c8f809518159936fec5ac740fec4ff6c6b25edeca4efa8907f82'], // Commerce
 ['20261231193030','20261231193032','fa97f74e9d26f61ed30bdd892eecfd8583425191a54d95321d6f60bc198e5935'], // Finance
 ['20261231193040','20261231193044','b01ab18816754bf04d6eeef16885a0a55131d15af150601e2cb186dce5a87984'], // Procurement and custody
 ['20261231194010','20261231194011','0c779157d3c47c9ef9ef84393461abd94ef34ffd2c472607e54bcef689ba0b93'], // Metering
 ['20261231194020','20261231194022','fc74455727e9a471e3b505c952974edb9d1b8545d91ec4c0f3d47b6c2ffb3069']  // Rental deposits
];
const plans=new WeakMap();
function freshTailUnits(layout){
 assertLayout(layout);
 if(plans.has(layout))return plans.get(layout);
 const units=[];
 for(let i=0;i<layout.tail.length;){
  const prefix=layout.tail[i].filename.slice(0,14);
  const group=reviewedGroups.find(([start,end])=>prefix>=start&&prefix<=end);
  let next=i+1;
  if(group)while(next<layout.tail.length&&layout.tail[next].filename.slice(0,14)<=group[1])next++;
  const files=layout.tail.slice(i,next);
  if(group)need(hash(JSON.stringify(files.map(f=>[f.filename,f.sha256])))===group[2],'BASELINE_TAIL_GROUP_MISMATCH');
  units.push(Object.freeze(files));
  i=next;
 }
 plans.set(layout,Object.freeze(units));
 return units;
}
function activeUnitCount(layout,manifest){
 const count=manifest.units.length+freshTailUnits(layout).length;
 need(count<100,'BASELINE_ACTIVE_UNIT_LIMIT');
 return count;
}
function assessTail(layout,rows){
 const expected=new Map(layout.tail.map(e=>[e.filename,e]));const seen=new Map();
 for(const r of rows){
  need(r&&expected.has(r.filename)&&!seen.has(r.filename),'BASELINE_MIXED_LEGACY_OR_UNKNOWN_TAIL');
  need(['applied','failed','applying'].includes(r.status)&&H.test(r.checksum||'')&&r.checksum===expected.get(r.filename).sha256,'BASELINE_TAIL_CHECKSUM_OR_STATUS');
  need(r.status!=='applying','BASELINE_TAIL_UNKNOWN_COMMIT');seen.set(r.filename,r);
 }
 let pending=false,applied=0,appliedUnits=0,failed=0;
 for(const files of freshTailUnits(layout)){
  const status=seen.get(files[0].filename)?.status;
  need(files.every(f=>seen.get(f.filename)?.status===status),'BASELINE_TAIL_PARTIAL_GROUP');
  if(!status){pending=true;continue;}
  need(!pending,'BASELINE_TAIL_NONCONTIGUOUS');
  if(status==='failed'){pending=true;failed+=files.length;continue;}
  applied+=files.length;
  appliedUnits++;
 }
 return Object.freeze({genuineTailApplied:applied,appliedUnits,tailPending:layout.tail.length-applied,tailFailed:failed,tailComplete:applied===layout.tail.length});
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
  return {...common,classification:'empty-fresh-baseline-provisioner-required',activeFreshUnits:activeUnitCount(layout,unitManifest),baselineEligibleForIndependentProvisionerReview:true,baselineEligible:false};
 }
 need(requestedMode==='fresh-baseline','LEGACY_RUNTIME_MUST_NOT_OPEN_BASELINE_DATABASE');
 need(snapshot.legacyLedgerPresent,'BASELINE_MIGRATION_LEDGER_ABSENT');
 const journal=assessJournal(unitManifest,snapshot.journalHeader,snapshot.journalRows,snapshot.targetIdentity);
 const activeFreshUnits=activeUnitCount(layout,unitManifest);
 const tail=assessTail(layout,snapshot.legacyRows);
 need(journal.headerComplete||snapshot.legacyRows.length===0,'BASELINE_TAIL_BEFORE_JOURNAL_COMPLETE');
 // Independent, actual DB privilege/identity proof must ultimately be
 // verified; these booleans are readback classification only.
 const fences=snapshot.legacyWriterConnectDenied===true&&snapshot.runtimeAppJournalWriteDenied===true&&snapshot.runtimeAppSchemaCreateDenied===true&&snapshot.runtimeAppMigrationWriteDenied===true;
 const ready=journal.headerComplete&&tail.tailComplete&&fences&&snapshot.nativeCatalogAclVerified===true&&snapshot.independentReceiptSha256===journal.receiptSha256&&snapshot.journalOwnerOnly===true;
 return {...common,classification:ready?'baseline-synthetic-proof-only':'baseline-incomplete-or-fence-unverified',
  logicalHistoricalSatisfied:journal.headerComplete?legacy.HISTORY_COUNT:0,genuineHistoricalMarkers:0,
  activeFreshUnits,journal,tail,rollbackFenceEvidence:fences,
  baselineEligible:false};
}
module.exports={parsePinnedUnitManifest,freshTailUnits,assessTail,assessJournal,classifyDatabase};
