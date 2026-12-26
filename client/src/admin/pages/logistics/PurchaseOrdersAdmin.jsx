import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { adminTransitionPOStatus, getOrder } from '../../../api/logistics';
import axios from '../../../api/axios';
import toast from 'react-hot-toast';
import {useAuth} from '../../../context/AuthContext';
import {recordRoot,statusLabel,count,money,requireRows,useRecordRead,useMutationLock,ReadPanel,LoadedCount,ReviewBody,ReviewError} from './LogisticsAdminRecordTools';
import '../../../styles/logistics/LogisticsAdminExperience.css';
import '../../../styles/logistics/LogisticsHomePage.css';
import '../../../styles/logistics/LogisticsWorkspaces.css';
import LogisticsModal from '../../../components/logistics/LogisticsModal';
import LogisticsStatusPill from '../../../components/logistics/LogisticsStatusPill';
import OrderPreview from '../../../components/logistics/OrderPreview';

const PO_STATUSES = [
  'draft','quoted','approved','awaiting_deposit','deposit_collected',
  'placed_with_supplier','in_production','production_complete','ready_for_pickup',
  'in_transit','customs_review','cleared','warehoused','allocated','fulfilled',
  'closed','cancelled',
];

const VALID_TRANSITIONS = {
  draft: ['quoted','cancelled'],
  quoted: ['approved','draft','cancelled'],
  approved: ['awaiting_deposit','cancelled'],
  awaiting_deposit: ['deposit_collected','cancelled'],
  deposit_collected: ['placed_with_supplier','cancelled'],
  placed_with_supplier: ['in_production','cancelled'],
  in_production: ['production_complete','cancelled'],
  production_complete: ['ready_for_pickup'],
  ready_for_pickup: ['in_transit'],
  in_transit: ['customs_review'],
  customs_review: ['cleared'],
  cleared: ['warehoused'],
  warehoused: ['allocated'],
  allocated: ['fulfilled'],
  fulfilled: ['closed'],
};

