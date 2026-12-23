'use strict';

// Audit fix 2026-12-14 G6 sector batch: HD-01 calendar-only delegate
// redaction (D-38), RS-01 revoked sponsor link, per-currency
// cancellation fee cap (D-2178), G6R-N1 incoming/thread scope,
// G6R-N2 payee alignment, G6 MEDs.

jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue(undefined),
  sendBulkNotification: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../utils/email', () => ({
  sendEmail: jest.fn().mockResolvedValue(undefined),
}));

const fs = require('node:fs');
const path = require('node:path');
const { mockQuery, resetMocks } = require('./setup');
const householdSvc = require('../services/householdDelegationService');
const recipientSvc = require('../services/bookingRecipientService');
const fee = require('../services/cancellationFeeSchedule');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

beforeEach(() => { resetMocks(); });

describe('HD-01 view_calendar-only delegate calendar redaction (D-38)', () => {
  const row = {
    id: 'booking-1', service_name: 'Sink repair', status: 'accepted',
    requested_date: '2026-12-20', requested_start_time: '10:00',
    requested_end_time: '11:00', service_location: '123 Secret Street',
    helper_id: 'helper-1', recipient_name: 'Rita Recipient',
    booked_by_user_id: 'delegate-1', customer_id: 'owner-1',
    prep_id: 'prep-1', checklist: [{ done: true }],
    readiness_confirmed_at: '2026-12-19T00:00:00Z',
    assigned_delegate_user_id: 'delegate-1',
  };

  test('calendar-only delegate gets no address, recipient, helper, or prep state', () => {
    const shape = householdSvc.calendarVisitShape(row, {
      role: 'delegate', delegation: { scopes: ['view_calendar'] },
    });
    expect(shape.serviceName).toBe('Sink repair');
    expect(shape.requestedDate).toBe('2026-12-20');
    expect(shape.serviceLocation).toBeNull();
    expect(shape.recipientName).toBeNull();
    expect(shape.helperId).toBeNull();
    expect(shape.ownershipLabel).toBeNull();
    expect(shape.prepId).toBeNull();
    expect(shape.checklistTotal).toBe(0);
    expect(shape.assignedDelegateUserId).toBeNull();
    expect(JSON.stringify(shape)).not.toContain('Secret Street');
    expect(JSON.stringify(shape)).not.toContain('Rita Recipient');
  });

  test('view_records plus view_calendar still does not unlock detail', () => {
    const shape = householdSvc.calendarVisitShape(row, {
      role: 'delegate', delegation: { scopes: ['view_calendar', 'view_records'] },
    });
    expect(shape.serviceLocation).toBeNull();
    expect(shape.recipientName).toBeNull();
  });

  test('fuller-permission delegate and owner keep detail', () => {
    for (const scopes of [['view_calendar', 'prepare'], ['book'], ['coordinate'], ['manage_addresses']]) {
      const shape = householdSvc.calendarVisitShape(row, {
        role: 'delegate', delegation: { scopes },
      });
      expect(shape.serviceLocation).toBe('123 Secret Street');
      expect(shape.recipientName).toBe('Rita Recipient');
      expect(shape.helperId).toBe('helper-1');
    }
    const owner = householdSvc.calendarVisitShape(row, { role: 'owner' });
    expect(owner.serviceLocation).toBe('123 Secret Street');
  });

  test('controller routes calendar rows through the redacting shape', () => {
    expect(read('server/controllers/householdController.js'))
      .toContain('visits: rows.map((row) => calendarVisitShape(row, access))');
  });
});

describe('RS-01 revoked sponsor link reveals nothing', () => {
  const booking = {
    id: 'booking-1', customer_id: 'owner-1', helper_id: null,
    recipient_user_id: null, site_contact_user_id: null,
    recipient_token: null, status_token: null,
  };
  const token = 'a'.repeat(64);

  test('token resolution only matches live sponsorship statuses', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    const party = await recipientSvc.resolveParty(booking, { token });
    expect(party).toBeNull();
    const sql = mockQuery.mock.calls.map((c) => c[0]).join('\n');
    expect(sql).toContain("status IN ('invited', 'accepted', 'paid')");
  });

  test('live sponsor token still resolves', async () => {
    // D-2860: delivery-credential lookup runs first and finds nothing
    // for a sponsor token; the sponsorship lookup resolves it.
    mockQuery.mockImplementation(async (sql) => (
      String(sql).includes('booking_link_deliveries')
        ? { rows: [] }
        : { rows: [{ id: 'sp-1', sponsor_user_id: null }] }
    ));
    const party = await recipientSvc.resolveParty(booking, { token });
    expect(party.role).toBe('sponsor');
    expect(party.sponsorshipId).toBe('sp-1');
  });

  test('token loader returns honest link_revoked with no booking details', () => {
    const src = read('server/controllers/bookingRecipientController.js');
    expect(src).toContain("'link_revoked'");
    expect(src).toContain('sponsorship_status');
  });
});

