'use strict';

const crypto = require('crypto');
const pool = require('../db');
const { AppError } = require('../middleware/errorHandler');
const { withTransaction } = require('../utils/transaction');
const logger = require('../utils/logger');
const { assertReserveFloorForPosting } = require('./oxsteedCreditReserveService');
const {
  assertSurfaceAllowed,
} = require('./creditParticipantService');
// Licence readiness (review bug 3): caps resolve per currency (and, where
// data says so, per country) instead of one raw minor-unit number applied
// to every currency. USD with no data rule keeps the historical env value.
const { resolveLimitMinor } = require('./creditCompliance/limitRules');
const { creditRemainder } = require('../utils/creditRemainder');

const CREDIT_CURRENCY = 'USD';
// Credit amounts are stored as integer minor units. The precision map
// is the platform currency registry (utils/platformCurrencies, D-2291):
// currency precision must never be inferred from an admin-provided code.
const { PLATFORM_CURRENCY_MINOR_UNITS: CREDIT_CURRENCY_MINOR_UNITS } = require('../utils/platformCurrencies');
// Every currency in the verified precision map is available by default.
// Deployments can still narrow this set with the explicit environment allowlist
// until funding, settlement, tax, and compliance checks are complete.
const DEFAULT_SUPPORTED_CREDIT_CURRENCIES = Object.keys(CREDIT_CURRENCY_MINOR_UNITS);
const configuredCreditCurrencies = String(process.env.OXSTEED_CREDIT_SUPPORTED_CURRENCIES || '')
  .split(',')
  .map((value) => value.trim().toUpperCase())
  .filter((value) => /^[A-Z]{3}$/.test(value));
const unsupportedConfiguredCreditCurrencies = configuredCreditCurrencies.filter((currency) => !Object.prototype.hasOwnProperty.call(CREDIT_CURRENCY_MINOR_UNITS, currency));
if (unsupportedConfiguredCreditCurrencies.length) {
  console.warn('OxSteed Credit omitted currencies without verified minor-unit support', {
    currencies: unsupportedConfiguredCreditCurrencies,
  });
}
const SUPPORTED_CREDIT_CURRENCIES = new Set([
  CREDIT_CURRENCY,
  ...(configuredCreditCurrencies.length
    ? configuredCreditCurrencies.filter((currency) => Object.prototype.hasOwnProperty.call(CREDIT_CURRENCY_MINOR_UNITS, currency))
    : DEFAULT_SUPPORTED_CREDIT_CURRENCIES),
]);
const SUPPORTED_CREDIT_CURRENCY_META = Object.freeze([...SUPPORTED_CREDIT_CURRENCIES].sort().reduce((metadata, currency) => {
  metadata[currency] = { code: currency, minorUnits: CREDIT_CURRENCY_MINOR_UNITS[currency] };
  return metadata;
}, {}));
const MAX_PAGE_SIZE = 100;
const MAX_TRANSACTION_CENTS = positiveEnv('OXSTEED_CREDIT_MAX_TRANSACTION_CENTS', 250000);
const MAX_CUSTOMER_BALANCE_CENTS = positiveEnv('OXSTEED_CREDIT_MAX_CUSTOMER_BALANCE_CENTS', 1000000);
const MAX_TOTAL_ISSUANCE_CENTS = positiveEnv('OXSTEED_CREDIT_MAX_TOTAL_ISSUANCE_CENTS', 5000000);
const MAX_DAILY_CUSTOMER_ISSUANCE_CENTS = positiveEnv('OXSTEED_CREDIT_MAX_DAILY_CUSTOMER_ISSUANCE_CENTS', MAX_CUSTOMER_BALANCE_CENTS);
const MAX_DAILY_CUSTOMER_TRANSFER_CENTS = positiveEnv('OXSTEED_CREDIT_MAX_DAILY_CUSTOMER_TRANSFER_CENTS', MAX_CUSTOMER_BALANCE_CENTS);
const MAX_DAILY_CUSTOMER_TRANSFER_COUNT = positiveEnv('OXSTEED_CREDIT_MAX_DAILY_CUSTOMER_TRANSFER_COUNT', 20);
// G13R-B2 (D-2086): one shared definition of what counts toward the
// daily transfer limit, used by enforcement and by the limit summary
// so the page can never show capacity enforcement would refuse.
const DAILY_TRANSFER_USAGE_PREDICATE = `(
          t.transaction_type = 'transfer'
          OR (t.transaction_type = 'media_creator_settlement' AND t.reference_type IN (
            'media_creator_gig', 'media_creator_sponsorship',
            'media_creator_tip', 'media_post_boost'
          ))
        )`;
async function dailyTransferLimitCents(client, customerId, currency) {
  const starterLimits = require('./creditCompliance/starterLimits');
  const { limit } = await starterLimits.personalLimitMinor(
    client, customerId, 'daily_customer_transfer', { currency });
  return limit;
}
const MAX_DAILY_CUSTOMER_SPEND_CENTS = positiveEnv('OXSTEED_CREDIT_MAX_DAILY_CUSTOMER_SPEND_CENTS', MAX_CUSTOMER_BALANCE_CENTS);
const MAX_DAILY_CUSTOMER_SPEND_COUNT = positiveEnv('OXSTEED_CREDIT_MAX_DAILY_CUSTOMER_SPEND_COUNT', 50);
// Cash-out is treated as a materially higher-risk movement than in-network
// spend (physical cash cannot be clawed back the way a partner refund can),
// so it gets its own, deliberately tighter, single-transaction and daily caps.
const MAX_CARD_CASH_OUT_TRANSACTION_CENTS = positiveEnv('OXSTEED_CREDIT_MAX_CASH_OUT_TRANSACTION_CENTS', 20000);
const MAX_DAILY_CUSTOMER_CASH_OUT_CENTS = positiveEnv('OXSTEED_CREDIT_MAX_DAILY_CUSTOMER_CASH_OUT_CENTS', 20000);
const MAX_DAILY_CUSTOMER_CASH_OUT_COUNT = positiveEnv('OXSTEED_CREDIT_MAX_DAILY_CUSTOMER_CASH_OUT_COUNT', 3);
const MAX_CARD_PIN_ATTEMPTS = positiveEnv('OXSTEED_CREDIT_MAX_CARD_PIN_ATTEMPTS', 5);
const CARD_PIN_LOCKOUT_MINUTES = positiveEnv('OXSTEED_CREDIT_CARD_PIN_LOCKOUT_MINUTES', 15);
const DEFAULT_HOLD_TTL_MINUTES = positiveEnv('OXSTEED_CREDIT_HOLD_TTL_MINUTES', 30);
const MAX_HOLD_TTL_MINUTES = Math.max(DEFAULT_HOLD_TTL_MINUTES, positiveEnv('OXSTEED_CREDIT_MAX_HOLD_TTL_MINUTES', 1440));
const DEFAULT_STATEMENT_DAYS = 90;
const MAX_STATEMENT_DAYS = 366;
const MAX_STATEMENT_EXPORT_ROWS = 5000;
const LEDGER_HASH_ALGORITHM = 'hmac_sha256_v1';

// Explicit, non-JWT fallback for non-production environments. This is a
// documented development/test constant, never a live secret, so ledger
// hashes stay deterministic locally without borrowing the JWT signing key.
const DEV_LEDGER_HMAC_FALLBACK = 'oxsteed-credit-dev-ledger-hmac-fallback-not-a-secret';
let devLedgerFallbackWarned = false;

function warnDevLedgerFallback() {
  if (devLedgerFallbackWarned) return;
  devLedgerFallbackWarned = true;
  logger.warn('[oxsteed-credit] OXSTEED_CREDIT_LEDGER_HMAC_SECRET is not set; using the explicit development ledger HMAC fallback. Configure a dedicated 32+ character secret before production use.');
}
const DEFAULT_LEDGER_HASH_KEY_VERSION = 'v1';
const LEGACY_CREDIT_REASON = 'Legacy transaction: reason unavailable';
const CUSTOMER_TRANSFERS_ENABLED = String(process.env.OXSTEED_CREDIT_ALLOW_CUSTOMER_TRANSFERS || '').toLowerCase() === 'true';
const POSTABLE_CREDIT_TRANSACTION_TYPES = Object.freeze([
  'load', 'purchase', 'refund', 'transfer', 'adjustment', 'settlement',
  'media_creator_settlement',
  'settlement_reversal',
  'funding', 'reserve_release', 'conversion_debit', 'conversion_fee', 'conversion_credit',
  'cash_out', 'cash_out_reversal',
  'sub_bank_load', 'sub_bank_redemption', 'sub_bank_refund', 'sub_bank_opening_balance',
  // Phase 2 restaurant credit refunds: exact reversal of sub_bank_load
  // (debit restaurant_sub_bank, credit platform_treasury).
  'sub_bank_load_reversal',
  // Phase 6: fee legs for withdrawals and customer transfers (mirroring
  // conversion_fee), and restaurant-credit -> OxSteed-credit conversions.
  'withdrawal_fee', 'transfer_fee', 'sub_bank_conversion', 'sub_bank_payout_reversal',
  // Restaurant wallet-earnings payouts: debit restaurant_sub_bank, credit
  // platform_treasury, paired with a Stripe Transfer to the Connect account.
  'sub_bank_payout',
  // Platform fee on a Credit job payment (creditRail.postPlatformFee):
  // partner_payable -> platform_revenue. Was missing, so the fee leg failed.
  'fee',
  // Dormancy / escheat (licence readiness item 8): dormant balances move to
  // an unclaimed_property liability, back on reclaim, and out on remittance.
  'escheatment', 'escheat_reclaim', 'escheat_remittance',
  // Bonus tender settlement (slice D): treasury tops up the bonus
  // portion of a reduced charge into partner_payable or
  // restaurant_sub_bank so the merchant/helper settles in full;
  // the reversal mirrors it on refund.
  'bonus_topup', 'bonus_topup_reversal',
  // Station float (slice E): treasury <-> station_float_liability.
  'station_float_draw', 'station_float_repay',
]);

function positiveEnv(name, fallback) {
  const parsed = Number.parseInt(process.env[name] || '', 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizeString(value, max = 255) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

function requireAdministrativeActor(value, message, code) {
  if (!normalizeString(value, 160)) {
    throw new AppError(message, 400, code);
  }
  return value;
}

function requireCustomerActor(actorUserId, customerId, message, code) {
  if (!normalizeString(actorUserId, 160) || String(actorUserId) !== String(customerId)) {
    throw new AppError(message, 403, code);
  }
  return actorUserId;
}

function escapeLikePattern(value) {
  return normalizeString(value, 120)?.replace(/[\\%_]/g, '\\$&') || null;
}

function normalizeCurrency(value) {
  return (normalizeString(value, 8) || CREDIT_CURRENCY).toUpperCase();
}

function formatCreditAmount(amountMinor, currencyCode) {
  const currency = normalizeCurrency(currencyCode);
  const minorUnits = Number.isInteger(CREDIT_CURRENCY_MINOR_UNITS[currency])
    ? CREDIT_CURRENCY_MINOR_UNITS[currency]
    : 2;
  return (Number(amountMinor) || 0) / (10 ** minorUnits);
}

function assertSupportedCreditCurrency(value) {
  const currency = normalizeCurrency(value);
  if (!/^[A-Z]{3}$/.test(currency) || !SUPPORTED_CREDIT_CURRENCIES.has(currency) || !Number.isInteger(SUPPORTED_CREDIT_CURRENCY_META[currency]?.minorUnits)) {
    throw new AppError('This OxSteed Credit currency is not enabled', 400, 'credit_currency_not_supported', {
      currencyCode: currency,
      supportedCurrencies: [...SUPPORTED_CREDIT_CURRENCIES].sort(),
    });
  }
  return currency;
}

// SWEEP14C-1 (D-2096): account-details and limits never assume a
// currency. An explicit currency wins; otherwise the customer's existing
// funded-first wallet names it (same derivation as the wallet read,
// D-2088); with neither, fail closed instead of silently answering in
// USD for a customer who may hold no USD at all.
function pickPrimaryWalletAccount(accounts) {
  // Funded-first; the oldest wallet breaks a balance tie so a bare read
  // is deterministic and keeps answering from the first-opened wallet
  // instead of whichever currency sorts first alphabetically.
  return [...accounts].sort((a, b) => {
    const byBalance = (b.balanceCents || 0) - (a.balanceCents || 0);
    if (byBalance) return byBalance;
    const aCreated = a.createdAt ? new Date(a.createdAt).getTime() : Number.POSITIVE_INFINITY;
    const bCreated = b.createdAt ? new Date(b.createdAt).getTime() : Number.POSITIVE_INFINITY;
    if (aCreated !== bCreated) return aCreated - bCreated;
    return String(a.currencyCode).localeCompare(String(b.currencyCode));
  })[0] || null;
}

async function resolveCustomerReadCurrency(customerId, currencyCode) {
  if (normalizeString(currencyCode, 8)) return assertSupportedCreditCurrency(currencyCode);
  const accounts = await listCustomerCreditAccounts(customerId);
  if (accounts.length) {
    return assertSupportedCreditCurrency(pickPrimaryWalletAccount(accounts).currencyCode);
  }
  throw new AppError(
    'A currencyCode is required: no existing OxSteed Credit account names one',
    400,
    'credit_currency_required',
  );
}

function normalizeMetadata(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function limitCurrency(currencyCode) {
  const code = normalizeCurrency(currencyCode);
  return code && /^[A-Z]{3}$/.test(code) ? code : CREDIT_CURRENCY;
}

// currencyCode === null means "not known yet" (partner-priced flows); the
// per-currency max is then enforced by postJournalTransaction once the
// real currency is resolved, instead of misapplying USD cents to it.

function parseAmountCents(value, fieldName = 'amountCents', currencyCode = CREDIT_CURRENCY) {
  const amount = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      [fieldName]: 'Must be a positive integer number of cents',
    });
  }
  if (currencyCode === null) return amount;
  const maxTransaction = resolveLimitMinor('max_transaction', { currency: limitCurrency(currencyCode) });
  if (amount > maxTransaction) {
    throw new AppError('Credit transaction limit exceeded', 400, 'credit_transaction_limit_exceeded', {
      amountCents: String(amount),
      maxTransactionCents: String(maxTransaction),
    });
  }
  return amount;
}

function parsePageSize(value) {
  const parsed = Number.parseInt(String(value || ''), 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return 25;
  return Math.min(parsed, MAX_PAGE_SIZE);
}

function parseOffset(value) {
  const parsed = Number.parseInt(String(value || ''), 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0) return 0;
  return Math.min(parsed, 1000000);
}

function parseStatementPageSize(value, maxRows = 100) {
  const parsed = Number.parseInt(String(value || ''), 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return Math.min(100, maxRows);
  return Math.min(parsed, maxRows);
}

function statementDate(value, fieldName, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError(`Invalid ${fieldName}`, 400, `credit_statement_${fieldName}_invalid`);
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new AppError(`Invalid ${fieldName}`, 400, `credit_statement_${fieldName}_invalid`);
  }
  return value;
}

function statementPeriod(from, to) {
  const today = new Date();
  const defaultTo = today.toISOString().slice(0, 10);
  const defaultFromDate = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - (DEFAULT_STATEMENT_DAYS - 1)));
  const defaultFrom = defaultFromDate.toISOString().slice(0, 10);
  const periodEnd = statementDate(to, 'to', defaultTo);
  const periodStart = statementDate(from, 'from', defaultFrom);
  const startTime = new Date(`${periodStart}T00:00:00.000Z`).getTime();
  const endTime = new Date(`${periodEnd}T00:00:00.000Z`).getTime();
  const dayCount = Math.floor((endTime - startTime) / 86400000) + 1;
  if (dayCount <= 0 || dayCount > MAX_STATEMENT_DAYS) {
    throw new AppError(`Statement period must be between 1 and ${MAX_STATEMENT_DAYS} days`, 400, 'credit_statement_period_invalid');
  }
  return { from: periodStart, to: periodEnd };
}

function resolveHoldExpiry(expiresAt) {
  const now = new Date();
  const requestedExpiry = expiresAt ? new Date(expiresAt) : new Date(now.getTime() + DEFAULT_HOLD_TTL_MINUTES * 60000);
  if (Number.isNaN(requestedExpiry.getTime()) || requestedExpiry <= now) {
    throw new AppError('Hold expiry must be in the future', 400, 'credit_hold_expiry_invalid');
  }
  if (requestedExpiry.getTime() > now.getTime() + MAX_HOLD_TTL_MINUTES * 60000) {
    throw new AppError(`Hold expiry cannot be more than ${MAX_HOLD_TTL_MINUTES} minutes from now`, 400, 'credit_hold_expiry_too_long');
  }
  return requestedExpiry;
}

function getLedgerHashKeyVersion() {
  const version = String(process.env.OXSTEED_CREDIT_LEDGER_HMAC_KEY_VERSION || DEFAULT_LEDGER_HASH_KEY_VERSION).trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(version)) {
    throw new Error('OXSTEED_CREDIT_LEDGER_HMAC_KEY_VERSION must be 1-64 alphanumeric, dot, underscore, or hyphen characters');
  }
  return version;
}

function getPreviousLedgerSecrets() {
  const raw = process.env.OXSTEED_CREDIT_LEDGER_HMAC_KEYS_JSON;
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error('OXSTEED_CREDIT_LEDGER_HMAC_KEYS_JSON must be valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('OXSTEED_CREDIT_LEDGER_HMAC_KEYS_JSON must be an object keyed by version');
  }
  const keyring = {};
  for (const [version, secret] of Object.entries(parsed)) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(version) || typeof secret !== 'string' || secret.length < 32) {
      throw new Error('OXSTEED_CREDIT_LEDGER_HMAC_KEYS_JSON contains an invalid key version or weak secret');
    }
    keyring[version] = secret;
  }
  return keyring;
}

function getLedgerSecret(keyVersion = getLedgerHashKeyVersion()) {
  const dedicatedSecret = process.env.OXSTEED_CREDIT_LEDGER_HMAC_SECRET;
  if (process.env.NODE_ENV === 'production' && !dedicatedSecret) {
    throw new Error('OXSTEED_CREDIT_LEDGER_HMAC_SECRET is required in production');
  }
  const currentVersion = getLedgerHashKeyVersion();
  if (keyVersion !== currentVersion) {
    const previousSecret = getPreviousLedgerSecrets()[keyVersion];
    if (!previousSecret) throw new Error(`No OxSteed Credit ledger key is configured for version ${keyVersion}`);
    return previousSecret;
  }
  if (dedicatedSecret) {
    if (dedicatedSecret.length < 32) throw new Error('Weak OxSteed Credit ledger HMAC secret: OXSTEED_CREDIT_LEDGER_HMAC_SECRET must be at least 32 characters');
    return dedicatedSecret;
  }
  // Fail closed in production (handled above). Outside production, fall back
  // to an explicit dev-only constant with a loud warning -- never JWT_SECRET,
  // so a JWT signing-key rotation or leak can never forge ledger hashes.
  warnDevLedgerFallback();
  return DEV_LEDGER_HMAC_FALLBACK;
}

function getLedgerHashKeyConfiguration() {
  const currentVersion = getLedgerHashKeyVersion();
  getLedgerSecret(currentVersion);
  const previousVersions = Object.keys(getPreviousLedgerSecrets()).filter((version) => version !== currentVersion).sort();
  return { currentVersion, previousVersions };
}

async function isCreditRailEnabled(client) {
  try {
    const { rows } = await client.query(
      `SELECT is_enabled FROM feature_flags WHERE key = 'oxsteed_credit_enabled' LIMIT 1`
    );
    return rows[0]?.is_enabled === true;
  } catch (error) {
    throw new AppError('OxSteed Credit is temporarily unavailable', 503, 'credit_rail_status_unavailable');
  }
}

async function lockCreditRail(client) {
  await client.query(
    `SELECT pg_advisory_xact_lock(hashtext($1))`,
    ['oxsteed-credit-rail-control']
  );
}

async function assertCreditRailEnabled(client, { bypassFreeze = false } = {}) {
  await lockCreditRail(client);
  if (!(await isCreditRailEnabled(client))) {
    throw new AppError('OxSteed Credit is temporarily suspended', 503, 'credit_rail_suspended');
  }
  // Operator freeze (migration 637): fail closed on every money-initiation
  // path. Webhook-driven COMPLETIONS of already-initiated external events
  // pass bypassFreeze: true (completeCreditTopupFromWebhook,
  // confirmSettlementPayoutFromTransfer): they resolve in-flight money that
  // Stripe already moved, and blocking them would manufacture the
  // missing-in-ledger condition this reconciliation exists to catch. The
  // rail-enabled gate above is never bypassed.
  if (!bypassFreeze) {
    await assertCreditRailNotFrozen(client);
  }
}

/**
 * Worker guard: credit jobs should skip quietly when the rail is disabled
 * instead of raising critical incidents. A disabled rail is an operator
 * state, not a failure — there is no credit activity to process.
 * Returns true when the caller should skip its run.
 */
/**
 * Licence readiness (review bug 4): the kill switch stops money MOVEMENT,
 * never OVERSIGHT. Reconciliation, ledger integrity, external
 * reconciliation, AML/compliance monitoring and dispute SLA monitoring keep
 * running while the rail is off as long as the ledger holds anything to
 * oversee. They skip only when the rail is off AND nothing was ever posted
 * (a fresh install), which keeps quiet environments quiet.
 */
async function skipOversightJobWhenIdle(jobName, client = pool) {
  if (await isCreditRailEnabled(client)) return false;
  const { rows } = await client.query(
    `SELECT EXISTS (SELECT 1 FROM oxsteed_credit_transactions WHERE status = 'posted') AS has_ledger`
  );
  if (rows && rows[0] && rows[0].has_ledger === true) {
    logger.info('[Credit] oversight job running while the rail is disabled', { jobName });
    return false;
  }
  logger.info('[Credit] oversight job skipped: rail disabled and ledger empty', { jobName });
  return true;
}

async function skipCreditJobWhenRailDisabled(jobName) {
  const enabled = await isCreditRailEnabled(pool);
  if (!enabled) {
    logger.info('[Credit] worker skipped: rail disabled', { jobName });
    return true;
  }
  return false;
}

/**
 * Phase 4 operator freeze (migration 637). Distinct from the rail
 * enabled/suspended kill switch: a freeze is engaged automatically by a
 * material external-reconciliation finding, or manually by a super-admin,
 * and blocks new money initiation while in-flight completions keep
 * resolving. Unknown freeze state fails closed (503 credit_rail_frozen).
 */
async function assertCreditRailNotFrozen(client) {
  let rows;
  try {
    ({ rows } = await client.query(
      `SELECT id, reason, frozen_at
         FROM oxsteed_credit_rail_freezes
        WHERE cleared_at IS NULL
        LIMIT 1`
    ));
  } catch (error) {
    // Fail closed: if the freeze state cannot be read, money must not move
    // until an operator can prove the rail is clear.
    throw new AppError('OxSteed Credit freeze state is unavailable', 503, 'credit_rail_frozen');
  }
  if (rows[0]) {
    throw new AppError(
      'OxSteed Credit is temporarily frozen pending external reconciliation review',
      503,
      'credit_rail_frozen',
      { freezeId: String(rows[0].id), frozenAt: rows[0].frozen_at }
    );
  }
}

function formatRailFreeze(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    reason: row.reason || null,
    incidentRef: row.incident_ref || null,
    frozenBy: row.frozen_by ? String(row.frozen_by) : null,
    frozenAt: row.frozen_at || null,
    clearedAt: row.cleared_at || null,
    clearedBy: row.cleared_by ? String(row.cleared_by) : null,
    clearReason: row.clear_reason || null,
  };
}

async function getOpenCreditRailFreeze(client = pool) {
  const { rows } = await client.query(
    `SELECT id, reason, incident_ref, frozen_by, frozen_at,
            cleared_at, cleared_by, clear_reason
       FROM oxsteed_credit_rail_freezes
      WHERE cleared_at IS NULL
      ORDER BY frozen_at DESC
      LIMIT 1`
  );
  return rows[0] || null;
}

async function isCreditRailFrozen(client = pool) {
  return (await getOpenCreditRailFreeze(client)) !== null;
}

async function insertRailFreezeAudit(client, { actionType, actorUserId, reason, correlationId, requestIp, beforeState, afterState, systemEngaged = false }) {
  await client.query(
    `INSERT INTO oxsteed_credit_audit_events
       (action_type, actor_user_id, resource_type, resource_id, reason,
        correlation_id, request_ip, before_state, after_state, metadata)
     VALUES ($1, $2, 'credit_rail', 'oxsteed_credit_rail_freeze', $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb)`,
    [
      actionType,
      actorUserId || null,
      reason,
      normalizeString(correlationId, 160),
      requestIp || null,
      JSON.stringify(beforeState || {}),
      JSON.stringify(afterState || {}),
      JSON.stringify({ operatorFreeze: true, systemEngaged: systemEngaged === true }),
    ]
  );
}

/**
 * Engage the operator freeze. Idempotent: when a freeze is already open it
 * is returned as a replay instead of creating a second row (the partial
 * unique index uq_credit_rail_freeze_open is the backstop; the advisory
 * lock makes the check-then-insert safe under concurrency).
 *
 * Manual freezes require an identified admin actor. The external
 * reconciliation job engages automatically (systemEngaged: true) when a
 * material finding crosses the threshold; there is no admin actor in that
 * path, so the actor check is skipped and the audit trail records the
 * automatic engagement.
 */
async function freezeCreditRail({ reason, incidentRef = null, actorUserId = null, systemEngaged = false, correlationId = null, requestIp = null }) {
  const normalizedReason = normalizeString(reason, 1000);
  if (!normalizedReason) {
    throw new AppError('A reason is required to freeze the Credit rail', 400, 'credit_rail_freeze_reason_required');
  }
  if (!systemEngaged) {
    requireAdministrativeActor(actorUserId, 'An identified administrator is required to freeze the Credit rail', 'credit_rail_freeze_actor_required');
  }
  return withTransaction(pool, async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('oxsteed-credit-rail-freeze'))`);
    const existing = await getOpenCreditRailFreeze(client);
    if (existing) {
      return { freeze: formatRailFreeze(existing), engaged: false, replayed: true };
    }
    const { rows } = await client.query(
      `INSERT INTO oxsteed_credit_rail_freezes (reason, incident_ref, frozen_by)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [normalizedReason, normalizeString(incidentRef, 255), systemEngaged ? null : (actorUserId || null)]
    );
    const freeze = formatRailFreeze(rows[0]);
    await insertRailFreezeAudit(client, {
      actionType: 'credit.rail.frozen',
      actorUserId: systemEngaged ? null : actorUserId,
      reason: normalizedReason,
      correlationId,
      requestIp,
      beforeState: { frozen: false },
      afterState: { frozen: true, freezeId: freeze.id, incidentRef: freeze.incidentRef, systemEngaged },
      systemEngaged,
    });
    return { freeze, engaged: true, replayed: false };
  }, 'credit_rail_freeze');
}

/**
 * Clear the open operator freeze. Records cleared_by/cleared_at and the
 * audit event credit.rail.unfrozen; no-op replay when nothing is frozen.
 */
