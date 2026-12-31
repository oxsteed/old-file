'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { run } = require('./runPass6ScheduleNative.cjs');
const { templateUrl, nativeUrl } = require('./pass6ScheduleDbGuard.cjs');
const raw = 'postgresql://oxsteed:fixture@127.0.0.1:5432/credit_statement_test?sslmode=disable';
const suffix = 'abcdef1234567890';
const name = 'pass6_schedule_test_' + suffix;

function fixture(query) {
  const calls = [];
  class Client {
    constructor(config) { calls.push(['connection', new URL(config.connectionString).pathname]); }
    async connect() { calls.push(['connect']); }
    async query(sql) { calls.push([sql]); return query?.(sql); }
    async end() { calls.push(['end']); }
  }
  return { Client, calls };
}

test('guard rejects remote, wrong database, host/dbname overrides and non-test execution', async () => {
  for (const invalid of [
    'postgresql://oxsteed@production.example/credit_statement_test',
    'postgresql://oxsteed@localhost/other',
    raw + '&host=production.example',
    raw + '&dbname=production',
    raw + '&port=5433',
  ]) assert.throws(() => templateUrl(invalid));
  assert.throws(() => nativeUrl(raw));
  assert.throws(() => nativeUrl(raw.replace('credit_statement_test','pass6_schedule_test_invalid')));
  assert.equal(nativeUrl(raw.replace('credit_statement_test',name)).pathname, '/' + name);
  const f = fixture();
  await assert.rejects(run({raw,nodeEnv:'production',...f}), /NODE_ENV=test/);
  assert.deepEqual(f.calls, []);
});

test('clone is used only by the child and dropped after success', async () => {
  const f = fixture();
  await run({raw,nodeEnv:'test',...f,createSuffix:()=>suffix,runChild:async url=>{
    assert.equal(url.pathname,'/'+name);
    f.calls.push(['child']);
  }});
  assert.deepEqual(f.calls, [
    ['connection','/postgres'], ['connect'],
    [`CREATE DATABASE "${name}" TEMPLATE credit_statement_test`],
    ['child'], [`DROP DATABASE "${name}"`], ['end'],
  ]);
});

test('failed child still drops only its created disposable database', async () => {
  const f = fixture();
  await assert.rejects(run({raw,nodeEnv:'test',...f,createSuffix:()=>suffix,runChild:async()=>{throw Error('failed child');}}), /failed child/);
  assert.deepEqual(f.calls.slice(-2), [[`DROP DATABASE "${name}"`], ['end']]);
});

test('clone failure cannot drop someone else’s database; busy template retries without eviction', async () => {
  let attempts=0;
  const f=fixture(sql=>{if(sql.startsWith('CREATE')){attempts++;throw Object.assign(Error('busy'),{code:'55006'});}});
  await assert.rejects(run({raw,nodeEnv:'test',...f,createSuffix:()=>suffix,wait:async()=>{},runChild:async()=>assert.fail('no child')}),/busy/);
  assert.equal(attempts,5);
  assert.equal(f.calls.some(([sql])=>sql.startsWith('DROP')||sql.includes('terminate')),false);
  assert.deepEqual(f.calls.at(-1),['end']);
});
