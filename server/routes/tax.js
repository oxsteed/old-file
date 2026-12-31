const { userContactRead: contactRead } = require('../security/userContactRead');
const taxPayer=[{alias:'u',prefix:'payer',fields:{email:'payer_email'},deleted:'null'}];
/**
 * Tax document routes — annual summaries for helpers & business owners.
 * GET /api/tax/summary?year=2025
 * GET /api/tax/expenses?year=2025
 * GET /api/tax/1099-preview?year=2025
 */
'use strict';

const express    = require('express');
const router     = express.Router();
const pool       = require('../db');
const { authenticate } = require('../middleware/auth');

// ── Annual earnings + expense summary ────────────────────────────────────────
router.get('/summary', authenticate, async (req, res, next) => {
  const userId = req.user.id;
  const year   = parseInt(req.query.year) || new Date().getFullYear();

  try {
    // Keep separate currency ledgers: the legacy *_cents fields are fixed
    // hundredths, not ISO minor units. Never add differently denominated money.
    const [earnings,business,expenses,categories] = await Promise.all([
      pool.query(`SELECT UPPER(p.currency) AS currency_code, SUM(p.amount*100)::bigint AS gross_cents,
        COUNT(DISTINCT p.job_id) AS job_count FROM payments p JOIN jobs j ON j.id=p.job_id
        WHERE p.payee_id=$1 AND j.assigned_helper_id=$1 AND
          (p.status IN ('released','completed') OR (p.status='captured' AND p.payment_hold_status='released'))
          AND EXTRACT(YEAR FROM COALESCE(p.released_at,p.captured_at,p.created_at) AT TIME ZONE 'UTC')=$2
        GROUP BY UPPER(p.currency)`,[userId,year]),
      pool.query(`SELECT bi.currency_code,SUM(bi.total*100)::bigint AS revenue_cents,COUNT(*) AS invoice_count
        FROM business_invoices bi JOIN businesses b ON b.id=bi.business_id
        WHERE b.user_id=$1 AND bi.status='paid' AND EXTRACT(YEAR FROM COALESCE(bi.paid_at,bi.created_at) AT TIME ZONE 'UTC')=$2
        GROUP BY bi.currency_code`,[userId,year]),
      pool.query(`SELECT be.statement_currency_code AS currency_code,SUM(be.amount_cents)::bigint AS total_expense_cents,COUNT(*) AS expense_count
        FROM business_expenses be JOIN businesses b ON b.id=be.business_id
        WHERE b.user_id=$1 AND EXTRACT(YEAR FROM be.expense_date)=$2 AND COALESCE(be.approval_status,'approved')='approved'
        GROUP BY be.statement_currency_code`,[userId,year]),
      pool.query(`SELECT be.statement_currency_code AS currency_code,be.category,SUM(be.amount_cents)::bigint AS total_cents,COUNT(*) AS count
        FROM business_expenses be JOIN businesses b ON b.id=be.business_id
        WHERE b.user_id=$1 AND EXTRACT(YEAR FROM be.expense_date)=$2 AND COALESCE(be.approval_status,'approved')='approved'
        GROUP BY be.statement_currency_code,be.category ORDER BY total_cents DESC`,[userId,year])
    ]);
    const codes = [...new Set([...earnings.rows,...business.rows,...expenses.rows].map(r=>r.currency_code))];
    const exact = value => {const n=Number(value??0);if(!Number.isSafeInteger(n))throw Error('Tax amount outside safe range');return n;};
    const ledgers=codes.map(code=>{
      const e=earnings.rows.find(r=>r.currency_code===code)||{},b=business.rows.find(r=>r.currency_code===code)||{},x=expenses.rows.find(r=>r.currency_code===code)||{};
      const gross=exact(e.gross_cents),revenue=exact(b.revenue_cents),expense=exact(x.total_expense_cents),income=exact(gross+revenue);
      return {currency_code:code,helper_earnings:{gross_cents:gross,job_count:exact(e.job_count)},business_revenue:{revenue_cents:revenue,invoice_count:exact(b.invoice_count)},
        total_income_cents:income,total_expense_cents:expense,net_income_cents:code?exact(income-expense):null,
        expense_by_category:categories.rows.filter(r=>r.currency_code===code).map(r=>({category:r.category,total_cents:exact(r.total_cents),count:exact(r.count)}))};
    });
    const single=ledgers.length===1?ledgers[0]:ledgers.length===0?{helper_earnings:{gross_cents:0,job_count:0},business_revenue:{revenue_cents:0,invoice_count:0},total_income_cents:0,total_expense_cents:0,net_income_cents:0,expense_by_category:[]}:null;
    res.json({year,...single,currencies:ledgers,form_1099_required:ledgers.length===1&&ledgers[0].currency_code==='USD'?ledgers[0].helper_earnings.gross_cents>=60000:null,
      disclaimer:'This summary is for informational purposes only and does not constitute tax advice. Consult a tax professional.'});
  } catch (err) {
    if (err.code === '42P01') return res.status(503).json({ error: 'Tax reporting tables are not yet migrated.' });
    next(err);
  }
});

