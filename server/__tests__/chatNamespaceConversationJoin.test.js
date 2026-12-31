'use strict';

// Dec 1 audit batch (B8, D-1138): socket conversation:join admits the same
// parties as the HTTP paths (customer, helper, active business member,
// business owner, booking site contact) plus the crew fallback, and still
// rejects blocked/archived threads.
const http = require('http');
const { Server } = require('socket.io');
const { io: createClient } = require('socket.io-client');
const { mockQuery, resetMocks } = require('./setup');
const { bindChatNamespace } = require('../realtime/chatNamespace');

jest.mock('../services/chatThreadAccess', () => ({
  // Keep the shared SQL predicate real; only route membership calls are stubbed.
  conversationParticipantSql: jest.requireActual('../services/chatThreadAccess').conversationParticipantSql,
  assertConversationParticipant: jest.fn(async (userId, conversationId) => {
    const convs = global.__chatJoinTestConvs || {};
    const c = convs[conversationId];
    if (c && c.admitted) return { id: conversationId, status: c.status };
    return null;
  }),
}));

const silentLogger = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };

function connect(url, user) {
  return new Promise((resolve, reject) => {
    const socket = createClient(url, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      timeout: 3000,
      auth: { userId: user.id },
    });
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', reject);
  });
}

describe('conversation:join admission parity', () => {
  let httpServer;
  let chat;
  let baseUrl;
  const clients = [];
  // conversationId -> { status, admitted } for the party query.
  let convs = {};
  // jobId -> { client_id, assigned_helper_id } for the crew fallback.
  let jobs = {};
  // Recorded party-query SQL for clause assertions.
  let partySql = [];

  beforeAll((done) => {
    const pool = {
      query: jest.fn(async (sql, params) => {
        const text = String(sql);
        if (text.includes('SELECT id, status FROM conversations c')) {
          partySql.push(text);
          const c = convs[params[0]];
          return { rows: c && c.admitted ? [{ id: params[0], status: c.status }] : [] };
        }
        if (text.includes('SELECT job_id FROM conversations WHERE id = $1')) {
          const c = convs[params[0]];
          return { rows: c && c.job_id ? [{ job_id: c.job_id }] : [] };
        }
        if (text.includes('SELECT id, client_id, assigned_helper_id FROM jobs WHERE id = $1')) {
          const j = jobs[params[0]];
          return { rows: j ? [j] : [] };
        }
        if(text.includes('FROM msg_conversation_leaves'))return {rows:convs[params[0]]?.left?[{one:1}]:[]};
        if (text.includes('SELECT status FROM conversations WHERE id = $1')) {
          const c = convs[params[0]];
          return { rows: c ? [{ status: c.status }] : [] };
        }
        return { rows: [] };
      }),
    };
    httpServer = http.createServer();
    const io = new Server(httpServer);
    chat = io.of('/chat');
    chat.use(async (socket, next) => {
      socket.userId = socket.handshake.auth?.userId || 'anon';
      socket.userRole = 'customer';
      next();
    });
    const socketService = {
      trackConnect: jest.fn(),
      trackDisconnect: jest.fn(),
      joinBusinessRooms: jest.fn(async () => []),
    };
    bindChatNamespace(chat, { pool, socketService, logger: silentLogger });
    httpServer.listen(0, () => {
      baseUrl = `http://127.0.0.1:${httpServer.address().port}/chat`;
      done();
    });
  });

  afterAll((done) => {
    clients.forEach((c) => c.disconnect());
    httpServer.close(done);
  });

  beforeEach(() => {
    resetMocks();
    jest.clearAllMocks();
    convs = {};
    global.__chatJoinTestConvs = convs;
    jobs = {};
    partySql = [];
    // validateBeforeHandler re-validates the socket user against the real
    // (mocked) DB pool: report an active account.
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('FROM users WHERE id = $1')) {
        return { rows: [{ is_active: true, deleted_at: null, role: 'customer' }] };
      }
      return { rows: [], rowCount: 0 };
    });
  });

  async function joinsRoom(user, conversationId) {
    const socket = await connect(baseUrl, user);
    clients.push(socket);
    const received = new Promise((resolve) => {
      socket.once('conversation:test-ping', () => resolve(true));
      setTimeout(() => resolve(false), 600);
    });
    socket.emit('conversation:join', conversationId);
    // The handler pads to 50 ms; give it time to run.
    await new Promise((r) => setTimeout(r, 200));
    chat.to(`conv_${conversationId}`).emit('conversation:test-ping', { ok: true });
    return received;
  }

  test('HTTP-parity admission joins an allowed conversation', async () => {
    convs['conv-1'] = { status: 'active', admitted: true };
    expect(await joinsRoom({ id: 'user-1' }, 'conv-1')).toBe(true);
    const chatThreadAccess = require('../services/chatThreadAccess');
    expect(chatThreadAccess.assertConversationParticipant).toHaveBeenCalled();
  });

  test('crew member (job client) joins via the fallback', async () => {
    convs['conv-2'] = { status: 'active', admitted: false, job_id: 'job-1' };
    jobs['job-1'] = { id: 'job-1', client_id: 'user-1', assigned_helper_id: 'helper-1' };
    expect(await joinsRoom({ id: 'user-1' }, 'conv-2')).toBe(true);
  });

  test('crew member on a blocked thread does not join', async () => {
    convs['conv-3'] = { status: 'blocked', admitted: false, job_id: 'job-1' };
    jobs['job-1'] = { id: 'job-1', client_id: 'user-1', assigned_helper_id: 'helper-1' };
    expect(await joinsRoom({ id: 'user-1' }, 'conv-3')).toBe(false);
  });

  test('departed team member cannot subscribe despite current business eligibility',async()=>{
    convs['conv-left']={status:'active',admitted:true,left:true};
    expect(await joinsRoom({id:'user-1'},'conv-left')).toBe(false);
  });

  test('stranger joins nothing', async () => {
    convs['conv-4'] = { status: 'active', admitted: false };
    expect(await joinsRoom({ id: 'user-1' }, 'conv-4')).toBe(false);
  });
});
