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
    mockQuery.mockResolvedValue({ rows: [{ id: 'sp-1', sponsor_user_id: null }] });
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
