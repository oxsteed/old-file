'use strict';

/**
 * statementCenterService — read-only aggregation behind GET /api/statements/center.
 *
 * For the signed-in user, reports per-product statement readiness across the
 * five statement products (oxsteedCredit, restaurantCredit, restaurantSettlement,
 * helperEarnings, business). Every entry carries:
 *   hasAccount      — the user holds at least one in-scope account/identity
 *   setupState      — 'ready' | 'setup_needed' | 'unavailable'
 *   latestPeriod    — 'YYYY-MM' of the newest issued statement, or null
 *   statementStatus — 'ready' | 'preparing' | 'none' (best across scopes)
 *   freshness       — { state, latestPeriod, expectedPeriod } from
 *                     statementFreshness (Slice 5e, item 721): 'current' when
 *                     the latest document covers the latest closed month,
 *                     'pending' while the issuance grace is still running,
 *                     'stale' once the grace elapsed without the expected
 *                     document, 'none' when no document exists yet.
 *   summary         — product-correct terminology; every amount is
 *                     { currency, amountCents } or null. Missing data is an
 *                     explicit null ('unavailable' in the UI), never a
 *                     reassuring zero. Unlike currencies are never combined.
 *   scopes          — account and currency detail, with issued months and revised figures
 *
 * Summary terminology per product (mirrors the statement services):
 * - OxSteed Credit / Restaurant Credit: current balance, last-period
 *   debits/credits (creditStatementService document fields).
 * - Restaurant Settlement: outstanding / invoiced / collected / adjusted,
 *   mapped from the settlement document: outstanding is the reconciled
 *   sub-bank journal closing balance; invoiced is gross order proceeds in the
 *   period; collected is verified (completed) payouts in the period;
 *   adjusted is not tracked separately by this product and stays null.
 * - Helper Earnings: payable / earned / settled (closingPayableCents,
 *   postedEarningsCents, settledPayoutsCents).
 * - Business: outstanding / invoiced / collected / adjusted
 *   (receivables.closingOutstandingCents, .invoicedCents,
 *   .collectedOrAdjustedCents; adjusted is folded into collected by the
 *   service, so the separate adjusted slot stays null).
 *
 * Read-only: no writes, no statement issuance, no money movement. A product
 * that fails to load degrades to setupState 'unavailable' with loadError:true
 * rather than failing the whole response.
 */

const pool = require('../db');
const businessCurrencies = require('./statementBusinessCurrencies');
const logger = require('../utils/logger');
const { assessDatasetFreshness } = require('./statementFreshness');

const PREPARING_JOB_STATES = ['pending', 'leased', 'snapshotted', 'artifact_ready'];
const CURRENCY_PATTERN = /^[A-Z]{3}$/;

function amount(currency, amountCents) {
  const code = String(currency || '').toUpperCase();
  if (!CURRENCY_PATTERN.test(code)) return null;
  if (amountCents == null) return null;
  const cents = Number(amountCents);
  if (!Number.isSafeInteger(cents)) return null;
  return { currency: code, amountCents: cents };
}

function periodMonth(periodTo) {
  // '2026-09-30' (or a Date) -> '2026-09'. Null-safe.
  if (!periodTo) return null;
  const text = periodTo instanceof Date ? periodTo.toISOString().slice(0, 10) : String(periodTo).slice(0, 10);
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(text);
  return match ? `${match[1]}-${match[2]}` : null;
}

function docNumber(document, path) {
  // Walk a JSONB document object along a dotted path; return a safe number or null.
  let node = document;
  for (const key of path.split('.')) {
    if (!node || typeof node !== 'object') return null;
    node = node[key];
  }
  if (node == null) return null;
  const value = Number(node);
  return Number.isSafeInteger(value) ? value : null;
}

function aggregateStatus(scopes) {
  if (scopes.some((scope) => scope.statementStatus === 'ready')) return 'ready';
  if (scopes.some((scope) => scope.statementStatus === 'preparing')) return 'preparing';
  return 'none';
}

