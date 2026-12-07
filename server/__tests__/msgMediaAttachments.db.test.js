'use strict';

/**
 * Slice D (message-page build, items 32, 36, 39, 40): DB-backed coverage.
 * Runs only with STATEMENT_TEST_DATABASE_URL pointing at the disposable
 * local credit_statement_test database (see msgbuild db-ready + db-lock
 * protocol). Fixtures use random UUIDs and are deleted in afterAll.
 */

jest.unmock('pg');
jest.unmock('../utils/transaction');
const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');

const database = disposableDatabaseOptIn('STATEMENT_TEST_DATABASE_URL');
if (database) process.env.DATABASE_URL = database;
const describeDatabase = database ? describe : describe.skip;

jest.mock('../utils/storage', () => ({
  uploadFile: jest.fn(),
  getSignedDownloadUrl: jest.fn(async (key) => `https://signed.test/${String(key).split('/').pop()}`),
  deleteFile: jest.fn(),
  normalizeStorageKey: jest.fn((key) => String(key || '').trim()),
  getObjectStream: jest.fn(),
}));

jest.mock('../services/jobCrewMessaging', () => ({
  canCrewMessageJob: jest.fn(),
  isCrewMessengerForJobConversation: jest.fn().mockResolvedValue(false),
}));

const crypto = require('crypto');
const controller = require('../controllers/messageController');
const { recordScan } = require('../services/msgMediaScanRecord');

jest.setTimeout(120000);

describeDatabase('msg media attachments (slice D)', () => {
  let pool;
  let customerId;
  let helperId;
  let conversationId;
  let messageIds = [];

  async function makeUser(role) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified)
       VALUES ($1, $2, 'x', 'Media', 'SliceD', $3, true)`,
      [id, `msgmedia-${id}@example.invalid`, role],
    );
    return id;
  }

  beforeAll(async () => {
    pool = require('../db');
    customerId = await makeUser('customer');
    helperId = await makeUser('helper');
    const { rows: [conv] } = await pool.query(
      `INSERT INTO conversations (customer_id, helper_id, job_id, status)
       VALUES ($1, $2, NULL, 'active') RETURNING id`,
      [customerId, helperId],
    );
    conversationId = conv.id;

    const photo = {
      url: 'https://signed.test/before.jpg',
      key: `chat-attachments/c-${conversationId}/before.jpg`,
      type: 'image/jpeg',
      filename: 'before.jpg',
      size: 2048,
      caption: 'Before the fix',
    };
    const quote = {
      url: 'https://signed.test/quote.pdf',
      key: `chat-attachments/c-${conversationId}/quote.pdf`,
      type: 'application/pdf',
      filename: 'quote.pdf',
      size: 512000,
      caption: null,
    };
    const clip = {
      url: 'https://signed.test/clip.mp4',
      key: `chat-attachments/c-${conversationId}/clip.mp4`,
      type: 'video/mp4',
      filename: 'clip.mp4',
      size: 9000000,
      caption: null,
    };
    const { rows: [m1] } = await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, content, message_type, attachments, created_at)
       VALUES ($1, $2, 'Photos attached', 'attachment', $3::jsonb, NOW() - interval '10 minutes') RETURNING id`,
      [conversationId, customerId, JSON.stringify([photo, quote])],
    );
    const { rows: [m2] } = await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, content, message_type, attachments, created_at)
       VALUES ($1, $2, 'Video of the leak', 'attachment', $3::jsonb, NOW()) RETURNING id`,
      [conversationId, helperId, JSON.stringify([clip])],
    );
    messageIds = [m1.id, m2.id];
  });

  afterAll(async () => {
    if (pool) {
      await pool.query('DELETE FROM messages WHERE id = ANY($1::uuid[])', [messageIds]).catch(() => {});
      await pool.query('DELETE FROM conversations WHERE id = $1', [conversationId]).catch(() => {});
      await pool.query('DELETE FROM msg_media_scan_records WHERE conversation_id = $1', [String(conversationId)]).catch(() => {});
      await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[customerId, helperId].filter(Boolean)]).catch(() => {});
      await pool.end?.();
    }
  });

  test('migration 20261207143000 created msg_media_scan_records', async () => {
    const { rows } = await pool.query(
      `SELECT column_name, data_type FROM information_schema.columns
       WHERE table_name = 'msg_media_scan_records'`,
    );
    const columns = Object.fromEntries(rows.map((r) => [r.column_name, r.data_type]));
    expect(columns).toMatchObject({
      conversation_id: 'text',
      filename: 'text',
      provider: 'text',
      clean: 'boolean',
    });
    const { rows: indexes } = await pool.query(
      `SELECT indexname FROM pg_indexes WHERE tablename = 'msg_media_scan_records'`,
    );
    expect(indexes.map((r) => r.indexname)).toContain('idx_msg_media_scan_records_conversation');
  });

  test('recordScan persists a clean verdict that reads back', async () => {
    const id = await recordScan(pool, {
      conversationId: String(conversationId),
      filename: 'before.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 2048,
      provider: 'static',
      clean: true,
      signature: null,
    });
    expect(id).toBeTruthy();
    const { rows } = await pool.query(
      'SELECT * FROM msg_media_scan_records WHERE id = $1',
      [id],
    );
    expect(rows[0]).toMatchObject({
      conversation_id: String(conversationId),
      filename: 'before.jpg',
      mime_type: 'image/jpeg',
      size_bytes: '2048',
      provider: 'static',
      clean: true,
    });
  });

  test('stored attachments round-trip size and caption through Postgres', async () => {
    const { rows } = await pool.query(
      `SELECT attachments FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC`,
      [conversationId],
    );
    expect(rows).toHaveLength(2);
    const [first, second] = rows.map((r) => r.attachments);
    expect(first[0]).toMatchObject({ filename: 'before.jpg', size: 2048, caption: 'Before the fix' });
    expect(first[1]).toMatchObject({ filename: 'quote.pdf', size: 512000 });
    expect(second[0]).toMatchObject({ filename: 'clip.mp4', size: 9000000 });
  });

  test('listConversationAttachments serves the stored files with kinds', async () => {
    const req = { user: { id: customerId }, params: { conversationId }, query: {} };
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    const next = jest.fn();
    await controller.listConversationAttachments(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledTimes(1);
    const body = res.json.mock.calls[0][0];
    expect(body.total).toBe(3);
    // Newest first: the video message (NOW()) precedes the photo message.
    expect(body.attachments.map((a) => a.kind)).toEqual(['video', 'image', 'pdf']);
    const photoItem = body.attachments.find((a) => a.filename === 'before.jpg');
    expect(photoItem).toMatchObject({ filename: 'before.jpg', size: 2048, caption: 'Before the fix' });
    expect(photoItem.url).toContain('https://signed.test/before.jpg');
  });

  test('listConversationAttachments enforces the type filter in the database', async () => {
    const req = { user: { id: helperId }, params: { conversationId }, query: { type: 'pdf' } };
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    await controller.listConversationAttachments(req, res, jest.fn());
    const body = res.json.mock.calls[0][0];
    expect(body.total).toBe(1);
    expect(body.attachments[0].filename).toBe('quote.pdf');
  });
});
