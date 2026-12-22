'use strict';

/**
 * Runner bond / payout / fairness remainder gate (D-2680..D-2685).
 * Bond ledger truth, payout reconciliation breaks, dispatch fairness
 * audit, route/UI/locale wiring. DB lifecycle lives in
 * runnerBondPayoutFairness.db.test.js.
 */

const fs = require('fs');
const path = require('path');

const ledger = require('../services/runnerCashLedger');
const { reconcileRunnerPayouts, BREAK_CODES } = require('../services/runnerPayoutReconciliation');
const {
  auditDispatchFairness, RANKING_FORBIDDEN_INPUTS,
} = require('../services/runnerFairnessAudit');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('bond ledger balances (D-2680)', () => {
  test('bond events derive available, held, and free per currency', () => {
    const balances = ledger.deriveBalances([
      { event_type: 'bond_deposited', amount_cents: 50000, currency_code: 'USD' },
      { event_type: 'bond_reserved', amount_cents: 20000, currency_code: 'USD' },
      { event_type: 'bond_released', amount_cents: 5000, currency_code: 'USD' },
      { event_type: 'bond_slashed', amount_cents: 3000, currency_code: 'USD' },
      { event_type: 'bond_withdrawn', amount_cents: 2000, currency_code: 'USD' },
      { event_type: 'fee_earned', amount_cents: 700, currency_code: 'USD' },
    ]);
    expect(balances).toHaveLength(1);
    expect(balances[0]).toMatchObject({
      bond_available_cents: 45000,
      bond_held_cents: 12000,
      bond_free_cents: 33000,
      earnings_cents: 700,
    });
  });

  test('every bond event type is appendable and settlement_voided too', () => {
    for (const type of [
      'bond_deposited', 'bond_withdrawn', 'bond_reserved',
      'bond_released', 'bond_slashed', 'settlement_voided',
    ]) {
      expect(ledger.LEDGER_EVENT_TYPES.has(type)).toBe(true);
    }
  });
});

describe('payout reconciliation (D-2683)', () => {
  const paid = {
    id: 1, task_id: 10, runner_user_id: 'r1', status: 'paid',
    delivery_fee_cents: 300, tip_cents: 400,
    cash_collected_cents: 2000, cash_remitted_cents: 2000,
    payment_reference: 'pay-1', approved_by: 'm1', currency_code: 'USD',
  };
  const paidEvents = [
    { settlement_id: 1, event_type: 'fee_earned', amount_cents: 300, currency_code: 'USD' },
    { settlement_id: 1, event_type: 'tip_earned', amount_cents: 400, currency_code: 'USD' },
    { settlement_id: 1, event_type: 'settlement_paid', amount_cents: 700, currency_code: 'USD' },
    { event_type: 'bond_deposited', amount_cents: 50000, currency_code: 'USD' },
    { event_type: 'bond_reserved', amount_cents: 2000, currency_code: 'USD' },
    { event_type: 'bond_released', amount_cents: 2000, currency_code: 'USD' },
  ];

  test('agreeing settlement, ledger, and bond projection reconcile', () => {
    const result = reconcileRunnerPayouts({
      settlements: [paid],
      ledgerEvents: paidEvents,
      reservations: [{
        task_id: 10, runner_user_id: 'r1', amount_cents: 2000,
        slashed_cents: 0, currency_code: 'USD', status: 'released',
      }],
      profile: {
        user_id: 'r1', bond_currency: 'USD',
        bond_available_cents: 50000, bond_reserved_cents: 0,
      },
    });
    expect(result.reconciled).toBe(true);
    expect(result.totals[0]).toMatchObject({
      earnings_cents: 700, paid_cents: 700, pending_cents: 0,
      cash_owed_cents: 0, bond_held_cents: 0,
    });
  });

  test('every break names itself instead of auto-correcting', () => {
    const result = reconcileRunnerPayouts({
      settlements: [{
        ...paid, payment_reference: null, approved_by: null,
        cash_remitted_cents: 500,
      }],
      ledgerEvents: [
        { settlement_id: 1, event_type: 'fee_earned', amount_cents: 999, currency_code: 'USD' },
        { settlement_id: 1, event_type: 'settlement_paid', amount_cents: 1, currency_code: 'USD' },
      ],
      reservations: [{
        task_id: 10, runner_user_id: 'r1', amount_cents: 2000,
        slashed_cents: 0, currency_code: 'USD', status: 'reserved',
      }],
      profile: {
        user_id: 'r1', bond_currency: 'USD',
        bond_available_cents: 50000, bond_reserved_cents: 0,
      },
    });
    const codes = result.breaks.map((b) => b.code);
    expect(codes).toEqual(expect.arrayContaining([
      'paid_without_reference',
      'paid_approver_unknown',
      'cash_unremitted_on_paid',
      'ledger_earnings_mismatch',
      'ledger_paid_mismatch',
      'bond_projection_mismatch',
      'bond_reserved_projection_mismatch',
    ]));
    expect(result.reconciled).toBe(false);
    for (const code of codes) expect(BREAK_CODES).toContain(code);
  });

  test('stale reservation after full remittance is a break', () => {
    const result = reconcileRunnerPayouts({
      settlements: [{ ...paid, status: 'approved' }],
      ledgerEvents: paidEvents,
      reservations: [{
        task_id: 10, runner_user_id: 'r1', amount_cents: 2000,
        slashed_cents: 0, currency_code: 'USD', status: 'reserved',
      }],
    });
    expect(result.breaks.map((b) => b.code)).toContain('bond_reservation_stale');
  });
});