async function unfreezeCreditRail({ reason, actorUserId = null, correlationId = null, requestIp = null }) {
  const normalizedReason = normalizeString(reason, 1000);
  if (!normalizedReason) {
    throw new AppError('A reason is required to unfreeze the Credit rail', 400, 'credit_rail_unfreeze_reason_required');
  }
  requireAdministrativeActor(actorUserId, 'An identified administrator is required to unfreeze the Credit rail', 'credit_rail_unfreeze_actor_required');
  return withTransaction(pool, async (client) => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('oxsteed-credit-rail-freeze'))`);
    const existing = await getOpenCreditRailFreeze(client);
    if (!existing) {
      return { freeze: null, cleared: false, replayed: true };
    }
    const { rows } = await client.query(
      `UPDATE oxsteed_credit_rail_freezes
          SET cleared_at = NOW(), cleared_by = $2, clear_reason = $3
        WHERE id = $1 AND cleared_at IS NULL
        RETURNING *`,
      [existing.id, actorUserId || null, normalizedReason]
    );
    const freeze = formatRailFreeze(rows[0]);
    await insertRailFreezeAudit(client, {
      actionType: 'credit.rail.unfrozen',
      actorUserId,
      reason: normalizedReason,
      correlationId,
      requestIp,
      beforeState: { frozen: true, freezeId: freeze.id },
      afterState: { frozen: false, freezeId: freeze.id },
    });
    return { freeze, cleared: true, replayed: false };
  }, 'credit_rail_unfreeze');
}

function formatCreditRailStatus(row) {
  if (!row) return null;
  return {
    key: row.key,
    enabled: row.is_enabled === true,
    status: row.is_enabled === true ? 'enabled' : 'suspended',
    description: row.description || null,
    updatedBy: row.updated_by || null,
    updatedAt: row.updated_at || null,
  };
}

function getCreditRailPrerequisites() {
  const production = (process.env.NODE_ENV || 'production') === 'production';
  const dedicatedLedgerSecretConfigured = Boolean(process.env.OXSTEED_CREDIT_LEDGER_HMAC_SECRET);
  const serverErrorMonitoringConfigured = process.env.SENTRY_ENABLED !== 'false'
    && Boolean(String(process.env.SENTRY_DSN || '').trim());
  let ledgerKeyConfigurationValid = true;
  try {
    getLedgerHashKeyConfiguration();
  } catch {
    ledgerKeyConfigurationValid = false;
  }
  return {
    sharedRedisConfigured: Boolean(process.env.REDIS_URL),
    dedicatedLedgerSecretConfigured,
    ledgerKeyConfigurationValid,
    serverErrorMonitoringConfigured,
    readyForProductionActivation: Boolean(process.env.REDIS_URL)
      && (!production || (
        dedicatedLedgerSecretConfigured
        && ledgerKeyConfigurationValid
        && serverErrorMonitoringConfigured
      )),
  };
}

async function getCreditRailStatus() {
  try {
    const { rows } = await pool.query(
      `SELECT key, is_enabled, description, updated_by, updated_at
         FROM feature_flags
        WHERE key = 'oxsteed_credit_enabled'
        LIMIT 1`
    );
    if (!rows[0]) throw new Error('OxSteed Credit feature flag is missing');
    // Freeze state is best-effort on the read path (the enforcement gate
    // fails closed instead). A lookup failure must not break the status
    // endpoint or older callers.
    let openFreeze = null;
    try {
      openFreeze = formatRailFreeze(await getOpenCreditRailFreeze());
    } catch (freezeError) {
      logger.warn('OxSteed Credit freeze state unavailable for rail status', { error: freezeError.message });
    }
    return {
      ...formatCreditRailStatus(rows[0]),
      frozen: openFreeze !== null,
      freeze: openFreeze,
      prerequisites: getCreditRailPrerequisites(),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('OxSteed Credit is temporarily unavailable', 503, 'credit_rail_status_unavailable');
  }
}

async function getCustomerCreditRailStatus() {
  const rail = await getCreditRailStatus();
  return { enabled: rail.enabled, status: rail.status };
}

async function setCreditRailStatus({ enabled, expectedEnabled, actorUserId, reason, correlationId, requestIp }) {
  if (typeof enabled !== 'boolean') {
    throw new AppError('Rail enabled must be a boolean', 400, 'credit_rail_enabled_invalid');
  }
  if (expectedEnabled !== undefined && typeof expectedEnabled !== 'boolean') {
    throw new AppError('Expected rail state must be a boolean', 400, 'credit_rail_expected_state_invalid');
  }
  const normalizedReason = normalizeString(reason, 1000);
  if (!normalizedReason) {
    throw new AppError('A reason is required when changing the OxSteed Credit rail status', 400, 'credit_rail_status_reason_required');
  }
  return withTransaction(pool, async (client) => {
    // Share the lock with every posting path so suspension waits for any
    // in-flight movement, then prevents new movements before they begin.
    await lockCreditRail(client);
    const { rows } = await client.query(
      `SELECT key, is_enabled, description, updated_by, updated_at
         FROM feature_flags
        WHERE key = 'oxsteed_credit_enabled'
        FOR UPDATE`
    );
    const current = rows[0];
    if (!current) throw new AppError('OxSteed Credit control is not configured', 503, 'credit_rail_status_unavailable');
    if (expectedEnabled !== undefined && current.is_enabled !== expectedEnabled) {
      throw new AppError('The Credit rail changed before this request was applied; refresh and review the current state', 409, 'credit_rail_state_conflict', {
        currentEnabled: current.is_enabled === true,
      });
    }
    if (current.is_enabled === enabled) {
      return { rail: { ...formatCreditRailStatus(current), prerequisites: getCreditRailPrerequisites() }, changed: false, replayed: true };
    }
    if (enabled && (process.env.NODE_ENV || 'production') === 'production') {
      const prerequisites = getCreditRailPrerequisites();
      if (!prerequisites.sharedRedisConfigured) {
        throw new AppError(
          'Configure shared Redis before enabling OxSteed Credit in production',
          409,
          'credit_shared_redis_required'
        );
      }
      if (!prerequisites.dedicatedLedgerSecretConfigured) {
        throw new AppError(
          'Configure the dedicated OxSteed Credit ledger key before enabling the rail in production',
          409,
          'credit_ledger_secret_required'
        );
      }
      if (!prerequisites.ledgerKeyConfigurationValid) {
        throw new AppError(
          'Correct the OxSteed Credit ledger key configuration before enabling the rail in production',
          409,
          'credit_ledger_key_configuration_invalid'
        );
      }
      if (!prerequisites.serverErrorMonitoringConfigured) {
        throw new AppError(
          'Configure server-side error monitoring before enabling the OxSteed Credit rail in production',
          409,
          'credit_server_monitoring_required'
        );
      }
    }
    requireAdministrativeActor(actorUserId, 'An identified administrator is required to change the OxSteed Credit rail status', 'credit_rail_actor_required');
    const { rows: updatedRows } = await client.query(
      `UPDATE feature_flags
          SET is_enabled = $1, updated_by = $2, updated_at = NOW()
        WHERE key = 'oxsteed_credit_enabled'
        RETURNING key, is_enabled, description, updated_by, updated_at`,
      [enabled, actorUserId || null]
    );
    await client.query(
      `INSERT INTO oxsteed_credit_audit_events
         (action_type, actor_user_id, resource_type, resource_id, reason,
          correlation_id, request_ip, before_state, after_state, metadata)
       VALUES ($1, $2, 'credit_rail', 'oxsteed_credit_enabled', $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb)`,
      [
        enabled ? 'credit.rail.enabled' : 'credit.rail.suspended',
        actorUserId || null,
        normalizedReason,
        normalizeString(correlationId, 160),
        requestIp || null,
        JSON.stringify({ enabled: current.is_enabled === true }),
        JSON.stringify({ enabled }),
        JSON.stringify({ emergencyControl: true }),
      ]
    );
    return { rail: { ...formatCreditRailStatus(updatedRows[0]), prerequisites: getCreditRailPrerequisites() }, changed: true, replayed: false };
  }, 'credit_set_rail_status');
}

function stableStringify(value) {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function computeEntryHash(payload, keyVersion = getLedgerHashKeyVersion()) {
  return crypto.createHmac('sha256', getLedgerSecret(keyVersion))
    .update(stableStringify(payload))
    .digest('hex');
}

function formatAccount(row) {
  if (!row) return null;
  const balanceCents = Number(row.balance_cents || 0);
  const reservedCents = Number(row.reserved_cents || 0);
  return {
    accountId: String(row.id),
    accountType: row.account_type,
    customerId: row.customer_id || null,
    partnerId: row.partner_id === null || row.partner_id === undefined ? null : String(row.partner_id),
    currencyCode: normalizeCurrency(row.currency_code),
    balanceCents,
    reservedCents,
    availableBalanceCents: Math.max(0, balanceCents - reservedCents),
    status: row.status,
    ledgerVersion: Number(row.ledger_version || 0),
    lastEntryHash: row.last_entry_hash || null,
    lastPostedAt: row.last_posted_at || null,
    createdAt: row.created_at || null,
    updatedAt: row.updated_at || null,
  };
}

function formatTransaction(row, entryRows = []) {
  if (!row) return null;
  return {
    id: String(row.id),
    transactionType: row.transaction_type,
    status: row.status,
    debitAccountId: String(row.debit_account_id),
    creditAccountId: String(row.credit_account_id),
    amountCents: Number(row.amount_cents || 0),
    currencyCode: normalizeCurrency(row.currency_code),
    partnerId: row.partner_id === null || row.partner_id === undefined ? null : String(row.partner_id),
    agreementId: row.agreement_id || null,
    idempotencyKey: row.idempotency_key,
    correlationId: row.correlation_id || null,
    referenceType: row.reference_type || null,
    referenceId: row.reference_id || null,
    reason: row.reason || null,
    description: row.description || null,
    actorType: row.actor_type || 'system',
    metadata: normalizeMetadata(row.metadata),
    postedAt: row.posted_at || null,
    createdAt: row.created_at || null,
    replayed: false,
    entries: entryRows.map((entry) => ({
      id: String(entry.id),
      accountId: String(entry.account_id),
      side: entry.entry_side,
      amountCents: Number(entry.amount_cents || 0),
      balanceAfterCents: Number(entry.balance_after_cents || 0),
      sequence: Number(entry.sequence),
      previousEntryHash: entry.previous_entry_hash || null,
      entryHash: entry.entry_hash,
      createdAt: entry.created_at || null,
    })),
  };
}

function assertIdempotencyReplayMatches(existing, requested) {
  const mismatches = {};
  for (const field of ['transaction_type', 'debit_account_id', 'credit_account_id', 'amount_cents', 'currency_code', 'partner_id', 'agreement_id', 'reference_type', 'reference_id']) {
    const actual = existing[field] === null || existing[field] === undefined ? null : String(existing[field]).toUpperCase();
    const expectedValue = requested[field] === null || requested[field] === undefined ? null : String(requested[field]).toUpperCase();
    if (actual !== expectedValue) mismatches[field] = { existing: existing[field], requested: requested[field] };
  }
  for (const field of ['reason', 'description']) {
    if (!Object.prototype.hasOwnProperty.call(requested, field)) continue;
    const maxLength = field === 'reason' ? 500 : 255;
    const actual = normalizeString(existing[field], maxLength);
    const expectedValue = normalizeString(requested[field], maxLength);
    if (field === 'reason' && actual === LEGACY_CREDIT_REASON) continue;
    if (actual !== expectedValue) mismatches[field] = { existing: actual, requested: expectedValue };
  }
  if (Object.prototype.hasOwnProperty.call(requested, 'metadata')) {
    const actual = stableStringify(normalizeMetadata(existing.metadata));
    const expectedValue = stableStringify(normalizeMetadata(requested.metadata));
    if (actual !== expectedValue) mismatches.metadata = { existing: actual, requested: expectedValue };
  }
  if (Object.keys(mismatches).length) {
    throw new AppError('Credit idempotency key was already used for a different transaction', 409, 'credit_idempotency_conflict', { mismatches });
  }
}

function assertHoldIdempotencyReplayMatches(existing, requested) {
  const mismatches = {};
  for (const field of ['amount_cents', 'partner_id', 'agreement_id', 'currency_code', 'purpose', 'reference_type', 'reference_id']) {
    const actual = existing[field] === null || existing[field] === undefined ? null : String(existing[field]).toUpperCase();
    const expectedValue = requested[field] === null || requested[field] === undefined ? null : String(requested[field]).toUpperCase();
    if (actual !== expectedValue) mismatches[field] = { existing: existing[field], requested: requested[field] };
  }
  if (Object.prototype.hasOwnProperty.call(requested, 'expires_at')) {
    const actualExpiry = existing.expires_at ? new Date(existing.expires_at).getTime() : null;
    const expectedExpiry = requested.expires_at ? new Date(requested.expires_at).getTime() : null;
    if (!Number.isFinite(actualExpiry) || actualExpiry !== expectedExpiry) {
      mismatches.expires_at = { existing: existing.expires_at, requested: requested.expires_at };
    }
  }
  const existingRequestScope = normalizeMetadata(existing.metadata)._oxsteedCreditRequest;
  if (Object.prototype.hasOwnProperty.call(requested, 'request_scope') && existingRequestScope) {
    const actualScope = stableStringify(normalizeMetadata(existingRequestScope));
    const expectedScope = stableStringify(normalizeMetadata(requested.request_scope));
    if (actualScope !== expectedScope) mismatches.request_scope = { existing: actualScope, requested: expectedScope };
  }
  if (Object.keys(mismatches).length) {
    throw new AppError('Credit hold idempotency key was already used for a different hold', 409, 'credit_hold_idempotency_conflict', { mismatches });
  }
}

async function findExistingCreditHoldForReplay(client, { customerId, partnerId, idempotencyKey }) {
  const { rows } = await client.query(
    `SELECT *
       FROM oxsteed_credit_holds
      WHERE idempotency_key = $1
      FOR UPDATE`,
    [idempotencyKey]
  );
  if (!rows.length) return null;
  const existing = rows.find((row) => String(row.customer_id) === String(customerId)
    && String(row.partner_id) === String(partnerId));
  if (!existing || rows.some((row) => String(row.customer_id) !== String(customerId)
    || String(row.partner_id) !== String(partnerId))) {
    throw new AppError('Credit idempotency key was already used for a different hold', 409, 'credit_hold_idempotency_conflict');
  }
  return existing;
}

async function ensureAccount(client, { accountType, customerId = null, partnerId = null, restaurantId = null, currencyCode = CREDIT_CURRENCY, allowNonCustomerOwner = false }) {
  const currency = assertSupportedCreditCurrency(currencyCode);
  if (!['customer_wallet', 'partner_payable', 'partner_reserve', 'platform_treasury', 'platform_revenue', 'restaurant_sub_bank', 'unclaimed_property', 'station_float_liability'].includes(accountType)) {
    throw new AppError('Unsupported credit account type', 400, 'credit_account_type_invalid');
  }
  if (accountType === 'restaurant_sub_bank') {
    const normalizedRestaurantId = Number(restaurantId);
    if (!Number.isSafeInteger(normalizedRestaurantId) || normalizedRestaurantId <= 0) {
      throw new AppError('A restaurant is required for a restaurant sub-bank account', 400, 'credit_account_restaurant_required');
    }
    if (customerId !== null && customerId !== undefined) {
      throw new AppError('A restaurant sub-bank account cannot have a customer owner', 400, 'credit_account_owner_invalid');
    }
    if (partnerId !== null && partnerId !== undefined) {
      throw new AppError('A restaurant sub-bank account cannot have a partner owner', 400, 'credit_account_owner_invalid');
    }
  }

  // D-2485: wallet capability, not persona. allowNonCustomerOwner is
  // accepted for caller compatibility; the eligible set no longer varies.
  const walletOwnerRoles = "('customer', 'helper', 'helper_pro', 'broker')";
  const insertQuery = accountType === 'customer_wallet'
    ? `INSERT INTO oxsteed_credit_accounts (account_type, customer_id, partner_id, restaurant_id, currency_code)
         SELECT $1, $2, $3, $4, $5
          WHERE EXISTS (
            SELECT 1 FROM users
             WHERE id = $2 AND role IN ${walletOwnerRoles} AND is_active = TRUE AND deleted_at IS NULL
          )
         ON CONFLICT DO NOTHING`
    : `INSERT INTO oxsteed_credit_accounts (account_type, customer_id, partner_id, restaurant_id, currency_code)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT DO NOTHING`;
  const insertRestaurantId = accountType === 'restaurant_sub_bank' ? Number(restaurantId) : null;
  await client.query(insertQuery, [accountType, customerId, partnerId, insertRestaurantId, currency]);

  const scopedOwnershipFilter = accountType === 'customer_wallet'
    ? 'a.customer_id = $2 AND a.partner_id IS NULL AND a.restaurant_id IS NULL'
    : ['partner_payable', 'partner_reserve'].includes(accountType)
      ? 'a.partner_id = $2 AND a.customer_id IS NULL AND a.restaurant_id IS NULL'
      : accountType === 'restaurant_sub_bank'
        ? 'a.restaurant_id = $2 AND a.customer_id IS NULL AND a.partner_id IS NULL'
        : 'a.customer_id IS NULL AND a.partner_id IS NULL AND a.restaurant_id IS NULL';
  const ownerValue = accountType === 'customer_wallet'
    ? customerId
    : accountType === 'restaurant_sub_bank'
      ? Number(restaurantId)
      : ['partner_payable', 'partner_reserve'].includes(accountType)
        ? partnerId
        : accountType;
  const ownerJoin = accountType === 'customer_wallet'
    ? `JOIN users owner ON owner.id = a.customer_id AND owner.role IN ${walletOwnerRoles} AND owner.is_active = TRUE AND owner.deleted_at IS NULL`
    : '';
  const ownerScopedTypes = ['customer_wallet', 'partner_payable', 'partner_reserve', 'restaurant_sub_bank'];
  const currencyPlaceholder = ownerScopedTypes.includes(accountType) ? '$3' : '$2';
  const selectValues = ownerScopedTypes.includes(accountType)
    ? [accountType, ownerValue, currency]
    : [accountType, currency];
  const { rows } = await client.query(
    `SELECT a.* FROM oxsteed_credit_accounts a
      ${ownerJoin}
      WHERE a.account_type = $1 AND ${scopedOwnershipFilter} AND a.currency_code = ${currencyPlaceholder}
      FOR UPDATE`,
    selectValues
  );
  if (!rows[0]) {
    if (accountType === 'customer_wallet') {
      throw new AppError('OxSteed Credit is only available to customer accounts', 404, 'credit_customer_not_found');
    }
    throw new AppError('Credit account could not be created', 500, 'credit_account_create_failed');
  }
  return rows[0];
}

async function findCustomerAccount(client, customerId, currencyCode = CREDIT_CURRENCY, forUpdate = false) {
  const currency = assertSupportedCreditCurrency(currencyCode);
  const { rows } = await client.query(
    `SELECT a.*
       FROM oxsteed_credit_accounts a
       JOIN users owner ON owner.id = a.customer_id AND owner.role IN ('customer','helper','helper_pro','broker') AND owner.is_active = TRUE AND owner.deleted_at IS NULL
      WHERE a.account_type = 'customer_wallet' AND a.customer_id = $1 AND a.currency_code = $2
      ${forUpdate ? 'FOR UPDATE' : ''}`,
    [customerId, currency]
  );
  return rows[0] || null;
}

async function loadAccountEntries(client, transactionId) {
  const { rows } = await client.query(
    `SELECT id, account_id, entry_side, amount_cents, balance_after_cents, sequence,
            previous_entry_hash, entry_hash, created_at
       FROM oxsteed_credit_transaction_entries
      WHERE transaction_id = $1
      ORDER BY id ASC`,
    [transactionId]
  );
  return rows;
}

async function getExistingTransaction(client, idempotencyKey) {
  if (!idempotencyKey) return null;
  const { rows } = await client.query(
    `SELECT * FROM oxsteed_credit_transactions WHERE idempotency_key = $1 FOR UPDATE`,
    [idempotencyKey]
  );
  return rows[0] || null;
}

async function findExistingPurchaseForReplay(client, { customerId, partnerId, idempotencyKey, orderType, category, categories, menuItemId, menuItemIds }) {
  const { rows } = await client.query(
    `SELECT t.*,
            debit_account.customer_id AS debit_account_customer_id,
            credit_account.partner_id AS credit_account_partner_id
       FROM oxsteed_credit_transactions t
       JOIN oxsteed_credit_accounts debit_account ON debit_account.id = t.debit_account_id
       JOIN oxsteed_credit_accounts credit_account ON credit_account.id = t.credit_account_id
      WHERE t.idempotency_key = $1
      FOR UPDATE`,
    [idempotencyKey]
  );
  const existing = rows[0];
  if (!existing) return null;
  if (existing.transaction_type !== 'purchase'
    || String(existing.debit_account_customer_id) !== String(customerId)
    || String(existing.partner_id) !== String(partnerId)
    || String(existing.credit_account_partner_id) !== String(partnerId)) {
    throw new AppError('Credit idempotency key was already used for a different purchase', 409, 'credit_idempotency_conflict');
  }
  assertPurchaseScopeReplayMatches(existing, { orderType, category, categories, menuItemId, menuItemIds });
  return existing;
}

function normalizePurchaseScopeValues(value, { lowerCase = false, max = 120 } = {}) {
  const values = Array.isArray(value) ? value : value === null || value === undefined ? [] : [value];
  return [...new Set(values
    .map((item) => normalizeString(String(item), max))
    .filter(Boolean)
    .map((item) => lowerCase ? item.toLowerCase() : item))].sort();
}

function assertPurchaseScopeReplayMatches(existing, { orderType, category, categories, menuItemId, menuItemIds }) {
  const committed = normalizeMetadata(existing.metadata);
  const committedOrderType = normalizeString(committed.orderType, 40)?.toLowerCase() || null;
  const requestedOrderType = normalizeString(orderType, 40)?.toLowerCase() || null;
  if (committedOrderType && committedOrderType !== requestedOrderType) {
    throw new AppError('Credit idempotency key was already used for a different purchase scope', 409, 'credit_idempotency_conflict');
  }

  const committedCategories = normalizePurchaseScopeValues(committed.categories, { lowerCase: true });
  const requestedCategories = normalizePurchaseScopeValues(
    Array.isArray(categories) && categories.length ? categories : category,
    { lowerCase: true },
  );
  if (committedCategories.length && stableStringify(committedCategories) !== stableStringify(requestedCategories)) {
    throw new AppError('Credit idempotency key was already used for a different purchase scope', 409, 'credit_idempotency_conflict');
  }

  const committedMenuItems = normalizePurchaseScopeValues(committed.menuItemIds, { max: 40 });
  const requestedMenuItems = normalizePurchaseScopeValues(
    Array.isArray(menuItemIds) && menuItemIds.length ? menuItemIds : menuItemId,
    { max: 40 },
  );
  if (committedMenuItems.length && stableStringify(committedMenuItems) !== stableStringify(requestedMenuItems)) {
    throw new AppError('Credit idempotency key was already used for a different purchase scope', 409, 'credit_idempotency_conflict');
  }
}

async function findExistingTransferForReplay(client, { senderCustomerId, recipientCustomerId, idempotencyKey }) {
  const { rows } = await client.query(
    `SELECT t.*, debit_account.customer_id AS sender_customer_id,
            credit_account.customer_id AS recipient_customer_id
       FROM oxsteed_credit_transactions t
       JOIN oxsteed_credit_accounts debit_account ON debit_account.id = t.debit_account_id
       JOIN oxsteed_credit_accounts credit_account ON credit_account.id = t.credit_account_id
      WHERE t.idempotency_key = $1
      FOR UPDATE`,
    [idempotencyKey]
  );
  if (!rows.length) return null;
  const existing = rows[0];
  if (existing.transaction_type !== 'transfer'
    || String(existing.sender_customer_id) !== String(senderCustomerId)
    || String(existing.recipient_customer_id) !== String(recipientCustomerId)) {
    throw new AppError('Credit idempotency key was already used for a different transfer', 409, 'credit_idempotency_conflict');
  }
  return existing;
}

async function assertIssuanceCapacity(client, amountCents, currencyCode = CREDIT_CURRENCY, customerId = null) {
  const currency = assertSupportedCreditCurrency(currencyCode);
  // The cap is global, so serialize the outstanding-balance check across all
  // customers before approving a new positive-value movement.
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`oxsteed-credit:issuance-limit:${currency}`]);
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(balance_cents), 0) AS total_cents
       FROM oxsteed_credit_accounts
      WHERE account_type = 'customer_wallet' AND currency_code = $1`,
    [currency]
  );
  if (Number(rows[0]?.total_cents || 0) + amountCents > resolveLimitMinor('max_total_issuance', { currency })) {
    throw new AppError('OxSteed Credit issuance limit reached', 409, 'credit_total_issuance_limit');
  }
  if (customerId) {
    const { rows: dailyRows } = await client.query(
      `SELECT COALESCE(SUM(t.amount_cents), 0) AS total_cents
         FROM oxsteed_credit_transactions t
         JOIN oxsteed_credit_accounts debit_account ON debit_account.id = t.debit_account_id
         JOIN oxsteed_credit_accounts customer_account ON customer_account.id = t.credit_account_id
        WHERE t.status = 'posted'
          AND t.transaction_type IN ('load', 'adjustment')
          AND t.created_at >= CURRENT_DATE
          AND t.currency_code = $1
          AND debit_account.account_type = 'platform_treasury'
          AND customer_account.account_type = 'customer_wallet'
          AND customer_account.customer_id = $2`,
      [currency, customerId]
    );
    const dailyIssuedCents = Number(dailyRows[0]?.total_cents || 0);
    const maxDailyIssuance = resolveLimitMinor('daily_customer_issuance', { currency });
    if (dailyIssuedCents + amountCents > maxDailyIssuance) {
      throw new AppError('Daily OxSteed Credit issuance limit reached for this customer', 409, 'credit_daily_issuance_limit', {
        issuedTodayCents: String(dailyIssuedCents),
        requestedCents: String(amountCents),
        maxDailyIssuanceCents: String(maxDailyIssuance),
      });
    }
  }
}

async function assertCustomerTransferCapacity(client, { customerId, amountCents, currencyCode }) {
  const currency = assertSupportedCreditCurrency(currencyCode);
  // Serialize by sender and currency so concurrent transfers cannot both pass
  // the daily velocity check before either transaction is posted.
  const { rows } = await client.query(
    `WITH lock AS (
       SELECT pg_advisory_xact_lock(hashtext($3)) AS acquired
     )
     SELECT COUNT(*)::int AS transfer_count,
            COALESCE(SUM(t.amount_cents), 0) AS total_cents
       FROM oxsteed_credit_transactions t
       JOIN oxsteed_credit_accounts debit_account ON debit_account.id = t.debit_account_id
       CROSS JOIN lock
      WHERE t.status = 'posted'
        AND ${DAILY_TRANSFER_USAGE_PREDICATE}
        AND t.created_at >= CURRENT_DATE
        AND t.currency_code = $1
        AND debit_account.account_type = 'customer_wallet'
        AND debit_account.customer_id = $2`,
    [currency, customerId, `oxsteed-credit-transfer-limit:${customerId}:${currency}`]
  );
  const transferCount = Number(rows[0]?.transfer_count || 0);
  const transferredCents = Number(rows[0]?.total_cents || 0);
  // #73 (D-1564): the daily transfer limit grows with tenure/verification.
  const maxDailyTransfer = await dailyTransferLimitCents(client, customerId, currency);
  if (transferCount >= MAX_DAILY_CUSTOMER_TRANSFER_COUNT
    || transferredCents + amountCents > maxDailyTransfer) {
    throw new AppError('Daily OxSteed Credit transfer limit reached for this customer', 409, 'credit_daily_transfer_limit', {
      transfersToday: String(transferCount),
      transferredTodayCents: String(transferredCents),
      requestedCents: String(amountCents),
      maxDailyTransferCount: String(MAX_DAILY_CUSTOMER_TRANSFER_COUNT),
      maxDailyTransferCents: String(maxDailyTransfer),
    });
  }
}

async function assertCustomerSpendCapacity(client, { customerId, amountCents, currencyCode, excludeHoldId = null }) {
  const currency = assertSupportedCreditCurrency(currencyCode);
  // Use the same lock for holds and purchases so parallel partner checkouts
  // cannot each pass a global customer velocity check independently.
  const { rows } = await client.query(
    `WITH lock AS (
       SELECT pg_advisory_xact_lock(hashtext($4)) AS acquired
     ), purchase_usage AS (
       SELECT COUNT(*)::int AS purchase_count,
              COALESCE(SUM(t.amount_cents), 0) AS purchase_cents
         FROM oxsteed_credit_transactions t
         JOIN oxsteed_credit_accounts debit_account ON debit_account.id = t.debit_account_id
        WHERE t.status = 'posted'
          AND t.transaction_type = 'purchase'
          AND t.created_at >= CURRENT_DATE
          AND t.currency_code = $1
          AND debit_account.account_type = 'customer_wallet'
          AND debit_account.customer_id = $2
     ), active_hold_usage AS (
       SELECT COUNT(*)::int AS hold_count,
              COALESCE(SUM(h.amount_cents), 0) AS hold_cents
         FROM oxsteed_credit_holds h
        WHERE h.customer_id = $2
          AND h.currency_code = $1
          AND h.status = 'active'
          AND ($3::uuid IS NULL OR h.id <> $3::uuid)
     )
     , deposit_usage AS (
       SELECT COUNT(*)::int AS deposit_count, COALESCE(SUM(r.amount_cents),0) AS deposit_cents
         FROM oxsteed_credit_reservations r JOIN oxsteed_credit_accounts a ON a.id=r.account_id
        WHERE r.reservation_type='hub_rental_deposit' AND r.reference_type='hub_rental_deposit'
          AND r.status='active' AND a.account_type='customer_wallet' AND a.customer_id=$2 AND a.currency_code=$1
     )
     SELECT purchase_usage.purchase_count + active_hold_usage.hold_count + deposit_usage.deposit_count AS movement_count,
            purchase_usage.purchase_cents + active_hold_usage.hold_cents + deposit_usage.deposit_cents AS movement_cents
       FROM purchase_usage CROSS JOIN active_hold_usage CROSS JOIN deposit_usage CROSS JOIN lock`,
    [currency, customerId, excludeHoldId, `oxsteed-credit-spend-limit:${customerId}:${currency}`]
  );
  const movementCount = Number(rows[0]?.movement_count || 0);
  const movementCents = Number(rows[0]?.movement_cents || 0);
  const maxDailySpend = resolveLimitMinor('daily_customer_spend', { currency });
  if (movementCount >= MAX_DAILY_CUSTOMER_SPEND_COUNT
    || movementCents + amountCents > maxDailySpend) {
    throw new AppError('Daily OxSteed Credit spending limit reached for this customer', 409, 'credit_daily_spend_limit', {
      movementsToday: String(movementCount),
      committedTodayCents: String(movementCents),
      requestedCents: String(amountCents),
      maxDailySpendCount: String(MAX_DAILY_CUSTOMER_SPEND_COUNT),
      maxDailySpendCents: String(maxDailySpend),
    });
  }
}

async function enqueueCreditTransactionNotifications(client, { transaction, debitAccount, creditAccount, input, currencyCode, amountCents }) {
  const recipients = [
    { account: debitAccount, direction: 'debit' },
    { account: creditAccount, direction: 'credit' },
  ].filter(({ account }) => account?.account_type === 'customer_wallet' && account.customer_id);
  const seenUsers = new Set();

  for (const { account, direction } of recipients) {
    const userId = String(account.customer_id);
    if (seenUsers.has(userId)) continue;
    seenUsers.add(userId);
    await client.query(
      `INSERT INTO oxsteed_credit_notification_outbox
         (transaction_id, user_id, event_type, payload)
       VALUES ($1, $2, 'transaction_posted', $3::jsonb)
       ON CONFLICT (transaction_id, user_id, event_type) DO NOTHING`,
      [
        transaction.id,
        account.customer_id,
        JSON.stringify({
          transactionId: String(transaction.id),
          transactionType: input.transactionType,
          direction,
          amountCents,
          currencyCode,
          partnerId: input.partnerId === null || input.partnerId === undefined ? null : String(input.partnerId),
          referenceType: normalizeString(input.referenceType, 80),
          referenceId: normalizeString(input.referenceId, 160),
        }),
      ]
    );
  }
}

