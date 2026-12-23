import { useState } from 'react';
import { Download }            from 'lucide-react';
import adminApi                from '../../../lib/adminApi';
import { useTranslation }     from 'react-i18next';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';

const TYPE_TABS = [
  { key: '',             labelKey: 'superFinancials.tabAll'           },
  { key: 'job_fee',      labelKey: 'superFinancials.tabJobFees'      },
  { key: 'subscription', labelKey: 'superFinancials.tabSubscriptions' },
  { key: 'refund',       labelKey: 'superFinancials.tabRefunds'       },
];

export default function Financials() {
  const { t } = useTranslation();
  const [type,    setType]    = useState('');
  const [page,    setPage]    = useState(1);
  const [exportError, setExportError] = useState('');

  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const { data } = await adminApi.get('/admin/financials', {
      signal,
      params: { type, page, limit: 30 },
    });
    return { ledger: data.ledger || [], totals: data.totals || null };
  }, [type, page]);
  const ledger = data?.ledger || [];
  const totals = data?.totals || null;

  const handleExport = async () => {
    try {
      const res = await adminApi.get('/admin/export/revenue', {
        responseType: 'blob'
      });
      const url  = URL.createObjectURL(res.data);
      const a    = document.createElement('a');
      a.href     = url;
      a.download = `oxsteed_revenue_${new Date().toISOString().split('T')[0]}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error(err);
      setExportError(err.response?.data?.error || t('superFinancials.errorExport'));
    }
  };

  return (
    <div className="p-8">
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-fg-white">{t('superFinancials.title')}</h1>
          <p className="text-fg-gray-muted text-sm mt-1">
            {t('superFinancials.subtitle')}
          </p>
        </div>
        <button
          onClick={handleExport}
          className="flex items-center gap-2 px-4 py-2 bg-surf-gray-700
                     text-fg-gray-strong text-sm font-medium rounded-lg
                     hover:bg-surf-gray-600 transition"
        >
          <Download size={15} />
          {t('superFinancials.exportCsv')}
        </button>
      </div>

      {exportError && (
        <div className="mb-6 px-4 py-3 bg-red-500/12 border border-line-red-700/90 rounded-xl text-fg-red text-sm">
          <span>{exportError}</span>
        </div>
      )}

      {!loading && error && (
        <div className="mb-6"><AdminErrorState onRetry={reload} /></div>
      )}

      {/* Revenue summary */}
      {totals && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-8">
          {[
            {
              key: 'gross', labelKey: 'superFinancials.grossRevenue',
              value: `$${((totals.gross_revenue_cents || 0) / 100)
                .toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
              color: 'text-fg-green-muted'
            },
            {
              key: 'fees', labelKey: 'superFinancials.jobFees',
              value: `$${((totals.job_fee_revenue_cents || 0) / 100)
                .toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
              color: 'text-fg-orange-muted'
            },
            {
              key: 'subs', labelKey: 'superFinancials.subscriptions',
              value: `$${((totals.subscription_revenue_cents || 0) / 100)
                .toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
              color: 'text-fg-purple-muted'
            },
            {
              key: 'refunds', labelKey: 'superFinancials.totalRefunds',
              value: `-$${((totals.total_refunds_cents || 0) / 100)
                .toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
              color: 'text-fg-red-muted'
            },
          ].map(({ key, labelKey, value, color }) => (
            <div key={key}
                 className="bg-surf-gray-800 border border-line-gray-700 rounded-xl p-4">
              <p className="text-xs text-fg-gray-muted uppercase tracking-wider mb-2">
                {t(labelKey)}
              </p>
              <p className={`text-2xl font-bold ${color}`}>{value}</p>
            </div>
          ))}
        </div>
      )}

      {/* Type filter tabs */}
      <div className="flex gap-2 mb-6">
        {TYPE_TABS.map(tab => (
          <button
            key={tab.key}
            onClick={() => { setType(tab.key); setPage(1); }}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold
                        transition ${
              type === tab.key
                ? 'bg-solid-orange text-on-solid'
                : 'bg-surf-gray-800 text-fg-gray-muted hover:text-fg-white'
            }`}
          >
            {t(tab.labelKey)}
          </button>
        ))}
      </div>

      {/* Ledger table */}
      <div className="bg-surf-gray-800 border border-line-gray-700 rounded-2xl
                      overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line-gray-700 text-fg-gray-muted
                             text-xs uppercase tracking-wider">
                <th className="px-4 py-3 text-left">{t('superFinancials.colDate')}</th>
                <th className="px-4 py-3 text-left">{t('superFinancials.colType')}</th>
                <th className="px-4 py-3 text-left">{t('superFinancials.colUser')}</th>
                <th className="px-4 py-3 text-left">{t('superFinancials.colJob')}</th>
                <th className="px-4 py-3 text-right">{t('superFinancials.colAmount')}</th>
                <th className="px-4 py-3 text-left">{t('superFinancials.colDescription')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-gray-700/80">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center
                                             text-fg-gray-muted">
                    {t('superFinancials.loading')}
                  </td>
                </tr>
              ) : !error && ledger.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center
                                             text-fg-gray-muted">
                    {t('superFinancials.empty')}
                  </td>
                </tr>
              ) : ledger.map(entry => (
                <tr key={entry.id}
                    className="hover:bg-gray-750 transition-colors">
                  <td className="px-4 py-3 text-fg-gray-muted text-xs
                                 whitespace-nowrap">
                    {new Date(entry.created_at).toLocaleDateString('en-US', {
                      month: 'short', day: 'numeric', year: '2-digit'
                    })}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs
                                      font-medium ${
                      entry.source_type === 'subscription'
                        ? 'bg-surf-purple-900 text-fg-purple' :
                      entry.source_type === 'job_fee'
                        ? 'bg-surf-orange-900 text-fg-orange' :
                      entry.source_type === 'refund'
                        ? 'bg-surf-red-900 text-fg-red'
                        : 'bg-surf-gray-700 text-fg-gray-muted'
                    }`}>
                      {t(`superFinancials.type.${entry.source_type}`, { defaultValue: String(entry.source_type).replace(/_/g, ' ') })}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-fg-white text-xs font-medium">
                      {entry.user_name || '-'}
                    </p>
                    <p className="text-fg-gray-muted text-xs">
                      {entry.user_email || ''}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-fg-gray-muted text-xs
                                 max-w-32 truncate">
                    {entry.job_title || '-'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <span className={`font-bold font-mono text-sm ${
                      entry.amount_cents < 0
                        ? 'text-fg-red-muted'
                        : 'text-fg-green-muted'
                    }`}>
                      {entry.amount_cents < 0 ? '-' : '+'}
                      ${(Math.abs(entry.amount_cents) / 100)
                        .toFixed(2)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-fg-gray-muted text-xs
                                 max-w-xs truncate">
                    {entry.description || '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between px-4 py-3
                        border-t border-line-gray-700">
          <p className="text-xs text-fg-gray-muted">{t('superFinancials.page', { page })}</p>
          <div className="flex gap-2">
            <button
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="px-3 py-1.5 bg-surf-gray-700 text-fg-gray text-xs
                         rounded-lg disabled:opacity-85 hover:bg-surf-gray-600
                         transition"
            >
              {t('superFinancials.prev')}
            </button>
            <button
              onClick={() => setPage(p => p + 1)}
              disabled={ledger.length < 30}
              className="px-3 py-1.5 bg-surf-gray-700 text-fg-gray text-xs
                         rounded-lg disabled:opacity-85 hover:bg-surf-gray-600
                         transition"
            >
              {t('superFinancials.next')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
