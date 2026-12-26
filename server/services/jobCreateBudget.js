'use strict';

const { AppError } = require('../middleware/errorHandler');
const { normalizeCurrency, currencyExponent, toMinor } = require('../validation/money');
const { MAX_BUDGET_CENTS } = require('../validation/jobSchema');

const given = (v) => v !== undefined && v !== null && (typeof v !== 'string' || v.trim() !== '');

function invalid(field, code) {
  throw new AppError('Validation failed', 422, 'validation_failed', { [field]: code });
}

function resolveCurrency(requested, fallback) {
  // Null/empty were omitted by historical callers. An actual explicit
  // value must be an exact supported denomination; never truncate it.
  const explicit = requested !== undefined && requested !== null && requested !== '';
  const currency = normalizeCurrency(explicit ? requested : fallback);
  if (!currency) throw new AppError('Unsupported currency', 400, 'validation_failed', { currency_code: 'currency_unsupported' });
  return { currency, explicit };
}

function canonicalMinor(value, field) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value.trim()))) invalid(field, 'invalid');
  const n = Number(value);
  if (!Number.isSafeInteger(n)) invalid(field, 'invalid');
  if (n < 0) invalid(field, 'budget_negative');
  if (n > MAX_BUDGET_CENTS) invalid(field, 'budget_too_large');
  return n;
}

function explicitMajor(value, currency, field) {
  if (typeof value !== 'number' && typeof value !== 'string') invalid(field, 'invalid');
  let text = String(value).trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) invalid(field, 'invalid');
  if (text.startsWith('.')) text = '0' + text;
  const n = toMinor(text, currency);
  if (n === null) invalid(field, 'invalid');
  return canonicalMinor(n, field);
}

function assertMirrorBound(value, currency, field) {
  // jobs.budget_min/max have a legacy NUMERIC(10,2) mirror. For a
  // 0-decimal currency, its integer capacity is smaller than INT minor.
  // Currency minor remains canonical, including 3-decimal currencies
  // whose old 2-decimal mirror cannot express the final fractional digit.
  if (currencyExponent(currency) === 0 && value > 99_999_999) invalid(field, 'budget_too_large');
}

/** Create-only input boundary. Edits/legacy two-decimal aliases retain
 * their established schema contract. Explicit currency amounts are exact
 * native minor units, and contradictory major aliases cannot override them.
 */
function normalizeCreateBudget(input, { currency, explicit }) {
  const type = input.budget_type || (given(input.budget) ? 'fixed' : 'open');
  if (type === 'open') return { budget_type: type };
  const exponent = currencyExponent(currency);
  const hasLegacy = ['budget', 'budget_min', 'budget_max'].some((k) => given(input[k]));
  if (!explicit && exponent !== 2 && hasLegacy) {
    invalid('currency_code', 'currency_unsupported');
  }

  const out = { budget_type: type };
  for (const [field, major] of [['budget_min_cents', 'budget_min'], ['budget_max_cents', 'budget_max']]) {
    const candidates = [];
    if (given(input[field])) candidates.push(canonicalMinor(input[field], field));
    if (explicit) {
      if (given(input[major])) candidates.push(explicitMajor(input[major], currency, field));
      if (given(input.budget)) candidates.push(explicitMajor(input.budget, currency, field));
      if (candidates.some((n) => n !== candidates[0])) invalid(field, 'budget_conflict');
    }
    if (candidates.length) {
      assertMirrorBound(candidates[0], currency, field);
      out[field] = candidates[0];
    }
  }
  // Existing no-code 2-decimal callers continue using the historical
  // major aliases and rounding; canonical fields retain precedence.
  if (!explicit && exponent === 2) {
    for (const field of ['budget', 'budget_min', 'budget_max']) {
      if (given(input[field])) out[field] = input[field];
    }
  }
  return out;
}

module.exports = { normalizeCreateBudget, resolveCurrency };
