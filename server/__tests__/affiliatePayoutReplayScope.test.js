'use strict';

// Security regression: payout idempotency keys are globally unique, but
// returning the result must remain scoped to the authenticated owner and
// the selected program. Observe real transaction boundaries using mock pg.
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
jest.unmock('../utils/transaction');
jest.mock('../services/affiliateAntiFraudService', () => ({ detectAffiliateeFraud: jest.fn() }));
const { detectAffiliateeFraud } = require('../services/affiliateAntiFraudService');
const { calculateAndCreatePayout } = require('../controllers/affiliatePayoutsController');
const { errorHandler } = require('../middleware/errorHandler');

const owner = 'owner-fixture';
const programId = '9007199254740993'; // exact pg bigint string, never cast to Number
const otherProgramId = '9007199254740992';
const key = 'synthetic-client-key';
const ownRow = {
  id: '31', affiliate_program_id: programId, total_commission_cents: '2500',
  commission_count: 2, idempotency_key: key, status: 'pending',
};
const foreignRow = {
  id: '77', affiliate_program_id: otherProgramId, total_commission_cents: '9182',
  commission_count: 1, idempotency_key: key, status: 'completed',
  payout_reference: 'sensitive-reference-fixture',
};
const collisionRow = { id: null, affiliate_program_id: null, total_commission_cents: null };

function app() {
  const a = express();
  a.use(express.json());
  a.use((req, _res, next) => { req.user = { id: owner }; next(); });
  a.post('/calculate', calculateAndCreatePayout);
  a.use(errorHandler);
  return a;
}

const calculate = ({ bodyKey, headerKey = key } = {}) => {
  const req = request(app()).post('/calculate');
  if (headerKey) req.set('Idempotency-Key', headerKey);
  return req.send({
    programId, periodStart: '2026-10-01', periodEnd: '2026-11-01',
    ...(bodyKey ? { idempotencyKey: bodyKey } : {}),
  });
};

function fixture({ replays = [], ownerExists = true, lockedOwnerExists = true, lateRace = false, blocked = false, expectedKey = key } = {}) {
  let replayRead = 0;
  mockQuery.mockImplementation(async (sql, params) => {
    const q = String(sql);
    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(q)) return { rows: [], rowCount: 0 };
    if (/SELECT \* FROM affiliate_programs WHERE id/.test(q)) {
      expect(params).toEqual([programId, owner]);
      return { rows: ownerExists ? [{ id: programId, helper_id: owner }] : [] };
    }
    if (/FROM affiliate_programs WHERE id.*FOR UPDATE/.test(q)) {
      expect(q).toContain('helper_id = $2');
      expect(params).toEqual([programId, owner]);
      return { rows: lockedOwnerExists ? [{ id: programId }] : [] };
    }
    if (/FROM affiliate_payouts keyed/.test(q)) {
      // Keep only the scoped row in the projection; a key in a foreign
      // program can signal a collision but cannot return its payout data.
      expect(q).toMatch(/SELECT scoped\.\*/);
      expect(q).toMatch(/LEFT JOIN affiliate_payouts scoped/);
      expect(q).toMatch(/scoped\.id = keyed\.id AND scoped\.affiliate_program_id = \$2/);
      expect(q).toMatch(/keyed\.idempotency_key = \$1/);
      expect(params).toEqual([expectedKey, programId]);
      return { rows: replays[replayRead++] || [] };
    }
    if (/SELECT COUNT\(\*\)::int AS n/.test(q)) {
      expect(params[0]).toBe(programId);
      return { rows: [{ n: 0 }] };
    }
    if (/SELECT affiliate_commissions\.id,/.test(q)) {
      expect(params[0]).toBe(programId);
      return { rows: [
        { id: '11', order_id: '101', kept_cents: '1500' },
        { id: '12', order_id: '102', kept_cents: '1000' },
      ] };
    }
    if (/UPDATE affiliate_commissions SET status = 'disputed'/.test(q)) {
      expect(blocked).toBe(true);
      return { rows: [], rowCount: 1 };
    }
    if (/INSERT INTO affiliate_payouts/.test(q)) {
      expect(params).toEqual([
        programId, '2026-10-01', '2026-11-01', blocked ? 1000 : 2500,
        blocked ? 1 : 2, 'pending', expectedKey,
      ]);
      expect(q).toMatch(/ON CONFLICT \(idempotency_key\).*DO NOTHING/);
      return { rows: lateRace ? [] : [ownRow] };
    }
    if (/UPDATE affiliate_commissions ac/.test(q)) return { rows: [], rowCount: 2 };
    if (/UPDATE affiliate_programs/.test(q)) return { rows: [], rowCount: 1 };
    throw Error('Unexpected mocked SQL: ' + q);
  });
}

const calls = () => mockQuery.mock.calls.map(([q]) => String(q));
function expectNoClaimWrites() {
  expect(calls().some(q => /UPDATE affiliate_commissions ac|UPDATE affiliate_programs/.test(q))).toBe(false);
}

