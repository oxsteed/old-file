'use strict';

/**
 * __tests__/supportTicketSlaJob.db.test.js
 *
 * DB-backed tests for the support SLA sweeper (review P1-17-F05).
 * One Case Phase 3: the sweeper reads cases (support_conversations
 * rows with a case_number), not support_tickets:
 *  - open, unclaimed, past-due cases are escalated exactly once
 *  - priority bumps one level (urgent stays urgent)
 *  - claimed or not-yet-due cases are left alone
 *  - plain conversations without a case number are never swept
 */

const crypto = require('crypto');
const schema = `sla_job_${crypto.randomBytes(6).toString('hex')}`;
const url = process.env.STATEMENT_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/credit_statement_test') {
    throw new Error('SLA job fixtures require the disposable statement test database');
  }
  target.searchParams.set('options', `-c search_path=${schema},public`);
  process.env.DATABASE_URL = target.toString();
}
jest.unmock('pg');
jest.unmock('../db');
jest.mock('../services/socketService', () => ({ broadcastToAdmins: jest.fn() }));
const db = require('../db');
const { sweepSupportTicketSla, bumpPriority } = require('../jobs/supportTicketSlaJob');
const { broadcastToAdmins } = require('../services/socketService');

const describeDb = url ? describe : describe.skip;

