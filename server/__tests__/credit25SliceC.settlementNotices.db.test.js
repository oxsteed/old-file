'use strict';

/**
 * RC-21 (Slice C, item 14): a Credit partner hears when a settlement is
 * approved, paid, fails or is reversed.
 *
 * Before this fix transitionSettlement, reverseSettlement,
 * initiateSettlementPayout / confirmSettlementPayoutFromTransfer and
 * failSettlementPayoutFromTransfer sent no partner notification or email;
 * a failed payout raised only an internal incident, and the catalog type
 * oxsteed_credit_settlement_payout_failed never reached the partner.
 *
 * Repro first: each of the four transitions must produce a partner-visible
 * in-app notice (notifications row) for the partner's owner, with the
 * settlement id in data and an action_url to the partner's settlements
 * view (business hub credit tab for business partners, /food/merchant for
 * restaurant partners).
 *
 * Runs against the shared credit_statement_test DB (explicit opt-in, same
 * pattern as credit25SliceA.settlementBusinessPartner.db.test.js).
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

const mockRunSuffix = crypto.randomUUID().slice(0, 8);
const mockStripeStore = { transfers: new Map(), count: 0 };
const mockTransfersCreate = jest.fn(async (args) => {
  mockStripeStore.count += 1;
  const transfer = {
    id: `tr_test_slice_c_${mockRunSuffix}_${mockStripeStore.count}`,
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

test('settlement-notices DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('RC-21: settlement approve/pay/fail/reverse notify the partner', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const ADMIN_ID = crypto.randomUUID();
  const CUSTOMER_ID = crypto.randomUUID();
  const BUSINESS_STRIPE_ACCOUNT = `acct_business_slice_c_${runId}`;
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
  let secondSettlementId;
  let thirdSettlementId;
  let stripeTransferId;
  let restaurantId;
  let restaurantPartnerId;
  let restaurantAgreementId;
  let restaurantSettlementId;

  const {
    createSettlement,
    transitionSettlement,
    reverseSettlement,
    initiateSettlementPayout,
    failSettlementPayoutFromTransfer,
  } = require('../services/oxsteedCreditAdminService');
  const { recordPartnerFunding } = require('../services/oxsteedCreditPartnerLedgerService');
  const { postJournalTransaction, ensureAccount } = require('../services/oxsteedCreditService');
  const { withTransaction } = require('../utils/transaction');

  async function postFixturePurchase(forPartnerId, forAgreementId, amountCents, keySuffix) {
    await withTransaction(pool, async (client) => {
      const treasury = await ensureAccount(client, { accountType: 'platform_treasury', currencyCode: 'USD' });
      const wallet = await ensureAccount(client, { accountType: 'customer_wallet', customerId: CUSTOMER_ID, currencyCode: 'USD' });
      const payable = await ensureAccount(client, { accountType: 'partner_payable', partnerId: forPartnerId, currencyCode: 'USD' });
      await postJournalTransaction(client, {
        transactionType: 'load',
        debitAccountId: treasury.id,
        creditAccountId: wallet.id,
        amountCents,
        currencyCode: 'USD',
        idempotencyKey: `slice-c-load-${keySuffix}-${runId}`,
        actorType: 'admin',
        actorUserId: ADMIN_ID,
        referenceType: 'topup',
        referenceId: `topup:slice-c-${keySuffix}-${runId}`,
        reason: 'Slice C RC-21 fixture: fund customer wallet',
        description: 'Fixture wallet load for settlement notice test',
      });
      await postJournalTransaction(client, {
        transactionType: 'purchase',
        debitAccountId: wallet.id,
        creditAccountId: payable.id,
        partnerId: forPartnerId,
        agreementId: forAgreementId,
        amountCents,
        currencyCode: 'USD',
        idempotencyKey: `slice-c-purchase-${keySuffix}-${runId}`,
        actorType: 'customer',
        actorUserId: CUSTOMER_ID,
        referenceType: 'order',
        referenceId: `order:slice-c-${keySuffix}-${runId}`,
        reason: 'Slice C RC-21 fixture: customer spend at partner',
        description: 'Fixture purchase crediting the partner payable',
      });
    });
  }

  async function seedPartnerFunding(forPartnerId) {
    await pool.query(
      `INSERT INTO oxsteed_credit_sanctions_screenings (subject_type, subject_id, provider, result, payload_hash, screened_at)
       VALUES ('partner', $1, 'manual_review', 'clear', 'slice-c-test', NOW())`,
      [String(forPartnerId)],
    );
    await recordPartnerFunding({
      partnerId: forPartnerId,
      currencyCode: 'USD',
      amountCents: RESERVE_CENTS,
      direction: 'fund',
      externalReference: `slice-c-reserve-${forPartnerId}-${runId}`,
      idempotencyKey: `slice-c-reserve-${forPartnerId}-${runId}`,
      actorUserId: ADMIN_ID,
      reason: 'Slice C RC-21 fixture: fund partner reserve',
    });
  }

  async function noticesFor(userId, type) {
    const { rows } = await pool.query(
      `SELECT id, type, title, body, data, action_url FROM notifications
        WHERE user_id = $1 AND type = $2 ORDER BY created_at DESC`,
      [userId, type],
    );
    return rows;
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
    process.env.STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY || 'sk_test_slice_c';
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
      [ADMIN_ID, `slice-c-admin-${runId}@example.invalid`],
    );
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', 'Slice', 'Customer', 'customer', TRUE, TRUE, TRUE)`,
      [CUSTOMER_ID, `slice-c-customer-${runId}@example.invalid`],
    );

    const { rows: [business] } = await pool.query(
      `INSERT INTO businesses (user_id, business_name, stripe_account_id)
       VALUES ($1, $2, $3) RETURNING id`,
      [ADMIN_ID, `Slice C Business ${runId}`, BUSINESS_STRIPE_ACCOUNT],
    );
    businessId = business.id;

    await pool.query(
      `INSERT INTO business_integrations (business_id, integration_type, integration_name, is_connected, is_enabled, created_by_id)
       VALUES ($1, 'stripe', 'Stripe', TRUE, TRUE, $2)`,
      [businessId, ADMIN_ID],
    );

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

    await seedPartnerFunding(partnerId);
    await postFixturePurchase(partnerId, agreementId, NET_CENTS, 'first');

    // Restaurant partner under the same owner, for the restaurant URL.
    const { rows: [restaurant] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, status)
       VALUES ($1, $2, $3, 'active') RETURNING id`,
      [businessId, ADMIN_ID, `Slice C Restaurant ${runId}`],
    );
    restaurantId = restaurant.id;
    const { rows: [rPartner] } = await pool.query(
      `INSERT INTO oxsteed_credit_partners (restaurant_id, business_id, settlement_currency_code, status, created_by)
       VALUES ($1, NULL, 'USD', 'active', $2) RETURNING id`,
      [restaurantId, ADMIN_ID],
    );
    restaurantPartnerId = rPartner.id;
    const { rows: [rAgreement] } = await pool.query(
      `INSERT INTO oxsteed_credit_partner_agreements (partner_id, version, status, starts_at, ends_at, approved_by, created_by)
       VALUES ($1, 1, 'active', $3::timestamptz, $4::timestamptz, $2, $2) RETURNING id, starts_at <= NOW() AND ends_at > NOW() AS active_now`,
      [restaurantPartnerId, ADMIN_ID, settlementWindows[0], clock.agreementEnd],
    );
    expect(rAgreement.active_now).toBe(true);
    restaurantAgreementId = rAgreement.id;
  });

  test('approve: the business owner gets an approval notice linking to the hub credit tab', async () => {
    const { settlement } = await createSettlement({
      partnerId,
      agreementId,
      periodStart: settlementWindows[0],
      periodEnd: settlementWindows[1],
      idempotencyKey: `slice-c-settle-${runId}`,
      actorUserId: ADMIN_ID,
      reason: 'Slice C RC-21 fixture settlement',
      settlementTotals: { grossCents: NET_CENTS, refundCents: 0, feeCents: 0 },
    });
    settlementId = settlement.id;
    await transitionSettlement({
      settlementId,
      targetStatus: 'approved',
      actorUserId: ADMIN_ID,
      reason: 'Slice C RC-21 approval',
    });
    const rows = await noticesFor(ADMIN_ID, 'oxsteed_credit_settlement_approved');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].data.settlement_id).toBe(String(settlementId));
    expect(rows[0].action_url).toBe(`/business/${businessId}/workspace/credit`);
  });

  test('pay: the business owner gets a paid notice', async () => {
    const paid = await transitionSettlement({
      settlementId,
      targetStatus: 'paid',
      actorUserId: ADMIN_ID,
      reason: 'Slice C RC-21 mark paid',
      paymentReference: `bank:ref-${runId}`,
    });
    expect(paid.settlement.status).toBe('paid');
    const rows = await noticesFor(ADMIN_ID, 'oxsteed_credit_settlement_paid');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].data.settlement_id).toBe(String(settlementId));
    expect(rows[0].action_url).toBe(`/business/${businessId}/workspace/credit`);
  });

  test('reverse: the business owner gets a reversal notice', async () => {
    const { settlement } = await createSettlement({
      partnerId,
      agreementId,
      periodStart: settlementWindows[1],
      periodEnd: settlementWindows[2],
      idempotencyKey: `slice-c-settle-2-${runId}`,
      actorUserId: ADMIN_ID,
      reason: 'Slice C RC-21 reversal fixture',
      settlementTotals: { grossCents: 1000, refundCents: 0, feeCents: 0 },
    });
    secondSettlementId = settlement.id;
    await transitionSettlement({
      settlementId: secondSettlementId,
      targetStatus: 'approved',
      actorUserId: ADMIN_ID,
      reason: 'Slice C RC-21 approval',
    });
    await postFixturePurchase(partnerId, agreementId, 1000, 'second');
    await transitionSettlement({
      settlementId: secondSettlementId,
      targetStatus: 'paid',
      actorUserId: ADMIN_ID,
      reason: 'Slice C RC-21 mark paid',
      paymentReference: `bank:ref-2-${runId}`,
    });
    const { settlement: reversed } = await reverseSettlement({
      settlementId: secondSettlementId,
      idempotencyKey: `slice-c-reverse-2-${runId}`,
      actorUserId: ADMIN_ID,
      reason: 'Slice C RC-21 reversal',
      recoveryReference: `recovery-2-${runId}`,
    });
    expect(reversed.status).toBe('reversed');
    const rows = await noticesFor(ADMIN_ID, 'oxsteed_credit_settlement_reversed');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].data.settlement_id).toBe(String(secondSettlementId));
    expect(rows[0].action_url).toBe(`/business/${businessId}/workspace/credit`);
  });

  test('fail: a failed Stripe payout notifies the business owner', async () => {
    const { settlement } = await createSettlement({
      partnerId,
      agreementId,
      periodStart: settlementWindows[2],
      periodEnd: settlementWindows[3],
      idempotencyKey: `slice-c-settle-3-${runId}`,
      actorUserId: ADMIN_ID,
      reason: 'Slice C RC-21 payout-failure fixture',
      settlementTotals: { grossCents: 1000, refundCents: 0, feeCents: 0 },
    });
    thirdSettlementId = settlement.id;
    await transitionSettlement({
      settlementId: thirdSettlementId,
      targetStatus: 'approved',
      actorUserId: ADMIN_ID,
      reason: 'Slice C RC-21 approval',
    });
    const initiated = await initiateSettlementPayout({
      settlementId: thirdSettlementId,
      actorUserId: ADMIN_ID,
      idempotencyKey: `slice-c-payout-3-${runId}`,
    });
    stripeTransferId = initiated.stripeTransferId;
    expect(initiated.settlement.payoutStatus).toBe('initiated');
    const failed = await failSettlementPayoutFromTransfer(stripeTransferId, 'test transfer failure');
    expect(failed.payoutStatus).toBe('failed');
    const rows = await noticesFor(ADMIN_ID, 'oxsteed_credit_settlement_payout_failed');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].data.settlement_id).toBe(String(thirdSettlementId));
    expect(rows[0].action_url).toBe(`/business/${businessId}/workspace/credit`);
  });

  test('approve: a restaurant partner owner gets an approval notice linking to the merchant page', async () => {
    const { settlement } = await createSettlement({
      partnerId: restaurantPartnerId,
      agreementId: restaurantAgreementId,
      periodStart: settlementWindows[0],
      periodEnd: settlementWindows[1],
      idempotencyKey: `slice-c-settle-rest-${runId}`,
      actorUserId: ADMIN_ID,
      reason: 'Slice C RC-21 restaurant fixture settlement',
      settlementTotals: { grossCents: 1000, refundCents: 0, feeCents: 0 },
    });
    restaurantSettlementId = settlement.id;
    await transitionSettlement({
      settlementId: restaurantSettlementId,
      targetStatus: 'approved',
      actorUserId: ADMIN_ID,
      reason: 'Slice C RC-21 restaurant approval',
    });
    const rows = await noticesFor(ADMIN_ID, 'oxsteed_credit_settlement_approved');
    const mine = rows.filter((r) => String(r.data?.settlement_id) === String(restaurantSettlementId));
    expect(mine.length).toBeGreaterThan(0);
    expect(mine[0].action_url).toBe('/food/merchant');
  });
});
