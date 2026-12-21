'use strict';

/**
 * Pool saturation lane (Sentry OXSTEED-BACKEND-3W/3X): admission cap,
 * honest pool metrics/health, and 503 mapping for capacity failures.
 */

const fs = require('fs');
const path = require('path');
const {
  DbPoolSaturatedError,
  createPoolMonitor,
  createTrackingPoolWrapper,
  resolvePoolMax,
  resolveMaxWaiting,
} = require('../utils/poolMonitor');
const { errorHandler } = require('../middleware/errorHandler');

function fakePool({ max = 10, total = 0, idle = 0, waiting = 0 } = {}) {
  const client = {
    query: jest.fn(async () => ({ rows: [{ ok: 1 }] })),
    release: jest.fn(),
  };
  return {
    options: { max, min: 0 },
    totalCount: total,
    idleCount: idle,
    waitingCount: waiting,
    connect: jest.fn(async () => client),
    client,
  };
}

describe('pool config resolution', () => {
  test('invalid or non-positive DB_POOL_MAX falls back to 10, never negative', () => {
    expect(resolvePoolMax(undefined)).toBe(10);
    expect(resolvePoolMax('abc')).toBe(10);
    expect(resolvePoolMax('-5')).toBe(10);
    expect(resolvePoolMax('0')).toBe(10);
    expect(resolvePoolMax('25')).toBe(25);
    expect(resolvePoolMax('500')).toBe(100);
  });

  test('waiting cap defaults to 4x pool max and clamps env overrides', () => {
    expect(resolveMaxWaiting(fakePool({ max: 10 }), undefined)).toBe(40);
    expect(resolveMaxWaiting(fakePool({ max: 10 }), '5')).toBe(5);
    expect(resolveMaxWaiting(fakePool({ max: 10 }), '999999')).toBe(10000);
  });
});

describe('honest pool metrics and health', () => {
  test('configured max comes from pool.options.max, min is not invented', () => {
    const monitor = createPoolMonitor(fakePool({ max: 25, total: 3, idle: 2 }));
    const metrics = monitor.getMetrics();
    expect(metrics.pool.max).toBe(25);
    expect(metrics.pool.min).toBe(0);
    expect(metrics.pool.activeConnections).toBe(1);
    // 1 active of 25 capacity is 4%, not the old active/total = 33%/100%.
    expect(metrics.pool.utilizationPercent).toBe(4);
    expect(metrics.health.status).toBe('healthy');
    expect(metrics.warnings).toEqual([]);
  });

  test('an idle pool that can still grow does not warn CRITICAL', () => {
    const monitor = createPoolMonitor(fakePool({ max: 10, total: 0, idle: 0 }));
    expect(monitor.getHealthStatus()).toBe('healthy');
    expect(monitor.getWarnings()).toEqual([]);
    expect(monitor.getMetrics().pool.exhausted).toBe(false);
  });

  test('full pool with waiters is exhausted; full without waiters is critical', () => {
    const waiting = createPoolMonitor(fakePool({ max: 10, total: 10, idle: 0, waiting: 3 }));
    expect(waiting.getHealthStatus()).toBe('exhausted');
    expect(waiting.getWarnings()[0]).toMatch(/CRITICAL: Pool exhausted \(10\/10 active, 3 waiting\)/);

    const full = createPoolMonitor(fakePool({ max: 10, total: 10, idle: 0, waiting: 0 }));
    expect(full.getHealthStatus()).toBe('critical');
    expect(full.getMetrics().pool.exhausted).toBe(true);
  });

  test('getStats alias exists for monitoring callers', () => {
    const monitor = createPoolMonitor(fakePool({}));
    expect(monitor.getStats().pool.max).toBe(10);
  });
});