function aggregatePeriod(scopes) {
  const periods = scopes.map((scope) => scope.latestPeriod).filter(Boolean).sort();
  return periods.length ? periods[periods.length - 1] : null;
}

function failedProduct() {
  return {
    hasAccount: false,
    setupState: 'unavailable',
    latestPeriod: null,
    statementStatus: 'none',
    summary: null,
    scopes: [],
    loadError: true,
  };
}

// ── Shared lookups ────────────────────────────────────────────────────────────

async function creditRailEnabled() {
  try {
    const { rows } = await pool.query(
      `SELECT is_enabled FROM feature_flags WHERE key = 'oxsteed_credit_enabled' LIMIT 1`);
    return rows[0] ? rows[0].is_enabled === true : false;
  } catch {
    // Fail closed on the setup prompt: without the flag we cannot claim the
    // product is set up-able.
    return false;
  }
}

// Keep the original archive ID for the version chain. Monthly figures come
// from the highest published revision, even when its PDF is still rendering.
// Only the compact totals below leave this service, never the source rows.
function revisionJoin(foreignKey) {
  return `LEFT JOIN LATERAL (
    SELECT v.id, v.document #> '{totals,revised}' AS revised, a.state
      FROM statement_amendment_versions v
      LEFT JOIN statement_artifacts a ON a.id = v.artifact_id
     WHERE v.${foreignKey} = d.id
     ORDER BY v.revision_number DESC, v.id DESC LIMIT 1
  ) revision ON true`;
}

function indexDocuments(rows, accountColumn, product) {
  const documents = new Map();
  for (const row of rows) {
    const key = `${row[accountColumn]}:${row.currency_code}`;
    if (!documents.has(key)) documents.set(key, { ...row, months: [] });
    const corrected = Boolean(row.version_id);
    const value = (original, revised) => corrected
      ? docNumber(row.revised, revised) : docNumber(row.document, original);
    const figures = product === 'helper_earnings' ? {
      earned: value('postedEarningsCents', 'postedMinor'),
      settled: value('settledPayoutsCents', 'settledMinor'),
      payable: value('closingPayableCents', 'closingMinor'),
    } : product === 'business' ? {
      invoiced: value('receivables.invoicedCents', 'invoicedMinor'),
      outstanding: value('receivables.closingOutstandingCents', 'closingMinor'),
    } : product === 'restaurant_settlement' ? {
      outstanding: value('closingBalanceCents', 'closingMinor'),
    } : {
      opening: value('openingBalanceCents', 'openingMinor'),
      closing: value('closingBalanceCents', 'closingMinor'),
    };
    documents.get(key).months.push({
      period: periodMonth(row.period_to), corrected, figures,
      preparing: corrected && row.version_state !== 'ready',
    });
  }
  return documents;
}

async function latestCreditDocuments(userId, product) {
  const { rows } = await pool.query(
    `SELECT d.id, d.account_id, d.currency_code, d.period_to, d.document,
            revision.id AS version_id, revision.revised, revision.state AS version_state
       FROM credit_statement_documents d
       ${revisionJoin('original_document_id')}
      WHERE d.customer_id = $1 AND d.product = $2
      ORDER BY d.period_to DESC, d.currency_code ASC`,
    [userId, product]);
  return indexDocuments(rows, 'account_id', product);
}

async function creditPreparing(userId, product) {
  const { rows } = await pool.query(
    `SELECT DISTINCT account_id, currency_code FROM statement_account_jobs
      WHERE customer_id = $1 AND product = $2 AND state = ANY($3::varchar[])`,
    [userId, product, PREPARING_JOB_STATES]);
  return new Set(rows.map(row => `${row.account_id}:${row.currency_code}`));
}

// ── Product builders ─────────────────────────────────────────────────────────