describeDb('support case SLA sweeper', () => {
  beforeAll(async () => {
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`CREATE TABLE ${schema}.support_conversations (
      id SERIAL PRIMARY KEY,
      case_number INTEGER,
      priority TEXT NOT NULL DEFAULT 'normal',
      status TEXT NOT NULL DEFAULT 'open',
      agent_id INTEGER,
      sla_due_at TIMESTAMPTZ,
      sla_escalated_at TIMESTAMPTZ,
      metadata JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    // Minimal staff tables so the sweep's shared staff resolution runs
    // its real SQL (no rows: zero staff, so the round stamps without a
    // sendNotification fan-out that would need the notifications table).
    await db.query(`CREATE TABLE ${schema}.users (
      id UUID PRIMARY KEY,
      role TEXT,
      is_active BOOLEAN,
      deleted_at TIMESTAMPTZ,
      email TEXT
    )`);
    await db.query(`CREATE TABLE ${schema}.admin_notification_prefs (
      admin_id UUID PRIMARY KEY,
      safety_on_call BOOLEAN NOT NULL DEFAULT FALSE,
      email_notifications BOOLEAN NOT NULL DEFAULT TRUE
    )`);
    await db.query(`CREATE TABLE ${schema}.admin_permission_grants (
      id SERIAL PRIMARY KEY,
      grantee_id UUID,
      permissions JSONB,
      region_id UUID,
      revoked_at TIMESTAMPTZ,
      expires_at TIMESTAMPTZ
    )`);
  });

  afterAll(async () => { await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`); await db.end(); });
  beforeEach(async () => {
    await db.query('DELETE FROM support_conversations');
    broadcastToAdmins.mockClear();
  });

  async function supportCase(overrides = {}) {
    const { rows: [t] } = await db.query(
      `INSERT INTO support_conversations (case_number, priority, status, agent_id, sla_due_at, sla_escalated_at)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [
        overrides.case_number === undefined ? 1000 + Math.floor(Math.random() * 100000) : overrides.case_number,
        overrides.priority || 'normal',
        overrides.status || 'open',
        overrides.agent_id || null,
        overrides.sla_due_at === undefined ? new Date(Date.now() - 3600000).toISOString() : overrides.sla_due_at,
        overrides.sla_escalated_at || null,
      ]
    );
    return t;
  }

  async function state(id) {
    return (await db.query('SELECT * FROM support_conversations WHERE id = $1', [id])).rows[0];
  }

  test('escalates a past-due open unclaimed case once, bumping priority', async () => {
    const t = await supportCase({ priority: 'normal' });
    const result = await sweepSupportTicketSla(db);
    expect(result.escalated).toBe(1);
    const after = await state(t.id);
    expect(after.priority).toBe('high');
    expect(after.sla_escalated_at).not.toBeNull();
    expect(after.metadata.sla_breached_priority).toBe('normal');
    expect(after.metadata.sla_escalation_count).toBe(1);
    expect(broadcastToAdmins).toHaveBeenCalledTimes(1);

    // Second sweep must not re-escalate.
    broadcastToAdmins.mockClear();
    const again = await sweepSupportTicketSla(db);
    expect(again.escalated).toBe(0);
    expect(broadcastToAdmins).not.toHaveBeenCalled();
  });

  test('re-escalates an unclaimed case after the cadence, then not again until it elapses', async () => {
    const fiveHoursAgo = new Date(Date.now() - 5 * 3600000).toISOString();
    const t = await supportCase({ priority: 'high', sla_escalated_at: fiveHoursAgo });
    await db.query(
      `UPDATE support_conversations SET metadata = $2::jsonb WHERE id = $1`,
      [t.id, JSON.stringify({ sla_escalation_count: 1 })]
    );

    const result = await sweepSupportTicketSla(db);
    expect(result).toEqual(expect.objectContaining({ escalated: 0, reescalated: 1 }));
    const after = await state(t.id);
    expect(after.metadata.sla_last_reescalated_at).toBeTruthy();
    expect(after.metadata.sla_escalation_count).toBe(2);
    expect(broadcastToAdmins).toHaveBeenCalledTimes(1);

    // Immediate re-sweep: the cadence has not elapsed, so no second alert.
    broadcastToAdmins.mockClear();
    const again = await sweepSupportTicketSla(db);
    expect(again).toEqual(expect.objectContaining({ escalated: 0, reescalated: 0 }));
    expect(broadcastToAdmins).not.toHaveBeenCalled();
  });

  test('does not re-escalate within the cadence', async () => {
    const oneHourAgo = new Date(Date.now() - 3600000).toISOString();
    const t = await supportCase({ priority: 'high', sla_escalated_at: oneHourAgo });
    await db.query(
      `UPDATE support_conversations SET metadata = $2::jsonb WHERE id = $1`,
      [t.id, JSON.stringify({ sla_escalation_count: 1 })]
    );

    const result = await sweepSupportTicketSla(db);
    expect(result).toEqual(expect.objectContaining({ escalated: 0, reescalated: 0 }));
    expect((await state(t.id)).metadata.sla_last_reescalated_at).toBeUndefined();
    expect(broadcastToAdmins).not.toHaveBeenCalled();
  });

  test('urgent stays urgent (top of the ladder)', async () => {
    const t = await supportCase({ priority: 'urgent' });
    await sweepSupportTicketSla(db);
    const after = await state(t.id);
    expect(after.priority).toBe('urgent');
    expect(after.sla_escalated_at).not.toBeNull();
  });

  test('leaves claimed, not-due, closed, and non-case conversations alone', async () => {
    const claimed = await supportCase({ agent_id: 42 });
    const future = await supportCase({ sla_due_at: new Date(Date.now() + 3600000).toISOString() });
    const closed = await supportCase({ status: 'closed' });
    const plainConversation = await supportCase({ case_number: null });
    const result = await sweepSupportTicketSla(db);
    expect(result.escalated).toBe(0);
    for (const id of [claimed.id, future.id, closed.id, plainConversation.id]) {
      expect((await state(id)).sla_escalated_at).toBeNull();
    }
    expect(broadcastToAdmins).not.toHaveBeenCalled();
  });

  test('bumpPriority ladder', () => {
    expect(bumpPriority('low')).toBe('normal');
    expect(bumpPriority('normal')).toBe('high');
    expect(bumpPriority('high')).toBe('urgent');
    expect(bumpPriority('urgent')).toBe('urgent');
    expect(bumpPriority('bogus')).toBe('urgent');
  });
});
