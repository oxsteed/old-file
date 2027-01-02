'use strict';
// Native operational Hub proof on fresh CI-only database clones. Never run
// against a deployment or a regression DB already used by another fixture.
const { Pool } = require('pg');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const raw = process.env.HUB_CI_TEMPLATE_DATABASE_URL;
const url = raw && new URL(raw);
if (!url || url.search || url.hash || !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['127.0.0.1','localhost','[::1]'].includes(url.hostname) || url.pathname !== '/credit_statement_test') {
  throw new Error('Explicit disposable loopback credit_statement_test template required');
}
const adminUrl = new URL(url); adminUrl.pathname = '/postgres';
const cases = [
  ['hub_finance_test', 'HUB_FINANCE', 'hubFinanceNative.db.test.js'],
  ['hub_commerce_test', 'HUB_COMMERCE', 'hubCommerceNative.db.test.js'],
  ['hub_material_test', 'HUB_MATERIAL', 'hubMaterialProcurementNative.db.test.js'],
  ['hub_composed_test', 'HUB_COMPOSED', 'hubComposedNative.db.test.js'],
  ['hub_meter_test', 'HUB_METER', 'hubMeterInvoiceNative.db.test.js'],
  ['hub_deposit_test', 'HUB_DEPOSIT', 'hubRentalDepositNative.db.test.js'],
  ['hub_group_test', 'HUB_GROUP', 'hubCheckoutGroupNative.db.test.js'],
  ['procurement_reconciliation_test', 'PROCUREMENT_RECONCILIATION', 'procurementCourierReconciliation.db.test.js'],
];
async function main() {
  const admin = new Pool({connectionString:adminUrl.href});
  try {
    const {rows} = await admin.query('SELECT datname FROM pg_database WHERE datname=ANY($1::text[])',[cases.map(c=>c[0])]);
    if(rows.length) throw new Error('Hub CI database already exists; refusing to overwrite');
    for (const [database,prefix,file] of cases) {
      let created=false;
      try {
        // Identifiers are fixed test-only constants, never user input.
        await admin.query(`CREATE DATABASE ${database} TEMPLATE credit_statement_test`);created=true;
        const testUrl = new URL(url); testUrl.pathname='/'+database;
        const env = {PATH:process.env.PATH, HOME:process.env.HOME, NODE_ENV:'test',
          [`${prefix}_TEST_DATABASE_URL`]:testUrl.href,[`${prefix}_REQUIRE_DB_TESTS`]:'true'};
        execFileSync(process.execPath,[path.resolve(__dirname,'../node_modules/jest/bin/jest.js'),'--runInBand','--detectOpenHandles','--forceExit','--runTestsByPath',path.resolve(__dirname,'../__tests__',file)],{cwd:path.resolve(__dirname,'..'),env,stdio:'inherit'});
      } finally {if(created)await admin.query(`DROP DATABASE ${database} WITH (FORCE)`);}
    }
  } finally {await admin.end();}
}
main().catch(error=>{console.error('Hub native CI verification failed:',error.message);process.exitCode=1;});
