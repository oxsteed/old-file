'use strict';

// Mandatory native acceptance for the data and marketplace audit repairs.
// These fixtures use synthetic records and, in the marketplace case, clear
// disposable catalog rows. Each child receives only its own migrated clone.
const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { templateUrl } = require('./pass6ScheduleDbGuard.cjs');

const suites = {
  data: { prefix: 'pass6_data_', envKey: 'DATABASE_URL', file: 'scripts/pass6DataRegression.cjs' },
  public: { prefix: 'pass6_public_', envKey: 'PUBLIC_AUDIT_TEST_DATABASE_URL', file: '__tests__/marketplaceDiscoveryPass6.db.test.js' },
};

function childProcess(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: path.resolve(__dirname, '..'), env, stdio: 'inherit' });
    const timer = setTimeout(() => child.kill('SIGKILL'), 180000);
    child.once('error', err => { clearTimeout(timer); reject(err); });
    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      code === 0 ? resolve() : reject(new Error('Native audit acceptance failed (' + (signal || code) + ')'));
    });
  });
}

async function runChild(kind, url) {
  const suite = suites[kind];
  const env = { ...process.env, NODE_ENV: 'test' };
  // Never pass the parent DB URL or unrelated testing DB URLs into the child.
  for (const key of Object.keys(env)) {
    if (key === 'DATABASE_URL' || key.endsWith('_DATABASE_URL') || /^PG(?:HOST|PORT|DATABASE|USER|PASSWORD|SERVICE|OPTIONS)/.test(key)) delete env[key];
  }
  env[suite.envKey] = url.href;
  if (kind === 'data') return childProcess([suite.file], env);
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'pass6-public-result-'));
  const report = path.join(temporary, 'results.json');
  try {
    await childProcess(['node_modules/jest/bin/jest.js', '--runInBand', '--runTestsByPath', suite.file, '--json', '--outputFile=' + report], env);
    const result = JSON.parse(await fs.readFile(report, 'utf8'));
    if (result.numPassedTestSuites !== 1 || result.numPassedTests < 4 || result.numPendingTests || result.numFailedTests || result.numTodoTests) {
      throw Error('Public audit native suite must execute all actual regression checks');
    }
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
}

async function run({
  raw = process.env.STATEMENT_TEST_DATABASE_URL, nodeEnv = process.env.NODE_ENV,
  Client = require('pg').Client, execute = runChild,
  createSuffix = () => randomBytes(8).toString('hex'),
  wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),
} = {}) {
  if (nodeEnv !== 'test') throw Error('NODE_ENV=test is required for native audit acceptance');
  const template = templateUrl(raw);
  if (template.searchParams.getAll('sslmode').length > 1) throw Error('Duplicate sslmode flags');
  const admin = new URL(template.href); admin.pathname = '/postgres';
  const db = new Client({ connectionString: admin.href });
  await db.connect();
  try {
    for (const kind of Object.keys(suites)) {
      const suffix = createSuffix();
      if (!/^[a-f0-9]{16}$/.test(suffix)) throw Error('Invalid clone suffix');
      const name = suites[kind].prefix + suffix;
      const url = new URL(template.href); url.pathname = '/' + name;
      let created = false;
      try {
        for (let attempt = 0; ; attempt++) {
          try {
            await db.query('CREATE DATABASE "' + name + '" TEMPLATE credit_statement_test');
            created = true; break;
          } catch (err) {
            if (err.code !== '55006' || attempt >= 4) throw err;
            await wait(1000);
          }
        }
        await execute(kind, url);
      } finally {
        // Only remove a DB successfully created by this invocation; never
        // use FORCE, terminate unrelated sessions, or drop the template.
        if (created) await db.query('DROP DATABASE "' + name + '"');
      }
    }
  } finally { await db.end(); }
}

if (require.main === module) run().catch(err => { console.error(err.message); process.exitCode = 1; });
module.exports = { run };
