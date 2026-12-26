'use strict';

// Synthetic database and Stripe only. Reproduce a replacement attempt while
// a previously linked invoice charge may already have moved money.
const { mockQuery, resetMocks } = require('./setup');
// Keep the real transaction wrapper; its pg connection is still synthetic.
jest.unmock('../utils/transaction');
const stripe = require('stripe').__mockInstance;
const service = require('../services/businessInvoiceStripeConnectService');
const { createOrReuseInvoicePaymentIntent } = service;
const payer = { id: 'payer-fixture', email: 'fixture@example.test' };
const BASE = {
  id: 51, user_id: 'issuer-fixture', client_email: payer.email,
  status: 'partial', total: '100.00', amount_paid: '20.00', currency_code: 'USD',
  stripe_payment_intent_id: 'pi_linked_fixture', stripe_connect_account_id: 'acct_fixture',
};
function intent(overrides = {}) {
  return {
    id: BASE.stripe_payment_intent_id, client_secret: 'synthetic-client-secret',
    amount: 8000, amount_received: 0, status: 'requires_payment_method', currency: 'usd',
    transfer_data: { destination: 'acct_fixture' },
    metadata: { invoice_id: '51', payer_id: payer.id, business_invoice_payment: 'true', connect_account_id: 'acct_fixture' },
    ...overrides,
  };
}
function mockInvoice(row = BASE) {
  mockQuery.mockImplementation(async (sql) => {
    if (sql.includes('SELECT * FROM business_invoices')) return { rows: [row] };
    if (sql.includes('FROM connect_accounts')) return { rows: [{ stripe_account_id: 'acct_fixture', charges_enabled: true, payouts_enabled: true }] };
    if (sql.includes('FROM users')) return { rows: [{ id: payer.id, email: payer.email }] };
    if (sql.includes('UPDATE business_invoices')) return { rows: [{ ...row, id: row.id, status: 'paid' }] };
    return { rows: [] };
  });
}
const prepare = (row, idempotencyKey = 'fixture-idempotency') => createOrReuseInvoicePaymentIntent({ invoice: row || BASE, payerUser: payer, idempotencyKey });

beforeEach(() => {
  resetMocks();
  stripe.paymentIntents.create.mockReset();
  stripe.paymentIntents.retrieve.mockReset();
  stripe.paymentIntents.cancel = jest.fn();
  stripe.paymentIntents.create.mockImplementation(async params => intent({ id: 'pi_new_fixture', metadata: params.metadata }));
  stripe.paymentIntents.retrieve.mockImplementation(async id => {
    const [params] = stripe.paymentIntents.create.mock.calls.at(-1) || [];
    if (id === 'pi_new_fixture' && params) return intent({ id, metadata: params.metadata, amount: params.amount });
    return intent();
  });
});

test('succeeded linked intent is never replaced while invoice balance remains', async () => {
  mockInvoice();
  stripe.paymentIntents.retrieve.mockResolvedValue(intent({ status: 'succeeded', amount_received: 8000 }));
  await expect(prepare()).rejects.toMatchObject({ code: 'invoice_payment_reconciliation_required' });
  expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
  expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
});
test('unresolved retrieval or cancellation cannot lead to a replacement', async () => {
  mockInvoice();
  stripe.paymentIntents.retrieve.mockRejectedValueOnce(new Error('fixture retrieval failure'));
  await expect(prepare()).rejects.toMatchObject({ code: 'invoice_payment_reconciliation_required' });
  expect(stripe.paymentIntents.create).not.toHaveBeenCalled();

  stripe.paymentIntents.retrieve.mockResolvedValueOnce(intent({ amount: 9000 }));
  stripe.paymentIntents.cancel.mockRejectedValueOnce(new Error('fixture cancellation failure'));
  await expect(prepare()).rejects.toMatchObject({ code: 'invoice_payment_reconciliation_required' });
  expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
});

test('current locked invoice and explicit pending intent can be reused without a new provider call', async () => {
  mockInvoice();
  stripe.paymentIntents.retrieve.mockResolvedValue(intent());
  const result = await prepare({ ...BASE, amount_paid: '0.00', stripe_payment_intent_id: null });
  expect(result.reused).toBe(true);
  expect(result.paymentIntent.id).toBe(BASE.stripe_payment_intent_id);
  expect(result.balanceCents).toBe(8000);
  expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
  const lockIndex = mockQuery.mock.calls.findIndex(([sql]) => sql.includes('business_invoices') && sql.includes('FOR UPDATE'));
  expect(lockIndex).toBeGreaterThanOrEqual(0);
  expect(mockQuery.mock.invocationCallOrder[lockIndex]).toBeLessThan(stripe.paymentIntents.retrieve.mock.invocationCallOrder[0]);
  expect(mockQuery.mock.calls.some(([sql]) => sql === 'COMMIT')).toBe(true);
});

