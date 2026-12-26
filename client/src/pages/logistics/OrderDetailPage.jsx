import React, { useEffect, useState, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import { displayUsd, displayDate, outstandingUsd } from './logisticsOrderDisplay';
import { getOrder } from '../../api/logistics';
import { useTranslation } from 'react-i18next';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/LogisticsBuyerExperience.css';

/**
 * OrderDetailPage - purchase order detail (Phase 2 refactor).
 *
 * Now renders inside PageShell + the shared LogisticsLayout (previously it
 * skipped the site chrome entirely). Financial stack and overview use
 * token-based key/value rows; the status pill uses theme tokens.
 */
export default function OrderDetailPage() {
  const { t, i18n } = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });
  const { id } = useParams();
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const sequence = useRef(0);

  const load = () => {
    const requestId = ++sequence.current;
    setLoading(true); setOrder(null);
    setError(null);
    getOrder(id)
      .then((r) => { if (requestId === sequence.current) setOrder(r.data); })
      .catch(() => { if (requestId === sequence.current) setError(tx('logistics.orderDetail.loadError', 'Failed to load order.')); })
      .finally(() => { if (requestId === sequence.current) setLoading(false); });
  };

  useEffect(() => { load(); return () => { sequence.current += 1; }; }, [id]);

  const renderBody = () => {
    if (loading) {
      return (
        <div className="lx-loading" role="status" aria-live="polite">
          <span className="lx-spinner" aria-hidden="true" />
          {tx('logistics.orderDetail.loading', 'Loading…')}
        </div>
      );
    }
    if (error) {
      return (
        <div className="lx-empty" role="alert">
          <p>{error}</p>
          <button type="button" onClick={load} className="lx-action-secondary" data-track="ui.94a881f4b4.1">
            {tx('logistics.workspace.dataError.retry', 'Try again')}
          </button>
        </div>
      );
    }
    if (!order) {
      return (
        <div className="lx-empty" role="alert">
          <p>{tx('logistics.orderDetail.notFound', 'Purchase order not found.')}</p>
          <Link to="/logistics/orders" className="lx-link">{tx('logistics.orderDetail.backToOrders', '← Back to Orders')}</Link>
        </div>
      );
    }

    // Outstanding per installment (same > $0.01 epsilon the finance
    // controller uses). Drives the Phase 3 checkout entry point.
    const depositOutstanding = outstandingUsd(order.deposit_due_usd, order.deposit_paid_usd);
    const finalOutstanding = outstandingUsd(order.final_due_usd, order.final_paid_usd);
    const payInstallment = depositOutstanding != null && depositOutstanding > 0.01 ? 'deposit' : finalOutstanding != null && finalOutstanding > 0.01 ? 'final' : null;
    const checkoutHref = payInstallment
      ? `/logistics/checkout?po_id=${order.id}&installment=${payInstallment}&return=${encodeURIComponent(`/logistics/orders/${order.id}`)}`
      : null;
    const financeRows = [
      [tx('logistics.orderDetail.finance.productTotal', 'Product total'), order.total_product_usd],
      [tx('logistics.orderDetail.finance.originHandling', 'Origin handling'), order.origin_handling_usd],
      [tx('logistics.orderDetail.finance.sourcingFee', 'Sourcing fee'), order.sourcing_fee_usd],
      [tx('logistics.orderDetail.finance.oxsteedMarkup', 'OxSteed markup'), order.oxsteed_markup_usd],
      [tx('logistics.orderDetail.finance.freightEstimate', 'Freight estimate'), order.freight_est_usd],
      [tx('logistics.orderDetail.finance.customsAdmin', 'Customs/admin'), order.customs_admin_usd],
      [tx('logistics.orderDetail.finance.warehouseFee', 'Warehouse fee'), order.warehouse_fee_usd],
      [tx('logistics.orderDetail.finance.lastMile', 'Last mile'), order.last_mile_usd],
      [tx('logistics.orderDetail.finance.riskSurcharge', 'Risk surcharge'), order.risk_surcharge_usd],
    ];

    return (
      <>
        <div className="lx-card lx-mb-6">
          <div className="lx-detail-head">
            <div>
              <p className="lx-detail-kicker">{order.reference}</p>
              <h1 className="lx-detail-title">
                {order.product_title || tx('logistics.orderDetail.defaults.purchaseOrder', 'Purchase Order')}
              </h1>
              <p className="lx-detail-sub">{order.lane_name} · {order.origin_country} → {order.destination_country}</p>
            </div>
            <LogisticsStatusPill status={order.status} />
          </div>
        </div>

        <div className="lx-two-col">
          <div className="lx-card">
            <h3 className="lx-card-title lx-mb-4">{tx('logistics.orderDetail.sections.overview', 'Order overview')}</h3>
            <div className="lx-kv-list">
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.orderDetail.labels.supplier', 'Supplier')}</span><span className="lx-kv-value">{order.supplier_name || '—'}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.orderDetail.labels.buyer', 'Buyer')}</span><span className="lx-kv-value">{order.business_name || order.buyer_name || '—'}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.orderDetail.labels.quantity', 'Quantity')}</span><span className="lx-kv-value">{order.qty_ordered}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.orderDetail.labels.freightOption', 'Freight option')}</span><span className="lx-kv-value">{order.freight_option?.replace(/_/g, ' ') || '—'}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.orderDetail.labels.incoterms', 'Incoterms')}</span><span className="lx-kv-value">{order.incoterms || '—'}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.orderDetail.labels.expectedProductionComplete', 'Expected production complete')}</span><span className="lx-kv-value">{displayDate(order.expected_production_complete, i18n.language)}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.orderDetail.labels.expectedShipDate', 'Expected ship date')}</span><span className="lx-kv-value">{displayDate(order.expected_ship_date, i18n.language)}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.orderDetail.labels.expectedArrival', 'Expected arrival')}</span><span className="lx-kv-value">{displayDate(order.expected_arrival_date, i18n.language)}</span></div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.orderDetail.labels.destination', 'Destination')}</span><span className="lx-kv-value">{order.destination_address || order.destination_country || '—'}</span></div>
            </div>
          </div>

          <div className="lx-card">
            <h3 className="lx-card-title lx-mb-4">{tx('logistics.orderDetail.sections.financial', 'Financial stack')}</h3>
            <div className="lx-kv-list">
              {financeRows.map(([label, value]) => (
                <div key={label} className="lx-kv-row">
                  <span className="lx-kv-label">{label}</span>
                  <span className="lx-kv-value">{displayUsd(value, i18n.language)}</span>
                </div>
              ))}
            </div>
            <div className="lx-kv-divider">
              <div className="lx-kv-row">
                <span className="lx-kv-label lx-t-semibold lx-t-muted">{tx('logistics.orderDetail.totals.totalLanded', 'Total landed')}</span>
                <span className="lx-kv-value lx-kv-total">{displayUsd(order.total_landed_usd, i18n.language)}</span>
              </div>
              <div className="lx-kv-row">
                <span className="lx-kv-label">{tx('logistics.orderDetail.totals.depositDue', 'Deposit due')}</span>
                <span className="lx-kv-value">{displayUsd(order.deposit_due_usd, i18n.language)}</span>
              </div>
              <div className="lx-kv-row">
                <span className="lx-kv-label">{tx('logistics.orderDetail.totals.finalDue', 'Final due')}</span>
                <span className="lx-kv-value">{displayUsd(order.final_due_usd, i18n.language)}</span>
              </div>
              <div className="lx-kv-row">
                <span className="lx-kv-label">{tx('logistics.checkout.schedule.deposit', 'Deposit')} · {tx('logistics.orderDetail.totals.remaining', 'Remaining')}</span>
                <span className="lx-kv-value">{displayUsd(depositOutstanding, i18n.language)}</span>
              </div>
              <div className="lx-kv-row"><span className="lx-kv-label">{tx('logistics.checkout.schedule.final', 'Final balance')} · {tx('logistics.orderDetail.totals.remaining', 'Remaining')}</span><span className="lx-kv-value">{displayUsd(finalOutstanding, i18n.language)}</span>
              </div>
            </div>
            {checkoutHref && (
              <div className="lx-btn-row lx-mt-6">
                <Link to={checkoutHref} className="lx-action-primary">
                  {tx('logistics.checkout.schedule.payNow', 'Pay {{installment}}', {
                    installment: payInstallment === 'final'
                      ? tx('logistics.checkout.schedule.final', 'Final balance')
                      : tx('logistics.checkout.schedule.deposit', 'Deposit'),
                  })}
                </Link>
                <Link to="/logistics/payments" className="lx-action-ghost">
                  {tx('logistics.checkout.status.viewAll', 'View all my payments')}
                </Link>
              </div>
            )}
          </div>
        </div>
      </>
    );
  };

  return (
    <PageShell>
      <LogisticsLayout className="logistics-experience logistics-buyer-experience logistics-order-detail" showNav={false}>
        <div className="lx-workspaces">
          <div className="lx-back-row">
            <Link to="/logistics/orders" className="lx-link">
              {tx('logistics.orderDetail.backToOrders', '← Back to Orders')}
            </Link>
          </div>
          {renderBody()}
        </div>
      </LogisticsLayout>
    </PageShell>
  );
}
