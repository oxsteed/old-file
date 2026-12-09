'use strict';

/**
 * 290 (D-930) / G5-R21 (D-1841): conversation-linked reassignment
 * requests. The assigned agent raises a reassignment_request against a
 * support conversation; resolving one with a target parks it as
 * acknowledged with the move pending (the move itself goes through the
 * workspace reassign path, D-960), resolving without one closes it.
 *
 * Opt-in disposable database:
 *   STATEMENT_TEST_DATABASE_URL=postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test
 *     npx jest __tests__/workConversationReassignment.db.test.js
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
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
  sendBulkNotification: jest.fn().mockResolvedValue(undefined),
  deriveIdempotencyKey: jest.requireActual('../services/notificationService').deriveIdempotencyKey,
}));

const db = require('../db');
const { raiseException, myExceptions, updateException } = require('../services/businessOwner/workJobsService');

const suite = url ? describe : describe.skip;

const stamp = `${Date.now()}`;
const rid = require('crypto').randomBytes(2).toString('hex');
const uid = (tail) => `d0000000-0000-4000-8000-${rid}${tail}`;
const OWNER = uid('11111111');
const CUSTOMER = uid('22222222');
const AGENT_A = uid('33333333');
const AGENT_B = uid('44444444');
const CONVERSATION = uid('55555555');
const OTHER_CONVERSATION = uid('66666666');

let bizId;
let biz2Id;
let agentAId;

async function insertUser(id, email, first, last) {
  await db.query(
    `INSERT INTO users (id, email, password_hash, first_name, last_name, is_active)
     VALUES ($1, $2, 'x', $3, $4, TRUE)
     ON CONFLICT (id) DO NOTHING`,
    [id, email, first, last],
  );
}

const memberCtx = { role: 'employee', permissions: [] };
const ownerCtx = { role: 'owner', permissions: [] };

suite('290 conversation reassignment requests (DB)', () => {
  beforeAll(async () => {
    await insertUser(OWNER, `conv-owner-${stamp}@example.com`, 'Olive', 'Owner');
    await insertUser(CUSTOMER, `conv-customer-${stamp}@example.com`, 'Casey', 'Customer');
    await insertUser(AGENT_A, `conv-agenta-${stamp}@example.com`, 'Amy', 'Agent');
    await insertUser(AGENT_B, `conv-agentb-${stamp}@example.com`, 'Ben', 'Agent');
    const { rows: [biz] } = await db.query(
      `INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id`,
      [OWNER, `Conv Reassign Biz ${stamp}`],
    );
    bizId = biz.id;
    const { rows: [biz2] } = await db.query(
      `INSERT INTO businesses (user_id, business_name) VALUES ($1, $2) RETURNING id`,
      [OWNER, `Conv Reassign Biz 2 ${stamp}`],
    );
    biz2Id = biz2.id;
    const { rows: [emp] } = await db.query(
      `INSERT INTO support_employers (kind, business_id) VALUES ('business', $1) RETURNING id`,
      [bizId],
    );
    const { rows: [a] } = await db.query(
      `INSERT INTO support_agents (business_id, employer_id, user_id, role) VALUES ($1, $2, $3, 'agent') RETURNING id`,
      [bizId, emp.id, AGENT_A],
    );
    agentAId = a.id;
    await db.query(
      `INSERT INTO support_agents (business_id, employer_id, user_id, role) VALUES ($1, $2, $3, 'agent')`,
      [bizId, emp.id, AGENT_B],
    );
    await db.query(
      `INSERT INTO support_conversations (id, business_id, customer_id, agent_id, subject, status)
       VALUES ($1, $2, $3, $4, 'Billing question', 'open')`,
      [CONVERSATION, bizId, CUSTOMER, agentAId],
    );
    await db.query(
      `INSERT INTO support_conversations (id, business_id, customer_id, subject, status)
       VALUES ($1, $2, $3, 'Other business question', 'open')`,
      [OTHER_CONVERSATION, biz2Id, CUSTOMER],
    );
  });

  test('290: the assigned agent raises a reassignment request on their conversation', async () => {
    const row = await raiseException(bizId, AGENT_A, memberCtx, {
      kind: 'reassignment_request',
      category: 'workload',
      description: 'Too many chats open to take this one well',
      conversation_id: CONVERSATION,
      request_id: `conv-reassign-${stamp}-1`,
    });
    expect(row.conversation_id).toBe(CONVERSATION);
    expect(row.kind).toBe('reassignment_request');
    expect(row.status).toBe('open');

    const mine = await myExceptions(bizId, AGENT_A);
    const found = mine.raised.find((e) => String(e.id) === String(row.id));
    expect(found.conversation_id).toBe(CONVERSATION);
    expect(found.conversation_subject).toBe('Billing question');
  });

  test('290: a member who is not the assigned agent cannot raise on the conversation', async () => {
    await expect(raiseException(bizId, AGENT_B, memberCtx, {
      kind: 'reassignment_request',
      category: 'workload',
      description: 'Trying to reassign someone elses chat',
      conversation_id: CONVERSATION,
      request_id: `conv-reassign-${stamp}-2`,
    })).rejects.toMatchObject({ status: 404 });
  });

  test('290: a conversation from another business cannot be raised on', async () => {
    await expect(raiseException(bizId, AGENT_A, memberCtx, {
      kind: 'reassignment_request',
      category: 'workload',
      description: 'Trying to raise on another business chat',
      conversation_id: OTHER_CONVERSATION,
      request_id: `conv-reassign-${stamp}-3`,
    })).rejects.toMatchObject({ status: 404 });
  });

  test('290: resolving with a target parks as move-pending; resolving without one closes the request', async () => {
    const row = await raiseException(bizId, AGENT_A, memberCtx, {
      kind: 'reassignment_request',
      category: 'skills',
      description: 'Needs a billing specialist for this one',
      conversation_id: CONVERSATION,
      request_id: `conv-reassign-${stamp}-4`,
    });
    // G5-R21 (D-1841): the request stays open as acknowledged with the
    // pending target recorded, instead of 400ing or closing unmoved.
    const pending = await updateException(bizId, OWNER, ownerCtx, row.id, {
      status: 'resolved', resolution: 'Moving it through the workspace', reassign_to_user_id: AGENT_B,
    });
    expect(pending.status).toBe('acknowledged');
    expect(pending.move_pending_to).toBe(AGENT_B);
    expect(String(pending.routed_to)).toBe(String(AGENT_B));
    expect(pending.resolution).toMatch(/Move pending/);

    const closed = await updateException(bizId, OWNER, ownerCtx, row.id, {
      status: 'resolved', resolution: 'Handled: reassigned through the workspace',
    });
    expect(closed.status).toBe('resolved');
  });
});
