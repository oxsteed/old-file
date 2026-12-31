'use strict';

const fs=require('fs');
const path=require('path');
const { Client }=jest.requireActual('pg');
const Redis=jest.requireActual('ioredis');
const { getDatabaseSslConfig, buildDatabaseConnectionConfig, describeDatabaseTlsPosture, isPrivateDatabaseHost }=require('../utils/databaseConfig');
const { getRedisTlsOptions, describeRedisTlsPosture }=require('../utils/redisConfig');
const { main, evaluatePosture }=require('../../scripts/check-tls-posture.cjs');

const CA=fs.readFileSync(path.join(__dirname,'databaseConfig.test.js'),'utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/)[0];
const DB='postgresql://fixture:synthetic@postgres:5432/fixture';
const REDIS='rediss://:synthetic@redis:6380/0';
const strict={DATABASE_SSL_REQUIRE_TLS:'true',REDIS_SSL_REQUIRE_TLS:'true',DATABASE_SSL_CA:CA,REDIS_SSL_CA:CA};
const nodeEnv='production';

test('only actual IP ranges are private; public prefix lookalikes and numeric shorthand cannot use plaintext production bridge',()=>{
  for(const host of ['postgres','db.internal','db.local','127.0.0.1','10.1.2.3','172.18.0.2','192.168.1.1','169.254.8.9','::1','fc00::1','fd00::1','fe90::1'])expect(isPrivateDatabaseHost(host)).toBe(true);
  for(const host of ['fc-public.example.invalid','fd-public.example.invalid','10.999.999.1','172.32.0.1','134744072','0x08080808','2001:db8::1'])expect(isPrivateDatabaseHost(host)).toBe(false);
  for(const host of ['fc-public.example.invalid','fd-public.example.invalid','10.999.999.1']){
    expect(getDatabaseSslConfig(`postgresql://fixture:synthetic@${host}/fixture`,nodeEnv,{})).toMatchObject({rejectUnauthorized:true});
    expect(()=>getRedisTlsOptions(`redis://${host}:6379/0`,nodeEnv,{})).toThrow(/REDIS_ALLOW_PLAINTEXT/);
  }
  expect(getDatabaseSslConfig(DB,nodeEnv,{})).toBe(false);
  expect(getDatabaseSslConfig('postgresql://fixture:synthetic@public.example.invalid/fixture','',{})).toMatchObject({rejectUnauthorized:true});
  expect(()=>getRedisTlsOptions('redis://public.example.invalid:6379/0','',{})).toThrow(/REDIS_ALLOW_PLAINTEXT/);
  expect(getRedisTlsOptions('redis://redis:6379/0',nodeEnv,{})).toEqual({});
});
test('concrete pg Client retains the trusted CA, servername, valid query and same target; host/TLS overrides never reach it',()=>{
  const config=buildDatabaseConnectionConfig(DB+'?sslmode=verify-full&application_name=fixture&connect_timeout=5',nodeEnv,strict);
  // Constructor only: no network connect or connect() call.
  const client=new Client(config);
  expect(client.host).toBe('postgres');
  expect(client.port).toBe(5432);
  expect(client.ssl).toMatchObject({rejectUnauthorized:true,servername:'postgres',ca:CA,minVersion:'TLSv1.2'});
  expect(client.connectionParameters.application_name).toBe('fixture');
  expect(config.connectionString).not.toContain('sslmode');
  for(const query of ['host=public.example.invalid','hostaddr=203.0.113.5','%68ost=public.example.invalid','path=%2Ffixture.sock','port=5440','ssl=false','sslrootcert=%2Ffixture.pem','sslmode=verify-full&sslmode=disable','sslmode=verfy-full','SSLMODE=disable','uselibpqcompat=true']){
    expect(()=>buildDatabaseConnectionConfig(DB+'?'+query,nodeEnv,strict)).toThrow(/DATABASE_URL/);
  }
  for(const url of ['', 'not-a-url', 'https://fixture.invalid/fixture', 'postgresql://fixture:synthetic@%2Ffixture/fixture']){
    expect(()=>describeDatabaseTlsPosture(url,nodeEnv,strict)).toThrow(/DATABASE_URL/);
  }
  expect(()=>buildDatabaseConnectionConfig(DB+'?host=public.example.invalid',nodeEnv,{})).toThrow(/authority/);
});
test('pg preconnected IP TLS validates the configured IP SAN rather than localhost without sending IP SNI',()=>{
  const config=buildDatabaseConnectionConfig('postgresql://fixture:synthetic@10.1.2.3/fixture?sslmode=verify-full',nodeEnv,strict);
  const client=new Client(config);
  expect(client.host).toBe('10.1.2.3');
  expect(client.ssl.servername).toBeUndefined();
  expect(client.ssl.rejectUnauthorized).toBe(true);
  expect(client.ssl.checkServerIdentity('localhost',{subjectaltname:'IP Address:10.1.2.3'})).toBeUndefined();
  expect(client.ssl.checkServerIdentity('localhost',{subjectaltname:'DNS:localhost',subject:{CN:'localhost'}})).toMatchObject({code:'ERR_TLS_CERT_ALTNAME_INVALID'});
  expect(client.ssl.checkServerIdentity('localhost',{subjectaltname:'IP Address:10.1.2.4'})).toMatchObject({code:'ERR_TLS_CERT_ALTNAME_INVALID'});
});
test('concrete lazy Redis constructor retains trusted TLS and target; conflicting URL options refused before constructor',()=>{
  const opts=getRedisTlsOptions(REDIS+'?family=4&connectionName=fixture',nodeEnv,strict);
  const redis=new Redis(REDIS+'?family=4&connectionName=fixture',{...opts,lazyConnect:true});
  try {
    expect(redis.status).toBe('wait');
    expect(redis.options.host).toBe('redis');
    expect(redis.options.port).toBe(6380);
    expect(redis.options.family).toBe(4);
    expect(redis.options.connectionName).toBe('fixture');
    expect(redis.options.tls).toMatchObject({rejectUnauthorized:true,servername:'redis',ca:CA,minVersion:'TLSv1.2'});
  } finally { redis.disconnect(); }
  for(const query of ['tls=false','tls=RedisCloud','%74ls=false','path=%2Ffixture.sock','host=public.example.invalid','port=6379','servername=public.example.invalid','rejectUnauthorized=false','ca=not-a-ca','ssl=true']){
    expect(()=>getRedisTlsOptions(REDIS+'?'+query,nodeEnv,strict)).toThrow(/transport overrides/);
  }
  expect(()=>getRedisTlsOptions('',nodeEnv,strict)).toThrow(/REDIS_URL is required/);
  expect(()=>getRedisTlsOptions('rediss://%2Ffixture:6380/0',nodeEnv,strict)).toThrow(/valid Redis host/);
  expect(describeRedisTlsPosture('',nodeEnv,{})).toEqual({configured:false,mode:'unconfigured'});
});
test('global Node TLS bypass cannot enter production or required TLS even with per-client security options',()=>{
  const disable={NODE_TLS_REJECT_UNAUTHORIZED:'0'};
  expect(()=>buildDatabaseConnectionConfig(DB,nodeEnv,disable)).toThrow(/NODE_TLS_REJECT_UNAUTHORIZED=0/);
  expect(()=>getRedisTlsOptions(REDIS,nodeEnv,disable)).toThrow(/NODE_TLS_REJECT_UNAUTHORIZED=0/);
  expect(()=>buildDatabaseConnectionConfig(DB,'test',{...strict,...disable})).toThrow(/NODE_TLS_REJECT_UNAUTHORIZED=0/);
  expect(()=>getRedisTlsOptions(REDIS,'test',{...strict,...disable})).toThrow(/NODE_TLS_REJECT_UNAUTHORIZED=0/);
  expect(getDatabaseSslConfig(DB,'test',disable)).toBe(false);
});
test('strict gate reports configured primary and growth Redis; absent/malformed/unsafe refused and nonstrict optional Redis remains optional',()=>{
 const logs=jest.spyOn(console,'log').mockImplementation(()=>{}),errors=jest.spyOn(console,'error').mockImplementation(()=>{});
 try{
  const env={NODE_ENV:nodeEnv,DATABASE_URL:DB,REDIS_URL:REDIS,...strict};
  expect(main(['--strict'],env)).toBe(0);
  expect(main(['--strict'],{...env,DATABASE_URL:''})).toBe(1);
  expect(main(['--strict'],{...env,REDIS_URL:''})).toBe(1);
  expect(main(['--strict'],{...env,GROWTH_REDIS_URL:'rediss://growth:6380/0'})).toBe(0);
  expect(main(['--strict'],{...env,GROWTH_REDIS_URL:'redis://growth:6379/0'})).toBe(1);
  expect(main(['--strict'],{...env,GROWTH_REDIS_URL:'rediss://growth:6380/0?tls=false'})).toBe(1);
  expect(main([], {NODE_ENV:nodeEnv,DATABASE_URL:DB})).toBe(0);
  expect(main(['--strict'],{...env,NODE_TLS_REJECT_UNAUTHORIZED:'0'})).toBe(1);
  expect(JSON.stringify([...logs.mock.calls,...errors.mock.calls])).not.toContain('synthetic@');
  expect(evaluatePosture({database:{mode:'verified-tls',requireTls:true},redis:{configured:false},strict:true})).toContain('REDIS_URL is required for strict TLS cutover');
 }finally{logs.mockRestore();errors.mockRestore();}
});
test('all four identified operational constructors use the shared connection config and never raw URL + ssl',()=>{
 for(const name of ['server/scripts/prepare-runtime-schema.cjs','scripts/promote-prebuilt-web.cjs','scripts/apply-reviewed-web-schema.cjs','server/scripts/check-f13-payment-intent-index.cjs']){
  const source=fs.readFileSync(path.resolve(__dirname,'../..',name),'utf8');
  expect(source).toContain('...buildDatabaseConnectionConfig(');
  expect(source).not.toContain('getDatabaseSslConfig(');
 }
});

test('strict transport pins TLSv1.2 even if Node defaults allow weaker protocols',()=>{
  expect(getDatabaseSslConfig(DB+'?sslmode=verify-full',nodeEnv,{}).minVersion).toBeUndefined();
  expect(getRedisTlsOptions(REDIS,nodeEnv,{}).tls.minVersion).toBeUndefined();
  expect(describeDatabaseTlsPosture(DB,nodeEnv,strict).minVersion).toBe('TLSv1.2');
  expect(describeRedisTlsPosture(REDIS,nodeEnv,strict).minVersion).toBe('TLSv1.2');
  const database={mode:'verified-tls',requireTls:true,minVersion:'TLSv1.2'};
  const redis={configured:true,mode:'verified-tls',requireTls:true,minVersion:'TLSv1.2'};
  expect(evaluatePosture({database,redis,growthRedis:redis,strict:true})).toEqual([]);
  expect(evaluatePosture({database:{...database,minVersion:'TLSv1.1'},redis,strict:true})).toContain('database minimum protocol is not explicitly TLSv1.2 or newer in strict mode');
  expect(evaluatePosture({database,redis:{...redis,minVersion:null},strict:true})).toContain('redis minimum protocol is not explicitly TLSv1.2 or newer in strict mode');
  expect(evaluatePosture({database,redis,growthRedis:{...redis,minVersion:null},strict:true})).toContain('Configured GROWTH_REDIS_URL must use verified TLS with explicit TLSv1.2+ and REDIS_SSL_REQUIRE_TLS=true in strict mode');
  const nodeTls=require('tls');
  const prior=nodeTls.DEFAULT_MIN_VERSION;
  try {
    nodeTls.DEFAULT_MIN_VERSION='TLSv1.3';
    expect(describeDatabaseTlsPosture(DB,nodeEnv,strict).minVersion).toBe('TLSv1.3');
    expect(describeRedisTlsPosture(REDIS,nodeEnv,strict).minVersion).toBe('TLSv1.3');
  } finally { nodeTls.DEFAULT_MIN_VERSION=prior; }
  const {execFileSync}=require('child_process');
  const result=execFileSync(process.execPath,[
    '--tls-min-v1.1','--tls-cipher-list=DEFAULT@SECLEVEL=0',
    path.join(__dirname,'fixtures/strictTransportProtocolFixture.cjs')
  ],{env:{PATH:process.env.PATH,LANG:'C',LC_ALL:'C'},encoding:'utf8',timeout:12000});
  expect(JSON.parse(result)).toEqual({weakControl:'TLSv1.1',databaseWeakDenied:true,redisWeakDenied:true,databaseModern:'TLSv1.2',redisModern:'TLSv1.2',wrongIdentityDenied:true});
},15000);
