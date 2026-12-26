import React, { useCallback, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { listShipments } from '../../api/logistics';
import { useAuth } from '../../context/AuthContext';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import ShipmentPreview from '../../components/logistics/ShipmentPreview';
import { actualCount, actualDate, actualNumber, actualRows, useFulfillmentRead, viewerScope } from '../../components/logistics/fulfillmentReads';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/FulfillmentExperience.css';

const STATUSES = [
  'planned', 'booked', 'origin_received', 'consolidating', 'departed_origin',
  'transshipment', 'arrived_destination', 'customs_hold', 'customs_cleared',
  'delivered_to_warehouse', 'receiving', 'allocation_ready', 'distributed', 'completed', 'exception',
];
const PAGE_SIZE = 50;

export default function ShipmentsPage() {
  const { user } = useAuth();
  return <ShipmentList key={viewerScope(user)} viewer={viewerScope(user)} />;
}
function ShipmentList({ viewer }) {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [previewId, setPreviewId] = useState(null);
  const query = useCallback(async () => {
    const r = await listShipments({ status: status || undefined, limit: PAGE_SIZE, offset: page * PAGE_SIZE });
    const rows = actualRows(r, 'shipments');
    // Fail closed if the server returns rows from a different selected status.
    if (status && rows.some(row => row.status !== status)) throw new Error('Shipment filter mismatch');
    return { rows, total: actualCount(r.total) };
  }, [status, page]);
  const read = useFulfillmentRead(JSON.stringify([viewer, status, page]), query);
  const rows = read.data?.rows ?? [];
  const total = read.data?.total;
  const changeStatus = (e) => { setStatus(e.target.value); setPage(0); setPreviewId(null); };
  const locale = i18n.resolvedLanguage || i18n.language;
  const statusText = s => t('logistics.status.'+s, { defaultValue: t('logisticsFulfillment.status.'+s, { defaultValue: s.replace(/_/g, ' ') }) });
  return (
    <PageShell>
      <LogisticsLayout className="logistics-experience lx-fulfillment" title={t('logistics.shipments.title')} subtitle={t('logistics.shipments.subtitle')}>
        <div className="lx-workspaces lx-fu-stack">
          <section className="lx-card lx-fu-filter">
            <label htmlFor="shipment-status">{t('logistics.shipments.lifecycleLabel')}</label>
            <select id="shipment-status" value={status} onChange={changeStatus}>
              <option value="">{t('logistics.shipments.allStatuses')}</option>
              {STATUSES.map(s => <option key={s} value={s}>{statusText(s)}</option>)}
            </select>
            {read.status === 'ready' && total != null && <p className="logistics-muted">{t('logisticsFulfillment.shipmentCount', { count: total })}</p>}
          </section>
          {read.status === 'loading' && <div className="lx-loading" role="status"><span className="lx-spinner" aria-hidden="true" />{t('logistics.shipments.loading')}</div>}
          {['error','not_found'].includes(read.status) && <div className="lx-data-error-banner" role="alert"><div><h2>{t('logistics.workspace.dataError.title')}</h2><p>{t('logistics.shipments.error')}</p></div><button type="button" className="lx-btn-secondary" onClick={read.refresh} data-track="ui.6044c8feb6.1">{t('common.retry')}</button></div>}
          {read.status === 'ready' && rows.length === 0 && <div className="lx-empty"><p>{t('logistics.shipments.empty')}</p>{status && <button type="button" className="lx-btn-secondary" onClick={() => {setStatus('');setPage(0);}} data-track="ui.6044c8feb6.2">{t('logistics.hub.clearFilters')}</button>}</div>}
          {read.status === 'ready' && rows.length > 0 && <div className="lx-fu-stack">
            {rows.map(s => <article key={s.id} className="lx-card lx-fu-record">
              <div className="lx-fu-record-main">
                <p className="lx-fu-kicker">{s.origin_country || '—'} <span aria-hidden="true">→</span> {s.destination_country || '—'}</p>
                <h2><Link className="lx-link lx-fu-record-link" to={`/logistics/shipments/${s.id}`} aria-label={t('logistics.shipments.openShipment',{ref:s.reference})}>{s.reference}</Link></h2>
                <p>{[s.lane_name,s.freight_option?t('logisticsFulfillment.freight.'+s.freight_option,{defaultValue:s.freight_option.replace(/_/g,' ')}):null,s.carrier||t('logistics.shipments.noCarrier')].filter(Boolean).join(' · ')}</p>
                <dl className="lx-fu-mini-grid">
                  <div><dt>{t('logistics.shipments.tracking')}</dt><dd dir="auto">{s.tracking_number || '—'}</dd></div>
                  <div><dt>{t('logistics.shipments.eta')}</dt><dd>{actualDate(s.eta,locale)}</dd></div>
                  <div><dt>{t('logistics.shipments.weight')}</dt><dd>{actualNumber(s.total_weight_kg,locale)} {s.total_weight_kg != null && t('logistics.shipments.kg')}</dd></div>
                  <div><dt>{t('logisticsFulfillment.volume')}</dt><dd>{actualNumber(s.total_cbm,locale)}</dd></div>
                </dl>
              </div>
              <div className="lx-fu-record-actions"><LogisticsStatusPill status={s.status} label={s.status ? statusText(s.status) : undefined}/><button type="button" className="lx-btn-secondary" onClick={() => setPreviewId(s.id)} data-track="ui.6044c8feb6.3">{t('logistics.tables.preview')}</button></div>
            </article>)}
          </div>}
          {read.status === 'ready' && (page > 0 || (total != null && (page+1)*PAGE_SIZE < total)) && <div className="lx-fu-pager"><button type="button" className="lx-btn-secondary" disabled={page===0} onClick={()=>{setPage(v=>v-1);setPreviewId(null);}} data-track="ui.6044c8feb6.4">{t('common.previous')}</button><button type="button" className="lx-btn-secondary" disabled={total==null || (page+1)*PAGE_SIZE>=total} onClick={()=>{setPage(v=>v+1);setPreviewId(null);}} data-track="ui.6044c8feb6.5">{t('common.next')}</button></div>}
          <Link to="/logistics/buyer" className="lx-link lx-fu-back">{t('logistics.shipments.backToBuyer')}</Link>
        </div>
      </LogisticsLayout>
      <ShipmentPreview id={previewId} open={previewId !== null} onClose={() => setPreviewId(null)} />
    </PageShell>
  );
}
