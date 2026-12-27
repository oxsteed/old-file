'use strict';

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/websocketService', () => ({
  isInitialized: jest.fn().mockReturnValue(true),
  getActiveAgentCount: jest.fn().mockReturnValue(0),
  isAgentOnline: jest.fn().mockReturnValue(false),
  getConnectionStatus: jest.fn().mockReturnValue({}),
  notifyAgent: jest.fn(),
  broadcastToAdmins: jest.fn(),
  broadcastToTicket: jest.fn(),
}));

const {
  createGuestToken,
  verifyGuestToken,
  createGuestSession,
  helperClaimSession,
  sendHelperMessage,
} = require('../controllers/guestChatController');
const supportRoutingController = require('../controllers/supportRoutingController');
const supportEmployerService = require('../services/supportEmployerService');
const SupportRoutingService = require('../services/supportRoutingService');

function responseDouble() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
  };
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('security hardening boundaries', () => {
  test('guest chat tokens are bound to one session and reject tampering', () => {
    const sessionId = '00000000-0000-4000-8000-000000000001';
    const token = createGuestToken(sessionId);
    const request = (value) => ({ headers: { authorization: `Guest ${value || ''}` } });

    expect(verifyGuestToken(request(token), sessionId)).toBe(true);
    expect(verifyGuestToken(request(`${token}x`), sessionId)).toBe(false);
    expect(verifyGuestToken(request(token), '00000000-0000-4000-8000-000000000002')).toBe(false);
    expect(verifyGuestToken({ headers: {} }, sessionId)).toBe(false);
  });

  test('legacy guest-chat staff actions reject ordinary customer accounts', async () => {
    const next = jest.fn();
    const request = {
      user: { id: 'customer-1', role: 'customer' },
      params: { sessionId: 'session-1' },
      body: { message: 'hello' },
    };

    await helperClaimSession(request, responseDouble(), next);
    await sendHelperMessage(request, responseDouble(), next);

    expect(next).toHaveBeenCalledTimes(2);
    expect(next.mock.calls[0][0]).toEqual(expect.objectContaining({ status: 403, code: 'forbidden' }));
    expect(next.mock.calls[1][0]).toEqual(expect.objectContaining({ status: 403, code: 'forbidden' }));
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  test('legacy guest-chat session creation recovers a concurrent retry', async () => {
    const clientMessageId = '33333333-3333-4333-8333-333333333333';
    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [{ replay_session_id: 'session-1', id: 'message-1' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [], rowCount: 0 });

    const res = responseDouble();
    await createGuestSession({
      get: (header) => header === 'Idempotency-Key' ? clientMessageId : null,
      headers: {},
      body: {
        guestName: 'Emile',
        guestEmail: 'emile@example.com',
        message: 'I need help with my account.',
      },
    }, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      sessionId: 'session-1',
      messageId: 'message-1',
      idempotent: true,
    }));
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO guest_profile_chat_messages/.test(sql))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql])=>sql.includes('g.client_request_id=$1')&&sql.includes('g.guest_email=$5')&&sql.includes('gm.message=$7'))).toBe(true);
  });

  test('legacy routing conversation reads deny unrelated signed-in users', async () => {
    jest.spyOn(supportEmployerService, 'userCanAccessBusinessConversations').mockResolvedValue(false);
    mockQuery.mockResolvedValueOnce({ rows: [{
      id: 'conversation-1',
      business_id: 'business-1',
      customer_id: 'customer-2',
      agent_id: null,
    }] });

    const res = responseDouble();
    await supportRoutingController.getConversation({
      user: { id: 'customer-1', role: 'customer' },
      params: { ticketId: 'conversation-1' },
    }, res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'Access denied' }));
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  test('legacy routing status changes deny users without conversation management access', async () => {
    jest.spyOn(supportEmployerService, 'userCanAdministrateBusiness').mockResolvedValue(false);
    mockQuery.mockResolvedValueOnce({ rows: [{
      id: 'conversation-1',
      business_id: 'business-1',
      customer_id: 'customer-2',
      agent_id: null,
    }] });

    const res = responseDouble();
    await supportRoutingController.updateStatus({
      user: { id: 'customer-1', role: 'customer' },
      params: { ticketId: 'conversation-1' },
      body: { status: 'resolved' },
    }, res);

    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'Access denied' }));
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  test('legacy routing rejects unsupported categories and priorities before database writes', async () => {
    const res = responseDouble();
    await supportRoutingController.createConversation({
      user: { id: 'customer-1' },
      params: { businessId: 42 },
      body: { message: 'Need help', category: 'run_sql', priority: 'critical' },
    }, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'Validation failed' }));
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('creates the opening conversation records before routing', async () => {
    jest.spyOn(SupportRoutingService, 'routeTicket').mockResolvedValue({
      routedTo: 'ai',
      confidence: 0.9,
    });
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'ticket-1', created_at: '2026-09-10T12:00:00.000Z' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'message-1' }] })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 });

    const res = responseDouble();
    await supportRoutingController.createConversation({
      user: { id: 'customer-1' },
      params: { businessId: 42 },
      body: { message: 'Need help', category: 'technical', priority: 'normal' },
    }, res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      ticketId: 'ticket-1',
      routedTo: 'ai',
    }));
    expect(mockQuery).toHaveBeenCalledTimes(3);
    expect(mockQuery.mock.calls[0][0]).toMatch(/INSERT INTO support_conversations/);
    expect(mockQuery.mock.calls[1][0]).toMatch(/INSERT INTO support_conversation_messages/);
    expect(mockQuery.mock.calls[2][0]).toMatch(/UPDATE support_conversations/);
    expect(SupportRoutingService.routeTicket).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Need help',
      category: 'technical',
      priority: 'normal',
    }));
  });

  test('agent routing persists an assignment history row with the conversation claim', async () => {
    jest.spyOn(SupportRoutingService, 'routeTicket').mockResolvedValue({
      routedTo: 'agent',
      confidence: 0.9,
      agentId: 'agent-1',
      agent: { id: 'agent-1', first_name: 'Ava', last_name: 'Agent', email: 'ava@example.com' },
    });
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'ticket-1', created_at: '2026-09-10T12:00:00.000Z' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'message-1' }] })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [{ id: 'ticket-1' }], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [], rowCount: 1 })
      .mockResolvedValueOnce({ rows: [] });

    const res = responseDouble();
    await supportRoutingController.createConversation({
      user: { id: 'customer-1' },
      params: { businessId: 42 },
      body: { message: 'Need an agent', category: 'technical', priority: 'normal' },
    }, res);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ ticketId: 'ticket-1', routedTo: 'agent' }));
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO conversation_assignments/.test(sql))).toBe(true);
  });

  test('recovers a retried routing conversation before creating another message or route', async () => {
    const clientRequestId = '44444444-4444-4444-8444-444444444444';
    mockQuery
      .mockResolvedValueOnce({ rows: [], rowCount: 0 })
      .mockResolvedValueOnce({ rows: [{ id: 'ticket-1', status: 'waiting_for_agent', agent_id: null }], rowCount: 1 });

    const res = responseDouble();
    await supportRoutingController.createConversation({
      get: (header) => header === 'Idempotency-Key' ? clientRequestId : null,
      user: { id: 'customer-1' },
      params: { businessId: 42 },
      body: { message: 'Need help', category: 'technical', priority: 'normal' },
    }, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      ticketId: 'ticket-1',
      routedTo: 'queue',
      resumed: true,
      idempotent: true,
    });
    expect(SupportRoutingService.routeTicket).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO support_conversation_messages/.test(sql))).toBe(false);
  });
});
