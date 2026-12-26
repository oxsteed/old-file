import { useEffect, useState } from 'react';
import { RefreshCw, RotateCcw, ScrollText } from 'lucide-react';
import adminApi                from '../../../lib/adminApi';
import { useTranslation } from 'react-i18next';
import { adminDate } from '../../lib/formatters';

export default function AuditLog() {
  const { t } = useTranslation();
  const [log,     setLog]     = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [lastLoadedAt, setLastLoadedAt] = useState(null);
  const [page,    setPage]    = useState(1);
  const [filters, setFilters] = useState({
    action: '', target_type: ''
  });

  useEffect(() => {
    const fetch = async () => {
      setLoading(true);
      setError('');
      try {
        const { data } = await adminApi.get('/admin/audit-log', {
          params: { page, limit: 50, ...filters }
        });
        setLog(data.log || []);
        setLastLoadedAt(new Date());
      } catch (err) {
        console.error(err);
        setLog([]);
        setError(err.response?.data?.error || t('superAuditLog.errorLoad'));
      } finally {
        setLoading(false);
      }
    };
    fetch();
  }, [page, filters, retry]);

  const ACTION_COLORS = {
    user_banned:          'text-fg-red-muted',
    user_unbanned:        'text-fg-green-muted',
    user_verified:        'text-fg-blue-muted',
    user_role_changed:    'text-fg-purple-muted',
    job_cancel:           'text-fg-red-muted',
    job_flag:             'text-fg-yellow-muted',
    job_unflag:           'text-fg-gray dark:text-gray-400',
    manual_refund_issued: 'text-fg-orange-muted',
    setting_updated:      'text-fg-cyan-muted',
    feature_flag_toggled: 'text-fg-indigo-muted',
    data_exported:        'text-fg-pink-muted',
    report_dismiss:       'text-fg-gray dark:text-gray-400',
    report_warn_user:     'text-fg-yellow-muted',
    report_remove_content:'text-fg-red-muted',
    report_escalate:      'text-fg-orange-muted',
  };

  return (
    <div className="p-4 sm:p-8">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <div className="flex items-center gap-3">
            <div className="rounded-xl border border-line-orange-500/55 bg-orange-500/10 p-2">
              <ScrollText size={19} className="text-fg-orange-muted" />
            </div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('superAuditLog.title')}</h1>
          </div>
          <p className="text-fg-gray dark:text-gray-400 text-sm mt-1">
            {t('superAuditLog.subtitle')}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <button
            type="button"
            onClick={() => setRetry(value => value + 1)}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-100 dark:bg-gray-800 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-200 dark:hover:bg-gray-700 disabled:cursor-not-allowed disabled:opacity-85 transition"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            {t('common.refresh')}
          </button>
          {lastLoadedAt && !loading && (
            <span className="text-[11px] text-fg-gray">
              {t('superAuditLog.updatedAt', { defaultValue: 'Updated {{time}}', time: lastLoadedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) })}
            </span>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="flex gap-3 mb-6 flex-wrap">
        <input
          type="text"
          placeholder={t('superAuditLog.filterAction')}
          value={filters.action}
          onChange={e => { setPage(1); setFilters(f => ({ ...f, action: e.target.value })); }}
          className="px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500 w-52"
        />
        <select
          value={filters.target_type}
          onChange={e => { setPage(1); setFilters(f => ({ ...f, target_type: e.target.value })); }}
          className="px-3 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-sm text-gray-700 dark:text-gray-300 focus:outline-none focus:border-line-orange-500"
        >
          <option value="">{t('superAuditLog.allTypes')}</option>
          {[
            { value: 'user', labelKey: 'superAuditLog.typeUser' },
            { value: 'job', labelKey: 'superAuditLog.typeJob' },
            { value: 'payout', labelKey: 'superAuditLog.typePayout' },
            { value: 'setting', labelKey: 'superAuditLog.typeSetting' },
            { value: 'dispute', labelKey: 'superAuditLog.typeDispute' },
          ].map(opt => (
            <option key={opt.value} value={opt.value} className="capitalize">{t(opt.labelKey)}</option>
          ))}
        </select>
        {(filters.action || filters.target_type) && (
          <button
            type="button"
            onClick={() => { setPage(1); setFilters({ action: '', target_type: '' }); }}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-500 transition"
          >
            <RotateCcw size={14} />
            {t('superAuditLog.clearFilters')}
          </button>
        )}
      </div>

      {error && (
        <div className="flex items-center justify-between gap-3 mb-6 px-4 py-3 bg-red-500/12 border border-line-red-700/90 rounded-xl text-fg-red text-sm">
          <span>{error}</span>
          <button onClick={() => setRetry(value => value + 1)} className="px-3 py-1.5 rounded-lg bg-solid-red hover:bg-solid-red-hover text-on-solid text-xs font-semibold">
            {t('common.retry')}
          </button>
        </div>
      )}

      {/* Log table */}
      <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-2xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-300 dark:border-gray-700 text-fg-gray dark:text-gray-400 text-xs uppercase tracking-wider">
                <th className="px-4 py-3 text-left">{t('superAuditLog.colTimestamp')}</th>
                <th className="px-4 py-3 text-left">{t('superAuditLog.colAdmin')}</th>
                <th className="px-4 py-3 text-left">{t('superAuditLog.colAction')}</th>
                <th className="px-4 py-3 text-left">{t('superAuditLog.colTarget')}</th>
                <th className="px-4 py-3 text-left">{t('superAuditLog.colDescription')}</th>
                <th className="px-4 py-3 text-left">{t('superAuditLog.colIp')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-gray-700/80">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-fg-gray-muted">
                    {t('common.loading')}
                  </td>
                </tr>
              ) : log.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-fg-gray-muted">
                    {t('superAuditLog.empty')}
                  </td>
                </tr>
              ) : log.map(entry => (
                <tr key={entry.id}
                    className="hover:bg-gray-100/40 dark:hover:bg-gray-800/40 transition-colors group">
                  <td className="px-4 py-3 text-fg-gray dark:text-gray-400 text-xs whitespace-nowrap font-mono">
                    {adminDate(entry.created_at, {
                      month:  'short', day:    'numeric',
                      hour:   '2-digit', minute: '2-digit',
                      second: '2-digit'
                    })}
                  </td>
                  <td className="px-4 py-3">
                    <div>
                      <p className="text-gray-900 dark:text-white text-xs font-medium">
                        {entry.admin_name || t('superAuditLog.systemActor')}
                      </p>
                      <p className="text-fg-gray-muted text-xs">
                        {entry.admin_email || '-'}
                      </p>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`text-xs font-mono font-semibold ${
                      ACTION_COLORS[entry.action] || 'text-gray-700 dark:text-gray-300'
                    }`}>
                      {entry.action}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-fg-gray dark:text-gray-400">
                    {entry.target_type && (
                      <span className="capitalize">{entry.target_type}</span>
                    )}
                    {(entry.target_id || entry.target_key) && (
                      <p className="font-mono text-fg-gray text-xs truncate max-w-24">
                        {entry.target_key || `${String(entry.target_id).split('-')[0]}...`}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-fg-gray dark:text-gray-400 text-xs max-w-xs truncate">
                    {entry.description || '-'}
                  </td>
                  <td className="px-4 py-3 text-fg-gray text-xs font-mono">
                    {entry.ip_address || '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between px-4 py-3 border-t border-gray-300 dark:border-gray-700">
          <p className="text-xs text-fg-gray-muted">{t('superAuditLog.page', { page })}</p>
          <div className="flex gap-2">
            <button
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="px-3 py-1.5 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 text-xs rounded-lg disabled:opacity-85 hover:bg-surf-gray-600 transition"
            >
              {t('superAuditLog.prev')}
            </button>
            <button
              onClick={() => setPage(p => p + 1)}
              disabled={log.length < 50}
              className="px-3 py-1.5 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 text-xs rounded-lg disabled:opacity-85 hover:bg-surf-gray-600 transition"
            >
              {t('superAuditLog.next')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
