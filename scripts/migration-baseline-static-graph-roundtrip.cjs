'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),s=require('./migration-baseline-static-graph.cjs');
const root=path.resolve(__dirname,'../docs/migration-consolidation/candidate-1640/seed');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const SQL='07c5a5236a3cc6d807b8a415084e15fbe6aaad0bd980d650247ad9c56ca56699',PROJECTION='087db4873f2a61bd0c9cf675d48081f10107e1c26d3f8bc0943b4eb38e87a848';
function verify(){
 const bytes=fs.readFileSync(path.join(root,'04-reviewed-static-graph.sql'));assert.equal(hash(bytes),SQL);s.validateSeedSql(bytes.toString());
 const receipt=JSON.parse(fs.readFileSync(path.join(root,'stage-four-evidence','graph-catalog-export-evidence.json')));
 assert.equal(receipt.sqlSha256,SQL);assert.equal(receipt.projectionSha256,PROJECTION);assert.equal(receipt.sourceOnlyDescriptionFields,1);assert.equal(receipt.sourceOnlyFiveLocaleMatchesVerified,true);assert.equal(receipt.baselineActivationAuthorized,false);
 const projection=s.projection(fs.readFileSync(path.join(root,'stage-four-evidence','projection.json')));assert.equal(hash(JSON.stringify(projection)),PROJECTION);
 // Actual source-only illustrative value is never in artifact.
 const desc=JSON.parse(s.sourceOnlyDescription());const contact=Object.values(desc)[0].match(/[A-Za-z0-9_.+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)[0];
 assert(!bytes.includes(contact),'source-only field leaked into graph artifact');
 return {bytes,projection};
}
function compare(ref,out){
 const {projection}=verify();const a=s.projection(fs.readFileSync(path.join(ref,'graph-projection.json')));const b=s.projection(fs.readFileSync(path.join(out,'graph-projection.json')));
 assert.deepEqual(a,projection,'fresh legacy graph projection changed');assert.deepEqual(b,a,'canonical candidate graph differs');
 return {kind:'synthetic-static-graph-roundtrip-proof',graphTables:10,graphRows:1330,projectionSha256:PROJECTION,sourceOnlyDescriptionVerified:true,
 deterministicCatalogGraphVerified:true,baselineActivationAuthorized:false};
}
if(require.main===module){const [mode,...args]=process.argv.slice(2);if(mode==='--verify'&&!args.length){verify();console.log(JSON.stringify({tables:10,rows:1330,sourceOnlyDescriptionFields:1,baselineActivationAuthorized:false}));}
else if(mode==='--emit'&&!args.length)process.stdout.write(verify().bytes);
else if(mode==='--compare'&&args.length===2){const r=compare(...args);fs.writeFileSync(path.join(args[1],'graph-roundtrip-evidence.json'),JSON.stringify(r)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(r));}
else throw Error('explicit graph roundtrip fixture command required');}
module.exports={verify,compare};
