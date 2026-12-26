import { useState } from 'react';
import { DollarSign, Clock, CheckCircle, AlertTriangle } from 'lucide-react';
import AuditQueuePager from '../../lib/AuditQueuePager';
import adminApi from '../../../lib/adminApi';
import { useTranslation } from 'react-i18next';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';
import PaymentAdminDialog from '../../lib/PaymentAdminDialog';
import { reportMajor, reportCount, statusTone } from '../../lib/creditPaymentAdminView';
import { adminDate, adminDateTime, adminLocale } from '../../lib/formatters';
import '../../../styles/CreditAdminExperience.css';
import '../../../styles/CreditAdminPaymentPages.css';

const TABS = [
  { key: 'pending', labelKey: 'superPayouts.tabPending' },
  { key: 'processing', labelKey: 'superPayouts.tabProcessing' },
  { key: 'completed', labelKey: 'superPayouts.tabCompleted' },
  { key: 'failed', labelKey: 'superPayouts.tabFailed' },
];

// Charge status and helper payout status are separate server concepts.
function PayoutDrawer({ payout, fmt, onClose }) {
  const { t } = useTranslation();
  const rows = [
    ['superPayouts.rowHelper', payout.helper_name || payout.helper?.name || payout.helper_email || '—'],
    ['superPayouts.rowAmount', fmt(payout.helper_payout, payout.currency)],
    ['superPayouts.rowMethod', payout.method || '—'],
    ['superPayouts.chargeStatus', payout.status ? t(`adminPaymentsList.status.${payout.status}`, {defaultValue:payout.status}) : '—'],
    ['superPayouts.rowStatus', payout.payment_hold_status ? t(`adminPaymentsList.status.${payout.payment_hold_status}`, {defaultValue:payout.payment_hold_status}) : '—'],
    ['superPayouts.rowRequested', adminDateTime(payout.created_at || payout.createdAt)],
    ['superPayouts.rowFailureReason', payout.failure_reason || payout.failure_message || payout.error || '—'],
    ['superPayouts.rowReference', payout.stripe_transfer_id || payout.reference || payout.id || '—'],
  ];
  return <PaymentAdminDialog title={t('superPayouts.drawerTitle')} closeLabel={t('superPayouts.close')} onClose={onClose}>
    <dl className="ca-detail-list">{rows.map(([label, value]) => (
      <div key={label}><dt className="ca-muted">{t(label)}</dt><dd>{String(value)}</dd></div>
    ))}</dl>
  </PaymentAdminDialog>;
}

