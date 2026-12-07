'use strict';

/**
 * Slice D lending safety (D-1575..D-1578): server-pinned agreement
 * evidence (#41), payout sweep failure recording (#45), transfer-event
 * payout confirmation (#47), and lender workers in the watchdog (#94).
 */

const mockQuery = jest.fn();
const mockClient = { query: (...a) => mockQuery(...a), release: jest.fn() };
jest.mock('../db', () => ({
  query: (...a) => mockQuery(...a),
  connect: jest.fn(async () => mockClient),
}));
jest.mock('../services/incidentStore', () => ({
  recordIncident: jest.fn(async () => ({ persisted: true })),
}));
jest.mock('../services/lender/payoutService', () => ({
  queuePayoutRelease: jest.fn(),
}));

const { recordIncident } = require('../services/incidentStore');
const payoutService = require('../services/lender/payoutService');
const agreement = require('../services/lender/agreement');
const workerJobs = require('../services/lender/workerJobs');
const transfers = require('../services/lender/transferWebhookService');
const workerConfig = require('../services/oxsteedCreditWorkerConfig');

const USER = '11111111-1111-4111-8111-111111111111';
const ENTITY = '33333333-3333-4333-8333-333333333333';
const PAYOUT_A = '44444444-4444-4444-8444-444444444444';
const PAYOUT_B = '55555555-5555-4555-8555-555555555555';

beforeEach(() => {
  mockQuery.mockReset();
  jest.clearAllMocks();
  process.env.LENDER_PAYOUT_WORKER_REQUESTER_ID = 'admin-requester';
  mockQuery.mockImplementation(async () => ({ rows: [], rowCount: 0 }));
});

describe('#41 agreement versions (D-1575)', () => {
  const current = agreement.currentAgreement();

  test('the server pins one version and a stable document hash', () => {
    expect(current.version).toBe('lender-agreement-1');
    expect(current.documentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(agreement.currentAgreement().documentHash).toBe(current.documentHash);
    expect(agreement.documentHash()).toBe(current.documentHash);
  });

  test('a stale version or hash is refused with 409 and touches no rows', async () => {
    await expect(agreement.signAgreement({
      userId: USER, agreementVersion: 'lender-agreement-0', documentHash: current.documentHash, ip: '1.2.3.4', userAgent: 'ua',
    })).rejects.toMatchObject({ status: 409, code: 'lender_agreement_outdated' });
    await expect(agreement.signAgreement({
      userId: USER, agreementVersion: current.version, documentHash: '0'.repeat(64), ip: '1.2.3.4', userAgent: 'ua',
    })).rejects.toMatchObject({ status: 409, code: 'lender_agreement_outdated' });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('signing records version, hash, IP and user agent, and a replay signs nothing twice', async () => {
    let signed = false;
    mockQuery.mockImplementation(async (sql, params) => {
      const text = String(sql);
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [] };
      if (/UPDATE lender_profiles/.test(text)) {
        return { rows: [{ user_id: USER, agreement_version: params[1], agreement_document_hash: params[2] }] };
      }
      if (/FROM lender_agreement_signatures/.test(text)) return { rows: signed ? [{ id: 1 }] : [] };
      if (/INSERT INTO lender_agreement_signatures/.test(text)) {
        signed = true;
        expect(params).toEqual([USER, current.version, current.documentHash, '1.2.3.4', 'test-agent/1']);
        return { rows: [] };
      }
      return { rows: [] };
    });
    const first = await agreement.signAgreement({
      userId: USER, agreementVersion: current.version, documentHash: current.documentHash, ip: '1.2.3.4', userAgent: 'test-agent/1',
    });
    expect(first.replayed).toBe(false);
    expect(first.profile.agreement_version).toBe(current.version);
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO lender_audit_events/.test(String(sql)))).toBe(true);
    const audit = mockQuery.mock.calls.find(([sql]) => /INSERT INTO lender_audit_events/.test(String(sql)));
    expect(audit[1][0]).toBe('lender_agreement_signed');

    mockQuery.mockClear();
    const second = await agreement.signAgreement({
      userId: USER, agreementVersion: current.version, documentHash: current.documentHash, ip: '9.9.9.9', userAgent: 'other-agent',
    });
    expect(second.replayed).toBe(true);
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO lender_agreement_signatures/.test(String(sql)))).toBe(false);
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO lender_audit_events/.test(String(sql)))).toBe(false);
  });

  test('signing without a profile is 404', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [] };
      return { rows: [] };
    });
    await expect(agreement.signAgreement({
      userId: USER, agreementVersion: current.version, documentHash: current.documentHash,
    })).rejects.toMatchObject({ status: 404 });
  });
});

