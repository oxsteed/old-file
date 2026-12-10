'use strict';

jest.mock('../db', () => ({
  connect: jest.fn(),
  query: jest.fn(),
}));
jest.mock('../utils/transaction', () => ({
  withTransaction: jest.fn(async (fn) => {
    const client = { query: jest.fn(), release: jest.fn() };
    return fn(client);
  }),
}));
jest.mock('../services/oxsteedCreditService', () => ({
  ensureAccount: jest.fn(),
  postJournalTransaction: jest.fn(),
  assertSupportedCreditCurrency: jest.fn((c) => String(c).toUpperCase()),
  assertCreditRailEnabled: jest.fn(),
}));
jest.mock('../services/oxsteedCreditSubBankService', () => ({
  ensureRestaurantSubBankAccount: jest.fn(),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('stripe', () => {
  const instance = { transfers: { create: jest.fn(), retrieve: jest.fn() } };
  const factory = jest.fn(() => instance);
  factory.__instance = instance;
  return factory;
});

process.env.STRIPE_SECRET_KEY = 'sk_test_payout';
process.env.PAYOUT_PROCESSOR_ENABLED = 'true';

const { withTransaction } = require('../utils/transaction');
const pool = require('../db');
const creditService = require('../services/oxsteedCreditService');
const subBankService = require('../services/oxsteedCreditSubBankService');
const { sendNotification } = require('../services/notificationService');
const stripeFactory = require('stripe');

const service = require('../services/restaurantPayoutService');

// Ledger transaction ids are UUIDs (oxsteed_credit_transactions.id); mock
// them as UUID strings, never numbers, so the mocks cannot hide a numeric
// assumption in the service.
const TXN_UUID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const REVERSAL_TXN_UUID = '11111111-2222-4333-8444-555555555555';

const RESTAURANT = {
  id: 42,
  display_name: 'Test Kitchen',
  currency_code: 'USD',
  stripe_account_id: 'acct_test123',
  stripe_payouts_enabled: true,
  owner_id: 'user-1',
};

const REVIEWER_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const REVIEWER = { id: REVIEWER_ID, first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com' };
const PAYOUT_ID = '12345678-1234-4123-8123-123456789012';

function mockClient({ restaurant = RESTAURANT, balanceCents = 5000, payout = null, reviewer = REVIEWER } = {}) {
  const client = { query: jest.fn(), release: jest.fn() };
  client.query.mockImplementation(async (sql, params) => {
    if (sql.includes('SELECT funds_settled FROM restaurant_payouts')) return { rows: [{ funds_settled: false }] };
    // G14-N1: the display-name lookup for the payout reviewer.
    if (sql.includes('FROM users WHERE id = ANY')) return { rows: reviewer === null ? [] : [reviewer] };
    // Finding 2: approve/worker revalidate the CURRENT Connect account.
    // The test restaurant's snapshot account is its current account.
    if (sql.includes('FROM restaurant_connect_accounts')) {
      return { rows: restaurant.stripe_account_id ? [{ stripe_account_id: restaurant.stripe_account_id }] : [] };
    }
    if (sql.includes('SELECT b.owner_user_id FROM')) return { rows: [{ owner_user_id: 'owner-1' }] };
    if (sql.includes('FROM food_restaurants')) return { rows: [restaurant] };
    if (sql.includes('INSERT INTO restaurant_payouts')) {
      if (payout === 'conflict') return { rows: [] };
      return {
        rows: [{
          id: 'payout-1',
          restaurant_id: 42,
          currency_code: 'USD',
          amount_cents: 2000,
          status: 'requested',
          stripe_account_id: 'acct_test123',
          idempotency_key: 'key-1',
          requested_by: 'user-1',
        }],
      };
    }
    if (sql.includes('SELECT * FROM restaurant_payouts WHERE restaurant_id')) {
      return { rows: [payout] };
    }
    if (sql.includes('SELECT * FROM restaurant_payouts WHERE id')) {
      // Return the latest state: completed after the UPDATE ran.
      const updated = client.__payoutStatus || (payout && payout.status);
      return { rows: [payout ? { ...payout, status: updated || 'requested' } : null].filter(Boolean) };
    }
    if (sql.includes('UPDATE restaurant_payouts')) {
      const status = sql.match(/status\s*=\s*'([^']+)'/)?.[1] || client.__payoutStatus || 'approved';
      client.__payoutStatus = status;
      return { rows: payout ? [{ ...payout, status }] : [] };
    }
    return { rows: [] };
  });
  withTransaction.mockReset();
  withTransaction.mockImplementation(async (transactionPool, operation) => {
    expect(transactionPool).toBe(pool);
    return operation(client);
  });
  subBankService.ensureRestaurantSubBankAccount.mockResolvedValue({
    id: 100,
    balance_cents: balanceCents,
  });
  creditService.ensureAccount.mockResolvedValue({ id: 200 });
  creditService.postJournalTransaction.mockResolvedValue({
    transaction: { id: TXN_UUID },
    replayed: false,
  });
  stripeFactory.__instance.transfers.create.mockResolvedValue({ id: 'tr_test123' });
  return client;
}

beforeEach(() => {
  jest.clearAllMocks();
});

test('rejects payout below the minimum', async () => {
  mockClient();
  await expect(service.requestPayout({
    restaurantId: 42,
    userId: 'user-1',
    amountCents: 500,
    currencyCode: 'USD',
    idempotencyKey: 'key-1',
  })).rejects.toMatchObject({ code: 'payout_below_minimum' });
});

test('rejects payout exceeding the balance', async () => {
  mockClient({ balanceCents: 1000 });
  await expect(service.requestPayout({
    restaurantId: 42,
    userId: 'user-1',
    amountCents: 2000,
    currencyCode: 'USD',
    idempotencyKey: 'key-1',
  })).rejects.toMatchObject({ code: 'payout_exceeds_balance' });
});

test('rejects payout without a connected Stripe account', async () => {
  mockClient({ restaurant: { ...RESTAURANT, stripe_account_id: null } });
  await expect(service.requestPayout({
    restaurantId: 42,
    userId: 'user-1',
    amountCents: 2000,
    currencyCode: 'USD',
    idempotencyKey: 'key-1',
  })).rejects.toMatchObject({ code: 'payout_account_not_connected' });
});

test('idempotent request returns the existing payout', async () => {
  const existing = {
    id: 'payout-9',
    restaurant_id: 42,
    status: 'requested',
    amount_cents: 2000,
    currency_code: 'USD',
  };
  mockClient({ payout: 'conflict' });
  // Second query (the fallback select) returns the existing row.
  const client = withTransaction.mock.calls;
  void client;
  const { withTransaction: wt } = require('../utils/transaction');
  wt.mockReset();
  const c = { query: jest.fn(), release: jest.fn() };
  c.query.mockImplementation(async (sql) => {
    if (sql.includes('FROM food_restaurants')) return { rows: [RESTAURANT] };
    if (sql.includes('INSERT INTO restaurant_payouts')) return { rows: [] };
    if (sql.includes('SELECT * FROM restaurant_payouts WHERE restaurant_id')) {
      return { rows: [existing] };
    }
    return { rows: [] };
  });
  wt.mockImplementationOnce(async (transactionPool, operation) => {
    expect(transactionPool).toBe(pool);
    return operation(c);
  });
  subBankService.ensureRestaurantSubBankAccount.mockResolvedValue({ id: 100, balance_cents: 5000 });

  const payout = await service.requestPayout({
    restaurantId: 42,
    userId: 'user-1',
    amountCents: 2000,
    currencyCode: 'USD',
    idempotencyKey: 'key-1',
  });
  expect(payout.id).toBe('payout-9');
});

// Domain 8 #8: drives requestPayout through the ON CONFLICT replay path —
// the insert returns no row and the fallback select returns `existing`.
function mockReplayRequest(existing) {
  mockClient({ payout: 'conflict' });
  const { withTransaction: wt } = require('../utils/transaction');
  wt.mockReset();
  const c = { query: jest.fn(), release: jest.fn() };
  c.query.mockImplementation(async (sql) => {
    if (sql.includes('FROM food_restaurants')) return { rows: [RESTAURANT] };
    if (sql.includes('INSERT INTO restaurant_payouts')) return { rows: [] };
    if (sql.includes('SELECT * FROM restaurant_payouts WHERE restaurant_id')) {
      return { rows: [existing] };
    }
    return { rows: [] };
  });
  wt.mockImplementationOnce(async (transactionPool, operation) => {
    expect(transactionPool).toBe(pool);
    return operation(c);
  });
  subBankService.ensureRestaurantSubBankAccount.mockResolvedValue({ id: 100, balance_cents: 5000 });
}

test('idempotent request with a different amount is rejected', async () => {
  mockReplayRequest({
    id: 'payout-9',
    restaurant_id: 42,
    status: 'requested',
    amount_cents: 2000,
    currency_code: 'USD',
  });
  await expect(service.requestPayout({
    restaurantId: 42,
    userId: 'user-1',
    amountCents: 3000,
    currencyCode: 'USD',
    idempotencyKey: 'key-1',
  })).rejects.toMatchObject({ code: 'payout_idempotency_conflict', status: 409 });
});

test('idempotent request with a different currency is rejected', async () => {
  mockReplayRequest({
    id: 'payout-9',
    restaurant_id: 42,
    status: 'requested',
    amount_cents: 2000,
    currency_code: 'USD',
  });
  await expect(service.requestPayout({
    restaurantId: 42,
    userId: 'user-1',
    amountCents: 2000,
    currencyCode: 'EUR',
    idempotencyKey: 'key-1',
  })).rejects.toMatchObject({ code: 'payout_idempotency_conflict', status: 409 });
});

test('approve journals and queues the transfer without calling Stripe in the transaction', async () => {
  const payout = {
    id: 'payout-1',
    restaurant_id: 42,
    currency_code: 'USD',
    amount_cents: 2000,
    status: 'requested',
    stripe_account_id: 'acct_test123',
  };
  const client = mockClient({ payout, balanceCents: 5000 });

  const done = await service.approvePayout({
    payoutId: 'payout-1',
    adminUserId: 'admin-1',
    reviewNote: 'looks good',
  });

  expect(done.status).toBe('approved');
  const stripe = stripeFactory.__instance;
  expect(stripe.transfers.create).not.toHaveBeenCalled();
  expect(creditService.postJournalTransaction).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      transactionType: 'sub_bank_payout',
      debitAccountId: 100,
      creditAccountId: 200,
      amountCents: 2000,
      idempotencyKey: 'restaurant-payout:payout-1',
    })
  );
  expect(client.query).toHaveBeenCalledWith(
    expect.stringContaining('INSERT INTO restaurant_payout_outbox'),
    ['payout-1']
  );
  // The UUID journal id must be stored verbatim in ledger_transaction_id.
  const approveUpdate = client.query.mock.calls.find(([sql]) =>
    /ledger_transaction_id = \$4/.test(sql));
  expect(approveUpdate).toBeDefined();
  expect(approveUpdate[1][3]).toBe(TXN_UUID);
  expect(sendNotification).not.toHaveBeenCalled();
  // P3-11-F06: the approval writes an audit row keyed on the admin identity.
  const auditInsert = client.query.mock.calls.find(([sql]) =>
    sql.includes('INSERT INTO admin_audit_log'));
  expect(auditInsert).toBeDefined();
  expect(auditInsert[1][0]).toBe('admin-1');
  expect(auditInsert[1][1]).toBe('approve_restaurant_payout');
});

