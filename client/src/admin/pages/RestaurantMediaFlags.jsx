import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import ConfirmDialog from '../lib/ConfirmDialog';
import RsdPager, { serverErrorMessage } from '../lib/RsdPager';
import { adminDateTime } from '../lib/formatters';
import { restaurantMediaStatusLabel } from '../lib/restaurantAdminPresentation';
import '../../styles/FoodExperience.css';
import '../../styles/AdminRestaurantExperience.css';
import './RestaurantAdminOperations.css';

// Dedicated restaurant media-flag queue (finding 21). The general MediaFlags
// page links here; this page owns the restaurant queue with pagination,
// a total, a restaurant filter, audited review, and unhide/restore.
const PAGE_LIMIT = 50;

export default function RestaurantMediaFlags() {
  const { t } = useTranslation();
  const [status, setStatus] = useState('open');
  const [restaurantId, setRestaurantId] = useState('');
  const [offset, setOffset] = useState(0);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(null);

  const scopeKey = JSON.stringify([status, restaurantId, offset]);
  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;
  const { data, loading, error: loadError, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/admin/restaurant-media/flags', {
      signal,
      timeout: 15000,
      params: {
        status,
        ...(restaurantId ? { restaurantId } : {}),
        limit: PAGE_LIMIT,
        offset,
      },
    });
    if (!Array.isArray(body?.flags)) throw new Error(t('adminRestaurantMediaFlags.loadFailed'));
    return { scopeKey, flags: body.flags, total: body.total };
  }, [status, restaurantId, offset]);

  const scoped = data?.scopeKey === scopeKey ? data : null;
  const flags = scoped?.flags || [];
  const total = scoped?.total;
  const awaitingScope = loading || (!scoped && !loadError);
  const clearReview = () => { setConfirm(null); setNote(''); setActionError(''); setNotice(''); };
  const applyFilter = (setter) => (event) => {
    clearReview();
    setter(event.target.value);
    setOffset(0);
  };

  const runReview = async (flag, action) => {
    if (!scoped || !flags.some(item=>item.id===flag.id) || busy) return;
    const startedScope = scopeKey;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      await adminApi.post(`/admin/restaurant-media/flags/${flag.id}/review`, { action, note: note || undefined });
      if (scopeRef.current !== startedScope) return;
      setNotice(t('adminRestaurantMediaFlags.reviewDone'));
      setNote('');
      reload();
    } catch (err) {
      if (scopeRef.current === startedScope) setActionError(serverErrorMessage(err, t('adminRestaurantMediaFlags.actionFailed')));
    } finally {
      setBusy(false);
    }
  };

  const runRestore = async (flag) => {
    if (!scoped || !flags.some(item=>item.id===flag.id) || busy) return;
    const startedScope = scopeKey;
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      await adminApi.post(`/admin/restaurant-media/media/${flag.media_id}/restore`, {});
      if (scopeRef.current !== startedScope) return;
      setNotice(t('adminRestaurantMediaFlags.restoreDone'));
      reload();
    } catch (err) {
      if (scopeRef.current === startedScope) setActionError(serverErrorMessage(err, t('adminRestaurantMediaFlags.actionFailed')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="food-experience food-experience--admin restaurant-admin-operations p-6">
      <h1 className="admin-experience-heading">{t('adminRestaurantMediaFlags.title')}</h1>
      <p className="mb-4 admin-experience-muted">{t('adminRestaurantMediaFlags.subtitle')}</p>

      <div className="mb-4 admin-experience-panel admin-experience-filters">
        <select aria-label={t('adminRestaurantMediaFlags.statusLabel')} value={status} onChange={applyFilter(setStatus)} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white">
          {['open', 'resolved', 'dismissed'].map((value) => (
            <option key={value} value={value}>{restaurantMediaStatusLabel(t,value)}</option>
          ))}
        </select>
        <input
          aria-label={t('adminRestaurantMediaFlags.restaurantIdPlaceholder')}
          value={restaurantId}
          onChange={applyFilter(setRestaurantId)}
          placeholder={t('adminRestaurantMediaFlags.restaurantIdPlaceholder')}
          inputMode="numeric"
          className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white"
        />
        <input
          aria-label={t('adminRestaurantMediaFlags.reviewNotePlaceholder')}
          data-track-private
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={t('adminRestaurantMediaFlags.reviewNotePlaceholder')}
          className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white"
        />
      </div>

      {actionError && (
        <div className="mb-4 rounded border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">{actionError}</div>
      )}
      {notice && (
        <div className="mb-4 rounded border border-line-emerald-500/65 bg-emerald-500/10 px-4 py-3 text-sm text-fg-emerald">{notice}</div>
      )}
      {awaitingScope && <p role="status" className="admin-experience-muted">{t('common.loading')}</p>}
      {loadError && !loading && (
        <AdminErrorState message={serverErrorMessage(loadError, t('adminRestaurantMediaFlags.loadFailed'))} onRetry={reload} />
      )}
      {!awaitingScope && !loadError && flags.length === 0 && (
        <p className="text-fg-gray-muted">{t('adminRestaurantMediaFlags.empty')}</p>
      )}
      {!awaitingScope && !loadError && flags.length > 0 && (
        <div className="space-y-3">
          {flags.map((flag) => (
            <div key={flag.id} className="admin-experience-panel">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-semibold text-fg-white">
                  {flag.restaurant_name || t('adminRestaurantMediaFlags.restaurant', { id: flag.restaurant_id })}
                </span>
                <span className="admin-experience-toolbar"><span className="admin-experience-status" data-tone={flag.status==='open'?'pending':'ok'}>{restaurantMediaStatusLabel(t,flag.status)}</span><span className="admin-experience-muted">{flag.reason}</span></span>
              </div>
              <p className="mt-1 text-sm text-fg-gray-muted">{flag.caption || flag.video_url || ''}</p>
              <p className="mt-1 text-xs text-fg-gray-muted">
                {flag.flagged_by_email ? `${t('adminRestaurantMediaFlags.flaggedBy')} ${flag.flagged_by_email} · ` : ''}
                {adminDateTime(flag.created_at)}
                {flag.decided_by_email ? ` · ${t('adminRestaurantMediaFlags.decidedBy')} ${flag.decided_by_email}` : ''}
                {flag.media_status ? ` · ${t('adminRestaurantMediaFlags.mediaStatus', { status: restaurantMediaStatusLabel(t,flag.media_status) })}` : ''}
              </p>
              {flag.note && <p className="mt-1 text-sm text-fg-gray">{flag.note}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {flag.status === 'open' && (
                  <>
                    <button type="button" disabled={busy} onClick={() => setConfirm({ flag, action: 'dismiss', title: t('adminRestaurantMediaFlags.dismiss') })} className="food-button food-button--secondary">
                      {t('adminRestaurantMediaFlags.dismiss')}
                    </button>
                    <button type="button" disabled={busy} onClick={() => setConfirm({ flag, action: 'remove', title: t('adminRestaurantMediaFlags.remove') })} className="food-button food-button--danger">
                      {t('adminRestaurantMediaFlags.remove')}
                    </button>
                  </>
                )}
                {flag.media_status === 'hidden' && (
                  <button type="button" disabled={busy} onClick={() => setConfirm({ flag, action: 'restore', title: t('adminRestaurantMediaFlags.restore') })} className="food-button food-button--secondary">
                    {t('adminRestaurantMediaFlags.restore')}
                  </button>
                )}
              </div>
              {flag.media_status === 'hidden' && (
                <p className="mt-2 text-xs text-fg-gray-muted">{t('adminRestaurantMediaFlags.restoreNote')}</p>
              )}
            </div>
          ))}
        </div>
      )}
      {!awaitingScope && !loadError && total != null && (
        <RsdPager offset={offset} limit={PAGE_LIMIT} total={total} onPage={(page)=>{clearReview();setOffset(page);}} />
      )}
      {confirm && (
        <ConfirmDialog
          open
          title={confirm.title}
          message={t('adminRestaurantMediaFlags.confirmAction')}
          confirmLabel={confirm.title}
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            const { flag, action } = confirm;
            setConfirm(null);
            if (action === 'restore') await runRestore(flag);
            else await runReview(flag, action);
          }}
        />
      )}
    </div>
  );
}
