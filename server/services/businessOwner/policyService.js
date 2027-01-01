'use strict';
// Groups 5-6 items 226 (approval thresholds), 227 (work authorization
// policy), 228 (cancellation settings). Owner-only edits, versioned with a
// snapshot history; guards are called from the existing write paths.
const pool = require('../../db');
const crypto=require('crypto');
const { withTransaction } = require('../../utils/transaction');
const { fail, invalid, int, text } = require('./common');
const {PLATFORM_CURRENCY_MINOR_UNITS}=require('../../utils/platformCurrencies');

const DEFAULTS = { quote_approval_cents: null, expense_approval_cents: null, refund_approval_cents: null, work_start_requires: 'none',
  work_start_min_role: 'employee', default_cancellation_fee_percent: 0, no_show_fee_percent: 0, version: 0,
  allow_self_claim: false, dispatch_confirm_hours: null, require_completion_record: false, escalation_hours: 4 };
const RANK = { employee: 1, support_agent: 2, representative: 3, manager: 4, owner: 5 };

async function policyRow(db, businessId) {
  const { rows: [row] } = await db.query('SELECT * FROM business_operating_policies WHERE business_id=$1', [businessId]);
  return { ...DEFAULTS, ...(row || {}), business_id: Number(businessId) };
}
async function rulesRow(db, businessId) {
  const { rows: [r] } = await db.query('SELECT * FROM business_booking_rules WHERE business_id=$1 ORDER BY id LIMIT 1', [businessId]);
  return r || null;
}

