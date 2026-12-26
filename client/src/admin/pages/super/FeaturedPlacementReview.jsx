import '../../../styles/FoodExperience.css';
import '../../../styles/AdminRestaurantExperience.css';
import '../FoodAdminOperations.css';
// Featured placement review queue: businesses request featured placement
// for their restaurants from the promote page, and an admin fulfills the
// request here. Lists requests by status (requested first) with Contact /
// Approve (restaurant + rank + duration) / Decline (reason required) /
// Revoke actions, plus a live view of currently featured restaurants.
// Plain admin route: the server owns authorization on
// /api/admin/featured-placements.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Loader2,
  Megaphone,
  RefreshCw,
  Star,
  Undo2,
  XCircle,
} from 'lucide-react';
import adminApi from '../../../lib/adminApi';
import { formatCreditDateTime } from '../../../lib/creditDateTime';

const STATUSES = ['requested', 'contacted', 'approved', 'declined', 'closed', 'all'];

function getErrorMessage(error, fallback, t) {
  return error?.response?.data?.message || error?.response?.data?.error || fallback || t('errors.generic');
}

function dateTime(value, t) {
  return formatCreditDateTime(
    value,
    value ? t('featuredPlacements.admin.unknownTime') : t('featuredPlacements.admin.unknownTime'),
  );
}

function statusTone(status) {
  switch (status) {
    case 'approved':
      return 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald';
    case 'requested':
      return 'border-line-sky-500/65 bg-sky-500/10 text-fg-sky';
    case 'contacted':
      return 'border-line-violet-500/65 bg-violet-500/10 text-fg-violet';
    case 'declined':
      return 'border-line-red-500/65 bg-red-500/10 text-fg-red';
    case 'closed':
      return 'border-line-gray-600/70 bg-gray-100/40 dark:bg-gray-800/40 text-fg-gray dark:text-gray-400';
    default:
      return 'border-gray-300 dark:border-gray-700 bg-white/70 dark:bg-gray-900/70 text-fg-gray dark:text-gray-400';
  }
}

