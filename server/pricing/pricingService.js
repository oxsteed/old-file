'use strict';
/**
 * DB-backed pricing registry service (D-2487).
 *
 * Reads: the effective rule set is active + superseded rows whose
 * effective window covers now, so approving a future-dated draft never
 * breaks today's quotes and the public page never shows a future rate
 * early. Seed rules are used only when the table is absent/empty
 * (code landed before its migration); a DB error with a warm cache
 * serves the cache, and with no cache it fails closed instead of
 * silently reverting to seed rates an admin may have replaced.
 *
 * Writes: draft -> second-admin approval -> effective-dated activation.
 * Every draft field is validated here (the table CHECKs are a backstop,
 * not the validation layer). Rollback drafts the prior rule for the
 * same channel AND scope. History is never rewritten.
 */
const registry = require('./pricingRegistry');
const { isValidCurrencyCode } = require('../utils/currencyPrecision');

function rowToRule(row) {
  const meta = registry.CHANNEL_META[row.channel] || {};
  return {
    id: row.id, channel: row.channel, persona: row.persona,
    taxCategory: row.tax_category, stripeTaxCode: row.stripe_tax_code,
    feeType: row.fee_type, rateBps: row.rate_bps, maxRateBps: row.max_rate_bps,
    flatMinorUsd: row.flat_minor_usd == null ? null : Number(row.flat_minor_usd),
    minMinorUsd: row.min_minor_usd == null ? null : Number(row.min_minor_usd),
    maxMinorUsd: row.max_minor_usd == null ? null : Number(row.max_minor_usd),
    payer: row.payer, country: row.country, currency: row.currency,
    inviteOnly: row.invite_only, version: row.version, status: row.status,
    effectiveFrom: row.effective_from, effectiveTo: row.effective_to,
    createdBy: row.created_by, approvedBy: row.approved_by,
    cashbackEligible: Boolean(meta.cashbackEligible),
    payoutTiming: meta.payoutTiming || 'after_completion',
    isDefaultRate: Boolean(meta.isDefaultRate),
  };
}

function isMissingTable(err) {
  return err && (err.code === '42P01' || /pricing_rules/.test(String(err.message || '')) && /does not exist|relation/.test(String(err.message || '')));
}

async function loadRules(db, { status = null } = {}) {
  try {
    const { rows } = status
      ? await db.query('SELECT * FROM pricing_rules WHERE status = $1 ORDER BY channel, version DESC', [status])
      : await db.query("SELECT * FROM pricing_rules WHERE status IN ('active','superseded') ORDER BY channel, version DESC");
    if (!rows.length) {
      // Empty table: migration has not seeded yet. Seeds are the rates
      // in force in code, so quoting them is truthful; drafts/superseded
      // admin lists are honestly empty.
      return status && status !== 'active' ? [] : registry.SEED_RULES;
    }
    const rules = rows.map(rowToRule);
    // A status-filtered admin list omits the still-effective predecessor
    // of a scheduled rate. Never let it replace the full money-rule cache.
    if (!status) registry.setActiveRules(rules);
    return rules;
  } catch (err) {
    if (isMissingTable(err)) return status && status !== 'active' ? [] : registry.SEED_RULES;
    if (!status && registry.activeRulesAgeMs() !== Infinity) return registry.activeRules();
    const e = new Error('Pricing registry is unavailable');
    e.code = 'pricing_registry_unavailable';
    e.cause = err;
    throw e;
  }
}

