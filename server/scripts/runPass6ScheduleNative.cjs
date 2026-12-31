'use strict';

// Mandatory after migration, before other suites open shared test pools.
// Whole-database isolation is required because the real reminder and planned
// needs workers sweep all eligible rows, not merely this fixture's users.
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { templateUrl, nativeUrl } = require('./pass6ScheduleDbGuard.cjs');

function runHarness(url) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, NODE_ENV: 'test', PASS6_SCHEDULE_DATABASE_URL: url.href };
    // The child supplies its own dedicated pool; do not inherit an
    // unrelated main database URL into any imported service.
    delete env.DATABASE_URL;
    const child = spawn(process.execPath, [path.join(__dirname, 'pass6ScheduleNative.cjs')], {
      env, stdio: 'inherit',
    });
    // A stuck regression must fail rather than hold the disposable DB.
    const timeout = setTimeout(() => child.kill('SIGKILL'), 180000);
    child.once('error', error => { clearTimeout(timeout); reject(error); });
    child.once('exit', (code, signal) => {
      clearTimeout(timeout);
      if (code === 0) resolve();
      else reject(Error(`Scheduling native regression failed (${signal || code})`));
    });
  });
}

async function run({
  raw = process.env.STATEMENT_TEST_DATABASE_URL,
  nodeEnv = process.env.NODE_ENV,
  Client = require('pg').Client,
  runChild = runHarness,
  createSuffix = () => randomBytes(8).toString('hex'),
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  if (nodeEnv !== 'test') throw Error('NODE_ENV=test is required for the scheduling native regression');
  const template = templateUrl(raw);
  const suffix = createSuffix();
  if (!/^[0-9a-f]{16}$/.test(suffix)) throw Error('Invalid disposable suffix');
  const name = `pass6_schedule_test_${suffix}`;
  const admin = new URL(template.href);
  admin.pathname = '/postgres';
  const childUrl = new URL(template.href);
  childUrl.pathname = '/' + name;
  nativeUrl(childUrl.href);
  const db = new Client({ connectionString: admin.href });
  let created = false;
  await db.connect();
  try {
    // Do not terminate sessions connected to the template. If another
    // suite owns a connection, retry briefly then fail the gate.
    for (let attempt = 0; ; attempt++) {
      try {
        await db.query(`CREATE DATABASE "${name}" TEMPLATE credit_statement_test`);
        created = true;
        break;
      } catch (error) {
        if (error.code !== '55006' || attempt >= 4) throw error;
        await wait(1000);
      }
    }
    await runChild(childUrl);
  } finally {
    try {
      // Never drop a database we did not create, including a name collision.
      if (created) await db.query(`DROP DATABASE "${name}"`);
    } finally {
      await db.end();
    }
  }
}

if (require.main === module) {
  run().catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { run };
