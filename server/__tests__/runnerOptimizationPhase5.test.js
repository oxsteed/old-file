'use strict';

/** Runner Phase 5 optimization checkpoint (D-2341..D-2344), pure logic. */

const fs = require('fs');
const path = require('path');
const opt = require('../services/runnerOptimization');

const NOW = new Date('2026-12-19T17:00:00Z');
const at = (minutes) => new Date(NOW.getTime() + minutes * 60000).toISOString();
const task = (overrides = {}) => ({
  id: 1, status: 'Queued', assigned_to: null, location_id: 10,
  store_name: 'Downtown', delivery_area: 'Springfield, OH',
  currency_code: 'USD', item_count: 2, cash_collection_required: false,
  created_at: at(-5), offer_expires_at: null,
  pickup_eta_at: null, delivery_eta_at: null, promised_at: at(60),
  ...overrides,
});

describe('D-2341 advisory-only and kill switch', () => {
  test('default ON; explicit off values disable', () => {
    expect(opt.optimizationEnabled({})).toBe(true);
    expect(opt.optimizationEnabled({ RUNNER_OPTIMIZATION_ADVISORY_ENABLED: 'true' })).toBe(true);
    for (const value of ['false', '0', 'off', 'no']) {
      expect(opt.optimizationEnabled({ RUNNER_OPTIMIZATION_ADVISORY_ENABLED: value })).toBe(false);
    }
  });

  test('disabled build returns no suggestions and manual dispatch stays', () => {
    const built = opt.buildOptimization({
      tasks: [task(), task({ id: 2 })], roster: [], now: NOW, enabled: false,
    });
    expect(built).toEqual(expect.objectContaining({
      enabled: false, mode: 'advisory', auto_assign: false,
      manual_dispatch_available: true, batch_suggestions: [], dispatch_suggestions: [],
    }));
  });

  test('engine source never reads decline, fee, or tip inputs', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '..', 'services', 'runnerOptimization.js'), 'utf8'
    );
    // Strip comments: the header names the excluded inputs on purpose.
    const code = source.replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/decline|delivery_fee|tip_cents|cash_outstanding/);
  });
});

describe('D-2343 honest ETA confidence and risk', () => {
  test('confidence follows evidence completeness', () => {
    expect(opt.assessEta(task({
      pickup_eta_at: at(10), delivery_eta_at: at(30),
    }), NOW).confidence).toBe('high');
    expect(opt.assessEta(task({ delivery_eta_at: at(30) }), NOW).confidence).toBe('medium');
    expect(opt.assessEta(task(), NOW).confidence).toBe('low');
    expect(opt.assessEta(task({ promised_at: null }), NOW).confidence).toBe('unknown');
  });

  test('risk compares ETA to promise; unknown without a promise', () => {
    expect(opt.assessEta(task({ delivery_eta_at: at(30) }), NOW).risk).toBe('on_time');
    expect(opt.assessEta(task({ delivery_eta_at: at(55) }), NOW).risk).toBe('at_risk');
    expect(opt.assessEta(task({ delivery_eta_at: at(75) }), NOW).risk).toBe('late');
    expect(opt.assessEta(task({ promised_at: null, delivery_eta_at: at(30) }), NOW).risk)
      .toBe('unknown');
    expect(opt.assessEta(task({ delivery_eta_at: at(-20) }), NOW).risk).toBe('at_risk');
    const lateNoEta = opt.assessEta(task({ promised_at: at(-5) }), NOW);
    expect(lateNoEta.risk).toBe('late');
    expect(lateNoEta.minutes_to_promised).toBe(-5);
  });
});

describe('D-2342 fair offer ranking', () => {
  test('ready, waiting, expiring, and at-risk offers rank first with reasons', () => {
    const ranked = opt.rankOffers([
      task({ id: 1, created_at: at(-1) }),
      task({ id: 2, status: 'Ready', created_at: at(-40), offer_expires_at: at(5) }),
      task({ id: 3, created_at: at(-20), delivery_eta_at: at(90) }),
    ], NOW);
    expect(ranked.map((t) => t.id)).toEqual([2, 3, 1]);
    expect(ranked[0].fair_rank).toBe(1);
    expect(ranked[0].fair_reasons).toEqual(
      expect.arrayContaining(['ready_now', 'waiting_longest', 'expiring_soon'])
    );
    expect(ranked[1].fair_reasons).toContain('eta_risk');
    expect(ranked[0].eta_assessment).toBeTruthy();
  });

  test('pay and decline-shaped fields cannot change the order', () => {
    const base = [task({ id: 1, created_at: at(-30) }), task({ id: 2, created_at: at(-1) })];
    const loaded = [
      { ...base[0], delivery_fee_cents: 0, tip_cents: 0, decline_count: 99 },
      { ...base[1], delivery_fee_cents: 99999, tip_cents: 99999, decline_count: 0 },
    ];
    expect(opt.rankOffers(loaded, NOW).map((t) => t.id))
      .toEqual(opt.rankOffers(base, NOW).map((t) => t.id));
  });

  test('equal offers keep a stable oldest-first order', () => {
    const ranked = opt.rankOffers([
      task({ id: 9, created_at: at(-10) }),
      task({ id: 4, created_at: at(-10) }),
      task({ id: 7, created_at: at(-20) }),
    ], NOW);
    expect(ranked.map((t) => t.id)).toEqual([7, 4, 9]);
  });
});

