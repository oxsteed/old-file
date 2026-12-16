'use strict';
// PR #1042 fix round 7 slice C: savings circle consent, key
// namespace, creator-last position and close policy. Money fails
// closed; nobody is enrolled without accepting the terms.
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
process.env.OXSTEED_CREDIT_MAX_TOTAL_ISSUANCE_CENTS = '999999999';
if (valid) { process.env.DATABASE_URL = TEST_URL; }

describeDb('credit wiring fix7 slice C circles', () => {
  jest.setTimeout(60000);
  let pool; let cashback; let stations; let credit;
  let adminId;
  const tag = `fx7c${Date.now()}`;
  let seq = 0;
  const mkUser = async (role = 'customer', firstName = null) => {
    seq += 1;
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role)
       VALUES ($1,'x',$2,'Test',$3) RETURNING id`,
      [`${tag}-${seq}@example.invalid`, firstName || `U${seq}`, role]);
    return rows[0].id;
  };
  const seed = async (uid, amount, key) => credit.loadCustomerCredit({
    customerId: uid, amountCents: amount, currencyCode: 'USD',
    idempotencyKey: `${tag}-${key}`, actorUserId: adminId,
    reason: 'Test seed', referenceType: 'test_seed', referenceId: tag,
  });
  const balance = async (uid) => {
    const { rows } = await pool.query(
      `SELECT balance_cents FROM oxsteed_credit_accounts
        WHERE account_type='customer_wallet' AND customer_id=$1 AND currency_code='USD'`, [uid]);
    return rows[0] ? Number(rows[0].balance_cents) : 0;
  };
  let circleSeq = 0;
  const mkCircle = async (creator, invitees, opts = {}) => {
    circleSeq += 1;
    const circle = await stations.createCircle({
      name: `${tag} circle ${circleSeq}`, currencyCode: 'USD',
      contributionMinor: opts.contributionMinor || 1000,
      cycleDays: opts.cycleDays || 30,
      createdBy: creator, memberUserIds: invitees,
      idempotencyKey: opts.idempotencyKey || `${tag}-create-${circleSeq}`,
    });
    if (opts.accept !== false) {
      for (const uid of invitees) {
        await stations.acceptCircleInvite({ circleId: circle.id, userId: uid });
      }
    }
    return circle;
  };
  const contributeAll = async (circle, uids, cycle) => {
    for (const uid of uids) {
      await stations.circleContribute({
        circleId: circle.id, userId: uid,
        idempotencyKey: `${tag}-contrib-${circle.id}-${cycle}-${uid}`,
        expectedCycle: cycle, expectedAmountMinor: 1000,
      });
    }
  };

  beforeAll(async () => {
    pool = require('../db');
    cashback = require('../services/creditCashbackService');
    stations = require('../services/creditStationsService');
    credit = require('../services/oxsteedCreditService');
    await pool.query(
      `INSERT INTO feature_flags (key, is_enabled) VALUES ('oxsteed_credit_enabled', TRUE)
       ON CONFLICT (key) DO UPDATE SET is_enabled=TRUE`).catch(() => null);
    await cashback.setConfig({ key: 'enabled', value: true, actorUserId: null });
    adminId = await mkUser('admin');
    process.env.OXSTEED_CREDIT_SERVICE_ADMIN_ID = adminId;
  });

  test('invited member can read terms but cannot contribute or payout', async () => {
    const [a, b] = [await mkUser(), await mkUser()];
    await seed(a, 10000, 'inv-a'); await seed(b, 10000, 'inv-b');
    const circle = await mkCircle(a, [b], { accept: false });
    expect(circle.status).toBe('forming');
    const view = await stations.getCircle({ circleId: circle.id, userId: b });
    expect(view.myStatus).toBe('invited');
    expect(view.myPayoutOrder).toBe(1);
    expect(view.terms.firstRecipientUserId).toBe(b);
    expect(view.terms.creatorPayoutOrder).toBe(2);
    expect(view.terms.totalCommitmentMinor).toBe(2000);
    expect(view.terms.potMinor).toBe(2000);
    // Display names only, never email or phone.
    for (const m of view.members) {
      expect(m.display_name).toBeTruthy();
      expect(m.email).toBeUndefined();
      expect(m.phone).toBeUndefined();
    }
    await expect(stations.circleContribute({
      circleId: circle.id, userId: b, idempotencyKey: `${tag}-inv-contrib`,
    })).rejects.toMatchObject({ code: 'circle_consent_required', statusCode: 403 });
    await expect(stations.circlePayout({ circleId: circle.id, actorUserId: b }))
      .rejects.toMatchObject({ code: 'circle_consent_required', statusCode: 403 });
    // The creator cannot fund a forming circle either.
    await expect(stations.circleContribute({
      circleId: circle.id, userId: a, idempotencyKey: `${tag}-inv-creator`,
    })).rejects.toMatchObject({ code: 'circle_inactive' });
    const mine = await stations.listMyCircles({ userId: b });
    const listed = mine.find((c) => String(c.id) === String(circle.id));
    expect(listed.my_status).toBe('invited');
    expect(listed.invite_expires_at).toBeTruthy();
    const notes = await pool.query(
      `SELECT 1 FROM notifications WHERE user_id=$1 AND type='credit_circle_invited'`, [b]);
    expect(notes.rows.length).toBeGreaterThan(0);
    // Accepting activates a two-member circle and money can move.
    const accepted = await stations.acceptCircleInvite({ circleId: circle.id, userId: b });
    expect(accepted.activated).toBe(true);
    expect(accepted.circle.status).toBe('active');
  });

  test('decline blocks activation and creator cancels the forming circle', async () => {
    const [a, b, c] = [await mkUser(), await mkUser(), await mkUser()];
    const circle = await mkCircle(a, [b, c], { accept: false });
    await stations.declineCircleInvite({ circleId: circle.id, userId: b });
    const cAccept = await stations.acceptCircleInvite({ circleId: circle.id, userId: c });
    expect(cAccept.activated).toBe(false);
    expect(cAccept.circle.status).toBe('forming');
    await expect(stations.acceptCircleInvite({ circleId: circle.id, userId: b }))
      .rejects.toMatchObject({ code: 'circle_invite_not_pending' });
    await expect(stations.circleContribute({
      circleId: circle.id, userId: c, idempotencyKey: `${tag}-decline-contrib`,
    })).rejects.toMatchObject({ code: 'circle_inactive' });
    const closed = await stations.closeCircle({ circleId: circle.id, actorUserId: a });
    expect(closed.circle.status).toBe('closed');
    expect(closed.refunded).toHaveLength(0);
  });

  test('concurrent accepts activate exactly once', async () => {
    const [a, b, c] = [await mkUser(), await mkUser(), await mkUser()];
    const circle = await mkCircle(a, [b, c], { accept: false });
    const results = await Promise.all([
      stations.acceptCircleInvite({ circleId: circle.id, userId: b }),
      stations.acceptCircleInvite({ circleId: circle.id, userId: c }),
    ]);
    expect(results.filter((r) => r.activated)).toHaveLength(1);
    const view = await stations.getCircle({ circleId: circle.id, userId: a });
    expect(view.circle.status).toBe('active');
    const notes = await pool.query(
      `SELECT COUNT(*)::int AS n FROM notifications
        WHERE user_id=$1 AND type='credit_circle_activated'`, [a]);
    expect(notes.rows[0].n).toBe(1);
  });

  test('expired invite cannot accept', async () => {
    const [a, b] = [await mkUser(), await mkUser()];
    const circle = await mkCircle(a, [b], { accept: false });
    await pool.query(
      `UPDATE credit_savings_circle_members
          SET invited_at = NOW() - INTERVAL '15 days'
        WHERE circle_id=$1 AND user_id=$2`, [circle.id, b]);
    await expect(stations.acceptCircleInvite({ circleId: circle.id, userId: b }))
      .rejects.toMatchObject({ code: 'circle_invite_expired' });
    const closed = await stations.closeCircle({ circleId: circle.id, actorUserId: a });
    expect(closed.circle.status).toBe('closed');
  });

  test('create requires a key, replays same terms, conflicts on different terms', async () => {
    const [a, b, c] = [await mkUser(), await mkUser(), await mkUser()];
    await expect(stations.createCircle({
      name: `${tag} nokey`, currencyCode: 'USD', contributionMinor: 1000,
      createdBy: a, memberUserIds: [b],
    })).rejects.toMatchObject({ code: 'circle_idempotency_required' });
    const key = `${tag}-create-replay`;
    const first = await stations.createCircle({
      name: `${tag} replay`, currencyCode: 'USD', contributionMinor: 1000,
      createdBy: a, memberUserIds: [b], idempotencyKey: key,
    });
    const replay = await stations.createCircle({
      name: `${tag} replay`, currencyCode: 'USD', contributionMinor: 1000,
      createdBy: a, memberUserIds: [b], idempotencyKey: key,
    });
    expect(replay.id).toBe(first.id);
    expect(replay.replay).toBe(true);
    await expect(stations.createCircle({
      name: `${tag} replay`, currencyCode: 'USD', contributionMinor: 2000,
      createdBy: a, memberUserIds: [b], idempotencyKey: key,
    })).rejects.toMatchObject({ code: 'circle_idempotency_conflict' });
    await expect(stations.createCircle({
      name: `${tag} replay`, currencyCode: 'USD', contributionMinor: 1000,
      createdBy: a, memberUserIds: [c], idempotencyKey: key,
    })).rejects.toMatchObject({ code: 'circle_idempotency_conflict' });
    const members = await pool.query(
      'SELECT COUNT(*)::int AS n FROM credit_savings_circle_members WHERE circle_id=$1',
      [first.id]);
    expect(members.rows[0].n).toBe(2);
  });

  test('crafted payout and refund keys cannot plant same-circle or cross-circle', async () => {
    const [a, b] = [await mkUser(), await mkUser()];
    await seed(a, 20000, 'plant-a'); await seed(b, 20000, 'plant-b');
    const circle = await mkCircle(a, [b]);
    const other = await mkCircle(a, [b]);
    // Plant attempts against this circle and the other circle.
    await stations.circleContribute({
      circleId: circle.id, userId: a,
      idempotencyKey: `circle-payout:${circle.id}:1`,
    });
    await stations.circleContribute({
      circleId: circle.id, userId: b,
      idempotencyKey: `circle-refund:${other.id}:1:${b}`,
    });
    const payout = await stations.circlePayout({ circleId: circle.id, actorUserId: a });
    expect(payout.recipientUserId).toBe(b);
    expect(payout.amountMinor).toBe(2000);
    // The other circle closes and refunds despite the cross plant.
    await stations.circleContribute({
      circleId: other.id, userId: b, idempotencyKey: `${tag}-other-b`,
    });
    const beforeB = await balance(b);
    const closed = await stations.closeCircle({ circleId: other.id, actorUserId: a });
    expect(closed.circle.status).toBe('closed');
    expect(closed.refunded).toHaveLength(1);
    expect(await balance(b)).toBe(beforeB + 1000);
    // Same-circle refund plant: contribute spelling the refund key,
    // then close before first payout and get refunded.
    const third = await mkCircle(a, [b]);
    await stations.circleContribute({
      circleId: third.id, userId: a,
      idempotencyKey: `circle-refund:${third.id}:1:${a}`,
    });
    const beforeA = await balance(a);
    const closedThird = await stations.closeCircle({ circleId: third.id, actorUserId: a });
    expect(closedThird.refunded).toHaveLength(1);
    expect(await balance(a)).toBe(beforeA + 1000);
  });

  test('contribution key reuse across cycles conflicts, across circles debits', async () => {
    const [a, b] = [await mkUser(), await mkUser()];
    await seed(a, 20000, 'reuse-a'); await seed(b, 20000, 'reuse-b');
    const circle = await mkCircle(a, [b]);
    const second = await mkCircle(a, [b]);
    const raw = `${tag}-shared-raw`;
    await stations.circleContribute({ circleId: circle.id, userId: a, idempotencyKey: raw });
    const beforeA = await balance(a);
    await stations.circleContribute({ circleId: second.id, userId: a, idempotencyKey: raw });
    expect(await balance(a)).toBe(beforeA - 1000);
    await stations.circleContribute({
      circleId: circle.id, userId: b, idempotencyKey: `${tag}-reuse-b1`,
    });
    await stations.circlePayout({ circleId: circle.id, actorUserId: a });
    // Same raw key in cycle 2 without naming cycle 1: conflict, and
    // no debit. Naming cycle 1 replays the original entry.
    const beforeCycle2 = await balance(a);
    await expect(stations.circleContribute({
      circleId: circle.id, userId: a, idempotencyKey: raw, expectedCycle: 2,
    })).rejects.toMatchObject({ code: 'circle_idempotency_conflict' });
    const replay = await stations.circleContribute({
      circleId: circle.id, userId: a, idempotencyKey: raw, expectedCycle: 1,
    });
    expect(replay.replay).toBe(true);
    expect(Number(replay.entry.cycle)).toBe(1);
    expect(await balance(a)).toBe(beforeCycle2);
  });

  test('creator last and close gate after first payout', async () => {
    const [a, b, c] = [await mkUser(), await mkUser(), await mkUser()];
    for (const [i, uid] of [a, b, c].entries()) await seed(uid, 20000, `gate-${i}`);
    const circle = await mkCircle(a, [b, c]);
    await contributeAll(circle, [a, b, c], 1);
    const payout = await stations.circlePayout({ circleId: circle.id, actorUserId: a });
    expect(payout.recipientUserId).toBe(b);
    // Cycle 2 partial: neither creator nor member can close early.
    await stations.circleContribute({
      circleId: circle.id, userId: c, idempotencyKey: `${tag}-gate-c2`,
    });
    await expect(stations.closeCircle({ circleId: circle.id, actorUserId: a }))
      .rejects.toMatchObject({ code: 'circle_close_too_early' });
    await expect(stations.closeCircle({ circleId: circle.id, actorUserId: c }))
      .rejects.toMatchObject({ code: 'circle_close_too_early' });
    // Admin can close anytime and the partial cycle refunds.
    const beforeC = await balance(c);
    const closed = await stations.closeCircle({ circleId: circle.id, actorUserId: adminId });
    expect(closed.circle.status).toBe('closed');
    expect(closed.refunded).toHaveLength(1);
    expect(await balance(c)).toBe(beforeC + 1000);
  });

  test('creator close before first payout refunds contributions', async () => {
    const [a, b] = [await mkUser(), await mkUser()];
    await seed(a, 10000, 'early-a'); await seed(b, 10000, 'early-b');
    const circle = await mkCircle(a, [b]);
    await contributeAll(circle, [a, b], 1);
    const beforeA = await balance(a);
    const beforeB = await balance(b);
    const closed = await stations.closeCircle({ circleId: circle.id, actorUserId: a });
    expect(closed.refunded).toHaveLength(2);
    expect(await balance(a)).toBe(beforeA + 1000);
    expect(await balance(b)).toBe(beforeB + 1000);
  });

  test('blocked, banned, suspended and deleted members are rejected', async () => {
    const a = await mkUser();
    const banned = await mkUser();
    await pool.query('UPDATE users SET is_banned=TRUE WHERE id=$1', [banned]);
    await expect(mkCircle(a, [banned], { accept: false }))
      .rejects.toMatchObject({ code: 'circle_member_ineligible' });
    const suspended = await mkUser();
    await pool.query('UPDATE users SET is_suspended=TRUE WHERE id=$1', [suspended]);
    await expect(mkCircle(a, [suspended], { accept: false }))
      .rejects.toMatchObject({ code: 'circle_member_ineligible' });
    const deleted = await mkUser();
    await pool.query('UPDATE users SET deleted_at=NOW() WHERE id=$1', [deleted]);
    await expect(mkCircle(a, [deleted], { accept: false }))
      .rejects.toMatchObject({ code: 'circle_member_ineligible' });
    const blocker = await mkUser();
    await pool.query(
      'INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1,$2)', [blocker, a]);
    await expect(mkCircle(a, [blocker], { accept: false }))
      .rejects.toMatchObject({ code: 'circle_member_blocked' });
    const blockedByCreator = await mkUser();
    await pool.query(
      'INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1,$2)', [a, blockedByCreator]);
    await expect(mkCircle(a, [blockedByCreator], { accept: false }))
      .rejects.toMatchObject({ code: 'circle_member_blocked' });
  });

  test('kill switch blocks create and contribute but close still refunds', async () => {
    const [a, b] = [await mkUser(), await mkUser()];
    await seed(a, 10000, 'kill-a'); await seed(b, 10000, 'kill-b');
    const circle = await mkCircle(a, [b]);
    await stations.circleContribute({
      circleId: circle.id, userId: b, idempotencyKey: `${tag}-kill-b1`,
    });
    await cashback.setConfig({ key: 'enabled', value: false, actorUserId: adminId });
    try {
      await expect(stations.circleContribute({
        circleId: circle.id, userId: a, idempotencyKey: `${tag}-kill-a1`,
      })).rejects.toMatchObject({ code: 'bonus_disabled' });
      const beforeB = await balance(b);
      const closed = await stations.closeCircle({ circleId: circle.id, actorUserId: a });
      expect(closed.circle.status).toBe('closed');
      expect(await balance(b)).toBe(beforeB + 1000);
    } finally {
      await cashback.setConfig({ key: 'enabled', value: true, actorUserId: adminId });
    }
  });

  test('grandfathered active circle with creator first still pays', async () => {
    const [a, b] = [await mkUser(), await mkUser()];
    await seed(a, 10000, 'grand-a'); await seed(b, 10000, 'grand-b');
    const { rows } = await pool.query(
      `INSERT INTO credit_savings_circles
         (name, currency_code, contribution_minor, cycle_days, status, created_by)
       VALUES ($1,'USD',1000,30,'active',$2) RETURNING *`,
      [`${tag} grandfather`, a]);
    const circle = rows[0];
    await pool.query(
      `INSERT INTO credit_savings_circle_members (circle_id, user_id, payout_order, status)
       VALUES ($1,$2,1,'active'),($1,$3,2,'active')`, [circle.id, a, b]);
    await contributeAll(circle, [a, b], 1);
    const payout = await stations.circlePayout({ circleId: circle.id, actorUserId: a });
    expect(payout.recipientUserId).toBe(a);
    expect(payout.amountMinor).toBe(2000);
  });

  test('contribution cap keeps pot math in safe integers', async () => {
    const [a, b] = [await mkUser(), await mkUser()];
    await expect(stations.createCircle({
      name: `${tag} huge`, currencyCode: 'USD',
      contributionMinor: Number.MAX_SAFE_INTEGER,
      createdBy: a, memberUserIds: [b], idempotencyKey: `${tag}-huge`,
    })).rejects.toMatchObject({ code: 'circle_contribution_too_large' });
  });

  test('member search is prefix, eligible only, and leaks no contact data', async () => {
    const a = await mkUser();
    const findable = await mkUser('customer', `Zzfind${seq}`);
    const banned = await mkUser('customer', `Zzfind${seq}banned`);
    await pool.query('UPDATE users SET is_banned=TRUE WHERE id=$1', [banned]);
    const results = await stations.searchCircleMembers({ requesterId: a, query: 'Zzfind' });
    const ids = results.map((r) => String(r.id));
    expect(ids).toContain(String(findable));
    expect(ids).not.toContain(String(banned));
    for (const r of results) {
      expect(r.displayName).toBeTruthy();
      expect(r.email).toBeUndefined();
      expect(r.phone).toBeUndefined();
    }
    expect(await stations.searchCircleMembers({ requesterId: a, query: 'Z' })).toEqual([]);
    // Email search needs the full address; a prefix finds nobody.
    const emailRow = await pool.query('SELECT email FROM users WHERE id=$1', [findable]);
    const byEmail = await stations.searchCircleMembers({
      requesterId: a, query: emailRow.rows[0].email,
    });
    expect(byEmail.map((r) => String(r.id))).toContain(String(findable));
    const byPrefix = await stations.searchCircleMembers({
      requesterId: a, query: emailRow.rows[0].email.slice(0, 8),
    });
    expect(byPrefix.map((r) => String(r.id))).not.toContain(String(findable));
  });

  test('stored create key never leaves the API and bad ids are 404', async () => {
    const [a, b] = [await mkUser(), await mkUser()];
    const circle = await mkCircle(a, [b], { accept: false });
    expect(circle.idempotency_key).toBeUndefined();
    const view = await stations.getCircle({ circleId: circle.id, userId: b });
    expect(view.circle.idempotency_key).toBeUndefined();
    const mine = await stations.listMyCircles({ userId: b });
    expect(mine.find((c) => String(c.id) === String(circle.id)).idempotency_key).toBeUndefined();
    await expect(stations.getCircle({ circleId: 'not-a-uuid', userId: b }))
      .rejects.toMatchObject({ code: 'circle_not_found', statusCode: 404 });
    await expect(stations.createCircle({
      name: `${tag} badmember`, currencyCode: 'USD', contributionMinor: 1000,
      createdBy: a, memberUserIds: ['not-a-uuid'], idempotencyKey: `${tag}-badmember`,
    })).rejects.toMatchObject({ code: 'circle_member_unknown' });
  });
});