describe('#45 payout sweep failures (D-1576)', () => {
  test('a failed queue is recorded; a queued payout resolves its open failure', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (/FROM lender_scheduled_payouts/.test(text)) return { rows: [{ id: PAYOUT_A }, { id: PAYOUT_B }] };
      return { rows: [] };
    });
    payoutService.queuePayoutRelease
      .mockResolvedValueOnce({ id: 'rel-1' })
      .mockRejectedValueOnce(Object.assign(new Error('Commitment is not active.'), { code: 'lender_commitment_not_active' }));
    const result = await workerJobs.sweepDueInterestPayouts({ requesterId: 'admin-requester' });
    expect(result).toMatchObject({ queued: 1, failed: 1, due: 2 });
    expect(result.failures).toEqual([{ scheduledPayoutId: PAYOUT_B, code: 'lender_commitment_not_active' }]);
    const insert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO lender_payout_sweep_failures/.test(String(sql)));
    expect(insert).toBeTruthy();
    expect(insert[1]).toEqual([PAYOUT_B, 'lender_commitment_not_active', 'Commitment is not active.']);
    const resolve = mockQuery.mock.calls.find(([sql]) => /UPDATE lender_payout_sweep_failures SET resolved_at/.test(String(sql)));
    expect(resolve).toBeTruthy();
    expect(resolve[1]).toEqual([PAYOUT_A]);
  });

  test('with no requester configured the sweep reports it and opens an incident when payouts are due', async () => {
    delete process.env.LENDER_PAYOUT_WORKER_REQUESTER_ID;
    mockQuery.mockImplementation(async (sql) => {
      if (/FROM lender_scheduled_payouts/.test(String(sql))) return { rows: [{ id: PAYOUT_A }] };
      return { rows: [] };
    });
    const result = await workerJobs.sweepDueInterestPayouts({});
    expect(result).toMatchObject({ queued: 0, failed: 0, due: 1, skipped: true, reason: 'requester_not_configured' });
    expect(recordIncident).toHaveBeenCalledWith(expect.objectContaining({
      type: 'lender_payout_worker_unconfigured', severity: 'high',
    }));
    expect(payoutService.queuePayoutRelease).not.toHaveBeenCalled();
  });

  test('listSweepFailures returns open failures only, newest failure first', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ id: 7, scheduled_payout_id: PAYOUT_A, attempts: 2 }] });
    const rows = await workerJobs.listSweepFailures({ limit: 50 });
    expect(rows).toHaveLength(1);
    const [sql, params] = mockQuery.mock.calls[0];
    expect(sql).toContain('resolved_at IS NULL');
    expect(sql).toContain('ORDER BY f.last_failed_at DESC');
    expect(params).toEqual([50]);
  });
});

