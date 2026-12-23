// Admin pay-run visibility (finding 25): list every restaurant's pay runs
// with status, totals, and linked payout totals, plus a detail view showing
// the actual payout links. A finalized run with no links is visibly
// unpaid; only a paid run (links covering total pay) reads as paid.
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../lib/adminApi';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';
import AuditQueuePager from '../../lib/AuditQueuePager';

const PAGE_SIZE = 50;
const STATUSES = ['all', 'draft', 'finalized', 'paid', 'voided'];

function formatMoney(cents, currency) {
  const n = Number(cents || 0) / 100;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD' }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency || ''}`;
  }
}

export default function RestaurantPayRuns() {
  const { t } = useTranslation();
  const [status, setStatus] = useState('all');
  const [restaurantId, setRestaurantId] = useState('');
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState('');
  const [detailRunId, setDetailRunId] = useState(null);

  const { data, loading, error: loadError, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/admin/restaurant-pay-runs', {
      signal,
      params: {
        ...(status !== 'all' ? { status } : {}),
        ...(restaurantId.trim() ? { restaurant_id: restaurantId.trim() } : {}),
        limit: PAGE_SIZE,
        offset,
      },
    });
    setTotal(Number(body?.total || 0));
    return { payRuns: body?.payRuns || [] };
  }, [status, restaurantId, offset]);

  const payRuns = data?.payRuns || [];

  const loadDetail = useCallback(async (id) => {
    setDetailRunId(id);
    setDetailError('');
    try {
      const { data: body } = await adminApi.get(`/admin/restaurant-pay-runs/${id}`);
      setDetail(body?.payRun || null);
    } catch (err) {
      // Domain 7 #23: clear any stale detail so the error can never render
      // under another run's card; the error is keyed to this run below.
      setDetail(null);
      setDetailError(err?.response?.data?.error || err.message || t('restaurantPayRuns.detailFailed'));
    }
  }, [t]);

  useEffect(() => { setOffset(0); }, [status, restaurantId]);

  return (
    <div className="p-6">
      <h1 className="text-fg-white text-xl font-bold mb-1">{t('restaurantPayRuns.title')}</h1>
      <p className="text-fg-gray-muted text-sm mb-4">{t('restaurantPayRuns.subtitle')}</p>

      <div className="flex gap-2 mb-4 flex-wrap">
        {STATUSES.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => { setStatus(key); setDetail(null); setDetailRunId(null); setDetailError(''); }}
            className={`px-3 py-1.5 rounded-lg text-sm font-semibold ${status === key ? 'bg-solid-orange text-on-solid' : 'bg-surf-slate-800 text-fg-gray hover:bg-surf-slate-700'}`}
          >
            {t(`restaurantPayRuns.status.${key}`)}
          </button>
        ))}
        <input
          value={restaurantId}
          onChange={(event) => setRestaurantId(event.target.value)}
          placeholder={t('restaurantPayRuns.restaurantFilter')}
          inputMode="numeric"
          className="rounded-lg bg-surf-slate-800 border border-line-slate-700 px-3 py-1.5 text-sm text-fg-white placeholder:text-fg-gray-muted"
        />
      </div>

      {loading && <p className="text-fg-gray-muted">{t('common.loading')}</p>}
      {loadError && !loading && (
        <AdminErrorState message={loadError?.message || t('restaurantPayRuns.loadFailed')} onRetry={reload} />
      )}
      {!loading && !loadError && payRuns.length === 0 && (
        <p className="text-fg-gray-muted">{t('restaurantPayRuns.empty')}</p>
      )}

      {!loading && !loadError && payRuns.length > 0 && (
        <div className="space-y-3">
          {payRuns.map((run) => {
            const totals = run.totals || {};
            const totalPay = Number(totals.total_pay_cents || 0);
            const linked = Number(run.linked_payout_cents || 0);
            return (
              <div key={run.id} className="bg-surf-slate-900 border border-line-slate-700 rounded-xl p-4">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div>
                    <p className="text-fg-white font-semibold">
                      {run.restaurant_name || t('restaurantPayRuns.unknownRestaurant')} · {t('restaurantPayRuns.run', { id: run.id })}
                      {' · '}{t(`restaurantPayRuns.status.${run.status}`)}
                    </p>
                    <p className="text-fg-gray-muted text-sm mt-1">
                      {t('restaurantPayRuns.period', { from: String(run.period_from || '').slice(0, 10), to: String(run.period_to || '').slice(0, 10) })}
                      {' · '}{t('restaurantPayRuns.totalPay', { amount: formatMoney(totalPay, run.totals?.currency || 'USD') })}
                      {' · '}{t('restaurantPayRuns.linked', { amount: formatMoney(linked, run.totals?.currency || 'USD'), count: run.payout_link_count || 0 })}
                    </p>
                    {run.status === 'finalized' && linked < totalPay && (
                      <p className="text-fg-amber text-sm mt-1">{t('restaurantPayRuns.finalizedUnpaid')}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => (detail?.id === run.id ? setDetail(null) : loadDetail(run.id))}
                    className="px-3 py-1.5 rounded-lg bg-surf-slate-700 text-fg-white text-sm font-semibold hover:bg-surf-slate-600 shrink-0"
                  >
                    {detail?.id === run.id ? t('restaurantPayRuns.hideDetail') : t('restaurantPayRuns.showDetail')}
                  </button>
                </div>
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

      {!loading && !loadError && total > 0 && (
        <AuditQueuePager offset={offset} limit={PAGE_SIZE} total={total} busy={loading} onChange={setOffset} />
      )}
    </div>
  );
}
