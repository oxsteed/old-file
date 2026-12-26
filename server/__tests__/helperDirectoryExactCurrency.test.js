'use strict';

// Read-only directory DTO contract with mocked PostgreSQL numeric text.
// The legacy price number and price unit remain unchanged, even for a
// genuinely missing rate (legacy 0). Exact fields distinguish missing from
// explicit zero and identify the source service currency, not its card.
const { mockQuery, resetMocks } = require('./setup');
const { listHelpers, fetchOpenRestaurantsNear } = require('../controllers/helpersController');

beforeEach(() => resetMocks());

function helper(id, amount, currency, flatRate = false) {
  return {
    id, first_name: id, last_name: 'Fixture', hourly_rate_min: amount,
    starting_price_exact: amount, currency_code: currency,
    flat_rate_available: flatRate,
  };
}

function business(id, owner, currency) {
  return { id, owner_id: owner, business_name: 'Fixture ' + id,
    owner_first: 'Fixture', business_type: 'cleaning', currency_code: currency };
}

function service(owner, name, amount, currency, unit = 'hour') {
  return {
    ...owner, name, price: amount, price_exact: amount,
    service_currency_code: currency, price_unit: unit,
  };
}

test('directory returns exact persisted rates and the matching helper or business service currency', async () => {
  const helpers = [
    helper('helper-usd', '10.20', 'USD'),
    helper('helper-jpy', '1250.00', 'JPY', true),
    helper('helper-kwd', '1.23', 'KWD'),
    helper('helper-zero', '0.00', null),
    helper('helper-unknown', null, null),
  ];
  const businesses = [
    business(21, 'helper-usd', 'JPY'),
    business(22, 'helper-usd', 'KWD'),
    business(23, 'helper-unknown', null),
  ];
  const serviceRows = [
    service({ user_id: 'helper-usd' }, 'Own service', '12.30', null),
    service({ user_id: 'helper-jpy' }, 'Own yen service', '1500.00', null, 'flat'),
    service({ user_id: 'helper-kwd' }, 'Own dinar service', '2.30', null),
    service({ user_id: 'helper-zero' }, 'Zero service', '0.00', null),
    service({ user_id: 'helper-unknown' }, 'Unknown service', null, null, 'quote'),
  ];
  const joinedBusinessServices = [
    service({ user_id: 'helper-usd' }, 'Business yen service', '2000.00', 'JPY'),
    service({ user_id: 'helper-usd' }, 'Business dinar service', '4.50', 'KWD'),
    service({ user_id: 'helper-usd' }, 'Business unknown currency', '0.00', null),
    service({ user_id: 'helper-usd' }, 'Own service', '99.00', 'JPY'), // existing name de-duplication
    service({ user_id: 'helper-unknown' }, 'Unknown price service', null, null, 'quote'),
  ];
  const ownBusinessServices = [
    service({ business_id: 21 }, 'Business yen service', '2000.00', null),
    service({ business_id: 22 }, 'Business dinar service', '4.50', null),
    service({ business_id: 23 }, 'Unknown price service', null, null, 'quote'),
    service({ business_id: 23 }, 'Zero with unknown currency', '0.00', null),
  ];

  mockQuery.mockImplementation(async (sql) => {
    if (/COUNT\(DISTINCT u.id\)/.test(sql)) return { rows: [{ count: String(helpers.length) }] };
    if (sql.includes('hp.hourly_rate_min::text AS starting_price_exact')) return { rows: helpers };
    if (sql.includes('FROM helper_services')) return { rows: serviceRows };
    if (sql.includes('FROM business_services bs')) return { rows: joinedBusinessServices };
    if (sql.includes('FROM business_services\n')) return { rows: ownBusinessServices };
    if (sql.includes('b.industry_category, b.business_mode, b.currency_code')) return { rows: businesses };
    return { rows: [] };
  });
  const req = { query: { page: '1', query: 'synthetic-currency-fixture' }, headers: { 'accept-language': 'en' } };
  const res = { vary: jest.fn(), set: jest.fn(), json: jest.fn() };
  const next = jest.fn();

  await listHelpers(req, res, next);

  expect(next).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledTimes(1);
  const body = res.json.mock.calls[0][0];
  const byId = Object.fromEntries(body.helpers.map((row) => [row.id, row]));
  expect(body.total).toBe(5);
  expect(body.page).toBe(1);
  expect(byId['helper-usd']).toMatchObject({ startingPrice: 10.2, startingPriceExact: '10.20', startingPriceExactUnit: 'hour', currencyCode: 'USD', startingPriceUnit: 'hour' });
  expect(byId['helper-jpy']).toMatchObject({ startingPrice: 1250, startingPriceExact: '1250.00', startingPriceExactUnit: 'hour', currencyCode: 'JPY', startingPriceUnit: 'flat' });
  expect(byId['helper-kwd']).toMatchObject({ startingPrice: 1.23, startingPriceExact: '1.23', startingPriceExactUnit: 'hour', currencyCode: 'KWD', startingPriceUnit: 'hour' });
  expect(byId['helper-zero']).toMatchObject({ startingPrice: 0, startingPriceExact: '0.00', startingPriceExactUnit: 'hour', currencyCode: null });
  expect(byId['helper-unknown']).toMatchObject({ startingPrice: 0, startingPriceExact: null, startingPriceExactUnit: null, currencyCode: null });

  expect(byId['helper-usd'].topServices).toEqual([
    { name: 'Own service', price: 12.3, priceExact: '12.30', currencyCode: 'USD', priceUnit: 'hour' },
    { name: 'Business yen service', price: 2000, priceExact: '2000.00', currencyCode: 'JPY', priceUnit: 'hour' },
    { name: 'Business dinar service', price: 4.5, priceExact: '4.50', currencyCode: 'KWD', priceUnit: 'hour' },
    { name: 'Business unknown currency', price: 0, priceExact: '0.00', currencyCode: null, priceUnit: 'hour' },
  ]);
  expect(byId['helper-jpy'].topServices[0]).toMatchObject({ priceExact: '1500.00', currencyCode: 'JPY', priceUnit: 'flat' });
  expect(byId['helper-kwd'].topServices[0]).toMatchObject({ priceExact: '2.30', currencyCode: 'KWD' });
  expect(byId['helper-zero'].topServices[0]).toMatchObject({ price: 0, priceExact: '0.00', currencyCode: null });
  expect(byId['helper-unknown'].topServices).toEqual([
    { name: 'Unknown service', price: 0, priceExact: null, currencyCode: null, priceUnit: 'quote' },
    { name: 'Unknown price service', price: 0, priceExact: null, currencyCode: null, priceUnit: 'quote' },
  ]);

  const cards = Object.fromEntries(body.businesses.map((row) => [row.businessId, row]));
  expect(cards[21]).toMatchObject({ startingPrice: 0, startingPriceExact: null, startingPriceExactUnit: null, currencyCode: 'JPY', startingPriceUnit: 'hour' });
  expect(cards[21].topServices[0]).toMatchObject({ price: 2000, priceExact: '2000.00', currencyCode: 'JPY' });
  expect(cards[22]).toMatchObject({ startingPrice: 0, startingPriceExact: null, startingPriceExactUnit: null, currencyCode: 'KWD' });
  expect(cards[22].topServices[0]).toMatchObject({ price: 4.5, priceExact: '4.50', currencyCode: 'KWD' });
  expect(cards[23]).toMatchObject({ startingPrice: 0, startingPriceExact: null, startingPriceExactUnit: null, currencyCode: null });
  expect(cards[23].topServices).toEqual([
    { name: 'Unknown price service', price: 0, priceExact: null, currencyCode: null, priceUnit: 'quote' },
    { name: 'Zero with unknown currency', price: 0, priceExact: '0.00', currencyCode: null, priceUnit: 'hour' },
  ]);

  // Actual SELECT provenance, unchanged source filters and price-unit contract.
  const queries = mockQuery.mock.calls.map(([sql]) => sql);
  expect(queries.find(sql => sql.includes('hp.hourly_rate_min::text'))).toContain('hp.currency_code');
  expect(queries.find(sql => sql.includes('FROM helper_services'))).toContain('COALESCE(is_legacy, FALSE) = FALSE');
  expect(queries.find(sql => sql.includes('FROM business_services bs'))).toContain('b.currency_code AS service_currency_code');
  expect(queries.find(sql => sql.includes('FROM business_services bs'))).toContain('bs.price::text AS price_exact');
  expect(queries.find(sql => sql.includes('FROM business_services\n'))).toContain('price::text AS price_exact');
  expect(queries.every(sql => !/\b(?:INSERT|UPDATE|DELETE)\b/.test(sql))).toBe(true);
});

test('restaurant directory cards keep manufactured legacy zero but expose no exact starting price', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [
    { id: 1, display_name: 'Fixture yen restaurant', currency_code: 'JPY', operating_hours: null, timezone: 'UTC', status: 'active', is_accepting_orders_now: true },
    { id: 2, display_name: 'Fixture unknown currency restaurant', currency_code: null, operating_hours: null, timezone: 'UTC', status: 'active', is_accepting_orders_now: true },
  ] });
  const cards = await fetchOpenRestaurantsNear(40, -73, 30);
  expect(cards.map(({ startingPrice, startingPriceExact, startingPriceExactUnit, currencyCode, startingPriceUnit }) =>
    ({ startingPrice, startingPriceExact, startingPriceExactUnit, currencyCode, startingPriceUnit }))).toEqual([
    { startingPrice: 0, startingPriceExact: null, startingPriceExactUnit: null, currencyCode: 'JPY', startingPriceUnit: 'flat' },
    { startingPrice: 0, startingPriceExact: null, startingPriceExactUnit: null, currencyCode: null, startingPriceUnit: 'flat' },
  ]);
  expect(mockQuery.mock.calls[0][0]).toContain('fr.currency_code');
});
