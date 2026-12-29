'use strict';

const { mockQuery, resetMocks } = require('./setup');
const maintenance = require('../controllers/maintenanceRequestController');

function response() {
  const res = {};
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((body) => { res.body = body; return res; });
  return res;
}

beforeEach(() => resetMocks());

test('public maintenance business lookup rejects non-live owner/business state', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [] });
  const res = response();
  const next = jest.fn();

  await maintenance.getPublicBusiness({ params: { businessId: '9' } }, res, next);

  expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
  const [sql, params] = mockQuery.mock.calls[0];
  expect(sql).toMatch(/b\.deleted_at IS NULL/);
  expect(sql).toMatch(/b\.setup_status = 'active'/);
  expect(sql).toMatch(/owner\.email_verified = TRUE/);
  expect(sql).toMatch(/owner\.onboarding_completed = TRUE/);
  expect(params).toEqual(['9']);
});

test('synthetic public intake contract explicitly exposes building address fields, not private property management data', async () => {
  const fixtureProperty = {
    id: '00000000-0000-4000-8000-000000000100',
    label: 'Synthetic building',
    address: 'Synthetic building location',
    address_city: 'Fixture city',
    address_state: 'Fixture region',
    address_zip: '12345',
    address_country: 'US',
  };
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      id: 9, business_name: 'Fixture business', is_active: true, is_listed: true,
      address_street: 'Private business source fixture', address_city: 'Fixture business city',
      address_state: 'Fixture business region', active_template: 'property_manager',
      owner_id: '00000000-0000-4000-8000-000000000099',
    }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [fixtureProperty] });
  const res = response(), next = jest.fn();
  // Ordinary synthetic controller call without credentials; no live public
  // route, business, property, address or network is accessed.
  await maintenance.getPublicBusiness({ params: { businessId: '9' } }, res, next);
  expect(next).not.toHaveBeenCalled();
  expect(res.body.properties).toEqual([fixtureProperty]);
  expect(res.body.business).not.toHaveProperty('owner_id');
  expect(res.body.business).not.toHaveProperty('address_street');
  const [businessSql] = mockQuery.mock.calls[0];
  expect(businessSql).toMatch(/b\.is_listed = TRUE/);
  expect(businessSql).toMatch(/COALESCE\(b\.is_hidden_by_admin, FALSE\) = FALSE/);
  const [propertySql, params] = mockQuery.mock.calls[2];
  expect(propertySql.replace(/\s+/g, ' ').trim()).toContain('SELECT id, label, address, address_city, address_state, address_zip, address_country FROM properties WHERE business_id = $1 AND archived_at IS NULL');
  expect(propertySql).not.toMatch(/owner_user_id|monthly_budget_cents|reserve_balance_cents|notes|unit_contact/i);
  expect(params).toEqual([9]);
});
