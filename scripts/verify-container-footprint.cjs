'use strict';

// Native ARM64 image acceptance. Run only on a disposable build runner with
// locally loaded images. Does not start the real API or access DB/providers;
// mounts synthetic schema/app boundaries, leaving the actual image ENTRYPOINT,
// CMD, asset sync and health check unchanged. No live mounts or published ports.
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { createGzip } = require('node:zlib');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

const inventory = String.raw`
const fs=require('fs'),path=require('path'),crypto=require('crypto'),assert=require('assert/strict');
assert.equal(process.arch,'arm64');
assert.equal(process.getuid(),1000);assert.equal(process.getgid(),1000);
const summarize=(root,content)=>{
 const h=crypto.createHash('sha256');let count=0,bytes=0;
 const visit=(p,rel)=>{
  const s=fs.lstatSync(p);assert.equal(s.uid,1000,'owner '+p);assert.equal(s.gid,1000,'group '+p);
  const kind=s.isDirectory()?'d':s.isSymbolicLink()?'l':s.isFile()?'f':'other';
  assert.notEqual(kind,'other');count++;
  if(kind==='f')bytes+=s.size;
  if(rel!=='.release'&&rel!=='.release-metadata.json'){
   const fields=[rel,kind,s.mode&0o7777,s.uid,s.gid];
   if(kind==='l')fields.push(fs.readlinkSync(p));
   if(kind==='f'&&content)fields.push(s.size,crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));
   h.update(JSON.stringify(fields)+'\n');
  }
  if(kind==='d')for(const name of fs.readdirSync(p).sort())visit(path.join(p,name),rel?rel+'/'+name:name);
 };
 visit(root,'');return {count,bytes,digest:h.digest('hex')};
};
const root=fs.lstatSync('/app');assert.equal(root.uid,1000);assert.equal(root.gid,1000);
for(const p of ['/app/server/runtime','/app/server/runtime/web-assets','/app/server/runtime/uploads','/app/server/uploads','/app/client','/app/client/src','/app/client/src/i18n']) {
 const s=fs.lstatSync(p);assert.equal(s.uid,1000,p);assert.equal(s.gid,1000,p);assert.equal(s.mode&0o777,0o755,p);
}
const cp=require('child_process');for(const tool of ['ffmpeg','ffprobe'])cp.execFileSync('/usr/bin/'+tool,['-version'],{stdio:'ignore'});
const bcrypt=require('/app/server/node_modules/bcrypt');assert(bcrypt.compareSync('fixture',bcrypt.hashSync('fixture',4)));
(async()=>{
 const sharp=require('/app/server/node_modules/sharp');
 const output=await sharp({create:{width:2,height:2,channels:3,background:'#fff'}}).png().toBuffer();
 assert(output.length>8);
 const metadata=JSON.parse(fs.readFileSync('/app/server/.release-metadata.json','utf8'));
 assert.equal(metadata.schemaVersion,1);assert.equal(fs.readFileSync('/app/server/.release','utf8').trim(),metadata.release);
 console.log(JSON.stringify({
  server:summarize('/app/server',true),sourceLocales:summarize('/app/client/src',true),
  browser:summarize('/app/client/dist',false),release:metadata.release,gitSha:metadata.gitSha,
  runtime:{node:process.version,openssl:process.versions.openssl,modules:process.versions.modules}
 }));
})().catch(e=>{console.error(e.message);process.exitCode=1});
`;

const fixtureApp = String.raw`
const assert=require('assert/strict'),fs=require('fs'),http=require('http'),path=require('path');
assert.equal(process.getuid(),1000);assert.equal(process.getgid(),1000);
for(const p of ['/app/server/runtime/web-assets','/app/server/runtime/uploads']){
 const s=fs.statSync(p);assert.equal(s.uid,1000);assert.equal(s.gid,1000);
 fs.writeFileSync(path.join(p,'footprint-write.txt'),'fixture');
 if(process.env.FOOTPRINT_LEGACY==='1'){
  const file=path.join(p,'legacy.txt'), st=fs.statSync(file);
  assert.equal(st.uid,1000);assert.equal(st.gid,1000);assert.equal(fs.readFileSync(file,'utf8'),'legacy');
 }
}
assert(fs.readdirSync('/app/server/runtime/web-assets/assets').length>0);
const server=http.createServer((req,res)=>{if(req.url==='/ready'){res.end('ready')}else{res.statusCode=404;res.end()}});
server.listen(5000,'127.0.0.1',()=>console.log('footprint-ready'));
process.once('SIGTERM',()=>{console.log('footprint-drain-start');setTimeout(()=>server.close(()=>{console.log('footprint-drain-end');process.exit(0)}),200)});
`;

