'use strict';

const pool = require('../db');

const DEFAULTS = Object.freeze({
  credit_guest_max_ticket_cents: 2500,
  credit_guest_daily_cap_cents: 5000,
  credit_guest_lifetime_cap_cents: 20000,
  credit_guest_hourly_tx_cap: 5,
});

let cache = null;
let cacheAt = 0;
const CACHE_MS = 30_000;

function parsePositiveInt(value, fallback) {
  const n = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isSafeInteger(n) || n <= 0) return fallback;
  return n;
}

async function loadGuestCreditConfig(client = null) {
  const now = Date.now();
  if (cache && now - cacheAt < CACHE_MS) return cache;
  const runner = client || pool;
  const keys = Object.keys(DEFAULTS);
  const { rows } = await runner.query(
    `SELECT key, value FROM platform_config WHERE key = ANY($1::text[])`,
  [keys]);
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const resolved = {
    maxTicketCents: parsePositiveInt(byKey.credit_guest_max_ticket_cents, DEFAULTS.credit_guest_max_ticket_cents),
    dailyCapCents: parsePositiveInt(byKey.credit_guest_daily_cap_cents, DEFAULTS.credit_guest_daily_cap_cents),
    lifetimeCapCents: parsePositiveInt(byKey.credit_guest_lifetime_cap_cents, DEFAULTS.credit_guest_lifetime_cap_cents),
    hourlyTxCap: parsePositiveInt(byKey.credit_guest_hourly_tx_cap, DEFAULTS.credit_guest_hourly_tx_cap),
  };
  cache = resolved;
  cacheAt = now;
  return resolved;
}

function clearGuestCreditConfigCache() {
  cache = null;
  cacheAt = 0;
}

module.exports = {
  DEFAULTS,
  loadGuestCreditConfig,
  clearGuestCreditConfigCache,
};