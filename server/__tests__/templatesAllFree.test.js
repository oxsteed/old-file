'use strict';
// All profile templates are free (Emile, 2026-12-11): activation has no
// entitlement check, the public list and my-access report every template
// as free, purchase is gone, and the registration trial grant is a no-op.

const mockQuery = jest.fn();
jest.mock('../db', () => ({ query: (...a) => mockQuery(...a) }));

// setup.js mocks this controller for auth tests; load the real one.
const ctrl = jest.requireActual('../controllers/templateController');

function res() {
  const r = { statusCode: 200, payload: null };
  r.status = (code) => { r.statusCode = code; return r; };
  r.json = (payload) => { r.payload = payload; return r; };
  return r;
}

beforeEach(() => mockQuery.mockReset());

test('activate succeeds for a formerly paid template with no access row', async () => {
  const sqlSeen = [];
  mockQuery.mockImplementation(async (sql) => {
    sqlSeen.push(sql);
    if (/FROM template_pricing/.test(sql)) return { rows: [{ slug: 'trades_pro' }] };
    return { rows: [], rowCount: 1 };
  });
  const r = res();
  const next = jest.fn();
  await ctrl.activateTemplate(
    { user: { id: 'u1' }, body: { slug: 'trades_pro', type: 'helper' } },
    r,
    next,
  );
  expect(next).not.toHaveBeenCalled();
  expect(r.payload).toMatchObject({ success: true, active_template: 'trades_pro' });
  expect(sqlSeen.join('\n')).not.toMatch(/template_access/);
});

test('activate still 404s an unknown template', async () => {
  mockQuery.mockResolvedValue({ rows: [] });
  const next = jest.fn();
  await ctrl.activateTemplate(
    { user: { id: 'u1' }, body: { slug: 'nope', type: 'helper' } },
    res(),
    next,
  );
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 404 }));
});

test('list reports every template free and exposes no prices', async () => {
  mockQuery.mockImplementation(async (sql) => {
    expect(sql).toMatch(/TRUE AS is_free/);
    expect(sql).not.toMatch(/price_cents/);
    return { rows: [{ slug: 'trades_pro', is_free: true }] };
  });
  const r = res();
  await ctrl.listTemplates({}, r, jest.fn());
  expect(r.payload.data).toEqual([{ slug: 'trades_pro', is_free: true }]);
});

test('my-access returns the full catalog as free, without consulting grants', async () => {
  const sqlSeen = [];
  mockQuery.mockImplementation(async (sql) => {
    sqlSeen.push(sql);
    return { rows: [{ template_slug: 'trades_pro', access_type: 'free', expiry_date: null }] };
  });
  const r = res();
  await ctrl.getMyAccess({ user: { id: 'u1' } }, r, jest.fn());
  expect(r.payload.data.map((row) => row.template_slug)).toContain('trades_pro');
  expect(r.payload.data.map((row) => row.template_slug)).toContain('default');
  expect(sqlSeen.join('\n')).not.toMatch(/template_access/);
});

test('purchase is gone and the trial grant is a no-op', async () => {
  const next = jest.fn();
  await ctrl.purchaseLifetime({ user: { id: 'u1' }, body: {} }, res(), next);
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400, code: 'templates_free' }));

  mockQuery.mockImplementation(async () => { throw new Error('must not query'); });
  await expect(ctrl.grantFreeTrialToUser('u1')).resolves.toBeUndefined();
  expect(mockQuery).not.toHaveBeenCalled();
});
