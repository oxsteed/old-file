'use strict';
// Opt-in ciphertext publisher. No credentials, age identities, provider deletes,
// multipart uploads, retries of ambiguous writes, or plaintext fallback.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {createHash} = require('node:crypto');
const {spawn} = require('node:child_process');
const {pipeline} = require('node:stream/promises');
const {verifySnapshotPair, FORMAT, requireValue, fail, MANIFEST, CHECKSUMS, COMPLETE} = require('./encrypted-backup-lib.cjs');
const CONFIG_KEYS = ['R2_AWS_BIN','R2_PROFILE','R2_ENDPOINT','R2_BUCKET','R2_PREFIX','R2_TIMEOUT_MS'];
const LIMIT = 5_000_000_000; // conservative single conditional PUT only
const META_LIMIT = 128*1024;
const SAFE_PATH = '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin';
const ID = /^encrypted-20\d{6}T\d{6}Z-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const sha = b => createHash('sha256').update(b).digest('hex');
const exact = (a,b) => a.length===b.length && [...a].sort().every((x,i)=>x===[...b].sort()[i]);
function parseOffsite(input) {
  if (!CONFIG_KEYS.some(k=>Object.hasOwn(input,k))) return null;
  requireValue(CONFIG_KEYS.every(k=>typeof input[k]==='string' && input[k] && input[k]===input[k].trim() && !/[\r\n\0]/.test(input[k])), 'offsite_explicit_config_required');
  const {R2_AWS_BIN:bin,R2_PROFILE:profile,R2_ENDPOINT:endpoint,R2_BUCKET:bucket,R2_PREFIX:prefix,R2_TIMEOUT_MS:rawTimeout}=input;
  requireValue(path.isAbsolute(bin) && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/.test(profile),'offsite_tool_or_profile_invalid');
  requireValue(/^https:\/\/[0-9a-f]{32}\.r2\.cloudflarestorage\.com$/.test(endpoint),'offsite_endpoint_invalid');
  requireValue(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket),'offsite_bucket_invalid');
  // Dedicated versioned prefix only; neither bucket root nor legacy namespace.
  requireValue(/^encrypted-backups-v1\/[a-z0-9][a-z0-9-]{0,62}$/.test(prefix),'offsite_prefix_invalid');
  const timeout=Number(rawTimeout);
  requireValue(/^\d+$/.test(rawTimeout)&&Number.isSafeInteger(timeout)&&timeout>0&&timeout<=2147483647,'offsite_timeout_invalid');
  return {bin,profile,endpoint,bucket,prefix,timeout};
}
function command(config,args,{hashExpected}={}) {
  return new Promise((resolve,reject)=>{
    const child=spawn(config.bin,['--profile',config.profile,'--endpoint-url',config.endpoint,'--region','auto','--no-cli-pager',...args],{
      env:{HOME:os.homedir(),PATH:SAFE_PATH,AWS_MAX_ATTEMPTS:'1',AWS_EC2_METADATA_DISABLED:'true',AWS_CLI_AUTO_PROMPT:'off'},
      stdio:['ignore','pipe','ignore'],windowsHide:true
    });
    const hash=createHash('sha256'); let bytes=0, chunks=[],invalid=false;
    const stop=()=>{invalid=true;child.kill('SIGKILL');};
    const timer=setTimeout(stop,config.timeout);
    const interrupt=()=>stop();
    process.once('SIGINT',interrupt);process.once('SIGTERM',interrupt);
    child.on('error',()=>{invalid=true;});
    child.stdout.on('data',chunk=>{
      bytes+=chunk.length;
      if(bytes>(hashExpected?.bytes ?? 1024*1024)) return stop();
      if(hashExpected) hash.update(chunk); else chunks.push(chunk);
    });
    child.on('close',code=>{
      clearTimeout(timer); process.removeListener('SIGINT',interrupt);process.removeListener('SIGTERM',interrupt);
      if(code!==0||invalid) return reject(fail('offsite_provider_operation_failed'));
      if(hashExpected) {
        if(bytes!==hashExpected.bytes||hash.digest('hex')!==hashExpected.sha256) return reject(fail('offsite_readback_mismatch'));
        return resolve();
      }
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}')); } catch {reject(fail('offsite_provider_response_invalid'));}
    });
  });
}
function provider(config) {
  const prefix=id=>`${config.prefix}/${id}/`;
  const key=(id,name)=>prefix(id)+name;
  async function listPrefix(base) {
    const result=await command(config,['s3api','list-objects-v2','--bucket',config.bucket,'--prefix',base,'--max-keys','1000','--no-paginate','--output','json']);
    requireValue(result.IsTruncated===false && Array.isArray(result.Contents||[]) && !result.CommonPrefixes?.length,'offsite_listing_incomplete');
    const keys=(result.Contents||[]).map(o=>o.Key);
    requireValue(keys.every(k=>typeof k==='string'&&k.startsWith(base)) && new Set(keys).size===keys.length && result.KeyCount===keys.length,'offsite_listing_invalid');
    return keys.map(k=>k.slice(base.length));
  }
  return {
    async census() { return listPrefix(config.prefix+'/'); },
    async list(id) { return listPrefix(prefix(id)); },
    async put(id,name,file) {
      await command(config,['s3api','put-object','--bucket',config.bucket,'--key',key(id,name),'--body',file,'--if-none-match','*','--output','json']);
    },
    async readback(id,name,expected) {
      await command(config,['s3','cp',`s3://${config.bucket}/${key(id,name)}`,'-','--no-progress','--only-show-errors'],{hashExpected:expected});
    }
  };
}
async function readMetadata(file) {
  const h=await fsp.open(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
  try {
    const stat=await h.stat();requireValue(stat.isFile()&&stat.size>0&&stat.size<=META_LIMIT,'offsite_metadata_invalid');
    const buf=Buffer.alloc(stat.size);const {bytesRead}=await h.read(buf,0,buf.length,0);
    requireValue(bytesRead===buf.length && (await h.stat()).size===buf.length,'offsite_metadata_invalid');return buf;
  } finally {await h.close();}
}
function exactFields(obj,fields) {requireValue(obj&&typeof obj==='object'&&exact(Object.keys(obj),fields),'offsite_metadata_fields_invalid');}
async function expectedFiles(roots,settings,proof) {
  const dirs=roots.map(root=>path.join(root,proof.snapshotId));
  const pair=await verifySnapshotPair(...dirs), m=pair.manifest;
  requireValue(m.snapshotId===proof.snapshotId&&m.scope===settings.config.scope&&pair.manifestSha256===proof.manifestSha256,'offsite_pair_changed');
  const now=Date.now(),created=Date.parse(m.createdAtUtc),completed=Date.parse(m.completedAtUtc);
  requireValue(created<=completed&&completed<=now&&now-created<=settings.maxAgeMs,'offsite_snapshot_stale_or_future');
  requireValue(ID.test(m.snapshotId),'offsite_snapshot_id_invalid');
  exactFields(m,['schemaVersion','format','snapshotId','scope','encryption','createdAtUtc','completedAtUtc','artifacts']);
  for(const time of [m.createdAtUtc,m.completedAtUtc]) requireValue(new Date(time).toISOString()===time,'offsite_timestamp_invalid');
  const files=m.artifacts.map(a=>{
    exactFields(a,['name','recipient','validation','bytes','sha256']);
    requireValue(a.bytes<=LIMIT,'offsite_single_put_limit');
    return {name:a.name,bytes:a.bytes,sha256:a.sha256};
  });
  for(const name of [MANIFEST,CHECKSUMS,COMPLETE]) {
    const [primary,mirror]=await Promise.all(dirs.map(dir=>readMetadata(path.join(dir,name))));
    requireValue(primary.equals(mirror),'offsite_pair_changed');
    if(name===MANIFEST) requireValue(sha(primary)===pair.manifestSha256&&primary.equals(Buffer.from(JSON.stringify(m,null,2)+'\n')),'offsite_metadata_noncanonical');
    if(name===CHECKSUMS) requireValue(sha(primary)===pair.checksumsSha256,'offsite_pair_changed');
    if(name===COMPLETE) {
      const marker=JSON.parse(primary);
      exactFields(marker,['format','snapshotId','manifestSha256','checksumsSha256']);
      requireValue(primary.equals(Buffer.from(JSON.stringify(marker)+'\n')),'offsite_metadata_noncanonical');
      requireValue(marker.format===FORMAT&&marker.snapshotId===m.snapshotId&&marker.manifestSha256===pair.manifestSha256&&marker.checksumsSha256===pair.checksumsSha256,'offsite_pair_changed');
    }
    files.push({name,bytes:primary.length,sha256:sha(primary)});
  }
  return {dir:dirs[0],files};
}
async function stageAndPut(dir,file,id,remote) {
  // Private one-object ciphertext/metadata staging. Copy via nofollow open and
  // hash the exact staged bytes before permitting the CLI to read them.
  const tmp=await fsp.mkdtemp(path.join(os.tmpdir(),'encrypted-offsite-'));
  const target=path.join(tmp,file.name);
  let source;
  try {
    source=await fsp.open(path.join(dir,file.name),fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    const stat=await source.stat();
    requireValue(stat.isFile()&&stat.size===file.bytes,'offsite_source_changed');
    const hash=createHash('sha256');let bytes=0;
    await pipeline(source.createReadStream({autoClose:false}),async function* (stream) {
      for await(const chunk of stream) { bytes+=chunk.length;requireValue(bytes<=file.bytes,'offsite_source_changed');hash.update(chunk);yield chunk; }
    },fs.createWriteStream(target,{flags:'wx',mode:0o600}));
    requireValue(bytes===file.bytes&&hash.digest('hex')===file.sha256,'offsite_source_changed');
    await remote.put(id,file.name,target);
  } finally {
    if(source) await source.close();
    await fsp.rm(target,{force:true}); await fsp.rmdir(tmp);
  }
}
async function verifyRemote(remote,id,files) {
  requireValue(exact(await remote.list(id),files.map(f=>f.name)),'offsite_listing_mismatch');
  for(const file of files) await remote.readback(id,file.name,file);
  requireValue(exact(await remote.list(id),files.map(f=>f.name)),'offsite_listing_mismatch');
}
async function checkCensus(remote,id,files,{publish=false}={}) {
  const groups=new Map();
  const inventory=await remote.census();
  requireValue(inventory.length+(publish?files.length:0)<=1000,'offsite_namespace_capacity');
  for(const key of inventory) {
    const [snapshot,name,...rest]=key.split('/');
    requireValue(ID.test(snapshot)&&name&&!rest.length,'offsite_namespace_unexpected_key');
    if(!groups.has(snapshot)) groups.set(snapshot,[]);
    groups.get(snapshot).push(name);
  }
  const names=files.map(f=>f.name);
  for(const [snapshot,keys] of groups) {
    requireValue(exact(keys,names),'offsite_namespace_incomplete_snapshot');
    requireValue(snapshot<=id && (snapshot===id || snapshot.slice(0,26)!==id.slice(0,26)),'offsite_namespace_newer_or_ambiguous');
  }
  requireValue(publish?!groups.has(id):groups.has(id),'offsite_namespace_target_mismatch');
}
async function offsite(roots,settings,proof,{publish=false,remote=provider(settings.offsite)}={}) {
  const {dir,files}=await expectedFiles(roots,settings,proof);
  const id=proof.snapshotId;
  await checkCensus(remote,id,files,{publish});
  if(publish) {
    // Any existing key (even valid) is an ambiguous prior publication. No
    // automatic resume or overwrite; operator investigates separately.
    requireValue((await remote.list(id)).length===0,'offsite_prefix_not_empty');
    const body=files.filter(f=>f.name!==COMPLETE);
    for(const file of body) await stageAndPut(dir,file,id,remote);
    await verifyRemote(remote,id,body);
    // Publication marker last, only after complete remote full-byte readback.
    await expectedFiles(roots,settings,proof);
    await stageAndPut(dir,files.find(f=>f.name===COMPLETE),id,remote);
  }
  await verifyRemote(remote,id,files);
  await checkCensus(remote,id,files);
  await expectedFiles(roots,settings,proof);
  return {...proof,offsiteVerification:'ciphertext_full_sha256_readback',offsiteCommittedVerified:true,
    offsiteObjects:files.length,offsiteCheckedAtUtc:new Date().toISOString()};
}
module.exports={CONFIG_KEYS,parseOffsite,provider,offsite};
