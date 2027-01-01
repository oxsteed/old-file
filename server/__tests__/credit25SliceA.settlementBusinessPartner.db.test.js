'use strict';

/**
 * RC-17 (Slice A, item 7): a business_id Credit partner (restaurant_id NULL)
 * settles, approves and pays through the same cycle as restaurants.
 *
 * Before this fix every settlement read/approve/pay/reverse/payout query
 * inner-joined food_restaurants, so a business partner's settlements were
 * invisible to admins and 404d on every action, and the Stripe destination
 * resolved only from a restaurant. The joins are now LEFT JOINs and the
 * destination resolves from the business Connect account (then the business
 * owner's personal Connect account, then the participant's).
 *
 * Runs against the shared credit_statement_test DB (explicit opt-in, same
 * pattern as adminCreditFinanceGrants.db.test.js). Fixtures are run-scoped
 * (unique business name / idempotency keys) and left in place; synthetic
 * users are never deleted (migration 514 no-delete RULE).
 *
 * Fixture honesty: the partner payable is seeded by a posted 'purchase'
 * journal entry (platform treasury debit, standing in for a funded customer
 * wallet this fixture does not create). Everything else on the path is the
 * real code: createSettlement, transitionSettlement, recordPartnerFunding
 * (reserve), Stripe transfer (mocked at the stripe module),
 * confirmSettlementPayoutFromTransfer and reverseSettlement.
 */

jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;

const crypto = require('crypto');
const { settlementFixtureClock } = require('./helpers/settlementFixtureClock');

// Stripe is stubbed at the module level: transfers.create mints a distinct
// transfer per call and records it; retrieve returns the recorded transfer
// so the payout confirmation can verify amount, currency, destination and
// the settlement id in metadata. The id is namespaced by a per-process
// suffix so it never collides with settlements left in the shared test DB
// by earlier runs (stripe_transfer_id is globally unique).
const mockRunSuffix = crypto.randomUUID().slice(0, 8);
const mockStripeStore = { transfers: new Map(), count: 0 };
const mockTransfersCreate = jest.fn(async (args) => {
  mockStripeStore.count += 1;
  const transfer = {
    id: `tr_test_slice_a_${mockRunSuffix}_${mockStripeStore.count}`,
    amount: args.amount,
    currency: args.currency,
    destination: args.destination,
    metadata: args.metadata || {},
    status: 'paid',
  };
  mockStripeStore.transfers.set(transfer.id, transfer);
  return transfer;
});
const mockTransfersRetrieve = jest.fn(async (id) => {
  const found = mockStripeStore.transfers.get(id);
  if (!found) throw new Error(`transfer not found: ${id}`);
  return found;
});
jest.mock('stripe', () => jest.fn(() => ({
  transfers: { create: mockTransfersCreate, retrieve: mockTransfersRetrieve },
})));

jest.setTimeout(60000);