const approvalScopes=ctx=>ctx==null?{quote:true,expense:true}:{quote:ctx.role==='owner'||ctx.permissions?.has('quotes.approve_discounts')===true,expense:ctx.role==='owner'||ctx.permissions?.has('payouts.manage')===true};
const quoteReviewSql = alias=>`jsonb_build_array(${alias}.id,${alias}.title,${alias}.client_name,to_jsonb(${alias})->'client_email',to_jsonb(${alias})->'standard_terms',${alias}.line_items,${alias}.subtotal_cents,${alias}.tax_rate,${alias}.total_cents,${alias}.currency_code,${alias}.valid_until,${alias}.created_by,${alias}.updated_at,${alias}.approved_at)::text`;
const expenseReviewSql = alias=>`jsonb_build_array(${alias}.id,${alias}.category,${alias}.description,${alias}.expense_date,${alias}.notes,${alias}.amount_cents,${alias}.statement_currency_code,${alias}.created_by,${alias}.updated_at)::text`;
const reviewToken=snapshot=>crypto.createHash('sha256').update(String(snapshot)).digest('hex');
async function quoteApprovalReviewToken(db,businessId,id){const {rows:[r]}=await db.query(`SELECT ${quoteReviewSql('q')} AS review_snapshot FROM business_quotes q WHERE id=$1 AND business_id=$2`,[id,businessId]);return r?reviewToken(r.review_snapshot):null;}
function verifyReview(cur,body){if(typeof body?.reviewToken!=='string'||body.reviewToken!==reviewToken(cur.review_snapshot))fail(409,'approval_terms_changed','Reload and review the current approval terms');}
async function read(businessId,ctx) {
  const scopes=approvalScopes(ctx);
  const policy = await policyRow(pool, businessId);
  const rules = await rulesRow(pool, businessId);
  const { rows: history } = await pool.query(`SELECT h.version, h.snapshot, h.created_at, TRIM(CONCAT(u.first_name,' ',u.last_name)) AS actor_name
    FROM business_operating_policy_history h LEFT JOIN users u ON u.id=h.actor_id WHERE h.business_id=$1 ORDER BY h.version DESC LIMIT 50`, [businessId]);
  // BOR-B2 (D-2033): pending items carry enough detail to decide without
  // leaving the inbox (quote client, line items, subtotal and tax;
  // expense description and date), and past decisions read back below.
  const { rows: pending } = await pool.query(`SELECT 'expense' AS kind, e.id::text AS id, e.amount_cents, e.category AS label, e.created_at, TRIM(CONCAT(u.first_name,' ',u.last_name)) AS requester,
        jsonb_build_object('description', e.description, 'expense_date', e.expense_date, 'notes', e.notes,'currency_code',e.statement_currency_code) AS detail, e.created_by AS requester_id, ${expenseReviewSql('e')} AS review_snapshot
      FROM business_expenses e LEFT JOIN users u ON u.id=e.created_by WHERE e.business_id=$1 AND e.approval_status='pending' AND $3::boolean
    UNION ALL
    SELECT 'quote', q.id::text, q.total_cents, q.title, q.created_at, TRIM(CONCAT(u.first_name,' ',u.last_name)),
        jsonb_build_object('client_name', q.client_name, 'line_items', q.line_items, 'subtotal_cents', q.subtotal_cents, 'tax_rate', q.tax_rate, 'valid_until', q.valid_until,'standard_terms',to_jsonb(q)->'standard_terms','currency_code',q.currency_code),q.created_by,${quoteReviewSql('q')}
      FROM business_quotes q LEFT JOIN users u ON u.id=q.created_by
     WHERE q.business_id=$1 AND $4::boolean AND q.status='draft' AND q.superseded_at IS NULL AND $2::int IS NOT NULL AND (q.approved_total_cents IS DISTINCT FROM q.total_cents OR q.approved_by IS NULL OR q.created_by IS NULL OR q.approved_by = q.created_by)
    ORDER BY created_at DESC LIMIT 100`, [businessId, policy.quote_approval_cents,scopes.expense,scopes.quote]);
  // D-2034 (BOR-B4): the inbox caps at 100; report the true pending count.
  // G6 C-1: the count uses the exact pending-list predicate above,
  // approved_by limbs included, so a legacy/self-approved quote at the
  // approved total is counted the same way it is listed (never X > Y).
  const { rows: [pt] } = await pool.query(`SELECT
      (SELECT COUNT(*) FROM business_expenses WHERE business_id=$1 AND approval_status='pending' AND $3::boolean)
    + (SELECT COUNT(*) FROM business_quotes WHERE business_id=$1 AND $4::boolean AND status='draft' AND superseded_at IS NULL AND $2::int IS NOT NULL
         AND (approved_total_cents IS DISTINCT FROM total_cents OR approved_by IS NULL OR created_by IS NULL OR approved_by = created_by)) AS n`,
    [businessId, policy.quote_approval_cents,scopes.expense,scopes.quote]);
  const decisionHistory = await decisions(businessId,ctx);
  return {
    pending_total: Number(pt.n),
    decisions: decisionHistory.decisions,
    decisions_total: decisionHistory.total,
    decisions_truncated: decisionHistory.truncated,
    policy,
    cancellation: {
      notice_hours: rules?.cancellation_allowed_hours_before ?? 24,
      allow_customer_reschedule: rules?.allow_customer_reschedule ?? true,
      auto_cancel_no_show_hours: rules?.auto_cancel_no_show_hours ?? null,
      fee_percent: policy.default_cancellation_fee_percent,
      no_show_fee_percent: policy.no_show_fee_percent,
    },
    history, approval_access:scopes,pending:pending.map(({review_snapshot,...row})=>({...row,reviewToken:reviewToken(review_snapshot)})),
  };
}

const optCents = (v, f) => (v === null || v === '' || v === undefined ? null : int(v, { min: 1, max: 100000000, field: f }));

