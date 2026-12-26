import '../../styles/LogisticsExperience.css';
import '../../styles/logistics/LogisticsBuyerExperience.css';
import LogisticsStatusPill from './LogisticsStatusPill';
import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { displayUsd, displayDate, outstandingUsd } from '../../pages/logistics/logisticsOrderDisplay';
import { getOrder } from '../../api/logistics';
import LogisticsModal, { LogisticsModalLoading, LogisticsModalError } from './LogisticsModal';


/**
 * Purchase-order preview modal. Fetches /api/logistics/orders/:id and renders
 * a summary; "Open full page" navigates to /logistics/orders/:id where
 * OrderDetailPage renders the complete view.
 */
export default function OrderPreview({ id, open, onClose }) {
  const { t, i18n } = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });
  const [order, setOrder] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(() => {
    if (!id) return;
    setLoading(true);
    setError(null);
    getOrder(id)
      .then((r) => setOrder(r.data || null))
      .catch((err) => setError(err.response?.data?.error || tx('logistics.modal.loadError', "Couldn't load this preview.")))
      .finally(() => setLoading(false));
  }, [id, t]);

  useEffect(() => {
    if (open) {
      setOrder(null);
      load();
    }
  }, [open, load]);

  const depositRemaining = order ? outstandingUsd(order.deposit_due_usd, order.deposit_paid_usd) : null;
  const finalRemaining = order ? outstandingUsd(order.final_due_usd, order.final_paid_usd) : null;

  return (
    <LogisticsModal
      open={open}
      onClose={onClose}
      title={order?.product_title || tx('logistics.modal.orderPreviewTitle', 'Order preview')}
      fullPageHref={id ? `/logistics/orders/${id}` : null}
    >
      {loading && <LogisticsModalLoading />}
      {!loading && error && <LogisticsModalError message={error} onRetry={load} />}
      {!loading && !error && !order && (
        <LogisticsModalError message={tx('logistics.modal.notFound', 'This item could not be found.')} />
      )}
      {!loading && !error && order && (
        <div className="lxm-summary logistics-experience logistics-order-preview">
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.order.status', 'Status')}</span>
            <span className="lxm-summary-value">
              <LogisticsStatusPill status={order.status} />
            </span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.order.supplier', 'Supplier')}</span>
            <span className="lxm-summary-value">{order.supplier_name || '—'}</span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.order.quantity', 'Quantity')}</span>
            <span className="lxm-summary-value">{order.qty_ordered ?? '—'}</span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.orderDetail.finance.productTotal', 'Product total')}</span>
            <span className="lxm-summary-value">
              {displayUsd(order.total_product_usd, i18n.language)}
            </span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.checkout.schedule.deposit', 'Deposit')} · {tx('logistics.orderDetail.totals.remaining', 'Remaining')}</span>
            <span className="lxm-summary-value">{displayUsd(depositRemaining, i18n.language)}</span>
          </div>
          <div className="lxm-summary-row"><span className="lxm-summary-label">{tx('logistics.checkout.schedule.final', 'Final balance')} · {tx('logistics.orderDetail.totals.remaining', 'Remaining')}</span><span className="lxm-summary-value">{displayUsd(finalRemaining, i18n.language)}</span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.order.expectedArrival', 'Expected arrival')}</span>
            <span className="lxm-summary-value">
              {displayDate(order.expected_arrival_date, i18n.language)}
            </span>
          </div>
        </div>
      )}
    </LogisticsModal>
  );
}
