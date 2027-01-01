'use strict';
// Mandatory isolated CI clones. Never use an application DB or a dirty shard DB.
const { Pool } = require('pg');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const raw = process.env.CREDIT_PRINT_CI_TEMPLATE_DATABASE_URL;
const url = raw && new URL(raw);
if (!url || url.search || url.hash || !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['127.0.0.1','localhost','[::1]'].includes(url.hostname) || url.pathname !== '/credit_statement_test') {
  throw new Error('Explicit disposable loopback credit_statement_test template required');
}
const original = new URL(url);
original.pathname = '/postgres';
const cases = [
  ['credit_print_ledger_test', 'CREDIT_PRINT_TEST_DATABASE_URL', 'creditPrintNativeLedger.db.test.js'],
  ['credit_print_terminal_test', 'CREDIT_PRINT_TERMINAL_TEST_DATABASE_URL', 'creditPrintTerminalRegistryNative.db.test.js'],
  ['credit_fee_pricing_test', 'CREDIT_FEE_PRICING_TEST_DB_URL', 'creditFeePricingNative.db.test.js'],
  ['operational_pricing_test', 'OPERATIONAL_PRICING_TEST_DB_URL', 'operationalPricingNative.db.test.js'],
];
async function main() {
  const admin = new Pool({connectionString: original.href});
  const created = [];
  try {
    const {rows} = await admin.query('SELECT datname FROM pg_database WHERE datname = ANY($1::text[])', [cases.map(c=>c[0])]);
    if (rows.length) throw new Error('Printed Credit CI database already exists; refusing to overwrite');
    for (const [database] of cases) {
      // Identifiers come only from the fixed test-only allowlist above.
      await admin.query(`CREATE DATABASE ${database} TEMPLATE credit_statement_test`);
      created.push(database);
    }
    for (const [database,key,file] of cases) {
      const testURL = new URL(url);
      testURL.pathname = '/' + database;
      const env = {...process.env,NODE_ENV:'test',CREDIT_PRINT_REQUIRE_DB_TESTS:'true',[key]:testURL.href};
      if (key==='CREDIT_FEE_PRICING_TEST_DB_URL') env.CREDIT_FEE_PRICING_REQUIRE_DB_TESTS='true';
      if(key==='OPERATIONAL_PRICING_TEST_DB_URL') env.OPERATIONAL_PRICING_REQUIRE_DB_TESTS='true';
      delete env.STATEMENT_TEST_DATABASE_URL;
      delete env.DATABASE_URL;
      execFileSync(process.execPath, [path.resolve(__dirname,'../node_modules/jest/bin/jest.js'),'--runInBand','--forceExit','--runTestsByPath',path.resolve(__dirname,'../__tests__',file)], {cwd:path.resolve(__dirname,'..'),env,stdio:'inherit'});
    }
  } finally {
    try { for (const database of created.reverse()) await admin.query(`DROP DATABASE ${database} WITH (FORCE)`); }
    finally { await admin.end(); }
  }
}
main().catch(error=>{console.error('Printed Credit native verification failed:',error.message);process.exitCode=1;});
