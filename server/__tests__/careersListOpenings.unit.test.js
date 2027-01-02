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

// ─── B12 (Dec 1 audit batch): agency lists only the openings it posted ─────
describe('listOpenings agency scope', () => {
  const agencyAccess = {
    kind: 'business', businessId: 7, role: 'agency', isOwner: false,
    canHire: true, canApproveAboveRange: false,
    scope: { mode: 'agency', regionIds: null, locationIds: null },
    agencyBusinessId: 55,
  };

  test('an agency lists only the openings it posted', async () => {
    businessAccess.mockResolvedValue(agencyAccess);
    mockQuery.mockResolvedValue({ rows: [] });

    const req = { query: {}, body: {}, user: { id: 'u1' } };
    const res = responseDouble();
    await employerController.listOpenings(req, res, jest.fn());

    expect(businessAccess).toHaveBeenCalledWith(expect.anything(), { agencyPermission: 'manage_pipeline' });
    const openingsCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('FROM career_openings o'));
    expect(openingsCall).toBeDefined();
    expect(openingsCall[0]).toContain('o.posted_by_agency_id = $2');
    expect(openingsCall[1]).toEqual([7, 55]);
    // The store picker is unfiltered for an agency (the opening-level
    // posted_by_agency_id filter is the real boundary).
    const storesCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('FROM restaurant_locations l'));
    expect(storesCall[0]).not.toContain('ANY($2');
  });

  test('a store manager only lists openings wholly contained in their nonempty store scope', async () => {
    businessAccess.mockResolvedValue({
      kind: 'business', businessId: 7, role: 'manager', isOwner: false,
      canHire: true, canApproveAboveRange: false,
      scope: { mode: 'stores', regionIds: null, locationIds: [3, 4] },
    });
    mockQuery.mockResolvedValue({ rows: [] });

    const req = { query: {}, body: {}, user: { id: 'u1' } };
    const res = responseDouble();
    await employerController.listOpenings(req, res, jest.fn());

    const openingsCall = mockQuery.mock.calls.find(([sql]) => String(sql).includes('FROM career_openings o'));
    expect(openingsCall[0]).toContain('cardinality(o.location_ids) > 0 AND o.location_ids <@ $2::bigint[]');
    expect(openingsCall[0]).not.toContain('o.location_ids &&');
    expect(openingsCall[0]).not.toContain('cardinality(o.location_ids) = 0');
    expect(openingsCall[1]).toEqual([7, [3, 4]]);
  });
});
