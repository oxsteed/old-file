'use strict';

/**
 * __tests__/supportCasesUserSurface.db.test.js
 *
 * One Door, One Case, Phase 2 gates against the REAL migrated schema:
 *  - POST /support/request (submitSupportRequest) creates a CASE, not
 *    a ticket: the row lands in support_conversations with a case
 *    number, the derived priority, and a guest access-token hash when
 *    the sender is a guest
 *  - the my-cases surface lists, reads, replies (idempotently),
 *    resolves, and reopens the same case; reopen returns it to the
 *    shared queue unassigned with the response clock restarted
 *  - the guest token surface opens exactly one case: thread, reply,
 *    and a wrong token reads as not found
 */

const crypto = require('crypto');

const url = process.env.STATEMENT_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/credit_statement_test') {
    throw new Error('Case user-surface fixtures require the disposable statement test database');
  }
  process.env.DATABASE_URL = url;
}
jest.unmock('pg');
jest.unmock('../db');
const db = require('../db');
const casesController = require('../controllers/supportCasesController');
const supportController = require('../controllers/supportController');
const {
  generateCaseAccessToken,
  hashCaseAccessToken,
} = require('../services/supportCaseService');

const describeDb = url ? describe : describe.skip;
const marker = crypto.randomBytes(5).toString('hex');

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

async function call(handler, req) {
  const res = mockRes();
  let nextError = null;
  await handler(req, res, (err) => { nextError = err; });
  if (nextError) throw nextError;
  return res;
}