test('approve fails closed when the processor is disabled', async () => {
  process.env.PAYOUT_PROCESSOR_ENABLED = 'false';
  const payout = {
    id: 'payout-1',
    restaurant_id: 42,
    currency_code: 'USD',
    amount_cents: 2000,
    status: 'requested',
    stripe_account_id: 'acct_test123',
  };
  mockClient({ payout, balanceCents: 5000 });
  await expect(service.approvePayout({
    payoutId: 'payout-1',
    adminUserId: 'admin-1',
  })).rejects.toMatchObject({ code: 'payout_processor_disabled' });
  process.env.PAYOUT_PROCESSOR_ENABLED = 'true';
});

test('reject moves a requested payout to rejected', async () => {
  const payout = { id: 'payout-1', restaurant_id: 42, status: 'requested' };
  const client = { query: jest.fn(), release: jest.fn() };
  client.query.mockImplementation(async (sql) => {
    if (sql.includes('SELECT * FROM restaurant_payouts WHERE id')) return { rows: [payout] };
    if (sql.includes('UPDATE restaurant_payouts')) {
      return { rows: [{ ...payout, status: 'rejected' }] };
    }
    return { rows: [] };
  });
  withTransaction.mockReset();
  withTransaction.mockImplementation(async (transactionPool, operation) => {
    expect(transactionPool).toBe(pool);
    return operation(client);
  });

  const done = await service.rejectPayout({
    payoutId: 'payout-1',
    adminUserId: 'admin-1',
    reviewNote: 'duplicate',
  });
  expect(done.status).toBe('rejected');
  // P3-11-F06: the rejection writes an audit row keyed on the admin identity.
  const auditInsert = client.query.mock.calls.find(([sql]) =>
    sql.includes('INSERT INTO admin_audit_log'));
  expect(auditInsert).toBeDefined();
  expect(auditInsert[1][0]).toBe('admin-1');
  expect(auditInsert[1][1]).toBe('reject_restaurant_payout');
});

