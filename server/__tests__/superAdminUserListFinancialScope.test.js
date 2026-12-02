'use strict';

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../middleware/adminAuth', () => {
  const actual = jest.requireActual('../middleware/adminAuth');
  return { ...actual, hasGlobalGrant: jest.fn() };
});
jest.mock('../utils/schemaProbe', () => ({
  tableExists: jest.fn().mockResolvedValue(true),
  columnExists: jest.fn().mockResolvedValue(true),
  probeSchema: jest.fn().mockResolvedValue({}),
  userIdEq: jest.fn((column) => `${column} = $1`),
  ACTIVE_JOB_STATUS_SQL_IN: '',
}));

const { hasGlobalGrant } = require('../middleware/adminAuth');
const superCtrl = require('../controllers/superAdminController');

function makeRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

function makeReq(role = 'admin') {
  return {
    user: { id: 'admin-1', role },
    query: {},
  };
}

function installQueries() {
  mockQuery.mockImplementation(async (sql) => {
    const text = String(sql);
    if (text.includes('SELECT COUNT(*) FROM users')) return { rows: [{ count: '1' }] };
    if (text.includes('COUNT(*) FILTER')) return { rows: [{ total: '1', active: '1', suspended: '0', helpers: '0', customers: '1', new_this_week: '1', banned: '0', suspended_until: '0', suspended_indefinite: '0', scheduled_deletion: '0', soft_deleted: '0' }] };
    if (text.includes('SELECT u.id')) return { rows: [{ id: 'user-1', email: 'user@example.test', role: 'customer', earnings_total: '0' }] };
    return { rows: [] };
  });
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  installQueries();
  hasGlobalGrant.mockResolvedValue(false);
});

test('manage_users-only admins do not receive payout totals in the user list query', async () => {
  const res = makeRes();
  await superCtrl.getUsers(makeReq(), res);

  const userQuery = mockQuery.mock.calls.find(([sql]) => String(sql).includes('SELECT u.id'))?.[0];
  expect(userQuery).toBeDefined();
  expect(userQuery).not.toContain('FROM payouts');
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
    users: expect.arrayContaining([expect.objectContaining({ earnings_total: '0' })]),
  }));
  expect(hasGlobalGrant).toHaveBeenCalledWith('admin-1', 'view_financials');
});

test('a financial-grant admin keeps the payout total field', async () => {
  hasGlobalGrant.mockResolvedValue(true);
  const res = makeRes();
  await superCtrl.getUsers(makeReq(), res);

  const userQuery = mockQuery.mock.calls.find(([sql]) => String(sql).includes('SELECT u.id'))?.[0];
  expect(userQuery).toContain('FROM payouts');
});

// ─── Dec 1 audit batch B1 (D-1132) ──────────────────────────────────────────

describe('Dec 1 audit batch B1: suspended-bucket split', () => {
  const listSql = () => mockQuery.mock.calls
    .map(([sql]) => String(sql))
    .find((sql) => sql.includes('SELECT u.id'));
  const summarySql = () => mockQuery.mock.calls
    .map(([sql]) => String(sql))
    .find((sql) => sql.includes('COUNT(*) FILTER'));

  test.each([
    ['banned', 'is_active = false AND COALESCE(u.is_suspended, FALSE) = FALSE AND u.deleted_at IS NULL'],
    ['suspended_until', 'COALESCE(u.is_suspended, FALSE) = TRUE AND u.suspended_until IS NOT NULL'],
    ['suspended', 'COALESCE(u.is_suspended, FALSE) = TRUE AND u.suspended_until IS NULL'],
    ['scheduled_deletion', 'u.deletion_scheduled_at IS NOT NULL AND u.deleted_at IS NULL'],
    ['soft_deleted', 'u.deleted_at IS NOT NULL'],
  ])('status=%s filters by its real state', async (status, fragment) => {
    const res = makeRes();
    await superCtrl.getUsers({ user: { id: 'admin-1', role: 'admin' }, query: { status } }, res);
    expect(listSql()).toContain(fragment);
  });

  test('summary splits the suspended bucket and excludes placeholder/internal emails from helpers', async () => {
    // The summary is cached 60 s; advance the clock so this call re-queries.
    const realNow = Date.now();
    const spy = jest.spyOn(Date, 'now').mockReturnValue(realNow + 120000);
    try {
      const res = makeRes();
      await superCtrl.getUsers(makeReq(), res);
      const sql = summarySql();
      expect(sql).toBeDefined();
      for (const alias of ['AS banned', 'AS suspended_until', 'AS suspended_indefinite', 'AS scheduled_deletion', 'AS soft_deleted']) {
        expect(sql).toContain(alias);
      }
      expect(sql).toContain(
        "COUNT(*) FILTER (WHERE role IN ('helper','helper_pro') AND role NOT IN ('admin','super_admin')");
      expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
        summary: expect.objectContaining({
          banned: '0', suspended_until: '0', suspended_indefinite: '0',
          scheduled_deletion: '0', soft_deleted: '0',
        }),
      }));
    } finally {
      spy.mockRestore();
    }
  });
});

describe('Dec 1 audit batch B2: user search/location LIKE escaping', () => {
  test('search and location params are escaped and every ILIKE carries ESCAPE', async () => {
    const res = makeRes();
    await superCtrl.getUsers(
      { user: { id: 'admin-1', role: 'admin' }, query: { search: '100%_x', location: 'A\\B' } },
      res,
    );
    const listCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('SELECT u.id'));
    expect(listCall).toBeDefined();
    expect(listCall[0]).toContain("ESCAPE '\\'");
    expect(listCall[1]).toContain('%100\\%\\_x%');
    expect(listCall[1]).toContain('%A\\\\B%');
  });
});
