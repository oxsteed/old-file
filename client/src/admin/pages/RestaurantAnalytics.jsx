import '../../styles/FoodExperience.css';
import '../../styles/AdminRestaurantExperience.css';
import './FoodAdminOperations.css';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import adminApi from '../../lib/adminApi';
import AdminErrorState from '../lib/AdminErrorState';
import { serverErrorMessage } from '../lib/RsdPager';
import { formatCreditMinorUnits } from '../../lib/creditCurrency';

// Admin restaurant analytics roll-up (finding 54, admin half): read-only
// views over the existing merchant report controllers, so an admin can
// compare restaurant performance and verify merchant-reported numbers with
// the same endpoints merchants see. The merchant report surfaces themselves
// are a separate track and are not rebuilt here.
const MAX_COMPARE_IDS = 20;

export default function RestaurantAnalytics() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const [idsInput, setIdsInput] = useState(searchParams.get('restaurantId') || '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [rows, setRows] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [detailError, setDetailError] = useState('');
  const [capNotice, setCapNotice] = useState('');
  const detailRequest = useRef(0);
  const [detailLoading, setDetailLoading] = useState(false);

  const load = async (event) => {
    event?.preventDefault();
    // Domain 7 #22: dedupe first, then cap at 20 so one paste cannot fire
    // hundreds of parallel report requests; say so on screen.
    const parsed = idsInput.split(',').map((value) => Number.parseInt(value.trim(), 10)).filter((value) => Number.isInteger(value) && value > 0);
    const uniqueIds = [...new Set(parsed)];
    if (!uniqueIds.length) {
      setLoadError(t('adminRestaurantAnalytics.idsRequired'));
      return;
    }
    const ids = uniqueIds.slice(0, MAX_COMPARE_IDS);
    setCapNotice(uniqueIds.length > MAX_COMPARE_IDS
      ? t('adminRestaurantAnalytics.capped', { count: MAX_COMPARE_IDS })
      : '');
    setLoading(true);
    detailRequest.current += 1;
    setDetailLoading(false);
    setDetailError('');
    setLoadError('');
    setRows([]);
    setSelected(null);
    try {
      const params = {
        ...(from ? { from_date: from } : {}),
        ...(to ? { to_date: to } : {}),
      };
      const results = await Promise.all(ids.map(async (id) => {
        try {
          const { data } = await adminApi.get(`/admin/super/restaurants/${id}/reports/sales`, { timeout: 15000, params });
          return { id, ok: true, sales: data, params };
        } catch (err) {
          return { id, ok: false, error: serverErrorMessage(err, t('adminRestaurantAnalytics.loadFailed')) };
        }
      }));
      setRows(results);
    } finally {
      setLoading(false);
    }
  };

  const loadDetail = async (id, params) => {
    const requestId = ++detailRequest.current;
    setDetailError('');
    setSelected(null);
    setDetailLoading(true);
    try {
      const [inventory, operations, loyalty] = await Promise.all([
        adminApi.get(`/admin/super/restaurants/${id}/reports/inventory`, { timeout: 15000, params }).then((res) => res.data),
        adminApi.get(`/admin/super/restaurants/${id}/reports/operations`, { timeout: 15000, params }).then((res) => res.data),
        adminApi.get(`/admin/super/restaurants/${id}/reports/loyalty`, { timeout: 15000, params }).then((res) => res.data),
      ]);
      if (requestId === detailRequest.current) setSelected({ id, inventory, operations, loyalty });
    } catch (err) {
      if (requestId === detailRequest.current) setDetailError(serverErrorMessage(err, t('adminRestaurantAnalytics.loadFailed')));
    } finally { if (requestId === detailRequest.current) setDetailLoading(false); }
  };

  return (
    <div className="food-experience food-experience--admin afood-page afood-restaurantanalytics admin-experience-stack">
      <h1 className="admin-experience-heading">{t('adminRestaurantAnalytics.title')}</h1>
      <p className="admin-experience-muted">{t('adminRestaurantAnalytics.subtitle')}</p>

      <form onSubmit={load} className="admin-experience-panel admin-experience-filters afood-filter">
        <input value={idsInput} onChange={(event) => setIdsInput(event.target.value)} placeholder={t('adminRestaurantAnalytics.idsPlaceholder')} aria-label={t('adminRestaurantAnalytics.idsPlaceholder')} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" />
        <input type="date" aria-label={t('auditLogFilter.fromDate')} value={from} onChange={(event) => setFrom(event.target.value)} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" />
        <input type="date" aria-label={t('auditLogFilter.toDate')} value={to} onChange={(event) => setTo(event.target.value)} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" />
        <button type="submit" disabled={loading} className="rounded-lg bg-solid-orange px-3 py-2 text-sm font-semibold text-on-solid disabled:opacity-85">
          {t('adminRestaurantAnalytics.compare')}
        </button>
      </form>

      {loading && <p role="status" className="admin-experience-panel afood-loading">{t('common.loading')}</p>}
      {loadError && !loading && <AdminErrorState message={loadError} onRetry={load} />}
      {capNotice && !loading && <p role="status" className="mb-4 text-sm text-fg-amber">{capNotice}</p>}
      {!loading && rows.length > 0 && (
        <div className="admin-experience-table-wrap">
          <table className="admin-experience-table afood-report-table">
            <thead className="bg-surf-slate-900 text-fg-gray-muted">
              <tr>
                <th className="px-3 py-2">{t('adminRestaurantAnalytics.restaurant')}</th>
                <th className="px-3 py-2">{t('adminRestaurantAnalytics.orders')}</th>
                <th className="px-3 py-2">{t('adminRestaurantAnalytics.revenue')}</th>
                <th className="px-3 py-2">{t('adminRestaurantAnalytics.refunds')}</th>
                <th className="px-3 py-2">{t('adminRestaurantAnalytics.avgTicket')}</th>
                <th className="px-3 py-2">{t('adminRestaurantAnalytics.detail')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-slate-800 text-fg-gray-strong">
              {rows.flatMap((row) => {
                if (!row.ok) return <tr key={row.id}><td>{row.id}</td><td colSpan="5" className="text-fg-red">{row.error}</td></tr>;
                const currencies = row.sales?.currencies?.length ? row.sales.currencies : [row.sales];
                return currencies.map((scope, index) => (
                  <tr key={`${row.id}-${scope?.currency || index}`}>
                    <td><strong>{row.id}</strong><small>{scope?.currency || '—'}</small></td>
                    <td>{scope?.totals?.orders ?? '—'}</td>
                    {['revenue_cents','refunds_cents','avg_ticket_cents'].map(field => <td key={field} className="admin-experience-amount"><bdi>{scope?.currency && scope?.totals?.[field] != null ? formatCreditMinorUnits(scope.totals[field], scope.currency) : '—'}</bdi><small>{scope?.currency || ''}</small></td>)}
                    <td>{index === 0 && <button type="button" onClick={() => loadDetail(row.id, row.params)} className="afood-secondary admin-experience-control">{t('adminRestaurantAnalytics.viewDetail')}</button>}</td>
                  </tr>
                ));
              })}
            </tbody>
          </table>
        </div>
      )}
      {detailError && (
        <div className="mt-4 rounded border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">{detailError}</div>
      )}
      {detailLoading && <p role="status" className="admin-experience-panel afood-loading">{t('common.loading')}</p>}
      {selected && (
        <section className="admin-experience-panel">
          <h2 className="mb-3 font-semibold text-fg-white">{t('adminRestaurantAnalytics.detailTitle', { id: selected.id })}</h2>
          <p className="text-sm text-fg-gray">
            {t('adminRestaurantAnalytics.inventoryCounts', {
              low: selected.inventory?.low_stock_count ?? 0,
              out: selected.inventory?.out_of_stock_count ?? 0,
            })}
          </p>
          <p className="mt-1 text-sm text-fg-gray">
            {t('adminRestaurantAnalytics.inventoryTransitCounts', {
              count: selected.inventory?.in_transit_count ?? 0,
              quantity: selected.inventory?.in_transit_quantity ?? 0,
              overdue: selected.inventory?.in_transit_overdue_count ?? 0,
              discrepancy: selected.inventory?.transfer_discrepancy_quantity ?? 0,
              restocked: selected.inventory?.refund_restocked_dish_units ?? 0,
            })}
          </p>
          <p className="mt-1 text-sm text-fg-gray">
            {t('adminRestaurantAnalytics.operationsCounts', {
              checklists: selected.operations?.checklists?.completed ?? 0,
              audits: selected.operations?.audits?.completed ?? 0,
              actions: selected.operations?.audits?.open_corrective_actions ?? 0,
            })}
          </p>
          {selected.loyalty && (
            <pre className="mt-3 overflow-x-auto rounded bg-surf-slate-800 p-2 text-xs text-fg-gray">
              {JSON.stringify(selected.loyalty, null, 2)}
            </pre>
          )}
        </section>
      )}
    </div>
  );
}
