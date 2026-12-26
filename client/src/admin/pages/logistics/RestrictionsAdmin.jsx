import React, { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import axios from '../../../api/axios';
import { adminUpsertRestriction } from '../../../api/logistics';
import toast from 'react-hot-toast';
import LogisticsStatusPill from '../../../components/logistics/LogisticsStatusPill';
import { Check, Field, Header, RecordTable, ReadState, ScopedAdminPage, Status, expectRecords, parseRoleArray, rootClass, usePolicyRead } from './LogisticsAdminRecords';
const NS='adminLogisticsRestrictions';
const RISKS=['low','managed','restricted','prohibited'];
const ROLES=['individual_buyer','business_buyer','organizer','reseller','franchise_buyer','sourcing_operator','logistics_coordinator','warehouse_operator','compliance_reviewer','admin','super_admin'];
const newRule=()=>({category:'',country_code:'',is_visible:true,is_purchasable:true,allowed_buyer_types:[],requires_approval:false,risk_tier:'low',notes:''});
const riskKey={low:'riskLow',managed:'riskManaged',restricted:'riskRestricted',prohibited:'riskProhibited'};
export default function RestrictionsAdmin(){return <ScopedAdminPage component={RestrictionsBody}/>;}
function RestrictionsBody({user}){
 const {t}=useTranslation(), tx=k=>t(`${NS}.${k}`);
 const canEdit=['admin','super_admin'].includes(user?.role)||(user?.logistics_role==='compliance_reviewer'&&user?.internal_access_route==='compliance');
 const read=usePolicyRead(async signal=>expectRecords((await axios.get('/admin/logistics/restrictions',{signal})).data.data));
 const rules=read.value||[];
 const [draft,setDraft]=useState(null),[editing,setEditing]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState('');
 const lock=useRef(false),formRef=useRef(null);
 const open=(rule=null)=>{
  if(!canEdit||!read.current||lock.current)return;
  const roles=rule?parseRoleArray(rule.allowed_buyer_types):[];
  if(!roles)return;
  setEditing(!!rule);setError('');
  setDraft(rule?{category:rule.category,country_code:rule.country_code,is_visible:rule.is_visible===true,is_purchasable:rule.is_purchasable===true,allowed_buyer_types:roles,requires_approval:rule.requires_approval===true,risk_tier:rule.risk_tier,notes:rule.notes??''}:newRule());
  requestAnimationFrame(()=>formRef.current?.scrollIntoView({block:'start'}));
 };
 const set=(k,v)=>setDraft(d=>({...d,[k]:v}));
 const save=async e=>{
  e.preventDefault();if(!canEdit||!read.current||lock.current)return;
  if(!/^[A-Z]{2}$/.test(draft.country_code)){setError(tx('invalidCountryCode'));return;}
  if(!draft.category.trim()){setError(tx('categoryRequired'));return;}
  lock.current=true;setSaving(true);setError('');
  try{await adminUpsertRestriction({...draft,category:editing?draft.category:draft.category.trim()});toast.success(tx('ruleSaved'));setDraft(null);read.reload();}
  catch(err){setError(err.response?.data?.error||err.response?.data?.message||err.message);}
  finally{lock.current=false;setSaving(false);}
 };
 const roleText=roles=>{const parsed=parseRoleArray(roles);return parsed===null?'—':parsed.length?parsed.map(role=>t(`logistics.buyerTypes.${role}`,{defaultValue:role})).join(', '):tx('allBuyerTypes');};
 return <div className={rootClass}>
  <Header title={tx('title')} subtitle={tx('policySubtitle')} actions={canEdit&&<button type="button" className="lx-btn-primary" onClick={()=>open()} disabled={!read.current||saving} data-track-private>{tx('addRule')}</button>}/>
  <div className="lx-policy-note"><strong>{tx('infoTitle')}</strong><div>{tx('policyExplanation')}</div></div>
  {draft&&canEdit&&<form className="lx-card lx-policy-form" ref={formRef} onSubmit={save} data-track-private>
   <h2>{editing?tx('editExisting'):tx('newTitle')}</h2>
   {error&&<p role="alert" className="lx-policy-note">{error}</p>}
   <div className="lx-policy-form-grid">
    <Field label={tx('category')}><input className="lx-input" value={draft.category} required maxLength={120} disabled={editing||saving} onChange={e=>set('category',e.target.value)} data-track-private/></Field>
    <Field label={tx('countryCode')}><input className="lx-input" value={draft.country_code} maxLength={2} required disabled={editing||saving} onChange={e=>set('country_code',e.target.value.toUpperCase())} data-track-private/></Field>
    <Field label={tx('riskTier')}><select className="lx-select" value={draft.risk_tier??''} disabled={saving} onChange={e=>set('risk_tier',e.target.value)} data-track-private>{!RISKS.includes(draft.risk_tier)&&<option value={draft.risk_tier??''}>—</option>}{RISKS.map(r=><option key={r} value={r}>{tx(riskKey[r])}</option>)}</select></Field>
   </div>
   <div className="lx-policy-form-grid">{[['is_visible','visible'],['is_purchasable','purchasable'],['requires_approval','approvalRequired']].map(([k,label])=><Check key={k} label={tx(label)} checked={draft[k]} disabled={saving} onChange={e=>set(k,e.target.checked)}/>)}</div>
   <fieldset className="lx-policy-form"><legend>{tx('buyerTypes')}</legend><p className="lx-policy-sub">{tx('allBuyerTypes')}</p><div className="lx-policy-form-grid">{[...new Set([...ROLES,...draft.allowed_buyer_types])].map(role=><Check key={role} label={t(`logistics.buyerTypes.${role}`,{defaultValue:role})} checked={draft.allowed_buyer_types.includes(role)} disabled={saving} onChange={e=>set('allowed_buyer_types',e.target.checked?[...draft.allowed_buyer_types,role]:draft.allowed_buyer_types.filter(x=>x!==role))}/>)}</div></fieldset>
   <Field label={tx('notes')}><textarea className="lx-textarea" value={draft.notes} disabled={saving} onChange={e=>set('notes',e.target.value)} data-track-private/></Field>
   <div className="lx-btn-row"><button type="submit" className="lx-btn-primary" disabled={saving||!read.current} data-track-private>{tx(saving?'saving':'saveRule')}</button><button type="button" className="lx-btn-secondary" disabled={saving} onClick={()=>setDraft(null)} data-track-private>{tx('cancel')}</button></div>
  </form>}
  <ReadState read={read}/>
  {read.current&&<RecordTable columns={[tx('category'),tx('thCountry'),tx('visible'),tx('purchasable'),tx('approvalRequired'),tx('riskTier'),tx('buyerTypes'),tx('notes'),...(canEdit?[tx('edit')]:[])]} rows={rules} empty={tx('noCountryRules')} rowKey={r=>r.id??`${r.category}:${r.country_code}`} render={r=>[
   <strong>{r.category}</strong>,r.country_code,
   <Status value={r.is_visible} yes={tx('visible')} no={t('logistics.operatorOverview.hidden')}/>,
   <Status value={r.is_purchasable} yes={tx('purchasable')} no={t('logistics.operatorOverview.notPurchasable')}/>,
   r.requires_approval===true?tx('approvalRequired'):r.requires_approval===false?t('common.no'):'—',
   <LogisticsStatusPill status={r.risk_tier} label={riskKey[r.risk_tier]?tx(riskKey[r.risk_tier]):r.risk_tier??'—'}/>,roleText(r.allowed_buyer_types),r.notes||'—',
   ...(canEdit?[<button type="button" className="lx-btn-secondary" disabled={saving||!parseRoleArray(r.allowed_buyer_types)||typeof r.is_visible!=='boolean'||typeof r.is_purchasable!=='boolean'||typeof r.requires_approval!=='boolean'||!RISKS.includes(r.risk_tier)} onClick={()=>open(r)} data-track-private>{tx('edit')}</button>]:[])
  ]}/>}
 </div>;
}
