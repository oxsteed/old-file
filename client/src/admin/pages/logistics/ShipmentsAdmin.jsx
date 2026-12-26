import React,{useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {adminAddMilestone,adminUploadShipmentDoc} from '../../../api/logistics';
import toast from 'react-hot-toast';
import LogisticsModal from '../../../components/logistics/LogisticsModal';
import ShipmentPreview from '../../../components/logistics/ShipmentPreview';
import {ROOT,ScopedAdmin,Header,ReadState,Table,Status,PageControls,ScopeCount,Notice,useShipments,useShipmentRecord,useWrite,operationsWrite,adminReadOnly,SHIPMENT_STATUSES,statusLabel,number,date} from './FulfillmentAdminShared';
const DOC_TYPES=['bill_of_lading','commercial_invoice','packing_list','certificate_of_origin','customs_declaration','insurance_cert','other'];
export default function ShipmentsAdmin(){return <ScopedAdmin component={Shipments}/>;}
function Shipments({scope,user}){
 const {t,i18n}=useTranslation();const tx=k=>t('logistics.admin.shipments.'+k);
 const [status,setStatus]=useState(''),[page,setPage]=useState(0),[selected,setSelected]=useState(null),[previewId,setPreviewId]=useState(null),[view,setView]=useState('milestone');
 const [milestone,setMilestone]=useState({status:'',location:'',notes:''}),[doc,setDoc]=useState({doc_type:'',file:null,notes:''});
 const [success,setSuccess]=useState('');const selectionRun=useRef(0);
 const read=useShipments(scope,status,page),detail=useShipmentRecord(scope+':'+(selected?._run||0),selected?.id),write=useWrite();
 const canWrite=operationsWrite(user);
 const record=detail.data?.record;
 const same=read.status==='ready'&&record&&read.data.rows.some(r=>String(r.id)===String(record.id)&&r.status===record.status);
 const ready=canWrite&&detail.status==='ready'&&same;
 const allowed=ready?(detail.data.actions||[]).map(a=>a.to).filter(s=>SHIPMENT_STATUSES.includes(s)):[];
 const close=()=>{if(!write.busy){setSelected(null);write.setError(false);}};
 const action=async()=>{
   if(!ready||write.busy)return;
   if(view==='milestone'&&!allowed.includes(milestone.status))return;
   if(view==='doc'&&(!DOC_TYPES.includes(doc.doc_type)||!doc.file))return;
   setSuccess('');
   try{
    const done=await write.run(async()=>{
     if(view==='milestone'){
      const r=await adminAddMilestone(record.id,milestone);if(String(r?.data?.id)!==String(record.id)||r.data.status!==milestone.status)throw Error('Unexpected milestone scope');
     }else{
      const form=new FormData();form.append('file',doc.file);form.append('doc_type',doc.doc_type);if(doc.notes)form.append('notes',doc.notes);
      const r=await adminUploadShipmentDoc(record.id,form);if(!r?.data?.id||String(r.data.shipment_id)!==String(record.id))throw Error('Unexpected document scope');
     }
    });if(!done)return;
    const key=view==='milestone'?'milestoneAdded':'documentUploaded';setSuccess(key);toast.success(tx(key));setSelected(null);read.refresh();
   }catch{read.refresh();detail.refresh();}
 };
 return <div className={ROOT}>
  <Header title={tx('title')} subtitle={tx('subtitle')}/>
  {!canWrite&&adminReadOnly(t)}
  {success&&<Notice kind="success">{tx(success)}</Notice>}
  <section className="lx-card lx-admin-section">
   <div className="lx-admin-section-head"><h2>{t('logistics.shipments.title')}</h2><ScopeCount read={read}/><button type="button" className="lx-btn-secondary" disabled={write.busy} onClick={()=>{close();setPreviewId(null);read.refresh();}}>{t('common.refresh')}</button></div>
   <div className="lx-admin-filter"><label htmlFor="admin-shipment-filter">{t('logistics.shipments.lifecycleLabel')}</label><select id="admin-shipment-filter" value={status} disabled={write.busy} onChange={e=>{close();setPreviewId(null);setStatus(e.target.value);setPage(0);setSuccess('');}}><option value="">{tx('allStatuses')}</option>{SHIPMENT_STATUSES.map(s=><option key={s} value={s}>{statusLabel(t,s)}</option>)}</select></div>
   <ReadState read={read} empty={tx('empty')}><Table label={tx('title')} headers={['reference','route','carrier','tracking','weightCbm','eta','status'].map(tx).concat(t('logistics.tables.actions'))}>
    {(read.data?.rows||[]).map(s=><tr key={s.id}>
     <td><strong>{s.reference}</strong></td><td>{s.origin_country||'—'} → {s.destination_country||'—'}</td><td>{s.carrier||'—'}</td><td dir="auto">{s.tracking_number||'—'}</td><td>{number(s.total_weight_kg,i18n.language)} kg / {number(s.total_cbm,i18n.language)} m³</td><td>{date(s.eta,i18n.language)}</td><td><Status value={s.status}/></td>
     <td><div className="lx-admin-actions"><button type="button" className="lx-btn-secondary" onClick={()=>setPreviewId(s.id)}>{t('logistics.tables.preview')}</button>{canWrite&&<button type="button" className="lx-btn-secondary" onClick={()=>{setSelected({...s,_run:++selectionRun.current});setView('milestone');setMilestone({status:'',location:'',notes:''});setDoc({doc_type:'',file:null,notes:''});write.setError(false);}}>{tx('update')}</button>}</div></td>
    </tr>)}
   </Table></ReadState>
   {read.status==='ready'&&<PageControls page={page} total={read.data.total} setPage={p=>{close();setPreviewId(null);setPage(p);}}/>}
  </section>
  <LogisticsModal open={!!selected} title={selected?.reference} onClose={close} dismissable={!write.busy}>
   {selected&&<div className={ROOT+' lx-admin-modal-body'}>
    {write.error&&<Notice>{t('logisticsAdminFulfillment.actionFailed')}</Notice>}
    <ReadState read={detail}>
      {record&&<>
       <p>{record.origin_country||'—'} → {record.destination_country||'—'} · <Status value={record.status}/></p>
       {!ready&&<Notice kind="info">{t('logisticsAdminFulfillment.actionUnavailable')} <button className="lx-btn-secondary" type="button" disabled={write.busy} onClick={()=>{read.refresh();detail.refresh();}}>{t('common.retry')}</button></Notice>}
       <div className="lx-admin-tabs" role="group" aria-label={t('logistics.tables.actions')}>
        {['milestone','doc'].map(v=><button type="button" className="lx-btn-secondary" key={v} aria-pressed={view===v} disabled={write.busy} onClick={()=>setView(v)}>{v==='milestone'?tx('addMilestone'):tx('uploadDocument')}</button>)}
       </div>
       {view==='milestone' ? <form className="lx-admin-form" onSubmit={e=>{e.preventDefault();action();}}>
         {allowed.length===0&&<Notice kind="info">{t('logisticsAdminFulfillment.actionUnavailable')}</Notice>}
         <div className="lx-admin-field"><label htmlFor="shipment-milestone">{tx('milestoneStatus')}</label><select id="shipment-milestone" required disabled={!ready||write.busy} value={milestone.status} onChange={e=>setMilestone(m=>({...m,status:e.target.value}))}><option value="">{tx('select')}</option>{allowed.map(s=><option key={s} value={s}>{statusLabel(t,s)}</option>)}</select></div>
         <div className="lx-admin-field"><label htmlFor="shipment-location">{tx('location')}</label><input id="shipment-location" value={milestone.location} disabled={!ready||write.busy} onChange={e=>setMilestone(m=>({...m,location:e.target.value}))}/></div>
         <div className="lx-admin-field"><label htmlFor="shipment-notes">{tx('notes')}</label><textarea id="shipment-notes" rows={2} value={milestone.notes} disabled={!ready||write.busy} onChange={e=>setMilestone(m=>({...m,notes:e.target.value}))}/></div>
         <button type="submit" className="lx-btn-primary" disabled={!ready||!allowed.includes(milestone.status)||write.busy}>{write.busy?tx('saving'):tx('addMilestone')}</button>
       </form>:<form className="lx-admin-form" onSubmit={e=>{e.preventDefault();action();}}>
         <div className="lx-admin-field"><label htmlFor="shipment-doc-type">{tx('documentType')}</label><select id="shipment-doc-type" required value={doc.doc_type} disabled={!ready||write.busy} onChange={e=>setDoc(d=>({...d,doc_type:e.target.value}))}><option value="">{tx('select')}</option>{DOC_TYPES.map(s=><option key={s} value={s}>{tx('docTypes.'+s)}</option>)}</select></div>
         <div className="lx-admin-field"><label htmlFor="shipment-doc-file">{tx('file')}</label><input id="shipment-doc-file" type="file" required disabled={!ready||write.busy} onChange={e=>setDoc(d=>({...d,file:e.target.files[0]||null}))}/></div>
         <div className="lx-admin-field"><label htmlFor="shipment-doc-notes">{tx('notes')}</label><textarea id="shipment-doc-notes" value={doc.notes} disabled={!ready||write.busy} onChange={e=>setDoc(d=>({...d,notes:e.target.value}))}/></div>
         <button type="submit" className="lx-btn-primary" disabled={!ready||!doc.doc_type||!doc.file||write.busy}>{write.busy?tx('uploading'):tx('upload')}</button>
       </form>}
      </>}
    </ReadState>
    <button type="button" className="lx-btn-secondary" disabled={write.busy} onClick={close}>{tx('cancel')}</button>
   </div>}
  </LogisticsModal>
  <ShipmentPreview id={previewId} open={previewId!=null} onClose={()=>setPreviewId(null)}/>
 </div>;
}
