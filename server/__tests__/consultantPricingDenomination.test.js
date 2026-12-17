'use strict';

// D-2291 consultant pricing denomination. Non-DB unit tests: the FX
// conversion runs against a fake queryable, and the proposal price
// validation runs through the controller with the pg mock from
// ./setup, proving a fake currency or a zero price is refused before
// any write (never after a send commits).

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/access/flags', () => ({
  consultantEnforcement: jest.fn().mockReturnValue('enforce'),
  requestsEnabled: jest.fn().mockReturnValue(true),
}));
jest.mock('../services/access/consultantGate', () => ({
  checkPayingAccess: jest.fn().mockResolvedValue({ allowed: true }),
  bookingDenial: jest.fn((decision) => ({ error: 'denied', decision })),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../middleware/adminAuth', () => ({ hasGlobalGrant: jest.fn().mockResolvedValue(false) }));

const { convertMinorWithPostedRate, minimumPackageGate } = require('../services/consultantPricingCurrency');
const { isPlatformCurrency, PLATFORM_CURRENCIES } = require('../utils/platformCurrencies');
const proposalCtrl = require('../controllers/consultantProposalController');

const CONSULTANT_ID = '22222222-2222-4222-8222-222222222222';
const REQUEST_ID = '44444444-4444-4444-8444-444444444444';

function mockRes() {
  const res = { statusCode: 200 };
  res.status = jest.fn((c) => { res.statusCode = c; return res; });
  res.json = jest.fn((b) => { res.body = b; return res; });
  return res;
}

function fxQueryable(rows) {
  return { query: jest.fn().mockResolvedValue({ rows }) };
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('platform currency registry', () => {
  test('HTG, JPY and KWD are denominated; fake codes are not', () => {
    expect(isPlatformCurrency('HTG')).toBe(true);
    expect(isPlatformCurrency('jpy')).toBe(true);
    expect(isPlatformCurrency('KWD')).toBe(true);
    expect(isPlatformCurrency('XXX')).toBe(false);
    expect(isPlatformCurrency('ZZZ')).toBe(false);
    expect(PLATFORM_CURRENCIES).toContain('USD');
  });
});

describe('convertMinorWithPostedRate', () => {
  test('same currency needs no rate', async () => {
    const q = fxQueryable([]);
    await expect(convertMinorWithPostedRate(q, 50000, 'USD', 'USD')).resolves.toBe(50000);
    expect(q.query).not.toHaveBeenCalled();
  });

  test('inverse posted rate: HTG minimum into USD catalog cents', async () => {
    // Admin posted USD/HTG at 130 HTG per USD (rate_micros 130,000,000).
    // HTG 13,000.00 = 1,300,000 minor converts to USD 100.00 = 10,000.
    const q = fxQueryable([{ base_currency: 'USD', quote_currency: 'HTG', rate_micros: 130000000 }]);
    await expect(convertMinorWithPostedRate(q, 1300000, 'HTG', 'USD')).resolves.toBe(10000);
  });

  test('direct posted rate with exponent change: USD into JPY (0dp)', async () => {
    // 1 USD = 150 JPY; USD 100.00 = 10,000 minor -> JPY 15,000 minor.
    const q = fxQueryable([{ base_currency: 'USD', quote_currency: 'JPY', rate_micros: 150000000 }]);
    await expect(convertMinorWithPostedRate(q, 10000, 'USD', 'JPY')).resolves.toBe(15000);
  });

  test('conversion ceils so a minimum is never understated', async () => {
    const q = fxQueryable([{ base_currency: 'USD', quote_currency: 'HTG', rate_micros: 130000000 }]);
    // 1 HTG minor is a fraction of a USD cent; ceil to 1.
    await expect(convertMinorWithPostedRate(q, 1, 'HTG', 'USD')).resolves.toBe(1);
  });

  test('no posted rate in either direction fails closed with null', async () => {
    const q = fxQueryable([]);
    await expect(convertMinorWithPostedRate(q, 50000, 'HTG', 'USD')).resolves.toBeNull();
  });

  test('unsupported currency fails closed with null', async () => {
    const q = fxQueryable([]);
    await expect(convertMinorWithPostedRate(q, 50000, 'XXX', 'USD')).resolves.toBeNull();
  });
});

describe('minimumPackageGate', () => {
  test('HTG minimum under the USD package passes only via conversion', async () => {
    // HTG 500.00 minimum (50,000 minor) at 130 HTG/USD is about
    // USD 3.85, far under a USD 100 package. Raw comparison would
    // have treated it as USD 500 and refused.
    const q = fxQueryable([{ base_currency: 'USD', quote_currency: 'HTG', rate_micros: 130000000 }]);
    const gate = await minimumPackageGate(q, {
      minimum_package_price_cents: 50000,
      minimum_package_price_currency: 'HTG',
    }, 10000, 'USD');
    expect(gate.ok).toBe(true);
  });

  test('converted minimum above the package refuses', async () => {
    const q = fxQueryable([{ base_currency: 'USD', quote_currency: 'HTG', rate_micros: 130000000 }]);
    const gate = await minimumPackageGate(q, {
      minimum_package_price_cents: 2000000,
      minimum_package_price_currency: 'HTG',
    }, 10000, 'USD');
    expect(gate).toEqual({ ok: false, code: 'consultant_minimum_package' });
  });

  test('no rate means not matchable, never a raw comparison', async () => {
    const q = fxQueryable([]);
    const gate = await minimumPackageGate(q, {
      minimum_package_price_cents: 50000,
      minimum_package_price_currency: 'HTG',
    }, 10000, 'USD');
    expect(gate).toEqual({ ok: false, code: 'consultant_minimum_package_fx_missing' });
  });

  test('zero minimum is unset in any currency', async () => {
    const q = fxQueryable([]);
    const gate = await minimumPackageGate(q, {
      minimum_package_price_cents: 0,
      minimum_package_price_currency: 'HTG',
    }, 10000, 'USD');
    expect(gate.ok).toBe(true);
    expect(q.query).not.toHaveBeenCalled();
  });
});

describe('proposal price validation (before any write)', () => {
  function create(body) {
    const res = mockRes();
    return proposalCtrl.createProposal({
      params: { requestId: REQUEST_ID },
      body,
      user: { id: CONSULTANT_ID, role: 'user' },
    }, res).then(() => res);
  }

  test('a fake currency code is a 400 and nothing is queried', async () => {
    const res = await create({ title: 'Engagement', price_cents: 10000, currency: 'XXX' });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('proposal_currency_unsupported');
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('zero price without the free flag is a 400', async () => {
    const res = await create({ title: 'Engagement', price_cents: 0, currency: 'HTG' });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('proposal_price_must_be_positive');
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('free flag with a positive price is a 400', async () => {
    const res = await create({ title: 'Engagement', price_cents: 100, currency: 'USD', is_free: true });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('proposal_free_price_conflict');
  });

  test('explicit free proposal stores zero with is_free', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM consulting_requests')) {
        return { rows: [{ id: REQUEST_ID, consultant_assigned_id: CONSULTANT_ID, consultant_assignment_status: 'assigned', email: 'c@example.invalid' }] };
      }
      if (text.includes('MAX(version)')) return { rows: [{ max_version: 0 }] };
      if (text.includes('INSERT INTO consulting_engagement_proposals')) {
        return { rows: [{ id: 9, version: 1, price_cents: 0, currency: 'HTG', is_free: true, status: 'draft' }] };
      }
      if (text.includes('FROM consulting_engagement_proposals WHERE id')) {
        return { rows: [{ id: 9, version: 1, price_cents: 0, currency: 'HTG', is_free: true, status: 'draft' }] };
      }
      return { rows: [], rowCount: 0 };
    });
    const res = await create({ title: 'Engagement', price_cents: 0, currency: 'HTG', is_free: true });
    expect(res.statusCode).toBe(201);
    const insert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO consulting_engagement_proposals'));
    expect(insert[0]).toContain('is_free');
    expect(insert[1]).toContain('HTG');
    expect(insert[1]).toContain(true);
  });
});
