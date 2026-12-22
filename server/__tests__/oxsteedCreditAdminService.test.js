'use strict';

const { mockQuery, resetMocks } = require('./setup');
const { createSettlement, reconcileCreditLedger, verifyCreditLedgerHashes, listReconciliationRuns, transitionSettlement, reverseSettlement, transitionPartner, transitionAgreement, listAdminCustomerCreditAccounts, getAdminCustomerCreditAccount, listAdminCreditTransactions, listSettlements, getAdminCreditTransaction, listEntitlements, upsertEntitlement, bulkUpsertEntitlements, expireCreditEntitlements, expireCreditAgreements, createAgreement, listPartners, listAgreements, retryCreditNotification } = require('../services/oxsteedCreditAdminService');

beforeEach(resetMocks);

test('requeues terminal Credit notifications with operator provenance', async () => {
  const notificationId = '33333333-3333-4333-8333-333333333333';
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      id: notificationId,
      user_id: '11111111-1111-4111-8111-111111111111',
      transaction_id: '44444444-4444-4444-8444-444444444444',
      hold_id: null,
      event_type: 'transaction_posted',
      status: 'failed',
      attempts: 8,
      last_error: 'provider unavailable',
      next_attempt_at: '2026-09-13T12:00:00.000Z',
      created_at: '2026-09-13T11:00:00.000Z',
      updated_at: '2026-09-13T12:00:00.000Z',
    }] })
    .mockResolvedValueOnce({ rows: [{
      id: notificationId,
      user_id: '11111111-1111-4111-8111-111111111111',
      transaction_id: '44444444-4444-4444-8444-444444444444',
      hold_id: null,
      event_type: 'transaction_posted',
      status: 'pending',
      attempts: 0,
      last_error: null,
      next_attempt_at: '2026-09-13T12:30:00.000Z',
      created_at: '2026-09-13T11:00:00.000Z',
      updated_at: '2026-09-13T12:30:00.000Z',
    }] })
    .mockResolvedValueOnce({ rows: [] });

  const result = await retryCreditNotification({
    notificationId,
    reason: 'Provider incident resolved; retrying delivery',
    actorUserId: '22222222-2222-4222-8222-222222222222',
    correlationId: 'retry-credit-notification-test',
    requestIp: '203.0.113.10',
  });

  expect(result).toMatchObject({ replayed: false, notification: { id: notificationId, status: 'pending', attempts: 0 } });
  expect(mockQuery.mock.calls[0][0]).toContain('FOR UPDATE');
  expect(mockQuery.mock.calls[1][0]).toContain("SET status = 'pending'");
  expect(mockQuery.mock.calls[2][1][0]).toBe('credit.notification.retry_requested');
  expect(mockQuery.mock.calls[2][1]).toEqual(expect.arrayContaining([
    '22222222-2222-4222-8222-222222222222',
    '11111111-1111-4111-8111-111111111111',
    '203.0.113.10',
  ]));
});

test('lists bounded customer credit wallets with operator filters', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    total: 1,
  }] });
  mockQuery.mockResolvedValueOnce({ rows: [{
    account_id: 7001,
    customer_id: '11111111-1111-4111-8111-111111111111',
    email: 'alice@example.com',
    first_name: 'Alice',
    last_name: 'Customer',
    is_active: true,
    is_banned: false,
    currency_code: 'EUR',
    balance_cents: '12500',
    reserved_cents: '2500',
    status: 'suspended',
    ledger_version: '4',
    last_posted_at: '2026-09-12T12:00:00.000Z',
    updated_at: '2026-09-12T12:00:00.000Z',
  }] });

  const result = await listAdminCustomerCreditAccounts({ search: 'alice', currencyCode: 'EUR', status: 'suspended', limit: 10, offset: 20 });

  expect(result).toMatchObject({ total: 1, limit: 10, offset: 20, hasMore: false });
  expect(result.accounts).toEqual([expect.objectContaining({
    accountId: '7001',
    customerId: '11111111-1111-4111-8111-111111111111',
    name: 'Alice Customer',
    availableBalanceCents: 10000,
    currencyCode: 'EUR',
    status: 'suspended',
  })]);
  expect(mockQuery.mock.calls[0][0]).toContain("a.account_type = 'customer_wallet'");
  expect(mockQuery.mock.calls[0][0]).toContain('u.email ILIKE');
  expect(mockQuery.mock.calls[0][0]).toContain('a.currency_code =');
  expect(mockQuery.mock.calls[0][0]).toContain('a.status =');
  expect(mockQuery.mock.calls[0][1]).toEqual(['%alice%', 'EUR', 'suspended']);
  expect(mockQuery.mock.calls[1][0]).toContain('LIMIT $4 OFFSET $5');
  expect(mockQuery.mock.calls[1][1]).toEqual(['%alice%', 'EUR', 'suspended', 10, 20]);
});

test('lists a paginated partner directory with bounded database paging', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{ total: 26 }] })
    .mockResolvedValueOnce({ rows: [{
      partner_id: 41,
      restaurant_id: 12,
      restaurant_name: 'OxSteed Cafe',
      status: 'active',
      settlement_currency_code: 'USD',
      agreement_count: 2,
      active_agreement_count: 1,
      updated_at: '2026-09-12T12:04:00.000Z',
    }] });

  const result = await listPartners({ search: 'cafe', status: 'active', limit: 10, offset: 20, includePagination: true });

  expect(result).toMatchObject({ pagination: { limit: 10, offset: 20, total: 26, hasMore: false, nextOffset: null } });
  expect(result.partners[0]).toMatchObject({ partnerId: '41', restaurantName: 'OxSteed Cafe', status: 'active' });
  expect(mockQuery.mock.calls[0][1]).toEqual(['%cafe%', 'active']);
  expect(mockQuery.mock.calls[1][0]).toContain('LIMIT $3 OFFSET $4');
  expect(mockQuery.mock.calls[1][1]).toEqual(['%cafe%', 'active', 11, 20]);
});

test('lists a paginated agreement directory with bounded database paging', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{ total: 26 }] })
    .mockResolvedValueOnce({ rows: [{
      id: 'agreement-1',
      partner_id: 41,
      restaurant_id: 12,
      restaurant_name: 'OxSteed Cafe',
      settlement_currency_code: 'USD',
      version: 2,
      status: 'active',
      starts_at: '2026-09-01T00:00:00.000Z',
      ends_at: null,
      allowed_order_types: ['pickup'],
      allowed_categories: [],
      allowed_menu_item_ids: [],
      geography: {},
      customer_terms: 'Approved terms',
      max_transaction_cents: null,
      daily_customer_limit_cents: null,
      lifetime_customer_limit_cents: null,
      requires_customer_entitlement: false,
      metadata: {},
      created_at: '2026-09-01T00:00:00.000Z',
      updated_at: '2026-09-02T00:00:00.000Z',
    }] });

  const result = await listAgreements({ partnerId: 41, status: 'active', limit: 10, offset: 20, includePagination: true });

  expect(result).toMatchObject({ pagination: { limit: 10, offset: 20, total: 26, hasMore: false, nextOffset: null } });
  expect(result.agreements[0]).toMatchObject({ id: 'agreement-1', partnerId: '41', restaurantName: 'OxSteed Cafe', status: 'active' });
  expect(mockQuery.mock.calls[0][1]).toEqual([41, 'active']);
  expect(mockQuery.mock.calls[1][0]).toContain('LIMIT $3 OFFSET $4');
  expect(mockQuery.mock.calls[1][1]).toEqual([41, 'active', 11, 20]);
});

test('searches agreements by partner or restaurant identity', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{ total: 1 }] })
    .mockResolvedValueOnce({ rows: [{
      id: 'agreement-search-1',
      partner_id: 41,
      restaurant_id: 12,
      restaurant_name: 'OxSteed Cafe',
      settlement_currency_code: 'USD',
      version: 1,
      status: 'active',
      allowed_order_types: ['pickup'],
      allowed_categories: [],
      allowed_menu_item_ids: [],
      geography: {},
      metadata: {},
    }] });

  const result = await listAgreements({ search: 'cafe', limit: 10, includePagination: true });

  expect(result).toMatchObject({ pagination: { total: 1, limit: 10, offset: 0, hasMore: false } });
  expect(result.agreements[0]).toMatchObject({ id: 'agreement-search-1', restaurantName: 'OxSteed Cafe' });
  expect(mockQuery.mock.calls[0][0]).toContain('fr.display_name ILIKE');
  expect(mockQuery.mock.calls[0][0]).toContain('CAST(a.partner_id AS TEXT) ILIKE');
  expect(mockQuery.mock.calls[0][1]).toEqual(['%cafe%']);
  expect(mockQuery.mock.calls[1][1]).toEqual(['%cafe%', 11, 0]);
});