async function postJournalTransaction(client, input) {
  const amountCents = parseAmountCents(input.amountCents, 'amountCents', input.currencyCode);
  const idempotencyKey = normalizeString(input.idempotencyKey, 160);
  if (!idempotencyKey) throw new AppError('Idempotency-Key is required for credit transactions', 400, 'credit_idempotency_key_required');
  if (!POSTABLE_CREDIT_TRANSACTION_TYPES.includes(input.transactionType)) {
    throw new AppError('Unsupported credit transaction type', 400, 'credit_transaction_type_invalid');
  }

  const requested = {
    transaction_type: input.transactionType,
    debit_account_id: String(input.debitAccountId),
    credit_account_id: String(input.creditAccountId),
    amount_cents: String(amountCents),
    currency_code: assertSupportedCreditCurrency(input.currencyCode),
    partner_id: input.partnerId === null || input.partnerId === undefined ? null : String(input.partnerId),
    agreement_id: input.agreementId || null,
    reference_type: normalizeString(input.referenceType, 80),
    reference_id: normalizeString(input.referenceId, 160),
    // Licence readiness (review bug 9): a replay must match the full
    // payload, not only the money fields, for every caller. The legacy
    // bindIdempotencySemantics opt-in is now always on.
    reason: normalizeString(input.reason, 500),
    description: normalizeString(input.description, 255),
    metadata: normalizeMetadata(input.metadata),
  };
  const existing = input.existingTransaction || await getExistingTransaction(client, idempotencyKey);
  if (existing) {
    if (existing.status !== 'posted') {
      throw new AppError('Credit idempotency key points to a transaction that is not posted', 409, 'credit_idempotency_retry_required');
    }
    assertIdempotencyReplayMatches(existing, { ...requested, ...Object.fromEntries(Object.entries(requested).map(([key, value]) => [key, value])) });
    return { transaction: { ...formatTransaction(existing, await loadAccountEntries(client, existing.id)), replayed: true }, replayed: true };
  }

  const accountIds = [Number(input.debitAccountId), Number(input.creditAccountId)].sort((a, b) => a - b);
  const { rows: lockedAccounts } = await client.query(
    `SELECT * FROM oxsteed_credit_accounts
      WHERE id = ANY($1::bigint[])
      ORDER BY id ASC
      FOR UPDATE`,
    [accountIds]
  );
  if (lockedAccounts.length !== 2) throw new AppError('Credit account not found', 404, 'credit_account_not_found');
  const debitAccount = lockedAccounts.find((account) => String(account.id) === String(input.debitAccountId));
  const creditAccount = lockedAccounts.find((account) => String(account.id) === String(input.creditAccountId));
  if (!debitAccount || !creditAccount || debitAccount.id === creditAccount.id) {
    throw new AppError('Invalid credit account movement', 400, 'credit_account_movement_invalid');
  }
  if (input.transactionType === 'adjustment') {
    const direction = normalizeString(normalizeMetadata(input.metadata).direction, 20);
    const validDirection = direction === 'credit'
      ? debitAccount.account_type === 'platform_treasury' && creditAccount.account_type === 'customer_wallet'
      : direction === 'debit'
        ? debitAccount.account_type === 'customer_wallet' && creditAccount.account_type === 'platform_treasury'
        : false;
    if (
      !validDirection
      || (input.partnerId !== null && input.partnerId !== undefined)
      || (input.agreementId !== null && input.agreementId !== undefined)
    ) {
      throw new AppError('Credit adjustment account direction is invalid', 400, 'credit_adjustment_direction_invalid');
    }
  }
  if (input.transactionType === 'cash_out') {
    // A cash-out is the mirror of a 'load': value leaves the customer wallet
    // and returns to platform_treasury, representing the physical cash a
    // kiosk has just dispensed against that balance.
    // Helpers cash out wages from their own partner_payable account; the
    // partner id must match that account (mirrors the DB trigger).
    const hasPartner = input.partnerId !== null && input.partnerId !== undefined;
    const customerCashOut = debitAccount.account_type === 'customer_wallet' && !hasPartner;
    const helperCashOut = debitAccount.account_type === 'partner_payable'
      && hasPartner && String(debitAccount.partner_id) === String(input.partnerId);
    const validDirection = creditAccount.account_type === 'platform_treasury' && (customerCashOut || helperCashOut);
    if (
      !validDirection
      || (input.agreementId !== null && input.agreementId !== undefined)
    ) {
      throw new AppError('Credit cash-out account direction is invalid', 400, 'credit_cash_out_direction_invalid');
    }
  }
  if (input.transactionType === 'cash_out_reversal') {
    // G13-B3: exact reversal of a kiosk cash-out whose dispenser failed.
    // Value returns from platform_treasury to the customer wallet — the
    // same direction as a 'load'. Mirrors the DB direction guard.
    const validDirection = debitAccount.account_type === 'platform_treasury'
      && creditAccount.account_type === 'customer_wallet'
      && (input.partnerId === null || input.partnerId === undefined)
      && (input.agreementId === null || input.agreementId === undefined);
    if (!validDirection) {
      throw new AppError('Credit cash-out reversal account direction is invalid', 400, 'credit_cash_out_reversal_direction_invalid');
    }
  }
  if (input.transactionType === 'fee') {
    const validDirection = debitAccount.account_type === 'partner_payable'
      && creditAccount.account_type === 'platform_revenue'
      && input.partnerId !== null && input.partnerId !== undefined
      && String(debitAccount.partner_id) === String(input.partnerId);
    if (!validDirection || (input.agreementId !== null && input.agreementId !== undefined)) {
      throw new AppError('Credit fee account direction is invalid', 400, 'credit_fee_direction_invalid');
    }
  }
  if (['escheatment', 'escheat_reclaim', 'escheat_remittance'].includes(input.transactionType)) {
    // Mirrors the DB trigger: wallets escheat with no partner; helper wage
    // balances (partner_payable) escheat with their own partner id.
    const t = input.transactionType;
    const hasPartner = input.partnerId !== null && input.partnerId !== undefined;
    const holderLeg = (account) => (account.account_type === 'customer_wallet' && !hasPartner)
      || (account.account_type === 'partner_payable' && hasPartner && String(account.partner_id) === String(input.partnerId));
    const validDirection =
      (t === 'escheatment' && holderLeg(debitAccount) && creditAccount.account_type === 'unclaimed_property')
      || (t === 'escheat_reclaim' && debitAccount.account_type === 'unclaimed_property' && holderLeg(creditAccount))
      || (t === 'escheat_remittance' && !hasPartner && debitAccount.account_type === 'unclaimed_property' && creditAccount.account_type === 'platform_treasury');
    if (
      !validDirection
      || (input.agreementId !== null && input.agreementId !== undefined)
    ) {
      throw new AppError('Credit escheat account direction is invalid', 400, 'credit_escheat_direction_invalid');
    }
  }
  if (input.transactionType === 'withdrawal_fee' || input.transactionType === 'transfer_fee') {
    // Phase 6 fee legs: the fee schedule amount leaves the customer's
    // wallet for platform_revenue, exactly like conversion_fee.
    const validDirection = debitAccount.account_type === 'customer_wallet' && creditAccount.account_type === 'platform_revenue';
    if (
      !validDirection
      || (input.partnerId !== null && input.partnerId !== undefined)
      || (input.agreementId !== null && input.agreementId !== undefined)
    ) {
      throw new AppError('Credit fee account direction is invalid', 400, 'credit_fee_direction_invalid');
    }
  }
  if (input.transactionType === 'sub_bank_conversion') {
    // Phase 6: restaurant credit converted into OxSteed credit. Value moves
    // from the restaurant's sub-bank into the customer's OxSteed wallet.
    const validDirection = debitAccount.account_type === 'restaurant_sub_bank' && creditAccount.account_type === 'customer_wallet';
    if (
      !validDirection
      || (input.partnerId !== null && input.partnerId !== undefined)
      || (input.agreementId !== null && input.agreementId !== undefined)
    ) {
      throw new AppError('Credit restaurant conversion account direction is invalid', 400, 'credit_sub_bank_conversion_direction_invalid');
    }
  }
  if (input.transactionType === 'sub_bank_payout_reversal') {
    const validDirection = debitAccount.account_type === 'platform_treasury'
      && creditAccount.account_type === 'restaurant_sub_bank';
    if (
      !validDirection
      || (input.partnerId !== null && input.partnerId !== undefined)
      || (input.agreementId !== null && input.agreementId !== undefined)
    ) {
      throw new AppError('Credit payout reversal account direction is invalid', 400, 'credit_sub_bank_payout_reversal_direction_invalid');
    }
  }
  if (['sub_bank_load', 'sub_bank_redemption', 'sub_bank_refund', 'sub_bank_opening_balance', 'sub_bank_load_reversal'].includes(input.transactionType)) {
    // Restaurant sub-bank dual-postings (Phase 1 central-bank model). These
    // mirror the DB trigger branches added in migration 632 so a misrouted
    // posting fails with a clear application error before reaching the DB.
    const subBankValid =
      (input.transactionType === 'sub_bank_load'
        && ['platform_treasury', 'customer_wallet'].includes(debitAccount.account_type)
        && creditAccount.account_type === 'restaurant_sub_bank')
      || (input.transactionType === 'sub_bank_load_reversal'
        && debitAccount.account_type === 'restaurant_sub_bank'
        && creditAccount.account_type === 'platform_treasury')
      || (input.transactionType === 'sub_bank_redemption'
        && debitAccount.account_type === 'restaurant_sub_bank'
        && creditAccount.account_type === 'partner_payable'
        && input.partnerId !== null && input.partnerId !== undefined
        && String(creditAccount.partner_id) === String(input.partnerId))
      || (input.transactionType === 'sub_bank_refund'
        && debitAccount.account_type === 'partner_payable'
        && creditAccount.account_type === 'restaurant_sub_bank'
        && input.partnerId !== null && input.partnerId !== undefined
        && String(debitAccount.partner_id) === String(input.partnerId))
      || (input.transactionType === 'sub_bank_opening_balance'
        && debitAccount.account_type === 'platform_treasury'
        && creditAccount.account_type === 'restaurant_sub_bank');
    if (
      !subBankValid
      || (input.agreementId !== null && input.agreementId !== undefined)
    ) {
      throw new AppError('Credit sub-bank account direction is invalid', 400, 'credit_sub_bank_direction_invalid');
    }
  }
  if (['bonus_topup', 'bonus_topup_reversal'].includes(input.transactionType)) {
    // Bonus tender settlement legs (slice D), mirroring the DB
    // trigger branches in migration 20261216150100.
    const bonusTopUpValid = input.transactionType === 'bonus_topup'
      ? debitAccount.account_type === 'platform_treasury'
        && ['partner_payable', 'restaurant_sub_bank'].includes(creditAccount.account_type)
        && (creditAccount.account_type !== 'partner_payable'
          || (input.partnerId !== null && input.partnerId !== undefined
            && String(creditAccount.partner_id) === String(input.partnerId)))
      : creditAccount.account_type === 'platform_treasury'
        && ['partner_payable', 'restaurant_sub_bank'].includes(debitAccount.account_type)
        && (debitAccount.account_type !== 'partner_payable'
          || (input.partnerId !== null && input.partnerId !== undefined
            && String(debitAccount.partner_id) === String(input.partnerId)));
    if (
      !bonusTopUpValid
      || (input.agreementId !== null && input.agreementId !== undefined)
    ) {
      throw new AppError('Credit bonus top-up account direction is invalid', 400, 'credit_bonus_topup_direction_invalid');
    }
  }
  if (['station_float_draw', 'station_float_repay'].includes(input.transactionType)) {
    // Station float legs (slice E), mirroring the DB trigger in
    // migration 20261216160000. Draw credits the float liability,
    // never the agent wallet; repay debits it back to treasury.
    const floatValid = input.transactionType === 'station_float_draw'
      ? debitAccount.account_type === 'platform_treasury' && creditAccount.account_type === 'station_float_liability'
      : debitAccount.account_type === 'station_float_liability' && creditAccount.account_type === 'platform_treasury';
    if (!floatValid
      || (input.partnerId !== null && input.partnerId !== undefined)
      || (input.agreementId !== null && input.agreementId !== undefined)) {
      throw new AppError('Credit station float account direction is invalid', 400, 'credit_station_float_direction_invalid');
    }
  }
  if (normalizeCurrency(debitAccount.currency_code) !== requested.currency_code || normalizeCurrency(creditAccount.currency_code) !== requested.currency_code) {
    throw new AppError('Credit currency mismatch', 409, 'credit_currency_mismatch');
  }
  const canUseSuspendedAccounts = input.allowSuspendedAccounts === true
    && ['adjustment', 'refund'].includes(input.transactionType)
    && debitAccount.status !== 'closed'
    && creditAccount.status !== 'closed';
  if (debitAccount.status === 'closed' || creditAccount.status === 'closed'
    || (!canUseSuspendedAccounts && (debitAccount.status !== 'active' || creditAccount.status !== 'active'))) {
    throw new AppError('Credit account is not active', 409, 'credit_account_inactive');
  }

  const availableDebit = Number(debitAccount.balance_cents || 0) - Number(debitAccount.reserved_cents || 0);
  const debitMayGoNegative = ['partner_payable', 'platform_treasury', 'platform_revenue'].includes(debitAccount.account_type);
  if (!debitMayGoNegative && amountCents > availableDebit) {
    throw new AppError('Insufficient available OxSteed Credit', 409, 'credit_insufficient_funds', {
      availableBalanceCents: String(Math.max(0, availableDebit)),
      requestedCents: String(amountCents),
    });
  }

  const nextDebitBalance = Number(debitAccount.balance_cents || 0) - amountCents;
  const nextCreditBalance = Number(creditAccount.balance_cents || 0) + amountCents;
  const maxCustomerBalance = resolveLimitMinor('max_customer_balance', { currency: requested.currency_code });
  if (creditAccount.account_type === 'customer_wallet' && nextCreditBalance > maxCustomerBalance) {
    throw new AppError('Customer credit balance limit exceeded', 409, 'credit_balance_limit_exceeded', {
      maxBalanceCents: String(maxCustomerBalance),
    });
  }
  // Licence readiness (review bug 2): a helper's wage balance can never go
  // negative. The DB CHECK (non_negative_balance) is the backstop; this
  // fails earlier with a clear code, counting reserved (in-flight cash-out)
  // funds as unavailable.
  if (debitAccount.non_negative_balance === true && amountCents > availableDebit) {
    throw new AppError('Insufficient available helper Credit balance', 409, 'credit_helper_balance_insufficient', {
      availableBalanceCents: String(Math.max(0, availableDebit)),
      requestedCents: String(amountCents),
    });
  }
  // Partner reserve floor (Phase 3 reserve regime). Both locked rows are
  // SELECT ... FOR UPDATE above, so the policy read and the floor check are
  // race-safe inside this posting transaction. Only reserve debits are
  // gated: funding a reserve (treasury -> reserve) can only raise it.
  if (debitAccount.account_type === 'partner_reserve') {
    await assertReserveFloorForPosting(client, { debitAccount, nextBalanceCents: nextDebitBalance });
  }

  const { rows: transactionRows } = await client.query(
    `INSERT INTO oxsteed_credit_transactions
       (transaction_type, status, debit_account_id, credit_account_id, amount_cents, currency_code,
        partner_id, agreement_id, idempotency_key, correlation_id, reference_type, reference_id,
        description, reason, actor_type, actor_user_id, metadata, posted_at)
     VALUES ($1, 'posted', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, NOW())
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING *`,
    [
      input.transactionType,
      debitAccount.id,
      creditAccount.id,
      amountCents,
      requested.currency_code,
      input.partnerId || null,
      input.agreementId || null,
      idempotencyKey,
      normalizeString(input.correlationId, 160),
      requested.reference_type,
      requested.reference_id,
      normalizeString(input.description, 255),
      normalizeString(input.reason, 500),
      normalizeString(input.actorType, 32) || 'system',
      input.actorUserId || null,
      JSON.stringify(normalizeMetadata(input.metadata)),
    ]
  );
  // A concurrent retry can lose the insert race after the first request
  // commits. Re-read the winner and return it as a normal idempotent replay.
  if (!transactionRows[0]) {
    const existingAfterConflict = await getExistingTransaction(client, idempotencyKey);
    if (!existingAfterConflict) {
      throw new AppError('Credit transaction could not be confirmed after an idempotent retry', 409, 'credit_idempotency_retry_required');
    }
    if (existingAfterConflict.status !== 'posted') {
      throw new AppError('Credit idempotency key points to a transaction that is not posted', 409, 'credit_idempotency_retry_required');
    }
    assertIdempotencyReplayMatches(existingAfterConflict, requested);
    return { transaction: { ...formatTransaction(existingAfterConflict, await loadAccountEntries(client, existingAfterConflict.id)), replayed: true }, replayed: true };
  }
  const transaction = transactionRows[0];
  const accountUpdates = [
    { account: debitAccount, nextBalance: nextDebitBalance, side: 'debit' },
    { account: creditAccount, nextBalance: nextCreditBalance, side: 'credit' },
  ];
  const hashKeyVersion = getLedgerHashKeyVersion();
  const entryRows = [];
  for (const update of accountUpdates) {
    const sequence = Number(update.account.ledger_version || 0) + 1;
    const previousEntryHash = update.account.last_entry_hash || null;
    const entryHash = computeEntryHash({
      transactionId: transaction.id,
      transactionType: input.transactionType,
      accountId: Number(update.account.id),
      entrySide: update.side,
      amountCents,
      balanceAfterCents: update.nextBalance,
      currencyCode: requested.currency_code,
      sequence,
      previousEntryHash,
      metadata: normalizeMetadata(input.metadata),
    }, hashKeyVersion);
    const { rows: updatedRows } = await client.query(
      `WITH ledger_write AS (
         SELECT set_config('oxsteed.credit_ledger_transaction_id', $5::TEXT, TRUE)
       )
       UPDATE oxsteed_credit_accounts
          SET balance_cents = $1, ledger_version = $2, last_entry_hash = $3,
              last_posted_at = NOW(), updated_at = NOW()
        FROM ledger_write
        WHERE id = $4
        RETURNING *`,
      [update.nextBalance, sequence, entryHash, update.account.id, transaction.id]
    );
    const updatedAccount = updatedRows[0];
    const { rows: insertedEntries } = await client.query(
      `INSERT INTO oxsteed_credit_transaction_entries
         (transaction_id, account_id, entry_side, amount_cents, balance_after_cents, sequence,
          previous_entry_hash, entry_hash, hash_key_version, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
       RETURNING *`,
      [transaction.id, update.account.id, update.side, amountCents, update.nextBalance, sequence, previousEntryHash, entryHash, hashKeyVersion, JSON.stringify(normalizeMetadata(input.metadata))]
    );
    entryRows.push(insertedEntries[0]);
    update.updatedAccount = updatedAccount;
  }

  await client.query(
    `INSERT INTO oxsteed_credit_audit_events
       (action_type, actor_user_id, customer_id, partner_id, resource_type, resource_id,
        reason, correlation_id, request_ip, after_state, metadata)
     VALUES ($1, $2, $3, $4, 'credit_transaction', $5, $6, $7, $8, $9::jsonb, $10::jsonb)`,
    [
      `credit.${input.transactionType}.posted`,
      input.actorUserId || null,
      input.customerId || (creditAccount.account_type === 'customer_wallet' ? creditAccount.customer_id : debitAccount.customer_id) || null,
      input.partnerId || null,
      String(transaction.id),
      normalizeString(input.reason, 500),
      normalizeString(input.correlationId, 160),
      input.requestIp || null,
      JSON.stringify({ transactionId: transaction.id, amountCents, debitAccountId: debitAccount.id, creditAccountId: creditAccount.id }),
      JSON.stringify(normalizeMetadata(input.metadata)),
    ]
  );
  await enqueueCreditTransactionNotifications(client, {
    transaction,
    debitAccount,
    creditAccount,
    input,
    currencyCode: requested.currency_code,
    amountCents,
  });

  return { transaction: formatTransaction(transaction, entryRows), replayed: false };
}

function normalizeList(value) {
  if (!Array.isArray(value)) return [];
  return value.map((item) => normalizeString(String(item), 120)?.toLowerCase()).filter(Boolean);
}

// Keep partner-wide and customer-allowlisted access on one predicate. A
// non-active customer record deliberately overrides partner-wide access so a
// suspension or revocation cannot be bypassed by a second query path.
const CUSTOMER_SPEND_ACCESS_SQL = `
  ((a.requires_customer_entitlement = FALSE AND e.id IS NULL) OR (e.id IS NOT NULL AND e.status = 'active'
    AND (e.starts_at IS NULL OR e.starts_at <= NOW())
    AND (e.ends_at IS NULL OR e.ends_at > NOW())))`;

function matchesGeography(geography, input) {
  const rules = normalizeMetadata(geography);
  const checks = [
    ['cities', input.city],
    ['states', input.state],
    ['postalCodes', input.postalCode],
    ['countries', input.country],
  ];
  return checks.every(([key, value]) => {
    const allowed = normalizeList(rules[key]);
    if (!allowed.length) return true;
    return allowed.includes(normalizeString(value, 120)?.toLowerCase());
  });
}

function formatGeography(geography) {
  const rules = normalizeMetadata(geography);
  return ['cities', 'states', 'postalCodes', 'countries'].reduce((result, key) => {
    const values = Array.isArray(rules[key])
      ? rules[key]
        .filter((value) => typeof value === 'string' || typeof value === 'number')
        .map((value) => normalizeString(String(value), 120))
        .filter(Boolean)
        .slice(0, 100)
      : [];
    if (values.length) result[key] = values;
    return result;
  }, {});
}

async function findSpendAgreement(client, { customerId, partnerId, participantId = null, agreementId = null, orderType, category, categories, menuItemId, menuItemIds, city, state, postalCode, country, amountCents, excludeHoldId = null, strict = true, surface = 'food_online' }) {
  // Logistics Phase 3: non-restaurant participants (e.g. the logistics
  // collection entity) anchor to partners with restaurant_id NULL. When the
  // caller resolved an explicit participant, gate on that exact participant
  // row; otherwise keep the legacy restaurant-participant join so existing
  // restaurant flows are byte-for-byte unchanged.
  const participantJoin = participantId
    ? `JOIN credit_participants cp
         ON cp.id = $4::uuid
        AND cp.partner_id = p.id
        AND cp.status = 'active'
        AND cp.didit_verified = TRUE`
    : `JOIN credit_participants cp
         ON cp.partner_id = p.id
        AND cp.participant_type = 'restaurant'
        AND cp.status = 'active'
        AND cp.didit_verified = TRUE`;
  const params = participantId ? [customerId, partnerId, agreementId, participantId] : [customerId, partnerId, agreementId];
  const { rows } = await client.query(
    `SELECT a.*, p.restaurant_id, p.status AS partner_status, p.settlement_currency_code,
            cp.id AS participant_id, cp.status AS participant_status,
            cp.didit_verified AS participant_didit_verified,
            cp.allowed_surfaces AS participant_allowed_surfaces,
            cp.max_ticket_cents AS participant_max_ticket_cents,
            cp.daily_cap_cents AS participant_daily_cap_cents,
            cp.lifetime_cap_cents AS participant_lifetime_cap_cents,
            fr.display_name AS restaurant_name, fr.status AS restaurant_status,
            fr.address_city, fr.address_state, fr.address_zip, fr.address_country,
            fr.currency_code AS restaurant_currency_code,
            e.id AS entitlement_id, e.status AS entitlement_status,
            e.starts_at AS entitlement_starts_at, e.ends_at AS entitlement_ends_at,
            e.max_transaction_cents AS entitlement_max_transaction_cents,
            e.daily_limit_cents AS entitlement_daily_limit_cents
       FROM oxsteed_credit_partner_agreements a
       JOIN oxsteed_credit_partners p ON p.id = a.partner_id
       -- Logistics Phase 3: partners for non-restaurant participants carry
       -- restaurant_id NULL; keep the restaurant join optional so those
       -- partners resolve. Restaurant partners still require an active
       -- restaurant row (condition below).
       LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id
       -- Credit Everywhere Phase 1: every restaurant partner was backfilled
       -- with a restaurant participant (migration 724). The participant
       -- lifecycle and Didit gates are enforced here, atomically with
       -- agreement resolution. Surface gating happens in JS below.
       ${participantJoin}
       LEFT JOIN oxsteed_credit_customer_entitlements e
         ON e.agreement_id = a.id AND e.customer_id = $1
      WHERE p.id = $2
        AND EXISTS (SELECT 1 FROM users customer WHERE customer.id = $1 AND customer.role IN ('customer','helper','helper_pro','broker') AND customer.is_active = TRUE AND customer.deleted_at IS NULL)
        AND p.status = 'active'
        AND (p.restaurant_id IS NULL OR fr.status = 'active')
        AND a.status = 'active'
        AND ($3::uuid IS NULL OR a.id = $3::uuid)
        AND a.starts_at <= NOW()
        AND (a.ends_at IS NULL OR a.ends_at > NOW())
        AND ${CUSTOMER_SPEND_ACCESS_SQL}
      ORDER BY a.version DESC
      LIMIT 1`,
    params
  );
  const agreement = rows[0];
  if (!agreement) {
    if (strict) throw new AppError('This restaurant is not currently eligible for OxSteed Credit', 403, 'credit_partner_not_eligible');
    return null;
  }
  // Credit Everywhere Phase 1: surface gate. The participant lifecycle and
  // Didit gates are enforced in the JOIN above; the surface check needs JS
  // because allowed_surfaces is an array.
  assertSurfaceAllowed(
    { allowed_surfaces: agreement.participant_allowed_surfaces },
    surface
  );
  const settlementCurrency = assertSupportedCreditCurrency(agreement.settlement_currency_code);
  if (agreement.restaurant_currency_code && normalizeCurrency(agreement.restaurant_currency_code) !== settlementCurrency) {
    throw new AppError('The partner settlement currency does not match the restaurant currency', 409, 'credit_partner_currency_mismatch');
  }
  const normalizedOrderType = normalizeString(orderType, 40)?.toLowerCase();
  const allowedOrderTypes = normalizeList(agreement.allowed_order_types);
  const allowedCategories = normalizeList(agreement.allowed_categories);
  const allowedMenuItems = (agreement.allowed_menu_item_ids || []).map((value) => String(value));
  if (allowedOrderTypes.length && (!normalizedOrderType || !allowedOrderTypes.includes(normalizedOrderType))) {
    throw new AppError('This order type is not covered by the OxSteed Credit agreement', 403, 'credit_order_type_not_eligible');
  }
  const requestedCategories = (Array.isArray(categories) && categories.length ? categories : [category])
    .filter(Boolean)
    .map((value) => String(value).trim().toLowerCase());
  if (allowedCategories.length && (!requestedCategories.length || requestedCategories.some((value) => !allowedCategories.includes(value)))) {
    throw new AppError('This menu category is not covered by the OxSteed Credit agreement', 403, 'credit_category_not_eligible');
  }
  const requestedMenuItems = (Array.isArray(menuItemIds) && menuItemIds.length ? menuItemIds : [menuItemId]).filter(Boolean).map(String);
  if (allowedMenuItems.length && (!requestedMenuItems.length || requestedMenuItems.some((itemId) => !allowedMenuItems.includes(itemId)))) {
    throw new AppError('This menu item is not covered by the OxSteed Credit agreement', 403, 'credit_menu_item_not_eligible');
  }
  // Restaurant authorizations may be created before checkout has a delivery
  // address. In that case, evaluate the agreement against the partner's
  // verified restaurant location instead of treating missing input as a
  // mismatch or trusting an arbitrary customer-supplied location.
  const agreementLocation = {
    city: city || agreement.address_city,
    state: state || agreement.address_state,
    postalCode: postalCode || agreement.address_zip,
    country: country || agreement.address_country,
  };
  if (!matchesGeography(agreement.geography, agreementLocation)) {
    throw new AppError('This location is not covered by the OxSteed Credit agreement', 403, 'credit_location_not_eligible');
  }

  const effectiveTransactionLimit = [agreement.max_transaction_cents, agreement.entitlement_max_transaction_cents]
    .filter((value) => value !== null && value !== undefined)
    .map(Number)
    .reduce((min, value) => Math.min(min, value), Number.MAX_SAFE_INTEGER);
  if (amountCents && effectiveTransactionLimit < Number.MAX_SAFE_INTEGER && amountCents > effectiveTransactionLimit) {
    throw new AppError('Credit transaction exceeds this restaurant agreement limit', 409, 'credit_agreement_transaction_limit', {
      maxTransactionCents: String(effectiveTransactionLimit),
    });
  }

  const dailyLimit = [agreement.daily_customer_limit_cents, agreement.entitlement_daily_limit_cents]
    .filter((value) => value !== null && value !== undefined)
    .map(Number)
    .reduce((min, value) => Math.min(min, value), Number.MAX_SAFE_INTEGER);
  const lifetimeLimit = agreement.lifetime_customer_limit_cents === null || agreement.lifetime_customer_limit_cents === undefined
    ? Number.MAX_SAFE_INTEGER
    : Number(agreement.lifetime_customer_limit_cents);
  if (amountCents && (dailyLimit < Number.MAX_SAFE_INTEGER || lifetimeLimit < Number.MAX_SAFE_INTEGER)) {
    const { rows: usageRows } = await client.query(
      `WITH purchase_usage AS (
         SELECT
           COALESCE(SUM(t.amount_cents) FILTER (WHERE t.created_at >= date_trunc('day', NOW())), 0) AS daily_purchase_cents,
           COALESCE(SUM(t.amount_cents), 0) AS lifetime_purchase_cents
           FROM oxsteed_credit_transactions t
           JOIN oxsteed_credit_accounts ca ON ca.id = t.debit_account_id
          WHERE t.transaction_type = 'purchase'
            AND t.status = 'posted'
            AND t.partner_id = $1
            AND t.agreement_id = $2
            AND ca.customer_id = $3
       ), active_hold_usage AS (
         SELECT COALESCE(SUM(h.amount_cents), 0) AS active_hold_cents
           FROM oxsteed_credit_holds h
          WHERE h.customer_id = $3
            AND h.partner_id = $1
            AND h.agreement_id = $2
            AND h.status = 'active'
            AND ($4::uuid IS NULL OR h.id <> $4::uuid)
       )
       , deposit_usage AS (
          SELECT COALESCE(SUM(r.amount_cents),0) AS active_deposit_cents
          FROM oxsteed_credit_reservations r JOIN oxsteed_credit_accounts a ON a.id=r.account_id
          WHERE r.reference_type='hub_rental_deposit' AND r.reservation_type='hub_rental_deposit' AND r.status='active'
          AND a.account_type='customer_wallet' AND a.customer_id=$3
          AND split_part(r.reference_id,':',2)=$1::text AND split_part(r.reference_id,':',3)=$2::text
       )
       SELECT purchase_usage.daily_purchase_cents + active_hold_usage.active_hold_cents + deposit_usage.active_deposit_cents AS daily_cents,
              purchase_usage.lifetime_purchase_cents + active_hold_usage.active_hold_cents + deposit_usage.active_deposit_cents AS lifetime_cents
         FROM purchase_usage CROSS JOIN active_hold_usage CROSS JOIN deposit_usage`,
      [partnerId, agreement.id, customerId, excludeHoldId]
    );
    const dailyCents = Number(usageRows[0]?.daily_cents || 0);
    const lifetimeCents = Number(usageRows[0]?.lifetime_cents || 0);
    if (dailyLimit < Number.MAX_SAFE_INTEGER && dailyCents + amountCents > dailyLimit) {
      throw new AppError('Daily OxSteed Credit limit reached for this restaurant', 409, 'credit_daily_limit_reached');
    }
    if (lifetimeLimit < Number.MAX_SAFE_INTEGER && lifetimeCents + amountCents > lifetimeLimit) {
      throw new AppError('Lifetime OxSteed Credit limit reached for this restaurant', 409, 'credit_lifetime_limit_reached');
    }
  }
  return agreement;
}

const CREDIT_ELIGIBILITY_FAILURE_CODES = new Set([
  'credit_rail_suspended',
  'credit_partner_not_eligible',
  'credit_partner_not_active',
  'credit_participant_not_found',
  'credit_participant_not_active',
  'credit_participant_didit_required',
  'credit_surface_not_allowed',
  'credit_partner_currency_mismatch',
  'credit_order_type_not_eligible',
  'credit_category_not_eligible',
  'credit_menu_item_not_eligible',
  'credit_location_not_eligible',
  'credit_agreement_transaction_limit',
  'credit_daily_limit_reached',
  'credit_lifetime_limit_reached',
]);

async function getCustomerCreditEligibility({ customerId, restaurantId, currencyCode = CREDIT_CURRENCY, amountCents = 0, orderType, categories, menuItemIds } = {}) {
  const currency = assertSupportedCreditCurrency(currencyCode);
  const normalizedRestaurantId = Number.parseInt(String(restaurantId), 10);
  if (!Number.isSafeInteger(normalizedRestaurantId) || normalizedRestaurantId <= 0) {
    throw new AppError('Invalid restaurantId', 400, 'invalid_restaurantId');
  }
  // Group 13, item 667 (D-365): a missing amount is "no amount", not a
  // zero-cent amount — parseAmountCents rejects zero, so treat 0 as
  // absent here and let the remainder fields stay omitted.
  const normalizedAmount = amountCents === undefined || amountCents === null || String(amountCents).trim() === '' || Number(amountCents) === 0
    ? 0
    : parseAmountCents(amountCents, 'amountCents', currencyCode);
  const normalizedCategories = Array.isArray(categories)
    ? categories.filter(Boolean).map((value) => String(value).trim()).filter(Boolean).slice(0, 100)
    : [];
  const normalizedMenuItemIds = Array.isArray(menuItemIds)
    ? menuItemIds.filter(Boolean).map(String).filter(Boolean).slice(0, 100)
    : [];

  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT p.id AS partner_id, p.settlement_currency_code,
              fr.address_city, fr.address_state, fr.address_zip, fr.address_country
         FROM oxsteed_credit_partners p
         JOIN food_restaurants fr ON fr.id = p.restaurant_id
        WHERE p.restaurant_id = $1
        ORDER BY CASE WHEN p.status = 'active' THEN 0 ELSE 1 END, p.id
        LIMIT 1`,
      [normalizedRestaurantId]
    );
    const partner = rows[0];
    if (!partner) {
      return { eligible: false, reasonCode: 'credit_partner_not_eligible', message: 'This restaurant does not currently accept OxSteed Credit' };
    }
    try {
      await assertCreditRailEnabled(client);
      const agreement = await findSpendAgreement(client, {
        customerId,
        partnerId: partner.partner_id,
        amountCents: normalizedAmount,
        currencyCode: currency,
        orderType,
        categories: normalizedCategories,
        menuItemIds: normalizedMenuItemIds,
        city: partner.address_city,
        state: partner.address_state,
        postalCode: partner.address_zip,
        country: partner.address_country,
      });
      const settlementCurrency = assertSupportedCreditCurrency(agreement.settlement_currency_code);
      if (settlementCurrency !== currency) {
        throw new AppError('The partner settlement currency does not match the customer Credit account', 409, 'credit_partner_currency_mismatch');
      }
      // Group 13, item 667 (D-365): the checkout remainder (order total
      // minus Credit applied) rides the eligible response, from a read-only
      // wallet SELECT — the read never creates an account.
      let remainder = null;
      if (normalizedAmount > 0) {
        const { rows: accountRows } = await client.query(
          `SELECT balance_cents, reserved_cents FROM oxsteed_credit_accounts
            WHERE account_type = 'customer_wallet' AND customer_id = $1 AND currency_code = $2
            LIMIT 1`,
          [customerId, settlementCurrency]
        );
        if (accountRows[0]) {
          remainder = creditRemainder({
            totalCents: normalizedAmount,
            availableCents: Number(accountRows[0].balance_cents || 0) - Number(accountRows[0].reserved_cents || 0),
          });
        }
      }
      return {
        eligible: true,
        reasonCode: null,
        message: null,
        partnerId: String(partner.partner_id),
        agreementId: String(agreement.id),
        currencyCode: settlementCurrency,
        ...(remainder ? { creditAppliedCents: remainder.creditAppliedCents, remainderCents: remainder.remainderCents } : {}),
      };
    } catch (error) {
      if (error instanceof AppError && CREDIT_ELIGIBILITY_FAILURE_CODES.has(error.code)) {
        return {
          eligible: false,
          reasonCode: error.code,
          message: error.message,
          partnerId: String(partner.partner_id),
          agreementId: null,
          currencyCode: currency,
        };
      }
      throw error;
    }
  }, 'credit_check_customer_eligibility');
}

/**
 * Phase 3 — guest Credit eligibility for quotes (locked decision #1).
 * Checks rail + partner/agreement active + ticket within guest cap.
 * Does not check daily/lifetime (those need a session fingerprint, which
 * quotes don't have yet — enforced at order time).
 */
async function getGuestCreditEligibility({ restaurantId, currencyCode = CREDIT_CURRENCY, amountCents = 0, orderType } = {}) {
  const guestPolicy = require('./creditGuestPolicy');
  const currency = assertSupportedCreditCurrency(currencyCode);
  const normalizedRestaurantId = Number.parseInt(String(restaurantId), 10);
  if (!Number.isSafeInteger(normalizedRestaurantId) || normalizedRestaurantId <= 0) {
    throw new AppError('Invalid restaurantId', 400, 'invalid_restaurantId');
  }
  const normalizedAmount = amountCents === undefined || amountCents === null || String(amountCents).trim() === ''
    ? 0
    : parseAmountCents(amountCents);
  const caps = await guestPolicy.getGuestCapsForDisplay();
  const guestCaps = {
    maxTicketCents: caps.maxTicketCents,
    dailyCapCents: caps.dailyCapCents,
    lifetimeCapCents: caps.lifetimeCapCents,
    hourlyTxCap: caps.hourlyTxCap,
  };
  if (normalizedAmount > caps.maxTicketCents) {
    return {
      eligible: false,
      reasonCode: 'credit_guest_ticket_cap_exceeded',
      message: `Guest Credit is limited to $${(caps.maxTicketCents / 100).toFixed(0)} per order`,
      guestCaps,
    };
  }
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT p.id AS partner_id, p.settlement_currency_code
         FROM oxsteed_credit_partners p
         JOIN food_restaurants fr ON fr.id = p.restaurant_id
         JOIN credit_participants cp
           ON cp.partner_id = p.id
          AND cp.participant_type = 'restaurant'
          AND cp.status = 'active'
          AND cp.didit_verified = TRUE
          AND cp.allowed_surfaces @> ARRAY['food_online']
        WHERE p.restaurant_id = $1
          AND p.status = 'active'
          AND fr.status = 'active'
        ORDER BY p.id
        LIMIT 1`,
      [normalizedRestaurantId]
    );
    const partner = rows[0];
    if (!partner) {
      return { eligible: false, reasonCode: 'credit_partner_not_eligible', message: 'This restaurant does not currently accept OxSteed Credit', guestCaps };
    }
    try {
      await assertCreditRailEnabled(client);
      const settlementCurrency = assertSupportedCreditCurrency(partner.settlement_currency_code);
      if (settlementCurrency !== currency) {
        throw new AppError('The partner settlement currency does not match', 409, 'credit_partner_currency_mismatch');
      }
      return {
        eligible: true,
        reasonCode: null,
        message: null,
        partnerId: String(partner.partner_id),
        currencyCode: settlementCurrency,
        guestCaps,
      };
    } catch (error) {
      if (error instanceof AppError && CREDIT_ELIGIBILITY_FAILURE_CODES.has(error.code)) {
        return {
          eligible: false,
          reasonCode: error.code,
          message: error.message,
          partnerId: String(partner.partner_id),
          currencyCode: currency,
          guestCaps,
        };
      }
      throw error;
    }
  }, 'credit_check_guest_eligibility');
}

