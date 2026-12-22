'use strict';
// Station consent + selected-station workspace lifecycle DB suite
// (2026-12-22): preview facts before PIN, signed consent gate,
// availability enforcement, workspace read model, transaction-bound
// ratings/complaints, completion notices. Money fails closed.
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

describeDb('station consent and workspace lifecycle', () => {
  jest.setTimeout(60000);
  let pool; let cashback; let stations; let credit;
  let ownerId; let customerId; let strangerId; let adminId; let station; let priorRail;
  const tag = `scw${Date.now()}`;

  const seedWallet = async (uid, amount, cur, key) => credit.loadCustomerCredit({
    customerId: uid, amountCents: amount, currencyCode: cur,
    idempotencyKey: `${tag}-${key}`, actorUserId: adminId,
    reason: 'Test seed', referenceType: 'test_seed', referenceId: tag,
  });

  beforeAll(async () => {
    pool = require('../db');
    cashback = require('../services/creditCashbackService');
    stations = require('../services/creditStationsService');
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
    ownerId = await mk('owner');
    customerId = await mk('customer');
    strangerId = await mk('stranger');
    adminId = await mk('admin', 'admin');
    process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID = adminId;
    const registered = await stations.registerStation({
      ownerUserId: ownerId, name: `${tag} Station`, countryCode: 'US',
    });
    station = await stations.adminVerifyStation({
      stationId: registered.id, adminUserId: adminId,
      trainingCompleted: true, identityVerified: true,
    });
    await seedWallet(ownerId, 200000, 'CAD', 'seed-owner');
    await stations.buyInventory({
      stationId: station.id, ownerUserId: ownerId, amountMinor: 100000,
      currencyCode: 'CAD', idempotencyKey: `${tag}-inv`,
    });
    await stations.setPin({ userId: customerId, pin: '1234' });
  });

  afterAll(async () => {
    if (priorRail !== null) {
      await pool.query(`UPDATE feature_flags SET is_enabled=$1 WHERE key='oxsteed_credit_enabled'`, [priorRail]).catch(() => {});
    }
  });

  test('preview shows exact facts, confirm needs signed consent, notices land', async () => {
    const session = await stations.createSession({
      stationId: station.id, ownerUserId: ownerId, kind: 'cash_out',
      amountMinor: 10000, currencyCode: 'CAD', spreadBps: 100,
    });
    expect(session.qrPayload).toMatch(/^https?:\/\/.+\/oxsteed-credit\/station-confirm\?t=.+&s=/);
    expect(session.qrPayload).toContain(session.sessionId);
    expect(session.feeMinor).toBe(100);
    expect(session.cashMinor).toBe(9900);

    const preview = await stations.previewSession({ token: session.token, sessionId: session.sessionId });
    expect(preview.consent).toMatchObject({
      stationId: station.id, kind: 'cash_out',
      direction: 'give_credit_receive_cash',
      amountMinor: 10000, feeMinor: 100, cashMinor: 9900, currencyCode: 'CAD',
    });
    expect(preview.consent.expiresAt).toBeTruthy();
    expect(preview.consentToken).toBe(session.consentToken);
    // Wrong session id keying fails closed.
    await expect(stations.previewSession({
      token: session.token, sessionId: '33333333-3333-4333-8333-333333333333',
    })).rejects.toMatchObject({ code: 'station_session_not_found' });

    // No consent and forged consent both refuse before PIN/attempts.
    await seedWallet(customerId, 50000, 'CAD', 'seed-customer');
    await expect(stations.confirmSession({
      token: session.token, agentCode: session.agentCode,
      customerUserId: customerId, pin: '1234',
    })).rejects.toMatchObject({ code: 'station_consent_required' });
    await expect(stations.confirmSession({
      token: session.token, agentCode: session.agentCode,
      customerUserId: customerId, pin: '1234', consentToken: 'v1.1.deadbeef',
    })).rejects.toMatchObject({ code: 'station_consent_invalid' });
    const attempts = await pool.query(
      'SELECT attempts FROM credit_station_sessions WHERE id=$1', [session.sessionId]);
    expect(attempts.rows[0].attempts).toBe(0);

    const done = await stations.confirmSession({
      token: session.token, consentToken: preview.consentToken,
      agentCode: session.agentCode, customerUserId: customerId, pin: '1234',
    });
    expect(done.cashMinor).toBe(9900);
    expect(done.feeMinor).toBe(100);
    expect(done.completionNotices.customer).toBe(true);
    expect(done.completionNotices.owner).toBe(true);
    const notices = await pool.query(
      `SELECT user_id, type FROM notifications
        WHERE type='credit_station_transaction_completed'
          AND user_id IN ($1,$2)`, [customerId, ownerId]);
    expect(notices.rows.length).toBeGreaterThanOrEqual(2);
    // Stash for feedback tests.
    station._txId = done.transaction.id;
  });

  test('ratings and complaints bind to the customer transaction once', async () => {
    const txId = station._txId;
    expect(txId).toBeTruthy();
    // Stranger, missing transaction, and wrong station all refuse.
    await expect(stations.rateStation({
      stationId: station.id, customerUserId: strangerId, transactionId: txId, rating: 5,
    })).rejects.toMatchObject({ code: 'station_transaction_not_found' });
    await expect(stations.rateStation({
      stationId: station.id, customerUserId: customerId, rating: 5,
    })).rejects.toMatchObject({ code: 'station_transaction_required' });
    await expect(stations.complain({
      stationId: station.id, customerUserId: strangerId,
      transactionId: txId, category: 'cash_short', body: 'short',
    })).rejects.toMatchObject({ code: 'station_transaction_not_found' });
    await expect(stations.complain({
      stationId: station.id, customerUserId: customerId,
      transactionId: txId, category: 'nonsense', body: 'x',
    })).rejects.toMatchObject({ code: 'station_complaint_category_invalid' });

    const rated = await stations.rateStation({
      stationId: station.id, customerUserId: customerId, transactionId: txId, rating: 4,
    });
    expect(rated).toMatchObject({ rating: 4, count: 1, alreadyRated: false });
    const replay = await stations.rateStation({
      stationId: station.id, customerUserId: customerId, transactionId: txId, rating: 4,
    });
    expect(replay).toMatchObject({ count: 1, alreadyRated: true });
    await expect(stations.rateStation({
      stationId: station.id, customerUserId: customerId, transactionId: txId, rating: 1,
    })).rejects.toMatchObject({ code: 'station_rating_already_recorded' });

    const complaint = await stations.complain({
      stationId: station.id, customerUserId: customerId,
      transactionId: txId, category: 'cash_short', body: 'cash was short',
    });
    expect(complaint.transaction_id).toBe(txId);
    await expect(stations.complain({
      stationId: station.id, customerUserId: customerId,
      transactionId: txId, category: 'cash_short', body: 'again',
    })).rejects.toMatchObject({ code: 'station_complaint_already_open' });

    const mine = await stations.myStationTransactions(customerId);
    const row = mine.find((r) => r.id === txId);
    expect(row).toMatchObject({ my_rating: 4, has_open_complaint: true, cash_minor: 9900 });
  });

  test('availability toggle cancels open QRs and blocks create/preview/reserve', async () => {
    const session = await stations.createSession({
      stationId: station.id, ownerUserId: ownerId, kind: 'cash_in',
      amountMinor: 5000, currencyCode: 'CAD',
    });
    const off = await stations.setAvailability({
      stationId: station.id, ownerUserId: ownerId, cashInAvailable: false,
    });
    expect(off.station.cash_in_available).toBe(false);
    expect(off.cancelledSessions).toBeGreaterThanOrEqual(1);
    const row = await pool.query(
      'SELECT status FROM credit_station_sessions WHERE id=$1', [session.sessionId]);
    expect(row.rows[0].status).toBe('cancelled');
    await expect(stations.previewSession({ token: session.token }))
      .rejects.toMatchObject({ code: 'station_session_closed' });
    await expect(stations.createSession({
      stationId: station.id, ownerUserId: ownerId, kind: 'cash_in',
      amountMinor: 5000, currencyCode: 'CAD',
    })).rejects.toMatchObject({ code: 'station_kind_unavailable' });
    await expect(stations.reserve({
      stationId: station.id, customerUserId: customerId, kind: 'cash_in',
      amountMinor: 5000, currencyCode: 'CAD',
    })).rejects.toMatchObject({ code: 'station_kind_unavailable' });
    // Cash-out still works while cash-in is off.
    const out = await stations.createSession({
      stationId: station.id, ownerUserId: ownerId, kind: 'cash_out',
      amountMinor: 5000, currencyCode: 'CAD', spreadBps: 0,
    });
    expect(out.cashMinor).toBe(5000);
    await stations.setAvailability({
      stationId: station.id, ownerUserId: ownerId, cashInAvailable: true,
    });
    // Non-owner cannot toggle.
    await expect(stations.setAvailability({
      stationId: station.id, ownerUserId: strangerId, cashOutAvailable: false,
    })).rejects.toMatchObject({ code: 'station_forbidden' });
  });

  test('workspace is owner-checked with inventory, history, complaints', async () => {
    await expect(stations.stationWorkspace(station.id, strangerId))
      .rejects.toMatchObject({ code: 'station_forbidden' });
    const ws = await stations.stationWorkspace(station.id, ownerId);
    expect(ws.station.id).toBe(station.id);
    expect(ws.station.rating).toBe(4);
    const usd = ws.inventory.find((i) => i.currencyCode === 'CAD');
    expect(usd.availableMinor).toBe(usd.balanceMinor - usd.reservedMinor);
    expect(ws.transactions.some((t) => t.id === station._txId)).toBe(true);
    expect(ws.complaints.some((c) => c.transaction_id === station._txId)).toBe(true);
    expect(ws.openSessions.every((s) => !s.token_hash && !s.agent_code_hash)).toBe(true);
  });

  test('reversal request and completion notify both parties', async () => {
    const txId = station._txId;
    const pending = await stations.reverseSameDay({ transactionId: txId, actorUserId: customerId });
    expect(pending.pendingConfirmation).toBe(true);
    expect(pending.waitingFor).toBe('station_owner');
    const done = await stations.reverseSameDay({ transactionId: txId, actorUserId: ownerId });
    expect(done.reversal.kind).toBe('reversal');
    expect(done.completionNotices.customer).toBe(true);
    expect(done.completionNotices.owner).toBe(true);
    const notices = await pool.query(
      `SELECT type, COUNT(*)::int AS n FROM notifications
        WHERE type IN ('credit_station_reversal_requested','credit_station_reversal_completed')
          AND user_id IN ($1,$2) GROUP BY type`, [customerId, ownerId]);
    const byType = Object.fromEntries(notices.rows.map((r) => [r.type, r.n]));
    expect(byType.credit_station_reversal_requested).toBeGreaterThanOrEqual(1);
    expect(byType.credit_station_reversal_completed).toBeGreaterThanOrEqual(2);
  });
});
