'use strict';

const PRACTICE_WORLD_SETTING = 'app.practice_world_id';
const PRACTICE_SYSTEM_SETTING = 'app.practice_system';
const WRAPPED = Symbol.for('oxsteed.practice.db-context-wrapped');

function splitCallback(args) {
  const copy = [...args];
  const callback = typeof copy[copy.length - 1] === 'function' ? copy.pop() : null;
  return { queryArgs: copy, callback };
}

function queryText(args) {
  const first = args[0];
  if (typeof first === 'string') return first;
  return typeof first?.text === 'string' ? first.text : '';
}

function replaceQueryText(args, text) {
  const copy = [...args];
  if (typeof copy[0] === 'string') copy[0] = text;
  else copy[0] = { ...copy[0], text };
  return copy;
}

function isContextMutation(sql) {
  return /\b(?:set_config|set|reset)\b[\s\S]*\bapp\.practice_(?:world_id|system)\b/i.test(sql);
}

function isTransactionStart(sql) { return /^\s*(?:BEGIN|START\s+TRANSACTION)\b/i.test(sql); }
function isTransactionCommit(sql) { return /^\s*(?:COMMIT|END)\b/i.test(sql); }
function isTransactionRollback(sql) { return /^\s*ROLLBACK\b/i.test(sql); }
function isTransactionConfiguration(sql) {
  return /^\s*SET\s+(?:LOCAL\s+|SESSION\s+)?TRANSACTION\b/i.test(sql);
}

function queryPromise(client, args) {
  return client.query(...args);
}

function attachContext(client, context) {
  return client.query('SELECT set_config($1, $2, true)', [
    PRACTICE_WORLD_SETTING,
    context.worldId || '',
  ]).then(async () => {
    await client.query('SELECT set_config($1, $2, true)', [
      PRACTICE_SYSTEM_SETTING,
      context.system ? 'on' : 'off',
    ]);
    if (context.worldId) {
      // Shared locks let requests in one world proceed together while a
      // reset or retention purge takes the matching exclusive lock.
      const lockSql = context.exclusive ? 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))'
        : 'SELECT pg_advisory_xact_lock_shared(hashtextextended($1, 0))';
      await client.query(lockSql, [context.worldId]);
      const { rows } = await client.query(
        `SELECT 1 FROM practice_worlds
          WHERE practice_world_id = $1 AND status = 'active'
          LIMIT 1`,
        [context.worldId],
      );
      if (!rows[0]) {
        const error = new Error('Practice world is no longer active');
        error.code = 'PRACTICE_WORLD_RETIRED';
        throw error;
      }
    }
  });
}

function createScopedClient(client, context) {
  let rootStarted = false;
  let contextAttached = false;
  let nestedDepth = 0;
  let savepointId = 0;
  let releaseStarted = false;

  async function ensureRoot(attach = false) {
    if (!rootStarted) {
      await client.query('BEGIN');
      rootStarted = true;
    }
    if (attach && !contextAttached) {
      await attachContext(client, context);
      contextAttached = true;
    }
  }

  async function runQuery(args) {
    const sql = queryText(args);
    if (isContextMutation(sql)) {
      const error = new Error('Practice world context is managed by the server');
      error.code = 'PRACTICE_CONTEXT_MANAGED';
      throw error;
    }
    if (isTransactionStart(sql)) {
      if (!rootStarted) {
        const result = await queryPromise(client, args);
        rootStarted = true;
        return result;
      }
      const savepoint = `oxsteed_practice_nested_${++savepointId}`;
      await client.query(`SAVEPOINT ${savepoint}`);
      nestedDepth += 1;
      return { command: 'SAVEPOINT', rowCount: null, rows: [] };
    }
    if (isTransactionCommit(sql)) {
      if (!rootStarted) return queryPromise(client, args);
      if (nestedDepth > 0) {
        const savepoint = `oxsteed_practice_nested_${savepointId--}`;
        await client.query(`RELEASE SAVEPOINT ${savepoint}`);
        nestedDepth -= 1;
        return { command: 'RELEASE', rowCount: null, rows: [] };
      }
      const result = await queryPromise(client, replaceQueryText(args, 'COMMIT'));
      rootStarted = false;
      contextAttached = false;
      return result;
    }
    if (isTransactionRollback(sql)) {
      if (!rootStarted) return queryPromise(client, args);
      if (nestedDepth > 0) {
        const savepoint = `oxsteed_practice_nested_${savepointId--}`;
        await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        await client.query(`RELEASE SAVEPOINT ${savepoint}`);
        nestedDepth -= 1;
        return { command: 'ROLLBACK', rowCount: null, rows: [] };
      }
      const result = await queryPromise(client, replaceQueryText(args, 'ROLLBACK'));
      rootStarted = false;
      contextAttached = false;
      return result;
    }

    const canSetTransaction = isTransactionConfiguration(sql);
    await ensureRoot(!canSetTransaction);
    if (!canSetTransaction && !contextAttached) {
      await attachContext(client, context);
      contextAttached = true;
    }
    return queryPromise(client, args);
  }

  return new Proxy(client, {
    get(target, property) {
      if (property === 'query') {
        return (...args) => {
          const { queryArgs, callback } = splitCallback(args);
          const promise = runQuery(queryArgs);
          if (!callback) return promise;
          promise.then((result) => callback(null, result), callback);
          return undefined;
        };
      }
      if (property === 'release') {
        return (error) => {
          if (releaseStarted) return;
          releaseStarted = true;
          const finish = async () => {
            if (rootStarted) {
              try { await client.query('ROLLBACK'); } catch { /* release handles a failed client */ }
            }
            client.release(error);
          };
          return finish();
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function wrapPracticePool(pool, { currentContext }) {
  if (!pool || pool[WRAPPED]) return pool;
  const trackedQuery = pool.query.bind(pool);
  const trackedConnect = pool.connect.bind(pool);

  pool.query = (...args) => {
    const context = currentContext();
    if (!context) return trackedQuery(...args);
    const { queryArgs, callback } = splitCallback(args);
    const sql = queryText(queryArgs);
    const promise = (async () => {
      if (isContextMutation(sql)) {
        const error = new Error('Practice world context is managed by the server');
        error.code = 'PRACTICE_CONTEXT_MANAGED';
        throw error;
      }
      if (isTransactionStart(sql) || isTransactionCommit(sql) || isTransactionRollback(sql)) {
        const error = new Error('Transaction commands must use a checked-out database client');
        error.code = 'PRACTICE_POOL_TRANSACTION_REQUIRED';
        throw error;
      }
      const client = await trackedConnect();
      try {
        await client.query('BEGIN');
        await attachContext(client, context);
        const result = await client.query(...queryArgs);
        await client.query('COMMIT');
        client.release();
        return result;
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch { /* preserve original query error */ }
        client.release(error);
        throw error;
      }
    })();
    if (!callback) return promise;
    promise.then((result) => callback(null, result), callback);
    return undefined;
  };

  pool.connect = (callback) => {
    const context = currentContext();
    if (!context) return trackedConnect(callback);
    if (typeof callback === 'function') {
      return trackedConnect((error, client) => {
        if (error) return callback(error);
        const scoped = createScopedClient(client, context);
        return callback(null, scoped, (releaseError) => scoped.release(releaseError));
      });
    }
    return trackedConnect().then((client) => createScopedClient(client, context));
  };

  Object.defineProperty(pool, WRAPPED, { value: true });
  return pool;
}

module.exports = { wrapPracticePool, PRACTICE_WORLD_SETTING, PRACTICE_SYSTEM_SETTING };
