'use strict';

const { mockQuery, resetMocks } = require('./setup');
const { AppError } = require('../middleware/errorHandler');
const {
  resolveInvoiceStripeConnectDestination,
  buildDestinationChargeParams,
  assertPaymentIntentMatchesInvoice,
  evaluateInvoiceCardEligibility,
  applyInvoiceCardPayment,
  createOrReuseInvoicePaymentIntent,
} = require('../services/businessInvoiceStripeConnectService');
const stripe = require('stripe').__mockInstance;

beforeEach(() => {
  resetMocks();
  delete process.env.BUSINESS_INVOICE_STRIPE_CONNECT_ENABLED;
  stripe.paymentIntents.create.mockReset();
  stripe.paymentIntents.cancel = jest.fn().mockResolvedValue({ status: 'canceled' });
});

describe('business invoice Stripe Connect', () => {
  test('resolveInvoiceStripeConnectDestination uses business Standard account when charges enabled', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{
          id: 3,
          stripe_account_id: 'acct_biz_1',
          stripe_charges_enabled: true,
          stripe_payouts_enabled: true,
          stripe_account_status: 'active',
        }],
      })
      .mockResolvedValueOnce({ rows: [] });

    const result = await resolveInvoiceStripeConnectDestination({
      business_id: 3,
      user_id: 'issuer',
    });

    expect(result.accountId).toBe('acct_biz_1');
    expect(result.source).toBe('business_standard');
    expect(result.chargesEnabled).toBe(true);
  });

  test('resolveInvoiceStripeConnectDestination fails closed when charges disabled', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({
        rows: [{
          id: 3,
          stripe_account_id: 'acct_incomplete',
          stripe_charges_enabled: false,
          stripe_payouts_enabled: false,
          stripe_account_status: 'pending',
        }],
      })
      .mockResolvedValueOnce({ rows: [] });

    const result = await resolveInvoiceStripeConnectDestination({
      business_id: 3,
    });

    expect(result.ready).toBe(false);
    expect(result.reason).toBe('charges_disabled');
  });

  test('buildDestinationChargeParams includes transfer_data destination and metadata', () => {
    const params = buildDestinationChargeParams({
      invoice: { id: 42, business_id: 1, user_id: 'u1' },
      connect: { accountId: 'acct_dest', source: 'business_standard' },
      payerUserId: 'payer-1',
      amountCents: 5000,
      currency: 'usd',
      idempotencyKey: 'key-1',
    });

    expect(params.transfer_data).toEqual({ destination: 'acct_dest' });
    expect(params.metadata.business_invoice_payment).toBe('true');
    expect(params.metadata.invoice_id).toBe('42');
    expect(params.metadata.connect_account_id).toBe('acct_dest');
  });

  test('assertPaymentIntentMatchesInvoice rejects wrong Connect destination', () => {
    expect(() => assertPaymentIntentMatchesInvoice({
      paymentIntent: {
        id: 'pi_wrong_destination',
        status: 'succeeded',
        amount: 1000,
        amount_received: 1000,
        currency: 'usd',
        transfer_data: { destination: 'acct_wrong' },
        metadata: {
          business_invoice_payment: 'true',
          invoice_id: '9',
          payer_id: 'payer',
        },
      },
      invoice: { id: 9, currency_code: 'USD' },
      payerUserId: 'payer',
      connect: { accountId: 'acct_right' },
      expectedAmountCents: 1000,
    })).toThrow(AppError);
  });

  test('evaluateInvoiceCardEligibility hides when launch flag off', async () => {
    const result = await evaluateInvoiceCardEligibility(
      {
        id: 1,
        business_id: 2,
        status: 'sent',
        total: '10.00',
        amount_paid: '0',
        currency_code: 'USD',
        client_email: 'p@example.com',
        user_id: 'issuer',
      },
      { id: 'payer', email: 'p@example.com' },
    );
    expect(result.eligible).toBe(false);
    expect(result.code).toBe('invoice_card_pay_disabled');
  });

  test('applyInvoiceCardPayment does not overpay', async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          id: 5,
          total: '100.00',
          amount_paid: '90.00',
          status: 'partial',
        }],
      })
      .mockResolvedValueOnce({
        rows: [{
          id: 5,
          total: '100.00',
          amount_paid: '100.00',
          status: 'paid',
        }],
      });

    const client = { query: mockQuery };
    const updated = await applyInvoiceCardPayment(client, { invoiceId: 5, amountDollars: 20 });
    expect(updated.status).toBe('paid');
    const updateCall = mockQuery.mock.calls[1];
    expect(updateCall[1][0]).toBe(100);
  });

  test('fails closed and cancels when Stripe returns an unusable invoice intent', async () => {
    const payer = { id: 'payer-1', email: 'payer@example.test' };
    const invoice = { id: 12, user_id: 'issuer', client_email: payer.email, status: 'sent',
      total: '25.00', amount_paid: '0', currency_code: 'USD' };
    mockQuery.mockImplementation(async sql => {
      if (sql.includes('SELECT * FROM business_invoices')) return { rows: [invoice] };
      if (sql.includes('FROM connect_accounts')) return { rows: [{
        stripe_account_id: 'acct_invoice', charges_enabled: true, payouts_enabled: true, onboarding_complete: true,
      }] };
      return { rows: [] };
    });
    stripe.paymentIntents.create.mockImplementationOnce(async params => ({
      id: 'pi_invoice_missing_secret', client_secret: null, status: 'requires_payment_method',
      amount: 2500, amount_received: 0, currency: 'usd',
      transfer_data: { destination: 'acct_invoice' },
      metadata: params.metadata,
    }));
    stripe.paymentIntents.retrieve.mockImplementationOnce(async () =>
      stripe.paymentIntents.create.mock.results[0].value);
    stripe.paymentIntents.cancel.mockResolvedValueOnce({id:'pi_invoice_missing_secret',status:'canceled',amount_received:0});

    await expect(createOrReuseInvoicePaymentIntent({
      invoice, payerUser: payer, idempotencyKey: 'invoice-key-1',
    })).rejects.toMatchObject({ code: 'invoice_payment_intent_unavailable', statusCode: 502 });

    expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith('pi_invoice_missing_secret', {}, expect.objectContaining({timeout:10000}));
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE business_invoices/.test(sql))).toBe(false);
  });
});