async function buildOxsteedCredit(userId) {
  const { rows: accounts } = await pool.query(
    `SELECT id, currency_code, balance_cents, status, created_at
       FROM oxsteed_credit_accounts
      WHERE account_type = 'customer_wallet' AND customer_id = $1
      ORDER BY currency_code ASC`,
    [userId]);
  const documents = await latestCreditDocuments(userId, 'oxsteed');
  const visible = accounts.filter((account) => account.status === 'active'
    || documents.has(`${account.id}:${account.currency_code}`));
  const hasAccount = visible.length > 0;
  const setupState = hasAccount ? 'ready' : (await creditRailEnabled() ? 'setup_needed' : 'unavailable');

  const preparing = visible.some(row => !documents.has(`${row.id}:${row.currency_code}`))
    ? await creditPreparing(userId, 'oxsteed') : new Set();

  const scopes = visible.map((account) => {
    const key = `${account.id}:${account.currency_code}`;
    const document = documents.get(key);
    const status = document ? 'ready' : (preparing.has(key) ? 'preparing' : 'none');
    return {
      scopeKey: `oxsteed:${account.currency_code}`,
      accountId: String(account.id),
      firstPeriod: periodMonth(account.created_at),
      readOnly: account.status !== 'active',
      label: 'OxSteed Credit',
      currency: account.currency_code,
      latestPeriod: document ? periodMonth(document.period_to) : null,
      months: document?.months || [],
      latestDocumentId: document ? String(document.id) : null,
      statementStatus: status,
      summary: {
        balance: amount(account.currency_code, account.balance_cents),
        lastPeriodCredits: document ? amount(account.currency_code, docNumber(document.document, 'totalCreditsCents')) : null,
        lastPeriodDebits: document ? amount(account.currency_code, docNumber(document.document, 'totalDebitsCents')) : null,
      },
    };
  });

  return {
    hasAccount,
    setupState,
    latestPeriod: aggregatePeriod(scopes),
    statementStatus: aggregateStatus(scopes),
    // Single scope: surface its summary at the product level. Multiple
    // scopes: the UI iterates scopes so unlike currencies are never combined.
    summary: scopes.length === 1 ? scopes[0].summary : null,
    scopes,
  };
}

async function buildRestaurantCredit(userId) {
  const { rows: wallets } = await pool.query(
    `SELECT w.id, w.restaurant_id, w.currency_code, w.balance_cents, w.status, w.created_at,
            fr.display_name AS restaurant_name
       FROM food_customer_wallet_accounts w
       JOIN food_restaurants fr ON fr.id = w.restaurant_id
      WHERE w.customer_id = $1
      ORDER BY fr.display_name ASC, w.currency_code ASC`,
    [userId]);
  const documents = await latestCreditDocuments(userId, 'restaurant');
  const visible = wallets.filter((wallet) => wallet.status === 'active'
    || documents.has(`${wallet.id}:${wallet.currency_code}`));
  const hasAccount = visible.length > 0;
  // Any signed-in customer can fund a restaurant wallet; no rail flag gates it.
  const setupState = hasAccount ? 'ready' : 'setup_needed';

  const preparing = visible.some(row => !documents.has(`${row.id}:${row.currency_code}`))
    ? await creditPreparing(userId, 'restaurant') : new Set();

  const scopes = visible.map((wallet) => {
    const key = `${wallet.id}:${wallet.currency_code}`;
    const document = documents.get(key);
    const status = document ? 'ready' : (preparing.has(key) ? 'preparing' : 'none');
    return {
      scopeKey: `restaurant:${wallet.restaurant_id}:${wallet.currency_code}`,
      accountId: String(wallet.id),
      firstPeriod: periodMonth(wallet.created_at),
      readOnly: wallet.status !== 'active',
      label: String(wallet.restaurant_name || 'Restaurant Credit'),
      currency: wallet.currency_code,
      restaurantId: String(wallet.restaurant_id),
      latestPeriod: document ? periodMonth(document.period_to) : null,
      months: document?.months || [],
      latestDocumentId: document ? String(document.id) : null,
      statementStatus: status,
      summary: {
        balance: amount(wallet.currency_code, wallet.balance_cents),
        lastPeriodCredits: document ? amount(wallet.currency_code, docNumber(document.document, 'totalCreditsCents')) : null,
        lastPeriodDebits: document ? amount(wallet.currency_code, docNumber(document.document, 'totalDebitsCents')) : null,
      },
    };
  });

  return {
    hasAccount,
    setupState,
    latestPeriod: aggregatePeriod(scopes),
    statementStatus: aggregateStatus(scopes),
    // Single scope: surface its summary at the product level. Multiple
    // scopes: the UI iterates scopes so unlike currencies are never combined.
    summary: scopes.length === 1 ? scopes[0].summary : null,
    scopes,
  };
}