test('worker creates Stripe transfer only for a journaled outbox item', async () => {
  const payout = {
    id: 'payout-1',
    payout_id: 'payout-1',
    restaurant_id: 42,
    currency_code: 'USD',
    amount_cents: 2000,
    stripe_account_id: 'acct_test123',
    payout_status: 'approved',
    ledger_transaction_id: TXN_UUID,
    attempts: 1,
    lease_token: 'lease-1',
  };
  const claimClient = { query: jest.fn(), release: jest.fn() };
  claimClient.query
    .mockResolvedValueOnce({ rows: [payout] })
    .mockResolvedValueOnce({ rows: [{ ...payout, status: 'processing', lease_token: 'lease-1' }] });
  const persistClient = { query: jest.fn().mockResolvedValue({ rows: [] }), release: jest.fn() };
  withTransaction.mockImplementation(async (transactionPool, operation, label) => {
    expect(transactionPool).toBe(pool);
    return operation(label === 'restaurant_payout_outbox_claim' ? claimClient : persistClient);
  });
  // The double-pay guard reads through pool directly (outside the claim
  // transaction). The real pg driver always returns a result object.
  pool.query.mockImplementation(async (sql) => {
    if (sql.includes('SELECT funds_settled FROM restaurant_payouts')) {
      return { rows: [{ funds_settled: false }] };
    }
    // Finding 2: the worker revalidates the current Connect account via
    // pool before creating the transfer; it matches the snapshot here.
    if (sql.includes('FROM restaurant_connect_accounts')) {
      return { rows: [{ stripe_account_id: 'acct_test123' }] };
    }
    return { rows: [] };
  });

  const result = await service.processNextTransfer();

  expect(result).toMatchObject({ processed: true, payoutId: 'payout-1', awaitingWebhook: true });
  expect(stripeFactory.__instance.transfers.create).toHaveBeenCalledWith(
    expect.objectContaining({
      amount: 2000,
      currency: 'usd',
      destination: 'acct_test123',
      metadata: expect.objectContaining({ restaurant_payout_id: 'payout-1' }),
    }),
    { idempotencyKey: 'restaurant-payout-transfer:payout-1' },
  );
  expect(persistClient.query).toHaveBeenCalledWith(
    expect.stringContaining("SET status = 'processing'"),
    expect.arrayContaining(['payout-1', 'tr_test123']),
  );
});