async function listEligiblePartners({ customerId, currencyCode = CREDIT_CURRENCY, city, state, postalCode, country, orderType, search, limit, offset, includePagination = false } = {}) {
  const currency = assertSupportedCreditCurrency(currencyCode);
  const normalizedOrderType = normalizeString(orderType, 40)?.toLowerCase() || null;
  const normalizedSearch = escapeLikePattern(search);
  const normalizedCity = normalizeString(city, 120);
  const normalizedState = normalizeString(state, 120);
  const normalizedPostalCode = normalizeString(postalCode, 120);
  const normalizedCountry = normalizeString(country, 120);
  const shouldPage = includePagination || limit !== undefined || offset !== undefined;
  const safeLimit = parsePageSize(limit);
  const safeOffset = parseOffset(offset);
  const hasLocationInput = [normalizedCity, normalizedState, normalizedPostalCode, normalizedCountry].some(Boolean);
  const queryParams = [
    customerId,
    currency,
    normalizedOrderType,
    normalizedSearch,
    normalizedCity,
    normalizedState,
    normalizedPostalCode,
    normalizedCountry,
  ];
  if (shouldPage) queryParams.push(safeLimit + 1, safeOffset);
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (p.id)
            p.id AS partner_id, p.restaurant_id, p.settlement_currency_code,
            fr.display_name AS restaurant_name, fr.logo_url, fr.address_city, fr.address_state,
            fr.currency_code AS restaurant_currency_code,
            a.id AS agreement_id, a.version, a.customer_terms, a.allowed_order_types,
            a.allowed_categories, a.geography, a.requires_customer_entitlement,
            CASE
              WHEN a.max_transaction_cents IS NULL THEN e.max_transaction_cents
              WHEN e.max_transaction_cents IS NULL THEN a.max_transaction_cents
              ELSE LEAST(a.max_transaction_cents, e.max_transaction_cents)
            END AS effective_max_transaction_cents,
            CASE
              WHEN a.daily_customer_limit_cents IS NULL THEN e.daily_limit_cents
              WHEN e.daily_limit_cents IS NULL THEN a.daily_customer_limit_cents
              ELSE LEAST(a.daily_customer_limit_cents, e.daily_limit_cents)
            END AS effective_daily_customer_limit_cents,
            a.lifetime_customer_limit_cents,
            e.id AS entitlement_id, e.max_transaction_cents AS entitlement_max_transaction_cents,
            e.daily_limit_cents AS entitlement_daily_limit_cents
       FROM oxsteed_credit_partners p
       JOIN food_restaurants fr ON fr.id = p.restaurant_id
       JOIN oxsteed_credit_partner_agreements a ON a.partner_id = p.id
       -- Credit Everywhere Phase 1: only list partners whose restaurant
       -- participant is active and Didit-verified.
       JOIN credit_participants cp
         ON cp.partner_id = p.id
        AND cp.participant_type = 'restaurant'
        AND cp.status = 'active'
        AND cp.didit_verified = TRUE
       LEFT JOIN oxsteed_credit_customer_entitlements e
         ON e.agreement_id = a.id AND e.customer_id = $1
      WHERE p.status = 'active' AND fr.status = 'active'
        AND EXISTS (
          SELECT 1 FROM users customer
           WHERE customer.id = $1 AND customer.role IN ('customer','helper','helper_pro','broker') AND customer.is_active = TRUE AND customer.deleted_at IS NULL
        )
        AND EXISTS (
          SELECT 1 FROM feature_flags ff
           WHERE ff.key = 'oxsteed_credit_enabled' AND ff.is_enabled = TRUE
        )
        AND EXISTS (
          SELECT 1 FROM oxsteed_credit_accounts ca
           WHERE ca.account_type = 'customer_wallet'
             AND ca.customer_id = $1
             AND ca.currency_code = $2
             AND ca.status = 'active'
        )
        AND p.settlement_currency_code = $2
        AND (fr.currency_code IS NULL OR UPPER(fr.currency_code) = UPPER(p.settlement_currency_code))
        AND a.status = 'active' AND a.starts_at <= NOW()
        AND (a.ends_at IS NULL OR a.ends_at > NOW())
        AND ${CUSTOMER_SPEND_ACCESS_SQL}
        AND ($3::text IS NULL OR cardinality(a.allowed_order_types) = 0 OR $3 = ANY(a.allowed_order_types))
        AND ($4::text IS NULL OR fr.display_name ILIKE '%' || $4 || '%' ESCAPE '\\'
          OR COALESCE(fr.address_city, '') ILIKE '%' || $4 || '%' ESCAPE '\\'
          OR COALESCE(fr.address_state, '') ILIKE '%' || $4 || '%' ESCAPE '\\')
        AND ($5::text IS NULL OR jsonb_array_length(CASE WHEN jsonb_typeof(a.geography->'cities') = 'array' THEN a.geography->'cities' ELSE '[]'::jsonb END) = 0
          OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(a.geography->'cities') = 'array' THEN a.geography->'cities' ELSE '[]'::jsonb END) city_rule WHERE LOWER(city_rule) = LOWER($5)))
        AND ($6::text IS NULL OR jsonb_array_length(CASE WHEN jsonb_typeof(a.geography->'states') = 'array' THEN a.geography->'states' ELSE '[]'::jsonb END) = 0
          OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(a.geography->'states') = 'array' THEN a.geography->'states' ELSE '[]'::jsonb END) state_rule WHERE LOWER(state_rule) = LOWER($6)))
        AND ($7::text IS NULL OR jsonb_array_length(CASE WHEN jsonb_typeof(a.geography->'postalCodes') = 'array' THEN a.geography->'postalCodes' ELSE '[]'::jsonb END) = 0
          OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(a.geography->'postalCodes') = 'array' THEN a.geography->'postalCodes' ELSE '[]'::jsonb END) postal_rule WHERE LOWER(postal_rule) = LOWER($7)))
        AND ($8::text IS NULL OR jsonb_array_length(CASE WHEN jsonb_typeof(a.geography->'countries') = 'array' THEN a.geography->'countries' ELSE '[]'::jsonb END) = 0
          OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(a.geography->'countries') = 'array' THEN a.geography->'countries' ELSE '[]'::jsonb END) country_rule WHERE LOWER(country_rule) = LOWER($8)))
      ORDER BY p.id, a.version DESC
      ${shouldPage ? 'LIMIT $9 OFFSET $10' : ''}`,
    queryParams
  );
  const hasMore = shouldPage && rows.length > safeLimit;
  const pageRows = shouldPage ? rows.slice(0, safeLimit) : rows;
  const partners = pageRows.filter((row) => (!row.restaurant_currency_code || normalizeCurrency(row.restaurant_currency_code) === currency)
    && (!hasLocationInput || matchesGeography(row.geography, { city: normalizedCity, state: normalizedState, postalCode: normalizedPostalCode, country: normalizedCountry }))).map((row) => ({
    partnerId: String(row.partner_id),
    restaurantId: String(row.restaurant_id),
    restaurantName: row.restaurant_name,
    logoUrl: row.logo_url || null,
    city: row.address_city || null,
    state: row.address_state || null,
    currencyCode: normalizeCurrency(row.settlement_currency_code),
    agreementId: row.agreement_id,
    agreementVersion: Number(row.version),
    requiresCustomerEntitlement: row.requires_customer_entitlement === true,
    customerTerms: row.customer_terms || null,
    allowedOrderTypes: row.allowed_order_types || [],
    allowedCategories: row.allowed_categories || [],
    geography: formatGeography(row.geography),
    maxTransactionCents: row.effective_max_transaction_cents === null ? null : Number(row.effective_max_transaction_cents),
    dailyCustomerLimitCents: row.effective_daily_customer_limit_cents === null ? null : Number(row.effective_daily_customer_limit_cents),
    lifetimeCustomerLimitCents: row.lifetime_customer_limit_cents === null ? null : Number(row.lifetime_customer_limit_cents),
    hasCustomerEntitlement: Boolean(row.entitlement_id),
  }));
  if (!includePagination) return partners;
  return {
    partners,
    pagination: {
      limit: safeLimit,
      offset: safeOffset,
      hasMore,
      nextOffset: hasMore ? safeOffset + safeLimit : null,
    },
  };
}

// The mint-on-read path used to refuse non-customer roles; the
// no-mint read keeps that guard so a helper account does not gain a
// customer wallet view by having no account yet.
async function assertCustomerWalletOwner(customerId) {
  const { rows } = await pool.query(
    `SELECT id FROM users
      WHERE id = $1 AND role IN ('customer','helper','helper_pro','broker') AND is_active = TRUE AND deleted_at IS NULL`,
    [customerId]
  );
  if (!rows[0]) {
    throw new AppError('OxSteed Credit is only available to customer accounts', 404, 'credit_customer_not_found');
  }
}

async function getCustomerCreditAccount(customerId, currencyCode = null, { createIfMissing = false } = {}) {
  // G13R-A2 (D-2088): a read never mints a wallet. With no currency
  // named, the caller's existing funded-first account answers; with
  // none, null. Only explicit opt-in callers (isolated test scripts)
  // may create on read. Funding paths create the wallet when money
  // actually lands.
  if (!currencyCode) {
    const accounts = await listCustomerCreditAccounts(customerId);
    if (!accounts.length) {
      await assertCustomerWalletOwner(customerId);
      return null;
    }
    return getCustomerCreditAccount(customerId, pickPrimaryWalletAccount(accounts).currencyCode);
  }
  const currency = assertSupportedCreditCurrency(currencyCode);
  // Established wallets are read-only. Keep the active-customer guard on the
  // fast path, and retain the transaction for the first-access creation race.
  const { rows } = await pool.query(
    `SELECT a.*
       FROM oxsteed_credit_accounts a
       JOIN users owner ON owner.id = a.customer_id
        AND owner.role IN ('customer','helper','helper_pro','broker')
        AND owner.is_active = TRUE
        AND owner.deleted_at IS NULL
      WHERE a.account_type = 'customer_wallet'
        AND a.customer_id = $1
        AND a.currency_code = $2`,
    [customerId, currency]
  );
  if (rows[0]) {
    const account = formatAccount(rows[0]);
    // Group 13 Slice 4j (700, display-only): the reason and date of a
    // wallet-account removal, from the record that already exists — the
    // `credit.customer_account.status_changed` audit event written by
    // updateCustomerCreditAccountStatus (a reason is required there).
    // Read-only: the latest event for this account, scoped to the caller,
    // shown only while the account is not active. No transition is built
    // here; the participant suspend/revoke transition stays HELD.
    if (account.status !== 'active') {
      const change = await getAccountStatusChange({ accountId: account.accountId, customerId });
      account.statusReason = change?.reason || null;
      account.statusChangedAt = change?.created_at || account.updatedAt;
    } else {
      account.statusReason = null;
      account.statusChangedAt = null;
    }
    return account;
  }
  if (!createIfMissing) {
    await assertCustomerWalletOwner(customerId);
    return null;
  }
  return withTransaction(pool, async (client) => {
    const account = await ensureAccount(client, { accountType: 'customer_wallet', customerId, currencyCode: currency });
    const formatted = formatAccount(account);
    formatted.statusReason = null;
    formatted.statusChangedAt = null;
    return formatted;
  }, 'credit_get_customer_account');
}

// Group 13 Slice 4j (700, display-only): the latest wallet-account status
// change for the caller's own account. The audit event is the only place
// the removal reason is stored (the account row carries status +
// updated_at only); the caller scope keeps another customer's reason out.
async function getAccountStatusChange({ accountId, customerId }) {
  const { rows } = await pool.query(
    `SELECT reason, created_at FROM oxsteed_credit_audit_events
      WHERE action_type = 'credit.customer_account.status_changed'
        AND resource_type = 'credit_account'
        AND resource_id = $1
        AND customer_id = $2
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    [String(accountId), customerId]
  );
  return rows[0] || null;
}

async function getCustomerCreditLimitSummary(customerId, currencyCode = null) {
  const currency = await resolveCustomerReadCurrency(customerId, currencyCode);
  const { rows } = await pool.query(
    `WITH purchase_usage AS (
       SELECT COUNT(*)::int AS purchase_count,
              COALESCE(SUM(t.amount_cents), 0) AS purchase_cents
         FROM oxsteed_credit_transactions t
         JOIN oxsteed_credit_accounts debit_account ON debit_account.id = t.debit_account_id
        WHERE t.status = 'posted'
          AND t.transaction_type = 'purchase'
          AND t.created_at >= CURRENT_DATE
          AND t.currency_code = $2
          AND debit_account.account_type = 'customer_wallet'
          AND debit_account.customer_id = $1
     ), transfer_usage AS (
       SELECT COUNT(*)::int AS transfer_count,
              COALESCE(SUM(t.amount_cents), 0) AS transfer_cents
         FROM oxsteed_credit_transactions t
         JOIN oxsteed_credit_accounts debit_account ON debit_account.id = t.debit_account_id
        WHERE t.status = 'posted'
          AND ${DAILY_TRANSFER_USAGE_PREDICATE}
          AND t.created_at >= CURRENT_DATE
          AND t.currency_code = $2
          AND debit_account.account_type = 'customer_wallet'
          AND debit_account.customer_id = $1
     ), active_hold_usage AS (
       SELECT COUNT(*)::int AS hold_count,
              COALESCE(SUM(h.amount_cents), 0) AS hold_cents
         FROM oxsteed_credit_holds h
        WHERE h.customer_id = $1
          AND h.currency_code = $2
          AND h.status = 'active'
     )
     , deposit_usage AS (
       SELECT COUNT(*)::int AS deposit_count, COALESCE(SUM(r.amount_cents),0) AS deposit_cents
         FROM oxsteed_credit_reservations r JOIN oxsteed_credit_accounts a ON a.id=r.account_id
        WHERE r.reservation_type='hub_rental_deposit' AND r.reference_type='hub_rental_deposit'
          AND r.status='active' AND a.account_type='customer_wallet' AND a.customer_id=$1 AND a.currency_code=$2
     )
     SELECT
       (CURRENT_DATE + INTERVAL '1 day')::timestamptz AS resets_at,
       purchase_usage.purchase_count + active_hold_usage.hold_count + deposit_usage.deposit_count AS spend_count,
       purchase_usage.purchase_cents + active_hold_usage.hold_cents + deposit_usage.deposit_cents AS spend_cents,
       transfer_usage.transfer_count,
       transfer_usage.transfer_cents
       FROM purchase_usage CROSS JOIN transfer_usage CROSS JOIN active_hold_usage CROSS JOIN deposit_usage`,
    [customerId, currency]
  );
  const row = rows[0] || {};
  const spendCount = Number(row.spend_count || 0);
  const spendCents = Number(row.spend_cents || 0);
  const transferCount = Number(row.transfer_count || 0);
  const transferCents = Number(row.transfer_cents || 0);
  const spendLimitCents = resolveLimitMinor('daily_customer_spend', { currency });
  const transferLimitCents = await dailyTransferLimitCents(pool, customerId, currency);
  return {
    currencyCode: currency,
    resetsAt: row.resets_at || null,
    spending: {
      countUsed: spendCount,
      countLimit: MAX_DAILY_CUSTOMER_SPEND_COUNT,
      countRemaining: Math.max(0, MAX_DAILY_CUSTOMER_SPEND_COUNT - spendCount),
      centsUsed: spendCents,
      centsLimit: spendLimitCents,
      centsRemaining: Math.max(0, spendLimitCents - spendCents),
    },
    transfers: {
      enabled: CUSTOMER_TRANSFERS_ENABLED,
      countUsed: transferCount,
      countLimit: MAX_DAILY_CUSTOMER_TRANSFER_COUNT,
      countRemaining: Math.max(0, MAX_DAILY_CUSTOMER_TRANSFER_COUNT - transferCount),
      centsUsed: transferCents,
      centsLimit: transferLimitCents,
      centsRemaining: Math.max(0, transferLimitCents - transferCents),
    },
  };
}

async function listCustomerCreditAccounts(customerId) {
  const { rows } = await pool.query(
    `SELECT a.*
       FROM oxsteed_credit_accounts a
       JOIN users owner ON owner.id = a.customer_id AND owner.role IN ('customer','helper','helper_pro','broker') AND owner.is_active = TRUE AND owner.deleted_at IS NULL
      WHERE a.account_type = 'customer_wallet' AND a.customer_id = $1
      ORDER BY currency_code ASC`,
    [customerId]
  );
  return rows.map(formatAccount);
}

async function loadCustomerCredit({ customerId, amountCents, currencyCode = CREDIT_CURRENCY, idempotencyKey, actorUserId, reason, referenceType = 'admin_load', referenceId, correlationId, requestIp, metadata = {} }) {
  const amount = parseAmountCents(amountCents, 'amountCents', currencyCode);
  const currency = assertSupportedCreditCurrency(currencyCode);
  const normalizedIdempotencyKey = normalizeString(idempotencyKey, 160);
  if (!normalizedIdempotencyKey) throw new AppError('Idempotency-Key is required for credit transactions', 400, 'credit_idempotency_key_required');
  const normalizedReason = normalizeString(reason, 500);
  if (!normalizedReason) throw new AppError('A reason is required for administrative credit loads', 400, 'credit_load_reason_required');
  return withTransaction(pool, async (client) => {
    const { rows: existingRows } = await client.query(
      `SELECT t.*, customer_account.customer_id AS customer_account_customer_id
         FROM oxsteed_credit_transactions t
         JOIN oxsteed_credit_accounts customer_account ON customer_account.id = t.credit_account_id
        WHERE t.idempotency_key = $1
        FOR UPDATE`,
      [normalizedIdempotencyKey]
    );
    const existing = existingRows[0];
    if (existing) {
      if (String(existing.customer_account_customer_id) !== String(customerId)) {
        throw new AppError('Credit idempotency key was already used for a different transaction', 409, 'credit_idempotency_conflict');
      }
      return postJournalTransaction(client, {
        transactionType: 'load',
        debitAccountId: existing.debit_account_id,
        creditAccountId: existing.credit_account_id,
        customerId,
        amountCents: amount,
        currencyCode: currency,
        idempotencyKey: normalizedIdempotencyKey,
        actorType: 'admin',
        actorUserId,
        reason: normalizedReason,
        description: normalizedReason,
        referenceType,
        referenceId,
        correlationId,
        requestIp,
        metadata,
        bindIdempotencySemantics: true,
        existingTransaction: existing,
      });
    }
    requireAdministrativeActor(actorUserId, 'An identified administrator is required to load customer Credit', 'credit_load_actor_required');
    await assertCreditRailEnabled(client);
    const customerAccount = await ensureAccount(client, { accountType: 'customer_wallet', customerId, currencyCode: currency });
    const treasuryAccount = await ensureAccount(client, { accountType: 'platform_treasury', currencyCode: currency });
    await assertIssuanceCapacity(client, amount, currency, customerId);
    return postJournalTransaction(client, {
      transactionType: 'load',
      debitAccountId: treasuryAccount.id,
      creditAccountId: customerAccount.id,
      customerId,
      amountCents: amount,
      currencyCode: currency,
      idempotencyKey,
      actorType: 'admin',
      actorUserId,
      reason: normalizedReason,
      allowSuspendedAccounts: true,
      description: normalizedReason,
      referenceType,
      referenceId,
      correlationId,
      requestIp,
      metadata,
      bindIdempotencySemantics: true,
    });
  }, 'credit_load_customer');
}

async function purchaseWithCreditInTransaction(client, { customerId, partnerId, participantId = null, surface = 'food_online', agreementId = null, amountCents, currencyCode = null, idempotencyKey, actorUserId, orderType, category, categories, menuItemId, menuItemIds, city, state, postalCode, country, excludeHoldId = null, referenceType = 'food_order', referenceId, correlationId, requestIp, description, actorType, metadata = {} }) {
  const amount = parseAmountCents(amountCents, 'amountCents', currencyCode);
  const normalizedActorType = normalizeString(actorType, 32) || (actorUserId ? 'user' : 'system');
  if (['user', 'customer'].includes(normalizedActorType)) {
    requireCustomerActor(actorUserId, customerId, 'The Credit purchase actor must be the customer spending the balance', 'credit_purchase_actor_required');
  }
  const normalizedIdempotencyKey = normalizeString(idempotencyKey, 160);
  if (!normalizedIdempotencyKey) throw new AppError('Idempotency-Key is required for credit transactions', 400, 'credit_idempotency_key_required');
  const { assertCustomerDiditForCreditSpend } = require('./creditCustomerDiditGate');
  await assertCustomerDiditForCreditSpend(client, { customerId, amountCents: amount });
  const existing = await findExistingPurchaseForReplay(client, {
    customerId,
    partnerId,
    idempotencyKey: normalizedIdempotencyKey,
    orderType,
    category,
    categories,
    menuItemId,
    menuItemIds,
  });
  if (existing) {
    const settlementCurrency = assertSupportedCreditCurrency(existing.currency_code);
    if (currencyCode !== null && assertSupportedCreditCurrency(currencyCode) !== settlementCurrency) {
      throw new AppError('Credit currency does not match the committed purchase', 409, 'credit_currency_mismatch');
    }
    if (agreementId !== null && agreementId !== undefined && String(agreementId) !== String(existing.agreement_id)) {
      throw new AppError('Credit idempotency key was already used for a different purchase', 409, 'credit_idempotency_conflict');
    }
    const requestedReferenceType = normalizeString(referenceType, 80);
    if (requestedReferenceType && existing.reference_type && requestedReferenceType !== existing.reference_type) {
      throw new AppError('Credit idempotency key was already used for a different purchase', 409, 'credit_idempotency_conflict');
    }
    if (referenceId !== null && referenceId !== undefined && String(referenceId) !== String(existing.reference_id)) {
      throw new AppError('Credit idempotency key was already used for a different purchase', 409, 'credit_idempotency_conflict');
    }
    return postJournalTransaction(client, {
      transactionType: 'purchase',
      debitAccountId: existing.debit_account_id,
      creditAccountId: existing.credit_account_id,
      partnerId,
      agreementId: existing.agreement_id,
      customerId,
      amountCents: amount,
      currencyCode: settlementCurrency,
      idempotencyKey: normalizedIdempotencyKey,
      actorType: normalizedActorType,
      actorUserId,
      referenceType: existing.reference_type || referenceType,
      referenceId: existing.reference_id || referenceId,
      correlationId,
      requestIp,
      description,
      metadata,
      existingTransaction: existing,
    });
  }
  await assertCreditRailEnabled(client);
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`oxsteed-credit:${customerId}:${partnerId}`]);
  const agreement = await findSpendAgreement(client, { customerId, partnerId, participantId, surface, agreementId, orderType, category, categories, menuItemId, menuItemIds, city, state, postalCode, country, amountCents: amount, excludeHoldId });
  const settlementCurrency = assertSupportedCreditCurrency(agreement.settlement_currency_code);
  if (currencyCode !== null && assertSupportedCreditCurrency(currencyCode) !== settlementCurrency) {
    throw new AppError('Credit currency does not match the partner agreement', 409, 'credit_currency_mismatch');
  }
  await assertCustomerSpendCapacity(client, {
    customerId,
    amountCents: amount,
    currencyCode: settlementCurrency,
    excludeHoldId,
  });
  const customerAccount = await ensureAccount(client, { accountType: 'customer_wallet', customerId, currencyCode: settlementCurrency });
  const partnerAccount = await ensureAccount(client, { accountType: 'partner_payable', partnerId, currencyCode: settlementCurrency });
  return postJournalTransaction(client, {
    transactionType: 'purchase',
    debitAccountId: customerAccount.id,
    creditAccountId: partnerAccount.id,
    partnerId,
    agreementId: agreement.id,
    customerId,
    amountCents: amount,
    currencyCode: settlementCurrency,
    idempotencyKey: normalizedIdempotencyKey,
    actorType: normalizedActorType,
    actorUserId,
    referenceType,
    referenceId,
    correlationId,
    requestIp,
    description,
    metadata: {
      ...normalizeMetadata(metadata),
      orderType: normalizeString(orderType, 40),
      categories: requestedCategoriesForMetadata(category, categories),
      menuItemIds: requestedMenuItemsForMetadata(menuItemId, menuItemIds),
    },
  });
}

function requestedCategoriesForMetadata(category, categories) {
  const values = Array.isArray(categories) && categories.length ? categories : [category];
  return [...new Set(values.filter(Boolean).map((value) => normalizeString(String(value), 120)?.toLowerCase()).filter(Boolean))];
}

function requestedMenuItemsForMetadata(menuItemId, menuItemIds) {
  const values = Array.isArray(menuItemIds) && menuItemIds.length ? menuItemIds : [menuItemId];
  return [...new Set(values.filter(Boolean).map((value) => String(value)))];
}

async function purchaseWithCredit(args) {
  return withTransaction(pool, (client) => purchaseWithCreditInTransaction(client, args), 'credit_purchase');
}

/**
 * Phase 3 — guest Credit purchase (locked decision #1).
 *
 * Guest Credit is platform-funded promotional spend: the ledger movement is
 * platform_treasury → partner_payable. The guest is bound to a session
 * fingerprint and subject to strict caps (see creditGuestPolicy).
 *
 * Unlike customer purchases, there is no customer wallet, no customer
 * entitlement, and no per-customer agreement limits — the guest policy caps
 * are the binding constraint.
 */
async function purchaseWithGuestCreditInTransaction(client, {
  guestFingerprint,
  partnerId,
  agreementId = null,
  amountCents,
  currencyCode = null,
  idempotencyKey,
  orderType,
  category,
  categories,
  menuItemId,
  menuItemIds,
  city,
  state,
  postalCode,
  country,
  surface = 'food_online',
  referenceType = 'food_order',
  referenceId,
  correlationId,
  requestIp,
  description,
  metadata = {},
}) {
  const guestPolicy = require('./creditGuestPolicy');
  const amount = parseAmountCents(amountCents);
  const fingerprint = String(guestFingerprint || '').trim();
  if (!fingerprint) {
    throw new AppError('Guest session fingerprint is required', 400, 'credit_guest_session_required');
  }
  const normalizedIdempotencyKey = normalizeString(idempotencyKey, 160);
  if (!normalizedIdempotencyKey) throw new AppError('Idempotency-Key is required for credit transactions', 400, 'credit_idempotency_key_required');

  const existing = await getExistingTransaction(client, normalizedIdempotencyKey);
  if (existing) {
    if (existing.status !== 'posted') {
      throw new AppError('Credit idempotency key points to a transaction that is not posted', 409, 'credit_idempotency_retry_required');
    }
    return { transaction: { ...formatTransaction(existing, await loadAccountEntries(client, existing.id)), replayed: true }, replayed: true };
  }

  await assertCreditRailEnabled(client);
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`oxsteed-credit-guest:${fingerprint}`]);
  await guestPolicy.assertGuestSpendAllowed(client, { fingerprint, amountCents: amount });

  const agreement = await findGuestSpendAgreement(client, {
    partnerId,
    agreementId,
    orderType,
    category,
    categories,
    menuItemId,
    menuItemIds,
    city,
    state,
    postalCode,
    country,
    amountCents: amount,
    surface,
  });
  const settlementCurrency = assertSupportedCreditCurrency(agreement.settlement_currency_code);
  if (currencyCode !== null && assertSupportedCreditCurrency(currencyCode) !== settlementCurrency) {
    throw new AppError('Credit currency does not match the partner agreement', 409, 'credit_currency_mismatch');
  }

  const treasuryAccount = await ensureAccount(client, { accountType: 'platform_treasury', currencyCode: settlementCurrency });
  const partnerAccount = await ensureAccount(client, { accountType: 'partner_payable', partnerId, currencyCode: settlementCurrency });

  const result = await postJournalTransaction(client, {
    transactionType: 'purchase',
    debitAccountId: treasuryAccount.id,
    creditAccountId: partnerAccount.id,
    partnerId,
    agreementId: agreement.id,
    customerId: null,
    amountCents: amount,
    currencyCode: settlementCurrency,
    idempotencyKey: normalizedIdempotencyKey,
    actorType: 'guest',
    actorUserId: null,
    referenceType: normalizeString(referenceType, 80),
    referenceId: referenceId === null || referenceId === undefined ? null : String(referenceId),
    correlationId,
    requestIp,
    description: description || `Guest Credit spend · ${surface}`,
    metadata: {
      ...normalizeMetadata(metadata),
      guestFingerprint: fingerprint.slice(0, 16),
      guestSpend: true,
      orderType: normalizeString(orderType, 40),
      categories: requestedCategoriesForMetadata(category, categories),
      menuItemIds: requestedMenuItemsForMetadata(menuItemId, menuItemIds),
    },
  });

  if (!result.replayed) {
    await guestPolicy.recordGuestSpend(client, { fingerprint, amountCents: amount });
  }

  logger.info('credit_guest_purchase.completed', {
    partnerId,
    amountCents: amount,
    currencyCode: settlementCurrency,
    surface,
  });
  return result;
}

/**
 * Guest variant of findSpendAgreement: same partner/agreement/participant/
 * surface gates, but no customer existence or entitlement checks.
 */
async function findGuestSpendAgreement(client, {
  partnerId,
  agreementId = null,
  orderType,
  category,
  categories,
  menuItemId,
  menuItemIds,
  city,
  state,
  postalCode,
  country,
  amountCents,
  surface = 'food_online',
}) {
  const { rows } = await client.query(
    `SELECT a.*, p.restaurant_id, p.status AS partner_status, p.settlement_currency_code,
            cp.id AS participant_id, cp.status AS participant_status,
            cp.didit_verified AS participant_didit_verified,
            cp.allowed_surfaces AS participant_allowed_surfaces,
            fr.display_name AS restaurant_name, fr.status AS restaurant_status,
            fr.address_city, fr.address_state, fr.address_zip, fr.address_country,
            fr.currency_code AS restaurant_currency_code
       FROM oxsteed_credit_partner_agreements a
       JOIN oxsteed_credit_partners p ON p.id = a.partner_id
       JOIN food_restaurants fr ON fr.id = p.restaurant_id
       JOIN credit_participants cp
         ON cp.partner_id = p.id
        AND cp.participant_type = 'restaurant'
        AND cp.status = 'active'
        AND cp.didit_verified = TRUE
      WHERE p.id = $1
        AND p.status = 'active'
        AND fr.status = 'active'
        AND a.status = 'active'
        AND ($2::uuid IS NULL OR a.id = $2::uuid)
        AND a.starts_at <= NOW()
        AND (a.ends_at IS NULL OR a.ends_at > NOW())
      ORDER BY a.version DESC
      LIMIT 1`,
    [partnerId, agreementId]
  );
  const agreement = rows[0];
  if (!agreement) {
    throw new AppError('This restaurant is not currently eligible for guest OxSteed Credit', 403, 'credit_partner_not_eligible');
  }
  assertSurfaceAllowed(
    { allowed_surfaces: agreement.participant_allowed_surfaces },
    surface
  );
  const settlementCurrency = assertSupportedCreditCurrency(agreement.settlement_currency_code);
  if (agreement.restaurant_currency_code && normalizeCurrency(agreement.restaurant_currency_code) !== settlementCurrency) {
    throw new AppError('The partner settlement currency does not match the restaurant currency', 409, 'credit_partner_currency_mismatch');
  }
  const normalizedOrderType = normalizeString(orderType, 40)?.toLowerCase();
  const allowedOrderTypes = normalizeList(agreement.allowed_order_types);
  if (allowedOrderTypes.length && (!normalizedOrderType || !allowedOrderTypes.includes(normalizedOrderType))) {
    throw new AppError('This order type is not covered by the OxSteed Credit agreement', 403, 'credit_order_type_not_eligible');
  }
  return agreement;
}

async function purchaseWithGuestCredit(args) {
  return withTransaction(pool, (client) => purchaseWithGuestCreditInTransaction(client, args), 'credit_guest_purchase');
}

async function transferCreditInTransaction(client, { senderCustomerId, recipientCustomerId, amountCents, currencyCode = CREDIT_CURRENCY, idempotencyKey, actorUserId, referenceType = 'customer_transfer', referenceId, correlationId, requestIp, description, metadata = {}, allowCreatorRecipient = false, allowCreatorSender = false, expectedFeeCents = undefined }) {
  if (!CUSTOMER_TRANSFERS_ENABLED) throw new AppError('Customer-to-customer OxSteed Credit transfers are disabled', 403, 'credit_transfers_disabled');
  if (senderCustomerId === recipientCustomerId) throw new AppError('Cannot transfer credit to the same customer', 400, 'credit_transfer_same_customer');
  requireCustomerActor(actorUserId, senderCustomerId, 'The Credit transfer actor must be the customer sending the balance', 'credit_transfer_actor_required');
  const amount = parseAmountCents(amountCents, 'amountCents', currencyCode);
  const { assertCustomerDiditForCreditSpend } = require('./creditCustomerDiditGate');
  await assertCustomerDiditForCreditSpend(client, { customerId: senderCustomerId, amountCents: amount, purpose: 'credit_transfer' });
  const currency = assertSupportedCreditCurrency(currencyCode);
  const normalizedIdempotencyKey = normalizeString(idempotencyKey, 160);
  if (!normalizedIdempotencyKey) throw new AppError('Idempotency-Key is required for credit transactions', 400, 'credit_idempotency_key_required');
  const existing = await findExistingTransferForReplay(client, {
    senderCustomerId,
    recipientCustomerId,
    idempotencyKey: normalizedIdempotencyKey,
  });
  if (existing) {
    return postJournalTransaction(client, {
      transactionType: 'transfer',
      debitAccountId: existing.debit_account_id,
      creditAccountId: existing.credit_account_id,
      customerId: senderCustomerId,
      amountCents: amount,
      currencyCode: currency,
      idempotencyKey: normalizedIdempotencyKey,
      actorType: 'user',
      actorUserId,
      referenceType,
      referenceId,
      correlationId,
      requestIp,
      description,
      metadata: { ...normalizeMetadata(metadata), recipientCustomerId },
      existingTransaction: existing,
    });
  }
  await assertCreditRailEnabled(client);
  const customerLockKeys = [String(senderCustomerId), String(recipientCustomerId)].sort();
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`oxsteed-credit-transfer:${customerLockKeys.join(':')}`]);
  const recipientRoles = "('customer', 'helper', 'helper_pro', 'broker')"; // D-2485, see ensureAccount
  const { rows: recipientRows } = await client.query(
    `SELECT id FROM users WHERE id = $1 AND role IN ${recipientRoles} AND is_active = TRUE AND deleted_at IS NULL LIMIT 1`,
    [recipientCustomerId]
  );
  if (!recipientRows[0]) throw new AppError('Recipient customer was not found', 404, 'credit_recipient_not_found');
  // Phase 6 (gap 6): sanctions screening on BOTH parties. A hit on either
  // side blocks the transfer until an admin explicitly clears it; a
  // provider error fails closed. Lazy require to avoid a require cycle
  // with insertAudit.
  const { assertSanctionsClear } = require('./sanctionsScreeningService');
  await assertSanctionsClear(client, {
    subjectType: 'customer',
    subjectId: senderCustomerId,
    context: { operation: 'customer_transfer', role: 'sender' },
  });
  await assertSanctionsClear(client, {
    subjectType: 'customer',
    subjectId: recipientCustomerId,
    context: { operation: 'customer_transfer', role: 'recipient' },
  });
  await assertCustomerTransferCapacity(client, {
    customerId: senderCustomerId,
    amountCents: amount,
    currencyCode: currency,
  });
  // D-1573: money just added by card or bank cools before it can move
  // to another member.
  await require('./creditCompliance/creditCooling').assertLoadCooled(client, {
    customerId: senderCustomerId,
    amountCents: amount,
    currencyCode: currency,
  });
  // Compare the fee the customer reviewed before either journal leg posts.
  // An already committed idempotent replay returns above, independent of
  // later schedule edits. Internal/legacy callers may omit the expectation.
  const { quoteFee } = require('./oxsteedCreditFeeScheduleService');
  const { feeCents } = await quoteFee({ operationType: 'transfer', currencyCode: currency, amountCents: amount }, client);
  if(expectedFeeCents!==undefined&&(!Number.isSafeInteger(expectedFeeCents)||expectedFeeCents<0||expectedFeeCents!==feeCents))
    throw new AppError('Transfer fee changed; obtain a new quote',409,'credit_fee_quote_changed');
  const sender = await ensureAccount(client, {
    accountType: 'customer_wallet', customerId: senderCustomerId, currencyCode: currency,
    allowNonCustomerOwner: allowCreatorSender,
  });
  const recipient = await ensureAccount(client, {
    accountType: 'customer_wallet', customerId: recipientCustomerId, currencyCode: currency,
    allowNonCustomerOwner: allowCreatorRecipient,
  });
  const transferResult = await postJournalTransaction(client, {
    transactionType: 'transfer',
    debitAccountId: sender.id,
    creditAccountId: recipient.id,
    customerId: senderCustomerId,
    amountCents: amount,
    currencyCode: currency,
    idempotencyKey: normalizedIdempotencyKey,
    actorType: 'user',
    actorUserId,
    referenceType,
    referenceId,
    correlationId,
    requestIp,
    description,
    metadata: { ...normalizeMetadata(metadata), recipientCustomerId },
  });
  let feeTransactionId = null;
  if (feeCents > 0) {
    const revenue = await ensureAccount(client, { accountType: 'platform_revenue', currencyCode: currency });
    const { transaction: feeTx } = await postJournalTransaction(client, {
      transactionType: 'transfer_fee',
      debitAccountId: sender.id,
      creditAccountId: revenue.id,
      customerId: senderCustomerId,
      amountCents: feeCents,
      currencyCode: currency,
      idempotencyKey: `${normalizedIdempotencyKey}:fee`,
      actorType: 'user',
      actorUserId,
      referenceType: 'customer_transfer_fee',
      referenceId,
      correlationId,
      requestIp,
      description: 'Customer transfer fee',
      metadata: { ...normalizeMetadata(metadata), recipientCustomerId, quotedFeeCents: feeCents },
    });
    feeTransactionId = feeTx.id;
  }
  return { ...transferResult, feeCents, feeTransactionId };
}

