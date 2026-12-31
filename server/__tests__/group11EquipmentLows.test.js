'use strict';

// Group 11 slice 3 LOWs (2026-12-13): A8-A11, B6-B16. Mocked DB
// (setup.js); each test pins the guard that closes its finding.

process.env.ACCESS_TOOL_OWNER_ENFORCEMENT = 'off';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../middleware/auth', () => ({
  authenticate: (req, _res, next) => {
    req.user = { id: req.get('x-test-user') || 'owner-1', role: 'customer' };
    req.isImpersonated = false;
    next();
  },
}));
jest.mock('../middleware/upload', () => ({
  single: () => (_req, _res, next) => next(),
  array: () => (_req, _res, next) => next(),
}));
jest.mock('../middleware/validateFileUpload', () => (_req, _res, next) => next());

const rules = require('../utils/toolRentalRules');
const disputes = require('../controllers/toolRentalDisputesController');
const terms = require('../controllers/termsController');
const analytics = require('../controllers/toolAnalyticsController');
const bookings = require('../controllers/toolBookingsController');
const operations = require('../services/equipmentOperations');
const toolRentalRoutes = require('../routes/toolRentals');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/tool-rentals', toolRentalRoutes);
  app.use((err, _req, res, _next) => res.status(err.status || err.statusCode || 500).json({ error: err.message, code: err.code, fields: err.fields }));
  return app;
}

const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const res = () => {
  const r = { statusCode: 200, body: null };
  r.status = jest.fn((code) => { r.statusCode = code; return r; });
  r.json = jest.fn((body) => { r.body = body; return r; });
  return r;
};

beforeEach(() => resetMocks());

describe('pure rules', () => {
  test('B7: reschedule date past/horizon refused, in-range passes', () => {
    const base = { startDate: day(1), currentEndDate: day(5) };
    expect(rules.validateRescheduleDate({ ...base, proposedEndDate: day(-1) })).toMatch(/past/);
    expect(rules.validateRescheduleDate({ ...base, proposedEndDate: day(200) })).toMatch(/90 days/);
    expect(rules.validateRescheduleDate({ ...base, proposedEndDate: day(20) })).toBeNull();
  });

  test('A11: paging clamps; A9: timezone validates', () => {
    expect(rules.clampPaging(-5, -2)).toEqual({ limit: 1, offset: 0 });
    expect(rules.clampPaging(500, 10)).toEqual({ limit: 100, offset: 10 });
    expect(rules.clampPaging('x', 'y')).toEqual({ limit: 30, offset: 0 });
    expect(rules.validTimezone('America/New_York')).toBe('America/New_York');
    expect(rules.validTimezone('Nope/Zone')).toBeNull();
    expect(rules.validTimezone('')).toBeNull();
  });

  test('B6/B12: maintenance and damage-hold SQL shapes', () => {
    expect(rules.maintenanceOverlapSql('t.id', '$1', '$2')).toMatch(/tool_rental_maintenance_events/);
    expect(rules.maintenanceOverlapSql('t.id', '$1', '$2')).toMatch(/status = 'scheduled'/);
    expect(rules.unresolvedDamageHoldSql('t.id')).toMatch(/tool_rental_damage_claims/);
    expect(rules.unresolvedDamageHoldSql('t.id')).toMatch(/equipment_missing_accessories/);
  });
});

