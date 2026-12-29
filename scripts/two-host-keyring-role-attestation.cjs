'use strict';
// Pure private proof primitive. No env/host/files/network/CLI, no raw values
// returned. Input must come from the independently authenticated owner package
// and trusted exact Docker inspections; never from a candidate-controlled API.
const {TextDecoder}=require('node:util');
const crypto=require('node:crypto');
const {verifyBootstrapWrappingTransition}=require('../server/scripts/bootstrapKeyringContinuity');
const SHA=/^[a-f0-9]{40}$/;
const DIGEST=/^sha256:[a-f0-9]{64}$/;
const ENV_KEY=/^[A-Za-z_][A-Za-z_0-9]*$/;
const MAX_ENV=2*1024*1024;
const ROOT='us-central1-docker.pkg.dev/oxsteed-build-trial/oxsteed-verified-images/combined@';
const CLOUD_NET='ox-prod-591-net', CLOUD_EDGE='ox-prod-591-edge', CLOUD_EGRESS='ox-prod-591-egress';
const MAC_NET='ox-mac-secondary-591-net';
const INITIAL='cdf755d5bd9a0ef763c7ba5fa55dd056437998b0';
const PATCH=new Set(['OXSTEED_KEK','OXSTEED_DEK_KEYRING','OXSTEED_TIN_HMAC_KEY']);
const IMAGE_REV=new Set(['SENTRY_RELEASE','SOURCE_COMMIT','COMMIT_SHA','GIT_SHA']);
const IMAGE_FORBIDDEN=new Set(['ENCRYPTION_KEY','OXSTEED_BLIND_INDEX_KEY',...PATCH,
  'OXSTEED_BLIND_INDEX_NEXT_KEY','OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID',
  'DATABASE_URL','WMS_OPERATOR_DATABASE_URL','WMS_CLIENT_DATABASE_URL','REDIS_URL',
  'OXSTEED_RUNTIME_ROLE','OXSTEED_MANAGED_WORKER','WMS_RUNTIME_ENABLED','OXSTEED_USERS_CONTACT_ENCRYPTED_READS',
  'BACKGROUND_READINESS_URL','BACKGROUND_READINESS_FALLBACK_URL','IMAGE_DIGEST','OXSTEED_RELEASE_IMAGE']);
