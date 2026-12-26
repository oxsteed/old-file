'use strict';

/**
 * __tests__/supportCaseUnification.db.test.js
 *
 * One Door, One Case gate against the REAL migrated schema:
 * createSupportCase writes the one case shape and replays safely.
 *
 * History: this suite also re-executed the Phase 1 cutover migration
 * over seeded legacy ticket rows (ticket becomes a case, linked pair
 * merges, restaurant case folds in). Phase 4 dropped the legacy
 * tables those fixtures seeded, so the fold tests retired with them;
 * the fold itself ran in production on 2026-12-24 and the migration
 * remains in history.
 */

const crypto = require('crypto');

const url = process.env.STATEMENT_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/credit_statement_test') {
    throw new Error('Case unification fixtures require the disposable statement test database');
  }
  process.env.DATABASE_URL = url;
}
jest.unmock('pg');
jest.unmock('../db');
const db = require('../db');
const { createSupportCase } = require('../services/supportCaseService');

const describeDb = url ? describe : describe.skip;
const marker = crypto.randomBytes(5).toString('hex');

describeDb('support case unification (Phase 1)', () => {
  let userId;

  beforeAll(async () => {
    const user = await db.query(
      `INSERT INTO users (email, password_hash, first_name, last_name)
       VALUES ($1, 'x', 'Case', 'Fixture') RETURNING id`,
      [`case-fixture-${marker}@example.com`],
    );
    userId = user.rows[0].id;
  });

  afterAll(async () => {
    const clean = async (sql, params) => { try { await db.query(sql, params); } catch (_) { /* tolerated */ } };
    await clean(`DELETE FROM users WHERE id = $1`, [userId]);
    await db.end().catch(() => {});
  });

  test('createSupportCase writes the one case shape and replays safely', async () => {
    const clientRequestId = crypto.randomUUID();
    const first = await createSupportCase(db, {
      userId,
      message: 'My payout is missing\nIt has been three days',
      area: 'money_credit',
      priority: 'high',
      clientRequestId,
      clientMessageId: clientRequestId,
    });
    expect(first.caseNumber).toBeGreaterThan(0);
    expect(first.replayed).toBe(false);

    const stored = await db.query(
      `SELECT * FROM support_conversations WHERE id = $1`,
      [first.id],
    );
    expect(stored.rows[0].subject).toBe('My payout is missing');
    expect(stored.rows[0].area).toBe('money_credit');
    const due = new Date(stored.rows[0].sla_due_at).getTime();
    expect(due - Date.now()).toBeGreaterThan(3.5 * 60 * 60 * 1000);
    expect(due - Date.now()).toBeLessThan(4.5 * 60 * 60 * 1000);

    const replay = await createSupportCase(db, {
      userId,
      message: 'My payout is missing\nIt has been three days',
      area: 'money_credit',
      priority: 'high',
      clientRequestId,
      clientMessageId: clientRequestId,
    });
    expect(replay.id).toBe(first.id);
    expect(replay.replayed).toBe(true);
    const messages = await db.query(
      `SELECT COUNT(*)::int AS n FROM support_conversation_messages WHERE conversation_id = $1`,
      [first.id],
    );
    expect(messages.rows[0].n).toBe(1);

    await db.query(`DELETE FROM support_conversation_messages WHERE conversation_id = $1`, [first.id]);
    try { await db.query(`DELETE FROM support_conversations WHERE id = $1`, [first.id]); } catch (_) { /* lifecycle guard tolerated */ }
  });
});
