'use strict';

// Audit fix 2026-12-11 slice G1R2: G1R2-B2 (job timeline events),
// G1R2-B3 (dead hidden past-grants), SWEEP2-1 (support close evidence
// stamp atomicity), G1-A5 (directory save note), G19R2-A1 (provisioning
// deep link), G19R2-B5 (incident truncation signal), SWEEP-0800-1
// (Settings Access partial-load error).

const fs = require('node:fs');
const path = require('node:path');
const { mockQuery, resetMocks } = require('./setup');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

beforeEach(() => {
  resetMocks();
  mockQuery.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
});

describe('G1R2-B2 job timeline events', () => {
  test('buildJobTimeline emits completion/no-show/change-order/refund events in order', async () => {
    // The client model is ESM with no imports; load it by rewriting its
    // exports (jest here runs without --experimental-vm-modules).
    const source = read('client/src/utils/jobDetailModel.js')
      .replace(/export (function|const) /g, '$1 ');
    const model = new Function(`${source}\nreturn { buildJobTimeline };`)();
    const events = model.buildJobTimeline({
      created_at: '2026-01-01T00:00:00Z',
      accepted_at: '2026-01-02T00:00:00Z',
      started_at: '2026-01-03T00:00:00Z',
      change_order_proposed_at: '2026-01-04T00:00:00Z',
      change_order_approved_at: '2026-01-05T00:00:00Z',
      completion_requested_at: '2026-01-06T00:00:00Z',
      completed_at: '2026-01-07T00:00:00Z',
      refund_requested_at: '2026-01-08T00:00:00Z',
      refund_issued_at: '2026-01-09T00:00:00Z',
      no_show_at: null,
      cancelled_at: null,
    }, []);
    expect(events.map((e) => e.key)).toEqual([
      'posted', 'accepted', 'started', 'changeOrderProposed',
      'changeOrderApproved', 'completionRequested', 'completed',
      'refundRequested', 'refundIssued',
    ]);
    const noShow = model.buildJobTimeline({
      created_at: '2026-01-01T00:00:00Z', no_show_at: '2026-01-02T00:00:00Z',
    }, []);
    expect(noShow.map((e) => e.key)).toEqual(['posted', 'noShow']);
  });

  test('new timeline fields are party-only in the serializer and selected by getJob', () => {
    const { serializeJob, PARTY_ONLY } = require('../services/jobSerializer');
    for (const field of ['no_show_at', 'change_order_proposed_at', 'change_order_approved_at', 'refund_requested_at', 'refund_issued_at']) {
      expect(PARTY_ONLY).toContain(field);
    }
    const row = {
      id: 'job-1', client_id: 'owner-1', status: 'completed',
      no_show_at: '2026-01-02T00:00:00Z', refund_issued_at: '2026-01-09T00:00:00Z',
    };
    expect(serializeJob(row, { role: 'public' }).refund_issued_at).toBeUndefined();
    expect(serializeJob(row, { role: 'owner' }).refund_issued_at).toBe('2026-01-09T00:00:00Z');
    const controller = read('server/controllers/jobController.js');
    for (const alias of ['change_order_proposed_at', 'change_order_approved_at', 'refund_requested_at', 'refund_issued_at', 'j.no_show_at']) {
      expect(controller).toContain(alias);
    }
    const page = read('client/src/pages/JobDetailPage.jsx');
    for (const key of ['timelineChangeOrderProposed', 'timelineChangeOrderApproved', 'timelineCompletionRequested', 'timelineNoShow', 'timelineRefundRequested', 'timelineRefundIssued']) {
      expect(page).toContain(`jobDetail.${key}`);
    }
  });
});

describe('G1R2-B3 dead hidden past-grants section', () => {
  test('section and its fetch are gone; the live inbox still explains revoked grants', () => {
    const page = read('client/src/pages/Settings/ApplicationsPage.jsx');
    expect(page).not.toContain('pastGrants');
    expect(page).not.toContain('access-past-title');
    expect(page).not.toContain('accessAPI.listMyGrants');
    expect(page).toContain('<ApplicationsInbox');
    const inbox = read('client/src/components/applications/ApplicationsInbox.jsx');
    expect(inbox).toContain('grantReasonText');
    expect(inbox).toContain("item.source !== 'access_grant'");
  });
});

