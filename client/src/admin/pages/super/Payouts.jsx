import { useState } from 'react';
import { DollarSign, Clock, CheckCircle, AlertTriangle, X } from 'lucide-react';
import AuditQueuePager from '../../lib/AuditQueuePager';
import adminApi from '../../../lib/adminApi';
import { useTranslation } from 'react-i18next';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';

const TABS = [
  { key: 'pending', labelKey: 'superPayouts.tabPending' },
  { key: 'processing', labelKey: 'superPayouts.tabProcessing' },
  { key: 'completed', labelKey: 'superPayouts.tabCompleted' },
  { key: 'failed', labelKey: 'superPayouts.tabFailed' },
];

// Per-row detail drawer for payout inspection.
function PayoutDrawer({ payout, fmt, onClose }) {
  const { t } = useTranslation();
  const requested = payout.created_at || payout.createdAt;
  const rows = [
    ['superPayouts.rowHelper', payout.helper_name || payout.helper?.name || payout.helperEmail || 'N/A'],
    ['superPayouts.rowAmount', fmt(payout.amount, payout.currency)],
    ['superPayouts.rowMethod', payout.method || 'N/A'],
    ['superPayouts.rowStatus', t(`superPayouts.status.${payout.status}`, { defaultValue: String(payout.status || 'N/A').replace(/_/g, ' ') })],
    ['superPayouts.rowRequested', requested ? new Date(requested).toLocaleString() : 'N/A'],
    ['superPayouts.rowFailureReason', payout.failure_reason || payout.failure_message || payout.error || 'N/A'],
    ['superPayouts.rowReference', payout.reference || payout.id || payout._id || 'N/A'],
  ];
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60" onClick={onClose}>
      <div
        className="bg-surf-slate-900 border-l border-line-slate-700 w-full max-w-md h-full overflow-y-auto p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-fg-white font-semibold text-lg">{t('superPayouts.drawerTitle')}</h2>
          <button onClick={onClose} aria-label={t('superPayouts.close')} className="text-fg-gray-muted hover:text-fg-gray">
            <X size={18} />
          </button>
        </div>
        <div className="space-y-2">
          {rows.map(([label, value]) => (
            <div key={label} className="flex items-start justify-between gap-4 py-2 border-b border-line-slate-800 text-sm">
              <span className="text-fg-gray-muted">{t(label)}</span>
              <span className="text-fg-white text-right break-words">{String(value)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Payouts() {
  const { t } = useTranslation();
  const [offset, setOffset] = useState(0);
  const [activeTab, setActiveTab] = useState('pending');
  const [selected, setSelected] = useState(null);

  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const { data } = await adminApi.get('/admin/payouts', {
      signal,
      params: { status: activeTab, page: offset / 25 + 1, limit: 25 },
    });
    return {
      total: Number(data.total || 0),
      payouts: data.payouts || [],
      // 2026-11-02 admin-ops audit item 16: stats arrive grouped per
      // currency (an array), never as one mixed-currency total.
      stats: Array.isArray(data.stats) ? data.stats : [],
      notice: data.message || '',
    };
  }, [activeTab, offset]);

  const payouts = data?.payouts || [];
  const statsByCurrency = data?.stats || [];
  const notice = data?.notice || '';

  const currencyCode = (row) => {
    const code = String(row?.currency || '').trim().toUpperCase();
    return /^[A-Z]{3}$/.test(code) ? code : '';
  };
  const fmt = (v, currency) => {
    const amount = Number(v);
    const safe = Number.isFinite(amount) ? amount : 0;
    const code = currencyCode({ currency });
    if (code) {
      try {
        return new Intl.NumberFormat(undefined, { style: 'currency', currency: code }).format(safe);
      } catch {
        // Fall through to the plain dollar format below.
      }
    }
    return `$${safe.toFixed(2)}`;
  };
  const fmtWithCode = (v, currency) => {
    const code = currencyCode({ currency });
    const formatted = fmt(v, currency);
    return code ? `${formatted} ${code}` : formatted;
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-2xl font-bold text-fg-white">{t('superPayouts.title')}</h1>
          <p className="text-fg-gray-muted text-sm">{t('superPayouts.subtitle')}</p>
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
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-surf-slate-800/50 border border-line-slate-700 rounded-xl p-4">
              <div className="flex items-center justify-between mb-1">
                <span className="text-fg-gray-muted text-sm">{t('superPayouts.statPending')}</span>
                <Clock size={16} className="text-fg-yellow-muted" />
              </div>
              <p className="text-xl font-bold text-fg-white">{fmt(group.pending, group.currency)}</p>
            </div>
            <div className="bg-surf-slate-800/50 border border-line-slate-700 rounded-xl p-4">
              <div className="flex items-center justify-between mb-1">
                <span className="text-fg-gray-muted text-sm">{t('superPayouts.statProcessing')}</span>
                <DollarSign size={16} className="text-fg-blue-muted" />
              </div>
              <p className="text-xl font-bold text-fg-white">{fmt(group.processing, group.currency)}</p>
            </div>
            <div className="bg-surf-slate-800/50 border border-line-slate-700 rounded-xl p-4">
              <div className="flex items-center justify-between mb-1">
                <span className="text-fg-gray-muted text-sm">{t('superPayouts.statCompleted')}</span>
                <CheckCircle size={16} className="text-fg-green-muted" />
              </div>
              <p className="text-xl font-bold text-fg-white">{fmt(group.completed, group.currency)}</p>
            </div>
            <div className="bg-surf-slate-800/50 border border-line-slate-700 rounded-xl p-4">
              <div className="flex items-center justify-between mb-1">
                <span className="text-fg-gray-muted text-sm">{t('superPayouts.statTotalPaid')}</span>
                <DollarSign size={16} className="text-fg-orange-muted" />
              </div>
              <p className="text-xl font-bold text-fg-white">{fmt(group.totalPaid, group.currency)}</p>
            </div>
          </div>
        </div>
      ))}

      <div className="flex gap-2 mb-6">
        {TABS.map(tab => (
          <button key={tab.key} onClick={() => { setActiveTab(tab.key); setOffset(0); }}
            className={`px-4 py-2 rounded-full text-sm font-medium capitalize transition-colors ${
              activeTab === tab.key
                ? 'bg-solid-orange text-on-solid'
                : 'bg-surf-slate-800 text-fg-gray-muted hover:text-fg-white border border-line-slate-700'
            }`}>{t(tab.labelKey)}</button>
        ))}
      </div>

      {!error && (
      <div className="bg-surf-slate-800/50 border border-line-slate-700 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-line-slate-700">
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('superPayouts.colHelper')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('superPayouts.colAmount')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('superPayouts.colMethod')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('superPayouts.colStatus')}</th>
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
                <td className="px-4 py-3 text-fg-white">{p.helper_name || p.helper?.name || p.helperEmail || 'N/A'}</td>
                <td className="px-4 py-3 text-fg-white font-medium">{fmtWithCode(p.amount, p.currency)}</td>
                <td className="px-4 py-3 text-fg-gray capitalize">{p.method || 'N/A'}</td>
                <td className="px-4 py-3">
                  <span className={`px-2 py-1 rounded-full text-xs font-medium ${
                    p.status === 'completed' ? 'bg-green-500/20 text-fg-green-muted' :
                    p.status === 'pending'   ? 'bg-yellow-500/20 text-fg-yellow-muted' :
                    p.status === 'processing'? 'bg-blue-500/20 text-fg-blue-muted' :
                    'bg-red-500/20 text-fg-red-muted'
                  }`}>{t(`superPayouts.status.${p.status}`, { defaultValue: String(p.status).replace(/_/g, ' ') })}</span>
                </td>
                <td className="px-4 py-3 text-fg-gray-muted">
                  {p.created_at || p.createdAt
                    ? new Date(p.created_at || p.createdAt).toLocaleDateString()
                    : 'N/A'}
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setSelected(p)}
                      className="text-xs text-fg-blue-muted hover:text-fg-blue font-medium"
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

      {selected && (
        <PayoutDrawer payout={selected} fmt={fmt} onClose={() => setSelected(null)} />
      )}
      <AuditQueuePager offset={offset} limit={25} total={data?.total || 0} busy={loading} onChange={setOffset} />
    </div>
  );
}
