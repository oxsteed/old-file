'use strict';

/** Equipment remainder checkpoint (D-2452..D-2455): G11S-A6/A8/B1-B4. */

const fs = require('fs');
const path = require('path');
const rules = require('../utils/toolRentalRules');
const { toolRentalNotifications } = require('../utils/toolRentalNotificationTemplates');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const now = new Date('2026-12-21T12:00:00.000Z');
const hoursAgo = (h) => new Date(now.getTime() - h * 3600000).toISOString();

describe('expiry covers approved-uninvoiced and invoice-sent (G11S-A8)', () => {
  test('approved but never invoiced expires after the approval clock', () => {
    const base = { status: 'pending', owner_approval: 'approved', start_date: '2026-12-28' };
    expect(rules.isPendingExpired({ ...base, owner_approval_at: hoursAgo(73) }, now)).toBe(true);
    expect(rules.isPendingExpired({ ...base, owner_approval_at: hoursAgo(71) }, now)).toBe(false);
    // Legacy approved rows without the stamp only expire on start date.
    expect(rules.isPendingExpired({ ...base, owner_approval_at: null }, now)).toBe(false);
  });

  test('invoice sent but unpaid expires; payment proof protects it', () => {
    const base = { status: 'invoice_sent', start_date: '2026-12-28' };
    expect(rules.isPendingExpired({ ...base, invoice_sent_at: hoursAgo(73) }, now)).toBe(true);
    expect(rules.isPendingExpired({ ...base, invoice_sent_at: hoursAgo(1) }, now)).toBe(false);
    expect(rules.isPendingExpired({
      ...base, invoice_sent_at: hoursAgo(200), payment_proof_submitted_at: hoursAgo(199),
    }, now)).toBe(false);
    expect(rules.isPendingExpired({ status: 'invoice_sent', start_date: '2026-12-20' }, now)).toBe(true);
    expect(rules.isPendingExpired({ status: 'payment_confirmed', start_date: '2026-12-20' }, now)).toBe(false);
  });

  test('SQL expiry mirrors the helper, proof leg included', () => {
    const src = read('utils/toolRentalRules.js');
    expect(src).toContain("b.status = 'invoice_sent'");
    expect(src).toContain('inv.payment_proof_submitted_at IS NOT NULL');
    expect(src).toContain('b.owner_approval_at <=');
  });
});

describe('appointment owner confirmation and timezone (G11S-A6)', () => {
  const booking = {
    status: 'pending',
    owner_approval: 'approved',
    pickup_time: '09:30',
    return_time: '17:00',
    agreement_snapshot: { rental: { pickupTimezone: 'America/Port-au-Prince', pickupArrangeInChat: false } },
  };
  test('confirmed only while approval stands on a live booking', () => {
    expect(rules.deriveAppointment(booking)).toMatchObject({
      pickup_time: '09:30', timezone: 'America/Port-au-Prince', owner_confirmed: true,
    });
    expect(rules.deriveAppointment({ ...booking, owner_approval: 'pending' }).owner_confirmed).toBe(false);
    expect(rules.deriveAppointment({ ...booking, status: 'cancelled' }).owner_confirmed).toBe(false);
    expect(rules.deriveAppointment({ status: 'pending' }).timezone).toBeNull();
  });
  test('booking lists and receipt carry the appointment', () => {
    const src = read('controllers/toolBookingsController.js');
    expect(src.match(/deriveAppointment\(/g).length).toBeGreaterThanOrEqual(3);
  });
});

describe('per-currency earnings, maintenance guard, checklist, notices (G11S-B1..B4)', () => {
  test('analytics groups earnings by stamped currency', () => {
    const src = read('controllers/toolAnalyticsController.js');
    expect(src).toContain('revenueByCurrency');
    expect(src).toContain('invoicedByCurrency');
    expect(src).toContain('GROUP BY DATE_TRUNC');
    expect(src).toContain('), currency');
  });

  test('maintenance cannot be scheduled over a live booking', () => {
    const src = read('controllers/toolRentalDisputesController.js');
    expect(src).toContain('maintenance_booking_conflict');
    expect(src).toContain("status IN ('pending', 'invoice_sent', 'payment_confirmed')");
  });

  test('checklist last booking is the last ended handoff', () => {
    const src = read('controllers/toolRentalDisputesController.js');
    expect(src).toContain("status IN ('returned', 'completed')");
    expect(src).toContain('COALESCE(returned_at, completed_at) DESC');
  });

  test('extension-cancel and pickup-report notices exist end to end', () => {
    const ops = read('services/equipmentOperations.js');
    expect(ops).toContain('tool_rental_extension_cancelled');
    expect(ops).toContain('tool_rental_pickup_report_filed');
    const catalog = read('utils/notificationTypeCatalog.js');
    for (const type of ['tool_rental_extension_cancelled', 'tool_rental_pickup_report_filed']) {
      expect(catalog).toContain(type);
      const template = toolRentalNotifications[type];
      expect(template).toBeTruthy();
      for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
        expect(template.title[locale]).toBeTruthy();
        expect(template.body[locale]).toBeTruthy();
        expect(template.title[locale]).not.toContain('—');
        expect(template.body[locale]).not.toContain('—');
      }
    }
  });
});
