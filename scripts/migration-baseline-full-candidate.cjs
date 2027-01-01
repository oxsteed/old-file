'use strict';
// Full synthetic candidate cross-receipt, never runtime activation authority.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const evidence=require('./migration-baseline-reference-evidence.cjs'),parity=require('./migration-baseline-schema-parity.cjs');
const one=require('./migration-baseline-seed-stage-one.cjs'),two=require('./migration-baseline-seed-stage-two.cjs');
const catalog=require('./migration-baseline-static-catalog-roundtrip.cjs'),graph=require('./migration-baseline-static-graph-roundtrip.cjs');
const state=require('./migration-baseline-final-state.cjs'),sensitive=require('./migration-baseline-sensitive-reference.cjs');
const read=(p,f)=>fs.readFileSync(path.join(p,f));const json=(p,f)=>JSON.parse(read(p,f));
function compare(ref,out){
 const a=evidence.artifactEvidence(ref),b=evidence.artifactEvidence(out);
 assert.equal(a.catalogAclSha256,b.catalogAclSha256);
 const sch=parity.compare(read(ref,'schema.sql'),read(out,'schema.sql'),parity.readWindowEvidence(ref));
 assert.equal(sch.referenceObservedNormalizedSchemaSha256,a.schemaSha256,'observed reference digest differs');
 assert.equal(read(out,'schema-truth-proof.txt').toString(),'schema_cast_and_truth_verified\n');
 assert.deepEqual(json(out,'ledger.json'),[],'fresh candidate fabricated legacy history');
 const refRows=evidence.seedRows(read(ref,'seed-candidates.ndjson')),candidateRows=evidence.seedRows(read(out,'seed-candidates.ndjson'));
 const keys=x=>x.map(r=>[r.schema,r.table,r.rows]);
 assert.deepEqual(keys(candidateRows),keys(refRows),'seed table or row count differs');
 assert.equal(candidateRows.length,77);assert.equal(candidateRows.reduce((sum,r)=>sum+Number(r.rows),0),14604);
 assert.deepEqual(candidateRows.find(r=>r.table==='spatial_ref_sys'),refRows.find(r=>r.table==='spatial_ref_sys'));
 const seedRef=ref+'-seed-state',sensitiveRef=ref+'-sensitive-metadata',sensitiveOut=path.join(out,'sensitive');
 const p1=one.compare(seedRef,out),p2=two.compare(seedRef,out),p3=catalog.compare(seedRef,out),p4=graph.compare(sensitiveRef,sensitiveOut);
 const counters=state.compare(seedRef,out);
 const fullRef=json(sensitiveRef,'sensitive-reference-evidence.json');
 const fullCandidate=sensitive.verify(sensitiveOut);
 // Safe per-column digests only to diagnose source/user default drift;
 // never log aliases, credential values, user rows or raw field values.
 const uRef=json(sensitiveRef,'system-reference.json'),uCandidate=json(sensitiveOut,'system-reference.json');
 if(JSON.stringify(uRef)!==JSON.stringify(uCandidate)){
  const rows=json(sensitiveRef,'user-safe-field-shape.json'),other=new Map(json(sensitiveOut,'user-safe-field-shape.json').map(x=>[x.field,x.sha256]));
  console.error(JSON.stringify({reservedSystemChangedSafeFieldNames:rows.filter(x=>other.get(x.field)!==x.sha256).map(x=>x.field),
   differingSystemSubproofs:Object.keys(uRef).filter(k=>JSON.stringify(uRef[k])!==JSON.stringify(uCandidate[k]))}));
 }
 assert.deepEqual(uCandidate,uRef,'reserved system source metadata differs');
 for(const [name,label] of [['operational-reference.json','historical source metadata'],['source-policy-reference.json','static source policy metadata'],['catalog-history.json','source catalog history metadata']]){
  const left=json(sensitiveRef,name),right=json(sensitiveOut,name);
  const x=Array.isArray(left)?left:left.tables,y=Array.isArray(right)?right:right.tables;
  if(x&&y&&JSON.stringify(left)!==JSON.stringify(right)){
   const m=new Map(y.map(t=>[t.table,JSON.stringify(t)]));
   console.error(JSON.stringify({differenceKind:label,changedTableNames:x.filter(t=>m.get(t.table)!==JSON.stringify(t)).map(t=>t.table)}));
  }
  assert.deepEqual(right,left,label+' differs');
 }
 assert.equal(fullCandidate.systemReferenceDigest,fullRef.systemReferenceDigest);
 assert.equal(fullCandidate.operationalReferenceDigest,fullRef.operationalReferenceDigest);
 assert.equal(fullCandidate.catalogHistoryNormalizedDigest,fullRef.catalogHistoryNormalizedDigest);
 assert.equal(fullCandidate.sourcePolicyReferenceDigest,fullRef.sourcePolicyReferenceDigest);
 return {kind:'synthetic-full-source-baseline-parity-proof',schemaUnits:15,sourceSeedTables:76,sourceSeedRows:6104,extensionReferenceTables:1,extensionReferenceRows:8500,seedTables:77,totalSeedRows:14604,
  ...sch,referenceRawSchemaSha256:a.rawSchemaSha256,candidateRawSchemaSha256:b.rawSchemaSha256,catalogAclSha256:a.catalogAclSha256,legacyHistoryRows:0,
  firstSourceProjection:p1.sourceSeedProjectionSha256,secondSourceProjection:p2.sourceSeedProjectionSha256,staticCatalogProjection:p3.projectionSha256,staticGraphProjection:p4.projectionSha256,
  ...{sequenceStateExact:counters.sequenceStateExact,sequenceCount:counters.sequenceCount,materializedViewStateExact:counters.materializedViewStateExact,materializedViewCount:counters.materializedViewCount},
  systemReferenceDigest:fullCandidate.systemReferenceDigest,operationalReferenceDigest:fullCandidate.operationalReferenceDigest,sourcePolicyReferenceDigest:fullCandidate.sourcePolicyReferenceDigest,catalogHistoryNormalizedDigest:fullCandidate.catalogHistoryNormalizedDigest,
  fullSyntheticSchemaAndSourceSeedParityVerified:true,deliberateCredentialRegenerationRequiresReviewedFreshOnlyPolicy:true,
  ownerReviewedStaticLegacyFundingDefault:true,actualAuthDenialVerified:false,fundingOperationalApproval:false,providerMappingOperationalApproval:false,
  candidateBootstrapVerified:false,baselineActivationAuthorized:false};
}
if(require.main===module){const [mode,ref,out]=process.argv.slice(2);assert.equal(mode,'--compare');assert(ref&&out);const r=compare(ref,out);fs.writeFileSync(path.join(out,'full-candidate-evidence.json'),JSON.stringify(r)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(r));}
module.exports={compare};
