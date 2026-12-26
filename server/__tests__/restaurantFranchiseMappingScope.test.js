'use strict';

// Real mapping controller/service and brand access loader; all DB statements
// are interpreted against synthetic rows. No production DB/financial writes.
const { mockQuery, resetMocks } = require('./setup');
const AppError = require('../utils/appError');
jest.mock('../services/scopeModel', () => ({ resolveRestaurantAccess: jest.fn() }));
jest.mock('../services/permissionsService', () => ({ hasRestaurantPermission: jest.fn() }));
jest.mock('../services/restaurantLocationAccessService', () => ({ getLocationScope: jest.fn() }));
const { resolveRestaurantAccess } = require('../services/scopeModel');
const { hasRestaurantPermission } = require('../services/permissionsService');
const { getLocationScope } = require('../services/restaurantLocationAccessService');
const controller = require('../controllers/restaurantFranchiseLocationAgreementController');

const restaurants = [
  { id: 10, business_id: 110, effective_role: 'manager' },
  { id: 20, business_id: 220, effective_role: 'manager' },
];
const stores = [
  { restaurant_id: 10, location_id: 1, location_name: 'A', brand_id: 9, business_id: 110 },
  { restaurant_id: 10, location_id: 2, location_name: 'B', brand_id: 9, business_id: 110 },
  { restaurant_id: 20, location_id: 3, location_name: 'C', brand_id: 9, business_id: 220 },
];
const agreements = [
  { agreement_id: 'a', application_id: 'aa', owner_user_id: 'owner-a', status: 'launched', linked_business_id: null },
  { agreement_id: 'b', application_id: 'bb', owner_user_id: 'owner-b', status: 'launched', linked_business_id: null },
  { agreement_id: 'c', application_id: 'cc', owner_user_id: 'owner-c', status: 'launched', linked_business_id: 220 },
  { agreement_id: 'd', application_id: 'dd', owner_user_id: 'owner-d', status: 'launched', linked_business_id: 110 },
  { agreement_id: 'e', application_id: 'ee', owner_user_id: 'owner-e', status: 'launched', linked_business_id: null },
  { agreement_id: 'draft', application_id: 'ff', status: 'inquiry', linked_business_id: 110 },
];
const all = { mode: 'all', location_ids: null };
const assigned = (...ids) => ({ mode: 'assigned', location_ids: ids });
let mapped;
let changes;
let access;
let grantByRestaurant;

function fixture(accessScopes, grants = {}) {
  access = accessScopes;
  grantByRestaurant = grants;
  resolveRestaurantAccess.mockImplementation(async (_user, id) => {
    if (!Object.hasOwn(access, id)) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
    return restaurants.find((r) => r.id === id);
  });
  hasRestaurantPermission.mockImplementation(async (restaurant, _user, requested) =>
    (grantByRestaurant[restaurant.id] || ['reports.view', 'settings.manage']).includes(requested[0]));
  getLocationScope.mockImplementation(async (restaurant) => access[restaurant.id]);
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  mapped = new Map([[1, 'a'], [2, 'b'], [3, 'c']]);
  changes = [];
  mockQuery.mockImplementation(async (sql, params = []) => {
    const q = sql.trim();
    if (q.startsWith('SELECT fr.id, fr.business_id, fr.display_name')) return { rows: restaurants };
    if (q.includes('AS full_brand')) return { rows: [{ full_brand: restaurants.every((r) => params[1].includes(r.id)) }] };
    if (q.includes('loc.name AS location_name')) {
      const scoped = q.includes('unnest(');
      const rows = scoped
        ? stores.filter((s) => params[1].includes(s.restaurant_id) || params[2].some((r, i) => r === s.restaurant_id && params[3][i] === s.location_id))
        : stores;
      return { rows };
    }
    if (q.includes('fla.location_id = $1')) {
      const row = agreements.find((a) => a.agreement_id === mapped.get(params[0]) && a.status === 'launched');
      return { rows: row ? [row] : [] };
    }
    if (q.includes('SELECT loc.id AS location_id, fr.brand_id')) {
      let row = stores.find((s) => s.location_id === params[0]);
      if (q.includes('loc.restaurant_id = $2') && row?.restaurant_id !== params[1]) row = null;
      return { rows: row ? [row] : [] };
    }
    if (q.includes('FROM franchise_agreements fagr')) {
      const isOne = q.includes('fagr.id = $1');
      const visibleOnly = q.includes('fagr.id = ANY($1::uuid[])');
      let rows = agreements.filter((a) => a.status === 'launched' && (!isOne || a.agreement_id === params[0]));
      if (visibleOnly) rows = rows.filter((a) => params[0].includes(a.agreement_id));
      if (q.includes('fa.linked_business_id = ANY')) {
        const start = isOne || visibleOnly ? 1 : 0;
        const locationIds = params[start];
        const businessIds = params[start + 1];
        rows = rows.filter((a) => businessIds.includes(a.linked_business_id) || locationIds.some((id) => mapped.get(id) === a.agreement_id));
      }
      return { rows };
    }
    if (q.startsWith('INSERT INTO franchise_location_agreements')) {
      changes.push(['assign', params[0], params[1]]);
      mapped.set(params[0], params[1]);
      return { rows: [{ location_id: params[0], agreement_id: params[1], source: 'manual', ambiguous: false }] };
    }
    if (q.startsWith('DELETE FROM franchise_location_agreements')) {
      changes.push(['remove', params[0]]);
      return { rowCount: mapped.delete(params[0]) ? 1 : 0 };
    }
    if (/^(BEGIN|COMMIT|ROLLBACK|INSERT INTO business_audit_log)/.test(q)) return { rows: [] };
    throw new Error('Unexpected synthetic query: ' + q);
  });
});

