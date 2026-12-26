import LogisticsStatusPill from './LogisticsStatusPill';
import React, { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { getShipment } from '../../api/logistics';
import { useAuth } from '../../context/AuthContext';
import { actualRecord, actualDate, useFulfillmentRead, viewerScope } from './fulfillmentReads';
import LogisticsModal, { LogisticsModalLoading, LogisticsModalError } from './LogisticsModal';


/**
 * Shipment preview modal. Fetches /api/logistics/shipments/:id and renders a
 * summary; "Open full page" navigates to /logistics/shipments/:id where
 * ShipmentDetailPage renders the complete view.
 */
export default function ShipmentPreview({ id, open, onClose }) {
  const { user } = useAuth();
  if (!open || !id) return null;
  const scope = JSON.stringify([viewerScope(user), id]);
  return <ScopedShipmentPreview key={scope} id={id} open={open} onClose={onClose} scope={scope}/>;
}
function ScopedShipmentPreview({id,open,onClose,scope}) {
  const { t, i18n } = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });
  const query = useCallback(async () => actualRecord(await getShipment(id), id), [id]);
  const read = useFulfillmentRead(scope, query);
  const shipment = read.data;
  const loading = read.status === 'loading';
  const error = read.status === 'error' ? tx('logistics.modal.loadError', "Couldn't load this preview.") : null;
  const load = read.refresh;

  return (
    <LogisticsModal
      open={open}
      onClose={onClose}
      title={shipment?.lane_name || tx('logistics.modal.shipmentPreviewTitle', 'Shipment preview')}
      fullPageHref={id ? `/logistics/shipments/${id}` : null}
    >
      {loading && <LogisticsModalLoading />}
      {!loading && error && <LogisticsModalError message={error} onRetry={load} />}
      {read.status === 'not_found' && (
        <LogisticsModalError message={tx('logistics.modal.notFound', 'This item could not be found.')} />
      )}
      {read.status === 'ready' && shipment && (
        <div className="lxm-summary">
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.shipment.status', 'Status')}</span>
            <span className="lxm-summary-value">
              <LogisticsStatusPill status={shipment.status} label={shipment.status ? t('logistics.status.'+shipment.status,{defaultValue:t('logisticsFulfillment.status.'+shipment.status,{defaultValue:shipment.status.replace(/_/g,' ')})}) : undefined}/>
            </span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.shipment.carrier', 'Carrier')}</span>
            <span className="lxm-summary-value">{shipment.carrier || '—'}</span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.shipment.trackingNumber', 'Tracking number')}</span>
            <span className="lxm-summary-value">{shipment.tracking_number || '—'}</span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.shipment.originPort', 'Origin port')}</span>
            <span className="lxm-summary-value">{shipment.origin_port || '—'}</span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.shipment.destinationPort', 'Destination port')}</span>
            <span className="lxm-summary-value">{shipment.destination_port || '—'}</span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.shipment.eta', 'ETA')}</span>
            <span className="lxm-summary-value">
              {actualDate(shipment.eta,i18n.resolvedLanguage||i18n.language)}
            </span>
          </div>
        </div>
      )}
    </LogisticsModal>
  );
}
