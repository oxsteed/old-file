'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const { execFileSync } = require('node:child_process');
const { test } = require('node:test');
const { verifyRuntime } = require('./verify-hybrid-tls-runtime.cjs');
const verify = require('../services/verifyCrypto');
const wallet = require('../services/verifyWalletPass');

const privatePem = key => key.export({ format: 'pem', type: 'pkcs8' });
const publicPem = key => key.export({ format: 'pem', type: 'spki' });
function withEnv(t, entries) {
  const prior = Object.fromEntries(Object.keys(entries).map(key => [key, process.env[key]]));
  const set = values => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  t.after(() => set(prior));
  set(entries);
  return set;
}

test('default ClientHello offers hybrid first and retains classical compatibility', async () => {
  assert.equal((await verifyRuntime()).hybridOffered, true);
});

test('unmodified client negotiates trusted TLS 1.3 with hybrid-only and classical-only servers', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ox-tls-handshake-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const key = path.join(dir, 'key.pem'), cert = path.join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'pipe' });
  const pem = fs.readFileSync(cert);
  for (const group of ['X25519MLKEM768', 'X25519']) {
    const server = tls.createServer({ key: fs.readFileSync(key), cert: pem,
      ecdhCurve: group, minVersion: 'TLSv1.3', maxVersion: 'TLSv1.3' }, socket => socket.end());
    let client;
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      await new Promise((resolve, reject) => {
        client = tls.connect({ host: '127.0.0.1', port: server.address().port,
          servername: 'localhost', ca: pem }, () => {
          try {
            assert.equal(client.authorized, true);
            assert.equal(client.getProtocol(), 'TLSv1.3');
            resolve();
          } catch (error) { reject(error); }
        });
        client.setTimeout(5000, () => reject(new Error('TLS handshake timeout')));
        client.once('error', reject);
      });
    } finally {
      client?.destroy();
      await new Promise(resolve => server.close(resolve));
    }
  }
});

test('Verify preserves Ed25519 tokens, public-only verification, expiry, and fails closed on wrong or mismatched keys', t => {
  const a = crypto.generateKeyPairSync('ed25519');
  const b = crypto.generateKeyPairSync('ed25519');
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const set = withEnv(t, { VERIFY_CREDENTIAL_PRIVATE_KEY_PEM: privatePem(a.privateKey),
    VERIFY_CREDENTIAL_PUBLIC_KEY_PEM: publicPem(a.publicKey) });
  const payload = { id: 'synthetic', exp: '2030-01-01T00:00:00Z' };
  const now = new Date('2027-01-01T00:00:00Z');
  assert.equal(verify.credentialKeysConfigured(), true);
  const token = verify.signCredential(payload);
  assert.equal(token.split('.').length, 2);
  assert.deepEqual(verify.verifyCredentialToken(token, now), { valid: true, payload });
  assert.equal(verify.verifyCredentialToken(token, new Date('2031-01-01')).reason, 'expired');
  set({ VERIFY_CREDENTIAL_PUBLIC_KEY_PEM: publicPem(b.publicKey) });
  assert.equal(verify.credentialKeysConfigured(), false);
  assert.throws(() => verify.signCredential(payload), { code: 'verify_signing_key_invalid' });
  set({ VERIFY_CREDENTIAL_PUBLIC_KEY_PEM: publicPem(ec.publicKey) });
  assert.throws(() => verify.verifyCredentialToken(token, now), { code: 'verify_public_key_invalid' });
  set({ VERIFY_CREDENTIAL_PRIVATE_KEY_PEM: privatePem(ec.privateKey), VERIFY_CREDENTIAL_PUBLIC_KEY_PEM: undefined });
  assert.equal(verify.credentialKeysConfigured(), false);
  assert.throws(() => verify.signCredential(payload), { code: 'verify_signing_key_invalid' });
  set({ VERIFY_CREDENTIAL_PRIVATE_KEY_PEM: undefined, VERIFY_CREDENTIAL_PUBLIC_KEY_PEM: publicPem(a.publicKey) });
  assert.deepEqual(verify.verifyCredentialToken(token, now), { valid: true, payload });
  assert.equal(verify.credentialKeysConfigured(), false);
  set({ VERIFY_CREDENTIAL_PRIVATE_KEY_PEM: privatePem(a.privateKey), VERIFY_CREDENTIAL_PUBLIC_KEY_PEM: undefined });
  assert.deepEqual(verify.verifyCredentialToken(verify.signCredential(payload), now), { valid: true, payload });
});

test('Google Wallet preserves RS256, refuses incompatible or undersized keys, and accepts rotated RSA material', t => {
  const input = { credentialId: 'synthetic', oxsteedId: 'OXP-1', tier: 1, entity: 'person', token: 'test.token', expiresAt: new Date('2030-01-01') };
  const set = withEnv(t, { GOOGLE_WALLET_ISSUER_ID: '12345', GOOGLE_WALLET_CLASS_ID: 'test',
    GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL: 'fixture@example.invalid', GOOGLE_WALLET_PRIVATE_KEY_PEM: undefined });
  for (const [type, options] of [['ec', { namedCurve: 'prime256v1' }], ['rsa-pss', { modulusLength: 2048 }], ['rsa', { modulusLength: 1024 }]]) {
    const keys = crypto.generateKeyPairSync(type, options);
    set({ GOOGLE_WALLET_PRIVATE_KEY_PEM: privatePem(keys.privateKey) });
    assert.equal(wallet.walletCapabilities().google, false);
    assert.throws(() => wallet.buildGoogleSaveUrl(input), { code: 'verify_wallet_pass_unavailable' });
  }
  for (let i = 0; i < 2; i++) {
    const keys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    set({ GOOGLE_WALLET_PRIVATE_KEY_PEM: privatePem(keys.privateKey) });
    assert.equal(wallet.walletCapabilities().google, true);
    const [header, body, signature] = wallet.buildGoogleSaveUrl(input).split('/save/')[1].split('.');
    assert.equal(JSON.parse(Buffer.from(header, 'base64url')).alg, 'RS256');
    assert.equal(crypto.verify('sha256', Buffer.from(header + '.' + body), { key: keys.publicKey, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(signature, 'base64url')), true);
  }
});
