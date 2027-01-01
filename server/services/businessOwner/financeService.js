'use strict';
const {PLATFORM_CURRENCY_MINOR_UNITS}=require('../../utils/platformCurrencies');
// Groups 5-6 items 231 (invoice overview), 232 (refund request tracker),
// 233 (payout reconciliation), 234 (expense categories). Read models plus
// owner bookkeeping; nothing here moves money.
const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const { fail, invalid, text, int } = require('./common');

const BASE = ['materials', 'labor', 'vehicle', 'software', 'marketing', 'equipment', 'utilities', 'other'];
const toCents = expr => `ROUND(COALESCE(${expr},0)*100)::bigint`;

// 231: aging buckets on open invoices + month totals.
// D-2172 (BO-B10): invoices carry a per-row currency_code snapshotted at
// creation, so money totals group by that currency. When more than one
// currency is present the combined money fields are null (never an
// unqualified mixed sum); counts still combine. by_currency always carries
// the per-currency totals the UI renders.
const INVOICE_TOTALS = `
      COUNT(*) FILTER (WHERE status='draft')::int AS drafts,
      COUNT(*) FILTER (WHERE status NOT IN ('draft','paid','void','cancelled'))::int AS open_count,
      COALESCE(SUM(${toCents('total')} - ${toCents('amount_paid')}) FILTER (WHERE status NOT IN ('draft','paid','void','cancelled')),0)::bigint AS outstanding_cents,
      COALESCE(SUM(${toCents('total')} - ${toCents('amount_paid')}) FILTER (WHERE status NOT IN ('draft','paid','void','cancelled') AND (due_date IS NULL OR due_date >= CURRENT_DATE)),0)::bigint AS current_cents,
      COALESCE(SUM(${toCents('total')} - ${toCents('amount_paid')}) FILTER (WHERE status NOT IN ('draft','paid','void','cancelled') AND due_date < CURRENT_DATE AND due_date >= CURRENT_DATE - 30),0)::bigint AS d1_30_cents,
      COALESCE(SUM(${toCents('total')} - ${toCents('amount_paid')}) FILTER (WHERE status NOT IN ('draft','paid','void','cancelled') AND due_date < CURRENT_DATE - 30 AND due_date >= CURRENT_DATE - 60),0)::bigint AS d31_60_cents,
      COALESCE(SUM(${toCents('total')} - ${toCents('amount_paid')}) FILTER (WHERE status NOT IN ('draft','paid','void','cancelled') AND due_date < CURRENT_DATE - 60 AND due_date >= CURRENT_DATE - 90),0)::bigint AS d61_90_cents,
      COALESCE(SUM(${toCents('total')} - ${toCents('amount_paid')}) FILTER (WHERE status NOT IN ('draft','paid','void','cancelled') AND due_date < CURRENT_DATE - 90),0)::bigint AS d90_plus_cents,
      COALESCE(SUM(${toCents('total')}) FILTER (WHERE status NOT IN ('draft','void','cancelled') AND issue_date >= date_trunc('month', CURRENT_DATE)),0)::bigint AS invoiced_this_month_cents,
      -- D-2034 (BOR-B5): a cancelled or draft invoice with a stale paid_at
      -- collected nothing; only live statuses count as collected.
      COALESCE(SUM(${toCents('amount_paid')}) FILTER (WHERE paid_at >= date_trunc('month', NOW()) AND status NOT IN ('draft','void','cancelled')),0)::bigint AS collected_this_month_cents`;
const INVOICE_MONEY_FIELDS = ['outstanding_cents', 'current_cents', 'd1_30_cents', 'd31_60_cents',
  'd61_90_cents', 'd90_plus_cents', 'invoiced_this_month_cents', 'collected_this_month_cents'];
