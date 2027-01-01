'use strict';

/**
 * BO-15 (Slice C, item 15): a business owner can see the Credit they
 * accepted, its settlements and payouts, and Credit is included in
 * payout reconciliation.
 *
 * Before this fix there was no business-scoped Credit revenue read: the
 * hub credit tab covered only funding member Credit, no screen listed
 * Credit received, settlements, payouts or participant status for a
 * business, and payout reconciliation matched only Stripe-paid invoices
 * and appointments (business_payout_deposit_items.source CHECK allowed
 * only 'invoice'/'appointment').
 *
 * Repro first:
 *  1. listBusinessCreditRevenue(businessId) returns the business's
 *     participants (with activationChecklist + partner status), its
 *     settlements and received/pending/paid totals.
 *  2. reconciliation() lists a paid Credit settlement as an unmatched
 *     matchable item, and a deposit can match it (source 'settlement').
 *  3. reconciliation() lists a Credit-paid invoice under creditInvoices
 *     instead of treating it as a missing Stripe payment.
 *
 * Runs against the shared credit_statement_test DB (explicit opt-in).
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

jest.setTimeout(60000);

test('business-credit-revenue DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('BO-15: business Credit revenue + reconciliation', () => {
  const runId = crypto.randomUUID().slice(0, 8);
  const ADMIN_ID = crypto.randomUUID();
  const CUSTOMER_ID = crypto.randomUUID();
  const NET_CENTS = 5000;

  let pool;
  let railWasEnabled;
  let railRowExisted;
  let businessId;
  let partnerId;
  let agreementId;
  let settlementWindows;
  let depositDate;
  let settlementId;
  let invoiceId;

  const { listBusinessCreditRevenue } = require('../services/oxsteedCreditParticipantService');
  const {
    createSettlement,
    transitionSettlement,
  } = require('../services/oxsteedCreditAdminService');
  const { postJournalTransaction, ensureAccount } = require('../services/oxsteedCreditService');
  const { withTransaction } = require('../utils/transaction');
  const finance = require('../services/businessOwner/financeService');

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
    pool = require('../db');

    // Full-suite hardening: another suite sharing this DB may leave the
    // credit rail suspended (feature_flags oxsteed_credit_enabled = false),
    // and the funding/journal paths fail closed with 503
    // credit_rail_suspended; mark-paid also re-checks the rail inside the
    // settlement transaction. Same mechanism as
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
      [ADMIN_ID, `slice-c-biz-${runId}@example.invalid`],
    );
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled)
       VALUES ($1, $2, 'x', 'Slice', 'Customer', 'customer', TRUE, TRUE, TRUE)`,
      [CUSTOMER_ID, `slice-c-biz-cust-${runId}@example.invalid`],
    );

    const { rows: [business] } = await pool.query(
      `INSERT INTO businesses (user_id, business_name)
       VALUES ($1, $2) RETURNING id`,
      [ADMIN_ID, `Slice C Revenue Business ${runId}`],
    );
    businessId = business.id;

    const { rows: [partner] } = await pool.query(
      `INSERT INTO oxsteed_credit_partners (restaurant_id, business_id, settlement_currency_code, status, created_by)
       VALUES (NULL, $1, 'USD', 'active', $2) RETURNING id`,
      [businessId, ADMIN_ID],
    );
    partnerId = partner.id;

    const clock = await settlementFixtureClock(pool);
    settlementWindows = clock.windows;
    depositDate = clock.depositDate;
    const { rows: [agreement] } = await pool.query(
      `INSERT INTO oxsteed_credit_partner_agreements (partner_id, version, status, starts_at, ends_at, approved_by, created_by)
       VALUES ($1, 1, 'active', $3::timestamptz, $4::timestamptz, $2, $2) RETURNING id, starts_at <= NOW() AND ends_at > NOW() AS active_now`,
      [partnerId, ADMIN_ID, settlementWindows[0], clock.agreementEnd],
    );
    expect(agreement.active_now).toBe(true);
    agreementId = agreement.id;

    const { rows: [participant] } = await pool.query(
      `INSERT INTO credit_participants
         (partner_id, participant_type, restaurant_id, business_id, user_id, status, didit_verified, didit_verified_at, allowed_surfaces, notes)
       VALUES ($1, 'business', NULL, $2, NULL, 'active', TRUE, NOW(), '{jobs}'::text[], NULL) RETURNING id`,
      [partnerId, businessId],
    );
    expect(participant.id).toBeTruthy();

    // Payable balance from a posted purchase, then a paid settlement.
    await withTransaction(pool, async (client) => {
      const treasury = await ensureAccount(client, { accountType: 'platform_treasury', currencyCode: 'USD' });
      const wallet = await ensureAccount(client, { accountType: 'customer_wallet', customerId: CUSTOMER_ID, currencyCode: 'USD' });
      const payable = await ensureAccount(client, { accountType: 'partner_payable', partnerId, currencyCode: 'USD' });
      await postJournalTransaction(client, {
        transactionType: 'load',
        debitAccountId: treasury.id,
        creditAccountId: wallet.id,
        amountCents: NET_CENTS + 25000,
        currencyCode: 'USD',
        idempotencyKey: `slice-c-rev-load-${runId}`,
        actorType: 'admin',
        actorUserId: ADMIN_ID,
        referenceType: 'topup',
        referenceId: `topup:slice-c-rev-${runId}`,
        reason: 'Slice C BO-15 fixture: fund customer wallet',
        description: 'Fixture wallet load',
      });
      await postJournalTransaction(client, {
        transactionType: 'purchase',
        debitAccountId: wallet.id,
        creditAccountId: payable.id,
        partnerId,
        agreementId,
        amountCents: NET_CENTS,
        currencyCode: 'USD',
        idempotencyKey: `slice-c-rev-purchase-${runId}`,
        actorType: 'customer',
        actorUserId: CUSTOMER_ID,
        referenceType: 'order',
        referenceId: `order:slice-c-rev-${runId}`,
        reason: 'Slice C BO-15 fixture: customer spend at business partner',
        description: 'Fixture purchase',
      });
    });

    const { settlement } = await createSettlement({
      partnerId,
      agreementId,
      periodStart: settlementWindows[0],
      periodEnd: settlementWindows[1],
      idempotencyKey: `slice-c-rev-settle-${runId}`,
      actorUserId: ADMIN_ID,
      reason: 'Slice C BO-15 fixture settlement',
      settlementTotals: { grossCents: NET_CENTS, refundCents: 0, feeCents: 0 },
    });
    settlementId = settlement.id;
    await transitionSettlement({
      settlementId,
      targetStatus: 'approved',
      actorUserId: ADMIN_ID,
      reason: 'Slice C BO-15 approval',
    });
    const paid = await transitionSettlement({
      settlementId,
      targetStatus: 'paid',
      actorUserId: ADMIN_ID,
      reason: 'Slice C BO-15 mark paid',
      paymentReference: `bank:rev-${runId}`,
    });
    expect(paid.settlement.status).toBe('paid');

    // A Credit-paid invoice: paid in Credit, no Stripe intent.
    const { rows: [invoice] } = await pool.query(
      `INSERT INTO business_invoices (user_id, business_id, invoice_number, client_name, status, total, amount_paid, paid_at, stripe_payment_intent_id)
       VALUES ($1, $2, $3, 'Credit Client', 'paid', 250, 250, NOW(), NULL) RETURNING id`,
      [ADMIN_ID, businessId, `CR-${runId}`],
    );
    invoiceId = invoice.id;
    await withTransaction(pool, async (client) => {
      const wallet = await ensureAccount(client, { accountType: 'customer_wallet', customerId: CUSTOMER_ID, currencyCode: 'USD' });
      const payable = await ensureAccount(client, { accountType: 'partner_payable', partnerId, currencyCode: 'USD' });
      await postJournalTransaction(client, {
        transactionType: 'purchase',
        debitAccountId: wallet.id,
        creditAccountId: payable.id,
        partnerId,
        agreementId,
        amountCents: 25000,
        currencyCode: 'USD',
        idempotencyKey: `slice-c-rev-invoice-purchase-${runId}`,
        actorType: 'customer',
        actorUserId: CUSTOMER_ID,
        referenceType: 'business_invoice',
        referenceId: String(invoiceId),
        reason: 'Slice C BO-15 fixture: invoice paid in Credit',
        description: 'Fixture Credit invoice payment',
      });
    });
  });

  test('Credit revenue read lists the participant, the settlement and the totals', async () => {
    const revenue = await listBusinessCreditRevenue(businessId);
    expect(revenue.businessId).toBe(String(businessId));
    expect(revenue.participants).toHaveLength(1);
    expect(revenue.participants[0]).toMatchObject({
      participantType: 'business',
      status: 'active',
      partnerStatus: 'active',
    });
    expect(Array.isArray(revenue.participants[0].activationChecklist)).toBe(true);
    expect(revenue.participants[0].activationChecklist).toHaveLength(3);
    expect(revenue.settlements.map((s) => String(s.id))).toContain(String(settlementId));
    const mine = revenue.settlements.find((s) => String(s.id) === String(settlementId));
    expect(mine).toMatchObject({ status: 'paid', netCents: NET_CENTS, payoutStatus: 'none' });
    expect(Number(revenue.totals.receivedGrossCents)).toBe(NET_CENTS);
    expect(Number(revenue.totals.paidNetCents)).toBe(NET_CENTS);
    expect(Number(revenue.totals.pendingNetCents)).toBe(0);
  });

  test('reconciliation lists the paid settlement as an unmatched matchable item', async () => {
    const result = await finance.reconciliation(businessId);
    const mine = result.unmatched.find((r) => r.source === 'settlement' && String(r.source_id) === String(settlementId));
    expect(mine).toBeTruthy();
    expect(Number(mine.amount_cents)).toBe(NET_CENTS);
  });

  test('a deposit can match the paid settlement', async () => {
    const deposit = await finance.recordDeposit(businessId, ADMIN_ID, {
      amount_cents: NET_CENTS,
      deposited_on: depositDate,
      reference: `STL-${runId}`,
      note: 'Settlement payout deposit',
      items: [{ source: 'settlement', source_id: String(settlementId) }],
    });
    expect(deposit.id).toBeTruthy();
    const after = await finance.reconciliation(businessId);
    expect(after.unmatched.find((r) => r.source === 'settlement' && String(r.source_id) === String(settlementId))).toBeUndefined();
    const matched = after.deposits.find((d) => String(d.id) === String(deposit.id));
    expect(Number(matched.matched_cents)).toBe(NET_CENTS);
  });

  test('reconciliation lists the Credit-paid invoice under creditInvoices, not as a Stripe payment', async () => {
    const result = await finance.reconciliation(businessId);
    expect(result.unmatched.find((r) => r.source === 'invoice' && String(r.source_id) === String(invoiceId))).toBeUndefined();
    const credit = (result.creditInvoices || []).find((r) => String(r.source_id) === String(invoiceId));
    expect(credit).toBeTruthy();
    expect(Number(credit.amount_cents)).toBe(25000);
  });
});
