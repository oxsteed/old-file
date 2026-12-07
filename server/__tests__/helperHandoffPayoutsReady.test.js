'use strict';

// D-1438 (G4-43): the helper-to-business handoff payouts_ready milestone
// consults the Credit rail the same way business readiness does (D-1279):
// Stripe payouts enabled OR the Credit rail on. Rail-off with no Stripe
// payout setup stays unmet.
const { mockQuery, resetMocks } = require('./setup');
const { routeQueries } = require('./helpers/sqlRouter');

jest.mock('../services/access/accessService', () => ({
  ...jest.requireActual('../services/access/accessService'),
  can: jest.fn().mockResolvedValue({ allowed: true }),
}));

const { overview } = require('../services/helperBusinessTransitionService');

const USER_ID = '66666666-6666-4666-8666-666666666666';

function setupRoutes(stripePayoutsReady) {
  routeQueries(mockQuery, [
    [/FROM users u LEFT JOIN helper_profiles/, { rows: [{
      first_name: 'Test', last_name: 'Helper', city: 'Columbus', state: 'OH', country: 'US',
      identity_verified: true, profile_headline: 'Fixer', bio_short: '', bio_long: '',
      service_city: null, service_state: null, service_radius_miles: null,
      hourly_rate_min: 30, hourly_rate_max: 60,
      stripe_payouts_ready: stripePayoutsReady, helper_since: '2024-01-01T00:00:00.000Z',
    }] }],
    [/FROM jobs WHERE assigned_helper_id/, { rows: [{ completed: 0, first_at: null, categories: [] }] }],
    [/FROM reviews/, { rows: [{ total: 0, average: null }] }],
    [/FROM helper_skills/, { rows: [] }],
    [/FROM disputes d JOIN jobs/, { rows: [{ open: 0 }] }],
    [/FROM helper_gallery/, { rows: [{ items: 0 }] }],
    [/FROM helper_business_records/, { rows: [] }],
    [/FROM businesses WHERE user_id/, { rows: [] }],
  ]);
}

function payoutsMilestone(result) {
  return result.milestones.find((m) => m.key === 'payouts_ready');
}

const ORIGINAL_RAIL = process.env.FEATURE_RAIL_CREDIT;

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

afterAll(() => {
  if (ORIGINAL_RAIL === undefined) delete process.env.FEATURE_RAIL_CREDIT;
  else process.env.FEATURE_RAIL_CREDIT = ORIGINAL_RAIL;
});

describe('handoff payouts_ready milestone (D-1438, G4-43)', () => {
  test('Credit rail on marks payouts ready even without Stripe payout setup', async () => {
    process.env.FEATURE_RAIL_CREDIT = 'true';
    setupRoutes(false);
    const result = await overview(USER_ID);
    expect(payoutsMilestone(result).met).toBe(true);
    expect(payoutsMilestone(result).current).toBe(1);
  });

  test('rail off and no Stripe payout setup leaves payouts unmet', async () => {
    process.env.FEATURE_RAIL_CREDIT = 'false';
    setupRoutes(false);
    const result = await overview(USER_ID);
    expect(payoutsMilestone(result).met).toBe(false);
    expect(payoutsMilestone(result).current).toBe(0);
  });

  test('Stripe payouts enabled still marks payouts ready with the rail off', async () => {
    process.env.FEATURE_RAIL_CREDIT = 'false';
    setupRoutes(true);
    const result = await overview(USER_ID);
    expect(payoutsMilestone(result).met).toBe(true);
  });
});
