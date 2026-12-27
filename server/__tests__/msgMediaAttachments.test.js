'use strict';

/**
 * Slice D (message-page build, items 32, 36, 39, 40): mocked unit tests for
 * the media attachment surface. DB-backed coverage lives in
 * msgMediaAttachments.db.test.js.
 */

const { PassThrough, Readable } = require('stream');

jest.mock('../utils/storage', () => ({
  uploadFile: jest.fn(),
  getSignedDownloadUrl: jest.fn(),
  deleteFile: jest.fn(),
  normalizeStorageKey: jest.fn((key) => String(key || '').trim()),
  getObjectStream: jest.fn(),
}));

jest.mock('../services/chatThreadAccess', () => ({
  // Keep the shared SQL predicate real; only route membership calls are stubbed.
  conversationParticipantSql: jest.requireActual('../services/chatThreadAccess').conversationParticipantSql,
  assertConversationParticipant: jest.fn(),
  assertGuestInquiryAccess: jest.fn(),
  resolveGuestFromRequest: jest.fn(),
  isProviderOnConversation: jest.fn(),
  isCustomerOnConversation: jest.fn(),
  bookingSiteContactClause: jest.fn(() => ''),
}));

jest.mock('../services/jobCrewMessaging', () => ({
  canCrewMessageJob: jest.fn(),
  isCrewMessengerForJobConversation: jest.fn().mockResolvedValue(false),
}));

const { mockQuery, resetMocks } = require('./setup');
const controller = require('../controllers/messageController');
const storage = require('../utils/storage');
const { msgMediaKind } = require('../utils/msgMediaKind');
const { recordScan } = require('../services/msgMediaScanRecord');
const validateFileUpload = require('../middleware/validateFileUpload');
const { fileTypeFromBuffer } = require('file-type');

const CONVERSATION_ID = '10000000-0000-4000-8000-000000000001';
const USER_ID = '10000000-0000-4000-8000-000000000002';

function mockRes() {
  const res = {
    status: jest.fn().mockReturnThis(),
    json: jest.fn().mockReturnThis(),
    setHeader: jest.fn(),
    set: jest.fn(),
  };
  return res;
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  delete process.env.FILE_SCAN_REQUIRE_MALWARE;
  delete process.env.REQUIRE_MALWARE_SCAN;
  delete process.env.CLAMAV_HOST;
});

describe('normalizeMessageAttachments (items 32, 39)', () => {
  test('keeps size and caption on the stored attachment', () => {
    const out = controller.normalizeMessageAttachments([
      {
        url: 'https://example.test/a.jpg',
        key: `chat-attachments/c-${CONVERSATION_ID}/a.jpg`,
        type: 'image/jpeg',
        filename: 'a.jpg',
        size: 123456,
        caption: 'The sink before the fix',
      },
    ], { conversationId: CONVERSATION_ID });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      url: 'https://example.test/a.jpg',
      type: 'image/jpeg',
      filename: 'a.jpg',
      size: 123456,
      caption: 'The sink before the fix',
    });
  });

  test('legacy attachments without size or caption read null', () => {
    const out = controller.normalizeMessageAttachments([
      { url: 'https://example.test/a.pdf', type: 'application/pdf', filename: 'a.pdf' },
    ], { conversationId: CONVERSATION_ID });
    expect(out[0].size).toBeNull();
    expect(out[0].caption).toBeNull();
  });

  test('caption is trimmed and clamped to 500 characters; bad sizes drop', () => {
    const out = controller.normalizeMessageAttachments([
      { url: 'https://example.test/a.jpg', caption: `  ${'x'.repeat(600)}  `, size: 'not-a-number' },
    ], { conversationId: CONVERSATION_ID });
    expect(out[0].caption).toHaveLength(500);
    expect(out[0].size).toBeNull();
  });

  test('a key minted for another conversation is refused', () => {
    expect(() => controller.normalizeMessageAttachments([
      { url: 'https://example.test/a.jpg', key: 'chat-attachments/c-someone-else/a.jpg' },
    ], { conversationId: CONVERSATION_ID })).toThrow(/not issued for this conversation/);
  });

  test('non-array input and empty urls produce no attachments', () => {
    expect(controller.normalizeMessageAttachments(null)).toEqual([]);
    expect(controller.normalizeMessageAttachments([{ url: '   ' }])).toEqual([]);
  });
});