const ROLE_KEYS=['cloudWeb','cloudWorker','macWeb'];
function fail(code){throw Object.assign(Error('Private role environment continuity refused'),{code:'role_env_'+code});}
const requireThat=(ok,code)=>{if(!ok)fail(code);};
function bytesEqual(a,b){return Buffer.isBuffer(a)&&Buffer.isBuffer(b)&&a.length===b.length&&crypto.timingSafeEqual(a,b);}
function clean(x){if(x)for(const k of Object.keys(x))delete x[k];}
function parseEntries(entries){
  requireThat(Array.isArray(entries)&&entries.length<=4096,'invalid_environment');
  const out=Object.create(null);
  let size=0;
  for(const line of entries){
    requireThat(typeof line==='string'&&!/[\0\r\n]/.test(line),'invalid_environment');
    size+=Buffer.byteLength(line)+1;
    requireThat(size<=MAX_ENV,'invalid_environment');
    const i=line.indexOf('='),key=line.slice(0,i);
    requireThat(i>0&&ENV_KEY.test(key)&&!Object.hasOwn(out,key),'invalid_environment');
    out[key]=line.slice(i+1);
  }
  return out;
}
function parseRaw(raw){
  requireThat(Buffer.isBuffer(raw)&&raw.length>0&&raw.length<=MAX_ENV&&!raw.includes(0)&&!raw.includes(13),'invalid_environment');
  let str;
  try{str=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(raw);}catch{fail('invalid_environment');}
  const entries=str.split('\n');if(entries.at(-1)==='')entries.pop();
  requireThat(entries.length>0,'invalid_environment');
  return parseEntries(entries);
}
function mapsEqual(a,b,exceptions=new Set()){
  const names=new Set([...Object.keys(a),...Object.keys(b)]);
  for(const name of names)if(!exceptions.has(name)&&a[name]!==b[name])return false;
  return true;
}
function activationOff(env){
  return env.WMS_RUNTIME_ENABLED==='false'
    &&(env.OXSTEED_USERS_CONTACT_ENCRYPTED_READS===undefined||env.OXSTEED_USERS_CONTACT_ENCRYPTED_READS===''||env.OXSTEED_USERS_CONTACT_ENCRYPTED_READS==='false')
    &&!env.OXSTEED_BLIND_INDEX_NEXT_KEY&&!env.OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID;
}
function checkRelease(r){
  requireThat(r&&SHA.test(r.sha)&&SHA.test(r.previousSha)&&r.sha!==r.previousSha&&r.sha!==INITIAL
    &&DIGEST.test(r.digest)&&DIGEST.test(r.imageId)&&r.registryRef===ROOT+r.digest,'artifact_identity');
}
function cloudName(sha,role){
  if(sha===INITIAL)return role==='web'?'ox-prod-wms-acl-web':'ox-prod-wms-acl-worker';
  return 'ox-prod-release-'+sha.slice(0,12)+'-'+role;
}
function macName(sha){return 'ox-mac-release-'+sha.slice(0,12)+'-web';}
function checkImage(i,r){
  requireThat(i?.Id===r.imageId&&i.Architecture==='arm64'&&i.Os==='linux'
    &&i.Config?.User==='node'&&i.Config?.Labels?.['org.opencontainers.image.revision']===r.sha
    &&i.Config?.Labels?.['org.opencontainers.image.version']===r.sha
    &&Array.isArray(i.RepoDigests)&&i.RepoDigests.includes(r.registryRef),'artifact_identity');
  const defaults=parseEntries(i.Config.Env);
  requireThat(Object.keys(defaults).every(k=>!IMAGE_FORBIDDEN.has(k))
    &&['SENTRY_RELEASE','SOURCE_COMMIT','COMMIT_SHA'].every(k=>defaults[k]===r.sha)
    &&(!Object.hasOwn(defaults,'GIT_SHA')||defaults.GIT_SHA===r.sha),'image_defaults');
  return defaults;
}
// Preserve the exact userinfo/path/query bytes of the pinned Python urlsplit/
// urlunsplit transform, rather than lossy WHATWG URL canonicalization. Refuse
// ambiguous formats instead of making guesses. Pinned adapters use these four
// standard schemes with an explicit raw userinfo/password and private host.
function splitUrl(raw,schemes){
  requireThat(typeof raw==='string'&&!/[\u0000-\u0020\u007f#]/.test(raw),'routing_scope');
  const m=/^([a-z]+):\/\/([^/?]+)([^?]*)(?:\?(.*))?$/.exec(raw);
  requireThat(m&&schemes.includes(m[1]),'routing_scope');
  const at=m[2].lastIndexOf('@');requireThat(at>0,'routing_scope');
  const auth=m[2].slice(0,at),hostport=m[2].slice(at+1),colon=auth.indexOf(':');
  requireThat(colon>=0&&colon<auth.length-1,'routing_scope');
  const username=auth.slice(0,colon);
  requireThat(!m[1].startsWith('postgres')||username.length>0,'routing_scope');
  const host=/^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._-]+)(?::(\d+))?$/.exec(hostport);
  requireThat(host,'routing_scope');
  const port=host[2]===undefined?null:Number(host[2]);
  requireThat(port===null||(Number.isSafeInteger(port)&&port>0&&port<=65535),'routing_scope');
  return {scheme:m[1],auth,username,host:host[1].toLowerCase(),port,path:m[3],query:m[4]||''};
}
function rewrite(d,host,port){return d.scheme+'://'+d.auth+'@'+host+':'+port+d.path+(d.query?'?'+d.query:'');}
function expectedRole(raw,defaults,r,role){
  const app=Object.assign(Object.create(null),raw);
  Object.assign(app,{WMS_RUNTIME_ENABLED:'false',SOURCE_COMMIT:r.sha,GIT_SHA:r.sha,COMMIT_SHA:r.sha,
    IMAGE_DIGEST:r.digest,OXSTEED_RELEASE_IMAGE:r.registryRef,
    OXSTEED_RUNTIME_ROLE:role==='cloudWorker'?'combined':'web',OXSTEED_MANAGED_WORKER:role==='cloudWorker'?'true':'false'});
  if(role==='cloudWeb'){
    app.BACKGROUND_READINESS_URL='http://'+cloudName(r.sha,'worker')+':5000/ready';
    app.BACKGROUND_READINESS_FALLBACK_URL='http://'+cloudName(r.previousSha,'worker')+':5000/ready';
  }else if(role==='macWeb'){
    const main=splitUrl(app.DATABASE_URL,['postgres','postgresql']);
    for(const [key,username] of [['WMS_OPERATOR_DATABASE_URL','oxsteed_wms_operator'],['WMS_CLIENT_DATABASE_URL','oxsteed_wms_client']]){
      const d=splitUrl(app[key],['postgres','postgresql']);
      requireThat(d.host===main.host&&d.port===main.port&&d.path===main.path&&d.username===username,'routing_scope');
      app[key]=rewrite(d,'cloud-pg',55202);
    }
    app.DATABASE_URL=rewrite(main,'cloud-pg',55202);
    app.REDIS_URL=rewrite(splitUrl(app.REDIS_URL,['redis','rediss']),'cloud-redis',55203);
    app.BACKGROUND_READINESS_URL='http://cloud-bg:55206/ready';
    app.CLAMAV_HOST='cloud-clam';app.CLAMAV_PORT='55205';
    delete app.BACKGROUND_READINESS_FALLBACK_URL;
  }
  const merged=Object.assign(Object.create(null),defaults,app);
  clean(app);
  return merged;
}
function emptyObject(x){return x===null||(x!==undefined&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===0);}
function exactNetworks(obj,networks){
  requireThat(obj&&typeof obj==='object'&&!Array.isArray(obj)
    &&JSON.stringify(Object.keys(obj).sort())===JSON.stringify([...networks].sort()),'role_network');
}
function checkContainer(c,i,r,raw,defaults,role,state){
  let actual,expected;
  try{
    // Retained stopped rollback containers preserve their original env and
    // artifact. They must never be started merely to inspect a key.
    const standby=state==='standby',stopped=state==='stopped';
    const name=role==='macWeb'?macName(r.sha):cloudName(r.sha,role==='cloudWorker'?'worker':'web');
    requireThat(c?.Name==='/'+name&&c.Image===r.imageId&&c.Config?.Image===r.registryRef&&c.Config?.User==='0:0'
      &&c.Config?.Labels?.['org.opencontainers.image.revision']===r.sha
      &&c.Config?.Labels?.['org.opencontainers.image.version']===r.sha
      &&c.State?.Running===!stopped
      &&c.HostConfig?.RestartPolicy?.Name===(standby||stopped?'no':'unless-stopped')
      &&emptyObject(c.HostConfig?.PortBindings),'role_identity');
    const labels={...i.Config.Labels,...(role==='macWeb'?{'traefik.enable':'false'}:{})};
    requireThat(mapsEqual(labels,c.Config.Labels),'role_labels');
    // Stopped worker may retain either standby private network or previously
    // admitted egress network; the independent stopped/lease proof must hold.
    const networks=role==='macWeb'?[MAC_NET]:role==='cloudWeb'?[CLOUD_NET,CLOUD_EDGE]:
      standby?[CLOUD_NET]:[CLOUD_NET,CLOUD_EGRESS];
    if(stopped&&role==='cloudWorker'&&Object.keys(c.NetworkSettings?.Networks||{}).length===1)
      exactNetworks(c.NetworkSettings.Networks,[CLOUD_NET]);
    else if(stopped&&role==='cloudWeb'&&Object.keys(c.NetworkSettings?.Networks||{}).length===1)
      exactNetworks(c.NetworkSettings.Networks,[CLOUD_NET]);
    else exactNetworks(c.NetworkSettings?.Networks,networks);
    expected=expectedRole(raw,defaults,r,role);actual=parseEntries(c.Config.Env);
    requireThat(activationOff(actual)&&mapsEqual(expected,actual),'role_environment');
  }finally{clean(actual);clean(expected);}
}
function attestRoleContinuity(input){
  let oldRaw,newRaw,defaults=[];
  try{
    const {phase,oldAppEnv,newAppEnv,currentAppEnv,oldRelease,newRelease,images,roles,markers,sourceGateParityVerified}=input||{};
    requireThat(['prepatch','standby','promoted','rollback'].includes(phase),'phase');
    requireThat(sourceGateParityVerified===true,'source_gates');
    checkRelease(oldRelease);checkRelease(newRelease);
    requireThat(newRelease.previousSha===oldRelease.sha&&newRelease.sha!==oldRelease.sha&&newRelease.digest!==oldRelease.digest
      &&newRelease.imageId!==oldRelease.imageId,'artifact_identity');
    oldRaw=parseRaw(oldAppEnv);newRaw=parseRaw(newAppEnv);
    requireThat(activationOff(oldRaw)&&activationOff(newRaw)&&mapsEqual(oldRaw,newRaw,PATCH),'config_delta');
    const cryptoProof=verifyBootstrapWrappingTransition(oldRaw,newRaw);
    requireThat(cryptoProof.purposeCount===12&&cryptoProof.activeKeyIdsPreserved===true&&cryptoProof.bidirectionalV2===true
      &&cryptoProof.legacyKeyPreserved===true&&cryptoProof.tinEquivalent===true&&cryptoProof.blindIndexEquivalent===true
      &&cryptoProof.rotation===false&&cryptoProof.activationChanged===false,'key_continuity');
    const oldFile=bytesEqual(currentAppEnv,oldAppEnv),newFile=bytesEqual(currentAppEnv,newAppEnv);
    requireThat(phase==='prepatch'?oldFile:phase==='rollback'?(oldFile||newFile):newFile,'config_artifact');
    const [oc,om,nc,nm]=defaults=[checkImage(images?.old?.cloud,oldRelease),checkImage(images?.old?.mac,oldRelease),
      checkImage(images?.new?.cloud,newRelease),checkImage(images?.new?.mac,newRelease)];
    requireThat(mapsEqual(oc,om)&&mapsEqual(nc,nm)&&mapsEqual(oc,nc,IMAGE_REV),'image_defaults');
    requireThat(roles?.old&&roles?.new&&Object.keys(roles.old).length===ROLE_KEYS.length
      &&Object.keys(roles.old).every(k=>ROLE_KEYS.includes(k))&&Object.keys(roles.new).every(k=>ROLE_KEYS.includes(k)),
      'candidate_inventory');
    const oldActive=phase!=='promoted',newActive=['standby','promoted'].includes(phase);
    requireThat(markers?.oldWorkerActive===oldActive&&markers?.newWorkerActive===(phase==='promoted')
      &&markers.noUnexpectedRunningRoles===true,'worker_marker');
    for(const role of ROLE_KEYS){
      const host=role==='macWeb'?'mac':'cloud';
      checkContainer(roles?.old?.[role],images.old[host],oldRelease,oldRaw,host==='mac'?om:oc,role,oldActive?'active':'stopped');
      const candidate=roles?.new?.[role];
      if(newActive)checkContainer(candidate,images.new[host],newRelease,newRaw,host==='mac'?nm:nc,role,phase==='standby'?'standby':'active');
      else if(phase==='rollback'&&candidate!=null)checkContainer(candidate,images.new[host],newRelease,newRaw,host==='mac'?nm:nc,role,'stopped');
      else requireThat(candidate===undefined||candidate===null,'candidate_inventory');
    }
    // Return booleans only. The trusted caller still supplies independent
    // pointer/lease admission, recovery artifact, config-permission/CAS and
    // live readiness proof and binds it to exact maintenance intent+build.
    return Object.freeze({ok:true,allDekIdsBytesPurposesStatusesEqual:true,legacyV1KeyEqual:true,
      effectiveTinKeyEqual:true,effectiveBlindIndexRootEqual:true,otherKeyMaterialAndNoncryptoEnvEqual:true,
      oldNewCrossDecryptVerified:true,activationGatesUnchanged:true,
      oldServingRolesExact:oldActive,oldRoleEnvExact:true,oldRolesAndPrivateConfigExact:oldActive&&oldFile,
      newCloudWebEnvExact:newActive,newMacWebEnvDerivedExact:newActive,newWorkerEnvExact:newActive,
      privateCandidateNoActiveWorker:phase==='standby',candidateArtifactExact:true,
      privateConfigCasStillExact:newFile,configArtifactKnown:oldFile||newFile,oldOriginsDrained:phase==='promoted',
      candidatesStopped:phase==='rollback'});
  }catch(e){
    if(typeof e?.code==='string'&&/^role_env_[a-z_]+$/.test(e.code))throw e;
    fail('key_or_input_invalid');
  }finally{clean(oldRaw);clean(newRaw);for(const x of defaults)clean(x);}
}
module.exports=Object.freeze({attestRoleContinuity});
