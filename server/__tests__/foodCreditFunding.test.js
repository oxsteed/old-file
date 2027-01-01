'use strict';

/**
 * Approval funding step: Stripe where available, OxSteed manual
 * instructions elsewhere.
 *
 * Covers:
 *  - determineFundingPath routes to 'stripe' when payment_country_policies
 *    has stripe_rail_enabled=true, 'manual' otherwise (fail-closed: unknown
 *    country, missing row, or DB error all route to manual).
 *  - submitManualFundingProof creates a pending submission (idempotent).
 *  - verifyManualFunding(approve=true) credits the reserve (minus 2.5%
 *    fee) and flips funding_status to 'funded'. Idempotent replay.
 *  - verifyManualFunding(approve=false) rejects without touching the reserve.
 *  - The issuance gate blocks approved-but-unfunded restaurants.
 */

jest.mock('../services/restaurantCreditOwnerNotices', () => ({
  notifyRestaurantOwner: jest.fn().mockResolvedValue({ sent: true }),
}));

const { mockQuery, resetMocks } = require('./setup');
const { notifyRestaurantOwner } = require('../services/restaurantCreditOwnerNotices');
const { isStripeAvailableFor } = require('../utils/stripeAvailability');
const fundingService = require('../services/restaurantCreditFundingService');
const instructionsService = require('../services/oxsteedFundingInstructionsService');

const RESTAURANT_ID = 7;
const OPERATOR_ID = '00000000-0000-4000-8000-000000000123';
const ADMIN_ID = '00000000-0000-4000-8000-000000000999';
const MAKER_ID = '00000000-0000-4000-8000-000000000888';
const ADMIN_B_ID = '00000000-0000-4000-8000-000000000998';

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('isStripeAvailableFor', () => {
  test('returns true when stripe_rail_enabled', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ stripe_rail_enabled: true }] });
    expect(await isStripeAvailableFor('US')).toBe(true);
  });

  test('returns false when stripe_rail_enabled is false', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ stripe_rail_enabled: false }] });
    expect(await isStripeAvailableFor('HT')).toBe(false);
  });

  test('fail-closed: missing row routes to manual', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    expect(await isStripeAvailableFor('XX')).toBe(false);
  });

  test('fail-closed: DB error routes to manual', async () => {
    mockQuery.mockRejectedValueOnce(new Error('db down'));
    expect(await isStripeAvailableFor('US')).toBe(false);
  });

  test('fail-closed: invalid country code', async () => {
    expect(await isStripeAvailableFor('')).toBe(false);
    expect(await isStripeAvailableFor('USA')).toBe(false);
    expect(await isStripeAvailableFor(null)).toBe(false);
  });
});

describe('determineFundingPath', () => {
  test('stripe path when country policy enables it', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: RESTAURANT_ID, address_country: 'US', currency_code: 'USD', display_name: 'Ox Burger' }] })
      .mockResolvedValueOnce({ rows: [{ stripe_rail_enabled: true }] });
    const path = await fundingService.determineFundingPath({ restaurantId: RESTAURANT_ID });
    expect(path.method).toBe('stripe');
    // Regression guard: the restaurant lookup must reference the real
    // food_restaurants.address_country column (migration 305), never the
    // phantom country_code that 500ed in production (Sentry OXSTEED-BACKEND-3G).
    const [restaurantSql] = mockQuery.mock.calls[0];
    expect(restaurantSql).toContain('address_country');
    expect(restaurantSql).not.toContain('country_code');
  });

  test('manual path with instructions when Stripe unavailable', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: RESTAURANT_ID, address_country: 'HT', currency_code: 'HTG', display_name: 'Lakay' }] })
      .mockResolvedValueOnce({ rows: [{ stripe_rail_enabled: false }] })
      .mockResolvedValueOnce({
        rows: [{
          id: 1, country_code: 'HT', currency_code: 'HTG',
          instructions: 'Send via MonCash to 1234', qr_url: null,
          reference_hint: 'Include your restaurant name', is_active: true,
          updated_at: new Date().toISOString(),
        }],
      });
    const path = await fundingService.determineFundingPath({ restaurantId: RESTAURANT_ID });
    expect(path.method).toBe('manual');
    expect(path.instructions.instructions).toContain('MonCash');
  });

  test('manual path with null instructions when none configured', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: RESTAURANT_ID, address_country: 'HT', currency_code: 'HTG', display_name: 'Lakay' }] })
      .mockResolvedValueOnce({ rows: [{ stripe_rail_enabled: false }] })
      .mockResolvedValueOnce({ rows: [] });
    const path = await fundingService.determineFundingPath({ restaurantId: RESTAURANT_ID });
    expect(path.method).toBe('manual');
    expect(path.instructions).toBeNull();
  });
});

