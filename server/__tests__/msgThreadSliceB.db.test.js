'use strict';

/**
 * Slice B thread reading (items 11-20) against the real test database:
 * migration columns/tables, first-unread flag + delivered_at stamping,
 * reply-to round trip, star round trip, edit-history round trip, gallery.
 *
 * Runs under the msgbuild DB lock (see the slice receipt): the coordinator's
 * base migration runs first, then this slice's migration is applied, then
 * this suite runs. Fixtures use random UUIDs and are removed in afterAll.
 */

const crypto = require('crypto');

const url = process.env.STATEMENT_TEST_DATABASE_URL || '';
if (url) {
  const target = new URL(url);
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/credit_statement_test') {
    throw new Error('Slice B DB tests require the disposable statement test database');
  }
}

jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const express = require('express');
const request = require('supertest');
// setup.js points DATABASE_URL at a dummy role; the real test database
// comes from STATEMENT_TEST_DATABASE_URL (assigned before db is loaded).
if (url) process.env.DATABASE_URL = url;
const pool = require('../db');
const messageController = require('../controllers/messageController');
const socketService = require('../services/socketService');

socketService.broadcastToConversation = jest.fn();
socketService.broadcastToUser = jest.fn();

const describeDb = url ? describe : describe.skip;
jest.setTimeout(120000);

const users = new Map();
function buildApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const user = users.get(req.get('x-test-user'));
    if (!user) return res.status(401).json({ error: 'Unauthorized' });
    req.user = { ...user };
    return next();
  });
  app.get('/api/messages/conversations/:conversationId', messageController.getMessages);
  app.post('/api/messages/conversations/:conversationId', messageController.sendMessage);
  app.put('/api/messages/conversations/:conversationId/:messageId', messageController.editMessage);
  app.post('/api/messages/conversations/:conversationId/:messageId/star', messageController.starMessage);
  app.delete('/api/messages/conversations/:conversationId/:messageId/star', messageController.unstarMessage);
  app.get('/api/messages/conversations/:conversationId/stars', messageController.listStarredMessages);
  app.get('/api/messages/conversations/:conversationId/:messageId/edit-history', messageController.getEditHistory);
  app.get('/api/messages/conversations/:conversationId/gallery', messageController.getThreadGallery);
  app.use((error, _req, res, _next) => {
    res.status(error.status || 500).json({ error: error.message, code: error.code });
  });
  return app;
}

