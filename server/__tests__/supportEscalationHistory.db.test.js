'use strict';

/**
 * 289 (D-929): getEscalationHistory backs the Hub escalation-status
 * surface. Regression: the history select read u1.name/u2.name, but
 * users has no `name` column, so the endpoint 500d on every call and
 * no surface could ever show history.
 *
 * Opt-in disposable database:
 *   STATEMENT_TEST_DATABASE_URL=postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test
 *     npx jest __tests__/supportEscalationHistory.db.test.js
 */
function staffDbOptIn() {
  const value = process.env.STATEMENT_TEST_DATABASE_URL || '';
  if (!value) {
    if (process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
      throw new Error('STATEMENT_TEST_DATABASE_URL is required when STATEMENT_REQUIRE_DB_TESTS=true');
    }
    return '';
  }
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname);
  if (!loopback) {
    throw new Error('STATEMENT_TEST_DATABASE_URL must be a loopback database');
  }
  return value;
}

const url = staffDbOptIn();
if (url) process.env.DATABASE_URL = url;
jest.unmock('pg');
jest.unmock('../db');

const db = require('../db');
const { getEscalationHistory } = require('../controllers/escalationPoliciesController');

const suite = url ? describe : describe.skip;

function mockRes() {
  return {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}
async function call(handler, req) {
  const res = mockRes();
  const next = (err) => { if (err) next.error = err; };
  next.error = null;
  await handler({ headers: {}, ...req }, res, next);
  return { res, error: next.error };
}

const stamp = `${Date.now()}`;
const rid = require('crypto').randomBytes(2).toString('hex');
const uid = (tail) => `d0000000-0000-4000-8000-${rid}${tail}`;
const OWNER = uid('88888888');
const CUSTOMER = uid('99999999');
const AGENT_A = uid('aaaaaaaa');
const AGENT_B = uid('bbbbbbbb');
const ADMIN = uid('cccccccc');
const OUTSIDER = uid('dddddddd');
const CONVERSATION = uid('eeeeeeee');

let bizId;
let agentAId;
let agentBId;

async function insertUser(id, email, first, last) {
  await db.query(
    `INSERT INTO users (id, email, password_hash, first_name, last_name, is_active)
     VALUES ($1, $2, 'x', $3, $4, TRUE)
     ON CONFLICT (id) DO NOTHING`,
    [id, email, first, last],
  );
}

suite('289 escalation history endpoint (DB)', () => {
  afterAll(async () => { await db.end(); });
  beforeAll(async () => {
    await insertUser(OWNER, `esc-owner-${stamp}@example.com`, 'Olive', 'Owner');
    await insertUser(CUSTOMER, `esc-customer-${stamp}@example.com`, 'Casey', 'Customer');
    await insertUser(AGENT_A, `esc-agenta-${stamp}@example.com`, 'Amy', 'Agent');
    await insertUser(AGENT_B, `esc-agentb-${stamp}@example.com`, 'Ben', 'Agent');
    await insertUser(ADMIN, `esc-admin-${stamp}@example.com`, 'Ada', 'Admin');
    await insertUser(OUTSIDER, `esc-outsider-${stamp}@example.com`, 'Oscar', 'Outsider');
    const { rows: [biz] } = await db.query(
      `INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id`,
      [OWNER, `Esc History Biz ${stamp}`],
    );
    bizId = biz.id;
    const { rows: [emp] } = await db.query(
      `INSERT INTO support_employers (kind, business_id) VALUES ('business', $1) RETURNING id`,
      [bizId],
    );
    const employerId = emp.id;
    const { rows: [a] } = await db.query(
      `INSERT INTO support_agents (business_id, employer_id, user_id, role) VALUES ($1, $2, $3, 'agent') RETURNING id`,
      [bizId, employerId, AGENT_A],
    );
    agentAId = a.id;
    const { rows: [b] } = await db.query(
      `INSERT INTO support_agents (business_id, employer_id, user_id, role) VALUES ($1, $2, $3, 'supervisor') RETURNING id`,
      [bizId, employerId, AGENT_B],
    );
    agentBId = b.id;
    await db.query(
      `INSERT INTO support_conversations (id, business_id, customer_id, subject, status)
       VALUES ($1, $2, $3, 'Billing question', 'escalated')`,
      [CONVERSATION, bizId, CUSTOMER],
    );
    await db.query(
      `INSERT INTO escalation_history (conversation_id, business_id, from_agent_id, to_agent_id, escalation_step_number, escalation_reason)
       VALUES ($1, $2, $3, $4, 1, 'Needs a senior agent')`,
      [CONVERSATION, bizId, agentAId, agentBId],
    );
  });

  test('289: an admin reads the history with agent display names and the reason', async () => {
    const { res, error } = await call(getEscalationHistory, {
      user: { id: ADMIN, role: 'admin' },
      params: { businessId: String(bizId), conversationId: CONVERSATION },
    });
    expect(error).toBeNull();
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].from_agent_name).toBe('Amy Agent');
    expect(res.body.data[0].to_agent_name).toBe('Ben Agent');
    expect(res.body.data[0].escalation_reason).toBe('Needs a senior agent');
  });

  test('289: an unknown conversation 404s', async () => {
    const { res, error } = await call(getEscalationHistory, {
      user: { id: ADMIN, role: 'admin' },
      params: { businessId: String(bizId), conversationId: uid('ffffffff') },
    });
    expect(error).toBeNull();
    expect(res.statusCode).toBe(404);
  });

  test('289: a user with no access to the business 403s', async () => {
    const { res, error } = await call(getEscalationHistory, {
      user: { id: OUTSIDER, role: 'customer' },
      params: { businessId: String(bizId), conversationId: CONVERSATION },
    });
    expect(error).toBeNull();
    expect(res.statusCode).toBe(403);
  });
});