describe('cancellation fee cap per currency (D-2178)', () => {
  const AFTER = Date.parse(fee.EFFECTIVE_AT) + 1000;

  test('table seeded near $100 equivalent for USD, JPY, KWD', () => {
    expect(fee.feeCapMinorForCurrency('USD')).toBe(10000);
    expect(fee.feeCapMinorForCurrency('JPY')).toBe(15000);
    expect(fee.feeCapMinorForCurrency('KWD')).toBe(31000);
    expect(fee.feeCapMinorForCurrency('eur')).toBe(9200);
  });

  test('big JPY and KWD bids cap at the table, not flat 10000', () => {
    const jpy = fee.computeCancellationFee({
      bid: { amount_cents: 1000000, currency_code: 'JPY', cancellation_policy: {} },
      hoursBeforeStart: 1, nowMs: AFTER,
    });
    expect(jpy.feeCapCents).toBe(15000);
    const kwd = fee.computeCancellationFee({
      bid: { amount_cents: 1000000, currency_code: 'KWD', cancellation_policy: {} },
      hoursBeforeStart: 1, nowMs: AFTER,
    });
    expect(kwd.feeCapCents).toBe(31000);
    const usd = fee.computeCancellationFee({
      bid: { amount_cents: 500000, currency_code: 'USD', cancellation_policy: {} },
      hoursBeforeStart: 1, nowMs: AFTER,
    });
    expect(usd.feeCapCents).toBe(10000);
  });

  test('stored acceptance cap wins under table and clamps above it, never raised', () => {
    const stored = fee.computeCancellationFee({
      bid: { amount_cents: 1000000, currency_code: 'JPY', cancellation_policy: { fee_cap_cents: 10000 } },
      hoursBeforeStart: 1, nowMs: AFTER,
    });
    expect(stored.feeCapCents).toBe(10000);
    const over = fee.computeCancellationFee({
      bid: { amount_cents: 500000, currency_code: 'USD', cancellation_policy: { fee_cap_cents: 99999 } },
      hoursBeforeStart: 1, nowMs: AFTER,
    });
    expect(over.feeCapCents).toBe(10000);
  });

  test('unknown currency fails closed to exponent-aware safe cap', () => {
    expect(fee.feeCapMinorForCurrency('XXX')).toBe(10000);
    expect(fee.feeCapMinorForCurrency('not-a-code')).toBe(10000);
    expect(fee.feeCapMinorForCurrency(null)).toBe(10000);
    // Zero-decimal currency absent from the table: 100 major units.
    expect(fee.feeCapMinorForCurrency('ISK')).toBe(100);
  });

  test('legacy major-amount fallback uses the currency exponent', () => {
    const jpy = fee.computeCancellationFee({
      bid: { amount: '50000', amount_cents: null, currency_code: 'JPY', cancellation_policy: {} },
      hoursBeforeStart: 1, nowMs: AFTER,
    });
    // 10% of 50000 yen = 5000, not 50000 x100 x10%.
    expect(jpy.feeCapCents).toBe(5000);
  });
});

