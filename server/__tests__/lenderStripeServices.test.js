'use strict';

/**
 * #95 (D-1578): unit tests for the lender Stripe services — funding
 * intents, payout transfers and bank linking.
 */

const mockStripe = {
  paymentIntents: { create: jest.fn() },
  transfers: { create: jest.fn() },
  customers: { create: jest.fn() },
  financialConnections: { sessions: { create: jest.fn(), retrieve: jest.fn() } },
  paymentMethods: { list: jest.fn() },
  accounts: { create: jest.fn() },
};
jest.mock('stripe', () => jest.fn(() => mockStripe));
const mockQuery = jest.fn();
const mockClient = { query: (...a) => mockQuery(...a), release: jest.fn() };
jest.mock('../db', () => ({ query: (...a) => mockQuery(...a), connect: jest.fn(async () => mockClient) }));

const stripeFunding = require('../services/lender/stripeFunding');
const payoutRelease = require('../services/lender/stripePayoutRelease');
const bankLink = require('../services/lender/bankLinkService');

const USER = '33333333-3333-4333-8333-333333333333';
const COMMITMENT = '44444444-4444-4444-8444-444444444444';

beforeEach(() => {
  process.env.STRIPE_SECRET_KEY = 'sk_test_x';
  mockQuery.mockReset();
  Object.values(mockStripe).forEach((group) => Object.values(group).forEach((fn) => {
    if (typeof fn === 'function') fn.mockReset();
    else Object.values(fn).forEach((f) => f.mockReset());
  }));
});

describe('stripeFunding.createCardOrAchPaymentIntent', () => {
  test('ACH names us_bank_account with Financial Connections and an idempotency key per commitment', async () => {
    mockStripe.paymentIntents.create.mockResolvedValue({ id: 'pi_1', client_secret: 'pi_1_secret' });
    const out = await stripeFunding.createCardOrAchPaymentIntent({ amountCents: 100000, lenderUserId: USER, commitmentId: COMMITMENT, method: 'ach' });
    expect(out).toEqual({ clientSecret: 'pi_1_secret', paymentIntentId: 'pi_1' });
    const [params, opts] = mockStripe.paymentIntents.create.mock.calls[0];
    expect(params.payment_method_types).toEqual(['us_bank_account']);
    expect(params.metadata).toEqual({ lender_commitment_id: COMMITMENT, lender_user_id: USER, lender_payment_method: 'ach' });
    expect(opts).toEqual({ idempotencyKey: `lender-pi:${COMMITMENT}:ach` });
  });

  test('card is card only; anything else is refused; no Stripe key is 503', async () => {
    mockStripe.paymentIntents.create.mockResolvedValue({ id: 'pi_2', client_secret: 's' });
    await stripeFunding.createCardOrAchPaymentIntent({ amountCents: 5000, lenderUserId: USER, commitmentId: COMMITMENT, method: 'card' });
    expect(mockStripe.paymentIntents.create.mock.calls[0][0].payment_method_types).toEqual(['card']);
    await expect(stripeFunding.createCardOrAchPaymentIntent({ amountCents: 5000, lenderUserId: USER, commitmentId: COMMITMENT, method: 'wire' }))
      .rejects.toMatchObject({ status: 400 });
    delete process.env.STRIPE_SECRET_KEY;
    await expect(stripeFunding.createCardOrAchPaymentIntent({ amountCents: 5000, lenderUserId: USER, commitmentId: COMMITMENT, method: 'card' }))
      .rejects.toMatchObject({ status: 503, code: 'lender_stripe_unavailable' });
  });
});

