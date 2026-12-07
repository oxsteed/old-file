'use strict';

jest.mock('../utils/storage', () => {
  const actual = jest.requireActual('../utils/storage');
  return {
    uploadFile: jest.fn(),
    getSignedDownloadUrl: jest.fn().mockResolvedValue('https://signed.example/fresh?sig=abc'),
    normalizeStorageKey: actual.normalizeStorageKey,
  };
});

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const messageController = require('../controllers/messageController');
const socketService = require('../services/socketService');

socketService.broadcastToConversation = jest.fn();

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: 'customer-1', first_name: 'Customer', last_name: 'One' };
    next();
  });
  app.get('/api/messages/conversations/:conversationId/gallery', messageController.getThreadGallery);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.message, code: error.code });
  });
  return app;
}

const convRow = { id: 'conv-1' };

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('getThreadGallery (slice B item 20)', () => {
  test('splits media, files and links and keeps the source message id', async () => {
    const rows = [
      {
        id: 'msg-1', content: 'See the plan at https://example.com/plan and https://example.com/plan again.',
        attachments: [
          { url: 'https://old.example.com/chat/photo.jpg', key: 'chat-attachments/photo.jpg', type: 'image/jpeg', filename: 'photo.jpg' },
          { url: 'https://old.example.com/chat/quote.pdf', type: 'application/pdf', filename: 'quote.pdf' },
        ],
        created_at: '2026-12-07T09:00:00.000Z',
      },
      {
        id: 'msg-2', content: 'No attachments here, just https://example.com/docs.',
        attachments: [],
        created_at: '2026-12-07T09:05:00.000Z',
      },
    ];
    mockQuery
      .mockResolvedValueOnce({ rows: [convRow] })
      .mockResolvedValueOnce({ rows });

    const res = await request(buildApp()).get('/api/messages/conversations/conv-1/gallery');

    expect(res.status).toBe(200);
    expect(res.body.media).toHaveLength(1);
    expect(res.body.media[0]).toEqual(expect.objectContaining({
      messageId: 'msg-1',
      filename: 'photo.jpg',
    }));
    // Storage keys never leak to the client; keyed URLs are re-signed.
    expect(res.body.media[0].key).toBeUndefined();
    expect(res.body.media[0].url).toBe('https://signed.example/fresh?sig=abc');
    expect(res.body.files).toHaveLength(1);
    expect(res.body.files[0]).toEqual(expect.objectContaining({
      messageId: 'msg-1',
      filename: 'quote.pdf',
    }));
    // The same URL twice in one message is listed once.
    expect(res.body.links).toHaveLength(2);
    expect(res.body.links).toEqual(expect.arrayContaining([
      expect.objectContaining({ url: 'https://example.com/plan', messageId: 'msg-1' }),
      expect.objectContaining({ url: 'https://example.com/docs', messageId: 'msg-2' }),
    ]));
    const select = mockQuery.mock.calls.find(([sql]) => /FROM messages m/.test(sql));
    expect(select[0]).toMatch(/deleted_at IS NULL/);
  });

  test('classifies an image by extension when no mime type is stored', async () => {
    const rows = [{
      id: 'msg-1', content: '', attachments: [{ url: 'https://old.example.com/chat/scan.png', filename: 'scan.png' }],
      created_at: '2026-12-07T09:00:00.000Z',
    }];
    mockQuery
      .mockResolvedValueOnce({ rows: [convRow] })
      .mockResolvedValueOnce({ rows });

    const res = await request(buildApp()).get('/api/messages/conversations/conv-1/gallery');

    expect(res.status).toBe(200);
    expect(res.body.media).toHaveLength(1);
    expect(res.body.files).toHaveLength(0);
  });

  test('returns empty groups for a thread with no shared items', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [convRow] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp()).get('/api/messages/conversations/conv-1/gallery');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ media: [], files: [], links: [] });
  });

  test('returns 403 for a non-participant', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp()).get('/api/messages/conversations/conv-1/gallery');

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('access_denied');
  });
});