function expectConflict(res) {
  expect(res.status).toBe(409);
  expect(res.body).toEqual(expect.objectContaining({
    code: 'affiliate_payout_idempotency_conflict',
    error: 'Payout calculation could not be replayed with this request key',
  }));
  expect(res.body).not.toHaveProperty('data');
  expect(res.body).not.toHaveProperty('fields');
  expect(JSON.stringify(res.body)).not.toContain(otherProgramId);
  expect(JSON.stringify(res.body)).not.toContain('sensitive-reference-fixture');
  expect(JSON.stringify(res.body)).not.toContain('9182');
  expect(calls()).toContain('ROLLBACK');
  expect(calls()).not.toContain('COMMIT');
  expectNoClaimWrites();
}

beforeEach(() => {
  resetMocks();
  detectAffiliateeFraud.mockReset();
  detectAffiliateeFraud.mockResolvedValue({ should_block: false });
});

test('early collision is rejected before candidate/fraud queries even when a foreign key exists', async () => {
  fixture({ replays: [[collisionRow]] });
  expectConflict(await calculate());
  expect(calls().some(q => /SELECT affiliate_commissions\.id,|INSERT INTO affiliate_payouts/.test(q))).toBe(false);
  expect(detectAffiliateeFraud).not.toHaveBeenCalled();
});

test('the app guard also fails closed if a foreign payout row is unexpectedly returned', async () => {
  fixture({ replays: [[foreignRow]] });
  expectConflict(await calculate());
  expect(detectAffiliateeFraud).not.toHaveBeenCalled();
});

test('valid same-program replay retains the original exact row and writes nothing', async () => {
  fixture({ replays: [[ownRow]] });
  const res = await calculate();
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ success: true, data: ownRow, replayed: true });
  expect(calls()).toContain('COMMIT');
  expect(calls().some(q => /INSERT INTO affiliate_payouts/.test(q))).toBe(false);
  expectNoClaimWrites();
});

test('unknown or not-owned program never reaches replay lookup', async () => {
  fixture({ ownerExists: false, replays: [[foreignRow]] });
  const res = await calculate();
  expect(res.status).toBe(404);
  expect(res.body.code).toBe('program_not_found');
  expect(calls().some(q => /FROM affiliate_payouts keyed/.test(q))).toBe(false);
});

test('ownership is revalidated under the row lock before reading a payout', async () => {
  fixture({ lockedOwnerExists: false, replays: [[ownRow]] });
  const res = await calculate();
  expect(res.status).toBe(404);
  expect(res.body.code).toBe('program_not_found');
  expect(calls()).toContain('ROLLBACK');
  expect(calls().some(q => /FROM affiliate_payouts keyed/.test(q))).toBe(false);
});

test('late key conflict rolls back prior fraud flagging and performs no commission claim or program total update', async () => {
  detectAffiliateeFraud.mockImplementation(async (orderId) => ({ should_block: orderId === '101' }));
  fixture({ replays: [[], [collisionRow]], lateRace: true, blocked: true });
  expectConflict(await calculate());
  expect(calls().some(q => /UPDATE affiliate_commissions SET status = 'disputed'/.test(q))).toBe(true);
  expect(calls().some(q => /INSERT INTO affiliate_payouts/.test(q))).toBe(true);
  expect(calls().filter(q => /FROM affiliate_payouts keyed/.test(q))).toHaveLength(2);
});

test('late replay refuses an unexpected unscoped payout or a vanished row', async () => {
  for (const racedRows of [[foreignRow], []]) {
    resetMocks();
    fixture({ replays: [[], racedRows], lateRace: true });
    expectConflict(await calculate());
    expect(calls().filter(q => /FROM affiliate_payouts keyed/.test(q))).toHaveLength(2);
  }
});

test('same-program late race preserves the same replay response and no claim writes', async () => {
  fixture({ replays: [[], [ownRow]], lateRace: true });
  const res = await calculate();
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ success: true, data: ownRow, replayed: true });
  expect(calls()).toContain('COMMIT');
  expect(calls().filter(q => /FROM affiliate_payouts keyed/.test(q))).toHaveLength(2);
  expectNoClaimWrites();
});

test('explicit body key precedence and deterministic fallback keys stay program scoped', async () => {
  for (const [options, expectedKey] of [
    [{ bodyKey: 'body-override' }, 'body-override'],
    [{ headerKey: null }, `affiliate-payout:${programId}:2026-10-01:2026-11-01`],
  ]) {
    resetMocks();
    fixture({ replays: [[{ ...ownRow, idempotency_key: expectedKey }]], expectedKey });
    const res = await calculate(options);
    expect(res.status).toBe(200);
    expect(res.body.data.idempotency_key).toBe(expectedKey);
    expect(res.body.replayed).toBe(true);
    expectNoClaimWrites();
  }
});
