// Admin pay-run visibility (finding 25): list every restaurant's pay runs
// with status, totals, and linked payout totals, plus a detail view showing
// the actual payout links. A finalized run with no links is visibly
// unpaid; only a paid run (links covering total pay) reads as paid.
import { useCallback, useEffect, useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../lib/adminApi';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';
import { adminMoney as formatMoney, adminStatusTone } from './restaurantAdminMoney';
import '../../../styles/FoodExperience.css';
import '../../../styles/AdminRestaurantExperience.css';
import './RestaurantAdminQueues.css';
import AuditQueuePager from '../../lib/AuditQueuePager';

const PAGE_SIZE = 50;
const STATUSES = ['all', 'draft', 'finalized', 'paid', 'voided'];

export default function RestaurantPayRuns() {
  const { t } = useTranslation();
  const [status, setStatus] = useState('all');
  const [restaurantId, setRestaurantId] = useState('');
  const [offset, setOffset] = useState(0);
  const detailSequence = useRef(0);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState('');
  const [detailRunId, setDetailRunId] = useState(null);

  const filterValue=restaurantId.trim();
  const invalidFilter=!!filterValue && (!/^\d+$/.test(filterValue) || !Number.isSafeInteger(Number(filterValue)) || Number(filterValue)<=0);
  const { data, loading, error: loadError, reload } = useAbortableFetch(async (signal) => {
    if (invalidFilter) throw new Error(t('restaurantPayRuns.loadFailed'));
    const { data: body } = await adminApi.get('/admin/restaurant-pay-runs', {
      signal,
      params: {
        ...(status !== 'all' ? { status } : {}),
        ...(filterValue ? { restaurant_id: filterValue } : {}),
        limit: PAGE_SIZE,
        offset,
      },
    });
    if (!Array.isArray(body?.payRuns) || !Number.isSafeInteger(Number(body?.total))) throw new Error(t('restaurantPayRuns.loadFailed'));
    return { payRuns: body.payRuns, total: Number(body.total), scope: `${status}:${restaurantId}:${offset}` };
  }, [status, restaurantId, offset]);

  const scopeMatches = data?.scope === `${status}:${restaurantId}:${offset}`;
  const payRuns = scopeMatches ? data.payRuns : [];
  const total = scopeMatches ? data.total : 0;

  const loadDetail = useCallback(async (id) => {
    const sequence = ++detailSequence.current;
    setDetailRunId(id);
    setDetail(null);
    setDetailLoading(true);
    setDetailError('');
    try {
      const { data: body } = await adminApi.get(`/admin/restaurant-pay-runs/${id}`);
      if (sequence !== detailSequence.current) return;
      if (String(body?.payRun?.id) !== String(id)) throw new Error(t('restaurantPayRuns.detailFailed'));
      setDetail(body.payRun);
    } catch (err) {
      if (sequence !== detailSequence.current) return;
      // Domain 7 #23: clear any stale detail so the error can never render
      // under another run's card; the error is keyed to this run below.
      setDetail(null);
      setDetailError(err?.response?.data?.error || err.message || t('restaurantPayRuns.detailFailed'));
    } finally { if(sequence===detailSequence.current) setDetailLoading(false); }
  }, [t]);

  useEffect(() => { setOffset(0); detailSequence.current++; setDetail(null); setDetailRunId(null); setDetailError(''); setDetailLoading(false); }, [status, restaurantId]);

  return (
    <div className="food-experience food-experience--admin admin-restaurant-queues admin-experience-stack">
      <h1 className="admin-experience-heading">{t('restaurantPayRuns.title')}</h1>
      <p className="admin-experience-muted">{t('restaurantPayRuns.subtitle')}</p>

      <div className="admin-experience-toolbar admin-queue-filters">
        {STATUSES.map((key) => (
          <button
            key={key}
            type="button" aria-pressed={status === key}
            onClick={() => { setStatus(key); setDetail(null); setDetailRunId(null); setDetailError(''); }}
            className={`px-3 py-1.5 rounded-lg text-sm font-semibold ${status === key ? 'bg-solid-orange text-on-solid' : 'bg-surf-slate-800 text-fg-gray hover:bg-surf-slate-700'}`}
          >
            {t(`restaurantPayRuns.status.${key}`)}
          </button>
        ))}
        <input
          value={restaurantId}
          onChange={(event) => setRestaurantId(event.target.value)}
          aria-invalid={invalidFilter} aria-label={t('restaurantPayRuns.restaurantFilter')} placeholder={t('restaurantPayRuns.restaurantFilter')}
          inputMode="numeric"
          className="rounded-lg bg-surf-slate-800 border border-line-slate-700 px-3 py-1.5 text-sm text-fg-white placeholder:text-fg-gray-muted"
        />
      </div>

      {(loading || !scopeMatches && !loadError) && <p role="status" className="text-fg-gray-muted">{t('common.loading')}</p>}
      {loadError && !loading && (
        <AdminErrorState message={loadError?.message || t('restaurantPayRuns.loadFailed')} onRetry={reload} />
      )}
      {!loading && scopeMatches && !loadError && payRuns.length === 0 && (
        <p className="text-fg-gray-muted">{t('restaurantPayRuns.empty')}</p>
      )}

      {!loading && scopeMatches && !loadError && payRuns.length > 0 && (
        <div className="space-y-3">
          {payRuns.map((run) => {
            const totals = run.totals || {};
            const totalPay = totals.total_pay_cents;
            const linked = run.linked_payout_cents;
            const currency = run.currency_code || totals.currency;
            return (
              <div key={run.id} className="admin-experience-panel admin-payrun-row">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div>
                    <p className="text-fg-white font-semibold">
                      {run.restaurant_name || t('restaurantPayRuns.unknownRestaurant')} · {t('restaurantPayRuns.run', { id: run.id })}
                      {' '}<span className="admin-experience-status" data-tone={adminStatusTone(run.status)}>{t(`restaurantPayRuns.status.${run.status}`)}</span>
                    </p>
                    <p className="text-fg-gray-muted text-sm mt-1">
                      {t('restaurantPayRuns.period', { from: String(run.period_from || '').slice(0, 10), to: String(run.period_to || '').slice(0, 10) })}
                      {' · '}{t('restaurantPayRuns.totalPay', { amount: formatMoney(totalPay, currency) })}
                      {' · '}{t('restaurantPayRuns.linked', { amount: formatMoney(linked, currency), count: run.payout_link_count || 0 })}
                    </p>
                    {run.status === 'finalized' && linked != null && totalPay != null && Number(linked) < Number(totalPay) && (
                      <p className="text-fg-amber text-sm mt-1">{t('restaurantPayRuns.finalizedUnpaid')}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-expanded={detail?.id === run.id} onClick={() => (detail?.id === run.id ? (detailSequence.current++, setDetail(null), setDetailRunId(null)) : loadDetail(run.id))}
                    className="px-3 py-1.5 rounded-lg bg-surf-slate-700 text-fg-white text-sm font-semibold hover:bg-surf-slate-600 shrink-0"
                  >
                    {detail?.id === run.id ? t('restaurantPayRuns.hideDetail') : t('restaurantPayRuns.showDetail')}
                  </button>
                </div>
                {detailRunId === run.id && detailLoading && <p role="status">{t('common.loading')}</p>}
                {detailRunId === run.id && detailError && (
                  <div role="alert" className="mt-4 border-t border-line-slate-700 pt-4">
                    <p className="text-fg-red-muted text-sm">{detailError}</p>
                    <button type="button" onClick={() => loadDetail(run.id)} className="mt-2 px-3 py-1.5 rounded-lg bg-surf-slate-700 text-fg-white text-sm font-semibold hover:bg-surf-slate-600">
                      {t('common.retry')}
                    </button>
                  </div>
                )}
                {detail?.id === run.id && (
                  <div className="mt-4 border-t border-line-slate-700 pt-4 space-y-2">
                    {(detail.payoutLinks || []).length === 0 && (
                      <p className="text-fg-gray-muted text-sm">{t('restaurantPayRuns.noLinks')}</p>
                    )}
                    {(detail.payoutLinks || []).map((link) => (
                      <p key={link.id} className="text-fg-gray text-sm">
                        {t('restaurantPayRuns.linkLine', {
                          payout: link.restaurant_payout_id,
                          amount: formatMoney(link.amount_cents, link.currency_code),
                          status: link.payout_status || '',
                        })}
                      </p>
                    ))}
                    {(detail.lines || []).length > 0 && (
                      <p className="text-fg-gray-muted text-sm">{t('restaurantPayRuns.employees', { count: detail.lines.length })}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!loading && scopeMatches && !loadError && total > 0 && (
        <AuditQueuePager offset={offset} limit={PAGE_SIZE} total={total} busy={loading} onChange={setOffset} />
      )}
    </div>
  );
}