describe('SWEEP2-1 support close evidence stamp', () => {
  const { transitionTicket } = require('../services/supportCaseLifecycleService');
  const actor = { id: 'admin-1', role: 'admin' };
  const evidence = { resolutionSummary: 'Fixed the thing properly', moneyReference: 'ref-1', rootCause: 'stale cache' };

  function mockTicket({ status = 'in_progress', stampFails = false } = {}) {
    const calls = [];
    mockQuery.mockImplementation(async (sql, params) => {
      calls.push(sql);
      if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) return { rows: [] };
      if (/SELECT t\.\*/.test(sql)) return { rows: [{ id: 't-1', user_id: 'u-1', status, preferred_language: 'en' }] };
      if (/UPDATE support_conversations SET status/.test(sql)) return { rows: [{ id: 't-1', status: params[1], metadata: {} }] };
      if (/SET metadata = COALESCE/.test(sql)) {
        if (stampFails) throw new Error('stamp boom');
        return { rows: [{ id: 't-1', status, metadata: { root_cause: params[3] } }] };
      }
      if (/INSERT INTO support_conversation_lifecycle_events/.test(sql)) return { rows: [{ id: 'evt-1' }] };
      return { rows: [] };
    });
    return calls;
  }

  test('evidence stamps inside the transition transaction', async () => {
    const calls = mockTicket();
    const result = await transitionTicket({ ticketId: 't-1', actor, status: 'resolved', closureEvidence: evidence });
    expect(result.ticket.metadata.root_cause).toBe('stale cache');
    // setup.js mocks withTransaction to run the callback directly, so
    // BEGIN/COMMIT are not observable here; the ordering that matters
    // is status update, then stamp, then the event insert, all inside
    // the one transitionTicket call.
    const statusUpdate = calls.findIndex((s) => /UPDATE support_conversations SET status/.test(s));
    const stamp = calls.findIndex((s) => /SET metadata = COALESCE/.test(s));
    const eventInsert = calls.findIndex((s) => /INSERT INTO support_conversation_lifecycle_events/.test(s));
    expect(statusUpdate).toBeGreaterThanOrEqual(0);
    expect(stamp).toBeGreaterThan(statusUpdate);
    expect(eventInsert).toBeGreaterThan(stamp);
  });

  test('stamp failure rolls back instead of silently losing root_cause', async () => {
    const calls = mockTicket({ stampFails: true });
    await expect(transitionTicket({ ticketId: 't-1', actor, status: 'resolved', closureEvidence: evidence }))
      .rejects.toThrow('stamp boom');
    expect(calls.some((s) => /INSERT INTO support_conversation_lifecycle_events/.test(s))).toBe(false);
  });

  test('replay at the target status still stamps, so a retry repairs the gap', async () => {
    mockTicket({ status: 'resolved' });
    const result = await transitionTicket({ ticketId: 't-1', actor, status: 'resolved', closureEvidence: evidence });
    expect(result.replayed).toBe(true);
    expect(result.ticket.metadata.root_cause).toBe('stale cache');
  });

  test('queueClosure passes evidence into the transition and records root_cause on the closure event', () => {
    const svc = read('server/services/queueClosure.js');
    expect(svc).toContain('closureEvidence');
    expect(svc).not.toContain('Queue close metadata stamp failed');
    expect(svc).toContain('root_cause');
    const migration = read('server/migrations/20261211190000_queue_closure_event_root_cause.sql');
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS root_cause');
  });
});

describe('G1-A5 directory save note', () => {
  test('directory save captures an optional note; backend leg already stores it', () => {
    const page = read('client/src/pages/HelpersDirectoryPage.tsx');
    expect(page).toContain('saveNoteTarget');
    expect(page).toContain("...(note ? { note } : {})");
    expect(page).toContain("t('helpersDir.saveNoteTitle'");
    const controller = read('server/controllers/lifeDashboardController.js');
    expect(controller).toContain('INSERT INTO saved_helpers (user_id, helper_id, note)');
  });
});