describe('G6R-N1 permission-scoped inbox and threads (D-2179)', () => {
  const memberScope = require('../services/businessMemberScope');
  const scope = (role, codes) => ({ role, permissions: new Set(codes) });

  test('booking full scope: owner/manager/bookings.manage/jobs.view_all only', () => {
    expect(memberScope.hasBookingFullScope(scope('owner', []))).toBe(true);
    expect(memberScope.hasBookingFullScope(scope('manager', []))).toBe(true);
    expect(memberScope.hasBookingFullScope(scope('employee', ['bookings.manage']))).toBe(true);
    expect(memberScope.hasBookingFullScope(scope('employee', ['jobs.view_all']))).toBe(true);
    // Plain member / subcontractor-shaped employee: own rows only.
    expect(memberScope.hasBookingFullScope(scope('employee', ['jobs.view_assigned']))).toBe(false);
    expect(memberScope.hasBookingFullScope(scope('representative', ['messages.view_assigned']))).toBe(false);
    expect(memberScope.hasBookingFullScope(null)).toBe(false);
  });

  test('message scope: view_all, view_assigned, reply gate, deny by absence', () => {
    expect(memberScope.messageScopeFor(scope('manager', ['business.view', 'messages.view_all', 'messages.reply']), 'reply')).toBe('all');
    expect(memberScope.messageScopeFor(scope('employee', ['business.view', 'messages.view_assigned', 'messages.reply']), 'reply')).toBe('assigned');
    // Denied messages.reply (override removed it): read assigned, no reply.
    const denied = scope('employee', ['business.view', 'messages.view_assigned']);
    expect(memberScope.messageScopeFor(denied, 'view')).toBe('assigned');
    expect(memberScope.messageScopeFor(denied, 'reply')).toBeNull();
    // No message codes at all: no thread access despite membership.
    expect(memberScope.messageScopeFor(scope('employee', ['business.view']), 'view')).toBeNull();
    expect(memberScope.messageScopeFor(scope('owner', []), 'reply')).toBe('all');
  });

  test('scope SQL carries expiry, deny overrides, and the reply gate', () => {
    const sql = memberScope.businessMessageScopeSql({
      businessExpr: 'c.business_id', helperExpr: 'c.helper_id', userParam: '$2', action: 'reply',
    });
    expect(sql).toContain('access_valid_until');
    expect(sql).toContain('bm.expires_at');
    expect(sql).toContain("mpo.effect = 'deny'");
    expect(sql).toContain("'messages.reply'");
    expect(sql).toContain("'messages.view_all'");
    expect(sql).toContain('c.helper_id = $2');
    expect(() => memberScope.businessMessageScopeSql({
      businessExpr: 'c.business_id; DROP TABLE users', helperExpr: 'c.helper_id', userParam: '$2',
    })).toThrow();
  });

  test('resolveMemberScopes excludes expired memberships in SQL and resolves permissions', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (sql.includes('UNION ALL')) {
        return { rows: [{ business_id: 7, role: 'employee', membership_id: 42 }] };
      }
      if (sql.includes('team_role_permissions')) {
        return { rows: [
          { code: 'business.view', allow: true },
          { code: 'messages.view_assigned', allow: true },
          { code: 'messages.reply', allow: true },
        ] };
      }
      if (sql.includes('membership_permission_overrides')) {
        return { rows: [{ code: 'messages.reply', effect: 'deny', expires_at: null }] };
      }
      return { rows: [] };
    });
    const scopes = await memberScope.resolveMemberScopes('user-1');
    const membershipSql = mockQuery.mock.calls[0][0];
    expect(membershipSql).toContain('access_valid_until');
    expect(membershipSql).toContain('bm.expires_at');
    expect(scopes.get(7).permissions.has('messages.view_assigned')).toBe(true);
    // Deny override bites.
    expect(scopes.get(7).permissions.has('messages.reply')).toBe(false);
    expect(memberScope.messageScopeFor(scopes.get(7), 'reply')).toBeNull();
  });

  test('incoming strips status token and phones without full scope', () => {
    const src = read('server/services/bookingRequestLifecycle.js');
    // D-2860: the read shape itself carries on-file flags only, so no
    // inbox row can carry a usable status link to strip.
    expect(src).toContain('statusTokenOnFile: Boolean(row.status_token)');
    expect(src).not.toContain('statusToken: row.status_token');
    expect(src).toContain('mapped.recipientPhone = null');
    expect(src).toContain('mapped.siteContactPhone = null');
    expect(src).toContain('memberScopes.has(Number(row.business_id))');
  });

  test('no unscoped active-member clause remains in messageController', () => {
    const src = read('server/controllers/messageController.js');
    expect(src).not.toContain("bm.status = 'active'\n");
    expect(src).toContain('businessMessageScopeSql');
  });
});

