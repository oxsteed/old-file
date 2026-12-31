'use strict';
// Fix12 slice B (chat/kiosk/counter key planting), DB leg: raw user
// idempotency keys must never reach the global journal or shared
// stored-key namespaces, retries must replay the original record
// with no second money movement/POP/quote increment/message, and
// legacy raw rows replay only when verifiably the same operation.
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
const describeDb = valid ? describe : describe.skip;
if (valid) {
  process.env.DATABASE_URL = TEST_URL;
  process.env.OXSTEED_CREDIT_MAX_TOTAL_ISSUANCE_CENTS = '999999999';
}

const crypto = require('crypto');

describeDb('credit wiring fix12 B chat/kiosk/counter key planting', () => {
  jest.setTimeout(120000);
  let pool; let credit; let chatCtrl; let msgMoney; let cardService; let cardCtrl;
  let screensCtrl; let foodCtrl;
  let adminId; let admin2Id; let payerId; let attackerId; let providerId; let ownerId;
  let providerBizId; let partnerId; let kioskPartnerId; let chatAgreementId; let kioskAgreementId; let restaurantId; let locationId; let menuItemId;
  let device1Id; let device2Id; let displayDeviceId; let displayToken;
  let convPayer; let convAttacker; let convTip; let quoteId;
  let priorRail;
  const tag = `f12b${Date.now()}`;
  const CUR = 'NZD';
  const CARD_CREDENTIAL = `${tag}-card-credential`;
  const CARD_PIN = '1234';

  const fakeRes = () => {
    const res = { statusCode: 200, body: null };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (payload) => { res.body = payload; return res; };
    res.set = () => res;
    return res;
  };
  const call = async (handler, req) => {
    const res = fakeRes();
    let nextError = null;
    await handler(req, res, (err) => { nextError = err; });
    if (nextError) throw nextError;
    return res;
  };
  const chatReq = (userId, body, params = {}) => ({
    user: { id: userId, first_name: 'Test', last_name: 'User' },
    body, params, headers: {}, get: () => null, ip: '127.0.0.1',
  });
  const walletBalance = async (uid) => {
    const { rows } = await pool.query(
      `SELECT balance_cents FROM oxsteed_credit_accounts
        WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code=$2`, [uid, CUR]);
    return rows[0] ? Number(rows[0].balance_cents) : 0;
  };
  const journalCount = async (key) => {
    const { rows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM oxsteed_credit_transactions WHERE idempotency_key=$1', [key]);
    return rows[0].n;
  };
  const messageCount = async (conversationId) => {
    const { rows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM messages WHERE conversation_id=$1', [conversationId]);
    return rows[0].n;
  };
  const pay = (userId, conversationId, amountCents, idempotencyKey, extra = {}) => call(
    chatCtrl.payWithOxsteedCredit,
    chatReq(userId, { conversationId, amountCents, currency: CUR, idempotencyKey, ...extra }),
  );
  const refund = (body, params = {}) => call(
    chatCtrl.refundChatCreditPayment, chatReq(providerId, body, params),
  );

  beforeAll(async () => {
    pool = require('../db');
    credit = require('../services/oxsteedCreditService');
    chatCtrl = require('../controllers/chatOxsteedCreditPaymentController');
    msgMoney = require('../controllers/msgMoneyController');
    cardService = require('../services/oxsteedCreditCardService');
    cardCtrl = require('../controllers/oxsteedCreditCardController');
    screensCtrl = require('../controllers/restaurantScreensController');
    foodCtrl = require('../controllers/foodController');

    const flag = await pool.query(
      `SELECT is_enabled FROM feature_flags WHERE key='oxsteed_credit_enabled'`);
    priorRail = flag.rows[0] ? flag.rows[0].is_enabled : null;
    await pool.query(
      `INSERT INTO feature_flags (key, is_enabled) VALUES ('oxsteed_credit_enabled', TRUE)
       ON CONFLICT (key) DO UPDATE SET is_enabled=TRUE`).catch(async () => {
      await pool.query(`UPDATE feature_flags SET is_enabled=TRUE WHERE key='oxsteed_credit_enabled'`);
    });

    const mkUser = async (name, role) => {
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role,
                            email_verified, is_active, onboarding_completed)
         VALUES ($1,'x',$2,'Test',$3,TRUE,TRUE,TRUE) RETURNING id`,
        [`${tag}-${name}@example.invalid`, name, role]);
      return rows[0].id;
    };
    adminId = await mkUser('admin', 'super_admin');
    admin2Id = await mkUser('admin2', 'super_admin');
    payerId = await mkUser('payer', 'customer');
    attackerId = await mkUser('attacker', 'customer');
    providerId = await mkUser('provider', 'helper');
    ownerId = await mkUser('owner', 'customer');
    process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID = adminId;

    const biz = async (owner, name) => (await pool.query(
      `INSERT INTO businesses (user_id, business_name, is_active, is_listed, setup_status)
       VALUES ($1,$2,TRUE,TRUE,'active') RETURNING id`,
      [owner, `${tag} ${name}`])).rows[0].id;
    const providerBiz = await biz(providerId, 'provider shop'); providerBizId=providerBiz;
    const restaurantBiz = await biz(ownerId, 'grill');

    const mkPartner = async ({ restaurant = null, business = null }) => {
      const { rows } = await pool.query(
        `INSERT INTO oxsteed_credit_partners
           (restaurant_id, business_id, settlement_currency_code, status, created_by)
         VALUES ($1,$2,$3,'active',$4) RETURNING id`,
        [restaurant, business, CUR, adminId]);
      const id = rows[0].id;
      const { rows: [agreement] } = await pool.query(
        `INSERT INTO oxsteed_credit_partner_agreements
           (partner_id, version, status, starts_at, allowed_order_types, allowed_categories, created_by, approved_by)
         VALUES ($1,1,'active',NOW() - INTERVAL '1 day','{}','{}',$2,$3) RETURNING id`,
        [id, adminId, admin2Id]);
      return { id, agreementId: agreement.id };
    };
    ({ id: partnerId, agreementId: chatAgreementId } = await mkPartner({ business: providerBiz }));
    await pool.query(
      `INSERT INTO credit_participants
         (partner_id, participant_type, user_id, status, didit_verified, didit_verified_at, allowed_surfaces)
       VALUES ($1,'helper',$2,'active',TRUE,NOW(),'{chat}')`,
      [partnerId, providerId]);

    const { rows: [restaurant] } = await pool.query(
      `INSERT INTO food_restaurants
         (business_id, owner_user_id, display_name, status, currency_code, screens_v2_enabled)
       VALUES ($1,$2,$3,'active',$4,TRUE) RETURNING id`,
      [restaurantBiz, ownerId, `${tag} grill`, CUR]);
    restaurantId = restaurant.id;
    ({ rows: [{ id: locationId }] } = await pool.query(
      'SELECT id FROM restaurant_locations WHERE restaurant_id=$1 AND is_primary=TRUE',
      [restaurantId]));
    await pool.query(
      `INSERT INTO restaurant_location_readiness (location_id, restaurant_id, launched_at)
       VALUES ($1,$2,NOW())
       ON CONFLICT (location_id) DO UPDATE SET launched_at=NOW()`,
      [locationId, restaurantId]);
    await pool.query(
      `UPDATE restaurant_locations SET status='active' WHERE id=$1`, [locationId]);
    ({ id: kioskPartnerId, agreementId: kioskAgreementId } = await mkPartner({ restaurant: restaurantId, business: restaurantBiz }));
    await pool.query(
      `INSERT INTO credit_participants
         (partner_id, participant_type, restaurant_id, status, didit_verified, didit_verified_at, allowed_surfaces)
       VALUES ($1,'restaurant',$2,'active',TRUE,NOW(),'{food_pos,food_online}')`,
      [kioskPartnerId, restaurantId]);
    const { rows: [item] } = await pool.query(
      `INSERT INTO food_menu_items (restaurant_id, name, price_cents, currency_code)
       VALUES ($1,$2,1000,$3) RETURNING id`,
      [restaurantId, `${tag} burger`, CUR]);
    menuItemId = item.id;

    const mkDevice = async (appKey, mode, token) => {
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const { rows } = await pool.query(
        `INSERT INTO restaurant_app_devices
           (restaurant_id, location_id, app_key, device_name, mode, status, config,
            device_token_hash, device_token_expires_at, paired_at)
         VALUES ($1,$2,$3,$4,$5,'paired','{}',$6,NOW() + INTERVAL '90 days',NOW())
         RETURNING id`,
        [restaurantId, locationId, appKey, `${tag} ${appKey}`, mode, tokenHash]);
      return rows[0].id;
    };
    device1Id = await mkDevice('credit_kiosk', null, `${tag}-kiosk-token-1`);
    device2Id = await mkDevice('credit_kiosk', null, `${tag}-kiosk-token-2`);
    displayToken = `${tag}-display-token`;
    displayDeviceId = await mkDevice('display', 'kiosk', displayToken);

    const mkConv = async (customerId) => (await pool.query(
      `INSERT INTO conversations (customer_id, helper_id) VALUES ($1,$2) RETURNING id`,
      [customerId, providerId])).rows[0].id;
    convPayer = await mkConv(payerId);
    convAttacker = await mkConv(attackerId);
    // One personal conversation per pair: the tip thread hangs off a job.
    const { rows: [job] } = await pool.query(
      `INSERT INTO jobs (client_id, assigned_helper_id, title, description, status)
       VALUES ($1,$2,$3,'fix12b tip job','completed') RETURNING id`,
      [payerId, providerId, `${tag} tip job`]);
    convTip = (await pool.query(
      `INSERT INTO conversations (job_id, customer_id, helper_id) VALUES ($1,$2,$3) RETURNING id`,
      [job.id, payerId, providerId])).rows[0].id;
    await pool.query(
      `INSERT INTO booking_requests
         (customer_id, helper_id, conversation_id, service_name, requested_date,
          requested_start_time, requested_end_time, service_location, status)
       VALUES ($1,$2,$3,'Job',CURRENT_DATE,'09:00:00','10:00:00','Home','completed')`,
      [payerId, providerId, convTip]);
    const { rows: [quote] } = await pool.query(
      `INSERT INTO helper_quotes (helper_id, conversation_id, status, total_cents, amount_paid_cents,currency_code)
       VALUES ($1,$2,'sent',5000,0,$3) RETURNING id`,
      [providerId, convPayer,CUR]);
    quoteId = quote.id;

    for (const [uid, key] of [[payerId, 'seed-payer'], [attackerId, 'seed-attacker']]) {
      await credit.loadCustomerCredit({
        customerId: uid, amountCents: 50000, currencyCode: CUR,
        idempotencyKey: `${tag}-${key}`, actorUserId: adminId,
        reason: 'Test seed', referenceType: 'test_seed', referenceId: tag,
      });
    }
    // Card for the payer with a legacy PIN hash (upgraded on use).
    const { rows: [wallet] } = await pool.query(
      `SELECT id FROM oxsteed_credit_accounts
        WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code=$2`,
      [payerId, CUR]);
    const pinSalt = `${tag}-salt`;
    await pool.query(
      `INSERT INTO oxsteed_credit_cards
         (customer_id, account_id, card_type, status, credential_hash, credential_last4,
          idempotency_key, pin_hash, pin_salt)
       VALUES ($1,$2,'virtual','active',$3,'4242',$4,$5,$6)`,
      [payerId, wallet.id,
        crypto.createHash('sha256').update(CARD_CREDENTIAL).digest('hex'),
        `${tag}-card`,
        crypto.createHash('sha256').update(`${pinSalt}:${CARD_PIN}`).digest('hex'),
        pinSalt]);
  });

  afterAll(async () => {
    if (priorRail !== null) {
      await pool.query(
        `UPDATE feature_flags SET is_enabled=$1 WHERE key='oxsteed_credit_enabled'`, [priorRail],
      ).catch(() => {});
    }
  });

  test('chat pay planting a food-order key does not block the victim refund; cross-payer raw keys are independent', async () => {
    const planted = `food-order:${tag}:oxsteed-credit`;
    const attack = await pay(attackerId, convAttacker, 300, planted);
    expect(attack.statusCode).toBe(201);
    // The raw planted key never reached the journal.
    expect(await journalCount(planted)).toBe(0);

    const victim = await pay(payerId, convPayer, 800, `${tag}-victim-pay`);
    expect(victim.statusCode).toBe(201);
    const before = await walletBalance(payerId);
    const refunded = await refund({
      popId: victim.body.pop.id, reason: 'plant test', idempotencyKey: planted,
    });
    expect(refunded.statusCode).toBe(201);
    expect(await walletBalance(payerId)).toBe(before + 800);

    // Same raw key, two payers/conversations: both execute.
    const a = await pay(payerId, convPayer, 300, `${tag}-shared-raw`);
    const b = await pay(attackerId, convAttacker, 300, `${tag}-shared-raw`);
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(201);
    expect(a.body.creditTransactionId).not.toBe(b.body.creditTransactionId);
  });

  test('chat pay retry bound and unbound replays one journal/POP/quote increment/message', async () => {
    const reqRes = await call(chatCtrl.requestPayment, chatReq(providerId, {
      conversationId: convPayer, amountCents: 500, currency: CUR,
      idempotencyKey: `${tag}-req-bound`, quoteKind:'helper',quoteId:String(quoteId),
    }));
    expect(reqRes.statusCode).toBe(201);
    const paymentRequestId = reqRes.body.paymentRequest.id;

    const balanceBeforeMismatch=await walletBalance(payerId);
    const mismatch=await pay(payerId,convPayer,500,`${tag}-wrong-quote-ref`,{
      paymentRequestId,quoteKind:'helper',quoteId:'different-quote',
    });
    expect(mismatch.statusCode).toBe(409);
    expect(await walletBalance(payerId)).toBe(balanceBeforeMismatch);
    const messagesBefore = await messageCount(convPayer);
    const first = await pay(payerId, convPayer, 500, `${tag}-pay-bound`, {
      paymentRequestId, quoteKind: 'helper', quoteId: String(quoteId),
    });
    expect(first.statusCode).toBe(201);
    expect(first.body.replayed).toBe(false);
    const balanceAfterFirst = await walletBalance(payerId);
    const quoteAfterFirst = (await pool.query(
      'SELECT amount_paid_cents FROM helper_quotes WHERE id=$1', [quoteId])).rows[0];
    expect(Number(quoteAfterFirst.amount_paid_cents)).toBe(500);

    // Bound retry: the request is now paid, but the retry returns
    // the original POP instead of 409 invalid_status.
    const retry = await pay(payerId, convPayer, 500, `${tag}-pay-bound`, {
      paymentRequestId, quoteKind: 'helper', quoteId: String(quoteId),
    });
    expect(retry.statusCode).toBe(200);
    expect(retry.body.replayed).toBe(true);
    expect(retry.body.pop.id).toBe(first.body.pop.id);
    expect(retry.body.creditTransactionId).toBe(first.body.creditTransactionId);
    expect(await walletBalance(payerId)).toBe(balanceAfterFirst);
    const quoteAfterRetry = (await pool.query(
      'SELECT amount_paid_cents FROM helper_quotes WHERE id=$1', [quoteId])).rows[0];
    expect(Number(quoteAfterRetry.amount_paid_cents)).toBe(500);
    expect(await messageCount(convPayer)).toBe(messagesBefore + 1);
    const pops = await pool.query(
      'SELECT COUNT(*)::int AS n FROM chat_proof_of_payments WHERE credit_txn_id=$1',
      [first.body.creditTransactionId]);
    expect(pops.rows[0].n).toBe(1);

    // Unbound retry with a quote attached.
    const unbound = await pay(payerId, convPayer, 400, `${tag}-pay-unbound`, {
      quoteKind: 'helper', quoteId: String(quoteId),
    });
    expect(unbound.statusCode).toBe(201);
    const unboundRetry = await pay(payerId, convPayer, 400, `${tag}-pay-unbound`, {
      quoteKind: 'helper', quoteId: String(quoteId),
    });
    expect(unboundRetry.statusCode).toBe(200);
    expect(unboundRetry.body.replayed).toBe(true);
    expect(unboundRetry.body.pop.id).toBe(unbound.body.pop.id);
    const quoteFinal = (await pool.query(
      'SELECT amount_paid_cents FROM helper_quotes WHERE id=$1', [quoteId])).rows[0];
    expect(Number(quoteFinal.amount_paid_cents)).toBe(900);
  });

  test('legacy chat pay row replays its own retry; planted legacy row is ignored', async () => {
    // Simulate a pre-fix pay: journal leg under the raw key + POP.
    const legacyKey = `${tag}-legacy-pay`;
    const client = await pool.connect();
    let legacyTxnId;
    try {
      await client.query('BEGIN');
      const wallet = await credit.ensureAccount(client, {
        accountType: 'customer_wallet', customerId: payerId, currencyCode: CUR,
      });
      const payable = await credit.ensureAccount(client, {
        accountType: 'partner_payable', partnerId, currencyCode: CUR,
      });
      const posted = await credit.postJournalTransaction(client, {
        transactionType: 'purchase', debitAccountId: wallet.id, creditAccountId: payable.id,
        amountCents: 600, currencyCode: CUR, partnerId, agreementId: chatAgreementId,
        idempotencyKey: legacyKey, actorType: 'customer', actorUserId: payerId,
        referenceType: 'chat_payment', referenceId: convPayer,
        description: 'legacy chat pay',
        metadata: { conversationId: convPayer, channel: 'live_messenger' },
      });
      legacyTxnId = posted.transaction.id;
      await client.query(
        `INSERT INTO chat_proof_of_payments
           (conversation_id, helper_id, amount_cents, currency, payment_method,
            transaction_id, paid_on, status, submitted_by, submitted_by_guest, credit_txn_id)
         VALUES ($1,$2,600,$3,'oxsteed_credit',$4,CURRENT_DATE,'confirmed',$5,FALSE,$4)`,
        [convPayer, providerId, CUR, legacyTxnId, payerId]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }

    const before = await walletBalance(payerId);
    const retry = await pay(payerId, convPayer, 600, legacyKey);
    expect(retry.statusCode).toBe(200);
    expect(retry.body.replayed).toBe(true);
    expect(retry.body.creditTransactionId).toBe(String(legacyTxnId));
    expect(await walletBalance(payerId)).toBe(before);

    // Attacker legacy row under a raw key does not block the payer.
    const plantedKey = `${tag}-legacy-planted`;
    const planted = await pay(attackerId, convAttacker, 200, plantedKey);
    expect(planted.statusCode).toBe(201);
    // Rewrite the attacker's journal key to the raw spelling to
    // simulate the pre-fix planted row.
    await pool.query(
      'UPDATE oxsteed_credit_transactions SET idempotency_key=$1 WHERE id=$2',
      [plantedKey, planted.body.creditTransactionId]).catch(() => {});
    const victim = await pay(payerId, convPayer, 200, plantedKey);
    expect(victim.statusCode).toBe(201);
    expect(victim.body.replayed).toBe(false);
  });

  test('competing keys settle a bound request once and cannot over-refund the proof', async () => {
    const { rows: [request] } = await pool.query(
      `INSERT INTO chat_payment_requests
         (conversation_id, helper_id, amount_cents, currency, requested_by,
          idempotency_key, status, expires_at, request_type)
       VALUES ($1,$2,500,$3,$2,$4,'open',NOW() + INTERVAL '7 days','payment') RETURNING id`,
      [convPayer, providerId, CUR, `${tag}-concurrent-request`]);
    const attempts = await Promise.all(['a', 'b'].map(suffix => pay(
      payerId, convPayer, 500, `${tag}-competing-pay-${suffix}`, { paymentRequestId: request.id },
    )));
    expect(attempts.map(r => r.statusCode).sort()).toEqual([201, 409]);
    const proof = attempts.find(r => r.statusCode === 201).body.pop;
    const { rows } = await pool.query('SELECT id FROM chat_proof_of_payments WHERE payment_request_id=$1', [request.id]);
    expect(rows.map(row => String(row.id))).toEqual([String(proof.id)]);
    const attemptsToRefund = await Promise.all(['a', 'b'].map(suffix => refund({
      popId: proof.id, conversationId: convPayer, amountCents: 300, reason: 'partial',
      idempotencyKey: `${tag}-competing-refund-${suffix}`,
    }, { id: 'by-pop' })));
    expect(attemptsToRefund.filter(r => r.statusCode === 201)).toHaveLength(1);
    expect([400, 409]).toContain(attemptsToRefund.find(r => r.statusCode !== 201).statusCode);
    const { rows: [totals] } = await pool.query(
      `SELECT p.refunded_amount_cents AS proof_total, r.refunded_amount_cents AS request_total
         FROM chat_payment_requests r JOIN chat_proof_of_payments p ON p.id = r.paid_pop_id
        WHERE r.id=$1`, [request.id]);
    expect(Number(totals.proof_total)).toBe(300);
    expect(Number(totals.request_total)).toBe(300);
  });

  test('chat refund: full retry replays, planted purchase key does not block, payload mismatch 409s', async () => {
    const first = await pay(payerId, convPayer, 800, `${tag}-pay-refund-full`);
    expect(first.statusCode).toBe(201);
    const messagesBefore = await messageCount(convPayer);
    const refunded = await refund({
      popId: first.body.pop.id, reason: 'full', idempotencyKey: `${tag}-refund-full`,
    });
    expect(refunded.statusCode).toBe(201);
    const balanceAfter = await walletBalance(payerId);
    // True full-refund retry: remaining is zero, still 200 replay.
    const retry = await refund({
      popId: first.body.pop.id, reason: 'full', idempotencyKey: `${tag}-refund-full`,
    });
    expect(retry.statusCode).toBe(200);
    expect(retry.body.replay).toBe(true);
    expect(retry.body.refund.id).toBe(refunded.body.refund.id);
    expect(await walletBalance(payerId)).toBe(balanceAfter);
    expect(await messageCount(convPayer)).toBe(messagesBefore + 1);

    // Attacker plants the victim purchase id as a chat-pay raw key;
    // the provider refund using that raw key still executes.
    const second = await pay(payerId, convPayer, 700, `${tag}-pay-refund-plant`);
    const purchaseKey = String(second.body.creditTransactionId);
    const plant = await pay(attackerId, convAttacker, 100, purchaseKey);
    expect(plant.statusCode).toBe(201);
    const refunded2 = await refund({
      popId: second.body.pop.id, reason: 'plant', idempotencyKey: purchaseKey,
    });
    expect(refunded2.statusCode).toBe(201);

    // Same key, different amount on the same purchase: 409.
    const third = await pay(payerId, convPayer, 900, `${tag}-pay-refund-partial`);
    const partial = await refund({
      popId: third.body.pop.id, amountCents: 400, reason: 'partial',
      idempotencyKey: `${tag}-refund-partial`,
    });
    expect(partial.statusCode).toBe(201);
    const mismatch = await refund({
      popId: third.body.pop.id, amountCents: 500, reason: 'partial',
      idempotencyKey: `${tag}-refund-partial`,
    });
    expect(mismatch.statusCode).toBe(409);

    // Same key naming a different POP for the same purchase: 409,
    // never a phantom success against the other pop.
    const { rows: [fakePop] } = await pool.query(
      `INSERT INTO chat_proof_of_payments
         (conversation_id, helper_id, amount_cents, currency, payment_method,
          transaction_id, paid_on, status, submitted_by, submitted_by_guest,
          credit_txn_id, refunded_amount_cents)
       VALUES ($1,$2,900,$3,'oxsteed_credit',$4,CURRENT_DATE,'partially_refunded',$5,FALSE,$4,400)
       RETURNING id`,
      [convPayer, providerId, CUR, third.body.creditTransactionId, payerId]);
    const wrongPop = await refund({
      popId: fakePop.id, amountCents: 400, reason: 'partial',
      idempotencyKey: `${tag}-refund-partial`,
    });
    expect(wrongPop.statusCode).toBe(409);
  });

  test('legacy refund row replays; legacy journal without row aborts; other legacy ignored', async () => {
    const first = await pay(payerId, convPayer, 500, `${tag}-pay-refund-legacy-row`);
    const refunded = await refund({
      popId: first.body.pop.id, reason: 'legacy row', idempotencyKey: `${tag}-refund-legacy-row`,
    });
    expect(refunded.statusCode).toBe(201);
    // Simulate the pre-fix stored raw key on the refund row.
    await pool.query(
      'UPDATE chat_credit_refunds SET idempotency_key=$1 WHERE id=$2',
      [`${tag}-refund-legacy-row`, refunded.body.refund.id]);
    const retry = await refund({
      popId: first.body.pop.id, reason: 'legacy row', idempotencyKey: `${tag}-refund-legacy-row`,
    });
    expect(retry.statusCode).toBe(200);
    expect(retry.body.replay).toBe(true);
    expect(retry.body.refund.id).toBe(refunded.body.refund.id);

    // Pre-fix journal leg with no refund row: abort, no second refund.
    const second = await pay(payerId, convPayer, 500, `${tag}-pay-refund-legacy-journal`);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await credit.refundCreditInTransaction(client, {
        purchaseTransactionId: second.body.creditTransactionId,
        amountCents: 500, idempotencyKey: `${tag}-refund-legacy-journal`,
        actorUserId: providerId, actorType: 'provider', reason: 'legacy journal',
        metadata: { conversationId: convPayer },
      });
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    const before = await walletBalance(payerId);
    const aborted = await refund({
      popId: second.body.pop.id, reason: 'legacy journal',
      idempotencyKey: `${tag}-refund-legacy-journal`,
    });
    expect(aborted.statusCode).toBe(409);
    expect(aborted.body.code).toBe('chat_journal_replay_without_record');
    expect(await walletBalance(payerId)).toBe(before);
  });

  test('tip and payment request sharing a raw key stay independent; legacy match/mismatch', async () => {
    const sharedKey = `${tag}-shared-req`;
    const messagesBefore = await messageCount(convTip);
    const request = await call(chatCtrl.requestPayment, chatReq(providerId, {
      conversationId: convTip, amountCents: 600, currency: CUR, idempotencyKey: sharedKey,
    }));
    expect(request.statusCode).toBe(201);
    const tip = await call(msgMoney.requestTip, chatReq(payerId,
      { amountCents: 600, currency: CUR, idempotencyKey: sharedKey },
      { conversationId: convTip }));
    expect(tip.statusCode).toBe(201);
    expect(tip.body.paymentRequest.id).not.toBe(request.body.paymentRequest.id);
    expect(tip.body.paymentRequest.requestType || tip.body.paymentRequest.request_type).toBe('tip');
    expect(await messageCount(convTip)).toBe(messagesBefore + 2);

    const requestRetry = await call(chatCtrl.requestPayment, chatReq(providerId, {
      conversationId: convTip, amountCents: 600, currency: CUR, idempotencyKey: sharedKey,
    }));
    expect(requestRetry.statusCode).toBe(200);
    expect(requestRetry.body.paymentRequest.id).toBe(request.body.paymentRequest.id);
    const tipRetry = await call(msgMoney.requestTip, chatReq(payerId,
      { amountCents: 600, currency: CUR, idempotencyKey: sharedKey },
      { conversationId: convTip }));
    expect(tipRetry.body.replayed).toBe(true);
    expect(tipRetry.body.paymentRequest.id).toBe(tip.body.paymentRequest.id);
    expect(await messageCount(convTip)).toBe(messagesBefore + 2);

    // Legacy raw row, full match: replays the legacy row.
    const { rows: [legacy] } = await pool.query(
      `INSERT INTO chat_payment_requests
         (conversation_id, helper_id, amount_cents, currency, requested_by,
          idempotency_key, status, expires_at, request_type)
       VALUES ($1,$2,650,$3,$2,$4,'open',NOW() + INTERVAL '7 days','payment') RETURNING id`,
      [convTip, providerId, CUR, `${tag}-legacy-req`]);
    const legacyReplay = await call(chatCtrl.requestPayment, chatReq(providerId, {
      conversationId: convTip, amountCents: 650, currency: CUR,
      idempotencyKey: `${tag}-legacy-req`,
    }));
    expect(legacyReplay.statusCode).toBe(200);
    expect(legacyReplay.body.paymentRequest.id).toBe(String(legacy.id));

    // Legacy raw row, amount mismatch: ignored, scoped row inserted.
    await pool.query(
      `INSERT INTO chat_payment_requests
         (conversation_id, helper_id, amount_cents, currency, requested_by,
          idempotency_key, status, expires_at, request_type)
       VALUES ($1,$2,111,$3,$2,$4,'open',NOW() + INTERVAL '7 days','payment')`,
      [convTip, providerId, CUR, `${tag}-legacy-req-mismatch`]);
    const mismatch = await call(chatCtrl.requestPayment, chatReq(providerId, {
      conversationId: convTip, amountCents: 222, currency: CUR,
      idempotencyKey: `${tag}-legacy-req-mismatch`,
    }));
    expect(mismatch.statusCode).toBe(201);

    // Legacy cross-kind row (payment) does not replay as a tip.
    await pool.query(
      `INSERT INTO chat_payment_requests
         (conversation_id, helper_id, amount_cents, currency, requested_by,
          idempotency_key, status, expires_at, request_type)
       VALUES ($1,$2,333,$3,$4,$5,'open',NOW() + INTERVAL '7 days','payment')`,
      [convTip, providerId, CUR, payerId, `${tag}-legacy-cross-kind`]);
    const crossKindTip = await call(msgMoney.requestTip, chatReq(payerId,
      { amountCents: 333, currency: CUR, idempotencyKey: `${tag}-legacy-cross-kind` },
      { conversationId: convTip }));
    expect(crossKindTip.statusCode).toBe(201);
    expect(crossKindTip.body.replayed).toBe(false);
  });

  test('kiosk redeem: planting, cross-device independence, crafted key, legacy rows', async () => {
    const redeem = (deviceId, amountCents, idempotencyKey, currencyCode=CUR) => cardService.redeemCardAtPartner({
      credential: CARD_CREDENTIAL, pin: CARD_PIN, partnerId: kioskPartnerId,
      deviceId, amountCents, currencyCode, idempotencyKey,
      referenceType: 'credit_kiosk_redemption', referenceId: String(deviceId),
      actorType: 'kiosk', metadata: { kioskDeviceId: deviceId, restaurantId },
    });

    const planted = `food-order:${tag}-kiosk:oxsteed-credit`;
    const plant = await redeem(device1Id, 100, planted);
    expect(plant.replayed).toBe(false);
    expect(await journalCount(planted)).toBe(0);

    const sharedKey = `${tag}-kiosk-shared`;
    const before = await walletBalance(payerId);
    const first = await redeem(device1Id, 400, sharedKey);
    expect(first.replayed).toBe(false);
    const retry = await redeem(device1Id, 400, sharedKey);
    expect(retry.replayed).toBe(true);
    expect(retry.transaction.id).toBe(first.transaction.id);
    // Same amount + device + key is not an identical payment in another currency.
    await expect(redeem(device1Id,400,sharedKey,CUR==='USD'?'HTG':'USD')).rejects.toMatchObject({code:'credit_idempotency_conflict'});
    expect(await walletBalance(payerId)).toBe(before - 400);
    // Same raw key on another device executes independently.
    const otherDevice = await redeem(device2Id, 400, sharedKey);
    expect(otherDevice.replayed).toBe(false);
    expect(otherDevice.transaction.id).not.toBe(first.transaction.id);
    expect(await walletBalance(payerId)).toBe(before - 800);

    // Crafted raw key spelling the scoped key cannot collide.
    const crafted = cardService.kioskRedeemJournalKey(device1Id, kioskPartnerId, payerId, sharedKey);
    const craftedResult = await redeem(device1Id, 100, crafted);
    expect(craftedResult.replayed).toBe(false);
    expect(craftedResult.transaction.id).not.toBe(first.transaction.id);

    // Legacy own row replays; legacy row for another device ignored.
    const legacyKey = `${tag}-kiosk-legacy`;
    const client = await pool.connect();
    let legacyTxnId;
    try {
      await client.query('BEGIN');
      const wallet = await credit.ensureAccount(client, {
        accountType: 'customer_wallet', customerId: payerId, currencyCode: CUR,
      });
      const payable = await credit.ensureAccount(client, {
        accountType: 'partner_payable', partnerId: kioskPartnerId, currencyCode: CUR,
      });
      const posted = await credit.postJournalTransaction(client, {
        transactionType: 'purchase', debitAccountId: wallet.id, creditAccountId: payable.id,
        amountCents: 250, currencyCode: CUR, partnerId: kioskPartnerId, agreementId: kioskAgreementId,
        idempotencyKey: legacyKey, actorType: 'customer', actorUserId: payerId,
        referenceType: 'credit_kiosk_redemption', referenceId: String(device1Id),
        description: 'legacy kiosk redeem', metadata: { kioskDeviceId: device1Id },
      });
      legacyTxnId = posted.transaction.id;
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    const balanceBeforeLegacy = await walletBalance(payerId);
    const legacyReplay = await redeem(device1Id, 250, legacyKey);
    expect(legacyReplay.replayed).toBe(true);
    expect(legacyReplay.transaction.id).toBe(String(legacyTxnId));
    expect(await walletBalance(payerId)).toBe(balanceBeforeLegacy);
    const legacyOtherDevice = await redeem(device2Id, 250, legacyKey);
    expect(legacyOtherDevice.replayed).toBe(false);

    // Controller enforces the minimum key length before any lookup.
    const shortReq = {
      body: { credential: CARD_CREDENTIAL, pin: CARD_PIN, amountCents: 100 },
      headers: {}, creditKioskDevice: { id: device1Id }, creditKioskRestaurantId: restaurantId,
      get: (name) => (name === 'Idempotency-Key' ? 'short' : null),
    };
    await expect(call(cardCtrl.kioskRedeemCard, shortReq))
      .rejects.toMatchObject({ code: 'credit_idempotency_key_too_short' });
  });

  test('counter kiosk: guest plant does not block, device retry replays, legacy fingerprint replays', async () => {
    const fingerprint = [{ id: String(menuItemId), name: `${tag} burger`, price: 1000, modifiers: [] }];
    const guestOrder = (attemptId, quantity, guestName) => call(foodCtrl.createOrder, {
      params: { restaurantId },
      body: {
        items: [{ menuItemId, quantity }],
        fulfillmentType: 'pickup', orderSource: 'kiosk',
        paymentMode: 'pay_at_counter', guestName, client_order_id: attemptId,
      },
      headers: { 'idempotency-key': attemptId },
      get: (name) => (name === 'Idempotency-Key' ? attemptId : null),
      ip: '127.0.0.1',
    });
    const deviceOrder = (attemptId) => {
      const req = {
        params: { restaurantId, deviceId: displayDeviceId },
        body: {
          items: [{ menuItemId, quantity: 1 }],
          fulfillmentType: 'pickup', guestName: 'Counter',
          client_order_id: attemptId, expectedTotalCents: 1000,
          menuFingerprint: fingerprint,
        },
        headers: { 'idempotency-key': attemptId, 'x-device-token': displayToken },
        ip: '127.0.0.1',
      };
      // Express req.get reads the live headers object, which the
      // screens controller rewrites to the wrapped attempt key.
      req.get = (name) => req.headers[String(name).toLowerCase()] || null;
      return call(screensCtrl.createOrder, req);
    };

    const attempt1 = crypto.randomUUID();
    const plant = await guestOrder(attempt1, 2, 'Plant');
    expect(plant.statusCode).toBe(201);
    const device = await deviceOrder(attempt1);
    expect(device.statusCode).toBe(201);
    expect(device.body.replayed).toBe(false);
    expect(String(device.body.order.id)).not.toBe(String(plant.body.order.id));
    expect(device.body.trackingToken).toBeTruthy();
    expect(device.body.trackingToken).not.toBe(plant.body.trackingToken);
    const stored = (await pool.query(
      'SELECT metadata FROM food_orders WHERE id=$1', [device.body.order.id])).rows[0];
    expect(stored.metadata.clientOrderId).toBe(`screen-kiosk:${displayDeviceId}:${attempt1}`);

    const retry = await deviceOrder(attempt1);
    expect(retry.statusCode).toBe(200);
    expect(retry.body.replayed).toBe(true);
    expect(String(retry.body.order.id)).toBe(String(device.body.order.id));

    // Guests cannot spell the reserved prefix.
    const forged = `screen-kiosk:${displayDeviceId}:${crypto.randomUUID()}`;
    await expect(guestOrder(forged, 1, 'Forge'))
      .rejects.toMatchObject({ code: 'food_order_idempotency_conflict' });

    // Legacy raw order with the exact device fingerprint replays.
    const attempt2 = crypto.randomUUID();
    const legacy = await guestOrder(attempt2, 1, 'Counter');
    expect(legacy.statusCode).toBe(201);
    const legacyReplay = await deviceOrder(attempt2);
    expect(legacyReplay.statusCode).toBe(200);
    expect(legacyReplay.body.replayed).toBe(true);
    expect(String(legacyReplay.body.order.id)).toBe(String(legacy.body.order.id));

    // Non-UUID attempt is refused at the device path.
    await expect(deviceOrder('not-a-uuid'))
      .rejects.toMatchObject({ code: 'screen_kiosk_attempt_required' });
  });
  test('native quote sharing serializes cross-thread key, replays lost ACK, refuses orphan and rolls back audit failure', async () => {
    const quoteCtrl = require('../controllers/chatQuotesController');
    const body = (conversationId, clientRequestId, extra={}) => ({kind:'helper',conversationId,clientRequestId,
      title:'Synthetic atomic quote',line_items:[{description:'Synthetic line',quantity:1,unit_price:10}],...extra});
    const share = (thread,key,extra={}) => call(quoteCtrl.shareQuote,chatReq(providerId,body(thread,key,extra)));
    const count = async (table,key) => {
      const sql = table === 'messages' ? 'SELECT count(*)::int AS n FROM messages WHERE client_message_id=$1'
        : table === 'helper_quotes' ? 'SELECT count(*)::int AS n FROM helper_quotes WHERE client_request_id=$1 AND helper_id=$2'
        : 'SELECT count(*)::int AS n FROM chat_quote_shares WHERE client_request_id=$1 AND shared_by=$2';
      return (await pool.query(sql,table==='messages'?[key]:[key,providerId])).rows[0].n;
    };
    const key=crypto.randomUUID();
    const [a,b]=await Promise.all([share(convPayer,key),share(convAttacker,key)]);
    expect([a.statusCode,b.statusCode].sort()).toEqual([201,409]);
    const winner=a.statusCode===201?a:b;
    const thread=a.statusCode===201?convPayer:convAttacker;
    expect(await count('helper_quotes',key)).toBe(1);
    expect(await count('messages',key)).toBe(1);
    expect(await count('chat_quote_shares',key)).toBe(1);
    const replay=await share(thread,key);
    expect(replay.statusCode).toBe(200);
    expect(String(replay.body.quote.id)).toBe(String(winner.body.quote.id));
    expect(await count('messages',key)).toBe(1);
    const orphan=crypto.randomUUID();
    await pool.query(`INSERT INTO helper_quotes(helper_id,conversation_id,status,total_cents,client_request_id)
      VALUES($1,$2,'sent',100,$3)`,[providerId,thread,orphan]);
    expect((await share(thread,orphan)).statusCode).toBe(409);
    expect(await count('messages',orphan)).toBe(0);
    expect(await count('chat_quote_shares',orphan)).toBe(0);

    // The scoped trigger rejects only this synthetic audit record. It
    // runs after quote, artifact and outbox writes, proving real rollback.
    const failure=crypto.randomUUID();
    const suffix=crypto.randomBytes(8).toString('hex');
    const fn=`fixture_quote_audit_${suffix}`, tr=`fixture_quote_tr_${suffix}`;
    await pool.query(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      RAISE EXCEPTION 'synthetic quote audit failure'; END; $$`);
    try {
      await pool.query(`CREATE TRIGGER ${tr} BEFORE INSERT ON chat_quote_shares FOR EACH ROW
        WHEN (NEW.client_request_id = '${failure}'::uuid) EXECUTE FUNCTION ${fn}()`);
      await expect(share(thread,failure)).rejects.toThrow('synthetic quote audit failure');
      expect(await count('helper_quotes',failure)).toBe(0);
      expect(await count('messages',failure)).toBe(0);
      expect(await count('chat_quote_shares',failure)).toBe(0);
    } finally {
      await pool.query(`DROP TRIGGER IF EXISTS ${tr} ON chat_quote_shares`);
      await pool.query(`DROP FUNCTION IF EXISTS ${fn}()`);
    }
  });

  test('native business quote snapshots denomination, refuses drift/overpay, supports exact request/pay/refund', async () => {
    const quoteCtrl=require('../controllers/chatQuotesController');
    // Synthetic exact business enrollment. It must not fall back to the
    // helper participant even though both belong to the same fixture owner.
    await pool.query(`INSERT INTO credit_participants
      (partner_id,participant_type,business_id,status,didit_verified,didit_verified_at,allowed_surfaces)
      VALUES($1,'business',$2,'active',TRUE,NOW(),'{chat}')`,[partnerId,providerBizId]);
    await pool.query('UPDATE businesses SET currency_code=$2 WHERE id=$1',[providerBizId,CUR]);
    await pool.query('UPDATE conversations SET business_id=$2 WHERE id=$1',[convAttacker,providerBizId]);
    const create = expected => call(quoteCtrl.shareQuote,chatReq(providerId,{kind:'business',businessId:providerBizId,
      conversationId:convAttacker,clientRequestId:crypto.randomUUID(),expected_currency_code:expected,
      title:'Native currency fixture',line_items:[{description:'Fixture',quantity:1,unit_price_cents:1000}]}));
    expect((await create('USD')).statusCode).toBe(409);
    const created=await create(CUR);expect(created.statusCode).toBe(201);
    const id=created.body.quote.id;
    expect(created.body.quote.currency_code).toBe(CUR);
    await expect(pool.query('UPDATE business_quotes SET currency_code=$2 WHERE id=$1',[id,'USD']))
      .rejects.toThrow('business quote currency lineage is immutable');
    await pool.query('UPDATE businesses SET currency_code=$2 WHERE id=$1',[providerBizId,'USD']);
    expect((await pool.query('SELECT currency_code FROM business_quotes WHERE id=$1',[id])).rows[0].currency_code).toBe(CUR);
    const request=(amount,currency)=>call(chatCtrl.requestPayment,chatReq(providerId,{conversationId:convAttacker,
      quoteKind:'business',quoteId:id,amountCents:amount,currency,idempotencyKey:crypto.randomUUID()}));
    expect((await request(1000,'USD')).statusCode).toBe(409);
    expect((await request(1001,CUR)).statusCode).toBe(409);
    const bound=await request(1000,CUR);expect(bound.statusCode).toBe(201);
    const before=await walletBalance(attackerId);
    const paid=await pay(attackerId,convAttacker,1000,`${tag}-business-exact-pay`,{paymentRequestId:bound.body.paymentRequest.id});
    expect(paid.statusCode).toBe(201);
    expect(await walletBalance(attackerId)).toBe(before-1000);
    const over=await pay(attackerId,convAttacker,1,`${tag}-business-overpay`,{quoteKind:'business',quoteId:id});
    expect(over.statusCode).toBe(409);
    expect(await walletBalance(attackerId)).toBe(before-1000);
    const refunded=await refund({conversationId:convAttacker,popId:paid.body.pop.id,amountCents:1000,
      reason:'Synthetic currency proof',idempotencyKey:`${tag}-business-exact-refund`},{id:'by-pop'});
    expect(refunded.statusCode).toBe(201);
    expect(await walletBalance(attackerId)).toBe(before);
    const row=(await pool.query('SELECT currency_code, amount_paid_cents FROM business_quotes WHERE id=$1',[id])).rows[0];
    expect(row.currency_code).toBe(CUR);expect(Number(row.amount_paid_cents)).toBe(0);
  });

});
