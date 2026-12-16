'use strict';
// Fix12 slice A DB proof: admin refund per-portion provider
// execution against the real migrated schema with NO provider
// mocks. Two wallet tenders paid by customer B on customer A's
// order refund 5000 as two real wallet ledger entries crediting B;
// two OxSteed Credit purchases refund 3000 + 3000 sequentially
// against their own original purchases, stranding nothing.
jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const TEST_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';
if (!TEST_URL && process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
  throw new Error('STATEMENT_TEST_DATABASE_URL is required when STATEMENT_REQUIRE_DB_TESTS=true');
}
const valid = (() => {
  try {
    const u = new URL(TEST_URL);
    return u.protocol.startsWith('postgres')
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (TEST_URL && !valid && process.env.STATEMENT_REQUIRE_DB_TESTS === 'true') {
  throw new Error('STATEMENT_TEST_DATABASE_URL must be the loopback credit_statement_test database');
}
const describeDb = valid ? describe : describe.skip;
if (valid) { process.env.DATABASE_URL = TEST_URL; }

describeDb('admin refund per-portion execution (fix12 A)', () => {
  jest.setTimeout(60000);
  let pool; let withTransaction; let executeFoodOrderRefund;
  let creditFoodWallet; let debitFoodWallet;
  const tag = `fx12a${Date.now()}`;
  let seq = 0;

  const mkUser = async (role = 'customer') => {
    seq += 1;
    const { rows: [user] } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role, is_active)
       VALUES ($1,'x','Fix','Twelve',$2,TRUE) RETURNING id`,
      [`${tag}-${seq}@example.invalid`, role]);
    return user.id;
  };

  const mkRestaurantOrder = async ({ customerId, totalCents, mode }) => {
    seq += 1;
    const ownerId = await mkUser();
    const { rows: [biz] } = await pool.query(
      'INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id',
      [ownerId, `${tag} biz ${seq}`]);
    const { rows: [rest] } = await pool.query(
      `INSERT INTO food_restaurants (business_id, owner_user_id, display_name, status)
       VALUES ($1,$2,$3,'active') RETURNING id`,
      [biz.id, ownerId, `${tag} grill ${seq}`]);
    const { rows: [order] } = await pool.query(
      `INSERT INTO food_orders
         (restaurant_id, business_id, customer_id, status, payment_status,
          pos_ticket_state, subtotal_cents, discount_cents, total_cents,
          bonus_paid_minor, currency_code, metadata, queue_number)
       VALUES ($1,$2,$3,'completed','paid','closed',$4,0,$4,0,'USD',$5::jsonb,$6)
       RETURNING *`,
      [rest.id, biz.id, customerId, totalCents,
        JSON.stringify({ restaurantPaymentMode: mode }), 9200 + seq]);
    return { ownerId, restaurantId: rest.id, order };
  };

  const mkTender = async ({ restaurantId, orderId, type, provider, amount, metadata }) => {
    seq += 1;
    const { rows: [row] } = await pool.query(
      `INSERT INTO restaurant_pos_payments
         (restaurant_id, food_order_id, payment_type, amount_cents, status,
          provider, metadata, idempotency_key)
       VALUES ($1,$2,$3,$4,'captured',$5,$6::jsonb,$7) RETURNING *`,
      [restaurantId, orderId, type, amount, provider,
        JSON.stringify(metadata), `${tag}-${seq}-${type}-${amount}`]);
    return row;
  };

  const adminRefund = (adminId, orderId, amount) => withTransaction(pool, (client) =>
    executeFoodOrderRefund(client, {
      req: { user: { id: adminId }, ip: '127.0.0.1' },
      orderId,
      requestedAmount: amount,
      reason: 'fix12a db test',
      skipDualApproval: true,
    }), 'admin_food_refund_fix12a_db');

  beforeAll(() => {
    pool = require('../db');
    ({ withTransaction } = require('../utils/transaction'));
    ({ executeFoodOrderRefund } = require('../controllers/adminFoodOrdersController'));
    ({ creditFoodWallet, debitFoodWallet } = require('../services/foodWalletService'));
  });

  test('two wallet tenders by customer B: admin 5000 credits B in two real entries', async () => {
    const adminId = await mkUser('admin');
    const customerA = await mkUser();
    const customerB = await mkUser();
    const { restaurantId, order } = await mkRestaurantOrder({
      customerId: customerA, totalCents: 10000, mode: 'restaurant_credit',
    });

    // Fund B's wallet and debit it twice for this order, the real
    // POS tender shape.
    const debits = await withTransaction(pool, async (client) => {
      await creditFoodWallet(client, {
        restaurantId, customerId: customerB, currencyCode: 'USD',
        amountCents: 6000, description: 'fix12a seed credit',
        referenceType: 'merchant_load', referenceId: `${tag}-seed-${order.id}`,
        idempotencyKey: `${tag}-seed-${order.id}`,
        createdByUserId: adminId, actorType: 'admin', metadata: {},
      });
      const entries = [];
      for (const n of [1, 2]) {
        const debit = await debitFoodWallet(client, {
          restaurantId, customerId: customerB, currencyCode: 'USD',
          amountCents: 3000, description: 'fix12a POS tender',
          // Distinct reference per tender: the wallet ledger dedupes
          // a second debit carrying the identical reference.
          referenceType: 'food_order', referenceId: `${order.id}-${n}`,
          idempotencyKey: `${tag}-debit-${order.id}-${n}`,
          createdByUserId: customerB, actorType: 'restaurant_pos',
          metadata: { source: 'pos_restaurant_credit' },
        });
        entries.push(debit);
      }
      return entries;
    }, 'fix12a_wallet_seed');
    const tenders = [];
    for (const debit of debits) {
      tenders.push(await mkTender({
        restaurantId, orderId: order.id, type: 'wallet_credit',
        provider: 'food_wallet', amount: 3000,
        metadata: {
          source: 'pos_restaurant_credit', amountBasis: 'cash',
          customerId: customerB,
          walletAccountId: String(debit.account.id),
          walletLedgerEntryId: String(debit.entry.id),
        },
      }));
    }
    await mkTender({
      restaurantId, orderId: order.id, type: 'cash', provider: null,
      amount: 4000, metadata: {},
    });

    const result = await adminRefund(adminId, order.id, 5000);
    expect(result.provider).toBe('wallet');
    expect(result.portions.map((p) => p.amountCents)).toEqual([3000, 2000]);
    expect(result.portions.map((p) => p.customerId)).toEqual([customerB, customerB]);

    // B's balance: 6000 credited - 6000 debited + 5000 refunded.
    const { rows: [account] } = await pool.query(
      `SELECT balance_cents FROM food_customer_wallet_accounts
        WHERE restaurant_id = $1 AND customer_id = $2`,
      [restaurantId, customerB]);
    expect(Number(account.balance_cents)).toBe(5000);
    const { rows: refundEntries } = await pool.query(
      `SELECT * FROM food_customer_wallet_ledger
        WHERE restaurant_id = $1 AND customer_id = $2 AND entry_type = 'refund'
        ORDER BY id`,
      [restaurantId, customerB]);
    expect(refundEntries.map((e) => Number(e.amount_cents))).toEqual([3000, 2000]);
    expect(refundEntries.map((e) => e.idempotency_key)).toEqual([
      `wallet:admin-food-refund:${order.id}:0:5000:${tenders[0].id}`,
      `wallet:admin-food-refund:${order.id}:0:5000:${tenders[1].id}`,
    ]);
    const { rows: tenderAfter } = await pool.query(
      `SELECT refunded_amount_cents FROM restaurant_pos_payments
        WHERE id = ANY($1::bigint[]) ORDER BY id`,
      [tenders.map((t) => t.id)]);
    expect(tenderAfter.map((t) => Number(t.refunded_amount_cents))).toEqual([3000, 2000]);
    const { rows: refundRows } = await pool.query(
      `SELECT * FROM restaurant_pos_payments
        WHERE food_order_id = $1 AND payment_type = 'refund' ORDER BY id`,
      [order.id]);
    expect(refundRows.map((r) => r.metadata.walletRefundLedgerEntryId))
      .toEqual(refundEntries.map((e) => String(e.id)));
    expect(refundRows.map((r) => r.metadata.walletOriginalLedgerEntryId))
      .toEqual(debits.map((d) => String(d.entry.id)));
    const { rows: [orderAfter] } = await pool.query(
      'SELECT payment_status, metadata FROM food_orders WHERE id = $1', [order.id]);
    expect(orderAfter.payment_status).toBe('partially_refunded');
    expect(orderAfter.metadata.admin_refund_ids)
      .toEqual(refundEntries.map((e) => String(e.id)));
  });

  test('two Credit purchases: admin 3000 then 3000 refunds each purchase, nothing stranded', async () => {
    const adminId = await mkUser('admin');
    const customerA = await mkUser();
    const { restaurantId, order } = await mkRestaurantOrder({
      customerId: customerA, totalCents: 6000, mode: 'oxsteed_credit',
    });

    // Minimal real Credit chain: active partner for this restaurant,
    // active agreement, customer wallet (spent to zero), partner
    // payable holding the 6000, two posted purchases of 3000.
    const { rows: [partner] } = await pool.query(
      `INSERT INTO oxsteed_credit_partners (restaurant_id, settlement_currency_code, status, created_by)
       VALUES ($1,'USD','active',$2) RETURNING id`,
      [restaurantId, adminId]);
    const { rows: [agreement] } = await pool.query(
      `INSERT INTO oxsteed_credit_partner_agreements
         (partner_id, version, status, starts_at, created_by, approved_by)
       VALUES ($1,1,'active',NOW(),$2,$2) RETURNING id`,
      [partner.id, adminId]);
    const { rows: [customerAccount] } = await pool.query(
      `INSERT INTO oxsteed_credit_accounts
         (account_type, customer_id, currency_code, status, balance_cents, reserved_cents, ledger_version)
       VALUES ('customer_wallet',$1,'USD','active',0,0,0) RETURNING id`,
      [customerA]);
    const { rows: [payable] } = await pool.query(
      `INSERT INTO oxsteed_credit_accounts
         (account_type, partner_id, currency_code, status, balance_cents, reserved_cents, ledger_version)
       VALUES ('partner_payable',$1,'USD','active',0,0,0) RETURNING id`,
      [partner.id]);
    // Journal moves with entries and balance updates under the
    // ledger-write guard config, the only path it allows (funding
    // pattern from creditReservationGuard.db.test.js).
    const crypto = require('crypto');
    const journalMove = async ({
      type, debitAccountId, creditAccountId, amount, key,
      referenceType = null, referenceId = null,
      actorType = 'admin', actorUserId = adminId,
      partnerId = null, agreementId = null,
    }) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows: balances } = await client.query(
          `SELECT id, balance_cents, ledger_version, last_entry_hash
             FROM oxsteed_credit_accounts WHERE id = ANY($1::bigint[])
            ORDER BY id FOR UPDATE`,
          [[debitAccountId, creditAccountId]]);
        const debit = balances.find((r) => Number(r.id) === Number(debitAccountId));
        const credit = balances.find((r) => Number(r.id) === Number(creditAccountId));
        const txId = crypto.randomUUID();
        const now = new Date().toISOString();
        await client.query(
          `INSERT INTO oxsteed_credit_transactions
             (id, transaction_type, status, debit_account_id, credit_account_id,
              amount_cents, currency_code, idempotency_key, reference_type,
              reference_id, metadata, posted_at, actor_type, actor_user_id,
              partner_id, agreement_id)
           VALUES ($1,$2,'posted',$3,$4,$5,'USD',$6,$7,$8,'{}'::jsonb,$9,$10,$11,$12,$13)`,
          [txId, type, debitAccountId, creditAccountId, amount, key,
            referenceType, referenceId, now, actorType, actorUserId,
            partnerId, agreementId]);
        await client.query(
          "SELECT set_config('oxsteed.credit_ledger_transaction_id', $1, TRUE)", [txId]);
        for (const [acct, side, sign] of [[debit, 'debit', -1n], [credit, 'credit', 1n]]) {
          const balance = BigInt(acct.balance_cents) + sign * BigInt(amount);
          const sequence = BigInt(acct.ledger_version) + 1n;
          const entryHash = crypto.createHash('sha256')
            .update(`${txId}:${acct.id}`).digest('hex');
          await client.query(
            `INSERT INTO oxsteed_credit_transaction_entries
               (transaction_id, account_id, entry_side, amount_cents,
                balance_after_cents, sequence, previous_entry_hash,
                entry_hash, created_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [txId, acct.id, side, amount, String(balance), String(sequence),
              acct.last_entry_hash, entryHash, now]);
          await client.query(
            `UPDATE oxsteed_credit_accounts
                SET balance_cents = $2, ledger_version = $3,
                    last_entry_hash = $4, last_posted_at = $5
              WHERE id = $1`,
            [acct.id, String(balance), String(sequence), entryHash, now]);
        }
        await client.query('COMMIT');
        return { id: txId };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => null);
        throw err;
      } finally {
        client.release();
      }
    };
    let { rows: [treasury] } = await pool.query(
      `SELECT id FROM oxsteed_credit_accounts
        WHERE account_type = 'platform_treasury' AND currency_code = 'USD' LIMIT 1`);
    if (!treasury) {
      ({ rows: [treasury] } = await pool.query(
        `INSERT INTO oxsteed_credit_accounts
           (account_type, currency_code, status, balance_cents, reserved_cents, ledger_version)
         VALUES ('platform_treasury','USD','active',0,0,0) RETURNING id`));
    }
    await journalMove({
      type: 'funding', debitAccountId: treasury.id,
      creditAccountId: customerAccount.id, amount: 6000,
      key: `${tag}-fund-${order.id}`,
    });
    const purchases = [];
    for (const n of [1, 2]) {
      purchases.push(await journalMove({
        type: 'purchase', debitAccountId: customerAccount.id,
        creditAccountId: payable.id, amount: 3000,
        key: `${tag}-purchase-${order.id}-${n}`,
        // Migration 500 allows only one posted purchase carrying
        // the food_order reference per order, so multi-tender
        // purchases necessarily carry a tender-scoped reference.
        referenceType: 'pos_credit_tender', referenceId: `${order.id}-${n}`,
        actorType: 'customer', actorUserId: customerA,
        partnerId: partner.id, agreementId: agreement.id,
      }));
    }
    const tenders = [];
    for (const purchase of purchases) {
      tenders.push(await mkTender({
        restaurantId, orderId: order.id, type: 'oxsteed_credit',
        provider: 'oxsteed_credit', amount: 3000,
        metadata: {
          source: 'oxsteed_credit', customerId: customerA,
          creditTransactionId: String(purchase.id),
        },
      }));
    }

    const first = await adminRefund(adminId, order.id, 3000);
    expect(first.provider).toBe('oxsteed_credit');
    expect(first.portions).toHaveLength(1);
    expect(first.portions[0].purchaseTransactionId).toBe(String(purchases[0].id));

    const second = await adminRefund(adminId, order.id, 3000);
    expect(second.new_status).toBe('refunded');
    expect(second.portions[0].purchaseTransactionId).toBe(String(purchases[1].id));

    const { rows: refundTxns } = await pool.query(
      `SELECT * FROM oxsteed_credit_transactions
        WHERE transaction_type = 'refund' AND status = 'posted'
          AND reference_type = 'oxsteed_credit_purchase'
          AND reference_id = ANY($1::text[])
        ORDER BY posted_at, id`,
      [purchases.map((p) => String(p.id))]);
    expect(refundTxns).toHaveLength(2);
    expect(refundTxns.map((t) => t.reference_id))
      .toEqual(purchases.map((p) => String(p.id)));
    expect(refundTxns.map((t) => Number(t.amount_cents))).toEqual([3000, 3000]);
    expect(refundTxns.map((t) => t.idempotency_key)).toEqual([
      `admin-food-refund:${order.id}:0:3000:oxsteed-credit:${tenders[0].id}`,
      `admin-food-refund:${order.id}:3000:3000:oxsteed-credit:${tenders[1].id}`,
    ]);
    // Customer wallet is whole again; payable drained to zero.
    const { rows: balances } = await pool.query(
      `SELECT id, balance_cents FROM oxsteed_credit_accounts
        WHERE id = ANY($1::bigint[])`,
      [[customerAccount.id, payable.id]]);
    const byId = new Map(balances.map((b) => [String(b.id), Number(b.balance_cents)]));
    expect(byId.get(String(customerAccount.id))).toBe(6000);
    expect(byId.get(String(payable.id))).toBe(0);
    const { rows: tenderAfter } = await pool.query(
      `SELECT refunded_amount_cents FROM restaurant_pos_payments
        WHERE id = ANY($1::bigint[]) ORDER BY id`,
      [tenders.map((t) => t.id)]);
    expect(tenderAfter.map((t) => Number(t.refunded_amount_cents))).toEqual([3000, 3000]);
    const { rows: refundRows } = await pool.query(
      `SELECT * FROM restaurant_pos_payments
        WHERE food_order_id = $1 AND payment_type = 'refund' ORDER BY id`,
      [order.id]);
    expect(refundRows.map((r) => r.metadata.creditTransactionId))
      .toEqual(refundTxns.map((t) => String(t.id)));
  });
});
