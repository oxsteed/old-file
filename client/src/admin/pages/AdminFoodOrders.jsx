import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import axios from 'axios';
import { RefreshCw } from 'lucide-react';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import { adminDateTime } from '../lib/formatters';
import { formatCreditMinorUnits } from '../../lib/creditCurrency';
import '../../styles/FoodExperience.css';
import '../../styles/AdminRestaurantExperience.css';
import './FoodAdminOperations.css';

// ADM-190: matches the food_orders.status CHECK (migration 305).
const STATUS_OPTIONS = ['received', 'accepted', 'preparing', 'ready', 'completed', 'cancelled', 'refunded'];
const PAGE_SIZE = 20;

function statusTone(status) {
  const s = String(status || '').toLowerCase();
  if (['completed', 'ready', 'paid', 'delivered'].includes(s)) return 'ok';
  if (['cancelled', 'failed'].includes(s)) return 'error';
  if (['preparing', 'accepted', 'pending', 'partially_refunded'].includes(s)) return 'pending';
  return 'info';
}

export default function AdminFoodOrders() {
  const { t } = useTranslation();
  const [status, setStatus] = useState('');
  const [restaurantId, setRestaurantId] = useState('');
  const [page, setPage] = useState(0);
  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const response = await axios.get('/api/admin/food-orders', {
      signal,
      params: { status: status || undefined, restaurant_id: restaurantId || undefined, limit: PAGE_SIZE, offset: page * PAGE_SIZE },
    });
    return { orders: response.data.orders || [], total: response.data.total || 0 };
  }, [status, restaurantId, page]);

  const orders = data?.orders || [];
  const total = data?.total || 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const selectStatus = (value) => { setStatus(value); setPage(0); };

  return (
    <div className="food-experience food-experience--admin afood-page afood-orders admin-experience-stack">
      <header className="afood-heading admin-experience-toolbar">
        <div>
          <p className="admin-experience-kicker">{t('admin.foodOrders.kicker')}</p>
          <h1 className="admin-experience-heading">{t('admin.foodOrders.title')}</h1>
        </div>
        <button type="button" onClick={reload} disabled={loading} className="afood-secondary admin-experience-control"><RefreshCw size={16} aria-hidden="true" /> {t('common.refresh')}</button>
      </header>

      <div className="admin-experience-panel admin-experience-filters afood-filter">
        <label><span>{t('admin.foodOrders.filterStatus')}</span>
          <select value={status} onChange={e => selectStatus(e.target.value)} className="admin-experience-field">
            <option value="">{t('admin.foodOrders.allStatuses')}</option>
            {STATUS_OPTIONS.map(s => <option key={s} value={s}>{t(`food.status.${s}`, s)}</option>)}
          </select>
        </label>
        <label><span>{t('adminFraudSignals.restaurantIdPlaceholder')}</span>
          <input value={restaurantId} inputMode="numeric" onChange={event => { setRestaurantId(event.target.value); setPage(0); }} placeholder={t('adminFraudSignals.restaurantIdPlaceholder')} className="admin-experience-field" />
        </label>
      </div>

      {loading && (
        <div className="admin-experience-panel afood-loading" role="status"><span>{t('common.loading')}</span>{[1,2,3].map(i => <div key={i} className="afood-skeleton animate-pulse" />)}</div>
      )}
      {error && !loading && (
        <div role="alert" className="admin-experience-panel afood-error">
          <p>{error.response?.data?.error || t('common.error', 'Failed to load orders')}</p>
          <button type="button" onClick={reload} className="afood-secondary admin-experience-control">{t('common.retry', 'Retry')}</button>
        </div>
      )}
      {!loading && !error && (
        <section className="admin-experience-panel afood-queue admin-experience-stack">
          <p className="admin-experience-muted" role="status">{t('admin.foodOrders.count', '{{count}} orders', { count: total })}</p>
          {orders.length ? <div className="admin-experience-table-wrap admin-experience-queue" tabIndex={0} aria-label={t('admin.foodOrders.title')}>
            <table role="table" className="admin-experience-table afood-order-table">
              <thead role="rowgroup"><tr role="row">
                <th role="columnheader">ID</th>
                <th role="columnheader">{t('admin.foodOrders.restaurant')}</th>
                <th role="columnheader" className="admin-experience-amount">{t('admin.foodOrders.total')}</th>
                <th role="columnheader">{t('adminFoodOrderDetail.queueNumber')}</th>
                <th role="columnheader">{t('admin.foodOrders.status')}</th>
                <th role="columnheader">{t('admin.foodOrders.payment')}</th>
                <th role="columnheader">{t('admin.foodOrders.created')}</th>
              </tr></thead>
              <tbody role="rowgroup">{orders.map(o => <tr role="row" key={o.id}>
                <td role="cell" data-label="ID"><Link to={`/admin/food-orders/${o.id}`} className="afood-record-link">#{o.id}</Link></td>
                <td role="cell" data-label={t('admin.foodOrders.restaurant')}><strong>{o.restaurant_name || '—'}</strong><small>#{o.restaurant_id}</small></td>
                <td role="cell" data-label={t('admin.foodOrders.total')} className="admin-experience-amount"><bdi>{o.currency_code && o.total_cents != null ? formatCreditMinorUnits(o.total_cents, o.currency_code) : '—'}</bdi><small>{o.currency_code || ''}</small></td>
                <td role="cell" data-label={t('adminFoodOrderDetail.queueNumber')}><strong>{o.queue_number ?? '—'}</strong><small>{o.fulfillment_type ? t(`food.fulfillment.${o.fulfillment_type}`, o.fulfillment_type) : '—'}</small></td>
                <td role="cell" data-label={t('admin.foodOrders.status')}><span className="admin-experience-status" data-tone={statusTone(o.status)}>{t(`food.status.${o.status}`, o.status)}</span></td>
                <td role="cell" data-label={t('admin.foodOrders.payment')}><span className="admin-experience-status" data-tone={statusTone(o.payment_status)}>{o.payment_status || '—'}</span></td>
                <td role="cell" data-label={t('admin.foodOrders.created')}>{adminDateTime(o.created_at)}</td>
              </tr>)}</tbody>
            </table>
          </div> : <p className="afood-empty">{t('admin.foodOrders.empty')}</p>}
          {total > PAGE_SIZE && <nav className="admin-experience-toolbar afood-pager" aria-label={t('admin.foodOrders.title')}>
            <button type="button" disabled={page === 0} onClick={() => setPage(p => Math.max(0, p - 1))} className="afood-secondary admin-experience-control">{t('admin.foodOrders.prevPage')}</button>
            <span>{t('admin.foodOrders.pageOf', { page: page + 1, pages: pageCount })}</span>
            <button type="button" disabled={page + 1 >= pageCount} onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))} className="afood-secondary admin-experience-control">{t('admin.foodOrders.nextPage')}</button>
          </nav>}
        </section>
      )}
    </div>
  );
}
