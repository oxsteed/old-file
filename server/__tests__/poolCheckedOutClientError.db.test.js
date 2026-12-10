'use strict';

// Sentry OXSTEED-BACKEND-3T: "terminating connection due to
// idle-in-transaction timeout" (production, release 2d1f25bf, count 1,
// uncaughtException, fatal). Postgres killed a pooled connection that sat
// idle inside a transaction past idle_in_transaction_session_timeout; the
// pg client was checked out, so pg-pool had removed its idle 'error'
// listener and nothing handled the client 'error' event -> Node threw it
// as an uncaught exception and the process exited (index.js terminate()).
//
// The regression: a checked-out client must always carry an 'error'
// listener so a killed connection is logged instead of crashing the
// process, while a pending query still rejects to its caller and the pool
// stays usable afterwards.
//
// Explicit opt-in to the shared disposable synthetic database; never load
// .env. Follows the adminAccountRequests.db.test.js pattern.
jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;

jest.setTimeout(60000);

test('pool checked-out client error suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('checked-out pg client errors (Sentry OXSTEED-BACKEND-3T)', () => {
  let pool;
  let logger;

  beforeAll(() => {
    pool = require('../db');
    logger = require('../utils/logger');
  });

  afterAll(async () => {
    await pool.end();
  });

  test('a checked-out client carries an error listener', async () => {
    const client = await pool.connect();
    try {
      expect(client.listenerCount('error')).toBeGreaterThan(0);
    } finally {
      client.release();
    }
  });

  test('a connection error on a checked-out client is logged, not thrown', async () => {
    const client = await pool.connect();
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
    try {
      const simulated = new Error('terminating connection due to idle-in-transaction timeout');
      simulated.code = '25P03';
      expect(() => client.emit('error', simulated)).not.toThrow();
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Checked-out database client error'),
        simulated,
      );
      // The client is still usable after a merely-emitted error.
      await expect(client.query('SELECT 1')).resolves.toBeDefined();
    } finally {
      errorSpy.mockRestore();
      client.release();
    }
  });

  test('a real idle-in-transaction kill does not crash the process and the pool stays usable', async () => {
    const client = await pool.connect();
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
    // Record any uncaught exception instead of letting it fail the suite
    // from outside the test: the bug under test IS the uncaught throw.
    const uncaught = [];
    const onUncaught = (err) => { uncaught.push(err); };
    process.on('uncaughtException', onUncaught);
    try {
      await client.query("SET idle_in_transaction_session_timeout = '200ms'");
      await client.query('BEGIN');
      // Postgres kills the session after 200ms idle inside the transaction.
      await new Promise((resolve) => setTimeout(resolve, 1200));
      expect(uncaught).toEqual([]);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Checked-out database client error'),
        expect.objectContaining({ code: '25P03' }),
      );
      // The dead client rejects further work instead of hanging.
      await expect(client.query('SELECT 1')).rejects.toThrow();
    } finally {
      process.removeListener('uncaughtException', onUncaught);
      errorSpy.mockRestore();
      try { client.release(); } catch { /* dead client release is a no-op */ }
    }
    // The pool itself is unaffected: a fresh client works.
    await expect(pool.query('SELECT 1')).resolves.toBeDefined();
  });

  test('the error listener is removed on release so idle-pool errors still go through pool error', async () => {
    const client = await pool.connect();
    expect(client.listenerCount('error')).toBeGreaterThan(0);
    client.release();
    // After release the pool's own idle listener is the only one left;
    // our checkout listener must not accumulate across checkouts.
    expect(client.listenerCount('error')).toBe(1);
  });
});
