'use strict';

/** Runner Phase 0 (D-2296): shared state machine + job projection. */

const contract = require('../services/runnerJobContract');

const RUNNER = 'runner-1';
const OTHER = 'runner-2';

function task(status, overrides = {}) {
  return { status, assigned_to: RUNNER, cash_collection_required: true, ...overrides };
}
const actions = (t, opts = { userId: RUNNER }) =>
  contract.allowedActions(t, opts).map((a) => a.action);

describe('runner Phase 0 allowed_actions', () => {
  test('normal delivery path has one legal forward action per state', () => {
    expect(actions(task('Assigned'))).toContain('mark_ready');
    expect(actions(task('Ready'))).toContain('mark_picked_up');
    expect(actions(task('Picked up'))).toContain('start_delivery');
    expect(actions(task('En route'))).toEqual(
      expect.arrayContaining(['mark_delivered', 'log_proof', 'share_location', 'report_issue'])
    );
  });

  test('no state offers the old broken Assigned -> En route jump', () => {
    for (const status of contract.TASK_STATUSES) {
      const targets = contract.allowedActions(task(status), { userId: RUNNER })
        .map((a) => a.to_status).filter(Boolean);
      for (const target of targets) {
        expect(contract.TASK_TRANSITIONS[status].has(target)).toBe(true);
      }
    }
  });

  test('issue recovery lists legal targets; cancel is manager-only', () => {
    const runnerTargets = contract.allowedActions(task('Issue'), { userId: RUNNER })
      .map((a) => a.to_status);
    expect(runnerTargets).toEqual(expect.arrayContaining(['Assigned', 'Ready', 'Picked up', 'En route']));
    expect(runnerTargets).not.toContain('Cancelled');
    const managerTargets = contract.allowedActions(task('Issue'), { canManage: true, userId: OTHER })
      .map((a) => a.to_status);
    expect(managerTargets).toContain('Cancelled');
  });

  test('other runner gets no actions; completed cash task can settle', () => {
    expect(actions(task('En route'), { userId: OTHER })).toEqual([]);
    expect(actions(task('Completed'))).toEqual(['create_settlement']);
    expect(actions(task('Completed', { cash_collection_required: false }))).toEqual([]);
    expect(actions(task('Cancelled'))).toEqual([]);
  });

  test('share_location is assignee-only; cancel manager-only; queued has no issue action', () => {
    expect(actions(task('En route'), { canManage: true, userId: OTHER })).not.toContain('share_location');
    expect(actions(task('En route'))).toContain('share_location');
    const queuedManager = contract.allowedActions(task('Queued', { assigned_to: null }), { canManage: true, userId: OTHER });
    expect(queuedManager.map((a) => a.action)).toEqual(['assign', 'cancel']);
    expect(actions(task('Assigned'), { canManage: true, userId: OTHER })).toContain('cancel');
    expect(actions(task('Assigned'))).not.toContain('cancel');
  });

  test('status keys are canonical snake_case for every status', () => {
    expect(contract.TASK_STATUSES.map(contract.statusKey)).toEqual([
      'queued', 'assigned', 'ready', 'picked_up', 'en_route', 'completed', 'issue', 'cancelled',
    ]);
  });
});

describe('runner Phase 0 projection privacy', () => {
  const row = {
    id: 9, restaurant_id: 3, location_id: 5, store_name: 'Downtown',
    food_order_id: 44, order_reference: '#12', queue_number: 12,
    stop_name: '1 Main St, Springfield', task_type: 'Delivery', status: 'Ready',
    route_window: 'ASAP', customer_name: 'Guest', customer_contact_rule: 'Call on arrival',
    delivery_address_json: {
      line1: '1 Main St', city: 'Springfield', state: 'OH', zip: '45503',
      instructions: 'Side door', lat: 39.9, lng: -83.8,
    },
    items_summary: '2x Burger', item_count: '2',
    cash_collection_required: true, total_cents: 2000,
    delivery_fee_cents: 300, tip_cents: 400, currency_code: 'JPY',
    payment_status: 'unpaid', requires_proof: true, assigned_to: RUNNER,
    created_at: new Date().toISOString(),
  };

  test('assigned runner sees address, instructions, cash, fee, tip, currency', () => {
    const projected = contract.projectRunnerTask(row, { userId: RUNNER });
    expect(projected.delivery_address).toContain('1 Main St');
    expect(projected.delivery_instructions).toBe('Side door');
    expect(projected.cash_due_cents).toBe(2000);
    expect(projected.delivery_fee_cents).toBe(300);
    expect(projected.tip_cents).toBe(400);
    expect(projected.currency_code).toBe('JPY');
    expect(projected.status_key).toBe('ready');
    expect(projected).not.toHaveProperty('lat');
    expect(projected).not.toHaveProperty('guest_phone');
  });

  test('offer projection hides address, instructions, contact rule, identity', () => {
    const projected = contract.projectRunnerTask(row, { userId: OTHER, revealAddress: false });
    expect(projected.delivery_address).toBeNull();
    expect(projected.delivery_instructions).toBeNull();
    expect(projected.contact_rule).toBeNull();
    expect(projected.delivery_area).toBe('Springfield, OH');
    expect(projected.allowed_actions.map((a) => a.action)).toEqual(['claim', 'decline']);
    expect(projected.customer_name).toBeNull();
    expect(projected.stop_name).toBeNull();
    for (const key of ['food_order_id', 'order_reference', 'order_number', 'items_summary',
      'total_cents', 'payment_status', 'assigned_to', 'route_window', 'requires_proof']) {
      expect(projected).not.toHaveProperty(key);
    }
  });

  test('mutation summary carries no notes, stop, contact rule, or coordinates', () => {
    const summary = contract.projectRunnerTaskSummary({
      ...row, notes: 'internal', last_latitude: 39.9, last_longitude: -83.8,
      created_by: OTHER, customer_contact_rule: 'Call on arrival',
    }, { userId: RUNNER });
    expect(summary.status_key).toBe('ready');
    for (const key of ['notes', 'stop_name', 'customer_contact_rule', 'last_latitude',
      'last_longitude', 'created_by', 'customer_name', 'delivery_address']) {
      expect(summary).not.toHaveProperty(key);
    }
  });
});