test('does not grant a Credit entitlement to an ineligible identity (D-2480)', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: 'agreement-1', partner_id: 41, status: 'active', partner_status: 'active', restaurant_status: 'active' }] })
    .mockResolvedValueOnce({ rows: [] });

  await expect(upsertEntitlement({
    agreementId: 'agreement-1',
    customerId: '33333333-3333-4333-8333-333333333333',
    reason: 'Partner-specific access',
    idempotencyKey: 'customer-access-1',
  })).rejects.toMatchObject({ code: 'customer_not_found', status: 404 });

  expect(mockQuery.mock.calls[1][0]).toContain("role IN ('customer','helper','helper_pro','broker')");
});

test('records the prior entitlement state when access is updated', async () => {
  const customerId = '11111111-1111-4111-8111-111111111111';
  const agreementId = 'agreement-1';
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: agreementId, partner_id: 41, status: 'active', partner_status: 'active', restaurant_status: 'active' }] })
    .mockResolvedValueOnce({ rows: [{ id: customerId }] })
    .mockResolvedValueOnce({ rows: [{ idempotency_key: 'entitlement-request-1', request_hash: 'request-hash', response_payload: null }] })
    .mockResolvedValueOnce({ rows: [{
      id: 'entitlement-1',
      customer_id: customerId,
      agreement_id: agreementId,
      status: 'active',
      starts_at: null,
      ends_at: '2026-09-30T00:00:00.000Z',
      max_transaction_cents: '2500',
      daily_limit_cents: '10000',
      metadata: { source: 'summer-program' },
      reason: 'Original partner access',
      created_by: '22222222-2222-4222-8222-222222222222',
    }] })
    .mockResolvedValueOnce({ rows: [{
      id: 'entitlement-1',
      customer_id: customerId,
      agreement_id: agreementId,
      status: 'suspended',
      starts_at: null,
      ends_at: '2026-10-31T00:00:00.000Z',
      max_transaction_cents: '5000',
      daily_limit_cents: '20000',
      metadata: { source: 'manual-review' },
      reason: 'Temporarily restricted pending review',
      created_by: '33333333-3333-4333-8333-333333333333',
    }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ idempotency_key: 'entitlement-request-1' }] });

  const result = await upsertEntitlement({
    agreementId,
    customerId,
    status: 'suspended',
    endsAt: '2026-10-31T00:00:00.000Z',
    maxTransactionCents: 5000,
    dailyLimitCents: 20000,
    reason: 'Temporarily restricted pending review',
    metadata: { source: 'manual-review' },
    actorUserId: '33333333-3333-4333-8333-333333333333',
    idempotencyKey: 'entitlement-request-1',
  });

  expect(result.entitlement).toMatchObject({ id: 'entitlement-1', status: 'suspended', maxTransactionCents: 5000 });
  expect(mockQuery.mock.calls[3][0]).toContain('FOR UPDATE');
  expect(mockQuery.mock.calls[4][0]).toContain('UPDATE oxsteed_credit_customer_entitlements');
  expect(mockQuery.mock.calls[5][1]).toEqual([
    'credit.entitlement.upserted',
    '33333333-3333-4333-8333-333333333333',
    customerId,
    41,
    'credit_entitlement',
    'entitlement-1',
    'Temporarily restricted pending review',
    null,
    JSON.stringify({
      status: 'active',
      startsAt: null,
      endsAt: '2026-09-30T00:00:00.000Z',
      maxTransactionCents: 2500,
      dailyLimitCents: 10000,
      metadata: { source: 'summer-program' },
      reason: 'Original partner access',
      createdBy: '22222222-2222-4222-8222-222222222222',
    }),
    JSON.stringify({
      status: 'suspended',
      startsAt: null,
      endsAt: '2026-10-31T00:00:00.000Z',
      maxTransactionCents: 5000,
      dailyLimitCents: 20000,
      metadata: { source: 'manual-review' },
      reason: 'Temporarily restricted pending review',
      createdBy: '33333333-3333-4333-8333-333333333333',
    }),
    JSON.stringify({}),
  ]);
});

test('rejects single customer access idempotency reuse when details change', async () => {
  const customerId = '11111111-1111-4111-8111-111111111111';
  const agreementId = 'agreement-1';
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: agreementId, partner_id: 41, status: 'active', partner_status: 'active', restaurant_status: 'active' }] })
    .mockResolvedValueOnce({ rows: [{ id: customerId }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ idempotency_key: 'entitlement-request-1', request_hash: 'different-request-hash' }] });

  await expect(upsertEntitlement({
    agreementId,
    customerId,
    status: 'active',
    reason: 'Changed access details',
    actorUserId: 'admin-1',
    idempotencyKey: 'entitlement-request-1',
  })).rejects.toMatchObject({ code: 'credit_entitlement_idempotency_conflict', status: 409 });

  expect(mockQuery.mock.calls[2][0]).toContain('oxsteed_credit_entitlement_requests');
  expect(mockQuery.mock.calls[3][0]).toContain('FROM oxsteed_credit_entitlement_requests');
  expect(mockQuery).toHaveBeenCalledTimes(4);
});

test('replays the original single customer access result after a later edit', async () => {
  const customerId = '11111111-1111-4111-8111-111111111111';
  const agreementId = 'agreement-1';
  const entitlement = {
    id: 'entitlement-1',
    customer_id: customerId,
    agreement_id: agreementId,
    status: 'active',
    starts_at: null,
    ends_at: null,
    max_transaction_cents: 2500,
    daily_limit_cents: 10000,
    metadata: { source: 'partner-program' },
    reason: 'Partner access',
    created_by: 'admin-1',
  };
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: agreementId, partner_id: 41, status: 'active', partner_status: 'active', restaurant_status: 'active' }] })
    .mockResolvedValueOnce({ rows: [{ id: customerId }] })
    .mockResolvedValueOnce({ rows: [{ idempotency_key: 'entitlement-replay-1', request_hash: 'stored-hash', response_payload: null }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [entitlement] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ idempotency_key: 'entitlement-replay-1' }] });

  const original = await upsertEntitlement({
    agreementId,
    customerId,
    maxTransactionCents: 2500,
    dailyLimitCents: 10000,
    reason: 'Partner access',
    metadata: { source: 'partner-program' },
    actorUserId: 'admin-1',
    idempotencyKey: 'entitlement-replay-1',
  });
  const requestHash = mockQuery.mock.calls[2][1][1];

  resetMocks();
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: agreementId, partner_id: 41, status: 'active', partner_status: 'active', restaurant_status: 'active' }] })
    .mockResolvedValueOnce({ rows: [{ id: customerId }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{
      idempotency_key: 'entitlement-replay-1',
      request_hash: requestHash,
      response_payload: { entitlement: original.entitlement, replayed: false },
    }] });

  const replay = await upsertEntitlement({
    agreementId,
    customerId,
    maxTransactionCents: 2500,
    dailyLimitCents: 10000,
    reason: 'Partner access',
    metadata: { source: 'partner-program' },
    actorUserId: 'admin-1',
    idempotencyKey: 'entitlement-replay-1',
  });

  expect(replay).toEqual({ entitlement: original.entitlement, replayed: true });
  expect(mockQuery).toHaveBeenCalledTimes(4);
});

test('does not activate customer access for an inactive agreement', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'agreement-suspended',
    partner_id: 41,
    status: 'suspended',
    partner_status: 'active',
    restaurant_status: 'active',
  }] });

  await expect(upsertEntitlement({
    agreementId: 'agreement-suspended',
    customerId: '11111111-1111-4111-8111-111111111111',
    status: 'active',
    reason: 'Restore partner access',
    idempotencyKey: 'inactive-agreement-access-1',
  })).rejects.toMatchObject({ code: 'credit_entitlement_agreement_not_active', status: 409 });
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('bulk-upserts customer access across multiple restaurant agreements atomically', async () => {
  const customerId = '11111111-1111-4111-8111-111111111111';
  const agreementIds = [
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  ];
  mockQuery
    .mockResolvedValueOnce({ rows: [
      { id: agreementIds[0], partner_id: 41, restaurant_id: 9, settlement_currency_code: 'USD', restaurant_name: 'OxSteed Cafe', version: 1, status: 'active', partner_status: 'active', restaurant_status: 'active' },
      { id: agreementIds[1], partner_id: 42, restaurant_id: 10, settlement_currency_code: 'USD', restaurant_name: 'OxSteed Bistro', version: 1, status: 'active', partner_status: 'active', restaurant_status: 'active' },
    ] })
    .mockResolvedValueOnce({ rows: [{ id: customerId }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ idempotency_key: 'bulk-entitlement-1', request_hash: 'request-hash', response_payload: null }] })
    .mockResolvedValueOnce({ rows: [{ id: 'entitlement-1', customer_id: customerId, agreement_id: agreementIds[0], status: 'active', starts_at: null, ends_at: null, max_transaction_cents: 2500, daily_limit_cents: 10000, metadata: {}, reason: 'Restaurant benefit', created_by: 'admin-1', created_at: '2026-09-13T10:00:00.000Z', updated_at: '2026-09-13T10:00:00.000Z' }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ id: 'entitlement-2', customer_id: customerId, agreement_id: agreementIds[1], status: 'active', starts_at: null, ends_at: null, max_transaction_cents: 2500, daily_limit_cents: 10000, metadata: {}, reason: 'Restaurant benefit', created_by: 'admin-1', created_at: '2026-09-13T10:00:00.000Z', updated_at: '2026-09-13T10:00:00.000Z' }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ idempotency_key: 'bulk-entitlement-1' }] });

  const result = await bulkUpsertEntitlements({
    agreementIds,
    customerId,
    maxTransactionCents: 2500,
    dailyLimitCents: 10000,
    reason: 'Restaurant benefit',
    actorUserId: 'admin-1',
    idempotencyKey: 'bulk-entitlement-1',
  });

  expect(result).toMatchObject({ count: 2, replayed: false });
  expect(result.entitlements).toEqual([
    expect.objectContaining({ agreementId: agreementIds[0], restaurantName: 'OxSteed Cafe', partnerId: '41' }),
    expect.objectContaining({ agreementId: agreementIds[1], restaurantName: 'OxSteed Bistro', partnerId: '42' }),
  ]);
  expect(mockQuery.mock.calls[0][0]).toContain('a.id = ANY($1::uuid[])');
  expect(mockQuery.mock.calls[2][0]).toContain('agreement_id = ANY($2::uuid[])');
  expect(mockQuery.mock.calls[3][0]).toContain('oxsteed_credit_entitlement_bulk_requests');
  expect(mockQuery.mock.calls[5][1]).toContain('credit.entitlement.bulk_upserted');
  expect(mockQuery.mock.calls[7][1]).toContain('credit.entitlement.bulk_upserted');
  expect(mockQuery.mock.calls[8][0]).toContain('response_payload');
});