describe('msgMediaKind (item 36)', () => {
  test.each([
    ['image/jpeg', 'a.jpg', 'image'],
    ['video/mp4', 'clip.mp4', 'video'],
    [null, 'clip.MOV', 'video'],
    ['application/pdf', 'doc.pdf', 'pdf'],
    [null, 'report.docx', 'document'],
    ['application/zip', 'a.zip', 'other'],
    [null, null, 'other'],
  ])('(%s, %s) -> %s', (type, filename, expected) => {
    expect(msgMediaKind(type, filename)).toBe(expected);
  });
});

describe('validateFileUpload scan codes (item 40)', () => {
  // The global setup mocks file-type to always report image/jpeg, so each
  // test pins the detection it needs; the real fileScanService runs, which
  // is what proves the EICAR / static / fail-closed behavior end to end.
  const runMiddleware = (file) => new Promise((resolve) => {
    const req = { file, user: { id: USER_ID } };
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn((body) => resolve({ status: res.status.mock.calls[0][0], body })),
    };
    const next = () => resolve({ next: true });
    validateFileUpload(req, res, next);
  });

  const gifBuffer = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3b]);

  test('EICAR test signature is rejected with attachment_virus_detected', async () => {
    fileTypeFromBuffer.mockResolvedValueOnce(undefined);
    const eicar = Buffer.from(
      'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
      'ascii',
    );
    const result = await runMiddleware({
      buffer: eicar,
      originalname: 'eicar.txt',
      mimetype: 'text/plain',
      size: eicar.length,
    });
    expect(result.status).toBe(400);
    expect(result.body.code).toBe('attachment_virus_detected');
  });

  test('a clean GIF passes validation and reaches next()', async () => {
    fileTypeFromBuffer.mockResolvedValueOnce({ mime: 'image/gif', ext: 'gif' });
    const result = await runMiddleware({
      buffer: gifBuffer,
      originalname: 'pixel.gif',
      mimetype: 'image/gif',
      size: gifBuffer.length,
    });
    expect(result.next).toBe(true);
  });

  test('MIME mismatch is rejected with attachment_type_mismatch', async () => {
    fileTypeFromBuffer.mockResolvedValueOnce({ mime: 'image/gif', ext: 'gif' });
    const result = await runMiddleware({
      buffer: gifBuffer,
      originalname: 'pixel.gif',
      mimetype: 'image/jpeg',
      size: gifBuffer.length,
    });
    expect(result.status).toBe(400);
    expect(result.body.code).toBe('attachment_type_mismatch');
  });

  test('an executable is rejected with attachment_blocked_type', async () => {
    fileTypeFromBuffer.mockResolvedValueOnce({ mime: 'application/x-msdownload', ext: 'exe' });
    const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00]);
    const result = await runMiddleware({
      buffer: exe,
      originalname: 'setup.exe',
      mimetype: 'application/x-msdownload',
      size: exe.length,
    });
    expect(result.status).toBe(400);
    expect(result.body.code).toBe('attachment_blocked_type');
  });

  test('FILE_SCAN_REQUIRE_MALWARE with no scanner fails closed with 503', async () => {
    process.env.FILE_SCAN_REQUIRE_MALWARE = 'true';
    fileTypeFromBuffer.mockResolvedValueOnce({ mime: 'image/gif', ext: 'gif' });
    const result = await runMiddleware({
      buffer: gifBuffer,
      originalname: 'pixel.gif',
      mimetype: 'image/gif',
      size: gifBuffer.length,
    });
    expect(result.status).toBe(503);
    expect(result.body.code).toBe('attachment_scan_unavailable');
  });
});