test('worker retries when Stripe returns no durable transfer id', async () => {
  const payout = {
    id: 'payout-1',
    payout_id: 'payout-1',
    restaurant_id: 42,
    currency_code: 'USD',
    amount_cents: 2000,
    stripe_account_id: 'acct_test123',
    payout_status: 'approved',
    ledger_transaction_id: TXN_UUID,
    attempts: 1,
    lease_token: 'lease-1',
  };
  const claimClient = { query: jest.fn(), release: jest.fn() };
  claimClient.query
    .mockResolvedValueOnce({ rows: [payout] })
    .mockResolvedValueOnce({ rows: [{ ...payout, status: 'processing', lease_token: 'lease-1' }] });
  const persistClient = { query: jest.fn().mockResolvedValue({ rows: [] }), release: jest.fn() };
  withTransaction.mockImplementation(async (transactionPool, operation, label) =>
    operation(label === 'restaurant_payout_outbox_claim' ? claimClient : persistClient));
  pool.query.mockImplementation(async (sql) => {
    if (sql.includes('SELECT funds_settled FROM restaurant_payouts')) return { rows: [{ funds_settled: false }] };
    if (sql.includes('FROM restaurant_connect_accounts')) return { rows: [{ stripe_account_id: 'acct_test123' }] };
    return { rows: [] };
  });
  stripeFactory.__instance.transfers.create.mockResolvedValueOnce({});

  const result = await service.processNextTransfer();

  expect(result).toMatchObject({ processed: true, payoutId: 'payout-1', attention: false });
  expect(persistClient.query).toHaveBeenCalledWith(
    expect.stringContaining('SET status = $3'),
    expect.arrayContaining(['payout-1', 'lease-1', 'pending']),
  );
  expect(persistClient.query).not.toHaveBeenCalledWith(
    expect.stringContaining("SET status = 'processing', stripe_transfer_id"),
    expect.anything(),
  );
});

test('worker withholds the transfer when the double-pay guard query fails (fail closed)', async () => {
  const payout = {
    id: 'payout-1',
    payout_id: 'payout-1',
    restaurant_id: 42,
    currency_code: 'USD',
    amount_cents: 2000,
    stripe_account_id: 'acct_test123',
    payout_status: 'approved',
    ledger_transaction_id: TXN_UUID,
    attempts: 1,
    lease_token: 'lease-1',
  };
  const claimClient = { query: jest.fn(), release: jest.fn() };
  claimClient.query
    .mockResolvedValueOnce({ rows: [payout] })
    .mockResolvedValueOnce({ rows: [{ ...payout, status: 'processing', lease_token: 'lease-1' }] });
  const persistClient = { query: jest.fn().mockResolvedValue({ rows: [] }), release: jest.fn() };
  withTransaction.mockImplementation(async (transactionPool, operation, label) => {
    expect(transactionPool).toBe(pool);
    return operation(label === 'restaurant_payout_outbox_claim' ? claimClient : persistClient);
  });
  // Transient DB blip on the guard check: the transfer must NOT proceed.
  // The expired-Stripe-key window is exactly what the guard exists for.
  pool.query.mockImplementation(async (sql) => {
    if (sql.includes('SELECT funds_settled FROM restaurant_payouts')) {
      throw new Error('connection reset');
    }
    return { rows: [] };
  });
  stripeFactory.__instance.transfers.create.mockClear();

  const result = await service.processNextTransfer();

  expect(stripeFactory.__instance.transfers.create).not.toHaveBeenCalled();
  expect(result).toMatchObject({ processed: true, payoutId: 'payout-1' });
  expect(String(result.error)).toMatch(/settlement guard/i);
  // The outbox row is rescheduled for retry, not completed.
  const retryUpdate = persistClient.query.mock.calls.find(([sql]) =>
    sql.includes('restaurant_payout_outbox') && sql.includes('SET status = $3'));
  expect(retryUpdate).toBeDefined();
  expect(retryUpdate[1][2]).toBe('pending');
  pool.query.mockReset();
});

