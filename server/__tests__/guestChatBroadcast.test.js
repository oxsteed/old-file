'use strict';

/**
 * Fix 6 (guest-chat spam cannon), Fix 15 (getSession column list),
 * Fix 21 (dead resolveSession guest branch).
 * Dec 1 audit batch (A10): the broadcast gate is session-scoped — a
 * session broadcasts only once THIS session's email is verified by OTP.
 * An email verified on an earlier session proves nothing about this one,
 * so creation never broadcasts; the OTP starts at creation and the verify
 * endpoint broadcasts the stored messages on a fresh verification.
 *
 * - POST /api/guest-chat/sessions and follow-up messages must not broadcast
 *   to helpers/admins (or fire push notifications) while this session is
 *   unverified. Sessions stay functional for the guest.
 * - Creation requires a valid guest email and binds an optional
 *   helper/business target (unbound sessions are support-queue sessions).
 * - GET /api/guest-chat/sessions/:sessionId returns an explicit guest-facing
 *   column list, never SELECT *.
 * - resolveSession no longer has a guest branch: only the assigned helper
 *   (authenticated staff) can resolve.
 */

const { mockQuery, resetMocks } = require('./setup');

// chatTransactionService runs real transactions against the mocked pg pool;
// run the operation inline against mockQuery so tests queue mocks linearly.
jest.mock('../services/chatTransactionService', () => ({
  withChatTransaction: jest.fn((operation) => operation({
    query: (...args) => mockQuery(...args),
    release: jest.fn(),
  })),
  updateSessionStatus: jest.fn().mockResolvedValue({}),
  logChatEvent: jest.fn().mockResolvedValue({}),
  queueMessageIfTransitioning: jest.fn().mockResolvedValue(false),
  drainMessageQueue: jest.fn().mockResolvedValue([]),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../utils/logger', () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn() }));
jest.mock('../services/guestProfileChatVerification', () => {
  const actual = jest.requireActual('../services/guestProfileChatVerification');
  return {
    ...actual,
    sendVerificationCode: jest.fn().mockResolvedValue({}),
    resolveHelperTargets: jest.fn(async ({ helperId, businessId }) => ({
      resolvedHelperId: helperId || null,
      resolvedBusinessId: businessId ? parseInt(businessId, 10) || null : null,
    })),
    assertGuestContactAllowed: jest.fn().mockResolvedValue(undefined),
  };
});

const guestChatController = require('../controllers/guestChatController');
const socketService = require('../services/socketService');
const { sendNotification } = require('../services/notificationService');
const guestProfileVerify = require('../services/guestProfileChatVerification');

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

describe('guest-chat broadcast gate (this session must be verified)', () => {
  test('createGuestSession does not broadcast for an unverified email', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'session-1' }] }) // session insert
      .mockResolvedValueOnce({ rows: [{ id: 'msg-1' }] }); // message insert

    const req = {
      body: { guestName: 'Guest', guestEmail: 'new@example.com', message: 'Hello?' },
    };
    const res = responseDouble();

    await guestChatController.createGuestSession(req, res, jest.fn());

    // The endpoint still works for the guest (older clients unaffected)...
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      status: 'waiting_for_helper',
      verificationRequired: true,
      verificationEmailSent: true,
    }));
    // ...but nothing is broadcast to helpers/admins, and the OTP for this
    // session is started instead.
    expect(socketService.broadcastNewGuestSession).not.toHaveBeenCalled();
    expect(guestProfileVerify.sendVerificationCode).toHaveBeenCalledWith(
      expect.any(String), 'new@example.com', 'Guest', expect.anything(), 'en'
    );
  });

  test('createGuestSession never broadcasts at creation, even for a previously verified email', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'session-9' }] }) // session insert
      .mockResolvedValueOnce({ rows: [{ id: 'msg-9' }] }); // message insert

    const req = {
      body: { guestName: 'Guest', guestEmail: 'verified@example.com', message: 'Hello?' },
    };
    const res = responseDouble();

    await guestChatController.createGuestSession(req, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(201);
    // A verification on an earlier session proves nothing about this one.
    expect(socketService.broadcastNewGuestSession).not.toHaveBeenCalled();
    expect(guestProfileVerify.sendVerificationCode).toHaveBeenCalled();
  });

  test('createGuestSession rejects a missing or malformed guest email', async () => {
    for (const guestEmail of [undefined, '', 'not-an-email']) {
      resetMocks();
      jest.clearAllMocks();
      const req = { body: { guestName: 'Guest', guestEmail, message: 'Hello?' } };
      const res = responseDouble();
      const next = jest.fn();
      await guestChatController.createGuestSession(req, res, next);
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
      expect(mockQuery).not.toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    }
  });

  test('createGuestSession binds a supplied helper target', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'session-2' }] }) // session insert
      .mockResolvedValueOnce({ rows: [{ id: 'msg-2' }] }); // message insert

    const req = {
      body: { guestName: 'Guest', guestEmail: 'g@example.com', message: 'Hello?', helperId: 'helper-1' },
    };
    const res = responseDouble();

    await guestChatController.createGuestSession(req, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(201);
    expect(guestProfileVerify.resolveHelperTargets).toHaveBeenCalledWith(
      expect.objectContaining({ helperId: 'helper-1' })
    );
    expect(guestProfileVerify.assertGuestContactAllowed).toHaveBeenCalledWith('helper-1');
    const insertCall = mockQuery.mock.calls[0];
    expect(insertCall[0]).toMatch(/helper_id/);
    expect(insertCall[1][1]).toBe('helper-1');
    expect(insertCall[1][2]).toBeNull();
  });

  test('createGuestSession stores a support-queue session with no helper when no target is given', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'session-3' }] }) // session insert
      .mockResolvedValueOnce({ rows: [{ id: 'msg-3' }] }); // message insert

    const req = {
      body: { guestName: 'Guest', guestEmail: 'g@example.com', message: 'Hello?' },
    };
    const res = responseDouble();

    await guestChatController.createGuestSession(req, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(201);
    expect(guestProfileVerify.resolveHelperTargets).not.toHaveBeenCalled();
    const insertCall = mockQuery.mock.calls[0];
    expect(insertCall[1][1]).toBeNull();
    expect(insertCall[1][2]).toBeNull();
  });

  test('sendGuestMessage stores the message but stays silent for this unverified session', async () => {
    const token = guestChatController.createGuestToken('session-1');
    mockQuery
      .mockResolvedValueOnce({ rows: [{ // session lock
        session_status: 'waiting_for_helper',
        guest_name: 'Guest',
        guest_email: 'new@example.com',
        helper_id: 'helper-1',
      }] })
      .mockResolvedValueOnce({ rows: [{ id: 'msg-2' }] }) // message insert
      .mockResolvedValueOnce({ rows: [] }) // activity update
      .mockResolvedValueOnce({ rows: [] }); // verification check: not verified

    const req = {
      params: { sessionId: 'session-1' },
      headers: { authorization: `Guest ${token}` },
      body: { message: 'Still there?' },
    };
    const res = responseDouble();

    await guestChatController.sendGuestMessage(req, res, jest.fn());

    // Stored and acknowledged...
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ messageId: 'msg-2' }));
    // ...but no broadcast and no push notification.
    expect(socketService.broadcastGuestChatMessage).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  test('sendGuestMessage broadcasts and pushes once this session is verified', async () => {
    const token = guestChatController.createGuestToken('session-1');
    mockQuery
      .mockResolvedValueOnce({ rows: [{ // session lock
        session_status: 'waiting_for_helper',
        guest_name: 'Guest',
        guest_email: 'verified@example.com',
        helper_id: 'helper-1',
      }] })
      .mockResolvedValueOnce({ rows: [{ id: 'msg-3' }] }) // message insert
      .mockResolvedValueOnce({ rows: [] }) // activity update
      .mockResolvedValueOnce({ rows: [{ '1': 1 }] }) // verification check: verified
      .mockResolvedValueOnce({rows:[{level:'all',email_digest:false,muted:false}]});

    const req = {
      params: { sessionId: 'session-1' },
      headers: { authorization: `Guest ${token}` },
      body: { message: 'Thanks!' },
    };
    const res = responseDouble();

    await guestChatController.sendGuestMessage(req, res, jest.fn());

    expect(socketService.broadcastGuestChatMessage).toHaveBeenCalledWith(
      'session-1',
      expect.objectContaining({ messageId: 'msg-3' })
    );
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'helper-1',
      type: 'new_message',
    }));
  });
});