test('rejects bulk entitlement limits when agreements use different settlement currencies', async () => {
  const customerId = '11111111-1111-4111-8111-111111111111';
  const agreementIds = [
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  ];
  mockQuery.mockResolvedValueOnce({ rows: [
    { id: agreementIds[0], partner_id: 41, restaurant_id: 9, settlement_currency_code: 'USD', status: 'active', partner_status: 'active', restaurant_status: 'active' },
    { id: agreementIds[1], partner_id: 42, restaurant_id: 10, settlement_currency_code: 'EUR', status: 'active', partner_status: 'active', restaurant_status: 'active' },
  ] });

  await expect(bulkUpsertEntitlements({
    agreementIds,
    customerId,
    maxTransactionCents: 2500,
    reason: 'Restaurant benefit',
    actorUserId: 'admin-1',
    idempotencyKey: 'bulk-entitlement-mixed-currency-1',
  })).rejects.toMatchObject({
    code: 'credit_entitlement_currency_mismatch',
    status: 409,
    fields: { currencies: ['USD', 'EUR'] },
  });
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('lists customer entitlements with restaurant context and bounded paging', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'entitlement-1',
    customer_id: '11111111-1111-4111-8111-111111111111',
    first_name: 'Alice',
    last_name: 'Customer',
    email: 'alice@example.com',
    agreement_id: 'agreement-1',
    partner_id: 41,
    restaurant_id: 9,
    restaurant_name: 'OxSteed Cafe',
    agreement_version: 2,
    agreement_status: 'active',
    settlement_currency_code: 'USD',
    status: 'active',
    starts_at: null,
    ends_at: null,
    max_transaction_cents: '2500',
    daily_limit_cents: '10000',
    reason: 'Partner-specific access',
    metadata: {},
    created_by: null,
    created_at: '2026-09-12T12:00:00.000Z',
    updated_at: '2026-09-12T12:00:00.000Z',
    total_count: 21,
  }] });

  const result = await listEntitlements({ search: 'alice', customerId: '11111111-1111-4111-8111-111111111111', status: 'active', limit: 10, offset: 20 });

  expect(result).toMatchObject({ total: 21, limit: 10, offset: 20, hasMore: false });
  expect(result.entitlements[0]).toMatchObject({
    customerName: 'Alice Customer',
    customerEmail: 'alice@example.com',
    restaurantName: 'OxSteed Cafe',
    agreementVersion: 2,
    currencyCode: 'USD',
    maxTransactionCents: 2500,
  });
  expect(mockQuery.mock.calls[0][0]).toContain('JOIN food_restaurants fr');
  expect(mockQuery.mock.calls[0][0]).toContain('u.email ILIKE');
  expect(mockQuery.mock.calls[0][0]).toContain("u.role IN ('customer','helper','helper_pro','broker')");
  expect(mockQuery.mock.calls[0][0]).toContain('e.customer_id = $2');
  expect(mockQuery.mock.calls[0][0]).toContain('e.status = $3');
  expect(mockQuery.mock.calls[0][1]).toEqual(['%alice%', '11111111-1111-4111-8111-111111111111', 'active', 10, 20]);
});

test('lists platform Credit transactions with safe filters and pagination', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'transaction-1',
    transaction_type: 'purchase',
    status: 'posted',
    amount_cents: '2500',
    currency_code: 'USD',
    partner_id: 41,
    agreement_id: 'agreement-1',
    reference_type: 'food_order',
    reference_id: '9001',
    description: 'Restaurant order',
    actor_type: 'customer',
    actor_user_id: '11111111-1111-4111-8111-111111111111',
    metadata: {},
    posted_at: '2026-09-12T12:00:00.000Z',
    created_at: '2026-09-12T12:00:00.000Z',
    debit_customer_id: '11111111-1111-4111-8111-111111111111',
    credit_customer_id: null,
    restaurant_name: 'OxSteed Cafe',
  }, {
    id: 'transaction-older',
    transaction_type: 'purchase',
    status: 'posted',
    amount_cents: '1000',
    currency_code: 'USD',
    partner_id: 41,
    agreement_id: 'agreement-1',
    reference_type: 'food_order',
    reference_id: '8999',
    posted_at: '2026-09-11T12:00:00.000Z',
    created_at: '2026-09-11T12:00:00.000Z',
  }] });

  const result = await listAdminCreditTransactions({ partnerId: 41, transactionType: 'purchase', status: 'posted', currencyCode: 'USD', limit: 1, offset: 2, includePagination: true });

  expect(result).toMatchObject({ pagination: { limit: 1, offset: 2, hasMore: true, nextOffset: 3 } });
  expect(result.transactions[0]).toMatchObject({ id: 'transaction-1', orderId: '9001', restaurantName: 'OxSteed Cafe' });
  expect(mockQuery.mock.calls[0][0]).toContain('t.partner_id = $1');
  expect(mockQuery.mock.calls[0][0]).toContain('t.transaction_type = $2');
  expect(mockQuery.mock.calls[0][0]).toContain('t.status = $3');
  expect(mockQuery.mock.calls[0][0]).toContain('t.currency_code = $4');
  expect(mockQuery.mock.calls[0][1]).toEqual([41, 'purchase', 'posted', 'USD', 2, 2]);
});

test('lists settlements with partner, status, and currency filters', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'settlement-1',
    partner_id: 41,
    agreement_id: 'agreement-1',
    restaurant_id: 9,
    restaurant_name: 'OxSteed Cafe',
    currency_code: 'EUR',
    period_start: '2026-09-01T00:00:00.000Z',
    period_end: '2026-09-08T00:00:00.000Z',
    gross_cents: '5000',
    refund_cents: '500',
    fee_cents: '100',
    net_cents: '4400',
    status: 'paid',
    payment_reference: 'bank-1',
    created_by: 'admin-creator',
    approved_by: 'admin-1',
    paid_at: '2026-09-09T00:00:00.000Z',
    metadata: {},
    created_at: '2026-09-08T00:00:00.000Z',
    updated_at: '2026-09-09T00:00:00.000Z',
  }] });

  const result = await listSettlements({ partnerId: 41, status: 'paid', currencyCode: 'EUR', limit: 10, offset: 20, includePagination: true });

  expect(result).toMatchObject({ pagination: { limit: 10, offset: 20, hasMore: false, nextOffset: null } });
  expect(result.settlements[0]).toMatchObject({ partnerId: '41', restaurantName: 'OxSteed Cafe', currencyCode: 'EUR', netCents: 4400, createdBy: 'admin-creator', approvedBy: 'admin-1' });
  expect(mockQuery.mock.calls[0][0]).toContain('s.partner_id = $1');
  expect(mockQuery.mock.calls[0][0]).toContain('s.status = $2');
  expect(mockQuery.mock.calls[0][0]).toContain('s.currency_code = $3');
  expect(mockQuery.mock.calls[0][1]).toEqual([41, 'paid', 'EUR', 11, 20]);
});