async function update(businessId, actorId, body) {
  const expected = int(body?.expectedVersion, { field: 'expectedVersion' });
  const next = {
    quote_approval_cents: optCents(body.quote_approval_cents, 'quote_approval_cents'),
    expense_approval_cents: optCents(body.expense_approval_cents, 'expense_approval_cents'),
    refund_approval_cents: optCents(body.refund_approval_cents, 'refund_approval_cents'),
    work_start_requires: body.work_start_requires,
    work_start_min_role: body.work_start_min_role,
    default_cancellation_fee_percent: int(body.default_cancellation_fee_percent ?? 0, { min: 0, max: 100, field: 'fee' }),
    no_show_fee_percent: int(body.no_show_fee_percent ?? 0, { min: 0, max: 100, field: 'no_show_fee' }),
  };
  if (!['none', 'confirmed_booking', 'accepted_quote'].includes(next.work_start_requires)) invalid('work_start_requires');
  if (!['employee', 'representative', 'manager', 'owner'].includes(next.work_start_min_role)) invalid('work_start_min_role');
  const notice = int(body.cancellation_notice_hours ?? 24, { min: 0, max: 720, field: 'notice' });
  const noShowHours = body.auto_cancel_no_show_hours == null || body.auto_cancel_no_show_hours === '' ? null : int(body.auto_cancel_no_show_hours, { min: 1, max: 72, field: 'no_show_hours' });
  const allowReschedule = body.allow_customer_reschedule !== false;
  return withTransaction(pool, async db => {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`business-policy:${businessId}`]);
    const cur = await policyRow(db, businessId);
    if (cur.version !== expected) fail(409, 'conflict');
    // Team work settings (items 256, 260, 281, 289); omitted fields keep their value.
    next.allow_self_claim = body.allow_self_claim === undefined ? cur.allow_self_claim : body.allow_self_claim === true;
    next.require_completion_record = body.require_completion_record === undefined ? cur.require_completion_record : body.require_completion_record === true;
    next.dispatch_confirm_hours = body.dispatch_confirm_hours === undefined ? cur.dispatch_confirm_hours
      : (body.dispatch_confirm_hours === null || body.dispatch_confirm_hours === '' ? null : int(body.dispatch_confirm_hours, { min: 1, max: 168, field: 'dispatch_confirm_hours' }));
    next.escalation_hours = body.escalation_hours === undefined ? cur.escalation_hours : int(body.escalation_hours, { min: 1, max: 168, field: 'escalation_hours' });
    const { rows: [row] } = await db.query(`INSERT INTO business_operating_policies(business_id,quote_approval_cents,expense_approval_cents,refund_approval_cents,
        work_start_requires,work_start_min_role,default_cancellation_fee_percent,no_show_fee_percent,version,updated_by,updated_at,
        allow_self_claim,dispatch_confirm_hours,require_completion_record,escalation_hours)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,1,$9,NOW(),$10,$11,$12,$13)
      ON CONFLICT (business_id) DO UPDATE SET quote_approval_cents=EXCLUDED.quote_approval_cents, expense_approval_cents=EXCLUDED.expense_approval_cents,
        refund_approval_cents=EXCLUDED.refund_approval_cents, work_start_requires=EXCLUDED.work_start_requires, work_start_min_role=EXCLUDED.work_start_min_role,
        default_cancellation_fee_percent=EXCLUDED.default_cancellation_fee_percent, no_show_fee_percent=EXCLUDED.no_show_fee_percent,
        allow_self_claim=EXCLUDED.allow_self_claim, dispatch_confirm_hours=EXCLUDED.dispatch_confirm_hours,
        require_completion_record=EXCLUDED.require_completion_record, escalation_hours=EXCLUDED.escalation_hours,
        version=business_operating_policies.version+1, updated_by=EXCLUDED.updated_by, updated_at=NOW() RETURNING *`,
      [businessId, next.quote_approval_cents, next.expense_approval_cents, next.refund_approval_cents, next.work_start_requires, next.work_start_min_role,
        next.default_cancellation_fee_percent, next.no_show_fee_percent, actorId,
        next.allow_self_claim, next.dispatch_confirm_hours, next.require_completion_record, next.escalation_hours]);
    const rules = await rulesRow(db, businessId);
    if (rules) await db.query('UPDATE business_booking_rules SET cancellation_allowed_hours_before=$2, allow_customer_reschedule=$3, auto_cancel_no_show_hours=$4, updated_at=NOW() WHERE id=$1', [rules.id, notice, allowReschedule, noShowHours]);
    else await db.query('INSERT INTO business_booking_rules(business_id,cancellation_allowed_hours_before,allow_customer_reschedule,auto_cancel_no_show_hours) VALUES($1,$2,$3,$4)', [businessId, notice, allowReschedule, noShowHours]);
    await db.query('INSERT INTO business_operating_policy_history(business_id,version,snapshot,actor_id) VALUES($1,$2,$3,$4)',
      [businessId, row.version, JSON.stringify({ ...next, cancellation_notice_hours: notice, allow_customer_reschedule: allowReschedule, auto_cancel_no_show_hours: noShowHours }), actorId]);
    return row;
  }, 'business_policy_update');
}