describe('browse and categories (A8/A11/B11/B12)', () => {
  function mockBrowseDb(captured) {
    mockQuery.mockImplementation(async (sql, params) => {
      captured.push([sql, params]);
      if (/information_schema/.test(sql)) return { rows: [] };
      return { rows: [] };
    });
  }

  test('A8: conditions/delivery/deposit reach SQL; LIKE escaped; paging clamped; hold filter present', async () => {
    const captured = [];
    mockBrowseDb(captured);
    await request(buildApp())
      .get('/api/tool-rentals/browse?conditions=excellent,good&deliveryAvailable=true&requiresDeposit=false&name=100%25_drill&limit=-5&offset=-2')
      .expect(200);
    const browse = captured.find(([sql]) => /FROM tool_rentals t/.test(sql) && /LIMIT/.test(sql));
    expect(browse[0]).toMatch(/LOWER\(COALESCE\(t\.condition/);
    expect(browse[0]).toMatch(/t\.delivery_available =/);
    expect(browse[0]).toMatch(/t\.requires_deposit =/);
    expect(browse[0]).toMatch(/tool_rental_damage_claims/); // B12 hold
    expect(browse[1]).toContainEqual(expect.arrayContaining(['excellent', 'new', 'like new', 'good']));
    expect(browse[1]).toContain('%100\\%\\_drill%');
    expect(browse[1].slice(-2)).toEqual([1, 0]);
  });

  test('A8: invalid condition or boolean is a 400', async () => {
    mockBrowseDb([]);
    await request(buildApp()).get('/api/tool-rentals/browse?conditions=shiny').expect(400);
    await request(buildApp()).get('/api/tool-rentals/browse?deliveryAvailable=maybe').expect(400);
  });

  test('A11: categories non-string q is a 400, DB categories scoped to visible listings', async () => {
    const captured = [];
    mockBrowseDb(captured);
    await request(buildApp()).get('/api/tool-rentals/categories?q[]=a&q[]=b').expect(400);
    await request(buildApp()).get('/api/tool-rentals/categories?q=pow').expect(200);
    const cat = captured.find(([sql]) => /DISTINCT t\.category/.test(sql));
    expect(cat[0]).toMatch(/is_available = TRUE/);
    expect(cat[0]).toMatch(/owner_payment_methods/);
  });

  test('B11: alternatives refuse past ranges and exclude overdue/maintenance/hold', async () => {
    const captured = [];
    mockQuery.mockImplementation(async (sql, params) => {
      captured.push([sql, params]);
      if (/information_schema/.test(sql)) return { rows: [] };
      if (/SELECT id, category FROM tool_rentals/.test(sql)) return { rows: [{ id: 9, category: 'Power Tools' }] };
      return { rows: [] };
    });
    await request(buildApp())
      .get(`/api/tool-rentals/9/alternatives?startDate=${day(-3)}&endDate=${day(-1)}`)
      .expect(400);
    await request(buildApp())
      .get(`/api/tool-rentals/9/alternatives?startDate=${day(2)}&endDate=${day(4)}`)
      .expect(200);
    const alt = captured.find(([sql]) => /t\.category = \$1/.test(sql));
    expect(alt[0]).toMatch(/previous|payment_confirmed'\s*\n?\s*AND b\.end_date < CURRENT_DATE/);
    expect(alt[0]).toMatch(/tool_rental_maintenance_events/);
    expect(alt[0]).toMatch(/tool_rental_damage_claims/);
  });

  test('A11: availability of a hidden tool is a 404 with no dates', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (/UPDATE tool_rentals_bookings/.test(sql)) return { rows: [] };
      return { rows: [] }; // visibility gate finds nothing
    });
    const r = res();
    const next = jest.fn();
    await bookings.checkAvailability({ params: { toolId: '9' } }, r, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 404 }));
  });
});

describe('pickup appointment and receipt (A9/A10)', () => {
  test('A10: receipt rate and replacement come from the snapshot, not the listing', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (/FROM tool_rentals_bookings b/.test(sql)) {
        return { rows: [{
          id: 5, tool_id: 9, owner_id: 'owner-1', customer_id: 'renter-1', status: 'payment_confirmed',
          tool_name: 'Drill', tool_daily_rate: '999', tool_replacement_value: '888', tool_currency: 'EUR',
          agreement_snapshot: { rental: { dailyRate: 25, currency: 'HTG' }, tool: { replacementValue: 300, currency: 'HTG' } },
        }] };
      }
      return { rows: [] };
    });
    const r = res();
    await bookings.getBookingReceipt({ params: { bookingId: '5' }, user: { id: 'renter-1' } }, r, jest.fn());
    expect(r.body.tool.daily_rate).toBe(25);
    expect(r.body.tool.replacement_value).toBe(300);
    expect(r.body.tool.currency).toBe('HTG');
  });

  test('A10: terms accept on a cancelled booking is a 409', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 5, customer_id: 'renter-1', owner_id: 'owner-1', status: 'cancelled' }] });
    const next = jest.fn();
    await terms.acceptTerms(
      { body: { bookingId: 5, userRole: 'owner' }, user: { id: 'owner-1' }, ip: '127.0.0.1', get: () => 'test' },
      res(), next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }));
  });
});

