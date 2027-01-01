'use strict';
// Synthetic native regression only. No service endpoints from environment.
// Run exclusively under the existing disposable no-egress Linux wrapper.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const cp=require('node:child_process'),net=require('node:net'),crypto=require('node:crypto');
const {Client}=require('pg'),Redis=require('ioredis');
const {buildDatabaseConnectionConfig}=require('../utils/databaseConfig');
const {getRedisTlsOptions}=require('../utils/redisConfig');
const provision=path.resolve(__dirname,'../../scripts/provision-internal-tls.sh');
const pw=()=>crypto.randomBytes(24).toString('hex');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function requireFixture(){
 assert.equal(process.env.NODE_ENV,'test');assert.equal(process.env.PRACTICE_NATIVE_DISPOSABLE,'true');
 assert.ok(process.getuid()>0);assert.equal(fs.readlinkSync('/proc/self/ns/net'),process.env.PRACTICE_NO_EGRESS_NET);
 assert.deepEqual(fs.readFileSync('/proc/net/dev','utf8').split('\n').slice(2).filter(s=>s.includes(':')).map(s=>s.split(':')[0].trim()),['lo']);
 const parent=fs.realpathSync(process.env.TMPDIR);assert.equal(fs.realpathSync(os.tmpdir()),parent);
 assert.equal(fs.statSync(parent).mode&0o777,0o700);
 return parent;
}
function fixture(){
 const root=fs.mkdtempSync(path.join(requireFixture(),'transport-'));
 const clean={PATH:process.env.PATH,HOME:root,TMPDIR:root,LC_ALL:'C',LANG:'C'};
 function exec(bin,args,{env={},input}={}){
  assert.ok(path.isAbsolute(bin)||bin==='bash');
  const r=cp.spawnSync(bin,args,{env:{...clean,...env},input,stdio:['pipe','pipe','pipe'],timeout:30000,maxBuffer:8*1024*1024});
  if(r.error)throw Error('synthetic command failed');
  return r;
 }
 function run(bin,args,o){const r=exec(bin,args,o);assert.equal(r.status,0,'synthetic command refused');return r.stdout;}
 const cert=path.join(root,'ca'),wrong=path.join(root,'wrong');
 try{
  run('bash',[provision,'init',cert,'localhost','localhost']);
  run('bash',[provision,'init',wrong,'localhost','localhost']);
  fs.unlinkSync(path.join(cert,'ca.key'));fs.unlinkSync(path.join(wrong,'ca.key'));
  return {root,clean,exec,run,cert,ca:fs.readFileSync(path.join(cert,'ca.crt'),'utf8'),wrongCa:fs.readFileSync(path.join(wrong,'ca.crt'),'utf8')};
 }catch(e){fs.rmSync(root,{recursive:true,force:true});throw e;}
}
async function freePort(){
 const s=net.createServer();await new Promise((ok,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',ok);});
 const n=s.address().port;await new Promise(ok=>s.close(ok));return n;
}
test('same native PG16 source supports verified TLS app and separate authenticated socket backup',{timeout:120000},async()=>{
 const bin=process.env.PG16_BIN_DIR;assert(path.isAbsolute(bin));const f=fixture(),data=path.join(f.root,'db'),sock=path.join(f.root,'sock');
 const pg=(name,args,o)=>f.run(path.join(bin,name),args,o);
 const clients=[];let started=false;
 try{
  assert.match(pg('postgres',['--version']).toString(),/PostgreSQL\) 16\./);
  fs.mkdirSync(sock,{mode:0o700});const port=await freePort(),adminPw=pw(),appPw=pw(),backupPw=pw(),pfile=path.join(f.root,'initpw');
  fs.writeFileSync(pfile,adminPw+'\n',{mode:0o600});
  pg('initdb',['-D',data,'--no-locale','--encoding=UTF8','-A','scram-sha-256','-U','fixture_admin','--pwfile='+pfile]);fs.unlinkSync(pfile);
  fs.writeFileSync(path.join(data,'pg_hba.conf'),[
   'local all fixture_admin scram-sha-256','local fixture_app fixture_backup scram-sha-256','local all all reject',
   'hostssl fixture_app fixture_writer 127.0.0.1/32 scram-sha-256','hostssl fixture_app fixture_writer ::1/128 scram-sha-256',
   'host all all 127.0.0.1/32 reject','host all all ::1/128 reject',''].join('\n'));
  pg('pg_ctl',['-D',data,'-l',path.join(f.root,'pg.log'),'-o',"-h localhost -k '"+sock+"' -p "+port+
   " -c ssl=on -c ssl_min_protocol_version=TLSv1.2 -c password_encryption=scram-sha-256 -c ssl_cert_file='"+f.cert+
   "/postgres.crt' -c ssl_key_file='"+f.cert+"/postgres.key' -c shared_buffers=16MB -c unix_socket_permissions=0700 -c jit=off",'-w','start']);started=true;
  const local=(database,user='fixture_admin',password=adminPw)=>new Client({host:sock,port,database,user,password,ssl:false,connectionTimeoutMillis:2000});
  const open=async c=>{clients.push(c);await c.connect();return c;};
  const admin=await open(local('postgres'));
  await admin.query("CREATE ROLE fixture_writer LOGIN NOSUPERUSER NOINHERIT NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '"+appPw+"'; CREATE ROLE fixture_backup LOGIN NOSUPERUSER NOINHERIT NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '"+backupPw+"'");
  await admin.query('CREATE DATABASE fixture_app');await admin.query('CREATE DATABASE fixture_other');
  const appDb=await open(local('fixture_app'));
  await appDb.query('CREATE TABLE public.allowed(id int PRIMARY KEY); CREATE TABLE public.denied(id int); REVOKE ALL ON public.allowed,public.denied FROM PUBLIC; REVOKE CREATE ON SCHEMA public FROM PUBLIC; GRANT SELECT,INSERT ON public.allowed TO fixture_writer; GRANT SELECT ON public.allowed,public.denied TO fixture_backup');
  assert.equal((await admin.query("SELECT count(*)::int n FROM pg_authid WHERE rolname IN ('fixture_writer','fixture_backup') AND rolpassword LIKE 'SCRAM-SHA-256$%'")).rows[0].n,2);
  const url=(host='localhost',user='fixture_writer',password=appPw,db='fixture_app',mode='verify-full')=>'postgresql://'+user+':'+password+'@'+host+':'+port+'/'+db+'?sslmode='+mode;
  const config=ca=>({DATABASE_SSL_REQUIRE_TLS:'true',DATABASE_SSL_CA:ca});
  const tls=(u=url(),ca=f.ca)=>new Client({...buildDatabaseConnectionConfig(u,'production',config(ca)),connectionTimeoutMillis:2000});
  const deny=async(c,pattern)=>{try{await assert.rejects(c.connect(),pattern);}finally{await c.end().catch(()=>{});}};
  const app=await open(tls());const proof=(await app.query("SELECT current_user=session_user AND current_user='fixture_writer' AND current_database()='fixture_app' AS identity, ssl,version FROM pg_stat_ssl WHERE pid=pg_backend_pid()")).rows[0];
  assert.ok(proof.identity&&proof.ssl);assert.match(proof.version,/^TLSv1\.[23]$/);
  await app.query('INSERT INTO public.allowed VALUES(123)');await assert.rejects(app.query('SELECT * FROM public.denied'),{code:'42501'});
  await assert.rejects(app.query('UPDATE public.allowed SET id=456'),{code:'42501'});
  await deny(tls(url(),f.wrongCa),/certificate|verify|self.signed/i);await deny(tls(url('127.0.0.1')),/certificate|altnames|IP address/i);
  await deny(tls(url('localhost','fixture_writer','wrong')),/password authentication/i);
  await deny(tls(url('localhost','fixture_writer',appPw,'fixture_other')),/pg_hba|reject/i);
  await deny(tls(url('localhost','fixture_backup',backupPw)),/pg_hba|reject/i);
  await deny(local('fixture_app','fixture_writer',appPw),/pg_hba|reject/i);
  await deny(new Client({host:'127.0.0.1',port,user:'fixture_writer',password:appPw,database:'fixture_app',ssl:false,connectionTimeoutMillis:2000}),/pg_hba|reject|encryption/i);
  assert.throws(()=>buildDatabaseConnectionConfig(url('localhost','fixture_writer',appPw,'fixture_app','disable'),'production',config(f.ca)),/REQUIRE_TLS/);
  assert.throws(()=>buildDatabaseConnectionConfig(url(),'production',{...config(f.ca),DATABASE_SSL_INSECURE_SKIP_VERIFY:'true'}),/both true/);
  const backup=await open(local('fixture_app','fixture_backup',backupPw));
  assert.equal((await backup.query("SELECT current_user='fixture_backup' AND session_user=current_user AND inet_client_addr() IS NULL AND inet_server_addr() IS NULL AND NOT ssl AS local FROM pg_stat_ssl WHERE pid=pg_backend_pid()")).rows[0].local,true);
  assert.equal(fs.statSync(path.join(sock,'.s.PGSQL.'+port)).mode&0o777,0o700);
  await assert.rejects(backup.query('INSERT INTO public.allowed VALUES(999)'),{code:'42501'});
  const pass=path.join(f.root,'pass'),dump=path.join(f.root,'dump'),socketArgs=['-w','--host',sock,'--port',String(port)];
  fs.writeFileSync(pass,[sock+':'+port+':fixture_app:fixture_backup:'+backupPw,sock+':'+port+':*:fixture_admin:'+adminPw].join('\n')+'\n',{mode:0o600});
  const auth={env:{PGPASSFILE:pass}};
  fs.writeFileSync(dump,pg('pg_dump',[...socketArgs,'--username','fixture_backup','--dbname','fixture_app','--format=custom'],auth),{mode:0o600});
  const globals=pg('pg_dumpall',[...socketArgs,'--username','fixture_admin','--globals-only','--no-role-passwords'],auth).toString();
  assert.match(globals,/CREATE ROLE fixture_writer/);assert.doesNotMatch(globals,/PASSWORD .*(SCRAM|md5)/);
  await admin.query('CREATE DATABASE fixture_restore');
  pg('pg_restore',[...socketArgs,'--username','fixture_admin','--dbname','fixture_restore','--exit-on-error',dump],auth);
  const restored=await open(local('fixture_restore'));
  assert.deepEqual((await restored.query('SELECT id FROM public.allowed')).rows,[{id:123}]);
  assert.equal((await restored.query("SELECT has_table_privilege('fixture_writer','public.allowed','INSERT') AND NOT has_table_privilege('fixture_writer','public.denied','SELECT') AND has_table_privilege('fixture_backup','public.allowed','SELECT') AND NOT has_table_privilege('fixture_backup','public.allowed','INSERT') AS acl")).rows[0].acl,true);
  assert.deepEqual((await app.query('SELECT id FROM public.allowed')).rows,[{id:123}]);
  const bad=f.exec(path.join(bin,'pg_dump'),['-w','--host',path.join(f.root,'missing'),'--port',String(port),'--username','fixture_backup','--dbname','fixture_app','--format=custom'],auth);
  assert.ok(Number.isInteger(bad.status)&&bad.status!==0);assert.equal(bad.stdout.length,0);
 }finally{
  for(const c of clients.reverse())await c.end().catch(()=>{});
  try{if(started||f.exec(path.join(bin,'pg_ctl'),['-D',data,'status']).status===0)pg('pg_ctl',['-D',data,'-m','fast','-w','stop']);}
  finally{fs.rmSync(f.root,{recursive:true,force:true});}
 }
});
test('same native Redis7 source supports verified TLS app and separate socket RDB/restore',{timeout:120000},async()=>{
 const bin=process.env.REDIS_BIN_DIR;assert(path.isAbsolute(bin));const f=fixture(),children=[];
 const cmd=(n,a,o)=>f.exec(path.join(bin,n),a,o),run=(n,a,o)=>f.run(path.join(bin,n),a,o);
 const appPw=pw(),backupPw=pw(),adminPw=pw();
 const source=path.join(f.root,'source'),dest=path.join(f.root,'destination');
 function cli(dir,user,password,args){return cmd('redis-cli',['-s',path.join(dir,'redis.sock'),'--user',user,'--raw',...args],{env:{REDISCLI_AUTH:password}});}
 function value(dir,args){const r=cli(dir,'fixture_admin',adminPw,args);assert.equal(r.status,0);return r.stdout.toString().trim();}
 async function start(dir,port){
  const cfg=path.join(dir,'redis.conf'),acl=path.join(f.root,'acl');
  fs.writeFileSync(cfg,['bind 127.0.0.1','port 0','tls-port '+port,'tls-auth-clients no','tls-protocols "TLSv1.2 TLSv1.3"',
   'tls-cert-file '+f.cert+'/redis.crt','tls-key-file '+f.cert+'/redis.key','tls-ca-cert-file '+f.cert+'/ca.crt',
   'unixsocket '+dir+'/redis.sock','unixsocketperm 700','protected-mode yes','aclfile '+acl,'save ""','appendonly no','daemonize no','dir '+dir,
   'loglevel warning','repl-diskless-sync yes','repl-diskless-sync-delay 0'].join('\n')+'\n',{mode:0o600});
  const child=cp.spawn(path.join(bin,'redis-server'),[cfg],{env:f.clean,stdio:'ignore'});children.push(child);
  let failure;child.once('error',e=>failure=e);
  for(let i=0;i<50;i++){if(failure||child.exitCode!==null)throw Error('synthetic Redis stopped');if(fs.existsSync(path.join(dir,'redis.sock'))){const r=cli(dir,'fixture_admin',adminPw,['PING']);if(r.status===0&&r.stdout.toString().trim()==='PONG')return;}await sleep(100);}
  throw Error('synthetic Redis not ready');
 }
 async function stop(child){if(!child.pid||child.exitCode!==null||child.signalCode!==null)return;await new Promise(resolve=>{const timer=setTimeout(()=>child.kill('SIGKILL'),3000);child.once('exit',()=>{clearTimeout(timer);resolve();});child.kill('SIGTERM');});}
 const url=(port,host,pass)=>'rediss://fixture_app:'+pass+'@'+host+':'+port+'/0';
 async function use(port,host,ca,action,password=appPw){
  const u=url(port,host,password),c=new Redis(u,{...getRedisTlsOptions(u,'production',{REDIS_SSL_REQUIRE_TLS:'true',REDIS_SSL_CA:ca}),lazyConnect:true,enableReadyCheck:false,family:4,connectTimeout:2000,commandTimeout:2000,retryStrategy:()=>null,maxRetriesPerRequest:0,enableOfflineQueue:false});
  let err;c.on('error',e=>err||=e);
  try{await c.connect();assert.equal(await c.ping(),'PONG');return await action(c);}catch(e){throw err||e;}finally{c.disconnect();}
 }
 try{
  assert.match(run('redis-server',['--version']).toString(),/Redis server v=7\./);
  fs.mkdirSync(source,{mode:0o700});fs.mkdirSync(dest,{mode:0o700});
  fs.writeFileSync(path.join(f.root,'acl'),[
   'user default off','user fixture_app on >'+appPw+' ~fixture:* -@all +ping +select +get +set +rpush +lrange +hset +hget',
   'user fixture_backup on >'+backupPw+' -@all +ping +replconf +psync +sync','user fixture_admin on >'+adminPw+' ~* &* +@all',''].join('\n'),{mode:0o600});
  const port=await freePort();await start(source,port);
  assert.equal(value(source,['CONFIG','GET','port']),'port\n0');assert.equal(value(source,['CONFIG','GET','tls-port']),'tls-port\n'+port);
  assert.equal(fs.statSync(path.join(source,'redis.sock')).mode&0o777,0o700);
  await use(port,'localhost',f.ca,async c=>{
   assert.ok(c.connector.stream.encrypted&&c.connector.stream.authorized);assert.match(c.connector.stream.getProtocol(),/^TLSv1\.[23]$/);
   assert.equal(await c.set('fixture:string','synthetic'),'OK');assert.equal(await c.rpush('fixture:list','one','two'),2);assert.equal(await c.hset('fixture:hash','state','pending'),1);
   await assert.rejects(c.call('CONFIG','GET','port'),/NOPERM/);await assert.rejects(c.call('REPLCONF','capa','eof'),/NOPERM/);
  });
  await assert.rejects(use(port,'localhost',f.wrongCa,()=>{}),/certificate|verify|self.signed/i);
  await assert.rejects(use(port,'127.0.0.1',f.ca,()=>{}),/certificate|altnames|IP address/i);
  await assert.rejects(use(port,'localhost',f.ca,()=>{},'wrong'),/WRONGPASS|invalid username.password/i);
  assert.throws(()=>getRedisTlsOptions('redis://localhost:'+port+'/0','production',{REDIS_SSL_REQUIRE_TLS:'true'}),/REQUIRE_TLS/);
  await new Promise((resolve,reject)=>{const s=net.connect(port,'127.0.0.1',()=>s.write('*1\r\n$4\r\nPING\r\n'));let raw='';s.setTimeout(2000,()=>{s.destroy();reject(Error('no definitive plaintext close'));});s.on('data',b=>raw+=b);s.on('error',()=>{});s.on('close',()=>raw.includes('PONG')?reject(Error('plaintext accepted')):resolve());});
  for(const args of [['GET','fixture:string'],['SET','fixture:string','wrong']]){
   const denied=cli(source,'fixture_backup',backupPw,args);assert.match(denied.stdout.toString()+denied.stderr.toString(),/NOPERM/);
  }
  const dump=path.join(dest,'dump.rdb'),bad=path.join(f.root,'bad.rdb');
  const noAuth=cmd('redis-cli',['-s',path.join(source,'redis.sock'),'--rdb','-']);
  fs.writeFileSync(bad,noAuth.stdout,{mode:0o600});assert.notEqual(cmd('redis-check-rdb',[bad]).status,0);
  const exported=cli(source,'fixture_backup',backupPw,['--rdb','-']);assert.equal(exported.status,0);assert.equal(exported.stdout.subarray(0,5).toString(),'REDIS');
  fs.writeFileSync(dump,exported.stdout,{mode:0o600});run('redis-check-rdb',[dump]);
  fs.writeFileSync(bad,exported.stdout.subarray(0,16));assert.notEqual(cmd('redis-check-rdb',[bad]).status,0);
  const digest=sha(fs.readFileSync(dump));await start(dest,0);
  assert.equal(value(dest,['DBSIZE']),'3');assert.equal(value(dest,['GET','fixture:string']),'synthetic');assert.equal(value(dest,['LRANGE','fixture:list','0','-1']),'one\ntwo');assert.equal(value(dest,['HGET','fixture:hash','state']),'pending');
  assert.equal(sha(fs.readFileSync(dump)),digest);assert.equal(value(source,['GET','fixture:string']),'synthetic');
  const missing=cli(path.join(f.root,'missing'),'fixture_backup',backupPw,['--rdb','-']);assert.ok(Number.isInteger(missing.status)&&missing.status!==0);assert.equal(missing.stdout.length,0);
 }finally{for(const child of children.reverse())await stop(child);fs.rmSync(f.root,{recursive:true,force:true});}
});
