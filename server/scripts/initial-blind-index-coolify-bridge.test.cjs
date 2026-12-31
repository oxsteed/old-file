'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto'),vm=require('node:vm');
const bridgeFile=require.resolve('./initialBlindIndexCoolifyOwnerBridge.cjs');
const mutation=require('node:path').join(__dirname,'initialBlindIndexCoolifyMutation.php');
const sourceSha=crypto.createHash('sha256').update(fs.readFileSync(mutation)).digest('hex');
const root='e'.repeat(64),snapshot='c'.repeat(64);
const target={containerId:'1'.repeat(64),imageId:'sha256:'+'2'.repeat(64),applicationUuid:'synthetic-test-app',mutationSourceSha256:sourceSha};
const inspectReceipt={snapshot_sha256:snapshot,environment_rows:12,production_present:false,production_blank:true,preview_present:false,preview_blank:true};
const installReceipt={snapshot_sha256:'d'.repeat(64),production_key_verified:true,preview_secret_not_copied:true,unrelated_environment_rows_unchanged:true,runtime_restart_verified:false,external_writer_fence_verified:false};
function fixture({platform='darwin',wrongImage=false,writeReply=installReceipt,writeStatus=0,ownerFailure=false}={}){
 const calls=[];let ref;
 const module={exports:{}};
 const mockedRequire=name=>{
  if(name==='node:child_process')return {spawnSync(bin,args,options){
   calls.push({bin,args:[...args],input:options.input?Buffer.from(options.input):null});
   if(args[2]==='inspect')return {status:0,stderr:Buffer.alloc(0),stdout:Buffer.from(target.containerId+' '+(wrongImage?'sha256:'+'9'.repeat(64):target.imageId)+' true\n')};
   assert.equal(args[2],'exec');assert.equal(args[3],'-i');assert.equal(args[4],target.containerId);
   return {status:options.input?writeStatus:0,stderr:Buffer.alloc(0),stdout:Buffer.from(JSON.stringify(options.input?writeReply:inspectReceipt))};
  }};
  if(name==='./initialBlindIndexRootOwnerAdapter.cjs')return {withOwnerVerifiedCandidate(args,digest,consume){
   assert.equal(digest,'f'.repeat(64));if(ownerFailure)throw Error('not authenticated');
   ref=Buffer.from(root);try{consume(ref);}finally{ref.fill(0);}
  }};
  return require(name);
 };
 vm.runInNewContext(fs.readFileSync(bridgeFile,'utf8'),{require:mockedRequire,module,process:{platform},__dirname,Buffer,Error,JSON,Object,Number});
 return {bridge:module.exports,calls,ref:()=>ref};
}
test('manifest and exact native image pinned; only key bytes on stdin, no CLI or stdout secret',()=>{
 const f=fixture();const r=f.bridge.inspectCoolifyInitialRoot(target);assert.equal(r.snapshot_sha256,snapshot);
 assert.equal(f.calls.length,2);assert.equal(f.calls[1].input,null);
 const receipt=f.bridge.installCoolifyInitialRoot({target,expectedSnapshotSha256:snapshot,ownerVerifyArgs:[],expectedCandidateSha256:'f'.repeat(64)});
 assert.equal(receipt.production_key_verified,true);assert.equal(receipt.runtime_restart_verified,false);
 const call=f.calls.at(-1);assert.equal(call.bin,'/usr/local/bin/docker');assert.deepEqual(call.args.slice(0,7),['--context','colima','exec','-i',target.containerId,'php','-r']);
 assert.equal(call.input.toString(),root);assert(!call.args.join(' ').includes(root));assert(!JSON.stringify(receipt).includes(root));
 assert.match(call.args[7],/stream_get_contents\(STDIN,65\)/);assert.match(call.args[7],/hash_file\('sha256',\$file\)/);
 assert(f.ref().every(b=>b===0));
});
test('invalid digest, changed image, non-Mac and failed authentication cannot invoke native writer',()=>{
 for(const [fixtureOpts,badTarget] of [[{}, {...target,mutationSourceSha256:'0'.repeat(64)}],[{wrongImage:true},target],[{platform:'linux'},target],[{ownerFailure:true},target]]){
  const f=fixture(fixtureOpts);assert.throws(()=>f.bridge.installCoolifyInitialRoot({target:badTarget,expectedSnapshotSha256:snapshot,ownerVerifyArgs:[],expectedCandidateSha256:'f'.repeat(64)}));
  assert(!f.calls.some(c=>c.args[2]==='exec'));
 }
});
test('missing or changed readback and ambiguous native exit are not reported as successful writes',()=>{
 for(const options of [{writeReply:{...installReceipt,preview_secret_not_copied:false}},{writeReply:{...installReceipt,key:root}},{writeStatus:1}]){
  const f=fixture(options);assert.throws(()=>f.bridge.installCoolifyInitialRoot({target,expectedSnapshotSha256:snapshot,ownerVerifyArgs:[],expectedCandidateSha256:'f'.repeat(64)}),{code:'initial_root_coolify_bridge_ambiguous'});
  assert(f.ref().every(b=>b===0));assert.equal(f.calls.filter(c=>c.args[2]==='exec').length,1);
 }
});
