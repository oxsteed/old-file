'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const script = path.join(__dirname, 'provision-internal-tls.sh');
const gate = path.join(__dirname, 'check-tls-posture.cjs');

function run(args, options = {}) {
  return execFileSync('bash', [script, ...args], { encoding: 'utf8', ...options });
}

test('init issues CA + SAN leaves, check passes, rotate keeps CA, re-init refused', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxsteed-tls-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  run(['init', dir, 'postgres', 'redis']);
  for (const name of ['ca.crt', 'ca.key', 'postgres.crt', 'postgres.key', 'redis.crt', 'redis.key']) {
    assert.ok(fs.existsSync(path.join(dir, name)), `${name} exists`);
  }
  assert.equal(fs.statSync(path.join(dir, 'ca.key')).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.join(dir, 'postgres.key')).mode & 0o777, 0o600);

  const check = run(['check', dir, 'postgres', 'redis']);
  assert.match(check, /ok postgres\.crt covers postgres/);
  assert.match(check, /ok redis\.crt covers redis/);
  assert.throws(() => run(['check', dir, 'other-host', 'redis'], { stdio: 'pipe' }));
  assert.throws(() => run(['check', dir, 'postgre', 'redis'], { stdio: 'pipe' }), 'a prefix of a DNS SAN is not a match');

  const caBefore = fs.readFileSync(path.join(dir, 'ca.crt'), 'utf8');
  const leafBefore = fs.readFileSync(path.join(dir, 'postgres.crt'), 'utf8');
  run(['rotate', dir, 'postgres', 'redis']);
  assert.equal(fs.readFileSync(path.join(dir, 'ca.crt'), 'utf8'), caBefore);
  assert.notEqual(fs.readFileSync(path.join(dir, 'postgres.crt'), 'utf8'), leafBefore);
  assert.ok(fs.existsSync(path.join(dir, 'postgres.crt.prev')));
  run(['check', dir, 'postgres', 'redis']);

  assert.throws(() => run(['init', dir, 'postgres', 'redis'], { stdio: 'pipe' }));
});

test('tls posture gate: bridge passes non-strict, strict requires verified + REQUIRE_TLS', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxsteed-tls-gate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  run(['init', dir, 'postgres', 'redis']);
  const ca = fs.readFileSync(path.join(dir, 'ca.crt'), 'utf8');

  const bridgeEnv = {
    ...process.env,
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://u:p@postgres/db',
    REDIS_URL: 'redis://redis:6379/0',
  };
  delete bridgeEnv.DATABASE_SSL_CA;
  delete bridgeEnv.DATABASE_SSL_REQUIRE_TLS;
  delete bridgeEnv.REDIS_SSL_REQUIRE_TLS;
  const bridge = execFileSync('node', [gate], { encoding: 'utf8', env: bridgeEnv });
  assert.match(bridge, /database: .*mode=plaintext/);
  assert.throws(
    () => execFileSync('node', [gate, '--strict'], { encoding: 'utf8', env: bridgeEnv, stdio: 'pipe' }),
  );

  const strictEnv = {
    ...bridgeEnv,
    DATABASE_URL: 'postgresql://u:p@postgres/db?sslmode=verify-full',
    DATABASE_SSL_CA: ca,
    DATABASE_SSL_REQUIRE_TLS: 'true',
    REDIS_URL: 'rediss://redis:6380/0',
    REDIS_SSL_CA: ca,
    REDIS_SSL_REQUIRE_TLS: 'true',
  };
  const strict = execFileSync('node', [gate, '--strict'], { encoding: 'utf8', env: strictEnv });
  assert.match(strict, /mode=verified-tls/);
  assert.match(strict, /tls-posture: ok \(strict\)/);
  assert.ok(!strict.includes('u:p'), 'no credentials in gate output');
});
