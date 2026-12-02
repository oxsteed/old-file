'use strict';

/**
 * Dec 1 audit batch (B12, D-1142): agency access is scoped to the openings
 * the agency posted (o.posted_by_agency_id = agencyBusinessId) — in the
 * team inbox, the openings list scope filter, and the hiring-report scope
 * clause. A brand-like exemption would leak the client's other openings;
 * the old store-scope filter matched nothing for an agency (locationIds
 * is null), so the inbox and reports came back empty.
 */

const messaging = require('../services/careers/marketplace/messaging');
const reports = require('../services/careers/reports');

const AGENCY = {
  kind: 'business', businessId: 9, role: 'agency', isOwner: false,
  canHire: true, canApproveAboveRange: false,
  scope: { mode: 'agency', regionIds: null, locationIds: null },
  agencyBusinessId: 55,
};
const STORE_MANAGER = {
  kind: 'business', businessId: 9, role: 'manager', isOwner: false,
  canHire: true, canApproveAboveRange: false,
  scope: { mode: 'stores', regionIds: null, locationIds: [3, 4] },
};
const BRAND = {
  kind: 'business', businessId: 9, role: 'manager', isOwner: false,
  canHire: true, canApproveAboveRange: true,
  scope: { mode: 'brand', regionIds: null, locationIds: null },
};

function stubDb() {
  return { query: jest.fn().mockResolvedValue({ rows: [] }) };
}

describe('teamInbox agency scope (B12)', () => {
  test('an agency sees only threads for openings it posted', async () => {
    const db = stubDb();
    await messaging.teamInbox(db, { access: AGENCY, businessId: 9 });

    expect(db.query).toHaveBeenCalledTimes(1);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('o.posted_by_agency_id = $2');
    expect(sql).not.toContain('preferred_location_ids &&');
    expect(params).toEqual([9, 55]);
  });

  test('a store manager still gets the store-scope filter', async () => {
    const db = stubDb();
    await messaging.teamInbox(db, { access: STORE_MANAGER, businessId: 9 });

    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain('preferred_location_ids && $2::bigint[]');
    expect(params).toEqual([9, [3, 4]]);
  });

  test('a brand admin sees every thread', async () => {
    const db = stubDb();
    await messaging.teamInbox(db, { access: BRAND, businessId: 9 });

    const [sql, params] = db.query.mock.calls[0];
    expect(sql).not.toContain('posted_by_agency_id');
    expect(sql).not.toContain('preferred_location_ids &&');
    expect(params).toEqual([9]);
  });
});

describe('hiringReport agency scope (B12)', () => {
  test('an agency reports only on the openings it posted', async () => {
    const db = stubDb();
    await reports.hiringReport(db, { access: AGENCY });

    expect(db.query).toHaveBeenCalled();
    for (const [sql, params] of db.query.mock.calls) {
      expect(sql).toContain('o.posted_by_agency_id = $2');
      expect(params[1]).toBe(55);
    }
  });

  test('a store manager still gets the store-scope filter', async () => {
    const db = stubDb();
    await reports.hiringReport(db, { access: STORE_MANAGER });

    for (const [sql, params] of db.query.mock.calls) {
      expect(sql).toContain('o.location_ids && $2::bigint[]');
      expect(params[1]).toEqual([3, 4]);
    }
  });
});