test.each(['processing', 'requires_capture', 'succeeded', 'unknown'])(
  'linked %s status blocks replacement without cancellation',
  async status => {
    mockInvoice();
    stripe.paymentIntents.retrieve.mockResolvedValue(intent({ status }));
    await expect(prepare()).rejects.toMatchObject({ code: 'invoice_payment_reconciliation_required' });
    expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
    expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
  },
);

test.each([
  ['different invoice', { metadata: { ...intent().metadata, invoice_id: '52' } }],
  ['different payer', { metadata: { ...intent().metadata, payer_id: 'other-fixture' } }],
  ['different destination', { transfer_data: { destination: 'acct_other_fixture' } }],
  ['different currency', { currency: 'eur' }],
  ['different linked ID', { id: 'pi_other_fixture' }],
])('existing intent %s is not exposed or replaced', async (_name, overrides) => {
  mockInvoice();
  stripe.paymentIntents.retrieve.mockResolvedValue(intent(overrides));
  await expect(prepare()).rejects.toMatchObject({ statusCode: 403 });
  expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
  expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
});

test('changed balance can create a new intent only after exact prior cancellation', async () => {
  mockInvoice();
  stripe.paymentIntents.retrieve.mockResolvedValueOnce(intent({ amount: 9000 }));
  stripe.paymentIntents.cancel.mockResolvedValue(intent({ status: 'canceled', amount: 9000 }));
  const result = await prepare();
  expect(result.reused).toBe(false);
  expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith(BASE.stripe_payment_intent_id, {}, expect.objectContaining({timeout:10000}));
  expect(stripe.paymentIntents.create).toHaveBeenCalledWith(expect.objectContaining({
    amount: 8000, currency: 'usd', transfer_data: { destination: 'acct_fixture' },
    metadata: expect.objectContaining({ invoice_id: '51', payer_id: payer.id }),
  }), expect.objectContaining({ idempotencyKey: expect.stringMatching(/^business-invoice-pi:v2:[0-9a-f]{64}$/) }));
  const link = mockQuery.mock.calls.find(([sql]) => sql.includes('SET stripe_payment_intent_id'));
  expect(link[1]).toEqual([51, 'pi_new_fixture', 'acct_fixture']);
});
test('confirmed canceled intent allows valid replacement; uncertain cancellation does not', async () => {
  mockInvoice();
  stripe.paymentIntents.retrieve.mockResolvedValueOnce(intent({ status: 'canceled' }));
  expect((await prepare()).paymentIntent.id).toBe('pi_new_fixture');
  stripe.paymentIntents.create.mockClear();
  stripe.paymentIntents.retrieve.mockResolvedValueOnce(intent({ amount: 7200 }));
  stripe.paymentIntents.cancel.mockResolvedValueOnce(intent({ id: 'pi_other_fixture', status: 'canceled' }));
  await expect(prepare()).rejects.toMatchObject({ code: 'invoice_payment_reconciliation_required' });
  expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
});
test('payer authorization and status are rechecked under the lock before Stripe', async () => {
  mockInvoice({ ...BASE, client_email: 'changed@example.test' });
  await expect(prepare()).rejects.toMatchObject({ code: 'invoice_not_found' });
  mockInvoice({ ...BASE, status: 'cancelled' });
  await expect(prepare()).rejects.toMatchObject({ code: 'invoice_not_payable' });
  expect(stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
  expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
});
test('a newly returned succeeded intent is not linked or canceled', async () => {
  const row = { ...BASE, stripe_payment_intent_id: null, stripe_connect_account_id: null };
  mockInvoice(row);
  stripe.paymentIntents.retrieve.mockImplementationOnce(async id => intent({
    id, status: 'succeeded', amount_received: 8000,
    metadata: stripe.paymentIntents.create.mock.calls.at(-1)[0].metadata,
  }));
  await expect(prepare(row)).rejects.toMatchObject({ code: 'invoice_payment_reconciliation_required' });
  expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('SET stripe_payment_intent_id'))).toBe(false);
});

