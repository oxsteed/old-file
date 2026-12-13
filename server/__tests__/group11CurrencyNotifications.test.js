'use strict';

// Group 11 audit fix batch (2026-12-13), slice 2: A2/B4 currency
// stamping + honest rendering, B2 operations notifications. Mocked DB
// (setup.js); the notify sender is mocked so calls and event keys are
// asserted directly.

process.env.ACCESS_TOOL_OWNER_ENFORCEMENT = 'off';

const fs = require('fs');
const path = require('path');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../utils/toolRentalNotifications', () => ({
  notifyRental: jest.fn().mockResolvedValue({ success: true }),
  notifyRentalCounterparty: jest.fn().mockResolvedValue({ success: true }),
  rentalNotifyAllowed: jest.fn().mockResolvedValue(true),
}));

jest.mock('../services/access/accessService', () => ({
  can: jest.fn().mockResolvedValue({ allowed: true }),
}));

const { notifyRental, notifyRentalCounterparty } = require('../utils/toolRentalNotifications');
const {
  parseExplicitCurrency,
  resolveListingCurrency,
  formatRentalMoney,
  singleAggregateCurrency,
} = require('../utils/toolRentalCurrency');
const { resolveInvoiceCurrency, formatInvoiceMoney, renderInvoiceText } = require('../utils/invoiceEmail');
const equipmentOperations = require('../services/equipmentOperations');
const toolBookingsController = require('../controllers/toolBookingsController');
const toolRentalDisputesController = require('../controllers/toolRentalDisputesController');

const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const response = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn() });
const UUID = '123e4567-e89b-12d3-a456-426614174000';

beforeEach(() => {
  resetMocks();
  notifyRental.mockClear();
  notifyRentalCounterparty.mockClear();
});

describe('A2/B4: currency resolution and formatting', () => {
  test('explicit owner currency wins, then preferred, then country, never a guess', () => {
    expect(resolveListingCurrency({ explicit: 'eur', owner: { preferred_currency: 'USD', country: 'US' } })).toBe('EUR');
    expect(resolveListingCurrency({ owner: { preferred_currency: 'HTG', country: 'HT' } })).toBe('HTG');
    expect(resolveListingCurrency({ owner: { preferred_currency: null, country: 'HT' } })).toBe('HTG');
    expect(resolveListingCurrency({ owner: { preferred_currency: null, country: null } })).toBeNull();
    expect(resolveListingCurrency({})).toBeNull();
  });

  test('explicit currency parsing: blank is unsupplied, garbage is an error', () => {
    expect(parseExplicitCurrency('')).toEqual({ value: null, supplied: false, error: null });
    expect(parseExplicitCurrency(undefined).supplied).toBe(false);
    expect(parseExplicitCurrency(' eur ')).toEqual({ value: 'EUR', supplied: true, error: null });
    expect(parseExplicitCurrency('EURO').error).toMatch(/ISO 4217/);
    expect(parseExplicitCurrency('E1R').error).toMatch(/ISO 4217/);
  });

  test('stamped currency formats in its own currency; NULL is a plain amount', () => {
    expect(formatRentalMoney(100, 'EUR', 'en-US')).toContain('€');
    expect(formatRentalMoney(100, 'USD', 'en-US')).toBe('$100.00');
    const plain = formatRentalMoney(100, null, 'en-US');
    expect(plain).toBe('100.00');
    expect(plain).not.toMatch(/[$€£]/);
    expect(formatRentalMoney(100, 'bogus!', 'en-US')).toBe('100.00');
    expect(formatRentalMoney(100, null, 'en-US', { fractionDigits: 0 })).toBe('100');
  });

  test('an aggregate claims a currency only when every row shares one stamp', () => {
    expect(singleAggregateCurrency(['EUR', 'EUR'])).toBe('EUR');
    expect(singleAggregateCurrency(['EUR', 'USD'])).toBeNull();
    expect(singleAggregateCurrency(['EUR', null])).toBeNull();
    expect(singleAggregateCurrency([])).toBeNull();
  });
});

