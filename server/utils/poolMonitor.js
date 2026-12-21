'use strict';

const logger = require('./logger');

/**
 * Connection pool monitoring + admission control.
 *
 * Sentry OXSTEED-BACKEND-3W/3X (pool connect timeout, no client leak):
 * the old monitor only wrapped pool.query(), so every pool.connect()
 * transaction (311 call sites: checkout, money, messaging) was invisible
 * to metrics, its configured max was read from pool.max (pg stores it on
 * pool.options.max, so DB_POOL_MAX was never reflected), utilization was
 * active/total (one busy connection out of one open read as 100%
 * critical), and "0 available" warned CRITICAL even on an idle pool that
 * could still grow. Operators were blind exactly when the pool saturated.
 *
 * This module is the single pool guardrail:
 *  - Honest metrics: real configured max, utilization against max,
 *    acquire wait/failure/timeout counts, checkout hold time, and query
 *    timings for BOTH pool.query() (which pg-pool routes through
 *    connect()) and checked-out client.query().
 *  - Bounded admission: when waitingCount reaches the waiting cap
 *    (DB_POOL_MAX_WAITING, default 4x pool max) new checkouts fail
 *    closed immediately with DB_POOL_SATURATED (503) instead of joining
 *    an unbounded queue that all times out at connectionTimeoutMillis
 *    and piles identical Sentry errors. Work already holding a client
 *    is never interrupted; no money path is partially executed by this
 *    check because it runs before a connection is granted.
 */

class DbPoolSaturatedError extends Error {
  constructor(waiting, maxWaiting) {
    super(`Database pool saturated (${waiting} waiting, cap ${maxWaiting}); failing closed`);
    this.name = 'DbPoolSaturatedError';
    this.code = 'DB_POOL_SATURATED';
    this.statusCode = 503;
    this.waiting = waiting;
    this.maxWaiting = maxWaiting;
  }
}

