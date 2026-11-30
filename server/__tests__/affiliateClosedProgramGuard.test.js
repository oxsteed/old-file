'use strict';

// G15-A13 (D-914): rejectClosedProgramWrites fails closed. The guard
// strips the query string before the '/close' suffix check, so the close
// itself is never blocked by its own program, and a guard error answers
// 503 instead of letting the write proceed unverified (next() is not
// called on the error path).
const { mockQuery, resetMocks } = require('./setup');

jest.mock('stripe', () => () => ({ transfers: { create: jest.fn() } }));
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue({}) }));
jest.mock('../services/sanctionsScreeningService', () => ({ assertSanctionsClear: jest.fn().mockResolvedValue({ cleared: false }) }));
jest.mock('../services/affiliateAntiFraudService', () => ({ detectAffiliateeFraud: jest.fn().mockResolvedValue({ fraud_risk: 'LOW', flags: [], should_block: false }) }));

const { rejectClosedProgramWrites } = require('../controllers/affiliatePayoutsController');

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

function guardReq(overrides) {
  return {
    method: 'POST',
    originalUrl: '/api/affiliate/7/links',
    user: { id: 'owner' },
    params: { programId: '7' },
    ...overrides,
  };
}

beforeEach(() => { resetMocks(); });

describe('rejectClosedProgramWrites (G15-A13, D-914)', () => {
  test('a guard lookup failure answers 503 and does NOT call next()', async () => {
    mockQuery.mockRejectedValueOnce(new Error('db down'));
    const res = mockRes();
    const next = jest.fn();

    await rejectClosedProgramWrites(guardReq(), res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      error: 'Could not verify the program status; try again',
    }));
  });

  test("POST to a URL ending in '/close?reason=x' calls next() (query-string-safe exemption)", async () => {
    const res = mockRes();
    const next = jest.fn();

    await rejectClosedProgramWrites(
      guardReq({ originalUrl: '/api/affiliate/7/close?reason=x' }),
      res,
      next
    );

    expect(next).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith();
    expect(res.status).not.toHaveBeenCalled();
    // The exemption returns before the program lookup, so no DB read
    // happens for the close itself.
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('a write against a closed program answers 409 and does NOT call next()', async () => {
    mockQuery.mockResolvedValue({
      rows: [{ id: '7', helper_id: 'owner', status: 'closed' }],
    });
    const res = mockRes();
    const next = jest.fn();

    await rejectClosedProgramWrites(
      guardReq({ method: 'PATCH', originalUrl: '/api/affiliate/7/links/3' }),
      res,
      next
    );

    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      error: 'This program is closed',
    }));
  });
});
