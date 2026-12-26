import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CreditCard, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import { reportMajor, reportCount, statusTone } from '../lib/creditPaymentAdminView';
import { adminLocale, adminDate } from '../lib/formatters';
import '../../styles/CreditAdminExperience.css';
import '../../styles/CreditAdminPaymentPages.css';

const PAYMENT_STATUSES = [
  '', 'pending', 'authorized', 'captured', 'released', 'refunded', 'failed', 'disputed',
];

export default function PaymentsList() {
  const { t, i18n } = useTranslation();
  const locale = adminLocale(i18n.language);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [filters,    setFilters]    = useState({
    status: '', date_from: '', date_to: '', page: 1,
  });

  // Sequence-guarded + abortable: rapid filter changes can no longer resolve
  // out of order and clobber the table with stale results. A 403 still lands
  // on the dedicated permission panel; other failures surface an error banner.
  const { data, loading: fetching, error, reload } = useAbortableFetch(async (signal) => {
    const params = Object.fromEntries(
      Object.entries(filters).filter(([, v]) => v !== '' && v !== 0)
    );
    try {
      const { data: res } = await adminApi.get('/admin/payments', { params, signal });
      if (!Array.isArray(res?.payments)) throw new Error(t('common.failedToLoad'));
      return { payments: res.payments, total: reportCount(res.total), scope: JSON.stringify(filters) };
    } catch (err) {
      if (err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') throw err;
      if (err?.response?.status === 403) {
        return { payments: [], total: null, forbidden: true, scope: JSON.stringify(filters) };
      }
      const wrapped = new Error(err?.response?.data?.error || t('common.failedToLoad'));
      wrapped.cause = err;
      throw wrapped;
    }
  }, [filters, t]);
  const current = data?.scope === JSON.stringify(filters);
  const loading = fetching || (!current && !error);
  const payments = current && !loading && !error ? data.payments : [];
  const total = current && !loading && !error ? data.total : null;
  const forbidden = current && !loading && !error && !!data.forbidden;
  const errorMessage = error?.message || '';

  useEffect(() => {
    if (current && !loading && !error && !data.forbidden) setLastUpdated(new Date());
  }, [data, current, loading, error]);

  const fetchPayments = () => reload();

  const updateFilter = (key, value) =>
    setFilters(prev => ({ ...prev, [key]: value, page: 1 }));

  const col = 'px-4 py-3 text-sm';

  if (forbidden) {
    return (
      <div className="credit-admin-experience ca-payment-workspace">
        <div className="flex items-center gap-3 mb-6">
          <CreditCard size={22} className="text-fg-orange-muted" />
          <h1 className="ca-heading">{t('adminPaymentsList.title')}</h1>
        </div>
        <div className="bg-yellow-500/12 border border-yellow-700/40 rounded-xl p-6 text-center">
          <p className="text-fg-yellow text-sm">
            {t('adminPaymentsList.permissionRequired')}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="credit-admin-experience ca-payment-workspace">
      {/* Header */}
      <div className="ca-page-header">
        <CreditCard size={22} className="text-fg-orange-muted" />
        <div className="flex-1">
          <h1 className="ca-heading">{t('adminPaymentsList.title')}</h1>
          <p className="ca-muted">{total !== null ? t('adminPaymentsList.count', { count: total }) : '—'}</p>
        </div>
        <div className="flex items-center gap-3">
          {lastUpdated && current && !loading && !error && (
            <span className="hidden sm:inline text-xs text-fg-gray-muted">
              {t('common.updated')} {lastUpdated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </span>
          )}
          <button
            type="button"
            onClick={fetchPayments}
            disabled={loading}
            className="ca-secondary"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            {loading ? t('common.loading') : t('common.refresh')}
          </button>
        </div>
      </div>

      {errorMessage && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red-strong" role="alert">
          <span>{errorMessage}</span>
          <button type="button" onClick={fetchPayments} className="ca-secondary">
            {t('common.retry')}
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="ca-filter-bar">
        <label>
          <span>{t('adminPaymentsList.columns.status')}</span>
        <select
          aria-label={t('adminPaymentsList.allStatuses')}
          value={filters.status}
          onChange={e => updateFilter('status', e.target.value)}
          className="ca-input"
        >
          <option value="">{t('adminPaymentsList.allStatuses')}</option>
          {PAYMENT_STATUSES.filter(Boolean).map(s => (
            <option key={s} value={s}>
              {t(`adminPaymentsList.status.${s}`, { defaultValue: s.charAt(0).toUpperCase() + s.slice(1) })}
            </option>
          ))}
        </select>
        </label>
        <label>
          <span>{t('adminPaymentsList.from')}</span>
          <input
            type="date"
            value={filters.date_from}
            onChange={e => updateFilter('date_from', e.target.value)}
            className="ca-input"
          />
        </label>
        <label>
          <span>{t('adminPaymentsList.to')}</span>
          <input
            type="date"
            value={filters.date_to}
            onChange={e => updateFilter('date_to', e.target.value)}
            className="ca-input"
          />
        </label>
      </div>

      {/* Table */}
      <div className="ca-table-wrap ca-table-mobile">
        <div>
          <table className="ca-table min-w-[920px] text-sm">
            <thead>
              <tr className="border-b border-line-gray-700">
                <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('adminPaymentsList.columns.payer')}</th>
                <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('adminPaymentsList.columns.payee')}</th>
                <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('adminPaymentsList.columns.job')}</th>
                <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('adminPaymentsList.columns.amount')}</th>
                <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('adminPaymentsList.columns.fee')}</th>
                <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('adminPaymentsList.columns.payout')}</th>
                <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('adminPaymentsList.columns.status')}</th>
                <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('adminPaymentsList.columns.created')}</th>
              </tr>
            </thead>
            <tbody>
              {error ? null : loading ? (
                <tr>
                  <td colSpan={8} className="text-center text-fg-gray-muted py-12">{t('adminPaymentsList.loading')}</td>
                </tr>
              ) : payments.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center text-fg-gray-muted py-12">{t('adminPaymentsList.empty')}</td>
                </tr>
              ) : payments.map(p => (
                <tr key={p.id} className="border-b border-line-gray-700/80 hover:bg-surf-gray-700/30 transition-colors">
                  <td data-label={t('adminPaymentsList.columns.payer')} className={col}>
                    <p className="text-fg-white text-sm">{p.payer_name || '-'}</p>
                    <p className="text-fg-gray-muted text-xs">{p.payer_email || '-'}</p>
                  </td>
                  <td data-label={t('adminPaymentsList.columns.payee')} className={col}>
                    <p className="text-fg-white text-sm">{p.payee_name || '-'}</p>
                    <p className="text-fg-gray-muted text-xs">{p.payee_email || '-'}</p>
                  </td>
                  <td data-label={t('adminPaymentsList.columns.job')} className={`${col} max-w-[160px]`}>
                    {p.job_id ? (
                      <Link
                        to={`/admin/jobs/${p.job_id}`}
                        className="ca-link text-xs"
                      >
                        {p.job_title || `Job #${p.job_id}`}
                      </Link>
                    ) : (
                      <span className="text-fg-gray-muted text-xs italic">{t('adminPaymentsList.noJob')}</span>
                    )}
                  </td>
                  <td data-label={t('adminPaymentsList.columns.amount')} className={`${col} text-fg-white font-medium`}>{reportMajor(p.amount, p.currency, locale)}</td>
                  <td data-label={t('adminPaymentsList.columns.fee')} className={`${col} text-fg-gray-muted`}>{reportMajor(p.platform_fee, p.currency, locale)}</td>
                  <td data-label={t('adminPaymentsList.columns.payout')} className={`${col} text-fg-gray-muted`}>{reportMajor(p.helper_payout, p.currency, locale)}</td>
                  <td data-label={t('adminPaymentsList.columns.status')} className={col}>
                    <span className="ca-badge" data-tone={statusTone(p.status)}>
                      {p.status ? t(`adminPaymentsList.status.${p.status}`, { defaultValue: p.status }) : '—'}
                    </span>
                  </td>
                  <td data-label={t('adminPaymentsList.columns.created')} className={`${col} text-fg-gray-muted`}>
                    {adminDate(p.created_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      {!loading && !error && (filters.page > 1 || (total !== null && total > 25)) && (
        <div className="flex items-center justify-between mt-4 text-sm text-fg-gray-muted">
          <span>{t('adminPaymentsList.pageSummary', { page: filters.page, total: total ?? '—' })}</span>
          <div className="flex gap-2">
            <button
              onClick={() => setFilters(p => ({ ...p, page: Math.max(1, p.page - 1) }))}
              disabled={filters.page <= 1}
              className="ca-secondary"
            >
              {t('adminPaymentsList.prev')}
            </button>
            <button
              onClick={() => setFilters(p => ({ ...p, page: p.page + 1 }))}
              disabled={total === null || filters.page * 25 >= total}
              className="ca-secondary"
            >
              {t('adminPaymentsList.next')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
