'use strict';

/**
 * supportTicketSlaNotifications.test.js
 *
 * Item 21: a breached case must produce a persistent staff notification
 * (in-app row, via the shared notifySupportStaff fan-out) per breach, and
 * an unclaimed case must re-escalate on a cadence instead of alerting
 * once and going silent. One Case Phase 3: the sweep reads cases
 * (support_conversations), not support_tickets.
 */

jest.mock('../services/socketService', () => ({ broadcastToAdmins: jest.fn() }));
jest.mock('../services/supportNotificationService', () => ({
  resolveSupportStaffIds: jest.fn().mockResolvedValue(['admin-1', 'admin-2']),
  notifySupportStaff: jest.fn().mockResolvedValue({ notified: 2, failed: 0, recipients: 2 }),
}));
jest.mock('../jobs/jobLockingService', () => ({
  withFencedJobLock: jest.fn(),
}));
jest.mock('node-cron', () => ({ schedule: jest.fn() }));

const { sweepSupportCaseSla, runSupportCaseSlaJob, startSupportCaseSlaJob, cronExpression } = require('../jobs/supportCaseSlaJob');
const cron = require('node-cron');
const { broadcastToAdmins } = require('../services/socketService');
const { notifySupportStaff, resolveSupportStaffIds } = require('../services/supportNotificationService');
const { withFencedJobLock } = require('../jobs/jobLockingService');

beforeEach(() => {
  jest.clearAllMocks();
  resolveSupportStaffIds.mockResolvedValue(['admin-1', 'admin-2']);
  notifySupportStaff.mockResolvedValue({ notified: 2, failed: 0, recipients: 2 });
  withFencedJobLock.mockReset();
});

