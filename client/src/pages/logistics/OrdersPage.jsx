import React, { useEffect, useState, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { displayUsd, displayDate } from './logisticsOrderDisplay';
import { listOrders } from '../../api/logistics';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import OrderPreview from '../../components/logistics/OrderPreview';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/LogisticsBuyerExperience.css';

const ORDER_STATUSES = [
  'draft', 'quoted', 'approved', 'awaiting_deposit', 'deposit_collected',
  'placed_with_supplier', 'in_production', 'production_complete', 'ready_for_pickup',
  'in_transit', 'customs_review', 'cleared', 'warehoused', 'allocated',
  'fulfilled', 'closed', 'cancelled',
];

/**
 * OrdersPage - purchase order list (Phase 2 refactor).
 *
 * Shared LogisticsLayout for navigation; theme-token status pills;
 * filter options use the shared logistics.status.* labels. Rows are
 * keyboard-operable (Enter opens the order).
 */
export default function OrdersPage() {
  const { t, i18n } = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });
  const navigate = useNavigate();
  const [orders, setOrders]   = useState([]);
  const [total, setTotal]     = useState(0);
  const [status, setStatus]   = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState(false);
  const [page, setPage]       = useState(1);
  const [previewId, setPreviewId] = useState(null);
  const limit = 20;
  const requests = useRef(0);
  const [loadedScope, setLoadedScope] = useState(null);
  const currentScope = `${status}:${page}`;

  const load = () => {
    const request = ++requests.current;
    setLoading(true);
    setLoadedScope(null);
    setError(false);
    listOrders({ status: status || undefined, limit, offset: (page - 1) * limit })
      .then((r) => { if (request === requests.current) { setOrders(r.orders || []); setTotal(r.total || 0); setLoadedScope(currentScope); } })
      .catch(() => { if (request === requests.current) setError(true); })
      .finally(() => { if (request === requests.current) setLoading(false); });
  };

  useEffect(() => { setPreviewId(null); load(); return () => { requests.current += 1; }; }, [status, page]);
  const ready = !loading && !error && loadedScope === currentScope;

  const totalPages = Math.ceil(total / limit);

  const openOrder = (id) => navigate(`/logistics/orders/${id}`);

  return (
    <PageShell>
      <LogisticsLayout
        className="logistics-experience logistics-buyer-experience logistics-orders-experience"
        title={tx('logistics.orders.title', 'Purchase Orders')}
        subtitle={tx('logistics.orders.subtitle', 'Track your orders from placement through customs, warehousing, and delivery.')}
      >
        <div className="lx-workspaces">
          <div className="lx-filter-bar">
            <label className="lx-visually-hidden" htmlFor="lx-orders-status">
              {tx('logistics.orders.statusFilter', 'Filter by status')}
            </label>
            <select
              id="lx-orders-status"
              className="lx-select"
              value={status}
              onChange={(e) => { setStatus(e.target.value); setPage(1); }}
            >
              <option value="">{tx('logistics.orders.allStatuses', 'All Statuses')}</option>
              {ORDER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {tx(`logistics.status.${s}`, s.replace(/_/g, ' '))}
                </option>
              ))}
            </select>
          </div>

          {(loading || (!error && !ready)) && (
            <div className="lx-loading" role="status" aria-live="polite">
              <span className="lx-spinner" aria-hidden="true" />
              {tx('logistics.orders.loading', 'Loading…')}
            </div>
          )}

          {!loading && error && (
            <div className="lx-data-error-banner" role="alert">
              <div>
                <h2>{tx('logistics.workspace.dataError.title', 'Data unavailable')}</h2>
                <p>{tx('logistics.orders.error', "We couldn't load your orders right now. Please try again.")}</p>
              </div>
              <button type="button" className="lx-btn-secondary" onClick={load} data-track="ui.e7ec9645e0.1">
                {tx('logistics.workspace.dataError.retry', 'Try again')}
              </button>
            </div>
          )}

          {ready && orders.length === 0 && (
            <div className="lx-empty">
              <div className="lx-empty-icon" aria-hidden="true">📦</div>
              <p>{tx('logistics.orders.empty', 'No orders found.')}</p>
            </div>
          )}

          {ready && orders.length > 0 && (
            <div className="lx-table-wrap logistics-table-wrap" role="region" tabIndex={0} aria-label={tx('logistics.orders.title', 'Purchase Orders')}>
              <table className="lx-table">
                <thead>
                  <tr>
                    <th>{tx('logistics.orders.headers.reference', 'Reference')}</th>
                    <th>{tx('logistics.orders.headers.product', 'Product')}</th>
                    <th>{tx('logistics.orders.headers.lane', 'Lane')}</th>
                    <th>{tx('logistics.orders.headers.qty', 'Qty')}</th>
                    <th>{tx('logistics.orders.headers.landedCost', 'Landed Cost')}</th>
                    <th>{tx('logistics.orders.headers.status', 'Status')}</th>
                    <th>{tx('logistics.orders.headers.expected', 'Expected')}</th>
                    <th><span className="lx-visually-hidden">{tx('logistics.tables.actions', 'Actions')}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map((o) => (
                    <tr
                      key={o.id}
                      onClick={(event) => { if (!event.target.closest('a, button')) openOrder(o.id); }}
                      style={{ cursor: 'pointer' }}
                    >
                      <td><Link className="lx-code logistics-order-link" to={`/logistics/orders/${o.id}`} aria-label={tx('logistics.orders.openOrder', 'Open order {{ref}}', { ref: o.reference })}>{o.reference}</Link></td>
                      <td className="lx-t-semibold">{o.product_title || '—'}</td>
                      <td className="lx-t-small lx-t-faint">
                        {o.origin_country} → {o.destination_country}
                      </td>
                      <td>{o.qty_ordered}</td>
                      <td className="lx-t-bold lx-t-small" style={{ color: 'var(--color-primary)' }}>
                        {displayUsd(o.total_landed_usd, i18n.language)}
                      </td>
                      <td><LogisticsStatusPill status={o.status} /></td>
                      <td className="lx-t-small">
                        {displayDate(o.expected_arrival_date, i18n.language)}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="lx-action-ghost"
                          onClick={(e) => { e.stopPropagation(); setPreviewId(o.id); }} data-track="ui.e7ec9645e0.2"
                        >
                          {t('logistics.tables.preview')}
                        </button>
                        <span className="lx-link" aria-hidden="true"> →</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {ready && totalPages > 1 && (
            <nav className="lx-pagination" aria-label={tx('logistics.orders.pagination', 'Orders pages')}>
              <button type="button" className="lx-btn-secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} data-track="ui.e7ec9645e0.3">
                ← {tx('logistics.hub.prevPage', 'Previous')}
              </button>
              <span className="lx-pagination-indicator" role="status">
                {tx('logistics.hub.pageOf', 'Page {{page}} of {{pages}}', { page, pages: totalPages })}
              </span>
              <button type="button" className="lx-btn-secondary" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} data-track="ui.e7ec9645e0.4">
                {tx('logistics.hub.nextPage', 'Next')} →
              </button>
            </nav>
          )}

          <p className="lx-t-small lx-t-faint lx-mt-6">
            <Link to="/logistics/buyer" className="lx-link">← {tx('logistics.orders.backToBuyer', 'Back to Buyer workspace')}</Link>
          </p>
        </div>
      </LogisticsLayout>
      <OrderPreview
        key={previewId} id={previewId}
        open={previewId !== null}
        onClose={() => setPreviewId(null)}
      />
    </PageShell>
  );
}
