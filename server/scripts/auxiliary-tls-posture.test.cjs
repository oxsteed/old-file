'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),tls=require('node:tls'),crypto=require('node:crypto');
const {main,evaluatePosture}=require('../../scripts/check-tls-posture.cjs');
const verified={mode:'verified-tls',requireTls:true,minVersion:'TLSv1.2'},redis={...verified,configured:true};
const names=['MIGRATION_DATABASE_URL','WMS_OPERATOR_DATABASE_URL','WMS_CLIENT_DATABASE_URL'];
test('strict posture checks exact configured migration and WMS role authorities, no broader grants',()=>{
 for(const name of names)assert(evaluatePosture({database:verified,redis,strict:true,auxiliaryDatabases:{[name]:{...verified,mode:'plaintext'}}}).some(x=>x.includes(name)));
 assert.equal(evaluatePosture({database:verified,redis,strict:true,auxiliaryDatabases:Object.fromEntries(names.map(n=>[n,verified])),warehouseEnabled:true}).length,0);
 assert(evaluatePosture({database:verified,redis,strict:true,warehouseEnabled:true}).some(x=>x.includes('WMS_OPERATOR_DATABASE_URL')));
 assert.equal(evaluatePosture({database:verified,redis,strict:true}).length,0);
});
test('strict CLI verifies actual option builders for all configured auxiliary authorities and never logs credentials',()=>{
 const ca=tls.rootCertificates.find(p=>{const c=new crypto.X509Certificate(p);return Date.parse(c.validFrom)<=Date.now()&&Date.parse(c.validTo)>Date.now()+31*86400000});
 assert(ca);
 const env={NODE_ENV:'production',DATABASE_URL:'postgresql://fixture:synthetic-secret@fixture-db/fixture?sslmode=verify-full',REDIS_URL:'rediss://:synthetic-secret@fixture-redis:6380/0',DATABASE_SSL_CA:ca,REDIS_SSL_CA:ca,DATABASE_SSL_REQUIRE_TLS:'true',REDIS_SSL_REQUIRE_TLS:'true'};
 const output=[],log=console.log,error=console.error;console.log=(...a)=>output.push(a.join(' '));console.error=(...a)=>output.push(a.join(' '));
 try{
  assert.equal(main(['--strict'],env),0);
  for(const n of names){assert.equal(main(['--strict'],{...env,[n]:env.DATABASE_URL}),0);assert.equal(main(['--strict'],{...env,[n]:'postgresql://fixture:synthetic-secret@fixture-db/fixture?sslmode=disable'}),1);}
  assert.equal(main(['--strict'],{...env,WMS_RUNTIME_ENABLED:'true'}),1);
  assert.equal(main(['--strict'],{...env,WMS_RUNTIME_ENABLED:'true',WMS_OPERATOR_DATABASE_URL:env.DATABASE_URL,WMS_CLIENT_DATABASE_URL:env.DATABASE_URL}),0);
  assert(!output.join('\n').includes('synthetic-secret'));
 }finally{console.log=log;console.error=error;}
});
