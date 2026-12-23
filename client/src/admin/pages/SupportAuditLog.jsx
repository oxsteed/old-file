import { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import toast from 'react-hot-toast';
import {
  History, Download, RefreshCw, Filter, Calendar, User, FileText, Trash2,
} from 'lucide-react';
import SupportSubNav from '../components/SupportSubNav';
import { SuggestDropdown } from '../../components/SuggestDropdown';
import '../lib/suggestDropdownAdmin.css';

// Audit Log Entry
function AuditLogEntry({ entry }) {
  const { t } = useTranslation();
  const getActionColor = (action) => {
    if (action.includes('create') || action.includes('add')) return 'text-fg-green-muted bg-green-500/11';
    if (action.includes('delete') || action.includes('remove')) return 'text-fg-red-muted bg-red-500/11';
    if (action.includes('update') || action.includes('modify')) return 'text-fg-yellow-muted bg-yellow-500/11';
    if (action.includes('login') || action.includes('access')) return 'text-fg-blue-muted bg-blue-500/11';
    return 'text-fg-gray dark:text-gray-400 bg-veil/20 dark:bg-gray-900/20';
  };

  return (
    <div className="bg-gray-200 dark:bg-gray-700 rounded-lg p-4 hover:bg-gray-200/80 dark:hover:bg-gray-700/80 transition">
      <div className="flex items-start justify-between mb-2">
        <div className="flex items-start gap-3 flex-1">
          <div className="w-10 h-10 rounded-full bg-surf-gray-600 flex items-center justify-center text-gray-900 dark:text-white text-sm">
            {entry.user_name?.[0] || '?'}
          </div>
          <div className="flex-1">
            <p className="text-gray-900 dark:text-white font-medium">{entry.user_name || t('adminSupportAuditLog.systemFallback')}</p>
            <p className="text-fg-gray dark:text-gray-400 text-sm">{entry.email || t('adminSupportAuditLog.systemEmailFallback', { defaultValue: 'system@oxsteed.com' })}</p>
          </div>
        </div>
        <span className={`px-3 py-1 rounded-full text-xs font-semibold ${getActionColor(entry.action)}`}>
          {entry.action}
        </span>
      </div>

      <p className="text-gray-700 dark:text-gray-200 text-sm mb-2">{entry.description}</p>

      {entry.changes && Object.keys(entry.changes).length > 0 && (
        <div className="bg-surf-gray-600/30 rounded p-2 mb-2 text-xs space-y-1">
          {Object.entries(entry.changes).map(([key, value]) => (
            <div key={key} className="text-gray-700 dark:text-gray-300">
              <span className="text-fg-gray dark:text-gray-400 font-semibold">{key}:</span> {JSON.stringify(value)}
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between text-xs text-fg-gray-muted pt-2 border-t border-gray-300 dark:border-gray-600">
        <span>{new Date(entry.created_at).toLocaleString()}</span>
        {entry.ip_address && <span>{entry.ip_address}</span>}
      </div>
    </div>
  );
}

// Filter Panel
function FilterPanel({ filters, onFilterChange, searchSuggestItems = [] }) {
  const { t } = useTranslation();
  return (
    <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl p-4 mb-6 space-y-4">
      <h3 className="text-gray-900 dark:text-white font-semibold flex items-center gap-2">
        <Filter size={16} />
        {t('adminSupportAuditLog.filtersTitle')}
      </h3>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div>
          <label className="block text-fg-gray dark:text-gray-400 text-sm mb-2">{t('adminSupportAuditLog.fieldSearch')}</label>
          <SuggestDropdown
            id="support-audit-log-search"
            items={searchSuggestItems}
            value={filters.search}
            onQueryChange={(q) => onFilterChange({ ...filters, search: q })}
            onSelect={(item) => onFilterChange({ ...filters, search: item.title || '' })}
            recentsKey="oxsteed_admin_support_audit_log_search_recents"
            placeholder={t('adminSupportAuditLog.placeholderSearch')}
            ariaLabel={t('adminSupportAuditLog.placeholderSearch')}
            className="sd-admin-dark"
          />
        </div>

        <div>
          <label className="block text-fg-gray dark:text-gray-400 text-sm mb-2">{t('adminSupportAuditLog.fieldActionType')}</label>
          <select
            value={filters.action}
            onChange={e => onFilterChange({ ...filters, action: e.target.value })}
            className="w-full px-4 py-2 bg-gray-200 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg text-gray-900 dark:text-white text-sm focus:outline-none focus:border-line-orange-500"
          >
            <option value="">{t('adminSupportAuditLog.allActionsOption')}</option>
            <option value="create">{t('adminSupportAuditLog.actionCreate')}</option>
            <option value="update">{t('adminSupportAuditLog.actionUpdate')}</option>
            <option value="delete">{t('adminSupportAuditLog.actionDelete')}</option>
            <option value="login">{t('adminSupportAuditLog.actionLogin')}</option>
            <option value="export">{t('adminSupportAuditLog.actionExport')}</option>
          </select>
        </div>

        <div>
          <label className="block text-fg-gray dark:text-gray-400 text-sm mb-2">{t('adminSupportAuditLog.fieldDateRange')}</label>
          <select
            value={filters.dateRange}
            onChange={e => onFilterChange({ ...filters, dateRange: e.target.value })}
            className="w-full px-4 py-2 bg-gray-200 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg text-gray-900 dark:text-white text-sm focus:outline-none focus:border-line-orange-500"
          >
            <option value="7d">{t('adminSupportAuditLog.range7d')}</option>
            <option value="30d">{t('adminSupportAuditLog.range30d')}</option>
            <option value="90d">{t('adminSupportAuditLog.range90d')}</option>
            <option value="all">{t('adminSupportAuditLog.rangeAll')}</option>
          </select>
        </div>

        <div className="flex items-end gap-2">
          <button
            onClick={() => onFilterChange({ search: '', action: '', dateRange: '7d' })}
            className="flex-1 px-4 py-2 bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-700 dark:text-gray-300 rounded-lg text-sm transition"
          >
            {t('adminSupportAuditLog.clearFiltersButton')}
          </button>
        </div>
      </div>
    </div>
  );
}

// Main Audit Log
export default function SupportAuditLog() {
  const { t } = useTranslation();
  const { businessId } = useParams();
  const [logs, setLogs] = useState([]);

  // Typeahead suggestions from the latest loaded audit-log rows.
  const auditLogSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const entry of logs) {
      const key = entry.id ?? `${entry.user_name || ''}|${entry.action || ''}|${entry.created_at || ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        id: key,
        title: entry.user_name || entry.email || entry.action || String(key),
        meta: entry.action || undefined,
      });
    }
    return items;
  }, [logs]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({
    search: '',
    action: '',
    dateRange: '7d',
  });
  const [stats, setStats] = useState({
    total_entries: 0,
    users_active: 0,
    actions_today: 0,
    last_entry: null,
  });

  const loadLogs = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.get('/support/audit/logs', {
        params: {
          business_id: businessId,
          ...filters,
        },
      });
      setLogs(res.data.logs || []);
      setStats(res.data.stats || {});
    } catch (err) {
      console.error('Failed to load audit logs:', err);
    }
    setLoading(false);
  }, [businessId, filters]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const handleExport = async () => {
    try {
      const response = await adminApi.get('/support/audit/export', {
        params: {
          business_id: businessId,
          ...filters,
          format: 'csv',
        },
        responseType: 'blob',
      });

      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `audit-log-${new Date().toISOString()}.csv`);
      document.body.appendChild(link);
      link.click();
      link.parentNode.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Failed to export logs:', err);
      toast.error(err?.response?.data?.error || t('adminSupportAuditLog.exportFailed', { defaultValue: 'Failed to export the audit log.' }));
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <SupportSubNav />
      {/* Header */}
      <div className="flex items-start justify-between mb-8">
        <div>
          <h1 className="text-gray-900 dark:text-white font-bold text-3xl mb-2 flex items-center gap-2">
            <History size={28} className="text-fg-orange-muted" />
            {t('adminSupportAuditLog.title')}
          </h1>
          <p className="text-fg-gray dark:text-gray-400 text-sm">{t('adminSupportAuditLog.subtitle')}</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={loadLogs}
            disabled={loading}
            className="p-2.5 bg-gray-200 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 text-fg-gray dark:text-gray-400 rounded-lg hover:text-gray-900 dark:hover:text-white transition disabled:opacity-85"
          >
            <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
          </button>
          <button
            onClick={handleExport}
            className="flex items-center gap-2 px-4 py-2.5 bg-solid-orange hover:bg-solid-orange-hover text-on-solid rounded-lg transition font-medium"
          >
            <Download size={16} />
            {t('adminSupportAuditLog.exportCsvButton')}
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-5 mb-8">
        <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl p-6">
          <p className="text-fg-gray dark:text-gray-400 text-sm mb-2">{t('adminSupportAuditLog.statsTotalEntries')}</p>
          <p className="text-gray-900 dark:text-white text-3xl font-bold">{stats.total_entries || 0}</p>
          <p className="text-fg-gray-muted text-xs mt-2">{t('adminSupportAuditLog.lifetimeCaption')}</p>
        </div>

        <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl p-6">
          <p className="text-fg-gray dark:text-gray-400 text-sm mb-2 flex items-center gap-2">
            <User size={14} />
            {t('adminSupportAuditLog.statsActiveUsers')}
          </p>
          <p className="text-gray-900 dark:text-white text-3xl font-bold">{stats.users_active || 0}</p>
          <p className="text-fg-gray-muted text-xs mt-2">{t('adminSupportAuditLog.thisPeriodCaption')}</p>
        </div>

        <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl p-6">
          <p className="text-fg-gray dark:text-gray-400 text-sm mb-2 flex items-center gap-2">
            <FileText size={14} />
            {t('adminSupportAuditLog.statsActionsToday')}
          </p>
          <p className="text-gray-900 dark:text-white text-3xl font-bold">{stats.actions_today || 0}</p>
          <p className="text-fg-gray-muted text-xs mt-2">{t('adminSupportAuditLog.last24HoursCaption')}</p>
        </div>

        <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl p-6">
          <p className="text-fg-gray dark:text-gray-400 text-sm mb-2">{t('adminSupportAuditLog.statsLastEntry')}</p>
          <p className="text-gray-900 dark:text-white font-semibold">
            {stats.last_entry ? new Date(stats.last_entry).toLocaleTimeString() : '–'}
          </p>
          <p className="text-fg-gray-muted text-xs mt-2">{t('adminSupportAuditLog.mostRecentCaption')}</p>
        </div>
      </div>

      {/* Filters */}
      <FilterPanel filters={filters} onFilterChange={setFilters} searchSuggestItems={auditLogSuggestItems} />

      {/* Logs List */}
      <div>
        <h2 className="text-gray-900 dark:text-white font-bold text-xl mb-4 flex items-center gap-2">
          <Calendar size={20} className="text-fg-orange-muted" />
          {t('adminSupportAuditLog.timelineTitle')}
        </h2>

        {loading ? (
          <div className="flex items-center justify-center py-12">
            <div className="animate-spin w-8 h-8 border-4 border-line-orange-500 border-t-transparent rounded-full" />
          </div>
        ) : logs.length === 0 ? (
          <div className="text-center py-12 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl">
            <FileText size={40} className="mx-auto mb-3 text-fg-gray" />
            <p className="text-fg-gray dark:text-gray-400">{t('adminSupportAuditLog.emptyState')}</p>
          </div>
        ) : (
          <div className="space-y-3">
            {logs.map((entry, idx) => (
              <AuditLogEntry key={idx} entry={entry} />
            ))}
          </div>
        )}
      </div>

      {/* Compliance Info */}
      <div className="bg-blue-500/11 border border-blue-700 rounded-xl p-6 mt-8">
        <h3 className="text-fg-blue-muted font-bold mb-2">{t('adminSupportAuditLog.complianceTitle')}</h3>
        <p className="text-gray-700 dark:text-gray-300 text-sm">
          {t('adminSupportAuditLog.complianceText')}
        </p>
      </div>
    </div>
  );
}