export default function Payouts() {
  const { t, i18n } = useTranslation();
  const locale = adminLocale(i18n.language);
  const [offset, setOffset] = useState(0);
  const [activeTab, setActiveTab] = useState('pending');
  const [selected, setSelected] = useState(null);

  const { data, loading: fetching, error, reload } = useAbortableFetch(async (signal) => {
    const { data } = await adminApi.get('/admin/payouts', {
      signal,
      params: { status: activeTab, page: offset / 25 + 1, limit: 25 },
    });
    if (!Array.isArray(data?.payouts)) throw new Error(t('common.failedToLoad'));
    return {
      scope: `${activeTab}:${offset}`,
      total: reportCount(data.total),
      payouts: data.payouts,
      // 2026-11-02 admin-ops audit item 16: stats arrive grouped per
      // currency (an array), never as one mixed-currency total.
      stats: Array.isArray(data.stats) ? data.stats : [],
      notice: data.message || '',
    };
  }, [activeTab, offset]);

  const current = data?.scope === `${activeTab}:${offset}`;
  const loading = fetching || (!current && !error);
  const visible = current && !loading && !error;
  const payouts = visible ? data.payouts : [];
  const statsByCurrency = visible ? data.stats : [];
  const notice = visible ? data.notice : '';
  const selectedPayout = visible && payouts.find(row => String(row.id) === String(selected));
  const fmt = (amount, currency) => reportMajor(amount, currency, locale);

  return (
    <div className="credit-admin-experience ca-payment-workspace">
      <div className="ca-page-header">
        <div>
          <h1 className="ca-heading">{t('superPayouts.title')}</h1>
          <p className="ca-muted">{t('superPayouts.subtitle')}</p>
        </div>
      </div>

      {notice && (
        <div className="flex items-center gap-2 mb-6 px-4 py-3 bg-yellow-500/14 border border-yellow-700/60 rounded-xl text-fg-yellow text-sm">
          <AlertTriangle size={16} className="shrink-0" />
          {notice}
        </div>
      )}

      {!loading && error && (
        <div className="mb-6"><AdminErrorState onRetry={reload} /></div>
      )}

      {statsByCurrency.map((group) => (
        <div key={group.currency || 'unknown'} className="mb-6">
          <p className="text-fg-gray-muted text-sm font-semibold mb-3">{group.currency || 'N/A'}</p>
          <div className="ca-stat-grid">
            <div className="ca-card">
              <div className="flex items-center justify-between mb-1">
                <span className="ca-muted">{t('superPayouts.statPending')}</span>
                <Clock size={16} className="text-fg-yellow-muted" />
              </div>
              <p className="ca-amount text-xl">{fmt(group.pending, group.currency)}</p>
            </div>
            <div className="ca-card">
              <div className="flex items-center justify-between mb-1">
                <span className="ca-muted">{t('superPayouts.statProcessing')}</span>
                <DollarSign size={16} className="text-fg-blue-muted" />
              </div>
              <p className="ca-amount text-xl">{fmt(group.processing, group.currency)}</p>
            </div>
            <div className="ca-card">
              <div className="flex items-center justify-between mb-1">
                <span className="ca-muted">{t('superPayouts.statCompleted')}</span>
                <CheckCircle size={16} className="text-fg-green-muted" />
              </div>
              <p className="ca-amount text-xl">{fmt(group.completed, group.currency)}</p>
            </div>
            <div className="ca-card">
              <div className="flex items-center justify-between mb-1">
                <span className="ca-muted">{t('superPayouts.statTotalPaid')}</span>
                <DollarSign size={16} className="text-fg-orange-muted" />
              </div>
              <p className="ca-amount text-xl">{fmt(group.totalPaid, group.currency)}</p>
            </div>
          </div>
        </div>
      ))}

      <div className="ca-tab-bar">
        {TABS.map(tab => (
          <button key={tab.key} aria-pressed={activeTab === tab.key} onClick={() => { setActiveTab(tab.key); setOffset(0); setSelected(null); }}
            className="ca-secondary">{t(tab.labelKey)}</button>
        ))}
      </div>

      {!error && (
      <div className="ca-table-wrap ca-table-mobile">
        <div>
        <table className="ca-table min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-line-slate-700">
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('superPayouts.colHelper')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('superPayouts.colAmount')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('superPayouts.colMethod')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('superPayouts.chargeStatus')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('superPayouts.colRequested')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3"></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="text-center text-fg-gray-muted py-12">{t('superPayouts.loading')}</td></tr>
            ) : payouts.length === 0 ? (
              <tr><td colSpan={6} className="text-center text-fg-gray-muted py-12">{t('superPayouts.empty', { status: t(TABS.find(x => x.key === activeTab)?.labelKey || 'superPayouts.tabPending') })}</td></tr>
            ) : payouts.map(p => {
              const pid = p.id || p._id;
              return (
              <tr key={pid} className="border-b border-line-slate-700/70 hover:bg-surf-slate-700/30">
                <td data-label={t('superPayouts.colHelper')} className="px-4 py-3 text-fg-white">{p.helper_name || p.helper?.name || p.helper_email || '—'}</td>
                <td data-label={t('superPayouts.colAmount')} className="px-4 py-3 text-fg-white font-medium">{fmt(p.helper_payout, p.currency)}</td>
                <td data-label={t('superPayouts.colMethod')} className="px-4 py-3 text-fg-gray capitalize">{p.method || '—'}</td>
                <td data-label={t('superPayouts.chargeStatus')} className="px-4 py-3">
                  <span className="ca-badge" data-tone={statusTone(p.status)}>{p.status ? t(`adminPaymentsList.status.${p.status}`, { defaultValue: p.status }) : '—'}</span>
                </td>
                <td data-label={t('superPayouts.colRequested')} className="px-4 py-3 text-fg-gray-muted">
                  {adminDate(p.created_at || p.createdAt)}
                </td>
                <td data-label={t('superPayouts.details')} className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setSelected(pid)}
                      className="ca-secondary"
                    >
                      {t('superPayouts.details')}
                    </button>
                  </div>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      </div>
      )}

      {selectedPayout && (
        <PayoutDrawer payout={selectedPayout} fmt={fmt} onClose={() => setSelected(null)} />
      )}
      {visible && data.total !== null && <AuditQueuePager offset={offset} limit={25} total={data.total} busy={loading} onChange={next => {setSelected(null); setOffset(next);}} />}
    </div>
  );
}
