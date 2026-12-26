import LogisticsStatusPill from './LogisticsStatusPill';
import React, { useCallback, useEffect, useRef,useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useTranslation } from 'react-i18next';
import { getAllocation } from '../../api/logistics';
import '../../styles/logistics/CampaignExperience.css';
import LogisticsModal, { LogisticsModalLoading, LogisticsModalError } from './LogisticsModal';


/**
 * Allocation preview modal. Loads the allocation through the direct
 * GET /logistics/allocations/:id endpoint.
 * "Open full page" navigates to the owning pooled-order (campaign) record
 * at the canonical /logistics/allocations/:id record route; embedded
 * rendering keeps the exact same read and permission scope.
 */
export default function AllocationPreview({ id, open, onClose, embedded = false }) {
  const { t } = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });
  const [allocation, setAllocation] = useState(null);
  const [loading, setLoading] = useState(true);
  const {user}=useAuth();
  const sequenceRef=useRef(0);
  const scope=JSON.stringify([user?.id,id]);
  const [loadedScope,setLoadedScope]=useState(null);
  const [error, setError] = useState(null);

  const load=useCallback(async()=>{
    if(!id||!open)return;
    const sequence=++sequenceRef.current;
    setLoading(true);setError(null);setAllocation(null);
    try{
      const r=await getAllocation(id);
      if(sequence!==sequenceRef.current)return;
      if(r?.data&&String(r.data.id)!==String(id))throw new Error('Wrong record scope');
      setAllocation(r?.data||null);setLoadedScope(scope);
    }catch(err){if(sequence===sequenceRef.current){setError(t('logistics.modal.loadError'));setLoadedScope(scope);}}
    finally{if(sequence===sequenceRef.current)setLoading(false);}
  },[id,open,scope,t]);
  useEffect(()=>{if(open)load();return()=>{sequenceRef.current++;};},[open,load]);
  const ready=loadedScope===scope&&!loading&&!error;

  const reference = allocation?.reference || (allocation?.id ? `ALC-${allocation.id}` : '');

  const Shell = embedded ? Embedded : LogisticsModal;
  return (
    <Shell
      open={open}
      onClose={onClose}
      title={(ready&&reference) || tx('logistics.modal.allocationPreviewTitle', 'Allocation preview')}
      fullPageHref={`/logistics/allocations/${id}`}
    >
      {(loading||loadedScope!==scope) && <LogisticsModalLoading />}
      {!loading && loadedScope===scope && error && <LogisticsModalError message={error} onRetry={load} />}
      {ready && !allocation && (
        <LogisticsModalError message={tx('logistics.modal.notFound', 'This item could not be found.')} />
      )}
      {ready && allocation && (
        <div className="lxm-summary">
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.allocation.status', 'Status')}</span>
            <span className="lxm-summary-value">
              <LogisticsStatusPill status={allocation.status} />
            </span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.allocation.recipient', 'Recipient')}</span>
            <span className="lxm-summary-value">
              {allocation.recipient_name || allocation.buyer_name || '—'}
            </span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.allocation.warehouse', 'Warehouse')}</span>
            <span className="lxm-summary-value">{allocation.warehouse_name || '—'}</span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.allocation.releaseMethod', 'Release method')}</span>
            <span className="lxm-summary-value">{allocation.release_method?.replace(/_/g, ' ') || '—'}</span>
          </div>
          <div className="lxm-summary-row">
            <span className="lxm-summary-label">{tx('logistics.modal.allocation.quantity', 'Quantity')}</span>
            <span className="lxm-summary-value">{allocation.allocated_qty ?? allocation.qty ?? '—'}</span>
          </div>
        </div>
      )}
    </Shell>
  );
}

function Embedded({children,title}) {return <section className="lx-card logistics-panel lx-allocation-record"><h2 className="logistics-section">{title}</h2>{children}</section>;}
