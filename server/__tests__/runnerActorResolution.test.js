'use strict';

/**
 * Runner Phase 4 actor resolution (D-2435..D-2438): membership first,
 * independent standing second, restaurant gate not widened, claim
 * eligibility fail-closed.
 */

const { AppError } = require('../middleware/errorHandler');
const runnerActor = require('../services/runnerActor');
const { requireRunnerActorAccess } = require('../middleware/scopeGates');

const standingRow = (overrides = {}) => ({
  restaurant_id: 7,
  business_id: 3,
  owner_user_id: 'owner-1',
  display_name: 'Store',
  logo_url: null,
  currency_code: 'USD',
  timezone: 'America/New_York',
  restaurant_status: 'active',
  store_status: 'active',
  profile_status: 'active',
  vehicle_type: 'moto',
  vehicle_verified_at: '2026-12-21T00:00:00Z',
  max_active_jobs: 2,
  max_cash_cents: 50000,
  bond_currency: 'USD',
  bond_available_cents: 50000,
  bond_reserved_cents: 0,
  independent_offers_enabled: true,
  store_max_cash_cents: null,
  identity_verified: true,
  id_verified: false,
  didit_status: null,
  ...overrides,
});

const dbWithStanding = (row) => ({
  query: jest.fn(async (sql) => {
    if (sql.includes('restaurant_runner_independent_store_optins')) {
      return { rows: row ? [row] : [] };
    }
    if (sql.includes('COUNT(*)')) return { rows: [{ count: 0 }] };
    return { rows: [] };
  }),
});

const notFound = () => new AppError('Restaurant not found', 404, 'restaurant_not_found');

