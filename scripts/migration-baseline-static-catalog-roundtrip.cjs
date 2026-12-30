'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const capture=require('./migration-baseline-static-catalog.cjs');
const root=path.resolve(__dirname,'../docs/migration-consolidation/candidate-1640/seed');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const SQL_SHA='431bdaae1d5b2b15602c9d123fe58280238c83f7eee996dbeaeabc85877efb7a';
const PROJECTION_SHA='0719e2d41718c5c77a4f45a55b390de8de838dc0784d53e881805cac120a063e';
function verify(){
 const data=fs.readFileSync(path.join(root,'03-reviewed-static-catalog.sql')),p=path.join(root,'stage-three-evidence');
 const receipt=JSON.parse(fs.readFileSync(path.join(p,'static-catalog-export-evidence.json')));
 assert.equal(receipt.sqlSha256,SQL_SHA);assert.equal(receipt.projectionSha256,PROJECTION_SHA);
 assert.equal(receipt.baselineActivationAuthorized,false);assert.equal(receipt.tableCount,24);assert.equal(receipt.rowCount,3116);
 assert.equal(hash(data),SQL_SHA);capture.validateSeedSql(data.toString('utf8'));
 const projection=capture.validateProjection(fs.readFileSync(path.join(p,'projection.json')));
 assert.equal(hash(JSON.stringify(projection)),PROJECTION_SHA);
 assert.equal(hash(fs.readFileSync(path.join(p,'owned-sequence-state.sql'))),receipt.ownedSequenceStateSha256);
 return {data,projection};
}
function compare(reference,candidate){
 const {projection}=verify();
 const a=capture.validateProjection(fs.readFileSync(path.join(reference,'static-catalog-projection.json')));
 const b=capture.validateProjection(fs.readFileSync(path.join(candidate,'static-catalog-projection.json')));
 assert.deepEqual(a,projection,'fresh reference static catalog differs');
 assert.deepEqual(b,a,'candidate static catalog differs');
 return {kind:'partial-static-catalog-roundtrip-proof',verifiedStaticCatalogTables:24,verifiedStaticCatalogRows:3116,projectionSha256:PROJECTION_SHA,
 seedReviewComplete:false,sequenceStateVerified:false,materializedViewPopulationVerified:false,candidateBootstrapVerified:false,baselineActivationAuthorized:false};
}
if(require.main===module){const [mode,...args]=process.argv.slice(2);if(mode==='--verify'&&!args.length){verify();console.log(JSON.stringify({tables:24,rows:3116,baselineActivationAuthorized:false}));}
else if(mode==='--emit'&&!args.length)process.stdout.write(verify().data);
else if(mode==='--compare'&&args.length===2){const r=compare(...args);fs.writeFileSync(path.join(args[1],'static-catalog-roundtrip-evidence.json'),JSON.stringify(r)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(r));}
else throw Error('explicit roundtrip command required');}
module.exports={verify,compare};