const isApprover = (role, perms, code) => role === 'owner' || Boolean(perms && perms.has && perms.has(code) && RANK[role] >= RANK.manager);

// 226 quotes (D-2029, BO-B1 residual): above the threshold, sending needs
// an approval recorded for exactly the current total by someone other
// than the quote's creator. Holding quotes.approve_discounts (a manager
// default) makes a member an approver of other people's quotes; it no
// longer exempts their own, so the threshold binds managers too. The
// owner who set the threshold stays exempt, or a sole owner could never
// send. A legacy quote with no recorded creator counts any recorded
// approver as distinct. The optional totalCents override (D-1876) lets
// updateQuote re-check the gate against the new total before it is
// stored, instead of the stored one.
async function assertQuoteSendAllowed(db, businessId, quoteId, role, perms, { totalCents, quote, policy: loadedPolicy } = {}) {
  const policy = loadedPolicy || await policyRow(db,businessId);
  if (!policy.quote_approval_cents || role==='owner') return;
  const q=quote || (await db.query('SELECT total_cents, approved_total_cents, approved_by, created_by, currency_code FROM business_quotes WHERE id=$1 AND business_id=$2',[quoteId,businessId])).rows[0];
  if(!q) fail(409,'quote_approval_required','This quote needs approval before it can be sent');
  const total=totalCents!=null?Number(totalCents):Number(q.total_cents);
  // Historical threshold has no currency snapshot. Comparing nominal
  // cents across currencies is not proof of being below threshold. An
  // independent approval of this immutable-currency, exact total is safe.
  const approved=PLATFORM_CURRENCY_MINOR_UNITS[q.currency_code]===2 && Number.isSafeInteger(total) && q.created_by!=null
    && q.approved_total_cents!=null && Number(q.approved_total_cents)===total && q.approved_by!=null
    && String(q.approved_by)!==String(q.created_by??'');
  if(!approved) fail(409,'quote_approval_required','This quote needs independent approval before it can be sent');
}