async function transferCredit(args) {
  const result = await withTransaction(pool, (client) => transferCreditInTransaction(client, args), 'credit_transfer');
  broadcastCreditBalanceChanged(args, result);
  return result;
}

// PWA silent updates (D-445): post-commit balance nudges for a transfer.
// Best-effort and after the transaction commits, so a rolled-back transfer
// never notifies; the payload carries no amounts, and the client re-fetches
// authoritative state on receipt. A failed nudge must never fail a
// committed transfer.
function broadcastCreditBalanceChanged(args, result) {
  try {
    const socketService = require('./socketService');
    if (typeof socketService.broadcastCreditBalance !== 'function') return;
    const currencyCode = args?.currencyCode || 'USD';
    const transactionId = result?.transaction?.id || result?.transferResult?.transaction?.id || null;
    for (const customerId of new Set([args?.senderCustomerId, args?.recipientCustomerId].filter(Boolean))) {
      socketService.broadcastCreditBalance(customerId, { kind: 'transfer', currencyCode, transactionId });
    }
  } catch {
    // A failed nudge must never fail a committed transfer.
  }
}

// Creator tips, sponsorships, and boosts use the same append-only journal,
// limits, sanctions checks, and idempotency as customer transfers. The only
// additional recipient class is a verified helper account, which is needed for
// creator payouts while the public Credit router remains customer-only.
async function transferCreatorCredit(args) {
  const result = await withTransaction(
    pool,
    (client) => transferCreditInTransaction(client, {
      ...args, allowCreatorRecipient: true, allowCreatorSender: true,
    }),
    'media_creator_credit_transfer'
  );
  broadcastCreditBalanceChanged(args, result);
  return result;
}

/**
 * Creator payment retries must be able to recover a committed journal entry
 * even when the sender has since reached a daily transfer limit or the rail
 * is temporarily frozen. Resolve the existing transaction first, but keep
 * the normal idempotency semantic checks and account ownership checks in the
 * journal writer.
 */
async function replayCreatorSettlementIfPresent(client, {
  existing,
  senderCustomerId,
  recipientCustomerId = null,
  amountCents,
  currencyCode,
  idempotencyKey,
  actorUserId,
  referenceType,
  referenceId,
  correlationId,
  requestIp,
  description,
  reason = null,
  metadata = {},
  recipientAccountType = 'customer_wallet',
}) {
  if (!existing) return null;

  const { rows } = await client.query(
    `SELECT debit_account.customer_id AS sender_customer_id,
            debit_account.account_type AS sender_account_type,
            credit_account.customer_id AS recipient_customer_id,
            credit_account.account_type AS recipient_account_type
       FROM oxsteed_credit_accounts debit_account
       JOIN oxsteed_credit_accounts credit_account ON credit_account.id = $2
      WHERE debit_account.id = $1`,
    [existing.debit_account_id, existing.credit_account_id]
  );
  const accounts = rows[0];
  const recipientMatches = recipientCustomerId === null
    ? accounts?.recipient_account_type === recipientAccountType
      && accounts?.recipient_customer_id === null
    : String(accounts?.recipient_customer_id) === String(recipientCustomerId)
      && accounts?.recipient_account_type === recipientAccountType;
  // Settlements written before the Media-specific journal type was added
  // remain replayable by idempotency key. New writes always use
  // media_creator_settlement; this compatibility branch only reads an
  // already-posted legacy row and preserves its original type on replay.
  if (!['media_creator_settlement', 'settlement'].includes(existing.transaction_type)
    || String(accounts?.sender_customer_id) !== String(senderCustomerId)
    || accounts?.sender_account_type !== 'customer_wallet'
    || !recipientMatches) {
    throw new AppError('Credit idempotency key was already used for a different settlement', 409, 'credit_idempotency_conflict');
  }

  return postJournalTransaction(client, {
    transactionType: existing.transaction_type,
    debitAccountId: existing.debit_account_id,
    creditAccountId: existing.credit_account_id,
    customerId: senderCustomerId,
    amountCents,
    currencyCode,
    idempotencyKey,
    actorType: 'user',
    actorUserId,
    referenceType,
    referenceId,
    correlationId,
    requestIp,
    description,
    reason,
    metadata: { ...normalizeMetadata(metadata), ...(recipientCustomerId === null ? { mediaBoost: true } : { creatorPayment: true, recipientCustomerId }) },
    bindIdempotencySemantics: true,
    existingTransaction: existing,
  });
}

/**
 * Post a creator-marketplace payout without depending on the public
 * customer-to-customer transfer feature flag. The sender and creator are
 * still customer wallets in the shared append-only journal, but the
 * transaction is a guarded settlement with its own creator-payment limits,
 * sanctions checks, idempotency semantics, and account locks.
 */
async function settleCreatorCreditInTransaction(client, {
  senderCustomerId,
  recipientCustomerId,
  amountCents,
  currencyCode = CREDIT_CURRENCY,
  idempotencyKey,
  actorUserId,
  referenceType,
  referenceId,
  correlationId,
  requestIp,
  description,
  reason = null,
  metadata = {},
}) {
  if (String(senderCustomerId) === String(recipientCustomerId)) {
    throw new AppError('Cannot settle creator Credit to the same account', 400, 'credit_transfer_same_customer');
  }
  requireCustomerActor(actorUserId, senderCustomerId, 'The Credit settlement actor must be the customer sending the balance', 'credit_transfer_actor_required');
  const amount = parseAmountCents(amountCents, 'amountCents', currencyCode);
  const currency = assertSupportedCreditCurrency(currencyCode);
  const normalizedKey = normalizeString(idempotencyKey, 160);
  if (!normalizedKey) throw new AppError('Idempotency-Key is required for creator settlements', 400, 'credit_idempotency_key_required');
  if (!normalizeString(referenceType, 80) || !normalizeString(referenceId, 160)) {
    throw new AppError('Creator settlement reference is required', 400, 'credit_reference_required');
  }

  const existing = await getExistingTransaction(client, normalizedKey);
  const replay = await replayCreatorSettlementIfPresent(client, {
    existing,
    senderCustomerId,
    recipientCustomerId,
    amountCents: amount,
    currencyCode: currency,
    idempotencyKey: normalizedKey,
    actorUserId,
    referenceType,
    referenceId,
    correlationId,
    requestIp,
    description,
    reason,
    metadata,
  });
  if (replay) return replay;

  await assertCreditRailEnabled(client);
  await assertCreditRailNotFrozen(client);
  const lockKeys = [String(senderCustomerId), String(recipientCustomerId)].sort();
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`oxsteed-credit-creator-settlement:${lockKeys.join(':')}`]);
  const { assertSanctionsClear } = require('./sanctionsScreeningService');
  await assertSanctionsClear(client, { subjectType: 'customer', subjectId: senderCustomerId, context: { operation: 'media_creator_settlement', role: 'sender' } });
  await assertSanctionsClear(client, { subjectType: 'customer', subjectId: recipientCustomerId, context: { operation: 'media_creator_settlement', role: 'recipient' } });
  await assertCustomerTransferCapacity(client, { customerId: senderCustomerId, amountCents: amount, currencyCode: currency });
  // D-1573: money just added by card or bank cools before it can move
  // to another member (creator settlements included).
  await require('./creditCompliance/creditCooling').assertLoadCooled(client, { customerId: senderCustomerId, amountCents: amount, currencyCode: currency });
  const sender = await ensureAccount(client, {
    accountType: 'customer_wallet', customerId: senderCustomerId, currencyCode: currency,
    allowNonCustomerOwner: true,
  });
  const recipient = await ensureAccount(client, {
    accountType: 'customer_wallet', customerId: recipientCustomerId, currencyCode: currency,
    allowNonCustomerOwner: true,
  });
  return postJournalTransaction(client, {
    transactionType: 'media_creator_settlement',
    debitAccountId: sender.id,
    creditAccountId: recipient.id,
    customerId: senderCustomerId,
    amountCents: amount,
    currencyCode: currency,
    idempotencyKey: normalizedKey,
    actorType: 'user',
    actorUserId,
    referenceType,
    referenceId,
    correlationId,
    requestIp,
    description,
    reason,
    metadata: { ...normalizeMetadata(metadata), creatorPayment: true, recipientCustomerId },
    bindIdempotencySemantics: true,
  });
}

async function settleCreatorCredit(args) {
  return withTransaction(pool, (client) => settleCreatorCreditInTransaction(client, args), 'media_creator_settlement');
}

/** Charge a paid Media boost into platform revenue. A boost never pays the
 * post owner; it buys a labeled placement from the OxSteed platform. */
async function chargeCreatorBoostInTransaction(client, {
  senderCustomerId,
  amountCents,
  currencyCode = CREDIT_CURRENCY,
  idempotencyKey,
  actorUserId,
  referenceType = 'media_post_boost',
  referenceId,
  correlationId,
  requestIp,
  description = 'OxSteed Media paid boost',
  metadata = {},
}) {
  requireCustomerActor(actorUserId, senderCustomerId, 'The boost payment actor must be the customer paying the balance', 'credit_transfer_actor_required');
  const amount = parseAmountCents(amountCents, 'amountCents', currencyCode);
  const currency = assertSupportedCreditCurrency(currencyCode);
  const normalizedKey = normalizeString(idempotencyKey, 160);
  if (!normalizedKey) throw new AppError('Idempotency-Key is required for boost payments', 400, 'credit_idempotency_key_required');
  if (!normalizeString(referenceId, 160)) throw new AppError('Boost payment reference is required', 400, 'credit_reference_required');

  const existing = await getExistingTransaction(client, normalizedKey);
  const replay = await replayCreatorSettlementIfPresent(client, {
    existing,
    senderCustomerId,
    amountCents: amount,
    currencyCode: currency,
    idempotencyKey: normalizedKey,
    actorUserId,
    referenceType,
    referenceId,
    correlationId,
    requestIp,
    description,
    metadata,
    recipientAccountType: 'platform_revenue',
  });
  if (replay) return replay;

  await assertCreditRailEnabled(client);
  await assertCreditRailNotFrozen(client);
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`oxsteed-credit-boost:${senderCustomerId}:${currency}`]);
  const { assertSanctionsClear } = require('./sanctionsScreeningService');
  await assertSanctionsClear(client, { subjectType: 'customer', subjectId: senderCustomerId, context: { operation: 'media_boost_payment', role: 'payer' } });
  await assertCustomerTransferCapacity(client, { customerId: senderCustomerId, amountCents: amount, currencyCode: currency });
  const sender = await ensureAccount(client, {
    accountType: 'customer_wallet', customerId: senderCustomerId, currencyCode: currency,
    allowNonCustomerOwner: true,
  });
  const revenue = await ensureAccount(client, { accountType: 'platform_revenue', currencyCode: currency });
  return postJournalTransaction(client, {
    transactionType: 'media_creator_settlement',
    debitAccountId: sender.id,
    creditAccountId: revenue.id,
    customerId: senderCustomerId,
    amountCents: amount,
    currencyCode: currency,
    idempotencyKey: normalizedKey,
    actorType: 'user',
    actorUserId,
    referenceType,
    referenceId,
    correlationId,
    requestIp,
    description,
    metadata: { ...normalizeMetadata(metadata), mediaBoost: true },
    bindIdempotencySemantics: true,
  });
}

async function chargeCreatorBoost(args) {
  return withTransaction(pool, (client) => chargeCreatorBoostInTransaction(client, args), 'media_creator_boost_payment');
}

async function adjustCustomerCreditInTransaction(client, { customerId, amountCents, currencyCode = CREDIT_CURRENCY, direction = 'credit', idempotencyKey, actorUserId, actorType = 'admin', reason, referenceType = 'admin_adjustment', referenceId, correlationId, requestIp, metadata = {}, allowMediaCreatorOwner = false }) {
  const amount = parseAmountCents(amountCents, 'amountCents', currencyCode);
  const currency = assertSupportedCreditCurrency(currencyCode);
  const normalizedActorType = normalizeString(actorType, 32) || 'admin';
  if (!['admin', 'system'].includes(normalizedActorType)) throw new AppError('Invalid credit adjustment actor', 400, 'credit_adjustment_actor_invalid');
  if (!normalizeString(idempotencyKey, 160)) throw new AppError('Idempotency-Key is required for credit adjustments', 400, 'credit_idempotency_key_required');
  if (!['credit', 'debit'].includes(direction)) throw new AppError('Adjustment direction must be credit or debit', 400, 'credit_adjustment_direction_invalid');
  if (!normalizeString(reason, 2)) throw new AppError('A reason is required for credit adjustments', 400, 'credit_adjustment_reason_required');
  // ADM-154: credits and debits both move real customer balances and must be
  // traceable. The dedicated admin endpoint requires a funding reference for
  // both directions, but the generic pending-actions maker endpoint bypassed
  // it; enforce the requirement here at the shared choke point so a debit
  // can never execute without a reference.
  if (!normalizeString(referenceId, 160)) throw new AppError('A funding reference is required for administrative credit adjustments', 400, 'credit_funding_reference_required');
  if (allowMediaCreatorOwner === true) {
    if (referenceType !== 'oxsteed_credit_dispute' || direction !== 'credit' || normalizedActorType !== 'admin') throw new AppError('Creator wallet adjustment requires an audited Media dispute.', 403, 'credit_creator_adjustment_scope_invalid');
    const { rows: scopeRows } = await client.query(
      `SELECT d.id FROM oxsteed_credit_disputes d JOIN oxsteed_credit_transactions t ON t.id = d.transaction_id
        JOIN oxsteed_credit_accounts a ON a.id = t.debit_account_id
        WHERE d.id = $1 AND d.customer_id = $2 AND t.actor_user_id = $2 AND a.customer_id = $2
          AND a.account_type = 'customer_wallet' AND a.restaurant_id IS NULL AND a.partner_id IS NULL
          AND t.currency_code = $3 AND a.currency_code = $3 AND t.status = 'posted'
          AND t.reference_type IN ('media_creator_tip','media_creator_gig','media_creator_sponsorship','media_post_boost')`,
      [referenceId, customerId, currency]
    );
    if (!scopeRows[0]) throw new AppError('Creator wallet adjustment requires an audited Media payer dispute.', 403, 'credit_creator_adjustment_scope_invalid');
  }
  const customerAccount = await ensureAccount(client, { accountType: 'customer_wallet', customerId, currencyCode: currency, allowNonCustomerOwner: allowMediaCreatorOwner === true });
  const treasuryAccount = await ensureAccount(client, { accountType: 'platform_treasury', currencyCode: currency });
  const existing = await getExistingTransaction(client, normalizeString(idempotencyKey, 160));
  if (!existing && normalizedActorType === 'admin') {
    requireAdministrativeActor(actorUserId, 'An identified administrator is required to adjust customer Credit', 'credit_adjustment_actor_required');
  }
  if (!existing && direction === 'credit') await assertIssuanceCapacity(client, amount, currency, customerId);
  return postJournalTransaction(client, {
    transactionType: 'adjustment',
    debitAccountId: direction === 'credit' ? treasuryAccount.id : customerAccount.id,
    creditAccountId: direction === 'credit' ? customerAccount.id : treasuryAccount.id,
    customerId,
    amountCents: amount,
    currencyCode: currency,
    idempotencyKey,
    actorType: normalizedActorType,
    actorUserId: normalizedActorType === 'admin' ? actorUserId : null,
    reason,
    referenceType,
    referenceId,
    correlationId,
    requestIp,
    description: direction === 'credit' ? 'OxSteed Credit administrative grant' : 'OxSteed Credit administrative clawback',
    metadata: { ...normalizeMetadata(metadata), direction },
    bindIdempotencySemantics: true,
  });
}

async function adjustCustomerCredit(args) {
  return withTransaction(pool, (client) => adjustCustomerCreditInTransaction(client, args), 'credit_adjust_customer');
}

async function updateCustomerCreditAccountStatus({ customerId, status, currencyCode = CREDIT_CURRENCY, actorUserId, reason, correlationId, requestIp }) {
  const normalizedStatus = normalizeString(status, 20);
  const currency = assertSupportedCreditCurrency(currencyCode);
  if (!['active', 'suspended', 'closed'].includes(normalizedStatus)) throw new AppError('Invalid credit account status', 400, 'credit_account_status_invalid');
  if (!normalizeString(reason, 2)) throw new AppError('A reason is required when changing a credit account status', 400, 'credit_account_status_reason_required');
  const result = await withTransaction(pool, async (client) => {
    const account = await findCustomerAccount(client, customerId, currency, true);
    if (!account) throw new AppError('Customer credit account was not found', 404, 'credit_account_not_found');
    if (account.status === normalizedStatus) return { account: formatAccount(account), replayed: true };
    if (account.status === 'closed') {
      throw new AppError('A closed credit account cannot be reopened', 409, 'credit_account_closed');
    }
    if (normalizedStatus === 'closed' && (Number(account.balance_cents || 0) !== 0 || Number(account.reserved_cents || 0) !== 0)) {
      throw new AppError('A credit account must have zero balance and no holds before it can be closed', 409, 'credit_account_close_not_allowed');
    }
    requireAdministrativeActor(actorUserId, 'An identified administrator is required to change a customer Credit account', 'credit_account_status_actor_required');
    const { rows } = await client.query(`UPDATE oxsteed_credit_accounts SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`, [normalizedStatus, account.id]);
    await client.query(
      `INSERT INTO oxsteed_credit_audit_events
         (action_type, actor_user_id, customer_id, resource_type, resource_id, reason, correlation_id, request_ip, before_state, after_state)
       VALUES ('credit.customer_account.status_changed', $1, $2, 'credit_account', $3, $4, $5, $6, $7::jsonb, $8::jsonb)`,
      [actorUserId || null, customerId, String(account.id), normalizeString(reason, 1000), normalizeString(correlationId, 160), requestIp || null, JSON.stringify({ status: account.status }), JSON.stringify({ status: normalizedStatus })]
    );
    return { account: formatAccount(rows[0]), replayed: false };
  }, 'credit_update_customer_status');
  // Group 13 (694): the wallet holder hears when their account status
  // flips — that flip is the customer-side eligibility change (a
  // suspended or closed wallet is ineligible to spend). Best-effort
  // after commit, like the participant notice; a replay (same status)
  // sends nothing.
  if (result && !result.replayed) {
    await notifyCreditAccountStatusChange(customerId, result.account);
  }
  return result;
}

/**
 * Group 13 (694, D-401/D-402): wallet account status notice. Same type
 * as the participant notice (`credit_participant_status_changed`) — the
 * wallet holder is the same persona's customer surface, and the data
 * distinguishes the kind. The idempotency key binds the account, the new
 * status, and the row's updated_at, so a retry of the same flip replays
 * while a later flip (suspended -> active -> suspended) notifies again.
 */
const CREDIT_ACCOUNT_STATUS_NOTICE_COPY = {
  active: 'Your Credit wallet is active again. You can spend and receive Credit as before.',
  suspended: 'Your Credit wallet is suspended. You cannot spend or receive Credit until it is reactivated. Contact support if you think this is a mistake.',
  closed: 'Your Credit wallet is closed. Contact support if you need help.',
};

async function notifyCreditAccountStatusChange(customerId, account) {
  try {
    const status = account?.status;
    const copy = CREDIT_ACCOUNT_STATUS_NOTICE_COPY[status];
    if (!copy) return;
    const { sendNotification } = require('./notificationService');
    const updatedAt = account.updatedAt ? new Date(account.updatedAt).getTime() : 0;
    await sendNotification({
      userId: customerId,
      type: 'credit_participant_status_changed',
      body: copy,
      data: { account_id: String(account.accountId), account_status: status, kind: 'wallet_account' },
      action_url: '/oxsteed-credit',
      idempotencyKey: `credit-account:${account.accountId}:${status}:${updatedAt}`,
    });
  } catch (err) {
    logger.warn('Credit account status notification failed', { customerId, error: err.message });
  }
}

async function createCreditHoldInTransaction(client, { customerId, partnerId, participantId = null, surface = null, amountCents, currencyCode = null, idempotencyKey, actorUserId, orderType, category, menuItemId, city, state, postalCode, country, purpose, referenceType, referenceId, correlationId, requestIp, expiresAt, metadata = {} }) {
  requireCustomerActor(actorUserId, customerId, 'The Credit hold owner must create the hold', 'credit_hold_actor_required');
  const amount = parseAmountCents(amountCents, 'amountCents', currencyCode);
  const normalizedIdempotencyKey = normalizeString(idempotencyKey, 160);
  if (!normalizedIdempotencyKey) throw new AppError('Idempotency-Key is required for credit holds', 400, 'credit_idempotency_key_required');
  const requestedExpiry = resolveHoldExpiry(expiresAt);
  const hasExplicitExpiry = expiresAt !== undefined && expiresAt !== null && String(expiresAt).trim() !== '';
  const requestScope = {
    orderType: normalizeString(orderType, 40)?.toLowerCase() || null,
    category: normalizeString(category, 120)?.toLowerCase() || null,
    menuItemId: menuItemId === null || menuItemId === undefined ? null : String(menuItemId),
    city: normalizeString(city, 120)?.toLowerCase() || null,
    state: normalizeString(state, 120)?.toLowerCase() || null,
    postalCode: normalizeString(postalCode, 120)?.toLowerCase() || null,
    country: normalizeString(country, 120)?.toLowerCase() || null,
  };
  const holdReplayRequest = {
    request_scope: requestScope,
    ...(hasExplicitExpiry ? { expires_at: requestedExpiry.toISOString() } : {}),
  };
  const holdMetadata = { ...normalizeMetadata(metadata), _oxsteedCreditRequest: requestScope };
  {
    const existing = await findExistingCreditHoldForReplay(client, { customerId, partnerId, idempotencyKey: normalizedIdempotencyKey });
    if (existing) {
      const settlementCurrency = assertSupportedCreditCurrency(existing.currency_code);
      if (currencyCode !== null && assertSupportedCreditCurrency(currencyCode) !== settlementCurrency) {
        throw new AppError('Credit currency does not match the committed hold', 409, 'credit_currency_mismatch');
      }
      assertHoldIdempotencyReplayMatches(existing, {
        amount_cents: amount,
        partner_id: partnerId,
        agreement_id: existing.agreement_id,
        currency_code: settlementCurrency,
        purpose: normalizeString(purpose, 100),
        reference_type: normalizeString(referenceType, 80),
        reference_id: normalizeString(referenceId, 160),
        ...holdReplayRequest,
      });
      return { hold: formatHold(existing), replayed: true };
    }
    await assertCreditRailEnabled(client);
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`oxsteed-credit:${customerId}:${partnerId}`]);
    const agreement = await findSpendAgreement(client, { customerId, partnerId, participantId, surface: surface || 'food_online', orderType, category, menuItemId, city, state, postalCode, country, amountCents: amount });
    const settlementCurrency = assertSupportedCreditCurrency(agreement.settlement_currency_code);
    if (currencyCode !== null && assertSupportedCreditCurrency(currencyCode) !== settlementCurrency) {
      throw new AppError('Credit currency does not match the partner agreement', 409, 'credit_currency_mismatch');
    }
    await assertCustomerSpendCapacity(client, {
      customerId,
      amountCents: amount,
      currencyCode: settlementCurrency,
    });
    const account = await ensureAccount(client, { accountType: 'customer_wallet', customerId, currencyCode: settlementCurrency });
    const { rows: existingRows } = await client.query(
      `SELECT * FROM oxsteed_credit_holds WHERE account_id = $1 AND idempotency_key = $2 FOR UPDATE`,
      [account.id, normalizedIdempotencyKey]
    );
    if (existingRows[0]) {
      assertHoldIdempotencyReplayMatches(existingRows[0], {
        amount_cents: amount,
        partner_id: partnerId,
        agreement_id: agreement.id,
        currency_code: settlementCurrency,
        purpose: normalizeString(purpose, 100),
        reference_type: normalizeString(referenceType, 80),
        reference_id: normalizeString(referenceId, 160),
        ...holdReplayRequest,
      });
      return { hold: formatHold(existingRows[0]), replayed: true };
    }
    if (account.status !== 'active') {
      throw new AppError('Credit account is not active', 409, 'credit_account_inactive');
    }
    const available = Number(account.balance_cents || 0) - Number(account.reserved_cents || 0);
    if (amount > available) throw new AppError('Insufficient available OxSteed Credit', 409, 'credit_insufficient_funds');
    const { rows: holdRows } = await client.query(
      `INSERT INTO oxsteed_credit_holds
         (account_id, customer_id, partner_id, agreement_id, amount_cents, currency_code, purpose,
          reference_type, reference_id, idempotency_key, correlation_id, created_by, metadata, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14)
       ON CONFLICT (account_id, idempotency_key) DO NOTHING
       RETURNING *`,
      [account.id, customerId, partnerId, agreement.id, amount, settlementCurrency, normalizeString(purpose, 100), normalizeString(referenceType, 80), normalizeString(referenceId, 160), normalizedIdempotencyKey, normalizeString(correlationId, 160), actorUserId || null, JSON.stringify(holdMetadata), requestedExpiry]
    );
    // A concurrent duplicate can lose the insert race after the first request
    // commits. Re-read the winner and return it as a normal idempotent replay
    // instead of surfacing a raw unique-violation 500 -- and do not touch the
    // reservation again, the winner already holds it.
    if (!holdRows[0]) {
      const { rows: winnerRows } = await client.query(
        `SELECT * FROM oxsteed_credit_holds WHERE account_id = $1 AND idempotency_key = $2 FOR UPDATE`,
        [account.id, normalizedIdempotencyKey]
      );
      if (!winnerRows[0]) {
        throw new AppError('Credit hold could not be confirmed after an idempotent retry', 409, 'credit_idempotency_retry_required');
      }
      assertHoldIdempotencyReplayMatches(winnerRows[0], {
        amount_cents: amount,
        partner_id: partnerId,
        agreement_id: agreement.id,
        currency_code: settlementCurrency,
        purpose: normalizeString(purpose, 100),
        reference_type: normalizeString(referenceType, 80),
        reference_id: normalizeString(referenceId, 160),
        ...holdReplayRequest,
      });
      return { hold: formatHold(winnerRows[0]), replayed: true };
    }
    await client.query(
      `UPDATE oxsteed_credit_accounts SET reserved_cents = reserved_cents + $1, updated_at = NOW() WHERE id = $2`,
      [amount, account.id]
    );
    await client.query(
      `INSERT INTO oxsteed_credit_audit_events
         (action_type, actor_user_id, customer_id, partner_id, resource_type, resource_id, reason, correlation_id, request_ip, after_state)
       VALUES ('credit.hold.created', $1, $2, $3, 'credit_hold', $4, $5, $6, $7, $8::jsonb)`,
      [actorUserId || null, customerId, partnerId, String(holdRows[0].id), normalizeString(purpose, 100), normalizeString(correlationId, 160), requestIp || null, JSON.stringify({ amountCents: amount, expiresAt: requestedExpiry.toISOString() })]
    );
    return { hold: formatHold(holdRows[0]), replayed: false };
  }
}

async function createCreditHold(args) {
  return withTransaction(pool, (client) => createCreditHoldInTransaction(client, args), 'credit_create_hold');
}

function formatHold(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    customerId: row.customer_id,
    partnerId: String(row.partner_id),
    agreementId: row.agreement_id,
    restaurantName: row.restaurant_name || null,
    amountCents: Number(row.amount_cents),
    currencyCode: normalizeCurrency(row.currency_code),
    status: row.status,
    purpose: row.purpose || null,
    referenceType: row.reference_type || null,
    referenceId: row.reference_id || null,
    idempotencyKey: row.idempotency_key,
    expiresAt: row.expires_at,
    captureActorType: row.capture_actor_type || null,
    capturedBy: row.captured_by || null,
    captureReason: row.capture_reason || null,
    releaseActorType: row.release_actor_type || null,
    releasedBy: row.released_by || null,
    releaseReason: row.release_reason || null,
    actorEvidenceLegacy: row.actor_evidence_legacy === true,
    createdAt: row.created_at,
    capturedAt: row.captured_at || null,
    releasedAt: row.released_at || null,
  };
}

async function releaseHoldReservation(client, hold) {
  const { rows } = await client.query(
    `UPDATE oxsteed_credit_accounts
        SET reserved_cents = reserved_cents - $1, updated_at = NOW()
      WHERE id = $2 AND reserved_cents >= $1
      RETURNING id`,
    [hold.amount_cents, hold.account_id]
  );
  if (!rows[0]) throw new AppError('Credit hold reservation is inconsistent', 409, 'credit_hold_reservation_invalid');
}

function formatCustomerHold(row) {
  const hold = formatHold(row);
  if (!hold) return null;
  const {
    idempotencyKey,
    captureActorType,
    capturedBy,
    captureReason,
    releaseActorType,
    releasedBy,
    releaseReason,
    actorEvidenceLegacy,
    ...safeHold
  } = hold;
  return safeHold;
}

function formatCustomerReservation(row) {
  return {
    id: String(row.id),
    kind: 'reservation',
    customerId: row.customer_id,
    partnerId: null,
    agreementId: null,
    restaurantName: null,
    amountCents: Number(row.amount_cents),
    currencyCode: normalizeCurrency(row.currency_code),
    status: row.status,
    purpose: row.planned_need_title || null,
    referenceType: row.reference_type || null,
    referenceId: row.reference_id || null,
    reservationType: row.reservation_type || null,
    plannedNeedId: row.planned_need_id == null ? null : Number(row.planned_need_id),
    plannedNeedTitle: row.planned_need_title || null,
    expiresAt: null,
    releaseReason: row.release_reason || null,
    createdAt: row.created_at,
    releasedAt: row.released_at || null,
  };
}

