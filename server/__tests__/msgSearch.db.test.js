'use strict';

// Slice G (items 61-70): real-database verification of the message search
// migration (tsvector trigger + backfill, msg_saved_searches) and the
// search endpoints against the shared disposable test database.
//
// Explicit opt-in to the shared disposable synthetic database; never load
// .env. Synthetic users are tagged and never deleted (shared-DB user
// deletion is broken by the migration 514 no-delete RULE); the fixture
// messages, quotes, payment requests, conversations and jobs are removed
// in afterAll.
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
if (permitted) process.env.DATABASE_URL = 'postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test';
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

jest.setTimeout(60000);

test('msg search DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('message search (slice G)', () => {
  let pool;
  let app;
  let customer;
  let helper;
  let stranger;
  let job;
  let conversation;
  let plainMessage;
  let attachmentMessage;
  let savedSearchId;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `msgsearch-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE)`,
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

    customer = await makeUser('MsgSearchCustomer', 'customer');
    helper = await makeUser('MsgSearchHelper', 'helper');
    stranger = await makeUser('MsgSearchStranger', 'customer');

    ({ rows: [job] } = await pool.query(
      `INSERT INTO jobs (client_id, assigned_helper_id, title, description, status)
       VALUES ($1, $2, 'Fix zebraplugh sink', 'Zebraplugh fixture job', 'accepted') RETURNING id`,
      [customer.id, helper.id],
    ));
    ({ rows: [conversation] } = await pool.query(
      `INSERT INTO conversations (customer_id, helper_id, job_id, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [customer.id, helper.id, job.id],
    ));
    ({ rows: [plainMessage] } = await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, content, message_type, created_at)
       VALUES ($1, $2, 'The zebraplugh valve is leaking', 'text', '2026-12-05T10:00:00Z') RETURNING id`,
      [conversation.id, helper.id],
    ));
    ({ rows: [attachmentMessage] } = await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, content, message_type, attachments, created_at)
       VALUES ($1, $2, 'Thanks, please send the zebraplugh invoice', 'text',
         '[{"url": "https://example.invalid/zebraplugh.pdf", "filename": "zebraplugh.pdf", "type": "application/pdf"}]'::jsonb,
         '2026-12-06T10:00:00Z') RETURNING id`,
      [conversation.id, customer.id],
    ));
    await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, content, message_type, created_at)
       VALUES ($1, $2, 'Unrelated hello', 'text', '2026-12-06T11:00:00Z')`,
      [conversation.id, helper.id],
    );
    await pool.query(
      `INSERT INTO helper_quotes (job_id, helper_id, status, total_cents)
       VALUES ($1, $2, 'sent', 1000)`,
      [job.id, helper.id],
    );
    await pool.query(
      `INSERT INTO chat_payment_requests (conversation_id, helper_id, requested_by, amount_cents, status)
       VALUES ($1, $2, $2, 5000, 'open')`,
      [conversation.id, helper.id],
    );
  });

  afterAll(async () => {
    try {
      await pool.query('DELETE FROM chat_payment_requests WHERE conversation_id = $1', [conversation.id]);
      await pool.query('DELETE FROM helper_quotes WHERE job_id = $1', [job.id]);
      await pool.query('DELETE FROM msg_saved_searches WHERE user_id = $1', [customer.id]);
      await pool.query('DELETE FROM messages WHERE conversation_id = $1', [conversation.id]);
      await pool.query('DELETE FROM conversations WHERE id = $1', [conversation.id]);
      await pool.query('DELETE FROM jobs WHERE id = $1', [job.id]);
    } catch { /* best-effort fixture cleanup */ }
    await pool.end();
  });

  test('migration trigger populates content_tsv on insert (D-1514)', async () => {
    const { rows: [row] } = await pool.query(
      'SELECT content_tsv IS NOT NULL AS has_tsv FROM messages WHERE id = $1',
      [plainMessage.id],
    );
    expect(row.has_tsv).toBe(true);
    const { rows: [found] } = await pool.query(
      `SELECT COUNT(*) AS n FROM messages
       WHERE id = $1 AND content_tsv @@ plainto_tsquery('english', 'zebraplugh')`,
      [plainMessage.id],
    );
    expect(Number(found.n)).toBe(1);
  });

  test('global search finds content matches for a participant only (items 62, 66)', async () => {
    const res = await auth(request(app).get('/api/messages/search?q=zebraplugh'), customer);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.results.map((r) => r.id).sort()).toEqual(
      [plainMessage.id, attachmentMessage.id].sort(),
    );
    expect(res.body.results[0].other_user_name).toBeTruthy();
    expect(res.body.results[0].job_title).toBe('Fix zebraplugh sink');

    const strangerRes = await auth(request(app).get('/api/messages/search?q=zebraplugh'), stranger);
    expect(strangerRes.status).toBe(200);
    expect(strangerRes.body.total).toBe(0);
  });

  test('global search honours sender, date and attachment filters (item 63)', async () => {
    const mine = await auth(
      request(app).get('/api/messages/search?q=zebraplugh&sender=me'), customer,
    );
    expect(mine.body.total).toBe(1);
    expect(mine.body.results[0].id).toBe(attachmentMessage.id);

    const other = await auth(
      request(app).get('/api/messages/search?q=zebraplugh&sender=other'), customer,
    );
    expect(other.body.total).toBe(1);
    expect(other.body.results[0].id).toBe(plainMessage.id);

    const dated = await auth(
      request(app).get('/api/messages/search?q=zebraplugh&date_from=2026-12-06&date_to=2026-12-06'), customer,
    );
    expect(dated.body.total).toBe(1);
    expect(dated.body.results[0].id).toBe(attachmentMessage.id);

    const attached = await auth(
      request(app).get('/api/messages/search?q=zebraplugh&has_attachment=true'), customer,
    );
    expect(attached.body.total).toBe(1);
    expect(attached.body.results[0].id).toBe(attachmentMessage.id);
    expect(attached.body.results[0].has_attachment).toBe(true);
  });

  test('conversation search returns match counts and flags (items 62, 67, 68)', async () => {
    const res = await auth(
      request(app).get('/api/messages/search/conversations?q=zebraplugh'), customer,
    );
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    const row = res.body.conversations[0];
    expect(row.id).toBe(conversation.id);
    expect(Number(row.match_count)).toBe(2);
    expect(row.has_files).toBe(true);

    const attention = await auth(
      request(app).get('/api/messages/search/conversations?needs_attention=true'), customer,
    );
    expect(attention.body.total).toBe(1);
    expect(attention.body.conversations[0].has_unread_quote).toBe(true);
    expect(attention.body.conversations[0].has_unpaid_payment_request).toBe(true);

    const files = await auth(
      request(app).get('/api/messages/search/conversations?has_files=true'), customer,
    );
    expect(files.body.total).toBe(1);
    expect(files.body.conversations[0].id).toBe(conversation.id);
  });

  test('in-thread search filters by date and attachment (items 61, 63)', async () => {
    const all = await auth(
      request(app).get(`/api/messages/conversations/${conversation.id}/search?q=zebraplugh`), customer,
    );
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);

    const attached = await auth(
      request(app).get(`/api/messages/conversations/${conversation.id}/search?q=zebraplugh&has_attachment=true`), customer,
    );
    expect(attached.body.total).toBe(1);
    expect(attached.body.results[0].id).toBe(attachmentMessage.id);

    const dated = await auth(
      request(app).get(`/api/messages/conversations/${conversation.id}/search?q=zebraplugh&date_from=2026-12-05&date_to=2026-12-05`), customer,
    );
    expect(dated.body.total).toBe(1);
    expect(dated.body.results[0].id).toBe(plainMessage.id);
  });

  test('saved searches round-trip, upsert on name, and are user-scoped (item 65)', async () => {
    const created = await auth(request(app).post('/api/messages/saved-searches'), customer)
      .send({ name: 'Zebraplugh unpaid', query: 'zebraplugh', filters: { needsAttention: true } });
    expect(created.status).toBe(200);
    expect(created.body.savedSearch.name).toBe('Zebraplugh unpaid');
    savedSearchId = created.body.savedSearch.id;

    const listed = await auth(request(app).get('/api/messages/saved-searches'), customer);
    expect(listed.body.savedSearches.some((s) => s.id === savedSearchId)).toBe(true);

    const updated = await auth(request(app).post('/api/messages/saved-searches'), customer)
      .send({ name: 'Zebraplugh unpaid', query: 'zebraplugh', filters: { hasFiles: true } });
    expect(updated.status).toBe(200);
    const relisted = await auth(request(app).get('/api/messages/saved-searches'), customer);
    expect(relisted.body.savedSearches.filter((s) => s.name === 'Zebraplugh unpaid')).toHaveLength(1);
    expect(relisted.body.savedSearches.find((s) => s.name === 'Zebraplugh unpaid').filters).toEqual({ hasFiles: true });

    const strangerDelete = await auth(
      request(app).delete(`/api/messages/saved-searches/${savedSearchId}`), stranger,
    );
    expect(strangerDelete.status).toBe(404);

    const deleted = await auth(
      request(app).delete(`/api/messages/saved-searches/${savedSearchId}`), customer,
    );
    expect(deleted.status).toBe(200);
    const gone = await auth(request(app).get('/api/messages/saved-searches'), customer);
    expect(gone.body.savedSearches.some((s) => s.id === savedSearchId)).toBe(false);
  });

  test('leaving hides message text and previews from GET and POST search for that account', async () => {
    await pool.query('INSERT INTO msg_conversation_leaves (conversation_id, user_id) VALUES ($1, $2)',
      [conversation.id, customer.id]);
    try {
      for (const path of ['/search', '/search/conversations']) {
        const legacy = await auth(request(app).get('/api/messages' + path + '?q=zebraplugh'), customer);
        const current = await auth(request(app).post('/api/messages' + path), customer).send({ q: 'zebraplugh' });
        for (const result of [legacy, current]) {
          expect(result.status).toBe(200);
          expect(result.body.total).toBe(0);
        }
      }
      const path = '/api/messages/conversations/' + conversation.id + '/search';
      expect((await auth(request(app).post(path), customer).send({ q: 'zebraplugh' })).status).toBe(403);
      expect((await auth(request(app).get(path + '?q=zebraplugh'), customer)).status).toBe(403);
      const other = await auth(request(app).post(path), helper).send({ q: 'zebraplugh' });
      expect(other.status).toBe(200);
      expect(other.body.total).toBe(2);
    } finally {
      await pool.query('DELETE FROM msg_conversation_leaves WHERE conversation_id = $1 AND user_id = $2',
        [conversation.id, customer.id]);
    }
  });
});
