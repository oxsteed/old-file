'use strict';
/**
 * DB-backed pricing registry service. Reads fall back to the seed rules in
 * pricingRegistry.js when the table is absent or empty, so a deploy that
 * lands code before its migration still quotes the rates in force.
 * Money changes are draft -> two-admin approval (approver must differ from
 * creator, enforced here and by table CHECK) -> effective-dated activation.
 * Rollback clones the superseded rule as a new active version; history is
 * never rewritten. Every transition writes pricing_rule_audit.
 */
const registry = require('./pricingRegistry');

function rowToRule(row) {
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
  };
}

async function loadRules(db, { status = 'active' } = {}) {
  try {
    const { rows } = await db.query(
      'SELECT * FROM pricing_rules WHERE status = $1 ORDER BY channel, version DESC', [status]);
    if (!rows.length && status === 'active') return registry.SEED_RULES;
    return rows.map(rowToRule);
  } catch {
    return status === 'active' ? registry.SEED_RULES : [];
  }
}

async function quoteWithDb(db, input) {
  const rules = await loadRules(db);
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

async function createDraft(db, { channel, changes = {}, effectiveFrom = null, createdBy }) {
  const base = registry.findRule(await loadRules(db), { channel });
  if (!base) { const e = new Error(`Unknown channel: ${channel}`); e.code = 'pricing_rule_missing'; throw e; }
  const next = { ...base };
  for (const key of EDITABLE) if (key in changes) next[key] = changes[key];
  // Tax category is not editable per draft: a category change is a tax
  // classification decision and must ship as reviewed code, not a form edit.
  const stripeTaxCode = registry.resolveStripeTaxCode(next.taxCategory);
  const { rows: maxRows } = await db.query(
    'SELECT COALESCE(MAX(version),0) AS v FROM pricing_rules WHERE channel = $1', [channel]);
  const version = Number(maxRows[0].v) + 1;
  const { rows } = await db.query(
    `INSERT INTO pricing_rules
       (channel, persona, tax_category, stripe_tax_code, fee_type, rate_bps,
        max_rate_bps, flat_minor_usd, min_minor_usd, max_minor_usd, payer,
        country, currency, invite_only, version, status, effective_from, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'draft',
             COALESCE($16::timestamptz, now()), $17) RETURNING *`,
    [channel, next.persona, next.taxCategory, stripeTaxCode, next.feeType,
     next.rateBps, next.maxRateBps || null, next.flatMinorUsd, next.minMinorUsd,
     next.maxMinorUsd, next.payer, next.country, next.currency,
     Boolean(next.inviteOnly), version, effectiveFrom, createdBy]);
  await audit(db, rows[0].id, 'draft_created', createdBy, { channel, changes });
  return rowToRule(rows[0]);
}

async function approveDraft(db, { ruleId, approvedBy }) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT * FROM pricing_rules WHERE id = $1 FOR UPDATE', [ruleId]);
    if (!rows.length) { const e = new Error('Draft not found'); e.code = 'pricing_draft_missing'; throw e; }
    const draft = rows[0];
    if (draft.status !== 'draft') { const e = new Error('Only a draft can be approved'); e.code = 'pricing_not_draft'; throw e; }
    if (draft.created_by && String(draft.created_by) === String(approvedBy)) {
      const e = new Error('A second admin must approve a pricing change');
      e.code = 'pricing_two_admin_required'; throw e;
    }
    // Supersede the currently active rule for the same scope at the
    // draft's effective date; in-flight quotes keep their snapshots.
    await client.query(
      `UPDATE pricing_rules SET status = 'superseded', effective_to = $2, updated_at = now()
        WHERE channel = $1 AND status = 'active' AND id <> $3
          AND COALESCE(country,'') = COALESCE($4,'')
          AND COALESCE(currency,'') = COALESCE($5,'')`,
      [draft.channel, draft.effective_from, draft.id, draft.country, draft.currency]);
    const { rows: updated } = await client.query(
      `UPDATE pricing_rules SET status = 'active', approved_by = $2, updated_at = now()
        WHERE id = $1 RETURNING *`, [ruleId, approvedBy]);
    await audit(client, ruleId, 'approved', approvedBy, { channel: draft.channel, version: draft.version });
    await client.query('COMMIT');
    return rowToRule(updated[0]);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally { client.release(); }
}

async function rollback(db, { channel, actorId }) {
  const { rows } = await db.query(
    `SELECT * FROM pricing_rules WHERE channel = $1 AND status = 'superseded'
      ORDER BY version DESC LIMIT 1`, [channel]);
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
  { channel: 'job', amountMinor: 100000, currency: 'HTG' },
  { channel: 'food', amountMinor: 5000, currency: 'USD' },
  { channel: 'retail', amountMinor: 2500, currency: 'USD' },
  { channel: 'verify_optional', amountMinor: 100, currency: 'USD' },
]);

function impactPreview({ currentRules, draftRule }) {
  const withDraft = [...(currentRules || registry.SEED_RULES)
    .filter((r) => r.channel !== draftRule.channel),
    { ...draftRule, status: 'active', effectiveFrom: new Date(0).toISOString(), effectiveTo: null }];
  return IMPACT_BASKETS.map((basket) => {
    const before = registry.quote({ ...basket, rules: currentRules || registry.SEED_RULES });
    const after = registry.quote({ ...basket, rules: withDraft });
    return { ...basket, beforeFeeMinor: before.feeMinor, afterFeeMinor: after.feeMinor,
      deltaFeeMinor: after.feeMinor - before.feeMinor };
  });
}

module.exports = {
  rowToRule, loadRules, quoteWithDb, snapshotQuote,
  createDraft, approveDraft, rollback, impactPreview, IMPACT_BASKETS,
};
