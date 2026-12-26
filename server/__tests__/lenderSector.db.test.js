'use strict';

jest.unmock('pg');
jest.unmock('../utils/transaction');

const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');

const sectorOptIn = process.env.LENDER_SECTOR_DB_TEST === '1';
const database = sectorOptIn ? disposableDatabaseOptIn('LENDER_SECTOR_TEST_DATABASE_URL') : '';
if (database) process.env.DATABASE_URL = database;

const request = require('supertest');
const express = require('express');
const db = require('../db');
const lenderRoutes = require('../routes/lender');
const adminLenderRoutes = require('../routes/adminLender');
const { assertDistinctAdmins } = require('../services/lender/dualApproval');
const raiseService = require('../services/lender/raiseService');
const fundingService = require('../services/lender/fundingService');
const inviteService = require('../services/lender/inviteService');
const { computeLenderInterestOnlyReturn } = require('../validation/lenderInterestOnlyReturn');

function auth(app, user) {
  return (req, res, next) => {
    req.user = user;
    next();
  };
}

const dbReady = sectorOptIn && Boolean(database);

(dbReady ? describe : describe.skip)('lender sector', () => {
  let adminA;
  let adminB;
  let adminC;
  let lenderUser;
  let app;

  beforeAll(async () => {
    const mkUser = async (email, role = 'admin') => {
      const { rows } = await db.query(
        `INSERT INTO users (email, password_hash, role, first_name, last_name, terms_accepted, terms_accepted_at, didit_status, didit_verified_at)
         VALUES ($1, 'x', $2, 'T', 'U', true, NOW(), 'verified', NOW())
         RETURNING id, email, role`,
        [email, role],
      );
      return rows[0];
    };
    adminA = await mkUser(`lender-admin-a-${Date.now()}@example.com`);
    adminB = await mkUser(`lender-admin-b-${Date.now()}@example.com`);
    adminC = await mkUser(`lender-admin-c-${Date.now()}@example.com`);
    lenderUser = await mkUser(`lender-user-${Date.now()}@example.com`, 'customer');

    await db.query(
      `INSERT INTO access_grants (user_id, capability, subject_type, subject_key, status, provenance, policy_version, granted_by)
       VALUES ($1, 'lender.participate', 'self', 'self', 'active', 'invite', 'lender-participate-policy-1', $2)`,
      [lenderUser.id, adminB.id],
    );

    app = express();
    app.use(express.json());
    app.use('/api/lender', (req, _res, next) => { req.user = lenderUser; next(); }, lenderRoutes);
    app.use('/api/admin/lender', (req, _res, next) => { req.user = adminA; next(); }, adminLenderRoutes);
  });

  test('shared math sanity $100k @ 8%', () => {
    const result = computeLenderInterestOnlyReturn({
      principalCents: 10_000_000,
      annualRateBps: 800,
      termMonths: 12,
      payoutIntervalMonths: 1,
      interestStartDate: '2026-01-01',
    });
    expect(result.ok).toBe(true);
    expect(result.schedule.paymentPerFullPeriodCents).toBe(66667);
  });

  test('self-approval is rejected', () => {
    expect(() => assertDistinctAdmins('a', 'a')).toThrow();
  });

  test('invite send requires distinct administrator', async () => {
    const { invitation } = await inviteService.proposeInvitation({
      email: `invite-${Date.now()}@example.com`,
      createdBy: adminA.id,
    });
    await expect(inviteService.approveInvitationSend({
      invitationId: invitation.id,
      approverId: adminA.id,
    })).rejects.toMatchObject({ code: 'lender_self_approval_forbidden' });
  });

  test('raise open requires two distinct administrators', async () => {
    const raise = await raiseService.createRaise({
      title: 'Test raise',
      goalCents: 1_000_000,
      annualRateBps: 800,
      termMonths: 12,
      createdBy: adminA.id,
    });
    await raiseService.submitRaiseForOpen({ raiseId: raise.id, requesterId: adminA.id });
    await raiseService.approveRaiseOpen({ raiseId: raise.id, approverId: adminB.id, stage: 'first' });
    const opened = await raiseService.approveRaiseOpen({ raiseId: raise.id, approverId: adminC.id, stage: 'second' });
    expect(opened.status).toBe('open');
  });

  test('oversubscription fails closed', async () => {
    const raise = await raiseService.createRaise({
      title: 'Tiny raise',
      goalCents: 100_000,
      annualRateBps: 800,
      termMonths: 12,
      createdBy: adminA.id,
    });
    await db.query(
      `UPDATE lender_raises SET status = 'open', opened_at = NOW(), funded_cents = 90_000, reserved_cents = 5_000 WHERE id = $1`,
      [raise.id],
    );
    await expect(fundingService.reserveSlice({
      raiseId: raise.id,
      lenderUserId: lenderUser.id,
      amountCents: 10_000,
      payoutIntervalMonths: 1,
      paymentMethod: 'proof',
      idempotencyKey: `idem-${Date.now()}`,
    })).rejects.toMatchObject({ code: 'lender_oversubscribe' });
  });

  test('a full-capacity exact proof reservation replays but changed intent cannot claim again', async () => {
    const raise = await raiseService.createRaise({
      title: 'Replay fixture', goalCents: 100_000, annualRateBps: 800,
      termMonths: 12, createdBy: adminA.id,
    });
    const otherRaise = await raiseService.createRaise({
      title: 'Other replay fixture', goalCents: 100_000, annualRateBps: 800,
      termMonths: 12, createdBy: adminA.id,
    });
    await db.query(`UPDATE lender_raises SET status = 'open', opened_at = NOW() WHERE id IN ($1, $2)`, [raise.id, otherRaise.id]);
    const intent = {
      raiseId: raise.id, lenderUserId: lenderUser.id, amountCents: 100_000,
      payoutIntervalMonths: 1, paymentMethod: 'proof',
      idempotencyKey: `lender-replay-${require('crypto').randomUUID()}`,
    };
    const first = await fundingService.reserveSlice(intent);
    const again = await fundingService.reserveSlice(intent);
    expect(again.id).toBe(first.id);
    for (const delta of [
      { raiseId: otherRaise.id }, { amountCents: 90_000 },
      { payoutIntervalMonths: 2 }, { paymentMethod: 'card' },
    ]) {
      await expect(fundingService.reserveSlice({ ...intent, ...delta }))
        .rejects.toMatchObject({ code: 'lender_funding_idempotency_conflict' });
    }
    const { rows: totals } = await db.query(
      `SELECT id, reserved_cents FROM lender_raises WHERE id IN ($1, $2)`,
      [raise.id, otherRaise.id],
    );
    expect(Number(totals.find(row => row.id === raise.id).reserved_cents)).toBe(100_000);
    expect(Number(totals.find(row => row.id === otherRaise.id).reserved_cents)).toBe(0);
    const { rows: commitments } = await db.query(
      `SELECT id FROM lender_commitments WHERE lender_user_id = $1 AND idempotency_key = $2`,
      [lenderUser.id, `${lenderUser.id}:${intent.idempotencyKey}`],
    );
    expect(commitments).toEqual([{ id: first.id }]);
  });

  test('lender API preview-return is reachable for granted lenders', async () => {
    const raise = await raiseService.createRaise({
      title: 'API raise',
      goalCents: 2_000_000,
      annualRateBps: 800,
      termMonths: 12,
      createdBy: adminA.id,
    });
    await db.query(`UPDATE lender_raises SET status = 'open', opened_at = NOW() WHERE id = $1`, [raise.id]);
    const res = await request(app).post(`/api/lender/raises/${raise.id}/preview-return`).send({
      amountCents: 100_000,
      payoutIntervalMonths: 1,
      interestStartDate: '2026-01-01',
    });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });
});