describe('bounded admission', () => {
  test('checkout past the waiting cap fails closed with DB_POOL_SATURATED 503', async () => {
    const pool = fakePool({ max: 10, total: 10, idle: 0, waiting: 40 });
    const underlyingConnect = pool.connect;
    const monitor = createPoolMonitor(pool);
    createTrackingPoolWrapper(pool, monitor);

    await expect(pool.connect()).rejects.toMatchObject({
      code: 'DB_POOL_SATURATED',
      statusCode: 503,
    });
    await expect(pool.connect()).rejects.toBeInstanceOf(DbPoolSaturatedError);
    // The underlying pool was never asked to queue another waiter.
    expect(underlyingConnect).not.toHaveBeenCalled();
    const metrics = monitor.getMetrics();
    expect(metrics.acquires.saturatedRejections).toBe(2);
    expect(metrics.acquires.failed).toBe(2);
  });

  test('callback form receives the saturation error, not a hang', async () => {
    const pool = fakePool({ max: 2, total: 2, idle: 0, waiting: 8 });
    createTrackingPoolWrapper(pool, createPoolMonitor(pool));
    const err = await new Promise((resolve) => pool.connect((e) => resolve(e)));
    expect(err.code).toBe('DB_POOL_SATURATED');
  });

  test('checked-out client queries and hold time are tracked', async () => {
    const pool = fakePool({ max: 10, total: 1, idle: 0, waiting: 0 });
    const underlyingRelease = pool.client.release;
    const monitor = createPoolMonitor(pool);
    createTrackingPoolWrapper(pool, monitor);

    const client = await pool.connect();
    await client.query('SELECT 1');
    await expect(client.query('SELECT 2')).resolves.toEqual({ rows: [{ ok: 1 }] });
    client.release();
    // Second release must not double-count the checkout.
    client.release();

    const metrics = monitor.getMetrics();
    expect(metrics.acquires.total).toBe(1);
    expect(metrics.acquires.failed).toBe(0);
    expect(metrics.queries.total).toBe(2);
    expect(metrics.checkouts.completed).toBe(1);
    expect(underlyingRelease).toHaveBeenCalledTimes(2);
  });

  test('wrapping preserves the mockable surface of connect/query and checked-out clients', async () => {
    const pool = fakePool({});
    pool.query = jest.fn(async () => ({ rows: [] }));
    createTrackingPoolWrapper(pool, createPoolMonitor(pool));

    // Suites queue clients exactly like this (mediaCreator,
    // publicWorkspaceVisibility); the wrapper must not delete the
    // jest mock API from the function it replaces.
    const queuedClient = { query: jest.fn(async () => ({ rows: [] })), release: jest.fn() };
    pool.connect.mockResolvedValueOnce(queuedClient);
    const client = await pool.connect();
    expect(client).toBe(queuedClient);
    expect(pool.connect).toHaveBeenCalledTimes(1);

    await client.query('BEGIN');
    expect(client.query).toHaveBeenCalledWith('BEGIN');
    client.release();
    expect(client.release).toHaveBeenCalledTimes(1);

    pool.query.mockResolvedValueOnce({ rows: [{ ok: 1 }] });
    await expect(pool.query('SELECT 1')).resolves.toEqual({ rows: [{ ok: 1 }] });
    expect(pool.query).toHaveBeenCalledWith('SELECT 1');
  });

  test('destructured query/connect stay bound to the pool', async () => {
    const pool = fakePool({});
    // pg-pool's query() reads this.options.Promise and routes through
    // this.connect(); a bare prototype method destructured off the
    // pool loses `this` and throws reading 'Promise'. Support
    // controllers/services destructure query at module load.
    pool.query = function query(text) {
      if (!this || !this.options) throw new TypeError("Cannot read properties of undefined (reading 'Promise')");
      return this.connect().then((client) => client.query(text));
    };
    const monitor = createPoolMonitor(pool);
    createTrackingPoolWrapper(pool, monitor);

    const { query, connect } = pool;
    await expect(query('SELECT 1')).resolves.toEqual({ rows: [{ ok: 1 }] });
    const client = await connect();
    expect(client).toBe(pool.client);
    // Admission/metrics still ran for both checkouts.
    expect(monitor.getMetrics().acquires.total).toBe(2);
    expect(monitor.getMetrics().queries.total).toBe(1);
  });

  test('connect timeouts are counted separately', async () => {
    const pool = fakePool({});
    pool.connect = jest.fn(async () => { throw new Error('timeout expired'); });
    const monitor = createPoolMonitor(pool);
    createTrackingPoolWrapper(pool, monitor);
    await expect(pool.connect()).rejects.toThrow('timeout expired');
    expect(monitor.getMetrics().acquires.timeouts).toBe(1);
    expect(monitor.getWarnings().join(' ')).toMatch(/pool connect timeout/);
  });
});

