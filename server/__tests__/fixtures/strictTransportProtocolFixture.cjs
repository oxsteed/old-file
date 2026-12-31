'use strict';

// Disposable loopback TLS server, not Postgres or Redis. Deliberately lowers
// the fixture process's protocol/cipher default so the negative is meaningful.
// No existing environment, credentials, database, Redis or provider is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const { execFileSync } = require('node:child_process');
const { getDatabaseSslConfig, buildDatabaseConnectionConfig } = require('../../utils/databaseConfig');
const { getRedisTlsOptions } = require('../../utils/redisConfig');

async function usingServer(material, version, operation) {
  const server = tls.createServer({ ...material, minVersion: version, maxVersion: version },
    socket => socket.end());
  server.on('tlsClientError', () => {});
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try { return await operation(server.address().port); }
  finally { await new Promise(resolve => server.close(resolve)); }
}

function handshake(port, options) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ ...options, host: '127.0.0.1', port });
    socket.once('secureConnect', () => { const protocol = socket.getProtocol(); socket.end(); resolve(protocol); });
    socket.once('error', reject);
    socket.setTimeout(3000, () => socket.destroy(new Error('Synthetic TLS fixture timed out')));
  });
}

async function main() {
  assert.equal(tls.DEFAULT_MIN_VERSION, 'TLSv1.1');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxsteed-strict-tls-fixture-'));
  try {
    const keyPath = path.join(dir, 'key.pem');
    const certPath = path.join(dir, 'cert.pem');
    execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-sha256','-days','1',
      '-keyout',keyPath,'-out',certPath,'-subj','/CN=localhost',
      '-addext','subjectAltName=DNS:localhost'], {stdio:'ignore',timeout:5000});
    const material = { key:fs.readFileSync(keyPath), cert:fs.readFileSync(certPath) };
    const env = { DATABASE_SSL_CA:material.cert.toString(), DATABASE_SSL_REQUIRE_TLS:'true',
      REDIS_SSL_CA:material.cert.toString(), REDIS_SSL_REQUIRE_TLS:'true' };
    const db = 'postgresql://fixture:synthetic@localhost/fixture?sslmode=verify-full';
    const redis = 'rediss://localhost:6380/0';
    const databaseStrict = buildDatabaseConnectionConfig(db,'production',env).ssl;
    const redisStrict = getRedisTlsOptions(redis,'production',env).tls;
    const weakControl = await usingServer(material,'TLSv1.1',port =>
      handshake(port,getDatabaseSslConfig(db,'production',{DATABASE_SSL_CA:env.DATABASE_SSL_CA})));
    await usingServer(material,'TLSv1.1',async port => {
      await assert.rejects(handshake(port,databaseStrict), {code:/^ERR_SSL_/});
      await assert.rejects(handshake(port,redisStrict), {code:/^ERR_SSL_/});
    });
    const [databaseModern,redisModern] = await usingServer(material,'TLSv1.2',async port => {
      const a=await handshake(port,databaseStrict),b=await handshake(port,redisStrict);
      await assert.rejects(handshake(port,{...redisStrict,servername:'wrong.invalid'}),{code:'ERR_TLS_CERT_ALTNAME_INVALID'});
      return [a,b];
    });
    assert.equal(weakControl,'TLSv1.1');
    assert.equal(databaseModern,'TLSv1.2');
    assert.equal(redisModern,'TLSv1.2');
    return {weakControl,databaseWeakDenied:true,redisWeakDenied:true,databaseModern,redisModern,wrongIdentityDenied:true};
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
}
main().then(result=>console.log(JSON.stringify(result)),err=>{console.error(err.code||err.name);process.exitCode=1;});
