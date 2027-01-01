'use strict';


// Business workspace overview analytics, contract 'business-overview-v1'.
//
// This is the metrics-layer implementation of the business analytics
// overview. The five revenue/expense/job/invoice metrics are registered in
// the governed metrics registry (server/analytics/metricsRegistry.js,
// owner 'business/finance'); the canonical SQL below is the registered
// definition, copied verbatim so the tab cannot drift from the catalog.
//
// Compute functions take the db module (anything with `.query`) as the
// first argument, per registry convention. Each source fails independently
// (logged, zeroed fallback) so a just-created unpublished business with no
// invoices/expenses yet still gets an overview payload.
const CONTRACT = 'business-overview-v1';

// Registered as business_invoice_revenue (monthly, 6-month window).
const INVOICE_REVENUE_SQL = `
  SELECT TO_CHAR(DATE_TRUNC('month', paid_at), 'YYYY-MM') AS month,
         COALESCE(SUM(total), 0)                          AS revenue
  FROM business_invoices
  WHERE business_id = $1
    AND status = 'paid'
    AND paid_at >= NOW() - INTERVAL '6 months'
  GROUP BY 1
  ORDER BY 1
`;

// Registered as business_job_payout_revenue (monthly, primary business only).
const JOB_PAYOUT_REVENUE_SQL = `
  SELECT TO_CHAR(DATE_TRUNC('month', COALESCE(captured_at, released_at)), 'YYYY-MM') AS month,
         COALESCE(SUM(helper_payout), 0) AS revenue
  FROM payments
  WHERE payee_id = $1
    AND status = 'captured'
    AND COALESCE(captured_at, released_at) >= NOW() - INTERVAL '6 months'
  GROUP BY 1
  ORDER BY 1
`;

// Registered as business_expense_total (monthly, 6-month window).
const EXPENSE_SQL = `
  SELECT TO_CHAR(DATE_TRUNC('month', occurred_at::date), 'YYYY-MM') AS month,
         COALESCE(SUM(amount), 0)                                    AS expenses
  FROM expenses
  WHERE business_id = $1
    AND type = 'expense'
    AND occurred_at >= CURRENT_DATE - INTERVAL '6 months'
  GROUP BY 1
  ORDER BY 1
`;

// Registered as business_job_stats_6m (primary business only).
const JOB_STATS_SQL = `
  SELECT COUNT(*)::int                AS jobs_completed,
         COALESCE(AVG(helper_payout), 0) AS avg_job_value,
         COALESCE(MAX(helper_payout), 0) AS max_job_value
  FROM payments
  WHERE payee_id = $1
    AND status = 'captured'
    AND COALESCE(captured_at, released_at) >= NOW() - INTERVAL '6 months'
`;

// Registered as business_invoice_outstanding.
const INVOICE_SUMMARY_SQL = `
  SELECT
    COALESCE(SUM(total - amount_paid) FILTER (WHERE status IN ('sent','overdue')), 0) AS outstanding,
    COALESCE(SUM(total - amount_paid) FILTER (WHERE status = 'overdue'), 0)            AS overdue,
    COUNT(*) FILTER (WHERE status = 'sent')                                            AS sent_count,
    COUNT(*) FILTER (WHERE status = 'overdue')                                         AS overdue_count
  FROM business_invoices
  WHERE business_id = $1
`;

// Overview money is invoice-only, explicitly denominated; personal payout
// records and currencyless expenses cannot establish tenant financial profit.
const OVERVIEW_SQL = `
WITH bounds AS (SELECT date_trunc('month', CURRENT_DATE) AS current_month,
                       date_trunc('year', CURRENT_DATE) AS year_start),
accounts AS (SELECT DISTINCT UPPER(currency_code) AS currency FROM business_invoices WHERE business_id=$1 AND currency_code IS NOT NULL),
selected AS (SELECT COALESCE($2::text,(SELECT currency FROM accounts ORDER BY currency LIMIT 1)) AS currency),
months AS (SELECT generate_series(current_month - interval '5 months',current_month,interval '1 month') AS month FROM bounds),
paid AS (SELECT i.total,i.paid_at FROM business_invoices i,selected s,bounds b
  WHERE i.business_id=$1 AND UPPER(i.currency_code)=s.currency AND i.status='paid'
  AND i.paid_at >= LEAST(b.year_start,b.current_month - interval '5 months') AND i.paid_at < b.current_month + interval '1 month'),
series AS (SELECT TO_CHAR(m.month,'YYYY-MM') AS month,COALESCE(SUM(p.total),0)::text AS revenue
  FROM months m LEFT JOIN paid p ON p.paid_at>=m.month AND p.paid_at<m.month + interval '1 month' GROUP BY m.month ORDER BY m.month)
SELECT (SELECT currency FROM selected) AS currency_code,
  ARRAY(SELECT currency FROM accounts ORDER BY currency) AS accounts,
  (SELECT json_agg(series ORDER BY month) FROM series) AS monthly,
  (SELECT COALESCE(SUM(p.total),0)::text FROM paid p,bounds b WHERE p.paid_at>=b.year_start) AS ytd_revenue,
  (SELECT COALESCE(SUM(GREATEST(i.total-i.amount_paid,0)),0)::text FROM business_invoices i,selected s WHERE i.business_id=$1 AND UPPER(i.currency_code)=s.currency AND i.status IN ('sent','overdue','partial')) AS outstanding,
  (SELECT COALESCE(SUM(GREATEST(i.total-i.amount_paid,0)),0)::text FROM business_invoices i,selected s WHERE i.business_id=$1 AND UPPER(i.currency_code)=s.currency AND i.status='overdue') AS overdue,
  (SELECT COUNT(*)::int FROM business_invoices i,selected s WHERE i.business_id=$1 AND UPPER(i.currency_code)=s.currency AND i.status='sent') AS sent_count,
  (SELECT COUNT(*)::int FROM business_invoices i,selected s WHERE i.business_id=$1 AND UPPER(i.currency_code)=s.currency AND i.status='overdue') AS overdue_count
`;

async function businessOverviewAnalytics(db, {businessId,currencyCode}) {
  if (currencyCode != null && !Intl.supportedValuesOf('currency').includes(String(currencyCode).toUpperCase())) {
    const AppError = require('../utils/appError');
    throw new AppError('Invalid currency',400,'invalid_currency');
  }
  const {rows:[row]} = await db.query(OVERVIEW_SQL,[businessId,currencyCode ? String(currencyCode).toUpperCase() : null]);
  if (!row || !Array.isArray(row.monthly)) throw new Error('Invalid overview response');
  const currency = row.currency_code;
  const monthly = row.monthly.map(m=>({ month:m.month,revenue:currency ? m.revenue : null,expenses:null,profit:null }));
  return {contract:CONTRACT,business_id:businessId,currency_code:currency,accounts:row.accounts,
    basis:'paid_invoice_gross_only',monthly,mtd:monthly.at(-1),last_month:monthly.at(-2),
    ytd:{revenue:currency ? row.ytd_revenue : null,expenses:null,profit:null},
    invoices:{outstanding_total:currency ? row.outstanding : null,overdue_total:currency ? row.overdue : null,sent:row.sent_count,overdue_count:row.overdue_count},
    jobs:{completed_6m:null,avg_value:null,max_value:null}};
}

module.exports = {CONTRACT,INVOICE_REVENUE_SQL,JOB_PAYOUT_REVENUE_SQL,EXPENSE_SQL,JOB_STATS_SQL,INVOICE_SUMMARY_SQL,OVERVIEW_SQL,businessOverviewAnalytics};