async function call(handler, params = {}, body = {}) {
  const res = { json: jest.fn(), status: jest.fn().mockReturnThis() };
  const next = jest.fn();
  await handler({ params: { brandId: '9', ...params }, body, user: { id: 'member' } }, res, next);
  return { data: res.json.mock.calls[0]?.[0], error: next.mock.calls[0]?.[0], res };
}

const list = () => call(controller.listFranchiseMappings);
const assign = (locationId, agreementId) => call(controller.assignFranchiseMapping, {}, { locationId, agreementId });
const remove = (locationId) => call(controller.removeFranchiseMapping, { locationId: String(locationId) });
function ids(data) { return [...data.mappings, ...data.unmappedStores].map((s) => s.locationId).sort(); }
function choiceIds(data) { return data.agreements.map((a) => a.agreementId).sort(); }

test('single restaurant all-mode never sees other brand restaurants or arbitrary agreements', async () => {
  fixture({ 10: all });
  const { data, error } = await list();
  expect(error).toBeUndefined();
  expect(ids(data)).toEqual([1, 2]);
  expect(choiceIds(data)).toEqual(['a', 'b', 'd']);
  expect(data.scope).toEqual({ locationsScoped: true, writableLocationIds: [1, 2], writableAgreementIds: ['a', 'b', 'd'] });
});

test('assigned single and multiple locations see exact mapped agreement choices, no business-wide inference', async () => {
  fixture({ 10: assigned(1) });
  let result = await list();
  expect(ids(result.data)).toEqual([1]);
  expect(choiceIds(result.data)).toEqual(['a']);
  expect(result.data.scope).toEqual({ locationsScoped: true, writableLocationIds: [1], writableAgreementIds: ['a'] });
  fixture({ 10: assigned(1, 2), 20: assigned(3) });
  result = await list();
  expect(ids(result.data)).toEqual([1, 2, 3]);
  expect(choiceIds(result.data)).toEqual(['a', 'b', 'c']);
  expect(result.data.scope.writableLocationIds).toEqual([1, 2, 3]);
  expect(result.data.scope.writableAgreementIds).toEqual(['a', 'b', 'c']);
});

test('mixed scope preserves restaurant-location pairing (foreign ID on wrong restaurant does not grant it)', async () => {
  fixture({ 10: assigned(3), 20: assigned() });
  const { data } = await list();
  expect(ids(data)).toEqual([]);
  expect(choiceIds(data)).toEqual([]);
});

test('zero normalized assignment does not reveal any store or choice', async () => {
  fixture({ 10: assigned() });
  const { data } = await list();
  expect(ids(data)).toEqual([]);
  expect(choiceIds(data)).toEqual([]);
  expect(data.scope).toEqual({ locationsScoped: true, writableLocationIds: [], writableAgreementIds: [] });
});

test('true full-brand all-store retains existing distinct-owner launched choices', async () => {
  fixture({ 10: all, 20: all });
  const { data } = await list();
  expect(ids(data)).toEqual([1, 2, 3]);
  expect(choiceIds(data)).toEqual(['a', 'b', 'c', 'd', 'e']);
  expect(data.scope.writableLocationIds).toEqual([1, 2, 3]);
  expect(data.scope.writableAgreementIds).toEqual(['a', 'b', 'c', 'd', 'e']);
  expect((await assign(1, 'e')).res.status).toHaveBeenCalledWith(201);
  expect(changes).toEqual([['assign', 1, 'e']]);
});

test('cross-restaurant and same-restaurant unassigned store writes denied before mutation', async () => {
  fixture({ 10: assigned(1) });
  for (const id of [2, 3, 99]) {
    expect((await assign(id, 'a')).error).toMatchObject({ status: 404, code: 'location_not_found' });
    expect((await remove(id)).error).toMatchObject({ status: 404, code: 'location_not_found' });
  }
  expect(changes).toEqual([]);
});