describe('recordScan (item 40)', () => {
  test('inserts the verdict and returns the row id', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 'scan-1' }] });
    const id = await recordScan({ query: mockQuery }, {
      conversationId: CONVERSATION_ID,
      filename: 'a.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 42,
      provider: 'static',
      clean: true,
      signature: null,
    });
    expect(id).toBe('scan-1');
    expect(mockQuery.mock.calls[0][0]).toContain('msg_media_scan_records');
  });

  test('a record failure never throws', async () => {
    mockQuery.mockRejectedValueOnce(new Error('db down'));
    await expect(recordScan({ query: mockQuery }, {
      conversationId: CONVERSATION_ID,
      filename: 'a.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 42,
      provider: 'static',
      clean: true,
      signature: null,
    })).resolves.toBeNull();
  });

  test('missing required fields skip the insert', async () => {
    await expect(recordScan({ query: mockQuery }, {
      conversationId: null, filename: 'a.jpg', provider: 'static', clean: true,
    })).resolves.toBeNull();
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe('listConversationAttachments (item 36)', () => {
  const accessRows = [{ customer_id: USER_ID, helper_id: 'other', business_id: null, status: 'active', archived_at: null }];
  const messageRows = [
    {
      message_id: 'msg-1',
      sender_id: USER_ID,
      created_at: '2026-12-07T10:00:00.000Z',
      attachments: [
        { url: 'https://signed.test/photo.jpg', key: `chat-attachments/c-${CONVERSATION_ID}/photo.jpg`, type: 'image/jpeg', filename: 'photo.jpg', size: 2048, caption: 'Before' },
        { url: 'https://signed.test/quote.pdf', key: null, type: 'application/pdf', filename: 'quote.pdf', size: 512000, caption: null },
      ],
    },
    {
      message_id: 'msg-2',
      sender_id: 'other',
      created_at: '2026-12-07T09:00:00.000Z',
      attachments: [
        { url: 'https://signed.test/clip.mp4', key: `chat-attachments/c-${CONVERSATION_ID}/clip.mp4`, type: 'video/mp4', filename: 'clip.mp4', size: 9000000, caption: null },
      ],
    },
  ];

  beforeEach(() => {
    storage.getSignedDownloadUrl.mockImplementation(async (key) => `https://signed.test/${String(key).split('/').pop()}`);
  });

  test('lists every attachment with size, caption and kind, newest first', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: accessRows })
      .mockResolvedValueOnce({ rows: messageRows });
    const req = { user: { id: USER_ID }, params: { conversationId: CONVERSATION_ID }, query: {} };
    const res = mockRes();
    await controller.listConversationAttachments(req, res, jest.fn());
    expect(res.json).toHaveBeenCalledTimes(1);
    const body = res.json.mock.calls[0][0];
    expect(body.total).toBe(3);
    expect(body.attachments[0]).toMatchObject({ filename: 'photo.jpg', size: 2048, caption: 'Before', kind: 'image' });
    expect(body.attachments.map((a) => a.kind)).toEqual(['image', 'pdf', 'video']);
  });

  test('type filter narrows to videos only', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: accessRows })
      .mockResolvedValueOnce({ rows: messageRows });
    const req = { user: { id: USER_ID }, params: { conversationId: CONVERSATION_ID }, query: { type: 'video' } };
    const res = mockRes();
    await controller.listConversationAttachments(req, res, jest.fn());
    const body = res.json.mock.calls[0][0];
    expect(body.total).toBe(1);
    expect(body.attachments[0].filename).toBe('clip.mp4');
  });

  test('search matches filename and caption', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: accessRows })
      .mockResolvedValueOnce({ rows: messageRows });
    const req = { user: { id: USER_ID }, params: { conversationId: CONVERSATION_ID }, query: { q: 'before' } };
    const res = mockRes();
    await controller.listConversationAttachments(req, res, jest.fn());
    expect(res.json.mock.calls[0][0].total).toBe(1);
  });

  test('a non-participant gets 403 through next()', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const req = { user: { id: USER_ID }, params: { conversationId: CONVERSATION_ID }, query: {} };
    const res = mockRes();
    const next = jest.fn();
    await controller.listConversationAttachments(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(next.mock.calls[0][0].status).toBe(403);
    expect(res.json).not.toHaveBeenCalled();
  });
});

