'use strict';

/**
 * Slice I (items 83-85, 90): mocked unit tests for the server-persisted
 * message display prefs, per-conversation translate prefs, and attachment
 * alt-text passthrough. No real database is touched here; the DB leg lives
 * in messageDisplayPrefs.db.test.js.
 *
 * Run with:
 *   npx jest __tests__/messageDisplayPrefs.test.js
 */

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const prefsCtrl = require('../controllers/messageDisplayPrefsController');
const { normalizeMessageAttachments } = require('../controllers/messageController');

const CONV_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: USER_ID };
    next();
  });
  app.get('/messages/display-prefs', prefsCtrl.getDisplayPrefs);
  app.put('/messages/display-prefs', prefsCtrl.putDisplayPrefs);
  app.get('/messages/conversations/:conversationId/translate-prefs', prefsCtrl.getTranslatePrefs);
  app.put('/messages/conversations/:conversationId/translate-prefs', prefsCtrl.putTranslatePrefs);
  return app;
}

beforeEach(() => {
  resetMocks();
});

describe('GET /messages/display-prefs (item 83)', () => {
  test('returns defaults when the user has no saved row', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await request(buildApp()).get('/messages/display-prefs');
    expect(res.status).toBe(200);
    expect(res.body.prefs).toEqual({
      largerText: false,
      highContrastBubbles: false,
      reducedMotion: false,
    });
  });

  test('returns the saved row', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ larger_text: true, high_contrast_bubbles: false, reduced_motion: true }],
    });
    const res = await request(buildApp()).get('/messages/display-prefs');
    expect(res.status).toBe(200);
    expect(res.body.prefs).toEqual({
      largerText: true,
      highContrastBubbles: false,
      reducedMotion: true,
    });
  });
});

describe('PUT /messages/display-prefs (item 83)', () => {
  test('upserts the prefs and returns them', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ larger_text: true, high_contrast_bubbles: true, reduced_motion: false }],
    });
    const res = await request(buildApp())
      .put('/messages/display-prefs')
      .send({ largerText: true, highContrastBubbles: true, reducedMotion: false });
    expect(res.status).toBe(200);
    expect(res.body.prefs).toEqual({
      largerText: true,
      highContrastBubbles: true,
      reducedMotion: false,
    });
    expect(mockQuery).toHaveBeenCalledWith(expect.stringContaining('ON CONFLICT (user_id)'), [
      USER_ID, true, true, false,
    ]);
  });

  test('coerces non-boolean values to false instead of storing them', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ larger_text: false, high_contrast_bubbles: false, reduced_motion: false }],
    });
    const res = await request(buildApp())
      .put('/messages/display-prefs')
      .send({ largerText: 'yes', highContrastBubbles: 1 });
    expect(res.status).toBe(200);
    expect(res.body.prefs.largerText).toBe(false);
    expect(res.body.prefs.highContrastBubbles).toBe(false);
  });
});

describe('translate prefs (items 84-85)', () => {
  test('GET rejects a non-UUID conversation id', async () => {
    const res = await request(buildApp()).get('/messages/conversations/not-a-uuid/translate-prefs');
    expect(res.status).toBe(400);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('GET returns 403 for a non-participant', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await request(buildApp()).get(`/messages/conversations/${CONV_ID}/translate-prefs`);
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('Access denied');
  });

  test('GET returns defaults for a participant with no saved row', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
      .mockResolvedValueOnce({ rows: [] });
    const res = await request(buildApp()).get(`/messages/conversations/${CONV_ID}/translate-prefs`);
    expect(res.status).toBe(200);
    expect(res.body.prefs).toEqual({ targetLanguage: 'auto', translateAll: false });
  });

  test('PUT rejects an unsupported target language', async () => {
    const res = await request(buildApp())
      .put(`/messages/conversations/${CONV_ID}/translate-prefs`)
      .send({ targetLanguage: 'xx', translateAll: true });
    expect(res.status).toBe(400);
    expect(res.body.validLanguages).toContain('ar');
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('PUT returns 403 for a non-participant and never writes', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await request(buildApp())
      .put(`/messages/conversations/${CONV_ID}/translate-prefs`)
      .send({ targetLanguage: 'ar', translateAll: true });
    expect(res.status).toBe(403);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  test('PUT upserts the per-conversation prefs for a participant', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] })
      .mockResolvedValueOnce({ rows: [{ target_language: 'ar', translate_all: true }] });
    const res = await request(buildApp())
      .put(`/messages/conversations/${CONV_ID}/translate-prefs`)
      .send({ targetLanguage: 'ar', translateAll: true });
    expect(res.status).toBe(200);
    expect(res.body.prefs).toEqual({ targetLanguage: 'ar', translateAll: true });
    expect(mockQuery.mock.calls[1][0]).toContain('ON CONFLICT (user_id, conversation_id)');
    expect(mockQuery.mock.calls[1][1]).toEqual([USER_ID, CONV_ID, 'ar', true]);
  });
});

describe('normalizeMessageAttachments alt text (item 90)', () => {
  test('preserves altText on image attachments and caps it at 200 characters', () => {
    const [att] = normalizeMessageAttachments([
      { url: 'https://x/pipe.jpg', type: 'image/jpeg', filename: 'pipe.jpg', altText: 'A leaking pipe under the sink' },
    ]);
    expect(att.altText).toBe('A leaking pipe under the sink');
    const [long] = normalizeMessageAttachments([
      { url: 'https://x/pipe.jpg', type: 'image/jpeg', altText: 'z'.repeat(300) },
    ]);
    expect(long.altText).toHaveLength(200);
  });

  test('omits altText when none is supplied and strips it from non-image payloads unchanged', () => {
    const [att] = normalizeMessageAttachments([
      { url: 'https://x/doc.pdf', type: 'application/pdf', filename: 'doc.pdf' },
    ]);
    expect('altText' in att).toBe(false);
    const [blank] = normalizeMessageAttachments([
      { url: 'https://x/pipe.jpg', type: 'image/jpeg', altText: '   ' },
    ]);
    expect('altText' in blank).toBe(false);
  });
});
