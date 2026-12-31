'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { run } = require('./runPass6DataPublicNative.cjs');
const raw = 'postgresql://oxsteed:fixture@127.0.0.1:5432/credit_statement_test?sslmode=disable';
const suffix = 'abcdef0123456789';
function fake(query) {
  const calls = [];
  class Client {
    constructor(opts) { calls.push(['connect-to', new URL(opts.connectionString).pathname]); }
    async connect() {}
    async query(sql) { calls.push(sql); return query?.(sql); }
    async end() { calls.push('end'); }
  }
  return { Client, calls };
}
const input = f => ({ raw, nodeEnv: 'test', ...f, createSuffix: () => suffix });
test('native audit refuses production or query URL overrides without connecting', async () => {
  const f = fake();
  for (const invalid of [raw.replace('127.0.0.1','production.invalid'), raw.replace('credit_statement_test','oxsteed'), raw + '&host=other.invalid', raw + '&sslmode=disable']) {
    await assert.rejects(run({ ...input(f), raw: invalid }));
  }
  await assert.rejects(run({ ...input(f), nodeEnv: 'production' }));
  assert.deepEqual(f.calls, []);
});
test('two isolated clones run in sequence and are removed, no template writes', async () => {
  const f = fake();
  await run({ ...input(f), execute: async (kind,url) => f.calls.push([kind,url.pathname]) });
  assert.deepEqual(f.calls, [
    ['connect-to','/postgres'],
    'CREATE DATABASE "pass6_data_' + suffix + '" TEMPLATE credit_statement_test',
    ['data','/pass6_data_' + suffix],
    'DROP DATABASE "pass6_data_' + suffix + '"',
    'CREATE DATABASE "pass6_public_' + suffix + '" TEMPLATE credit_statement_test',
    ['public','/pass6_public_' + suffix],
    'DROP DATABASE "pass6_public_' + suffix + '"','end',
  ]);
});
test('failed child removes only its own clone and fails the gate', async () => {
  const f = fake();
  await assert.rejects(run({ ...input(f), execute: async () => { throw Error('failed fixture'); } }), /failed fixture/);
  assert.deepEqual(f.calls.slice(-2), ['DROP DATABASE "pass6_data_' + suffix + '"','end']);
});
test('failed clone creation never drops a same-name database', async () => {
  const f = fake(() => { throw Object.assign(Error('duplicate'),{code:'42P04'}); });
  await assert.rejects(run({ ...input(f), execute: async () => assert.fail('no test DB created') }), /duplicate/);
  assert.ok(!f.calls.some(x=>typeof x==='string' && x.includes('DROP')));
});