test('loads a complete admin Credit transaction with journal and audit context', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      id: 'transaction-1',
      transaction_type: 'purchase',
      status: 'posted',
      amount_cents: '2500',
      currency_code: 'USD',
      partner_id: 41,
      agreement_id: 'agreement-1',
      reference_type: 'food_order',
      reference_id: '9001',
      idempotency_key: 'purchase-9001',
      correlation_id: 'request-1',
      description: 'Restaurant order',
      actor_type: 'customer',
      actor_user_id: '11111111-1111-4111-8111-111111111111',
      metadata: { source: 'checkout' },
      posted_at: '2026-09-12T12:00:00.000Z',
      reversed_at: null,
      created_at: '2026-09-12T12:00:00.000Z',
      updated_at: '2026-09-12T12:00:00.000Z',
      debit_account_id: 7001,
      debit_account_type: 'customer_wallet',
      debit_customer_id: '11111111-1111-4111-8111-111111111111',
      debit_partner_id: null,
      debit_customer_email: 'alice@example.com',
      credit_account_id: 8001,
      credit_account_type: 'partner_payable',
      credit_customer_id: null,
      credit_partner_id: 41,
      credit_customer_email: null,
      restaurant_name: 'OxSteed Cafe',
    }] })
    .mockResolvedValueOnce({ rows: [{
      id: 91,
      account_id: 7001,
      entry_side: 'debit',
      amount_cents: '2500',
      balance_after_cents: '10000',
      sequence: '8',
      previous_entry_hash: 'hash-7',
      entry_hash: 'hash-8',
      metadata: {},
      created_at: '2026-09-12T12:00:00.000Z',
      account_type: 'customer_wallet',
      customer_id: '11111111-1111-4111-8111-111111111111',
      partner_id: null,
    }, {
      id: 92,
      account_id: 8001,
      entry_side: 'credit',
      amount_cents: '2500',
      balance_after_cents: '2500',
      sequence: '3',
      previous_entry_hash: null,
      entry_hash: 'hash-9',
      metadata: {},
      created_at: '2026-09-12T12:00:00.000Z',
      account_type: 'partner_payable',
      customer_id: null,
      partner_id: 41,
    }] })
    .mockResolvedValueOnce({ rows: [{
      id: 300,
      action_type: 'credit.purchase.posted',
      actor_user_id: null,
      customer_id: '11111111-1111-4111-8111-111111111111',
      partner_id: 41,
      resource_type: 'credit_transaction',
      resource_id: 'transaction-1',
      reason: 'Food order captured',
      correlation_id: 'request-1',
      before_state: null,
      after_state: { status: 'posted' },
      metadata: {},
      created_at: '2026-09-12T12:00:01.000Z',
    }] });
  mockQuery.mockResolvedValueOnce({ rows: [{ refunded_cents: '500' }] });

  const result = await getAdminCreditTransaction('transaction-1');

  expect(result.transaction).toMatchObject({
    id: 'transaction-1',
    orderId: '9001',
    restaurantName: 'OxSteed Cafe',
    refundedCents: 500,
    remainingRefundableCents: 2000,
    idempotencyKey: 'purchase-9001',
    debitAccount: { accountId: '7001', accountType: 'customer_wallet', customerEmail: 'alice@example.com' },
    creditAccount: { accountId: '8001', accountType: 'partner_payable', partnerId: '41' },
  });
  expect(result.transaction.entries).toHaveLength(2);
  expect(result.transaction.auditEvents[0]).toMatchObject({ actionType: 'credit.purchase.posted', resourceId: 'transaction-1' });
  expect(mockQuery.mock.calls[1][1]).toEqual(['transaction-1']);
  expect(mockQuery.mock.calls[2][1]).toEqual(['credit_transaction', 'transaction-1', 100, 0]);
  expect(mockQuery.mock.calls[3][1]).toEqual(['transaction-1']);
});

test('loads a customer Credit profile with multi-restaurant access and ledger context', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      account_id: 7001,
      customer_id: '11111111-1111-4111-8111-111111111111',
      email: 'alice@example.com',
      first_name: 'Alice',
      last_name: 'Customer',
      is_active: true,
      is_banned: false,
      currency_code: 'USD',
      balance_cents: '12500',
      reserved_cents: '2500',
      status: 'active',
      ledger_version: '4',
      last_posted_at: '2026-09-12T12:00:00.000Z',
      updated_at: '2026-09-12T12:00:00.000Z',
    }] })
    .mockResolvedValueOnce({ rows: [{
      id: 'transaction-1',
      transaction_type: 'purchase',
      status: 'posted',
      amount_cents: '2500',
      currency_code: 'USD',
      direction: 'debit',
      partner_id: 41,
      agreement_id: 'agreement-1',
      restaurant_name: 'OxSteed Cafe',
      reference_type: 'food_order',
      reference_id: '123',
      description: 'Lunch',
      actor_type: 'customer',
      actor_user_id: null,
      metadata: {},
      posted_at: '2026-09-12T12:00:00.000Z',
      created_at: '2026-09-12T12:00:00.000Z',
    }] })
    .mockResolvedValueOnce({ rows: [{
      id: 'hold-1',
      customer_id: '11111111-1111-4111-8111-111111111111',
      partner_id: 42,
      restaurant_id: 10,
      restaurant_name: 'OxSteed Bistro',
      agreement_id: 'agreement-2',
      amount_cents: '1000',
      currency_code: 'USD',
      status: 'active',
      purpose: 'Dinner',
      reference_type: 'food_order',
      reference_id: 'order-2',
      captured_transaction_id: null,
      capture_actor_type: null,
      captured_by: null,
      capture_reason: null,
      release_actor_type: null,
      released_by: null,
      release_reason: null,
      expires_at: '2026-09-12T12:30:00.000Z',
      captured_at: null,
      released_at: null,
      created_at: '2026-09-12T12:00:00.000Z',
      updated_at: '2026-09-12T12:00:00.000Z',
    }] })
    .mockResolvedValueOnce({ rows: [{
      id: 'entitlement-1',
      customer_id: '11111111-1111-4111-8111-111111111111',
      first_name: 'Alice',
      last_name: 'Customer',
      email: 'alice@example.com',
      agreement_id: 'agreement-1',
      partner_id: 41,
      restaurant_id: 9,
      restaurant_name: 'OxSteed Cafe',
      agreement_version: 1,
      agreement_status: 'active',
      settlement_currency_code: 'USD',
      status: 'active',
      starts_at: null,
      ends_at: null,
      max_transaction_cents: '2500',
      daily_limit_cents: '10000',
      reason: 'Customer benefit',
      metadata: {},
      created_by: null,
      created_at: '2026-09-12T12:00:00.000Z',
      updated_at: '2026-09-12T12:00:00.000Z',
    }] })
    .mockResolvedValueOnce({ rows: [{
      id: 'audit-1',
      action_type: 'credit.entitlement.upserted',
      actor_user_id: '22222222-2222-4222-8222-222222222222',
      customer_id: '11111111-1111-4111-8111-111111111111',
      partner_id: 41,
      resource_type: 'credit_entitlement',
      resource_id: 'entitlement-1',
      reason: 'Customer benefit',
      correlation_id: 'request-1',
      before_state: null,
      after_state: { status: 'active' },
      metadata: {},
      created_at: '2026-09-12T12:00:00.000Z',
    }] })
    .mockResolvedValueOnce({ rows: [{
      id: 'dispute-1',
      transaction_id: 'transaction-1',
      customer_id: '11111111-1111-4111-8111-111111111111',
      partner_id: 41,
      restaurant_name: 'OxSteed Cafe',
      status: 'in_review',
      reason_code: 'incorrect_amount',
      description: 'The posted amount does not match the order.',
      resolution: null,
      opened_by: '11111111-1111-4111-8111-111111111111',
      resolved_by: null,
      opened_at: '2026-09-12T12:30:00.000Z',
      resolved_at: null,
      updated_at: '2026-09-12T12:30:00.000Z',
    }] });

  const result = await getAdminCustomerCreditAccount({
    customerId: '11111111-1111-4111-8111-111111111111',
    currencyCode: 'USD',
  });

  expect(result.account).toMatchObject({ accountId: '7001', customerId: '11111111-1111-4111-8111-111111111111', availableBalanceCents: 10000 });
  expect(result.transactions[0]).toMatchObject({ restaurantName: 'OxSteed Cafe', direction: 'debit', status: 'posted', orderId: '123' });
  expect(result.holds[0]).toMatchObject({ restaurantName: 'OxSteed Bistro', status: 'active', amountCents: 1000, captureReason: null, releaseReason: null, actorEvidenceLegacy: false });
  expect(result.entitlements[0]).toMatchObject({ restaurantName: 'OxSteed Cafe', status: 'active' });
  expect(result.auditEvents[0]).toMatchObject({ actionType: 'credit.entitlement.upserted', customerId: '11111111-1111-4111-8111-111111111111' });
  expect(result.disputes[0]).toMatchObject({ id: 'dispute-1', status: 'in_review', reasonCode: 'incorrect_amount', restaurantName: 'OxSteed Cafe' });
  expect(mockQuery.mock.calls[0][0]).toContain("u.role IN ('customer','helper','helper_pro','broker')");
  expect(mockQuery.mock.calls[1][0]).toContain('t.debit_account_id = a.id OR t.credit_account_id = a.id');
  expect(mockQuery.mock.calls[1][0]).toContain('t.description, t.reason, t.actor_type');
  expect(mockQuery.mock.calls[2][0]).toContain('h.account_id = $1');
  expect(mockQuery.mock.calls[2][0]).toContain('h.capture_actor_type');
  expect(mockQuery.mock.calls[2][0]).toContain('h.actor_evidence_legacy');
  expect(mockQuery.mock.calls[3][0]).toContain('e.customer_id = $1');
  expect(mockQuery.mock.calls[4][0]).toContain('customer_id = $1');
  expect(mockQuery.mock.calls[5][0]).toContain('d.customer_id = $1');
});