function cliImage(value) {
  assert.match(value, /^[a-zA-Z0-9][a-zA-Z0-9_.:/@-]{0,254}$/);
  return value;
}
function docker(args) {
  return execFileSync('docker', args, { encoding:'utf8', timeout:120000, maxBuffer:2*1024*1024, stdio:['ignore','pipe','pipe'] }).trim();
}

// Measure both archives with the same deterministic compression method without
// writing a multi-gigabyte tar to disk. This measures Docker-save gzip bytes,
// not a registry's independently compressed OCI layer descriptors; the tar
// stream may itself contain compressed layer blobs.
async function archiveBytes(image) {
  const child=spawn('docker',['image','save',image],{stdio:['ignore','pipe','ignore']});
  let raw=0,compressed=0;
  const gz=createGzip({level:6});
  const timeout=setTimeout(()=>{child.kill('SIGKILL');gz.destroy(new Error('image export timed out'));},180000);
  try {
    await Promise.all([
      new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',code=>code===0?resolve():reject(new Error('image export failed')));}),
      new Promise((resolve,reject)=>{child.stdout.on('data',b=>raw+=b.length);child.stdout.on('error',reject);gz.on('data',b=>compressed+=b.length);gz.once('error',reject);gz.once('end',resolve);child.stdout.pipe(gz);}),
    ]);
    assert(raw>0&&compressed>0);
    return {dockerSaveTarBytes:raw,dockerSaveGzipBytes:compressed};
  } finally {clearTimeout(timeout);if(child.exitCode===null)child.kill('SIGKILL');}
}