function StatusBadge({ status }) {
  const { t } = useTranslation();
  const label = {
    requested: t('featuredPlacements.admin.statusRequested'),
    contacted: t('featuredPlacements.admin.statusContacted'),
    approved: t('featuredPlacements.admin.statusApproved'),
    declined: t('featuredPlacements.admin.statusDeclined'),
    closed: t('featuredPlacements.admin.statusClosed'),
  }[status] || String(status || '').replace(/_/g, ' ');
  return (
    <span className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] ${statusTone(status)}`}>
      {label}
    </span>
  );
}

function SectionHeader({ eyebrow, title, detail, action }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        {eyebrow && <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-orange">{eyebrow}</p>}
        <h2 className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{title}</h2>
        {detail && <p className="mt-1 text-sm leading-6 text-fg-gray-muted">{detail}</p>}
      </div>
      {action}
    </div>
  );
}

function DecisionDialog({ modal, busy, onChange, onClose, onConfirm }) {
  const { t } = useTranslation();
  const dialogRef = useRef(null);
  useEffect(() => {
    if (!modal) return;
    const node = dialogRef.current;
    const opener = document.activeElement;
    if (node && !node.open) node.showModal();
    node?.querySelector('[data-featured-close]')?.focus();
    return () => { if (node?.open) node.close(); if (opener?.isConnected) opener.focus(); };
  }, [Boolean(modal)]);
  if (!modal) return null;
  const needsReason = modal.kind === 'decline';
  const needsPick = modal.kind === 'approve';
  const rank = Number(modal.rank);
  const days = Number(modal.days);
  const rankOk = Number.isInteger(rank) && rank >= 0 && rank <= 1000;
  const daysOk = Number.isInteger(days) && days >= 1 && days <= 365;
  const canConfirm = !busy
    && (!needsReason || modal.reason?.trim())
    && (!needsPick || (modal.restaurantId && rankOk && daysOk));
  return (
    <dialog ref={dialogRef} className="food-experience food-experience--admin afood-modal" aria-labelledby="featured-decision-dialog-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }} onClick={(event) => { if (!busy && event.target === dialogRef.current) onClose(); }}>
      <div className="admin-experience-panel afood-modal-content">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-fg-orange">{t('featuredPlacements.admin.confirmAction')}</p>
            <h2 id="featured-decision-dialog-title" className="mt-2 text-xl font-semibold text-gray-900 dark:text-white">{modal.title}</h2>
          </div>
          <button type="button" data-featured-close disabled={busy} onClick={onClose} className="rounded-lg p-2 text-fg-gray-muted hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-gray-900 dark:hover:text-white" aria-label={t('featuredPlacements.admin.closeDialog')}>
            <XCircle className="h-5 w-5" />
          </button>
        </div>
        <p className="mt-3 text-sm leading-6 text-fg-gray dark:text-gray-400">{modal.description}</p>

        {needsPick && (
          <div className="mt-5 space-y-4">
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
              {t('featuredPlacements.admin.restaurantLabel')} <span className="text-fg-orange">*</span>
              <div className="relative mt-2">
                <select
                  value={modal.restaurantId || ''}
                  onChange={(event) => onChange({ restaurantId: event.target.value })}
                  className="w-full appearance-none rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 pr-10 text-gray-900 dark:text-white outline-none focus:border-line-orange-400"
                >
                  {(modal.restaurants || []).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name || r.id}
                      {isLive(r) ? ` ${t('featuredPlacements.admin.alreadyFeatured')}` : ''}
                    </option>
                  ))}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-fg-gray-muted" />
              </div>
            </label>
            {modal.previousRestaurantId && modal.restaurantId && modal.previousRestaurantId !== String(modal.restaurantId) && (
              <p role="note" className="rounded-xl border border-line-amber-500/65 bg-amber-500/10 px-3 py-2 text-xs text-fg-amber-strong">
                {t('featuredPlacements.admin.approveMovesPlacement')}
              </p>
            )}
            <div className="grid grid-cols-2 gap-4">
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                {t('featuredPlacements.admin.rankLabel')} <span className="text-fg-orange">*</span>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  step={1}
                  value={modal.rank}
                  onChange={(event) => onChange({ rank: event.target.value })}
                  className="mt-2 w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-gray-900 dark:text-white outline-none focus:border-line-orange-400"
                />
              </label>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                {t('featuredPlacements.admin.daysLabel')} <span className="text-fg-orange">*</span>
                <input
                  type="number"
                  min={1}
                  max={365}
                  step={1}
                  value={modal.days}
                  onChange={(event) => onChange({ days: event.target.value })}
                  className="mt-2 w-full rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-gray-900 dark:text-white outline-none focus:border-line-orange-400"
                />
              </label>
            </div>
            <p className="text-xs leading-5 text-fg-gray-muted">{t('featuredPlacements.admin.rankDaysHint')}</p>
            {needsPick && (!rankOk || !daysOk) && (
              <p className="text-xs text-fg-red" role="alert">{t('featuredPlacements.admin.rankDaysInvalid')}</p>
            )}
          </div>
        )}

        {needsReason && (
          <label className="mt-5 block text-sm font-medium text-gray-700 dark:text-gray-300">
            {t('featuredPlacements.admin.declineReasonLabel')} <span className="text-fg-orange">*</span>
            <textarea
              value={modal.reason || ''}
              onChange={(event) => onChange({ reason: event.target.value })}
              rows={3}
              maxLength={500}
              placeholder={t('featuredPlacements.admin.declineReasonPlaceholder')}
              className="mt-2 w-full resize-y rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-950 px-3 py-3 text-gray-900 dark:text-white placeholder:text-fg-gray outline-none focus:border-line-orange-400"
            />
          </label>
        )}

        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={busy} className="rounded-xl border border-gray-300 dark:border-gray-700 px-4 py-3 text-sm font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">{t('common.cancel')}</button>
          <button type="button" onClick={onConfirm} disabled={!canConfirm} className="inline-flex items-center justify-center gap-2 rounded-xl bg-solid-orange px-4 py-3 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:opacity-85">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {modal.confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}

// P1-314: a placement is live only while featured_until is in the future;
// the stale is_featured flag alone kept offering Revoke on expired features.
function isLive(r) {
  return Boolean(r?.is_featured) && (!r.featured_until || new Date(r.featured_until).getTime() > Date.now());
}

function currentlyFeatured(restaurants) {
  return (restaurants || []).filter(isLive);
}

function isExpiredPlacement(request) {
  if (request?.status !== 'approved' || request.featured_restaurant_id == null) return false;
  const placed = (request.restaurants || []).find((r) => String(r.id) === String(request.featured_restaurant_id));
  return !isLive(placed);
}

export default function FeaturedPlacementReview() {
  const { t } = useTranslation();
  const [requests, setRequests] = useState([]);
  const [featured, setFeatured] = useState([]);
  const [approvedLookup, setApprovedLookup] = useState([]);
  const [status, setStatus] = useState('requested');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const requestRef = useRef(0);
  const [loadedStatus, setLoadedStatus] = useState(null);

  const load = useCallback(async (nextStatus = status) => {
    const requestId = ++requestRef.current;
    setLoading(true);
    setError('');
    try {
      const needApproved = nextStatus !== 'approved' && nextStatus !== 'all';
      const [listRes, featuredRes, approvedRes] = await Promise.all([
        adminApi.get('/admin/featured-placements', { params: { status: nextStatus } }),
        adminApi.get('/admin/featured-placements/featured'),
        needApproved ? adminApi.get('/admin/featured-placements', { params: { status: 'approved' } }) : null,
      ]);
      if (requestId !== requestRef.current) return;
      setLoadedStatus(nextStatus);
      setRequests(listRes.data?.items || []);
      setApprovedLookup(approvedRes?.data?.items || []);
      setFeatured(featuredRes.data?.items || []);
    } catch (err) {
      if (requestId !== requestRef.current) return;
      setLoadedStatus(null);
      setError(getErrorMessage(err, t('featuredPlacements.admin.loadFailed'), t));
    } finally {
      if (requestId === requestRef.current) setLoading(false);
    }
  }, [status, t]);

  useEffect(() => { load(); return () => { requestRef.current += 1; }; }, [load]);

  const changeStatus = (next) => {
    if (next !== status) setLoadedStatus(null);
    setStatus(next);
    setNotice('');
  };

  const runAction = async (id, action, body) => {
    setBusyId(`${action}:${id}`);
    setError('');
    try {
      await adminApi.post(`/admin/featured-placements/${id}/${action}`, body || {});
      setNotice(t(`featuredPlacements.admin.${action}Done`));
      await load();
    } catch (err) {
      setError(getErrorMessage(err, t('featuredPlacements.admin.actionFailed'), t));
    } finally {
      setBusyId(null);
    }
  };

  const openApprove = (request, { renew = false } = {}) => {
    const restaurants = request.restaurants || [];
    const placed = restaurants.find((r) => String(r.id) === String(request.featured_restaurant_id));
    const preselect = placed || currentlyFeatured(restaurants)[0] || restaurants[0];
    setModal({
      kind: 'approve',
      renew,
      previousRestaurantId: request.featured_restaurant_id != null ? String(request.featured_restaurant_id) : null,
      request,
      restaurants,
      restaurantId: preselect ? String(preselect.id) : '',
      rank: '10',
      days: '30',
      title: renew ? t('featuredPlacements.admin.renewTitle') : t('featuredPlacements.admin.approveTitle'),
      confirmLabel: renew ? t('featuredPlacements.admin.renew') : t('featuredPlacements.admin.approve'),
      description: t('featuredPlacements.admin.approveDescription', { business: request.business_name || t('featuredPlacements.admin.unknownBusiness') }),
    });
  };

  const openDecline = (request) => {
    setModal({
      kind: 'decline',
      request,
      reason: '',
      title: t('featuredPlacements.admin.declineTitle'),
      confirmLabel: t('featuredPlacements.admin.decline'),
      description: t('featuredPlacements.admin.declineDescription', { business: request.business_name || t('featuredPlacements.admin.unknownBusiness') }),
    });
  };

  const openRevoke = (request) => {
    const live = currentlyFeatured(request.restaurants);
    const placed = (request.restaurants || []).filter((r) => String(r.id) === String(request.featured_restaurant_id));
    const named = live.length ? live : placed;
    setModal({
      kind: 'revoke',
      request,
      title: t('featuredPlacements.admin.revokeTitle'),
      confirmLabel: t('featuredPlacements.admin.revoke'),
      description: t('featuredPlacements.admin.revokeDescription', {
        business: request.business_name || t('featuredPlacements.admin.unknownBusiness'),
        restaurant: named.map((r) => r.name || r.id).join(', '),
      }),
    });
  };

  const confirmDecision = async () => {
    if (!modal || busy) return;
    const { kind, request, reason, restaurantId, rank, days } = modal;
    if (kind === 'decline' && !reason?.trim()) return;
    setBusy(true);
    try {
      if (kind === 'approve') {
        await adminApi.post(`/admin/featured-placements/${request.id}/approve`, {
          restaurantId,
          rank: Number(rank),
          days: Number(days),
        });
      } else if (kind === 'decline') {
        await adminApi.post(`/admin/featured-placements/${request.id}/decline`, { note: reason.trim() });
      } else if (kind === 'revoke') {
        await adminApi.post(`/admin/featured-placements/${request.id}/revoke`, {});
      }
      setNotice(t(`featuredPlacements.admin.${kind}Done`));
      setModal(null);
      await load();
    } catch (err) {
      setError(getErrorMessage(err, t('featuredPlacements.admin.actionFailed'), t));
    } finally {
      setBusy(false);
    }
  };

  const actionsFor = (request) => {
    switch (request.status) {
      case 'requested':
        return ['contact', 'approve', 'decline'];
      case 'contacted':
        return ['approve', 'decline'];
      case 'approved':
        // Live or expired, an approved placement can be renewed (the server's
        // same-request re-approval) or revoked (P1-314).
        return request.featured_restaurant_id != null ? ['renew', 'revoke'] : [];
      default:
        return [];
    }
  };

  const actionButtonClass = (kind) => {
    if (kind === 'approve' || kind === 'renew') return 'rounded-lg bg-solid-emerald px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-emerald-hover';
    if (kind === 'contact') return 'rounded-lg border border-line-violet-500/65 px-3 py-2 text-xs font-semibold text-fg-violet hover:bg-violet-500/10';
    if (kind === 'decline') return 'rounded-lg border border-line-red-500/65 px-3 py-2 text-xs font-semibold text-fg-red hover:bg-red-500/10';
    return 'rounded-lg border border-line-amber-500/65 px-3 py-2 text-xs font-semibold text-fg-amber hover:bg-amber-500/10';
  };

  const actionIcon = (kind) => {
    if (kind === 'approve' || kind === 'renew') return <CheckCircle2 className="h-3.5 w-3.5" />;
    if (kind === 'contact') return <Megaphone className="h-3.5 w-3.5" />;
    if (kind === 'decline') return <XCircle className="h-3.5 w-3.5" />;
    return <Undo2 className="h-3.5 w-3.5" />;
  };

  const openAction = (kind, request) => {
    if (kind === 'approve') return openApprove(request);
    if (kind === 'renew') return openApprove(request, { renew: true });
    if (kind === 'decline') return openDecline(request);
    if (kind === 'revoke') return openRevoke(request);
    return runAction(request.id, 'contact');
  };

  const placementForFeatured = (restaurantId) => [...requests, ...approvedLookup].find(
    (r) => String(r.featured_restaurant_id) === String(restaurantId)
      || currentlyFeatured(r.restaurants).some((x) => String(x.id) === String(restaurantId)),
  );

  return (
    <div className="food-experience food-experience--admin afood-page afood-featured">
      <div className="mx-auto max-w-6xl space-y-5">
        <section className="admin-experience-panel">
          <SectionHeader
            eyebrow={t('featuredPlacements.admin.eyebrow')}
            title={t('featuredPlacements.admin.title')}
            detail={t('featuredPlacements.admin.subtitle')}
            action={(
              <button type="button" onClick={() => load()} disabled={loading} className="inline-flex items-center gap-2 rounded-xl border border-gray-300 dark:border-gray-700 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-85">
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                {t('featuredPlacements.admin.refresh')}
              </button>
            )}
          />

          {error && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-line-red-500/65 bg-red-500/12 px-3 py-2 text-sm text-fg-red" role="alert">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="mt-4 flex items-start gap-2 rounded-xl border border-line-emerald-500/65 bg-emerald-500/12 px-3 py-2 text-sm text-fg-emerald" role="status">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          <div className="mt-6">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-white">
              <Star className="h-4 w-4 text-fg-amber" />
              {t('featuredPlacements.admin.featuredNowTitle')}
            </h3>
            {loading || (loadedStatus !== status && !error) ? (
              <div className="mt-3 flex items-center gap-2 text-sm text-fg-gray-muted" aria-busy="true">
                <Loader2 className="h-4 w-4 animate-spin" />
                {t('featuredPlacements.admin.loading')}
              </div>
            ) : loadedStatus !== status ? null : !featured.length ? (
              <p className="mt-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/35 dark:bg-gray-950/35 p-4 text-sm text-fg-gray-muted">{t('featuredPlacements.admin.featuredNowEmpty')}</p>
            ) : (
              <div className="afood-summary-grid mt-3">
                {featured.map((restaurant) => {
                  const placement = placementForFeatured(restaurant.id);
                  const revoking = busyId === `revoke:${placement?.id}`;
                  return (
                    <div key={restaurant.id} className="flex items-start justify-between gap-3 rounded-xl border border-line-amber-500/55 bg-amber-500/5 p-4">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-gray-900 dark:text-white">{restaurant.name || restaurant.display_name || restaurant.id}</p>
                        <p className="mt-1 text-xs text-fg-gray-muted">
                          {t('featuredPlacements.admin.featuredRank', { rank: restaurant.featured_rank ?? '—' })}
                          {restaurant.featured_until && ` · ${t('featuredPlacements.admin.featuredUntil', { date: dateTime(restaurant.featured_until, t) })}`}
                        </p>
                        {placement?.business_name && (
                          <p className="mt-1 truncate text-xs text-fg-gray-muted">{placement.business_name}</p>
                        )}
                      </div>
                      {placement && (
                        <button
                          type="button"
                          onClick={() => openRevoke(placement)}
                          disabled={!!busyId}
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-line-amber-500/65 px-3 py-2 text-xs font-semibold text-fg-amber hover:bg-amber-500/10 disabled:opacity-85"
                        >
                          {revoking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />}
                          {t('featuredPlacements.admin.revoke')}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        <section className="admin-experience-panel">
          <SectionHeader
            title={t('featuredPlacements.admin.requestsTitle')}
            detail={t('featuredPlacements.admin.requestsDetail')}
          />

          <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label={t('featuredPlacements.admin.filterLabel')}>
            {STATUSES.map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={status === value}
                onClick={() => changeStatus(value)}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${status === value ? 'border-line-orange-500/85 bg-orange-500/10 text-fg-orange-strong' : 'border-gray-300 dark:border-gray-700 text-fg-gray dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800'}`}
              >
                {t(`featuredPlacements.admin.filter${value[0].toUpperCase()}${value.slice(1)}`)}
              </button>
            ))}
          </div>

          <div className="mt-5">
            {loading || (loadedStatus !== status && !error) ? (
              <div className="flex items-center gap-2 text-sm text-fg-gray-muted" aria-busy="true">
                <Loader2 className="h-4 w-4 animate-spin" />
                {t('featuredPlacements.admin.loading')}
              </div>
            ) : loadedStatus !== status ? null : !requests.length ? (
              <div className="rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50/35 dark:bg-gray-950/35 p-6 text-center">
                <p className="text-sm font-semibold text-gray-900 dark:text-white">{t('featuredPlacements.admin.emptyTitle')}</p>
                <p className="mt-1 text-xs text-fg-gray-muted">{t('featuredPlacements.admin.emptyDetail')}</p>
              </div>
            ) : (
              <div className="space-y-3">
                {requests.map((request) => {
                  const live = currentlyFeatured(request.restaurants);
                  const actions = actionsFor(request);
                  return (
                    <div key={request.id} className="admin-experience-panel afood-featured-record">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusBadge status={request.status} />
                            <span className="text-base font-semibold text-gray-900 dark:text-white">{request.business_name || t('featuredPlacements.admin.unknownBusiness')}</span>
                          </div>
                          <p className="mt-2 text-xs text-fg-gray-muted">
                            {t('featuredPlacements.admin.requestedAt', { date: dateTime(request.created_at, t) })}
                            {request.requested_by_email && ` · ${request.requested_by_email}`}
                            {request.category && ` · ${request.category}`}
                            {request.zip && ` · ${request.zip}`}
                          </p>
                          {request.note && (
                            <p className="mt-2 text-xs leading-5 text-fg-gray dark:text-gray-400">
                              <span className="font-semibold text-gray-700 dark:text-gray-300">{t('featuredPlacements.admin.noteLabel')}</span>{' '}
                              {request.note}
                            </p>
                          )}
                          {request.decided_at && (
                            <p className="mt-1 text-xs text-fg-gray-muted">
                              {t('featuredPlacements.admin.decidedAt', { date: dateTime(request.decided_at, t) })}
                            </p>
                          )}
                          {request.decision_note && (
                            <p className="mt-1 text-xs leading-5 text-fg-gray dark:text-gray-400">
                              <span className="font-semibold text-gray-700 dark:text-gray-300">{t('featuredPlacements.admin.decisionNoteLabel')}</span>{' '}
                              {request.decision_note}
                            </p>
                          )}
                          {isExpiredPlacement(request) && (
                            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-gray-300 dark:border-gray-600 bg-gray-100/60 dark:bg-gray-800/60 px-2.5 py-1 text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                              {t('featuredPlacements.admin.placementExpired')}
                            </p>
                          )}
                          {live.length > 0 && (
                            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-line-amber-500/65 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-fg-amber-strong">
                              <Star className="h-3 w-3" />
                              {t('featuredPlacements.admin.currentlyFeatured', { names: live.map((r) => r.name || r.id).join(', ') })}
                            </p>
                          )}
                        </div>
                        {actions.length > 0 && (
                          <div className="flex shrink-0 flex-wrap gap-2">
                            {actions.map((kind) => {
                              const running = busyId === `${kind}:${request.id}`;
                              return (
                                <button
                                  key={kind}
                                  type="button"
                                  onClick={() => openAction(kind, request)}
                                  disabled={!!busyId}
                                  className={`inline-flex items-center gap-1.5 ${actionButtonClass(kind)} disabled:opacity-85`}
                                >
                                  {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : actionIcon(kind)}
                                  {t(`featuredPlacements.admin.${kind}`)}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      <DecisionDialog
        modal={modal}
        busy={busy}
        onChange={(patch) => setModal((prev) => (prev ? { ...prev, ...patch } : prev))}
        onClose={() => { if (!busy) setModal(null); }}
        onConfirm={confirmDecision}
      />
    </div>
  );
}