test('requires idempotency for agreement creation', async () => {
  await expect(createAgreement({
    partnerId: 41,
    startsAt: '2026-09-12T00:00:00.000Z',
  })).rejects.toMatchObject({ code: 'credit_idempotency_key_required', status: 400 });
  expect(mockQuery).not.toHaveBeenCalled();
});

test('does not create new agreements for terminated partners', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ id: 41, status: 'terminated' }] });

  await expect(createAgreement({
    partnerId: 41,
    startsAt: '2026-09-12T00:00:00.000Z',
    reason: 'Attempted reactivation review',
    idempotencyKey: 'credit-agreement-terminated-1',
  })).rejects.toMatchObject({ code: 'credit_partner_terminated', status: 409 });

  expect(mockQuery).toHaveBeenCalledTimes(2);
});

test('requires an administrator identity for a real agreement transition', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'agreement-1',
    partner_id: 41,
    partner_status: 'active',
    restaurant_id: 9,
    restaurant_name: 'OxSteed Cafe',
    status: 'pending_approval',
  }] });

  await expect(transitionAgreement({
    agreementId: 'agreement-1',
    targetStatus: 'draft',
    reason: 'Return for edits',
  })).rejects.toMatchObject({ code: 'credit_agreement_actor_required', status: 400 });
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('rejects stale partner and agreement transitions before writes', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 41,
    restaurant_id: 9,
    restaurant_name: 'OxSteed Cafe',
    restaurant_status: 'active',
    status: 'active',
    settlement_currency_code: 'USD',
  }] });

  await expect(transitionPartner({
    partnerId: 41,
    targetStatus: 'suspended',
    expectedStatus: 'pending',
    actorUserId: 'admin-1',
    reason: 'Operational review',
  })).rejects.toMatchObject({ code: 'credit_partner_state_conflict', status: 409, fields: { currentStatus: 'active', expectedStatus: 'pending' } });
  expect(mockQuery).toHaveBeenCalledTimes(1);

  resetMocks();
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'agreement-1',
    partner_id: 41,
    partner_status: 'active',
    restaurant_id: 9,
    restaurant_name: 'OxSteed Cafe',
    status: 'active',
  }] });
  await expect(transitionAgreement({
    agreementId: 'agreement-1',
    targetStatus: 'suspended',
    expectedStatus: 'pending_approval',
    actorUserId: 'admin-1',
    reason: 'Agreement review',
  })).rejects.toMatchObject({ code: 'credit_agreement_state_conflict', status: 409, fields: { currentStatus: 'active', expectedStatus: 'pending_approval' } });
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('marks ended customer entitlements expired and records the transition', async () => {
  const customerId = '11111111-1111-4111-8111-111111111111';
  const endedAt = new Date('2026-09-12T00:00:00.000Z');
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      id: 'entitlement-1',
      customer_id: customerId,
      partner_id: 41,
      agreement_id: 'agreement-1',
      status: 'active',
      starts_at: null,
      ends_at: endedAt,
      max_transaction_cents: null,
      daily_limit_cents: null,
      metadata: {},
      reason: 'Summer program',
      created_by: null,
      created_at: endedAt,
      updated_at: endedAt,
    }] })
    .mockResolvedValueOnce({ rows: [{
      id: 'entitlement-1',
      customer_id: customerId,
      partner_id: 41,
      agreement_id: 'agreement-1',
      status: 'expired',
      starts_at: null,
      ends_at: endedAt,
      max_transaction_cents: null,
      daily_limit_cents: null,
      metadata: {},
      reason: 'Summer program',
      created_by: null,
      created_at: endedAt,
      updated_at: new Date('2026-09-13T00:00:00.000Z'),
    }] })
    .mockResolvedValueOnce({ rows: [] });

  const result = await expireCreditEntitlements({ now: new Date('2026-09-13T00:00:00.000Z'), limit: 10 });

  expect(result).toMatchObject({ count: 1, expired: [{ id: 'entitlement-1', status: 'expired', customerId }] });
  expect(mockQuery.mock.calls[0][0]).toContain("e.status IN ('active', 'suspended')");
  expect(mockQuery.mock.calls[0][0]).toContain('FOR UPDATE SKIP LOCKED');
  expect(mockQuery.mock.calls[1][0]).toContain("SET status = 'expired'");
  expect(mockQuery.mock.calls[2][1]).toEqual([
    'credit.entitlement.expired',
    null,
    customerId,
    41,
    'credit_entitlement',
    'entitlement-1',
    'Entitlement validity window ended',
    null,
    JSON.stringify({ status: 'active', endsAt: endedAt }),
    JSON.stringify({ status: 'expired', endsAt: endedAt }),
    JSON.stringify({}),
  ]);
});

test('marks ended agreements expired and records the transition', async () => {
  const endedAt = new Date('2026-09-12T00:00:00.000Z');
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      id: 'agreement-1',
      partner_id: 41,
      restaurant_id: 9,
      restaurant_name: 'OxSteed Cafe',
      settlement_currency_code: 'USD',
      version: 2,
      status: 'active',
      starts_at: new Date('2026-09-01T00:00:00.000Z'),
      ends_at: endedAt,
      allowed_order_types: ['pickup'],
      allowed_categories: [],
      allowed_menu_item_ids: [],
      geography: {},
      customer_terms: 'Summer program',
      max_transaction_cents: null,
      daily_customer_limit_cents: null,
      lifetime_customer_limit_cents: null,
      metadata: {},
      created_by: null,
      approved_by: null,
      created_at: new Date('2026-09-01T00:00:00.000Z'),
      updated_at: endedAt,
    }] })
    .mockResolvedValueOnce({ rows: [{
      id: 'agreement-1',
      partner_id: 41,
      version: 2,
      status: 'expired',
      starts_at: new Date('2026-09-01T00:00:00.000Z'),
      ends_at: endedAt,
      allowed_order_types: ['pickup'],
      allowed_categories: [],
      allowed_menu_item_ids: [],
      geography: {},
      customer_terms: 'Summer program',
      max_transaction_cents: null,
      daily_customer_limit_cents: null,
      lifetime_customer_limit_cents: null,
      metadata: {},
      created_by: null,
      approved_by: null,
      created_at: new Date('2026-09-01T00:00:00.000Z'),
      updated_at: new Date('2026-09-13T00:00:00.000Z'),
    }] })
    .mockResolvedValueOnce({ rows: [] });

  const result = await expireCreditAgreements({ now: new Date('2026-09-13T00:00:00.000Z'), limit: 10 });

  expect(result).toMatchObject({ count: 1, expired: [{ id: 'agreement-1', status: 'expired', restaurantName: 'OxSteed Cafe' }] });
  expect(mockQuery.mock.calls[0][0]).toContain("a.status IN ('active', 'suspended')");
  expect(mockQuery.mock.calls[0][0]).toContain('FOR UPDATE SKIP LOCKED');
  expect(mockQuery.mock.calls[1][0]).toContain("SET status = 'expired'");
  expect(mockQuery.mock.calls[2][1]).toEqual([
    'credit.agreement.expired',
    null,
    null,
    41,
    'credit_agreement',
    'agreement-1',
    'Agreement validity window ended',
    null,
    JSON.stringify({ status: 'active', endsAt: endedAt }),
    JSON.stringify({ status: 'expired', endsAt: endedAt }),
    JSON.stringify({}),
  ]);
});

test('requires a reason for manual Credit reconciliation', async () => {
  await expect(reconcileCreditLedger({
    currencyCode: 'USD',
    periodStart: '2026-09-11T00:00:00.000Z',
    periodEnd: '2026-09-12T00:00:00.000Z',
    actorUserId: '22222222-2222-4222-8222-222222222222',
  })).rejects.toMatchObject({ code: 'credit_audit_reason_required', status: 400 });

  expect(mockQuery).not.toHaveBeenCalled();
});

