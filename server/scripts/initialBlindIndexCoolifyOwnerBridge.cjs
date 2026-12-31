'use strict';
// Local Mac-only private bridge; deliberately no CLI or application entrypoint.
// Calling this with real inputs requires separate owner approval, independently
// authenticated snapshots and external writer/deployment fencing. A successful
// configuration transaction is not a readiness or actual restart verdict.
const fs=require('node:fs'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const {withOwnerVerifiedCandidate}=require('./initialBlindIndexRootOwnerAdapter.cjs');
const DOCKER='/usr/local/bin/docker',CTX='colima',HEX=/^[a-f0-9]{64}$/;
const MODEL_DIGESTS=Object.freeze({
 '/var/www/html/app/Models/EnvironmentVariable.php':'cd195d2102d6279a01e35caff335d2b06c122e1dd69bf69fb9610344a3b57102',
 '/var/www/html/app/Models/Application.php':'d073d29146f37fd6eb7a995685fd0dcc9b1673d35801a473676c184c14bc3c8b',
 '/var/www/html/app/Traits/Auditable.php':'86c4a855e7add9a909a1269d2d7f393e1212c69e00a3fc74b9908496fbc7ec97',
});
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const REFUSE='initial_root_coolify_bridge_refused',AMBIGUOUS='initial_root_coolify_bridge_ambiguous';
function fail(code=REFUSE){return Object.assign(Error('Initial blind-index Coolify bridge refused'),{code});}
function check(v){if(!v)throw fail();}
function validateTarget(t){
 check(t&&HEX.test(t.containerId||'')&&/^sha256:[a-f0-9]{64}$/.test(t.imageId||'')
  &&/^[A-Za-z0-9-]{8,64}$/.test(t.applicationUuid||'')&&HEX.test(t.mutationSourceSha256||''));
}
function source(t){
 validateTarget(t);const bytes=fs.readFileSync(require('node:path').join(__dirname,'initialBlindIndexCoolifyMutation.php'));
 check(bytes.subarray(0,5).equals(Buffer.from('<?php'))&&sha(bytes)===t.mutationSourceSha256);
 return bytes.subarray(5).toString('base64');
}
function program(t,mode,expected){
 check(['inspect','install'].includes(mode)&&(mode==='inspect'||HEX.test(expected||'')));
 const module=source(t),digestJSON=Buffer.from(JSON.stringify(MODEL_DIGESTS)).toString('base64');
 // All interpolated arguments are public metadata, validated above; the
 // secret is exclusively stdin to the fixed local process. No output of
 // model rows or query bindings; incidental PHP stdout is discarded.
 return `ini_set('display_errors','0'); ini_set('log_errors','0'); ob_start();
 try {
   foreach(json_decode(base64_decode('${digestJSON}'),true,512,JSON_THROW_ON_ERROR) as $file=>$hash) {
     if(!hash_equals($hash,hash_file('sha256',$file))) throw new RuntimeException('source mismatch');
   }
   require '/var/www/html/vendor/autoload.php';
   $app=require '/var/www/html/bootstrap/app.php';
   $app->make(\\Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap();
   \\Illuminate\\Support\\Facades\\DB::disableQueryLog();
   eval(base64_decode('${module}'));
   ${mode==='inspect'
      ? "$result=\\OxSteed\\Owner\\InitialBlindIndexCoolifyMutation::inspect('"+t.applicationUuid+"');"
      : "$key=stream_get_contents(STDIN,65); if(strlen($key)!==64) throw new RuntimeException('invalid private input'); $result=\\OxSteed\\Owner\\InitialBlindIndexCoolifyMutation::install('"+t.applicationUuid+"','"+expected+"',$key);"}
   ob_end_clean(); fwrite(STDOUT,json_encode($result,JSON_THROW_ON_ERROR));
 } catch(Throwable $e) { while(ob_get_level()>0) ob_end_clean(); exit(1); }`;
}
function run(args,input){
 const r=spawnSync(DOCKER,['--context',CTX,...args],{input,stdio:['pipe','pipe','pipe'],timeout:25000,maxBuffer:64*1024,
  env:{PATH:'/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin',HOME:require('node:os').homedir(),LANG:'C',LC_ALL:'C'}});
 let ok=false;
 try{check(!r.error&&r.status===0&&!r.signal&&r.stderr.length===0&&Buffer.isBuffer(r.stdout));ok=true;return r.stdout;}
 finally{r.stderr?.fill(0);if(!ok)r.stdout?.fill(0);}
}
function pinTarget(t){
 validateTarget(t);check(process.platform==='darwin');
 const bytes=run(['inspect','--format','{{.Id}} {{.Image}} {{.State.Running}}',t.containerId]);
 try{check(bytes.toString('ascii').trim()===`${t.containerId} ${t.imageId} true`);}finally{bytes.fill(0);}
}
function exactReceipt(r,mode){
 const names=mode==='inspect'?['snapshot_sha256','environment_rows','production_present','production_blank','preview_present','preview_blank']
  :['snapshot_sha256','production_key_verified','preview_secret_not_copied','unrelated_environment_rows_unchanged','runtime_restart_verified','external_writer_fence_verified'];
 check(r&&JSON.stringify(Object.keys(r).sort())===JSON.stringify(names.sort())&&HEX.test(r.snapshot_sha256||''));
 if(mode==='inspect')check(Number.isSafeInteger(r.environment_rows)&&r.environment_rows>=0&&r.production_blank===true
  &&typeof r.production_present==='boolean'&&typeof r.preview_present==='boolean'&&typeof r.preview_blank==='boolean');
 else check(r.production_key_verified===true&&r.preview_secret_not_copied===true&&r.unrelated_environment_rows_unchanged===true
  &&r.runtime_restart_verified===false&&r.external_writer_fence_verified===false);
 return Object.freeze(r);
}
function invoke(t,mode,expected,key){
 let out,entered=false;
 try{
  const code=program(t,mode,expected);pinTarget(t);
  if(mode==='install')check(Buffer.isBuffer(key)&&key.length===64&&HEX.test(key.toString('ascii')));
  entered=mode==='install';
  out=run(['exec','-i',t.containerId,'php','-r',code],key);
  return exactReceipt(JSON.parse(out.toString('utf8')),mode);
 }catch(_){throw fail(entered?AMBIGUOUS:REFUSE);}
 finally{out?.fill(0);}
}
// Run only within an independently approved preflight (locks briefly, no write).
function inspectCoolifyInitialRoot(target){return invoke(target,'inspect');}
// Real caller must record the single-use operation before this invocation and
// never retry after ambiguity. Source digest, actual image, models, recovery
// package and exact Coolify snapshot must independently match approved intent.
function installCoolifyInitialRoot({target,expectedSnapshotSha256,ownerVerifyArgs,expectedCandidateSha256}){
 check(HEX.test(expectedSnapshotSha256||''));
 let receipt;
 withOwnerVerifiedCandidate(ownerVerifyArgs,expectedCandidateSha256,key=>{
  receipt=invoke(target,'install',expectedSnapshotSha256,key);
 });
 check(receipt);return receipt;
}
module.exports=Object.freeze({inspectCoolifyInitialRoot,installCoolifyInitialRoot});