describe('downloadConversationAttachments (item 36)', () => {
  const accessRows = [{ customer_id: USER_ID, helper_id: 'other', business_id: null, status: 'active', archived_at: null }];

  test('streams a zip of the keyed attachments and skips keyless ones', async () => {
    const key = `chat-attachments/c-${CONVERSATION_ID}/photo.jpg`;
    mockQuery
      .mockResolvedValueOnce({ rows: accessRows })
      .mockResolvedValueOnce({
        rows: [{
          message_id: 'msg-1',
          sender_id: USER_ID,
          created_at: '2026-12-07T10:00:00.000Z',
          attachments: [
            { url: 'https://signed.test/photo.jpg', key, type: 'image/jpeg', filename: 'photo.jpg', size: 5, caption: null },
            { url: 'https://signed.test/legacy.pdf', key: null, type: 'application/pdf', filename: 'legacy.pdf', size: 5, caption: null },
          ],
        }],
      });
    storage.getObjectStream.mockResolvedValue(Readable.from([Buffer.from('fake-image-bytes')]));

    const req = { user: { id: USER_ID }, params: { conversationId: CONVERSATION_ID } };
    const res = new PassThrough();
    res.setHeader = jest.fn();
    res.status = jest.fn().mockReturnThis();
    res.json = jest.fn();
    const next = jest.fn();
    const done = new Promise((resolve) => res.on('finish', resolve));
    await controller.downloadConversationAttachments(req, res, next);
    await done;
    expect(next).not.toHaveBeenCalled();
    expect(storage.getObjectStream).toHaveBeenCalledTimes(1);
    expect(storage.getObjectStream).toHaveBeenCalledWith(key);
    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'application/zip');
  });

  test('no downloadable files returns 404 with a code', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: accessRows })
      .mockResolvedValueOnce({
        rows: [{
          message_id: 'msg-1',
          sender_id: USER_ID,
          created_at: '2026-12-07T10:00:00.000Z',
          attachments: [{ url: 'data:image/png;base64,xx', key: null, type: 'image/png', filename: 'x.png' }],
        }],
      });
    const req = { user: { id: USER_ID }, params: { conversationId: CONVERSATION_ID } };
    const res = mockRes();
    const next = jest.fn();
    await controller.downloadConversationAttachments(req, res, next);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json.mock.calls[0][0].code).toBe('no_downloadable_attachments');
    expect(next).not.toHaveBeenCalled();
  });
});

describe('uploadAttachment records the scan verdict (item 40)', () => {
  test('a clean static scan is recorded after a successful upload', async () => {
    const key = `chat-attachments/c-${CONVERSATION_ID}/a.jpg`;
    storage.uploadFile.mockResolvedValueOnce(key);
    storage.getSignedDownloadUrl.mockResolvedValueOnce('https://signed.test/a.jpg');
    mockQuery
      .mockResolvedValueOnce({ rows: [{ customer_id: USER_ID, helper_id: 'other', business_id: null, status: 'active', archived_at: null }] })
      .mockResolvedValueOnce({ rows: [{ id: 'scan-1' }] });
    const req = {
      user: { id: USER_ID },
      params: { conversationId: CONVERSATION_ID },
      file: {
        buffer: Buffer.from('fake'),
        originalname: 'a.jpg',
        mimetype: 'image/jpeg',
        size: 4,
        scan: { clean: true, skipped: true, provider: 'static' },
      },
    };
    const res = mockRes();
    await controller.uploadAttachment(req, res);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ key, name: 'a.jpg', size: 4 }));
    const scanCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('msg_media_scan_records'));
    expect(scanCall).toBeDefined();
    expect(scanCall[1]).toEqual([CONVERSATION_ID, 'a.jpg', 'image/jpeg', 4, 'static', true, null]);
  });
});