test('reconciliation uses the same posted-transaction currency invariant as verification', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      account_balance_cents: '1000',
      journal_balance_cents: '1000',
      difference_cents: '0',
      account_count: 1,
      entry_count: 2,
    }] })
    .mockResolvedValueOnce({ rows: [] }) // Phase 7: reservation divergence scan (none)
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{
      id: 'run-1',
      currency_code: 'USD',
      period_start: '2026-09-11T00:00:00.000Z',
      period_end: '2026-09-12T00:00:00.000Z',
      status: 'balanced',
      account_balance_cents: '1000',
      journal_balance_cents: '1000',
      difference_cents: '0',
      account_count: 1,
      entry_count: 2,
      completed_at: '2026-09-12T02:00:00.000Z',
    }] })
    .mockResolvedValueOnce({ rows: [] });

  const result = await reconcileCreditLedger({
    currencyCode: 'USD',
    periodStart: '2026-09-11T00:00:00.000Z',
    periodEnd: '2026-09-12T00:00:00.000Z',
    actorUserId: null,
    correlationId: 'reconciliation-request-1',
  });

  expect(result.run).toMatchObject({ status: 'balanced', scope: 'all_time_ledger' });
  expect(mockQuery.mock.calls[0][0]).toContain('FROM oxsteed_credit_transaction_entries e');
  expect(mockQuery.mock.calls[0][0]).toContain('e.entry_side');
  expect(mockQuery.mock.calls[0][0]).toContain('e.amount_cents');
  expect(mockQuery.mock.calls[0][0]).toContain('GROUP BY e.account_id');
  expect(mockQuery.mock.calls[0][0]).toContain('JOIN oxsteed_credit_transactions');
  expect(mockQuery.mock.calls[0][0]).toContain("t.status = 'posted'");
  expect(mockQuery.mock.calls[0][0]).toContain("t.currency_code = $1");
  expect(mockQuery.mock.calls[0][1]).toEqual(['USD']);
  // Phase 7: call index 5 is the audit insert (a reservation-divergence scan
  // now runs as call 1, shifting later indices by one).
  expect(mockQuery.mock.calls[5][0]).toContain('correlation_id');
  expect(mockQuery.mock.calls[5][1][7]).toBe('reconciliation-request-1');
});

test('reconciliation hash verification detects a tampered entry', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      id: 1,
      transaction_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      account_id: 7001,
      entry_side: 'credit',
      amount_cents: '100',
      balance_after_cents: '100',
      sequence: '1',
      previous_entry_hash: null,
      entry_hash: 'tampered',
      metadata: {},
      transaction_type: 'load',
      currency_code: 'USD',
    }] })
    .mockResolvedValueOnce({ rows: [{ id: 7001, ledger_version: '1', last_entry_hash: 'tampered' }] });

  const result = await verifyCreditLedgerHashes({ query: (...args) => mockQuery(...args) }, 'USD');

  expect(result).toEqual({ invalidEntryHashes: 1, invalidHashChains: 0, invalidAccountHashHeads: 0 });
});

test('lists bounded reconciliation history with currency and status filters', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'run-2',
    currency_code: 'USD',
    period_start: '2026-09-12T00:00:00.000Z',
    period_end: '2026-09-13T00:00:00.000Z',
    status: 'difference',
    account_balance_cents: '1000',
    journal_balance_cents: '900',
    difference_cents: '100',
    account_count: 2,
    entry_count: 4,
    completed_by: '22222222-2222-4222-8222-222222222222',
    started_at: '2026-09-13T01:00:00.000Z',
    completed_at: '2026-09-13T01:00:02.000Z',
    metadata: { scope: 'all_time_ledger' },
  }, {
    id: 'run-older',
    currency_code: 'USD',
    period_start: '2026-09-11T00:00:00.000Z',
    period_end: '2026-09-12T00:00:00.000Z',
    status: 'difference',
    account_balance_cents: '900',
    journal_balance_cents: '800',
    difference_cents: '100',
    account_count: 2,
    entry_count: 3,
    started_at: '2026-09-12T01:00:00.000Z',
  }] });

  const result = await listReconciliationRuns({ currencyCode: 'USD', status: 'difference', limit: 1, offset: 2 });

  expect(result.runs).toEqual([expect.objectContaining({ id: 'run-2', currencyCode: 'USD', status: 'difference', differenceCents: 100 })]);
  expect(result.pagination).toEqual({ limit: 1, offset: 2, hasMore: true, nextOffset: 3 });
  expect(mockQuery.mock.calls[0][0]).toContain('currency_code = $1');
  expect(mockQuery.mock.calls[0][0]).toContain('status = $2');
  expect(mockQuery.mock.calls[0][1]).toEqual(['USD', 'difference', 2, 2]);
});

test('serializes settlement creation per partner agreement before checking overlap', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      id: 'agreement-1',
      partner_id: 41,
      status: 'active',
      partner_status: 'active',
      restaurant_id: 9,
      restaurant_name: 'OxSteed Cafe',
      settlement_currency_code: 'USD',
      starts_at: '2026-09-01T00:00:00.000Z',
      ends_at: null,
    }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ gross_cents: '2500', refund_cents: '0', fee_cents: '0' }] })
    .mockResolvedValueOnce({ rows: [{
      id: 'settlement-1',
      partner_id: 41,
      agreement_id: 'agreement-1',
      currency_code: 'USD',
      period_start: '2026-09-01T00:00:00.000Z',
      period_end: '2026-09-02T00:00:00.000Z',
      gross_cents: '2500',
      refund_cents: '0',
      fee_cents: '0',
      net_cents: '2500',
      status: 'pending',
      payment_reference: null,
      metadata: {},
      created_at: '2026-09-02T00:00:00.000Z',
      updated_at: '2026-09-02T00:00:00.000Z',
    }] })
    .mockResolvedValueOnce({ rows: [] });

  const result = await createSettlement({
    partnerId: 41,
    agreementId: 'agreement-1',
    periodStart: '2026-09-01T00:00:00.000Z',
    periodEnd: '2026-09-02T00:00:00.000Z',
    idempotencyKey: 'settlement-1',
    reason: 'Month-end partner settlement review',
    actorUserId: 'admin-1',
  });

  expect(result.settlement.id).toBe('settlement-1');
  expect(mockQuery.mock.calls[1][0]).toContain('pg_advisory_xact_lock');
  expect(mockQuery.mock.calls[1][1]).toEqual(['oxsteed-credit-settlement:41:agreement-1']);
  expect(mockQuery.mock.calls[2][0]).toContain('s.idempotency_key');
  expect(mockQuery.mock.calls[3][0]).toContain('period_start < $4');
  expect(mockQuery.mock.calls[4][0]).toContain('COALESCE(t.posted_at, t.created_at) >= $3');
  expect(mockQuery.mock.calls[4][0]).toContain('COALESCE(t.posted_at, t.created_at) < $4');
  expect(mockQuery.mock.calls[4][0]).toContain("t.currency_code = $5");
  expect(mockQuery.mock.calls[4][1]).toEqual([41, 'agreement-1', new Date('2026-09-01T00:00:00.000Z'), new Date('2026-09-02T00:00:00.000Z'), 'USD']);
});

test('rejects a settlement period outside the agreement dates', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'agreement-1',
    partner_id: 41,
    status: 'active',
    partner_status: 'active',
    restaurant_id: 9,
    restaurant_name: 'OxSteed Cafe',
    settlement_currency_code: 'USD',
    starts_at: '2026-09-02T00:00:00.000Z',
    ends_at: '2026-09-03T00:00:00.000Z',
  }] });
  mockQuery.mockResolvedValueOnce({ rows: [] });

  await expect(createSettlement({
    partnerId: 41,
    agreementId: 'agreement-1',
    periodStart: '2026-09-01T00:00:00.000Z',
    periodEnd: '2026-09-02T00:00:00.000Z',
    idempotencyKey: 'settlement-outside-agreement',
    reason: 'Settlement period review',
  })).rejects.toMatchObject({ code: 'credit_settlement_period_outside_agreement' });
  expect(mockQuery).toHaveBeenCalledTimes(3);
});

test('does not settle a draft agreement', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'agreement-draft',
    partner_id: 41,
    status: 'draft',
    partner_status: 'active',
    restaurant_id: 9,
    restaurant_name: 'OxSteed Cafe',
    settlement_currency_code: 'USD',
    starts_at: '2026-09-01T00:00:00.000Z',
    ends_at: null,
  }] });
  mockQuery.mockResolvedValueOnce({ rows: [] });

  await expect(createSettlement({
    partnerId: 41,
    agreementId: 'agreement-draft',
    periodStart: '2026-09-01T00:00:00.000Z',
    periodEnd: '2026-09-02T00:00:00.000Z',
    idempotencyKey: 'settlement-draft-agreement',
    reason: 'Settlement period review',
  })).rejects.toMatchObject({ code: 'credit_agreement_not_settlementable' });
  expect(mockQuery).toHaveBeenCalledTimes(3);
});

test('rejects settlement idempotency reuse for a different period', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      id: 'agreement-1',
      partner_id: 41,
      partner_status: 'active',
      restaurant_id: 9,
      restaurant_name: 'OxSteed Cafe',
      settlement_currency_code: 'USD',
    }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{
      id: 'settlement-existing',
      partner_id: 41,
      agreement_id: 'agreement-1',
      period_start: '2026-09-01T00:00:00.000Z',
      period_end: '2026-09-02T00:00:00.000Z',
    }] });

  await expect(createSettlement({
    partnerId: 41,
    agreementId: 'agreement-1',
    periodStart: '2026-09-02T00:00:00.000Z',
    periodEnd: '2026-09-03T00:00:00.000Z',
    idempotencyKey: 'settlement-existing-key',
  })).rejects.toMatchObject({ code: 'credit_settlement_idempotency_conflict' });
});

