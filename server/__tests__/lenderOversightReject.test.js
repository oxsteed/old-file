'use strict';

jest.mock('../db', () => ({ query: jest.fn(), connect: jest.fn() }));
jest.mock('../utils/transaction', () => ({
  withTransaction: async (_pool, fn) => fn({ query: require('../db').query }),
}));

const db = require('../db');
const {
  rejectPayoutRelease, rejectWithdrawal, rejectProofFunding,
} = require('../services/lender/rejectService');

const LENDER = 'lender-1';
const ADMIN_A = 'admin-a';
const ADMIN_B = 'admin-b';

function script(map) {
  db.query.mockImplementation(async (sql) => {
    for (const [needle, result] of map) {
      if (sql.includes(needle)) return typeof result === 'function' ? result(sql) : result;
    }
    return { rows: [] };
  });
}
const auditCalls = () => db.query.mock.calls.filter(([sql]) => sql.includes('INSERT INTO lender_audit_events'));

beforeEach(() => db.query.mockReset());

describe('reject payout release', () => {
  const release = { id: 'r1', scheduled_payout_id: 'sp1', status: 'pending_second_approval', first_approved_by: ADMIN_A };
  const base = (extra = []) => [
    ['FROM lender_payout_releases WHERE id', { rows: [release] }],
    ['FROM lender_scheduled_payouts sp', { rows: [{ id: 'sp1', lender_user_id: LENDER }] }],
    ["SET status = 'rejected'", { rows: [{ ...release, status: 'rejected' }] }],
    ...extra,
  ];

  test('requires a reason', async () => {
    script(base());
    await expect(rejectPayoutRelease({ releaseId: 'r1', actorId: ADMIN_B, reason: ' ' }))
      .rejects.toMatchObject({ code: 'validation_failed' });
  });

  test('first approver cannot reject (maker-checker)', async () => {
    script(base());
    await expect(rejectPayoutRelease({ releaseId: 'r1', actorId: ADMIN_A, reason: 'wrong amount' }))
      .rejects.toMatchObject({ code: 'lender_self_approval_forbidden' });
    expect(auditCalls()).toHaveLength(0);
  });

  test('the lender cannot reject their own payout', async () => {
    script(base());
    await expect(rejectPayoutRelease({ releaseId: 'r1', actorId: LENDER, reason: 'nope' }))
      .rejects.toMatchObject({ code: 'lender_self_approval_forbidden' });
  });

  test('a different admin rejects, returns the payout to scheduled, and audits', async () => {
    script(base());
    const out = await rejectPayoutRelease({ releaseId: 'r1', actorId: ADMIN_B, reason: 'wrong amount' });
    expect(out.status).toBe('rejected');
    const sqls = db.query.mock.calls.map(([s]) => s);
    expect(sqls.some((s) => s.includes("SET status = 'scheduled'"))).toBe(true);
    expect(auditCalls()).toHaveLength(1);
    expect(auditCalls()[0][1][0]).toBe('lender_payout_release_rejected');
  });

  test('closed releases cannot be rejected', async () => {
    script([['FROM lender_payout_releases WHERE id', { rows: [{ ...release, status: 'released' }] }]]);
    await expect(rejectPayoutRelease({ releaseId: 'r1', actorId: ADMIN_B, reason: 'late' }))
      .rejects.toMatchObject({ code: 'lender_approval_wrong_state' });
  });

  test('unknown release is 404', async () => {
    script([]);
    await expect(rejectPayoutRelease({ releaseId: 'x', actorId: ADMIN_B, reason: 'late' }))
      .rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('reject withdrawal', () => {
  const row = { id: 'w1', lender_user_id: LENDER, status: 'pending_second_approval', first_approved_by: ADMIN_A, amount_cents: 500 };
  const base = () => [
    ['FROM lender_withdrawal_requests WHERE id', { rows: [row] }],
    ["SET status = 'rejected'", { rows: [{ ...row, status: 'rejected' }] }],
  ];

  test('same admin as first approver is blocked', async () => {
    script(base());
    await expect(rejectWithdrawal({ withdrawalId: 'w1', actorId: ADMIN_A, reason: 'fraud risk' }))
      .rejects.toMatchObject({ code: 'lender_self_approval_forbidden' });
  });

  test('lender cannot reject own withdrawal', async () => {
    script(base());
    await expect(rejectWithdrawal({ withdrawalId: 'w1', actorId: LENDER, reason: 'fraud risk' }))
      .rejects.toMatchObject({ code: 'lender_self_approval_forbidden' });
  });

  test('can reject during notice period before any approval, with audit', async () => {
    script([
      ['FROM lender_withdrawal_requests WHERE id', { rows: [{ ...row, status: 'notice_period', first_approved_by: null }] }],
      ["SET status = 'rejected'", { rows: [{ ...row, status: 'rejected' }] }],
    ]);
    const out = await rejectWithdrawal({ withdrawalId: 'w1', actorId: ADMIN_B, reason: 'fraud risk' });
    expect(out.status).toBe('rejected');
    expect(auditCalls()[0][1][0]).toBe('lender_withdrawal_rejected');
  });

  test('rejected or released rows are closed', async () => {
    script([['FROM lender_withdrawal_requests WHERE id', { rows: [{ ...row, status: 'rejected' }] }]]);
    await expect(rejectWithdrawal({ withdrawalId: 'w1', actorId: ADMIN_B, reason: 'again' }))
      .rejects.toMatchObject({ code: 'lender_approval_wrong_state' });
  });
});

describe('reject proof funding', () => {
  const c = { id: 'c1', raise_id: 'rz1', lender_user_id: LENDER, amount_cents: 2500, payment_method: 'proof', status: 'awaiting_proof_review', proof_first_confirmed_by: ADMIN_A };
  const base = () => [
    ['FROM lender_commitments WHERE id', { rows: [c] }],
    ["SET status = 'failed'", { rows: [{ ...c, status: 'failed' }] }],
  ];

  test('first confirmer cannot also reject', async () => {
    script(base());
    await expect(rejectProofFunding({ commitmentId: 'c1', actorId: ADMIN_A, reason: 'bad proof' }))
      .rejects.toMatchObject({ code: 'lender_self_approval_forbidden' });
  });

  test('different admin rejects, releases the reservation and audits', async () => {
    script(base());
    const out = await rejectProofFunding({ commitmentId: 'c1', actorId: ADMIN_B, reason: 'bad proof' });
    expect(out.status).toBe('failed');
    const reserve = db.query.mock.calls.find(([s]) => s.includes('reserved_cents = GREATEST'));
    expect(reserve[1]).toEqual(['rz1', 2500]);
    expect(auditCalls()[0][1][0]).toBe('lender_proof_rejected');
  });

  test('non-proof or already-active commitments are refused', async () => {
    script([['FROM lender_commitments WHERE id', { rows: [{ ...c, status: 'active' }] }]]);
    await expect(rejectProofFunding({ commitmentId: 'c1', actorId: ADMIN_B, reason: 'bad proof' }))
      .rejects.toMatchObject({ code: 'lender_commitment_not_confirmable' });
  });
});