async function listCustomerCreditHolds(customerId, { currencyCode = CREDIT_CURRENCY, status = 'active', limit = 25, offset = 0, includePagination = false } = {}) {
  const currency = assertSupportedCreditCurrency(currencyCode);
  const normalizedStatus = status === 'all' ? null : normalizeString(status, 20);
  if (normalizedStatus && !['active', 'captured', 'released', 'expired'].includes(normalizedStatus)) {
    throw new AppError('Invalid credit hold status', 400, 'credit_hold_status_invalid');
  }
  const pageSize = parsePageSize(limit);
  const pageOffset = parseOffset(offset);
  // G13-A2: the wallet's held money is holds AND reservations — migration
  // 755's guard proves reserved_cents = SUM(active holds) + SUM(active
  // reservations) — but this list read only oxsteed_credit_holds, so a
  // funded planned need (a reservation, no partner, no agreement) was
  // invisible here while its money was unspendable. The list is now the
  // union of both, newest first, paginated over the union so a page never
  // straddles the two sources. Reservations have no partner, agreement,
  // restaurant, or expiry; a planned-need reservation carries the need's
  // title for the row label. `kind` tells the client which rows are
  // releasable holds and which are reservations (released only by need
  // cancel/delete/hire, never from this list).
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT h.id::text AS id, 'hold' AS kind, h.customer_id, h.partner_id, h.agreement_id,
              fr.display_name AS restaurant_name, h.amount_cents, h.currency_code, h.status,
              h.purpose, h.reference_type, h.reference_id, NULL::text AS reservation_type,
              NULL::bigint AS planned_need_id, NULL::text AS planned_need_title,
              h.idempotency_key, h.expires_at, h.release_reason, h.created_at, h.released_at
         FROM oxsteed_credit_holds h
         JOIN oxsteed_credit_accounts a
           ON a.id = h.account_id
          AND a.account_type = 'customer_wallet'
          AND a.customer_id = $1
          AND a.currency_code = $4
         JOIN users owner ON owner.id = a.customer_id AND owner.role IN ('customer','helper','helper_pro','broker') AND owner.is_active = TRUE AND owner.deleted_at IS NULL
         LEFT JOIN oxsteed_credit_partners p ON p.id = h.partner_id
         LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id
        WHERE h.customer_id = $1
          AND h.currency_code = $4
          AND ($5::text IS NULL OR h.status = $5)
       UNION ALL
       SELECT r.id::text AS id, 'reservation' AS kind, a.customer_id, NULL::bigint AS partner_id,
              NULL::uuid AS agreement_id, NULL::text AS restaurant_name, r.amount_cents,
              a.currency_code, r.status, NULL::text AS purpose, r.reference_type, r.reference_id,
              r.reservation_type, pn.id AS planned_need_id, pn.title AS planned_need_title,
              NULL::text AS idempotency_key, NULL::timestamptz AS expires_at, r.released_reason,
              r.created_at, r.released_at
         FROM oxsteed_credit_reservations r
         JOIN oxsteed_credit_accounts a
           ON a.id = r.account_id
          AND a.account_type = 'customer_wallet'
          AND a.customer_id = $1
          AND a.currency_code = $4
         JOIN users owner ON owner.id = a.customer_id AND owner.role IN ('customer','helper','helper_pro','broker') AND owner.is_active = TRUE AND owner.deleted_at IS NULL
         LEFT JOIN planned_needs pn
           ON r.reference_type = 'planned_need_fund'
          AND pn.id = NULLIF(split_part(r.reference_id, ':', 2), '')::bigint
        WHERE ($5::text IS NULL OR r.status = $5)
     ) AS combined
     ORDER BY created_at DESC, id DESC
     LIMIT $2 OFFSET $3`,
    [customerId, pageSize + (includePagination ? 1 : 0), pageOffset, currency, normalizedStatus]
  );
  const hasMore = includePagination && rows.length > pageSize;
  const holds = rows.slice(0, pageSize).map((row) => (
    row.kind === 'reservation'
      ? formatCustomerReservation(row)
      : { ...formatCustomerHold(row), kind: 'hold' }
  ));
  if (!includePagination) return holds;
  return {
    holds,
    pagination: {
      limit: pageSize,
      offset: pageOffset,
      hasMore,
      nextOffset: hasMore ? pageOffset + pageSize : null,
    },
  };
}

async function releaseCreditHold({ customerId, holdId, actorUserId, reason, correlationId, requestIp }) {
  requireCustomerActor(actorUserId, customerId, 'The Credit hold owner must release the hold', 'credit_hold_release_actor_required');
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(`SELECT * FROM oxsteed_credit_holds WHERE id = $1 AND customer_id = $2 FOR UPDATE`, [holdId, customerId]);
    const hold = rows[0];
    if (!hold) throw new AppError('Credit hold not found', 404, 'credit_hold_not_found');
    if (hold.status === 'released' || hold.status === 'expired') return { hold: formatHold(hold), replayed: true };
    if (hold.status !== 'active') throw new AppError('Credit hold cannot be released', 409, 'credit_hold_state_invalid');
    await releaseHoldReservation(client, hold);
    const releaseReason = normalizeString(reason, 500) || 'Customer released credit hold';
    const { rows: updatedRows } = await client.query(
      `UPDATE oxsteed_credit_holds
          SET status = 'released', released_at = NOW(), released_by = $1,
              release_actor_type = 'customer', release_reason = $2, updated_at = NOW()
        WHERE id = $3
        RETURNING *`,
      [actorUserId || customerId, releaseReason, hold.id]
    );
    await client.query(`INSERT INTO oxsteed_credit_audit_events (action_type, actor_user_id, customer_id, partner_id, resource_type, resource_id, reason, correlation_id, request_ip) VALUES ('credit.hold.released', $1, $2, $3, 'credit_hold', $4, $5, $6, $7)`, [actorUserId || customerId, customerId, hold.partner_id, String(hold.id), releaseReason, normalizeString(correlationId, 160), requestIp || null]);
    return { hold: formatHold(updatedRows[0]), replayed: false };
  }, 'credit_release_hold');
}

// D-3167: system release of a hold inside the caller's transaction
// (marketplace checkout retire/cancel/expiry). The customer release
// above requires the owner as actor; terminal order states are
// system acts, and the hold evidence trigger accepts actor 'system'
// with no released_by. Idempotent on released/expired holds.
async function releaseCreditHoldSystemInTransaction(client, { holdId, reason }) {
  const { rows } = await client.query(
    'SELECT * FROM oxsteed_credit_holds WHERE id = $1 FOR UPDATE', [holdId]);
  const hold = rows[0];
  if (!hold) throw new AppError('Credit hold not found', 404, 'credit_hold_not_found');
  if (hold.status === 'released' || hold.status === 'expired') {
    return { hold: formatHold(hold), replayed: true };
  }
  if (hold.status !== 'active') {
    throw new AppError('Credit hold cannot be released', 409, 'credit_hold_state_invalid');
  }
  await releaseHoldReservation(client, hold);
  const releaseReason = normalizeString(reason, 500) || 'System released credit hold';
  const { rows: updatedRows } = await client.query(
    `UPDATE oxsteed_credit_holds
        SET status = 'released', released_at = NOW(), released_by = NULL,
            release_actor_type = 'system', release_reason = $2, updated_at = NOW()
      WHERE id = $1
      RETURNING *`,
    [hold.id, releaseReason]
  );
  await client.query(
    `INSERT INTO oxsteed_credit_audit_events
       (action_type, actor_user_id, customer_id, partner_id, resource_type, resource_id, reason, after_state)
     VALUES ('credit.hold.released', NULL, $1, $2, 'credit_hold', $3, $4, $5::jsonb)`,
    [hold.customer_id, hold.partner_id, String(hold.id), releaseReason,
     JSON.stringify({ actorType: 'system' })]);
  return { hold: formatHold(updatedRows[0]), replayed: false };
}

// Group 13, item 670 (D-367/D-368): one-click re-authorization from an
// expired hold. The expired hold's stored amount, restaurant, purpose,
// reference, and request scope are replayed through the existing hold
// creation path (createCreditHoldInTransaction) with a fresh server
// generated idempotency key, so the rail gates, agreement resolution,
// spend capacity, and balance checks all run again exactly as for a fresh
// authorization. The expired hold stays expired; the fresh hold is a new
// row. The link is recorded on the expired hold's metadata
// (reauthorizedHoldId) in the same transaction, so a repeat click while
// the fresh hold is still active replays it instead of reserving twice;
// once the fresh hold ends, the same expired hold can be re-authorized
// again into a new hold.
async function reauthorizeCreditHold({ customerId, holdId, actorUserId, correlationId, requestIp, metadata = {} }) {
  requireCustomerActor(actorUserId, customerId, 'The Credit hold owner must re-authorize the hold', 'credit_hold_actor_required');
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT * FROM oxsteed_credit_holds WHERE id = $1 AND customer_id = $2 FOR UPDATE`,
      [holdId, customerId]
    );
    const expiredHold = rows[0];
    if (!expiredHold) throw new AppError('Credit hold not found', 404, 'credit_hold_not_found');
    if (expiredHold.status !== 'expired') {
      throw new AppError('Only an expired Credit hold can be re-authorized', 409, 'credit_hold_state_invalid');
    }
    // D-368: the link lives on the FRESH hold's metadata (reauthorizedFrom,
    // written at insert). The expired hold itself is never mutated —
    // migration 469 forbids changing hold authorization fields, metadata
    // included — so the replay lookup reads the fresh holds instead.
    const { rows: priorRows } = await client.query(
      `SELECT * FROM oxsteed_credit_holds
        WHERE customer_id = $1 AND status = 'active'
          AND metadata ->> 'reauthorizedFrom' = $2
        ORDER BY created_at DESC, id DESC
        LIMIT 1`,
      [customerId, String(expiredHold.id)]
    );
    if (priorRows[0]) {
      return { hold: formatHold(priorRows[0]), replayed: true, reauthorizedFrom: String(expiredHold.id) };
    }
    const scope = normalizeMetadata(normalizeMetadata(expiredHold.metadata)._oxsteedCreditRequest);
    const created = await createCreditHoldInTransaction(client, {
      customerId,
      partnerId: Number(expiredHold.partner_id),
      amountCents: Number(expiredHold.amount_cents),
      currencyCode: expiredHold.currency_code,
      idempotencyKey: `credit-hold-reauth-${expiredHold.id}-${crypto.randomUUID()}`,
      actorUserId,
      orderType: scope.orderType || null,
      category: scope.category || null,
      menuItemId: scope.menuItemId || null,
      city: scope.city || null,
      state: scope.state || null,
      postalCode: scope.postalCode || null,
      country: scope.country || null,
      purpose: expiredHold.purpose || null,
      referenceType: expiredHold.reference_type || null,
      referenceId: expiredHold.reference_id || null,
      correlationId,
      requestIp,
      metadata: { ...normalizeMetadata(metadata), reauthorizedFrom: String(expiredHold.id) },
    });
    await client.query(
      `INSERT INTO oxsteed_credit_audit_events
         (action_type, actor_user_id, customer_id, partner_id, resource_type, resource_id, reason, correlation_id, request_ip, after_state)
       VALUES ('credit.hold.reauthorized', $1, $2, $3, 'credit_hold', $4, $5, $6, $7, $8::jsonb)`,
      [actorUserId || null, customerId, expiredHold.partner_id, String(created.hold.id),
        'Customer re-authorized expired credit hold', normalizeString(correlationId, 160), requestIp || null,
        JSON.stringify({ reauthorizedFrom: String(expiredHold.id), amountCents: Number(expiredHold.amount_cents) })]
    );
    return { hold: created.hold, replayed: false, reauthorizedFrom: String(expiredHold.id) };
  }, 'credit_reauthorize_hold');
}

async function captureCreditHoldInTransaction(client, { holdId, amountCents, currencyCode = null, idempotencyKey, actorUserId, actorType = 'admin', orderType, category, categories, menuItemId, menuItemIds, city, state, postalCode, country, referenceType, referenceId, correlationId, requestIp, description, reason, metadata = {}, allowAmountAdjust = false }) {
  if (!normalizeString(idempotencyKey, 160)) throw new AppError('Idempotency-Key is required for credit hold capture', 400, 'credit_idempotency_key_required');
  const normalizedActorType = normalizeString(actorType, 20) || 'admin';
  if (!['admin', 'system'].includes(normalizedActorType)) throw new AppError('Invalid credit hold capture actor', 400, 'credit_capture_actor_invalid');
  const normalizedReason = normalizeString(reason, 500);
  if (normalizedActorType === 'admin' && !normalizedReason) throw new AppError('A reason is required for administrative hold captures', 400, 'credit_capture_reason_required');
  if (normalizedActorType === 'admin' && !actorUserId) throw new AppError('An administrator identity is required for administrative hold captures', 400, 'credit_capture_actor_required');
  const { rows } = await client.query(
      `SELECT h.*, a.currency_code AS account_currency_code
         FROM oxsteed_credit_holds h
         JOIN oxsteed_credit_accounts a ON a.id = h.account_id
        WHERE h.id = $1
        FOR UPDATE`,
      [holdId]
    );
  const hold = rows[0];
  if (!hold) throw new AppError('Credit hold not found', 404, 'credit_hold_not_found');
  if (currencyCode !== null && assertSupportedCreditCurrency(currencyCode) !== assertSupportedCreditCurrency(hold.currency_code)) {
    throw new AppError('Credit currency does not match the hold', 409, 'credit_currency_mismatch');
  }
  const captureKey = normalizeString(idempotencyKey, 160);
  if (hold.capture_idempotency_key && hold.capture_idempotency_key !== captureKey) {
    throw new AppError('Credit hold capture already used a different idempotency key', 409, 'credit_hold_capture_idempotency_conflict');
  }
  const requestedAmount = amountCents === undefined || amountCents === null ? Number(hold.amount_cents) : parseAmountCents(amountCents, 'amountCents', hold.currency_code);
  // Locked decision #3 (POS debit-then-adjust): when allowAmountAdjust is set,
  // the final debit may differ from the held estimate. Otherwise the capture
  // amount must match the reservation exactly (legacy/admin behavior).
  const isAdjusted = requestedAmount !== Number(hold.amount_cents);
  if (isAdjusted && !allowAmountAdjust) throw new AppError('Credit hold capture amount must match the reserved amount', 409, 'credit_hold_amount_mismatch');
  const requestedReferenceType = normalizeString(referenceType || hold.reference_type || 'credit_hold', 80);
  const requestedReferenceId = normalizeString(referenceId || hold.reference_id || String(hold.id), 160);
  const requestedDescription = description || hold.purpose || 'OxSteed Credit hold capture';
  const requestedMetadata = {
    ...normalizeMetadata(hold.metadata),
    ...normalizeMetadata(metadata),
    capturedHoldId: String(hold.id),
    ...(isAdjusted ? { adjustedFromCents: Number(hold.amount_cents), adjustedToCents: requestedAmount } : {}),
  };
  if (hold.status === 'captured') {
    const existing = hold.captured_transaction_id
      ? await getExistingTransactionById(client, hold.captured_transaction_id)
      : null;
    if (!existing) throw new AppError('Captured credit hold is missing its purchase transaction', 500, 'credit_hold_capture_incomplete');
    assertIdempotencyReplayMatches(existing, {
      transaction_type: 'purchase',
      debit_account_id: existing.debit_account_id,
      credit_account_id: existing.credit_account_id,
      amount_cents: requestedAmount,
      currency_code: hold.currency_code,
      partner_id: hold.partner_id,
      agreement_id: hold.agreement_id,
      reference_type: requestedReferenceType,
      reference_id: requestedReferenceId,
      description: requestedDescription,
      metadata: requestedMetadata,
    });
    return { hold: formatHold(hold), transaction: { ...formatTransaction(existing, await loadAccountEntries(client, existing.id)), replayed: true }, replayed: true };
  }
  if (hold.status !== 'active') throw new AppError('Credit hold cannot be captured', 409, 'credit_hold_state_invalid');
  if (new Date(hold.expires_at) <= new Date()) {
    await releaseHoldReservation(client, hold);
    const { rows: expiredRows } = await client.query(
        `UPDATE oxsteed_credit_holds
            SET status = 'expired', released_at = NOW(), release_actor_type = 'system',
                release_reason = 'Hold expired before capture', updated_at = NOW()
          WHERE id = $1 AND status = 'active'
          RETURNING *`,
        [hold.id]
      );
    await client.query(
        `INSERT INTO oxsteed_credit_audit_events
           (action_type, actor_user_id, customer_id, partner_id, resource_type, resource_id, reason, correlation_id, request_ip, after_state)
         VALUES ('credit.hold.expired', $1, $2, $3, 'credit_hold', $4, $5, $6, $7, $8::jsonb)`,
        [actorUserId || null, hold.customer_id, hold.partner_id, String(hold.id), normalizedReason || 'Hold expired before capture', normalizeString(correlationId, 160), requestIp || null, JSON.stringify({ amountCents: Number(hold.amount_cents) })]
      );
    return { hold: formatHold(expiredRows[0] || { ...hold, status: 'expired' }), expired: true, replayed: false };
  }
  const { rows: accountRows } = await client.query(`SELECT * FROM oxsteed_credit_accounts WHERE id = $1 FOR UPDATE`, [hold.account_id]);
  const account = accountRows[0];
  if (!account || Number(account.reserved_cents || 0) < requestedAmount) throw new AppError('Credit hold reservation is inconsistent', 409, 'credit_hold_reservation_invalid');
  // Namespace capture keys away from direct-purchase keys: reusing a
  // direct-purchase idempotency key on an admin capture must not let the
  // capture replay that unrelated purchase and mark this hold captured with
  // no funds moving for it. The raw key stays on the hold row for retries.
  const capturePurchaseKey = `capture:${crypto.createHash('sha256').update(captureKey).digest('hex')}`;
  let transactionResult;
  const legacyCapturePurchase = await findLegacyCapturePurchase(client, {
    captureKey,
    holdId: hold.id,
    customerId: hold.customer_id,
  });
  if (legacyCapturePurchase) {
    transactionResult = {
      transaction: { ...formatTransaction(legacyCapturePurchase, await loadAccountEntries(client, legacyCapturePurchase.id)), replayed: true },
      replayed: true,
    };
  } else {
    // For debit-then-adjust: release the FULL held reservation, then debit
    // the final amount. The delta is freed (adjust down) or covered by the
    // purchase balance check (adjust up).
    const releaseAmount = isAdjusted ? Number(hold.amount_cents) : requestedAmount;
    await releaseHoldReservation(client, { ...hold, amount_cents: releaseAmount });
    try {
      // D-3167: capture must resolve the SAME participant/surface
      // the hold was created under; the legacy restaurant join
      // cannot capture a product_seller (or any non-restaurant) hold.
      const holdMetadata = normalizeMetadata(hold.metadata);
      let captureParticipantId = holdMetadata.participantId || null;
      const captureSurface = holdMetadata.creditSpendSurface || 'food_online';
      if (!captureParticipantId && captureSurface !== 'food_online') {
        const { rows: participantRows } = await client.query(
          `SELECT id FROM credit_participants
            WHERE partner_id = $1 AND status = 'active'
            ORDER BY created_at DESC LIMIT 1`, [hold.partner_id]);
        captureParticipantId = participantRows[0]?.id || null;
      }
      transactionResult = await purchaseWithCreditInTransaction(client, {
        customerId: hold.customer_id,
        partnerId: hold.partner_id,
        participantId: captureParticipantId,
        surface: captureSurface,
        agreementId: hold.agreement_id,
        amountCents: requestedAmount,
        currencyCode: hold.currency_code,
        idempotencyKey: capturePurchaseKey,
        actorUserId,
        actorType: normalizedActorType,
        orderType,
        category,
        categories,
        menuItemId,
        menuItemIds,
        city,
        state,
        postalCode,
        country,
        excludeHoldId: hold.id,
        referenceType: requestedReferenceType,
        referenceId: requestedReferenceId,
        correlationId,
        requestIp,
        description: requestedDescription,
        reason: normalizedReason || 'System hold capture',
        metadata: requestedMetadata,
      });
    } catch (purchaseError) {
      // The reservation was already released above. Restore the amount that
      // was actually released (releaseAmount, not requestedAmount): on the
      // debit-then-adjust path the full held amount was released, and
      // restoring only requestedAmount would strand the hold with
      // reserved_cents diverged from its face amount. Otherwise the hold is
      // stranded with re-capture and release both failing.
      await client.query(
        `UPDATE oxsteed_credit_accounts
            SET reserved_cents = reserved_cents + $1, updated_at = NOW()
          WHERE id = $2`,
        [releaseAmount, hold.account_id]
      );
      throw purchaseError;
    }
  }
  // Claim the capture key on the hold row under a savepoint: a concurrent
  // capture of a *different* hold with the same key raises a unique
  // violation, which must surface as a 409 conflict instead of aborting the
  // whole transaction as a raw 500.
  await client.query('SAVEPOINT credit_hold_capture_claim');
  let capturedRows;
  try {
    ({ rows: capturedRows } = await client.query(
      `UPDATE oxsteed_credit_holds
          SET status = 'captured', capture_idempotency_key = $1, captured_transaction_id = $2,
              capture_actor_type = $3, captured_by = $4, capture_reason = $5,
              captured_at = NOW(), updated_at = NOW()
        WHERE id = $6 AND status = 'active'
        RETURNING *`,
      [captureKey, transactionResult.transaction.id, normalizedActorType, actorUserId || null, normalizedReason || 'System hold capture', hold.id]
    ));
    await client.query('RELEASE SAVEPOINT credit_hold_capture_claim');
  } catch (captureClaimError) {
    await client.query('ROLLBACK TO SAVEPOINT credit_hold_capture_claim');
    if (captureClaimError && captureClaimError.code === '23505') {
      throw new AppError('Credit hold capture key was already used for a different hold', 409, 'credit_hold_capture_idempotency_conflict');
    }
    throw captureClaimError;
  }
  await client.query(
      `INSERT INTO oxsteed_credit_audit_events
         (action_type, actor_user_id, customer_id, partner_id, resource_type, resource_id, reason, correlation_id, request_ip, after_state)
       VALUES ('credit.hold.captured', $1, $2, $3, 'credit_hold', $4, $5, $6, $7, $8::jsonb)`,
      [actorUserId || null, hold.customer_id, hold.partner_id, String(hold.id), normalizedReason, normalizeString(correlationId, 160), requestIp || null, JSON.stringify({ amountCents: requestedAmount, transactionId: transactionResult.transaction.id })]
    );
  return { hold: formatHold(capturedRows[0]), transaction: transactionResult.transaction, replayed: false };
}

async function captureCreditHold(args) {
  return withTransaction(pool, (client) => captureCreditHoldInTransaction(client, args), 'credit_capture_hold');
}

async function getExistingTransactionById(client, transactionId) {
  const { rows } = await client.query(`SELECT * FROM oxsteed_credit_transactions WHERE id = $1 FOR UPDATE`, [transactionId]);
  return rows[0] || null;
}

// A capture issued before capture idempotency keys were namespaced stored the
// caller's raw key on the purchase transaction. If such a capture is retried
// after the namespacing change, the namespaced lookup misses; this finds the
// legacy purchase so the retry reuses it instead of moving funds twice. Only
// a purchase this hold's capture created (metadata.capturedHoldId) matches --
// a raw key reused for an unrelated direct purchase is intentionally ignored
// so the namespaced capture gets its own transaction.
async function findLegacyCapturePurchase(client, { captureKey, holdId, customerId }) {
  const { rows } = await client.query(
    `SELECT t.*, debit_account.customer_id AS debit_account_customer_id
       FROM oxsteed_credit_transactions t
       JOIN oxsteed_credit_accounts debit_account ON debit_account.id = t.debit_account_id
      WHERE t.idempotency_key = $1
        AND t.transaction_type = 'purchase'
        AND t.status = 'posted'
      FOR UPDATE`,
    [captureKey]
  );
  const existing = rows[0];
  if (!existing) return null;
  if (String(existing.debit_account_customer_id) !== String(customerId)) return null;
  const metadata = normalizeMetadata(existing.metadata);
  if (String(metadata.capturedHoldId || '') !== String(holdId)) return null;
  return existing;
}

async function expireCreditHolds({ limit = 100, actorUserId = null } = {}) {
  const batchSize = Math.max(1, Math.min(Number.parseInt(String(limit), 10) || 100, 500));
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      `SELECT h.*
         FROM oxsteed_credit_holds h
        WHERE h.status = 'active' AND h.expires_at <= NOW()
        ORDER BY h.expires_at ASC
        LIMIT $1
        FOR UPDATE SKIP LOCKED`,
      [batchSize]
    );
    const expired = [];
    const failed = [];
    for (const hold of rows) {
      // One bad hold must not poison the batch: each hold expires under its
      // own savepoint so a single failure rolls back to just before that
      // hold instead of aborting (and forever retrying) the whole batch.
      await client.query('SAVEPOINT credit_expire_hold');
      try {
        await releaseHoldReservation(client, hold);
        const { rows: updatedRows } = await client.query(
          `UPDATE oxsteed_credit_holds
              SET status = 'expired', released_at = NOW(), release_actor_type = 'system',
                  release_reason = 'Scheduled hold expiry', updated_at = NOW()
            WHERE id = $1 AND status = 'active'
            RETURNING *`,
          [hold.id]
        );
        if (!updatedRows[0]) {
          await client.query('RELEASE SAVEPOINT credit_expire_hold');
          continue;
        }
        await client.query(
          `INSERT INTO oxsteed_credit_audit_events
             (action_type, actor_user_id, customer_id, partner_id, resource_type, resource_id, reason, after_state)
           VALUES ('credit.hold.expired', $1, $2, $3, 'credit_hold', $4, 'Scheduled hold expiry', $5::jsonb)`,
          [actorUserId, hold.customer_id, hold.partner_id, String(hold.id), JSON.stringify({ amountCents: Number(hold.amount_cents) })]
        );
        await client.query('RELEASE SAVEPOINT credit_expire_hold');
        expired.push(formatHold(updatedRows[0]));
      } catch (holdError) {
        await client.query('ROLLBACK TO SAVEPOINT credit_expire_hold');
        logger.warn('Scheduled credit hold expiry failed for a single hold; continuing with the batch', {
          holdId: String(hold.id),
          error: holdError.message,
        });
        failed.push({ holdId: String(hold.id), error: holdError.message, code: holdError.code || null });
      }
    }
    return { expired, count: expired.length, failed, failedCount: failed.length };
  }, 'credit_expire_holds');
}

async function refundCreditInTransaction(client, { purchaseTransactionId, amountCents, idempotencyKey, actorUserId, actorType = 'admin', reason, correlationId, requestIp, metadata = {} }) {
  const amount = parseAmountCents(amountCents, 'amountCents', null);
  const normalizedIdempotencyKey = normalizeString(idempotencyKey, 160);
  const normalizedActorType = normalizeString(actorType, 32) || 'admin';
  const normalizedReason = normalizeString(reason, 500);
  const normalizedMetadata = normalizeMetadata(metadata);
  const administrativeRefund = normalizedActorType === 'admin';
  if (!normalizedIdempotencyKey) throw new AppError('Idempotency-Key is required for credit transactions', 400, 'credit_idempotency_key_required');
  if (administrativeRefund && !normalizedReason) throw new AppError('A reason is required for administrative Credit refunds', 400, 'credit_refund_reason_required');
  if (administrativeRefund && !actorUserId) throw new AppError('An administrator identity is required for administrative Credit refunds', 400, 'credit_refund_actor_required');
    const { rows: purchaseRows } = await client.query(
      `SELECT t.*, ca.customer_id
         FROM oxsteed_credit_transactions t
         JOIN oxsteed_credit_accounts ca ON ca.id = t.debit_account_id
        WHERE t.id = $1 AND t.transaction_type = 'purchase' AND t.status = 'posted'
        FOR UPDATE`,
      [purchaseTransactionId]
    );
    const purchase = purchaseRows[0];
    if (!purchase) throw new AppError('Original credit purchase not found', 404, 'credit_purchase_not_found');
    const existing = await getExistingTransaction(client, normalizedIdempotencyKey);
    if (existing) {
      return postJournalTransaction(client, {
        transactionType: 'refund',
        debitAccountId: purchase.credit_account_id,
        creditAccountId: purchase.debit_account_id,
        partnerId: purchase.partner_id,
        agreementId: purchase.agreement_id,
        customerId: purchase.customer_id,
        amountCents: amount,
        currencyCode: purchase.currency_code,
        idempotencyKey: normalizedIdempotencyKey,
        actorType: normalizedActorType,
        actorUserId,
        allowSuspendedAccounts: true,
        reason: normalizedReason,
        referenceType: 'oxsteed_credit_purchase',
        referenceId: String(purchase.id),
        correlationId,
        requestIp,
        description: 'OxSteed Credit refund',
        metadata: normalizedMetadata,
        bindIdempotencySemantics: administrativeRefund,
        existingTransaction: existing,
      });
    }
    const { rows: refundRows } = await client.query(
      `SELECT COALESCE(SUM(amount_cents), 0) AS refunded_cents
         FROM oxsteed_credit_transactions
        WHERE transaction_type = 'refund' AND status = 'posted'
          AND reference_type = 'oxsteed_credit_purchase' AND reference_id = $1`,
      [String(purchase.id)]
    );
    const refunded = Number(refundRows[0]?.refunded_cents || 0);
    if (refunded + amount > Number(purchase.amount_cents)) throw new AppError('Refund exceeds the original credit purchase', 409, 'credit_refund_exceeds_purchase');
    return postJournalTransaction(client, {
      transactionType: 'refund',
      debitAccountId: purchase.credit_account_id,
      creditAccountId: purchase.debit_account_id,
      partnerId: purchase.partner_id,
      agreementId: purchase.agreement_id,
      customerId: purchase.customer_id,
      amountCents: amount,
      currencyCode: purchase.currency_code,
      idempotencyKey: normalizedIdempotencyKey,
      actorType: normalizedActorType,
      actorUserId,
      allowSuspendedAccounts: true,
      reason: normalizedReason,
      referenceType: 'oxsteed_credit_purchase',
      referenceId: String(purchase.id),
      correlationId,
      requestIp,
      description: 'OxSteed Credit refund',
      metadata: normalizedMetadata,
      bindIdempotencySemantics: administrativeRefund,
    });
}

async function refundCredit({ purchaseTransactionId, amountCents, idempotencyKey, actorUserId, actorType = 'admin', reason, correlationId, requestIp, metadata = {} }) {
  return withTransaction(pool, (client) => refundCreditInTransaction(client, {
    purchaseTransactionId,
    amountCents,
    idempotencyKey,
    actorUserId,
    actorType,
    reason,
    correlationId,
    requestIp,
    metadata,
  }), 'credit_refund');
}

async function refundCreditForReferenceInTransaction(client, { referenceType, referenceId, amountCents, idempotencyKey, actorUserId, actorType = 'system', reason, correlationId, requestIp, metadata = {} }) {
  const { rows } = await client.query(
    `SELECT id
       FROM oxsteed_credit_transactions
      WHERE transaction_type = 'purchase' AND status = 'posted'
        AND reference_type = $1 AND reference_id = $2
      ORDER BY created_at DESC, id DESC
      LIMIT 1
      FOR UPDATE`,
    [normalizeString(referenceType, 80), normalizeString(referenceId, 160)]
  );
  if (!rows[0]) throw new AppError('Original credit purchase not found for this reference', 404, 'credit_purchase_not_found');
  return refundCreditInTransaction(client, {
    purchaseTransactionId: rows[0].id,
    amountCents,
    idempotencyKey,
    actorUserId,
    actorType,
    reason,
    correlationId,
    requestIp,
    metadata,
  });
}

async function listCustomerCreditTransactions(customerId, { limit = 25, offset = 0, currencyCode = CREDIT_CURRENCY, includePagination = false } = {}) {
  const pageSize = parsePageSize(limit);
  const pageOffset = parseOffset(offset);
  const currency = assertSupportedCreditCurrency(currencyCode);
  const { rows } = await pool.query(
    `SELECT t.id, t.transaction_type, t.status, t.amount_cents, t.currency_code,
            t.reference_type, t.reference_id, t.description, t.posted_at, t.created_at, t.metadata,
            CASE WHEN t.debit_account_id = a.id THEN 'debit' ELSE 'credit' END AS direction,
            CASE WHEN t.debit_account_id = a.id THEN pa.partner_id ELSE da.partner_id END AS related_partner_id,
            fr.display_name AS restaurant_name
       FROM oxsteed_credit_transactions t
       JOIN oxsteed_credit_accounts a ON (a.id = t.debit_account_id OR a.id = t.credit_account_id)
       JOIN users owner ON owner.id = a.customer_id AND owner.role IN ('customer','helper','helper_pro','broker') AND owner.is_active = TRUE AND owner.deleted_at IS NULL
       LEFT JOIN oxsteed_credit_accounts da ON da.id = t.debit_account_id
       LEFT JOIN oxsteed_credit_accounts pa ON pa.id = t.credit_account_id
       LEFT JOIN oxsteed_credit_partners p
         ON p.id = CASE WHEN t.debit_account_id = a.id THEN pa.partner_id ELSE da.partner_id END
       LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id
      WHERE t.status = 'posted'
        AND a.account_type = 'customer_wallet' AND a.customer_id = $1
        AND a.currency_code = $4
        AND t.currency_code = $4
      ORDER BY COALESCE(t.posted_at, t.created_at) DESC, t.id DESC
      LIMIT $2 OFFSET $3`,
    [customerId, pageSize + (includePagination ? 1 : 0), pageOffset, currency]
  );
  const hasMore = includePagination && rows.length > pageSize;
  const transactions = rows.slice(0, pageSize).map(formatCustomerCreditTransaction);
  if (!includePagination) return transactions;
  return {
    transactions,
    pagination: {
      limit: pageSize,
      offset: pageOffset,
      hasMore,
      nextOffset: hasMore ? pageOffset + pageSize : null,
    },
  };
}

function formatCustomerCreditTransaction(row) {
  const partnerId = row.related_partner_id === null || row.related_partner_id === undefined
    ? null
    : String(row.related_partner_id);
  const referenceType = row.reference_type || null;
  const referenceId = row.reference_id || null;
  const orderId = ['food_order', 'food_order_refund'].includes(referenceType)
    && /^\d+$/.test(String(referenceId || ''))
    ? String(referenceId)
    : null;
  // Credit redesign (D-798): activity rows say which card was used, so
  // the owner can match a spend to a card. Only the last 4 ever leaves
  // the server; the full number is never in a transaction row.
  const cardLast4 = normalizeMetadata(row.metadata).cardLast4 || null;
  return {
    id: String(row.id),
    transactionType: row.transaction_type,
    status: row.status,
    amountCents: Number(row.amount_cents || 0),
    currencyCode: normalizeCurrency(row.currency_code),
    direction: row.direction || null,
    partnerId,
    relatedPartnerId: partnerId,
    restaurantName: row.restaurant_name || null,
    description: row.description || null,
    referenceType,
    referenceId,
    orderId,
    cardLast4,
    postedAt: row.posted_at || row.created_at || null,
    createdAt: row.created_at || null,
    balanceAfterCents: row.balance_after_cents === null || row.balance_after_cents === undefined
      ? null
      : Number(row.balance_after_cents),
  };
}

function formatCustomerStatementTransaction(row) {
  const transaction = formatCustomerCreditTransaction(row);
  delete transaction.relatedPartnerId;
  delete transaction.createdAt;
  return transaction;
}

