'use strict';

const { mockQuery, resetMocks } = require('./setup');
const cashback = require('../services/creditCashbackService');
const stations = require('../services/creditStationsService');
const parcels = require('../services/oxsteedLogisticsService');

const rows = config => ({ rows: Object.entries(config).map(([key, value]) => ({ key, value })) });
const booking = {
  senderUserId: '00000000-0000-4000-8000-000000000001',
  recipientUserId: '00000000-0000-4000-8000-000000000002',
  recipientName: 'Synthetic recipient', prohibitedAttested: true,
  idempotencyKey: 'synthetic-booking', serviceType: 'merchant', weightGrams: 1000,
};

beforeEach(resetMocks);

test.each([
  ['session', () => stations.createSession({ kind: 'cash_in', amountMinor: 100, currencyCode: 'HTG' }), 'bonus'],
  ['confirm', () => stations.confirmSession({}), 'bonus'],
  ['parcel quote', () => parcels.quote(booking), 'parcel'],
  ['parcel booking', () => parcels.createShipment(booking), 'parcel'],
])('%s cannot continue on a failed settings read', async (_, run, source) => {
  mockQuery.mockRejectedValueOnce(new Error('synthetic internal error'));
  await expect(run()).rejects.toMatchObject({ status: 503, code: source + '_config_unavailable' });
  expect(mockQuery).toHaveBeenCalledTimes(1);
  expect(mockQuery.mock.calls[0][0]).toMatch(/^SELECT key, value FROM (credit_cashback|logistics_parcel)_config/);
});

test.each([{}, { enabled: 'true' }, { enabled: 1 }, { enabled: null }])(
  'unknown Station permission cannot authorize or silently forfeit a reward with %j', async config => {
    mockQuery.mockResolvedValueOnce(rows(config));
    await expect(cashback.assertEnabled()).rejects.toMatchObject({ status: 503, code: 'bonus_config_unavailable' });
  });

test('confirmation can hold the current switch and caps in the posting transaction', async () => {
  const db = { query: jest.fn()
    .mockResolvedValueOnce(rows({ enabled: true, station_aml_daily_cap_minor: 570 }))
    .mockResolvedValueOnce(rows({ enabled: false })) };
  await expect(cashback.assertEnabled(db)).resolves.toMatchObject({ station_aml_daily_cap_minor: 570 });
  await expect(cashback.assertEnabled(db, { lockForConfirmation: true }))
    .rejects.toMatchObject({ status: 503, code: 'bonus_disabled' });
  expect(db.query.mock.calls[1][0]).toMatch(/ORDER BY key FOR SHARE$/);
  expect(mockQuery).not.toHaveBeenCalled();
});

test.each([
  [{}, 'parcel_disabled'],
  [{ enabled: 'true', merchant_enabled: true }, 'parcel_disabled'],
  [{ enabled: false, merchant_enabled: true }, 'parcel_disabled'],
  [{ enabled: true }, 'parcel_service_disabled'],
  [{ enabled: true, merchant_enabled: 'false' }, 'parcel_service_disabled'],
  [{ enabled: true, merchant_enabled: false }, 'parcel_service_disabled'],
])('parcel permission must include a positive decision for this lane %j', async (config, code) => {
  mockQuery.mockResolvedValueOnce(rows(config)).mockResolvedValueOnce(rows(config));
  await expect(parcels.quote(booking)).rejects.toMatchObject({ status: 503, code });
  await expect(parcels.createShipment(booking)).rejects.toMatchObject({ status: 503, code });
  expect(mockQuery).toHaveBeenCalledTimes(2);
});

test('an unavailable merchant lane does not remove valid Station quotes', async () => {
  mockQuery.mockResolvedValueOnce(rows({ ...parcels.DEFAULTS, merchant_enabled: null, base_minor_usd: 410 }));
  await expect(parcels.quote({ serviceType: 'station_station', weightGrams: 1000 }))
    .resolves.toMatchObject({ baseMinor: 410, currency: 'USD', driverNeverCash: true });
});
