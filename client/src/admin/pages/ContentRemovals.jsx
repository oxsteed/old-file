import { useEffect, useRef, useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2, RotateCcw, AlertCircle } from 'lucide-react';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import { SuggestDropdown } from '../../components/SuggestDropdown';
import '../lib/suggestDropdownAdmin.css';

const TABS = [
  { key: 'bids',    labelKey: 'adminContentRemovals.tabBids'    },
  { key: 'reviews', labelKey: 'adminContentRemovals.tabReviews' },
];

function RemoveModal({ item, type, onConfirm, onClose }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    if (!reason.trim()) { setErr(t('adminContentRemovals.reasonRequired')); return; }
    setSaving(true);
    setErr('');
    try {
      await onConfirm(item.id, reason.trim());
      onClose();
    } catch (e) {
      setErr(e?.response?.data?.error || t('adminContentRemovals.actionFailed'));
    } finally {
      setSaving(false);
    }
  }

  const title = type === 'bids'
    ? t('adminContentRemovals.removeBidTitle', { jobTitle: item.job_title })
    : t('adminContentRemovals.hideReviewTitle', { jobTitle: item.job_title });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60">
      <div className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-xl p-6 w-full max-w-md shadow-2xl">
        <div className="flex items-center gap-3 mb-4">
          <AlertCircle className="text-fg-red-muted shrink-0" size={20} />
          <h2 className="text-gray-900 dark:text-white font-semibold text-lg">{title}</h2>
        </div>

        {type === 'bids' && (
          <div className="bg-gray-100 dark:bg-gray-800 rounded-lg p-3 mb-4 text-sm text-gray-700 dark:text-gray-300">
            <p><span className="text-fg-gray-muted">{t('adminContentRemovals.helperLabel')}</span> {item?.helper_name} ({item?.helper_email})</p>
            <p><span className="text-fg-gray-muted">{t('adminContentRemovals.amountLabel')}</span> ${Number(item?.amount ?? 0).toFixed(2)}</p>
            {item?.message && <p className="mt-1 italic text-fg-gray dark:text-gray-400">"{item.message}"</p>}
          </div>
        )}

        {type === 'reviews' && (
          <div className="bg-gray-100 dark:bg-gray-800 rounded-lg p-3 mb-4 text-sm text-gray-700 dark:text-gray-300">
            <p><span className="text-fg-gray-muted">{t('adminContentRemovals.reviewerLabel')}</span> {item?.reviewer_name}</p>
            <p><span className="text-fg-gray-muted">{t('adminContentRemovals.revieweeLabel')}</span> {item?.reviewee_name}</p>
            <p><span className="text-fg-gray-muted">{t('adminContentRemovals.ratingLabel')}</span> {'★'.repeat(item?.rating ?? 0)}{'☆'.repeat(Math.max(0, 5 - (item?.rating ?? 0)))}</p>
            {item?.comment && <p className="mt-1 italic text-fg-gray dark:text-gray-400">"{item.comment}"</p>}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          <label className="block text-sm text-fg-gray dark:text-gray-400 mb-1">
            {t('adminContentRemovals.reasonLabel')} <span className="text-fg-red-muted">*</span>
            <span className="text-fg-gray-muted font-normal"> {t('adminContentRemovals.reasonAuditNote')}</span>
          </label>
          <textarea
            value={reason}
            onChange={e => setReason(e.target.value)}
            rows={3}
            className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded-lg px-3 py-2 text-sm focus:border-line-orange-500 focus:outline-none resize-none"
            placeholder={t('adminContentRemovals.reasonPlaceholder')}
            autoFocus
          />
          {err && <p className="text-fg-red-muted text-sm mt-1">{err}</p>}
          <div className="flex gap-3 mt-4">
            <button type="submit" disabled={saving}
              className="flex-1 bg-solid-red hover:bg-solid-red-hover disabled:opacity-85 text-on-solid py-2 rounded-lg text-sm font-medium">
              {saving ? t('adminContentRemovals.removing') : type === 'reviews' ? t('adminContentRemovals.hideReview') : t('adminContentRemovals.removeBid')}
            </button>
            <button type="button" onClick={onClose}
              className="flex-1 bg-gray-200 dark:bg-gray-700 hover:bg-surf-gray-600 text-gray-900 dark:text-white py-2 rounded-lg text-sm font-medium">
              {t('adminContentRemovals.cancel')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function ContentRemovals() {
  const { t } = useTranslation();
  const [tab, setTab]         = useState('bids');
  const [search, setSearch]   = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage]       = useState(1);
  const [modal, setModal]     = useState(null); // { item, type }
  const [toast, setToast]     = useState('');
  const toastTimer = useRef(null);

  // Debounce the search input so we do not fire a request per keystroke.
  useEffect(() => {
    const id = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 350);
    return () => clearTimeout(id);
  }, [search]);

  const { data, error, loading, reload } = useAbortableFetch(async (signal) => {
    const params = { type: tab, page, limit: 25 };
    if (debouncedSearch) params.search = debouncedSearch;
    if (statusFilter) params.status = statusFilter;
    const { data: payload } = await adminApi.get('/admin/content', { params, signal });
    return { items: payload.items || [], total: payload.total || 0 };
  }, [tab, page, debouncedSearch, statusFilter]);

  // Keep previously loaded items on failure; the error panel below makes the
  // outage visible instead of faking an empty queue.
  const items = data?.items ?? [];

  // Typeahead suggestions from the latest loaded content rows.
  const contentSuggestItems = useMemo(() => {
    const seen = new Set();
    const list = [];
    for (const item of items) {
      if (item.id == null || seen.has(item.id)) continue;
      seen.add(item.id);
      list.push({
        id: item.id,
        title: item.job_title || item.helper_name || String(item.id),
        meta: item.helper_email || undefined,
      });
    }
    return list;
  }, [items]);
  const total = data?.total ?? 0;

  function showToast(msg, type = 'success') {
    setToast({ text: msg, type });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  }

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  async function handleRemoveBid(bidId, reason) {
    await adminApi.post(`/admin/bids/${bidId}/remove`, { reason });
    showToast(t('admin.bidRemoved'));
    reload();
  }

  async function handleRemoveReview(reviewId, reason) {
    await adminApi.post(`/admin/reviews/${reviewId}/remove`, { reason });
    showToast(t('admin.reviewHidden'));
    reload();
  }

  async function handleRestoreReview(reviewId) {
    try {
      await adminApi.post(`/admin/reviews/${reviewId}/restore`);
      showToast(t('admin.reviewRestored'));
      reload();
    } catch (err) {
      // Restore failures must surface; the previous fire-and-forget version
      // left the admin believing the review was restored.
      showToast(err?.response?.data?.error || t('adminContentRemovals.actionFailed'), 'error');
    }
  }

  function switchTab(nextTab) {
    setTab(nextTab);
    setPage(1);
    setSearch('');
    setStatusFilter('');
  }

  const pages = Math.ceil(total / 25) || 1;
  const activeTabDef = TABS.find(entry => entry.key === tab);

  return (
    <div className="p-6">
      {/* Toast */}
      {toast && (
        <div className={`fixed top-6 right-6 z-50 text-on-solid px-4 py-2 rounded-lg shadow-lg text-sm ${
          toast.type === 'error' ? 'bg-solid-red' : 'bg-solid-green'
        }`}>
          {toast.text}
        </div>
      )}

      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('adminContentRemovals.pageTitle')}</h1>
        <p className="text-fg-gray dark:text-gray-400 text-sm mt-1">
          {t('adminContentRemovals.pageSubtitle')}
        </p>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 mb-5">
        {TABS.map(tabDef => (
          <button key={tabDef.key} onClick={() => switchTab(tabDef.key)}
            className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
              tab === tabDef.key
                ? 'bg-solid-orange text-on-solid'
                : 'bg-gray-100 dark:bg-gray-800 text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
            }`}>
            {t(tabDef.labelKey)}
          </button>
        ))}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3 mb-5">
        <SuggestDropdown
          id="content-removals-search"
          items={contentSuggestItems}
          value={search}
          onQueryChange={(q) => { setSearch(q); setPage(1); }}
          onSelect={(item) => { setSearch(item.title || ''); setPage(1); }}
          recentsKey="oxsteed_admin_content_removals_search_recents"
          placeholder={t('adminContentRemovals.searchPlaceholder', { tab: activeTabDef ? t(activeTabDef.labelKey) : tab })}
          ariaLabel={t('adminContentRemovals.searchPlaceholder', { tab: activeTabDef ? t(activeTabDef.labelKey) : tab })}
          className="sd-admin-dark flex-1 min-w-[220px]"
        />
        {tab === 'bids' && (
          <select value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(1); }}
            className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-white text-sm px-3 py-2">
            <option value="">{t('adminContentRemovals.statusAll')}</option>
            <option value="pending">{t('adminContentRemovals.statusPending')}</option>
            <option value="accepted">{t('adminContentRemovals.statusAccepted')}</option>
            <option value="rejected">{t('adminContentRemovals.statusRejected')}</option>
            <option value="withdrawn">{t('adminContentRemovals.statusWithdrawn')}</option>
            <option value="removed">{t('adminContentRemovals.statusRemoved')}</option>
          </select>
        )}
        {tab === 'reviews' && (
          <select value={statusFilter} onChange={e => { setStatusFilter(e.target.value); setPage(1); }}
            className="bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-lg text-gray-900 dark:text-white text-sm px-3 py-2">
            <option value="">{t('adminContentRemovals.reviewsAll')}</option>
            <option value="visible">{t('adminContentRemovals.reviewsVisible')}</option>
            <option value="hidden">{t('adminContentRemovals.reviewsHidden')}</option>
          </select>
        )}
      </div>

      {/* Table */}
      {error ? (
        <AdminErrorState onRetry={reload} />
      ) : (
      <div className="bg-gray-100/50 dark:bg-gray-800/50 border border-gray-300 dark:border-gray-700 rounded-xl overflow-hidden">
        {tab === 'bids' && (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-300 dark:border-gray-700">
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminContentRemovals.thJob')}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminContentRemovals.thHelper')}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminContentRemovals.thAmount')}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminContentRemovals.thStatus')}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminContentRemovals.thDate')}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminContentRemovals.thAction')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} className="text-center text-fg-gray dark:text-gray-400 py-12">{t('adminContentRemovals.loading')}</td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={6} className="text-center text-fg-gray dark:text-gray-400 py-12">{t('adminContentRemovals.emptyBids')}</td></tr>
              ) : items.map(item => (
                <tr key={item.id} className="border-b border-line-gray-700/80 hover:bg-gray-200/20 dark:hover:bg-gray-700/20">
                  <td className="px-4 py-3 text-gray-900 dark:text-white max-w-[200px] truncate">{item.job_title}</td>
                  <td className="px-4 py-3">
                    <p className="text-gray-700 dark:text-gray-300">{item.helper_name}</p>
                    <p className="text-fg-gray-muted text-xs">{item.helper_email}</p>
                  </td>
                  <td className="px-4 py-3 text-gray-900 dark:text-white">${Number(item.amount).toFixed(2)}</td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                      item.status === 'removed'  ? 'bg-red-500/20 text-fg-red-muted' :
                      item.status === 'accepted' ? 'bg-green-500/20 text-fg-green-muted' :
                      item.status === 'pending'  ? 'bg-yellow-500/20 text-fg-yellow-muted' :
                      'bg-gray-500/20 text-fg-gray dark:text-gray-400'
                    }`}>
                      {t(`adminContentRemovals.status${String(item.status).charAt(0).toUpperCase()}${String(item.status).slice(1)}`, { defaultValue: item.status })}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-fg-gray dark:text-gray-400 text-xs">
                    {new Date(item.created_at).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3">
                    {/* ADM-026: accepted bids are protected — removing one
                        would leave the job uncancellable. The server 409s;
                        the button is hidden here so the UI cannot offer it. */}
                    {item.status !== 'removed' && item.status !== 'accepted' && (
                      <button onClick={() => setModal({ item, type: 'bids' })}
                        className="flex items-center gap-1 text-fg-red-muted hover:text-fg-red text-xs font-medium">
                        <Trash2 size={13} /> {t('adminContentRemovals.remove')}
                      </button>
                    )}
                    {item.status === 'accepted' && (
                      <span
                        className="text-fg-amber-muted/80 text-xs italic"
                        title={t('adminContentRemovals.acceptedBidHint', { defaultValue: 'Accepted bids cannot be removed. Cancel the job through the cancellation flow instead.' })}
                      >
                        {t('adminContentRemovals.acceptedBidProtected', { defaultValue: 'Protected — cancel the job instead' })}
                      </span>
                    )}
                    {item.status === 'removed' && (
                      <span className="text-fg-gray text-xs italic">{t('adminContentRemovals.removedBadge')}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab === 'reviews' && (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-300 dark:border-gray-700">
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminContentRemovals.thJob')}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminContentRemovals.thReviewerReviewee')}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminContentRemovals.thRating')}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminContentRemovals.thComment')}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminContentRemovals.thVisible')}</th>
                <th className="text-left text-fg-gray dark:text-gray-400 font-medium px-4 py-3">{t('adminContentRemovals.thAction')}</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={6} className="text-center text-fg-gray dark:text-gray-400 py-12">{t('adminContentRemovals.loading')}</td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={6} className="text-center text-fg-gray dark:text-gray-400 py-12">{t('adminContentRemovals.emptyReviews')}</td></tr>
              ) : items.map(item => (
                <tr key={item.id} className="border-b border-line-gray-700/80 hover:bg-gray-200/20 dark:hover:bg-gray-700/20">
                  <td className="px-4 py-3 text-gray-900 dark:text-white max-w-[160px] truncate">{item.job_title}</td>
                  <td className="px-4 py-3 text-sm">
                    <p className="text-gray-700 dark:text-gray-300">{item.reviewer_name}</p>
                    <p className="text-fg-gray-muted text-xs">→ {item.reviewee_name}</p>
                  </td>
                  <td className="px-4 py-3 text-fg-yellow-muted text-sm">
                    {'★'.repeat(item.rating)}{'☆'.repeat(5 - item.rating)}
                  </td>
                  <td className="px-4 py-3 text-fg-gray dark:text-gray-400 max-w-[200px] truncate text-xs italic">
                    {item.comment || '-'}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`px-2 py-0.5 rounded-full text-xs ${
                      item.is_public ? 'bg-green-500/20 text-fg-green-muted' : 'bg-red-500/20 text-fg-red-muted'
                    }`}>{item.is_public ? t('adminContentRemovals.visibleBadge') : t('adminContentRemovals.hiddenBadge')}</span>
                  </td>
                  <td className="px-4 py-3">
                    {item.is_public ? (
                      <button onClick={() => setModal({ item, type: 'reviews' })}
                        className="flex items-center gap-1 text-fg-red-muted hover:text-fg-red text-xs font-medium">
                        <Trash2 size={13} /> {t('adminContentRemovals.hide')}
                      </button>
                    ) : (
                      <button onClick={() => handleRestoreReview(item.id)}
                        className="flex items-center gap-1 text-fg-blue-muted hover:text-fg-blue text-xs font-medium">
                        <RotateCcw size={13} /> {t('adminContentRemovals.restore')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      )}

      {/* Pagination */}
      {pages > 1 && (
        <div className="flex items-center justify-between mt-4">
          <p className="text-sm text-fg-gray dark:text-gray-400">{t('adminContentRemovals.pagination', { total, page, pages })}</p>
          <div className="flex gap-2">
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}
              className="px-3 py-1.5 bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 rounded text-sm disabled:opacity-85 hover:bg-gray-200 dark:hover:bg-gray-700">
              {t('adminContentRemovals.previous')}
            </button>
            <button onClick={() => setPage(p => Math.min(pages, p + 1))} disabled={page === pages}
              className="px-3 py-1.5 bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 rounded text-sm disabled:opacity-85 hover:bg-gray-200 dark:hover:bg-gray-700">
              {t('adminContentRemovals.next')}
            </button>
          </div>
        </div>
      )}

      {/* Removal modal */}
      {modal && (
        <RemoveModal
          item={modal.item}
          type={modal.type}
          onConfirm={modal.type === 'bids' ? handleRemoveBid : handleRemoveReview}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
