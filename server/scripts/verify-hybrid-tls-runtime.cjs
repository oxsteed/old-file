'use strict';

// This is a local, dependency-free wire-level assertion, not a remote
// endpoint probe. Node's OpenSSL must advertise and offer the standard
// X25519MLKEM768 TLS 1.3 hybrid key share without setting ecdhCurve.
const assert = require('node:assert/strict');
const net = require('node:net');
const tls = require('node:tls');

const HYBRID = 0x11ec; // IANA X25519MLKEM768 (4588)
const X25519 = 0x001d;

function inspectClientHello(wire) {
  // First handshake record, containing the initial ClientHello.
  if (wire.length < 5) return null;
  assert.equal(wire[0], 22, 'expected TLS handshake record');
  const recordEnd = 5 + wire.readUInt16BE(3);
  if (wire.length < recordEnd) return null;
  const hello = wire.subarray(5, recordEnd);
  assert.equal(hello[0], 1, 'expected TLS ClientHello');
  assert.equal(hello.readUIntBE(1, 3) + 4, hello.length);
  let offset = 4 + 2 + 32; // header, legacy version, random
  offset += 1 + hello.readUInt8(offset); // session ID
  offset += 2 + hello.readUInt16BE(offset); // cipher suites
  offset += 1 + hello.readUInt8(offset); // compression methods
  const extensionsLength = hello.readUInt16BE(offset);
  offset += 2;
  const end = offset + extensionsLength;
  assert.equal(end, hello.length);
  const extensions = new Map();
  while (offset < end) {
    const type = hello.readUInt16BE(offset);
    const length = hello.readUInt16BE(offset + 2);
    offset += 4;
    assert.ok(offset + length <= end && !extensions.has(type));
    extensions.set(type, hello.subarray(offset, offset + length));
    offset += length;
  }

  const groups = extensions.get(10);
  const shares = extensions.get(51);
  assert.ok(groups && shares, 'TLS 1.3 supported_groups/key_share missing');
  assert.equal(groups.readUInt16BE(0), groups.length - 2);
  assert.equal((groups.length - 2) % 2, 0);
  const offeredGroups = [];
  for (let i = 2; i < groups.length; i += 2) offeredGroups.push(groups.readUInt16BE(i));
  assert.equal(shares.readUInt16BE(0), shares.length - 2);
  const offeredShares = [];
  for (let i = 2; i < shares.length;) {
    const group = shares.readUInt16BE(i);
    const length = shares.readUInt16BE(i + 2);
    i += 4;
    assert.ok(length > 0 && i + length <= shares.length);
    offeredShares.push(group);
    i += length;
  }
  return { offeredGroups, offeredShares };
}

async function verifyRuntime() {
  const [major, minor] = process.versions.openssl.split('.').map(Number);
  assert.ok(major > 3 || (major === 3 && minor >= 5), 'OpenSSL 3.5+ is required');
  assert.equal(tls.DEFAULT_ECDH_CURVE, 'auto', 'do not pin the default TLS curve list');
  const hello = await new Promise((resolve, reject) => {
    let client;
    let peer;
    const listener = net.createServer(socket => {
      peer = socket;
      let bytes = Buffer.alloc(0);
      socket.on('data', chunk => {
        try {
          bytes = Buffer.concat([bytes, chunk]);
          assert.ok(bytes.length <= 65536, 'unexpected ClientHello size');
          const parsed = inspectClientHello(bytes);
          if (parsed) done(null, parsed);
        } catch (error) { done(error); }
      });
      socket.on('error', done);
    });
    const timer = setTimeout(() => done(new Error('TLS ClientHello probe timed out')), 5000);
    let settled = false;
    function done(error, result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      client?.destroy();
      peer?.destroy();
      listener.close();
      if (error) reject(error);
      else resolve(result);
    }
    listener.on('error', done);
    listener.listen(0, '127.0.0.1', () => {
      client = tls.connect({ host: '127.0.0.1', port: listener.address().port });
      client.on('error', done);
    });
  });
  assert.equal(hello.offeredGroups[0], HYBRID, 'hybrid group must be preferred');
  assert.ok(hello.offeredShares.includes(HYBRID), 'hybrid key share must actually be offered');
  assert.ok(hello.offeredGroups.includes(X25519), 'classical compatibility must remain available');
  return { node: process.version, openssl: process.versions.openssl, hybridOffered: true, classicalFallbackOffered: true };
}

if (require.main === module) {
  verifyRuntime().then(result => console.log(JSON.stringify(result))).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = { verifyRuntime, inspectClientHello };