describe('submitManualFundingProof', () => {
  test('creates a pending submission', async () => {
    const submissionRow = {
      id: 1, restaurant_id: RESTAURANT_ID, amount_cents: 5000, currency_code: 'HTG',
      proof_url: null, proof_submitted_by: OPERATOR_ID, reference: 'MC123',
      note: null, status: 'pending', verified_at: null,
      rejection_reason: null, created_at: new Date().toISOString(),
    };
    mockQuery.mockImplementation(async sql=>{
      if(String(sql).includes('SELECT * FROM restaurant_credit_approvals')) return {rows:[{restaurant_id:RESTAURANT_ID,funding_status:'pending'}]};
      if(String(sql).includes('SELECT currency_code FROM food_restaurants')) return {rows:[{currency_code:'HTG'}]};
      if(String(sql).includes('INSERT INTO restaurant_credit_funding_submissions')) return {rows:[submissionRow]};
      return {rows:[]};
    });
    const result = await fundingService.submitManualFundingProof({
      restaurantId: RESTAURANT_ID,
      operatorUserId: OPERATOR_ID,
      amountCents: 5000,
      currencyCode: 'HTG',
      reference: 'MC123',
      idempotencyKey: 'test-key-1',
    });
    expect(result.status).toBe('pending');
    expect(result.amountCents).toBe(5000);
    expect(result.proofStatus).toBe('none');
  });

  test('refuses external or arbitrary legacy proof URLs before storing anything',async ()=>{
    await expect(fundingService.submitManualFundingProof({
      restaurantId:RESTAURANT_ID,operatorUserId:OPERATOR_ID,amountCents:5000,currencyCode:'HTG',
      reference:'MC123',proofUrl:'https://example.invalid/proof.jpg',idempotencyKey:'url-injection'
    })).rejects.toMatchObject({code:'credit_funding_proof_reupload_required'});
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('rejects when no pending funding approval', async () => {
    mockQuery.mockResolvedValue({ rows: [] });
    await expect(fundingService.submitManualFundingProof({
      restaurantId: RESTAURANT_ID,
      operatorUserId: OPERATOR_ID,
      amountCents: 5000,
      currencyCode: 'HTG',
      idempotencyKey: 'test-key-2',
    })).rejects.toMatchObject({ code: 'credit_funding_no_pending_approval' });
  });
});

describe('verifyManualFunding', () => {
  const pendingSubmission = {
    id: 1, restaurant_id: RESTAURANT_ID, amount_cents: 10000, currency_code: 'HTG',
    proof_url: 'https://example.com/proof.jpg', reference: 'MC123',
    note: null, status: 'pending',
  };

  test('approve=true credits reserve minus 2.5% fee and flips to funded', async () => {
    const reserveRow = { restaurant_id: RESTAURANT_ID, balance_cents: 9750, currency_code: 'HTG' };
    mockQuery
      .mockResolvedValueOnce({ rows: [pendingSubmission] })           // SELECT ... FOR UPDATE
      .mockResolvedValueOnce({ rows: [reserveRow] })                  // INSERT reserve
      .mockResolvedValueOnce({ rows: [{ id: 1 }] })                   // INSERT ledger
      .mockResolvedValueOnce({ rows: [{ ...pendingSubmission, status: 'verified' }] }) // UPDATE submission
      .mockResolvedValueOnce({ rows: [] });                            // UPDATE approval
    const result = await fundingService.verifyManualFunding({
      submissionId: 1, adminUserId: ADMIN_B_ID, makerAdminId: ADMIN_ID, approve: true,
    });
    expect(result.submission.status).toBe('verified');
    expect(result.reserve.balanceCents).toBe(9750); // 10000 - 250 fee
    expect(result.feeCents).toBe(250);
    expect(result.issuableCents).toBe(9750);
    expect(result.replayed).toBe(false);
    expect(notifyRestaurantOwner).toHaveBeenCalledWith(expect.objectContaining({
      restaurantId: RESTAURANT_ID, event: 'funding_verified',
    }));
  });

  test('approve=false rejects without touching the reserve', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [pendingSubmission] })
      .mockResolvedValueOnce({
        rows: [{ ...pendingSubmission, status: 'rejected' }],
      })
      .mockResolvedValueOnce({ rows: [] });
    const result = await fundingService.verifyManualFunding({
      submissionId: 1,
      adminUserId: ADMIN_ID,
      approve: false,
      rejectionReason: 'Invalid proof',
    });
    expect(result.rejected).toBe(true);
    expect(result.reserve).toBeNull();
    // R-6: the owner is told the proof was rejected.
    expect(notifyRestaurantOwner).toHaveBeenCalledWith(expect.objectContaining({ event: 'funding_rejected' }));
    // SELECT + UPDATE + audit insert: no reserve INSERT, no ledger INSERT.
    expect(mockQuery).toHaveBeenCalledTimes(3);
  });

  test('approve=true refuses self-approval without a distinct checker (R-1)', async () => {
    await expect(fundingService.verifyManualFunding({
      submissionId: 1, adminUserId: ADMIN_ID, makerAdminId: ADMIN_ID, approve: true,
    })).rejects.toMatchObject({ code: 'credit_funding_self_approval' });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('approve=true requires maker and checker ids (R-1)', async () => {
    await expect(fundingService.verifyManualFunding({
      submissionId: 1, adminUserId: ADMIN_ID, approve: true,
    })).rejects.toMatchObject({ code: 'credit_funding_dual_approval_required' });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('R-1: crediting without a maker admin is refused before any query', async () => {
    await expect(fundingService.verifyManualFunding({
      submissionId: 1, adminUserId: ADMIN_ID, approve: true,
    })).rejects.toMatchObject({ code: 'credit_funding_dual_approval_required' });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('R-1: the maker cannot also be the verifying admin', async () => {
    await expect(fundingService.verifyManualFunding({
      submissionId: 1, adminUserId: ADMIN_ID, approve: true, makerAdminId: ADMIN_ID,
    })).rejects.toMatchObject({ code: 'credit_funding_self_approval' });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('R-1: execution is bound to the queued amount and restaurant', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [pendingSubmission] });
    await expect(fundingService.verifyManualFunding({
      submissionId: 1, adminUserId: ADMIN_ID, approve: true, makerAdminId: MAKER_ID,
      expectedAmountCents: 99999,
    })).rejects.toMatchObject({ code: 'credit_funding_amount_changed' });
    const sqlText = mockQuery.mock.calls.map(([sql]) => String(sql)).join('\n');
    expect(sqlText).not.toContain('INSERT INTO restaurant_credit_reserves');

    resetMocks();
    mockQuery.mockResolvedValueOnce({ rows: [pendingSubmission] });
    await expect(fundingService.verifyManualFunding({
      submissionId: 1, adminUserId: ADMIN_ID, approve: true, makerAdminId: MAKER_ID,
      expectedAmountCents: 10000, expectedRestaurantId: 8,
    })).rejects.toMatchObject({ code: 'credit_funding_restaurant_changed' });
  });

  test('idempotent: already-verified submission replays without double-credit', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [{ ...pendingSubmission, status: 'verified' }],
    });
    const result = await fundingService.verifyManualFunding({
      submissionId: 1, adminUserId: ADMIN_B_ID, makerAdminId: ADMIN_ID, approve: true,
    });
    expect(result.replayed).toBe(true);
    expect(result.reserve).toBeNull();
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });
});

describe('oxsteed funding instructions service', () => {
  test('upsert creates instructions', async () => {
    const row = {
      id: 1, country_code: 'HT', currency_code: 'HTG',
      instructions: 'MonCash to 555-1234', qr_url: null,
      reference_hint: 'Include restaurant name', is_active: true,
      updated_at: new Date().toISOString(),
    };
    mockQuery.mockResolvedValueOnce({ rows: [row] });
    const result = await instructionsService.upsertFundingInstructions({
      countryCode: 'HT', currencyCode: 'HTG',
      instructions: 'MonCash to 555-1234',
      adminUserId: ADMIN_ID,
    });
    expect(result.countryCode).toBe('HT');
    expect(result.instructions).toContain('MonCash');
  });

  test('getFundingInstructions returns null when none configured', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const result = await instructionsService.getFundingInstructions('HT', 'HTG');
    expect(result).toBeNull();
  });
});