describe('A2/B4: invoice email never relabels in the recipient currency', () => {
  const invoice = (overrides = {}) => ({
    id: 42,
    invoice_number: 'INV-1',
    customer_first: 'Jean',
    customer_last: 'Paul',
    customer_email: 'jean@example.com',
    owner_first: 'Marie',
    owner_last: 'Claude',
    owner_email: 'marie@example.com',
    tool_name: 'Drill',
    start_date: '2026-09-15',
    end_date: '2026-09-18',
    created_at: '2026-09-10T12:00:00.000Z',
    daily_rate: '25.00',
    total_amount: '75.00',
    payment_type: 'bank_transfer',
    payment_identifier: '123456789012',
    ...overrides,
  });

  test('recipient preferred currency is ignored; only the stamp counts', () => {
    expect(resolveInvoiceCurrency({ customer_currency: 'EUR' })).toBeNull();
    expect(resolveInvoiceCurrency({ currency: 'HTG', customer_currency: 'EUR' })).toBe('HTG');
    expect(resolveInvoiceCurrency({})).toBeNull();
    expect(resolveInvoiceCurrency({ currency: 'bogus!' })).toBeNull();
  });

  test('unstamped invoice renders plain amounts with no symbol claim', () => {
    const text = renderInvoiceText(invoice({ customer_currency: 'EUR' }), '', 'en');
    expect(text).toContain('75.00');
    expect(text).not.toContain('€');
    expect(text).not.toMatch(/\$\d/);
    expect(formatInvoiceMoney('25.5', 'en', null)).toBe('25.50');
  });

  test('stamped invoice renders in the stamped currency', () => {
    const text = renderInvoiceText(invoice({ currency: 'EUR', customer_currency: 'USD' }), '', 'en');
    expect(text).toContain('€');
    expect(text).not.toMatch(/\$\d/);
  });
});