describe('runner actor resolution', () => {
  test('member with runner work resolves as employee, standing never read', async () => {
    const db = dbWithStanding(standingRow());
    const row = await runnerActor.resolveRunnerActor('u1', 7, {
      db,
      resolveMember: async () => ({ id: 7, business_id: 3, effective_role: 'employee' }),
      hasRunnerWorkPermission: async () => true,
    });
    expect(row.runner_actor.tier).toBe('employee');
    expect(db.query).not.toHaveBeenCalled();
  });

  test('non-member invitee resolves as independent with a catalog-unknown role', async () => {
    const row = await runnerActor.resolveRunnerActor('u1', 7, {
      db: dbWithStanding(standingRow()),
      resolveMember: async () => { throw notFound(); },
    });
    expect(row.runner_actor.tier).toBe('independent');
    expect(row.effective_role).toBe('independent_runner');
    expect(row.effective_membership_id).toBeNull();
    expect(runnerActor.isIndependentActor(row)).toBe(true);
  });

  test('non-invitee and revoked standing stay 404-unseen', async () => {
    await expect(runnerActor.resolveRunnerActor('u1', 7, {
      db: dbWithStanding(null),
      resolveMember: async () => { throw notFound(); },
    })).rejects.toMatchObject({ status: 404, code: 'restaurant_not_found' });
    await expect(runnerActor.resolveRunnerActor('u1', 7, {
      db: dbWithStanding(standingRow({ profile_status: 'revoked' })),
      resolveMember: async () => { throw notFound(); },
    })).rejects.toMatchObject({ status: 404 });
    await expect(runnerActor.resolveRunnerActor('u1', 7, {
      db: dbWithStanding(standingRow({ store_status: 'revoked' })),
      resolveMember: async () => { throw notFound(); },
    })).rejects.toMatchObject({ status: 404 });
  });

  test('suspended, paused, and not-opted-in resolve as actors but cannot claim', async () => {
    for (const overrides of [
      { profile_status: 'suspended' },
      { store_status: 'paused' },
      { independent_offers_enabled: false },
    ]) {
      const row = await runnerActor.resolveRunnerActor('u1', 7, {
        db: dbWithStanding(standingRow(overrides)),
        resolveMember: async () => { throw notFound(); },
      });
      expect(row.runner_actor.tier).toBe('independent');
      const evaluation = runnerActor.evaluateIndependentActor(row, {
        offer: { cash_collection_required: false, currency_code: 'USD' },
      });
      expect(evaluation.eligible).toBe(false);
      expect(evaluation.blockers.length).toBeGreaterThan(0);
    }
  });

  test('member without runner permission falls through to independent standing', async () => {
    const row = await runnerActor.resolveRunnerActor('u1', 7, {
      db: dbWithStanding(standingRow()),
      resolveMember: async () => ({ id: 7, business_id: 3, effective_role: 'employee' }),
      hasRunnerWorkPermission: async () => false,
    });
    expect(row.runner_actor.tier).toBe('independent');
  });

  test('member without permission or standing keeps the member row (work gate 403s)', async () => {
    const row = await runnerActor.resolveRunnerActor('u1', 7, {
      db: dbWithStanding(null),
      resolveMember: async () => ({ id: 7, business_id: 3, effective_role: 'employee' }),
      hasRunnerWorkPermission: async () => false,
    });
    expect(row.runner_actor.tier).toBe('employee');
    expect(row.effective_role).toBe('employee');
  });

  test('non-404 member errors are final, never fall through', async () => {
    const db = dbWithStanding(standingRow());
    await expect(runnerActor.resolveRunnerActor('u1', 7, {
      db,
      resolveMember: async () => {
        throw new AppError('read-only', 409, 'restaurant_deleted_read_only');
      },
    })).rejects.toMatchObject({ status: 409 });
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('independent claim eligibility (fail closed)', () => {
  const actor = () => runnerActor.actorRowFromStanding(standingRow(), 'u1');

  test('eligible non-cash offer passes; capacity counts across stores', () => {
    expect(runnerActor.evaluateIndependentActor(actor(), {
      offer: { cash_collection_required: false, currency_code: 'USD' },
      activeJobs: 1,
    }).eligible).toBe(true);
    expect(runnerActor.evaluateIndependentActor(actor(), {
      offer: { cash_collection_required: false, currency_code: 'USD' },
      activeJobs: 2,
    }).blockers).toContain('capacity_reached');
  });

  test('cash needs provable bond cover in the job currency', () => {
    const offer = { cash_collection_required: true, total_cents: 20000, currency_code: 'USD' };
    expect(runnerActor.evaluateIndependentActor(actor(), { offer }).eligible).toBe(true);
    const noBond = runnerActor.actorRowFromStanding(
      standingRow({ bond_available_cents: 0 }), 'u1'
    );
    expect(runnerActor.evaluateIndependentActor(noBond, { offer }).blockers)
      .toContain('bond_cover_insufficient');
    expect(runnerActor.evaluateIndependentActor(actor(), {
      offer: { ...offer, currency_code: 'HTG' },
    }).blockers).toContain('bond_cover_insufficient');
  });

  test('unknown cash amount blocks, never reads as zero', () => {
    const evaluation = runnerActor.evaluateIndependentActor(actor(), {
      offer: { cash_collection_required: true, total_cents: null, currency_code: 'USD' },
    });
    expect(evaluation.eligible).toBe(false);
    expect(evaluation.blockers).toContain('bond_cover_insufficient');
  });
});

describe('assignee resolution (D-2437)', () => {
  const restaurant = { id: 7, business_id: 3, currency_code: 'USD' };

  test('eligible independent assignee resolves; ineligible is refused by name', async () => {
    const db = dbWithStanding(standingRow());
    await expect(runnerActor.assertAssigneeCanWork(db, restaurant, 'u1', {
      offer: { cash_collection_required: false, currency_code: 'USD' },
    })).resolves.toBe('independent');

    const suspendedDb = dbWithStanding(standingRow({ profile_status: 'suspended' }));
    await expect(runnerActor.assertAssigneeCanWork(suspendedDb, restaurant, 'u1', {
      offer: { cash_collection_required: false, currency_code: 'USD' },
    })).rejects.toMatchObject({
      code: 'runner_not_eligible',
      fields: { blockers: expect.arrayContaining(['suspended']) },
    });
  });

  test('stranger with no membership or standing is refused', async () => {
    await expect(runnerActor.assertAssigneeCanWork(dbWithStanding(null), restaurant, 'u9', {
      offer: { cash_collection_required: false, currency_code: 'USD' },
    })).rejects.toMatchObject({ code: 'runner_not_eligible' });
  });
});

describe('runner actor route gate', () => {
  test('carries the restaurant kind with the runner-actor detail', () => {
    expect(requireRunnerActorAccess().scopeGate)
      .toEqual({ kind: 'restaurant', detail: 'runner-actor' });
  });
});

describe('order cash truth (food_orders has no payment_method column)', () => {
  test('unpaid is cash collection; requires_payment and paid are not', () => {
    expect(runnerActor.orderCashCollectionRequired({ payment_status: 'unpaid' })).toBe(true);
    expect(runnerActor.orderCashCollectionRequired({ payment_status: 'requires_payment' })).toBe(false);
    expect(runnerActor.orderCashCollectionRequired({ payment_status: 'paid' })).toBe(false);
    expect(runnerActor.orderCashCollectionRequired(null)).toBe(false);
    expect(runnerActor.orderCashCollectionRequired({})).toBe(false);
  });
});