test('worker withholds the transfer when the rail dies between the drain check and the Stripe call (G7-1)', async () => {
  const payout = {
    id: 'payout-1',
    payout_id: 'payout-1',
    restaurant_id: 42,
    currency_code: 'USD',
    amount_cents: 2000,
    stripe_account_id: 'acct_test123',
    payout_status: 'approved',
    ledger_transaction_id: TXN_UUID,
    attempts: 1,
    lease_token: 'lease-1',
  };
  const claimClient = { query: jest.fn(), release: jest.fn() };
  claimClient.query
    .mockResolvedValueOnce({ rows: [payout] })
    .mockResolvedValueOnce({ rows: [{ ...payout, status: 'processing', lease_token: 'lease-1' }] });
  const persistClient = { query: jest.fn().mockResolvedValue({ rows: [] }), release: jest.fn() };
  withTransaction.mockImplementation(async (transactionPool, operation, label) =>
    operation(label === 'restaurant_payout_outbox_claim' ? claimClient : persistClient));
  pool.query.mockImplementation(async (sql) => {
    if (sql.includes('SELECT funds_settled FROM restaurant_payouts')) return { rows: [{ funds_settled: false }] };
    if (sql.includes('FROM restaurant_connect_accounts')) return { rows: [{ stripe_account_id: 'acct_test123' }] };
    return { rows: [] };
  });
  // The rail is up at the top-of-drain check, then dies before the provider
  // call. The pre-Stripe re-check must withhold the money.
  const railError = Object.assign(new Error('OxSteed Credit is temporarily suspended'), {
    statusCode: 503,
    code: 'credit_rail_suspended',
  });
  creditService.assertCreditRailEnabled
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(railError);
  stripeFactory.__instance.transfers.create.mockClear();

  const result = await service.processNextTransfer();

  expect(creditService.assertCreditRailEnabled).toHaveBeenCalledTimes(2);
  expect(stripeFactory.__instance.transfers.create).not.toHaveBeenCalled();
  expect(result).toMatchObject({ processed: true, payoutId: 'payout-1', attention: false });
  expect(String(result.error)).toMatch(/temporarily suspended/i);
  // The outbox row is rescheduled for retry with the rail reason visible,
  // not completed and not parked in attention on the first failure.
  const retryUpdate = persistClient.query.mock.calls.find(([sql]) =>
    sql.includes('restaurant_payout_outbox') && sql.includes('SET status = $3'));
  expect(retryUpdate).toBeDefined();
  expect(retryUpdate[1][2]).toBe('pending');
  expect(String(retryUpdate[1][4])).toMatch(/temporarily suspended/i);
  const payoutUpdate = persistClient.query.mock.calls.find(([sql]) =>
    sql.includes('UPDATE restaurant_payouts') && sql.includes('failure_reason = $4'));
  expect(payoutUpdate).toBeDefined();
  expect(String(payoutUpdate[1][3])).toMatch(/temporarily suspended/i);
  pool.query.mockReset();
});

test('approve fails closed when the credit rail is off', async () => {
  const payout = {
    id: 'payout-1',
    restaurant_id: 42,
    currency_code: 'USD',
    amount_cents: 2000,
    status: 'requested',
    stripe_account_id: 'acct_test123',
  };
  mockClient({ payout, balanceCents: 5000 });
  const railError = Object.assign(new Error('OxSteed Credit is temporarily suspended'), {
    statusCode: 503,
    code: 'credit_rail_suspended',
  });
  creditService.assertCreditRailEnabled.mockRejectedValueOnce(railError);
  await expect(service.approvePayout({
    payoutId: 'payout-1',
    adminUserId: 'admin-1',
  })).rejects.toMatchObject({ code: 'credit_rail_suspended' });
  expect(creditService.assertCreditRailEnabled).toHaveBeenCalled();
  expect(creditService.postJournalTransaction).not.toHaveBeenCalled();
});

