import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollText, Download, Loader2, ChevronLeft, ChevronRight } from 'lucide-react';
import toast from 'react-hot-toast';
import adminApi from '../../../lib/adminApi';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';
import AuditLogFilter from '../../../components/AuditLogFilter';
import { adminDate } from '../../lib/formatters';

const PAGE_SIZE = 50;

const EMPTY_FILTERS = {
  admin_id: '',
  target_user_id: '',
  action_type: '',
  region_id: '',
  from_date: '',
  to_date: '',
};

function ts(d) {
  if (!d) return '-';
  return adminDate(d, {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit',
  });
}

function buildQuery(filters, page) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v) params.append(k, v);
  });
  params.append('limit',  PAGE_SIZE);
  params.append('offset', page * PAGE_SIZE);
  return params.toString();
}

export default function AuditLogUserActions() {
  const { t } = useTranslation();
  const [filters,   setFilters]   = useState(EMPTY_FILTERS);
  const [page,      setPage]      = useState(0);
  const [regions,   setRegions]   = useState([]);
  const [exporting, setExporting] = useState(false);

  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const qs = buildQuery(filters, page);
    const { data } = await adminApi.get(`/admin/super/audit-log/user-actions?${qs}`, { signal });
    return { logs: data.logs || [], total: data.total || 0 };
  }, [page, filters]);
  const logs = data?.logs || [];
  const total = data?.total || 0;

  const totalPages = useMemo(
    () => Math.max(1, Math.ceil(total / PAGE_SIZE)),
    [total]
  );

  // Load regions for filter dropdown (super admins only - silently fail otherwise)
  useEffect(() => {
    const controller = new AbortController();
    adminApi.get('/admin/super/regions', { signal: controller.signal })
      .then(({ data }) => setRegions(data.regions || []))
      .catch((err) => {
        if (err?.code !== 'ERR_CANCELED') setRegions([]);
      });
    return () => controller.abort();
  }, []);

  const handleFilterChange = (newFilters) => {
    setPage(0);
    setFilters(newFilters);
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const params = new URLSearchParams();
      Object.entries(filters).forEach(([k, v]) => v && params.append(k, v));
      const response = await adminApi.get(
        `/admin/super/audit-log/user-actions/export?${params.toString()}`,
        { responseType: 'blob' }
      );
      const url  = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `user-actions-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err.response?.data?.error || t('adminUserActionsAuditExportFailed'));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-6">
      <div className="flex items-start justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-md bg-orange-500/14 border border-orange-800">
            <ScrollText size={20} className="text-fg-orange-muted" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-fg-gray-strong">{t('adminUserActionsAuditTitle')}</h1>
            <p className="text-sm text-fg-gray dark:text-gray-400">
              {t('adminUserActionsAuditSubtitle')}
            </p>
          </div>
        </div>
        <button
          onClick={handleExport}
          disabled={exporting || logs.length === 0}
          className="inline-flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-fg-gray-strong disabled:opacity-85"
        >
          {exporting ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
          {t('adminLegal.audit.exportCsv')}
        </button>
      </div>

      <AuditLogFilter
        value={filters}
        onChange={handleFilterChange}
        regions={regions}
      />

      {error && (
        <div className="mb-4"><AdminErrorState onRetry={reload} /></div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-12 text-fg-gray dark:text-gray-400">
          <Loader2 size={20} className="animate-spin mr-2" />
          {t('common.loading')}
        </div>
      ) : error ? null : logs.length === 0 ? (
        <div className="text-center py-12 rounded-lg border border-dashed border-gray-200 dark:border-gray-800 text-fg-gray-muted">
          {t('adminUserActionsAuditEmpty')}
        </div>
      ) : (
        <div className="rounded-lg border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-950 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-white dark:bg-gray-900 text-xs uppercase text-fg-gray dark:text-gray-400">
                <tr>
                  <th className="text-left px-4 py-3">{t('adminUserActionsAuditColWhen')}</th>
                  <th className="text-left px-4 py-3">{t('adminUserActionsAuditColAdmin')}</th>
                  <th className="text-left px-4 py-3">{t('adminUserActionsAuditColTargetUser')}</th>
                  <th className="text-left px-4 py-3">{t('adminUserActionsAuditColAction')}</th>
                  <th className="text-left px-4 py-3">{t('adminUserActionsAuditColField')}</th>
                  <th className="text-left px-4 py-3">{t('adminUserActionsAuditColOldNew')}</th>
                  <th className="text-left px-4 py-3">{t('adminUserActionsAuditColRegion')}</th>
                  <th className="text-left px-4 py-3">{t('adminUserActionsAuditColNotified')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {logs.map(l => (
                  <tr key={l.id} className="hover:bg-white/40 dark:hover:bg-gray-900/40 align-top">
                    <td className="px-4 py-3 whitespace-nowrap text-gray-700 dark:text-gray-300">
                      {ts(l.created_at)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-fg-gray-strong">{l.admin_name || '-'}</div>
                      <div className="text-xs text-fg-gray-muted">{l.admin_email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-fg-gray-strong">{l.target_name || '-'}</div>
                      <div className="text-xs text-fg-gray-muted">{l.target_email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <span className="px-2 py-0.5 text-xs rounded-full bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 font-mono">
                        {l.action_type}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-700 dark:text-gray-300 font-mono text-xs">
                      {l.field_name || '-'}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <div className="text-fg-red line-through max-w-xs truncate">
                        {l.old_value ?? '-'}
                      </div>
                      <div className="text-fg-green max-w-xs truncate">
                        {l.new_value ?? '-'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-fg-gray dark:text-gray-400">
                      {l.region_name || (l.region_id ? `#${l.region_id}` : '-')}
                    </td>
                    <td className="px-4 py-3">
                      {l.user_notified ? (
                        <span className="px-2 py-0.5 text-xs rounded-full bg-surf-green-900 text-fg-green">
                          {t('common.yes')}
                        </span>
                      ) : (
                        <span className="text-xs text-fg-gray-muted">{t('common.no')}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-200 dark:border-gray-800 text-xs text-fg-gray dark:text-gray-400">
            <span>
              {t('adminUserActionsAuditShowing', { from: page * PAGE_SIZE + 1, to: Math.min((page + 1) * PAGE_SIZE, total), total })}
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPage(p => Math.max(0, p - 1))}
                disabled={page === 0}
                aria-label={t('common.previous')}
                className="p-1.5 rounded text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"
              >
                <ChevronLeft size={14} />
              </button>
              <span>
                {t('adminUserActionsAuditPage', { page: page + 1, totalPages })}
              </span>
              <button
                onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))}
                disabled={page >= totalPages - 1}
                aria-label={t('common.next')}
                className="p-1.5 rounded text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
