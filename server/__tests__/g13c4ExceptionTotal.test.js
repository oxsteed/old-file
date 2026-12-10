'use strict';

// G13-C4: listLocationExceptions `total` counted only the survivors of
// the 200-row candidate cap, so a location with >200 open exceptions
// saw `total` capped at 200 and its oldest exceptions silently absent.
// Reproduction: 250 scoped exceptions, 200 in the candidate window.
// `total` must be the exact scoped count (250), with `truncated` true
// because the displayed slice omits rows the total counts.

const { listLocationExceptions } = require('../services/creditLocationReconciliation');

function makeException(id, restaurantId, locationId) {
  return {
    id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
    domain: 'credit',
    reference_id: null,
    severity: 'low',
    status: 'open',
    owner_admin_id: null,
    summary: `Exception ${id}`,
    details: { restaurantId: String(restaurantId), locationId: String(locationId) },
    source_run_id: null,
    created_at: new Date('2026-12-01T00:00:00Z'),
    updated_at: new Date('2026-12-01T00:00:00Z'),
    resolved_at: null,
  };
}

describe('G13-C4: listLocationExceptions total counts the whole scoped set', () => {
  test('total is exact past the 200-row candidate cap and truncated is set', async () => {
    const restaurantId = 7;
    const locationId = 11;
    const all = Array.from({ length: 250 }, (_, i) => makeException(i + 1, restaurantId, locationId));
    const stubClient = {
      query: jest.fn(async (sql) => {
        if (typeof sql === 'string' && sql.includes('FROM reconciliation_exceptions')) {
          // The capped display window carries a LIMIT; the exact-count
          // read does not. Return the first 200 for the window, all 250
          // for the count.
          return { rows: sql.includes('LIMIT') ? all.slice(0, 200) : all };
        }
        return { rows: [] };
      }),
    };
    const scope = { restaurantId, locationId, location: 'Downtown', includeRestaurantLevel: true };
    const result = await listLocationExceptions(stubClient, scope, { limit: 20 });
    expect(result.total).toBe(250);
    expect(result.exceptions).toHaveLength(20);
    expect(result.truncated).toBe(true);
    expect(result.restaurantLevel.total).toBe(0);
    expect(result.restaurantLevel.truncated).toBe(false);
  });

  test('total is exact and truncated is false when nothing is omitted', async () => {
    const restaurantId = 7;
    const locationId = 11;
    const all = Array.from({ length: 3 }, (_, i) => makeException(i + 1, restaurantId, locationId));
    const stubClient = {
      query: jest.fn(async (sql) => {
        if (typeof sql === 'string' && sql.includes('FROM reconciliation_exceptions')) {
          return { rows: all };
        }
        return { rows: [] };
      }),
    };
    const scope = { restaurantId, locationId, location: 'Downtown', includeRestaurantLevel: true };
    const result = await listLocationExceptions(stubClient, scope, { limit: 20 });
    expect(result.total).toBe(3);
    expect(result.exceptions).toHaveLength(3);
    expect(result.truncated).toBe(false);
  });
});
