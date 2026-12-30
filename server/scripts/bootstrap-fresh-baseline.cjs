'use strict';
// Application-facing opt-in provisioning command. Normal web/worker/combined
// startup never invokes it. Current supported authority is explicitly
// disposable native proof; no installed production provisioner/trust exists.
const fs=require('node:fs'),path=require('node:path');
function refuse(code){throw Object.assign(Error('Fresh baseline provisioner refused: '+code),{code});}
function validateFreshBootstrapEntry(env,args,platform=process.platform){
 if(!Array.isArray(args)||args.length!==2||args[0]!=='--prove-disposable-native-journal'||!path.isAbsolute(args[1])||path.basename(args[1])!=='migration-baseline-native-journal-1640')refuse('BASELINE_EXPLICIT_DISPOSABLE_COMMAND_REQUIRED');
 if(env.OXSTEED_MIGRATION_STRATEGY!=='fresh-baseline'||env.OXSTEED_BASELINE_PROVISIONER_ROLE!=='baseline_fixture_owner')refuse('BASELINE_EXPLICIT_PROVISIONER_REQUIRED');
 if(platform!=='linux'||env.PRACTICE_NATIVE_DISPOSABLE!=='true'||!env.PRACTICE_NO_EGRESS_NET||!env.PRACTICE_DISPOSABLE_ROOT||env.NODE_ENV==='production')refuse('BASELINE_DISPOSABLE_ISOLATION_REQUIRED');
 if(env.DATABASE_URL||env.MIGRATION_DATABASE_URL||env.PGHOST||env.PGSERVICE||env.PGUSER||env.PGDATABASE)refuse('BASELINE_ORDINARY_CONNECTION_REFUSED');
 if(env.OXSTEED_RUNTIME_ROLE||env.PRACTICE_DEPLOYMENT==='true'||env.OXSTEED_RUNTIME_MODE)refuse('BASELINE_APPLICATION_STARTUP_REFUSED');
 return Object.freeze({syntheticOnly:true,expectedProvisionerRole:'baseline_fixture_owner',out:args[1],baselineActivationAuthorized:false});
}
async function bootstrapFreshBaseline({env=process.env,args=process.argv.slice(2)}={}){
 const plan=validateFreshBootstrapEntry(env,args);
 if(env!==process.env||args[0]!==process.argv[2]||args[1]!==process.argv[3])refuse('BASELINE_REAL_PROCESS_ADMISSION_REQUIRED');
 if(process.getuid()===0||fs.readlinkSync('/proc/self/ns/net')!==env.PRACTICE_NO_EGRESS_NET)refuse('BASELINE_NETWORK_NAMESPACE_MISMATCH');
 // The native driver additionally validates loopback-only networking,
 // PGDATA/current session identity, exact source manifest, and fresh DB.
 // It does not report success until independent native receipt and actual
 // old/new runtime role/entrypoint denial have been observed.
 const fixture=require('../../scripts/migration-baseline-native-journal-fixture.cjs');
 await fixture.main();
 return plan;
}
module.exports={validateFreshBootstrapEntry,bootstrapFreshBaseline};
if(require.main===module)bootstrapFreshBaseline().catch(error=>{
 console.error(JSON.stringify({error:'Fresh baseline provisioning refused',code:error.code||'BASELINE_NATIVE_PROOF_FAILED',baselineActivationAuthorized:false}));
 process.exitCode=1;
});
