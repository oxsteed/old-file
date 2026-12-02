'use strict';

/**
 * A12 (Dec 1 audit batch): listOpenings exposes can_hire from the same
 * resolveHiringAccess answer the API gate uses, so the hub tab can follow
 * hiring access instead of business.edit_profile.
 */

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../controllers/careers/common', () => {
  const actual = jest.requireActual('../controllers/careers/common');
  return { ...actual, businessAccess: jest.fn() };
});

const { businessAccess } = require('../controllers/careers/common');
const employerController = require('../controllers/careers/employerController');

function responseDouble() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('listOpenings can_hire', () => {
  test('reports can_hire true for a hiring manager without edit_profile', async () => {
    businessAccess.mockResolvedValue({
      kind: 'business', businessId: 7, role: 'manager', isOwner: false,
      canHire: true, canApproveAboveRange: false,
      scope: { mode: 'business', regionIds: null, locationIds: null },
    });
    mockQuery.mockResolvedValue({ rows: [] }); // openings + stores

    const req = { query: {}, body: {}, user: { id: 'u1' } };
    const res = responseDouble();
    await employerController.listOpenings(req, res, jest.fn());

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      access: expect.objectContaining({ can_hire: true, is_owner: false, role: 'manager' }),
    }));
  });

  test('reports can_hire false when the caller cannot hire', async () => {
    businessAccess.mockResolvedValue({
      kind: 'business', businessId: 7, role: 'employee', isOwner: false,
      canHire: false, canApproveAboveRange: false,
      scope: { mode: 'stores', regionIds: null, locationIds: [1] },
    });
    mockQuery.mockResolvedValue({ rows: [] });

    const req = { query: {}, body: {}, user: { id: 'u1' } };
    const res = responseDouble();
    await employerController.listOpenings(req, res, jest.fn());

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      access: expect.objectContaining({ can_hire: false }),
    }));
  });
});