describe('D-2344 consent batching caps', () => {
  test('same store/area/currency within window batches with consent flag', () => {
    const [batch] = opt.batchSuggestions([
      task({ id: 1, cash_collection_required: true }),
      task({ id: 2, promised_at: at(80), delivery_area: ' springfield,  oh ' }),
      task({ id: 3, promised_at: at(70) }),
      task({ id: 4, promised_at: at(65) }),
    ], NOW);
    expect(batch.task_ids).toHaveLength(opt.MAX_BATCH_TASKS);
    expect(batch).toEqual(expect.objectContaining({
      consent_required: true, auto_assign: false, cash_collection_required: true,
    }));
    expect(JSON.stringify(batch)).not.toMatch(/address|customer|phone/i);
  });

  test('different area, store, currency, window, items, or custody never batch', () => {
    const cases = [
      task({ id: 2, delivery_area: 'Dayton, OH' }),
      task({ id: 2, location_id: 11 }),
      task({ id: 2, currency_code: 'HTG' }),
      task({ id: 2, promised_at: at(120) }),
      task({ id: 2, item_count: 11 }),
      task({ id: 2, assigned_to: 'runner-1', status: 'Picked up' }),
      task({ id: 2, delivery_area: null }),
      task({ id: 2, promised_at: null }),
    ];
    for (const other of cases) {
      expect(opt.batchSuggestions([task({ id: 1 }), other], NOW)).toEqual([]);
    }
  });
});

describe('load-balanced dispatch suggestions', () => {
  const roster = [
    {
      user_id: 'busy', display_name: 'Busy', can_take_runner_work: true,
      presence: { online: true, online_since: at(-120) }, active_custody: 2,
    },
    {
      user_id: 'idle', display_name: 'Idle', can_take_runner_work: true,
      presence: { online: true, online_since: at(-30) }, active_custody: 0,
    },
    {
      user_id: 'offline', display_name: 'Off', can_take_runner_work: true,
      presence: { online: false }, active_custody: 0,
    },
    {
      user_id: 'ineligible', display_name: 'Rep', can_take_runner_work: false,
      presence: { online: true }, active_custody: 0,
    },
  ];

  test('spreads suggestions instead of piling onto one runner', () => {
    const suggestions = opt.dispatchSuggestions(
      [task({ id: 1 }), task({ id: 2 }), task({ id: 3 })], roster, NOW
    );
    expect(suggestions.map((s) => s.suggested_user_id)).toEqual(['idle', 'idle', 'busy']);
    expect(suggestions[0]).toEqual(expect.objectContaining({
      auto_assign: false, active_custody_before: 0,
      reasons: ['eligible', 'online', 'lowest_custody'],
    }));
  });

  test('no eligible online runner means no suggestion, never a dead option', () => {
    expect(opt.dispatchSuggestions([task()], roster.slice(2), NOW)).toEqual([]);
    expect(opt.dispatchSuggestions([task({ assigned_to: 'x', status: 'Assigned' })], roster, NOW))
      .toEqual([]);
  });

  test('store presence and manager tie-break shape suggestions', () => {
    const storeRoster = [
      {
        user_id: 'other-store', display_name: 'Other', role: 'employee',
        can_take_runner_work: true, active_custody: 0,
        presence: { online: true, location_id: 99, online_since: at(-90) },
      },
      {
        user_id: 'boss', display_name: 'Boss', role: 'manager',
        can_take_runner_work: true, active_custody: 0,
        presence: { online: true, location_id: 10, online_since: at(-90) },
      },
      {
        user_id: 'worker', display_name: 'Worker', role: 'employee',
        can_take_runner_work: true, active_custody: 0,
        presence: { online: true, location_id: 10, online_since: at(-10) },
      },
    ];
    const [suggestion] = opt.dispatchSuggestions([task()], storeRoster, NOW);
    expect(suggestion.suggested_user_id).toBe('worker');
  });

  test('buildOptimization composes ranked, batch, and dispatch advice', () => {
    const built = opt.buildOptimization({
      tasks: [task({ id: 1 }), task({ id: 2, promised_at: at(75) })],
      roster, now: NOW,
    });
    expect(built.enabled).toBe(true);
    expect(built.auto_assign).toBe(false);
    expect(built.ranked_task_ids).toHaveLength(2);
    expect(built.batch_suggestions).toHaveLength(1);
    expect(built.dispatch_suggestions).toHaveLength(2);
  });
});