describeDb('support case user surface (Phase 2)', () => {
  let userId;
  let user;
  let guestCaseId;
  let guestCaseNumber;
  let guestToken;
  let userCaseId;

  beforeAll(async () => {
    const inserted = await db.query(
      `INSERT INTO users (email, password_hash, first_name, last_name)
       VALUES ($1, 'x', 'Case', 'Surface') RETURNING id, email, first_name, last_name`,
      [`case-surface-${marker}@example.com`],
    );
    user = inserted.rows[0];
    userId = user.id;
  });

  afterAll(async () => {
    await db.query('DELETE FROM support_conversations WHERE customer_id = $1', [userId]).catch(() => {});
    await db.query('DELETE FROM support_conversations WHERE guest_email = $1', [`guest-${marker}@example.com`]).catch(() => {});
    await db.query('DELETE FROM users WHERE id = $1', [userId]).catch(() => {});
    await db.end();
  });

  test('the one door creates a case for a guest and stores only the token hash', async () => {
    const res = await call(supportController.submitSupportRequest, {
      user: null,
      body: {
        name: 'Guest Surface',
        email: `guest-${marker}@example.com`,
        message: 'My payment went through twice',
        area: 'money_credit',
        clientRequestId: crypto.randomUUID(),
        sender_language: 'en',
      },
      get: () => null,
    });
    expect(res.statusCode).toBe(201);
    expect(res.body.case_number).toEqual(expect.any(Number));
    expect(res.body.ticket_number).toBe(res.body.case_number);
    guestCaseId = res.body.case_id;
    guestCaseNumber = res.body.case_number;

    const { rows } = await db.query(
      `SELECT area, priority, status, access_token_hash, customer_id
         FROM support_conversations WHERE id = $1`,
      [guestCaseId],
    );
    expect(rows[0].area).toBe('money_credit');
    expect(rows[0].priority).toBe('normal');
    expect(rows[0].status).toBe('open');
    expect(rows[0].customer_id).toBeNull();
    expect(rows[0].access_token_hash).toEqual(expect.any(String));
    expect(rows[0].access_token_hash).toHaveLength(64);

    // No ticket was written by the door.
    const tickets = await db.query(
      'SELECT COUNT(*)::int AS n FROM support_tickets WHERE email = $1',
      [`guest-${marker}@example.com`],
    );
    expect(tickets.rows[0].n).toBe(0);
  });

  test('a safety submission derives high priority', async () => {
    const res = await call(supportController.submitSupportRequest, {
      user,
      body: {
        message: 'I felt unsafe at the meeting point',
        area: 'safety',
        clientRequestId: crypto.randomUUID(),
        sender_language: 'en',
      },
      get: () => null,
    });
    expect(res.statusCode).toBe(201);
    const { rows } = await db.query(
      `SELECT priority, area,
        EXTRACT(epoch FROM sla_first_response_target-created_at)/60 AS reply_minutes,
        EXTRACT(epoch FROM sla_due_at-(created_at AT TIME ZONE 'UTC'))/60 AS claim_minutes,
        sla_resolution_target FROM support_conversations WHERE id = $1`,
      [res.body.case_id],
    );
    expect(rows[0].priority).toBe('high');
    expect(rows[0].area).toBe('safety');
    expect(Number(rows[0].reply_minutes)).toBe(120);
    expect(Number(rows[0].claim_minutes)).toBe(120);
    expect(rows[0].sla_resolution_target).toBeTruthy();
    userCaseId = res.body.case_id;
  });

  test('my cases lists and reads the signed-in user case with its thread', async () => {
    const list = await call(casesController.listMyCases, { user });
    const mine = list.body.cases.find((entry) => entry.id === userCaseId);
    expect(mine).toBeTruthy();
    expect(mine.case_number).toEqual(expect.any(Number));

    const detail = await call(casesController.getMyCase, { user, params: { caseId: userCaseId } });
    expect(detail.body.case.id).toBe(userCaseId);
    expect(detail.body.messages).toHaveLength(1);
    expect(detail.body.messages[0].content).toContain('unsafe');
  });

  test('reply is idempotent and a resolved case refuses replies until reopened', async () => {
    const clientMessageId = crypto.randomUUID();
    const first = await call(casesController.replyToMyCase, {
      user,
      params: { caseId: userCaseId },
      body: { content: 'Adding detail to my case', clientMessageId },
      get: () => null,
    });
    expect(first.statusCode).toBe(201);
    const replay = await call(casesController.replyToMyCase, {
      user,
      params: { caseId: userCaseId },
      body: { content: 'Adding detail to my case', clientMessageId },
      get: () => null,
    });
    expect(replay.statusCode).toBe(200);
    const count = await db.query(
      'SELECT COUNT(*)::int AS n FROM support_conversation_messages WHERE conversation_id = $1',
      [userCaseId],
    );
    expect(count.rows[0].n).toBe(2);

    const resolved = await call(casesController.resolveMyCase, { user, params: { caseId: userCaseId } });
    expect(resolved.body.case.status).toBe('resolved');

    await expect(call(casesController.replyToMyCase, {
      user,
      params: { caseId: userCaseId },
      body: { content: 'Still broken' },
      get: () => null,
    })).rejects.toMatchObject({ statusCode: 409 });
  });

  test('reopen returns the case to the shared queue unassigned with a fresh clock', async () => {
    // Pretend an agent had owned it before resolution.
    const agent = await db.query(
      `INSERT INTO support_agents (user_id) VALUES ($1) RETURNING id`,
      [userId],
    ).catch(() => null);
    if (agent) {
      await db.query(
        'UPDATE support_conversations SET agent_id = $2 WHERE id = $1',
        [userCaseId, agent.rows[0].id],
      );
    }
    const before = Date.now();
    const reopened = await call(casesController.reopenMyCase, { user, params: { caseId: userCaseId } });
    expect(reopened.body.case.status).toBe('open');
    expect(reopened.body.case.reopened).toBe(true);

    const { rows } = await db.query(
      `SELECT agent_id, reopened_at, sla_due_at, sla_escalated_at
         FROM support_conversations WHERE id = $1`,
      [userCaseId],
    );
    expect(rows[0].agent_id).toBeNull();
    expect(rows[0].reopened_at).toBeTruthy();
    expect(new Date(rows[0].sla_due_at).getTime()).toBeGreaterThan(before);
    expect(rows[0].sla_escalated_at).toBeNull();
    if (agent) {
      await db.query('DELETE FROM support_agents WHERE id = $1', [agent.rows[0].id]).catch(() => {});
    }
  });

  test('the guest token opens exactly its own case', async () => {
    guestToken = generateCaseAccessToken();
    await db.query(
      'UPDATE support_conversations SET access_token_hash = $2 WHERE id = $1',
      [guestCaseId, hashCaseAccessToken(guestToken)],
    );

    const detail = await call(casesController.getGuestCase, {
      params: { caseId: guestCaseId },
      query: { t: guestToken },
      body: {},
      get: () => null,
    });
    expect(detail.body.case.case_number).toBe(guestCaseNumber);
    expect(detail.body.messages).toHaveLength(1);

    const reply = await call(casesController.replyToGuestCase, {
      params: { caseId: guestCaseId },
      query: {},
      body: { content: 'Guest follow-up', token: guestToken },
      get: () => null,
    });
    expect(reply.statusCode).toBe(201);

    await expect(call(casesController.getGuestCase, {
      params: { caseId: guestCaseId },
      query: { t: 'wrong-token' },
      body: {},
      get: () => null,
    })).rejects.toMatchObject({ statusCode: 404 });
  });
});