async function buildRestaurantSettlement(userId) {
  // Same finance-standing shape as the settlement archive
  // (assertMerchantFinanceStanding): the restaurant's recorded owner, the
  // business owner (businesses.user_id; owners are never stored in
  // business_members), or an active member with statement access.
  const { rows: candidateRestaurants } = await pool.query(
    `SELECT DISTINCT fr.id, fr.display_name, fr.business_id,
            (fr.owner_user_id = $1 OR b.user_id = $1) AS is_owner
       FROM food_restaurants fr
       LEFT JOIN businesses b ON b.id = fr.business_id
       LEFT JOIN business_members bm
         ON bm.business_id = fr.business_id AND bm.member_id = $1 AND bm.status = 'active'
      WHERE fr.owner_user_id = $1 OR b.user_id = $1 OR bm.member_id IS NOT NULL
      ORDER BY fr.display_name ASC`,
    [userId]);
  // Restaurant-wide statements require finance read with no store boundary.
  const { memberFinanceReadStanding, memberLocationFinanceStanding } = require('./access/financeStanding');
  const restaurants = [];
  for (const row of candidateRestaurants) {
    const standing = row.is_owner ? 'finance' : await memberFinanceReadStanding(pool, {
      businessId: row.business_id, userId, restaurantId: row.id, allowDelegated: true,
    });
    if (standing) { restaurants.push({ ...row, standing }); continue; }
    // G-19: a location-scoped member sees no settlement numbers at all, but
    // the restaurant still surfaces as a location-reports scope so they have
    // a finance view (their stores' sales report) and an explicit note that
    // settlement is HQ-only. No balance or document is attached below.
    const location = await memberLocationFinanceStanding(pool, {
      businessId: row.business_id, userId, restaurantId: row.id,
    });
    if (location) restaurants.push({ ...row, standing: 'location_reports', locationIds: location.locationIds, locationNames: location.locationNames });
  }
  const hasAccount = restaurants.length > 0;
  const setupState = hasAccount ? 'ready' : 'unavailable';

  const restaurantIds = restaurants.filter(row => row.standing !== 'location_reports').map((row) => Number(row.id));
  const liveBalanceIds = restaurants.filter(row => row.standing === 'finance').map(row => Number(row.id));
  const balances = new Map();
  if (liveBalanceIds.length) {
    const { rows } = await pool.query(
      `SELECT restaurant_id, currency_code, balance_cents, created_at
         FROM oxsteed_credit_accounts
        WHERE account_type = 'restaurant_sub_bank' AND restaurant_id = ANY($1::bigint[])`,
      [liveBalanceIds]);
    for (const row of rows) {
      const key = `${row.restaurant_id}:${row.currency_code}`;
      balances.set(key, row);
    }
  }

  let documents = new Map();
  if (restaurantIds.length) {
    const { rows } = await pool.query(
      `SELECT d.scope_restaurant_id, d.currency_code, d.period_to, d.document, d.id,
              revision.id AS version_id, revision.revised, revision.state AS version_state
         FROM settlement_statement_documents d
         ${revisionJoin('settlement_original_document_id')}
        WHERE product = 'restaurant_settlement' AND scope_restaurant_id = ANY($1::bigint[])
        ORDER BY period_to DESC`,
      [restaurantIds]);
    documents = indexDocuments(rows, 'scope_restaurant_id', 'restaurant_settlement');
  }

  const scopes = [];
  for (const restaurant of restaurants) {
    // G-19: location-scoped members get a reports-only scope: no currency,
    // no document, no balance, no summary numbers.
    if (restaurant.standing === 'location_reports') {
      scopes.push({
        scopeKey: `restaurant_settlement:${restaurant.id}:locations`,
        businessId: restaurant.business_id == null ? null : String(restaurant.business_id),
        label: String(restaurant.display_name || 'Restaurant'),
        currency: null,
        restaurantId: String(restaurant.id),
        latestPeriod: null,
        latestDocumentId: null,
        statementStatus: 'location_reports',
        locationIds: restaurant.locationIds || [],
        locationNames: restaurant.locationNames || [],
        summary: { outstanding: null, invoiced: null, collected: null, adjusted: null },
      });
      continue;
    }
    const currencies = new Set([
      ...[...balances.keys()].filter((key) => key.startsWith(`${restaurant.id}:`)).map((key) => key.split(':')[1]),
      ...[...documents.keys()].filter((key) => key.startsWith(`${restaurant.id}:`)).map((key) => key.split(':')[1]),
    ]);
    if (!currencies.size) {
      scopes.push({
        scopeKey: `restaurant_settlement:${restaurant.id}`,
        businessId: restaurant.business_id == null ? null : String(restaurant.business_id),
        label: String(restaurant.display_name || 'Restaurant'),
        currency: null,
        restaurantId: String(restaurant.id),
        latestPeriod: null,
        latestDocumentId: null,
        statementStatus: 'none',
        summary: { outstanding: null, invoiced: null, collected: null, adjusted: null },
      });
      continue;
    }
    for (const currency of [...currencies].sort()) {
      const key = `${restaurant.id}:${currency}`;
      const document = documents.get(key) || null;
      const balance = balances.get(key) || null;
      const doc = document?.document || null;
      const orders = Array.isArray(doc?.orders) ? doc.orders : [];
      const payouts = Array.isArray(doc?.payouts) ? doc.payouts : [];
      const invoicedCents = orders.reduce((total, order) => {
        const value = Number(order.totalCents);
        return Number.isSafeInteger(value) && value >= 0 ? total + value : total;
      }, 0);
      const collectedCents = payouts
        .filter((payout) => payout.outcome === 'verified')
        .reduce((total, payout) => {
          const value = Number(payout.amountCents);
          return Number.isSafeInteger(value) && value >= 0 ? total + value : total;
        }, 0);
      scopes.push({
        scopeKey: `restaurant_settlement:${restaurant.id}:${currency}`,
        readOnly: restaurant.standing !== 'finance' || !balance,
        firstPeriod: periodMonth(balance?.created_at),
        businessId: restaurant.business_id == null ? null : String(restaurant.business_id),
        label: String(restaurant.display_name || 'Restaurant'),
        currency,
        restaurantId: String(restaurant.id),
        latestPeriod: document ? periodMonth(document.period_to) : null,
        months: document?.months || [],
        latestDocumentId: document ? String(document.id) : null,
        statementStatus: document ? 'ready' : 'none',
        summary: {
          // Journal closing balance: settlement funds outstanding to the restaurant.
          outstanding: amount(currency, doc ? docNumber(doc, 'closingBalanceCents') : (balance ? balance.balance_cents : null)),
          invoiced: doc ? amount(currency, invoicedCents) : null,
          collected: doc ? amount(currency, collectedCents) : null,
          adjusted: null,
        },
      });
    }
  }

  return {
    hasAccount,
    setupState,
    latestPeriod: aggregatePeriod(scopes),
    statementStatus: aggregateStatus(scopes),
    summary: scopes.length === 1 ? scopes[0].summary : null,
    scopes,
  };
}