test('transfer.created webhook completes the payout and is idempotent', async () => {
  const payout = {
    id: 'payout-1',
    restaurant_id: 42,
    currency_code: 'USD',
    amount_cents: 2000,
    stripe_account_id: 'acct_test123',
    status: 'processing',
    stripe_transfer_id: 'tr_test123',
  };
  const client = { query: jest.fn(), release: jest.fn() };
  let current = { ...payout };
  client.query.mockImplementation(async (sql) => {
    if (sql.includes('SELECT * FROM restaurant_payouts WHERE id = $1 FOR UPDATE')) {
      return { rows: [current] };
    }
    if (sql.includes("SET status = 'completed'")) current = { ...current, status: 'completed' };
    return { rows: [] };
  });
  withTransaction.mockImplementation(async (transactionPool, operation) => operation(client));
  pool.query.mockResolvedValue({ rows: [{ user_id: 'owner-1' }] });

  const transfer = {
    id: 'tr_test123',
    amount: 2000,
    currency: 'usd',
    destination: 'acct_test123',
    metadata: { restaurant_payout_id: 'payout-1' },
  };
  const first = await service.applyTransferWebhookEvent({ eventType: 'transfer.created', transfer });
  const second = await service.applyTransferWebhookEvent({ eventType: 'transfer.created', transfer });

  expect(first).toMatchObject({ status: 'completed', transferId: 'tr_test123', transitioned: true });
  expect(second).toMatchObject({ status: 'completed', transitioned: false });
  expect(sendNotification).toHaveBeenCalledTimes(1);
  expect(client.query).toHaveBeenCalledWith(
    expect.stringContaining("SET status = 'completed'"),
    expect.arrayContaining(['payout-1', 'tr_test123', 'transfer.created']),
  );
});

test('transfer.reversed webhook posts one compensating journal entry', async () => {
  const payout = {
    id: 'payout-1',
    restaurant_id: 42,
    currency_code: 'USD',
    amount_cents: 2000,
    stripe_account_id: 'acct_test123',
    status: 'completed',
    stripe_transfer_id: 'tr_test123',
    reversal_ledger_transaction_id: null,
  };
  const client = { query: jest.fn(), release: jest.fn() };
  client.query.mockImplementation(async (sql) => (
    sql.includes('SELECT * FROM restaurant_payouts WHERE id = $1 FOR UPDATE')
      ? { rows: [payout] }
      : { rows: [] }
  ));
  withTransaction.mockImplementation(async (transactionPool, operation) => operation(client));
  pool.query.mockResolvedValue({ rows: [{ user_id: 'owner-1' }] });
  subBankService.ensureRestaurantSubBankAccount.mockResolvedValue({ id: 100 });
  creditService.ensureAccount.mockResolvedValue({ id: 200 });
  creditService.postJournalTransaction.mockResolvedValue({ transaction: { id: REVERSAL_TXN_UUID }, replayed: false });

  const transfer = {
    id: 'tr_test123',
    amount: 2000,
    currency: 'usd',
    destination: 'acct_test123',
    reversed: true,
    metadata: { restaurant_payout_id: 'payout-1' },
  };
  const result = await service.applyTransferWebhookEvent({ eventType: 'transfer.reversed', transfer });

  expect(result).toMatchObject({ status: 'reversed', transferId: 'tr_test123' });
  expect(creditService.postJournalTransaction).toHaveBeenCalledWith(
    client,
    expect.objectContaining({
      transactionType: 'sub_bank_payout_reversal',
      debitAccountId: 200,
      creditAccountId: 100,
      amountCents: 2000,
      idempotencyKey: 'restaurant-payout-reversal:payout-1',
    }),
  );
  // The compensating UUID ledger id must be stored verbatim in
  // reversal_ledger_transaction_id.
  const reversalUpdate = client.query.mock.calls.find(([sql]) =>
    /reversal_ledger_transaction_id = \$3/.test(sql));
  expect(reversalUpdate).toBeDefined();
  expect(reversalUpdate[1][2]).toBe(REVERSAL_TXN_UUID);
  expect(sendNotification).toHaveBeenCalledTimes(1);
});

test('transfer webhook rejects an incomplete provider payload before settlement', async () => {
  const payout = {
    id: 'payout-1',
    restaurant_id: 42,
    currency_code: 'USD',
    amount_cents: 2000,
    stripe_account_id: 'acct_test123',
    status: 'processing',
    stripe_transfer_id: 'tr_test123',
  };
  const client = { query: jest.fn(), release: jest.fn() };
  client.query.mockImplementation(async (sql) => (
    sql.includes('SELECT * FROM restaurant_payouts WHERE id = $1 FOR UPDATE')
      ? { rows: [payout] }
      : { rows: [] }
  ));
  withTransaction.mockImplementation(async (transactionPool, operation) => operation(client));

  await expect(service.applyTransferWebhookEvent({
    eventType: 'transfer.created',
    transfer: {
      id: 'tr_test123',
      metadata: { restaurant_payout_id: 'payout-1' },
    },
  })).rejects.toMatchObject({ code: 'payout_transfer_mismatch' });
  expect(client.query.mock.calls.some(([sql]) => /SET status = 'completed'/.test(sql))).toBe(false);
});

