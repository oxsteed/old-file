'use strict';
// Native filesystem fixture, no DB, Redis, credentials, providers or sockets.
// Uses only node:assert so the same test bodies also run under node:test.
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),tls=require('node:tls'),crypto=require('node:crypto');
const db=require('../utils/databaseConfig'),redis=require('../utils/redisConfig');
function withCaFile(text,fn){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ox-test-ca-file-'));
 const file=path.join(dir,'fixture-ca.pem');
 try{fs.writeFileSync(file,text,{mode:0o600,flag:'wx'});return fn(file);}
 finally{fs.rmSync(dir,{recursive:true,force:true});}
}
test('Postgres configured empty or whitespace-only CA files fail closed before connector options',()=>{
 for(const empty of ['',' \n\t'])withCaFile(empty,file=>{
  for(const name of ['PGSSLROOTCERT','DATABASE_SSL_CA_PATH']){
   const env={[name]:file};
   for(const url of ['postgresql://fixture@postgres/db','postgresql://fixture@db.example.invalid/db','postgresql://fixture@postgres/db?sslmode=verify-full']){
    assert.throws(()=>db.getDatabaseSslConfig(url,'production',env),/DATABASE_SSL CA file is empty/);
    assert.throws(()=>db.buildDatabaseConnectionConfig(url,'production',env),/DATABASE_SSL CA file is empty/);
    assert.throws(()=>db.describeDatabaseTlsPosture(url,'production',env),/DATABASE_SSL CA file is empty/);
   }
   assert.throws(()=>db.getDatabaseSslConfig('postgresql://fixture@postgres/db','production',{...env,DATABASE_SSL_REQUIRE_TLS:'true'}),/DATABASE_SSL CA file is empty/);
  }
 });
});
test('Redis configured empty or whitespace-only CA files fail closed before rediss connector options',()=>{
 for(const empty of ['',' \n\t'])withCaFile(empty,file=>{
  for(const url of ['rediss://redis','rediss://redis.example.invalid']){
   const env={REDIS_SSL_CA_PATH:file};
   assert.throws(()=>redis.getRedisTlsOptions(url,'production',env),/REDIS_SSL CA file is empty/);
   assert.throws(()=>redis.describeRedisTlsPosture(url,'production',env),/REDIS_SSL CA file is empty/);
   assert.throws(()=>redis.getRedisTlsOptions(url,'production',{...env,REDIS_SSL_REQUIRE_TLS:'true'}),/REDIS_SSL CA file is empty/);
  }
 });
});
test('A real nonempty currently valid public root fixture is retained as exact configured trust material',()=>{
 const now=Date.now(),ca=tls.rootCertificates.find(pem=>{const x=new crypto.X509Certificate(pem);return Date.parse(x.validFrom)<=now&&now<=Date.parse(x.validTo);});
 assert(ca,'No current public test certificate available');
 withCaFile(ca,file=>{
  const pg=db.buildDatabaseConnectionConfig('postgresql://fixture@postgres/db?sslmode=verify-full','production',{DATABASE_SSL_CA_PATH:file,DATABASE_SSL_REQUIRE_TLS:'true'});
  assert.equal(pg.ssl.ca,ca);assert.equal(pg.ssl.rejectUnauthorized,true);
  const rr=redis.getRedisTlsOptions('rediss://redis','production',{REDIS_SSL_CA_PATH:file,REDIS_SSL_REQUIRE_TLS:'true'});
  assert.equal(rr.tls.ca,ca);assert.equal(rr.tls.rejectUnauthorized,true);
 });
});
test('Unset and blank optional CA settings keep existing production bridge and verified public TLS behavior',()=>{
 const env={DATABASE_SSL_CA:' ',DATABASE_SSL_CA_PATH:'',PGSSLROOTCERT:'',REDIS_SSL_CA:' ',REDIS_SSL_CA_PATH:''};
 assert.equal(db.getDatabaseSslConfig('postgresql://fixture@postgres/db','production',env),false);
 assert.equal(db.getDatabaseSslConfig('postgresql://fixture@db.example.invalid/db','production',env).rejectUnauthorized,true);
 assert.deepEqual(redis.getRedisTlsOptions('redis://redis','production',env),{});
 assert.equal(redis.getRedisTlsOptions('rediss://redis','production',env).tls.rejectUnauthorized,true);
});
test('Existing explicit private plaintext bridge is not automatically switched to TLS',()=>{
 withCaFile('',file=>{
  assert.equal(db.getDatabaseSslConfig('postgresql://fixture@postgres/db?sslmode=disable','production',{DATABASE_SSL_CA_PATH:file}),false);
  assert.deepEqual(redis.getRedisTlsOptions('redis://redis','production',{REDIS_SSL_CA_PATH:file}),{});
 });
});
