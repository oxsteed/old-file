import { useState } from 'react';
import { DollarSign, TrendingUp, Download, ArrowUpRight, ArrowDownRight } from 'lucide-react';
import adminApi from '../../../lib/adminApi';
import { useTranslation } from 'react-i18next';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';

export default function Revenue() {
  const { t } = useTranslation();
  const [period, setPeriod] = useState('30d');
  const [exportError, setExportError] = useState('');
  const [exportTruncated, setExportTruncated] = useState(false);

  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const { data } = await adminApi.get('/admin/super/revenue', {
      signal,
      params: { period },
    });
    return {
      stats: data.stats || { totalRevenue: 0, subscriptionRevenue: 0, jobFeeRevenue: 0, refunds: 0, growth: 0 },
      transactions: data.transactions || [],
    };
  }, [period]);
  const stats = data?.stats || null;
  const transactions = data?.transactions || [];

  const fmt = (v) => {
    const amount = Number(v);
    return `$${Number.isFinite(amount) ? amount.toFixed(2) : '0.00'}`;
  };

  const exportCSV = async () => {
    setExportError('');
    setExportTruncated(false);
    try {
      const { data, headers } = await adminApi.get('/admin/super/revenue/export', { params: { period }, responseType: 'blob' });
      if (String(headers?.['x-export-truncated'] || '').toLowerCase() === 'true') {
        setExportTruncated(true);
      }
      const url = window.URL.createObjectURL(new Blob([data]));
      const a = document.createElement('a'); a.href = url;
      a.download = `revenue_${period}_${new Date().toISOString().slice(0,10)}.csv`;
      a.click(); window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Export failed:', err);
      setExportError(err.response?.data?.error || t('superRevenue.errorExport'));
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-fg-white">{t('superRevenue.title')}</h1>
          <p className="text-fg-gray-muted text-sm">{t('superRevenue.subtitle')}</p>
        </div>
        <div className="flex gap-2">
          {['7d','30d','90d','1y'].map(p => (
            <button key={p} onClick={() => setPeriod(p)}
              className={`px-3 py-1.5 rounded-full text-sm font-medium ${
                period === p ? 'bg-solid-orange text-on-solid' : 'bg-surf-slate-800 text-fg-gray-muted border border-line-slate-700'
              }`}>{t('superDashboard.period' + p)}</button>
          ))}
          <button onClick={exportCSV}
            className="flex items-center gap-2 bg-surf-slate-700 hover:bg-surf-slate-600 text-fg-white px-3 py-1.5 rounded-lg text-sm ml-2">
            <Download size={14} /> {t('superRevenue.export')}
          </button>
        </div>
      </div>

      {exportError && (
        <div className="mb-6 px-4 py-3 bg-red-500/12 border border-line-red-700/90 rounded-xl text-fg-red text-sm">
          <span>{exportError}</span>
        </div>
      )}

      {exportTruncated && !exportError && (
        <div className="mb-6 px-4 py-3 bg-yellow-500/12 border border-yellow-700/60 rounded-xl text-fg-yellow text-sm">
          <span>{t('superRevenue.exportTruncated')}</span>
        </div>
      )}

      {!loading && error && (
        <div className="mb-6"><AdminErrorState onRetry={reload} /></div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {[
          { key: 'total', label: t('superRevenue.cardTotal'), value: stats?.totalRevenue, icon: DollarSign, fgClass: 'text-fg-orange-muted' },
          { key: 'subs', label: t('superRevenue.cardSubscriptions'), value: stats?.subscriptionRevenue, icon: TrendingUp, fgClass: 'text-fg-green-muted' },
          { key: 'fees', label: t('superRevenue.cardJobFees'), value: stats?.jobFeeRevenue, icon: DollarSign, fgClass: 'text-fg-blue-muted' },
          { key: 'refunds', label: t('superRevenue.cardRefunds'), value: stats?.refunds, icon: ArrowDownRight, fgClass: 'text-fg-red-muted' },
        ].map(card => (
          <div key={card.key} className="bg-surf-slate-800/50 border border-line-slate-700 rounded-xl p-5">
            <div className="flex items-center justify-between mb-2">
              <span className="text-fg-gray-muted text-sm">{card.label}</span>
              <card.icon size={18} className={card.fgClass} />
            </div>
            <p className="text-2xl font-bold text-fg-white">{loading ? '...' : fmt(card.value)}</p>
          </div>
        ))}
      </div>

      {stats?.growth !== undefined && (
        <div className="bg-surf-slate-800/50 border border-line-slate-700 rounded-xl p-5 mb-6">
          <div className="flex items-center gap-2">
            <span className="text-fg-gray-muted">{t('superRevenue.growthLabel')}</span>
            <span className={`flex items-center font-bold ${
              (stats.growth || 0) >= 0 ? 'text-fg-green-muted' : 'text-fg-red-muted'
            }`}>
              {(stats.growth || 0) >= 0 ? <ArrowUpRight size={18} /> : <ArrowDownRight size={18} />}
              {Math.abs(stats.growth || 0).toFixed(1)}%
            </span>
          </div>
        </div>
      )}

      <div className="bg-surf-slate-800/50 border border-line-slate-700 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-line-slate-700">
          <h2 className="text-fg-white font-medium">{t('superRevenue.recentTransactions')}</h2>
        </div>
        <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-line-slate-700">
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('superRevenue.colDate')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('superRevenue.colType')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('superRevenue.colUser')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('superRevenue.colAmount')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('superRevenue.colStatus')}</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5} className="text-center text-fg-gray-muted py-12">{t('superRevenue.loading')}</td></tr>
            ) : !error && transactions.length === 0 ? (
              <tr><td colSpan={5} className="text-center text-fg-gray-muted py-12">{t('superRevenue.empty')}</td></tr>
            ) : transactions.map(tx => (
              <tr key={tx._id} className="border-b border-line-slate-700/70 hover:bg-surf-slate-700/30">
                <td className="px-4 py-3 text-fg-gray-muted">{new Date(tx.createdAt).toLocaleDateString()}</td>
                <td className="px-4 py-3 text-fg-white capitalize">{t(`superRevenue.type.${tx.type}`, { defaultValue: String(tx.type || '').replace(/_/g, ' ') || 'N/A' })}</td>
                <td className="px-4 py-3 text-fg-gray">{tx.user?.name || tx.userEmail || 'N/A'}</td>
                <td className="px-4 py-3 text-fg-white">{fmt(tx.amount)}</td>
                <td className="px-4 py-3">
                  <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                    tx.status === 'completed' ? 'bg-green-500/20 text-fg-green-muted' :
                    tx.status === 'pending' ? 'bg-yellow-500/20 text-fg-yellow-muted' :
                    'bg-red-500/20 text-fg-red-muted'
                  }`}>{t(`superRevenue.status.${tx.status}`, { defaultValue: String(tx.status || '').replace(/_/g, ' ') || 'N/A' })}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  );
}