export default function PurchaseOrdersAdmin() {
  const {user}=useAuth();
  return <PurchaseOrdersWorkspace key={`${user?.id||'guest'}:${user?.role||''}:${user?.logistics_role||''}:${user?.internal_access_route||''}`}/>;
}
function PurchaseOrdersWorkspace(){
  const {t,i18n}=useTranslation();
  const [statusFilter,setStatusFilter]=useState('');
  const [target,setTarget]=useState(null);
  const [previewId,setPreviewId]=useState(null);
  const [toStatus,setToStatus]=useState('');
  const [notes,setNotes]=useState('');
  const [code,setCode]=useState('');
  const [error,setError]=useState('');
  const {saving,run}=useMutationLock();
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const read=useRecordRead(statusFilter,async()=>{
    const {data:payload}=await axios.get('/logistics/orders',{params:{status:statusFilter||undefined,limit:200}});
    return {rows:requireRows(payload.orders),total:payload.total};
  });
  const orders=read.data?.rows||[];
  const detail=useRecordRead(target?.id??null,async()=>{
    if(!target)return null;
    const response=await getOrder(target.id);
    if(!response?.data||String(response.data.id)!==String(target.id))throw new Error('Invalid record');
    return response.data;
  });
  const selected=detail.data;
  const allowed=VALID_TRANSITIONS[selected?.status]||[];
  const requiresStepUp=['approved','placed_with_supplier'].includes(toStatus);
  const close=()=>{if(!saving){setTarget(null);setCode('');setError('');}};
  const doTransition=()=>run(async()=>{
    if(read.phase!=='ready'||detail.phase!=='ready'||!target||!orders.includes(target)||!selected||!allowed.includes(toStatus))return;
    if(requiresStepUp&&!/^\d{6}$/.test(code.trim()))return;
    setError('');
    try{
      if(requiresStepUp){
        const {data:proof}=await axios.post('/admin/logistics/purchase-orders/stepup/verify',{code:code.trim(),purpose:'logistics_po_approve'});
        setCode('');
        if(proof?.data?.fresh!==true)throw new Error(t('logistics.checkout.errors.generic'));
        if(!mounted.current)return;
      }
      await adminTransitionPOStatus(selected.id,{to_status:toStatus,notes});
      toast.success(t('adminPurchaseOrders.poMoved',{status:statusLabel(t,toStatus)}));
      setTarget(null);await read.reload();
    }catch(err){setCode('');setError(err.response?.data?.message||err.response?.data?.error||err.message);}
  });

  return (
    <div className={recordRoot}>
      <div className="lx-page-header">
        <h1 className="lx-page-title">{t('adminPurchaseOrders.title').replace(/^📦\s*/,'')}</h1>
        <p className="lx-page-sub">{t('adminPurchaseOrders.subtitle')}</p>
      </div>

      <div className="lx-filter-bar">
        <select className="lx-select" aria-label={t('adminPurchaseOrders.allStatuses')} disabled={saving} value={statusFilter} onChange={e => {setTarget(null);setPreviewId(null);setStatusFilter(e.target.value);}}>
          <option value="">{t('adminPurchaseOrders.allStatuses')}</option>
          {PO_STATUSES.map(s => (
            <option key={s} value={s}>{statusLabel(t,s)}</option>
          ))}
        </select>
      </div>

      <ReadPanel read={read}><LoadedCount rows={orders.length} total={read.data?.total}/>
      <div className="lx-table-wrap">
        <table className="lx-table" role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">{t('adminPurchaseOrders.table.reference')}</th><th role="columnheader" scope="col">{t('adminPurchaseOrders.table.supplier')}</th><th role="columnheader" scope="col">{t('adminPurchaseOrders.table.lane')}</th>
              <th role="columnheader" scope="col">{t('adminPurchaseOrders.table.product')}</th><th role="columnheader" scope="col">{t('adminPurchaseOrders.table.qty')}</th><th role="columnheader" scope="col">{t('adminPurchaseOrders.table.landedTotal')}</th><th role="columnheader" scope="col">{t('adminPurchaseOrders.table.status')}</th><th role="columnheader" scope="col"></th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {orders.map(o => (
              <tr role="row" key={o.id}>
                <td role="cell" data-label={t('adminPurchaseOrders.table.reference')}><code style={{ fontSize:'.78rem' }}>{o.reference}</code></td>

                <td role="cell" data-label={t('adminPurchaseOrders.table.supplier')} style={{ fontSize:'.82rem' }}>{o.supplier_name || '—'}</td>
                <td role="cell" data-label={t('adminPurchaseOrders.table.lane')} style={{ fontSize:'.78rem', color:'var(--color-text-muted)' }}>{o.lane_name || '—'}</td>
                <td role="cell" data-label={t('adminPurchaseOrders.table.product')} style={{ fontSize:'.82rem' }}>{o.product_title || '—'}</td>
                <td role="cell" data-label={t('adminPurchaseOrders.table.qty')}>{count(o.qty_ordered,i18n.language)}</td>
                <td role="cell" data-label={t('adminPurchaseOrders.table.landedTotal')} style={{ fontWeight:700, color:'var(--color-primary)' }}>
                  {money(o.total_landed_usd,i18n.language)}
                </td>
                <td role="cell" data-label={t('adminPurchaseOrders.table.status')}>
                  <LogisticsStatusPill
                    status={o.status}
                    label={statusLabel(t,o.status)}
                  />
                </td>
                <td role="cell">
                  <button className="lx-btn-secondary"
                    onClick={() => setPreviewId(o.id)}>
                    {t('logistics.tables.preview')}
                  </button>
                  <button className="lx-btn-secondary"
                    onClick={() => { setTarget(o); setToStatus(''); setNotes('');setCode('');setError(''); }}>
{t('adminPurchaseOrders.manage')}
                  </button>
                </td>
              </tr>
            ))}
            {orders.length === 0 && (
              <tr role="row"><td role="cell" colSpan={8} className="lx-table-empty-cell">{t('adminPurchaseOrders.noOrders')}</td></tr>
            )}
          </tbody>
        </table>
      </div>

      </ReadPanel>
      <LogisticsModal
        open={!!target && read.phase==='ready'}
        title={target?.reference}
        dismissable={!saving}
        onClose={close}
      >
        <ReviewBody><ReviewError error={error}/><ReadPanel read={detail}>
        {selected && (
          <>
            <div style={{ fontSize:'.82rem', color:'var(--color-text-muted)', marginBottom:'1rem' }}>
              <strong>{t('adminPurchaseOrders.modal.buyer')}</strong> {selected.buyer_name || selected.business_name || selected.buyer_user_id || '—'} &nbsp;|&nbsp;
              <strong>{t('adminPurchaseOrders.modal.supplier')}</strong> {selected.supplier_name || '—'} &nbsp;|&nbsp;
              <strong>{t('adminPurchaseOrders.modal.qty')}</strong> {count(selected.qty_ordered,i18n.language)}
            </div>

            {/* Cost breakdown */}
            <div style={{ background:'var(--color-surface)', borderRadius:'.5rem', padding:'.75rem', marginBottom:'1rem', fontSize:'.8rem' }}>
              <div className="lx-record-cost-grid">
                {[
                  [t('adminPurchaseOrders.costBreakdown.productCost'), selected.total_product_usd],
                  [t('adminPurchaseOrders.costBreakdown.sourcingFee'), selected.sourcing_fee_usd],
                  [t('adminPurchaseOrders.costBreakdown.oxsteedMarkup'), selected.oxsteed_markup_usd],
                  [t('adminPurchaseOrders.costBreakdown.freightEst'), selected.freight_est_usd],
                  [t('adminPurchaseOrders.costBreakdown.customsAdmin'), selected.customs_admin_usd],
                  [t('adminPurchaseOrders.costBreakdown.warehouseFee'), selected.warehouse_fee_usd],
                  [t('adminPurchaseOrders.costBreakdown.lastMile'), selected.last_mile_usd],
                  [t('adminPurchaseOrders.costBreakdown.riskSurcharge'), selected.risk_surcharge_usd],
                ].map(([label, val]) => (
                  <div key={label} className="lx-record-cost-line">
                    <span style={{ color:'var(--color-text-muted)' }}>{label}</span>
                    <span style={{ fontWeight:600 }}>{money(val,i18n.language)}</span>
                  </div>
                ))}
              </div>
              <div style={{ borderTop:'1px solid var(--color-border)', marginTop:'.5rem', paddingTop:'.5rem', display:'flex', justifyContent:'space-between', fontWeight:700 }}>
                <span>{t('adminPurchaseOrders.costBreakdown.totalLanded')}</span>
                <span style={{ color:'var(--color-primary)' }}>{money(selected.total_landed_usd,i18n.language)}</span>
              </div>
            </div>

            <div className="lx-form-group">
              <label className="lx-label">{t('adminPurchaseOrders.modal.currentStatus')} <strong>{statusLabel(t,selected.status)}</strong></label>
            </div>

            {allowed.length > 0 ? (
              <>
                <div className="lx-form-group">
                  <label className="lx-label" htmlFor="po-transition">{t('adminPurchaseOrders.modal.transitionTo')}</label>
                  <select id="po-transition" disabled={saving} className="lx-select" value={toStatus} onChange={e => {setToStatus(e.target.value);setCode('');}}>
                    <option value="">{t('adminPurchaseOrders.modal.selectOption')}</option>
                    {allowed.map(s => (
                      <option key={s} value={s}>{statusLabel(t,s)}</option>
                    ))}
                  </select>
                </div>
                <div className="lx-form-group">
                  <label className="lx-label" htmlFor="po-notes">{t('adminPurchaseOrders.modal.notesOptional')}</label>
                  <textarea id="po-notes" disabled={saving} className="lx-textarea" rows={2} value={notes}
                    onChange={e => setNotes(e.target.value)} />
                </div>
                {requiresStepUp && <div className="lx-form-group">
                  <label className="lx-label" htmlFor="po-code">{t('logistics.staff.poStepup')}</label>
                  <input id="po-code" data-track-private className="lx-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} disabled={saving} onChange={e=>setCode(e.target.value)}/>
                </div>}
                <div className="lx-record-actions">
                  <button className="lx-btn-primary" onClick={doTransition} disabled={saving || !toStatus || (requiresStepUp&&!/^\d{6}$/.test(code.trim()))}>
                    {saving ? t('common.saving') : t('adminPurchaseOrders.modal.applyTransition')}
                  </button>
                  <button className="lx-btn-secondary" disabled={saving} onClick={close}>{t('common.cancel')}</button>
                </div>
              </>
            ) : (
              <div style={{ display:'flex', gap:'.75rem' }}>
                <div style={{ color:'var(--color-text-faint)', fontSize:'.85rem', flex:1 }}>
{t('adminPurchaseOrders.modal.noTransitions', { status: selected.status })}
                </div>
                <button className="lx-btn-secondary" disabled={saving} onClick={close}>{t('common.close')}</button>
              </div>
            )}
          </>
        )}
        </ReadPanel></ReviewBody>
      </LogisticsModal>
      <OrderPreview
        key={previewId} id={previewId}
        open={previewId !== null}
        onClose={() => setPreviewId(null)}
      />
    </div>
  );
}