describe('escalations (B8/B9)', () => {
  const bookingRow = { id: 5, tool_id: 9, owner_id: 'owner-1', customer_id: 'renter-1', status: 'payment_confirmed' };

  test('B9: second open escalation by same party is a 409; expired booking refused', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [bookingRow] })
      .mockResolvedValueOnce({ rows: [{ id: 'esc-1' }] });
    const r = res();
    await disputes.openEscalation(
      { params: { bookingId: '5' }, user: { id: 'renter-1' }, body: { category: 'damage', message: 'help' } }, r,
    );
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('escalation_already_open');

    mockQuery.mockResolvedValueOnce({ rows: [{ ...bookingRow, status: 'expired' }] });
    const r2 = res();
    await disputes.openEscalation(
      { params: { bookingId: '5' }, user: { id: 'renter-1' }, body: { category: 'damage', message: 'help' } }, r2,
    );
    expect(r2.statusCode).toBe(409);
  });

  test('B8: repeat resolve preserves ack; fresh resolve needs a note', async () => {
    const escId = '11111111-1111-4111-8111-111111111111';
    const resolved = { id: escId, booking_id: 5, status: 'resolved', ack_status: 'acknowledged', acknowledged_by: 'renter-1' };
    mockQuery
      .mockResolvedValueOnce({ rows: [resolved] })
      .mockResolvedValueOnce({ rows: [] });
    const r = res();
    await disputes.adminSetEscalationStatus(
      { params: { escalationId: escId }, user: { id: 'admin-1' }, body: { status: 'resolved' } }, r,
    );
    expect(r.body.escalation.ack_status).toBe('acknowledged');
    // No UPDATE ran for the repeat resolve.
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE tool_rental_escalations/.test(sql))).toBe(false);

    resetMocks();
    mockQuery.mockResolvedValueOnce({ rows: [{ ...resolved, status: 'open', ack_status: 'pending' }] });
    const r2 = res();
    await disputes.adminSetEscalationStatus(
      { params: { escalationId: escId }, user: { id: 'admin-1' }, body: { status: 'resolved' } }, r2,
    );
    expect(r2.statusCode).toBe(400);
  });
});

describe('claims, acks, evidence (B10/B14)', () => {
  const bookingRow = { id: 5, tool_id: 9, owner_id: 'owner-1', customer_id: 'renter-1', status: 'returned' };

  test('B14: concurrent claim insert hitting the unique index is a 409', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [bookingRow] })
      .mockResolvedValueOnce({ rows: [] }) // open check
      .mockRejectedValueOnce(Object.assign(new Error('dup'), { code: '23505' }));
    const r = res();
    await disputes.fileDamageClaim(
      { params: { bookingId: '5' }, user: { id: 'owner-1' }, body: { amount: 50, description: 'cracked' } }, r,
    );
    expect(r.statusCode).toBe(409);
    expect(r.body.code).toBe('claim_already_open');
  });

  test('B14: ack double-submit zero-row update is a 409, not a 500', async () => {
    const claimId = '22222222-2222-4222-8222-222222222222';
    mockQuery
      .mockResolvedValueOnce({ rows: [bookingRow] })
      .mockResolvedValueOnce({ rows: [{ id: claimId, filed_by: 'owner-1', resolved_by: 'renter-1', status: 'resolved', ack_status: 'pending' }] })
      .mockResolvedValueOnce({ rows: [] }); // race: already acked
    const r = res();
    await disputes.acknowledgeDamageClaim(
      { params: { bookingId: '5', claimId }, user: { id: 'owner-1' }, body: { decision: 'acknowledged' } }, r,
    );
    expect(r.statusCode).toBe(409);
  });

  test('B10: stranger evidence upload fails before storage; cancelled booking refused', async () => {
    const file = { mimetype: 'image/png', buffer: Buffer.from('x'), originalname: 'x.png', size: 1 };
    const reportId = '33333333-3333-4333-8333-333333333333';
    mockQuery.mockResolvedValueOnce({ rows: [bookingRow] });
    await expect(operations.addEvidence('5', 'stranger-1', { report_id: reportId }, file))
      .rejects.toMatchObject({ status: 404 });
    mockQuery.mockResolvedValueOnce({ rows: [{ ...bookingRow, status: 'cancelled' }] });
    await expect(operations.addEvidence('5', 'owner-1', { report_id: reportId }, file))
      .rejects.toMatchObject({ status: 409 });
  });
});

