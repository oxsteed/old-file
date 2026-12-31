const pool = require('../db');
const crypto = require('node:crypto');
const {isValidCurrencyCode}=require('../utils/currencyPrecision');
const { withTransaction } = require('../utils/transaction');

// BO-B4 (D-2153): an expense amount is a positive integer number of
// cents on create and edit alike; anything else fails closed instead of
// slipping under the approval threshold as a negative or fractional sum.
function validAmountCents(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

exports.listExpenses = async (req, res, next) => {
  const { businessId } = req.params;
  const { category, from, to, limit = 50, offset = 0 } = req.query;
  try {
    let where = 'WHERE business_id = $1';
    const params = [businessId];
    let p = 2;
    if (category) { where += ` AND category = $${p++}`; params.push(category); }
    if (from)     { where += ` AND expense_date >= $${p++}`; params.push(from); }
    if (to)       { where += ` AND expense_date <= $${p++}`; params.push(to); }
    const rows = await pool.query(
      `SELECT * FROM business_expenses ${where} ORDER BY expense_date DESC LIMIT $${p} OFFSET $${p+1}`,
      [...params, parseInt(limit), parseInt(offset)]
    );
    const total = await pool.query(`SELECT COUNT(*) FROM business_expenses ${where}`, params);
    // D-2159 (G5R-B6): approved only, matching the category rollup and
    // cost snapshots. Pending or rejected expenses are listed but never
    // inflate the totals.
    const summary = await pool.query(
      `SELECT statement_currency_code AS currency_code, category, SUM(amount_cents) AS total_cents FROM business_expenses WHERE business_id = $1 AND COALESCE(approval_status,'approved')='approved' GROUP BY statement_currency_code,category`,
      [businessId]
    );
    res.json({ expenses: rows.rows.map(({create_request_id,create_request_hash,...row})=>({...row,currency_code:row.statement_currency_code})), total: parseInt(total.rows[0].count), summary: summary.rows });
  } catch (err) { next(err); }
};

exports.createExpense = async (req, res, next) => {
  const { businessId } = req.params;
  let { category } = req.body;
  const { description, amount_cents, expense_date, receipt_url, notes } = req.body;
  try {
    // Groups 5-6 item 234: a business category sets the base category.
    const custom = await require('../services/businessOwner/financeService').resolveCustomCategory(businessId, req.body.custom_category_id);
    if (custom) category = custom.base_category;
    if (!category || !amount_cents || !expense_date) {
      return res.status(400).json({ error: 'category, amount_cents, and expense_date are required' });
    }
    if (validAmountCents(amount_cents) == null) {
      return res.status(400).json({ error: 'amount_cents must be a positive integer', code: 'validation_failed' });
    }
    // Groups 5-6 item 226: above the expense threshold a non-approver's
    // expense waits for approval.
    const approvalStatus = await require('../services/businessOwner/policyService').expenseStatusFor(businessId, req.businessRole, req.permissions, amount_cents);
    const requestId=req.get?.('Idempotency-Key')||null;
    if(requestId&&!/^[A-Za-z0-9:._-]{8,128}$/.test(requestId))return res.status(400).json({error:'Invalid request ID'});
    const payload=[category,description,Number(amount_cents),expense_date,receipt_url??null,notes??null,custom?.id||null];
    const fingerprint=requestId?crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex'):null;
    const result=await withTransaction(pool,async db=>{
      if(requestId){
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['expense',businessId,req.user.id,requestId])]);
        const {rows:[prior]}=await db.query('SELECT * FROM business_expenses WHERE business_id=$1 AND created_by=$2 AND create_request_id=$3',[businessId,req.user.id,requestId]);
        if(prior)return prior.create_request_hash===fingerprint?{row:prior,replay:true}:{conflict:true};
      }
      const {rows:[biz]}=await db.query('SELECT currency_code FROM businesses WHERE id=$1 FOR SHARE',[businessId]);
      if(!isValidCurrencyCode(biz?.currency_code))return {unknown:true};
      const {rows:[row]}=await db.query(
        `INSERT INTO business_expenses (business_id, category, description, amount_cents, expense_date, receipt_url, notes, created_by, approval_status, custom_category_id,create_request_id,create_request_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [businessId,category,description,amount_cents,expense_date,receipt_url,notes,req.user.id,approvalStatus,custom?.id||null,requestId,fingerprint]);
      return {row};
    });
    if(result.unknown)return res.status(409).json({error:'Business currency must be configured'});
    if(result.conflict)return res.status(409).json({error:'This request ID is already used for a different expense'});
    const {create_request_hash,create_request_id,...safe}=result.row;
    res.status(result.replay?200:201).json({...safe,currency_code:safe.statement_currency_code});
  } catch (err) { next(err); }
};

exports.updateExpense = async (req, res, next) => {
  const { businessId } = req.params;
  const expenseId = req.params.expenseId || req.params.id; // routes use :expenseId
  let { category } = req.body;
  const { description, amount_cents, expense_date, receipt_url, notes } = req.body;
  try {
    const custom = await require('../services/businessOwner/financeService').resolveCustomCategory(businessId, req.body.custom_category_id);
    if (custom) category = custom.base_category;
    const policy = require('../services/businessOwner/policyService');
    // BO-B4 (D-2153): every edit re-runs the approval threshold against
    // the edited amount, in the same transaction as the write. Creating
    // small and editing to any amount no longer stays approved: a
    // non-approver's over-threshold edit goes back to pending with the
    // approval stamps cleared, an approver's edit re-earns approval
    // stamped to the editor, and an under-threshold edit clears stale
    // stamps. A rejected expense edited the same way re-enters the flow
    // on the same terms instead of keeping its rejection stamp.
    const row = await withTransaction(pool, async (db) => {
      const { rows: [existing] } = await db.query(
        'SELECT * FROM business_expenses WHERE id=$1 AND business_id=$2 FOR UPDATE',
        [expenseId, businessId]);
      if (!existing) return null;
      const amount = validAmountCents(amount_cents ?? existing.amount_cents);
      if (amount == null) {
        const err = new Error('amount_cents must be a positive integer');
        err.statusCode = 400; err.code = 'validation_failed';
        throw err;
      }
      const approval = await policy.expenseApprovalFor(
        businessId, req.businessRole, req.permissions, amount, db);
      const { rows } = await db.query(
        `UPDATE business_expenses SET category=$1, description=$2, amount_cents=$3, expense_date=$4,
         receipt_url=$5, notes=$6, custom_category_id=$9,
         approval_status=$10,
         approved_by=$11,
         approval_decided_at=CASE WHEN $11::uuid IS NULL THEN NULL ELSE NOW() END,
         approval_note=NULL, updated_at=NOW()
         WHERE id=$7 AND business_id=$8 RETURNING *`,
        [(req.body.custom_category_id===undefined&&existing.custom_category_id?existing.category:category ?? existing.category), description ?? existing.description, amount,
         expense_date ?? existing.expense_date, receipt_url ?? existing.receipt_url,
         notes ?? existing.notes, expenseId, businessId,
         req.body.custom_category_id===undefined ? existing.custom_category_id : custom?.id || null,
         approval.status, approval.stampedByApprover ? req.user.id : null]
      );
      return rows[0] || null;
    }, 'business_expense_update');
    if (!row) return res.status(404).json({ error: 'Not found' });
    const {create_request_id,create_request_hash,...safe}=row;res.json(safe);
  } catch (err) {
    if (err.code === 'validation_failed' && err.statusCode === 400) {
      return res.status(400).json({ error: err.message, code: err.code });
    }
    next(err);
  }
};

exports.deleteExpense = async (req, res, next) => {
  const { businessId } = req.params;
  const expenseId = req.params.expenseId || req.params.id; // routes use :expenseId
  try {
    const policy = require('../services/businessOwner/policyService');
    // BO-B4 (D-2153): deleting an approved expense removes an approved
    // money record, so only an expense approver (owner, or manager with
    // payouts.manage) may do it. Every delete writes a business audit
    // row with the before-state in the same transaction, so no expense
    // disappears silently. Pending/rejected deletes stay member-level.
    const outcome = await withTransaction(pool, async (db) => {
      const { rows: [existing] } = await db.query(
        'SELECT * FROM business_expenses WHERE id=$1 AND business_id=$2 FOR UPDATE',
        [expenseId, businessId]);
      if (!existing) return 'not_found';
      if (existing.approval_status === 'approved'
        && !policy.canApproveExpense(req.businessRole, req.permissions)) {
        return 'forbidden';
      }
      await db.query('DELETE FROM business_expenses WHERE id=$1 AND business_id=$2', [expenseId, businessId]);
      await db.query(
        `INSERT INTO business_audit_log(business_id, actor_user_id, actor_role, action, target_type, target_id, before_state)
         VALUES($1,$2,$3,'business.expense.deleted','expense',$4,$5)`,
        [businessId, req.user.id, req.businessRole || null, String(expenseId),
         JSON.stringify({
           category: existing.category, description: existing.description,
           amount_cents: Number(existing.amount_cents), expense_date: existing.expense_date,
           approval_status: existing.approval_status, approved_by: existing.approved_by,
           created_by: existing.created_by,
         })]);
      return 'deleted';
    }, 'business_expense_delete');
    if (outcome === 'not_found') return res.status(404).json({ error: 'Not found' });
    if (outcome === 'forbidden') {
      return res.status(403).json({
        error: 'Only an expense approver can delete an approved expense',
        code: 'expense_delete_approval_required',
      });
    }
    res.json({ success: true });
  } catch (err) { next(err); }
};