function stubDb({ first = [], reescalation = [] } = {}) {
  const calls = [];
  const withTokens = (row) => ({
    ...row, due_token: row.sla_due_at, escalation_token: row.sla_escalated_at,
    round_token: row.metadata?.sla_last_reescalated_at || row.sla_escalated_at,
  });
  const current = new Map([...first, ...reescalation].map((row) => [row.id, withTokens(row)]));
  const query = jest.fn(async (sql, params) => {
    calls.push(String(sql));
    if (/UPDATE support_conversations/.test(sql)) {
      const row = current.get(params[0]);
      if (/SET sla_escalated_at = NOW\(\)/.test(sql)) {
        const stamp = new Date().toISOString();
        const stamped = withTokens({ ...row, priority: params[1], sla_escalated_at: stamp, metadata: JSON.parse(params[2]) });
        current.set(row.id, stamped);
        return { rows: [stamped], rowCount: 1 };
      }
      if (/jsonb_build_object\('sla_first_notified_at'/.test(sql)) {
        const metadata = { ...row.metadata, sla_first_notified_at: new Date().toISOString() };
        delete metadata.sla_first_notification_pending;
        current.set(row.id, withTokens({ ...row, metadata }));
        return { rows: [], rowCount: 1 };
      }
      if (/INTERVAL '4 hours'/.test(sql)) {
        const stamped = withTokens({ ...row, metadata: { ...row.metadata, ...JSON.parse(params[4]) } });
        current.set(row.id, stamped);
        return { rows: [stamped], rowCount: 1 };
      }
    }
    if (/SELECT/i.test(sql)) {
      if (/WHERE id = \$1/.test(sql)) return { rows: [current.get(params[0])].filter(Boolean) };
      if (/NOT \(id::text = ANY/.test(sql)) return { rows: [] };
      if (/id::text = ANY/.test(sql)) return { rows: params[0].map((id) => current.get(Number(id))).filter(Boolean) };
      if (/sla_escalated_at IS NULL/.test(sql)) return { rows: first.map(withTokens) };
      if (/INTERVAL '4 hours'/.test(sql)) return { rows: reescalation.map(withTokens) };
    }
    return { rows: [], rowCount: 0 };
  });
  return { db: { query }, calls };
}

const FIRST_CASE = {
  id: 7,
  case_number: 1007,
  priority: 'normal',
  created_at: new Date(Date.now() - 25 * 3600000).toISOString(),
  sla_due_at: new Date(Date.now() - 3600000).toISOString(),
};

test('sends a persistent staff notification per first-escalation breach', async () => {
  const { db } = stubDb({ first: [FIRST_CASE] });

  const result = await sweepSupportCaseSla(db);

  expect(result).toEqual(expect.objectContaining({ escalated: 1, reescalated: 0 }));
  expect(notifySupportStaff).toHaveBeenCalledWith(expect.objectContaining({
    type: 'support_sla_breach',
    action_url: '/admin/support/chat',
    data: expect.objectContaining({ supportCaseId: '7', caseNumber: 1007 }),
  }));
  expect(notifySupportStaff.mock.calls[0][0].idempotencyKeyPrefix)
    .toMatch(/^support-case-sla:7:/);
  expect(broadcastToAdmins).toHaveBeenCalledTimes(1);
});

test('re-escalates an unclaimed case after the cadence and notifies again', async () => {
  const stale = {
    ...FIRST_CASE,
    id: 8,
    case_number: 1008,
    priority: 'high',
    sla_escalated_at: new Date(Date.now() - 5 * 3600000).toISOString(),
    metadata: {
      sla_escalation_count: 1,
    },
  };
  const { db, calls } = stubDb({ reescalation: [stale] });

  const result = await sweepSupportCaseSla(db);

  expect(result).toEqual(expect.objectContaining({ escalated: 0, reescalated: 1 }));
  expect(notifySupportStaff).toHaveBeenCalledWith(expect.objectContaining({
    type: 'support_sla_breach',
    data: expect.objectContaining({ supportCaseId: '8' }),
  }));
  expect(calls.some((sql) => /sla_last_reescalated_at/.test(sql) && /INTERVAL '4 hours'/.test(sql))).toBe(true);
  expect(broadcastToAdmins).toHaveBeenCalledTimes(1);
});

test('leaves the round pending when staff resolution succeeds with nobody to notify', async () => {
  resolveSupportStaffIds.mockResolvedValue([]);
  const stale = {
    ...FIRST_CASE,
    id: 10,
    case_number: 1010,
    sla_escalated_at: new Date(Date.now() - 5 * 3600000).toISOString(),
    metadata: {},
  };
  const { db } = stubDb({ reescalation: [stale] });

  const result = await sweepSupportCaseSla(db);

  expect(result).toEqual(expect.objectContaining({ reescalated: 0 }));
  expect(notifySupportStaff).not.toHaveBeenCalled();
  expect(db.query.mock.calls.some(([sql]) => /SET metadata.*sla_last_reescalated_at/s.test(sql))).toBe(false);
});

test('does not stamp the round when staff resolution itself fails', async () => {
  resolveSupportStaffIds.mockRejectedValue(new Error('users table unavailable'));
  const stale = {
    ...FIRST_CASE,
    id: 11,
    case_number: 1011,
    sla_escalated_at: new Date(Date.now() - 5 * 3600000).toISOString(),
    metadata: {},
  };
  const { db, calls } = stubDb({ reescalation: [stale] });

  const result = await sweepSupportCaseSla(db);

  expect(result).toEqual(expect.objectContaining({ reescalated: 0 }));
  expect(calls.some((sql) => /UPDATE/i.test(sql) && /INTERVAL '4 hours'/.test(sql))).toBe(false);
});

test('runSupportCaseSlaJob runs the sweep under the fenced job lock (item 29)', async () => {
  withFencedJobLock.mockImplementation(async (_name, handler) => handler());
  const { db } = stubDb({ first: [FIRST_CASE] });

  const result = await runSupportCaseSlaJob(db);

  expect(withFencedJobLock).toHaveBeenCalledWith('support-case-sla', expect.any(Function), 300);
  expect(result).toEqual(expect.objectContaining({ escalated: 1, reescalated: 0 }));
});

test('runSupportCaseSlaJob skips the sweep when another instance holds the lock', async () => {
  withFencedJobLock.mockResolvedValue({ skipped: true, lockSkipped: true });
  const { db } = stubDb({ first: [FIRST_CASE] });

  const result = await runSupportCaseSlaJob(db);

  expect(result).toEqual({ escalated: 0, reescalated: 0, skipped: true });
  expect(db.query).not.toHaveBeenCalled();
});

test('startSupportCaseSlaJob pins the timezone explicitly (item 31)', () => {
  startSupportCaseSlaJob();

  expect(cron.schedule).toHaveBeenCalledWith(
    cronExpression,
    expect.any(Function),
    { timezone: 'America/New_York' },
  );
});

test('a failed breach notification does not stamp the re-escalation round', async () => {
  notifySupportStaff.mockResolvedValue({ notified: 0, failed: 2, recipients: 2 });
  const stale = {
    ...FIRST_CASE,
    id: 9,
    case_number: 1009,
    sla_escalated_at: new Date(Date.now() - 5 * 3600000).toISOString(),
    metadata: {},
  };
  const { db, calls } = stubDb({ reescalation: [stale] });

  const result = await sweepSupportCaseSla(db);

  // Money rule: never mark a round notified on failed delivery. The
  // case stays eligible so the next sweep retries the same round.
  expect(result).toEqual(expect.objectContaining({ reescalated: 0 }));
  expect(calls.some((sql) => /UPDATE/i.test(sql) && /INTERVAL '4 hours'/.test(sql))).toBe(false);
});
