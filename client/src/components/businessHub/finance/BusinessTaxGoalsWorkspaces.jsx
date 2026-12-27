import { useTranslation } from 'react-i18next';
import { fmtDate } from './financePresentation';
import { formatMoney } from '../../../lib/format';

const fmt$ = (n, currency = 'USD') => formatMoney(n, { currency });

// Existing launch-hidden presentation; do not enable or reinterpret the
// finance contract through this mechanical module extraction.
// ── Tax tab ───────────────────────────────────────────────────────────────────
export function TaxTab({ data, onRefresh, onPay, currency }) {
  const { t } = useTranslation();
  const estimates = data?.estimates || [];

  const taxStatusLabel = (status) => {
    const map = {
      paid: t('businessHub.statusPaid'),
      overdue: t('businessHub.statusOverdue'),
      draft: t('businessHub.statusDraft'),
      sent: t('businessHub.statusSent'),
    };
    return map[status] || status;
  };

  return (
    <div className="bh-card">
      <div className="bh-card-header">
        <div>
          <h2>{t('businessHub.taxSection')}</h2>
          <p>{t('businessHub.taxSectionDesc')}</p>
        </div>
        <button className="bh-btn sm" onClick={onRefresh} data-track="ui.83b215c0c9.55">{t('businessHub.btnRefreshEstimates')}</button>
      </div>

      {estimates.length === 0 ? (
        <div className="bh-empty"><p>{t('businessHub.noTaxEstimates')}</p></div>
      ) : (
        <div className="bh-table-wrap">
          <table className="bh-table">
            <thead>
              <tr>
                <th>{t('businessHub.colQuarter')}</th><th>{t('businessHub.colDue')}</th><th>{t('businessHub.colStatus')}</th>
                <th className="num">{t('businessHub.colEstNetIncome')}</th><th className="num">{t('businessHub.colEstTax')}</th><th></th>
              </tr>
            </thead>
            <tbody>
              {estimates.map(est => (
                <tr key={est.id}>
                  <td>{t('businessHub.quarterLabel', { q: est.quarter, year: est.tax_year })}</td>
                  <td style={{ whiteSpace: 'nowrap', color: est.status === 'overdue' ? '#f87171' : undefined }}>{fmtDate(est.due_date)}</td>
                  <td><span className={`bh-status ${est.status}`}>{taxStatusLabel(est.status)}</span></td>
                  <td className="num">{fmt$(est.estimated_net_income, currency)}</td>
                  <td className="num">{fmt$(est.estimated_tax, currency)}</td>
                  <td>
                    {est.status !== 'paid' && (
                      <button className="bh-btn sm" onClick={() => onPay(est)} data-track="ui.83b215c0c9.56">{t('businessHub.btnMarkPaid')}</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── Goals tab ─────────────────────────────────────────────────────────────────
export function GoalsTab({ goals, analytics, onNew, onEdit, onDelete, currency }) {
  const { t } = useTranslation();

  const goalTypeLabel = (gt) => {
    const map = {
      revenue: t('businessHub.goalTypeRevenue'),
      profit: t('businessHub.goalTypeProfit'),
      jobs: t('businessHub.goalTypeJobs'),
      clients: t('businessHub.goalTypeClients'),
      invoiced: t('businessHub.goalTypeInvoiced'),
    };
    return map[gt] || gt;
  };
  const periodLabel = (p) => {
    const map = {
      weekly: t('businessHub.periodWeekly'),
      monthly: t('businessHub.periodMonthly'),
      quarterly: t('businessHub.periodQuarterly'),
      yearly: t('businessHub.periodYearly'),
    };
    return map[p] || p;
  };

  return (
    <div className="bh-card">
      <div className="bh-card-header">
        <div><h2>{t('businessHub.goalsSection')}</h2></div>
        <button className="bh-btn primary sm" onClick={onNew} data-track="ui.83b215c0c9.57">{t('businessHub.btnAddGoalShort')}</button>
      </div>

      {goals.length === 0 ? (
        <div className="bh-empty"><p>{t('businessHub.noGoalsYet')}</p><button className="bh-btn primary" onClick={onNew} data-track="ui.83b215c0c9.58">{t('businessHub.btnAddAGoal')}</button></div>
      ) : (
        <div className="bh-goal-list">
          {goals.map(g => {
            let current = parseFloat(g.current_value) || 0;
            if (g.goal_type === 'revenue' && analytics?.mtd?.revenue)   current = Math.max(current, parseFloat(analytics.mtd.revenue)  || 0);
            if (g.goal_type === 'profit'  && analytics?.mtd?.profit)    current = Math.max(current, parseFloat(analytics.mtd.profit)   || 0);
            const target = parseFloat(g.target_value) || 1;
            const pct    = Math.min(100, Math.round((current / target) * 100));
            const done   = pct >= 100;
            return (
              <div key={g.id} className="bh-goal">
                <div className="bh-goal-row">
                  <div>
                    <div className="bh-goal-title">{g.title}</div>
                    <div className="bh-goal-meta">{goalTypeLabel(g.goal_type)} · {periodLabel(g.period)}</div>
                  </div>
                  <div style={{ display: 'flex', gap: '0.4rem' }}>
                    <button className="bh-btn sm" onClick={() => onEdit(g)} data-track="ui.83b215c0c9.59">{t('businessHub.btnEdit')}</button>
                    <button className="bh-btn sm danger" onClick={() => onDelete(g)} data-track="ui.83b215c0c9.60">{t('businessHub.btnDelete')}</button>
                  </div>
                </div>
                <div className="bh-goal-progress-track">
                  <div className={`bh-goal-progress-fill${done ? ' done' : ''}`} style={{ width: `${pct}%` }} />
                </div>
                <div className="bh-goal-stats">
                  <span>{t('businessHub.goalPercentComplete', { pct })}</span>
                  <span>{fmt$(current, currency)} / <strong>{fmt$(target, currency)}</strong></span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
