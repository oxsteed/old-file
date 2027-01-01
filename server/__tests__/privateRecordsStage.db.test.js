'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');
const database = disposableDatabaseOptIn('PRIVATE_RECORD_TEST_DATABASE_URL');

function runIsolated(file, expected, url) {
  // The synthetic application must never inherit Jest's module mocks,
  // runtime keys, provider configuration or database bindings.
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: 'test' };
  if (url) env.PRIVATE_RECORD_TEST_DATABASE_URL = url;
  const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', file], {
    cwd: path.resolve(__dirname, '..'), env, encoding: 'utf8', timeout: 240000,
  });
  if (result.status !== 0) {
    const failed = (result.stdout || '').split('\n').filter(line => /^not ok \d+ - /.test(line));
    throw new Error(`Isolated suite failed (${file}) ${failed.join(', ')}`);
  }
  // Keep test output private, including any failed fixture comparison.
  const summary = key => Number(result.stdout.match(new RegExp('^# ' + key + ' (\\d+)$', 'm'))?.[1]);
  expect(summary('pass')).toBe(expected);
  expect(summary('skipped')).toBe(0);
}

test('staged private-record SQL and exact registry proposal', () => {
  runIsolated('staging/clinic-w9-payout-private/contract.test.cjs', 2);
}, 30000);

(database ? test : test.skip)('mounted private record workflows in a new native PostgreSQL database', () => {
  runIsolated('scripts/privateRecords.native.test.cjs', 12, database);
}, 260000);

(database ? test : test.skip)('native clinic invoice maintenance retained custody and concurrent refusal', () => {
  runIsolated('scripts/clinicInvoicePrivateMaintenance.native.test.cjs', 3, database);
}, 30000);
