'use strict';
// Fresh baseline logical units. Source-only/synthetic compiler, no DB,
// credentials or stdout SQL. Exact archive and unit manifests are pinned.
// Fixture owner identities are NOT production role provisioning.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../docs/migration-consolidation/candidate-1640');
const repo=path.resolve(__dirname,'..');
const layout=require('../server/services/migrationBaselineRuntimePlan');
const legacy=require('../server/services/logicalMigrationCatalog');
const verifiedProofs=new WeakSet();
const PIN='2270e9aa2ba7d616edf88c5ee0e7845368e68ace998c5ec52376e23ea5b80fdc';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function compileSyntheticUnits(){
 const schema=require('./migration-baseline-candidate.cjs').verify();
 const seq=require('./migration-baseline-final-state.cjs').verify();
 const sys=require('./migration-baseline-system-seeds.cjs');
 const ops=require('./migration-baseline-operational-reference-seeds.cjs');
 const policy=require('./migration-baseline-source-policy-seeds.cjs');
 const graph=require('./migration-baseline-static-graph.cjs');
 const units=[];
 function add(id,sql){
  const bytes=Buffer.isBuffer(sql)?Buffer.from(sql):Buffer.from(sql,'utf8');
  assert(bytes.length>0&&bytes.length<16*1024*1024);
  assert(!/^\\/m.test(bytes.toString('utf8')),'Unexpected psql meta-command');
  units.push({ordinal:units.length+1,id,sha256:hash(bytes),bytes});
 }
 const part=u=>{const b=fs.readFileSync(path.join(root,'schema',u.filename));assert.equal(hash(b),u.sha256);add('schema-'+u.filename.replace(/\.sql$/,''),b);};
 for(const u of schema.m.units.filter(u=>u.phase==='pre'))part(u);
 add('source-seeds-one',require('./migration-baseline-seed-stage-one.cjs').verify());
 add('source-seeds-two',require('./migration-baseline-seed-stage-two.cjs').verify());
 add('static-catalog',require('./migration-baseline-static-catalog-roundtrip.cjs').verify().data);
 add('static-graph',require('./migration-baseline-static-graph-roundtrip.cjs').verify().bytes);
 add('source-only-description',graph.sourceDescriptionSupplement());
 add('reserved-system-seeds',sys.seedSql());
 add('source-policy-seeds',policy.seedSql());
 add('operational-reference-seeds',ops.preSql());
 add('catalog-history',cp.execFileSync('python3',[path.join(__dirname,'migration-baseline-catalog-history.py'),'--repo',repo,'--emit'],{maxBuffer:8*1024*1024}));
 for(const u of schema.m.units.filter(u=>u.phase==='post'))part(u);
 add('materialized-view-refresh',seq.mvSql);
 add('source-view-schedule',ops.postSql());
 add('exact-sequence-state',seq.stateSql);
 assert.equal(units.length,27);
 return units;
}
function manifestFor(units){return {version:1,kind:'fresh-baseline-unit-manifest',cutoffFilename:legacy.CUTOFF,historicalManifestSha256:legacy.MANIFEST_SHA256,baselineActivationAuthorized:false,units:units.map(({ordinal,id,sha256})=>({ordinal,id,sha256}))};}
function verifySyntheticUnits(raw,pinnedSha256){
 assert.equal(pinnedSha256,PIN);
 const manifest=layout.parsePinnedUnitManifest(raw,PIN);
 const units=compileSyntheticUnits();
 assert.deepEqual([...manifest.units],manifestFor(units).units);
 const proof=Object.freeze({manifest,units:Object.freeze(units.map(Object.freeze))});verifiedProofs.add(proof);return proof;
}
function assertVerified(proof){assert(verifiedProofs.has(proof),'Unverified synthetic units');return proof;}
module.exports={PIN,compileSyntheticUnits,manifestFor,verifySyntheticUnits,assertVerified};
