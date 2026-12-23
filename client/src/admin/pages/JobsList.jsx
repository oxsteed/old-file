import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, Trash2, RefreshCw } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import adminApi from '../../lib/adminApi';
import { SuggestDropdown } from '../../components/SuggestDropdown';
import '../lib/suggestDropdownAdmin.css';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import { useHasGrant } from '../lib/GrantGuard';
import { adminDate } from '../lib/formatters';

const STATUSES = ['', 'published', 'accepted', 'in_progress', 'completed', 'cancelled', 'disputed'];

function positiveQueryInt(value, fallback) {
  const parsed = Number.parseInt(value || '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function statusLabel(status, t) {
  return t(`adminJobs.status.${status}`, { defaultValue: status.replace(/_/g, ' ') });
}

function statusStyle(status) {
  switch (status) {
    case 'completed':   return 'bg-green-500/20 text-green-600 dark:text-green-400';
    case 'published':   return 'bg-blue-500/20 text-blue-700 dark:text-blue-400';
    case 'in_progress': return 'bg-yellow-500/20 text-yellow-700 dark:text-yellow-400';
    case 'cancelled':   return 'bg-red-500/20 text-red-700 dark:text-red-400';
    case 'disputed':    return 'bg-purple-500/20 text-purple-700 dark:text-purple-400';
    case 'accepted':    return 'bg-orange-500/20 text-orange-700 dark:text-orange-400';
    default:            return 'bg-gray-500/20 text-fg-gray dark:text-gray-400';
  }
}

export default function JobsList() {
  const { t } = useTranslation();
  const { user: me } = useAuth();
  const isSuper = me?.role === 'super_admin';
  const { allowed: canExport } = useHasGrant('export_data');
  const { allowed: canDelete } = useHasGrant('delete_jobs');

  const [jobs, setJobs] = useState([]);
  const [total, setTotal] = useState(0);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [searchParams, setSearchParams] = useSearchParams();
  // Dashboard deep links (e.g. /admin/jobs?status=published) and browser
  // back/forward navigation are part of the jobs-page contract. URL params
  // initialize and stay authoritative for every supported filter without
  // letting arbitrary values reach the API.
  const queryFilters = useMemo(() => {
    const status = searchParams.get('status') || '';
    return {
      search: searchParams.get('search') || '',
      status: STATUSES.includes(status) ? status : '',
      page: positiveQueryInt(searchParams.get('page'), 1),
    };
  }, [searchParams]);
  const [filters, setFilters] = useState(queryFilters);
  const [exportError, setExportError] = useState('');
  const [deleting, setDeleting] = useState(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deleteLoading, setDeleteLoading] = useState(false);

  // Abortable jobs load. A failed refetch keeps the previous list on screen and
  // surfaces a retryable error instead of clearing the table.
  const { data: jobsData, error, loading, reload } = useAbortableFetch(async (signal) => {
    const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== ''));
    const { data } = await adminApi.get('/admin/jobs', { params, signal });
    return { jobs: data.jobs || [], total: data.total || 0 };
  }, [filters]);

  useEffect(() => {
    if (jobsData) {
      setJobs(jobsData.jobs);
      setTotal(jobsData.total);
      setLastUpdated(new Date());
    }
  }, [jobsData]);

  const fetchJobs = reload;

  // Keep the URL filters authoritative when the URL changes underneath the
  // page (deep links, back/forward). No-op when state already matches.
  useEffect(() => {
    setFilters((current) => {
      const unchanged = Object.keys(queryFilters).every((key) => current[key] === queryFilters[key]);
      return unchanged ? current : queryFilters;
    });
  }, [queryFilters]);

  const updateFilter = (key, value) => {
    setFilters(prev => ({ ...prev, [key]: value, page: 1 }));
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, String(value));
    else next.delete(key);
    if (key !== 'page') next.set('page', '1');
    setSearchParams(next, { replace: true });
  };

  const setPage = (page) => {
    setFilters(prev => ({ ...prev, page }));
    const next = new URLSearchParams(searchParams);
    next.set('page', String(page));
    setSearchParams(next, { replace: true });
  };

  // Typeahead items for the jobs search, fed by the most recent server results.
  const jobSuggestItems = useMemo(() => jobs
    .filter(job => job.title)
    .map(job => ({
      id: `job:${job.id}`,
      title: job.title,
      meta: [job.client_name, statusLabel(job.status, t)].filter(Boolean).join(' · '),
    })), [jobs, t]);

  const exportCSV = async () => {
    setExportError('');
    try {
      const { data } = await adminApi.get('/admin/export/jobs', { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([data]));
      const a = document.createElement('a');
      a.href = url; a.download = `jobs_${new Date().toISOString().slice(0,10)}.csv`;
      a.click(); window.URL.revokeObjectURL(url);
    } catch (err) {
      setExportError(err.response?.data?.error || t('adminJobs.exportFailed'));
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteReason.trim()) { setDeleteError(t('adminJobs.reasonRequired')); return; }
    setDeleteLoading(true); setDeleteError('');
    try {
      await adminApi.delete(`/admin/jobs/${deleting.id}`, { data: { reason: deleteReason } });
      setJobs(prev => prev.filter(j => j.id !== deleting.id));
      setTotal(prev => prev - 1);
      setDeleting(null); setDeleteReason('');
    } catch (err) {
      setDeleteError(err.response?.data?.error || t('adminJobs.deleteFailed'));
    } finally {
      setDeleteLoading(false);
    }
  };

  const col = 'px-4 py-3 text-sm';

  return (
    <div>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-fg-white">{t('adminJobs.title')}</h1>
          <p className="text-fg-gray-muted text-sm">{t('adminJobs.total', { count: total })}</p>
          {lastUpdated && <p className="mt-1 text-xs text-fg-gray">{t('adminJobs.updated', { time: adminDate(lastUpdated, { hour: 'numeric', minute: '2-digit' }) })}</p>}
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={fetchJobs} disabled={loading}
            className="flex items-center gap-2 bg-surf-gray-800 border border-line-gray-700 hover:bg-surf-gray-700 text-fg-gray-strong px-3 py-2 rounded-lg text-sm transition-colors disabled:opacity-85">
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> {t('adminJobs.refresh')}
          </button>
          {(isSuper || canExport) && <button type="button" onClick={exportCSV}
            className="flex items-center gap-2 bg-surf-gray-700 hover:bg-surf-gray-600 text-fg-white px-4 py-2 rounded-lg text-sm transition-colors">
            <Download size={16} /> {t('adminJobs.exportCsv')}
          </button>}
        </div>
      </div>
      {exportError && (
        <div className="mb-6 flex items-center gap-2 rounded-xl border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">
          <span>{exportError}</span>
          <button type="button" onClick={exportCSV} className="rounded-lg border border-line-red-400/65 px-3 py-1.5 text-xs font-semibold hover:bg-red-500/10">{t('adminJobs.tryAgain')}</button>
        </div>
      )}

      {error && (
        <div className="mb-6"><AdminErrorState onRetry={fetchJobs} /></div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap gap-3 mb-6">
        <SuggestDropdown
          id="jobs-search"
          items={jobSuggestItems}
          value={filters.search}
          onQueryChange={(q) => updateFilter('search', q)}
          onSelect={(item) => updateFilter('search', item.title || '')}
          recentsKey="oxsteed_admin_job_recents"
          placeholder={t('adminJobs.searchPlaceholder')}
          ariaLabel={t('adminJobs.searchAria')}
          className="sd-admin-dark flex-1 min-w-[200px]"
        />
          <select value={filters.status} onChange={e => updateFilter('status', e.target.value)} aria-label={t('adminJobs.statusFilterAria')}
          className="bg-surf-gray-800 border border-line-gray-700 rounded-lg text-fg-white text-sm px-3 py-2 focus:border-line-orange-500 focus:outline-none">
          <option value="">{t('adminJobs.allStatuses')}</option>
          {STATUSES.filter(Boolean).map(s => (
            <option key={s} value={s}>{statusLabel(s, t)}</option>
          ))}
        </select>
      </div>

      {/* Table */}
      <div className="bg-surf-gray-800 border border-line-gray-700 rounded-xl overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line-gray-700">
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('adminJobs.columns.title')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('adminJobs.columns.client')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('adminJobs.columns.helper')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('adminJobs.columns.budget')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('adminJobs.columns.status')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('adminJobs.columns.created')}</th>
              <th className="text-left text-fg-gray-muted font-medium px-4 py-3">{t('adminJobs.columns.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {loading && jobs.length === 0 ? (
              <tr><td colSpan={7} className="text-center text-fg-gray-muted py-12">{t('adminJobs.loading')}</td></tr>
            ) : jobs.length === 0 ? (
              <tr><td colSpan={7} className="text-center text-fg-gray-muted py-12">{t('adminJobs.empty')}</td></tr>
            ) : jobs.map(job => (
              <tr key={job.id} className="border-b border-line-gray-700/80 hover:bg-surf-gray-700/30 transition-colors">
                <td className={`${col} text-fg-white font-medium max-w-[200px]`}>
                  <Link to={`/admin/jobs/${job.id}`}
                    className="block truncate hover:text-fg-orange transition-colors">
                    {job.title}
                  </Link>
                  <span className="text-fg-gray-muted text-xs">{job.location_city}{job.location_state ? `, ${job.location_state}` : ''}</span>
                </td>
                <td className={`${col} text-fg-gray`}>{job.client_name || t('common.notAvailable', { defaultValue: 'N/A' })}</td>
                <td className={`${col} text-fg-gray`}>{job.helper_name || <span className="text-fg-gray-muted italic">{t('adminJobs.unassigned')}</span>}</td>
                <td className={`${col} text-fg-white`}>
                  {job.budget_type === 'open' ? <span className="text-fg-gray-muted italic">{t('adminJobs.open')}</span>
                    : job.budget_min ? `$${Number(job.budget_min).toLocaleString()}`
                    : '-'}
                </td>
                <td className={col}>
                  <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${statusStyle(job.status)}`}>
                    {statusLabel(job.status || 'unknown', t)}
                  </span>
                </td>
                <td className={`${col} text-fg-gray-muted`}>
                  {job.created_at ? adminDate(job.created_at) : t('common.notAvailable', { defaultValue: 'N/A' })}
                </td>
                {(isSuper || canDelete) ? (
                  <td className={col}>
                    <div className="flex items-center gap-2">
                      <Link to={`/admin/jobs/${job.id}`}
                        className="text-xs text-fg-orange-muted hover:text-fg-orange font-medium transition">
                        {t('common.view')} →
                      </Link>
                      <button
                        onClick={() => { setDeleting(job); setDeleteReason(''); setDeleteError(''); }}
                        className="flex items-center gap-1 text-fg-red-muted hover:text-fg-red hover:bg-red-500/10 px-2 py-1 rounded-lg text-xs font-medium transition-colors"
                        title={t('adminJobs.deleteTitle')}
                      >
                        <Trash2 size={13} /> {t('common.delete')}
                      </button>
                    </div>
                  </td>
                ) : (
                  <td className={col}>
                    <Link to={`/admin/jobs/${job.id}`}
                      className="text-xs text-fg-orange-muted hover:text-fg-orange font-medium transition">
                      {t('common.view')} →
                    </Link>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {total > 25 && (
        <div className="flex items-center justify-between mt-4 text-sm text-fg-gray-muted">
          <span>{t('adminJobs.pageTotal', { page: filters.page, total })}</span>
          <div className="flex gap-2">
            <button onClick={() => setPage(Math.max(1, filters.page - 1))}
              disabled={filters.page <= 1}
              className="px-3 py-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg disabled:opacity-85 hover:bg-surf-gray-700 transition-colors">
              ← {t('common.previous')}
            </button>
            <button onClick={() => setPage(filters.page + 1)}
              disabled={jobs.length < 25}
              className="px-3 py-1 bg-surf-gray-800 border border-line-gray-700 rounded-lg disabled:opacity-85 hover:bg-surf-gray-700 transition-colors">
              {t('common.next')} →
            </button>
          </div>
        </div>
      )}

      {/* Delete confirmation modal */}
      {deleting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          onClick={() => !deleteLoading && setDeleting(null)}>
          <div className="bg-surf-gray-900 border border-line-gray-700 rounded-2xl p-6 w-full max-w-md shadow-2xl"
            onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-full bg-red-500/15 flex items-center justify-center flex-shrink-0">
                <Trash2 size={18} className="text-fg-red-muted" />
              </div>
              <div>
                <h3 className="font-bold text-fg-white text-base">{t('adminJobs.deleteTitle')}</h3>
                <p className="text-fg-gray-muted text-sm">{t('adminJobs.deleteIrreversible')}</p>
              </div>
            </div>

            <div className="bg-surf-gray-800 border border-line-gray-700 rounded-lg p-3 mb-4">
              <p className="text-fg-white text-sm font-medium truncate">{deleting.title}</p>
              <p className="text-fg-gray-muted text-xs mt-0.5">
                {deleting.client_name} · {(deleting.status || '').replace(/_/g,' ')}
              </p>
            </div>

            <div className="mb-4">
              <label className="block text-sm font-medium text-fg-gray mb-1.5">
                {t('adminJobs.deleteReason')} <span className="text-fg-red-muted">*</span>
              </label>
              <textarea
                rows={3}
                value={deleteReason}
                onChange={e => { setDeleteReason(e.target.value); setDeleteError(''); }}
                placeholder={t('adminJobs.deleteReasonPlaceholder')}
                className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg text-fg-white text-sm p-2.5 placeholder:text-fg-gray-muted focus:border-line-red-500 focus:outline-none resize-none"
              />
              {deleteError && <p className="text-fg-red-muted text-xs mt-1">{deleteError}</p>}
            </div>

            <div className="flex gap-3">
              <button onClick={() => setDeleting(null)} disabled={deleteLoading}
                className="flex-1 px-4 py-2 bg-surf-gray-800 border border-line-gray-700 text-fg-gray rounded-lg text-sm font-medium hover:bg-surf-gray-700 transition-colors disabled:opacity-85">
                {t('common.cancel')}
              </button>
              <button onClick={handleDeleteConfirm} disabled={deleteLoading || !deleteReason.trim()}
                className="flex-1 px-4 py-2 bg-solid-red hover:bg-solid-red-hover text-on-solid rounded-lg text-sm font-semibold transition-colors disabled:opacity-85 disabled:cursor-not-allowed flex items-center justify-center gap-2">
                {deleteLoading ? t('adminJobs.deleting') : <><Trash2 size={14} /> {t('adminJobs.deleteJob')}</>}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