describeDb('message thread reading (slice B, real database)', () => {
  let customerId;
  let helperId;
  let helper2Id;
  let outsiderId;
  let conversationId;
  let otherConversationId;
  let helperMsg1;
  let helperMsg2;
  let customerMsg1;
  let foreignMsg;

  async function newUser(label) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', 'customer', 'customer', TRUE, TRUE)`,
      [id, `msgb-${label}-${id}@example.invalid`, label],
    );
    users.set(id, { id, first_name: label, last_name: 'Fixture' });
    return id;
  }

  async function newMessage({ conversation, sender, content, isRead = false, attachments = [], createdAt = new Date() }) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO messages (id, conversation_id, sender_id, content, message_type, attachments, is_read, read_at, created_at)
       VALUES ($1, $2, $3, $4, 'text', $5::jsonb, $6, $7, $8)`,
      [id, conversation, sender, content, JSON.stringify(attachments), isRead, isRead ? new Date() : null, createdAt],
    );
    return id;
  }

  beforeAll(async () => {
    customerId = await newUser('Customer');
    helperId = await newUser('Helper');
    helper2Id = await newUser('Helper2');
    outsiderId = await newUser('Outsider');
    const conv = await pool.query(
      `INSERT INTO conversations (customer_id, helper_id, status)
       VALUES ($1, $2, 'active') RETURNING id`,
      [customerId, helperId],
    );
    conversationId = conv.rows[0].id;
    // A second job-less conversation between the same pair would violate
    // the personal-conversation unique index, so the foreign thread uses
    // a different helper.
    const otherConv = await pool.query(
      `INSERT INTO conversations (customer_id, helper_id, status)
       VALUES ($1, $2, 'active') RETURNING id`,
      [customerId, helper2Id],
    );
    otherConversationId = otherConv.rows[0].id;

    const t0 = new Date(Date.now() - 3 * 60 * 60 * 1000);
    const t1 = new Date(Date.now() - 2 * 60 * 60 * 1000);
    // Fresh enough to stay inside the 15-minute edit window.
    const t2 = new Date(Date.now() - 5 * 60 * 1000);
    helperMsg1 = await newMessage({
      conversation: conversationId, sender: helperId,
      content: 'Hi, I can fix the sink on Saturday.',
      isRead: true, createdAt: t0,
    });
    helperMsg2 = await newMessage({
      conversation: conversationId, sender: helperId,
      content: 'See the plan at https://example.com/plan',
      attachments: [
        { url: 'https://files.example/plan-photo.jpg', type: 'image/jpeg', filename: 'plan-photo.jpg' },
        { url: 'https://files.example/quote.pdf', type: 'application/pdf', filename: 'quote.pdf' },
      ],
      createdAt: t1,
    });
    customerMsg1 = await newMessage({
      conversation: conversationId, sender: customerId,
      content: 'Saturday works for me.',
      createdAt: t2,
    });
    foreignMsg = await newMessage({
      conversation: otherConversationId, sender: helper2Id,
      content: 'A message in another thread.',
    });
  });

  afterAll(async () => {
    // Conversations cascade to messages, stars and edit history. Fixture
    // users are left in place like the other DB suites do: deleting a user
    // trips a pre-existing RI quirk in this database (the
    // oxsteed_credit_partner_funding_records ON DELETE SET NULL FK meets
    // that table's ON UPDATE DO INSTEAD NOTHING rule), so user cleanup
    // fails for every suite, not just this one.
    if (conversationId) await pool.query('DELETE FROM conversations WHERE id = $1', [conversationId]);
    if (otherConversationId) await pool.query('DELETE FROM conversations WHERE id = $1', [otherConversationId]);
    await pool.end();
  });

  test('migration adds the slice B columns and tables', async () => {
    const columns = await pool.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'messages'
       AND column_name IN ('reply_to_message_id', 'delivered_at')`,
    );
    expect(columns.rows.map((row) => row.column_name).sort())
      .toEqual(['delivered_at', 'reply_to_message_id']);
    const tables = await pool.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public'
       AND table_name IN ('message_stars', 'message_edit_history')`,
    );
    expect(tables.rows.map((row) => row.table_name).sort())
      .toEqual(['message_edit_history', 'message_stars']);
  });

  test('getMessages flags the first unread message and stamps delivered_at without marking read', async () => {
    const app = buildApp();
    const res = await request(app)
      .get(`/api/messages/conversations/${conversationId}`)
      .set('x-test-user', customerId);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(3);
    const flagged = res.body.filter((row) => row.is_first_unread);
    expect(flagged).toHaveLength(1);
    expect(flagged[0].id).toBe(helperMsg2);
    expect(res.body.find((row) => row.id === helperMsg2).is_read).toBe(false);

    const delivered = await pool.query(
      'SELECT id, delivered_at, is_read FROM messages WHERE id = $1',
      [helperMsg2],
    );
    expect(delivered.rows[0].delivered_at).not.toBeNull();
    expect(delivered.rows[0].is_read).toBe(false);
  });

  test('send with reply_to_message_id stores the quote and rejects a foreign target', async () => {
    const app = buildApp();
    const clientMessageId = crypto.randomUUID();
    const res = await request(app)
      .post(`/api/messages/conversations/${conversationId}`)
      .set('x-test-user', customerId)
      .send({
        content: 'Sounds good, see you Saturday.',
        clientMessageId,
        replyToMessageId: helperMsg2,
      });

    expect(res.status).toBe(201);
    expect(res.body.reply_to_message_id).toBe(helperMsg2);
    expect(res.body.reply_to).toEqual(expect.objectContaining({
      id: helperMsg2,
      content: 'See the plan at https://example.com/plan',
    }));

    const stored = await pool.query(
      'SELECT reply_to_message_id FROM messages WHERE id = $1',
      [res.body.id],
    );
    expect(stored.rows[0].reply_to_message_id).toBe(helperMsg2);

    const foreign = await request(app)
      .post(`/api/messages/conversations/${conversationId}`)
      .set('x-test-user', customerId)
      .send({
        content: 'Reply to another thread.',
        clientMessageId: crypto.randomUUID(),
        replyToMessageId: foreignMsg,
      });
    expect(foreign.status).toBe(400);
    expect(foreign.body.code).toBe('validation_failed');
  });

  test('star round trip is per-user and idempotent', async () => {
    const app = buildApp();
    const star = await request(app)
      .post(`/api/messages/conversations/${conversationId}/${helperMsg1}/star`)
      .set('x-test-user', customerId);
    expect(star.status).toBe(201);

    const again = await request(app)
      .post(`/api/messages/conversations/${conversationId}/${helperMsg1}/star`)
      .set('x-test-user', customerId);
    expect(again.status).toBe(201);

    const listed = await request(app)
      .get(`/api/messages/conversations/${conversationId}/stars`)
      .set('x-test-user', customerId);
    expect(listed.status).toBe(200);
    expect(listed.body.map((row) => row.id)).toEqual([helperMsg1]);

    // The helper did not star it: stars are per-user.
    const helperListed = await request(app)
      .get(`/api/messages/conversations/${conversationId}/stars`)
      .set('x-test-user', helperId);
    expect(helperListed.body).toEqual([]);

    const unstar = await request(app)
      .delete(`/api/messages/conversations/${conversationId}/${helperMsg1}/star`)
      .set('x-test-user', customerId);
    expect(unstar.status).toBe(200);
    const relisted = await request(app)
      .get(`/api/messages/conversations/${conversationId}/stars`)
      .set('x-test-user', customerId);
    expect(relisted.body).toEqual([]);

    const denied = await request(app)
      .post(`/api/messages/conversations/${conversationId}/${helperMsg1}/star`)
      .set('x-test-user', outsiderId);
    expect(denied.status).toBe(403);
  });

  test('edit archives the previous text and history lists it', async () => {
    const app = buildApp();
    const edited = await request(app)
      .put(`/api/messages/conversations/${conversationId}/${customerMsg1}`)
      .set('x-test-user', customerId)
      .send({ content: 'Saturday at 9 works for me.' });
    expect(edited.status).toBe(200);
    expect(edited.body.content).toBe('Saturday at 9 works for me.');

    const historyRows = await pool.query(
      'SELECT previous_content FROM message_edit_history WHERE message_id = $1 ORDER BY edited_at DESC',
      [customerMsg1],
    );
    expect(historyRows.rows).toHaveLength(1);
    expect(historyRows.rows[0].previous_content).toBe('Saturday works for me.');

    const history = await request(app)
      .get(`/api/messages/conversations/${conversationId}/${customerMsg1}/edit-history`)
      .set('x-test-user', helperId);
    expect(history.status).toBe(200);
    expect(history.body.currentContent).toBe('Saturday at 9 works for me.');
    expect(history.body.history[0].previous_content).toBe('Saturday works for me.');
  });

  test('gallery lists media, files and links with their source messages', async () => {
    const app = buildApp();
    const res = await request(app)
      .get(`/api/messages/conversations/${conversationId}/gallery`)
      .set('x-test-user', customerId);

    expect(res.status).toBe(200);
    expect(res.body.media.map((item) => item.filename)).toContain('plan-photo.jpg');
    expect(res.body.media.find((item) => item.filename === 'plan-photo.jpg').messageId).toBe(helperMsg2);
    expect(res.body.files.map((item) => item.filename)).toContain('quote.pdf');
    expect(res.body.links.map((item) => item.url)).toContain('https://example.com/plan');
    expect(res.body.links.find((item) => item.url === 'https://example.com/plan').messageId).toBe(helperMsg2);
  });
});
