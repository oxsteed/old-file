'use strict';

// The public realtime path uses Socket.IO/Engine.IO's native ws transport.
// Keep the patched transitive dependency exercised on a disposable loopback
// listener, with synthetic credentials and payloads only.
const testCase = typeof global.test === 'function' ? global.test : require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { createRequire } = require('node:module');
const { WebSocket, WebSocketServer } = require('ws');
const { Server } = require('socket.io');
const { io: connect } = require('socket.io-client');

function timeout(promise, ms = 3000) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('synthetic websocket timeout')), ms); }),
  ]).finally(() => clearTimeout(timer));
}

testCase('Engine.IO and Socket.IO adapter resolve the fixed ws package', () => {
  const version = require('ws/package.json').version;
  assert.equal(version, '8.23.4');
  for (const parent of ['engine.io', 'engine.io-client', 'socket.io-adapter']) {
    assert.equal(createRequire(require.resolve(parent))('ws/package.json').version, version);
  }
});

testCase('patched ws retains compressed messages and rejects an over-limit message', async () => {
  const wss = new WebSocketServer({
    host: '127.0.0.1', port: 0, maxPayload: 128,
    perMessageDeflate: { threshold: 0 },
  });
  let client, accepted = 0;
  try {
    await timeout(once(wss, 'listening'));
    wss.on('connection', socket => {
      socket.on('error', () => { /* verified by bounded close below */ });
      socket.on('message', bytes => { accepted++; socket.send(bytes, { compress: true }); });
    });
    client = new WebSocket('ws://127.0.0.1:' + wss.address().port, { perMessageDeflate: { threshold: 0 } });
    await timeout(once(client, 'open'));
    assert.match(client.extensions, /permessage-deflate/);
    const echoed = once(client, 'message');
    client.send('synthetic-ok', { compress: true });
    assert.equal(String((await timeout(echoed))[0]), 'synthetic-ok');
    const closed = once(client, 'close');
    client.send(Buffer.alloc(129, 65), { compress: true });
    assert.equal((await timeout(closed))[0], 1009);
    assert.equal(accepted, 1);
  } finally {
    client?.terminate();
    for (const socket of wss.clients) socket.terminate();
    await new Promise(resolve => wss.close(resolve));
  }
});

testCase('authenticated Socket.IO websocket transport keeps acknowledgement and rejects wrong identity', async () => {
  const httpServer = http.createServer();
  const server = new Server(httpServer, { transports: ['websocket'], perMessageDeflate: false });
  const clients = [];
  let accepted = 0;
  try {
    server.use((socket, next) => next(socket.handshake.auth?.token === 'synthetic-only' ? undefined : Error('unauthorized')));
    server.on('connection', socket => {
      accepted++;
      socket.on('probe', (value, ack) => ack({ value, transport: socket.conn.transport.name }));
    });
    httpServer.listen(0, '127.0.0.1');
    await timeout(once(httpServer, 'listening'));
    const url = 'http://127.0.0.1:' + httpServer.address().port;
    const options = { transports: ['websocket'], reconnection: false, forceNew: true, autoConnect: false };
    const allowed = connect(url, { ...options, auth: { token: 'synthetic-only' } });
    clients.push(allowed);
    const connected = once(allowed, 'connect');
    allowed.connect();
    await timeout(connected);
    const ack = new Promise(resolve => allowed.emit('probe', 'synthetic-message', resolve));
    assert.deepEqual(await timeout(ack), { value: 'synthetic-message', transport: 'websocket' });
    const denied = connect(url, { ...options, auth: { token: 'synthetic-wrong' } });
    clients.push(denied);
    const rejected = once(denied, 'connect_error');
    denied.connect();
    assert.equal((await timeout(rejected))[0].message, 'unauthorized');
    assert.equal(denied.connected, false);
    assert.equal(accepted, 1);
  } finally {
    for (const client of clients) client.close();
    await new Promise(resolve => server.close(resolve));
  }
});
