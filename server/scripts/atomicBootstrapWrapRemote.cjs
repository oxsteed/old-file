'use strict';
// Source-only peer for a separately authorized root-owned fixed-path remote
// command. Only bounded private stdin; no age identity, argv, environment,
// file path override, credentials or raw data output. Root controls install.
const fs=require('node:fs');
const TARGET='/var/lib/oxsteed-prod-591/app.env';
function readFrame(max){
 const scratch=Buffer.alloc(8192),chunks=[];let bytes=0;
 try{
  for(;;){const n=fs.readSync(0,scratch,0,scratch.length,null);if(!n)break;bytes+=n;
   if(bytes>max)throw Error('invalid');chunks.push(Buffer.from(scratch.subarray(0,n)));}
  return Buffer.concat(chunks,bytes);
 }finally{scratch.fill(0);for(const x of chunks)x.fill(0);}
}
function runRemoteStdin(file){
 let frame;
 try{
  const {runRemoteFrame,REMOTE_FRAME_MAX}=require('./atomicBootstrapWrapOwner.cjs');
  frame=readFrame(REMOTE_FRAME_MAX);
  const result=runRemoteFrame({frame,file});
  process.stdout.write(JSON.stringify(result)+'\n');
 }catch{
  // No raw stack/error text, including input, paths, or crypto details.
  process.stdout.write('{"ok":false,"reason":"remote_operation_refused_or_uncertain"}\n');process.exitCode=1;
 }finally{frame?.fill(0);}
}

if(require.main===module){
 if(process.argv.length!==2||process.getuid()!==0||process.geteuid()!==0){
  process.stdout.write('{"ok":false,"reason":"remote_operation_refused_or_uncertain"}\n');process.exitCode=1;
 }else runRemoteStdin(TARGET);
}
// Test harness can invoke exact bounded stdin parser on disposable file.
module.exports={runRemoteStdin};