async function quoteWithDb(db, input) {
  const rules = await loadRules(db);
  // Page = charge for country-fee jobs too: when FEATURE_COUNTRY_FEES
  // is on, the job charge path (paymentRailPolicy.computeFees) prices
  // from the country policy, so the quote overlays that policy as a
  // scoped job rule instead of publishing the global rate.
  if (input && input.channel === 'job' && input.country) {
    const flags = require('../services/paymentLayerFlags');
    const { normalizeCountryCode } = require('../validation/countries');
    // getCountryPolicy's charge-path fallback to US is inappropriate for
    // a public preview of an unrecognized country. Keep registry semantics.
    const country = normalizeCountryCode(input.country);
    if (flags.isEnabled('COUNTRY_FEES') && country === input.country) {
      const railPolicy = require('../services/paymentRailPolicy');
      let policy;
      try {
        policy = await railPolicy.getCountryPolicy(db, country);
      } catch (cause) {
        const error = new Error('Country pricing policy is unavailable');
        error.code = 'pricing_registry_unavailable';
        error.cause = cause;
        throw error;
      }
      if (policy) {
        const currency = input.currency === undefined ? 'USD' : String(input.currency || '').toUpperCase();
        const base = registry.findRule(rules, { channel: 'job', country, currency })
          || registry.findRule(rules, { channel: 'job' });
        if (!base) return registry.quote({ ...input, rules });
        const bps = Number(policy.platform_fee_bps);
        const creditBps = Number(policy.credit_fee_discount_bps ?? 0);
        const min = Number(policy.platform_fee_min_minor ?? 0);
        if (policy.platform_fee_bps == null || !Number.isSafeInteger(bps) || bps < 0 || bps > 10000
            || !Number.isSafeInteger(creditBps) || creditBps < 0 || creditBps > 10000
            || !Number.isSafeInteger(min) || min < 0 || !isValidCurrencyCode(policy.default_currency)) {
          const error = new Error('Country pricing policy is unavailable');
          error.code = 'pricing_registry_unavailable';
          throw error;
        }
        const discount = input.paymentMethod === 'oxsteed_credit' ? Math.min(bps, creditBps) : 0;
        const scoped = {
          ...base,
          country, currency, feeType: 'commission', payer: 'seller',
          rateBps: bps - discount,
          // The charge path applies a rate in the actual currency, but
          // the native minimum only in the policy's default currency.
          minMinorUsd: currency === policy.default_currency ? min : null,
          maxMinorUsd: null, maxRateBps: null,
          version: (base.version || 0) + 1000,
        };
        return registry.quote({ ...input, rules: [scoped] });
      }
    }
  }
  return registry.quote({ ...input, rules });
}