async function buildHelperEarnings(userId) {
  const { rows: [helper] } = await pool.query(
    `SELECT u.created_at, u.is_active,
            ARRAY(SELECT DISTINCT currency_code FROM jobs WHERE assigned_helper_id = u.id
                  AND currency_code IS NOT NULL ORDER BY currency_code) AS currencies
       FROM users u WHERE u.id = $1 AND (u.role = 'helper'
         OR EXISTS (SELECT 1 FROM helper_profiles WHERE user_id = u.id)
         OR EXISTS (SELECT 1 FROM settlement_statement_documents WHERE scope_helper_user_id = u.id)
         OR EXISTS (SELECT 1 FROM jobs WHERE assigned_helper_id = u.id))`,
    [userId]);
  const hasAccount = Boolean(helper);
  const setupState = hasAccount ? 'ready' : 'unavailable';

  let documents = new Map();
  if (hasAccount) {
    const { rows } = await pool.query(
      `SELECT d.scope_helper_user_id, d.currency_code, d.period_to, d.document, d.id,
              revision.id AS version_id, revision.revised, revision.state AS version_state
         FROM settlement_statement_documents d
         ${revisionJoin('settlement_original_document_id')}
        WHERE product = 'helper_earnings' AND scope_helper_user_id = $1
        ORDER BY period_to DESC`,
      [userId]);
    documents = indexDocuments(rows, 'scope_helper_user_id', 'helper_earnings');
  }

  const scopes = [...documents.values()].map(document => {
    const currency = document.currency_code;
    const doc = document.document || {};
    return {
      scopeKey: `helper_earnings:${currency}`,
      label: 'Helper earnings',
      currency,
      latestPeriod: periodMonth(document.period_to),
      months: document?.months || [],
      latestDocumentId: String(document.id),
      statementStatus: 'ready',
      summary: {
        payable: amount(currency, docNumber(doc, 'closingPayableCents')),
        earned: amount(currency, docNumber(doc, 'postedEarningsCents')),
        settled: amount(currency, docNumber(doc, 'settledPayoutsCents')),
      },
    };
  });
  for (const currency of helper?.currencies || []) {
    if (!scopes.some(scope => scope.currency === currency)) scopes.push({
      scopeKey: `helper_earnings:${currency}`, label: 'Helper earnings', currency,
      latestPeriod: null, latestDocumentId: null, statementStatus: 'none',
      summary: { payable: null, earned: null, settled: null },
    });
  }
  for (const scope of scopes) {
    scope.firstPeriod = periodMonth(helper.created_at);
    scope.readOnly = !helper.is_active || !helper.currencies?.includes(scope.currency);
  }
  if (hasAccount && !scopes.length) {
    scopes.push({
      scopeKey: 'helper_earnings:pending', readOnly: true,
      label: 'Helper earnings',
      currency: null,
      latestPeriod: null,
      latestDocumentId: null,
      statementStatus: 'none',
      summary: { payable: null, earned: null, settled: null },
    });
  }

  return {
    hasAccount,
    setupState,
    latestPeriod: aggregatePeriod(scopes),
    statementStatus: aggregateStatus(scopes),
    summary: scopes.length === 1 && documents.size ? scopes[0].summary : null,
    scopes,
  };
}