describe('privacy and scope (B13/B15/B16)', () => {
  test('B13: repeat renters payload query carries no email', async () => {
    const captured = [];
    mockQuery.mockImplementation(async (sql) => { captured.push(sql); return { rows: [] }; });
    const r = res();
    await disputes.listRepeatRenters({ user: { id: 'owner-1' } }, r);
    expect(captured[0]).not.toMatch(/u\.email/);
    expect(r.body).toEqual({ renters: [] });
  });

  test('B15: analytics for a tool the caller does not own is a 404; top is owner-scoped', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const r = res();
    await analytics.getAnalytics({ params: { toolId: '9' }, user: { id: 'stranger-1' } }, r);
    expect(r.statusCode).toBe(404);

    const captured = [];
    mockQuery.mockImplementation(async (sql, params) => { captured.push([sql, params]); return { rows: [] }; });
    await analytics.getTopTools({ user: { id: 'owner-1' } }, res());
    expect(captured[0][0]).toMatch(/t\.user_id = \$1/);
    expect(captured[0][1]).toEqual(['owner-1']);
  });

  test('B15: public safety docs query carries the grant gate', async () => {
    const captured = [];
    mockQuery.mockImplementation(async (sql) => { captured.push(sql); return { rows: [] }; });
    const r = res();
    await disputes.listPublicSafetyDocuments({ params: { toolId: '9' } }, r);
    expect(r.statusCode).toBe(404);
    expect(captured[0]).toMatch(/owner_payment_methods/);
    // Enforcement is off in this suite, so the grant EXISTS is omitted;
    // the payment/owner gates still apply.
    expect(captured[0]).toMatch(/email_verified = TRUE/);
  });

  test('B16: over-long completion notes are a 400', async () => {
    const eventId = '44444444-4444-4444-8444-444444444444';
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 9, user_id: 'owner-1' }] })
      .mockResolvedValueOnce({ rows: [{ id: eventId, tool_id: 9, status: 'scheduled', scheduled_date: day(10), notes: 'old' }] });
    const r = res();
    await disputes.completeMaintenanceEvent(
      { params: { toolId: '9', eventId }, user: { id: 'owner-1' }, body: { create_repair_record: true, notes: 'x'.repeat(2001) } }, r,
    );
    expect(r.statusCode).toBe(400);
  });

  test('B16: future scheduled completion clamps repair occurred_on to today', async () => {
    const eventId = '44444444-4444-4444-8444-444444444444';
    const captured = [];
    mockQuery.mockImplementation(async (sql, params) => {
      captured.push([sql, params]);
      if (/FROM tool_rentals WHERE id/.test(sql)) return { rows: [{ id: 9, user_id: 'owner-1' }] };
      if (/FROM tool_rental_maintenance_events/.test(sql)) {
        return { rows: [{ id: eventId, tool_id: 9, status: 'scheduled', scheduled_date: day(10), notes: 'service' }] };
      }
      if (/INSERT INTO equipment_records/.test(sql)) return { rows: [{ id: 'rec-1' }] };
      if (/UPDATE tool_rental_maintenance_events/.test(sql)) return { rows: [{ id: eventId, status: 'completed' }] };
      return { rows: [] };
    });
    const r = res();
    await disputes.completeMaintenanceEvent(
      { params: { toolId: '9', eventId }, user: { id: 'owner-1' }, body: { create_repair_record: true } }, r,
    );
    const insert = captured.find(([sql]) => /INSERT INTO equipment_records/.test(sql));
    expect(insert[1][3]).toBe(day(0));
    expect(r.body.event.status).toBe('completed');
  });
});