test('lost-link retry with rotated caller key replays identical provider request and current intent', async () => {
  const row = { ...BASE, stripe_payment_intent_id: null, stripe_connect_account_id: null };
  mockInvoice(row);
  // Return a previously cached create result while database still has no link.
  const original = await prepare(row, 'device-A');
  const replay = await prepare(row, 'device-B');
  expect(replay.paymentIntent.id).toEqual(original.paymentIntent.id);
  expect(stripe.paymentIntents.create.mock.calls).toHaveLength(2);
  expect(stripe.paymentIntents.create.mock.calls[1]).toEqual(stripe.paymentIntents.create.mock.calls[0]);
  const [params, options] = stripe.paymentIntents.create.mock.calls[0];
  expect(params.metadata.idempotency_key).toMatch(/^[0-9a-f]{64}$/);
  expect(options.idempotencyKey).toMatch(/^business-invoice-pi:v2:[0-9a-f]{64}$/);
  expect(stripe.paymentIntents.retrieve).toHaveBeenCalledTimes(2);
});

test('transient database link failure preserves the exact intent for a same-generation retry', async () => {
  const row = { ...BASE, stripe_payment_intent_id: null, stripe_connect_account_id: null };
  mockInvoice(row);
  const originalQuery = mockQuery.getMockImplementation();
  mockQuery.mockImplementation(async (sql, ...args) => {
    if (sql.includes('SET stripe_payment_intent_id')) throw new Error('synthetic link failure');
    return originalQuery(sql, ...args);
  });
  await expect(prepare(row, 'device-A')).rejects.toThrow('synthetic link failure');
  expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
  mockInvoice(row);
  const result = await prepare(row, 'device-B');
  expect(result.paymentIntent.id).toBe('pi_new_fixture');
  expect(stripe.paymentIntents.create.mock.calls[1]).toEqual(stripe.paymentIntents.create.mock.calls[0]);
  expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
});

test('changed no-link scope does not generate another provider key; changed params fail closed', async () => {
  const row = { ...BASE, stripe_payment_intent_id: null, stripe_connect_account_id: null };
  mockInvoice(row);
  await prepare(row, 'device-A');
  const [oldParams, oldOptions] = stripe.paymentIntents.create.mock.calls[0];
  const changed = { ...row, amount_paid: '25.00' };
  mockInvoice(changed);
  stripe.paymentIntents.create.mockRejectedValueOnce(new Error('synthetic provider idempotency parameter mismatch'));
  mockQuery.mockClear();
  await expect(prepare(changed, 'device-B')).rejects.toMatchObject({ code: 'invoice_payment_reconciliation_required' });
  const [newParams, newOptions] = stripe.paymentIntents.create.mock.calls.at(-1);
  expect(newOptions.idempotencyKey).toBe(oldOptions.idempotencyKey);
  expect(newParams.amount).toBe(7500);
  expect(newParams.metadata.idempotency_key).not.toBe(oldParams.metadata.idempotency_key);
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('SET stripe_payment_intent_id'))).toBe(false);
  expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
});

test('only a confirmed canceled linked predecessor starts a fresh provider generation, stable across caller keys', async () => {
  const row = { ...BASE, stripe_payment_intent_id: null, stripe_connect_account_id: null };
  mockInvoice(row);
  await prepare(row, 'device-A');
  mockInvoice({ ...BASE, stripe_payment_intent_id: 'pi_canceled_fixture' });
  const prior = intent({ id: 'pi_canceled_fixture', status: 'canceled' });
  stripe.paymentIntents.retrieve.mockResolvedValueOnce(prior);
  await prepare(BASE, 'device-A');
  stripe.paymentIntents.retrieve.mockResolvedValueOnce(prior);
  await prepare(BASE, 'device-B');
  const [first, replacement, replay] = stripe.paymentIntents.create.mock.calls;
  expect(replacement[1].idempotencyKey).not.toBe(first[1].idempotencyKey);
  expect(replacement[0].metadata.idempotency_key).not.toBe(first[0].metadata.idempotency_key);
  expect(replay).toEqual(replacement);
});