describe('stripePayoutRelease', () => {
  const client = { query: (...a) => mockQuery(...a) };

  test('needs a connected account with payouts enabled', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [] });
    await expect(payoutRelease.resolveConnectDestination(client, USER)).rejects.toMatchObject({ code: 'lender_payout_no_connected_account' });
    mockQuery.mockResolvedValueOnce({ rows: [{ stripe_account_id: 'acct_1', payouts_enabled: false }] });
    await expect(payoutRelease.resolveConnectDestination(client, USER)).rejects.toMatchObject({ code: 'lender_payout_connect_not_ready' });
  });

  test('a payout release transfers with lender metadata and a deterministic idempotency key, then records it', async () => {
    mockQuery.mockImplementation(async (sql) => (/FROM connect_accounts/.test(String(sql))
      ? { rows: [{ stripe_account_id: 'acct_1', payouts_enabled: true }] }
      : { rows: [] }));
    mockStripe.transfers.create.mockResolvedValue({ id: 'tr_1' });
    const out = await payoutRelease.executePayoutReleaseTransfer(client, { lenderUserId: USER, amountCents: 2500, releaseId: COMMITMENT });
    expect(out).toMatchObject({ destination: 'acct_1', transferId: 'tr_1' });
    const [params, opts] = mockStripe.transfers.create.mock.calls[0];
    expect(params.metadata).toEqual({ oxsteed_lender_entity_type: 'payout_release', oxsteed_lender_entity_id: COMMITMENT, oxsteed_lender_user_id: USER });
    expect(opts).toEqual({ idempotencyKey: `lender-transfer:payout_release:${COMMITMENT}` });
    expect(mockQuery.mock.calls.some(([sql, p]) => /UPDATE lender_payout_releases/.test(String(sql)) && p[3] === 'tr_1')).toBe(true);
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO lender_audit_events/.test(String(sql)))).toBe(true);
  });

  test('no Stripe configuration fails closed and records nothing as initiated', async () => {
    delete process.env.STRIPE_SECRET_KEY;
    mockQuery.mockResolvedValue({ rows: [{ stripe_account_id: 'acct_1', payouts_enabled: true }] });
    await expect(payoutRelease.executePayoutReleaseTransfer(client, { lenderUserId: USER, amountCents: 2500, releaseId: COMMITMENT }))
      .rejects.toMatchObject({ status: 503, code: 'lender_payout_stripe_unavailable' });
    expect(mockStripe.transfers.create).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE lender_payout_releases|INSERT INTO lender_audit_events/.test(String(sql)))).toBe(false);
  });

  test('a non-positive amount fails closed and records nothing as initiated', async () => {
    mockQuery.mockResolvedValue({ rows: [{ stripe_account_id: 'acct_1', payouts_enabled: true }] });
    await expect(payoutRelease.executeWithdrawalTransfer(client, { lenderUserId: USER, amountCents: 0, withdrawalId: COMMITMENT }))
      .rejects.toMatchObject({ code: 'payout_rail_instruction_invalid' });
    expect(mockStripe.transfers.create).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE lender_withdrawal_requests|INSERT INTO lender_audit_events/.test(String(sql)))).toBe(false);
  });

  test('a transfer without an id fails loudly', async () => {
    mockQuery.mockResolvedValue({ rows: [{ stripe_account_id: 'acct_1', payouts_enabled: true }] });
    mockStripe.transfers.create.mockResolvedValue({});
    await expect(payoutRelease.executeWithdrawalTransfer(client, { lenderUserId: USER, amountCents: 100, withdrawalId: COMMITMENT }))
      .rejects.toMatchObject({ code: 'lender_payout_transfer_failed' });
  });
});

describe('bankLinkService', () => {
  test('a session is created for the lender\'s own Stripe customer (created once)', async () => {
    mockQuery.mockImplementation(async (sql) => (/FROM users u/.test(String(sql)) ? { rows: [{ email: 'l@example.com', stripe_customer_id: null }] } : { rows: [] }));
    mockStripe.customers.create.mockResolvedValue({ id: 'cus_1' });
    mockStripe.financialConnections.sessions.create.mockResolvedValue({ id: 'fcsess_1', client_secret: 'fc_secret' });
    const out = await bankLink.createFinancialConnectionsSession({ userId: USER });
    expect(out).toEqual({ clientSecret: 'fc_secret', sessionId: 'fcsess_1' });
    expect(mockStripe.financialConnections.sessions.create.mock.calls[0][0].account_holder).toEqual({ type: 'customer', customer: 'cus_1' });
    expect(mockQuery.mock.calls.map(([sql]) => sql)).toEqual(expect.arrayContaining(['BEGIN', 'COMMIT']));
  });

  test('completing someone else\'s session is not found', async () => {
    mockQuery.mockImplementation(async (sql) => (/FROM lender_profiles WHERE user_id/.test(String(sql)) ? { rows: [{ stripe_customer_id: 'cus_mine' }] } : { rows: [] }));
    mockStripe.financialConnections.sessions.retrieve.mockResolvedValue({ account_holder: { customer: 'cus_other' }, accounts: { data: [{ id: 'fca_1' }] } });
    await expect(bankLink.completeFinancialConnectionsLink({ userId: USER, sessionId: 'fcsess_1' })).rejects.toMatchObject({ status: 404 });
    await expect(bankLink.completeFinancialConnectionsLink({ userId: USER, sessionId: '../x' })).rejects.toMatchObject({ status: 404 });
    expect(mockStripe.paymentMethods.list).not.toHaveBeenCalled();
  });

  test('a completed link stores only last four and the Stripe ids', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (/FROM lender_profiles WHERE user_id/.test(text)) return { rows: [{ stripe_customer_id: 'cus_mine' }] };
      if (/SELECT email FROM users/.test(text)) return { rows: [{ email: 'l@example.com' }] };
      if (/FROM connect_accounts/.test(text)) return { rows: [{ stripe_account_id: 'acct_1' }] };
      if (/UPDATE lender_profiles/.test(text)) return { rows: [{ user_id: USER, bank_account_last_four: '6789' }] };
      return { rows: [] };
    });
    mockStripe.financialConnections.sessions.retrieve.mockResolvedValue({ account_holder: { customer: 'cus_mine' }, accounts: { data: [{ id: 'fca_1' }] } });
    mockStripe.paymentMethods.list.mockResolvedValue({ data: [{ id: 'pm_1', us_bank_account: { last4: '6789' } }] });
    const profile = await bankLink.completeFinancialConnectionsLink({ userId: USER, sessionId: 'fcsess_1' });
    expect(profile.bank_account_last_four).toBe('6789');
    const update = mockQuery.mock.calls.find(([sql]) => /UPDATE lender_profiles/.test(String(sql)));
    expect(update[1]).toEqual([USER, 'fca_1', 'pm_1', '6789']);
  });
});
