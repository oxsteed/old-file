import { useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { MoreVertical, Download, RefreshCw, Filter, Eye, RotateCcw, X, AlertTriangle } from 'lucide-react';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import LegalSubNav from '../components/LegalSubNav';
import ConfirmDialog from '../lib/ConfirmDialog';
import { SuggestDropdown } from '../../components/SuggestDropdown';
import '../lib/suggestDropdownAdmin.css';
import { LineChart, Line, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';

// Document type options (values stay stable for the API; only labels translate)
const DOCUMENT_TYPES = [
  { value: '', labelKey: 'adminLegalAcceptancesPage.docAll' },
  { value: 'contractor_agreement', labelKey: 'adminLegalAcceptancesPage.docContractorAgreement' },
  { value: 'dispute_resolution', labelKey: 'adminLegalAcceptancesPage.docDisputeResolution' },
  { value: 'account_termination', labelKey: 'adminLegalAcceptancesPage.docAccountTermination' },
  { value: 'privacy_policy', labelKey: 'adminLegalAcceptancesPage.docPrivacyPolicy' },
  { value: 'biometric_data', labelKey: 'adminLegalAcceptancesPage.docBiometricData' },
  { value: 'harassment_policy', labelKey: 'adminLegalAcceptancesPage.docHarassmentPolicy' },
  { value: 'background_check', labelKey: 'adminLegalAcceptancesPage.docBackgroundCheck' },
  { value: 'arbitration', labelKey: 'adminLegalAcceptancesPage.docArbitration' },
  { value: 'escrow_policy', labelKey: 'adminLegalAcceptancesPage.docEscrowPolicy' },
];

const SORT_OPTIONS = [
  { value: 'newest', labelKey: 'adminLegalAcceptancesPage.sortNewest' },
  { value: 'oldest', labelKey: 'adminLegalAcceptancesPage.sortOldest' },
  { value: 'name_asc', labelKey: 'adminLegalAcceptancesPage.sortNameAsc' },
];

// Compact page-number window: first, last, and a few pages around the current
// one, so a large result set cannot render hundreds of page buttons.
function pageWindow(current, total) {
  const pages = new Set([1, total]);
  for (let i = current - 2; i <= current + 2; i += 1) {
    if (i >= 1 && i <= total) pages.add(i);
  }
  const sorted = [...pages].sort((a, b) => a - b);
  const items = [];
  sorted.forEach((p, idx) => {
    if (idx > 0 && p - sorted[idx - 1] > 1) items.push('ellipsis');
    items.push(p);
  });
  return items;
}

// ─── Detail Modal ─────────────────────────────────────────────────────────────

function DetailModal({ acceptance, onClose }) {
  const { t } = useTranslation();
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl max-w-2xl w-full max-h-[90vh] overflow-auto">
        <div className="sticky top-0 bg-gray-100 dark:bg-gray-800 border-b border-gray-300 dark:border-gray-700 px-6 py-4 flex items-center justify-between">
          <h2 className="text-gray-900 dark:text-white font-bold">{t('adminLegalAcceptancesPage.modalTitle')}</h2>
          <button onClick={onClose} aria-label={t('common.aria.closeButton')} className="text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"><X size={16} /></button>
        </div>

        <div className="p-6 space-y-6">
          <div>
            <h3 className="text-gray-700 dark:text-gray-300 text-sm font-semibold mb-3">{t('adminLegalAcceptancesPage.userInfoTitle')}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-fg-gray-muted">{t('adminLegalAcceptancesPage.fieldName')}</p>
                <p className="text-gray-900 dark:text-white">{acceptance.user_name}</p>
              </div>
              <div>
                <p className="text-fg-gray-muted">{t('adminLegalAcceptancesPage.fieldEmail')}</p>
                <p className="text-gray-900 dark:text-white break-all">{acceptance.user_email}</p>
              </div>
              <div>
                <p className="text-fg-gray-muted">{t('adminLegalAcceptancesPage.fieldUserId')}</p>
                <p className="text-gray-700 dark:text-gray-300 font-mono text-xs">{acceptance.user_id}</p>
              </div>
            </div>
          </div>

          <div className="border-t border-gray-300 dark:border-gray-700 pt-4">
            <h3 className="text-gray-700 dark:text-gray-300 text-sm font-semibold mb-3">{t('adminLegalAcceptancesPage.docInfoTitle')}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-fg-gray-muted">{t('adminLegalAcceptancesPage.fieldDocType')}</p>
                <p className="text-gray-900 dark:text-white capitalize">{acceptance.document_type?.replace(/_/g, ' ')}</p>
              </div>
              <div>
                <p className="text-fg-gray-muted">{t('adminLegalAcceptancesPage.fieldVersion')}</p>
                <p className="text-gray-900 dark:text-white">{acceptance.document_version || t('adminLegalAcceptancesPage.notAvailable')}</p>
              </div>
            </div>
          </div>

          <div className="border-t border-gray-300 dark:border-gray-700 pt-4">
            <h3 className="text-gray-700 dark:text-gray-300 text-sm font-semibold mb-3">{t('adminLegalAcceptancesPage.signatureTitle')}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-fg-gray-muted">{t('adminLegalAcceptancesPage.fieldSignedName')}</p>
                <p className="text-gray-900 dark:text-white">{acceptance.signed_first_name} {acceptance.signed_last_name}</p>
              </div>
              <div>
                <p className="text-fg-gray-muted">{t('adminLegalAcceptancesPage.fieldAcceptedDate')}</p>
                <p className="text-gray-900 dark:text-white">{new Date(acceptance.created_at).toLocaleString()}</p>
              </div>
              <div>
                <p className="text-fg-gray-muted">{t('adminLegalAcceptancesPage.fieldIpAddress')}</p>
                <p className="text-gray-700 dark:text-gray-300 font-mono text-xs">{acceptance.ip_address}</p>
              </div>
            </div>
          </div>

          <div className="border-t border-gray-300 dark:border-gray-700 pt-4">
            <h3 className="text-gray-700 dark:text-gray-300 text-sm font-semibold mb-3">{t('adminLegalAcceptancesPage.userAgentTitle')}</h3>
            <p className="text-gray-700 dark:text-gray-300 text-xs font-mono bg-white dark:bg-gray-900 p-3 rounded border border-gray-300 dark:border-gray-700 overflow-auto max-h-24">
              {acceptance.user_agent}
            </p>
          </div>
        </div>

        <div className="sticky bottom-0 bg-gray-100 dark:bg-gray-800 border-t border-gray-300 dark:border-gray-700 px-6 py-4 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-900 dark:text-white rounded-lg transition"
          >
            {t('adminLegalAcceptancesPage.close')}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Action Menu ──────────────────────────────────────────────────────────────

function ActionMenu({ acceptance, onRevoke, revoking }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <div className="relative">
      <button
        onClick={() => setOpen(!open)}
        aria-label={t('adminA11y.moreActions')}
        className="p-1.5 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-lg transition"
      >
        <MoreVertical size={16} className="text-fg-gray dark:text-gray-400" />
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-48 bg-gray-200 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded-lg shadow-lg z-40 py-1">
          <button
            onClick={() => {
              onRevoke(acceptance.id);
              setOpen(false);
            }}
            disabled={revoking}
            className="w-full px-4 py-2 text-left text-sm text-fg-red-muted hover:bg-surf-gray-600 transition disabled:opacity-85"
          >
            {revoking ? t('adminLegalAcceptancesPage.revoking') : t('adminLegalAcceptancesPage.revokeAcceptance')}
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function AdminLegalAcceptancesPage() {
  const { t } = useTranslation();

  // Filter & pagination state
  const [documentType, setDocumentType] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);
  const [limit] = useState(50);
  const [selectedDetail, setSelectedDetail] = useState(null);

  // Action states
  const [revoking, setRevoking] = useState({});
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [exportError, setExportError] = useState('');

  const { data, error, loading, reload } = useAbortableFetch(async (signal) => {
    const res = await adminApi.get('/admin/legal/acceptances', {
      params: {
        documentType: documentType || undefined,
        search: search || undefined,
        sort,
        page,
        limit,
      },
      signal,
    });
    return {
      acceptances: res.data.acceptances || [],
      contactSearch:res.data.contact_search,
      totalCount: res.data.total || 0,
      stats: res.data.stats,
      chartData: res.data.trend || [],
      pieData: res.data.breakdown || [],
    };
  }, [documentType, search, sort, page, limit]);

  const acceptances = data?.acceptances ?? [];

  // Typeahead suggestions from the latest loaded acceptance rows.
  const acceptanceSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const acceptance of acceptances) {
      if (acceptance.id == null || seen.has(acceptance.id)) continue;
      seen.add(acceptance.id);
      items.push({
        id: acceptance.id, userId:acceptance.userId,
        title: acceptance.user_name || acceptance.user_email || String(acceptance.id),
        meta: acceptance.user_email || acceptance.document_type || undefined,
      });
    }
    return items;
  }, [acceptances]);
  const totalCount = data?.totalCount ?? 0;
  const stats = data?.stats ?? null;
  const chartData = data?.chartData ?? [];
  const pieData = data?.pieData ?? [];

  // Revocation is destructive: it goes through a confirmation dialog.
  // ConfirmDialog stays open and shows the error if the POST fails.
  const confirmRevoke = async () => {
    const acceptanceId = revokeTarget;
    setRevoking(prev => ({ ...prev, [acceptanceId]: true }));
    try {
      await adminApi.post(`/admin/legal/acceptances/${acceptanceId}/revoke`);
      reload();
    } finally {
      setRevoking(prev => ({ ...prev, [acceptanceId]: false }));
    }
  };

  const handleExportCSV = async () => {
    try {
      const res = await adminApi.get('/admin/legal/acceptances/export/csv', {
        params: { documentType, search, sort },
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `legal-acceptances-${new Date().toISOString().split('T')[0]}.csv`;
      link.click();
    } catch (err) {
      setExportError(t('adminLegalAcceptancesPage.exportError'));
    }
  };

  const COLORS = ['#10b981', '#f59e0b', '#ef4444', '#3b82f6', '#8b5cf6', '#ec4899'];
  const pages = Math.max(1, Math.ceil(totalCount / limit));

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <LegalSubNav />
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-gray-900 dark:text-white font-bold text-3xl mb-2">{t('adminLegalAcceptancesPage.pageTitle')}</h1>
          <p className="text-fg-gray dark:text-gray-400 text-sm">{t('adminLegalAcceptancesPage.pageSubtitle')}</p>
        </div>
        <button
          onClick={reload}
          disabled={loading}
          aria-label={t('common.refresh')}
          className="p-2.5 bg-gray-200 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 text-fg-gray dark:text-gray-400 rounded-lg hover:text-gray-900 dark:hover:text-white transition disabled:opacity-85"
        >
          <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {/* Error Alert */}
      {error && (
        <AdminErrorState onRetry={reload} />
      )}
      {exportError && (
        <div className="bg-red-500/20 border border-line-red-500/85 text-fg-red px-4 py-3 rounded-lg text-sm flex items-start gap-2">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          <span>{exportError}</span>
        </div>
      )}

      {/* Stats Bar */}
      {stats && (
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl p-6">
            <p className="text-fg-gray dark:text-gray-400 text-sm mb-2">{t('adminLegalAcceptancesPage.statTotal')}</p>
            <p className="text-gray-900 dark:text-white text-3xl font-bold">{stats.total_acceptances}</p>
            <p className="text-fg-gray-muted text-xs mt-2">{t('adminLegalAcceptancesPage.statTotalHint')}</p>
          </div>

          <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl p-6">
            <p className="text-fg-gray dark:text-gray-400 text-sm mb-2">{t('adminLegalAcceptancesPage.statUniqueUsers')}</p>
            <p className="text-gray-900 dark:text-white text-3xl font-bold">{stats.unique_users}</p>
            <p className="text-fg-gray-muted text-xs mt-2">{t('adminLegalAcceptancesPage.statUniqueUsersHint')}</p>
          </div>

          <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl p-6">
            <p className="text-fg-gray dark:text-gray-400 text-sm mb-2">{t('adminLegalAcceptancesPage.statThisMonth')}</p>
            <p className="text-gray-900 dark:text-white text-3xl font-bold">{stats.this_month}</p>
            <p className="text-fg-gray-muted text-xs mt-2">{t('adminLegalAcceptancesPage.statThisMonthHint')}</p>
          </div>

          <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl p-6">
            <p className="text-fg-gray dark:text-gray-400 text-sm mb-2">{t('adminLegalAcceptancesPage.statAcceptanceRate')}</p>
            <p className="text-gray-900 dark:text-white text-3xl font-bold">{stats.acceptance_rate}%</p>
            <p className="text-fg-gray-muted text-xs mt-2">{t('adminLegalAcceptancesPage.statAcceptanceRateHint')}</p>
          </div>
        </div>
      )}

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Trend Chart */}
        {chartData.length > 0 && (
          <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl p-6">
            <h3 className="text-gray-900 dark:text-white font-semibold mb-4">{t('adminLegalAcceptancesPage.trendTitle')}</h3>
            <ResponsiveContainer width="100%" height={250}>
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#374151" />
                <XAxis dataKey="date" stroke="#9ca3af" style={{ fontSize: '12px' }} />
                <YAxis stroke="#9ca3af" style={{ fontSize: '12px' }} />
                <Tooltip contentStyle={{ backgroundColor: '#1f2937', border: '1px solid #374151' }} />
                <Legend />
                <Line type="monotone" dataKey="count" stroke="#f97316" strokeWidth={2} name={t('adminLegalAcceptancesPage.trendSeriesName')} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}

        {/* Breakdown Pie Chart */}
        {pieData.length > 0 && (
          <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl p-6">
            <h3 className="text-gray-900 dark:text-white font-semibold mb-4">{t('adminLegalAcceptancesPage.breakdownTitle')}</h3>
            <ResponsiveContainer width="100%" height={250}>
              <PieChart>
                <Pie
                  data={pieData}
                  cx="50%"
                  cy="50%"
                  labelLine={false}
                  label={({ name, value }) => `${name}: ${value}`}
                  outerRadius={80}
                  fill="#8884d8"
                  dataKey="value"
                >
                  {pieData.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ backgroundColor: '#1f2937', border: '1px solid #374151' }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {/* Filters & Export */}
      <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl p-4 space-y-4">
        <div className="flex items-center gap-2 mb-3">
          <Filter size={16} className="text-fg-gray dark:text-gray-400" />
          <span className="text-gray-700 dark:text-gray-300 font-semibold">{t('adminLegalAcceptancesPage.filtersTitle')}</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {/* Document Type Filter */}
          <div>
            <label className="block text-fg-gray dark:text-gray-400 text-sm mb-2">{t('adminLegalAcceptancesPage.docTypeLabel')}</label>
            <select
              value={documentType}
              onChange={(e) => {
                setDocumentType(e.target.value);
                setPage(1);
              }}
              className="w-full px-3 py-2 bg-gray-200 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white rounded-lg text-sm focus:outline-none focus:border-line-orange-500"
            >
              {DOCUMENT_TYPES.map(opt => (
                <option key={opt.value} value={opt.value}>{t(opt.labelKey)}</option>
              ))}
            </select>
          </div>

          {/* Search Input */}
          <div className="md:col-span-2">
            <label className="block text-fg-gray dark:text-gray-400 text-sm mb-2">{t('adminLegalAcceptancesPage.searchLabel')}</label>
            <SuggestDropdown
              id="legal-acceptances-search"
              items={acceptanceSuggestItems}
              value={search}
              onQueryChange={(q) => { setSearch(q); setPage(1); }}
              onSelect={(item) => { setSearch(data?.contactSearch?.mode==='exact_email'?(item.userId||item.title||''):(item.title||'')); setPage(1); }}
              recentsKey="oxsteed_admin_legal_acceptances_search_recents"
              placeholder={t(data?.contactSearch?.mode==='exact_email'?'adminMessages.exactContactSearchPlaceholder':'adminLegalAcceptancesPage.searchPlaceholder')}
              ariaLabel={t(data?.contactSearch?.mode==='exact_email'?'adminMessages.exactContactSearchPlaceholder':'adminLegalAcceptancesPage.searchPlaceholder')}
              className="sd-admin-dark"
            />
          </div>

          {/* Sort */}
          <div>
            <label className="block text-fg-gray dark:text-gray-400 text-sm mb-2">{t('adminLegalAcceptancesPage.sortLabel')}</label>
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(1);
              }}
              className="w-full px-3 py-2 bg-gray-200 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white rounded-lg text-sm focus:outline-none focus:border-line-orange-500"
            >
              {SORT_OPTIONS.map(opt => (
                <option key={opt.value} value={opt.value}>{t(opt.labelKey)}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex gap-2 pt-2">
          <button
            onClick={handleExportCSV}
            className="flex items-center gap-2 px-4 py-2 bg-solid-blue hover:bg-solid-blue-hover text-on-solid rounded-lg text-sm transition"
          >
            <Download size={16} />
            {t('adminLegalAcceptancesPage.exportCsv')}
          </button>
        </div>
      </div>

      {/* Table */}
      <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-white dark:bg-gray-900 border-b border-gray-300 dark:border-gray-700">
              <tr>
                <th className="px-6 py-4 text-left text-fg-gray dark:text-gray-400 font-semibold">{t('adminLegalAcceptancesPage.thUser')}</th>
                <th className="px-6 py-4 text-left text-fg-gray dark:text-gray-400 font-semibold">{t('adminLegalAcceptancesPage.thDocType')}</th>
                <th className="px-6 py-4 text-left text-fg-gray dark:text-gray-400 font-semibold">{t('adminLegalAcceptancesPage.thVersion')}</th>
                <th className="px-6 py-4 text-left text-fg-gray dark:text-gray-400 font-semibold">{t('adminLegalAcceptancesPage.thAcceptedDate')}</th>
                <th className="px-6 py-4 text-left text-fg-gray dark:text-gray-400 font-semibold">{t('adminLegalAcceptancesPage.thIpAddress')}</th>
                <th className="px-6 py-4 text-center text-fg-gray dark:text-gray-400 font-semibold">{t('adminLegalAcceptancesPage.thActions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
              {loading && acceptances.length === 0 ? (
                <tr>
                  <td colSpan="6" className="px-6 py-12 text-center">
                    <div className="flex justify-center">
                      <div className="animate-spin w-6 h-6 border-2 border-line-orange-500 border-t-transparent rounded-full" />
                    </div>
                  </td>
                </tr>
              ) : error ? null : acceptances.length === 0 ? (
                <tr>
                  <td colSpan="6" className="px-6 py-12 text-center text-fg-gray dark:text-gray-400">
                    {t('adminLegalAcceptancesPage.emptyState')}
                  </td>
                </tr>
              ) : (
                acceptances.map(acceptance => (
                  <tr key={acceptance.id} className="hover:bg-gray-200/50 dark:hover:bg-gray-700/50 transition">
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-full bg-solid-orange flex items-center justify-center text-on-solid text-xs font-bold flex-shrink-0">
                          {acceptance.user_name?.charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <p className="text-gray-900 dark:text-white font-medium">{acceptance.user_name}</p>
                          <p className="text-fg-gray dark:text-gray-400 text-xs">{acceptance.user_email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 text-gray-700 dark:text-gray-300 capitalize">
                      {acceptance.document_type?.replace(/_/g, ' ')}
                    </td>
                    <td className="px-6 py-4 text-gray-700 dark:text-gray-300">
                      {acceptance.document_version || t('adminLegalAcceptancesPage.notAvailable')}
                    </td>
                    <td className="px-6 py-4 text-gray-700 dark:text-gray-300 text-xs">
                      {new Date(acceptance.created_at).toLocaleString()}
                    </td>
                    <td className="px-6 py-4 text-fg-gray dark:text-gray-400 text-xs font-mono">
                      {acceptance.ip_address}
                    </td>
                    <td className="px-6 py-4 text-center space-x-2">
                      <button
                        onClick={() => setSelectedDetail(acceptance)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-700 dark:text-gray-300 rounded text-xs transition"
                      >
                        <Eye size={14} />
                        {t('adminLegalAcceptancesPage.view')}
                      </button>
                      <ActionMenu
                        acceptance={acceptance}
                        onRevoke={(id) => setRevokeTarget(id)}
                        revoking={revoking[acceptance.id]}
                      />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="bg-white dark:bg-gray-900 border-t border-gray-300 dark:border-gray-700 px-6 py-4 flex items-center justify-between">
          <p className="text-fg-gray dark:text-gray-400 text-sm">
            {t('adminLegalAcceptancesPage.pagination', {
              from: (page - 1) * limit + 1,
              to: Math.min(page * limit, totalCount),
              total: totalCount,
            })}
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page === 1}
              className="px-3 py-1 bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-700 dark:text-gray-300 rounded text-sm transition disabled:opacity-85 disabled:cursor-not-allowed"
            >
              {t('adminLegalAcceptancesPage.previous')}
            </button>
            <div className="flex items-center gap-2">
              {pageWindow(page, pages).map((p, idx) => p === 'ellipsis' ? (
                <span key={`ellipsis-${idx}`} className="text-fg-gray-muted text-sm">…</span>
              ) : (
                <button
                  key={p}
                  onClick={() => setPage(p)}
                  className={`w-8 h-8 rounded text-sm transition ${
                    p === page
                      ? 'bg-solid-orange text-on-solid'
                      : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-surf-gray-600'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
            <button
              onClick={() => setPage(p => Math.min(pages, p + 1))}
              disabled={page === pages}
              className="px-3 py-1 bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-700 dark:text-gray-300 rounded text-sm transition disabled:opacity-85 disabled:cursor-not-allowed"
            >
              {t('adminLegalAcceptancesPage.next')}
            </button>
          </div>
        </div>
      </div>

      {/* Detail Modal */}
      {selectedDetail && (
        <DetailModal
          acceptance={selectedDetail}
          onClose={() => setSelectedDetail(null)}
        />
      )}

      <ConfirmDialog
        open={!!revokeTarget}
        danger
        title={t('adminLegalAcceptances.confirmRevokeTitle')}
        message={t('adminOpsAudit.recordOnlyRevocation')}
        onConfirm={confirmRevoke}
        onClose={() => setRevokeTarget(null)}
      />
    </div>
  );
}
