import React, { useCallback, useState, useRef, useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getShipment } from '../../api/logistics';
import axios from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import { useTranslation } from 'react-i18next';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import SectionLoadError from '../../components/SectionLoadError';
import { actualRecord, actualDate, actualNumber, useFulfillmentRead, viewerScope } from '../../components/logistics/fulfillmentReads';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/FulfillmentExperience.css';

export default function ShipmentDetailPage() {
  const {id}=useParams();
  const {user}=useAuth();
  const scope=JSON.stringify([viewerScope(user),id]);
  return <ShipmentRecord key={scope} id={id} scope={scope}/>;
}
function ShipmentRecord({id,scope}) {
  const {t,i18n}=useTranslation();
  const tx=(key,opts)=>t('logistics.shipmentDetail.'+key,opts);
  const tr=(key,opts)=>t('logisticsFulfillment.'+key,opts);
  const locale=i18n.resolvedLanguage||i18n.language;
  const query=useCallback(async()=>actualRecord(await getShipment(id),id),[id]);
  const read=useFulfillmentRead(scope,query);
  const shipment=read.data;
  const statusText=s=>s?t('logistics.status.'+s,{defaultValue:tr('status.'+s,{defaultValue:s.replace(/_/g,' ')})}):undefined;
  const details=shipment ? [
    ['carrier',shipment.carrier||'—'],
    ['trackingNumber',shipment.tracking_number||'—'],
    ['bookingRef',shipment.carrier_booking_ref||'—'],
    ['originPort',shipment.origin_port||'—'],
    ['destinationPort',shipment.destination_port||'—'],
    ['totalCartons',actualNumber(shipment.total_cartons,locale)],
    ['totalWeight',actualNumber(shipment.total_weight_kg,locale)+(shipment.total_weight_kg!=null?' '+tx('labels.kg'):'')],
    ['totalCbm',actualNumber(shipment.total_cbm,locale)],
    ['eta',actualDate(shipment.eta,locale,true)],
  ]:[];
  return <PageShell><LogisticsLayout className="logistics-experience lx-fulfillment" showNav={false}>
    <div className="lx-workspaces lx-fu-stack">
      <Link to="/logistics/shipments" className="lx-link lx-fu-back">{tx('backToShipments')}</Link>
      {read.status==='loading'&&<div className="lx-loading" role="status"><span className="lx-spinner" aria-hidden="true"/>{tx('loading')}</div>}
      {read.status==='not_found'&&<div className="lx-empty" role="alert"><p>{tx('notFound')}</p></div>}
      {read.status==='error'&&<div className="lx-data-error-banner" role="alert"><p>{tx('loadError')}</p><button type="button" className="lx-btn-secondary" onClick={read.refresh} data-track="ui.d47697dc72.1">{t('common.retry')}</button></div>}
      {read.status==='ready'&&shipment&&<>
        <header className="logistics-panel lx-fu-stack">
          <div className="lx-fu-section-head"><div><p className="lx-fu-kicker">{shipment.reference}</p><h1 className="logistics-heading">{shipment.lane_name||tx('defaults.shipment')}</h1><p className="logistics-muted">{shipment.origin_country||'—'} → {shipment.destination_country||'—'} {shipment.freight_option&&' · '+tr('freight.'+shipment.freight_option,{defaultValue:shipment.freight_option.replace(/_/g,' ')})}</p></div><LogisticsStatusPill status={shipment.status} label={statusText(shipment.status)}/></div>
          <dl className="lx-fu-mini-grid lx-fu-summary">
            <div><dt>{tx('labels.carrier')}</dt><dd>{shipment.carrier||'—'}</dd></div>
            <div><dt>{tx('labels.trackingNumber')}</dt><dd dir="auto">{shipment.tracking_number||'—'}</dd></div>
            <div><dt>{tx('labels.eta')}</dt><dd>{actualDate(shipment.eta,locale,true)}</dd></div>
          </dl>
        </header>
        <div className="lx-fu-detail-grid">
          <section className="logistics-panel lx-fu-stack">
            <h2 className="logistics-section">{tx('sections.details')}</h2>
            <dl className="lx-fu-detail-list">{details.map(([key,value])=><div key={key}><dt>{tx('labels.'+key)}</dt><dd dir="auto">{value}</dd></div>)}</dl>
          </section>
          <section className="logistics-panel lx-fu-stack">
            <h2 className="logistics-section">{Array.isArray(shipment.documents)?tx('sections.documents',{count:shipment.documents.length}):tr('documents')}</h2>
            {!Array.isArray(shipment.documents)?<SectionLoadError compact onRetry={read.refresh}/>:shipment.documents.length===0?<p className="lx-empty">{tx('empty.documents')}</p>:shipment.documents.map(doc=><DocumentItem key={doc.id} doc={doc} id={id}/>)}
          </section>
        </div>
        <section className="logistics-panel lx-fu-stack">
          <h2 className="logistics-section">{tx('sections.milestones')}</h2>
          {!Array.isArray(shipment.milestones)?<SectionLoadError compact onRetry={read.refresh}/>:shipment.milestones.length===0?<p className="lx-empty">{tx('empty.milestones')}</p>:<ol className="lx-fu-timeline">
            {shipment.milestones.map(m=><li key={m.id}><div className="lx-fu-section-head"><LogisticsStatusPill status={m.milestone} label={statusText(m.milestone)}/><time dateTime={m.occurred_at||undefined}>{actualDate(m.occurred_at,locale,true)}</time></div><p><strong>{m.location||tx('defaults.noLocation')}</strong></p><p>{m.notes||tx('defaults.noNotes')}</p></li>)}
          </ol>}
        </section>
      </>}
    </div>
  </LogisticsLayout></PageShell>;
}

// Use the existing scoped signed-download endpoint, not the raw storage key.
// Opening a blank tab synchronously avoids popup blockers. Closing/unmounting
// a stale record cancels navigation before a previously requested URL arrives.
function DocumentItem({doc,id}) {
  const {t}=useTranslation();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(false);
  const pending=useRef(null);
  useEffect(()=>()=>{if(pending.current){pending.current.close();pending.current=null;}},[]);
  const download=async()=>{
    if(pending.current||busy)return;
    const tab=window.open('about:blank','_blank');
    if(!tab){setError(true);return;}
    tab.opener=null;
    pending.current=tab;setBusy(true);setError(false);
    try{
      const res=await axios.get(`/logistics/shipments/${encodeURIComponent(id)}/documents/${encodeURIComponent(doc.id)}/download`);
      const url=new URL(res.data?.data?.download_url);
      if(url.protocol!=='https:'&&url.protocol!=='http:')throw new Error('Invalid document URL');
      if(pending.current!==tab)return;
      if(tab.closed){pending.current=null;return;}
      pending.current=null;
      tab.location.replace(url.href);
    }catch{if(pending.current===tab){tab.close();pending.current=null;setError(true);}}
    finally{if(!pending.current)setBusy(false);}
  };
  return <div className="lx-fu-item lx-fu-document">
    <div><strong>{doc.doc_type?.replace(/_/g,' ')||t('logistics.shipmentDetail.defaults.document')}</strong><p className="logistics-muted" dir="auto">{doc.filename||'—'}</p></div>
    <button type="button" className="lx-btn-secondary" disabled={busy||!doc.id} onClick={download} data-track="ui.d47697dc72.2">{busy?t('common.loading'):t('logisticsFulfillment.downloadDocument')}</button>
    {error&&<p className="lx-fu-error" role="alert">{t('logisticsFulfillment.documentError')}</p>}
  </div>;
}