function inspectImage(image) {
  const x=JSON.parse(docker(['image','inspect',image]))[0];
  assert.equal(x.Architecture,'arm64');assert.equal(x.Os,'linux');
  assert.equal(x.Config.User,'node');
  assert.deepEqual(x.Config.Entrypoint,['/usr/bin/dumb-init','--','sh','scripts/docker-entrypoint.sh']);
  assert.deepEqual(x.Config.Cmd,['sh','scripts/start-container.sh']);
  assert.equal(x.Config.WorkingDir,'/app/server');
  assert.deepEqual(x.Config.Healthcheck.Test,['CMD-SHELL','curl -fsS "http://localhost:${PORT:-5000}/ready" || exit 1']);
  const fields=['SENTRY_RELEASE','COMMIT_SHA','SOURCE_COMMIT'];
  for(const key of fields)assert.equal(x.Config.Env.filter(v=>v.startsWith(key+'=')).length,1);
  // Docker's history API returns exact layer byte sizes rather than the
  // rounded human-readable CLI history. Restrict to the local Unix daemon
  // on the disposable hosted runner; never access a remote Docker endpoint.
  const host=process.env.DOCKER_HOST||docker(['context','inspect','--format','{{.Endpoints.docker.Host}}']);
  assert.match(host,/^unix:\/\/\//);
  const socket=host.slice('unix://'.length);
  const history=JSON.parse(execFileSync('curl',['--fail','--silent','--show-error','--max-time','30','--unix-socket',socket,
    'http://localhost/images/'+encodeURIComponent(x.Id)+'/history'],{encoding:'utf8',maxBuffer:2*1024*1024,stdio:['ignore','pipe','pipe']}));
  assert(Array.isArray(history)&&history.length>0);
  const layerBytes=history.map(layer=>layer.Size);
  assert(layerBytes.every(size=>Number.isSafeInteger(size)&&size>=0));
  const unpackedHistoryBytes=layerBytes.reduce((sum,size)=>sum+size,0);
  assert(unpackedHistoryBytes>0);
  const revision=x.Config.Labels['org.opencontainers.image.revision'];
  assert.match(revision,/^[a-f0-9]{40}$/);
  return {id:x.Id,reportedSize:x.Size,unpackedHistoryBytes,largestHistoryLayerBytes:Math.max(...layerBytes),revision,health:x.Config.Healthcheck,entry:x.Config.Entrypoint,cmd:x.Config.Cmd};
}

async function runMountScenario(image, legacy, dir) {
  const prefix='ox-footprint-'+crypto.randomBytes(8).toString('hex');
  const name=prefix+'-app',volumes=[prefix+'-assets',prefix+'-uploads'];
  const mountArgs=volumes.flatMap((v,i)=>['--mount',`type=volume,src=${v},dst=/app/server/runtime/${i===0?'web-assets':'uploads'}`]);
  try {
    for(const v of volumes) docker(['volume','create',v]);
    if(legacy)docker(['run','--rm','--pull','never','--network','none','--user','0:0','--entrypoint','sh',...mountArgs,image,'-c',
      "for p in /app/server/runtime/web-assets /app/server/runtime/uploads; do chown 0:0 \"$p\"; printf legacy > \"$p/legacy.txt\"; chown 0:0 \"$p/legacy.txt\"; done"]);
    const mounts=[['schema.cjs','scripts/prepare-runtime-schema.cjs'],['app.cjs','index.js']].flatMap(([src,dst])=>['--mount',`type=bind,src=${path.join(dir,src)},dst=/app/server/${dst},readonly`]);
    docker(['run','-d','--pull','never','--name',name,'--network','none','--health-interval','1s','--health-start-period','0s','--health-retries','5',
      ...(legacy?['--user','0:0']:[]),'--env',`FOOTPRINT_LEGACY=${legacy?1:0}`,...mountArgs,...mounts,image]);
    let ready=false;
    for(let i=0;i<75;i++){
      const state=docker(['inspect','--format','{{.State.Status}} {{.State.Health.Status}}',name]);
      if(state==='running healthy'){ready=true;break;}
      assert.match(state,/^running /,'fixture exited before readiness');
      await delay(1000);
    }
    assert(ready,'fixture did not become healthy');
    assert.match(docker(['logs',name]),/footprint-schema\n\[web-assets\] retained assets synchronized:.*\nfootprint-ready/);
    docker(['stop','--time','10',name]);
    assert.equal(docker(['inspect','--format','{{.State.ExitCode}}',name]),'0');
    assert.match(docker(['logs',name]),/footprint-drain-start\nfootprint-drain-end/);
    return {legacyRootVolume:legacy,healthy:true,drained:true,actualAssetSync:true,syntheticAppAndSchema:true};
  } finally {
    try{docker(['rm','-f',name]);}catch{}
    for(const v of volumes){try{docker(['volume','rm',v]);}catch{}}
  }
}

async function verify(baseline,candidate) {
  assert.notEqual(baseline,candidate);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ox-footprint-'));
  fs.chmodSync(dir,0o755);
  fs.writeFileSync(path.join(dir,'schema.cjs'),"console.log('footprint-schema');\n",{mode:0o644});
  fs.writeFileSync(path.join(dir,'app.cjs'),fixtureApp,{mode:0o644});
  try {
    const results=[];
    for(const image of [baseline,candidate]){
      const config=inspectImage(image);
      const files=JSON.parse(docker(['run','--rm','--pull','never','--network','none','--read-only','--cap-drop','ALL','--entrypoint','node',image,'-e',inventory]));
      assert.equal(files.gitSha,config.revision);
      const scenarios=[await runMountScenario(image,false,dir),await runMountScenario(image,true,dir)];
      results.push({config,files,scenarios,archive:await archiveBytes(image)});
    }
    const [before,after]=results;
    assert.notEqual(before.config.id,after.config.id);
    assert.deepEqual(after.config.health,before.config.health);
    assert.deepEqual(after.files.runtime,before.files.runtime,'baseline must use the exact candidate runtime and native ABI');
    // Same app/server source/dependencies and locales, excluding only release
    // identity file content (candidate and baseline use distinct Git SHAs).
    // Ignore overall server byte count, because release ID strings may vary.
    assert.equal(after.files.server.digest,before.files.server.digest);
    assert.equal(after.files.server.count,before.files.server.count);
    assert.deepEqual(after.files.sourceLocales,before.files.sourceLocales);
    assert(after.files.browser.count>0);
    assert(after.config.unpackedHistoryBytes<before.config.unpackedHistoryBytes);
    assert(after.archive.dockerSaveTarBytes<before.archive.dockerSaveTarBytes);
    assert(after.archive.dockerSaveGzipBytes<before.archive.dockerSaveGzipBytes);
    return {baseline:before,candidate:after,
      savedUnpackedHistoryBytes:before.config.unpackedHistoryBytes-after.config.unpackedHistoryBytes,
      savedDockerSaveTarBytes:before.archive.dockerSaveTarBytes-after.archive.dockerSaveTarBytes,
      savedDockerSaveGzipBytes:before.archive.dockerSaveGzipBytes-after.archive.dockerSaveGzipBytes,
      nativeDependenciesVerified:true,applicationReadinessVerified:false,syntheticMountStartupVerified:true};
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
}

if(require.main===module){
 const args=process.argv.slice(2);
 if(args.length!==4||args[0]!=='--baseline'||args[2]!=='--candidate'||!args[1]||!args[3]){
  console.error('Use --baseline <loaded image> --candidate <loaded image> on a disposable native ARM64 runner.');process.exitCode=1;
 }else verify(cliImage(args[1]),cliImage(args[3])).then(r=>console.log(JSON.stringify(r)))
   .catch(e=>{console.error(e instanceof assert.AssertionError?e.message:'Native image footprint verification failed. No acceptance receipt.');process.exitCode=1;});
}
module.exports={verify};