describe('capacity failures map to 503, not generic 500', () => {
  function runError(err) {
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
      set: jest.fn(),
    };
    errorHandler(err, { method: 'GET', path: '/x', query: {} }, res, jest.fn());
    return res;
  }

  test.each([
    [new DbPoolSaturatedError(40, 40), 'db_pool_saturated'],
    [Object.assign(new Error('timeout expired'), {}), 'db_pool_saturated'],
    [Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }), 'db_statement_timeout'],
    [Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' }), 'db_lock_timeout'],
  ])('%s -> 503 %s with Retry-After', (err, code) => {
    const res = runError(err);
    expect(res.status).toHaveBeenCalledWith(503);
    expect(res.set).toHaveBeenCalledWith('Retry-After', '5');
    const body = res.json.mock.calls[0][0];
    expect(body.code).toBe(code);
    expect(body.error).toMatch(/temporarily unavailable/i);
  });
});

describe('hot-path index migration gate', () => {
  test('migration adds promotion, business-message, attachment and message indexes', () => {
    const sql = fs.readFileSync(
      path.join(__dirname, '../migrations/20261221221500_pool_saturation_hot_path_indexes.sql'),
      'utf8',
    );
    expect(sql).toMatch(/idx_food_restaurant_promotions_code_upper[\s\S]*UPPER\(code\)/);
    expect(sql).toMatch(/idx_food_restaurant_promotions_active_recent/);
    expect(sql).toMatch(/idx_business_messages_conversation_recent/);
    expect(sql).toMatch(/idx_business_message_attachments_message_recent/);
    expect(sql).toMatch(/idx_messages_conversation_attachments_recent/);
    // Runner wraps migrations in a transaction: no CONCURRENTLY.
    expect(sql).not.toMatch(/CREATE INDEX CONCURRENTLY/);
  });
});

describe('bounded hot-path scans gate', () => {
  test('message attachment/gallery and business attachment lists are LIMIT-bounded with truncation honesty', () => {
    const message = fs.readFileSync(path.join(__dirname, '../controllers/messageController.js'), 'utf8');
    const business = fs.readFileSync(path.join(__dirname, '../controllers/businessMessagingController.js'), 'utf8');
    const food = fs.readFileSync(path.join(__dirname, '../controllers/foodController.js'), 'utf8');
    expect(message).toMatch(/ATTACHMENT_SCAN_LIMIT \+ 1/);
    expect(message).toMatch(/GALLERY_SCAN_LIMIT \+ 1/);
    expect(message).toMatch(/attachments <> '\[\]'::jsonb/);
    expect(business).toMatch(/ATTACHMENT_LIST_LIMIT \+ 1/);
    // One multi-row insert, not a per-attachment loop in the transaction.
    expect(business).not.toMatch(/for \(const att of normalizedAttachments\)/);
    // Checkout promotion lookup selects explicit columns, not SELECT *.
    expect(food).toMatch(/SELECT id, code, title, discount_percent, discount_cents, min_subtotal_cents\s+FROM food_restaurant_promotions/);
  });
});