test('cached create response cannot hide current succeeded state or unresolved retrieval', async () => {
  const row = { ...BASE, stripe_payment_intent_id: null, stripe_connect_account_id: null };
  mockInvoice(row);
  stripe.paymentIntents.retrieve.mockImplementationOnce(async id => intent({
    id, status: 'succeeded', amount_received: 8000,
    metadata: stripe.paymentIntents.create.mock.calls.at(-1)[0].metadata,
  }));
  await expect(prepare(row, 'device-A')).rejects.toMatchObject({ code: 'invoice_payment_reconciliation_required' });
  stripe.paymentIntents.retrieve.mockRejectedValueOnce(new Error('synthetic unresolved read'));
  await expect(prepare(row, 'device-B')).rejects.toMatchObject({ code: 'invoice_payment_reconciliation_required' });
  expect(stripe.paymentIntents.create.mock.calls[1]).toEqual(stripe.paymentIntents.create.mock.calls[0]);
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('SET stripe_payment_intent_id'))).toBe(false);
  expect(stripe.paymentIntents.cancel).not.toHaveBeenCalled();
});

test('confirmation requires linked ID and exact received balance under lock; no stale allocation', async () => {
  mockInvoice();
  const confirm = paymentIntentId => service.confirmLinkedInvoiceCardPayment({ invoiceId: 51, payerUser: payer, paymentIntentId });
  await expect(confirm('pi_other_fixture')).rejects.toMatchObject({ code: 'payment_invoice_mismatch' });
  expect(stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
  stripe.paymentIntents.retrieve.mockResolvedValueOnce(intent({ status: 'succeeded', amount_received: 0 }));
  await expect(confirm(BASE.stripe_payment_intent_id)).rejects.toMatchObject({ code: 'payment_invoice_mismatch' });
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('SET amount_paid'))).toBe(false);
  stripe.paymentIntents.retrieve.mockResolvedValueOnce(intent({ status: 'succeeded', amount_received: 8000 }));
  const result = await confirm(BASE.stripe_payment_intent_id);
  expect(result.ok).toBe(true);
  expect(mockQuery.mock.calls.find(([sql]) => sql.includes('SET amount_paid'))[1]).toEqual([100, 'paid', 51]);
});

test('paid or changed-balance invoice is not attributed to a prior charge', async () => {
  mockInvoice({ ...BASE, status: 'paid', amount_paid: '100.00' });
  await expect(service.confirmLinkedInvoiceCardPayment({ invoiceId: 51, payerUser: payer, paymentIntentId: BASE.stripe_payment_intent_id }))
    .rejects.toMatchObject({ code: 'invoice_already_paid' });
  expect(stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
  mockInvoice({ ...BASE, amount_paid: '30.00' });
  stripe.paymentIntents.retrieve.mockResolvedValue(intent({ status: 'succeeded', amount_received: 8000 }));
  await expect(service.confirmLinkedInvoiceCardPayment({ invoiceId: 51, payerUser: payer, paymentIntentId: BASE.stripe_payment_intent_id }))
    .rejects.toMatchObject({ code: 'payment_invoice_mismatch' });
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('SET amount_paid'))).toBe(false);
});

test('webhook uses current authorized payer and exact linked intent; only matching current balance can apply', async () => {
  mockInvoice();
  const client = { query: mockQuery };
  await expect(service.applyBusinessInvoicePaymentFromWebhook(client, intent({ id: 'pi_other_fixture', status: 'succeeded', amount_received: 8000 })))
    .rejects.toMatchObject({ code: 'invoice_payment_reconciliation_required' });
  mockInvoice({ ...BASE, client_email: 'changed@example.test' });
  await expect(service.applyBusinessInvoicePaymentFromWebhook(client, intent({ status: 'succeeded', amount_received: 8000 })))
    .rejects.toMatchObject({ code: 'invoice_payment_reconciliation_required' });
  mockInvoice({ ...BASE, amount_paid: '30.00' });
  await expect(service.applyBusinessInvoicePaymentFromWebhook(client, intent({ status: 'succeeded', amount_received: 8000 })))
    .rejects.toMatchObject({ code: 'payment_invoice_mismatch' });
  expect(mockQuery.mock.calls.some(([sql]) => sql.includes('SET amount_paid'))).toBe(false);
  mockInvoice();
  await expect(service.applyBusinessInvoicePaymentFromWebhook(client, intent({ status: 'succeeded', amount_received: 8000 }))).resolves.toBe(true);
  expect(mockQuery.mock.calls.find(([sql]) => sql.includes('SET amount_paid'))[1]).toEqual([100, 'paid', 51]);
});
