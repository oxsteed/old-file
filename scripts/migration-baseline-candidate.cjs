'use strict';
// Unmounted schema-only proof, no runtime or database connection.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const H=/^[a-f0-9]{64}$/;
const ROOT=path.resolve(__dirname,'../docs/migration-consolidation/candidate-1640');
const EXPECTED_SCHEMA='d313ed7c67225e90fd7f2e0289c7d85a9a4844e853dc3146120c13f570f35005';
const EXPECTED_CATALOG='92193d3f7a8dd5125e81560c719aaecad705eb65f5330bbc799f8b19263edd91';
const EXPECTED_SEED_PLAN='78afa43112a130c7f1e82903ff43e3f010ff485b6d38413d973321f2cfdd8c0c';
const EXPECTED_RECEIPT='c50b06c9b7e496d15556e13bb5a3bc561990c23122db6821deef3e95ce66f686';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function need(v,code){if(!v)throw Object.assign(Error('Candidate refused: '+code),{code});}
function read(root,file){
 const p=path.join(root,file),s=fs.lstatSync(p);
 need(s.isFile()&&!s.isSymbolicLink()&&s.size<=16*1024*1024,'file_type');
 return fs.readFileSync(p);
}
function verify(root=ROOT){
 const m=JSON.parse(read(root,'manifest.json'));
 need(m.version===1&&m.kind==='unmounted-schema-only-candidate'&&m.referenceSchemaSha256===EXPECTED_SCHEMA&&m.referenceCatalogAclSha256===EXPECTED_CATALOG&&m.referenceReceiptSha256===EXPECTED_RECEIPT&&m.serverVersion==='16.16 (Ubuntu 16.16-1.pgdg24.04+1)'&&m.postgisVersion==='3.4.2'&&m.preDataObjects===4796&&m.totalObjects===15918,'manifest');
 need(m.seedReviewComplete===false&&m.sequenceStateVerified===false&&m.materializedViewPopulationVerified===false&&m.baselineActivationAuthorized===false,'activation_flags');
 need(Array.isArray(m.units)&&m.units.length===15,'unit_count');
 const actual=fs.readdirSync(path.join(root,'schema')).sort();
 const data=[];let last=0;
 for(let i=0;i<m.units.length;i++){
  const u=m.units[i],phase=i<5?'pre':'post';
  const name=String(i+1).padStart(2,'0')+'-'+phase+'-data.sql';
  need(u.filename===name&&actual[i]===name&&u.phase===phase&&u.firstObject===last&&Number.isSafeInteger(u.nextObject)&&u.nextObject>last&&H.test(u.sha256),'unit_order');
  const raw=read(path.join(root,'schema'),name);
  need(raw.length===u.bytes&&hash(raw)===u.sha256,'unit_hash');
  data.push(raw);last=u.nextObject;
  if(i===4)need(last===4796,'pre_post_boundary');
 }
 need(actual.length===15&&last===15918,'unit_scope');
 const schema=Buffer.concat(data);need(hash(schema)===EXPECTED_SCHEMA&&!/^\\/m.test(schema.toString('utf8')),'schema_reassembly');
 const seedRaw=read(root,'seed-plan.json');
 need(hash(seedRaw)===EXPECTED_SEED_PLAN&&m.seedPlanSha256===EXPECTED_SEED_PLAN,'seed_plan_hash');
 const seeds=JSON.parse(seedRaw);
 need(seeds.reviewComplete===false&&seeds.seedLoadAuthorized===false&&seeds.sequenceStateVerified===false&&seeds.materializedViewPopulationVerified===false&&seeds.tables.length===77,'seed_plan');
 const names=new Set();
 for(const s of seeds.tables){
  need(s.schema==='public'&&/^[a-z_][a-z_0-9]*$/.test(s.table)&&!names.has(s.table)&&H.test(s.sha256)&&/^[1-9][0-9]*$/.test(s.rows)&&Array.isArray(s.candidateDmlFiles)&&s.candidateDmlFiles.every(f=>/^\d[^/\\]*\.sql$/.test(f)),'seed_table');
  need(s.status===(s.table==='spatial_ref_sys'?'extension_reference_verify_only':'source_review_required'),'seed_status');
  names.add(s.table);
 }
 return {m,schema,seeds};
}
function compareSchema(reference,candidate,root=ROOT){
 const {m,seeds}=verify(root);
 const evidence=require('./migration-baseline-reference-evidence.cjs');
 const a=evidence.artifactEvidence(reference),b=evidence.artifactEvidence(candidate);
 const schemaParity=require('./migration-baseline-schema-parity.cjs');
 const parity=schemaParity.compare(read(reference,'schema.sql'),read(candidate,'schema.sql'),schemaParity.readWindowEvidence(reference));
 need(parity.referenceNormalizedSchemaSha256===m.referenceSchemaSha256&&parity.referenceObservedNormalizedSchemaSha256===a.schemaSha256&&a.catalogAclSha256===m.referenceCatalogAclSha256,'reference_schema_catalog');
 need(read(candidate,'schema-truth-proof.txt').toString('utf8')==='schema_cast_and_truth_verified\n','native_truth_proof_missing');
 need(b.catalogAclSha256===a.catalogAclSha256,'candidate_catalog_acl_mismatch');
 const ledger=JSON.parse(read(candidate,'ledger.json'));
 need(Array.isArray(ledger)&&ledger.length===0,'fabricated_history');
 const rows=evidence.seedRows(read(candidate,'seed-candidates.ndjson'));
 // Expose the explicit seed gap, never turn artifact parity into approval.
 const matched=rows.filter(r=>seeds.tables.some(s=>s.schema===r.schema&&s.table===r.table&&s.rows===r.rows&&s.sha256===r.sha256));
 need(rows.length===1&&matched.length===1&&matched[0].table==='spatial_ref_sys','unexpected_schema_only_seed_state');
 return {version:1,kind:'synthetic-schema-only-candidate-proof',schemaUnits:m.units.length,
  schemaSha256:b.schemaSha256,referenceRawSchemaSha256:a.rawSchemaSha256,candidateRawSchemaSha256:b.rawSchemaSha256,
  ...parity,nativeTruthVerified:true,catalogAclSha256:b.catalogAclSha256,legacyHistoryRows:0,
  candidateSchemaOnlyVerified:true,referenceSeedCandidateTables:seeds.tables.length,
  extensionReferenceTablesVerified:matched.length,seedTablesBlocked:seeds.tables.length-matched.length,
  seedReviewComplete:false,sequenceStateVerified:false,materializedViewPopulationVerified:false,
  candidateBootstrapVerified:false,baselineActivationAuthorized:false};
}
if(require.main===module){
 try{
  const [mode,...args]=process.argv.slice(2);
  if(mode==='--verify'&&!args.length){const {m}=verify();console.log(JSON.stringify({units:m.units.length,schemaSha256:m.referenceSchemaSha256,baselineActivationAuthorized:false}));}
  else if(mode==='--emit-schema'&&!args.length)process.stdout.write(verify().schema);
  else if(['--emit-pre-data','--emit-post-data'].includes(mode)&&!args.length){const {m}=verify();const phase=mode==='--emit-pre-data'?'pre':'post';for(const u of m.units.filter(x=>x.phase===phase))process.stdout.write(read(path.join(ROOT,'schema'),u.filename));}
  else if(mode==='--compare-schema-only'&&args.length===2){const r=compareSchema(...args);fs.writeFileSync(path.join(args[1],'candidate-evidence.json'),JSON.stringify(r)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(r));}
  else throw Error('Explicit candidate command required');
 }catch(e){console.error('Schema-only candidate refused: '+(e.code||'invalid_input'));process.exitCode=1;}
}
module.exports={verify,compareSchema};
