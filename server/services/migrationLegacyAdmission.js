'use strict';
const path=require('node:path');
const {loadLayout}=require('./migrationRuntimeLayout');
const standardDir=path.resolve(__dirname,'../migrations');
const manifestFile=path.resolve(__dirname,'../../docs/migration-consolidation/historical-migration-inventory-1640.json');
function loadStandardLegacyLayout(){
 return loadLayout({legacyDir:standardDir,manifestFile});
}
const LEGACY_TARGET_QUERY="SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname='oxsteed_baseline_control') AS baseline_journal_present";
async function assertLegacyDatabaseTarget(client){
 const {rows}=await client.query(LEGACY_TARGET_QUERY);
 if(rows?.length!==1||rows[0].baseline_journal_present!==false){
  throw Object.assign(Error('Legacy migration runner refuses baseline or unverified database admission'),{code:'LEGACY_BASELINE_TARGET_REFUSED'});
 }
}
module.exports={standardDir,loadStandardLegacyLayout,LEGACY_TARGET_QUERY,assertLegacyDatabaseTarget};