async function snapshotQuote(db, { quote, subjectType = null, subjectId = null, createdBy = null }) {
  const { rows } = await db.query(
    `INSERT INTO pricing_quotes
       (channel, subject_type, subject_id, currency, country, amount_minor,
        fee_minor, customer_pays_minor, seller_receives_minor, cashback_minor,
        stripe_tax_code, rule_version, quote, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
    [quote.channel, subjectType, subjectId, quote.currency, quote.country,
     quote.amountMinor, quote.feeMinor, quote.customerPaysMinor,
     quote.sellerReceivesMinor, quote.cashbackMinor, quote.stripeTaxCode,
     quote.ruleVersion, JSON.stringify(quote), createdBy]);
  return rows[0];
}

async function audit(client, ruleId, action, actorId, detail = {}) {
  await client.query(
    'INSERT INTO pricing_rule_audit (rule_id, action, actor_id, detail) VALUES ($1,$2,$3,$4)',
    [ruleId, action, actorId, JSON.stringify(detail)]);
}

const EDITABLE = ['rateBps', 'maxRateBps', 'flatMinorUsd', 'minMinorUsd', 'maxMinorUsd', 'payer', 'country', 'currency', 'inviteOnly'];

function invalid(message) {
  const e = new Error(message);
  e.code = 'pricing_invalid_draft';
  return e;
}

function validateChanges(base, changes) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw invalid('changes must be an object');
  const unknown = Object.keys(changes).filter((k) => !EDITABLE.includes(k));
  if (unknown.length) throw invalid(`Unknown pricing fields: ${unknown.join(', ')}`);
  const next = { ...base };
  for (const key of EDITABLE) if (key in changes) next[key] = changes[key];
  const intIn = (value, lo, hi, name, { nullable = true } = {}) => {
    if (value == null) {
      if (!nullable) throw invalid(`${name} is required`);
      return null;
    }
    if (!Number.isSafeInteger(value) || value < lo || value > hi) {
      throw invalid(`${name} must be an integer between ${lo} and ${hi}`);
    }
    return value;
  };
  next.rateBps = intIn(next.rateBps, 0, 10000, 'rateBps');
  next.maxRateBps = intIn(next.maxRateBps, 0, 10000, 'maxRateBps');
  next.flatMinorUsd = intIn(next.flatMinorUsd, 0, 100000000, 'flatMinorUsd');
  next.minMinorUsd = intIn(next.minMinorUsd, 0, 100000000, 'minMinorUsd');
  next.maxMinorUsd = intIn(next.maxMinorUsd, 0, 100000000, 'maxMinorUsd');
  // A scoped draft is planning-only, but its simulated denomination must
  // still be explicit: USD minor-unit numerals cannot silently become HTG.
  if (next.currency && next.currency !== 'USD' && next.currency !== base.currency) {
    const monetary=next.feeType==='flat'?['flatMinorUsd']:next.feeType==='commission'?['minMinorUsd','maxMinorUsd']:[];
    if (monetary.some(k=>base[k]!=null && !Object.hasOwn(changes,k))) {
      throw invalid('Monetary values inherited into a new currency must be explicitly set or cleared');
    }
  }
  if (next.minMinorUsd != null && next.maxMinorUsd != null && next.minMinorUsd > next.maxMinorUsd) {
    throw invalid('minMinorUsd cannot exceed maxMinorUsd');
  }
  if (!['customer', 'seller'].includes(next.payer)) throw invalid('payer must be customer or seller');
  if (next.country != null && !/^[A-Z]{2}$/.test(next.country)) throw invalid('country must be a two-letter code');
  if (next.currency != null && !isValidCurrencyCode(next.currency)) throw invalid('currency must be a valid currency code');
  if (typeof next.inviteOnly !== 'boolean') throw invalid('inviteOnly must be a boolean');
  // A draft must price its channel in the shape the channel charges:
  // commission needs a rate, band needs a ceiling, flat may stay
  // unpriced only for featured_placement (still not orderable).
  if (next.feeType === 'commission' && next.rateBps == null) throw invalid('commission rules need rateBps');
  if (next.feeType === 'band' && next.maxRateBps == null) throw invalid('band rules need maxRateBps');
  if (next.feeType === 'flat' && next.flatMinorUsd == null && next.channel !== 'featured_placement') {
    throw invalid('flat rules need flatMinorUsd');
  }
  // Templates are free by standing decision; a draft cannot re-price
  // them through the registry back door.
  if (next.channel === 'templates' && next.flatMinorUsd !== 0) {
    throw invalid('Business templates are free and cannot be priced');
  }
  return next;
}

async function createDraft(db, { channel, changes = {}, effectiveFrom = null, createdBy }) {
  const scope = {
    country: changes && 'country' in changes ? changes.country : null,
    currency: changes && 'currency' in changes ? changes.currency : null,
  };
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // Rare administrative writes serialize before deriving the baseline,
    // allocating a version, or selecting an approval cut. Ordinary readers
    // continue to use the committed published book.
    await client.query('LOCK TABLE pricing_rules IN SHARE ROW EXCLUSIVE MODE');
    const {rows:published} = await client.query("SELECT * FROM pricing_rules WHERE status IN ('active','superseded') ORDER BY channel,version DESC");
    const {rows:[clock]} = await client.query('SELECT clock_timestamp() AS now');
    const rules = published.length ? published.map(rowToRule) : registry.SEED_RULES;
    const base = registry.findRule(rules, { channel, ...scope, at:clock.now })
      || registry.findRule(rules, { channel, at:clock.now });
    if (!base) { const e = new Error(`Unknown channel: ${channel}`); e.code = 'pricing_rule_missing'; throw e; }
    const next = validateChanges(base, changes);
    if (effectiveFrom != null) {
      const when = new Date(effectiveFrom).getTime();
      if (!Number.isFinite(when)) throw invalid('effectiveFrom must be a valid date');
      if (when < new Date(clock.now).getTime() - 60000) throw invalid('effectiveFrom cannot be in the past');
    }
    const stripeTaxCode = registry.resolveStripeTaxCode(next.taxCategory);
    const { rows: maxRows } = await client.query(
      `SELECT COALESCE(MAX(version),0) AS v FROM pricing_rules
        WHERE channel = $1 AND COALESCE(country,'') = COALESCE($2,'')
          AND COALESCE(currency,'') = COALESCE($3,'')`,
      [channel, next.country, next.currency]);
    const version = Number(maxRows[0].v) + 1;
    const { rows } = await client.query(
      `INSERT INTO pricing_rules
         (channel, persona, tax_category, stripe_tax_code, fee_type, rate_bps,
          max_rate_bps, flat_minor_usd, min_minor_usd, max_minor_usd, payer,
          country, currency, invite_only, version, status, effective_from, created_by, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'draft',
               COALESCE($16::timestamptz, clock_timestamp()), $17,clock_timestamp(),clock_timestamp()) RETURNING *`,
      [channel, next.persona, next.taxCategory, stripeTaxCode, next.feeType,
       next.rateBps, next.maxRateBps ?? null, next.flatMinorUsd, next.minMinorUsd,
       next.maxMinorUsd, next.payer, next.country, next.currency,
       Boolean(next.inviteOnly), version, effectiveFrom, createdBy]);
    await audit(client, rows[0].id, 'draft_created', createdBy, { channel, changes });
    await client.query('COMMIT');
    return rowToRule(rows[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally { client.release(); }
}

async function approveDraft(db, { ruleId, approvedBy }) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE pricing_rules IN SHARE ROW EXCLUSIVE MODE');
    const { rows } = await client.query(
      'SELECT * FROM pricing_rules WHERE id = $1 FOR UPDATE', [ruleId]);
    if (!rows.length) { const e = new Error('Draft not found'); e.code = 'pricing_draft_missing'; throw e; }
    const draft = rows[0];
    if (draft.status !== 'draft') { const e = new Error('Only a draft can be approved'); e.code = 'pricing_not_draft'; throw e; }
    if (!approvedBy || (draft.created_by && String(draft.created_by) === String(approvedBy))) {
      const e = new Error('A second admin must approve a pricing change');
      e.code = 'pricing_two_admin_required'; throw e;
    }
    if (draft.country != null || draft.currency != null) {
      const e = new Error('Country pricing is planning-only until charge-path parity is verified');
      e.code = 'pricing_scope_charge_parity_pending'; throw e;
    }
    // Use the database clock after taking the exclusive writer lock; a
    // default or elapsed scheduled date is not permission to rewrite history.
    // Preserve fractional precision by transmitting the cut as text.
    const {rows:[clock]} = await client.query(`
      SELECT clock_timestamp()::text AS approval_at`);
    const {rows:[cut]} = await client.query(`
      SELECT GREATEST(effective_from,$2::timestamptz)::text AS effective_at
      FROM pricing_rules WHERE id=$1`,[ruleId,clock.approval_at]);
    const {rows:conflicts} = await client.query(`
      SELECT id FROM pricing_rules
       WHERE channel=$1 AND country IS NULL AND currency IS NULL
         AND status IN ('active','superseded')
         AND (version >= $2 OR updated_at > (SELECT created_at FROM pricing_rules WHERE id=$3)
              OR effective_from > (SELECT created_at FROM pricing_rules WHERE id=$3)
              OR effective_from >= $4::timestamptz OR effective_from > $5::timestamptz)
       LIMIT 1`,[draft.channel,draft.version,ruleId,cut.effective_at,clock.approval_at]);
    if (conflicts.length) {
      const e = new Error('A newer or scheduled published rate exists; review and create a fresh draft');
      e.code = 'pricing_schedule_conflict'; throw e;
    }
    // Close only the prior interval that crosses the approved cut. Older
    // closed intervals and future rules are never shortened retroactively.
    await client.query(
      `UPDATE pricing_rules SET status='superseded', effective_to=$2, updated_at=$3::timestamptz
        WHERE channel=$1 AND status IN ('active','superseded')
          AND country IS NULL AND currency IS NULL
          AND effective_from < $2::timestamptz
          AND (effective_to IS NULL OR effective_to > $2::timestamptz)`,
      [draft.channel,cut.effective_at,clock.approval_at]);
    const {rows:updated}=await client.query(
      `UPDATE pricing_rules SET status='active', approved_by=$2,
         effective_from=$3::timestamptz, updated_at=$4::timestamptz
       WHERE id=$1 RETURNING *`,[ruleId,approvedBy,cut.effective_at,clock.approval_at]);
    await audit(client,ruleId,'approved',approvedBy,{channel:draft.channel,version:draft.version,
      proposedEffectiveFrom:draft.effective_from,approvedEffectiveFrom:cut.effective_at,approvalAt:clock.approval_at});
    await client.query('COMMIT');
    await loadRules(db).catch(() => {});
    return rowToRule(updated[0]);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally { client.release(); }
}

async function rollback(db, { channel, country = null, currency = null, actorId }) {
  const { rows } = await db.query(
    `SELECT * FROM pricing_rules WHERE channel = $1 AND status = 'superseded'
       AND COALESCE(country,'') = COALESCE($2,'')
       AND COALESCE(currency,'') = COALESCE($3,'')
      ORDER BY version DESC LIMIT 1`, [channel, country, currency]);
  if (!rows.length) { const e = new Error('No superseded rule to roll back to'); e.code = 'pricing_no_rollback'; throw e; }
  const prior = rowToRule(rows[0]);
  const draft = await createDraft(db, {
    channel, createdBy: actorId,
    changes: {
      rateBps: prior.rateBps, maxRateBps: prior.maxRateBps,
      flatMinorUsd: prior.flatMinorUsd, minMinorUsd: prior.minMinorUsd,
      maxMinorUsd: prior.maxMinorUsd, payer: prior.payer,
      country: prior.country, currency: prior.currency, inviteOnly: prior.inviteOnly,
    },
  });
  await audit(db, draft.id, 'rollback_drafted', actorId, { channel, fromVersion: prior.version });
  // Rollback still needs a second admin: it returns a draft, never activates.
  return draft;
}

const IMPACT_BASKETS = Object.freeze([
  { channel: 'job', amountMinor: 10000, currency: 'USD' },
  { channel: 'job', amountMinor: 100000, currency: 'HTG', country: 'HT' },
  { channel: 'qr', amountMinor: 10000, currency: 'USD' },
  { channel: 'consulting', amountMinor: 10000, currency: 'USD' },
  { channel: 'food', amountMinor: 5000, currency: 'USD' },
  { channel: 'retail', amountMinor: 2500, currency: 'USD' },
  { channel: 'delivery', amountMinor: 1500, currency: 'USD' },
  { channel: 'verify_optional', amountMinor: 100, currency: 'USD' },
  { channel: 'station_cashout', amountMinor: 10000, currency: 'USD' },
]);

function impactPreview({ currentRules, draftRule }) {
  const current = currentRules || registry.SEED_RULES;
  // Replace only the draft's own channel+scope; scoped variants of the
  // same channel keep quoting in the after picture.
  const withDraft = [
    ...current.filter((r) => !(
      r.channel === draftRule.channel
      && (r.country || null) === (draftRule.country || null)
      && (r.currency || null) === (draftRule.currency || null)
    )),
    { ...draftRule, status: 'active', effectiveFrom: new Date(0).toISOString(), effectiveTo: null },
  ];
  // Ensure an explicitly requested planning scope receives a hypothetical
  // basket, even when the fixed illustrative baskets do not cover it.
  const baskets=[...IMPACT_BASKETS];
  const example={channel:draftRule.channel,currency:draftRule.currency||'USD',country:draftRule.country||null,
    amountMinor:IMPACT_BASKETS.find(b=>b.channel===draftRule.channel)?.amountMinor||10000};
  if(!baskets.some(b=>b.channel===example.channel&&b.currency===example.currency&&(b.country||null)===example.country))baskets.push(example);
  return baskets.map((basket) => {
    const quoteOrNull = (rules) => {
      try { return registry.quote({ ...basket, rules }); } catch { return null; }
    };
    const before = quoteOrNull(current);
    const after = quoteOrNull(withDraft);
    return {
      ...basket,
      beforeFeeMinor: before ? before.feeMinor : null,
      afterFeeMinor: after ? after.feeMinor : null,
      deltaFeeMinor: before && after ? after.feeMinor - before.feeMinor : null,
    };
  });
}

module.exports = {
  rowToRule, loadRules, quoteWithDb, snapshotQuote,
  createDraft, approveDraft, rollback, impactPreview, IMPACT_BASKETS,
  validateChanges,
};
