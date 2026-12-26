'use strict';

/**
 * feeConfigController.test.js — pricing truth (D-2487).
 * Fee rates live in the pricing registry; fee_config only carries the
 * trial duration the trial service actually reads. Proposing a fee
 * key here fails closed, the executor refuses queued fee approvals,
 * reset touches only the trial row, and the preview is the registry
 * job quote with no invented protection/broker percentages.
 */

const { mockQuery, resetMocks } = require('./setup');
const controller = require('../controllers/feeConfigController');
const registry = require('../pricing/pricingRegistry');

function responseDouble() {
  return { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
}
function requestDouble(body) {
  return { body, user: { id: 'admin-1' }, ip: '127.0.0.1' };
}

const trialRow = { key: 'trial_duration_days', value: '365', min_value: null, max_value: null };

beforeEach(() => resetMocks());

describe('updateFeeConfig', () => {
  test('fee keys fail closed toward the pricing registry and queue nothing', async () => {
    const next = jest.fn();
    await controller.updateFeeConfig(
      requestDouble({ key: 'tier3_platform_fee_pct', value: 0.1 }),
      responseDouble(), next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      statusCode: 410, code: 'pricing_registry_required',
    }));
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('trial duration still queues for dual approval and applies nothing', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const text = String(sql);
      if (text.includes('FROM fee_config WHERE key')) return { rows: [trialRow] };
      if (text.includes('FROM money_movement_approvals')) return { rows: [] };
      if (text.includes('INSERT INTO money_movement_approvals')) return { rows: [{ id: 'appr-1' }] };
      return { rows: [], rowCount: 0 };
    });
    const res = responseDouble();
    await controller.updateFeeConfig(
      requestDouble({ key: 'trial_duration_days', value: 400, reason: 'test' }),
      res, jest.fn(),
    );
    const statements = mockQuery.mock.calls.map(([sql]) => String(sql));
    expect(statements.some((s) => s.includes('INSERT INTO money_movement_approvals'))).toBe(true);
    expect(statements.some((s) => s.includes('UPDATE fee_config'))).toBe(false);
    expect(res.status).toHaveBeenCalledWith(202);
  });
});

describe('executeFeeConfigChange', () => {
  function executorClient(rows) {
    const calls = [];
    return {
      calls,
      query: jest.fn(async (sql) => {
        const text = String(sql);
        calls.push(text);
        if (text.includes('FROM fee_config')) return { rows };
        return { rows: [], rowCount: 1 };
      }),
    };
  }

  test('queued fee approval refuses at execution', async () => {
    const client = executorClient([trialRow]);
    await expect(controller.executeFeeConfigChange({
      approval: { id: 'appr-1' },
      payload: { kind: 'single', key: 'tier2_subscription_cents', newValue: 3000 },
      approverId: 'admin-2', client,
    })).rejects.toMatchObject({ code: 'pricing_registry_required' });
    expect(client.calls.some((s) => s.includes('UPDATE fee_config'))).toBe(false);
  });

  test('trial change applies log-then-update in the decide transaction', async () => {
    const client = executorClient([trialRow]);
    const result = await controller.executeFeeConfigChange({
      approval: { id: 'appr-1' },
      payload: { kind: 'single', key: 'trial_duration_days', newValue: 400 },
      approverId: 'admin-2', client,
    });
    const insertIdx = client.calls.findIndex((s) => s.includes('INSERT INTO fee_change_log'));
    const updateIdx = client.calls.findIndex((s) => s.includes('UPDATE fee_config'));
    expect(insertIdx).toBeGreaterThanOrEqual(0);
    expect(updateIdx).toBeGreaterThan(insertIdx);
    expect(result).toMatchObject({ feeApplied: true, key: 'trial_duration_days', newValue: 400 });
  });

  test('reset touches only the trial row', async () => {
    const client = executorClient([{ key: 'trial_duration_days', value: '7' }]);
    const result = await controller.executeFeeConfigChange({
      approval: { id: 'appr-2' },
      payload: { kind: 'reset', reason: 'test' },
      approverId: 'admin-2', client,
    });
    expect(result.changedKeys).toEqual(['trial_duration_days']);
    expect(client.calls.filter((s) => s.includes('UPDATE fee_config'))).toHaveLength(1);
  });
});

describe('previewFees', () => {
  test('preview is the registry job quote, no invented percentages', async () => {
    const res = responseDouble();
    await controller.previewFees(requestDouble({ jobValueDollars: 100 }), res, jest.fn());
    const quote = registry.quote({ channel: 'job', amountMinor: 10000, currency: 'USD' });
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      platformFeeDollars: (quote.feeMinor / 100).toFixed(2),
      protectionFeeDollars: '0.00',
      brokerCutDollars: '0.00',
      helperPayoutDollars: (quote.sellerReceivesMinor / 100).toFixed(2),
    }));
  });
});
