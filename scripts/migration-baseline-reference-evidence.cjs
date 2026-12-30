'use strict';

// Offline artifact comparisons only. A matching artifact is not a signed
// baseline authority, deployment receipt, real DB verification or activation.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const logical=require('../server/services/logicalMigrationCatalog');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const H=/^[a-f0-9]{64}$/;
function need(value,code){if(!value)throw Object.assign(Error('Baseline evidence refused: '+code),{code});}
function exact(value,keys){return value&&Object.getPrototypeOf(value)===Object.prototype&&Object.keys(value).sort().join(',')===keys.slice().sort().join(',');}
function canonical(value){
 if(value===null||typeof value==='string'||typeof value==='boolean'||Number.isSafeInteger(value))return JSON.stringify(value);
 if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
 need(value&&Object.getPrototypeOf(value)===Object.prototype,'invalid_json_value');
 return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
}
function normalizeSchema(raw){
 need(Buffer.isBuffer(raw)&&raw.length>0&&Buffer.from(raw.toString('utf8')).equals(raw),'schema_encoding');
 const text=raw.toString('utf8');need(!text.includes('\0'),'schema_encoding');
 // pg_dump security backslash nonce is random by design. Strip ONLY the
 // exact matching pair at column zero; malformed or multiple pairs deny.
 const lines=text.split('\n');
 const restrict=[],unrestrict=[];
 for(let i=0;i<lines.length;i++){
  if(lines[i].startsWith('\\restrict'))restrict.push([i,/^\\restrict ([A-Za-z0-9]+)$/.exec(lines[i])?.[1]]);
  if(lines[i].startsWith('\\unrestrict'))unrestrict.push([i,/^\\unrestrict ([A-Za-z0-9]+)$/.exec(lines[i])?.[1]]);
 }
 if(restrict.length||unrestrict.length){
  need(restrict.length===1&&unrestrict.length===1&&restrict[0][1]&&restrict[0][1]===unrestrict[0][1]&&restrict[0][0]<unrestrict[0][0],'pg_dump_nonce');
  return Buffer.from(lines.filter((_,i)=>i!==restrict[0][0]&&i!==unrestrict[0][0]).join('\n'));
 }
 return raw;
}
function seedRows(raw){
 const lines=raw.toString('utf8').split('\n').filter(Boolean);
 const result=[];let previous=null;
 for(const line of lines){
  const e=JSON.parse(line);
  need(exact(e,['schema','table','rows','sha256'])&&typeof e.schema==='string'&&e.schema.length>0&&typeof e.table==='string'&&e.table.length>0&&typeof e.rows==='string'&&/^[1-9][0-9]*$/.test(e.rows)&&typeof e.sha256==='string'&&H.test(e.sha256),'seed_shape');
  const k=e.schema+'\0'+e.table;need(previous===null||previous<k,'seed_order_or_duplicate');previous=k;result.push(e);
 }
 return result;
}
function readEvidenceFile(directory,name,max=64*1024*1024){
 const root=fs.realpathSync(directory), file=path.join(root,name);
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
 try {
  const s=fs.fstatSync(fd);
  need(s.isFile()&&s.size<=max&&(s.mode&0o077)===0,'artifact_permissions_or_size');
  const raw=fs.readFileSync(fd);need(raw.length===s.size,'artifact_changed');return raw;
 }finally{fs.closeSync(fd);}
}
function artifactEvidence(directory){
 const schema=readEvidenceFile(directory,'schema.sql');
 const catalog=JSON.parse(readEvidenceFile(directory,'catalog.json').toString('utf8'));
 need(exact(catalog,['serverVersion','serverVersionNum','encoding','collation','ctype','extensions','roles','memberships','databaseAcl','defaultAcls'])
  && /^16\./.test(catalog.serverVersion)&&/^16\d{4}$/.test(catalog.serverVersionNum)&&catalog.encoding==='UTF8'
  && Array.isArray(catalog.extensions)&&catalog.extensions.some(e=>e.name==='postgis')
  && Array.isArray(catalog.roles)&&Array.isArray(catalog.memberships)&&Array.isArray(catalog.defaultAcls),'catalog_shape');
 const seeds=seedRows(readEvidenceFile(directory,'seed-candidates.ndjson'));
 return Object.freeze({schemaSha256:hash(normalizeSchema(schema)),rawSchemaSha256:hash(schema),
  catalogAclSha256:hash(Buffer.from(canonical(catalog)+'\n')),seedCandidateSha256:hash(Buffer.from(canonical(seeds)+'\n')),
  nonemptySeedCandidateTables:seeds.length});
}
function assessExactReference(catalog, rows){
 const plan=logical.assessLegacyLedger(catalog,rows);
 need(plan.applied===logical.HISTORY_COUNT&&plan.checksumVerified===logical.HISTORY_COUNT&&plan.legacyUnverified===0
  && plan.failed===0&&plan.pending===catalog.files.length-logical.HISTORY_COUNT,'reference_ledger_not_exact_cutoff');
 return {historicalApplied:plan.applied,historicalChecksumVerified:plan.checksumVerified,tailPending:plan.pending};
}
function capture(directory,repoRoot=path.resolve(__dirname,'..')){
 const legacy=logical.fromDirectory({migrationsDir:path.join(repoRoot,'server/migrations'),
  manifestFile:path.join(repoRoot,'docs/migration-consolidation/historical-migration-inventory-1640.json')});
 const ledger=JSON.parse(readEvidenceFile(directory,'ledger.json').toString('utf8'));
 const proof=assessExactReference(legacy,ledger);
 return Object.freeze({version:1,kind:'synthetic-legacy-reference-artifacts',sourceCommit:logical.SOURCE,
  cutoffFilename:logical.CUTOFF,historicalManifestSha256:logical.MANIFEST_SHA256,...proof,...artifactEvidence(directory),
  seedReviewComplete:false,candidateBootstrapVerified:false,baselineActivationAuthorized:false});
}
function compareArtifacts(reference,candidate){
 // Exact artifact equality is deliberately stricter than a future reviewed
 // schema/seed semantic equivalence. Do not ignore timestamps, generated
 // IDs, ACL or additional ledger tables silently; review any mismatch.
 const a=artifactEvidence(reference),b=artifactEvidence(candidate);
 for(const k of ['schemaSha256','catalogAclSha256','seedCandidateSha256','nonemptySeedCandidateTables'])
  need(a[k]===b[k],'artifact_mismatch_'+k);
 return {artifactParity:true,candidateBootstrapVerified:false,seedReviewComplete:false,baselineActivationAuthorized:false};
}
if(require.main===module){
 try{
  const [action,...args]=process.argv.slice(2);
  if(action==='--capture'&&args.length===1){
   const result=capture(args[0]);fs.writeFileSync(path.join(args[0],'reference-evidence.json'),canonical(result)+'\n',{flag:'wx',mode:0o600});
   console.log(JSON.stringify(result));
  }else if(action==='--compare-artifacts-only'&&args.length===2){console.log(JSON.stringify(compareArtifacts(...args)));}
  else throw Error('Explicit --capture or --compare-artifacts-only required');
 }catch(e){console.error('Baseline evidence refused: '+(e.code||'invalid_fixture_artifacts'));process.exitCode=1;}
}
module.exports={normalizeSchema,seedRows,artifactEvidence,assessExactReference,compareArtifacts};