test('business-partner settlement DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('RC-17: business partner settlement cycle', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const ADMIN_ID = crypto.randomUUID();
  const CUSTOMER_ID = crypto.randomUUID();
  const BUSINESS_STRIPE_ACCOUNT = `acct_business_slice_a_${runId}`;
  const NET_CENTS = 5000;
  const RESERVE_CENTS = 100000;

  let pool;
  let railWasEnabled;
  let railRowExisted;
  let businessId;
  let partnerId;
  let agreementId;
  let settlementWindows;
  let settlementId;
  let stripeTransferId;
  let secondSettlementId;

  const {
    createSettlement,
    listSettlements,
    listPartners,
    listAgreements,
    transitionSettlement,
    reverseSettlement,
    initiateSettlementPayout,
    confirmSettlementPayoutFromTransfer,
  } = require('../services/oxsteedCreditAdminService');
  const { recordPartnerFunding } = require('../services/oxsteedCreditPartnerLedgerService');
  const { postJournalTransaction, ensureAccount } = require('../services/oxsteedCreditService');
  const { withTransaction } = require('../utils/transaction');

  // Seed the partner payable the way production does: a customer loads
  // their wallet, then spends at the partner (wallet -> partner_payable).
  // The load debits the platform treasury, which may go negative.
  async function postFixturePurchase(amountCents, keySuffix) {
    await withTransaction(pool, async (client) => {
      const treasury = await ensureAccount(client, { accountType: 'platform_treasury', currencyCode: 'USD' });
      const wallet = await ensureAccount(client, { accountType: 'customer_wallet', customerId: CUSTOMER_ID, currencyCode: 'USD' });
      const payable = await ensureAccount(client, { accountType: 'partner_payable', partnerId, currencyCode: 'USD' });
      await postJournalTransaction(client, {
        transactionType: 'load',
        debitAccountId: treasury.id,
        creditAccountId: wallet.id,
        amountCents,
        currencyCode: 'USD',
        idempotencyKey: `slice-a-load-${keySuffix}-${runId}`,
        actorType: 'admin',
        actorUserId: ADMIN_ID,
        referenceType: 'topup',
        referenceId: `topup:slice-a-${keySuffix}-${runId}`,
        reason: 'Slice A RC-17 fixture: fund customer wallet',
        description: 'Fixture wallet load for business partner spend',
      });
      await postJournalTransaction(client, {
        transactionType: 'purchase',
        debitAccountId: wallet.id,
        creditAccountId: payable.id,
        partnerId,
        agreementId,
        amountCents,
        currencyCode: 'USD',
        idempotencyKey: `slice-a-purchase-${keySuffix}-${runId}`,
        actorType: 'customer',
        actorUserId: CUSTOMER_ID,
        referenceType: 'order',
        referenceId: `order:slice-a-${keySuffix}-${runId}`,
        reason: 'Slice A RC-17 fixture: customer spend at business partner',
        description: 'Fixture purchase crediting the business partner payable',
      });
    });
  }

  // Re-enable before each test: a concurrently running suite may flip the
  // shared flag mid-run; the rail must be up when this suite's money paths
  // run. Restored to its prior state in afterAll.
  beforeEach(async () => {
    await pool.query(`UPDATE feature_flags SET is_enabled = TRUE WHERE key = 'oxsteed_credit_enabled'`);
  });

  afterAll(async () => {
    if (pool) {
      try {
        if (railRowExisted === true) {
          await pool.query(`UPDATE feature_flags SET is_enabled = $1 WHERE key = 'oxsteed_credit_enabled'`, [railWasEnabled]);
        } else if (railRowExisted === false) {
          await pool.query(`DELETE FROM feature_flags WHERE key = 'oxsteed_credit_enabled'`);
        }
      } finally {
        await pool.end();
      }
    }
  });

  beforeAll(async () => {
    process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || 'sk_test_slice_a';
    pool = require('../db');

    // Full-suite hardening: another suite sharing this DB may leave the
    // credit rail suspended (feature_flags oxsteed_credit_enabled = false),
    // and the funding/journal paths fail closed with 503
    // credit_rail_suspended. Same mechanism as
    // creditCashoutLifecycle.db.test.js: record the prior flag state,
    // enable the rail for this suite, restore it afterwards.
    const { rows: flag } = await pool.query(`SELECT is_enabled FROM feature_flags WHERE key = 'oxsteed_credit_enabled'`);
    railWasEnabled = flag[0]?.is_enabled === true;
    railRowExisted = flag.length > 0;
    await pool.query(`INSERT INTO feature_flags (key, is_enabled) SELECT 'oxsteed_credit_enabled', TRUE WHERE NOT EXISTS (SELECT 1 FROM feature_flags WHERE key = 'oxsteed_credit_enabled')`);
    await pool.query(`UPDATE feature_flags SET is_enabled = TRUE WHERE key = 'oxsteed_credit_enabled'`);

    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', 'Slice', 'Admin', 'super_admin', TRUE, TRUE, TRUE)`,
      [ADMIN_ID, `slice-a-admin-${runId}@example.invalid`],
    );
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', 'Slice', 'Customer', 'customer', TRUE, TRUE, TRUE)`,
      [CUSTOMER_ID, `slice-a-customer-${runId}@example.invalid`],
    );

    const { rows: [business] } = await pool.query(
      `INSERT INTO businesses (user_id, business_name, stripe_account_id)
       VALUES ($1, $2, $3) RETURNING id`,
      [ADMIN_ID, `Slice A Business ${runId}`, BUSINESS_STRIPE_ACCOUNT],
    );
    businessId = business.id;

    await pool.query(
      `INSERT INTO business_integrations (business_id, integration_type, integration_name, is_connected, is_enabled, created_by_id)
       VALUES ($1, 'stripe', 'Stripe', TRUE, TRUE, $2)`,
      [businessId, ADMIN_ID],
    );
    // Note: the business owner is businesses.user_id, not a business_members
    // 'owner' row (the role CHECK rejects it); the payout resolves the
    // business Connect account, so no owner membership row is needed.

    // The partner under test: a business partner, restaurant_id NULL.
    const { rows: [partner] } = await pool.query(
      `INSERT INTO oxsteed_credit_partners (restaurant_id, business_id, settlement_currency_code, status, created_by)
       VALUES (NULL, $1, 'USD', 'active', $2) RETURNING id`,
      [businessId, ADMIN_ID],
    );
    partnerId = partner.id;

    const clock = await settlementFixtureClock(pool);
    settlementWindows = clock.windows;
    const { rows: [agreement] } = await pool.query(
      `INSERT INTO oxsteed_credit_partner_agreements (partner_id, version, status, starts_at, ends_at, approved_by, created_by)
       VALUES ($1, 1, 'active', $3::timestamptz, $4::timestamptz, $2, $2) RETURNING id, starts_at <= NOW() AND ends_at > NOW() AS active_now`,
      [partnerId, ADMIN_ID, settlementWindows[0], clock.agreementEnd],
    );
    expect(agreement.active_now).toBe(true);
    agreementId = agreement.id;

    // Fresh 'clear' sanctions screening so the manual-review default
    // provider (which returns 'hit' when it has to screen) never runs.
    await pool.query(
      `INSERT INTO oxsteed_credit_sanctions_screenings (subject_type, subject_id, provider, result, payload_hash, screened_at)
       VALUES ('partner', $1, 'manual_review', 'clear', 'slice-a-test', NOW())`,
      [String(partnerId)],
    );

    // Fund the reserve through the real funding path (default USD policy:
    // floor 50000, ratio 1000bps, so a 5000-cent settlement needs 50000).
    await recordPartnerFunding({
      partnerId,
      currencyCode: 'USD',
      amountCents: RESERVE_CENTS,
      direction: 'fund',
      externalReference: `slice-a-reserve-${runId}`,
      idempotencyKey: `slice-a-reserve-${runId}`,
      actorUserId: ADMIN_ID,
      reason: 'Slice A RC-17 fixture: fund business partner reserve',
    });

    // Payable balance from a posted purchase (see postFixturePurchase).
    await postFixturePurchase(NET_CENTS, 'first');
  });

  test('the business partner is visible in the admin partners list', async () => {
    const partners = await listPartners({ limit: 250 });
    const mine = partners.find((p) => String(p.partnerId) === String(partnerId));
    expect(mine).toBeTruthy();
    expect(mine.restaurantId).toBeNull();
    expect(mine.businessId).toBe(String(businessId));
    expect(mine.businessName).toBe(`Slice A Business ${runId}`);
  });

  test('the business partner agreement is visible to the settlement form', async () => {
    const agreements = await listAgreements({ partnerId, limit: 50 });
    expect(agreements.map((a) => String(a.id))).toContain(String(agreementId));
    expect(agreements[0].businessId).toBe(String(businessId));
  });

  test('create + list: a settlement is created and listed for the business partner', async () => {
    const { settlement } = await createSettlement({
      partnerId,
      agreementId,
      periodStart: settlementWindows[0],
      periodEnd: settlementWindows[1],
      idempotencyKey: `slice-a-settle-${runId}`,
      actorUserId: ADMIN_ID,
      reason: 'Slice A RC-17 fixture settlement',
      settlementTotals: { grossCents: NET_CENTS, refundCents: 0, feeCents: 0 },
    });
    settlementId = settlement.id;
    expect(settlement.status).toBe('pending');
    expect(settlement.netCents).toBe(NET_CENTS);
    expect(settlement.businessId).toBe(String(businessId));
    expect(settlement.businessName).toBe(`Slice A Business ${runId}`);
    expect(settlement.restaurantId).toBeNull();

    const listed = await listSettlements({ partnerId, limit: 50 });
    const mine = listed.find((s) => String(s.id) === String(settlementId));
    expect(mine).toBeTruthy();
    expect(mine.businessName).toBe(`Slice A Business ${runId}`);
  });

  test('approve: a different admin approves the business settlement', async () => {
    const { settlement } = await transitionSettlement({
      settlementId,
      targetStatus: 'approved',
      actorUserId: ADMIN_ID,
      reason: 'Slice A RC-17 approval',
    });
    expect(settlement.status).toBe('approved');
    expect(settlement.approvedBy).toBe(ADMIN_ID);
    expect(settlement.businessId).toBe(String(businessId));
  });

  test('pay: the payout resolves the business Connect account and confirms paid', async () => {
    const initiated = await initiateSettlementPayout({
      settlementId,
      actorUserId: ADMIN_ID,
      idempotencyKey: `slice-a-payout-${runId}`,
    });
    stripeTransferId = initiated.stripeTransferId;
    expect(initiated.settlement.payoutStatus).toBe('initiated');
    expect(mockTransfersCreate).toHaveBeenCalledTimes(1);
    expect(mockTransfersCreate.mock.calls[0][0]).toEqual(expect.objectContaining({
      amount: NET_CENTS,
      currency: 'usd',
      destination: BUSINESS_STRIPE_ACCOUNT,
    }));
    expect(mockTransfersCreate.mock.calls[0][1]).toEqual(expect.objectContaining({
      idempotencyKey: `credit-settlement-payout:${settlementId}`,
    }));

    const confirmed = await confirmSettlementPayoutFromTransfer(stripeTransferId);
    expect(confirmed.settlement.status).toBe('paid');
    expect(confirmed.settlement.payoutStatus).toBe('paid');
    expect(confirmed.settlement.businessId).toBe(String(businessId));
  });

  test('reverse: a second business settlement can be marked paid and reversed', async () => {
    const { settlement } = await createSettlement({
      partnerId,
      agreementId,
      periodStart: settlementWindows[1],
      periodEnd: settlementWindows[2],
      idempotencyKey: `slice-a-settle-2-${runId}`,
      actorUserId: ADMIN_ID,
      reason: 'Slice A RC-17 reversal fixture',
      settlementTotals: { grossCents: 1000, refundCents: 0, feeCents: 0 },
    });
    secondSettlementId = settlement.id;
    await transitionSettlement({
      settlementId: secondSettlementId,
      targetStatus: 'approved',
      actorUserId: ADMIN_ID,
      reason: 'Slice A RC-17 approval',
    });
    // Top the payable back up: the first payout consumed the seeded 5000.
    await postFixturePurchase(1000, 'second');
    const paid = await transitionSettlement({
      settlementId: secondSettlementId,
      targetStatus: 'paid',
      actorUserId: ADMIN_ID,
      reason: 'Slice A RC-17 mark paid',
      paymentReference: `bank:ref-2-${runId}`,
    });
    expect(paid.settlement.status).toBe('paid');

    const { settlement: reversed, reversal } = await reverseSettlement({
      settlementId: secondSettlementId,
      idempotencyKey: `slice-a-reverse-2-${runId}`,
      actorUserId: ADMIN_ID,
      reason: 'Slice A RC-17 reversal',
      recoveryReference: `recovery-2-${runId}`,
    });
    expect(reversed.status).toBe('reversed');
    expect(reversal.settlementId).toBe(String(secondSettlementId));
  });
});