function clampInt(raw, fallback, min, max) {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/** DB_POOL_MAX: invalid/non-positive falls back to 10, never negative. */
function resolvePoolMax(raw) {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 10;
  return Math.min(parsed, 100);
}

function poolMaxOf(pool) {
  const configured = pool && pool.options ? pool.options.max : undefined;
  const fallback = pool ? pool.max : undefined;
  const value = Number(configured ?? fallback);
  return Number.isFinite(value) && value > 0 ? value : 10;
}

function resolveMaxWaiting(pool, raw) {
  const max = poolMaxOf(pool);
  return clampInt(raw, max * 4, 1, 10000);
}

function isPoolTimeoutError(err) {
  return Boolean(err) && /timeout expired|connection timeout|timeout exceeded when trying to connect/i
    .test(String(err.message || ''));
}

function createPoolMonitor(pool) {
  const maxSize = poolMaxOf(pool);
  const metrics = {
    maxSize,
    // pg has no min unless configured; the old hardcoded 2 was fiction.
    minSize: Number(pool && pool.options ? pool.options.min : 0) || 0,
    queriesExecuted: 0,
    queriesFailed: 0,
    averageQueryTimeMs: 0,
    slowestQueryTimeMs: 0,
    slowestQueryCount: 0,
    acquires: 0,
    acquireFailures: 0,
    acquireTimeouts: 0,
    saturatedRejections: 0,
    averageAcquireWaitMs: 0,
    maxAcquireWaitMs: 0,
    checkoutsCompleted: 0,
    maxCheckoutMs: 0,
    longCheckouts: 0,
    startTime: new Date(),
    queryTimings: [],
    maxQueryTimingsSize: 100,
  };

  function poolState() {
    const total = pool.totalCount || 0;
    const idle = pool.idleCount || 0;
    const waiting = pool.waitingCount || 0;
    const active = Math.max(0, total - idle);
    return {
      total,
      idle,
      waiting,
      active,
      // Utilization is against configured capacity, not however many
      // connections happen to be open right now.
      utilizationPercent: maxSize > 0 ? Math.round((active / maxSize) * 100) : 0,
      exhausted: total >= maxSize && idle === 0,
    };
  }

  function getHealthStatus() {
    const state = poolState();
    if (state.exhausted && state.waiting > 0) return 'exhausted';
    if (state.waiting >= maxSize || state.utilizationPercent >= 90) return 'critical';
    if (state.waiting > 0 || state.utilizationPercent >= 70) return 'warning';
    return 'healthy';
  }

  function getWarnings() {
    const warnings = [];
    const state = poolState();
    if (state.exhausted && state.waiting > 0) {
      warnings.push(`CRITICAL: Pool exhausted (${state.active}/${maxSize} active, ${state.waiting} waiting)`);
    } else if (state.waiting > 0) {
      warnings.push(`WARNING: ${state.waiting} checkout(s) waiting for a connection`);
    } else if (state.utilizationPercent >= 90) {
      warnings.push(`WARNING: Pool utilization ${state.utilizationPercent}% of max ${maxSize}`);
    }
    if (metrics.acquireTimeouts > 0) {
      warnings.push(`${metrics.acquireTimeouts} pool connect timeout(s) since start`);
    }
    if (metrics.saturatedRejections > 0) {
      warnings.push(`${metrics.saturatedRejections} checkout(s) refused by pool admission cap`);
    }
    if (metrics.averageQueryTimeMs > 1000) {
      warnings.push(`Average query time ${Math.round(metrics.averageQueryTimeMs)}ms (slow)`);
    }
    if (metrics.slowestQueryTimeMs > 5000) {
      warnings.push(`Slowest query ${metrics.slowestQueryTimeMs}ms (very slow)`);
    }
    if (metrics.longCheckouts > 0) {
      warnings.push(`${metrics.longCheckouts} checkout(s) held over 30s (max ${metrics.maxCheckoutMs}ms)`);
    }
    return warnings;
  }

  function getMetrics() {
    const now = new Date();
    const state = poolState();
    return {
      pool: {
        max: maxSize,
        min: metrics.minSize,
        totalConnections: state.total,
        availableConnections: state.idle,
        activeConnections: state.active,
        waitingRequests: state.waiting,
        utilizationPercent: state.utilizationPercent,
        exhausted: state.exhausted,
      },
      acquires: {
        total: metrics.acquires,
        failed: metrics.acquireFailures,
        timeouts: metrics.acquireTimeouts,
        saturatedRejections: metrics.saturatedRejections,
        averageWaitMs: Math.round(metrics.averageAcquireWaitMs),
        maxWaitMs: metrics.maxAcquireWaitMs,
      },
      checkouts: {
        completed: metrics.checkoutsCompleted,
        maxHoldMs: metrics.maxCheckoutMs,
        longHoldsOver30s: metrics.longCheckouts,
      },
      queries: {
        total: metrics.queriesExecuted,
        failed: metrics.queriesFailed,
        averageTimeMs: Math.round(metrics.averageQueryTimeMs),
        slowestTimeMs: metrics.slowestQueryTimeMs,
        slowestCount: metrics.slowestQueryCount,
      },
      health: {
        status: getHealthStatus(),
        uptime: `${Math.floor((now - metrics.startTime) / 1000)}s`,
        timestamp: now.toISOString(),
      },
      warnings: getWarnings(),
    };
  }

  function trackQuery(durationMs, success = true) {
    metrics.queriesExecuted += 1;
    if (!success) metrics.queriesFailed += 1;
    const totalTime = metrics.averageQueryTimeMs * (metrics.queriesExecuted - 1);
    metrics.averageQueryTimeMs = (totalTime + durationMs) / metrics.queriesExecuted;
    if (durationMs > metrics.slowestQueryTimeMs) {
      metrics.slowestQueryTimeMs = durationMs;
      metrics.slowestQueryCount = 1;
    } else if (durationMs === metrics.slowestQueryTimeMs) {
      metrics.slowestQueryCount += 1;
    }
    metrics.queryTimings.push({ duration: durationMs, timestamp: new Date(), success });
    if (metrics.queryTimings.length > metrics.maxQueryTimingsSize) metrics.queryTimings.shift();
    if (durationMs > 5000) logger.warn('Slow query detected', { durationMs });
  }

  function trackAcquire(durationMs, err) {
    metrics.acquires += 1;
    const totalWait = metrics.averageAcquireWaitMs * (metrics.acquires - 1);
    metrics.averageAcquireWaitMs = (totalWait + durationMs) / metrics.acquires;
    if (durationMs > metrics.maxAcquireWaitMs) metrics.maxAcquireWaitMs = durationMs;
    if (err) {
      metrics.acquireFailures += 1;
      if (err.code === 'DB_POOL_SATURATED') metrics.saturatedRejections += 1;
      if (isPoolTimeoutError(err)) metrics.acquireTimeouts += 1;
    }
  }

  function trackCheckout(durationMs) {
    metrics.checkoutsCompleted += 1;
    if (durationMs > metrics.maxCheckoutMs) metrics.maxCheckoutMs = durationMs;
    if (durationMs > 30000) metrics.longCheckouts += 1;
  }

  function getRecentTimings(count = 20) {
    return metrics.queryTimings.slice(-count).map((t) => ({
      durationMs: t.duration,
      timestamp: t.timestamp.toISOString(),
      success: t.success,
    }));
  }

  function getQueryPercentile(percentile = 95) {
    if (metrics.queryTimings.length === 0) return 0;
    const sorted = metrics.queryTimings.map((t) => t.duration).sort((a, b) => a - b);
    const index = Math.ceil((percentile / 100) * sorted.length) - 1;
    return sorted[Math.max(0, index)];
  }

  function reset() {
    metrics.queriesExecuted = 0;
    metrics.queriesFailed = 0;
    metrics.averageQueryTimeMs = 0;
    metrics.slowestQueryTimeMs = 0;
    metrics.slowestQueryCount = 0;
    metrics.acquires = 0;
    metrics.acquireFailures = 0;
    metrics.acquireTimeouts = 0;
    metrics.saturatedRejections = 0;
    metrics.averageAcquireWaitMs = 0;
    metrics.maxAcquireWaitMs = 0;
    metrics.checkoutsCompleted = 0;
    metrics.maxCheckoutMs = 0;
    metrics.longCheckouts = 0;
    metrics.queryTimings = [];
    metrics.startTime = new Date();
    logger.info('Pool metrics reset');
  }

  return {
    getMetrics,
    // Back-compat alias: monitoring code called getStats(), which never
    // existed, so database health always reported the monitor missing.
    getStats: getMetrics,
    trackQuery,
    trackAcquire,
    trackCheckout,
    getRecentTimings,
    getQueryPercentile,
    reset,
    getHealthStatus,
    getWarnings,
  };
}

const TRACKED_CLIENT = Symbol('oxsteed.poolTrackedClient');

/**
 * Copy the wrapped function's own properties onto its wrapper.
 *
 * Wrapping must not shrink the public surface callers already rely on:
 * replacing pool.connect / pool.query / client.query / client.release
 * with a bare function silently deleted properties attached to the
 * original (in tests, the jest mock API: mockResolvedValueOnce,
 * mock.calls, _isMockFunction for expect(...).toHaveBeenCalled()).
 * That broke every suite that queues a client through
 * pool.connect.mockResolvedValueOnce(...) the moment connect was
 * wrapped for admission control. Real pg functions carry no own
 * properties, so this is a no-op in production; the wrapper still
 * delegates to the original, so queued mock behavior and call
 * recording stay on the one shared mock state.
 */
function preserveFunctionSurface(original, wrapped) {
  for (const key of Reflect.ownKeys(original)) {
    if (key === 'length' || key === 'name' || key === 'prototype') continue;
    try {
      Object.defineProperty(wrapped, key, Object.getOwnPropertyDescriptor(original, key));
    } catch {
      // A non-configurable property on the original must never stop
      // admission/metrics wrapping from being installed.
    }
  }
  return wrapped;
}

function trackClientQuery(client, monitor) {
  if (!client || typeof client.query !== 'function' || client[TRACKED_CLIENT]) return client;
  const surface = client.query;
  const originalQuery = client.query.bind(client);
  client[TRACKED_CLIENT] = true;
  client.query = preserveFunctionSurface(surface, function trackedQuery(...args) {
    const start = Date.now();
    const callback = typeof args[args.length - 1] === 'function' ? args[args.length - 1] : null;
    if (callback) {
      args[args.length - 1] = (err, result) => {
        monitor.trackQuery(Date.now() - start, !err);
        callback(err, result);
      };
      return originalQuery(...args);
    }
    const result = originalQuery(...args);
    if (result && typeof result.then === 'function') {
      result.then(
        () => monitor.trackQuery(Date.now() - start, true),
        () => monitor.trackQuery(Date.now() - start, false),
      );
    } else if (result && typeof result.once === 'function') {
      let tracked = false;
      const done = (success) => {
        if (tracked) return;
        tracked = true;
        monitor.trackQuery(Date.now() - start, success);
      };
      result.once('end', () => done(true));
      result.once('error', () => done(false));
    } else {
      monitor.trackQuery(Date.now() - start, true);
    }
    return result;
  });
  return client;
}

function trackCheckoutHold(client, monitor) {
  if (!client || typeof client.release !== 'function' || client.release[TRACKED_CLIENT]) return client;
  const surface = client.release;
  const originalRelease = client.release.bind(client);
  const startedAt = Date.now();
  let released = false;
  const trackedRelease = preserveFunctionSurface(surface, function trackedRelease(...args) {
    if (!released) {
      released = true;
      monitor.trackCheckout(Date.now() - startedAt);
    }
    return originalRelease(...args);
  });
  trackedRelease[TRACKED_CLIENT] = true;
  client.release = trackedRelease;
  return client;
}

/**
 * Wrap pool.connect() with admission control + metrics. pg-pool routes
 * pool.query() through connect(), so wrapping connect alone tracks both
 * without double counting. Callback and promise forms are preserved.
 *
 * The pool's public surface is preserved whole (see
 * preserveFunctionSurface): connect/query stay callable destructured
 * (`const { query } = require('../db')`, used across the support
 * controllers/services) and keep any properties the original carried.
 * Leaving pool.query as the bare pg prototype method broke every
 * destructured caller with "Cannot read properties of undefined
 * (reading 'Promise')" (pg-pool reads this.options), because the old
 * query wrapper this replaced was implicitly bound. The bound query
 * below only delegates; admission/metrics still happen once, in
 * trackedConnect, which pg-pool's query() calls internally.
 */
function createTrackingPoolWrapper(pool, monitor, options = {}) {
  if (!pool || typeof pool.connect !== 'function') return pool;
  const maxWaiting = options.maxWaiting !== undefined
    ? clampInt(options.maxWaiting, poolMaxOf(pool) * 4, 1, 10000)
    : resolveMaxWaiting(pool, process.env.DB_POOL_MAX_WAITING);
  const connectSurface = pool.connect;
  const originalConnect = pool.connect.bind(pool);

  if (typeof pool.query === 'function') {
    const querySurface = pool.query;
    const originalQuery = pool.query.bind(pool);
    pool.query = preserveFunctionSurface(querySurface, function trackedPoolQuery(...args) {
      return originalQuery(...args);
    });
  }

  pool.connect = preserveFunctionSurface(connectSurface, function trackedConnect(callback) {
    const waiting = pool.waitingCount || 0;
    const start = Date.now();
    if (waiting >= maxWaiting) {
      const err = new DbPoolSaturatedError(waiting, maxWaiting);
      monitor.trackAcquire(0, err);
      logger.warn('Database pool admission cap reached; failing closed', {
        waiting,
        maxWaiting,
        active: Math.max(0, (pool.totalCount || 0) - (pool.idleCount || 0)),
        max: poolMaxOf(pool),
      });
      if (typeof callback === 'function') {
        process.nextTick(callback, err);
        return undefined;
      }
      return Promise.reject(err);
    }

    if (typeof callback === 'function') {
      return originalConnect((err, client, release) => {
        monitor.trackAcquire(Date.now() - start, err || null);
        if (!err && client) {
          trackClientQuery(client, monitor);
          trackCheckoutHold(client, monitor);
        }
        callback(err, client, release);
      });
    }

    return Promise.resolve(originalConnect()).then(
      (client) => {
        monitor.trackAcquire(Date.now() - start, null);
        trackClientQuery(client, monitor);
        trackCheckoutHold(client, monitor);
        return client;
      },
      (err) => {
        monitor.trackAcquire(Date.now() - start, err);
        throw err;
      },
    );
  });

  pool.poolAdmission = { maxWaiting };
  return pool;
}

module.exports = {
  DbPoolSaturatedError,
  createPoolMonitor,
  createTrackingPoolWrapper,
  isPoolTimeoutError,
  resolvePoolMax,
  resolveMaxWaiting,
};
