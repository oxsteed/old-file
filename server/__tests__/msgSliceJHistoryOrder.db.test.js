'use strict';

// Slice J, item 97 (D-1546): ?order=desc pagination against the real
// database — the newest page comes first and offset pages are strictly
// older, with no overlap. Synthetic rows only; users are tagged and never
// deleted (migration 514 no-delete RULE), seeded messages/conversation
// are removed in afterAll.
jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

jest.setTimeout(60000);

test('message history order DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('message history order=desc against the real database', () => {
  let pool;
  let app;
  let customer;
  let helper;
  let conversationId;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `msgj-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE)`,
      [id, email, firstName, role],
    );
    return { id, email };
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/messages', require('../routes/messages'));
    app.use(require('../middleware/errorHandler').errorHandler);
    customer = await makeUser('MsgJCustomer', 'customer');
    helper = await makeUser('MsgJHelper', 'helper');
    const conv = await pool.query(
      `INSERT INTO conversations (customer_id, helper_id, status)
       VALUES ($1, $2, 'active') RETURNING id`,
      [customer.id, helper.id],
    );
    conversationId = conv.rows[0].id;
    // Five messages on consecutive days, alternating senders.
    for (let day = 1; day <= 5; day += 1) {
      await pool.query(
        `INSERT INTO messages (conversation_id, sender_id, content, created_at)
         VALUES ($1, $2, $3, $4)`,
        [
          conversationId,
          day % 2 === 1 ? customer.id : helper.id,
          `day ${day}`,
          `2026-12-0${day}T10:00:00.000Z`,
        ],
      );
    }
  });

  afterAll(async () => {
    if (pool && conversationId) {
      await pool.query('DELETE FROM messages WHERE conversation_id = $1', [conversationId]);
      await pool.query('DELETE FROM conversations WHERE id = $1', [conversationId]);
    }
    if (pool) await pool.end();
  });

  test('order=desc returns the newest page first', async () => {
    const res = await auth(
      request(app).get(`/api/messages/conversations/${conversationId}?limit=2&offset=0&order=desc`),
      customer,
    );
    expect(res.status).toBe(200);
    expect(res.body.map((m) => m.content)).toEqual(['day 5', 'day 4']);
  });

  test('order=desc offset page is strictly older with no overlap', async () => {
    const first = await auth(
      request(app).get(`/api/messages/conversations/${conversationId}?limit=2&offset=0&order=desc`),
      customer,
    );
    const second = await auth(
      request(app).get(`/api/messages/conversations/${conversationId}?limit=2&offset=2&order=desc`),
      customer,
    );
    expect(second.body.map((m) => m.content)).toEqual(['day 3', 'day 2']);
    const firstIds = new Set(first.body.map((m) => m.id));
    expect(second.body.every((m) => !firstIds.has(m.id))).toBe(true);
  });

  test('default order stays oldest-first', async () => {
    const res = await auth(
      request(app).get(`/api/messages/conversations/${conversationId}?limit=2&offset=0`),
      customer,
    );
    expect(res.status).toBe(200);
    expect(res.body.map((m) => m.content)).toEqual(['day 1', 'day 2']);
  });
});
