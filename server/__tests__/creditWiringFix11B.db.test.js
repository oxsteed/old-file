'use strict';
// Fix11 slice B (merchant boost journal key planting), DB leg:
// cross-owner planting must not block victim create/adjust/close,
// same owner+entity+kind+raw retry must still abort with no double
// fund/refund, kinds must not plant each other, and a legacy
// unscoped journal row must abort only its own operation's retry
// (never double-post, never block another owner).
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
if (valid) { process.env.DATABASE_URL = TEST_URL; }

describeDb('credit wiring fix11 B boost key planting', () => {
  jest.setTimeout(60000);
  let pool; let cashback; let credit;
  let attackerId; let victimId; let adminId;
  let attackerBiz; let victimBiz; let priorRail;
  const tag = `f11b${Date.now()}`;
  const CUR = 'NZD';

  const walletBalance = async (uid) => {
    const { rows } = await pool.query(
      `SELECT balance_cents FROM oxsteed_credit_accounts
        WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code=$2`, [uid, CUR]);
    return rows[0] ? Number(rows[0].balance_cents) : 0;
  };
  const seedWallet = async (uid, amount, key) => credit.loadCustomerCredit({
    customerId: uid, amountCents: amount, currencyCode: CUR,
    idempotencyKey: `${tag}-${key}`, actorUserId: adminId,
    reason: 'Test seed', referenceType: 'test_seed', referenceId: tag,
  });
  const mkBoost = (owner, biz, budget, key) => cashback.createBoost({
    businessId: biz, ownerUserId: owner, rateBps: 100,
    currencyCode: CUR, budgetMinor: budget, idempotencyKey: key,
  });

  beforeAll(async () => {
    pool = require('../db');
    cashback = require('../services/creditCashbackService');
    credit = require('../services/oxsteedCreditService');
    const flag = await pool.query(
      `SELECT is_enabled FROM feature_flags WHERE key='oxsteed_credit_enabled'`);
    priorRail = flag.rows[0] ? flag.rows[0].is_enabled : null;
    await pool.query(
      `INSERT INTO feature_flags (key, is_enabled) VALUES ('oxsteed_credit_enabled', TRUE)
       ON CONFLICT (key) DO UPDATE SET is_enabled=TRUE`).catch(async () => {
      await pool.query(`UPDATE feature_flags SET is_enabled=TRUE WHERE key='oxsteed_credit_enabled'`);
    });
    await cashback.setConfig({ key: 'enabled', value: true, actorUserId: null });
    const mk = async (name, role = 'customer') => {
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role)
         VALUES ($1,'x',$2,'Test',$3) RETURNING id`,
        [`${tag}-${name}@example.invalid`, name, role]);
      return rows[0].id;
    };
    attackerId = await mk('attacker');
    victimId = await mk('victim');
    adminId = await mk('admin', 'admin');
    process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID = adminId;
    const biz = async (owner, name) => (await pool.query(
      `INSERT INTO businesses (user_id, business_name) VALUES ($1,$2) RETURNING id`,
      [owner, `${tag} ${name}`])).rows[0].id;
    attackerBiz = await biz(attackerId, 'attacker shop');
    victimBiz = await biz(victimId, 'victim shop');
    await seedWallet(attackerId, 200000, 'seed-attacker');
    await seedWallet(victimId, 200000, 'seed-victim');
  });

  afterAll(async () => {
    if (priorRail !== null) {
      await pool.query(`UPDATE feature_flags SET is_enabled=$1 WHERE key='oxsteed_credit_enabled'`, [priorRail]).catch(() => {});
    }
  });

  test('cross-owner create plant does not block victim; same owner retry aborts, no double fund', async () => {
    const key = `${tag}-2026-12-16-001`;
    const aBefore = await walletBalance(attackerId);
    await mkBoost(attackerId, attackerBiz, 1000, key);
    expect(await walletBalance(attackerId)).toBe(aBefore - 1000);
    const vBefore = await walletBalance(victimId);
    const victimBoost = await mkBoost(victimId, victimBiz, 2000, key);
    expect(await walletBalance(victimId)).toBe(vBefore - 2000);
    // Same owner + business + raw key retry: aborts, rolls back the
    // duplicate boost row, debits nothing more.
    // Aborts as today: the scoped journal replay's reference is the
    // first boost row, so the journal layer reports the conflict.
    await expect(mkBoost(victimId, victimBiz, 2000, key))
      .rejects.toMatchObject({ code: 'credit_idempotency_conflict' });
    expect(await walletBalance(victimId)).toBe(vBefore - 2000);
    const count = await pool.query(
      'SELECT COUNT(*)::int AS n FROM credit_merchant_boosts WHERE business_id=$1', [victimBiz]);
    expect(count.rows[0].n).toBe(1);
    expect(victimBoost.id).toBeTruthy();
  });

  test('predictable default adjust/close keys cannot be planted cross-owner or cross-kind', async () => {
    const victimBoost = await mkBoost(victimId, victimBiz, 1000, `${tag}-victim-defaults`);
    const attackerBoost = await mkBoost(attackerId, attackerBiz, 1000, `${tag}-attacker-defaults`);
    // Plant the victim increase default (boostId:2000) via attacker
    // create (legacy boost-fund namespace), the decrease default
    // (boostId:1500) via attacker decrease, and the close default
    // (boostId) via attacker close.
    await mkBoost(attackerId, attackerBiz, 100, `${victimBoost.id}:2000`);
    await cashback.adjustBoost({
      boostId: attackerBoost.id, ownerUserId: attackerId, budgetMinor: 500,
      idempotencyKey: `${victimBoost.id}:1500`,
    });
    await cashback.closeBoost({
      boostId: attackerBoost.id, ownerUserId: attackerId,
      idempotencyKey: `${victimBoost.id}`,
    });
    let before = await walletBalance(victimId);
    const up = await cashback.adjustBoost({
      boostId: victimBoost.id, ownerUserId: victimId, budgetMinor: 2000,
    });
    expect(Number(up.budget_minor)).toBe(2000);
    expect(await walletBalance(victimId)).toBe(before - 1000);
    before = await walletBalance(victimId);
    const down = await cashback.adjustBoost({
      boostId: victimBoost.id, ownerUserId: victimId, budgetMinor: 1500,
    });
    expect(Number(down.budget_minor)).toBe(1500);
    expect(await walletBalance(victimId)).toBe(before + 500);
    before = await walletBalance(victimId);
    const closed = await cashback.closeBoost({ boostId: victimBoost.id, ownerUserId: victimId });
    expect(closed.refundedMinor).toBe(1500);
    expect(await walletBalance(victimId)).toBe(before + 1500);
  });

  test('same raw key across kinds for same owner and boost executes each kind once', async () => {
    const key = `${tag}-same-raw-all-kinds`;
    const boost = await mkBoost(victimId, victimBiz, 1000, key);
    let before = await walletBalance(victimId);
    await cashback.adjustBoost({ boostId: boost.id, ownerUserId: victimId, budgetMinor: 2000, idempotencyKey: key });
    expect(await walletBalance(victimId)).toBe(before - 1000);
    // Increase retry with the same key aborts, no second debit.
    await cashback.adjustBoost({ boostId: boost.id, ownerUserId: victimId, budgetMinor: 1000, idempotencyKey: `${tag}-rewind` });
    before = await walletBalance(victimId);
    await expect(cashback.adjustBoost({
      boostId: boost.id, ownerUserId: victimId, budgetMinor: 2000, idempotencyKey: key,
    })).rejects.toMatchObject({ code: 'bonus_journal_replay_without_record' });
    expect(await walletBalance(victimId)).toBe(before);
    const row = (await pool.query('SELECT budget_minor FROM credit_merchant_boosts WHERE id=$1', [boost.id])).rows[0];
    expect(Number(row.budget_minor)).toBe(1000);
    // Decrease and close with that same raw key are distinct kinds.
    before = await walletBalance(victimId);
    await cashback.adjustBoost({ boostId: boost.id, ownerUserId: victimId, budgetMinor: 500, idempotencyKey: key });
    expect(await walletBalance(victimId)).toBe(before + 500);
    before = await walletBalance(victimId);
    const closed = await cashback.closeBoost({ boostId: boost.id, ownerUserId: victimId, idempotencyKey: key });
    expect(closed.refundedMinor).toBe(500);
    expect(await walletBalance(victimId)).toBe(before + 500);
  });

  test('legacy unscoped rows abort only their own retry; planted legacy rows block nobody', async () => {
    // Simulate a pre-fix create: boost row + legacy journal leg in
    // one committed operation, then the post-deploy retry.
    const legacyKey = `${tag}-legacy-create`;
    const legacyBoost = await mkBoost(victimId, victimBiz, 1000, `${tag}-legacy-create-scoped`);
    const client0 = await pool.connect();
    try {
      await client0.query('BEGIN');
      await cashback.walletMove(client0, {
        fromUserId: victimId, amountMinor: 1000, currencyCode: CUR,
        idempotencyKey: `boost-fund:${legacyKey}`,
        referenceType: 'merchant_boost', referenceId: legacyBoost.id,
        reason: 'Merchant boost budget funding',
      });
      await client0.query('COMMIT');
    } catch (e) { await client0.query('ROLLBACK'); throw e; } finally { client0.release(); }
    let before = await walletBalance(victimId);
    await expect(mkBoost(victimId, victimBiz, 1000, legacyKey))
      .rejects.toMatchObject({ code: 'bonus_journal_replay_without_record' });
    expect(await walletBalance(victimId)).toBe(before);
    // The attacker planting that same legacy key shape for their own
    // boost does not block a victim create with a fresh raw key the
    // attacker pre-planted under the legacy namespace.
    const plantedKey = `${tag}-legacy-planted`;
    const attackerBoost = await mkBoost(attackerId, attackerBiz, 100, `${tag}-legacy-planter`);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await cashback.walletMove(client, {
        fromUserId: attackerId, amountMinor: 100, currencyCode: CUR,
        idempotencyKey: `boost-fund:${plantedKey}`,
        referenceType: 'merchant_boost', referenceId: attackerBoost.id,
        reason: 'Merchant boost budget funding',
      });
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    before = await walletBalance(victimId);
    await mkBoost(victimId, victimBiz, 700, plantedKey);
    expect(await walletBalance(victimId)).toBe(before - 700);

    // Legacy increase with the deterministic default key: posted
    // pre-fix, budget rewound by a later decrease, post-deploy
    // re-increase on the default key must abort, not debit again
    // under the scoped key.
    const boost = await mkBoost(victimId, victimBiz, 1000, `${tag}-legacy-increase`);
    const c2 = await pool.connect();
    try {
      await c2.query('BEGIN');
      await cashback.walletMove(c2, {
        fromUserId: victimId, amountMinor: 1000, currencyCode: CUR,
        idempotencyKey: `boost-fund:${boost.id}:2000`,
        referenceType: 'merchant_boost', referenceId: boost.id,
        reason: 'Merchant boost budget increase',
      });
      await c2.query(
        'UPDATE credit_merchant_boosts SET budget_minor=2000, funded_minor=2000 WHERE id=$1', [boost.id]);
      await c2.query('COMMIT');
    } catch (e) { await c2.query('ROLLBACK'); throw e; } finally { c2.release(); }
    await cashback.adjustBoost({
      boostId: boost.id, ownerUserId: victimId, budgetMinor: 1000,
      idempotencyKey: `${tag}-legacy-rewind`,
    });
    before = await walletBalance(victimId);
    await expect(cashback.adjustBoost({ boostId: boost.id, ownerUserId: victimId, budgetMinor: 2000 }))
      .rejects.toMatchObject({ code: 'bonus_journal_replay_without_record' });
    expect(await walletBalance(victimId)).toBe(before);
    const row = (await pool.query('SELECT budget_minor FROM credit_merchant_boosts WHERE id=$1', [boost.id])).rows[0];
    expect(Number(row.budget_minor)).toBe(1000);
  });

  test('crafted hashed-form raw key increase actually debits', async () => {
    const crypto = require('crypto');
    const boost = await mkBoost(victimId, victimBiz, 1000, `${tag}-crafted-create`);
    const longKey = `${tag}-${'b'.repeat(160)}`;
    let before = await walletBalance(victimId);
    await cashback.adjustBoost({ boostId: boost.id, ownerUserId: victimId, budgetMinor: 2000, idempotencyKey: longKey });
    expect(await walletBalance(victimId)).toBe(before - 1000);
    await cashback.adjustBoost({
      boostId: boost.id, ownerUserId: victimId, budgetMinor: 1000,
      idempotencyKey: `${tag}-crafted-down`,
    });
    const crafted = `h:${crypto.createHash('sha256').update(`boost-fund:${longKey}`).digest('hex')}`;
    before = await walletBalance(victimId);
    const adjusted = await cashback.adjustBoost({
      boostId: boost.id, ownerUserId: victimId, budgetMinor: 2000, idempotencyKey: crafted,
    });
    expect(Number(adjusted.budget_minor)).toBe(2000);
    expect(await walletBalance(victimId)).toBe(before - 1000);
  });

  test('payoutBoost replay is per payout entity and does not double-issue', async () => {
    // Keys are system-derived per job/order (see service comment);
    // distinct entities for distinct users issue independently and
    // a sweep retry of the same key replays without a second lot.
    const a = await cashback.payoutBoost({
      userId: victimId, currencyCode: CUR, payoutMinor: 10000,
      referenceType: 'job', referenceId: `${tag}-job-1`,
      idempotencyKey: `payout-boost:job:${tag}-job-1`, vertical: 'jobs',
    });
    expect(a.boosted).toBe(true);
    expect(a.bonusMinor).toBe(200);
    const retry = await cashback.payoutBoost({
      userId: victimId, currencyCode: CUR, payoutMinor: 10000,
      referenceType: 'job', referenceId: `${tag}-job-1`,
      idempotencyKey: `payout-boost:job:${tag}-job-1`, vertical: 'jobs',
    });
    expect(retry.replay).toBe(true);
    expect(retry.bonusMinor).toBe(200);
    const b = await cashback.payoutBoost({
      userId: attackerId, currencyCode: CUR, payoutMinor: 10000,
      referenceType: 'job', referenceId: `${tag}-job-2`,
      idempotencyKey: `payout-boost:job:${tag}-job-2`, vertical: 'jobs',
    });
    expect(b.boosted).toBe(true);
    const lots = await pool.query(
      `SELECT COUNT(*)::int AS n FROM credit_bonus_lots
        WHERE idempotency_key=$1`, [`payout-boost:job:${tag}-job-1`]);
    expect(lots.rows[0].n).toBe(1);
  });
});