describe('G19R2-A1 provisioning deep link', () => {
  test('applicant notices point at /settings/access with access-page copy', () => {
    const svc = require('../services/provisioningNotifications');
    expect(svc.APPLICANT_URL).toBe('/settings/access');
    const { tNotif } = require('../utils/i18n');
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const { body } = tNotif('provisioning_declined', lang, { caseLabel: 'x', reason: 'y' });
      expect(body).not.toMatch(/applications page|página de solicitudes|page de demandes|paj aplikasyon|صفحة طلباتك/);
    }
    expect(read('server/services/provisioningNotifications.js')).not.toContain("APPLICANT_URL = '/settings/applications'");
  });
});

describe('G19R2-B5 incident truncation signal', () => {
  test('countIncidents returns exact totals for the list predicate', async () => {
    const incidentStore = require('../services/incidentStore');
    mockQuery.mockResolvedValueOnce({ rows: [{ total: 250, unresolved_total: 210 }] });
    await expect(incidentStore.countIncidents({ hours: 168, includeUnresolved: true }))
      .resolves.toEqual({ total: 250, unresolvedTotal: 210 });
    const sql = mockQuery.mock.calls[0][0];
    expect(sql).toContain('OR resolved_at IS NULL');
    expect(sql).toContain('FILTER (WHERE resolved_at IS NULL)');
  });

  test('incident summary carries totals and truncated flags', async () => {
    const monitoring = require('../controllers/monitoringController');
    const rows = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, resolved_at: i < 190 ? null : '2026-01-01T00:00:00Z' }));
    mockQuery.mockImplementation(async (sql) => {
      if (/COUNT\(\*\)/.test(sql)) return { rows: [{ total: 250, unresolved_total: 210 }] };
      if (/FROM incident_log/.test(sql)) return { rows };
      return { rows: [] };
    });
    const res = { json: jest.fn(), status: jest.fn(() => res) };
    await monitoring.getIncidentSummary({ query: { hours: '168' } }, res, jest.fn());
    const payload = res.json.mock.calls[0][0];
    expect(payload.totalIncidentCount).toBe(250);
    expect(payload.unresolvedTotalCount).toBe(210);
    expect(payload.unresolvedIncidentCount).toBe(190);
    expect(payload.truncated).toBe(true);
    expect(payload.unresolvedTruncated).toBe(true);
    const ui = read('client/src/admin/pages/IncidentManagement.jsx');
    expect(ui).toContain("t('adminIncidents.truncatedNote'");
    expect(ui).toContain('unresolvedTotalCount');
  });
});

describe('SWEEP-0800-1 Settings Access partial-load error', () => {
  test('getAccess failure surfaces an honest error with retry instead of vanishing rows', () => {
    const page = read('client/src/pages/Settings/SettingsAccessPage.jsx');
    expect(page).toContain('accessError');
    expect(page).toContain("t('access.settings.partialLoadError')");
    expect(page).toContain('settings-access-partial-error');
    expect(page).not.toContain('.catch(() => null)');
  });
});

describe('locale keys', () => {
  test('new strings exist in all five locales', () => {
    const paths = [
      ['jobDetail', 'timelineChangeOrderProposed'], ['jobDetail', 'timelineChangeOrderApproved'],
      ['jobDetail', 'timelineCompletionRequested'], ['jobDetail', 'timelineNoShow'],
      ['jobDetail', 'timelineRefundRequested'], ['jobDetail', 'timelineRefundIssued'],
      ['helpersDir', 'saveNoteTitle'], ['helpersDir', 'saveNoteHelp'],
      ['helpersDir', 'saveNoteFailed'], ['helpersDir', 'saveHelperConfirm'],
      ['adminIncidents', 'truncatedNote'],
      ['access', 'settings', 'partialLoadError'],
    ];
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(read(`client/src/locales/${lang}.json`));
      for (const keys of paths) {
        let node = catalog;
        for (const key of keys) node = node?.[key];
        expect(typeof node).toBe('string');
        expect(node.length).toBeGreaterThan(0);
        expect(node).not.toContain('—');
      }
    }
  });
});