async function lockQuotePolicy(db,businessId){
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`business-policy:${businessId}`]);
  return policyRow(db,businessId);
}
async function authorizeQuotePublication(db, quote, role, perms, actorId, {policy}={}){
  const current=policy||await lockQuotePolicy(db,quote.business_id);
  if(PLATFORM_CURRENCY_MINOR_UNITS[quote.currency_code]!==2) fail(409,'quote_currency_unverified','Quote currency requires reconciliation');
  if(role!=='owner' && !perms?.has('quotes.send')) fail(403,'business_finance_write_required','Quote send permission is required');
  await assertQuoteSendAllowed(db,quote.business_id,quote.id,role,perms,{quote,policy:current});
  // Called only inside the same transaction as the actual publication.
  await db.query(`INSERT INTO business_audit_log(business_id,actor_user_id,actor_role,action,target_type,target_id,after_state)
    VALUES($1,$2,$3,'business.quote.published','business_quotes',$4,$5)`,[quote.business_id,actorId,role,String(quote.id),
    JSON.stringify({currency_code:quote.currency_code,total_cents:Number(quote.total_cents),quote_version:Number(quote.version||1),
      policy_version:Number(current.version||0),created_by:quote.created_by??null,approved_by:quote.approved_by??null,
      approved_total_cents:quote.approved_total_cents??null,authorization:role==='owner'?'owner':(current.quote_approval_cents?'independent_approval':'no_policy')})]);
}
async function assertQuoteAcceptanceAllowed(db,quote,{policy}={}){
  if(PLATFORM_CURRENCY_MINOR_UNITS[quote.currency_code]!==2) fail(409,'quote_currency_unverified','Quote currency requires reconciliation');
  const current=policy||await lockQuotePolicy(db,quote.business_id);
  if(!current.quote_approval_cents) return;
  const {rows}=await db.query(`SELECT 1 FROM business_audit_log
    WHERE business_id=$1 AND action='business.quote.published' AND target_type='business_quotes' AND target_id=$2
      AND after_state->>'currency_code'=$3 AND after_state->>'total_cents'=$4
      AND after_state->>'quote_version'=$5 AND after_state->>'policy_version'=$6
      AND ((after_state->>'authorization'='owner' AND actor_role='owner')
        OR (after_state->>'authorization'='independent_approval'
          AND after_state->>'approved_by'=$7 AND after_state->>'approved_total_cents'=$4
          AND $7 IS NOT NULL AND $7 IS DISTINCT FROM $8)) LIMIT 1`,
    [quote.business_id,String(quote.id),quote.currency_code,String(Number(quote.total_cents)),String(Number(quote.version||1)),String(Number(current.version||0)),quote.approved_by==null||quote.created_by==null||quote.approved_total_cents==null||Number(quote.approved_total_cents)!==Number(quote.total_cents)?null:String(quote.approved_by),quote.created_by==null?null:String(quote.created_by)]);
  if(!rows.length) fail(409,'quote_approval_required','Quote publication requires current policy approval');
}
// BOR-B2 (D-2033): every approval decision writes a business_audit_log row
// in the same transaction as the decision, so the history surface below
// can never show a decision that did not happen or miss one that did.
async function auditDecision(db, businessId, actorId, action, targetType, targetId, after) {
  await db.query(`INSERT INTO business_audit_log(business_id, actor_user_id, actor_role, action, target_type, target_id, after_state)
    VALUES($1,$2,NULL,$3,$4,$5,$6)`, [businessId, actorId, action, targetType, String(targetId), JSON.stringify(after)]);
}
async function decisions(businessId,ctx) {
  const scopes=approvalScopes(ctx);
  const { rows } = await pool.query(`SELECT a.id, a.action, a.target_type AS kind, a.target_id, a.after_state, a.created_at,
      TRIM(CONCAT(u.first_name,' ',u.last_name)) AS actor_name
    FROM business_audit_log a LEFT JOIN users u ON u.id=a.actor_user_id
   WHERE a.business_id=$1 AND a.action LIKE 'business.approval.%' AND ((a.target_type='quote' AND $2::boolean) OR (a.target_type='expense' AND $3::boolean))
   ORDER BY a.id DESC LIMIT 50`, [businessId,scopes.quote,scopes.expense]);
  // BOR-B4 residual: the list caps at 50; report the real total.
  const { rows: [c] } = await pool.query(
    "SELECT COUNT(*)::int AS n FROM business_audit_log WHERE business_id=$1 AND action LIKE 'business.approval.%' AND ((target_type='quote' AND $2::boolean) OR (target_type='expense' AND $3::boolean))",
    [businessId,scopes.quote,scopes.expense]);
  const decisions = rows.map(r => ({ id: r.id, kind: r.kind, target_id: r.target_id,
    decision: r.action.split('_').pop(), amount_cents: r.after_state?.amount_cents ?? null, currency_code:r.after_state?.currency_code??null,
    label: r.after_state?.label ?? null, reason: r.after_state?.reason ?? null,
    actor_name: r.actor_name, created_at: r.created_at }));
  return { decisions, total: c.n, truncated: c.n > decisions.length };
}
async function approveQuote(businessId, actorId, quoteId, body) {
  const id = int(quoteId, { min: 1, field: 'quote' });
  const note = text(body?.note, 500, { required: false });
  return withTransaction(pool, async db => {
    const { rows: [cur] } = await db.query(`SELECT q.id,q.title,q.total_cents,q.created_by,q.currency_code,${quoteReviewSql('q')} AS review_snapshot FROM business_quotes q WHERE id=$1 AND business_id=$2 AND status='draft' AND superseded_at IS NULL FOR UPDATE`, [id, businessId]);
    if (!cur) fail(404, 'not_found');
    if(PLATFORM_CURRENCY_MINOR_UNITS[cur.currency_code]!==2 || !cur.created_by) fail(409,'quote_currency_unverified','Quote currency requires reconciliation');
    // Self-approval never counts: the requester cannot be the approver,
    // matching decideExpense. Someone else must approve, or the quote
    // stays pending (fail closed).
    if (cur.created_by && String(cur.created_by) === String(actorId)) fail(403, 'self_approval_forbidden', 'You cannot approve your own quote');
    verifyReview(cur,body);
    const { rows: [q] } = await db.query(`UPDATE business_quotes SET approved_by=$3, approved_at=NOW(), approved_total_cents=total_cents, updated_at=NOW()
      WHERE id=$1 AND business_id=$2 RETURNING id, total_cents, approved_total_cents, approved_at`, [id, businessId, actorId]);
    await auditDecision(db, businessId, actorId, 'business.approval.quote_approved', 'quote', id,
      { amount_cents: Number(cur.total_cents), currency_code:cur.currency_code,label: cur.title, reason: note });
    return q;
  }, 'business_quote_approve');
}
// Declining is the fail-closed direction, so the requester may also
// decline their own draft; a reason is required either way and any prior
// approval stamp is cleared so a revived quote cannot reuse it.
async function declineQuote(businessId, actorId, quoteId, body) {
  const id = int(quoteId, { min: 1, field: 'quote' });
  const reason = text(body?.reason, 500);
  return withTransaction(pool, async db => {
    const { rows: [cur] } = await db.query(`SELECT q.id,q.title,q.total_cents,q.currency_code,${quoteReviewSql('q')} AS review_snapshot FROM business_quotes q WHERE id=$1 AND business_id=$2 AND status='draft' AND superseded_at IS NULL FOR UPDATE`, [id, businessId]);
    if (!cur) fail(404, 'not_found');
    verifyReview(cur,body);
    const { rows: [q] } = await db.query(`UPDATE business_quotes SET status='declined', declined_internally=TRUE, decline_reason=$3,
        approved_by=NULL, approved_at=NULL, approved_total_cents=NULL, updated_at=NOW()
      WHERE id=$1 AND business_id=$2 RETURNING id, status, decline_reason, total_cents`, [id, businessId, reason]);
    await auditDecision(db, businessId, actorId, 'business.approval.quote_declined', 'quote', id,
      { amount_cents: Number(cur.total_cents), currency_code:cur.currency_code,label: cur.title, reason });
    return q;
  }, 'business_quote_decline');
}
// 226 expenses: a non-approver's expense above the threshold waits for approval.
const canApproveExpense = (role, perms) => isApprover(role, perms, 'payouts.manage');
// BO-B4 (D-2153): the same evaluation runs on create and on every edit.
// stampedByApprover is true only when an approver's own authority is what
// makes an over-threshold expense approved, so the caller can record the
// approver stamp; an under-threshold approval carries no stamp.
async function expenseApprovalFor(businessId, role, perms, amountCents, db = pool) {
  const policy = await policyRow(db, businessId);
  const over = Boolean(policy.expense_approval_cents)
    && Number(amountCents) > policy.expense_approval_cents;
  if (!over) return { status: 'approved', stampedByApprover: false };
  if (canApproveExpense(role, perms)) return { status: 'approved', stampedByApprover: true };
  return { status: 'pending', stampedByApprover: false };
}
async function expenseStatusFor(businessId, role, perms, amountCents) {
  return (await expenseApprovalFor(businessId, role, perms, amountCents)).status;
}
async function decideExpense(businessId, actorId, expenseId, body) {
  const id = int(expenseId, { min: 1, field: 'expense' });
  if (!['approved', 'rejected'].includes(body?.decision)) invalid('decision');
  const note = text(body?.note, 500, { required: false });
  return withTransaction(pool, async db => {
    const {rows:[cur]}=await db.query(`SELECT e.created_by,e.statement_currency_code AS currency_code,${expenseReviewSql('e')} AS review_snapshot FROM business_expenses e WHERE id=$1 AND business_id=$2 AND approval_status='pending' FOR UPDATE`,[id,businessId]);
    if(!cur||String(cur.created_by)===String(actorId))fail(409,'conflict');
    verifyReview(cur,body);
    if(body.decision==='approved'&&PLATFORM_CURRENCY_MINOR_UNITS[cur.currency_code]!==2)fail(409,'expense_currency_unverified','Expense currency requires reconciliation');
    const { rows: [e] } = await db.query(`UPDATE business_expenses SET approval_status=$3, approved_by=$4, approval_decided_at=NOW(), approval_note=$5, updated_at=NOW()
      WHERE id=$1 AND business_id=$2 AND approval_status='pending' AND created_by IS DISTINCT FROM $4 RETURNING *`, [id, businessId, body.decision, actorId, note]);
    if (!e) fail(409, 'conflict');
    await auditDecision(db, businessId, actorId, `business.approval.expense_${body.decision}`, 'expense', id,
      { amount_cents: Number(e.amount_cents),currency_code:e.statement_currency_code, label: e.category, reason: note });
    return e;
  }, 'business_expense_decision');
}
// 226 refunds: above the threshold only the owner may request a refund
// (it still goes to OxSteed admin approval afterwards).
async function assertRefundRequestAllowed(businessId, role, amountCents, fullRefund) {
  if (role === 'owner') return;
  const policy = await policyRow(pool, businessId);
  if (!policy.refund_approval_cents) return;
  if (fullRefund || Number(amountCents) > policy.refund_approval_cents) fail(403, 'refund_owner_approval_required', 'Refunds above the business limit must be requested by the owner');
}
// 227: starting work (status -> in_progress) honors the business policy.
async function assertWorkStart(db, businessId, appointment, role) {
  const policy = await policyRow(db, businessId);
  if ((RANK[role] || 0) < RANK[policy.work_start_min_role]) fail(403, 'work_start_role_required', 'Your role cannot start work under this business policy');
  if (policy.work_start_requires === 'confirmed_booking' && appointment.status !== 'confirmed') fail(409, 'work_authorization_required', 'Confirm the booking before starting work');
  if (policy.work_start_requires === 'accepted_quote') {
    const { rows: [q] } = await db.query("SELECT 1 FROM business_quotes WHERE business_id=$1 AND appointment_id=$2 AND status IN ('approved','accepted','converted','paid') LIMIT 1", [businessId, appointment.id]);
    if (!q) fail(409, 'work_authorization_required', 'The customer must accept a quote before work starts');
  }
}
async function defaultFees(db, businessId) {
  const p = await policyRow(db, businessId);
  return { fee: p.default_cancellation_fee_percent, noShow: p.no_show_fee_percent };
}

module.exports = { policyRow, quoteApprovalReviewToken, read, update, assertQuoteSendAllowed,lockQuotePolicy,authorizeQuotePublication,assertQuoteAcceptanceAllowed, approveQuote, declineQuote, decisions, expenseStatusFor, expenseApprovalFor, canApproveExpense, decideExpense, assertRefundRequestAllowed, assertWorkStart, defaultFees };