describe('booking gates (A9/B6/B12/B7/B13)', () => {
  const toolRow = {
    id: 9, owner_id: 'owner-1', name: 'Drill', category: 'Power Tools', is_available: true,
    moderation_hold: false, pickup_only: true, delivery_available: false, daily_rate: 10,
    owner_payment_configured: true, equipment_version: 1,
    pickup_window_start: '09:00:00', pickup_window_end: '17:00:00',
    timezone: 'America/New_York', owner_timezone: null,
  };
  function mockCreateDb({ maintenance = false, hold = false } = {}) {
    mockQuery.mockImplementation(async (sql) => {
      if (/FROM users WHERE id/.test(sql) && /email_verified, is_active/.test(sql)) {
        return { rows: [{ id: 'renter-1', email_verified: true, is_active: true, deleted_at: null }] };
      }
      if (/FROM tool_rentals tr/.test(sql)) return { rows: [toolRow] };
      if (/equipment_version,is_available/.test(sql)) {
        return { rows: [{ equipment_version: 1, is_available: true, moderation_hold: false, pickup_only: true, delivery_available: false }] };
      }
      if (/conflict_count/.test(sql)) return { rows: [{ conflict_count: 0 }] };
      if (/tool_rental_maintenance_events/.test(sql)) return { rows: maintenance ? [{ '?column?': 1 }] : [] };
      if (/tool_rental_damage_claims/.test(sql)) return { rows: hold ? [{ '?column?': 1 }] : [] };
      return { rows: [] };
    });
  }

  test('A9: window set with no time and no arrange-in-chat is refused', async () => {
    mockCreateDb();
    const next = jest.fn();
    await bookings.createBooking(
      { user: { id: 'renter-1' }, body: { toolId: 9, startDate: day(2), endDate: day(4), renterAgreementAccepted: true } },
      res(), next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'validation_failed' }));
  });

  test('B6: maintenance inside the range blocks booking creation', async () => {
    mockCreateDb({ maintenance: true });
    const next = jest.fn();
    await bookings.createBooking(
      { user: { id: 'renter-1' }, body: { toolId: 9, startDate: day(2), endDate: day(4), renterAgreementAccepted: true, pickupTime: '10:00' } },
      res(), next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'maintenance_conflict' }));
  });

  test('B12: open claim or unresolved missing holds booking creation', async () => {
    mockCreateDb({ hold: true });
    const next = jest.fn();
    await bookings.createBooking(
      { user: { id: 'renter-1' }, body: { toolId: 9, startDate: day(2), endDate: day(4), renterAgreementAccepted: true, pickupArrangeInChat: true } },
      res(), next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'damage_hold' }));
  });

  test('B7: approving a reschedule whose date passed is refused', async () => {
    const proposalId = '00000000-0000-4000-8000-000000000005';
    const past = {
      id: 5, tool_id: 9, owner_id: 'owner-1', customer_id: 'renter-1', status: 'payment_confirmed',
      start_date: day(-10), end_date: day(-2), return_reschedule_status: 'proposed',
      return_reschedule_proposed_end_date: day(-1), return_reschedule_proposed_time: null,
      return_reschedule_proposal_id: proposalId,
    };
    mockQuery.mockResolvedValueOnce({ rows: [past] }) // preflight
      .mockResolvedValueOnce({ rows: [] }) // BEGIN
      .mockResolvedValueOnce({ rows: [] }) // tool advisory lock
      .mockResolvedValueOnce({ rows: [past] }) // locked booking row
      .mockResolvedValueOnce({ rows: [] }); // ROLLBACK
    const next = jest.fn();
    await bookings.approveReturnReschedule(
      { user: { id: 'owner-1' }, params: { bookingId: '5' }, body: { proposalId } }, res(), next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'validation_failed', fields: { proposedEndDate: expect.stringMatching(/past/) } }));
    expect(mockQuery.mock.calls[2][0]).toContain('pg_advisory_xact_lock');
    expect(mockQuery.mock.calls[3][0]).toContain('FOR UPDATE');
    expect(mockQuery.mock.calls[4][0]).toBe('ROLLBACK');
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE tool_rentals_bookings/.test(sql))).toBe(false);
  });

  test('B6: extension into scheduled maintenance is refused', async () => {
    mockQuery.mockImplementation(async (sql) => {
      if (/SELECT tool_id FROM/.test(sql)) return { rows: [{ tool_id: 9 }] };
      if (/FROM tool_rentals_bookings WHERE id/.test(sql)) {
        return { rows: [{ id: 5, tool_id: 9, owner_id: 'owner-1', customer_id: 'renter-1', status: 'payment_confirmed', start_date: day(-1), end_date: day(2) }] };
      }
      if (/tool_rental_maintenance_events/.test(sql)) return { rows: [{ '?column?': 1 }] };
      return { rows: [] };
    });
    await expect(operations.extend('5', 'renter-1', {
      end_date: day(9), requestId: '55555555-5555-4555-8555-555555555555', no_additional_charge: true,
    })).rejects.toMatchObject({ code: 'maintenance_conflict' });
  });

  test('B13: renter read of a booking carries no owner follow-up notes', async () => {
    const captured = [];
    mockQuery.mockImplementation(async (sql) => {
      captured.push(sql);
      if (/SELECT tool_id FROM/.test(sql)) return { rows: [{ tool_id: 9 }] };
      if (/FROM tool_rentals_bookings WHERE id/.test(sql)) {
        return { rows: [{ id: 5, tool_id: 9, owner_id: 'owner-1', customer_id: 'renter-1', status: 'payment_confirmed', end_date: day(2), equipment_snapshot: null }] };
      }
      return { rows: [] };
    });
    const out = await operations.readBooking('5', 'renter-1');
    expect(out.followups).toEqual([]);
    expect(captured.some((sql) => /late_return_followup/.test(sql))).toBe(false);
  });
});
