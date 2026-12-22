'use strict';

/**
 * Runner task factory: one creation path for restaurant_runner_tasks.
 * Pins the invariants that had drifted across the three old insert sites
 * (manual, POS, online order) and gates against a fourth insert site.
 */

const fs = require('fs');
const path = require('path');
const factory = require('../services/runnerTaskFactory');
const registry = require('../services/access/featureRegistry');

function fakeClient(existing = null) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [] };
      if (sql.includes('SELECT * FROM restaurant_runner_tasks')) {
        return { rows: existing ? [existing] : [] };
      }
      if (sql.includes('INSERT INTO restaurant_runner_tasks')) {
        return { rows: [{ id: 99, params }] };
      }
      throw new Error(`unexpected query: ${sql}`);
    },
  };
}

describe('runner task factory normalization', () => {
  test('unpaid order always requires cash collection, whatever the caller asked', () => {
    const row = factory.normalizeRunnerTaskSpec({
      taskType: 'Delivery', cashCollectionRequired: false, orderPaymentStatus: 'unpaid',
    });
    expect(row.cashCollectionRequired).toBe(true);
    expect(row.requiresProof).toBe(true);
  });

  test('paid order without explicit request collects no cash; explicit request adds it', () => {
    expect(factory.normalizeRunnerTaskSpec({ orderPaymentStatus: 'paid' }).cashCollectionRequired).toBe(false);
    expect(factory.normalizeRunnerTaskSpec({
      orderPaymentStatus: 'paid', cashCollectionRequired: true,
    }).cashCollectionRequired).toBe(true);
  });

  test('status coherence: Assigned needs an assignee, Queued with assignee is Assigned', () => {
    expect(factory.normalizeRunnerTaskSpec({ status: 'Assigned' }).status).toBe('Queued');
    expect(factory.normalizeRunnerTaskSpec({ status: 'Queued', assignedTo: 'u1' }).status).toBe('Assigned');
    expect(factory.normalizeRunnerTaskSpec({ status: 'Completed', assignedTo: 'u1' }).status).toBe('Assigned');
    expect(factory.normalizeRunnerTaskSpec({ status: 'Ready', assignedTo: 'u1' }).status).toBe('Ready');
  });

  test('non-delivery proof is opt-in and unknown types fall back to Delivery', () => {
    expect(factory.normalizeRunnerTaskSpec({ taskType: 'Catering' }).requiresProof).toBe(false);
    expect(factory.normalizeRunnerTaskSpec({ taskType: 'Nope' }).taskType).toBe('Delivery');
  });
});

describe('runner task factory creation', () => {
  test('automatic delivery task carries order location and cash truth explicitly', async () => {
    const client = fakeClient();
    const task = await factory.ensureDeliveryTaskForOrder(client, {
      order: {
        id: 7, restaurant_id: 3, location_id: 5, queue_number: 42,
        fulfillment_type: 'delivery', payment_status: 'unpaid', guest_name: 'Guest',
      },
      deliveryAddress: { line1: '1 Main St', city: 'Springfield' },
      createdBy: 'u1',
    });
    expect(task.id).toBe(99);
    const insert = client.calls.find((c) => c.sql.includes('INSERT INTO'));
    // restaurant, location, order, reference, stop, type, status, window,
    // contact rule, proof, cash
    expect(insert.params.slice(0, 11)).toEqual([
      3, 5, 7, '#42', '1 Main St, Springfield', 'Delivery', 'Queued',
      'ASAP', 'Deliver to customer address on file.', true, true,
    ]);
  });

  test('non-delivery orders create nothing', async () => {
    const client = fakeClient();
    await expect(factory.ensureDeliveryTaskForOrder(client, {
      order: { fulfillment_type: 'pickup' }, deliveryAddress: null, createdBy: 'u1',
    })).resolves.toBeNull();
    expect(client.calls).toHaveLength(0);
  });

  test('automatic creation returns the existing task; manual creation conflicts', async () => {
    const existing = { id: 12 };
    const order = {
      id: 7, restaurant_id: 3, location_id: 5, queue_number: 42,
      fulfillment_type: 'delivery', payment_status: 'paid',
    };
    await expect(factory.ensureDeliveryTaskForOrder(fakeClient(existing), {
      order, deliveryAddress: null, createdBy: 'u1',
    })).resolves.toBe(existing);
    await expect(factory.createRunnerTask(fakeClient(existing), {
      restaurantId: 3, locationId: 5, foodOrderId: 7, taskType: 'Delivery',
      orderReference: '#42', stopName: 'Stop', assignedTo: 'u2',
    })).rejects.toMatchObject({ code: 'runner_task_exists', existingTaskId: 12 });
  });

  test('gate: the factory is the only server insert site for runner tasks', () => {
    const serverDir = path.join(__dirname, '..');
    const offenders = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '__tests__' || entry.name === 'migrations') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.js')
          && fs.readFileSync(full, 'utf8').includes('INSERT INTO restaurant_runner_tasks')
          && !full.endsWith(path.join('services', 'runnerTaskFactory.js'))) {
          offenders.push(path.relative(serverDir, full));
        }
      }
    };
    walk(serverDir);
    expect(offenders).toEqual([]);
  });
});

describe('invite-only visibility projection', () => {
  test('uninvited invite-only projects exactly as off and invisible', () => {
    expect(registry.projectDecision({ level: 'invite_only', allowed: false, reason: 'invite_only' }))
      .toEqual({ level: 'off', allowed: false, reason: 'off', visible: false });
  });

  test('invited, pro upsell, public and identity-gated invited stay visible', () => {
    expect(registry.projectDecision({ level: 'invite_only', allowed: true, reason: 'ok' }).visible).toBe(true);
    expect(registry.projectDecision({ level: 'pro', allowed: false, reason: 'pro_required' }).visible).toBe(true);
    expect(registry.projectDecision({ level: 'public', allowed: true, reason: 'ok' }).visible).toBe(true);
    const gated = registry.projectDecision({
      level: 'invite_only', allowed: false, reason: 'identity_verification_required',
    });
    expect(gated).toEqual({
      level: 'invite_only', allowed: false,
      reason: 'identity_verification_required', visible: true,
    });
  });
});
