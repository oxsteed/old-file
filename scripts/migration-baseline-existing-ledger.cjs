'use strict';
// Independent hosted synthetic old/partial ledger compatibility only.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const logical=require('./../server/services/logicalMigrationCatalog');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const PREFIX=1600;
function exact(rows,catalog,expected){
 assert.equal(rows.length,expected);const plan=logical.assessLegacyLedger(catalog,rows);
 assert.equal(plan.applied,expected);assert.equal(plan.checksumVerified,expected);assert.equal(plan.legacyUnverified,0);assert.equal(plan.failed,0);
 for(let i=0;i<rows.length;i++){
  const r=rows[i],e=catalog.files[i];assert.equal(r.id,i+1);assert.equal(r.filename,e.filename);assert.equal(r.checksum,e.sha256);assert.equal(r.status,'applied');
  assert(r.started_at&&r.applied_at);assert.equal(r.error,null);
 }
 return plan;
}
function proof(prefixRaw,resumedRaw,repeatRaw,repoRoot=path.resolve(__dirname,'..')){
 const c=logical.fromDirectory({migrationsDir:path.join(repoRoot,'server/migrations'),manifestFile:path.join(repoRoot,'docs/migration-consolidation/historical-migration-inventory-1640.json')});
 const prefix=JSON.parse(prefixRaw),resumed=JSON.parse(resumedRaw),repeat=JSON.parse(repeatRaw);
 exact(prefix,c,PREFIX);exact(resumed,c,1640);exact(repeat,c,1640);
 assert.deepEqual(resumed.slice(0,PREFIX),prefix,'existing historical row altered by resume');
 assert(resumedRaw.equals(repeatRaw),'already-applied row changed on repeat');
 return {kind:'synthetic-original-runner-existing-ledger-proof',prefixMarkers:PREFIX,appendedMarkers:40,allHistoricalMarkers:1640,
 exactPrefixRowsUnchanged:true,exactFullRowsUnchangedOnRepeat:true,prefixRowSha256:hash(prefixRaw),fullRowSha256:hash(resumedRaw),
 genuineLegacyRunnerOnly:true,fabricatedHistoryRows:0,baselineActivationAuthorized:false};
}
if(require.main===module){const [mode,...args]=process.argv.slice(2);assert.equal(mode,'--verify');assert.equal(args.length,4);
 const [a,b,c,out]=args;const r=proof(fs.readFileSync(a),fs.readFileSync(b),fs.readFileSync(c));fs.writeFileSync(out,JSON.stringify(r)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(r));}
module.exports={exact,proof};