describe('getSession column allowlist', () => {
  test('returns an explicit guest-facing column list, never SELECT *', async () => {
    const token = guestChatController.createGuestToken('session-1');
    mockQuery
      .mockResolvedValueOnce({ rows: [{
        id: 'session-1',
        guest_name: 'Guest',
        guest_email: 'g@example.com',
        session_status: 'waiting_for_helper',
        message: 'Hello?',
        verification_status: 'unverified',
        created_at: '2026-10-03T00:00:00.000Z',
      }] })
      .mockResolvedValueOnce({ rows: [] }); // messages

    const req = {
      params: { sessionId: 'session-1' },
      headers: { authorization: `Guest ${token}` },
    };
    const res = responseDouble();

    await guestChatController.getSession(req, res, jest.fn());

    const selectCall = mockQuery.mock.calls.find(([sql]) => /FROM guest_profile_chat_inbound/.test(sql));
    expect(selectCall).toBeDefined();
    expect(selectCall[0]).not.toMatch(/SELECT\s+\*/i);
    for (const column of ['id', 'guest_name', 'guest_email', 'session_status', 'message', 'verification_status', 'created_at']) {
      expect(selectCall[0]).toContain(column);
    }
    for (const internal of ['ai_summary', 'helper_id', 'helper_response_deadline', 'guest_access_token_hash']) {
      expect(selectCall[0]).not.toContain(internal);
    }
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      session: expect.objectContaining({ id: 'session-1' }),
    }));
  });
});

describe('resolveSession ownership', () => {
  test('rejects a user who is not the assigned helper', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{
      session_status: 'helper_assigned',
      helper_id: 'helper-1',
    }] });

    const req = { params: { sessionId: 'session-1' }, user: { id: 'someone-else' }, body: {} };
    const res = responseDouble();
    const next = jest.fn();

    await guestChatController.resolveSession(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
    expect(res.json).not.toHaveBeenCalled();
  });

  test('lets the assigned helper resolve', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{
      session_status: 'helper_assigned',
      helper_id: 'helper-1',
    }] });

    const req = { params: { sessionId: 'session-1' }, user: { id: 'helper-1' }, body: { reason: 'done' } };
    const res = responseDouble();

    await guestChatController.resolveSession(req, res, jest.fn());

    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 'session-1', status: 'resolved' })
    );
    expect(socketService.broadcastGuestSessionUpdate).toHaveBeenCalledWith(
      'session-1',
      expect.objectContaining({ status: 'resolved' })
    );
  });
});