describe('#47 transfer confirmation (D-1577)', () => {
  const transfer = (overrides = {}) => ({
    id: 'tr_1',
    amount: 2500,
    amount_reversed: 0,
    reversed: false,
    metadata: {
      oxsteed_lender_entity_type: 'payout_release',
      oxsteed_lender_entity_id: ENTITY,
      oxsteed_lender_user_id: USER,
    },
    ...overrides,
  });

  function routeTransfer(row) {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [] };
      if (/FROM lender_payout_releases/.test(text) || /FROM lender_withdrawal_requests/.test(text)) {
        return { rows: row ? [row] : [] };
      }
      return { rows: [] };
    });
  }

  test('events without lender metadata are not ours', async () => {
    const out = await transfers.applyLenderTransferWebhookEvent({
      type: 'transfer.created', transfer: { id: 'tr_x', metadata: {} },
    });
    expect(out).toEqual({ handled: false });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('transfer.created confirms the payout and stamps the transfer id', async () => {
    routeTransfer({ id: ENTITY, stripe_transfer_id: null, transfer_status: null });
    const out = await transfers.applyLenderTransferWebhookEvent({ type: 'transfer.created', transfer: transfer() });
    expect(out).toMatchObject({ handled: true, outcome: 'confirmed' });
    const update = mockQuery.mock.calls.find(([sql]) => /SET transfer_status = 'confirmed'/.test(String(sql)));
    expect(update).toBeTruthy();
    expect(update[1]).toEqual([ENTITY, 'tr_1']);
    const audit = mockQuery.mock.calls.find(([sql]) => /INSERT INTO lender_audit_events/.test(String(sql)));
    expect(audit[1][0]).toBe('lender_payout_transfer_confirmed');
    expect(recordIncident).not.toHaveBeenCalled();
  });

  test('a replay after confirmation changes nothing', async () => {
    routeTransfer({ id: ENTITY, stripe_transfer_id: 'tr_1', transfer_status: 'confirmed' });
    const out = await transfers.applyLenderTransferWebhookEvent({ type: 'transfer.updated', transfer: transfer() });
    expect(out).toMatchObject({ handled: true, outcome: 'duplicate' });
    expect(mockQuery.mock.calls.some(([sql]) => /SET transfer_status/.test(String(sql)))).toBe(false);
    expect(recordIncident).not.toHaveBeenCalled();
  });

  test('a reversal marks the row reversed and opens a critical incident', async () => {
    routeTransfer({ id: ENTITY, stripe_transfer_id: 'tr_1', transfer_status: 'confirmed' });
    const out = await transfers.applyLenderTransferWebhookEvent({
      type: 'transfer.reversed',
      transfer: transfer({ amount_reversed: 2500, reversed: true }),
    });
    expect(out).toMatchObject({ handled: true, outcome: 'reversed' });
    expect(mockQuery.mock.calls.some(([sql]) => /SET transfer_status = 'reversed'/.test(String(sql)))).toBe(true);
    expect(recordIncident).toHaveBeenCalledWith(expect.objectContaining({
      type: 'lender_payout_transfer_reversed', severity: 'critical',
    }));
  });

  test('a reversed row is never re-confirmed, and a fully reversed transfer counts as a reversal', async () => {
    routeTransfer({ id: ENTITY, stripe_transfer_id: 'tr_1', transfer_status: 'reversed' });
    const out = await transfers.applyLenderTransferWebhookEvent({
      type: 'transfer.updated',
      transfer: transfer({ amount_reversed: 2500 }),
    });
    expect(out).toMatchObject({ handled: true, outcome: 'duplicate' });
    expect(recordIncident).not.toHaveBeenCalled();
  });

  test('a transfer naming a different id than the row records opens a critical mismatch incident', async () => {
    routeTransfer({ id: ENTITY, stripe_transfer_id: 'tr_other', transfer_status: null });
    const out = await transfers.applyLenderTransferWebhookEvent({ type: 'transfer.created', transfer: transfer() });
    expect(out).toMatchObject({ handled: true, outcome: 'transfer_mismatch' });
    expect(recordIncident).toHaveBeenCalledWith(expect.objectContaining({
      type: 'lender_payout_transfer_mismatch', severity: 'critical',
    }));
    expect(mockQuery.mock.calls.some(([sql]) => /SET transfer_status/.test(String(sql)))).toBe(false);
  });

  test('withdrawals confirm through the same metadata', async () => {
    routeTransfer({ id: ENTITY, stripe_transfer_id: null, transfer_status: null });
    const out = await transfers.applyLenderTransferWebhookEvent({
      type: 'transfer.created',
      transfer: transfer({ metadata: {
        oxsteed_lender_entity_type: 'withdrawal',
        oxsteed_lender_entity_id: ENTITY,
        oxsteed_lender_user_id: USER,
      } }),
    });
    expect(out).toMatchObject({ handled: true, outcome: 'confirmed' });
    expect(mockQuery.mock.calls.some(([sql]) => /FROM lender_withdrawal_requests/.test(String(sql)))).toBe(true);
  });
});

describe('#94 lender workers in the watchdog (D-1578)', () => {
  test('all four lender jobs are configured with hourly or daily staleness', () => {
    const names = Object.fromEntries(workerConfig.WORKER_CONFIG.map((w) => [w.jobName, w.staleAfterMinutes]));
    expect(names['lender-reservation-expiry']).toBe(180);
    expect(names['lender-invite-expiry']).toBe(180);
    expect(names['lender-due-interest-payouts']).toBe(48 * 60);
    expect(names['lender-maturity-sweep']).toBe(48 * 60);
    expect(workerConfig.WORKER_NAMES_SQL).toContain('lender-due-interest-payouts');
  });

  test('withLenderHeartbeat records success and rethrows failures after recording them', async () => {
    const ok = await workerJobs.withLenderHeartbeat('lender-maturity-sweep', async () => ({ matured: 3 }));
    expect(ok).toEqual({ matured: 3 });
    const heartbeat = mockQuery.mock.calls.find(([sql]) => /oxsteed_credit_worker_heartbeats/.test(String(sql)));
    expect(heartbeat).toBeTruthy();
    expect(heartbeat[1][0]).toBe('lender-maturity-sweep');
    expect(heartbeat[1][1]).toBe(true);

    mockQuery.mockClear();
    await expect(workerJobs.withLenderHeartbeat('lender-maturity-sweep', async () => {
      throw new Error('boom');
    })).rejects.toThrow('boom');
    const failed = mockQuery.mock.calls.find(([sql]) => /oxsteed_credit_worker_heartbeats/.test(String(sql)));
    expect(failed).toBeTruthy();
    expect(failed[1][1]).toBe(false);
    expect(failed[1][2]).toContain('boom');
  });
});
