'use strict';

// Slice A (items 1-10) database tests: booking status chips, needs-reply
// flags, per-user pins and mutes, mark-read, and mute notification
// suppression, all against the real migrated schema.

jest.unmock('pg');
jest.unmock('../utils/transaction');
const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');

const database = disposableDatabaseOptIn('MESSAGE_LIST_TEST_DATABASE_URL');
if (database) process.env.DATABASE_URL = database;
const describeDatabase = database ? describe : describe.skip;
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const messageController = require('../controllers/messageController');
const messageListController = require('../controllers/messageListController');
const {
  enqueueConversationMessageNotifications,
} = require('../services/messageNotificationService');

jest.setTimeout(120000);

test('message list DB test requires an explicit disposable database opt-in', () => {
  expect(database === '' || database.includes('/credit_statement_test')).toBe(true);
});

describeDatabase('message list triage', () => {
  let pool;
  let customer;
  let helper;
  let stranger;
  let guestInquiryId;
  const convByJob = {};

  async function makeUser(role) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, phone_number, phone_verified, preferred_language)
       VALUES ($1, $2, 'x', 'List', 'Triage', $3, true, '+50937001234', true, 'en')`,
      [id, `msglist-${role}-${id}@example.invalid`, role]
    );
    return id;
  }

  async function makeJob(status, { scheduledTime = null, quoteStatus = null } = {}) {
    const { rows: [job] } = await pool.query(
      `INSERT INTO jobs (client_id, assigned_helper_id, title, description, status, scheduled_time)
       VALUES ($1, $2, $3, 'Fix the test sink', $4, $5) RETURNING id`,
      [customer, helper, `Job ${status}`, status, scheduledTime]
    );
    if (quoteStatus) {
      await pool.query(
        `INSERT INTO helper_quotes (job_id, helper_id, line_items, status)
         VALUES ($1, $2, '[]', $3)`,
        [job.id, helper, quoteStatus]
      );
    }
    const { rows: [conv] } = await pool.query(
      `INSERT INTO conversations (customer_id, helper_id, job_id, status, last_message_at)
       VALUES ($1, $2, $3, 'active', NOW()) RETURNING id`,
      [customer, helper, job.id]
    );
    return { job: job.id, conv: conv.id };
  }

  function buildApp(userId) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.user = { id: userId };
      next();
    });
    app.get('/api/messages/conversations', messageController.getConversations);
    app.post('/api/messages/conversations/:conversationId/pin', messageListController.pinConversation);
    app.delete('/api/messages/conversations/:conversationId/pin', messageListController.unpinConversation);
    app.post('/api/messages/conversations/:conversationId/mute', messageListController.muteConversation);
    app.delete('/api/messages/conversations/:conversationId/mute', messageListController.unmuteConversation);
    app.post('/api/messages/conversations/:conversationId/read', messageListController.markConversationRead);
    app.use((error, _req, res, _next) => {
      res.status(error.status || 500).json({ error: error.message });
    });
    return app;
  }

  async function listAs(userId) {
    const res = await request(buildApp(userId)).get('/api/messages/conversations?limit=100');
    expect(res.status).toBe(200);
    return res.body.conversations;
  }

  beforeAll(async () => {
    pool = require('../db');
    customer = await makeUser('customer');
    helper = await makeUser('helper');
    stranger = await makeUser('customer');

    convByJob.quoted = await makeJob('published', { quoteStatus: 'sent' });
    convByJob.acceptedQuote = await makeJob('published', { quoteStatus: 'accepted' });
    convByJob.accepted = await makeJob('accepted');
    convByJob.scheduled = await makeJob('accepted', { scheduledTime: new Date(Date.now() + 86400000) });
    convByJob.inProgress = await makeJob('in_progress');
    convByJob.completed = await makeJob('completed');
    convByJob.plain = await makeJob('draft');

    // convByJob.quoted: last message is an unread inbound message for the customer.
    await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, content, is_read)
       VALUES ($1, $2, 'Here is the quote.', false)`,
      [convByJob.quoted.conv, helper]
    );
    // convByJob.accepted: helper message read, customer replied last.
    await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, content, is_read)
       VALUES ($1, $2, 'I can do Thursday.', true),
              ($1, $3, 'Thursday works.', false)`,
      [convByJob.accepted.conv, helper, customer]
    );

    // Migration 099: a waiting_for_helper session must carry a response deadline.
    const { rows: [guest] } = await pool.query(
      `INSERT INTO guest_profile_chat_inbound (helper_id, guest_name, guest_email, message, session_status, helper_response_deadline)
       VALUES ($1, 'Guest Visitor', 'guest@example.invalid', 'Do you fix sinks?', 'waiting_for_helper', NOW() + interval '24 hours') RETURNING id`,
      [helper]
    );
    guestInquiryId = guest.id;
  });

  afterAll(async () => {
    await pool.end?.();
  });

  test('list returns booking status chips and needs-reply flags', async () => {
    const list = await listAs(customer);
    const byId = new Map(list.map((c) => [String(c.id), c]));
    expect(byId.get(String(convByJob.quoted.conv)).booking_status).toBe('quoted');
    expect(byId.get(String(convByJob.acceptedQuote.conv)).booking_status).toBe('accepted');
    expect(byId.get(String(convByJob.accepted.conv)).booking_status).toBe('accepted');
    expect(byId.get(String(convByJob.scheduled.conv)).booking_status).toBe('scheduled');
    expect(byId.get(String(convByJob.inProgress.conv)).booking_status).toBe('scheduled');
    expect(byId.get(String(convByJob.completed.conv)).booking_status).toBe('completed');
    expect(byId.get(String(convByJob.plain.conv)).booking_status).toBeNull();
    expect(byId.get(String(convByJob.quoted.conv)).needs_reply).toBe(true);
    expect(byId.get(String(convByJob.quoted.conv)).unread_count).toBe('1');
    expect(byId.get(String(convByJob.accepted.conv)).needs_reply).toBe(false);
    expect(byId.get(String(convByJob.quoted.conv)).is_pinned).toBe(false);
    expect(byId.get(String(convByJob.quoted.conv)).is_muted).toBe(false);
  });

  test('pins persist per user', async () => {
    const app = buildApp(customer);
    const pinned = await request(app).post(`/api/messages/conversations/${convByJob.quoted.conv}/pin`);
    expect(pinned.status).toBe(200);
    expect(pinned.body).toEqual({ pinned: true, conversationId: String(convByJob.quoted.conv) });

    const asCustomer = await listAs(customer);
    expect(asCustomer.find((c) => String(c.id) === String(convByJob.quoted.conv)).is_pinned).toBe(true);
    const asHelper = await listAs(helper);
    expect(asHelper.find((c) => String(c.id) === String(convByJob.quoted.conv)).is_pinned).toBe(false);

    const unpinned = await request(app).delete(`/api/messages/conversations/${convByJob.quoted.conv}/pin`);
    expect(unpinned.status).toBe(200);
    expect(unpinned.body.pinned).toBe(false);
    const after = await listAs(customer);
    expect(after.find((c) => String(c.id) === String(convByJob.quoted.conv)).is_pinned).toBe(false);
  });

  test('mutes persist per user and strangers get 403', async () => {
    const app = buildApp(customer);
    const muted = await request(app).post(`/api/messages/conversations/${convByJob.quoted.conv}/mute`);
    expect(muted.status).toBe(200);
    expect(muted.body).toEqual({ muted: true, conversationId: String(convByJob.quoted.conv) });

    const asCustomer = await listAs(customer);
    expect(asCustomer.find((c) => String(c.id) === String(convByJob.quoted.conv)).is_muted).toBe(true);
    const asHelper = await listAs(helper);
    expect(asHelper.find((c) => String(c.id) === String(convByJob.quoted.conv)).is_muted).toBe(false);

    const forbidden = await request(buildApp(stranger))
      .post(`/api/messages/conversations/${convByJob.quoted.conv}/mute`);
    expect(forbidden.status).toBe(403);

    const unmuted = await request(app).delete(`/api/messages/conversations/${convByJob.quoted.conv}/mute`);
    expect(unmuted.status).toBe(200);
    expect(unmuted.body.muted).toBe(false);
  });

  test('mark-read flips inbound messages and reports the count', async () => {
    const app = buildApp(customer);
    const first = await request(app).post(`/api/messages/conversations/${convByJob.quoted.conv}/read`);
    expect(first.status).toBe(200);
    expect(first.body.markedRead).toBe(1);
    const { rows } = await pool.query(
      'SELECT is_read FROM messages WHERE conversation_id = $1 AND sender_id = $2',
      [convByJob.quoted.conv, helper]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].is_read).toBe(true);
    const second = await request(app).post(`/api/messages/conversations/${convByJob.quoted.conv}/read`);
    expect(second.body.markedRead).toBe(0);
  });

  test('guest rows pin through the guest key', async () => {
    const key = `guest-${guestInquiryId}`;
    const asHelper = await request(buildApp(helper)).post(`/api/messages/conversations/${key}/pin`);
    expect(asHelper.status).toBe(200);
    expect(asHelper.body).toEqual({ pinned: true, conversationId: key });
    const asStranger = await request(buildApp(stranger)).post(`/api/messages/conversations/${key}/pin`);
    expect(asStranger.status).toBe(403);
    const { rows } = await pool.query(
      'SELECT 1 FROM conversation_pins WHERE user_id = $1 AND conversation_key = $2',
      [helper, key]
    );
    expect(rows).toHaveLength(1);
  });

  test('muted recipients receive no notification outbox row', async () => {
    const convId = convByJob.completed.conv;
    const { rows: [msg] } = await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, content)
       VALUES ($1, $2, 'Job done, thank you.') RETURNING id`,
      [convId, helper]
    );
    await request(buildApp(customer)).post(`/api/messages/conversations/${convId}/mute`);
    await enqueueConversationMessageNotifications({
      conversationId: convId,
      messageId: msg.id,
      senderId: helper,
      senderName: 'Helper',
      body: 'Job done, thank you.',
    });
    const mutedRows = await pool.query(
      'SELECT 1 FROM message_notification_outbox WHERE message_id = $1',
      [msg.id]
    );
    expect(mutedRows.rows).toHaveLength(0);

    await request(buildApp(customer)).delete(`/api/messages/conversations/${convId}/mute`);
    const { rows: [msg2] } = await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, content)
       VALUES ($1, $2, 'All done.') RETURNING id`,
      [convId, helper]
    );
    await enqueueConversationMessageNotifications({
      conversationId: convId,
      messageId: msg2.id,
      senderId: helper,
      senderName: 'Helper',
      body: 'All done.',
    });
    const unmutedRows = await pool.query(
      'SELECT recipient_id FROM message_notification_outbox WHERE message_id = $1',
      [msg2.id]
    );
    expect(unmutedRows.rows.map((r) => String(r.recipient_id))).toEqual([String(customer)]);
  });
});
