'use strict';

/** Equipment audit 551-600 checkpoint (D-2402..D-2404): gate honesty. */

const fs = require('fs');
const path = require('path');
const visibility = require('../utils/toolRentalVisibility');
const { deriveActivation } = require('../utils/toolRentalRules');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

describe('equipment public visibility predicate (G11S-A1/B5)', () => {
  test('shared gate carries payment and damage legs', () => {
    const sql = visibility.publicToolGateSql('t');
    expect(sql).toContain('owner_payment_methods');
    expect(sql).toContain('tool_rental_damage_claims');
  });

  test('discover, mobile, sitemap, and safety docs use the shared gate', () => {
    for (const file of [
      'controllers/discoverController.js',
      'controllers/mobileController.js',
      'routes/sitemap.js',
      'controllers/toolRentalDisputesController.js',
    ]) {
      expect(read(file)).toContain('publicToolGateSql');
    }
    // Discover price hint wears the stamped currency, never a hardcoded $.
    const discover = read('controllers/discoverController.js');
    expect(discover).toContain('formatRentalMoney(t.daily_rate, t.currency');
    expect(discover).not.toContain('`$${Number(t.daily_rate)');
  });
});

describe('equipment activation honesty (G11S-A2)', () => {
  test('damage hold blocks activation with a named reason', () => {
    expect(deriveActivation({ tool: { is_available: true }, damageHold: true }))
      .toEqual({ status: 'blocked_hold', reason: 'damage_hold' });
    expect(deriveActivation({ tool: { is_available: true, damage_hold: true } }).reason)
      .toBe('damage_hold');
    expect(deriveActivation({ tool: { is_available: true } }))
      .toEqual({ status: 'published', reason: null });
  });
});

describe('equipment checkout and currency honesty (G11S-A3/A4/A5/A7/A9)', () => {
  test('checkout ack requires the owner pickup report too', () => {
    expect(read('controllers/toolBookingsController.js'))
      .toContain('owner_pickup_report_required');
  });

  test('pickup coordinates reveal only for live approved rentals', () => {
    const src = read('controllers/toolBookingsController.js');
    expect(src).toContain("['pending', 'invoice_sent', 'payment_confirmed'].includes(row.status)");
    expect(src).not.toContain("'returned', 'completed'].includes(row.status)");
  });

  test('price filter requires its currency and sort groups by currency', () => {
    const src = read('routes/toolRentals.js');
    expect(src).toContain('currency is required with a price filter');
    expect(src).toContain('t.currency ASC NULLS LAST, t.daily_rate ASC');
    expect(src).toContain('Start date cannot be in the past');
  });

  test('invoice rate reads the frozen snapshot', () => {
    expect(read('controllers/invoiceController.js')).toContain('frozenDailyRate');
  });
});
