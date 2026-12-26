import React,{useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {adminAddMilestone} from '../../../api/logistics';
import LogisticsModal from '../../../components/logistics/LogisticsModal';
import toast from 'react-hot-toast';
import {ROOT,ScopedAdmin,Header,Table,ReadState,Status,ScopeCount,PageControls,useCustomsQueues,useShipmentRecord,useWrite,operationsWrite,adminReadOnly,Notice,CUSTOMS,statusLabel,freightLabel,date} from './FulfillmentAdminShared';
export default function CustomsAdmin(){return <ScopedAdmin component={Customs}/>;}
function Customs({scope,user}){
 const {t,i18n}=useTranslation();const tx=k=>t('adminCustoms.'+k);
 const [status,setStatus]=useState(''),[page,setPage]=useState(0),[selected,setSelected]=useState(null);
 const [form,setForm]=useState({action:'',notes:''});
 const [success,setSuccess]=useState(false);const selectionRun=useRef(0);
 const shipments=useCustomsQueues(scope,status,CUSTOMS,page);
 const detail=useShipmentRecord(scope+':'+(selected?._run||0),selected?.id);
 const write=useWrite();
 const canWrite=operationsWrite(user);
 const record=detail.data?.record;
 const same=shipments.status==='ready'&&(shipments.data.rows||[]).some(r=>String(r.id)===String(selected?.id)&&r.status===record?.status);
 const allowed=detail.status==='ready'&&same&&canWrite ? (detail.data.actions||[]).map(a=>a.to).filter(to=>['customs_hold','customs_cleared'].includes(to)) : [];
 const close=()=>{if(!write.busy){setSelected(null);write.setError(false);}};
 const apply=async()=>{
   const next=form.action==='clear'?'customs_cleared':form.action==='hold'?'customs_hold':null;
   if(!allowed.includes(next)||write.busy)return;
   setSuccess(false);
   try{
      const done=await write.run(async()=>{const r=await adminAddMilestone(record.id,{status:next,location:'Customs',notes:form.notes});if(String(r?.data?.id)!==String(record.id)||r.data.status!==next)throw Error('Unexpected milestone response');});if(!done)return;
      setSuccess(true);toast.success(form.action==='clear'?tx('markedCleared'):tx('markedHold'));setSelected(null);shipments.refresh();
   }catch{detail.refresh();shipments.refresh();}
 };
 return <div className={ROOT}>
   <Header title={tx('title')} subtitle={tx('subtitle')}/>
   {!canWrite&&adminReadOnly(t)}
   {success&&<Notice kind="success">{t('logisticsAdminFulfillment.actionSaved')}</Notice>}
   <section className="lx-card lx-admin-section">
    <div className="lx-admin-section-head"><h2>{t('adminComplianceReview.customsShipments')}</h2><ScopeCount read={shipments}/><button type="button" className="lx-btn-secondary" disabled={write.busy} onClick={()=>{close();shipments.refresh();}} data-track-private>{t('common.refresh')}</button></div>
    <div className="lx-admin-filter"><label htmlFor="customs-status">{t('logistics.shipments.lifecycleLabel')}</label><select id="customs-status" value={status} disabled={write.busy} onChange={e=>{close();setStatus(e.target.value);setPage(0);setSuccess(false);}}><option value="">{tx('allStages')}</option>{CUSTOMS.map(s=><option key={s} value={s}>{statusLabel(t,s)}</option>)}</select></div>
    <ReadState read={shipments} empty={tx('noShipments')}><Table label={tx('title')} headers={['shipment','route','freight','eta','status'].map(k=>tx('table.'+k)).concat(t('logistics.tables.actions'))}>
     {(shipments.data?.rows||[]).map(s=><tr key={s.id}><td><strong>{s.reference}</strong></td><td>{s.origin_country||'—'} → {s.destination_country||'—'}</td><td>{freightLabel(t,s.freight_option)}</td><td>{date(s.eta,i18n.language)}</td><td><Status value={s.status}/></td><td>{canWrite&&s.status!=='customs_cleared'&&<button type="button" className="lx-btn-secondary" onClick={()=>{setSelected({...s,_run:++selectionRun.current});setForm({action:'',notes:''});write.setError(false);}} data-track-private>{tx('review')}</button>}</td></tr>)}
    </Table></ReadState>
    {status&&shipments.status==='ready'&&<PageControls page={page} total={shipments.data.total} setPage={p=>{close();setPage(p);}}/>}
   </section>
   <LogisticsModal open={!!selected} title={selected&&t('adminCustoms.modal.title',{reference:selected.reference})} onClose={close} dismissable={!write.busy}>
    {selected&&<div className={ROOT+' lx-admin-modal-body'}>
      {write.error&&<Notice>{t('logisticsAdminFulfillment.actionFailed')}</Notice>}
      <ReadState read={detail}>
       {record&&<><p>{record.origin_country||'—'} → {record.destination_country||'—'} · {freightLabel(t,record.freight_option)} · <Status value={record.status}/></p>
        {record.status==='customs_hold'&&<Notice kind="info">{tx('modal.holdWarning')}</Notice>}
        {!allowed.length?<Notice kind="info">{t('logisticsAdminFulfillment.actionUnavailable')} <button type="button" className="lx-btn-secondary" disabled={write.busy} onClick={()=>{shipments.refresh();detail.refresh();}} data-track-private>{t('common.retry')}</button></Notice>:<form className="lx-admin-form" onSubmit={e=>{e.preventDefault();apply();}} data-track-private>
          <div className="lx-admin-field"><label htmlFor="customs-action">{tx('modal.action')}</label><select id="customs-action" required value={form.action} disabled={write.busy} onChange={e=>setForm(f=>({...f,action:e.target.value}))}><option value="">{tx('modal.selectOption')}</option>{allowed.includes('customs_cleared')&&<option value="clear">{tx('modal.clearCustoms')}</option>}{allowed.includes('customs_hold')&&<option value="hold">{tx('modal.placeOnHold')}</option>}</select></div>
          <div className="lx-admin-field"><label htmlFor="customs-notes">{tx('modal.notes')}</label><textarea id="customs-notes" value={form.notes} disabled={write.busy} rows={3} onChange={e=>setForm(f=>({...f,notes:e.target.value}))}/></div>
          <button className="lx-btn-primary" type="submit" disabled={write.busy||!allowed.includes(form.action==='clear'?'customs_cleared':form.action==='hold'?'customs_hold':null)} data-track-private>{write.busy?t('common.saving'):tx('modal.apply')}</button>
        </form>}</>}
      </ReadState>
      <button className="lx-btn-secondary" type="button" disabled={write.busy} onClick={close} data-track-private>{t('common.cancel')}</button>
    </div>}
   </LogisticsModal>
 </div>;
}