async function buildBusiness(userId) {
  // Mirror the archive: owners, managers with finance access, and explicit
  // statement readers may see their respective business scopes.
  const { rows: candidates } = await pool.query(
    `SELECT DISTINCT b.id, b.business_name AS name, b.created_at, b.currency_code, b.is_active, b.deleted_at,
            ARRAY(${businessCurrencies}) AS currencies, (b.user_id = $1) AS is_owner
       FROM businesses b
       LEFT JOIN business_members bm
         ON bm.business_id = b.id AND bm.member_id = $1 AND bm.status = 'active'
      WHERE b.user_id = $1 OR bm.member_id IS NOT NULL
      ORDER BY b.business_name ASC`,
    [userId]);
  const { memberFinanceReadStanding } = require('./access/financeStanding');
  const businesses = [];
  for (const candidate of candidates) {
    const standing = candidate.is_owner ? 'finance' : await memberFinanceReadStanding(pool, {
      businessId: candidate.id, userId, allowDelegated: true,
    });
    if (standing) businesses.push({ ...candidate, readOnly: standing === 'issued_statements' });
  }

  const businessIds = businesses.map((row) => Number(row.id));
  let documents = new Map();
  if (businessIds.length) {
    const { rows } = await pool.query(
      `SELECT d.scope_business_id, d.currency_code, d.period_to, d.document, d.id,
              revision.id AS version_id, revision.revised, revision.state AS version_state
         FROM settlement_statement_documents d
         ${revisionJoin('settlement_original_document_id')}
        WHERE product = 'business' AND scope_business_id = ANY($1::bigint[])
        ORDER BY period_to DESC`,
      [businessIds]);
    documents = indexDocuments(rows, 'scope_business_id', 'business');
  }

  const scopes = [];
  for (const business of businesses) {
    const currencies = [...documents.keys()]
      .filter((key) => key.startsWith(`${business.id}:`))
      .map((key) => key.split(':')[1])
      .sort();
    if (!business.readOnly) {
      for (const currency of business.currencies || []) {
        if (!currencies.includes(currency)) currencies.push(currency);
      }
    }
    if (!currencies.length) {
      if (business.readOnly) continue;
      scopes.push({
        scopeKey: `business:${business.id}`,
        label: String(business.name || 'Business'),
        currency: business.currency_code || null,
        firstPeriod: periodMonth(business.created_at),
        readOnly: business.readOnly || !business.is_active || Boolean(business.deleted_at),
        businessId: String(business.id),
        latestPeriod: null,
        latestDocumentId: null,
        statementStatus: 'none',
        summary: { outstanding: null, invoiced: null, collected: null, adjusted: null },
      });
      continue;
    }
    for (const currency of currencies) {
      const document = documents.get(`${business.id}:${currency}`);
      const receivables = document?.document?.receivables || {};
      scopes.push({
        scopeKey: `business:${business.id}:${currency}`,
        firstPeriod: periodMonth(business.created_at),
        readOnly: business.readOnly || !business.is_active || Boolean(business.deleted_at),
        label: String(business.name || 'Business'),
        currency,
        businessId: String(business.id),
        latestPeriod: periodMonth(document?.period_to),
        months: document?.months || [],
        latestDocumentId: document ? String(document.id) : null,
        statementStatus: document ? 'ready' : 'none',
        summary: {
          outstanding: amount(currency, docNumber(receivables, 'closingOutstandingCents')),
          invoiced: amount(currency, docNumber(receivables, 'invoicedCents')),
          collected: amount(currency, docNumber(receivables, 'collectedOrAdjustedCents')),
          // The service folds adjustments into collectedOrAdjustedCents; no
          // separate adjusted figure exists, so this stays explicitly null.
          adjusted: null,
        },
      });
    }
  }

  const hasAccount = scopes.length > 0;
  const setupState = hasAccount ? 'ready' : 'unavailable';
  return {
    hasAccount,
    setupState,
    latestPeriod: aggregatePeriod(scopes),
    statementStatus: aggregateStatus(scopes),
    summary: scopes.length === 1 && documents.size ? scopes[0].summary : null,
    scopes,
  };
}

// ── Entry point ──────────────────────────────────────────────────────────────

async function getStatementCenter(userId) {
  const products = {};
  const builders = {
    oxsteedCredit: buildOxsteedCredit,
    restaurantCredit: buildRestaurantCredit,
    restaurantSettlement: buildRestaurantSettlement,
    helperEarnings: buildHelperEarnings,
    business: buildBusiness,
  };
  for (const [key, builder] of Object.entries(builders)) {
    try {
      products[key] = await builder(userId);
    } catch (error) {
      logger.warn('statement center product failed', { product: key, error: error.message });
      products[key] = failedProduct();
    }
    // D-746: freshness rides the same latestPeriod every builder already
    // computes, so a failed product (latestPeriod null) reports 'none'
    // instead of a stale warning for a load error.
    for (const scope of products[key].scopes) {
      scope.freshness = assessDatasetFreshness(scope.latestPeriod);
    }
    products[key] = { ...products[key], freshness: assessDatasetFreshness(products[key].latestPeriod) };
  }
  return { generatedAt: new Date().toISOString(), products };
}

module.exports = { getStatementCenter };