test('rejects settlement idempotency reuse when creation evidence changes', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      id: 'agreement-1',
      partner_id: 41,
      partner_status: 'active',
      restaurant_id: 9,
      restaurant_name: 'OxSteed Cafe',
      settlement_currency_code: 'USD',
    }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{
      id: 'settlement-existing',
      partner_id: 41,
      agreement_id: 'agreement-1',
      currency_code: 'USD',
      period_start: '2026-09-01T00:00:00.000Z',
      period_end: '2026-09-02T00:00:00.000Z',
      creation_reason: 'Original settlement review',
      creation_request_hash: 'a'.repeat(64),
      payment_reference: 'bank-1',
      metadata: { source: 'bank' },
    }] });

  await expect(createSettlement({
    partnerId: 41,
    agreementId: 'agreement-1',
    periodStart: '2026-09-01T00:00:00.000Z',
    periodEnd: '2026-09-02T00:00:00.000Z',
    idempotencyKey: 'settlement-existing-key',
    paymentReference: 'bank-2',
    reason: 'Original settlement review',
    metadata: { source: 'bank' },
  })).rejects.toMatchObject({ code: 'credit_settlement_idempotency_conflict' });
  expect(mockQuery).toHaveBeenCalledTimes(3);
});

test('replays an existing settlement after the partner is terminated', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      id: 'agreement-1',
      partner_id: 41,
      partner_status: 'terminated',
      restaurant_id: 9,
      restaurant_name: 'OxSteed Cafe',
      settlement_currency_code: 'USD',
    }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{
      id: 'settlement-existing',
      partner_id: 41,
      agreement_id: 'agreement-1',
      currency_code: 'USD',
      period_start: '2026-09-01T00:00:00.000Z',
      period_end: '2026-09-02T00:00:00.000Z',
      status: 'paid',
      gross_cents: '2500',
      refund_cents: '0',
      fee_cents: '0',
      net_cents: '2500',
      payment_reference: 'bank-1',
      metadata: {},
    }] });

  const result = await createSettlement({
    partnerId: 41,
    agreementId: 'agreement-1',
    periodStart: '2026-09-01T00:00:00.000Z',
    periodEnd: '2026-09-02T00:00:00.000Z',
    idempotencyKey: 'settlement-existing-key',
  });

  expect(result.replayed).toBe(true);
  expect(result.settlement.id).toBe('settlement-existing');
});

test('rejects settlement periods that end in the future', async () => {
  await expect(createSettlement({
    partnerId: 41,
    agreementId: 'agreement-1',
    periodStart: '2099-09-01T00:00:00.000Z',
    periodEnd: '2099-09-02T00:00:00.000Z',
    idempotencyKey: 'settlement-future-key',
  })).rejects.toMatchObject({ code: 'credit_settlement_period_future' });
  expect(mockQuery).not.toHaveBeenCalled();
});

test('requires a payment reference before paying a non-zero settlement', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'settlement-approved',
    partner_id: 41,
    partner_status: 'active',
    restaurant_id: 9,
    restaurant_name: 'OxSteed Cafe',
    currency_code: 'USD',
    net_cents: '2500',
    status: 'approved',
    payment_reference: null,
  }] });

  await expect(transitionSettlement({
    settlementId: 'settlement-approved',
    targetStatus: 'paid',
    actorUserId: 'admin-1',
    reason: 'Payment review completed',
  })).rejects.toMatchObject({ code: 'credit_settlement_payment_reference_required' });
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('rejects a stale settlement transition before any payment or audit write', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'settlement-stale',
    partner_id: 41,
    partner_status: 'active',
    restaurant_id: 9,
    restaurant_name: 'OxSteed Cafe',
    currency_code: 'USD',
    net_cents: '2500',
    status: 'approved',
    payment_reference: 'bank-1',
  }] });

  await expect(transitionSettlement({
    settlementId: 'settlement-stale',
    targetStatus: 'paid',
    expectedStatus: 'pending',
    actorUserId: 'admin-1',
    reason: 'Payment review completed',
    paymentReference: 'bank-1',
  })).rejects.toMatchObject({ code: 'credit_settlement_state_conflict', status: 409, fields: { currentStatus: 'approved', expectedStatus: 'pending' } });
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('requires approval evidence before paying a settlement', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'settlement-without-approval',
    partner_id: 41,
    partner_status: 'active',
    restaurant_id: 9,
    restaurant_name: 'OxSteed Cafe',
    currency_code: 'USD',
    net_cents: '2500',
    status: 'approved',
    approved_by: null,
    payment_reference: 'bank-1',
  }] });

  await expect(transitionSettlement({
    settlementId: 'settlement-without-approval',
    targetStatus: 'paid',
    actorUserId: 'admin-1',
    reason: 'Payment review completed',
  })).rejects.toMatchObject({ code: 'credit_settlement_approval_required', status: 409 });
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('does not let a paid settlement change its payment reference on replay', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'settlement-paid',
    partner_id: 41,
    partner_status: 'active',
    restaurant_id: 9,
    restaurant_name: 'OxSteed Cafe',
    currency_code: 'USD',
    net_cents: '2500',
    status: 'paid',
    payment_reference: 'bank-1',
  }] });

  await expect(transitionSettlement({
    settlementId: 'settlement-paid',
    targetStatus: 'paid',
    paymentReference: 'bank-2',
  })).rejects.toMatchObject({ code: 'credit_settlement_payment_reference_conflict', status: 409 });
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('requires recovery evidence before reversing a paid settlement', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'settlement-paid',
    partner_id: 41,
    restaurant_id: 9,
    restaurant_name: 'OxSteed Cafe',
    currency_code: 'USD',
    net_cents: '2500',
    status: 'paid',
  }] });

  await expect(reverseSettlement({
    settlementId: 'settlement-paid',
    idempotencyKey: 'settlement-reversal-key',
    actorUserId: 'admin-1',
    reason: 'Bank payout returned for correction',
  })).rejects.toMatchObject({ code: 'credit_settlement_recovery_reference_required', status: 400 });
  expect(mockQuery).not.toHaveBeenCalled();
});

test('reverses a paid settlement with a compensating journal transaction', async () => {
  const settlement = {
    id: 'settlement-paid',
    partner_id: 41,
    agreement_id: 'agreement-1',
    restaurant_id: 9,
    restaurant_name: 'OxSteed Cafe',
    currency_code: 'USD',
    net_cents: '2500',
    status: 'paid',
    payment_reference: 'bank-1',
  };
  const partnerAccount = { id: 700, account_type: 'partner_payable', partner_id: 41, currency_code: 'USD', balance_cents: '5000', reserved_cents: '0', status: 'active', ledger_version: '2', last_entry_hash: 'partner-hash' };
  const treasuryAccount = { id: 900, account_type: 'platform_treasury', currency_code: 'USD', balance_cents: '10000', reserved_cents: '0', status: 'active', ledger_version: '3', last_entry_hash: 'treasury-hash' };
  const originalPayment = { id: 'settlement-payment-tx', transaction_type: 'settlement', status: 'posted', debit_account_id: 700, credit_account_id: 900, amount_cents: '2500', currency_code: 'USD', partner_id: 41, agreement_id: 'agreement-1', reference_type: 'credit_settlement', reference_id: 'settlement-paid' };
  const reversalTransaction = { id: 'settlement-reversal-tx', transaction_type: 'settlement_reversal', status: 'posted', debit_account_id: 900, credit_account_id: 700, amount_cents: '2500', currency_code: 'USD', partner_id: 41, agreement_id: 'agreement-1', idempotency_key: 'settlement-reversal-key', reference_type: 'credit_settlement', reference_id: 'settlement-paid', description: 'OxSteed Credit settlement reversal', reason: 'Bank payout returned for correction', actor_type: 'admin', actor_user_id: 'admin-1', metadata: { settlementId: 'settlement-paid', originalTransactionId: 'settlement-payment-tx', recoveryReference: 'return-123' }, posted_at: '2026-09-14T12:00:00.000Z', created_at: '2026-09-14T12:00:00.000Z' };
  let entryId = 1;
  mockQuery.mockImplementation(async (sql, params = []) => {
    if (sql.includes('FROM oxsteed_credit_settlements s') && sql.includes('WHERE s.id = $1')) return { rows: [settlement] };
    if (sql.includes('FROM oxsteed_credit_settlement_reversals')) return { rows: [] };
    if (sql.includes('FROM oxsteed_credit_transactions') && params[0] === 'settlement-reversal-key') return { rows: [] };
    if (sql.includes('FROM oxsteed_credit_transactions') && params[0] === 'credit-settlement:settlement-paid') return { rows: [originalPayment] };
    if (sql.includes('INSERT INTO oxsteed_credit_accounts')) return { rows: [] };
    if (sql.includes('FROM oxsteed_credit_accounts a') && params[0] === 'partner_payable') return { rows: [partnerAccount] };
    if (sql.includes('FROM oxsteed_credit_accounts a') && params[0] === 'platform_treasury') return { rows: [treasuryAccount] };
    if (sql.includes('WHERE id = ANY')) return { rows: [partnerAccount, treasuryAccount] };
    if (sql.includes('INSERT INTO oxsteed_credit_transactions')) return { rows: [reversalTransaction] };
    if (sql.includes('UPDATE oxsteed_credit_accounts')) return { rows: [params[3] === 700 ? partnerAccount : treasuryAccount] };
    if (sql.includes('INSERT INTO oxsteed_credit_transaction_entries')) return { rows: [{ id: entryId++, account_id: params[1], entry_side: params[2], amount_cents: params[3], balance_after_cents: params[4], sequence: params[5], previous_entry_hash: params[6], entry_hash: `entry-${entryId}`, created_at: '2026-09-14T12:00:00.000Z' }] };
    if (sql.includes('INSERT INTO oxsteed_credit_settlement_reversals')) return { rows: [{ id: 'reversal-1', settlement_id: 'settlement-paid', transaction_id: 'settlement-reversal-tx', idempotency_key: 'settlement-reversal-key', recovery_reference: 'return-123', reason: 'Bank payout returned for correction', actor_user_id: 'admin-1', created_at: '2026-09-14T12:00:00.000Z' }] };
    if (sql.includes('UPDATE oxsteed_credit_settlements')) return { rows: [{ ...settlement, status: 'reversed' }] };
    if (sql.includes('INSERT INTO oxsteed_credit_audit_events')) return { rows: [] };
    return { rows: [] };
  });

  const result = await reverseSettlement({
    settlementId: 'settlement-paid',
    idempotencyKey: 'settlement-reversal-key',
    actorUserId: 'admin-1',
    reason: 'Bank payout returned for correction',
    recoveryReference: 'return-123',
  });

  expect(result).toMatchObject({ replayed: false, settlement: { status: 'reversed' }, reversal: { settlementId: 'settlement-paid', transactionId: 'settlement-reversal-tx' } });
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes("transaction_type: 'settlement_reversal'"))).toBe(false);
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes("transaction_type, status"))).toBe(true);
});

