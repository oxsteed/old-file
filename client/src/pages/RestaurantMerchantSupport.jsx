import TenantIdentity, { PoweredByOxSteed } from '../components/TenantIdentity';
import '../styles/FoodExperience.css';
import './RestaurantSupportExperience.css';
import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import PageMeta from '../components/PageMeta';
import { listMyFoodRestaurants } from '../api/food';
import { createMessageRequestId } from '../lib/messageRequestId';
import SectionLoadError from '../components/SectionLoadError';

// Merchant restaurant support surface (finding 7): list and detail for one
// restaurant, calling the merchant endpoints (/:restaurantId/support/cases)
// with respond, assign, offer-resolution, resolve, and escalate actions.
// This is deliberately separate from the customer detail page, which calls
// the customer endpoints and would reject an operator who is not the case's
// customer.
const PAGE_LIMIT = 50;

// D-3152: translated fallback only; raw server English never renders.
function serverErrorMessage(_err, fallback) {
  return fallback;
}

export default function RestaurantMerchantSupport() {
  const { t } = useTranslation();
  const { caseId } = useParams();
  const [searchParams] = useSearchParams();
  const [restaurants, setRestaurants] = useState([]);
  const [restaurantId, setRestaurantId] = useState(searchParams.get('restaurantId') || '');
  const [cases, setCases] = useState([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [status, setStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState('');
  const [reply, setReply] = useState('');
  const [assignTo, setAssignTo] = useState('');
  const [offerResolution, setOfferResolution] = useState('');
  const [offerAmount, setOfferAmount] = useState('');
  const [resolveNote, setResolveNote] = useState('');
  const [escalateReason, setEscalateReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [restaurantsError, setRestaurantsError] = useState(false);

  // The detail link carries ?restaurantId=, so sync it when navigation
  // changes the query without remounting this component.
  useEffect(() => {
    const queryRestaurantId = searchParams.get('restaurantId');
    if (queryRestaurantId && queryRestaurantId !== restaurantId) setRestaurantId(queryRestaurantId);
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadRestaurants = () => {
    listMyFoodRestaurants()
      .then((rows) => {
        setRestaurants(rows || []);
        setRestaurantsError(false);
        if (!restaurantId && rows?.length) setRestaurantId(String(rows[0].id));
      })
      // D-3152: tenant list failure warns with exact retry; the known
      // restaurant identity is never replaced by an empty selector.
      .catch(() => setRestaurantsError(true));
  };
  useEffect(() => { loadRestaurants(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const loadList = async (nextOffset) => {
    if (!restaurantId) return;
    setLoading(true);
    setLoadError('');
    try {
      const response = await api.get(`/restaurants/${restaurantId}/support/cases`, {
        timeout: 15000,
        params: { ...(status ? { status } : {}), limit: PAGE_LIMIT, offset: nextOffset },
      });
      setCases(response.data?.cases || []);
      setTotal(response.data?.total ?? 0);
    } catch (err) {
      setLoadError(serverErrorMessage(err, t('restaurantSupport.loadFailed')));
      // D-3152: stale cases stay under the load warning.
    } finally {
      setLoading(false);
    }
  };

  const loadDetail = async () => {
    if (!restaurantId || !caseId) return;
    setDetailError('');
    try {
      const response = await api.get(`/restaurants/${restaurantId}/support/cases/${caseId}`, { timeout: 15000 });
      setDetail(response.data);
    } catch (err) {
      setDetailError(serverErrorMessage(err, t('restaurantSupport.loadFailed')));
    }
  };

  useEffect(() => { loadList(offset); }, [restaurantId, status, offset]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadDetail(); }, [restaurantId, caseId]); // eslint-disable-line react-hooks/exhaustive-deps

  const runAction = async (path, body, successKey) => {
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      await api.post(`/restaurants/${restaurantId}/support/cases/${caseId}${path}`, body, {
        ...(path === '/respond' ? { headers: { 'Idempotency-Key': createMessageRequestId() } } : {}),
      });
      setNotice(t(successKey));
      await loadDetail();
    } catch (err) {
      setActionError(serverErrorMessage(err, t('restaurantSupport.actionFailed')));
    } finally {
      setBusy(false);
    }
  };

  const selectedRestaurant = restaurants.find((restaurant) => String(restaurant.id) === String(restaurantId));
  const supportCase = detail?.case || null;
  const messages = detail?.messages || [];
  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + PAGE_LIMIT, total);

  return (
    <div className="min-h-screen food-experience food-experience--operator restaurant-support-experience restaurant-support-experience--merchant">
      <PageMeta title={t('restaurantSupport.merchantTitle')} />
      <div className="mx-auto max-w-5xl px-4 py-8">
        {selectedRestaurant && <TenantIdentity name={selectedRestaurant.display_name || selectedRestaurant.name} logoUrl={selectedRestaurant.logo_url} headingLevel={null} size="md" />}
        <h1 className="text-2xl font-bold">{t('restaurantSupport.merchantTitle')}</h1>
        <p className="mt-1 text-sm text-fg-slate-muted">{t('restaurantSupport.merchantSubtitle')}</p>

        {restaurantsError && <div className="mt-4"><SectionLoadError compact onRetry={loadRestaurants} /></div>}
        <div className="restaurant-support-filter">
          <select aria-label={t('support.restaurant')} value={restaurantId} onChange={(event) => { setRestaurantId(event.target.value); setOffset(0); }} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white">
            {restaurants.map((restaurant) => (
              <option key={restaurant.id} value={restaurant.id}>{restaurant.display_name || restaurant.name || `#${restaurant.id}`}</option>
            ))}
          </select>
          <select aria-label={t('restaurantSupport.allStatuses')} value={status} onChange={(event) => { setStatus(event.target.value); setOffset(0); }} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white">
            <option value="">{t('restaurantSupport.allStatuses')}</option>
            {['new', 'awaiting_restaurant', 'awaiting_customer', 'awaiting_oxsteed', 'investigating', 'resolution_offered', 'resolved', 'closed', 'reopened', 'escalated'].map((value) => (
              <option key={value} value={value}>{value}</option>
            ))}
          </select>
        </div>

        {caseId ? (
          <div className="mt-6 space-y-6">
            <Link to={`/restaurants/merchant/support?restaurantId=${restaurantId}`} className="text-sm text-fg-orange-muted hover:underline">
              {t('restaurantSupport.backToQueue')}
            </Link>
            {detailError && <p role="alert" className="text-sm text-fg-red">{detailError}</p>}
            {!detailError && !supportCase && <p className="text-sm text-fg-slate-muted">{t('common.loading')}</p>}
            {supportCase && (
              <>
                <div>
                  <h2 className="text-xl font-bold">{supportCase.public_case_number || `#${supportCase.id}`} · {supportCase.title || supportCase.issue_type}</h2>
                  <div className="restaurant-support-case-meta"><span className="restaurant-support-status" data-case-status={supportCase.status}>{String(supportCase.status || "").replace(/_/g, " ")}</span><span className="text-sm text-fg-slate-muted">{supportCase.owner_type}</span></div>
                  <p className="mt-2 text-sm text-fg-slate">{supportCase.description}</p>
                </div>
                {actionError && <p role="alert" className="rounded border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">{actionError}</p>}
                {notice && <p role="status" className="rounded border border-line-emerald-500/65 bg-emerald-500/10 px-4 py-3 text-sm text-fg-emerald">{notice}</p>}
                <section className="restaurant-support-panel">
                  <h3 className="font-semibold">{t('restaurantSupport.respondTitle')}</h3>
                  <textarea aria-label={t('restaurantSupport.respondTitle')} value={reply} onChange={(event) => setReply(event.target.value)} rows={4} className="mt-2 w-full rounded-lg bg-surf-slate-800 px-3 py-2 text-fg-white" />
                  <button type="button" disabled={busy || !reply.trim() || Boolean(detailError)} onClick={() => { runAction('/respond', { message: reply.trim() }, 'restaurantSupport.responded'); setReply(''); }} className="mt-2 rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid disabled:opacity-85">
                    {t('restaurantSupport.respond')}
                  </button>
                </section>
                <section className="restaurant-support-panel">
                  <h3 className="font-semibold">{t('restaurantSupport.manageTitle')}</h3>
                  <div className="restaurant-support-action-row">
                    <input aria-label={t('restaurantSupport.assignPlaceholder')} value={assignTo} onChange={(event) => setAssignTo(event.target.value)} placeholder={t('restaurantSupport.assignPlaceholder')} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" />
                    <button type="button" disabled={busy || Boolean(detailError)} onClick={() => runAction('/assign', { assignedToUserId: assignTo || null }, 'restaurantSupport.assigned')} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm font-semibold">{t('restaurantSupport.assign')}</button>
                  </div>
                  <div className="restaurant-support-action-row">
                    <select aria-label={t('restaurantSupport.offerPlaceholder')} value={offerResolution} onChange={(event) => setOfferResolution(event.target.value)} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white">
                      <option value="">{t('restaurantSupport.offerPlaceholder')}</option>
                      {['refund', 'partial_refund', 'store_credit', 'apology_only', 'replacement'].map((value) => (
                        <option key={value} value={value}>{value}</option>
                      ))}
                    </select>
                    <input aria-label={t('restaurantSupport.amountPlaceholder')} value={offerAmount} onChange={(event) => setOfferAmount(event.target.value.replace(/[^0-9]/g, ''))} placeholder={t('restaurantSupport.amountPlaceholder')} inputMode="numeric" className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" />
                    <button type="button" disabled={busy || !offerResolution || Boolean(detailError)} onClick={() => runAction('/offer-resolution', { resolution: offerResolution, amountCents: offerAmount ? Number(offerAmount) : null }, 'restaurantSupport.offered')} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm font-semibold">{t('restaurantSupport.offer')}</button>
                  </div>
                  <div className="restaurant-support-action-row">
                    <input aria-label={t('restaurantSupport.resolveNotePlaceholder')} value={resolveNote} onChange={(event) => setResolveNote(event.target.value)} placeholder={t('restaurantSupport.resolveNotePlaceholder')} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" />
                    <button type="button" disabled={busy} onClick={() => { if (window.confirm(t('restaurantSupport.confirmResolve'))) runAction('/resolve', { note: resolveNote }, 'restaurantSupport.resolved'); }} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm font-semibold">{t('restaurantSupport.resolve')}</button>
                  </div>
                  <div className="restaurant-support-action-row">
                    <input aria-label={t('restaurantSupport.escalatePlaceholder')} value={escalateReason} onChange={(event) => setEscalateReason(event.target.value)} placeholder={t('restaurantSupport.escalatePlaceholder')} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" />
                    <button type="button" disabled={busy} onClick={() => { if (window.confirm(t('restaurantSupport.confirmEscalate'))) runAction('/escalate', { reason: escalateReason }, 'restaurantSupport.escalated'); }} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm font-semibold">{t('restaurantSupport.escalate')}</button>
                  </div>
                </section>
                <section className="restaurant-support-panel">
                  <h3 className="font-semibold">{t('restaurantSupport.messagesTitle')}</h3>
                  {messages.length === 0 && <p className="mt-2 text-sm text-fg-slate-muted">{t('restaurantSupport.noMessages')}</p>}
                  <div className="mt-2 space-y-3">
                    {messages.map((message) => (
                      <div key={message.id} className="rounded-xl bg-surf-slate-900 p-3">
                        <p className="text-xs text-fg-slate-muted">{message.sender_type}{message.internal_note ? ` · ${t('restaurantSupport.internalNote')}` : ''}</p>
                        <p className="mt-1 text-sm text-fg-slate-strong">{message.message}</p>
                      </div>
                    ))}
                  </div>
                </section>
              </>
            )}
          </div>
        ) : (
          <section className="restaurant-support-panel mt-6">
            {loading && <p className="text-sm text-fg-slate-muted">{t('common.loading')}</p>}
            {loadError && !loading && (
              <div>
                <p role="alert" className="text-sm text-fg-red">{loadError}</p>
                <button type="button" onClick={() => loadList(offset)} className="mt-2 rounded-lg bg-surf-slate-800 px-3 py-2 text-sm font-semibold">{t('common.retry')}</button>
              </div>
            )}
            {!loading && !loadError && cases.length === 0 && <p className="text-sm text-fg-slate-muted">{t('restaurantSupport.empty')}</p>}
            {!loading && cases.length > 0 && (
              <div className="space-y-3">
                {cases.map((supportCase) => (
                  <Link key={supportCase.id} to={`/restaurants/merchant/support/cases/${supportCase.id}?restaurantId=${restaurantId}`} className="restaurant-support-record block">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-semibold">{supportCase.public_case_number || `#${supportCase.id}`} · {supportCase.title || supportCase.issue_type}</span>
                      <span className="restaurant-support-status" data-case-status={supportCase.status}>{String(supportCase.status || "").replace(/_/g, " ")}</span>
                    </div>
                    <p className="mt-1 text-sm text-fg-slate-muted">{supportCase.customer_email || ''}</p>
                  </Link>
                ))}
              </div>
            )}
            {!loading && total > 0 && (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                <span className="text-sm text-fg-slate-muted">{t('restaurantSupport.showing', { from, to, total })}</span>
                <button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_LIMIT))} className="rounded-lg bg-surf-slate-800 px-3 py-1.5 text-sm font-semibold disabled:opacity-85">{t('common.previous')}</button>
                <button type="button" disabled={offset + PAGE_LIMIT >= total} onClick={() => setOffset(offset + PAGE_LIMIT)} className="rounded-lg bg-surf-slate-800 px-3 py-1.5 text-sm font-semibold disabled:opacity-85">{t('common.next')}</button>
              </div>
            )}
          </section>
        )}
        <PoweredByOxSteed />
      </div>
    </div>
  );
}
