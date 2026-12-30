'use strict';
// Hosted native ARM64 synthetic full database readiness. Never execute on
// production/local Mac. No provider credentials, production env, external
// ingress, live volumes or worker activation. Only named ephemeral resources.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {randomBytes}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const PG='postgres@sha256:5ed4c76b6cf3d3e56b8f2472a25d1313f73cf4465ec22ddb0cc1033264cadacd';
const REDIS='redis@sha256:52d1ea8a654b10f06af3ecda4e9dbcd035c7868b5c49ee7975de917f81de13db';
const random=()=>randomBytes(32).toString('hex');
function docker(args,{input,timeout=120000}={}){
  return execFileSync('docker',args,{input,encoding:'utf8',timeout,maxBuffer:16*1024*1024,stdio:[input===undefined?'ignore':'pipe','pipe','pipe']}).trim();
}
function clean(args){try{docker(args)}catch{}}
function inspect(name,format){return docker(['inspect','--format',format,name]);}
async function retry(check,label,limit=90,terminal=()=>{}){
  for(let i=0;i<limit;i++){try{if(check())return}catch{}terminal();await delay(1000);}
  throw Error(label+' did not become ready');
}
function fixtureEnv(pg,redis,password,redisPassword,sha){
  return {
    NODE_ENV:'production',PORT:'5000',APP_URL:'http://fixture-app.local',CLIENT_URL:'http://fixture-app.local',
    DATABASE_URL:`postgresql://oxsteed:${password}@${pg}:5432/oxsteed_fixture`,
    REDIS_URL:`redis://:${redisPassword}@${redis}:6379`,
    JWT_SECRET:random(),ENCRYPTION_KEY:random(),SIGNED_URL_SECRET:random(),CAREERS_IP_PEPPER:random(),
    ORIGIN_SHARED_SECRET:random(),
    OXSTEED_CREDIT_LEDGER_HMAC_SECRET:random(),STRIPE_SECRET_KEY:'fixture_'+random(),
    STRIPE_WEBHOOK_SECRET:'fixture_'+random(),SENTRY_ENABLED:'false',GROWTH_TRACKING_HARD_OFF:'true',
    GROWTH_CAMPAIGN_DELIVERY_ENABLED:'false',GROWTH_POLICY_NOTICE_DELIVERY_ENABLED:'false',
    FILE_SCAN_REQUIRE_MALWARE:'true',AWS_EC2_METADATA_DISABLED:'true',
    OXSTEED_RUNTIME_ROLE:'combined',OXSTEED_MANAGED_WORKER:'true',
    SOURCE_COMMIT:sha,GIT_SHA:sha,COMMIT_SHA:sha,DB_POOL_MAX:'4'
  };
}
async function verify(image,sha){
  assert.equal(process.env.GITHUB_ACTIONS,'true');
  assert.equal(process.env.RUNNER_OS,'Linux');
  assert.equal(process.env.RUNNER_ARCH,'ARM64');
  assert.equal(process.arch,'arm64');
  assert.match(image,/^oxsteed-rehearsal:candidate$/);
  assert.match(sha,/^[a-f0-9]{40}$/);
  assert.equal(docker(['image','inspect','--format','{{.Os}}/{{.Architecture}}',image]),'linux/arm64');
  assert.equal(docker(['image','inspect','--format','{{index .Config.Labels "org.opencontainers.image.revision"}}',image]),sha);
  const p='ox-native-fixture-'+randomBytes(6).toString('hex');
  const net=p+'-net',pg=p+'-pg',redis=p+'-redis',app=p+'-app',migration=p+'-migrate',pgImage=p+':pg';
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ox-native-app-'));
  const envfile=path.join(dir,'synthetic.env');
  const pgpw=random(),rpass=random(),env=fixtureEnv(pg,redis,pgpw,rpass,sha);
  fs.writeFileSync(envfile,Object.entries(env).map(([k,v])=>k+'='+v).join('\n')+'\n',{mode:0o600});
  const base=['--pull','never','--network',net,'--dns','127.0.0.1'];
  const dbQuery=sql=>docker(['exec','--user','postgres',pg,'psql','-XAtq','-v','ON_ERROR_STOP=1','-U','oxsteed','-d','oxsteed_fixture','-c',sql]);
  let stage="build-native-dependencies";
  try {
    console.error("Native fixture stage: "+stage);
    // Dependency acquisition occurs solely on the disposable runner before
    // workloads enter the private internal network. Native pinned PG16 base
    // with PGDG PostGIS package (the legacy official postgis tag is AMD64).
    docker(['buildx','build','--platform','linux/arm64','--load','--tag',pgImage,'-'],{
      input:'FROM '+PG+'\nRUN apt-get update && apt-get install -y --no-install-recommends postgresql-16-postgis-3 postgresql-16-postgis-3-scripts && rm -rf /var/lib/apt/lists/*\n',timeout:240000});
    docker(['pull','--platform','linux/arm64',REDIS],{timeout:180000});
    stage='private-dependencies';console.error('Native fixture stage: '+stage);
    docker(['network','create','--internal','--driver','bridge',net]);
    assert.equal(docker(['network','inspect','--format','{{.Internal}}/{{.EnableIPv6}}',net]),'true/false');
    docker(['run','-d','--name',pg,...base,'--env','POSTGRES_USER=oxsteed','--env','POSTGRES_DB=oxsteed_fixture',
      '--env','POSTGRES_PASSWORD='+pgpw,'--tmpfs','/var/lib/postgresql/data:rw',pgImage]);
    docker(['run','-d','--name',redis,...base,'--tmpfs','/data:rw',REDIS,
      'redis-server','--save','','--appendonly','no','--requirepass',rpass]);
    await retry(()=>docker(['exec',pg,'pg_isready','-U','oxsteed','-d','oxsteed_fixture']).includes('accepting connections'),'PostgreSQL');
    await retry(()=>docker(['exec',redis,'redis-cli','-a',rpass,'--no-auth-warning','PING'])==='PONG','Redis');
    assert.match(dbQuery('SHOW server_version'),/^16\./);
    assert.match(dbQuery("SELECT default_version FROM pg_available_extensions WHERE name='postgis'"),/^3\./);
    // Real full historical migration runner against blank synthetic DB.
    stage='full-schema-replay';console.error('Native fixture stage: '+stage);
    docker(['run','--name',migration,...base,'--env-file',envfile,'--entrypoint','node',image,'migrate.js'],{timeout:300000});
    const expected=Number(docker(['run','--rm','--network','none','--pull','never','--entrypoint','node',image,'-e',
      'console.log(require("fs").readdirSync("./migrations").filter(x=>x.endsWith(".sql")).length)']));
    assert(Number.isSafeInteger(expected)&&expected>0);
    const ledger=Number(dbQuery("SELECT count(*) FROM public._migrations WHERE status='applied' AND checksum IS NOT NULL"));
    assert.equal(ledger,expected);
    assert.equal(Number(dbQuery('SELECT count(*) FROM public._migrations')),expected);
    // Real image ENTRYPOINT/CMD, no schema/app/asset fixtures. Never acquire
    // the managed worker marker; verify advisory lock is not held.
    stage='real-managed-standby-readiness';console.error('Native fixture stage: '+stage);
    docker(['run','-d','--name',app,...base,'--env-file',envfile,image]);
    assert.equal(inspect(app,'{{len .NetworkSettings.Networks}}/{{len .HostConfig.PortBindings}}'),'1/0');
    let ready;
    const checks=['release','productionConfiguration','database','migrations','adminControlPlane','redis','creditLedger','creditRail','realtime','workers','traffic','shutdown'];
    function diagnoseFailedApp(){
      const status=inspect(app,'{{.State.Status}}');
      const exitCode=Number(inspect(app,'{{.State.ExitCode}}'));
      let log='';
      try{log=docker(['logs',app]);}catch{}
      // Logs from this synthetic-only app never leave the runner. Report
      // classifications and readiness booleans, never raw messages/env.
      const markers={
        originLockMissing:/ORIGIN_SHARED_SECRET is not set in production|origin_lock_not_configured/,
        productionConfigRejected:/Unsafe production environment configuration|Production startup blocked/,
        schemaRejected:/Runtime schema preparation refused|WEB_SCHEMA_NOT_READY/,
        encryptionKeyRejected:/Encryption keyring configuration is invalid/,
        dependencyReadinessRejected:/Application dependencies are not ready|Realtime coordination is not ready/,
        runtimeStartupFailure:/startup_failure|Fatal startup failure/,
      };
      console.error(JSON.stringify({fixtureAppStatus:status,fixtureAppExitCode:exitCode,
        knownFailureClasses:Object.keys(markers).filter(k=>markers[k].test(log)),
        failedReadinessChecks:checks.filter(k=>ready?.checks?.[k]?.ok===false),rawLogsReturned:false}));
    }
    try{
      await retry(()=>{
        const raw=docker(['exec',app,'curl','--silent','--max-time','4','http://127.0.0.1:5000/ready']);
        ready=JSON.parse(raw);return ready.status==='ready';
      },'Actual app with PG/Redis',120,()=>{
        if(inspect(app,'{{.State.Status}}')!=='running')throw Error('Fixture app exited before readiness');
      });
    }catch(error){diagnoseFailedApp();throw error;}
    assert.equal(ready.releaseMetadata.gitSha,sha);
    for(const key of ['release','productionConfiguration','database','migrations','adminControlPlane','redis','creditLedger','realtime','workers','traffic','shutdown'])
      assert.equal(ready.checks[key]?.ok,true,key);
    assert.equal(ready.checks.workers.mode,'combined-standby');
    const unauthenticated=docker(['exec',app,'curl','--silent','--max-time','4','-o','/dev/null','-w','%{http_code}','http://127.0.0.1:5000/']);
    assert.equal(unauthenticated,'403','Origin lock must refuse unauthenticated traffic while readiness remains exempt');
    assert.equal(ready.checks.migrations.expected,expected);
    assert.equal(ready.checks.migrations.applied,expected);
    docker(['exec',app,'sh','-c','test ! -e /run/oxsteed-worker-active && ! awk \'$2=="00000000" && $8=="00000000"{found=1} END{exit !found}\' /proc/net/route']);
    assert.equal(dbQuery("SELECT pg_try_advisory_lock(hashtext('oxsteed:background-workers:v1'))"),'t');
    // A single SQL session's advisory lock releases on connection close.
    // Make genuine Redis unavailable and prove traffic readiness withdraws.
    stage='redis-loss-and-recovery';console.error('Native fixture stage: '+stage);
    docker(['stop','--time','10',redis]);
    await retry(()=>{
      const status=docker(['exec',app,'curl','--silent','--max-time','10','-o','/dev/null','-w','%{http_code}','http://127.0.0.1:5000/ready']);
      return status==='503';
    },'Redis loss refusal',25);
    docker(['start',redis]);
    await retry(()=>docker(['exec',app,'curl','--fail','--silent','--max-time','5','-o','/dev/null','http://127.0.0.1:5000/ready'])==='', 'Redis readiness recovery',60);
    stage='actual-shutdown';console.error('Native fixture stage: '+stage);
    docker(['stop','--time','25',app]);
    assert.equal(inspect(app,'{{.State.ExitCode}}'),'0');
    return {gitSha:sha,realAppReady:true,productionConfigurationReady:true,nativePostgreSQL:true,nativeRedis:true,
      exactAppliedMigrationCount:ledger,managedStandby:true,advisoryWorkerLockAbsent:true,originLockUnauthenticatedRefused:true,readinessExempt:true,realRedisLossRefused:true,
      realRedisRecovery:true,gracefulShutdown:true,networkInternal:true,publishedPorts:0,providerCredentials:false,
      applicationActivated:false,productionAuthorized:false};
  }finally{
    for(const c of [app,migration,redis,pg])clean(['rm','-f','-v',c]);
    clean(['network','rm',net]);clean(['image','rm',pgImage]);fs.rmSync(dir,{recursive:true,force:true});
  }
}
if(require.main===module){
  const [image,sha]=process.argv.slice(2);
  verify(image,sha).then(r=>console.log(JSON.stringify(r))).catch(error=>{
    // Only safe runner categories, no raw DB/error logs, generated env or
    // provider-like values in public artifacts.
    console.error(error instanceof assert.AssertionError?'Native fixture assertion failed: '+(error.message||'assertion').slice(0,160):'Native app readiness fixture failed; no receipt');
    process.exitCode=1;
  });
}
module.exports={verify,fixtureEnv};
