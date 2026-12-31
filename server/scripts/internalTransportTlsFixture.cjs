'use strict';
// Disposable loopback fixture only. Does not read DATABASE_URL, REDIS_URL
// or process environment configuration. Never use to probe a live service.
const assert=require('node:assert/strict'),net=require('node:net');
const {buildDatabaseConnectionConfig}=require('../utils/databaseConfig');
const {getRedisTlsOptions}=require('../utils/redisConfig');
const {Client}=require('pg'),Redis=require('ioredis');
const strictPg = ca=>({DATABASE_SSL_REQUIRE_TLS:'true',DATABASE_SSL_CA:ca});
const strictRedis = ca=>({REDIS_SSL_REQUIRE_TLS:'true',REDIS_SSL_CA:ca});
const endpoint=(port)=>{assert(Number.isSafeInteger(port)&&port>1024&&port<65536);return port;};
function timeout(run,ms=4000){let timer;return Promise.race([run,new Promise((_,rej)=>{timer=setTimeout(()=>rej(Error('synthetic transport timeout')),ms);})]).finally(()=>clearTimeout(timer));}
async function pgConnection(port,host,ca){
  assert(['localhost','127.0.0.1'].includes(host));
  const url='postgresql://fixture_tls@'+host+':'+endpoint(port)+'/postgres?sslmode=verify-full';
  const c=new Client({...buildDatabaseConnectionConfig(url,'production',strictPg(ca)),connectionTimeoutMillis:2000});
  try{
    await c.connect();
    const {rows}=await c.query('SELECT ssl,version FROM pg_stat_ssl WHERE pid=pg_backend_pid()');
    assert.equal(rows.length,1);assert.equal(rows[0].ssl,true);assert.match(rows[0].version,/^TLSv1\.[23]$/);
    return {encrypted:true,version:rows[0].version};
  }finally{await c.end().catch(()=>{});}
}
async function pgFixtureProof({port,ca,wrongCa,acceptIp}){
  assert(process.env.NODE_ENV==='test'&&typeof ca==='string'&&typeof wrongCa==='string');
  const url='postgresql://fixture_tls@127.0.0.1:'+endpoint(port)+'/postgres?sslmode=disable';
  assert.throws(()=>buildDatabaseConnectionConfig(url,'production',strictPg(ca)),/REQUIRE_TLS/);
  assert.throws(()=>buildDatabaseConnectionConfig(url,'production',{...strictPg(ca),DATABASE_SSL_INSECURE_SKIP_VERIFY:'true'}),/both true/);
  assert.throws(()=>buildDatabaseConnectionConfig(url,'production',{...strictPg(ca),DATABASE_SSL_ALLOW_PLAINTEXT:'true'}),/both true/);
  const dns=await pgConnection(port,'localhost',ca);
  await assert.rejects(()=>pgConnection(port,'localhost',wrongCa),/certificate|verify|self.signed/i);
  // Direct raw driver bypass tests the server-side hostnossl rejection;
  // this path exists only inside the generated fixture.
  const plain=new Client({host:'127.0.0.1',port,user:'fixture_tls',database:'postgres',ssl:false,connectionTimeoutMillis:2000});
  try{await assert.rejects(()=>plain.connect(),/pg_hba|reject|encryption/i);}finally{await plain.end().catch(()=>{});}
  if(acceptIp) await pgConnection(port,'127.0.0.1',ca);
  else await assert.rejects(()=>pgConnection(port,'127.0.0.1',ca),/certificate|altnames|IP address/i);
  return {dns:true,ip:acceptIp,wrongCaDenied:true,plaintextDenied:true,version:dns.version};
}
async function redisConnection(port,host,password,ca){
  assert(['localhost','127.0.0.1'].includes(host));
  assert(/^fixture-tls-[a-f0-9]{32}$/.test(password));
  const url='rediss://:'+password+'@'+host+':'+endpoint(port)+'/0';
  const c=new Redis(url,{...getRedisTlsOptions(url,'production',strictRedis(ca)),lazyConnect:true,
    family:4,connectTimeout:2000,commandTimeout:2000,maxRetriesPerRequest:0,retryStrategy:()=>null,enableOfflineQueue:false});
  let socketError;
  c.on('error',e=>{socketError ||= e;});
  try{
    await timeout(c.connect());
    assert.equal(await timeout(c.ping()),'PONG');
    const stream=c.connector.stream;
    assert.equal(stream.encrypted,true);assert.equal(stream.authorized,true);
    assert.match(stream.getProtocol(),/^TLSv1\.[23]$/);
    return {encrypted:true,version:stream.getProtocol()};
  }catch(e){throw socketError||e;}finally{c.disconnect();}
}
async function denyPlainRedis(port){
  // This intentionally sends only a synthetic PING into the generated
  // TLS-only listener (no authentication data and no write).
  await timeout(new Promise((resolve,reject)=>{
    let got='';
    const sock=net.connect(endpoint(port),'127.0.0.1',()=>sock.write('*1\r\n$4\r\nPING\r\n'));
    sock.setTimeout(1500,()=>{sock.destroy();reject(Error('plaintext fixture did not positively close'));});
    sock.on('data',b=>{got+=b.toString();if(got.includes('PONG')){sock.destroy();reject(Error('plaintext accepted'));}});
    sock.on('error',()=>{});sock.on('close',()=>got.includes('PONG')?reject(Error('plaintext accepted')):resolve());
  }));
}
async function redisFixtureProof({port,password,ca,wrongCa,acceptIp}){
  assert(process.env.NODE_ENV==='test'&&typeof ca==='string'&&typeof wrongCa==='string');
  const url='redis://127.0.0.1:'+endpoint(port)+'/0';
  assert.throws(()=>getRedisTlsOptions(url,'production',strictRedis(ca)),/REQUIRE_TLS/);
  assert.throws(()=>getRedisTlsOptions('rediss://127.0.0.1:'+port,'production',{...strictRedis(ca),REDIS_SSL_INSECURE_SKIP_VERIFY:'true'}),/both true/);
  assert.throws(()=>getRedisTlsOptions(url,'production',{...strictRedis(ca),REDIS_ALLOW_PLAINTEXT:'true'}),/both true/);
  const dns=await redisConnection(port,'localhost',password,ca);
  await assert.rejects(()=>redisConnection(port,'localhost',password,wrongCa),/certificate|verify|self.signed/i);
  await denyPlainRedis(port);
  if(acceptIp) await redisConnection(port,'127.0.0.1',password,ca);
  else await assert.rejects(()=>redisConnection(port,'127.0.0.1',password,ca),/certificate|altnames|IP address/i);
  return {dns:true,ip:acceptIp,wrongCaDenied:true,plaintextDenied:true,version:dns.version};
}
module.exports=Object.freeze({pgFixtureProof,redisFixtureProof});