async function getCustomerCreditStatement(customerId, { from, to, limit = 100, offset = 0, maxRows = 100, currencyCode = CREDIT_CURRENCY, requireActiveOwner = true } = {}) {
  const period = statementPeriod(from, to);
  const pageSize = parseStatementPageSize(limit, Math.min(Number(maxRows) || 100, MAX_STATEMENT_EXPORT_ROWS));
  const pageOffset = parseOffset(offset);
  const currency = assertSupportedCreditCurrency(currencyCode);
  const { rows } = await pool.query(
    `WITH customer_account AS (
       SELECT a.id, a.currency_code
         FROM oxsteed_credit_accounts a
         JOIN users owner ON owner.id = a.customer_id AND owner.role IN ('customer','helper','helper_pro','broker') AND owner.deleted_at IS NULL${requireActiveOwner ? ' AND owner.is_active = TRUE' : ''}
        WHERE a.account_type = 'customer_wallet' AND a.customer_id = $1 AND a.currency_code = $6
        LIMIT 1
     ), filtered_transactions AS (
       SELECT t.*, ca.id AS customer_account_id,
              CASE WHEN t.debit_account_id = ca.id THEN 'debit' ELSE 'credit' END AS direction,
              CASE WHEN t.debit_account_id = ca.id THEN credit_account.partner_id ELSE debit_account.partner_id END AS related_partner_id,
              fr.display_name AS restaurant_name,
              customer_entry.balance_after_cents AS balance_after_cents
         FROM oxsteed_credit_transactions t
         JOIN customer_account ca ON (ca.id = t.debit_account_id OR ca.id = t.credit_account_id)
         LEFT JOIN oxsteed_credit_transaction_entries customer_entry
           ON customer_entry.transaction_id = t.id AND customer_entry.account_id = ca.id
         LEFT JOIN oxsteed_credit_accounts debit_account ON debit_account.id = t.debit_account_id
         LEFT JOIN oxsteed_credit_accounts credit_account ON credit_account.id = t.credit_account_id
         LEFT JOIN oxsteed_credit_partners partner
           ON partner.id = CASE WHEN t.debit_account_id = ca.id THEN credit_account.partner_id ELSE debit_account.partner_id END
         LEFT JOIN food_restaurants fr ON fr.id = partner.restaurant_id
        WHERE t.status = 'posted'
          AND t.currency_code = $6
          AND COALESCE(t.posted_at, t.created_at) >= $2::date
          AND COALESCE(t.posted_at, t.created_at) < ($3::date + INTERVAL '1 day')
     ), period_transactions AS (
       SELECT * FROM filtered_transactions
        ORDER BY COALESCE(posted_at, created_at) DESC, id DESC
        LIMIT $4 OFFSET $5
     ), account_balances AS (
       SELECT ca.id,
              COALESCE((
                SELECT e.balance_after_cents
                  FROM oxsteed_credit_transaction_entries e
                  JOIN oxsteed_credit_transactions t ON t.id = e.transaction_id
                 WHERE e.account_id = ca.id AND t.status = 'posted' AND t.currency_code = $6
                   AND COALESCE(t.posted_at, t.created_at) < $2::date
                 ORDER BY COALESCE(t.posted_at, t.created_at) DESC, e.id DESC
                 LIMIT 1
              ), 0) AS opening_balance_cents,
              COALESCE((
                SELECT e.balance_after_cents
                  FROM oxsteed_credit_transaction_entries e
                  JOIN oxsteed_credit_transactions t ON t.id = e.transaction_id
                 WHERE e.account_id = ca.id AND t.status = 'posted' AND t.currency_code = $6
                   AND COALESCE(t.posted_at, t.created_at) < ($3::date + INTERVAL '1 day')
                 ORDER BY COALESCE(t.posted_at, t.created_at) DESC, e.id DESC
                 LIMIT 1
              ), 0) AS closing_balance_cents
         FROM customer_account ca
     ), totals AS (
       SELECT
         COUNT(*)::integer AS transaction_count,
         COALESCE(SUM(amount_cents) FILTER (WHERE direction = 'credit'), 0) AS total_credits_cents,
         COALESCE(SUM(amount_cents) FILTER (WHERE direction = 'debit'), 0) AS total_debits_cents
         FROM filtered_transactions
     )
     SELECT
       COALESCE((SELECT currency_code FROM customer_account), $6) AS currency_code,
       COALESCE((SELECT id FROM customer_account), NULL) AS account_id,
       (SELECT opening_balance_cents FROM account_balances) AS opening_balance_cents,
       (SELECT closing_balance_cents FROM account_balances) AS closing_balance_cents,
       (SELECT transaction_count FROM totals) AS transaction_count,
       (SELECT total_credits_cents FROM totals) AS total_credits_cents,
       (SELECT total_debits_cents FROM totals) AS total_debits_cents,
       COALESCE((SELECT json_agg(period_transactions ORDER BY COALESCE(posted_at, created_at) DESC, id DESC) FROM period_transactions), '[]'::json) AS transactions`,
    [customerId, period.from, period.to, pageSize, pageOffset, currency]
  );
  const row = rows[0] || {};
  const openingBalanceCents = Number(row.opening_balance_cents || 0);
  const closingBalanceCents = Number(row.closing_balance_cents || 0);
  const totalCreditsCents = Number(row.total_credits_cents || 0);
  const totalDebitsCents = Number(row.total_debits_cents || 0);
  const rawTransactions = Array.isArray(row.transactions) ? row.transactions : [];
  return {
    accountId: row.account_id === null || row.account_id === undefined ? null : String(row.account_id),
    currencyCode: normalizeCurrency(row.currency_code),
    period,
    openingBalanceCents,
    closingBalanceCents,
    totalCreditsCents,
    totalDebitsCents,
    netChangeCents: totalCreditsCents - totalDebitsCents,
    transactionCount: Number(row.transaction_count || 0),
    offset: pageOffset,
    limit: pageSize,
    hasMore: pageOffset + rawTransactions.length < Number(row.transaction_count || 0),
    transactions: rawTransactions.map(formatCustomerStatementTransaction),
  };
}

// Monthly statement archive: the calendar months that contain posted
// activity for the customer's wallet, newest first. Each month can be
// rendered or downloaded through the regular statement endpoints by
// passing the returned from/to dates. No charter-bank rails involved:
// this is a read over the customer's own ledger.
async function getCustomerCreditStatementPeriods(customerId, { currencyCode = CREDIT_CURRENCY } = {}) {
  const currency = assertSupportedCreditCurrency(currencyCode);
  const { rows } = await pool.query(
    `WITH customer_account AS (
       SELECT a.id
         FROM oxsteed_credit_accounts a
        WHERE a.account_type = 'customer_wallet' AND a.customer_id = $1 AND a.currency_code = $2
        LIMIT 1
     )
     SELECT date_trunc('month', COALESCE(t.posted_at, t.created_at))::date AS month,
            COUNT(*)::integer AS transaction_count
       FROM oxsteed_credit_transactions t
       JOIN customer_account ca ON (ca.id = t.debit_account_id OR ca.id = t.credit_account_id)
      WHERE t.status = 'posted' AND t.currency_code = $2
      GROUP BY 1
      ORDER BY 1 DESC
      LIMIT 36`,
    [customerId, currency]
  );
  return rows.map((row) => {
    const monthDate = new Date(row.month);
    const year = monthDate.getUTCFullYear();
    const month = monthDate.getUTCMonth() + 1;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const pad = (value) => String(value).padStart(2, '0');
    return {
      year,
      month,
      from: `${year}-${pad(month)}-01`,
      to: `${year}-${pad(month)}-${pad(lastDay)}`,
      transactionCount: Number(row.transaction_count || 0),
    };
  });
}

// P2-5-F05: resolve the latest issued monthly statement document for an
// OxSteed Credit customer wallet. Returns the frozen original's period and
// closing balance, or the latest amendment revision's closing balance when
// published versions exist. Null when no document was issued yet.
async function getIssuedLastStatement(customerId, accountId, currency) {
  if (!accountId) return null;
  const { rows: docRows } = await pool.query(
    `SELECT id, period_from, period_to, document
       FROM credit_statement_documents
      WHERE customer_id = $1 AND product = 'oxsteed'
        AND account_id = $2 AND currency_code = $3
      ORDER BY period_to DESC, generated_at DESC
      LIMIT 1`,
    [customerId, accountId, currency]
  );
  const doc = docRows[0];
  if (!doc) return null;
  const { rows: versionRows } = await pool.query(
    `SELECT revised_closing_minor
       FROM statement_amendment_versions
      WHERE original_document_id = $1
      ORDER BY revision_number DESC
      LIMIT 1`,
    [doc.id]
  );
  const payload = doc.document || {};
  const formatDate = (value) => (value instanceof Date
    ? value.toISOString().slice(0, 10) : String(value).slice(0, 10));
  return {
    from: formatDate(doc.period_from),
    to: formatDate(doc.period_to),
    balanceCents: versionRows.length
      ? Number(versionRows[0].revised_closing_minor || 0)
      : Number(payload.closingBalanceCents || 0),
    documentId: doc.id,
    amended: versionRows.length > 0,
  };
}

// Account-details depth for the Wallet overview: last closed statement,
// pending and last deposits (top-ups), and pending withdrawals. All reads
// over the customer's own records.
async function getCustomerCreditAccountDetails(customerId, { currencyCode = null } = {}) {
  const currency = await resolveCustomerReadCurrency(customerId, currencyCode);
  const { rows: accountRows } = await pool.query(
    `SELECT id, account_number
       FROM oxsteed_credit_accounts
      WHERE account_type = 'customer_wallet' AND customer_id = $1 AND currency_code = $2
      LIMIT 1`,
    [customerId, currency]
  );
  const account = accountRows[0] || null;
  const preMintAccountNumber = account?.account_number || null;
  const { rows: preMintMemberCodeRows } = await pool.query(
    'SELECT member_code FROM oxsteed_credit_member_codes WHERE customer_id = $1',
    [customerId],
  );
  const preMintMemberCode = preMintMemberCodeRows[0]?.member_code || null;

  const { rows: holderRows } = await pool.query(
    `SELECT first_name, last_name FROM users WHERE id = $1 LIMIT 1`,
    [customerId],
  );
  const accountHolderName = [holderRows[0]?.first_name, holderRows[0]?.last_name].filter(Boolean).join(' ').trim() || null;

  const now = new Date();
  const lastMonthLastDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
  const lastMonthYear = lastMonthLastDay.getUTCFullYear();
  const lastMonth = lastMonthLastDay.getUTCMonth() + 1;
  const pad = (value) => String(value).padStart(2, '0');
  const lastStatementFrom = `${lastMonthYear}-${pad(lastMonth)}-01`;
  const lastStatementTo = `${lastMonthYear}-${pad(lastMonth)}-${pad(lastMonthLastDay.getUTCDate())}`;

  // P2-5-F05: the "last statement" fields describe the issued monthly
  // document, not a live journal computation. Prefer the latest issued
  // original for this account; when it carries published amendment versions,
  // the latest revision's closing balance is the authoritative figure.
  // Falls back to the live computation only when no document was issued yet
  // (or the archive tables are unavailable); the wallet must keep working.
  const issuedStatement = await getIssuedLastStatement(customerId, account?.id || null, currency)
    .catch((error) => {
      logger.warn('Falling back to live last-statement computation', {
        customerId, currency, error: error?.message,
      });
      return null;
    });

  const [balanceRow, pendingDepositsRow, lastDepositRow, pendingWithdrawalsRow] = await Promise.all([
    account ? pool.query(
      `SELECT e.balance_after_cents
         FROM oxsteed_credit_transaction_entries e
         JOIN oxsteed_credit_transactions t ON t.id = e.transaction_id
        WHERE e.account_id = $1 AND t.status = 'posted' AND t.currency_code = $2
          AND COALESCE(t.posted_at, t.created_at) < ($3::date + INTERVAL '1 day')
        ORDER BY COALESCE(t.posted_at, t.created_at) DESC, e.id DESC
        LIMIT 1`,
      [account.id, currency, lastStatementTo]
    ).then(({ rows: entryRows }) => entryRows[0] || null) : null,
    pool.query(
      `SELECT COALESCE(SUM(amount_cents), 0)::bigint AS total_cents,
              COUNT(*)::integer AS deposit_count
         FROM oxsteed_credit_topups
        WHERE customer_id = $1 AND currency_code = $2 AND status = 'pending'`,
      [customerId, currency]
    ).then(({ rows: topupRows }) => topupRows[0] || {}),
    pool.query(
      `SELECT amount_cents, created_at
         FROM oxsteed_credit_topups
        WHERE customer_id = $1 AND currency_code = $2 AND status = 'completed'
        ORDER BY created_at DESC
        LIMIT 1`,
      [customerId, currency]
    ).then(({ rows: topupRows }) => topupRows[0] || null),
    pool.query(
      `SELECT COALESCE(SUM(amount_cents), 0)::bigint AS total_cents,
              COUNT(*)::integer AS withdrawal_count
         FROM oxsteed_credit_withdrawals
        WHERE customer_id = $1 AND currency_code = $2
          AND status IN ('requested', 'approved', 'processing')`,
      [customerId, currency]
    ).then(({ rows: withdrawalRows }) => withdrawalRows[0] || {}),
  ]);

  // Credit redesign (D-795/D-796): bank-like account identity. The
  // account number is one per currency account; the member code is one
  // per customer and replaces any routing number (never 9 digits).
  const accountNumber = account ? await getOrCreateAccountNumber(account.id) : null;
  const memberCode = await getOrCreateMemberCode(customerId);

  // C8 (D-1023, P2-6): the account-details GET lazily mints the account
  // number and member code on first read. The mint is intentional, but
  // until now it left no audit event. Write one per minted identifier;
  // a failed audit write must never fail the read itself.
  try {
    if (account && !preMintAccountNumber && accountNumber) {
      await pool.query(
        `INSERT INTO oxsteed_credit_audit_events
           (action_type, actor_user_id, customer_id, resource_type, resource_id, after_state)
         VALUES ('credit.account_number.issued', $1, $1, 'credit_account', $2, $3::jsonb)`,
        [customerId, String(account.id), JSON.stringify({ accountNumber })],
      );
    }
    if (memberCode && !preMintMemberCode) {
      await pool.query(
        `INSERT INTO oxsteed_credit_audit_events
           (action_type, actor_user_id, customer_id, resource_type, resource_id, after_state)
         VALUES ('credit.member_code.issued', $1, $1, 'credit_member_code', $2, $3::jsonb)`,
        [customerId, String(customerId), JSON.stringify({ memberCode })],
      );
    }
  } catch (error) {
    logger.warn('Credit identifier mint audit failed', { customerId, error: error?.message });
  }

  return {
    currencyCode: currency,
    accountId: account?.id ? String(account.id) : null,
    lastStatement: issuedStatement || (balanceRow
      ? {
          from: lastStatementFrom,
          to: lastStatementTo,
          balanceCents: Number(balanceRow.balance_after_cents || 0),
        }
      : null),
    pendingDeposits: {
      totalCents: Number(pendingDepositsRow.total_cents || 0),
      count: Number(pendingDepositsRow.deposit_count || 0),
    },
    lastDeposit: lastDepositRow
      ? {
          amountCents: Number(lastDepositRow.amount_cents || 0),
          createdAt: lastDepositRow.created_at,
        }
      : null,
    pendingWithdrawals: {
      totalCents: Number(pendingWithdrawalsRow.total_cents || 0),
      count: Number(pendingWithdrawalsRow.withdrawal_count || 0),
    },
    accountNumber,
    memberCode,
    accountHolderName,
  };

}

// Credit redesign (D-795/D-796): bank-like account identity.
//
// Account number: 10 digits, '8' (the OxSteed account prefix) + 8 random
// digits + a Luhn check digit. Member code: 8 digits, first digit 1-9.
// Neither is ever 9 digits, and neither is ever called a routing number.
// Both are minted lazily on first read with a unique-index retry, so no
// deploy-time backfill is needed and concurrent first reads converge on
// one stored value.
function luhnCheckDigit(digits) {
  const normalized = String(digits || '').replace(/\D/g, '');
  if (!normalized) throw new AppError('Luhn check digit requires digits', 400, 'credit_luhn_digits_required');
  let sum = 0;
  // The check digit doubles every second digit from the right of the
  // payload (the payload becomes the odd positions once the check digit
  // is appended), matching the standard Luhn validation below.
  for (let index = normalized.length - 1, position = 1; index >= 0; index -= 1, position += 1) {
    let digit = Number(normalized[index]);
    if (position % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return String((10 - (sum % 10)) % 10);
}

function isValidLuhn(number) {
  const normalized = String(number || '').replace(/\D/g, '');
  if (normalized.length < 2) return false;
  return luhnCheckDigit(normalized.slice(0, -1)) === normalized.slice(-1);
}

function generateAccountNumber() {
  let body = '8';
  for (let index = 0; index < 8; index += 1) body += String(crypto.randomInt(0, 10));
  return body + luhnCheckDigit(body);
}

function generateMemberCode() {
  let code = String(crypto.randomInt(1, 10));
  for (let index = 0; index < 7; index += 1) code += String(crypto.randomInt(0, 10));
  return code;
}

async function getOrCreateAccountNumber(accountId) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { rows: existingRows } = await pool.query(
      'SELECT account_number FROM oxsteed_credit_accounts WHERE id = $1',
      [accountId],
    );
    if (existingRows[0]?.account_number) return existingRows[0].account_number;
    const candidate = generateAccountNumber();
    try {
      const { rows } = await pool.query(
        `UPDATE oxsteed_credit_accounts SET account_number = $2
          WHERE id = $1 AND account_number IS NULL RETURNING account_number`,
        [accountId, candidate],
      );
      if (rows[0]?.account_number) return rows[0].account_number;
    } catch (error) {
      // A concurrent first read minted a different number (unique index):
      // re-read the winner instead of surfacing a raw unique violation.
      if (error?.code !== '23505') throw error;
    }
  }
  throw new AppError('Account number could not be issued', 503, 'credit_account_number_unavailable');
}

async function getOrCreateMemberCode(customerId) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { rows: existingRows } = await pool.query(
      'SELECT member_code FROM oxsteed_credit_member_codes WHERE customer_id = $1',
      [customerId],
    );
    if (existingRows[0]?.member_code) return existingRows[0].member_code;
    const candidate = generateMemberCode();
    try {
      const { rows } = await pool.query(
        `INSERT INTO oxsteed_credit_member_codes (customer_id, member_code)
         VALUES ($1, $2) ON CONFLICT (customer_id) DO NOTHING RETURNING member_code`,
        [customerId, candidate],
      );
      if (rows[0]?.member_code) return rows[0].member_code;
    } catch (error) {
      // A concurrent first read minted a different code (unique index):
      // re-read the winner instead of surfacing a raw unique violation.
      if (error?.code !== '23505') throw error;
    }
  }
  throw new AppError('Member code could not be issued', 503, 'credit_member_code_unavailable');
}

// C8 (D-1023, P2-5): server-generated Credit artifacts (the account
// letter, the statement CSV) were hardcoded English. The app's axios
// client sends Accept-Language with the user's chosen locale on every
// request, so the artifact is rendered in that locale; anything outside
// the five shipped locales falls back to English, like the client.
const CREDIT_SHIPPED_LOCALES = ['en', 'es', 'fr', 'ht', 'ar'];
const CREDIT_LOCALE_TAGS = { en: 'en-US', es: 'es-ES', fr: 'fr-FR', ht: 'ht-HT', ar: 'ar-EG' };
function creditLocaleFromHeader(header) {
  const tag = String(header || '').split(',')[0].trim().split(';')[0].trim().toLowerCase();
  const primary = tag.split('-')[0].split('_')[0];
  return CREDIT_SHIPPED_LOCALES.includes(primary) ? primary : 'en';
}
const CREDIT_ACCOUNT_LETTER_COPY = {
  en: {
    title: 'OxSteed Credit \u2014 Account Letter',
    holder: 'Account holder: ',
    accountNumber: 'Account number: ',
    memberCode: 'OxSteed member code: ',
    currency: 'Currency: ',
    issued: 'Issued: ',
    disclaimer: [
      'Accepted at OxSteed partners only. This letter confirms the account',
      'details above for OxSteed Credit; it is not a bank account and the',
      'member code is not a bank routing number.',
    ],
  },
  es: {
    title: 'OxSteed Credit \u2014 Carta de cuenta',
    holder: 'Titular de la cuenta: ',
    accountNumber: 'N\u00famero de cuenta: ',
    memberCode: 'C\u00f3digo de miembro de OxSteed: ',
    currency: 'Moneda: ',
    issued: 'Emitida: ',
    disclaimer: [
      'Aceptada solo en los socios de OxSteed. Esta carta confirma los datos',
      'de la cuenta anteriores de OxSteed Credit; no es una cuenta bancaria y el',
      'c\u00f3digo de miembro no es un n\u00famero de ruta bancaria.',
    ],
  },
  fr: {
    title: 'OxSteed Credit \u2014 Lettre de compte',
    holder: 'Titulaire du compte : ',
    accountNumber: 'Num\u00e9ro de compte : ',
    memberCode: 'Code membre OxSteed : ',
    currency: 'Devise : ',
    issued: '\u00c9mise : ',
    disclaimer: [
      'Accept\u00e9e uniquement chez les partenaires OxSteed. Cette lettre confirme les',
      'coordonn\u00e9es ci-dessus pour OxSteed Credit ; ce n\u2019est pas un compte bancaire et le',
      'code membre n\u2019est pas un num\u00e9ro d\u2019acheminement bancaire.',
    ],
  },
  ht: {
    title: 'OxSteed Credit \u2014 L\u00e8t kont',
    holder: 'Titil\u00e8 kont lan: ',
    accountNumber: 'Nimewo kont: ',
    memberCode: 'K\u00f2d manm OxSteed: ',
    currency: 'Lajan: ',
    issued: 'Em\u00e8t: ',
    disclaimer: [
      'Aksepte s\u00e8lman nan patn\u00e8 OxSteed yo. L\u00e8t sa a konfime enf\u00f2masyon',
      'kont ki anwo yo pou OxSteed Credit; se pa yon kont labank epi',
      'k\u00f2d manm nan pa yon nimewo wout labank.',
    ],
  },
  ar: {
    title: 'OxSteed Credit \u2014 \u062e\u0637\u0627\u0628 \u0627\u0644\u062d\u0633\u0627\u0628',
    holder: '\u0635\u0627\u062d\u0628 \u0627\u0644\u062d\u0633\u0627\u0628: ',
    accountNumber: '\u0631\u0642\u0645 \u0627\u0644\u062d\u0633\u0627\u0628: ',
    memberCode: '\u0631\u0645\u0632 \u0639\u0636\u0648 OxSteed: ',
    currency: '\u0627\u0644\u0639\u0645\u0644\u0629: ',
    issued: '\u062a\u0627\u0631\u064a\u062e \u0627\u0644\u0625\u0635\u062f\u0627\u0631: ',
    disclaimer: [
      '\u0645\u0642\u0628\u0648\u0644 \u0644\u062f\u0649 \u0634\u0631\u0643\u0627\u0621 OxSteed \u0641\u0642\u0637. \u064a\u0624\u0643\u062f \u0647\u0630\u0627 \u0627\u0644\u062e\u0637\u0627\u0628 \u0628\u064a\u0627\u0646\u0627\u062a',
      '\u0627\u0644\u062d\u0633\u0627\u0628 \u0623\u0639\u0644\u0627\u0647 \u0627\u0644\u062e\u0627\u0635\u0629 \u0628\u0640 OxSteed Credit\u061b \u0648\u0647\u0648 \u0644\u064a\u0633 \u062d\u0633\u0627\u0628\u0627\u064b \u0645\u0635\u0631\u0641\u064a\u0627\u064b',
      '\u0648\u0631\u0645\u0632 \u0627\u0644\u0639\u0636\u0648 \u0644\u064a\u0633 \u0631\u0642\u0645 \u062a\u0648\u062c\u064a\u0647 \u0645\u0635\u0631\u0641\u064a.',
    ],
  },
};
const CREDIT_STATEMENT_CSV_HEADERS = {
  en: ['Date', 'Transaction ID', 'Type', 'Description', 'Restaurant', 'Order ID', 'Direction', 'Amount (cents)', 'Currency', 'Balance after (cents)', 'Reference'],
  es: ['Fecha', 'ID de transacci\u00f3n', 'Tipo', 'Descripci\u00f3n', 'Restaurante', 'ID de pedido', 'Direcci\u00f3n', 'Importe (centavos)', 'Moneda', 'Saldo despu\u00e9s (centavos)', 'Referencia'],
  fr: ['Date', 'ID de transaction', 'Type', 'Description', 'Restaurant', 'ID de commande', 'Direction', 'Montant (centimes)', 'Devise', 'Solde apr\u00e8s (centimes)', 'R\u00e9f\u00e9rence'],
  ht: ['Dat', 'ID tranzaksyon', 'Tip', 'Deskripsyon', 'Restoran', 'ID k\u00f2mand', 'Direksyon', 'Montan (santim)', 'Lajan', 'Balans apre (santim)', 'Referans'],
  ar: ['\u0627\u0644\u062a\u0627\u0631\u064a\u062e', '\u0645\u0639\u0631\u0651\u0641 \u0627\u0644\u0645\u0639\u0627\u0645\u0644\u0629', '\u0627\u0644\u0646\u0648\u0639', '\u0627\u0644\u0648\u0635\u0641', '\u0627\u0644\u0645\u0637\u0639\u0645', '\u0645\u0639\u0631\u0651\u0641 \u0627\u0644\u0637\u0644\u0628', '\u0627\u0644\u0627\u062a\u062c\u0627\u0647', '\u0627\u0644\u0645\u0628\u0644\u063a (\u0633\u0646\u062a)', '\u0627\u0644\u0639\u0645\u0644\u0629', '\u0627\u0644\u0631\u0635\u064a\u062f \u0628\u0639\u062f (\u0633\u0646\u062a)', '\u0627\u0644\u0645\u0631\u062c\u0639'],
};
// Pure builder for the letter body, unit-tested without a DB.
function buildAccountLetterLines(details, issuedAt, locale = 'en') {
  const copy = CREDIT_ACCOUNT_LETTER_COPY[locale] || CREDIT_ACCOUNT_LETTER_COPY.en;
  const issued = new Intl.DateTimeFormat(CREDIT_LOCALE_TAGS[locale] || 'en-US', { dateStyle: 'medium' }).format(new Date(issuedAt));
  return [
    copy.title,
    '',
    `${copy.holder}${details.accountHolderName || 'OxSteed Credit customer'}`,
    `${copy.accountNumber}${details.accountNumber || '\u2014'}`,
    `${copy.memberCode}${details.memberCode || '\u2014'}`,
    `${copy.currency}${details.currencyCode}`,
    `${copy.issued}${issued}`,
    '',
    ...copy.disclaimer,
  ];
}

// Credit redesign (D-797): the downloadable account letter (name, account
// number, member code, currency). The letter moves no money; the caller
// proves a fresh step-up challenge first, and the download is audit-logged.
async function issueAccountLetter({ customerId, currencyCode = CREDIT_CURRENCY, challengeId, code, correlationId, requestIp, locale } = {}) {
  const { verifyStepupChallenge } = require('./stepupChallengeService');
  // A nominal 1-cent binding: the challenge service requires a positive
  // amount, and the letter itself moves no money.
  await verifyStepupChallenge({
    challengeId,
    actorUserId: customerId,
    actionType: 'account_letter',
    code,
    expectedAmountCents: 1,
  });
  const details = await getCustomerCreditAccountDetails(customerId, { currencyCode });
  const issuedAt = new Date().toISOString();
  const letterLocale = CREDIT_SHIPPED_LOCALES.includes(locale) ? locale : 'en';
  await pool.query(
    `INSERT INTO oxsteed_credit_audit_events
       (action_type, actor_user_id, customer_id, resource_type, resource_id, correlation_id, request_ip, after_state)
     VALUES ('credit.account_letter.downloaded', $1, $1, 'credit_account', $2, $3, $4, $5::jsonb)`,
    [customerId, String(details.accountId || ''), correlationId || null, requestIp || null,
      JSON.stringify({ currencyCode: details.currencyCode, accountNumber: details.accountNumber, memberCode: details.memberCode })],
  );
  const lines = buildAccountLetterLines(details, issuedAt, letterLocale);
  return { filename: `oxsteed-credit-account-letter-${details.currencyCode}.txt`, text: `${lines.join('\n')}\n`, issuedAt, details };
}

// Credit redesign (D-798): resolve a transfer recipient by the account
// number or the card number, so the Send drawer accepts more than a
// pasted customer UUID. Both paths apply the same recipient checks as the
// UUID lookup: an active customer who is not deleted. The display name
// is returned; no email address ever leaves the server.
async function resolveTransferRecipientByAccountNumber(accountNumber) {
  const normalized = String(accountNumber || '').replace(/[\s-]/g, '');
  if (!/^\d{10}$/.test(normalized)) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.first_name, u.last_name
       FROM oxsteed_credit_accounts a
       JOIN users u ON u.id = a.customer_id
      WHERE a.account_type = 'customer_wallet' AND a.account_number = $1
        AND u.role IN ('customer','helper','helper_pro','broker') AND u.is_active = TRUE AND u.deleted_at IS NULL
      LIMIT 1`,
    [normalized],
  );
  if (!rows[0]) return null;
  const displayName = [rows[0].first_name, rows[0].last_name].filter(Boolean).join(' ').trim();
  return { customerId: String(rows[0].id), displayName: displayName || null };
}

// Email-audit batch A4 (D-1003): resolve a transfer recipient by 8-digit
// member code, the identifier the Send hint already tells users to ask
// for. Same shape as the account/card resolvers: display name only, only
// for active customer accounts; an unresolvable code reads as the same
// 404 as any other identifier, never a guessed recipient.
async function resolveTransferRecipientByMemberCode(memberCode) {
  const normalized = String(memberCode || '').replace(/[\s-]/g, '');
  if (!/^\d{8}$/.test(normalized)) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.first_name, u.last_name
       FROM oxsteed_credit_member_codes m
       JOIN users u ON u.id = m.customer_id
      WHERE m.member_code = $1
        AND u.role IN ('customer','helper','helper_pro','broker') AND u.is_active = TRUE AND u.deleted_at IS NULL
      LIMIT 1`,
    [normalized],
  );
  if (!rows[0]) return null;
  const displayName = [rows[0].first_name, rows[0].last_name].filter(Boolean).join(' ').trim();
  return { customerId: String(rows[0].id), displayName: displayName || null };
}

