'use strict';
// Explicit local binary fixture. Generates only disposable CA/leafs and
// uses random loopback ports; no DSN, real credential or network service.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),net=require('node:net'),crypto=require('node:crypto');
const {pgFixtureProof,redisFixtureProof}=require('./internalTransportTlsFixture.cjs');
const provision=path.resolve(__dirname,'../../scripts/provision-internal-tls.sh');
const secretless={PATH:process.env.PATH,HOME:os.tmpdir(),LC_ALL:'C',LANG:'C'};
function run(bin,args,input){return cp.execFileSync(bin,args,{env:secretless,input,encoding:'utf8',stdio:['pipe','pipe','pipe'],timeout:45000});}
function certFixture(t){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-internal-tls-fixture-'))),cert=path.join(root,'ca'),wrong=path.join(root,'wrong');
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 run('bash',[provision,'init',cert,'localhost','localhost']);run('bash',[provision,'init',wrong,'localhost','localhost']);
 return {root,cert,ca:fs.readFileSync(path.join(cert,'ca.crt'),'utf8'),wrongCa:fs.readFileSync(path.join(wrong,'ca.crt'),'utf8'),
   rotate(){run('bash',[provision,'rotate',cert,'127.0.0.1','127.0.0.1','localhost']);}};
}
async function freePort(){const s=net.createServer();await new Promise((ok,reject)=>{s.on('error',reject);s.listen(0,'127.0.0.1',ok);});const p=s.address().port;await new Promise(ok=>s.close(ok));return p;}
const sleep=ms=>new Promise(ok=>setTimeout(ok,ms));
test('native PG16 verified TLS DNS/IP, wrong CA and server plaintext denial across exact certificate reload',{skip:!process.env.INTERNAL_TLS_NATIVE_PG_BIN,timeout:60000},async t=>{
 const bin=process.env.INTERNAL_TLS_NATIVE_PG_BIN;assert(path.isAbsolute(bin));
 const pg=(name,args)=>run(path.join(bin,name),args);assert.match(pg('postgres',['--version']),/PostgreSQL\) 16\./);
 const f=certFixture(t),data=path.join(f.root,'data'),sock=path.join(f.root,'sock'),port=await freePort();fs.mkdirSync(sock,{mode:0o700});
 pg('initdb',['-D',data,'--no-locale','-A','trust','-U','fixture_tls']);
 fs.writeFileSync(path.join(data,'pg_hba.conf'),'local all all trust\nhostssl all all 127.0.0.1/32 trust\nhostssl all all ::1/128 trust\nhostnossl all all 127.0.0.1/32 reject\nhostnossl all all ::1/128 reject\n');
 let started=false;
 try{
  pg('pg_ctl',['-D',data,'-l',path.join(f.root,'postgres.log'),'-o',"-h localhost -k '"+sock+"' -p "+port+" -c ssl=on -c ssl_cert_file='"+f.cert+"/postgres.crt' -c ssl_key_file='"+f.cert+"/postgres.key'",'-w','start']);started=true;
  const dns=await pgFixtureProof({port,ca:f.ca,wrongCa:f.wrongCa,acceptIp:false});assert.equal(dns.dns,true);
  f.rotate();pg('pg_ctl',['-D',data,'reload']);
  let ip,err;for(let i=0;i<10;i++){try{ip=await pgFixtureProof({port,ca:f.ca,wrongCa:f.wrongCa,acceptIp:true});break;}catch(e){err=e;await sleep(100);}}
  assert(ip?.ip===true,err?'rotated IP certificate not admitted':'IP proof missing');
 }finally{
  if(!started){try{pg('pg_ctl',['-D',data,'status']);started=true;}catch(_){}}
  if(started)pg('pg_ctl',['-D',data,'-m','fast','-w','stop']);
 }
});
test('native Redis TLS-only listener verifies DNS/IP and rejects wrong CA/plaintext',{skip:!process.env.INTERNAL_TLS_NATIVE_REDIS_BIN,timeout:60000},async t=>{
 const bin=process.env.INTERNAL_TLS_NATIVE_REDIS_BIN;assert(path.isAbsolute(bin));fs.accessSync(bin,fs.constants.X_OK);
 assert.match(run(bin,['--version']),/Redis server v=7\./);
 const f=certFixture(t),port=await freePort(),password='fixture-tls-'+crypto.randomBytes(16).toString('hex');
 async function phase(acceptIp){
  const cfg=path.join(f.root,'redis.conf');
  fs.writeFileSync(cfg,[
   'bind 127.0.0.1','port 0','tls-port '+port,'tls-auth-clients no',
   'tls-cert-file '+f.cert+'/redis.crt','tls-key-file '+f.cert+'/redis.key','tls-ca-cert-file '+f.cert+'/ca.crt',
   'requirepass '+password,'save ""','appendonly no','daemonize no','dir '+f.root,'loglevel warning',
  ].join('\n')+'\n',{mode:0o600});
  const child=cp.spawn(bin,[cfg],{env:secretless,stdio:'ignore'});let exited=false,spawnError;child.on('exit',()=>{exited=true;});child.on('error',e=>{spawnError=e;exited=true;});
  try{
   // A native fixture binds a random private port and cannot read a live DSN.
   for(let i=0;i<30;i++){if(exited)throw spawnError||Error('synthetic Redis exited');const ok=await new Promise(resolve=>{const s=net.connect(port,'127.0.0.1');s.on('connect',()=>{s.destroy();resolve(true);});s.on('error',()=>resolve(false));});if(ok)break;await sleep(100);}
   const result=await redisFixtureProof({port,password,ca:f.ca,wrongCa:f.wrongCa,acceptIp});assert.equal(result.ip,acceptIp);
  }finally{if(!exited){await new Promise(resolve=>{const timer=setTimeout(()=>{child.kill('SIGKILL');},3000);child.once('exit',()=>{clearTimeout(timer);resolve();});child.kill('SIGTERM');});}}
 }
 await phase(false);f.rotate();await phase(true);
});