describe('G6R-N2/B2 payee alignment (D-2180)', () => {
  const teamCommon = require('../services/businessOwner/teamCommon');
  const dbWith = (linked) => ({
    query: jest.fn(async (sql) => {
      if (sql.includes('FROM booking_requests')) return { rows: linked };
      return { rows: [], rowCount: 1 };
    }),
  });
  const booking = (helper_id, status = 'accepted') => ({
    id: 'bk-1', helper_id, status, converted_to_job_id: null, customer_id: 'cust-1',
  });

  test('accepted booking with third-person provider blocks the move', async () => {
    await expect(teamCommon.assertVisitPayeeMove(dbWith([booking('third-person')]), {
      businessId: 1, appointmentId: 'appt-1', toUserId: 'cover-1',
    })).rejects.toMatchObject({ code: 'booking_transfer_required' });
  });

  test('accepted booking whose provider is the target moves', async () => {
    const linked = await teamCommon.assertVisitPayeeMove(dbWith([booking('cover-1')]), {
      businessId: 1, appointmentId: 'appt-1', toUserId: 'cover-1',
    });
    expect(linked).toHaveLength(1);
  });

  test('pending unassigned booking co-moves; pending third-person blocks', async () => {
    const db = dbWith([booking(null, 'pending')]);
    const linked = await teamCommon.assertVisitPayeeMove(db, {
      businessId: 1, appointmentId: 'appt-1', toUserId: 'cover-1',
    });
    await teamCommon.coMovePendingBookingProvider(db, linked, 'cover-1');
    const updates = db.query.mock.calls.filter((c) => c[0].includes('UPDATE booking_requests'));
    expect(updates).toHaveLength(1);
    expect(updates[0][1]).toEqual(['bk-1', 'cover-1']);
    await expect(teamCommon.assertVisitPayeeMove(dbWith([booking('third-person', 'pending')]), {
      businessId: 1, appointmentId: 'appt-1', toUserId: 'cover-1',
    })).rejects.toMatchObject({ code: 'booking_transfer_required' });
  });

  test('coverage guard blocks third-party helper, not only the giver (B2)', () => {
    const src = read('server/services/businessOwner/teamCommon.js');
    expect(src).toContain('br.helper_id IS NOT NULL AND br.helper_id <> $3');
    expect(src).not.toContain('AND br.helper_id=$3');
  });

  test('every staff-move path carries the guard', () => {
    expect(read('server/services/businessOwner/workJobsService.js')).toContain('assertVisitPayeeMove');
    const start = read('server/services/businessOwner/workStartService.js');
    expect(start).toContain('assertVisitPayeeMove');
    expect(start).toContain('assertVisitLeavePayee');
    expect(read('server/controllers/businessAppointmentsController.js')).toContain('assertVisitPayeeMove');
    expect(read('server/services/bookingRequestLifecycle.js')).toContain("staff_id = $3");
    expect(read('server/controllers/bookingController.js')).toContain('UPDATE jobs SET assigned_helper_id = $2');
  });
});

describe('G6 MEDs N3/N4/N5/B1/B3', () => {
  test('N4 deny override cannot be bypassed by re-request or non-owner flip', () => {
    const src = read('server/services/businessOwner/workStartService.js');
    expect(src).toContain('permission_denied_by_owner');
    expect(src).toContain('deny_override_owner_only');
    expect(src).toContain('NEVER_REQUEST.has(r.permission_code)');
  });

  test('N4 mention previews rescope and manager target needs jobs.view_all', () => {
    const src = read('server/services/businessOwner/workCommsService.js');
    expect(src).toContain("permissions.has('jobs.view_all')");
    expect(src).toContain('JOIN business_appointments a ON a.id=m.appointment_id');
  });

  test('N5 dispatch conflict and transfer time-off fail closed with recorded overrides', () => {
    const src = read('server/controllers/bookingController.js');
    expect(src).toContain('dispatch_conflict_override');
    expect(src).toContain('transfer_override_time_off');
    expect(src).toContain("code === 'slot_conflict'");
  });

  test('N5 crew exceptions route to owner/manager, customer decides only routed ones', () => {
    const src = read('server/services/jobExceptionService.js');
    expect(src).toContain('CLIENT_ACTIONABLE');
    expect(src).toContain('can_decide: String(e.routed_to) === String(userId)');
    expect(src).not.toContain('isClient ||');
  });

  test('N3 dispatched member has own accept/decline leg without bookings.manage', () => {
    const work = read('client/src/components/businessHub/g56/TeamMemberWork.jsx');
    expect(work).toContain('acceptDispatch');
    expect(work).toContain('declineDispatch');
    const hub = read('client/src/pages/BusinessHubPage.jsx');
    expect(hub).toContain('hideWhenEmpty={!hasPermission');
  });

  test('B1 coverage payee 409 offers transfer leg; B3 skipped visits named', () => {
    const sched = read('client/src/components/businessHub/g56/TeamMemberSchedule.jsx');
    expect(sched).toContain('transferBookingFirst');
    expect(sched).toContain('visits_needing_manager_detail');
    const leave = read('server/services/businessOwner/workLeaveService.js');
    expect(leave).toContain('visits_needing_manager_detail');
    expect(leave).toContain('deleg-visits-delegate');
  });

  test('new locale keys exist in all five catalogs', () => {
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(read(`client/src/locales/${lang}.json`));
      expect(catalog.bizG56.work.acceptDispatch).toBeTruthy();
      expect(catalog.bizG56.work.declineDispatch).toBeTruthy();
      expect(catalog.bizG56.sched.transferBookingFirst).toBeTruthy();
      expect(catalog.bizG56.sched.visitsNeedManager).toBeTruthy();
    }
  });
});