describe('dispatch fairness audit (D-2684)', () => {
  test('decline protection evidence and no hidden penalty flag when reassigned', () => {
    const audit = auditDispatchFairness({
      rows: [
        {
          runner_user_id: 'a', assigned: 10, completed: 9, declines: 4,
          assigned_after_decline: 6, payout_cents: 7000, settlements: 10,
        },
        {
          runner_user_id: 'b', assigned: 10, completed: 10, declines: 0,
          assigned_after_decline: 0, payout_cents: 7200, settlements: 10,
        },
      ],
      restrictions: [],
    });
    expect(audit.decline_never_ranking_input).toBe(true);
    expect(audit.summary.decliners_reassigned).toBe(1);
    expect(audit.flags).toEqual([]);
  });

  test('suspected decline penalty, disparity, and unnamed restrictions flag', () => {
    const audit = auditDispatchFairness({
      rows: [
        {
          runner_user_id: 'a', assigned: 0, completed: 0, declines: 3,
          assigned_after_decline: 0, payout_cents: 0, settlements: 0,
        },
        {
          runner_user_id: 'b', assigned: 10, completed: 10, declines: 0,
          assigned_after_decline: 0, payout_cents: 10000, settlements: 10,
        },
        {
          runner_user_id: 'c', assigned: 10, completed: 10, declines: 0,
          assigned_after_decline: 0, payout_cents: 5000, settlements: 10,
        },
        {
          runner_user_id: 'd', assigned: 10, completed: 10, declines: 0,
          assigned_after_decline: 0, payout_cents: 10000, settlements: 10,
        },
      ],
      restrictions: [
        { runner_user_id: 'a', kind: 'suspended', reason: null, appeal_status: 'open' },
      ],
    });
    const codes = audit.flags.map((f) => f.code);
    expect(codes).toEqual(expect.arrayContaining([
      'decline_penalty_suspected',
      'payout_disparity_review',
      'restriction_without_reason',
      'appeal_open',
    ]));
  });

  test('ranking service never reads decline history or pay', () => {
    const source = read('server/services/runnerOptimization.js');
    const fairScore = source.slice(
      source.indexOf('function fairScore'),
      source.indexOf('function rankOffers')
    );
    for (const forbidden of ['decline', 'delivery_fee', 'tip_cents', 'payout']) {
      expect(fairScore).not.toContain(forbidden);
    }
    expect(RANKING_FORBIDDEN_INPUTS).toContain('decline_history');
  });
});

describe('bond wiring contract (D-2681, D-2682, D-2685)', () => {
  test('migration creates reservations, slash requests, bond ledger types', () => {
    const migration = read(
      'server/migrations/20261222231500_runner_bond_payout_fairness.sql'
    );
    expect(migration).toContain('restaurant_runner_bond_reservations');
    expect(migration).toContain('restaurant_runner_bond_slash_requests');
    expect(migration).toContain("'bond_reserved'");
    expect(migration).toContain('idx_runner_bond_reservation_live_task');
  });

  test('reserve/release hooks cover claim, assign, create, settlement, cancel', () => {
    const appFlow = read('server/controllers/restaurantAppFlowController.js');
    const runner = read('server/controllers/restaurantRunnerController.js');
    const offline = read('server/services/runnerOffline.js');
    expect(appFlow).toContain('reserveBondForTask');
    expect(appFlow).toContain('releaseBondForTask');
    expect(appFlow).toContain('releaseBondForSettlement');
    expect(runner).toContain('reserveBondForTask');
    expect(runner).toContain('releaseBondForSettlement');
    expect(offline).toContain('releaseBondForTask');
  });

  test('money routes reject impersonation; self routes exist', () => {
    const routes = read('server/routes/runner.js');
    for (const fragment of [
      '/independent/me/bond',
      '/independent/me/reconciliation',
      '/independent/me/fairness',
      'bond-movements',
      'bond-slash-requests',
      'fairness-audit',
    ]) {
      expect(routes).toContain(fragment);
    }
    expect(routes).toMatch(/bond-movements', rejectImpersonated/);
    expect(routes).toMatch(/bond-slash-requests', rejectImpersonated/);
    expect(routes).toMatch(/decide', rejectImpersonated/);
  });

  test('dispatch roster includes independents with blockers and bond', () => {
    const runner = read('server/controllers/restaurantRunnerController.js');
    expect(runner).toContain("tier: 'independent'");
    expect(runner).toContain('independent_blockers');
    expect(runner).toContain('bond_free_cents');
  });

  test('UI renders bond, reconciliation, fairness with five-locale keys', () => {
    const page = read('client/src/pages/food/RestaurantRunnerPage.jsx');
    for (const key of [
      'bondTitle', 'bondSummary', 'reconTitle', 'fairTitle',
      'bondSlashApprove', 'rosterIndependent',
    ]) {
      expect(page).toContain(`food.runner.${key}`);
    }
    for (const locale of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(read(`client/src/locales/${locale}.json`));
      const runnerKeys = catalog.food.runner;
      for (const key of [
        'bondTitle', 'bondSummary', 'bondSlashStatus_pending',
        'reconTitle', 'reconBreak_bond_projection_mismatch',
        'fairTitle', 'fairFlag_decline_penalty_suspected',
        'ledgerEvent_bond_slashed', 'rosterIndependent',
      ]) {
        expect(runnerKeys[key]).toBeTruthy();
      }
    }
  });
});
