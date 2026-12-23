import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import adminApi from '../../lib/adminApi';
import AdminErrorState from '../lib/AdminErrorState';
import { serverErrorMessage } from '../lib/RsdPager';
import { adminMoney } from '../lib/formatters';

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
          return { id, ok: true, sales: data };
        } catch (err) {
          return { id, ok: false, error: serverErrorMessage(err, t('adminRestaurantAnalytics.loadFailed')) };
        }
      }));
      setRows(results);
    } finally {
      setLoading(false);
    }
  };

  const loadDetail = async (id) => {
    setDetailError('');
    try {
      const params = {
        ...(from ? { from_date: from } : {}),
        ...(to ? { to_date: to } : {}),
      };
      const [inventory, operations, loyalty] = await Promise.all([
        adminApi.get(`/admin/super/restaurants/${id}/reports/inventory`, { timeout: 15000, params }).then((res) => res.data),
        adminApi.get(`/admin/super/restaurants/${id}/reports/operations`, { timeout: 15000, params }).then((res) => res.data),
        adminApi.get(`/admin/super/restaurants/${id}/reports/loyalty`, { timeout: 15000, params }).then((res) => res.data),
      ]);
      setSelected({ id, inventory, operations, loyalty });
    } catch (err) {
      setDetailError(serverErrorMessage(err, t('adminRestaurantAnalytics.loadFailed')));
    }
  };

  return (
    <div className="p-6">
      <h1 className="mb-1 text-xl font-bold text-fg-white">{t('adminRestaurantAnalytics.title')}</h1>
      <p className="mb-4 text-sm text-fg-gray-muted">{t('adminRestaurantAnalytics.subtitle')}</p>

      <form onSubmit={load} className="mb-4 flex flex-wrap gap-2">
        <input value={idsInput} onChange={(event) => setIdsInput(event.target.value)} placeholder={t('adminRestaurantAnalytics.idsPlaceholder')} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" />
        <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" />
        <input type="date" value={to} onChange={(event) => setTo(event.target.value)} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" />
        <button type="submit" disabled={loading} className="rounded-lg bg-solid-orange px-3 py-2 text-sm font-semibold text-on-solid disabled:opacity-85">
          {t('adminRestaurantAnalytics.compare')}
        </button>
      </form>

      {loading && <p className="text-fg-gray-muted">{t('common.loading')}</p>}
      {loadError && !loading && <AdminErrorState message={loadError} onRetry={load} />}
      {capNotice && !loading && <p role="status" className="mb-4 text-sm text-fg-amber">{capNotice}</p>}
      {!loading && rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-line-slate-800">
          <table className="min-w-[720px] w-full text-left text-sm">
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
              {rows.map((row) => (
                <tr key={row.id}>
                  <td className="px-3 py-2">{row.id}</td>
                  {row.ok ? (
                    <>
                      <td className="px-3 py-2">{row.sales?.totals?.orders ?? 0}</td>
                      <td className="px-3 py-2">{adminMoney(Number(row.sales?.totals?.revenue_cents || 0), row.sales?.currency || 'USD')}</td>
                      <td className="px-3 py-2">{adminMoney(Number(row.sales?.totals?.refunds_cents || 0), row.sales?.currency || 'USD')}</td>
                      <td className="px-3 py-2">{adminMoney(Number(row.sales?.totals?.avg_ticket_cents || 0), row.sales?.currency || 'USD')}</td>
                      <td className="px-3 py-2">
                        <button type="button" onClick={() => loadDetail(row.id)} className="text-fg-orange-muted hover:underline">
                          {t('adminRestaurantAnalytics.viewDetail')}
                        </button>
                      </td>
                    </>
                  ) : (
                    <td colSpan="5" className="px-3 py-2 text-sm text-fg-red">{row.error}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {detailError && (
        <div className="mt-4 rounded border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">{detailError}</div>
      )}
      {selected && (
        <section className="mt-6 rounded-xl border border-line-slate-800 bg-surf-slate-900 p-4">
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
