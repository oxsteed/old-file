'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {attestRoleContinuity}=require('./two-host-keyring-role-attestation.cjs');
const {prepareBootstrapWrappingPatch}=require('../server/scripts/bootstrapKeyringContinuity');
const ROOT='us-central1-docker.pkg.dev/oxsteed-build-trial/oxsteed-verified-images/combined@';
const oldRelease={sha:'a'.repeat(40),previousSha:'1'.repeat(40),digest:'sha256:'+'b'.repeat(64),imageId:'sha256:'+'c'.repeat(64)};
oldRelease.registryRef=ROOT+oldRelease.digest;
const newRelease={sha:'d'.repeat(40),previousSha:oldRelease.sha,digest:'sha256:'+'e'.repeat(64),imageId:'sha256:'+'f'.repeat(64)};
newRelease.registryRef=ROOT+newRelease.digest;
const entry=map=>Object.entries(map).map(([k,v])=>k+'='+v);
const raw=map=>Buffer.from(entry(map).join('\n')+'\n');
const oldMap={
  ENCRYPTION_KEY:'a1'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'b2'.repeat(32),
  DATABASE_URL:'postgresql://app:synthetic%40pw@db:5432/fixture?sslmode=require',
  WMS_OPERATOR_DATABASE_URL:'postgresql://oxsteed_wms_operator:fake@db:5432/fixture?sslmode=require',
  WMS_CLIENT_DATABASE_URL:'postgresql://oxsteed_wms_client:fake@db:5432/fixture?sslmode=require',
  REDIS_URL:'redis://:fake%3Asecret@redis:6379/0',
  WMS_RUNTIME_ENABLED:'false',OXSTEED_USERS_CONTACT_ENCRYPTED_READS:'false',
  BACKGROUND_READINESS_URL:'http://configured-private:5000/ready',
  BACKGROUND_READINESS_FALLBACK_URL:'http://configured-fallback:5000/ready',
  CLAMAV_HOST:'configured-clam',CLAMAV_PORT:'3310',NODE_ENV:'production',
  JWT_SECRET:'synthetic-unrelated-secret',OTHER:'contains=equals and spaces',
};
const newMap={...oldMap,...prepareBootstrapWrappingPatch({currentEnv:oldMap,newKekHex:'c3'.repeat(32)}).patch};
function image(r){
  return {Id:r.imageId,Architecture:'arm64',Os:'linux',RepoDigests:[r.registryRef],
    Config:{User:'node',Labels:{maintainer:'OxSteed Team','org.opencontainers.image.revision':r.sha,
      'org.opencontainers.image.version':r.sha},
      Env:entry({PATH:'/usr/local/bin:/usr/bin',NODE_VERSION:'22.23.4',SENTRY_RELEASE:r.sha,
        SOURCE_COMMIT:r.sha,COMMIT_SHA:r.sha})}};
}
const cloudName=(sha,role)=>'ox-prod-release-'+sha.slice(0,12)+'-'+role;
function container(r,env,im,role,state){
  // Independent explicit expected transform fixture, not helper-generated.
  let vars={...Object.fromEntries(im.Config.Env.map(e=>[e.slice(0,e.indexOf('=')),e.slice(e.indexOf('=')+1)])),...env,
    SOURCE_COMMIT:r.sha,GIT_SHA:r.sha,COMMIT_SHA:r.sha,IMAGE_DIGEST:r.digest,OXSTEED_RELEASE_IMAGE:r.registryRef,
    WMS_RUNTIME_ENABLED:'false',OXSTEED_RUNTIME_ROLE:role==='cloudWorker'?'combined':'web',
    OXSTEED_MANAGED_WORKER:role==='cloudWorker'?'true':'false'};
  if(role==='cloudWeb')Object.assign(vars,{
    BACKGROUND_READINESS_URL:'http://'+cloudName(r.sha,'worker')+':5000/ready',
    BACKGROUND_READINESS_FALLBACK_URL:'http://'+cloudName(r.previousSha,'worker')+':5000/ready'});
  if(role==='macWeb'){
    Object.assign(vars,{DATABASE_URL:'postgresql://app:synthetic%40pw@cloud-pg:55202/fixture?sslmode=require',
      WMS_OPERATOR_DATABASE_URL:'postgresql://oxsteed_wms_operator:fake@cloud-pg:55202/fixture?sslmode=require',
      WMS_CLIENT_DATABASE_URL:'postgresql://oxsteed_wms_client:fake@cloud-pg:55202/fixture?sslmode=require',
      REDIS_URL:'redis://:fake%3Asecret@cloud-redis:55203/0',
      BACKGROUND_READINESS_URL:'http://cloud-bg:55206/ready',CLAMAV_HOST:'cloud-clam',CLAMAV_PORT:'55205'});
    delete vars.BACKGROUND_READINESS_FALLBACK_URL;
  }
  const standby=state==='standby',stopped=state==='stopped';
  const nets=role==='macWeb'?['ox-mac-secondary-591-net']:role==='cloudWeb'?['ox-prod-591-net','ox-prod-591-edge']:
    standby?['ox-prod-591-net']:['ox-prod-591-net','ox-prod-591-egress'];
  const name=role==='macWeb'?'ox-mac-release-'+r.sha.slice(0,12)+'-web':cloudName(r.sha,role==='cloudWorker'?'worker':'web');
  return {Name:'/'+name,Image:r.imageId,Config:{Image:r.registryRef,User:'0:0',Env:entry(vars),
    Labels:{...im.Config.Labels,...(role==='macWeb'?{'traefik.enable':'false'}:{})}},
    State:{Running:!stopped},HostConfig:{RestartPolicy:{Name:standby||stopped?'no':'unless-stopped'},PortBindings:{}},
    NetworkSettings:{Networks:Object.fromEntries(nets.map(n=>[n,{}]))}};
}
function fixture(phase='standby'){
  const images={old:{cloud:image(oldRelease),mac:image(oldRelease)},new:{cloud:image(newRelease),mac:image(newRelease)}};
  const roles={old:{},new:{}};
  for(const role of ['cloudWeb','cloudWorker','macWeb']){
    const host=role==='macWeb'?'mac':'cloud';
    roles.old[role]=container(oldRelease,oldMap,images.old[host],role,phase==='promoted'?'stopped':'active');
    if(phase!=='prepatch')roles.new[role]=container(newRelease,newMap,images.new[host],role,
      phase==='promoted'?'active':phase==='rollback'?'stopped':'standby');
  }
  const oldAppEnv=raw(oldMap),newAppEnv=raw(newMap);
  return {phase,oldAppEnv,newAppEnv,currentAppEnv:Buffer.from(phase==='prepatch'?oldAppEnv:newAppEnv),
    oldRelease:{...oldRelease},newRelease:{...newRelease},images,roles,sourceGateParityVerified:true,
    markers:{oldWorkerActive:phase!=='promoted',newWorkerActive:phase==='promoted',noUnexpectedRunningRoles:true}};
}
function expectSafeProof(proof){
  assert.equal(proof.ok,true);assert(Object.values(proof).every(v=>typeof v==='boolean'));
  const serialized=JSON.stringify(proof);
  for(const secret of [oldMap.ENCRYPTION_KEY,oldMap.JWT_SECRET,newMap.OXSTEED_KEK,newMap.OXSTEED_DEK_KEYRING,oldMap.DATABASE_URL])
    assert(!serialized.includes(secret));
}
function refuse(f,code){
  assert.throws(()=>attestRoleContinuity(f),e=>e.message==='Private role environment continuity refused'&&
    e.code==='role_env_'+code&&!JSON.stringify(e).includes(oldMap.JWT_SECRET));
}
function replaceEnv(c,key,value){
  c.Config.Env=c.Config.Env.filter(s=>!s.startsWith(key+'='));
  if(value!==undefined)c.Config.Env.push(key+'='+value);
}
test('six exact roles, two independently inspected images per release, routing transformations and private key continuity',()=>{
  const f=fixture();const result=attestRoleContinuity(f);expectSafeProof(result);
  assert.equal(result.oldServingRolesExact,true);assert.equal(result.newCloudWebEnvExact,true);
  assert.equal(result.newMacWebEnvDerivedExact,true);assert.equal(result.newWorkerEnvExact,true);
  assert.equal(result.privateCandidateNoActiveWorker,true);assert.equal(result.privateConfigCasStillExact,true);
  assert.equal(result.allDekIdsBytesPurposesStatusesEqual,true);assert.equal(result.effectiveTinKeyEqual,true);
});
test('prepatch, promoted and rollback roles use exact expected state and actual config artifact',()=>{
  const pre=attestRoleContinuity(fixture('prepatch'));expectSafeProof(pre);
  assert.equal(pre.oldRolesAndPrivateConfigExact,true);assert.equal(pre.newWorkerEnvExact,false);
  const promoted=attestRoleContinuity(fixture('promoted'));expectSafeProof(promoted);
  assert.equal(promoted.oldOriginsDrained,true);assert.equal(promoted.newWorkerEnvExact,true);
  assert.equal(promoted.oldServingRolesExact,false);
  const f=fixture('rollback');const prior=attestRoleContinuity(f);expectSafeProof(prior);
  assert.equal(prior.candidatesStopped,true);assert.equal(prior.oldRoleEnvExact,true);
  assert.equal(prior.oldRolesAndPrivateConfigExact,false);
  delete f.roles.new.cloudWeb;f.currentAppEnv=Buffer.from(f.oldAppEnv);
  const restored=attestRoleContinuity(f);assert.equal(restored.oldRolesAndPrivateConfigExact,true);
});
test('raw app env mismatch, unknown artifact, source flags, crypto mismatch all fail closed',()=>{
  let f=fixture();f.newAppEnv=raw({...newMap,JWT_SECRET:'unexpected'});refuse(f,'config_delta');
  f=fixture();f.currentAppEnv=Buffer.from('OTHER=unknown\n');refuse(f,'config_artifact');
  f=fixture();f.sourceGateParityVerified=false;refuse(f,'source_gates');
  f=fixture();f.newAppEnv=raw({...newMap,OXSTEED_KEK:'d4'.repeat(32)});refuse(f,'key_or_input_invalid');
  f=fixture();f.newAppEnv=raw({...newMap,WMS_RUNTIME_ENABLED:'true'});refuse(f,'config_delta');
  f=fixture();f.oldAppEnv=Buffer.concat([f.oldAppEnv,Buffer.from('OTHER=duplicate\n')]);refuse(f,'invalid_environment');
});
test('unexpected, missing, duplicate or wrong-generation role env is refused for every role and generation',()=>{
  for(const generation of ['old','new'])for(const role of ['cloudWeb','cloudWorker','macWeb']){
    let f=fixture();replaceEnv(f.roles[generation][role],'OTHER','wrong');refuse(f,'role_environment');
    f=fixture();replaceEnv(f.roles[generation][role],'JWT_SECRET');refuse(f,'role_environment');
    f=fixture();f.roles[generation][role].Config.Env.push('UNEXPECTED=extra');refuse(f,'role_environment');
    f=fixture();f.roles[generation][role].Config.Env.push('NODE_ENV=production');refuse(f,'invalid_environment');
    f=fixture();replaceEnv(f.roles[generation][role],'OXSTEED_BLIND_INDEX_KEY','e5'.repeat(32));refuse(f,'role_environment');
  }
});
test('expected image defaults, artifact labels/ref/id and public port scope fail on drift',()=>{
  let f=fixture();f.images.new.mac.Config.Env.push('UNEXPECTED_DEFAULT=wrong');refuse(f,'image_defaults');
  f=fixture();f.images.new.cloud.Config.Env.push('ENCRYPTION_KEY=wrong');refuse(f,'image_defaults');
  f=fixture();f.images.old.cloud.RepoDigests=[];refuse(f,'artifact_identity');
  f=fixture();f.roles.new.cloudWeb.Image=oldRelease.imageId;refuse(f,'role_identity');
  f=fixture();f.roles.new.macWeb.Config.Labels['org.opencontainers.image.revision']=oldRelease.sha;refuse(f,'role_identity');
  f=fixture();f.roles.old.cloudWeb.HostConfig.PortBindings={'5000/tcp':[{HostPort:'5000'}]};refuse(f,'role_identity');
  f=fixture();f.roles.new.cloudWorker.NetworkSettings.Networks['ox-prod-591-egress']={};refuse(f,'role_network');
  f=fixture();f.roles.old.cloudWeb.HostConfig.RestartPolicy.Name='no';refuse(f,'role_identity');
});
test('private routing preserves raw authentication and path/query; wrong predecessor or scoped DB cannot be substituted',()=>{
  let f=fixture();replaceEnv(f.roles.new.macWeb,'DATABASE_URL','postgresql://app:changed@cloud-pg:55202/fixture?sslmode=require');refuse(f,'role_environment');
  f=fixture();replaceEnv(f.roles.old.cloudWeb,'BACKGROUND_READINESS_FALLBACK_URL','http://'+cloudName(oldRelease.sha,'worker')+':5000/ready');refuse(f,'role_environment');
  f=fixture();replaceEnv(f.roles.new.macWeb,'BACKGROUND_READINESS_FALLBACK_URL','http://wrong:5000/ready');refuse(f,'role_environment');
  f=fixture();const wrong={...oldMap,WMS_CLIENT_DATABASE_URL:'postgresql://oxsteed_wms_client:fake@wrong-db:5432/fixture'};
  f.oldAppEnv=raw(wrong);f.newAppEnv=raw({...newMap,WMS_CLIENT_DATABASE_URL:wrong.WMS_CLIENT_DATABASE_URL});
  f.currentAppEnv=Buffer.from(f.newAppEnv);
  // Keep cloud roles in agreement so the Mac routing-scope check catches it.
  for(const g of ['old','new'])for(const r of ['cloudWeb','cloudWorker'])replaceEnv(f.roles[g][r],'WMS_CLIENT_DATABASE_URL',wrong.WMS_CLIENT_DATABASE_URL);
  refuse(f,'routing_scope');
});
test('standby marker, unexpected running role, stopped candidate and wrong old state fail closed',()=>{
  let f=fixture();f.roles.new.extra=structuredClone(f.roles.new.cloudWorker);refuse(f,'candidate_inventory');
  f=fixture();f.markers.newWorkerActive=true;refuse(f,'worker_marker');
  f=fixture();f.markers.noUnexpectedRunningRoles=false;refuse(f,'worker_marker');
  f=fixture();f.roles.new.cloudWorker.State.Running=false;refuse(f,'role_identity');
  f=fixture('promoted');f.roles.old.macWeb.State.Running=true;refuse(f,'role_identity');
  f=fixture('rollback');f.roles.new.cloudWorker.State.Running=true;refuse(f,'role_identity');
});
