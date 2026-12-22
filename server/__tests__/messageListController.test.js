'use strict';

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../utils/conversationAccess', () => ({ verifyConversationAccess: jest.fn() }));
jest.mock('../services/socketService', () => ({
  broadcastToConversation: jest.fn(),
  broadcastToUser: jest.fn(),
}));

const express = require('express');
const request = require('supertest');
const db = require('../db');
const { verifyConversationAccess } = require('../utils/conversationAccess');
const socketService = require('../services/socketService');
const messageListController = require('../controllers/messageListController');

const CONV_ID = '11111111-1111-4111-8111-111111111111';
const GUEST_ID = '22222222-2222-4222-8222-222222222222';
const USER_ID = '33333333-3333-4333-8333-333333333333';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: USER_ID };
    next();
  });
  app.post('/api/messages/conversations/:conversationId/pin', messageListController.pinConversation);
  app.delete('/api/messages/conversations/:conversationId/pin', messageListController.unpinConversation);
  app.post('/api/messages/conversations/:conversationId/mute', messageListController.muteConversation);
  app.delete('/api/messages/conversations/:conversationId/mute', messageListController.unmuteConversation);
  app.post('/api/messages/conversations/:conversationId/read', messageListController.markConversationRead);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.message, code: error.code });
  });
  return app;
}

beforeEach(() => {
  jest.clearAllMocks();
  verifyConversationAccess.mockResolvedValue({ id: CONV_ID });
  db.query.mockResolvedValue({ rows: [] });
});

describe('message list triage endpoints (slice A)', () => {
  test('pin inserts a per-user pin and returns pinned state', async () => {
    const res = await request(buildApp()).post(`/api/messages/conversations/${CONV_ID}/pin`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pinned: true, conversationId: CONV_ID });
    expect(verifyConversationAccess).toHaveBeenCalledWith(CONV_ID, USER_ID);
    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO conversation_pins'),
      [USER_ID, CONV_ID]
    );
    // D-2464: other sessions of the same user reconcile triage state.
    expect(socketService.broadcastToUser).toHaveBeenCalledWith(
      USER_ID,
      'conversation:list_flag_updated',
      { conversationId: CONV_ID, flag: 'pinned', value: true }
    );
  });

  test('unpin deletes the pin', async () => {
    const res = await request(buildApp()).delete(`/api/messages/conversations/${CONV_ID}/pin`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pinned: false, conversationId: CONV_ID });
    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('DELETE FROM conversation_pins'),
      [USER_ID, CONV_ID]
    );
  });

  test('mute and unmute write to conversation_mutes', async () => {
    const muted = await request(buildApp()).post(`/api/messages/conversations/${CONV_ID}/mute`);
    expect(muted.status).toBe(200);
    expect(muted.body).toEqual({ muted: true, conversationId: CONV_ID });
    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO conversation_mutes'),
      [USER_ID, CONV_ID]
    );
    const unmuted = await request(buildApp()).delete(`/api/messages/conversations/${CONV_ID}/mute`);
    expect(unmuted.status).toBe(200);
    expect(unmuted.body).toEqual({ muted: false, conversationId: CONV_ID });
  });

  test('malformed conversation ids are rejected', async () => {
    const res = await request(buildApp()).post('/api/messages/conversations/not-a-uuid/pin');
    expect(res.status).toBe(400);
    expect(verifyConversationAccess).not.toHaveBeenCalled();
  });

  test('non-participants get 403 on pin', async () => {
    const err = new Error('Access denied');
    err.status = 403;
    verifyConversationAccess.mockRejectedValue(err);
    const res = await request(buildApp()).post(`/api/messages/conversations/${CONV_ID}/pin`);
    expect(res.status).toBe(403);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('mark-read updates inbound messages and broadcasts when any were read', async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: 'm1' }, { id: 'm2' }] });
    const res = await request(buildApp()).post(`/api/messages/conversations/${CONV_ID}/read`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ markedRead: 2, conversationId: CONV_ID });
    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE messages'),
      [CONV_ID, USER_ID]
    );
    expect(socketService.broadcastToConversation).toHaveBeenCalledWith(
      CONV_ID,
      'messages:read',
      expect.objectContaining({ conversationId: CONV_ID, readBy: USER_ID })
    );
  });

  test('mark-read with nothing unread does not broadcast', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(buildApp()).post(`/api/messages/conversations/${CONV_ID}/read`);
    expect(res.status).toBe(200);
    expect(res.body.markedRead).toBe(0);
    expect(socketService.broadcastToConversation).not.toHaveBeenCalled();
  });

  test('guest keys pin through the guest inquiry access check', async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: GUEST_ID, helper_id: USER_ID, business_id: null }],
    });
    const res = await request(buildApp()).post(`/api/messages/conversations/guest-${GUEST_ID}/pin`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pinned: true, conversationId: `guest-${GUEST_ID}` });
    expect(verifyConversationAccess).not.toHaveBeenCalled();
    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO conversation_pins'),
      [USER_ID, `guest-${GUEST_ID}`]
    );
  });

  test('guest pin by a stranger is forbidden', async () => {
    db.query.mockResolvedValueOnce({
      rows: [{ id: GUEST_ID, helper_id: 'someone-else', business_id: null }],
    });
    // D-2481: canonical access denies, then existence check keeps 403 vs 404.
    db.query.mockResolvedValueOnce({ rows: [{ id: GUEST_ID }] });
    const res = await request(buildApp()).post(`/api/messages/conversations/guest-${GUEST_ID}/pin`);
    expect(res.status).toBe(403);
  });

  test('guest pin for a missing inquiry is 404', async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    const res = await request(buildApp()).post(`/api/messages/conversations/guest-${GUEST_ID}/pin`);
    expect(res.status).toBe(404);
  });
});
