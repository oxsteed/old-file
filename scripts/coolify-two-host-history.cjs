'use strict';
// Private, dedicated Coolify history application only. Uses installed
// application's native model and deployment queue, never forges queue rows or
// mutates the old application, website/worker routing, or credentials.
const {execFileSync}=require('node:child_process');
const {setTimeout:sleep}=require('node:timers/promises');
const {validateReceipt}=require('./two-host-release-receipt.cjs');
const {exactServing}=require('./two-host-release-plan.cjs');
const {createHistoryImage,HISTORY_REPO}=require('./build-two-host-history-image.cjs');
const UUID=/^[a-z0-9]{24}$/;const SHA=/^[a-f0-9]{40}$/;const DIGEST=/^sha256:[a-f0-9]{64}$/;
const NAME='OxSteed Verified Release History';
function fail(code){throw Object.assign(Error('Coolify history refused: '+code),{code});}
function docker(args,timeout=30000){try{return execFileSync('docker',['--context','colima',...args],{stdio:['ignore','pipe','pipe'],encoding:'utf8',timeout}).trim();}catch{fail('local_operation');}}
function localControl(uuid,sha,op,run=docker){
 if(!UUID.test(uuid)||!SHA.test(sha)||!['inspect','queue'].includes(op))fail('request');
 const data=Buffer.from(JSON.stringify({uuid,sha,op})).toString('base64');
 const code=String.raw`
 $x=json_decode(base64_decode('`+data+String.raw`'),true,512,JSON_THROW_ON_ERROR);
 $a=App\Models\Application::where('uuid',$x['uuid'])->firstOrFail();
 $tag='sha-'.$x['sha'];
 if($a->name!=='OxSteed Verified Release History'||$a->build_pack!=='dockerimage'||$a->fqdn||$a->ports_mappings||
   $a->settings->is_auto_deploy_enabled||$a->settings->is_preview_deployments_enabled||!$a->settings->is_image_scan_enabled||
   $a->destination->server->uuid!=='673nvupkgqxyz8ruk3p6sstp'||$a->docker_registry_image_name!=='127.0.0.1:55179/oxsteed-release-history'||
   $a->environment_variables()->count()||$a->pre_deployment_command||$a->post_deployment_command||
   !$a->health_check_enabled||$a->health_check_path!=='/ready'||(string)$a->ports_exposes!=='8080'||$a->settings->is_consistent_container_name_enabled)
    throw new RuntimeException('Unsafe history resource');
 $rows=App\Models\ApplicationDeploymentQueue::where('application_id',$a->id)->where('commit',$x['sha'])->where('docker_registry_image_tag',$tag)->get(['deployment_uuid','status','commit','docker_registry_image_tag']);
 if($rows->count()>1)throw new RuntimeException('Ambiguous release history');
 $existing=$rows->first();
 if(!$existing&&$x['op']==='queue'){
   if(App\Models\ApplicationDeploymentQueue::where('application_id',$a->id)->whereIn('status',['queued','in_progress'])->exists())throw new RuntimeException('History deployment already in progress');
   $a->update(['docker_registry_image_tag'=>$tag,'git_commit_sha'=>$x['sha']]);
   $id=new_public_id();$r=queue_application_deployment(application:$a,deployment_uuid:$id,commit:$x['sha'],docker_registry_image_tag:$tag,is_api:true);
   $existing=App\Models\ApplicationDeploymentQueue::where('application_id',$a->id)->where('deployment_uuid',$id)->firstOrFail();
 }
 echo 'OXSTEED_HISTORY_RESULT:'.json_encode(['app'=>$a->uuid,'tag'=>$a->docker_registry_image_tag,'record'=>$existing?['uuid'=>$existing->deployment_uuid,'status'=>$existing->status,'sha'=>$existing->commit,'tag'=>$existing->docker_registry_image_tag]:null]);
 `;
 const encoded=Buffer.from(code).toString('base64');
 const output=run(['exec','coolify','php','artisan','tinker','--execute',`eval(base64_decode('${encoded}'));`]);
 const m=/OXSTEED_HISTORY_RESULT:(.*)/.exec(output);if(!m)fail('native_controller');
 try{return JSON.parse(m[1]);}catch{fail('native_response');}
}
function verifyLiveReceipt(r,readiness){
 const live=exactServing(readiness);
 if(live.sha!==r.releaseSha||live.digest!==r.imageDigest||live.schema!==r.schema)fail('release_no_longer_live');
}
function verifyRunningHistory(uuid,image,run=docker){
 const id=run(['ps','--no-trunc','-q','--filter','label=coolify.applicationUuid='+uuid,'--filter','health=healthy']);
 if(!/^[a-f0-9]{64}$/.test(id))fail('history_container_ambiguous');
 if(run(['inspect',id,'--format','{{.Image}} {{len .HostConfig.PortBindings}}'])!==image.id+' 0')fail('history_image_mismatch');
 const bytes=run(['exec',id,'/bin/busybox','sha256sum','/www/ready']);
 if(bytes.split(/\s+/)[0]!==image.receiptSha256)fail('history_receipt_mismatch');
 return true;
}
async function recordHistory(receipt,{uuid,readLive,control=localControl,makeImage=createHistoryImage,verifyContainer=verifyRunningHistory,wait=sleep,now=Date.now,timeout=180000}={}){
 validateReceipt(receipt);if(!UUID.test(uuid)||typeof readLive!=='function')fail('request');
 verifyLiveReceipt(receipt,await readLive());
 const image=makeImage(receipt);
 if(image.releaseSha!==receipt.releaseSha||image.image!==HISTORY_REPO+':sha-'+receipt.releaseSha||!DIGEST.test(image.id)||! /^[a-f0-9]{64}$/.test(image.receiptSha256))fail('local_image_identity');
 let result=control(uuid,receipt.releaseSha,'inspect');
 if(result.app!==uuid)fail('resource_identity');
 if(!result.record)result=control(uuid,receipt.releaseSha,'queue');
 const start=result.record;if(!start||!UUID.test(start.uuid)||start.sha!==receipt.releaseSha||start.tag!=='sha-'+receipt.releaseSha)fail('deployment_identity');
 const end=now()+timeout;
 while(now()<end){
   result=control(uuid,receipt.releaseSha,'inspect');
   const item=result.record;
   if(result.app!==uuid||result.tag!==start.tag||item?.uuid!==start.uuid||item.sha!==start.sha||item.tag!==start.tag)fail('deployment_changed');
   if(item.status==='finished'){
    verifyLiveReceipt(receipt,await readLive());
    if(verifyContainer(uuid,image)!==true)fail('container_unverified');
    return {verified:true,releaseSha:receipt.releaseSha,deploymentId:item.uuid};
   }
   if(!['queued','in_progress'].includes(item.status))fail('native_deployment_failed');
   await wait(4000);
 }
 fail('native_deployment_pending');
}
module.exports={recordHistory,localControl,verifyRunningHistory};
