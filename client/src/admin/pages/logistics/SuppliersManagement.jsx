import React,{useState} from 'react';
import {useTranslation} from 'react-i18next';
import {adminApproveSupplier,adminUpdateSupplier} from '../../../api/logistics';
import axios from '../../../api/axios';
import toast from 'react-hot-toast';
import ConfirmDialog from '../../lib/ConfirmDialog';
import {useHasGrant} from '../../lib/GrantGuard';
import LogisticsModal from '../../../components/logistics/LogisticsModal';
import { Field,Header,Metric,RecordTable,ReadState,ScopedAdminPage,Status,expectRecords,countValue,formatCount,formatPercent,knownNumber,rootClass,usePolicyRead } from './LogisticsAdminRecords';
const NS='adminSuppliers', PAGE_SIZE=50;
export default function SuppliersManagement(){return <ScopedAdminPage component={SuppliersBody}/>;}
function SuppliersBody({user}){
 const {t,i18n}=useTranslation(),tx=k=>t(`${NS}.${k}`),lang=i18n.language;
 const grant=useHasGrant('logistics.procurement');
 const canEdit=user?.role==='super_admin'||(user?.role==='admin'&&!grant.loading&&grant.allowed);
 const [filter,setFilter]=useState({country:'',trust_rating:'',is_active:''}),[page,setPage]=useState(0),[selectedId,setSelectedId]=useState(null),[confirmAction,setConfirmAction]=useState(null);
 const scope=JSON.stringify([filter,page]);
 const read=usePolicyRead(async signal=>{
  const {data:p}=await axios.get('/admin/logistics/suppliers',{params:{country:filter.country||undefined,trust_rating:filter.trust_rating||undefined,is_active:filter.is_active!==''?filter.is_active:undefined,limit:PAGE_SIZE,offset:page*PAGE_SIZE},signal});
  return {suppliers:expectRecords(p.suppliers),total:countValue(p.total)};
 },scope);
 const suppliers=read.value?.suppliers||[],total=read.value?.total??null,selected=suppliers.find(s=>s.id===selectedId);
 const update=(k,v)=>{setSelectedId(null);setConfirmAction(null);setPage(0);setFilter(f=>({...f,[k]:v}));};
 const score=v=>knownNumber(v)===null?'—':`${new Intl.NumberFormat(lang,{maximumFractionDigits:2}).format(Number(v))}/5`;
 const detail=selected&&[
  ['detailLegalName',selected.legal_name],['detailCountry',selected.country],['detailCity',selected.city],['detailAddress',selected.address],['detailContact',selected.contact_name],['detailEmail',selected.contact_email],['detailPhone',selected.contact_phone],['detailWebsite',selected.website],['detailPaymentTerms',selected.payment_terms],
  ['detailTrustRating',score(selected.internal_trust_rating)],['detailQualityScore',score(selected.quality_score)],['detailCommunication',score(selected.communication_score)],['detailOnTimeRate',formatPercent(selected.on_time_rate,lang)],['detailDisputes',formatCount(selected.dispute_count,lang)],
  ['detailKybVerified',selected.kyb_verified===true?(selected.kyb_verified_at? t(`${NS}.kybYes`,{date:new Date(selected.kyb_verified_at).toLocaleDateString(lang)}):t('common.yes')):selected.kyb_verified===false?t('common.no'):'—'],
  ['detailApproved',selected.approved_at?new Date(selected.approved_at).toLocaleDateString(lang):selected.approved_at===null?tx('pendingApproval'):'—']
 ];
 const doConfirmAction=async()=>{
  const s=suppliers.find(row=>row.id===confirmAction?.id);
  if(!canEdit||!read.current||!s||!(confirmAction.type==='approve'?s.approved_at===null:s.is_active===true))throw new Error(tx('actionFailed'));
  try{
   if(confirmAction.type==='approve')await adminApproveSupplier(s.id);else await adminUpdateSupplier(s.id,{is_active:false});
   toast.success(tx(confirmAction.type==='approve'?'approvedToast':'deactivatedToast'));setSelectedId(null);read.reload();
  }catch(err){throw new Error(err.response?.data?.error||err.message||tx('actionFailed'));}
 };
 return <div className={rootClass}>
  <Header title={tx('title')} subtitle={tx('subtitle')}/>
  <div className="lx-policy-form-grid">
   <Field label={tx('thCountry')}><input className="lx-input" maxLength={2} value={filter.country} placeholder={tx('countryPlaceholder')} onChange={e=>update('country',e.target.value.toUpperCase())} data-track-private/></Field>
   <Field label={tx('thTrust')}><select className="lx-select" value={filter.trust_rating} onChange={e=>update('trust_rating',e.target.value)} data-track-private><option value="">{tx('allTrustRatings')}</option>{[1,2,3,4,5].map(n=><option key={n} value={n}>{t(`${NS}.minStars`,{n})}</option>)}</select></Field>
   <Field label={tx('thStatus')}><select className="lx-select" value={filter.is_active} onChange={e=>update('is_active',e.target.value)} data-track-private><option value="">{tx('allStatus')}</option><option value="true">{tx('statusActive')}</option><option value="false">{tx('statusInactive')}</option></select></Field>
  </div>
  <ReadState read={read}/>
  {read.current&&<>
   <div className="lx-kpi-grid"><Metric label={tx('title')} value={formatCount(total,lang)} detail={total===null?t('logistics.workspace.dataError.title'):null}/><Metric label={t('logistics.marketplace.loadedRecords')} value={suppliers.length}/></div>
   <RecordTable columns={[tx('thSupplier'),tx('thCountry'),tx('thCategories'),tx('thTrust'),tx('thQuality'),tx('thKyb'),tx('thStatus'),tx('thProducts'),tx('thActions')]} rows={suppliers} empty={tx('noSuppliers')} render={s=>[
    <div><strong>{s.company_name}</strong><small className="lx-policy-sub">{s.contact_email}</small><small className="lx-policy-sub">{s.approved_at?tx('detailApproved'):s.approved_at===null?tx('pendingApproval'):'—'}</small></div>,
    [s.country,s.city].filter(Boolean).join(' · '),Array.isArray(s.approved_categories)?s.approved_categories.join(', ')||'—':'—',score(s.internal_trust_rating),score(s.quality_score),
    <Status value={s.kyb_verified} yes={t('common.yes')} no={t('common.no')}/>,<Status value={s.is_active} yes={tx('statusActive')} no={tx('statusInactive')}/>,formatCount(s.product_count,lang),
    <div className="lx-btn-row"><button type="button" className="lx-btn-secondary" onClick={()=>setSelectedId(s.id)} data-track-private>{tx('viewSupplier')}</button>{canEdit&&s.approved_at===null&&<button type="button" className="lx-btn-primary" onClick={()=>setConfirmAction({type:'approve',id:s.id,name:s.company_name})} data-track-private>{tx('approve')}</button>}{canEdit&&s.is_active===true&&<button type="button" className="lx-btn-secondary" onClick={()=>setConfirmAction({type:'deactivate',id:s.id,name:s.company_name})} data-track-private>{tx('deactivate')}</button>}</div>
   ]}/>
   <div className="lx-btn-row" role="group" aria-label={t('logistics.fulfillment.pagination')}><button type="button" className="lx-btn-secondary" disabled={page===0} onClick={()=>{setPage(p=>p-1);setSelectedId(null);setConfirmAction(null);}} data-track-private>{t('logistics.fulfillment.previous')}</button>{total!==null&&<span className="lx-policy-sub">{t('logistics.fulfillment.listRange',{from:suppliers.length?page*PAGE_SIZE+1:0,to:Math.min(page*PAGE_SIZE+suppliers.length,total),total})}</span>}<button type="button" className="lx-btn-secondary" disabled={total===null?suppliers.length<PAGE_SIZE:(page+1)*PAGE_SIZE>=total} onClick={()=>{setPage(p=>p+1);setSelectedId(null);setConfirmAction(null);}} data-track-private>{t('common.next')}</button></div>
  </>}
  <LogisticsModal open={!!selected&&read.current} title={selected?.company_name} onClose={()=>setSelectedId(null)}>
   {selected&&<div className="logistics-experience logistics-operator logistics-admin-experience lx-policy-admin">
    <dl className="lx-policy-detail">{detail.map(([k,v])=><div key={k}><dt>{tx(k)}</dt><dd>{v??'—'}</dd></div>)}</dl>
    {!!selected.approved_categories?.length&&<div className="lx-card"><h3>{tx('approvedCategories')}</h3><p>{selected.approved_categories.join(', ')}</p></div>}
    {selected.compliance_notes&&<div className="lx-policy-note"><strong>{tx('complianceNotes')}</strong> {selected.compliance_notes}</div>}
   </div>}
  </LogisticsModal>
  <ConfirmDialog open={!!confirmAction&&read.current&&canEdit} title={tx(confirmAction?.type==='deactivate'?'confirmDeactivateTitle':'confirmApproveTitle')} message={t(`${NS}.${confirmAction?.type==='deactivate'?'confirmDeactivateMessage':'confirmApproveActivateMessage'}`,{name:confirmAction?.name||tx('thisSupplier')})} danger={confirmAction?.type==='deactivate'} confirmLabel={tx(confirmAction?.type==='deactivate'?'deactivate':'confirmApproveButton')} onConfirm={doConfirmAction} onClose={()=>setConfirmAction(null)}/>
 </div>;
}
