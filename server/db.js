// Database connection pool
// OxSteed v2

const { Pool } = require('pg');
const { createPoolMonitor, createTrackingPoolWrapper, resolvePoolMax } = require('./utils/poolMonitor');
const { buildDatabaseConnectionConfig } = require('./utils/databaseConfig');
const { assertStandardDatabaseTarget } = require('./practice/runtime');
require('./utils/externalSchemaMode').usesExternalRuntimeSchema();
assertStandardDatabaseTarget();

// Determine SSL config from DATABASE_URL.
// Local Docker PostgreSQL (sslmode=disable) needs ssl: false.
// Managed/remote databases need ssl: true (with proper CA cert).
const dbUrl = process.env.DATABASE_URL || '';
const configuredConnectionTimeout = Number.parseInt(process.env.DB_CONNECTION_TIMEOUT_MS, 10);
const connectionTimeoutMillis = Number.isFinite(configuredConnectionTimeout)
  ? Math.max(1000, Math.min(configuredConnectionTimeout, 30000))
  : 5000;

const pool = new Pool({
  ...buildDatabaseConnectionConfig(dbUrl, process.env.NODE_ENV),
  // resolvePoolMax: DB_POOL_MAX=-5 previously passed through as max:-5
  // (truthy), silently handing pg a nonsense ceiling.
  max: resolvePoolMax(process.env.DB_POOL_MAX),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis,
  // Recycle connections periodically so any session state a workload
  // forgot to RESET (statement_timeout, lock_timeout, SET LOCAL leaks
  // outside a transaction) cannot poison a pooled client forever.
  maxUses: 7500,
  application_name: 'oxsteed',
  // E04: pool-wide guardrails so no unbounded query can exhaust the pool.
  // Postgres kills any statement running longer than statement_timeout and
  // any session idling inside a transaction past
  // idle_in_transaction_session_timeout. Per-workload budgets and tighter
  // timeouts live in utils/dbBudgets.js.
  statement_timeout: (() => {
    const raw = Number.parseInt(process.env.DB_STATEMENT_TIMEOUT_MS, 10);
    return Number.isFinite(raw) ? Math.max(1000, Math.min(raw, 600000)) : 30000;
  })(),
  idle_in_transaction_session_timeout: (() => {
    const raw = Number.parseInt(process.env.DB_IDLE_TX_TIMEOUT_MS, 10);
    return Number.isFinite(raw) ? Math.max(1000, Math.min(raw, 600000)) : 60000;
  })(),
  // A statement blocked on a row/advisory lock holds its pooled client
  // just like a slow query. Bound lock waits well under statement_timeout
  // so lock pile-ups fail closed (55P03, mapped to 503) and free the
  // client instead of exhausting the pool behind one hot row.
  lock_timeout: (() => {
    const raw = Number.parseInt(process.env.DB_LOCK_TIMEOUT_MS, 10);
    return Number.isFinite(raw) ? Math.max(1000, Math.min(raw, 60000)) : 10000;
  })(),
});

pool.on('error', (err) => {
  require('./utils/logger').error('Unexpected database pool error', err);
});

// Sentry OXSTEED-BACKEND-3T: pg-pool removes its idle 'error' listener when
// a client is checked out, so a connection killed while a transaction sits
// idle (Postgres idle_in_transaction_session_timeout, 60s here) emits
// 'error' on a listener-less client and Node throws it as an uncaught
// exception, crashing the process. Log the error for the checkout window
// instead; a pending query still rejects to its caller, and idle-pool
// errors still go through the pool 'error' handler above.
function onCheckedOutClientError(err) {
  require('./utils/logger').error('Checked-out database client error', err);
}

pool.on('acquire', (client) => {
  client.on('error', onCheckedOutClientError);
});

pool.on('release', (_err, client) => {
  client.removeListener('error', onCheckedOutClientError);
});

// Create pool monitor for health metrics
const poolMonitor = createPoolMonitor(pool);

// Wrap pool.query() to automatically track metrics
createTrackingPoolWrapper(pool, poolMonitor);

// Practice deployments share the application code with production, but every
// authenticated request must carry its private world through the database
// boundary. The wrapper keeps each pool.query() inside a transaction-local
// RLS context and gives checked-out transaction clients the same context.
if (require('./practice/runtime').isPracticeMode()) {
  const { wrapPracticePool } = require('./practice/dbContext');
  const { currentPracticeContext } = require('./practice/worldContext');
  wrapPracticePool(pool, { currentContext: currentPracticeContext });
}

module.exports = pool;
module.exports.poolMonitor = poolMonitor;
