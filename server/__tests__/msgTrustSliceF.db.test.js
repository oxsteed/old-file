'use strict';

// Slice F (message-page items 51-60): real-DB tests against the shared
// disposable test database. Explicit opt-in via STATEMENT_TEST_DATABASE_URL,
// same pattern as adminReportDetail.db.test.js. Synthetic users are tagged
// msgf- and never deleted (migration 514 no-delete RULE); all other
// fixture rows are deleted in afterAll.
//
// Run only under the msgbuild DB lock, after applying migration
// 20261207145000_msg_trust_safety.sql:
//   mkdir ~/workspace/goals/enterprise-audit-remediation/hidden_files/msgbuild/db-lock
//   cd server && DATABASE_URL=postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test npm run migrate
//   STATEMENT_TEST_DATABASE_URL=postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test npx jest __tests__/msgTrustSliceF.db.test.js --forceExit
//   rmdir ~/workspace/goals/enterprise-audit-remediation/hidden_files/msgbuild/db-lock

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

test('msgTrust DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('msgTrust slice F end to end', () => {
  let pool;
  let app;
  let customer;
  let helper;
  let jobId;
  let convId;
  let msgFromHelper;
  let job2Id;
  let conv2Id;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  // strictLimiter uses a 10/hour per-IP bucket. Each synthetic test case
  // gets its own documentation-range IP through this test-only proxy,
  // preserving the real rate limiter while avoiding cross-test exhaustion.
  let fixtureIp;
  let fixtureIndex = 0;
  beforeEach(() => { fixtureIp = `198.51.100.${++fixtureIndex}`; });
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`)
    .set('X-Forwarded-For', fixtureIp);

  async function makeUser(firstName, role, didit) {
    const id = crypto.randomUUID();
    const email = `msgf-${id}@test.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, didit_status, didit_verified_at)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6)`,
      [id, email, firstName, role, didit ? 'verified' : 'pending', didit ? new Date().toISOString() : null],
    );
    return { id, email };
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.set('trust proxy', 1); // only this synthetic mounted test app
    app.use(express.json());
    // msgTrust mounts first: the messages router applies authenticate to
    // every /api/messages/* request, which would 401 the public signed
    // transcript resolver, and its /:conversationId/:messageId routes
    // would shadow DELETE .../block and PUT .../mute-words.
    app.use('/api/messages', require('../routes/msgTrust'));
    app.use('/api/messages', require('../routes/messages'));
    app.use(require('../middleware/errorHandler').errorHandler);

    customer = await makeUser('MsgfCustomer', 'customer', false);
    helper = await makeUser('MsgfHelper', 'helper', true);

    const job = await pool.query(
      `INSERT INTO jobs (client_id, assigned_helper_id, title, description, status)
       VALUES ($1, $2, 'Fix leaking kitchen sink', 'Slice F fixture job', 'accepted') RETURNING id`,
      [customer.id, helper.id],
    );
    jobId = job.rows[0].id;

    const conv = await pool.query(
      `INSERT INTO conversations (job_id, customer_id, helper_id, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [jobId, customer.id, helper.id],
    );
    convId = conv.rows[0].id;

    const msg = await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, content)
       VALUES ($1, $2, 'Call me at 555-123-4567 or mail helper@example.com, I live at 42 Maple Street')
       RETURNING id`,
      [convId, helper.id],
    );
    msgFromHelper = msg.rows[0].id;
    await pool.query(
      `INSERT INTO messages (conversation_id, sender_id, content) VALUES ($1, $2, 'Card 4111 1111 1111 1111 was charged')`,
      [convId, customer.id],
    );

    // Second job + conversation for the job_end expiry case.
    const job2 = await pool.query(
      `INSERT INTO jobs (client_id, assigned_helper_id, title, description, status)
       VALUES ($1, $2, 'Completed fixture job', 'Slice F fixture job 2', 'completed') RETURNING id`,
      [customer.id, helper.id],
    );
    job2Id = job2.rows[0].id;
    const conv2 = await pool.query(
      `INSERT INTO conversations (job_id, customer_id, helper_id, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [job2Id, customer.id, helper.id],
    );
    conv2Id = conv2.rows[0].id;
  });

  afterAll(async () => {
    if (pool) {
      for (const table of [
        'msg_support_transcripts', 'msg_moderation_log', 'msg_message_reports',
        'msg_conversation_pauses', 'msg_conversation_blocks', 'msg_mute_words',
        'msg_conversation_leaves',
      ]) {
        await pool.query(`DELETE FROM ${table} WHERE conversation_id = $1 OR conversation_id = $2`, [convId, conv2Id]).catch(() => {});
      }
      await pool.query('DELETE FROM user_blocks WHERE blocker_id = $1 OR blocked_id = $1', [customer.id]).catch(() => {});
      await pool.query('DELETE FROM content_reports WHERE reporter_id = $1', [customer.id]).catch(() => {});
      if (convId) await pool.query('DELETE FROM messages WHERE conversation_id = $1', [convId]).catch(() => {});
      if (conv2Id) await pool.query('DELETE FROM messages WHERE conversation_id = $1', [conv2Id]).catch(() => {});
      if (convId) await pool.query('DELETE FROM conversations WHERE id = $1', [convId]).catch(() => {});
      if (conv2Id) await pool.query('DELETE FROM conversations WHERE id = $1', [conv2Id]).catch(() => {});
      if (jobId) await pool.query('DELETE FROM jobs WHERE id = $1', [jobId]).catch(() => {});
      if (job2Id) await pool.query('DELETE FROM jobs WHERE id = $1', [job2Id]).catch(() => {});
      await pool.end().catch(() => {});
    }
  });

  test('item 54: trust status reports the Didit-verified counterpart', async () => {
    const res = await auth(request(app).get(`/api/messages/conversations/${convId}/trust`), customer);
    expect(res.status).toBe(200);
    expect(res.body.otherVerified).toBe(true);
    expect(res.body.otherUserId).toBe(helper.id);
  });

  test('item 52: reporting the helper message writes both report tables', async () => {
    const res = await auth(
      request(app).post(`/api/messages/conversations/${convId}/messages/${msgFromHelper}/report`),
      customer,
    ).send({ reason: 'scam', description: 'Asked for off-platform contact' });
    expect(res.status).toBe(201);
    expect(res.body.reportId).toBeTruthy();
    const dedicated = await pool.query('SELECT reason FROM msg_message_reports WHERE id = $1', [res.body.reportId]);
    expect(dedicated.rows[0].reason).toBe('scam');
    const mirrored = await pool.query(
      "SELECT reason FROM content_reports WHERE content_type = 'message' AND content_id = $1",
      [msgFromHelper],
    );
    expect(mirrored.rows[0].reason).toBe('fraud');
  });

  test('item 55: mute words round-trip through the API', async () => {
    const saved = await auth(
      request(app).put(`/api/messages/conversations/${convId}/mute-words`),
      customer,
    ).send({ words: ['refund', 'URGENT'], enabled: true });
    expect(saved.status).toBe(200);
    expect(saved.body.words).toEqual(['refund', 'urgent']);
    const read = await auth(request(app).get(`/api/messages/conversations/${convId}/mute-words`), customer);
    expect(read.body).toEqual({ words: ['refund', 'urgent'], enabled: true });
  });

  test('item 59: pause freezes sends on the real route, resume reopens them', async () => {
    const paused = await auth(request(app).post(`/api/messages/conversations/${convId}/pause`), customer);
    expect(paused.status).toBe(201);
    expect(new Date(paused.body.pausedUntil).getTime()).toBeGreaterThan(Date.now());

    const frozen = await auth(
      request(app).post(`/api/messages/conversations/${convId}`),
      customer,
    ).send({ content: 'Should not send while paused' });
    expect(frozen.status).toBe(409);
    expect(frozen.body.code).toBe('conversation_paused');

    const resumed = await auth(request(app).post(`/api/messages/conversations/${convId}/resume`), helper);
    expect(resumed.status).toBe(200);

    const sent = await auth(
      request(app).post(`/api/messages/conversations/${convId}`),
      customer,
    ).send({ content: 'Back after the pause' });
    expect(sent.status).toBe(201);
  });

  test('item 60: transcript link is signed and redacted', async () => {
    const created = await auth(
      request(app).post(`/api/messages/conversations/${convId}/support-transcript`),
      customer,
    );
    expect(created.status).toBe(201);
    expect(created.body.url).toMatch(/\/api\/messages\/trust\/support-transcript\//);
    expect(created.body.messageCount).toBeGreaterThanOrEqual(3);

    const resolved = await request(app).get(created.body.url);
    expect(resolved.status).toBe(200);
    expect(resolved.body.redactedText).not.toMatch(/555-123-4567/);
    expect(resolved.body.redactedText).not.toMatch(/helper@example\.com/);
    expect(resolved.body.redactedText).not.toMatch(/42 Maple Street/);
    expect(resolved.body.redactedText).not.toMatch(/4111 1111 1111 1111/);
    expect(resolved.body.redactedText).toMatch(/\[phone removed\]/);

    const bad = await request(app).get('/api/messages/trust/support-transcript/not-a-token');
    expect(bad.status).toBe(401);
  });

  test('item 58: deleting a message writes the moderation and admin audit rows', async () => {
    const sent = await auth(
      request(app).post(`/api/messages/conversations/${convId}`),
      customer,
    ).send({ content: 'msgf delete-me message' });
    expect(sent.status).toBe(201);
    const messageId = sent.body.id || sent.body.message?.id;
    expect(messageId).toBeTruthy();

    const deleted = await auth(
      request(app).delete(`/api/messages/conversations/${convId}/${messageId}`),
      customer,
    );
    expect(deleted.status).toBe(200);

    const mod = await pool.query(
      "SELECT action, details FROM msg_moderation_log WHERE message_id = $1 AND action = 'message_deleted'",
      [messageId],
    );
    expect(mod.rows.length).toBe(1);
    expect(JSON.stringify(mod.rows[0].details)).toContain('msgf delete-me message');

    const audit = await pool.query(
      "SELECT action FROM admin_audit_log WHERE action = 'message_deleted' AND target_id = $1",
      [messageId],
    );
    expect(audit.rows.length).toBe(1);
  });

  test('item 51: days_7 block freezes sends; unblock reopens them', async () => {
    const blocked = await auth(
      request(app).post(`/api/messages/conversations/${convId}/block`),
      customer,
    ).send({ reason: 'harassment', duration: 'days_7' });
    expect(blocked.status).toBe(201);
    expect(blocked.body.duration).toBe('days_7');
    expect(blocked.body.expiresAt).toBeTruthy();

    const rows = await pool.query(
      'SELECT reason, duration, expires_at FROM msg_conversation_blocks WHERE conversation_id = $1',
      [convId],
    );
    expect(rows.rows[0].reason).toBe('harassment');
    expect(rows.rows[0].duration).toBe('days_7');

    const frozen = await auth(
      request(app).post(`/api/messages/conversations/${convId}`),
      customer,
    ).send({ content: 'Blocked send' });
    expect(frozen.status).toBe(403);
    expect(frozen.body.code).toBe('blocked_by_user');

    const unblocked = await auth(
      request(app).delete(`/api/messages/conversations/${convId}/block`),
      customer,
    );
    expect(unblocked.status).toBe(200);
    const sent = await auth(
      request(app).post(`/api/messages/conversations/${convId}`),
      customer,
    ).send({ content: 'Back after unblock' });
    expect(sent.status).toBe(201);
  });

  test('item 51: job_end block lifts once the job is completed', async () => {
    const blocked = await auth(
      request(app).post(`/api/messages/conversations/${conv2Id}/block`),
      customer,
    ).send({ reason: 'spam', duration: 'job_end' });
    expect(blocked.status).toBe(201);

    const sent = await auth(
      request(app).post(`/api/messages/conversations/${conv2Id}`),
      customer,
    ).send({ content: 'Job is done, block should have lifted' });
    expect(sent.status).toBe(201);
  });

  async function setBlock(thread, actor, duration) {
    const result = await auth(request(app).post(`/api/messages/conversations/${thread}/block`), actor)
      .send({ reason: 'harassment', duration });
    expect(result.status).toBe(201);
  }

  async function expireBlock(thread, actor) {
    await pool.query(`UPDATE msg_conversation_blocks SET expires_at = NOW() - INTERVAL '1 day'
      WHERE conversation_id = $1 AND blocker_id = $2 AND ended_at IS NULL
        AND duration = 'days_7'`, [thread, actor.id]);
  }

  async function clearBlock(actor, other) {
    const result = await auth(request(app).delete(`/api/messages/users/${other.id}/block`), actor);
    expect(result.status).toBe(200);
  }

  test('an expired block cannot release the opposite active block or misreport trust status', async () => {
    try {
      await setBlock(convId, helper, 'permanent');
      await setBlock(convId, customer, 'days_7');
      await expireBlock(convId, customer);
      const trust = await auth(request(app).get(`/api/messages/conversations/${convId}/trust`), customer);
      expect(trust.status).toBe(200);
      expect(trust.body.block).toMatchObject({ blocked: true, blockedByMe: false, duration: 'permanent' });
      for (const actor of [customer, helper]) {
        const denied = await auth(request(app).post(`/api/messages/conversations/${convId}`), actor)
          .send({ content: 'Expired block must not allow send' });
        expect(denied.status).toBe(403);
        expect(denied.body.code).toBe('blocked_by_user');
      }
      const { rows } = await pool.query('SELECT 1 FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2', [helper.id, customer.id]);
      expect(rows).toHaveLength(1);
    } finally {
      await clearBlock(customer, helper);
      await clearBlock(helper, customer);
    }
  });

  test('an expired record cannot remove a global pair with an active block in another thread', async () => {
    try {
      await setBlock(conv2Id, customer, 'permanent');
      await setBlock(convId, customer, 'days_7');
      await expireBlock(convId, customer);
      const denied = await auth(request(app).post(`/api/messages/conversations/${convId}`), customer)
        .send({ content: 'Other thread still blocks this pair' });
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('blocked_by_user');
      const { rows } = await pool.query('SELECT 1 FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2', [customer.id, helper.id]);
      expect(rows).toHaveLength(1);
    } finally {
      await clearBlock(customer, helper);
    }
    const sent = await auth(request(app).post(`/api/messages/conversations/${convId}`), customer)
      .send({ content: 'Explicit unblock restored messaging' });
    expect(sent.status).toBe(201);
  });

  test('an explicit permanent re-block is not silently released by an older timer', async () => {
    try {
      await setBlock(convId, customer, 'days_7');
      await expireBlock(convId, customer);
      const reblocked = await auth(request(app).post(`/api/messages/users/${helper.id}/block`), customer);
      expect(reblocked.status).toBe(200);
      const trust = await auth(request(app).get(`/api/messages/conversations/${convId}/trust`), customer);
      expect(trust.body.block).toMatchObject({ blocked: true, blockedByMe: true, duration: 'permanent' });
      const denied = await auth(request(app).post(`/api/messages/conversations/${convId}`), customer)
        .send({ content: 'Later permanent block must remain' });
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('blocked_by_user');
      const { rows } = await pool.query('SELECT 1 FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2', [customer.id, helper.id]);
      expect(rows).toHaveLength(1);
    } finally {
      await clearBlock(customer, helper);
    }
  });

  test('an active business representative legacy block is not masked by an expired customer timer', async () => {
    const representative = await makeUser('MsgfRepresentative', 'helper', true);
    let businessId;
    try {
      const { rows: [business] } = await pool.query(
        `INSERT INTO businesses (user_id, business_name, is_primary, is_active)
         VALUES ($1, 'Synthetic message block business', FALSE, TRUE) RETURNING id`, [helper.id]);
      businessId = business.id;
      await pool.query(`INSERT INTO business_members
        (business_id, owner_id, member_id, invite_email, role, status, accepted_at)
        VALUES ($1, $2, $3, $4, 'employee', 'active', NOW())`,
      [businessId, helper.id, representative.id, representative.email]);
      await pool.query('UPDATE conversations SET business_id = $1 WHERE id = $2', [businessId, convId]);
      await setBlock(convId, customer, 'days_7');
      await expireBlock(convId, customer);
      await pool.query('INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2)', [representative.id, customer.id]);
      const denied = await auth(request(app).post(`/api/messages/conversations/${convId}`), customer)
        .send({ content: 'Representative still blocks this thread' });
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('blocked_by_user');
      const { rows } = await pool.query('SELECT 1 FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2', [representative.id, customer.id]);
      expect(rows).toHaveLength(1);
    } finally {
      // Restore the one-to-one fixture even if route cleanup regresses.
      try {
        await clearBlock(customer, helper);
        await clearBlock(representative, customer);
      } finally {
        if (businessId) {
          await pool.query('UPDATE conversations SET business_id = NULL WHERE id = $1', [convId]);
          await pool.query('DELETE FROM business_members WHERE business_id = $1', [businessId]);
          await pool.query('DELETE FROM businesses WHERE id = $1', [businessId]);
        }
      }
    }
  });

  test('a permanent re-block between expiry-read and guarded delete keeps the block', async () => {
    const { hasConversationBlock } = require('../services/conversationSendPolicy');
    try {
      await setBlock(convId, customer, 'days_7');
      await expireBlock(convId, customer);
      let reblocked = false;
      const interleaved = { query: async (sql, params) => {
        if (!reblocked && sql.includes('DELETE FROM user_blocks ub')) {
          reblocked = true;
          const result = await auth(request(app).post(`/api/messages/users/${helper.id}/block`), customer);
          expect(result.status).toBe(200);
        }
        return pool.query(sql, params);
      } };
      await expect(hasConversationBlock(interleaved, convId, customer.id)).resolves.toBe(true);
      expect(reblocked).toBe(true);
      const { rows } = await pool.query('SELECT 1 FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2', [customer.id, helper.id]);
      expect(rows).toHaveLength(1);
    } finally {
      await clearBlock(customer, helper);
    }
  });

  test('item 56: one-to-one conversations cannot be left', async () => {
    const res = await auth(request(app).post(`/api/messages/conversations/${convId}/leave`), customer);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('not_a_team_conversation');
  });
});
