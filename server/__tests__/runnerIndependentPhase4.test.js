'use strict';

/** Runner Phase 4 checkpoint 1 (D-2398..D-2401): independent eligibility. */

const tier = require('../services/runnerIndependentTier');
const contract = require('../services/runnerJobContract');

const eligibleProfile = {
  status: 'active',
  vehicle_type: 'moto',
  vehicle_verified_at: '2026-12-21T00:00:00Z',
  max_active_jobs: 2,
  max_cash_cents: 50000,
  bond_currency: 'USD',
  bond_available_cents: 50000,
  bond_reserved_cents: 0,
};
const base = {
  profile: eligibleProfile,
  store: { status: 'active' },
  settings: { independent_offers_enabled: true, max_cash_cents: null },
  user: { identity_verified: true },
};

describe('runner Phase 4 independent eligibility matrix', () => {
  test('invited, verified, opted-in runner is eligible', () => {
    const result = tier.evaluateIndependentEligibility(base);
    expect(result.eligible).toBe(true);
    expect(result.blockers).toEqual([]);
  });

  test('non-invitee, suspended, paused, and non-opted-in stores block by name', () => {
    expect(tier.evaluateIndependentEligibility({ ...base, profile: null }).blockers)
      .toContain('not_invited');
    expect(tier.evaluateIndependentEligibility({
      ...base, profile: { ...eligibleProfile, status: 'suspended' },
    }).blockers).toContain('suspended');
    expect(tier.evaluateIndependentEligibility({
      ...base, store: { status: 'paused' },
    }).blockers).toContain('store_paused');
    expect(tier.evaluateIndependentEligibility({
      ...base, settings: { independent_offers_enabled: false },
    }).blockers).toContain('store_not_opted_in');
    expect(tier.evaluateIndependentEligibility({ ...base, settings: null }).blockers)
      .toContain('store_not_opted_in');
  });

  test('identity comes from account verification, vehicle must be declared and verified', () => {
    expect(tier.evaluateIndependentEligibility({
      ...base, user: { identity_verified: false, didit_status: 'pending' },
    }).blockers).toContain('identity_unverified');
    expect(tier.evaluateIndependentEligibility({
      ...base, user: { didit_status: 'verified' },
    }).blockers).not.toContain('identity_unverified');
    expect(tier.evaluateIndependentEligibility({
      ...base, profile: { ...eligibleProfile, vehicle_type: null, vehicle_verified_at: null },
    }).blockers).toContain('vehicle_missing');
    expect(tier.evaluateIndependentEligibility({
      ...base, profile: { ...eligibleProfile, vehicle_verified_at: null },
    }).blockers).toContain('vehicle_unverified');
  });

  test('decline history is never an eligibility input', () => {
    const withDeclines = tier.evaluateIndependentEligibility({
      ...base,
      profile: { ...eligibleProfile, decline_count: 999, last_declined_at: '2026-12-21T00:00:00Z' },
      offer: { cash_collection_required: false, currency_code: 'USD' },
    });
    expect(withDeclines.eligible).toBe(true);
  });

  test('capacity and cash limits block per offer, store cap wins when lower', () => {
    const offer = {
      cash_collection_required: true, cash_due_cents: 20000, currency_code: 'USD',
    };
    expect(tier.evaluateIndependentEligibility({ ...base, offer, activeJobs: 2 }).blockers)
      .toContain('capacity_reached');
    expect(tier.evaluateIndependentEligibility({
      ...base,
      settings: { independent_offers_enabled: true, max_cash_cents: 10000 },
      offer,
    }).blockers).toContain('cash_limit_exceeded');
  });

  test('cash fails closed without provable bond cover in the job currency', () => {
    const offer = {
      cash_collection_required: true, cash_due_cents: 20000, currency_code: 'USD',
    };
    expect(tier.evaluateIndependentEligibility({
      ...base,
      profile: { ...eligibleProfile, bond_available_cents: 0 },
      offer,
    }).blockers).toContain('bond_cover_insufficient');
    expect(tier.evaluateIndependentEligibility({
      ...base,
      profile: { ...eligibleProfile, bond_currency: 'HTG' },
      offer,
    }).blockers).toContain('bond_cover_insufficient');
    expect(tier.evaluateIndependentEligibility({
      ...base,
      profile: { ...eligibleProfile, bond_reserved_cents: 40000 },
      offer,
    }).blockers).toContain('bond_cover_insufficient');
    expect(tier.evaluateIndependentEligibility({ ...base, offer }).eligible).toBe(true);
    // Non-cash offers need no bond.
    expect(tier.evaluateIndependentEligibility({
      ...base,
      profile: { ...eligibleProfile, bond_available_cents: 0, bond_currency: null },
      offer: { cash_collection_required: false, currency_code: 'USD' },
    }).eligible).toBe(true);
  });

  test('offer projection carries payout and bond exposure pre-claim', () => {
    const offer = contract.projectRunnerOffer({
      id: 1, restaurant_id: 2, task_type: 'Delivery', status: 'Queued',
      cash_collection_required: true, total_cents: 4200,
      delivery_fee_cents: 500, tip_cents: 300, currency_code: 'USD',
      created_at: '2026-12-21T00:00:00Z',
    });
    expect(offer.payout_cents).toBe(800);
    expect(offer.bond_exposure_cents).toBe(4200);
    expect(offer.cash_due_cents).toBe(4200);
    expect(tier.offerPayoutTransparency(offer)).toEqual(expect.objectContaining({
      payout_cents: 800, bond_exposure_cents: 4200,
    }));
  });
});
