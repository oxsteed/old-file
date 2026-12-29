'use strict';
// A tiny local-only Coolify record image. No checkout, worker, application
// code or credential copied into it. It is built only from the receipt that
// the trusted coordinator produced, never directly from a GitHub webhook.
const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const {execFileSync}=require('node:child_process');const {createHash}=require('node:crypto');
const {validateReceipt}=require('./two-host-release-receipt.cjs');
const BASE='sha256:ea2b9914a16a4ac1981994af97b318f7c7d4db76b580c56177f08bf76f4a0be8';
const HISTORY_REPO='127.0.0.1:55179/oxsteed-release-history';
function docker(args,input,env=process.env){try{return execFileSync('docker',['--context','colima',...args],{input,env,stdio:['pipe','pipe','pipe'],encoding:'utf8',timeout:120000}).trim();}catch{throw Error('history image operation failed');}}
function createHistoryImage(receipt,{run=docker}={}){
 validateReceipt(receipt);
 const identity=run(['image','inspect','busybox:musl','--format','{{.Id}} {{.Architecture}}']);
 if(identity!==BASE+' arm64')throw Error('history base image changed; re-review required');
 // Canonical record from the trusted coordinator; exclude unknown properties
 // even if an upstream object included additional internal metadata.
 const r={version:receipt.version,kind:receipt.kind,status:receipt.status,releaseSha:receipt.releaseSha,
  tree:receipt.tree,imageDigest:receipt.imageDigest,architecture:receipt.architecture,schema:receipt.schema,
  requiredChecks:receipt.requiredChecks,originModes:{cloud:'delegated',mac:'delegated',worker:'combined'},
  encryptedBackup:{snapshot:receipt.encryptedBackup.snapshot,manifestSha256:receipt.encryptedBackup.manifestSha256,cloud:true,mac:true,offsite:true},
  finishedAt:receipt.finishedAt};
 const bytes=JSON.stringify(r,null,2)+'\n',checksum=createHash('sha256').update(bytes).digest('hex');
 const ref=HISTORY_REPO+':sha-'+r.releaseSha;
 const existing=run(['image','ls','--no-trunc','--filter','reference='+ref,'--format','{{.ID}}']);
 if(existing){
  if(!/^sha256:[a-f0-9]{64}$/.test(existing))throw Error('ambiguous prior history image');
  const prior=run(['image','inspect',existing,'--format','{{index .Config.Labels "com.oxsteed.release.receipt-sha256"}}']);
  if(prior!==checksum)throw Error('history release tag already contains a different immutable receipt');
  const bytes=run(['run','--rm','--pull','never','--network','none','--read-only','--cap-drop','ALL','--user','65534:65534','--no-healthcheck','--entrypoint','/bin/busybox',existing,'sha256sum','/www/ready']);
  if(bytes.split(/\s+/)[0]!==checksum)throw Error('existing history image content differs');
  return {image:ref,id:existing,receiptSha256:checksum,releaseSha:r.releaseSha};
 }
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'oxsteed-history-image-'));
 try{
  fs.writeFileSync(path.join(dir,'receipt.json'),bytes,{mode:0o644});
  // launchd's umask 077 is correct for the controller, but COPY preserves
  // this public, non-secret receipt's mode. The isolated 0700 context stays
  // private; the non-root history image must be able to read its receipt.
  fs.chmodSync(path.join(dir,'receipt.json'),0o644);
  fs.writeFileSync(path.join(dir,'Dockerfile'),[
   'FROM busybox:musl',
   'LABEL org.opencontainers.image.revision="'+r.releaseSha+'"',
   'LABEL com.oxsteed.release.receipt-sha256="'+checksum+'"',
   'LABEL com.oxsteed.release.kind="'+r.kind+'"',
   'COPY receipt.json /www/ready',
   'COPY receipt.json /www/index.html',
   'USER 65534:65534',
   'EXPOSE 8080',
   'HEALTHCHECK --interval=5s --timeout=2s --start-period=2s --retries=3 CMD ["/bin/busybox","wget","-q","-O","/dev/null","http://127.0.0.1:8080/ready"]',
   'ENTRYPOINT ["/bin/busybox","httpd","-f","-p","8080","-h","/www"]','',
  ].join('\n'));
  // Use local base only; no dependency install or app compilation.
  run(['build','--pull=false','--network','none','-t',ref,dir],undefined,{...process.env,DOCKER_BUILDKIT:'0'});
  const id=run(['image','inspect',ref,'--format','{{.Id}}']);
  if(!/^sha256:[a-f0-9]{64}$/.test(id))throw Error('history image identity missing');
  const proof=run(['run','--rm','--pull','never','--network','none','--read-only','--cap-drop','ALL','--user','65534:65534','--no-healthcheck','--entrypoint','/bin/busybox',id,'sha256sum','/www/ready']);
  if(proof.split(/\s+/)[0]!==checksum)throw Error('history image content mismatch');
  return {image:ref,id,receiptSha256:checksum,releaseSha:r.releaseSha};
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
module.exports={createHistoryImage,HISTORY_REPO,BASE};
if(require.main===module){
 try{if(process.argv.length!==3||!path.isAbsolute(process.argv[2]))throw Error('Use an absolute verified receipt file');console.log(JSON.stringify(createHistoryImage(JSON.parse(fs.readFileSync(process.argv[2],'utf8')))));}
 catch(e){console.error(e.message);process.exitCode=1;}
}