async function invoiceOverview(businessId) {
  const { rows: byCurrency } = await pool.query(
    `SELECT currency_code, ${INVOICE_TOTALS} FROM business_invoices WHERE business_id=$1 GROUP BY currency_code ORDER BY currency_code`,
    [businessId]);
  const { rows: overdue } = await pool.query(`SELECT id, invoice_number, client_name, due_date, currency_code, (${toCents('total')} - ${toCents('amount_paid')}) AS balance_cents, CURRENT_DATE - due_date AS days_overdue
    FROM business_invoices WHERE business_id=$1 AND status NOT IN ('draft','paid','void','cancelled') AND due_date < CURRENT_DATE ORDER BY due_date LIMIT 20`, [businessId]);
  // D-2034 (BOR-B4): the list caps at 20; the total must not lie about it.
  const { rows: [oc] } = await pool.query(`SELECT COUNT(*)::int AS n FROM business_invoices
    WHERE business_id=$1 AND status NOT IN ('draft','paid','void','cancelled') AND due_date < CURRENT_DATE`, [businessId]);
  const { rows: [b] } = await pool.query('SELECT currency_code FROM businesses WHERE id=$1', [businessId]);
  const mixed = byCurrency.length > 1;
  const totals = byCurrency.length === 1
    ? { ...byCurrency[0] }
    : { drafts: 0, open_count: 0, ...Object.fromEntries(INVOICE_MONEY_FIELDS.map((f) => [f, mixed ? null : 0])) };
  if (mixed) {
    totals.drafts = byCurrency.reduce((n, r) => n + r.drafts, 0);
    totals.open_count = byCurrency.reduce((n, r) => n + r.open_count, 0);
  }
  delete totals.currency_code;
  return {
    totals,
    by_currency: byCurrency.map((r) => {
      const { currency_code, ...rest } = r;
      return { currency_code, totals: rest };
    }),
    mixed_currency: mixed,
    totals_currency_code: byCurrency.length === 1 ? byCurrency[0].currency_code : null,
    overdue, overdue_total: oc.n, currency_code: b?.currency_code || null,
  };
}

// 232: every refund request this business queued, newest first.
async function refundTracker(businessId) {
  const { rows } = await pool.query(`SELECT a.id, a.status, a.amount_cents, a.currency_code, a.created_at, a.decided_at, a.decision_reason,
      a.payload->>'reason' AS reason, a.payload->>'jobId' AS job_id, j.title AS job_title, TRIM(CONCAT(u.first_name,' ',u.last_name)) AS requested_by_name
    FROM money_movement_approvals a LEFT JOIN jobs j ON j.id::text = a.payload->>'jobId' LEFT JOIN users u ON u.id=a.requested_by
    WHERE a.movement_type='job_refund' AND a.payload->>'businessId' = $1 ORDER BY a.created_at DESC LIMIT 200`, [String(businessId)]);
  // D-2159 (G5R-B5): counts and total cover every request, not only the
  // capped 200 rows listed.
  const { rows: countRows } = await pool.query(`SELECT a.status, COUNT(*)::int AS n FROM money_movement_approvals a
    WHERE a.movement_type='job_refund' AND a.payload->>'businessId' = $1 GROUP BY a.status`, [String(businessId)]);
  const counts = Object.fromEntries(countRows.map(r => [r.status, r.n]));
  return { requests: rows, counts, total: countRows.reduce((n, r) => n + r.n, 0) };
}

// 233: card-collected payments vs recorded bank deposits.
// Slice C item 15 (BO-15, D-1179): a paid Credit settlement is a
// matchable payout too — the settlement payout is the Stripe transfer
// that lands in the business bank account, so it matches a recorded
// deposit exactly like a card payment does. A Credit-paid invoice is
// NOT a deposit item (its money arrives through the settlement, and
// matching both would double-count); it is listed separately under
// creditInvoices so the owner can see why it is not unmatched.
// D-2173 (BO-B6/B12): every paid appointment is a reconciliation item, not
// only Stripe ones. Cash/card/transfer collections recorded off-platform
// carry payment_method + paid_at (migration 20261214210000); legacy paid
// rows with neither are labeled method 'unknown' with a null paid_at,
// never dressed up with updated_at. Legacy appointments have unknown currency; new appointments, invoices
// and settlements carry snapshotted currency_code.
const PAYMENT_ITEMS = `SELECT 'invoice' AS source, i.id::text AS source_id, ${toCents('i.amount_paid')} AS amount_cents, i.paid_at AS paid_at, COALESCE(i.invoice_number, i.id::text) AS label, 'stripe' AS payment_method, i.currency_code AS currency_code
    FROM business_invoices i WHERE i.business_id=$1 AND i.stripe_payment_intent_id IS NOT NULL AND i.amount_paid > 0
  UNION ALL
  SELECT 'appointment', a.id::text, COALESCE(a.final_price_cents, a.base_price_cents, 0)::bigint, a.paid_at, COALESCE(s.name,'') || ' · ' || COALESCE(a.customer_name,''),
         COALESCE(a.payment_method, CASE WHEN a.stripe_payment_intent_id IS NOT NULL THEN 'stripe' ELSE 'unknown' END),
         a.currency_code
    FROM business_appointments a LEFT JOIN business_services s ON s.id=a.service_id
   WHERE a.business_id=$1 AND a.payment_status='paid'
  UNION ALL
  SELECT 'settlement', s.id::text, s.net_cents::bigint, s.paid_at, 'Credit settlement ' || s.id::text, 'credit', s.currency_code
    FROM oxsteed_credit_settlements s JOIN oxsteed_credit_partners p ON p.id = s.partner_id
   WHERE p.business_id=$1 AND s.status='paid' AND s.net_cents > 0`;