// ADM-043: the journal reversal must respect the Stripe payout state.
// Reversing while a transfer is in flight, or after it completed, would
// credit partner_payable for funds that are gone or moving.
test('refuses to reverse a settlement while its Stripe payout is in flight', async () => {
  mockQuery.mockImplementation(async (sql) => {
    if (sql.includes('FROM oxsteed_credit_settlements s') && sql.includes('WHERE s.id = $1')) {
      return { rows: [{ id: 'settlement-paid', partner_id: 41, restaurant_id: 9, restaurant_name: 'OxSteed Cafe', currency_code: 'USD', net_cents: '2500', status: 'paid', payout_status: 'initiated' }] };
    }
    if (sql.includes('FROM oxsteed_credit_settlement_reversals')) return { rows: [] };
    return { rows: [] };
  });

  await expect(reverseSettlement({
    settlementId: 'settlement-paid',
    idempotencyKey: 'reversal-inflight-key',
    actorUserId: 'admin-1',
    reason: 'Trying to reverse during payout',
    recoveryReference: 'return-123',
  })).rejects.toMatchObject({ code: 'credit_settlement_payout_in_flight', status: 409 });
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('INSERT INTO oxsteed_credit_settlement_reversals'))).toBe(false);
});

test('refuses to reverse a settlement whose Stripe payout already completed', async () => {
  mockQuery.mockImplementation(async (sql) => {
    if (sql.includes('FROM oxsteed_credit_settlements s') && sql.includes('WHERE s.id = $1')) {
      return { rows: [{ id: 'settlement-paid', partner_id: 41, restaurant_id: 9, restaurant_name: 'OxSteed Cafe', currency_code: 'USD', net_cents: '2500', status: 'paid', payout_status: 'paid' }] };
    }
    if (sql.includes('FROM oxsteed_credit_settlement_reversals')) return { rows: [] };
    return { rows: [] };
  });

  await expect(reverseSettlement({
    settlementId: 'settlement-paid',
    idempotencyKey: 'reversal-completed-key',
    actorUserId: 'admin-1',
    reason: 'Trying to reverse after payout',
    recoveryReference: 'return-123',
  })).rejects.toMatchObject({ code: 'credit_settlement_payout_completed', status: 409 });
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('INSERT INTO oxsteed_credit_settlement_reversals'))).toBe(false);
});

test('rejects a second settlement reversal with a different idempotency key', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{ id: 'settlement-paid', partner_id: 41, restaurant_id: 9, restaurant_name: 'OxSteed Cafe', currency_code: 'USD', net_cents: '2500', status: 'reversed' }] })
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({ rows: [{ id: 'reversal-1', settlement_id: 'settlement-paid', idempotency_key: 'original-reversal-key', recovery_reference: 'return-123', reason: 'Original reversal' }] });

  await expect(reverseSettlement({
    settlementId: 'settlement-paid',
    idempotencyKey: 'different-reversal-key',
    actorUserId: 'admin-1',
    reason: 'Second attempt',
    recoveryReference: 'return-456',
  })).rejects.toMatchObject({ code: 'credit_settlement_already_reversed', status: 409 });
});

test('requires an audit reason for a real settlement transition', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [{
    id: 'settlement-pending',
    partner_id: 41,
    partner_status: 'active',
    restaurant_id: 9,
    restaurant_name: 'OxSteed Cafe',
    currency_code: 'USD',
    net_cents: '0',
    status: 'pending',
    payment_reference: null,
  }] });

  await expect(transitionSettlement({
    settlementId: 'settlement-pending',
    targetStatus: 'approved',
    actorUserId: 'admin-1',
  })).rejects.toMatchObject({ code: 'credit_audit_reason_required', status: 400 });
  expect(mockQuery).toHaveBeenCalledTimes(1);
});

test('prevents two active agreements for one credit partner', async () => {
  mockQuery
    .mockResolvedValueOnce({ rows: [{
      id: 'agreement-2',
      partner_id: 41,
      partner_status: 'active',
      restaurant_id: 9,
      restaurant_name: 'OxSteed Cafe',
      status: 'pending_approval',
      starts_at: '2026-09-01T00:00:00.000Z',
      ends_at: null,
      settlement_currency_code: 'USD',
    }] })
    .mockResolvedValueOnce({ rows: [{ id: 'agreement-1' }] });

  await expect(transitionAgreement({
    agreementId: 'agreement-2',
    targetStatus: 'active',
    actorUserId: 'admin-1',
  })).rejects.toMatchObject({ code: 'credit_active_agreement_conflict', status: 409 });
  expect(mockQuery).toHaveBeenCalledTimes(2);
});

test('concurrent agreement creation loses the insert race and replays the winner (M26)', async () => {
  let capturedRequestHash = null;
  let winnerLookupCalls = 0;
  mockQuery.mockImplementation(async (text, params = []) => {
    const sql = String(text);
    if (sql.includes('INSERT INTO oxsteed_credit_partner_agreements')) {
      capturedRequestHash = params[16]; // creation_request_hash position
      return { rows: [] }; // lost the race: ON CONFLICT DO NOTHING
    }
    if (sql.includes('a.creation_idempotency_key = $1')) {
      winnerLookupCalls += 1;
      // The pre-insert replay check misses; the post-race re-read finds the winner.
      if (winnerLookupCalls === 1) return { rows: [] };
      return {
        rows: [{
          id: 'agr-race-1', partner_id: 41, version: 2, status: 'active',
          restaurant_id: 9, restaurant_name: 'OxSteed Cafe', settlement_currency_code: 'USD',
          creation_idempotency_key: 'agreement-race-1',
          creation_request_hash: capturedRequestHash,
        }],
      };
    }
    if (sql.includes('FROM oxsteed_credit_partners WHERE id')) return { rows: [{ id: 41, status: 'active' }] };
    if (sql.includes('COALESCE(MAX(version)')) return { rows: [{ next_version: 2 }] };
    return { rows: [], rowCount: 0 };
  });

  const result = await createAgreement({
    partnerId: 41,
    startsAt: '2026-09-12T00:00:00.000Z',
    reason: 'Agreement race test',
    idempotencyKey: 'agreement-race-1',
    actorUserId: '22222222-2222-4222-8222-222222222222',
  });

  expect(result.replayed).toBe(true);
  expect(result.agreement.id).toBe('agr-race-1');
  // No duplicate agreement and no audit event for the losing attempt.
  expect(mockQuery.mock.calls.filter(([sql]) => String(sql).includes('INSERT INTO oxsteed_credit_partner_agreements'))).toHaveLength(1);
  expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('credit.agreement.created'))).toBe(false);
});