async function resolveTransferRecipientByCardNumber(cardNumber) {
  const normalized = String(cardNumber || '').replace(/[\s-]/g, '');
  if (!/^\d{16}$/.test(normalized)) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.first_name, u.last_name
       FROM oxsteed_credit_cards c
       JOIN users u ON u.id = c.customer_id
      WHERE c.credential_hash = $1
        AND u.role IN ('customer','helper','helper_pro','broker') AND u.is_active = TRUE AND u.deleted_at IS NULL
      LIMIT 1`,
    [crypto.createHash('sha256').update(normalized).digest('hex')],
  );
  if (!rows[0]) return null;
  const displayName = [rows[0].first_name, rows[0].last_name].filter(Boolean).join(' ').trim();
  return { customerId: String(rows[0].id), displayName: displayName || null };
}

// F-15: the shared hardened helper.
const csvCell = require('../utils/csv').csvQuotedCell;

function customerCreditStatementCsv(statement, { locale } = {}) {
  const headers = CREDIT_STATEMENT_CSV_HEADERS[locale] || CREDIT_STATEMENT_CSV_HEADERS.en;
  const lines = [headers.map(csvCell).join(',')];
  for (const transaction of statement.transactions) {
    lines.push([
      transaction.postedAt,
      transaction.id,
      transaction.transactionType,
      transaction.description,
      transaction.restaurantName,
      transaction.orderId,
      transaction.direction,
      transaction.amountCents,
      transaction.currencyCode,
      transaction.balanceAfterCents === null || transaction.balanceAfterCents === undefined ? '' : transaction.balanceAfterCents,
      transaction.referenceType && transaction.referenceId ? `${transaction.referenceType}:${transaction.referenceId}` : '',
    ].map(csvCell).join(','));
  }
  return `\ufeff${lines.join('\r\n')}\r\n`;
}

// Group 13 Slice 4b (659): reversal explanation on the customer
// transaction detail. The ledger already carries what explains a reversal —
// the stored `reason` column (migrations 468/487; required on settlement
// reversals, generated on payout reversals) and the posting metadata — so
// no new stored reason field is added. The original transaction is resolved
// from the same existing data and is only exposed when the caller can open
// it (it touches their own wallet): the three labeled reversal types
// reverse partner/treasury legs whose originals live outside the customer
// wallet, so their link resolves to null rather than a dead link, while a
// `refund` — the reversal a customer actually sees — resolves to the
// `purchase` its reference names (migration 476: the reference carries the
// purchase transaction id; pre-476 rows may carry the order id instead).
const REVERSAL_TRANSACTION_TYPES = Object.freeze([
  'settlement_reversal',
  'sub_bank_load_reversal',
  'sub_bank_payout_reversal',
  'cash_out_reversal',
]);
const UUID_PATTERN = /^[0-9a-fA-F-]{36}$/;

function storedReversalReason(row) {
  const reason = typeof row.reason === 'string' ? row.reason.trim() : '';
  if (!reason || reason === LEGACY_CREDIT_REASON) return null;
  return reason;
}

function derivedReversalReasonCode(row) {
  const metadata = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
  if (row.transaction_type === 'sub_bank_load_reversal') {
    if (metadata.foodWalletReferenceType === 'credit_derisk') return 'derisk';
    if (metadata.foodWalletReferenceType === 'credit_refund') return 'refund';
    return 'load_reversal';
  }
  if (row.transaction_type === 'sub_bank_payout_reversal') return 'payout_reversed';
  if (row.transaction_type === 'settlement_reversal') return 'settlement';
  if (row.transaction_type === 'cash_out_reversal') return 'cash_out_reversal';
  if (row.transaction_type === 'refund') return 'purchase_refund';
  return null;
}

async function resolveReversalOriginalTransactionId({ row, customerId, currency }) {
  const referenceId = typeof row.reference_id === 'string' ? row.reference_id.trim() : '';
  // A refund reverses the purchase its reference names. Current postings
  // (migration 476, refundCreditInTransaction) carry the purchase
  // transaction id in the reference (reference_type
  // 'oxsteed_credit_purchase'); pre-476 rows may instead carry the order
  // id (reference_type 'food_order_refund'), resolved to the purchase for
  // that order. Either way the link is exposed only when the original
  // touches the caller's own wallet.
  let candidateId = null;
  if (row.transaction_type === 'refund' && referenceId) {
    if (row.reference_type === 'oxsteed_credit_purchase' && UUID_PATTERN.test(referenceId)) {
      candidateId = referenceId;
    } else if (row.reference_type === 'food_order_refund') {
      const { rows } = await pool.query(
        `SELECT t.id
           FROM oxsteed_credit_transactions t
           JOIN oxsteed_credit_accounts a ON (a.id = t.debit_account_id OR a.id = t.credit_account_id)
          WHERE t.transaction_type = 'purchase' AND t.reference_type = 'food_order'
            AND t.reference_id = $1 AND t.status = 'posted'
            AND a.account_type = 'customer_wallet' AND a.customer_id = $2
            AND a.currency_code = $3 AND t.currency_code = $3
          ORDER BY t.posted_at DESC NULLS LAST, t.created_at DESC
          LIMIT 1`,
        [referenceId, customerId, currency]
      );
      candidateId = rows[0] ? String(rows[0].id) : null;
    }
    if (candidateId) {
      return isCustomerTransaction(candidateId, customerId, currency) ? candidateId : null;
    }
    return null;
  }
  // Settlement reversals carry the original settlement journal id in
  // metadata; sub-bank payout reversals carry the payout id, whose
  // original is the sub_bank_payout for that payout. A cash-out
  // reversal carries the original cash-out's journal id in its
  // reference (reference_type 'credit_kiosk_cash_out_reversal'); the
  // original debits the caller's own wallet, so the ownership check
  // below passes for that customer and nobody else. Either way the link
  // is exposed only when the original touches the caller's own wallet.
  const metadata = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
  if (row.transaction_type === 'cash_out_reversal'
    && row.reference_type === 'credit_kiosk_cash_out_reversal'
    && UUID_PATTERN.test(referenceId)) {
    candidateId = referenceId;
  } else if (row.transaction_type === 'settlement_reversal'
    && typeof metadata.originalTransactionId === 'string'
    && UUID_PATTERN.test(metadata.originalTransactionId)) {
    candidateId = metadata.originalTransactionId;
  } else if (row.transaction_type === 'sub_bank_payout_reversal'
    && typeof metadata.payout_id === 'string' && metadata.payout_id.trim()) {
    const { rows } = await pool.query(
      `SELECT t.id
         FROM oxsteed_credit_transactions t
        WHERE t.transaction_type = 'sub_bank_payout' AND t.reference_type = 'restaurant_payout'
          AND t.reference_id = $1 AND t.status = 'posted'
        ORDER BY t.posted_at DESC NULLS LAST, t.created_at DESC
        LIMIT 1`,
      [metadata.payout_id.trim()]
    );
    candidateId = rows[0] ? String(rows[0].id) : null;
  }
  if (!candidateId) return null;
  return isCustomerTransaction(candidateId, customerId, currency) ? candidateId : null;
}

// A transaction is linkable for this customer only when the customer can
// open it: it touches their own wallet, in the same currency, posted.
async function isCustomerTransaction(transactionId, customerId, currency) {
  const { rows } = await pool.query(
    `SELECT t.id
       FROM oxsteed_credit_transactions t
       JOIN oxsteed_credit_accounts a ON (a.id = t.debit_account_id OR a.id = t.credit_account_id)
      WHERE t.id = $1 AND t.status = 'posted'
        AND a.account_type = 'customer_wallet' AND a.customer_id = $2
        AND a.currency_code = $3 AND t.currency_code = $3
      LIMIT 1`,
    [transactionId, customerId, currency]
  );
  return Boolean(rows[0]);
}

async function describeCustomerCreditReversal({ row, customerId, currency }) {
  const isReversal = REVERSAL_TRANSACTION_TYPES.includes(row.transaction_type)
    || row.transaction_type === 'refund';
  if (!isReversal) {
    return { isReversal: false, reversalReason: null, reversalReasonCode: null, originalTransactionId: null };
  }
  return {
    isReversal: true,
    reversalReason: storedReversalReason(row),
    reversalReasonCode: derivedReversalReasonCode(row),
    originalTransactionId: await resolveReversalOriginalTransactionId({ row, customerId, currency }),
  };
}

async function getCustomerCreditTransaction(customerId, transactionId, currencyCode = CREDIT_CURRENCY) {
  const currency = assertSupportedCreditCurrency(currencyCode);
  const { rows } = await pool.query(
    `SELECT t.id, t.transaction_type, t.status, t.amount_cents, t.currency_code,
            t.reference_type, t.reference_id, t.description, t.reason, t.metadata, t.posted_at, t.created_at,
            CASE WHEN t.debit_account_id = a.id THEN 'debit' ELSE 'credit' END AS direction,
            CASE WHEN t.debit_account_id = a.id THEN ca.partner_id ELSE da.partner_id END AS related_partner_id,
            (SELECT e.balance_after_cents
               FROM oxsteed_credit_transaction_entries e
              WHERE e.transaction_id = t.id AND e.account_id = a.id
              LIMIT 1) AS balance_after_cents,
            fr.display_name AS restaurant_name
       FROM oxsteed_credit_transactions t
       JOIN oxsteed_credit_accounts a ON (a.id = t.debit_account_id OR a.id = t.credit_account_id)
       JOIN users owner ON owner.id = a.customer_id AND owner.role IN ('customer','helper','helper_pro','broker') AND owner.is_active = TRUE AND owner.deleted_at IS NULL
       LEFT JOIN oxsteed_credit_accounts da ON da.id = t.debit_account_id
       LEFT JOIN oxsteed_credit_accounts ca ON ca.id = t.credit_account_id
       LEFT JOIN oxsteed_credit_partners p ON p.id = CASE WHEN t.debit_account_id = a.id THEN ca.partner_id ELSE da.partner_id END
       LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id
      WHERE t.id = $1 AND t.status = 'posted'
        AND a.account_type = 'customer_wallet' AND a.customer_id = $2
        AND a.currency_code = $3
        AND t.currency_code = $3
      LIMIT 1`,
    [transactionId, customerId, currency]
  );
  if (!rows[0]) throw new AppError('Credit transaction not found', 404, 'credit_transaction_not_found');
  const reversal = await describeCustomerCreditReversal({ row: rows[0], customerId, currency });
  return {
    transaction: {
      ...formatCustomerCreditTransaction(rows[0]),
      balanceAfterCents: rows[0].balance_after_cents === null || rows[0].balance_after_cents === undefined
        ? null
        : Number(rows[0].balance_after_cents),
      ...reversal,
    },
  };
}

function formatDispute(row) {
  return {
    id: String(row.id),
    transactionId: String(row.transaction_id),
    customerId: row.customer_id,
    partnerId: row.partner_id === null || row.partner_id === undefined ? null : String(row.partner_id),
    restaurantName: row.restaurant_name || null,
    amountCents: row.transaction_amount_cents === null || row.transaction_amount_cents === undefined ? null : Number(row.transaction_amount_cents),
    currencyCode: row.transaction_currency_code ? normalizeCurrency(row.transaction_currency_code) : null,
    transactionType: row.transaction_type || null,
    referenceType: row.transaction_reference_type || null,
    referenceId: row.transaction_reference_id || null,
    postedAt: row.transaction_posted_at || null,
    status: row.status,
    reasonCode: row.reason_code,
    description: row.description,
    resolution: row.resolution || null,
    openedBy: row.opened_by || null,
    resolvedBy: row.resolved_by || null,
    openedAt: row.opened_at,
    resolvedAt: row.resolved_at || null,
    updatedAt: row.updated_at,
    // Phase 7 (gap 10): dispute automation fields. Nullable on old rows.
    disputeType: row.dispute_type || null,
    slaDueAt: row.sla_due_at || null,
    resolutionEntries: row.resolution_entries || {},
    // Migration 678: cumulative provisional credit issued while in review.
    provisionalCreditCents: Number(row.provisional_credit_cents || 0),
    // Licence readiness (migration 20261103100000): error-resolution clocks.
    notifiedAt: row.notified_at || null,
    // Domain 8 #4: results-notice delivery state, so the admin queue can
    // show a failed notice and offer the resend action. sent is null
    // when no attempt was recorded yet.
    resultsNoticeSentAt: row.results_notice_sent_at || null,
    resultsNoticeSent: row.results_notice_result ? row.results_notice_result.sent === true : null,
    provisionalDueAt: row.provisional_due_at || null,
    resolutionDueAt: row.resolution_due_at || null,
    extendedWindow: row.extended_window === true,
    // Migration 685: provenance of the statement investigation that opened
    // this dispute, when any. Null on older rows and non-statement disputes.
    statement: row.statement_document_id ? {
      documentId: String(row.statement_document_id),
      revision: row.statement_revision === null || row.statement_revision === undefined ? null : Number(row.statement_revision),
      entryId: row.statement_entry_id || null,
      product: row.statement_product || null,
      accountId: row.statement_account_id === null || row.statement_account_id === undefined ? null : String(row.statement_account_id),
      periodFrom: row.statement_period_from || null,
      periodTo: row.statement_period_to || null,
    } : null,
  };
}

// Migration 685: normalize the optional statement-investigation provenance
// attached when a dispute is opened from a statement entry drilldown. Returns
// null when the caller did not open the dispute from a statement.
function normalizeDisputeStatementLink(statement) {
  if (!statement || typeof statement !== 'object') return null;
  const documentId = typeof statement.documentId === 'string' && /^[0-9a-fA-F-]{36}$/.test(statement.documentId)
    ? statement.documentId : null;
  const entryId = typeof statement.entryId === 'string' && statement.entryId.length > 0 && statement.entryId.length <= 120
    ? statement.entryId : null;
  if (!documentId || !entryId) return null;
  const revision = Number.parseInt(String(statement.revision), 10);
  const product = statement.product === 'oxsteed' || statement.product === 'restaurant' ? statement.product : null;
  const accountId = statement.accountId === null || statement.accountId === undefined || statement.accountId === ''
    ? null : String(statement.accountId);
  const dateOrNull = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);
  return {
    documentId,
    revision: Number.isSafeInteger(revision) && revision > 0 ? revision : null,
    entryId,
    product,
    accountId,
    periodFrom: dateOrNull(statement.periodFrom),
    periodTo: dateOrNull(statement.periodTo),
  };
}

// Migration 685: attach statement provenance to a replayed dispute that was
// opened before the linkage columns existed (or through a non-statement
// path). Ownership columns are untouched, so the migration 452 integrity
// trigger permits this UPDATE.
async function backfillDisputeStatementLink(client, disputeRow, statementLink) {
  if (!statementLink || disputeRow.statement_document_id) return disputeRow;
  await client.query(
    `UPDATE oxsteed_credit_disputes
        SET statement_document_id = $2, statement_revision = $3, statement_entry_id = $4,
            statement_product = $5, statement_account_id = $6,
            statement_period_from = $7, statement_period_to = $8, updated_at = NOW()
      WHERE id = $1 AND statement_document_id IS NULL`,
    [disputeRow.id, statementLink.documentId, statementLink.revision, statementLink.entryId,
      statementLink.product, statementLink.accountId, statementLink.periodFrom, statementLink.periodTo]
  );
  return {
    ...disputeRow,
    statement_document_id: statementLink.documentId,
    statement_revision: statementLink.revision,
    statement_entry_id: statementLink.entryId,
    statement_product: statementLink.product,
    statement_account_id: statementLink.accountId,
    statement_period_from: statementLink.periodFrom,
    statement_period_to: statementLink.periodTo,
  };
}

// Phase 7 (gap 10): dispute SLA in hours. The canonical constant lives in
// oxsteedCreditDisputeService.js (DISPUTE_SLA_HOURS); this file cannot
// require it (circular import), so the same env default is read here.
const DISPUTE_SLA_HOURS_FALLBACK = Math.max(
  1,
  Number.parseInt(process.env.OXSTEED_CREDIT_DISPUTE_SLA_HOURS || '72', 10) || 72
);
const DISPUTE_TYPE_VALUES = ['unauthorized_topup', 'failed_payout', 'duplicate_charge', 'incorrect_amount', 'chargeback', 'unauthorized_transfer', 'cashout_not_received'];

async function openCreditDispute({ customerId, transactionId, reasonCode, description, actorUserId, idempotencyKey, requestIp, disputeType, statement, allowMediaCreatorOwner = false }) {
  const normalizedReason = normalizeString(reasonCode, 60);
  const normalizedDescription = normalizeString(description, 4000);
  const normalizedDisputeType = disputeType ? normalizeString(disputeType, 40) : null;
  // Migration 685: optional statement-investigation provenance. It is
  // metadata only and never changes dispute eligibility or resolution rules.
  const statementLink = normalizeDisputeStatementLink(statement);
  if (normalizedDisputeType && !DISPUTE_TYPE_VALUES.includes(normalizedDisputeType)) {
    throw new AppError('Invalid credit dispute type', 400, 'credit_dispute_type_invalid');
  }
  if (!customerId || !actorUserId || String(actorUserId) !== String(customerId)) throw new AppError('A customer identity is required to open a credit dispute', 403, 'credit_dispute_actor_required');
  if (!normalizedReason || !normalizedDescription) throw new AppError('A dispute reason and description are required', 400, 'credit_dispute_details_required');
  const normalizedIdempotencyKey = normalizeString(idempotencyKey, 160);
  if (!normalizedIdempotencyKey) throw new AppError('Idempotency-Key is required for credit disputes', 400, 'credit_idempotency_key_required');
  return withTransaction(pool, async (client) => {
    const creatorScope = allowMediaCreatorOwner === true;
    const { rows: transactionRows } = await client.query(
      `SELECT t.id, t.partner_id
         FROM oxsteed_credit_transactions t
         JOIN oxsteed_credit_accounts a ON a.id = t.debit_account_id OR a.id = t.credit_account_id
         JOIN users owner ON owner.id = a.customer_id AND owner.role IN ('customer','helper','helper_pro','broker') AND owner.is_active = TRUE AND owner.is_banned = FALSE AND owner.deleted_at IS NULL
        WHERE t.id = $1 AND t.status = 'posted'
          AND a.account_type = 'customer_wallet' AND a.customer_id = $2
          AND a.currency_code = t.currency_code
          ${creatorScope ? "AND t.reference_type IN ('media_creator_tip','media_creator_gig','media_creator_sponsorship','media_post_boost') AND a.id = t.debit_account_id AND t.actor_user_id = $2" : ''}
        FOR SHARE`,
      [transactionId, customerId]
    );
    const transaction = transactionRows[0];
    if (!transaction) throw new AppError('Credit transaction not found', 404, 'credit_transaction_not_found');
    const { rows: keyRows } = await client.query(
      `SELECT d.*, fr.display_name AS restaurant_name
         FROM oxsteed_credit_disputes d
         LEFT JOIN oxsteed_credit_partners p ON p.id = d.partner_id
         LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id
        WHERE d.idempotency_key = $1
        FOR UPDATE OF d`,
      [normalizedIdempotencyKey]
    );
    if (keyRows[0]) {
      const existing = keyRows[0];
      if (String(existing.customer_id) !== String(customerId)
        || String(existing.transaction_id) !== String(transaction.id)
        || existing.reason_code !== normalizedReason
        || existing.description !== normalizedDescription
        || (existing.dispute_type || null) !== normalizedDisputeType) {
        throw new AppError('Credit dispute idempotency key was already used for different details', 409, 'credit_dispute_idempotency_conflict');
      }
      const linked = await backfillDisputeStatementLink(client, existing, statementLink);
      return { dispute: formatDispute(linked), replayed: true };
    }
    const { rows: existingRows } = await client.query(
      `SELECT d.*, fr.display_name AS restaurant_name
         FROM oxsteed_credit_disputes d
         LEFT JOIN oxsteed_credit_partners p ON p.id = d.partner_id
         LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id
        WHERE d.transaction_id = $1 AND d.status IN ('open', 'in_review')
        FOR UPDATE OF d`,
      [transaction.id]
    );
    if (existingRows[0]) {
      const linked = await backfillDisputeStatementLink(client, existingRows[0], statementLink);
      return { dispute: formatDispute(linked), replayed: true };
    }
    const { rows } = await client.query(
      `INSERT INTO oxsteed_credit_disputes
         (transaction_id, customer_id, partner_id, reason_code, description, opened_by, idempotency_key, dispute_type, sla_due_at,
          statement_document_id, statement_revision, statement_entry_id, statement_product, statement_account_id, statement_period_from, statement_period_to)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW() + ($9 || ' hours')::interval,
               $10, $11, $12, $13, $14, $15, $16)
       ON CONFLICT (transaction_id) WHERE status IN ('open', 'in_review') DO NOTHING
       RETURNING *`,
      [transaction.id, customerId, transaction.partner_id || null, normalizedReason, normalizedDescription, actorUserId || customerId, normalizedIdempotencyKey, normalizedDisputeType, String(DISPUTE_SLA_HOURS_FALLBACK),
        statementLink?.documentId || null, statementLink?.revision ?? null, statementLink?.entryId || null,
        statementLink?.product || null, statementLink?.accountId || null,
        statementLink?.periodFrom || null, statementLink?.periodTo || null]
    );
    if (!rows[0]) {
      const { rows: concurrentRows } = await client.query(
        `SELECT d.*, fr.display_name AS restaurant_name
           FROM oxsteed_credit_disputes d
           LEFT JOIN oxsteed_credit_partners p ON p.id = d.partner_id
           LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id
          WHERE d.transaction_id = $1 AND d.status IN ('open', 'in_review')
          FOR UPDATE OF d`,
        [transaction.id]
      );
      if (!concurrentRows[0]) throw new AppError('Credit dispute could not be opened; please try again', 409, 'credit_dispute_conflict');
      const linked = await backfillDisputeStatementLink(client, concurrentRows[0], statementLink);
      return { dispute: formatDispute(linked), replayed: true };
    }
    await client.query(
      `INSERT INTO oxsteed_credit_audit_events
         (action_type, actor_user_id, customer_id, partner_id, resource_type, resource_id, reason, request_ip, after_state)
       VALUES ('credit.dispute.opened', $1, $2, $3, 'credit_dispute', $4, $5, $6, $7::jsonb)`,
      [actorUserId || customerId, customerId, transaction.partner_id || null, rows[0].id, normalizedReason, requestIp || null, JSON.stringify({ transactionId: transaction.id, status: 'open' })]
    );
    return { dispute: formatDispute(rows[0]), replayed: false };
  }, 'credit_open_dispute');
}

// Phase 8: privileged/system variant of openCreditDispute for Stripe
// chargeback ingestion. openCreditDispute requires the customer as the actor
// (403 for system callers); a verified Stripe webhook is a system event, so
// this variant opens the dispute with actor_type 'system', NULL opened_by,
// and the same idempotency + one-open-dispute-per-transaction guarantees.
// The row it produces is identical in shape to a customer-opened dispute,
// so the normal admin resolution path (resolveDisputeWithCompensation)
// applies unchanged.
async function openSystemCreditDispute({ customerId, transactionId, reasonCode, description, idempotencyKey, requestIp, disputeType }) {
  const normalizedReason = normalizeString(reasonCode, 60);
  const normalizedDescription = normalizeString(description, 4000);
  const normalizedDisputeType = disputeType ? normalizeString(disputeType, 40) : null;
  if (normalizedDisputeType && !DISPUTE_TYPE_VALUES.includes(normalizedDisputeType)) {
    throw new AppError('Invalid credit dispute type', 400, 'credit_dispute_type_invalid');
  }
  if (!customerId) throw new AppError('A customer identity is required to open a credit dispute', 400, 'credit_dispute_customer_required');
  if (!normalizedReason || !normalizedDescription) throw new AppError('A dispute reason and description are required', 400, 'credit_dispute_details_required');
  const normalizedIdempotencyKey = normalizeString(idempotencyKey, 160);
  if (!normalizedIdempotencyKey) throw new AppError('Idempotency-Key is required for credit disputes', 400, 'credit_idempotency_key_required');
  return withTransaction(pool, async (client) => {
    const { rows: transactionRows } = await client.query(
      `SELECT id, partner_id
         FROM oxsteed_credit_transactions
        WHERE id = $1 AND status = 'posted'
        FOR SHARE`,
      [transactionId]
    );
    const transaction = transactionRows[0];
    if (!transaction) throw new AppError('Credit transaction not found', 404, 'credit_transaction_not_found');
    const { rows: keyRows } = await client.query(
      `SELECT d.*, fr.display_name AS restaurant_name
         FROM oxsteed_credit_disputes d
         LEFT JOIN oxsteed_credit_partners p ON p.id = d.partner_id
         LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id
        WHERE d.idempotency_key = $1
        FOR UPDATE OF d`,
      [normalizedIdempotencyKey]
    );
    if (keyRows[0]) {
      const existing = keyRows[0];
      if (String(existing.customer_id) !== String(customerId)
        || String(existing.transaction_id) !== String(transaction.id)
        || (existing.dispute_type || null) !== normalizedDisputeType) {
        throw new AppError('Credit dispute idempotency key was already used for different details', 409, 'credit_dispute_idempotency_conflict');
      }
      return { dispute: formatDispute(existing), replayed: true };
    }
    const { rows: existingRows } = await client.query(
      `SELECT d.*, fr.display_name AS restaurant_name
         FROM oxsteed_credit_disputes d
         LEFT JOIN oxsteed_credit_partners p ON p.id = d.partner_id
         LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id
        WHERE d.transaction_id = $1 AND d.status IN ('open', 'in_review')
        FOR UPDATE OF d`,
      [transaction.id]
    );
    if (existingRows[0]) return { dispute: formatDispute(existingRows[0]), replayed: true };
    const { rows } = await client.query(
      `INSERT INTO oxsteed_credit_disputes
         (transaction_id, customer_id, partner_id, reason_code, description, opened_by, idempotency_key, dispute_type, sla_due_at)
       VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, NOW() + ($8 || ' hours')::interval)
       ON CONFLICT (transaction_id) WHERE status IN ('open', 'in_review') DO NOTHING
       RETURNING *`,
      [transaction.id, customerId, transaction.partner_id || null, normalizedReason, normalizedDescription, normalizedIdempotencyKey, normalizedDisputeType, String(DISPUTE_SLA_HOURS_FALLBACK)]
    );
    if (!rows[0]) {
      const { rows: concurrentRows } = await client.query(
        `SELECT d.*, fr.display_name AS restaurant_name
           FROM oxsteed_credit_disputes d
           LEFT JOIN oxsteed_credit_partners p ON p.id = d.partner_id
           LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id
          WHERE d.transaction_id = $1 AND d.status IN ('open', 'in_review')
          FOR UPDATE OF d`,
        [transaction.id]
      );
      if (!concurrentRows[0]) throw new AppError('Credit dispute could not be opened; please try again', 409, 'credit_dispute_conflict');
      return { dispute: formatDispute(concurrentRows[0]), replayed: true };
    }
    await client.query(
      `INSERT INTO oxsteed_credit_audit_events
         (action_type, actor_user_id, customer_id, partner_id, resource_type, resource_id, reason, request_ip, after_state)
       VALUES ('credit.dispute.opened', NULL, $1, $2, 'credit_dispute', $3, $4, $5, $6::jsonb)`,
      [customerId, transaction.partner_id || null, rows[0].id, normalizedReason, requestIp || null, JSON.stringify({ transactionId: transaction.id, status: 'open', source: 'stripe_chargeback' })]
    );
    return { dispute: formatDispute(rows[0]), replayed: false };
  }, 'credit_open_system_dispute');
}

const CREDIT_DISPUTE_STATUSES = new Set(['open', 'in_review', 'resolved', 'rejected', 'resolved_customer', 'resolved_merchant']);

// Group 13 Slice 4e (673, D-369/D-370): the customer view of a dispute's
// adjustment state. Agent adjustments are admin-only rows in
// `credit_adjustments`; the rows linked to a dispute (dispute_id, set at
// propose time) are attached here, derived from the existing records — no
// second adjustment ledger. The shape is customer-safe: no proposer or
// approver admin identity leaves the server, only the amount, direction,
// status, and timestamps the customer needs to follow their own case.
// The dispute's own provisional credit and resolution compensation already
// ride in formatDispute and are not duplicated here.
function formatCustomerAdjustment(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    amountCents: Number(row.amount_cents),
    direction: Number(row.amount_cents) >= 0 ? 'credit' : 'debit',
    currencyCode: row.currency_code,
    status: row.status,
    reason: row.reason,
    ledgerTransactionId: row.ledger_transaction_id === null || row.ledger_transaction_id === undefined
      ? null
      : String(row.ledger_transaction_id),
    proposedAt: row.proposed_at,
    approvedAt: row.approved_at || null,
    appliedAt: row.applied_at || null,
    decidedAt: row.decided_at || null,
  };
}

async function attachDisputeAdjustments(disputes) {
  if (!disputes.length) return disputes;
  const ids = disputes.map((dispute) => dispute.id);
  const { rows } = await pool.query(
    `SELECT id, dispute_id, amount_cents, currency_code, reason, status,
            ledger_transaction_id, proposed_at, approved_at, applied_at, decided_at
       FROM credit_adjustments
      WHERE dispute_id = ANY($1::uuid[])
      ORDER BY proposed_at ASC, id ASC`,
    [ids]
  );
  const byDispute = new Map(ids.map((id) => [String(id), []]));
  for (const row of rows) {
    const list = byDispute.get(String(row.dispute_id));
    if (list) list.push(formatCustomerAdjustment(row));
  }
  const { countEvidenceByDisputeIds } = require('./oxsteedCreditDisputeEvidenceService');
  const evidenceCounts = await countEvidenceByDisputeIds(ids);
  return disputes.map((dispute) => ({
    ...dispute,
    adjustments: byDispute.get(String(dispute.id)) || [],
    evidenceCount: evidenceCounts[String(dispute.id)] || 0,
  }));
}

async function listCreditDisputes({ customerId, partnerId, status, referenceTypes, limit = 100, offset = 0, includePagination = false } = {}) {
  const params = [];
  const filters = [];
  if (customerId) {
    params.push(customerId);
    filters.push(`d.customer_id = $${params.length}`);
  }
  if (partnerId !== undefined && partnerId !== null && partnerId !== '') {
    const normalizedPartnerId = Number.parseInt(String(partnerId), 10);
    if (!Number.isSafeInteger(normalizedPartnerId) || normalizedPartnerId <= 0) throw new AppError('Invalid credit dispute partner', 400, 'credit_dispute_partner_invalid');
    params.push(normalizedPartnerId);
    filters.push(`d.partner_id = $${params.length}`);
  }
  if (status) {
    const normalizedStatus = normalizeString(status, 20);
    if (!CREDIT_DISPUTE_STATUSES.has(normalizedStatus)) throw new AppError('Invalid credit dispute status', 400, 'credit_dispute_status_invalid');
    params.push(normalizedStatus);
    filters.push(`d.status = $${params.length}`);
  }
  if (Array.isArray(referenceTypes) && referenceTypes.length) {
    const normalizedReferenceTypes = referenceTypes
      .map((value) => normalizeString(value, 80))
      .filter(Boolean);
    if (normalizedReferenceTypes.length) {
      params.push(normalizedReferenceTypes);
      filters.push(`t.reference_type = ANY($${params.length}::text[])`);
    }
  }
  const safeLimit = Math.max(1, Math.min(Number.parseInt(String(limit), 10) || 100, 250));
  const parsedOffset = Number.parseInt(String(offset), 10);
  const safeOffset = Number.isSafeInteger(parsedOffset) && parsedOffset >= 0 ? Math.min(parsedOffset, 1000000) : 0;
  params.push(includePagination ? safeLimit + 1 : safeLimit);
  const limitParam = params.length;
  params.push(safeOffset);
  const offsetParam = params.length;
  const { rows } = await pool.query(
    `SELECT d.*, fr.display_name AS restaurant_name,
            t.amount_cents AS transaction_amount_cents,
            t.currency_code AS transaction_currency_code,
            t.transaction_type,
            t.reference_type AS transaction_reference_type,
            t.reference_id AS transaction_reference_id,
            t.posted_at AS transaction_posted_at
       FROM oxsteed_credit_disputes d
       LEFT JOIN oxsteed_credit_partners p ON p.id = d.partner_id
       LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id
       LEFT JOIN oxsteed_credit_transactions t ON t.id = d.transaction_id
      ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
      ORDER BY d.opened_at DESC, d.id DESC
      LIMIT $${limitParam} OFFSET $${offsetParam}`,
    params
  );
  const hasMore = includePagination && rows.length > safeLimit;
  const disputes = await attachDisputeAdjustments(rows.slice(0, safeLimit).map(formatDispute));
  if (!includePagination) return disputes;
  return {
    disputes,
    pagination: {
      limit: safeLimit,
      offset: safeOffset,
      hasMore,
      nextOffset: hasMore ? safeOffset + safeLimit : null,
    },
  };
}

async function resolveCreditDispute({ disputeId, status, resolution, actorUserId, requestIp }) {
  const normalizedStatus = normalizeString(status, 20);
  const normalizedResolution = normalizeString(resolution, 4000);
  if (!['in_review', 'resolved', 'rejected'].includes(normalizedStatus)) throw new AppError('Invalid dispute resolution status', 400, 'credit_dispute_status_invalid');
  if (!normalizedResolution) throw new AppError('A status-change note is required', 400, 'credit_dispute_resolution_required');
  if (!actorUserId) throw new AppError('An administrator identity is required to update a credit dispute', 403, 'credit_dispute_actor_required');
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query(`SELECT d.*, fr.display_name AS restaurant_name FROM oxsteed_credit_disputes d LEFT JOIN oxsteed_credit_partners p ON p.id = d.partner_id LEFT JOIN food_restaurants fr ON fr.id = p.restaurant_id WHERE d.id = $1 FOR UPDATE OF d`, [disputeId]);
    const dispute = rows[0];
    if (!dispute) throw new AppError('Credit dispute not found', 404, 'credit_dispute_not_found');
    if (['resolved', 'rejected'].includes(dispute.status)) {
      if (dispute.status === normalizedStatus) return { dispute: formatDispute(dispute), replayed: true };
      throw new AppError('A closed credit dispute cannot be reopened', 409, 'credit_dispute_state_invalid');
    }
    const { rows: updatedRows } = await client.query(
      `UPDATE oxsteed_credit_disputes
          SET status = $1, resolution = COALESCE($2, resolution), resolved_by = CASE WHEN $1 IN ('resolved', 'rejected') THEN $3 ELSE resolved_by END, resolved_at = CASE WHEN $1 IN ('resolved', 'rejected') THEN NOW() ELSE resolved_at END, updated_at = NOW()
        WHERE id = $4
        RETURNING *`,
      [normalizedStatus, normalizedResolution, actorUserId || null, dispute.id]
    );
    await client.query(
      `INSERT INTO oxsteed_credit_audit_events
         (action_type, actor_user_id, customer_id, partner_id, resource_type, resource_id, reason, request_ip, before_state, after_state)
       VALUES ('credit.dispute.status_changed', $1, $2, $3, 'credit_dispute', $4, $5, $6, $7::jsonb, $8::jsonb)`,
      [actorUserId || null, dispute.customer_id, dispute.partner_id || null, String(dispute.id), normalizedResolution || null, requestIp || null, JSON.stringify({ status: dispute.status }), JSON.stringify({ status: normalizedStatus })]
    );
    return { dispute: formatDispute({ ...updatedRows[0], restaurant_name: dispute.restaurant_name }), replayed: false };
  }, 'credit_resolve_dispute');
}

module.exports = {
  CREDIT_CURRENCY,
  SUPPORTED_CREDIT_CURRENCIES: [...SUPPORTED_CREDIT_CURRENCIES].sort(),
  SUPPORTED_CREDIT_CURRENCY_META,
  formatCreditAmount,
  DEFAULT_LEDGER_HASH_KEY_VERSION,
  assertSupportedCreditCurrency,
  assertIssuanceCapacity,
  MAX_TRANSACTION_CENTS,
  MAX_CUSTOMER_BALANCE_CENTS,
  MAX_TOTAL_ISSUANCE_CENTS,
  MAX_DAILY_CUSTOMER_ISSUANCE_CENTS,
  MAX_DAILY_CUSTOMER_TRANSFER_CENTS,
  MAX_DAILY_CUSTOMER_TRANSFER_COUNT,
  MAX_DAILY_CUSTOMER_SPEND_CENTS,
  MAX_DAILY_CUSTOMER_SPEND_COUNT,
  MAX_STATEMENT_EXPORT_ROWS,
  CUSTOMER_TRANSFERS_ENABLED,
  MAX_CARD_CASH_OUT_TRANSACTION_CENTS,
  MAX_DAILY_CUSTOMER_CASH_OUT_CENTS,
  MAX_DAILY_CUSTOMER_CASH_OUT_COUNT,
  MAX_CARD_PIN_ATTEMPTS,
  CARD_PIN_LOCKOUT_MINUTES,
  isCreditRailEnabled,
  assertCreditRailEnabled,
  assertCreditRailNotFrozen,
  skipCreditJobWhenRailDisabled,
  skipOversightJobWhenIdle,
  isCreditRailFrozen,
  getOpenCreditRailFreeze,
  freezeCreditRail,
  unfreezeCreditRail,
  getCreditRailStatus,
  getCreditRailPrerequisites,
  getCustomerCreditRailStatus,
  setCreditRailStatus,
  getLedgerHashKeyVersion,
  getLedgerHashKeyConfiguration,
  computeEntryHash,
  ensureAccount,
  findCustomerAccount,
  getExistingTransaction,
  loadAccountEntries,
  normalizeMetadata,
  normalizeString,
  normalizeCurrency,
  parseAmountCents,
  findSpendAgreement,
  formatAccount,
  formatHold,
  formatTransaction,
  getCustomerCreditAccount,
  getCustomerCreditLimitSummary,
  getCustomerCreditEligibility,
  getGuestCreditEligibility,
  listCustomerCreditAccounts,
  listEligiblePartners,
  listCustomerCreditHolds,
  findExistingTransferForReplay,
  assertCustomerTransferCapacity,
  assertCustomerSpendCapacity,
  listCustomerCreditTransactions,
  getCustomerCreditStatement,
  getCustomerCreditStatementPeriods,
  getCustomerCreditAccountDetails,
  // Credit redesign (D-795..D-798): bank-like account identity, the
  // step-up-gated account letter, and recipient resolution by account
  // number or card number.
  luhnCheckDigit,
  isValidLuhn,
  generateAccountNumber,
  generateMemberCode,
  getOrCreateAccountNumber,
  getOrCreateMemberCode,
  issueAccountLetter,
  buildAccountLetterLines,
  creditLocaleFromHeader,
  resolveTransferRecipientByAccountNumber,
  resolveTransferRecipientByCardNumber,
  resolveTransferRecipientByMemberCode,
  customerCreditStatementCsv,
  getCustomerCreditTransaction,
  // Group 13 Slice 4b (659): pure reversal derivation, unit-tested without a DB.
  storedReversalReason,
  derivedReversalReasonCode,
  loadCustomerCredit,
  postJournalTransaction,
  purchaseWithCreditInTransaction,
  purchaseWithCredit,
  purchaseWithGuestCreditInTransaction,
  purchaseWithGuestCredit,
  findGuestSpendAgreement,
  transferCreditInTransaction,
  transferCredit,
  transferCreatorCredit,
  settleCreatorCreditInTransaction,
  settleCreatorCredit,
  chargeCreatorBoostInTransaction,
  chargeCreatorBoost,
  adjustCustomerCreditInTransaction,
  adjustCustomerCredit,
  updateCustomerCreditAccountStatus,
  createCreditHold,
  createCreditHoldInTransaction,
  captureCreditHoldInTransaction,
  captureCreditHold,
  releaseCreditHold,
  releaseCreditHoldSystemInTransaction,
  reauthorizeCreditHold,
  expireCreditHolds,
  refundCreditInTransaction,
  refundCreditForReferenceInTransaction,
  refundCredit,
  formatDispute,
  openCreditDispute,
  openSystemCreditDispute,
  listCreditDisputes,
  resolveCreditDispute,
};
