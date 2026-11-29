'use strict';

// G14-B4 (D-851): reporting queries fail loud, never open. A query that
// fails for any reason other than a missing table is a 500 — the
// dashboard's per-section error state — never an empty list a bookkeeper
// would read as "no entities in your audience". Only a table that does
// not exist at all still reads as empty, decided explicitly by
// tableExists before the query runs.
//
// No database: the pool is mocked per case, so this suite runs anywhere.

const mockQuery = jest.fn();
jest.mock('../db', () => ({ query: (...args) => mockQuery(...args) }));

const controller = require('../controllers/investorReportingController');

function fakeRes() {
  const res = {};
  res.statusCode = 200;
  res.body = undefined;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((body) => { res.body = body; return res; });
  return res;
}

const adminReq = (overrides = {}) => ({
  user: { id: '11111111-1111-4111-8111-111111111111', role: 'admin' },
  investorAudience: undefined,
  query: {},
  ...overrides,
});

describe('G14-B4: investor reporting fails loud', () => {
  beforeEach(() => { mockQuery.mockReset(); });

  test('missing tables still read as an empty 200, never a 500', async () => {
    // Every tableExists check finds nothing: the section is genuinely
    // empty on a fresh deployment.
    mockQuery.mockResolvedValue({ rows: [] });
    const req = adminReq();
    const res = fakeRes();
    await controller.getDocuments(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.documents).toEqual([]);
    expect(res.body.total).toBe(0);

    mockQuery.mockReset();
    mockQuery.mockResolvedValue({ rows: [] });
    const res2 = fakeRes();
    await controller.getEntities(adminReq(), res2);
    expect(res2.statusCode).toBe(200);
    expect(res2.body.entities).toEqual([]);
  });

  test('a query failure is a 500, never an empty list', async () => {
    // The tables exist, but the shares count fails: the ledger is
    // unreadable, and the endpoint must say so.
    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('information_schema')) return { rows: [{ '1': 1 }] };
      throw new Error('relation "audit_request_shares" is broken');
    });
    const res = fakeRes();
    await controller.getDocuments(adminReq(), res);
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to load reporting documents' });

    mockQuery.mockImplementation(async (sql) => {
      if (String(sql).includes('information_schema')) return { rows: [{ '1': 1 }] };
      throw new Error('column "businesses.business_name" does not exist');
    });
    const res2 = fakeRes();
    await controller.getEntities(adminReq(), res2);
    expect(res2.statusCode).toBe(500);
    expect(res2.body).toEqual({ error: 'Failed to load entity summary' });
  });

  test('a dead database is a 500, not an empty audience', async () => {
    // Even the tableExists probe fails: the old code swallowed this to
    // "missing" and rendered an empty list.
    mockQuery.mockRejectedValue(new Error('connection terminated'));
    const res = fakeRes();
    await controller.getDocuments(adminReq(), res);
    expect(res.statusCode).toBe(500);
  });
});
