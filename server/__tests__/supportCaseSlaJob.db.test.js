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
  target.searchParams.set('options', `-c search_path=${schema},public -c timezone=UTC`);
  process.env.DATABASE_URL = target.toString();
}
jest.unmock('pg');
jest.unmock('../db');
jest.mock('../services/socketService', () => ({ broadcastToAdmins: jest.fn() }));
jest.mock('../services/websocketService', () => ({ broadcastToAdmins: jest.fn() }));
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn() }));
jest.mock('../services/supportNotificationService', () => {
  const actual = jest.requireActual('../services/supportNotificationService');
  return { ...actual, resolveSupportStaffIds: jest.fn(actual.resolveSupportStaffIds), notifySupportStaff: jest.fn(actual.notifySupportStaff) };
});
const db = require('../db');
const { sweepSupportCaseSla, bumpPriority } = require('../jobs/supportCaseSlaJob');
const { broadcastToAdmins } = require('../services/socketService');
const staff = require('../services/supportNotificationService');
const notification = require('../services/notificationService');
const websocket = require('../services/websocketService');
const { runSupportSlaMonitor } = require('../services/supportSlaMonitor');
const realStaff = jest.requireActual('../services/supportNotificationService');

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
      business_id INTEGER,
      subject TEXT,
      linked_type TEXT,
      assigned_at TIMESTAMP,
      reopened_at TIMESTAMPTZ,
      resolved_at TIMESTAMP,
      first_response_at TIMESTAMP,
      sla_first_response_target TIMESTAMP,
      sla_resolution_target TIMESTAMP,
      sla_first_response_breached BOOLEAN DEFAULT FALSE,
      sla_resolution_breached BOOLEAN DEFAULT FALSE,
      sla_due_at TIMESTAMPTZ,
      sla_escalated_at TIMESTAMPTZ,
      metadata JSONB,
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    )`);
    await db.query(`CREATE TABLE ${schema}.support_agents (id INTEGER PRIMARY KEY, user_id UUID)`);
    await db.query(`INSERT INTO support_agents VALUES
      (42, '10000000-0000-4000-8000-000000000042'),
      (43, '10000000-0000-4000-8000-000000000043')`);
    // Minimal staff tables so the sweep's shared staff resolution runs
    // its real SQL. The tests seed an active scoped recipient before each run;
    // delivery is mocked with explicit durable acknowledgement.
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
    await db.query("DELETE FROM users");
    await db.query("INSERT INTO users(id,role,is_active) VALUES ('10000000-0000-4000-8000-000000000042','super_admin',TRUE)");
    broadcastToAdmins.mockClear();
    websocket.broadcastToAdmins.mockClear();
    staff.resolveSupportStaffIds.mockReset().mockImplementation(realStaff.resolveSupportStaffIds);
    staff.notifySupportStaff.mockReset().mockImplementation(realStaff.notifySupportStaff);
    notification.sendNotification.mockReset().mockResolvedValue({ success: true, delivered: { inApp: true } });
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
    const result = await sweepSupportCaseSla(db);
    expect(result.escalated).toBe(1);
    const after = await state(t.id);
    expect(after.priority).toBe('high');
    expect(after.sla_escalated_at).not.toBeNull();
    expect(after.metadata.sla_breached_priority).toBe('normal');
    expect(after.metadata.sla_escalation_count).toBe(1);
    expect(broadcastToAdmins).toHaveBeenCalledTimes(1);

    // Second sweep must not re-escalate.
    broadcastToAdmins.mockClear();
    const again = await sweepSupportCaseSla(db);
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

    const result = await sweepSupportCaseSla(db);
    expect(result).toEqual(expect.objectContaining({ escalated: 0, reescalated: 1 }));
    const after = await state(t.id);
    expect(after.metadata.sla_last_reescalated_at).toBeTruthy();
    expect(after.metadata.sla_escalation_count).toBe(2);
    expect(broadcastToAdmins).toHaveBeenCalledTimes(1);

    // Immediate re-sweep: the cadence has not elapsed, so no second alert.
    broadcastToAdmins.mockClear();
    const again = await sweepSupportCaseSla(db);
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

    const result = await sweepSupportCaseSla(db);
    expect(result).toEqual(expect.objectContaining({ escalated: 0, reescalated: 0 }));
    expect((await state(t.id)).metadata.sla_last_reescalated_at).toBeUndefined();
    expect(broadcastToAdmins).not.toHaveBeenCalled();
  });

  test('urgent stays urgent (top of the ladder)', async () => {
    const t = await supportCase({ priority: 'urgent' });
    await sweepSupportCaseSla(db);
    const after = await state(t.id);
    expect(after.priority).toBe('urgent');
    expect(after.sla_escalated_at).not.toBeNull();
  });

  test('leaves claimed, not-due, closed, and non-case conversations alone', async () => {
    const claimed = await supportCase({ agent_id: 42 });
    const future = await supportCase({ sla_due_at: new Date(Date.now() + 3600000).toISOString() });
    const closed = await supportCase({ status: 'closed' });
    const plainConversation = await supportCase({ case_number: null });
    const result = await sweepSupportCaseSla(db);
    expect(result.escalated).toBe(0);
    for (const id of [claimed.id, future.id, closed.id, plainConversation.id]) {
      expect((await state(id)).sla_escalated_at).toBeNull();
    }
    expect(broadcastToAdmins).not.toHaveBeenCalled();
  });

  function fakeStaff() {
    staff.resolveSupportStaffIds.mockResolvedValue(['10000000-0000-4000-8000-000000000042']);
    staff.notifySupportStaff.mockResolvedValue({ notified: 1, failed: 0, recipients: 1 });
  }

  test.each([false, true])('no claim-SLA alert after resolution during staff lookup (repeat=%s)', async (repeat) => {
    const t = await supportCase({ sla_escalated_at: repeat ? new Date(Date.now() - 5 * 3600000).toISOString() : null });
    fakeStaff();
    staff.resolveSupportStaffIds.mockImplementationOnce(async () => {
      await db.query("UPDATE support_conversations SET status='resolved', resolved_at=NOW() WHERE id=$1", [t.id]);
      return ['10000000-0000-4000-8000-000000000042'];
    });
    const result = await sweepSupportCaseSla(db);
    expect(result).toEqual({ escalated: repeat ? 0 : 1, reescalated: 0 });
    expect(staff.notifySupportStaff).not.toHaveBeenCalled();
    expect(broadcastToAdmins).not.toHaveBeenCalled();
    expect((await state(t.id)).metadata?.sla_last_reescalated_at).toBeUndefined();
  });

  test('old 4h re-alert skips already claimed, resolved, closed or merged cases', async () => {
    const stale = new Date(Date.now() - 5 * 3600000).toISOString();
    for (const overrides of [{ agent_id: 42 }, { status: 'resolved' }, { status: 'closed' }, { status: 'merged' }]) {
      await supportCase({ ...overrides, sla_escalated_at: stale });
    }
    fakeStaff();
    expect(await sweepSupportCaseSla(db)).toEqual({ escalated: 0, reescalated: 0 });
    expect(staff.notifySupportStaff).not.toHaveBeenCalled();
    expect(broadcastToAdmins).not.toHaveBeenCalled();
  });

  test('4h case claim during staff resolution suppresses stale unclaimed reminder', async () => {
    const t = await supportCase({ sla_escalated_at: new Date(Date.now() - 5 * 3600000).toISOString() });
    fakeStaff();
    staff.resolveSupportStaffIds.mockImplementationOnce(async () => {
      await db.query("UPDATE support_conversations SET agent_id=42,assigned_at=NOW() WHERE id=$1", [t.id]);
      return ['10000000-0000-4000-8000-000000000042'];
    });
    expect(await sweepSupportCaseSla(db)).toEqual({ escalated: 0, reescalated: 0 });
    expect(staff.notifySupportStaff).not.toHaveBeenCalled();
    expect(broadcastToAdmins).not.toHaveBeenCalled();
    expect((await state(t.id)).metadata?.sla_last_reescalated_at).toBeUndefined();
  });

  test('claim or revised deadline after selection prevents old first escalation', async () => {
    const claimed = await supportCase();
    const postponed = await supportCase();
    const wrapped = { query: async (sql, params) => {
      const result = await db.query(sql, params);
      if (/SELECT[\s\S]*sla_escalated_at IS NULL[\s\S]*LIMIT/.test(sql)) {
        await db.query('UPDATE support_conversations SET agent_id=42 WHERE id=$1', [claimed.id]);
        await db.query("UPDATE support_conversations SET sla_due_at=NOW()+INTERVAL '4 hours' WHERE id=$1", [postponed.id]);
      }
      return result;
    } };
    fakeStaff();
    expect(await sweepSupportCaseSla(wrapped)).toEqual({ escalated: 0, reescalated: 0 });
    expect((await state(claimed.id)).sla_escalated_at).toBeNull();
    expect((await state(postponed.id)).sla_escalated_at).toBeNull();
    expect(staff.notifySupportStaff).not.toHaveBeenCalled();
    expect(broadcastToAdmins).not.toHaveBeenCalled();
  });

  test('first notify failure retries the exact first round and never re-alerts immediately', async () => {
    const t = await supportCase();
    fakeStaff();
    staff.notifySupportStaff.mockResolvedValueOnce({ notified: 0, failed: 1, recipients: 1 });
    expect(await sweepSupportCaseSla(db)).toEqual({ escalated: 1, reescalated: 0 });
    const key = staff.notifySupportStaff.mock.calls[0][0].idempotencyKeyPrefix;
    expect((await state(t.id)).metadata.sla_first_notification_pending).toBe(true);
    expect(await sweepSupportCaseSla(db)).toEqual({ escalated: 0, reescalated: 0 });
    expect(staff.notifySupportStaff.mock.calls[1][0].idempotencyKeyPrefix).toBe(key);
    expect((await state(t.id)).metadata.sla_first_notification_pending).toBeUndefined();
    expect((await state(t.id)).metadata.sla_first_notified_at).toBeTruthy();
    expect(await sweepSupportCaseSla(db)).toEqual({ escalated: 0, reescalated: 0 });
    expect(staff.notifySupportStaff).toHaveBeenCalledTimes(2);
  });

  test('failed repeat fan-out preserves exact round key until confirmed delivery', async () => {
    const t = await supportCase({ sla_escalated_at: new Date(Date.now() - 5 * 3600000).toISOString() });
    fakeStaff();
    staff.notifySupportStaff.mockResolvedValueOnce({ notified: 0, failed: 1, recipients: 1 });
    expect(await sweepSupportCaseSla(db)).toEqual({ escalated: 0, reescalated: 0 });
    expect((await state(t.id)).metadata?.sla_last_reescalated_at).toBeUndefined();
    expect(await sweepSupportCaseSla(db)).toEqual({ escalated: 0, reescalated: 1 });
    expect(staff.notifySupportStaff.mock.calls[0][0].idempotencyKeyPrefix).toBe(staff.notifySupportStaff.mock.calls[1][0].idempotencyKeyPrefix);
    expect((await state(t.id)).metadata.sla_last_reescalated_at).toBeTruthy();
    expect(await sweepSupportCaseSla(db)).toEqual({ escalated: 0, reescalated: 0 });
    expect(staff.notifySupportStaff).toHaveBeenCalledTimes(2);
  });

  test('reopened claim cycle resets previous re-alert metadata instead of immediate repeat', async () => {
    const t = await supportCase();
    await db.query("UPDATE support_conversations SET reopened_at=NOW(), metadata=$2::jsonb WHERE id=$1", [
      t.id, JSON.stringify({ sla_last_reescalated_at: new Date(Date.now() - 10 * 3600000).toISOString(), sla_escalation_count: 3 }),
    ]);
    fakeStaff();
    expect(await sweepSupportCaseSla(db)).toEqual({ escalated: 1, reescalated: 0 });
    expect((await state(t.id)).metadata.sla_last_reescalated_at).toBeUndefined();
    expect((await state(t.id)).metadata.sla_escalation_count).toBe(1);
    expect(staff.notifySupportStaff).toHaveBeenCalledTimes(1);
  });

  test('re-alert resolving during dispatch cannot stamp old round or send stale socket event', async () => {
    const t = await supportCase({ sla_escalated_at: new Date(Date.now() - 5 * 3600000).toISOString() });
    fakeStaff();
    staff.notifySupportStaff.mockImplementationOnce(async () => {
      await db.query("UPDATE support_conversations SET status='closed' WHERE id=$1", [t.id]);
      return { notified: 1, failed: 0, recipients: 1 };
    });
    expect(await sweepSupportCaseSla(db)).toEqual({ escalated: 0, reescalated: 0 });
    expect(staff.notifySupportStaff).toHaveBeenCalledTimes(1);
    expect((await state(t.id)).metadata?.sla_last_reescalated_at).toBeUndefined();
    expect(broadcastToAdmins).not.toHaveBeenCalled();
  });

  async function generalConversation(overrides = {}) {
    const t = await supportCase({ agent_id: 42, ...overrides });
    await db.query(`UPDATE support_conversations
      SET assigned_at=NOW(), sla_first_response_target=NOW()-INTERVAL '1 hour',
          sla_resolution_target=NOW()-INTERVAL '1 hour' WHERE id=$1`, [t.id]);
    return t;
  }

  async function monitorWithAfterSelection(change) {
    const connect = db.connect.bind(db);
    const spy = jest.spyOn(db, 'connect').mockImplementationOnce(async () => {
      const client = await connect();
      return {
        query: async (sql, params) => {
          const result = await client.query(sql, params);
          if (/FROM support_conversations sc/.test(sql) && /LIMIT 100/.test(sql)) await change(client);
          return result;
        },
        release: client.release.bind(client),
      };
    });
    try { return await runSupportSlaMonitor(); }
    finally { spy.mockRestore(); }
  }

  test.each(['resolved', 'closed', 'merged'])('general SLA skips %s after selection without marking historical flags', async status => {
    const t = await generalConversation();
    expect(await monitorWithAfterSelection(client => client.query(
      "UPDATE support_conversations SET status=$2,resolved_at=NOW() WHERE id=$1", [t.id,status],
    ))).toEqual({ locked: true, updated: 0 });
    expect(websocket.broadcastToAdmins).not.toHaveBeenCalled();
    expect(notification.sendNotification).not.toHaveBeenCalled();
    expect((await state(t.id)).sla_first_response_breached).toBe(false);
    expect((await state(t.id)).sla_resolution_breached).toBe(false);
  });

  test('Marketplace internal obligation cases bypass both general SLA alert workers', async () => {
    const unclaimed = await supportCase();
    const assigned = await generalConversation();
    await db.query(
      "UPDATE support_conversations SET linked_type='marketplace_sla_obligation' WHERE id IN ($1,$2)",
      [unclaimed.id, assigned.id],
    );
    fakeStaff();
    expect(await sweepSupportCaseSla(db)).toEqual({ escalated: 0, reescalated: 0 });
    expect(await runSupportSlaMonitor()).toEqual({ locked: true, updated: 0 });
    expect((await state(unclaimed.id)).sla_escalated_at).toBeNull();
    expect((await state(assigned.id)).sla_first_response_breached).toBe(false);
    expect((await state(assigned.id)).sla_resolution_breached).toBe(false);
    expect(staff.notifySupportStaff).not.toHaveBeenCalled();
    expect(notification.sendNotification).not.toHaveBeenCalled();
    expect(broadcastToAdmins).not.toHaveBeenCalled();
    expect(websocket.broadcastToAdmins).not.toHaveBeenCalled();
  });

  test('general monitor recalculates breach kind and assignee after selection', async () => {
    const t = await generalConversation();
    expect(await monitorWithAfterSelection(client => client.query(
      "UPDATE support_conversations SET agent_id=43, assigned_at=NOW(), sla_first_response_target=NOW()+INTERVAL '1 hour' WHERE id=$1", [t.id],
    ))).toEqual({ locked: true, updated: 1 });
    expect(notification.sendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: '10000000-0000-4000-8000-000000000043',
      idempotencyKey: expect.stringMatching(/:fr0:res1:/),
    }));
    expect(websocket.broadcastToAdmins).toHaveBeenCalledWith('support:sla-breached', expect.objectContaining({ agentId: 43, firstResponseBreach: false, resolutionBreach: true }));
    expect((await state(t.id)).sla_first_response_breached).toBe(false);
    expect((await state(t.id)).sla_resolution_breached).toBe(true);
  });

  test('general old-recipient delivery cannot acknowledge reassigned conversation; new agent gets distinct key', async () => {
    const t = await generalConversation();
    notification.sendNotification.mockImplementationOnce(async () => {
      await db.query("UPDATE support_conversations SET agent_id=43, assigned_at=NOW() WHERE id=$1", [t.id]);
      return { success: true, delivered: { inApp: true } };
    });
    expect(await runSupportSlaMonitor()).toEqual({ locked: true, updated: 0 });
    expect((await state(t.id)).sla_first_response_breached).toBe(false);
    expect(await runSupportSlaMonitor()).toEqual({ locked: true, updated: 1 });
    const [first, next] = notification.sendNotification.mock.calls.map(call => call[0]);
    expect(first.userId).toBe('10000000-0000-4000-8000-000000000042');
    expect(next.userId).toBe('10000000-0000-4000-8000-000000000043');
    expect(next.idempotencyKey).not.toBe(first.idempotencyKey);
    expect((await state(t.id)).sla_first_response_breached).toBe(true);
  });

  test('general target change or terminal transition during delivery prevents stale acknowledgement', async () => {
    const t = await generalConversation();
    notification.sendNotification.mockImplementationOnce(async () => {
      await db.query("UPDATE support_conversations SET status='resolved', resolved_at=NOW(), sla_resolution_target=NOW()+INTERVAL '1 hour' WHERE id=$1", [t.id]);
      return { success: true, delivered: { inApp: true } };
    });
    expect(await runSupportSlaMonitor()).toEqual({ locked: true, updated: 0 });
    expect((await state(t.id)).sla_first_response_breached).toBe(false);
    expect((await state(t.id)).sla_resolution_breached).toBe(false);
    expect(await runSupportSlaMonitor()).toEqual({ locked: true, updated: 0 });
    expect(notification.sendNotification).toHaveBeenCalledTimes(1);
  });

  test('general active late response remains a historical breach after response arrived', async () => {
    const t = await generalConversation();
    await db.query("UPDATE support_conversations SET first_response_at=NOW(), sla_resolution_target=NOW()+INTERVAL '1 hour' WHERE id=$1", [t.id]);
    expect(await runSupportSlaMonitor()).toEqual({ locked: true, updated: 1 });
    expect((await state(t.id)).sla_first_response_breached).toBe(true);
    expect((await state(t.id)).sla_resolution_breached).toBe(false);
  });

  test('case live channel guard suppresses after claim between delivery legs', async () => {
    const t = await supportCase({ sla_escalated_at: new Date(Date.now() - 5 * 3600000).toISOString() });
    fakeStaff();
    staff.notifySupportStaff.mockImplementationOnce(async ({ beforeDispatch }) => {
      expect(await beforeDispatch('10000000-0000-4000-8000-000000000042')).toBe(true);
      await db.query("UPDATE support_conversations SET agent_id=42, assigned_at=NOW() WHERE id=$1", [t.id]);
      expect(await beforeDispatch('10000000-0000-4000-8000-000000000042')).toBe(false);
      return { notified: 0, failed: 1 };
    });
    expect(await sweepSupportCaseSla(db)).toEqual({ escalated: 0, reescalated: 0 });
    expect((await state(t.id)).metadata?.sla_last_reescalated_at).toBeUndefined();
    expect(broadcastToAdmins).not.toHaveBeenCalled();
  });

  test('general live channel guard suppresses after reassignment between delivery legs', async () => {
    const t = await generalConversation();
    notification.sendNotification.mockImplementationOnce(async ({ beforeDispatch }) => {
      expect(await beforeDispatch()).toBe(true);
      await db.query("UPDATE support_conversations SET agent_id=43, assigned_at=NOW() WHERE id=$1", [t.id]);
      expect(await beforeDispatch()).toBe(false);
      return { success: false, suppressed: true };
    });
    expect(await runSupportSlaMonitor()).toEqual({ locked: true, updated: 0 });
    expect((await state(t.id)).sla_first_response_breached).toBe(false);
    expect((await state(t.id)).sla_resolution_breached).toBe(false);
  });

  test('general monitor does not dispatch the old cycle after terminal reopen', async () => {
    const t = await generalConversation();
    expect(await monitorWithAfterSelection(client => client.query(
      "UPDATE support_conversations SET reopened_at=NOW(), agent_id=NULL, assigned_at=NULL WHERE id=$1", [t.id],
    ))).toEqual({ locked: true, updated: 0 });
    expect(notification.sendNotification).not.toHaveBeenCalled();
    expect(websocket.broadcastToAdmins).not.toHaveBeenCalled();
  });

  test('no recipient keeps first escalation pending until authorized staff becomes available', async () => {
    await db.query('DELETE FROM users');
    const t = await supportCase({});
    expect(await sweepSupportCaseSla(db)).toEqual({ escalated: 1, reescalated: 0 });
    let row = await state(t.id);
    expect(row.metadata.sla_first_notification_pending).toBe(true);
    expect(row.metadata.sla_first_notified_at).toBeUndefined();
    await db.query("INSERT INTO users(id,role,is_active) VALUES ('10000000-0000-4000-8000-000000000042','super_admin',TRUE)");
    await sweepSupportCaseSla(db);
    row = await state(t.id);
    expect(row.metadata.sla_first_notification_pending).toBeUndefined();
    expect(row.metadata.sla_first_notified_at).toBeTruthy();
  });

  test('bumpPriority ladder', () => {
    expect(bumpPriority('low')).toBe('normal');
    expect(bumpPriority('normal')).toBe('high');
    expect(bumpPriority('high')).toBe('urgent');
    expect(bumpPriority('urgent')).toBe('urgent');
    expect(bumpPriority('bogus')).toBe('urgent');
  });
});