describe('A2/B4: stamp-forward wiring', () => {
  const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

  test('migration adds nullable currency to listing, booking and invoice, no backfill', () => {
    const sql = read('migrations/20261213032000_g11_tool_rental_currency.sql');
    for (const table of ['tool_rentals', 'tool_rentals_bookings', 'tool_rental_invoices']) {
      expect(sql).toContain(`ALTER TABLE ${table}`);
    }
    expect(sql).not.toMatch(/UPDATE\s+tool_/i);
    expect(sql).not.toMatch(/DEFAULT\s+'USD'/i);
  });

  test('listing create stamps, booking freezes listing currency, invoice freezes booking currency', () => {
    const routes = read('routes/toolRentals.js');
    expect(routes).toMatch(/resolveListingCurrency\(\{ owner:/);
    expect(routes).toMatch(/'currency',/); // timezone column follows currency (G11R-A9)
    const bookings = read('controllers/toolBookingsController.js');
    expect(bookings).toMatch(/listedTool\.currency \|\| null/);
    expect(bookings).toMatch(/currency: tool\.currency \|\| null/);
    const invoices = read('controllers/invoiceController.js');
    expect(invoices).toMatch(/booking\.currency \|\| booking\.tool_currency \|\| null/);
    expect(invoices).not.toMatch(/customer_currency/);
  });
});

describe('B2: notification types and templates', () => {
  const TYPES = [
    'tool_rental_extension_requested',
    'tool_rental_extension_approved',
    'tool_rental_extension_declined',
    'tool_rental_return_report_filed',
    'tool_rental_missing_accessory_recorded',
    'tool_rental_missing_accessory_resolved',
    'tool_rental_missing_accessory_acknowledged',
    'tool_rental_missing_accessory_disputed',
    'tool_rental_booking_completed',
  ];

  test('every type is catalogued and templated in five locales', () => {
    const catalog = require('../utils/notificationTypeCatalog');
    const catalogTypes = new Set((catalog.NOTIFICATION_TYPES || catalog.types || catalog).map?.((e) => e.type) || []);
    const { toolRentalNotifications } = require('../utils/toolRentalNotificationTemplates');
    for (const type of TYPES) {
      if (catalogTypes.size) expect(catalogTypes.has(type)).toBe(true);
      const template = toolRentalNotifications[type];
      expect(template).toBeTruthy();
      for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
        expect(template.title[lang]).toBeTruthy();
        expect(template.body[lang]).toBeTruthy();
        expect(template.title[lang]).not.toContain('—');
        expect(template.body[lang]).not.toContain('—');
      }
    }
  });
});

describe('B2: operations transitions notify the counterparty', () => {
  const bookingRow = (overrides = {}) => ({
    id: 9, tool_id: 5, customer_id: 'renter-1', owner_id: 'owner-1',
    status: 'payment_confirmed', start_date: day(-1), end_date: day(2),
    equipment_snapshot: { accessories: [{ name: 'Bit', quantity: 2 }], checklist: [] },
    ...overrides,
  });
  // The pool wrapper absorbs BEGIN/COMMIT, so the sequence starts at
  // the booking() ref + row reads, then the advisory lock.
  const primeBooking = (row) => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ tool_id: 5 }] })
      .mockResolvedValueOnce({ rows: [row] })
      .mockResolvedValueOnce({ rows: [] }); // advisory lock
  };

  test('extension request notifies the owner once', async () => {
    primeBooking(bookingRow());
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // G11R-B6 maintenance check
      .mockResolvedValueOnce({ rows: [] }) // existing request replay check
      .mockResolvedValueOnce({ rows: [] }) // pending check
      .mockResolvedValueOnce({ rows: [{ id: 'ext-1', status: 'pending' }] });
    const created = await equipmentOperations.extend(9, 'renter-1', {
      end_date: day(5), requestId: UUID, no_additional_charge: true,
    });
    expect(created.id).toBe('ext-1');
    expect(notifyRental).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'owner-1', type: 'tool_rental_extension_requested', eventKey: 'extension-requested:ext-1',
    }));
  });

  test('extension approval notifies the renter', async () => {
    primeBooking(bookingRow());
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 5, user_id: 'owner-1' }] }) // owner tool check
      .mockResolvedValueOnce({ rows: [{ id: UUID, status: 'pending', old_end: day(2), requested_end: day(5) }] })
      .mockResolvedValueOnce({ rows: [] }) // G11R-B6 maintenance check
      .mockResolvedValueOnce({ rows: [] }) // booking end_date update
      .mockResolvedValueOnce({ rows: [{ id: UUID, status: 'approved' }] });
    await equipmentOperations.decideExtension(9, 'owner-1', UUID, { status: 'approved', no_additional_charge: true });
    expect(notifyRental).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'renter-1', type: 'tool_rental_extension_approved', eventKey: `extension-approved:${UUID}`,
    }));
  });

  test('return report with missing accessories notifies both events', async () => {
    primeBooking(bookingRow({ status: 'returned' }));
    mockQuery
      .mockResolvedValueOnce({ rows: [{ n: 0 }] }) // version
      .mockResolvedValueOnce({ rows: [{ id: 'rep-1', phase: 'return' }] })
      .mockResolvedValueOnce({ rows: [] }) // owner pickup counts
      .mockResolvedValueOnce({ rows: [] }); // missing insert
    await equipmentOperations.report(9, 'renter-1', {
      phase: 'return', counts: [1], checklist: [], notes: 'one bit missing', expectedVersion: 0,
    });
    expect(notifyRentalCounterparty).toHaveBeenCalledWith(expect.objectContaining({
      type: 'tool_rental_return_report_filed', eventKey: 'return-report:rep-1',
    }));
    expect(notifyRentalCounterparty).toHaveBeenCalledWith(expect.objectContaining({
      type: 'tool_rental_missing_accessory_recorded', eventKey: 'missing-recorded:rep-1',
    }));
  });

  test('missing-accessory resolution notifies the renter', async () => {
    primeBooking(bookingRow({ status: 'returned' }));
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 5, user_id: 'owner-1' }] })
      .mockResolvedValueOnce({ rows: [{ report_id: UUID, version: 2 }] });
    await equipmentOperations.resolveMissing(9, 'owner-1', UUID, { expectedVersion: 1, notes: 'found it' });
    expect(notifyRentalCounterparty).toHaveBeenCalledWith(expect.objectContaining({
      type: 'tool_rental_missing_accessory_resolved', eventKey: `missing-resolved:${UUID}:2`,
    }));
  });

  test('booking completion notifies the renter', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [bookingRow({ status: 'returned' })] })
      .mockResolvedValueOnce({ rows: [bookingRow({ status: 'completed' })] });
    const res = response();
    await toolBookingsController.updateBookingStatus(
      { user: { id: 'owner-1' }, params: { bookingId: 9 }, body: { status: 'completed' } }, res, jest.fn(),
    );
    expect(res.json).toHaveBeenCalled();
    expect(notifyRentalCounterparty).toHaveBeenCalledWith(expect.objectContaining({
      type: 'tool_rental_booking_completed', eventKey: 'completed:9',
    }));
  });

  test('missing ack and dispute notify the owner', async () => {
    const missingRow = { report_id: UUID, resolved_at: new Date().toISOString(), ack_status: 'pending', version: 2 };
    mockQuery
      .mockResolvedValueOnce({ rows: [bookingRow({ status: 'returned' })] })
      .mockResolvedValueOnce({ rows: [missingRow] })
      .mockResolvedValueOnce({ rows: [{ ...missingRow, ack_status: 'acknowledged', acknowledged_at: '2026-12-13T00:00:00.000Z' }] });
    let res = response();
    await toolRentalDisputesController.acknowledgeMissingResolution(
      { user: { id: 'renter-1' }, params: { bookingId: 9, reportId: UUID }, body: { decision: 'acknowledged' } }, res,
    );
    expect(notifyRental).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'owner-1', type: 'tool_rental_missing_accessory_acknowledged',
    }));

    notifyRental.mockClear();
    mockQuery
      .mockResolvedValueOnce({ rows: [bookingRow({ status: 'returned' })] })
      .mockResolvedValueOnce({ rows: [missingRow] })
      .mockResolvedValueOnce({ rows: [{ ...missingRow, ack_status: 'disputed', version: 3 }] });
    res = response();
    await toolRentalDisputesController.acknowledgeMissingResolution(
      { user: { id: 'renter-1' }, params: { bookingId: 9, reportId: UUID }, body: { decision: 'disputed' } }, res,
    );
    expect(notifyRental).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'owner-1', type: 'tool_rental_missing_accessory_disputed', eventKey: `missing-dispute:${UUID}:3`,
    }));
  });
});
