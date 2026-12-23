import { useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Wrench, ToggleLeft, ToggleRight, X } from 'lucide-react';
import toast from 'react-hot-toast';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import { SuggestDropdown } from '../../components/SuggestDropdown';
import '../lib/suggestDropdownAdmin.css';

const AVAIL_FILTER_VALUES = ['', 'available', 'hidden'];

// ─── reason modal ─────────────────────────────────────────────────────────────

function ReasonModal({ tool, onConfirm, onClose, loading }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [error,  setError]  = useState('');

  const handle = () => {
    if (!reason.trim()) { setError(t('adminToolRentalModeration.reasonRequired')); return; }
    onConfirm(reason.trim());
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={() => !loading && onClose()}
    >
      <div
        className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-2xl p-6 w-full max-w-md shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-4">
          <div>
            <h3 className="font-bold text-gray-900 dark:text-white text-base">
              {tool.is_available ? t('adminToolRentalModeration.modalTitleHide') : t('adminToolRentalModeration.modalTitleShow')}
            </h3>
            <p className="text-fg-gray dark:text-gray-400 text-sm mt-0.5 truncate max-w-xs">{tool.name}</p>
          </div>
          <button onClick={onClose} disabled={loading} className="text-fg-gray-muted hover:text-gray-900 dark:hover:text-white transition p-1">
            <X size={16} />
          </button>
        </div>

        <div className="mb-4">
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1.5">
            {t('adminToolRentalModeration.reasonLabel')} <span className="text-fg-red-muted">*</span>
          </label>
          <textarea
            rows={3}
            value={reason}
            onChange={e => { setReason(e.target.value); setError(''); }}
            placeholder={t('adminToolRentalModeration.reasonPlaceholder')}
            className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-white text-sm p-2.5 placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none resize-none"
          />
          {error && <p className="text-fg-red-muted text-xs mt-1">{error}</p>}
        </div>

        <div className="flex gap-3">
          <button
            onClick={onClose}
            disabled={loading}
            className="flex-1 px-4 py-2 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-sm font-medium hover:bg-gray-200 dark:hover:bg-gray-700 transition disabled:opacity-85"
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={handle}
            disabled={loading || !reason.trim()}
            className={`flex-1 px-4 py-2 rounded-lg text-sm font-semibold transition disabled:opacity-85 disabled:cursor-not-allowed text-on-solid
                        ${tool.is_available
                          ? 'bg-solid-red hover:bg-solid-red-hover'
                          : 'bg-solid-green hover:bg-solid-green-hover'}`}
          >
            {loading ? t('adminToolRentalModeration.saving') : tool.is_available ? t('adminToolRentalModeration.hideListingBtn') : t('adminToolRentalModeration.showListingBtn')}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── main page ────────────────────────────────────────────────────────────────

export default function ToolRentalModeration() {
  const { t } = useTranslation();
  const [search,     setSearch]     = useState('');
  const [availFilter, setAvailFilter] = useState('');
  const [page,       setPage]       = useState(1);

  const [toggling,   setToggling]   = useState(null);
  const [actionBusy, setActionBusy] = useState(false);

  // ─── Wave 3 (589, D-572): rental escalation queue ─────────────────────
  // The party thread + admin endpoints existed server-side with no client
  // caller; this section is the admin leg. Listings stay above; the queue
  // defaults to open escalations.
  const [escFilter, setEscFilter] = useState('open');
  const [selectedEscId, setSelectedEscId] = useState(null);
  const [escDetail, setEscDetail] = useState(null);
  const [escDetailLoading, setEscDetailLoading] = useState(false);
  const [escReply, setEscReply] = useState('');
  const [escBusy, setEscBusy] = useState(false);

  // ─── Checkpoint 6 (B5, D-617/D-618): admin safety-doc view ─────────────
  // Read-only: the admin safety-docs endpoint has no delete; deletion stays
  // the owner's action. The row button shows the per-listing count from
  // listToolRentals so the admin sees which listings carry documents.
  const [selectedSafetyTool, setSelectedSafetyTool] = useState(null);
  const [safetyDocs, setSafetyDocs] = useState([]);
  const [safetyDocsLoading, setSafetyDocsLoading] = useState(false);
  const [safetyDocsError, setSafetyDocsError] = useState(null);

  const { data: escData, loading: escLoading, error: escError, reload: reloadEscalations } = useAbortableFetch(async (signal) => {
    const params = {};
    if (escFilter) params.status = escFilter;
    const { data: res } = await adminApi.get('/tool-rentals/admin/escalations', { params, signal });
    return { escalations: res.escalations || [] };
  }, [escFilter]);
  const escalations = escData?.escalations || [];

  const loadEscalationDetail = async (id) => {
    setSelectedEscId(id);
    setEscDetailLoading(true);
    try {
      const { data: res } = await adminApi.get(`/tool-rentals/admin/escalations/${id}`);
      setEscDetail(res.escalation || null);
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminToolRentalModeration.escalationLoadFailedMessage'));
      setEscDetail(null);
    } finally {
      setEscDetailLoading(false);
    }
  };

  const handleEscalationReply = async () => {
    if (!escReply.trim() || !selectedEscId) return;
    setEscBusy(true);
    try {
      await adminApi.post(`/tool-rentals/admin/escalations/${selectedEscId}/messages`, { message: escReply.trim() });
      setEscReply('');
      await loadEscalationDetail(selectedEscId);
      reloadEscalations();
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminToolRentalModeration.actionFailed'));
    } finally {
      setEscBusy(false);
    }
  };

  const handleEscalationStatus = async (status) => {
    if (!selectedEscId) return;
    setEscBusy(true);
    try {
      // G11R-B8: resolving sends the reply text as the resolution
      // note the parties read before they ack or dispute.
      const payload = status === 'resolved' ? { status, resolution_message: escReply.trim() } : { status };
      const { data: res } = await adminApi.post(`/tool-rentals/admin/escalations/${selectedEscId}/status`, payload);
      if (status === 'resolved') setEscReply('');
      setEscDetail(res.escalation || null);
      toast.success(t('adminToolRentalModeration.updated'));
      reloadEscalations();
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminToolRentalModeration.actionFailed'));
    } finally {
      setEscBusy(false);
    }
  };

  const loadSafetyDocs = async (tool) => {
    setSelectedSafetyTool(tool);
    setSafetyDocsLoading(true);
    setSafetyDocsError(null);
    try {
      const { data: res } = await adminApi.get(`/tool-rentals/admin/tool-rentals/${tool.id}/safety-documents`);
      setSafetyDocs(res.documents || []);
    } catch (err) {
      setSafetyDocsError(err);
      setSafetyDocs([]);
    } finally {
      setSafetyDocsLoading(false);
    }
  };

  // The table rows shadow `t` with the tool row, so the button label goes
  // through this helper, which closes over the translation function.
  const safetyDocsButtonLabel = (count) => t('adminToolRentalModeration.safetyDocsButton', { count });

  const safetyDocTypeLabel = (mimeType) => {
    if (mimeType === 'application/pdf') return t('adminToolRentalModeration.safetyDocsTypePdf');
    if (typeof mimeType === 'string' && mimeType.startsWith('image/')) return t('adminToolRentalModeration.safetyDocsTypeImage');
    return mimeType || '';
  };

  const ESC_FILTERS = [
    { value: '',          label: t('adminToolRentalModeration.escalationFilterAll')      },
    { value: 'open',      label: t('adminToolRentalModeration.escalationFilterOpen')     },
    { value: 'in_review', label: t('adminToolRentalModeration.escalationFilterInReview') },
    { value: 'resolved',  label: t('adminToolRentalModeration.escalationFilterResolved') },
  ];

  // Sequence-guarded + abortable: rapid search/filter paging can no longer
  // clobber the table with a stale response, and a failed fetch surfaces an
  // error panel instead of a misleading "no tool rentals found" empty state.
  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const params = { page };
    if (search)      params.search    = search;
    if (availFilter) params.available = availFilter;
    const { data: res } = await adminApi.get('/admin/tool-rentals', { params, signal });
    return { tools: res.tools || [], total: res.total || 0 };
  }, [search, availFilter, page]);
  const tools = data?.tools || [];
  const total = data?.total || 0;

  // Typeahead suggestions from the latest loaded tool rows.
  const toolSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const tool of tools) {
      if (tool.id == null || seen.has(tool.id)) continue;
      seen.add(tool.id);
      items.push({ id: tool.id, title: tool.name || String(tool.id), meta: tool.owner_email || tool.category || undefined });
    }
    return items;
  }, [tools]);

  const resetPage = (setter) => (val) => { setter(val); setPage(1); };

  const handleToggle = async (reason) => {
    setActionBusy(true);
    try {
      await adminApi.put(`/admin/tool-rentals/${toggling.id}/toggle`, { reason });
      setToggling(null);
      toast.success(t('adminToolRentalModeration.updated'));
      reload();
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminToolRentalModeration.actionFailed'));
    } finally {
      setActionBusy(false);
    }
  };

  const col = 'px-4 py-3 text-sm';

  const AVAIL_FILTERS = [
    { value: '',          label: t('adminToolRentalModeration.filterAll')       },
    { value: 'available', label: t('adminToolRentalModeration.filterAvailable') },
    { value: 'hidden',    label: t('adminToolRentalModeration.filterHidden')    },
  ];

  return (
    <div className="p-6 lg:p-8">
      {/* Header */}
      <div className="flex items-center gap-3 mb-6">
        <Wrench size={22} className="text-fg-orange-muted" />
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('adminToolRentalModeration.title')}</h1>
          <p className="text-fg-gray dark:text-gray-400 text-sm mt-0.5">{t('adminToolRentalModeration.listingsCount', { count: total })}</p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3 mb-6">
        <SuggestDropdown
          id="tool-rental-moderation-search"
          items={toolSuggestItems}
          value={search}
          onQueryChange={(q) => resetPage(setSearch)(q)}
          onSelect={(item) => resetPage(setSearch)(item.title || '')}
          recentsKey="oxsteed_admin_tool_rental_moderation_search_recents"
          placeholder={t('adminToolRentalModeration.searchPlaceholder')}
          ariaLabel={t('adminToolRentalModeration.searchPlaceholder')}
          className="sd-admin-dark flex-1 min-w-[200px]"
        />
        <div className="flex gap-2">
          {AVAIL_FILTERS.map(f => (
            <button
              key={f.value}
              onClick={() => resetPage(setAvailFilter)(f.value)}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold transition ${
                availFilter === f.value
                  ? 'bg-solid-orange text-on-solid'
                  : 'bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[900px]">
            <thead>
              <tr className="border-b border-gray-300 dark:border-gray-700">
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminToolRentalModeration.thTool', { defaultValue: 'TOOL' })}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminToolRentalModeration.thOwner', { defaultValue: 'OWNER' })}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminToolRentalModeration.thLocation', { defaultValue: 'LOCATION' })}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminToolRentalModeration.thRate', { defaultValue: 'RATE' })}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminToolRentalModeration.thStatus', { defaultValue: 'STATUS' })}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminToolRentalModeration.thCreated', { defaultValue: 'CREATED' })}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminToolRentalModeration.thActions', { defaultValue: 'ACTIONS' })}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className="text-center text-fg-gray dark:text-gray-400 py-12">{t('common.loading')}</td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={7} className="py-6 px-4">
                    <AdminErrorState
                      title={t('adminToolRentalModeration.loadFailedTitle', { defaultValue: 'Failed to load tool rentals' })}
                      message={error?.response?.data?.error || t('adminToolRentalModeration.loadFailedMessage', { defaultValue: 'Could not load tool rentals.' })}
                      onRetry={reload}
                    />
                  </td>
                </tr>
              ) : tools.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center text-fg-gray dark:text-gray-400 py-12">{t('adminToolRentalModeration.emptyTools', { defaultValue: 'No tool rentals found.' })}</td>
                </tr>
              ) : tools.map(t => (
                <tr key={t.id} className="border-b border-line-gray-700/80 hover:bg-gray-200/30 dark:hover:bg-gray-700/30 transition-colors">
                  <td className={`${col} max-w-[200px]`}>
                    <p className="text-gray-900 dark:text-white font-medium truncate">{t.name}</p>
                    <p className="text-fg-gray-muted text-xs capitalize">
                      {(t.category || '').replace(/_/g, ' ')}
                      {t.condition && (
                        <span className="ml-1.5 text-fg-gray">· {t.condition}</span>
                      )}
                    </p>
                  </td>
                  <td className={col}>
                    <p className="text-gray-700 dark:text-gray-300">{t.owner_name || '-'}</p>
                    <p className="text-fg-gray-muted text-xs">{t.owner_email || '-'}</p>
                  </td>
                  <td className={`${col} text-fg-gray dark:text-gray-400`}>
                    {t.location_city && t.location_state
                      ? `${t.location_city}, ${t.location_state}`
                      : t.location_city || t.location_state || '-'}
                  </td>
                  <td className={`${col} text-gray-900 dark:text-white`}>
                    {t.daily_rate != null ? `$${Number(t.daily_rate).toFixed(2)}/day` : '-'}
                  </td>
                  <td className={col}>
                    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                      t.is_available
                        ? 'bg-green-500/20 text-fg-green-muted'
                        : 'bg-gray-500/20 text-fg-gray dark:text-gray-400'
                    }`}>
                      {t.is_available ? 'Available' : 'Hidden'}
                    </span>
                  </td>
                  <td className={`${col} text-fg-gray dark:text-gray-400`}>
                    {t.created_at ? new Date(t.created_at).toLocaleDateString() : '-'}
                  </td>
                  <td className={col}>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => loadSafetyDocs(t)}
                        className="px-3 py-1.5 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-xs font-medium hover:bg-gray-300 dark:hover:bg-gray-600 transition"
                      >
                        {safetyDocsButtonLabel(Number(t.safety_documents_count || 0))}
                      </button>
                      <button
                        onClick={() => setToggling(t)}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                          t.is_available
                            ? 'bg-red-500/10 text-fg-red-muted hover:bg-red-500/20'
                            : 'bg-green-500/10 text-fg-green-muted hover:bg-green-500/20'
                        }`}
                      >
                        {t.is_available
                          ? <><ToggleLeft size={13} /> Hide</>
                          : <><ToggleRight size={13} /> Show</>
                        }
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Wave 3 (589, D-572): rental escalation queue */}
      <div className="mt-10">
        <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-1">
          {t('adminToolRentalModeration.escalationTitle')}
        </h2>
        <p className="text-fg-gray dark:text-gray-400 text-sm mb-4">
          {t('adminToolRentalModeration.escalationSubtitle')}
        </p>
        <div className="flex gap-2 mb-4">
          {ESC_FILTERS.map(f => (
            <button
              key={f.value}
              onClick={() => { setEscFilter(f.value); setSelectedEscId(null); setEscDetail(null); }}
              className={`px-4 py-1.5 rounded-full text-xs font-semibold transition ${
                escFilter === f.value
                  ? 'bg-solid-orange text-on-solid'
                  : 'bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {escLoading ? (
          <p className="text-fg-gray dark:text-gray-400 text-sm py-6 text-center">{t('common.loading')}</p>
        ) : escError ? (
          <AdminErrorState
            title={t('adminToolRentalModeration.escalationLoadFailedTitle')}
            message={escError?.response?.data?.error || t('adminToolRentalModeration.escalationLoadFailedMessage')}
            onRetry={reloadEscalations}
          />
        ) : escalations.length === 0 ? (
          <p className="text-fg-gray dark:text-gray-400 text-sm py-6 text-center">{t('adminToolRentalModeration.escalationEmpty')}</p>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl overflow-hidden">
              {escalations.map(esc => (
                <button
                  key={esc.id}
                  onClick={() => loadEscalationDetail(esc.id)}
                  className={`w-full text-left px-4 py-3 border-b border-gray-300 dark:border-gray-700 last:border-b-0 transition ${
                    selectedEscId === esc.id ? 'bg-orange-500/10' : 'hover:bg-gray-200/30 dark:hover:bg-gray-700/30'
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-gray-900 dark:text-white text-sm font-medium truncate">{esc.tool_name || esc.tool_id}</span>
                    <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-gray-500/20 text-fg-gray dark:text-gray-400 shrink-0">
                      {t(`toolRentals.escalationStatus_${esc.status}`, esc.status)}
                    </span>
                  </span>
                  <span className="block text-fg-gray-muted text-xs mt-0.5 capitalize">
                    {t(`toolRentals.escalationCategory_${esc.category}`, esc.category)}
                    {esc.ack_status && esc.status === 'resolved' ? ` · ${t(`toolRentals.escalationAck_${esc.ack_status}`, esc.ack_status)}` : ''}
                    {esc.created_at ? ` · ${new Date(esc.created_at).toLocaleDateString()}` : ''}
                  </span>
                </button>
              ))}
            </div>

            <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl p-4">
              {!selectedEscId ? (
                <p className="text-fg-gray dark:text-gray-400 text-sm py-6 text-center">{t('adminToolRentalModeration.escalationSelectPrompt')}</p>
              ) : escDetailLoading ? (
                <p className="text-fg-gray dark:text-gray-400 text-sm py-6 text-center">{t('common.loading')}</p>
              ) : !escDetail ? (
                <p className="text-fg-gray dark:text-gray-400 text-sm py-6 text-center">{t('adminToolRentalModeration.escalationLoadFailedMessage')}</p>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <p className="text-gray-900 dark:text-white text-sm font-semibold">
                      {t(`toolRentals.escalationCategory_${escDetail.category}`, escDetail.category)}
                    </p>
                    <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-gray-500/20 text-fg-gray dark:text-gray-400">
                      {t(`toolRentals.escalationStatus_${escDetail.status}`, escDetail.status)}
                    </span>
                  </div>
                  <div className="space-y-2 max-h-72 overflow-y-auto mb-4">
                    {(escDetail.messages || []).map(m => (
                      <div key={m.id} className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg px-3 py-2">
                        <p className="text-xs text-fg-gray-muted capitalize">{t(`toolRentals.escalationRole_${m.author_role}`, m.author_role)}</p>
                        <p className="text-sm text-gray-900 dark:text-white whitespace-pre-wrap">{m.body}</p>
                      </div>
                    ))}
                  </div>
                  {escDetail.status !== 'resolved' && (
                    <>
                      <textarea
                        rows={2}
                        value={escReply}
                        onChange={e => setEscReply(e.target.value)}
                        placeholder={t('adminToolRentalModeration.escalationResolutionPlaceholder')}
                        className="w-full bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-white text-sm p-2.5 placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none resize-none mb-2"
                      />
                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={handleEscalationReply}
                          disabled={escBusy || !escReply.trim()}
                          className="px-3 py-1.5 bg-solid-orange text-on-solid rounded-lg text-xs font-semibold hover:bg-solid-orange-hover transition disabled:opacity-85"
                        >
                          {t('adminToolRentalModeration.escalationSend')}
                        </button>
                        {escDetail.status !== 'in_review' && (
                          <button
                            onClick={() => handleEscalationStatus('in_review')}
                            disabled={escBusy}
                            className="px-3 py-1.5 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-xs font-semibold hover:bg-gray-300 dark:hover:bg-gray-600 transition disabled:opacity-85"
                          >
                            {t('adminToolRentalModeration.escalationMarkInReview')}
                          </button>
                        )}
                        <button
                          onClick={() => handleEscalationStatus('resolved')}
                          disabled={escBusy || !escReply.trim()}
                          className="px-3 py-1.5 bg-solid-green text-on-solid rounded-lg text-xs font-semibold hover:bg-solid-green-hover transition disabled:opacity-85"
                        >
                          {t('adminToolRentalModeration.escalationResolve')}
                        </button>
                      </div>
                    </>
                  )}
                  {escDetail.status === 'resolved' && (
                    <button
                      onClick={() => handleEscalationStatus('open')}
                      disabled={escBusy}
                      className="px-3 py-1.5 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-xs font-semibold hover:bg-gray-300 dark:hover:bg-gray-600 transition disabled:opacity-85"
                    >
                      {t('adminToolRentalModeration.escalationReopen')}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Checkpoint 6 (B5, D-617): admin safety-doc view, read-only */}
      <div className="mt-10">
        <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-1">
          {t('adminToolRentalModeration.safetyDocsTitle')}
        </h2>
        <p className="text-fg-gray dark:text-gray-400 text-sm mb-4">
          {t('adminToolRentalModeration.safetyDocsSubtitle')}
        </p>

        {!selectedSafetyTool ? (
          <p className="text-fg-gray dark:text-gray-400 text-sm py-6 text-center">{t('adminToolRentalModeration.safetyDocsSelectPrompt')}</p>
        ) : safetyDocsLoading ? (
          <p className="text-fg-gray dark:text-gray-400 text-sm py-6 text-center">{t('common.loading')}</p>
        ) : safetyDocsError ? (
          <AdminErrorState
            title={t('adminToolRentalModeration.safetyDocsLoadFailedTitle')}
            message={safetyDocsError?.response?.data?.error || t('adminToolRentalModeration.safetyDocsLoadFailedMessage')}
            onRetry={() => loadSafetyDocs(selectedSafetyTool)}
          />
        ) : safetyDocs.length === 0 ? (
          <p className="text-fg-gray dark:text-gray-400 text-sm py-6 text-center">{t('adminToolRentalModeration.safetyDocsEmpty')}</p>
        ) : (
          <div className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-xl overflow-hidden">
            <p className="px-4 py-3 text-sm font-semibold text-gray-900 dark:text-white border-b border-gray-300 dark:border-gray-700 truncate">
              {selectedSafetyTool.name}
            </p>
            {safetyDocs.map(doc => (
              <div key={doc.id} className="flex items-center justify-between gap-3 px-4 py-3 border-b border-gray-300 dark:border-gray-700 last:border-b-0">
                <div className="min-w-0">
                  <p className="text-gray-900 dark:text-white text-sm font-medium truncate">{doc.title}</p>
                  <p className="text-fg-gray-muted text-xs mt-0.5">
                    {safetyDocTypeLabel(doc.mime_type)}
                    {doc.created_at ? ` · ${new Date(doc.created_at).toLocaleDateString()}` : ''}
                  </p>
                </div>
                {doc.file_url && (
                  <a
                    href={doc.file_url}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 px-3 py-1.5 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300 rounded-lg text-xs font-medium hover:bg-gray-300 dark:hover:bg-gray-600 transition"
                  >
                    {t('adminToolRentalModeration.safetyDocsOpen')}
                  </a>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Pagination */}
      {total > 25 && (
        <div className="flex items-center justify-between mt-4 text-sm text-fg-gray dark:text-gray-400">
          <span>Page {page} · {total} total</span>
          <div className="flex gap-2">
            <button
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page <= 1}
              className="px-3 py-1 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg disabled:opacity-85 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
            >
              ← Prev
            </button>
            <button
              onClick={() => setPage(p => p + 1)}
              disabled={tools.length < 25}
              className="px-3 py-1 bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg disabled:opacity-85 hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
            >
              Next →
            </button>
          </div>
        </div>
      )}

      {/* Toggle modal */}
      {toggling && (
        <ReasonModal
          tool={toggling}
          onConfirm={handleToggle}
          onClose={() => !actionBusy && setToggling(null)}
          loading={actionBusy}
        />
      )}
    </div>
  );
}
