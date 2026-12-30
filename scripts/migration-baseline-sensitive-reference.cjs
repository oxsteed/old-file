'use strict';
// Metadata-only synthetic seed reference proof. No raw credential hashes,
// aliases, user values, runbook text, or history values are read here.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const H=/^[a-f0-9]{64}$/;
const expectedOperational={direct_service_areas:'1',direct_service_profiles:'1',mv_refresh_log:'2',ops_runbook_versions:'4',ops_runbooks:'4',schema_audit:'4',support_employers:'1'};
function verify(dir){
 const names=['catalog-history.json','graph-projection.json','operational-reference.json','source-policy-reference.json','system-reference.json','user-safe-field-shape.json'];assert.deepEqual(fs.readdirSync(dir).sort(),names);
 const file=n=>{const p=path.join(dir,n),st=fs.lstatSync(p);assert(st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o077)===0);return JSON.parse(fs.readFileSync(p));};
 const graph=require('./migration-baseline-static-graph.cjs').projection(fs.readFileSync(path.join(dir,'graph-projection.json')));
 assert.equal(graph.length,10);
 const shape=file('user-safe-field-shape.json');assert(Array.isArray(shape)&&shape.every(x=>/^[a-z_][a-z_0-9]*$/.test(x.field)&&H.test(x.sha256)));
 const system=file('system-reference.json');
 for(const [key,count,flag] of [['users','2','disabled'],['templateAccess','40','exact_cohort'],['reputation','1','zero_activity'],['entityIds','1','valid_public_identity']]){
  const r=system[key];assert.equal(r.rows,count,key+' count');assert(H.test(r.digest));assert.equal(r[flag],true,key+' source shape');
 }
 assert.equal(system.users.trial_shape,true);assert.equal(system.users.trial_relative_shape.length,2);
 assert.equal(system.entityLinksEmpty,true);assert.equal(system.authArtifactsEmpty,true);
 const op=file('operational-reference.json');assert.deepEqual(op.map(x=>x.table),Object.keys(expectedOperational));
 for(const r of op){assert.equal(r.rows,expectedOperational[r.table]);assert(H.test(r.sha256));assert.equal(r.sourceAndClockVerified,true,r.table+' source/clock shape');}
 const policy=file('source-policy-reference.json');
 const expectedPolicy={feature_flags:'1',oxsteed_funding_instructions:'1',payment_country_policies:'6',plans:'5',platform_config:'12',platform_settings:'20',pricing_rules:'22',verify_config:'20'};
 assert.deepEqual(policy.tables.map(r=>r.table),Object.keys(expectedPolicy));
 for(const r of policy.tables){assert.equal(r.rows,expectedPolicy[r.table]);assert(H.test(r.sha256));assert.equal(r.sourceAndClockVerified,true,r.table+' policy source/clock shape');}
 assert.equal(policy.fundingRowCount,1);assert.equal(policy.fundingHasActiveSourceDefault,true);assert.equal(policy.ownerReviewedStaticLegacyFundingDefault,true);assert.equal(policy.fundingOperationalApproval,false);assert.equal(policy.providerMappingOperationalApproval,false);
 const h=file('catalog-history.json');assert.equal(h.rows,'1214');assert(H.test(h.sha256));assert.equal(h.sha256,h.expectedSha256);
 for(const b of ['matchesExpected','generatedTimestampInLocalReplay','sourceStatementOrderVerified','allActorsNull','allInitialFromNull','noInboundHistoryForeignKey','sequenceOwned','sequenceIsCalled','contiguousUniqueHistoryIds'])assert.equal(h[b],true,b);
 assert.equal(h.sequenceLastValue,'1214');
 return {kind:'synthetic-sensitive-source-reference-metadata-proof',reservedIdentities:2,dependentTemplateRows:40,oneReputation:true,oneEntity:true,
 operationalReferenceTables:7,operationalReferenceRows:17,catalogHistoryRows:1214,sourcePolicyTables:8,sourcePolicyRows:87,
 sourcePolicyReferenceDigest:hash(JSON.stringify(policy)),fundingSourceRows:1,fundingSourceDefaultActive:true,ownerReviewedStaticLegacyFundingDefault:true,fundingOperationalApproval:false,providerMappingOperationalApproval:false,
 systemReferenceDigest:hash(JSON.stringify(system)),operationalReferenceDigest:hash(JSON.stringify(op)),catalogHistoryNormalizedDigest:h.sha256,
 actualAuthDenialVerified:false,credentialRegenerationRequiresReviewedFreshOnlyPolicy:true,
 finalSeedLayerComplete:false,baselineActivationAuthorized:false};
}
if(require.main===module){const [mode,...args]=process.argv.slice(2);assert.equal(mode,'--verify');assert.equal(args.length,1);const r=verify(args[0]);fs.writeFileSync(path.join(args[0],'sensitive-reference-evidence.json'),JSON.stringify(r)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(r));}
module.exports={verify};