test('restricted assign enforces the same agreement eligibility; authorized location and record may be changed/unassigned', async () => {
  fixture({ 10: assigned(1) });
  for (const id of ['b', 'c', 'd', 'e', 'draft', 'unknown']) {
    expect((await assign(1, id)).error).toMatchObject({ status: 404, code: 'agreement_not_found' });
  }
  expect(changes).toEqual([]);
  expect((await assign(1, 'a')).res.status).toHaveBeenCalledWith(201);
  expect((await remove(1)).data).toEqual({ locationId: 1, removed: true });
  expect(changes).toEqual([['assign', 1, 'a'], ['remove', 1]]);
});

test('explicit linked business choice is allowed to all-store access on that restaurant only', async () => {
  fixture({ 10: all });
  expect((await assign(1, 'c')).error).toMatchObject({ status: 404, code: 'agreement_not_found' });
  expect((await assign(1, 'd')).res.status).toHaveBeenCalledWith(201);
  expect(changes).toEqual([['assign', 1, 'd']]);
});

test('existing read and manage grants remain distinct, with no franchisee fallback', async () => {
  fixture({ 10: all }, { 10: ['reports.view'] });
  const readOnly = await list();
  expect(readOnly.error).toBeUndefined();
  expect(readOnly.data.scope).toEqual({ locationsScoped: true, writableLocationIds: [], writableAgreementIds: [] });
  expect((await assign(1, 'a')).error).toMatchObject({ status: 404, code: 'brand_not_found' });
  expect((await remove(1)).error).toMatchObject({ status: 404, code: 'brand_not_found' });
  fixture({});
  expect((await list()).error).toMatchObject({ status: 404, code: 'brand_not_found' });
  expect(changes).toEqual([]);
});

test('unmapped authorized store stays visible but hidden store is never looked up', async () => {
  fixture({ 10: assigned(1) });
  mapped.delete(1);
  const { data } = await list();
  expect(data.mappings).toEqual([]);
  expect(data.unmappedStores.map((s) => s.locationId)).toEqual([1]);
  expect(data.agreements).toEqual([]);
  expect(data.scope).toEqual({ locationsScoped: true, writableLocationIds: [1], writableAgreementIds: [] });
  const mappedReads = mockQuery.mock.calls.filter(([sql]) => sql.includes('fla.location_id = $1'));
  expect(mappedReads.map(([, params]) => params)).toEqual([[1]]);
  expect((await assign(1, 'a')).error).toMatchObject({ status: 404, code: 'agreement_not_found' });
});

test('a broad read grant never substitutes for the narrower manage grant of a target restaurant', async () => {
  fixture({ 10: all, 20: all }, { 10: ['reports.view', 'settings.manage'], 20: ['reports.view'] });
  const visible = await list();
  expect(ids(visible.data)).toEqual([1, 2, 3]);
  expect(visible.data.scope).toEqual({ locationsScoped: true, writableLocationIds: [1, 2], writableAgreementIds: ['a', 'b', 'd'] });
  expect((await assign(3, 'a')).error).toMatchObject({ status: 404, code: 'location_not_found' });
  expect((await remove(3)).error).toMatchObject({ status: 404, code: 'location_not_found' });
  expect((await assign(1, 'c')).error).toMatchObject({ status: 404, code: 'agreement_not_found' });
  expect(changes).toEqual([]);
});

test('mutation audit attribution uses the authorized target restaurant, not the first accessible restaurant', async () => {
  fixture({ 10: all, 20: all });
  expect((await assign(3, 'a')).res.status).toHaveBeenCalledWith(201);
  expect((await remove(3)).data.removed).toBe(true);
  const writes = mockQuery.mock.calls.filter(([sql]) => sql.includes('INSERT INTO business_audit_log'));
  expect(writes.map(([, params]) => params[0])).toEqual([220, 220]);
});

test('writable metadata never leaks a manage-only restaurant or its agreement choices', async () => {
  fixture({ 10: all, 20: all }, { 10: ['reports.view', 'settings.manage'], 20: ['settings.manage'] });
  const { data } = await list();
  expect(ids(data)).toEqual([1, 2]);
  expect(choiceIds(data)).toEqual(['a', 'b', 'd']);
  expect(data.scope).toEqual({ locationsScoped: true, writableLocationIds: [1, 2], writableAgreementIds: ['a', 'b', 'd'] });
  const metadataQuery = mockQuery.mock.calls.find(([sql]) => sql.includes('fagr.id = ANY($1::uuid[])'));
  expect(metadataQuery[1][0]).toEqual(['a', 'b', 'd']);
});

test('disjoint read and manage grants cannot advertise any writable controls', async () => {
  fixture({ 10: all, 20: all }, { 10: ['reports.view'], 20: ['settings.manage'] });
  const { data } = await list();
  expect(ids(data)).toEqual([1, 2]);
  expect(choiceIds(data)).toEqual(['a', 'b', 'd']);
  expect(data.scope).toEqual({ locationsScoped: true, writableLocationIds: [], writableAgreementIds: [] });
});
