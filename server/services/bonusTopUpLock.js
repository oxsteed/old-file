'use strict';
// Slice C (PR #1042 re-review, MED top-up reversal lock pool
// exhaustion): the per-order advisory lock used to hold one pool
// client while the locked body issued nested pool queries and
// Stripe calls. With the default pool of 10, ten concurrent
// reversals for distinct orders each held a lock client and then
// blocked waiting for a second client that could never free:
// pool exhaustion that looks like a hang and starves every other
// request. Two bounds fix the class:
//   1. Single client: the locked body receives the lock client
//      and must run every query on it (a transaction on that same
//      client when it needs one). No nested pool acquisition.
//   2. Bounded concurrency: at most MAX_CONCURRENT lock sections
//      run per process, so a burst of top-ups/reversals can never
//      hold more than that many pool clients across Stripe calls.
//      Extra callers queue in process, holding no client at all.
// Cross-process, each section still holds exactly one client, and
// the advisory lock keeps same-order sections serial everywhere.
const pool = require('../db');
const logger = require('../utils/logger');

const MAX_CONCURRENT = Math.max(1, Math.min(4,
  Number.parseInt(process.env.BONUS_TOPUP_LOCK_CONCURRENCY, 10) || 2));

let active = 0;
const waiters = [];

const MAX_WAITERS = 64;
const SLOT_WAIT_MS = 30000;
function acquireSlot() {
  if (active < MAX_CONCURRENT) {
    active += 1;
    return Promise.resolve();
  }
  if (waiters.length >= MAX_WAITERS) {
    const err = new Error('Bonus top-up lock queue is full; retry shortly');
    err.code = 'bonus_topup_lock_busy'; err.statusCode = 503;
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    const waiter = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => {
      const i = waiters.indexOf(waiter);
      if (i >= 0) waiters.splice(i, 1);
      const err = new Error('Bonus top-up lock wait timed out; retry shortly');
      err.code = 'bonus_topup_lock_timeout'; err.statusCode = 503;
      reject(err);
    }, SLOT_WAIT_MS);
    if (timer.unref) timer.unref();
    waiters.push(waiter);
  });
}

function releaseSlot() {
  const next = waiters.shift();
  if (next) {
    // Hand the slot straight to the next waiter; active is unchanged.
    next();
  } else {
    active = Math.max(0, active - 1);
  }
}

// Run fn(client) under the per-key advisory lock on a single pool
// client. fn must not use the pool directly.
async function withBonusTopUpLock(key, fn) {
  await acquireSlot();
  let client = null;
  try {
    client = await pool.connect();
    await client.query("SET lock_timeout = '30s'").catch(() => null);
    await client.query('SELECT pg_advisory_lock(hashtext($1))', [key]);
    return await fn(client);
  } finally {
    if (client) {
      await client.query('RESET lock_timeout').catch(() => null);
      const unlockErr = await client.query('SELECT pg_advisory_unlock(hashtext($1))', [key])
        .then(() => null)
        .catch((err) => err);
      if (unlockErr) {
        // Never recycle a session still holding the advisory lock:
        // destroy the client so the lock dies with the session.
        logger.warn('[bonusTopUpLock] unlock failed; destroying client', { key, error: unlockErr.message });
        client.release(unlockErr);
      } else {
        client.release();
      }
    }
    releaseSlot();
  }
}

// Run fn(client) in a transaction on the lock client itself, so a
// Credit journal leg inside the lock never needs a second client.
async function withClientTransaction(client, fn) {
  await client.query('BEGIN');
  try {
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => null);
    throw err;
  }
}

module.exports = { withBonusTopUpLock, withClientTransaction, MAX_CONCURRENT };