// ── Deductible expense line items ─────────────────────────────────────────────
router.get('/expenses', authenticate, async (req, res, next) => {
  const userId = req.user.id;
  const year   = parseInt(req.query.year) || new Date().getFullYear();
  const limit  = Math.min(parseInt(req.query.limit) || 200, 500);
  const offset = parseInt(req.query.offset) || 0;

  try {
    const rows = await pool.query(`
      SELECT be.id, be.category, be.description, be.amount_cents,
             be.expense_date, be.receipt_url, be.notes, be.statement_currency_code AS currency_code, be.approval_status, b.business_name AS business_name
      FROM business_expenses be
      JOIN businesses b ON b.id = be.business_id
      WHERE b.user_id = $1
        AND EXTRACT(YEAR FROM be.expense_date) = $2
        AND COALESCE(be.approval_status,'approved')='approved'
      ORDER BY be.expense_date DESC
      LIMIT $3 OFFSET $4
    `, [userId, year, limit, offset]);

    const total = await pool.query(`
      SELECT COUNT(*) AS cnt
      FROM business_expenses be
      JOIN businesses b ON b.id = be.business_id
      WHERE b.user_id = $1 AND EXTRACT(YEAR FROM be.expense_date) = $2 AND COALESCE(be.approval_status,'approved')='approved'
    `, [userId, year]);

    res.json({
      year,
      expenses: rows.rows,
      total: parseInt(total.rows[0].cnt) || 0,
    });
  } catch (err) {
    if (err.code === '42P01') return res.status(503).json({ error: 'Tax reporting tables are not yet migrated.' });
    next(err);
  }
});

// ── 1099 preview (payment details per payer) ─────────────────────────────────
router.get('/1099-preview', authenticate, async (req, res, next) => {
  const userId = req.user.id;
  const year   = parseInt(req.query.year) || new Date().getFullYear();

  try {
    const rows = await pool.query(`
      SELECT
        COALESCE(u.first_name || ' ' || u.last_name, 'Unknown') AS payer_name,
        ${contactRead.projectJoined(taxPayer)},
        (SELECT CASE WHEN COUNT(*)=1 THEN MIN(b.business_name) END FROM businesses b WHERE b.user_id=u.id) AS business_name,
        UPPER(p.currency) AS currency_code,
        COALESCE(SUM((p.amount-COALESCE(p.refunded_amount,0))*100), 0)::bigint                         AS total_paid_cents,
        COUNT(p.id)                                              AS payment_count
      FROM payments p
      JOIN jobs j     ON j.id = p.job_id
      JOIN users u ON u.id = p.payer_id
      WHERE p.payee_id=$1 AND j.assigned_helper_id = $1
        AND (p.status IN ('released','completed') OR (p.status='captured' AND p.payment_hold_status='released'))
        AND EXTRACT(YEAR FROM COALESCE(p.released_at,p.captured_at,p.created_at) AT TIME ZONE 'UTC') = $2
      GROUP BY u.id, u.first_name, u.last_name, ${contactRead.encrypted ? 'u.deleted_at, u.email_encrypted, u.email_blind_index' : 'u.email'}, UPPER(p.currency)
      ORDER BY total_paid_cents DESC
    `, [userId, year]);

    res.json({
      year,
      payers: rows.rows.map(row=>contactRead.hydrateJoined(row,taxPayer)).map(r => ({
        payer_name:        r.payer_name,
        payer_email:       r.payer_email,
        business_name:     r.business_name,
        total_paid_cents:  parseInt(r.total_paid_cents),
        payment_count:     parseInt(r.payment_count),
        currency_code: r.currency_code,
        form_required: r.currency_code==='USD'?parseInt(r.total_paid_cents) >= 60000:null,
      })),
      disclaimer: 'For informational purposes only. Consult a tax professional.',
    });
  } catch (err) {
    if (err.code === '42P01') return res.status(503).json({ error: 'Tax reporting tables are not yet migrated.' });
    next(err);
  }
});

module.exports = router;
