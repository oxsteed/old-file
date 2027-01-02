'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { X509Certificate } = require('node:crypto');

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

  for (const name of ['ca', 'postgres', 'redis']) {
    const cert = new X509Certificate(fs.readFileSync(path.join(dir, name + '.crt')));
    assert.equal(cert.publicKey.asymmetricKeyType, 'rsa');
    assert.equal(cert.publicKey.asymmetricKeyDetails.modulusLength, 3072);
  }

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
  assert.equal(new X509Certificate(fs.readFileSync(path.join(dir, 'postgres.crt'))).publicKey.asymmetricKeyDetails.modulusLength, 3072);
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

test('literal private IPv4 and bracketed IPv6 use exact IP SANs, including rotation', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxsteed-tls-ip-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  run(['init', dir, '172.20.1.9', '[fd12:3456::1]', 'postgres-backup', '10.44.0.8', 'fd12:3456::2']);
  const cert = name => new X509Certificate(fs.readFileSync(path.join(dir, name + '.crt')));
  const postgres = cert('postgres'), redis = cert('redis');
  assert.equal(postgres.checkIP('172.20.1.9'), '172.20.1.9');
  assert.ok(redis.checkIP('fd12:3456::1'));
  for (const leaf of [postgres, redis]) {
    assert.equal(leaf.checkIP('10.44.0.8'), '10.44.0.8');
    assert.ok(leaf.checkIP('fd12:3456::2'));
    assert.equal(leaf.checkHost('postgres-backup', { subject: 'never', wildcards: false }), 'postgres-backup');
    assert.equal(leaf.checkIP('10.44.0.9'), undefined);
  }
  run(['check', dir, '172.20.1.9', '[fd12:3456::1]']);
  assert.throws(() => run(['check', dir, '172.20.1.8', 'fd12:3456::1'], { stdio: 'pipe' }));
  const caBefore = fs.readFileSync(path.join(dir, 'ca.crt'));
  run(['rotate', dir, '172.20.1.9', 'fd12:3456::1']);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'ca.crt')), caBefore);
  run(['check', dir, '172.20.1.9', 'fd12:3456::1']);
  assert.ok(cert('redis').checkIP('fd12:3456::1'));
});

test('invalid host and SAN-list inputs fail before generating any key material', (t) => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'oxsteed-tls-invalid-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const cases = [
    ['https://postgres', 'redis'],
    ['postgres', 'redis,DNS:other.invalid'],
    ['postgres', 'redis', 'bad\nsubjectAltName=DNS:other.invalid'],
    ['postgres', 'redis', '*.internal'],
    ['postgres', 'redis', '[127.0.0.1]'],
    ['postgres', 'redis', '999.0.0.1'],
    ['postgres', 'redis', '0x7f000001'],
    ['postgres', 'redis', 'fe80::1%eth0'],
    ['postgres', 'redis', ''],
  ];
  for (const [index, hosts] of cases.entries()) {
    const dir = path.join(parent, 'case-' + index);
    assert.throws(() => run(['init', dir, ...hosts], { stdio: 'pipe' }));
    assert.equal(fs.existsSync(dir), false, 'invalid identity must not create a key directory');
  }
});

test('rotating leaves under an existing RSA-2048 CA does not replace its trust anchor', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxsteed-tls-legacy-ca-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', path.join(dir, 'ca.key'), '-out', path.join(dir, 'ca.crt'),
    '-days', '365', '-sha256', '-subj', '/CN=Legacy OxSteed Test CA',
    '-addext', 'basicConstraints=critical,CA:TRUE',
    '-addext', 'keyUsage=critical,keyCertSign,cRLSign'], { stdio: 'pipe' });
  const ca = fs.readFileSync(path.join(dir, 'ca.crt'));
  run(['rotate', dir, 'postgres', 'redis']);
  run(['check', dir, 'postgres', 'redis']);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'ca.crt')), ca);
  for (const name of ['postgres', 'redis']) {
    assert.equal(new X509Certificate(fs.readFileSync(path.join(dir, name + '.crt'))).publicKey.asymmetricKeyDetails.modulusLength, 3072);
  }
});