test('transfer webhook rejects a provider id that conflicts with payout identity', async () => {
  const payout = {
    id: 'payout-1',
    restaurant_id: 42,
    currency_code: 'USD',
    amount_cents: 2000,
    stripe_account_id: 'acct_test123',
    status: 'processing',
    stripe_transfer_id: 'tr_other',
  };
  const client = { query: jest.fn(), release: jest.fn() };
  client.query.mockImplementation(async (sql) => (
    sql.includes('SELECT * FROM restaurant_payouts WHERE id = $1 FOR UPDATE')
      ? { rows: [payout] }
      : { rows: [] }
  ));
  withTransaction.mockImplementation(async (transactionPool, operation) => operation(client));

  await expect(service.applyTransferWebhookEvent({
    eventType: 'transfer.created',
    transfer: {
      id: 'tr_test123',
      amount: 2000,
      currency: 'usd',
      destination: 'acct_test123',
      metadata: { restaurant_payout_id: 'payout-1' },
    },
  })).rejects.toMatchObject({ code: 'payout_transfer_mismatch' });
  expect(client.query.mock.calls.some(([sql]) => /SET status = 'completed'/.test(sql))).toBe(false);
});

test('reconciliation does not auto-send a legacy payout without a journal reference', async () => {
  pool.query.mockResolvedValue({ rows: [{ funds_settled: false }] });

  const summary = await service.reconcilePayouts();

  expect(summary).toMatchObject({ inspected: 1, attention: 1, requeued: 0, failed: 0 });
  expect(pool.query).toHaveBeenCalledTimes(1);
  expect(stripeFactory.__instance.transfers.retrieve).not.toHaveBeenCalled();
  expect(pool.query).not.toHaveBeenCalledWith(
    expect.stringContaining('INSERT INTO restaurant_payout_outbox'),
    expect.anything(),
  );
});

test('background-jobs audit #38: reconciliation never resurrects an attention-parked outbox row', async () => {
  // A payout with a journal reference but no Stripe transfer id takes
  // the requeue branch. Before the fix the ON CONFLICT clause flipped
  // an 'attention' row back to 'pending' with available_at = NOW(),
  // so the drain's 12-attempt terminal park was undone in the same
  // job run and the payout retried every 5 minutes forever.
  const payout = {
    id: 'payout-38',
    status: 'processing',
    ledger_transaction_id: TXN_UUID,
    stripe_transfer_id: null,
    restaurant_id: 42,
    amount_cents: 2000,
    currency_code: 'USD',
  };
  pool.query.mockImplementation(async (sql) => {
    if (String(sql).includes('FROM restaurant_payouts')) return { rows: [payout] };
    return { rows: [] };
  });

  const summary = await service.reconcilePayouts();

  expect(summary).toMatchObject({ inspected: 1, requeued: 1, failed: 0 });
  expect(stripeFactory.__instance.transfers.retrieve).not.toHaveBeenCalled();
  const outboxInsert = pool.query.mock.calls.find(([sql]) =>
    String(sql).includes('INSERT INTO restaurant_payout_outbox'));
  expect(outboxInsert).toBeDefined();
  expect(outboxInsert[0]).toContain('ON CONFLICT (payout_id) DO NOTHING');
  expect(outboxInsert[0]).not.toContain('DO UPDATE');
  expect(outboxInsert[0]).not.toContain("'pending'");
  expect(outboxInsert[0]).not.toContain('attention');
});

// ── Notifications audit item 3: payout_failed must fire on the two silent
// failure paths (insufficient balance at approve time; Stripe transfer
// retries exhausted). Reproduction: both paths left the owner uninformed.
test('approve notifies the owner with payout_failed when the balance is insufficient', async () => {
  const payout = {
    id: 'payout-1',
    restaurant_id: 42,
    currency_code: 'USD',
    amount_cents: 2000,
    status: 'requested',
    stripe_account_id: 'acct_test123',
  };
  mockClient({ payout, balanceCents: 1000 });
  pool.query.mockResolvedValue({ rows: [{ user_id: 'owner-1' }] });

  await expect(service.approvePayout({
    payoutId: 'payout-1',
    adminUserId: 'admin-1',
    reviewNote: 'approve attempt',
  })).rejects.toMatchObject({ code: 'payout_insufficient_balance' });

  expect(sendNotification).toHaveBeenCalledTimes(1);
  expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
    userId: 'owner-1',
    type: 'payout_failed',
  }));
  expect(sendNotification.mock.calls[0][0].data).toMatchObject({
    payout_id: 'payout-1',
    amount_cents: 2000,
  });
});

