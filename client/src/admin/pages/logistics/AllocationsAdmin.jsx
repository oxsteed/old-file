import React,{useCallback,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {adminListAllocations,adminReleaseAllocation,adminListDeliveryOrders,adminCreateDeliveryOrder,getAllocation} from '../../../api/logistics';
import toast from 'react-hot-toast';
import ConfirmDialog from '../../lib/ConfirmDialog';
import AllocationPreview from '../../../components/logistics/AllocationPreview';
import {actualCount,actualRecord,actualRows,useFulfillmentRead} from '../../../components/logistics/fulfillmentReads';
import {ROOT,ScopedAdmin,Header,Table,ReadState,Status,ScopeCount,Notice,useRows,useWarehouseCapability,useWrite,number,date,statusLabel} from './FulfillmentAdminShared';
const DELIVERY_MODES=['courier','freight','self_pickup','local_delivery'];
const RELEASABLE=['pending','ready'];
const DELIVERABLE=['ready','released'];
const ALLOCATION_STATUSES=['pending','ready','released','delivered','disputed'];
const blankDelivery=()=>({allocation_id:'',delivery_mode:'courier',recipient_name:'',recipient_address:'',notes:''});
export default function AllocationsAdmin(){return <ScopedAdmin component={Allocations}/>;}
function Allocations({scope}){
 const {t,i18n}=useTranslation();const tx=k=>t('adminAllocations.'+k);
 const [allocationFilter,setAllocationFilter]=useState('');
 const [tab,setTab]=useState('allocations'),[showForm,setShowForm]=useState(false),[form,setForm]=useState(blankDelivery),[previewId,setPreviewId]=useState(null),[releaseTarget,setReleaseTarget]=useState(null),[success,setSuccess]=useState('');
 const releaseRun=useRef(0);const formRun=useRef(0);const eligibleRun=useRef(0);
 const loadAllocations=useCallback(async()=>{const r=await adminListAllocations({status:allocationFilter||undefined});if(allocationFilter&&actualRows(r,'data').some(row=>row.status!==allocationFilter))throw Error('Allocation filter mismatch');return r;},[allocationFilter]);
 const loadDeliveries=useCallback(()=>adminListDeliveryOrders({}),[]);
 const allocations=useRows(JSON.stringify([scope,allocationFilter]),loadAllocations),deliveries=useRows(scope,loadDeliveries);
 const caps=useWarehouseCapability(scope),write=useWrite();
 const canWrite=caps.status==='ready'&&caps.data===true;
 const allocationList=allocations.data?.rows||[];
 const eligibleLoader=useCallback(async()=>{
   const responses=await Promise.all(DELIVERABLE.map(async status=>{
     const r=await adminListAllocations({status});const rows=actualRows(r,'data');
     if(rows.some(row=>row.status!==status))throw Error('Delivery allocation scope mismatch');
     return {rows,total:actualCount(r.total)};
   }));
   return {rows:responses.flatMap(r=>r.rows),total:responses.every(r=>r.total!=null)?responses.reduce((n,r)=>n+r.total,0):null};
 },[]);
 const eligible=useFulfillmentRead(scope+':'+eligibleRun.current,eligibleLoader,showForm&&tab==='deliveries'&&canWrite);
 const eligibleRows=eligible.data?.rows||[];

 const releaseRecord=useCallback(async()=>actualRecord(await getAllocation(releaseTarget.id),releaseTarget.id),[releaseTarget?.id]);
 const releaseRead=useFulfillmentRead(JSON.stringify([scope,releaseTarget?.id,releaseTarget?._run]),releaseRecord,!!releaseTarget);
 const validRelease=canWrite&&allocations.status==='ready'&&releaseRead.status==='ready'&&RELEASABLE.includes(releaseRead.data?.status)&&allocationList.some(r=>String(r.id)===String(releaseRead.data?.id)&&r.status===releaseRead.data?.status);
 const formRecord=useCallback(async()=>actualRecord(await getAllocation(form.allocation_id),form.allocation_id),[form.allocation_id]);
 const formRead=useFulfillmentRead(JSON.stringify([scope,form.allocation_id,form._run,eligibleRun.current]),formRecord,showForm&&!!form.allocation_id);
 const validDelivery=canWrite&&eligible.status==='ready'&&deliveries.status==='ready'&&formRead.status==='ready'&&DELIVERABLE.includes(formRead.data?.status)&&eligibleRows.some(r=>String(r.id)===String(formRead.data?.id)&&r.status===formRead.data?.status)&&form.recipient_name.trim()&&DELIVERY_MODES.includes(form.delivery_mode);
 const release=async()=>{
   if(!validRelease)throw Error(t('logisticsAdminFulfillment.actionUnavailable'));
   setSuccess('');
   try{
      const done=await write.run(async()=>{const r=await adminReleaseAllocation(releaseRead.data.id);if(String(r?.data?.id)!==String(releaseRead.data.id)||r.data.status!=='released')throw Error('Unexpected allocation response');});if(!done)throw Error(t('logisticsAdminFulfillment.actionUnavailable'));
      toast.success(tx('allocationReleased'));setSuccess('allocationReleased');setReleaseTarget(null);allocations.refresh();
   }catch(err){allocations.refresh();releaseRead.refresh();throw err;}
 };
 const create=async e=>{
   e.preventDefault();if(!validDelivery||write.busy)return;
   const { _run, ...fields }=form;const payload={...fields,allocation_id:formRead.data.id,recipient_name:form.recipient_name.trim(),recipient_address:form.recipient_address.trim()};
   setSuccess('');
   try{
     const done=await write.run(async()=>{const r=await adminCreateDeliveryOrder(payload);if(!r?.data?.id||String(r.data.allocation_id)!==String(payload.allocation_id))throw Error('Unexpected delivery record');});if(!done)return;
     toast.success(tx('deliveryOrderCreated'));setSuccess('deliveryOrderCreated');setShowForm(false);setForm(blankDelivery());deliveries.refresh();allocations.refresh();
   }catch{deliveries.refresh();eligible.refresh();formRead.refresh();}
 };
 return <div className={ROOT}>
   <Header title={tx('title')} subtitle={tx('subtitle')} actions={tab==='deliveries'&&canWrite&&<button type="button" className="lx-btn-primary" disabled={deliveries.status!=='ready'||write.busy} onClick={()=>{if(!showForm)eligibleRun.current++;setShowForm(v=>!v);write.setError(false);}} data-track-private>{tx('newDeliveryOrder')}</button>}/>
   <div className="lx-admin-tabs" role="group" aria-label={tx('title')}>{['allocations','deliveries'].map(k=><button className="lx-btn-secondary" key={k} type="button" aria-pressed={tab===k} disabled={write.busy} onClick={()=>{setTab(k);setSuccess('');setShowForm(false);setReleaseTarget(null);setPreviewId(null);}} data-track-private>{tx('tabs.'+k)}</button>)}</div>
   {success&&<Notice kind="success">{tx(success)}</Notice>}
   <ReadState read={caps}>{!canWrite&&<Notice kind="info">{t('logisticsAdminFulfillment.readOnly')}</Notice>}</ReadState>
   {tab==='allocations'?<section className="lx-card lx-admin-section"><div className="lx-admin-section-head"><h2>{tx('tabs.allocations')}</h2><ScopeCount read={allocations}/></div>
    <div className="lx-admin-filter"><label htmlFor="allocation-status">{tx('table.status')}</label><select id="allocation-status" value={allocationFilter} onChange={e=>{setAllocationFilter(e.target.value);setPreviewId(null);setReleaseTarget(null);}}><option value="">{t('logistics.shipments.allStatuses')}</option>{ALLOCATION_STATUSES.map(s=><option key={s} value={s}>{statusLabel(t,s)}</option>)}</select></div>
    <ReadState read={allocations} empty={tx('noAllocations')}><Table label={tx('tabs.allocations')} headers={['id','warehouse','buyer','qty'].map(k=>tx('table.'+k)).concat(t('logisticsAdminFulfillment.receiptRef'),tx('table.status'),tx('table.actions'))}>
    {allocationList.map(a=><tr key={a.id}><td><strong>#{a.id}</strong></td><td>{a.warehouse_name||'—'}</td><td>{a.buyer_name||a.buyer_user_id||'—'}</td><td>{number(a.allocated_qty,i18n.language)}</td><td>{a.receipt_ref||'—'}</td><td><Status value={a.status}/></td><td><div className="lx-admin-actions">
      <button type="button" className="lx-btn-secondary" onClick={()=>setPreviewId(a.id)} data-track-private>{t('logistics.tables.preview')}</button>
      {canWrite&&RELEASABLE.includes(a.status)&&<button type="button" className="lx-btn-secondary" onClick={()=>setReleaseTarget({...a,_run:++releaseRun.current})} data-track-private>{tx('release')}</button>}
    </div></td></tr>)}
    </Table></ReadState>
   </section>:<>
   {showForm&&<section className="lx-card lx-admin-section"><h2>{tx('createDeliveryOrder')}</h2>
    {write.error&&<Notice>{t('logisticsAdminFulfillment.actionFailed')}</Notice>}
    <ReadState read={eligible}><ScopeCount read={eligible}/></ReadState>
    {eligible.status==='ready'&&eligibleRows.length===0&&<Notice kind="info">{t('logisticsAdminFulfillment.noEligibleAllocation')}</Notice>}
    <form className="lx-admin-form" onSubmit={create} data-track-private>
     <div className="lx-admin-form-grid">
      <div className="lx-admin-field"><label htmlFor="delivery-allocation">{tx('form.allocation')}</label><select id="delivery-allocation" value={form.allocation_id} disabled={write.busy||eligible.status!=='ready'} required onChange={e=>setForm(f=>({...f,allocation_id:e.target.value,_run:++formRun.current}))}><option value="">{tx('form.selectAllocation')}</option>
      {eligibleRows.map(a=><option key={a.id} value={a.id}>{t('adminAllocations.form.allocationOption',{id:a.id,qty:number(a.allocated_qty,i18n.language),warehouse:a.warehouse_name||'—'})}</option>)}</select></div>
      <div className="lx-admin-field"><label htmlFor="delivery-mode">{tx('form.deliveryMode')}</label><select id="delivery-mode" value={form.delivery_mode} disabled={write.busy} onChange={e=>setForm(f=>({...f,delivery_mode:e.target.value}))}>{DELIVERY_MODES.map(m=><option key={m} value={m}>{tx('deliveryModes.'+m)}</option>)}</select></div>
      <div className="lx-admin-field"><label htmlFor="delivery-recipient">{tx('form.recipientName')}</label><input id="delivery-recipient" required maxLength={200} value={form.recipient_name} disabled={write.busy} onChange={e=>setForm(f=>({...f,recipient_name:e.target.value}))}/></div>
      <div className="lx-admin-field"><label htmlFor="delivery-address">{tx('form.recipientAddress')}</label><input id="delivery-address" value={form.recipient_address} disabled={write.busy} onChange={e=>setForm(f=>({...f,recipient_address:e.target.value}))}/></div>
     </div>
     {form.allocation_id&&<ReadState read={formRead}>{formRead.status==='ready'&&<p className="lx-t-muted">{t('logisticsAdminFulfillment.currentStatus')} <Status value={formRead.data.status}/></p>}</ReadState>}
     <div className="lx-admin-field"><label htmlFor="delivery-notes">{tx('form.notes')}</label><textarea id="delivery-notes" rows={2} value={form.notes} disabled={write.busy} onChange={e=>setForm(f=>({...f,notes:e.target.value}))}/></div>
     <div className="lx-admin-actions"><button className="lx-btn-primary" type="submit" disabled={!validDelivery||write.busy} data-track-private>{write.busy?tx('creating'):tx('createDeliveryOrder')}</button><button type="button" className="lx-btn-secondary" disabled={write.busy} onClick={()=>setShowForm(false)} data-track-private>{t('common.cancel')}</button></div>
    </form>
   </section>}
   <section className="lx-card lx-admin-section"><div className="lx-admin-section-head"><h2>{tx('tabs.deliveries')}</h2><ScopeCount read={deliveries}/></div>
    <ReadState read={deliveries} empty={tx('noDeliveries')}><Table label={tx('tabs.deliveries')} headers={['reference','recipient','mode','tracking'].map(k=>tx('deliveriesTable.'+k)).concat(t('logisticsAdminFulfillment.scheduledDate'),tx('deliveriesTable.status'))}>
    {(deliveries.data?.rows||[]).map(d=><tr key={d.id}><td><strong>{d.reference}</strong></td><td><strong>{d.recipient_name||d.recipient_name_full||'—'}</strong><p className="lx-t-muted">{d.delivery_address||'—'}</p></td><td>{d.method?t('adminAllocations.deliveryModes.'+d.method,{defaultValue:d.method.replace(/_/g,' ')}):'—'}</td><td>{d.tracking_number||'—'}</td><td>{date(d.scheduled_date,i18n.language)}</td><td><Status value={d.status}/></td></tr>)}
    </Table></ReadState>
   </section></>}
   <ConfirmDialog open={!!releaseTarget} title={tx('releaseTitle')} message={<div><p>{t('logisticsAdminFulfillment.releaseMessage')}</p><p><strong>#{releaseTarget?.id}</strong></p>{releaseTarget&&<ReadState read={releaseRead}>{releaseRead.data&&<p>{t('logisticsAdminFulfillment.currentStatus')} <Status value={releaseRead.data.status}/></p>}</ReadState>}</div>} confirmLabel={tx('release')} confirmDisabled={!validRelease} onConfirm={release} onClose={()=>setReleaseTarget(null)}/>
   <AllocationPreview id={previewId} open={previewId!=null} onClose={()=>setPreviewId(null)}/>
 </div>;
}