// Slice B BO-18: the audit writer, mirroring continuityService.audit
// (direct INSERT, same columns) plus before_state, so a delete can keep
// the deleted row's trace. Runs inside the caller's transaction.
async function audit(db, businessId, actorId, action, targetType, targetId, before, after) {
  await db.query(
    `INSERT INTO business_audit_log(business_id, actor_user_id, actor_role, action, target_type, target_id, before_state, after_state)
     VALUES($1,$2,NULL,$3,$4,$5,$6,$7)`,
    [businessId, actorId, action, targetType, String(targetId), before || null, after || null],
  );
}

// The audit-state shape for a deposit: amounts as numbers, the date as
// the YYYY-MM-DD string the form sent (pg returns date columns as Date).
function depositState(d, items) {
  return {
    amount_cents: Number(d.amount_cents),currency_code:d.currency_code??null,
    deposited_on: d.deposited_on instanceof Date ? d.deposited_on.toISOString().slice(0, 10) : d.deposited_on,
    reference: d.reference,
    note: d.note,
    items: (items || []).map(i => ({ source: i.source, source_id: i.source_id, amount_cents: Number(i.amount_cents) })),
  };
}
async function reconciliation(businessId) {
  const { rows: unmatched } = await pool.query(`SELECT p.* FROM (${PAYMENT_ITEMS}) p
    WHERE NOT EXISTS (SELECT 1 FROM business_payout_deposit_items d WHERE d.business_id=$1 AND d.source=p.source AND d.source_id=p.source_id)
    ORDER BY p.paid_at DESC NULLS LAST LIMIT 200`, [businessId]);
  const { rows: deposits } = await pool.query(`SELECT d.*, COALESCE(SUM(i.amount_cents),0)::bigint AS matched_cents, COUNT(i.id)::int AS items
    FROM business_payout_deposits d LEFT JOIN business_payout_deposit_items i ON i.deposit_id=d.id WHERE d.business_id=$1 GROUP BY d.id ORDER BY d.deposited_on DESC, d.id DESC LIMIT 100`, [businessId]);
  // Slice C item 15 (BO-15): invoices paid (at least partly) in OxSteed
  // Credit. They never hit the bank as a card payment, so they are not
  // unmatched items; they are listed here with the Credit-paid portion
  // so the owner can trace them to their settlement.
  const { rows: creditInvoices } = await pool.query(
    `SELECT i.id::text AS source_id, i.invoice_number, i.client_name, i.currency_code, ${toCents('i.amount_paid')} AS amount_cents,
            i.paid_at AS paid_at, COALESCE(SUM(t.amount_cents), 0)::bigint AS credit_paid_cents
       FROM business_invoices i
       JOIN oxsteed_credit_transactions t ON t.reference_type = 'business_invoice'
         AND t.reference_id = i.id::text AND t.transaction_type = 'purchase'
      WHERE i.business_id = $1 AND i.amount_paid > 0
      GROUP BY i.id ORDER BY i.paid_at DESC NULLS LAST LIMIT 200`,
    [businessId],
  );
  // D-2034 (BOR-B4): unmatched_cents used to sum only the capped 200 rows,
  // understating what is waiting. Totals cover the full set; the UI shows
  // how many of them are listed. Same for the capped deposits list.
  const { rows: unmatchedByCurrency } = await pool.query(`SELECT p.currency_code, COUNT(*)::int AS n, COALESCE(SUM(p.amount_cents),0)::bigint AS cents FROM (${PAYMENT_ITEMS}) p
    WHERE NOT EXISTS (SELECT 1 FROM business_payout_deposit_items d WHERE d.business_id=$1 AND d.source=p.source AND d.source_id=p.source_id)
    GROUP BY p.currency_code ORDER BY p.currency_code`, [businessId]);
  const { rows: [ct] } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM business_invoices i
      WHERE i.business_id = $1 AND i.amount_paid > 0
        AND EXISTS (SELECT 1 FROM oxsteed_credit_transactions t
                     WHERE t.reference_type = 'business_invoice' AND t.reference_id = i.id::text
                       AND t.transaction_type = 'purchase')`, [businessId]);
  const { rows: [dt] } = await pool.query('SELECT COUNT(*)::int AS n FROM business_payout_deposits WHERE business_id=$1', [businessId]);
  const { rows: [b] } = await pool.query('SELECT currency_code FROM businesses WHERE id=$1', [businessId]);
  const mixed = unmatchedByCurrency.length > 1;
  return {
    unmatched,
    // D-2172: no unqualified mixed-currency sum.
    unmatched_cents: mixed ? null : Number(unmatchedByCurrency[0]?.cents || 0),
    unmatched_currency_code:unmatchedByCurrency.length===1?unmatchedByCurrency[0].currency_code:null,
    unmatched_total: unmatchedByCurrency.reduce((n, r) => n + r.n, 0),
    unmatched_by_currency: unmatchedByCurrency,
    mixed_currency: mixed,
    deposits: deposits.map(d => ({ ...d, variance_cents: Number(d.amount_cents) - Number(d.matched_cents) })),
    deposits_total: dt.n,
    creditInvoices,
    credit_invoices_total: ct.n,
    credit_invoices_truncated: ct.n > creditInvoices.length,
    currency_code: b?.currency_code || null,
  };
}
async function recordDeposit(businessId, actorId, body) {
  const amount = int(body?.amount_cents, { min: 1, max: 1e11, field: 'amount_cents' });
  if (typeof body?.deposited_on !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.deposited_on)) invalid('deposited_on');
  const reference = text(body.reference, 100, { required: false });
  const note = text(body.note, 500, { required: false });
  const items = Array.isArray(body.items) ? body.items : [];
  if (items.length > 500 || items.some(i => !['invoice', 'appointment', 'settlement'].includes(i?.source) || typeof i.source_id !== 'string')) invalid('items');
  return withTransaction(pool, async db => {
    const requested=body.currency_code;
    if(requested!==undefined&&PLATFORM_CURRENCY_MINOR_UNITS[requested]!==2)invalid('currency_code');
    let valid=[];
    if(items.length){
      ({rows:valid}=await db.query(`SELECT p.source,p.source_id,p.amount_cents,p.currency_code FROM (${PAYMENT_ITEMS}) p
       JOIN jsonb_to_recordset($2::jsonb) AS x(source text,source_id text) ON x.source=p.source AND x.source_id=p.source_id`,[businessId,JSON.stringify(items)]));
      if(valid.length!==new Set(items.map(i=>`${i.source}:${i.source_id}`)).size)fail(404,'not_found');
      if(new Set(valid.map(v=>v.currency_code)).size>1)fail(409,'mixed_currency_deposit');
      if(valid.some(v=>PLATFORM_CURRENCY_MINOR_UNITS[v.currency_code]!==2))fail(409,'deposit_currency_unverified');
    }
    const currency=requested??valid[0]?.currency_code;
    if(PLATFORM_CURRENCY_MINOR_UNITS[currency]!==2)fail(409,'deposit_currency_unverified');
    if(valid.some(v=>v.currency_code!==currency))fail(409,'mixed_currency_deposit');
    const {rows:[d]}=await db.query('INSERT INTO business_payout_deposits(business_id,amount_cents,deposited_on,reference,note,created_by,currency_code) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[businessId,amount,body.deposited_on,reference,note,actorId,currency]);
    for(const v of valid){
      const r=await db.query('INSERT INTO business_payout_deposit_items(deposit_id,business_id,source,source_id,amount_cents) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id',[d.id,businessId,v.source,v.source_id,v.amount_cents]);
      if(!r.rows.length)fail(409,'payment_already_matched');
    }
    const {rows:matched}=await db.query('SELECT source,source_id,amount_cents FROM business_payout_deposit_items WHERE deposit_id=$1 ORDER BY id',[d.id]);
    // Slice B BO-18: the record is an auditable bookkeeping event.
    await audit(db, businessId, actorId, 'business.payout_deposit.recorded', 'business_payout_deposit', d.id, null, depositState(d, matched));
    return d;
  }, 'business_payout_deposit');
}
async function deleteDeposit(businessId, actorId, depositId) {
  const id = int(depositId, { min: 1, field: 'deposit' });
  return withTransaction(pool, async db => {
    // Read first: the audit row is the only trace once the deposit is gone.
    const { rows: [d] } = await db.query(
      'SELECT * FROM business_payout_deposits WHERE id=$1 AND business_id=$2', [id, businessId]);
    if (!d) fail(404, 'not_found');
    const { rows: items } = await db.query(
      'SELECT source, source_id, amount_cents FROM business_payout_deposit_items WHERE deposit_id=$1 ORDER BY id', [id]);
    const { rowCount } = await db.query('DELETE FROM business_payout_deposits WHERE id=$1 AND business_id=$2', [id, businessId]);
    if (!rowCount) fail(404, 'not_found');
    const before = { ...depositState(d, items), created_by: d.created_by };
    await audit(db, businessId, actorId, 'business.payout_deposit.deleted', 'business_payout_deposit', id, before, { deleted: true });
    return { deleted: true };
  }, 'business_payout_deposit_delete');
}

// 234: business-defined categories that roll up to the fixed base set.
async function listCategories(businessId) {
  const { rows } = await pool.query(`SELECT c.*, CASE WHEN COUNT(DISTINCT e.statement_currency_code) FILTER (WHERE COALESCE(e.approval_status,'approved')='approved')=1 AND COUNT(e.id) FILTER (WHERE e.statement_currency_code IS NULL AND COALESCE(e.approval_status,'approved')='approved')=0 THEN SUM(e.amount_cents) FILTER (WHERE COALESCE(e.approval_status,'approved')='approved')::bigint ELSE NULL END AS total_cents, CASE WHEN COUNT(DISTINCT e.statement_currency_code) FILTER (WHERE COALESCE(e.approval_status,'approved')='approved')=1 AND COUNT(e.id) FILTER (WHERE e.statement_currency_code IS NULL AND COALESCE(e.approval_status,'approved')='approved')=0 THEN MIN(e.statement_currency_code) FILTER (WHERE COALESCE(e.approval_status,'approved')='approved') ELSE NULL END AS currency_code, COUNT(e.id) FILTER (WHERE COALESCE(e.approval_status,'approved')='approved')::int AS expenses
    FROM business_expense_categories c LEFT JOIN business_expenses e ON e.custom_category_id=c.id WHERE c.business_id=$1 GROUP BY c.id ORDER BY c.is_archived, LOWER(c.name)`, [businessId]);
  const { rows: [b] } = await pool.query('SELECT currency_code FROM businesses WHERE id=$1', [businessId]);
  return { categories: rows, base: BASE, currency_code: b?.currency_code || null };
}
async function saveCategory(businessId, actorId, body, categoryId) {
  const name = text(body?.name, 60);
  if (!BASE.includes(body?.base_category)) invalid('base_category');
  try {
    if (categoryId) {
      const id = int(categoryId, { min: 1, field: 'category' });
      const { rows: [row] } = await pool.query('UPDATE business_expense_categories SET name=$3, base_category=$4, is_archived=$5, updated_at=NOW() WHERE id=$1 AND business_id=$2 RETURNING *', [id, businessId, name, body.base_category, body.is_archived === true]);
      if (!row) fail(404, 'not_found');
      await pool.query('UPDATE business_expenses SET category=$3 WHERE business_id=$1 AND custom_category_id=$2', [businessId, id, body.base_category]);
      return row;
    }
    const { rows: [count] } = await pool.query('SELECT COUNT(*)::int AS n FROM business_expense_categories WHERE business_id=$1', [businessId]);
    if (count.n >= 100) fail(409, 'category_limit');
    const { rows: [row] } = await pool.query('INSERT INTO business_expense_categories(business_id,name,base_category,created_by) VALUES($1,$2,$3,$4) RETURNING *', [businessId, name, body.base_category, actorId]);
    return row;
  } catch (e) {
    if (e.code === '23505') fail(409, 'category_exists');
    throw e;
  }
}
// Used by the expense create/update controller.
async function resolveCustomCategory(businessId, customCategoryId) {
  if (customCategoryId == null || customCategoryId === '') return null;
  const id = int(customCategoryId, { min: 1, field: 'custom_category_id' });
  const { rows: [c] } = await pool.query('SELECT id, base_category FROM business_expense_categories WHERE id=$1 AND business_id=$2 AND is_archived=FALSE', [id, businessId]);
  if (!c) fail(400, 'validation_failed', 'Unknown expense category');
  return c;
}

module.exports = { invoiceOverview, refundTracker, reconciliation, recordDeposit, deleteDeposit, listCategories, saveCategory, resolveCustomCategory };