test('transfer retries exhausted notifies the owner with payout_failed', async () => {
  const outboxRow = {
    id: 'outbox-1',
    payout_id: 'payout-1',
    lease_token: null,
    attempts: 12,
    restaurant_id: 42,
    currency_code: 'USD',
    amount_cents: 2000,
    stripe_account_id: 'acct_test123',
    ledger_transaction_id: TXN_UUID,
    payout_status: 'approved',
    stripe_transfer_id: null,
  };
  const client = { query: jest.fn(), release: jest.fn() };
  client.query.mockImplementation(async (sql) => {
    if (sql.includes('FROM restaurant_payout_outbox o')) return { rows: [outboxRow] };
    if (sql.includes('UPDATE restaurant_payout_outbox') && sql.includes('RETURNING *')) {
      return { rows: [{ ...outboxRow, attempts: 13, lease_token: 'lease-1', status: 'processing' }] };
    }
    return { rows: [] };
  });
  withTransaction.mockImplementation(async (_transactionPool, operation) => operation(client));
  pool.query.mockImplementation(async (sql) => {
    if (sql.includes('SELECT funds_settled FROM restaurant_payouts')) return { rows: [{ funds_settled: false }] };
    if (sql.includes('FROM restaurant_connect_accounts')) return { rows: [{ stripe_account_id: 'acct_test123' }] };
    if (sql.includes('FROM food_restaurants')) return { rows: [{ user_id: 'owner-1' }] };
    return { rows: [] };
  });
  stripeFactory.__instance.transfers.create.mockRejectedValue(new Error('Stripe down'));

  const result = await service.processNextTransfer();

  expect(result).toMatchObject({ processed: true, payoutId: 'payout-1', attention: true });
  expect(sendNotification).toHaveBeenCalledTimes(1);
  expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({
    userId: 'owner-1',
    type: 'payout_failed',
  }));
  expect(sendNotification.mock.calls[0][0].data).toMatchObject({ payout_id: 'payout-1' });
});

test('a retriable transfer failure (attempts left) does not send payout_failed', async () => {
  const outboxRow = {
    id: 'outbox-1',
    payout_id: 'payout-1',
    lease_token: null,
    attempts: 1,
    restaurant_id: 42,
    currency_code: 'USD',
    amount_cents: 2000,
    stripe_account_id: 'acct_test123',
    ledger_transaction_id: TXN_UUID,
    payout_status: 'approved',
    stripe_transfer_id: null,
  };
  const client = { query: jest.fn(), release: jest.fn() };
  client.query.mockImplementation(async (sql) => {
    if (sql.includes('FROM restaurant_payout_outbox o')) return { rows: [outboxRow] };
    if (sql.includes('UPDATE restaurant_payout_outbox') && sql.includes('RETURNING *')) {
      return { rows: [{ ...outboxRow, attempts: 2, lease_token: 'lease-1', status: 'processing' }] };
    }
    return { rows: [] };
  });
  withTransaction.mockImplementation(async (_transactionPool, operation) => operation(client));
  pool.query.mockImplementation(async (sql) => {
    if (sql.includes('SELECT funds_settled FROM restaurant_payouts')) return { rows: [{ funds_settled: false }] };
    if (sql.includes('FROM restaurant_connect_accounts')) return { rows: [{ stripe_account_id: 'acct_test123' }] };
    if (sql.includes('FROM food_restaurants')) return { rows: [{ user_id: 'owner-1' }] };
    return { rows: [] };
  });
  stripeFactory.__instance.transfers.create.mockRejectedValue(new Error('Stripe down'));

  const result = await service.processNextTransfer();

  expect(result).toMatchObject({ processed: true, payoutId: 'payout-1', attention: false });
  expect(sendNotification).not.toHaveBeenCalled();
});

// G14-N1: the payout detail resolves the reviewer to a display name
// instead of showing the raw UUID; the id stays the authority and is
// the fallback when the reviewer row is gone.
test('getPayout resolves reviewed_by to a display name', async () => {
  const payout = {
    id: PAYOUT_ID, restaurant_id: 42, currency_code: 'USD', amount_cents: 2000,
    status: 'completed', reviewed_by: REVIEWER_ID, reviewed_at: '2026-12-01T10:00:00.000Z',
  };
  const client = mockClient({ payout });
  const result = await service.getPayout(client, { restaurantId: 42, userId: 'user-1', payoutId: PAYOUT_ID });
  expect(result.reviewed_by).toBe(REVIEWER_ID);
  expect(result.reviewed_by_name).toBe('Ada Lovelace');
});

test('getPayout falls back to a null name when the reviewer row is gone', async () => {
  const payout = {
    id: PAYOUT_ID, restaurant_id: 42, currency_code: 'USD', amount_cents: 2000,
    status: 'completed', reviewed_by: REVIEWER_ID, reviewed_at: '2026-12-01T10:00:00.000Z',
  };
  const client = mockClient({ payout, reviewer: null });
  const result = await service.getPayout(client, { restaurantId: 42, userId: 'user-1', payoutId: PAYOUT_ID });
  expect(result.reviewed_by).toBe(REVIEWER_ID);
  expect(result.reviewed_by_name).toBeNull();
});

test('getPayout leaves reviewed_by_name null when the payout was never reviewed', async () => {
  const payout = {
    id: PAYOUT_ID, restaurant_id: 42, currency_code: 'USD', amount_cents: 2000,
    status: 'requested', reviewed_by: null,
  };
  const client = mockClient({ payout });
  const result = await service.getPayout(client, { restaurantId: 42, userId: 'user-1', payoutId: PAYOUT_ID });
  expect(result.reviewed_by).toBeNull();
  expect(result.reviewed_by_name).toBeNull();
  expect(client.query).not.toHaveBeenCalledWith(
    expect.stringContaining('FROM users WHERE id = ANY'),
    expect.anything(),
  );
});
