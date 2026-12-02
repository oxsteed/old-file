'use strict';

jest.mock('../db', () => ({
  query: jest.fn(),
}));

jest.mock('../services/lender/fundingService', () => ({
  confirmFunds: jest.fn(async () => ({})),
  markFundingFailed: jest.fn(async () => ({})),
  markDisputedOrRefunded: jest.fn(async () => ({})),
  recoverDisputeWon: jest.fn(async () => ({})),
}));

jest.mock('../services/lender/notifications', () => ({
  notifyLender: jest.fn(async () => null),
}));

const pool = require('../db');
const fundingService = require('../services/lender/fundingService');
const {
  applyLenderStripeWebhookEvent,
  applyLenderRefundWebhook,
} = require('../services/lender/stripeWebhookService');

describe('lender Stripe webhooks', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('ignores non-lender payment intents', async () => {
    pool.query.mockResolvedValue({ rows: [] });
    const handled = await applyLenderStripeWebhookEvent({
      type: 'payment_intent.succeeded',
      object: { id: 'pi_other', metadata: {} },
    });
    expect(handled).toBe(false);
    expect(fundingService.confirmFunds).not.toHaveBeenCalled();
  });

  test('confirms lender funding on payment_intent.succeeded', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ id: 'cmt-1', lender_user_id: 'u1', stripe_payment_intent_id: 'pi_lender' }] });
    const handled = await applyLenderStripeWebhookEvent({
      type: 'payment_intent.succeeded',
      object: {
        id: 'pi_lender',
        latest_charge: 'ch_1',
        metadata: { lender_commitment_id: 'cmt-1' },
      },
    });
    expect(handled).toBe(true);
    expect(fundingService.confirmFunds).toHaveBeenCalledWith(expect.objectContaining({
      commitmentId: 'cmt-1',
      stripeChargeId: 'ch_1',
    }));
  });

  test('marks failed ACH on payment_intent.payment_failed', async () => {
    pool.query
      .mockResolvedValueOnce({ rows: [{ id: 'cmt-2', lender_user_id: 'u2', stripe_payment_intent_id: 'pi_ach' }] });
    const handled = await applyLenderStripeWebhookEvent({
      type: 'payment_intent.payment_failed',
      object: {
        id: 'pi_ach',
        metadata: { lender_commitment_id: 'cmt-2' },
        last_payment_error: { code: 'account_closed', message: 'ACH failed' },
      },
    });
    expect(handled).toBe(true);
    expect(fundingService.markFundingFailed).toHaveBeenCalledWith(expect.objectContaining({
      commitmentId: 'cmt-2',
      code: 'account_closed',
    }));
  });

  test('refund webhook updates commitment', async () => {
    pool.query.mockResolvedValueOnce({
      rows: [{ id: 'cmt-3', lender_user_id: 'u3', stripe_payment_intent_id: 'pi_ref' }],
    });
    const ok = await applyLenderRefundWebhook({
      payment_intent: 'pi_ref',
      refunded: true,
      amount_refunded: 5000,
    });
    expect(ok).toBe(true);
    expect(fundingService.markDisputedOrRefunded).toHaveBeenCalledWith(expect.objectContaining({
      commitmentId: 'cmt-3',
      status: 'refunded',
    }));
  });
});