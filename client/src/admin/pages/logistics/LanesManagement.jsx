import React,{useRef,useState} from 'react';
import { useTranslation } from 'react-i18next';
import { adminCreateLane,adminUpdateLane } from '../../../api/logistics';
import axios from '../../../api/axios';
import toast from 'react-hot-toast';
import LogisticsStatusPill from '../../../components/logistics/LogisticsStatusPill';
import { useHasGrant } from '../../lib/GrantGuard';
import { Check, Field, Header, Metric, RecordTable, ReadState, ScopedAdminPage, Status, expectRecords, formatCount, formatPercent, parseRoleArray, rootClass, usePolicyRead } from './LogisticsAdminRecords';
const NS='adminLogisticsLanes';
const RISK=['low','managed','restricted','prohibited'];
const FREIGHT=['air','sea_fcl','sea_lcl','road','rail','multimodal','courier','express'];
const FULFILL=['direct','pooled','freight_forward','distributor','recurring','private_label'];
const riskKey={low:'riskLow',managed:'riskManaged',restricted:'riskRestricted',prohibited:'riskProhibited'};
const fulKey={direct:'fulDirect',pooled:'fulPooled',freight_forward:'fulFreightForward',distributor:'fulDistributor',recurring:'fulRecurring',private_label:'fulPrivateLabel'};
const freightKey={air:'freightAir',sea_fcl:'freightSeaFcl',sea_lcl:'freightSeaLcl',road:'freightRoad',rail:'freightRail',multimodal:'freightMultimodal',courier:'freightCourier',express:'freightExpress'};
const initial=()=>({code:'',name:'',description:'',origin_country:'',destination_country:'',risk_tier:'low',fulfillment_model:'direct',default_markup_pct:'0.15',customs_complexity:'2',requires_business_verification:false,requires_manual_approval:false,is_active:true,freight_options:[],notes:''});
export default function LanesManagement(){return <ScopedAdminPage component={LanesBody}/>;}
function LanesBody({user}){
 const {t,i18n}=useTranslation(), tx=k=>t(`${NS}.${k}`);
 const grant=useHasGrant('logistics.procurement');
 const canEdit=user?.role==='super_admin'||(user?.role==='admin'&&!grant.loading&&grant.allowed);
 // Public endpoint returns only active lanes. Never suggest inactive rows are included.
 const read=usePolicyRead(async signal=>expectRecords((await axios.get('/logistics/lanes',{signal})).data.data));
 const [form,setForm]=useState(null),[editLane,setEditLane]=useState(null),[saving,setSaving]=useState(false),[error,setError]=useState('');
 const busy=useRef(false),formRef=useRef(null);
 const lanes=read.value||[];
 const open=lane=>{
  if(!canEdit||!read.current||busy.current)return;
  const freight=lane?parseRoleArray(lane.freight_options):[];
  if(!freight)return;
  setEditLane(lane||null);setError('');
  setForm(lane?{...initial(),code:lane.code,name:lane.name,origin_country:lane.origin_country,destination_country:lane.destination_country,risk_tier:lane.risk_tier,fulfillment_model:lane.fulfillment_model,default_markup_pct:lane.default_markup_pct??'',customs_complexity:lane.customs_complexity??'',requires_business_verification:lane.requires_business_verification===true,requires_manual_approval:lane.requires_manual_approval===true,is_active:lane.is_active===true,freight_options:freight,notes:lane.notes??''}:initial());
  requestAnimationFrame(()=>formRef.current?.scrollIntoView({block:'start'}));
 };
 const set=(k,v)=>setForm(f=>({...f,[k]:v}));
 const save=async e=>{
  e.preventDefault();if(!canEdit||!read.current||busy.current)return;
  if(!form.code||!form.name||!/^[A-Z]{2}$/.test(form.origin_country)||!/^[A-Z]{2}$/.test(form.destination_country)){setError(tx('toastMissingFields'));return;}
  if(!/^(?:\d+(?:\.\d{1,4})?|\.\d{1,4})$/.test(String(form.default_markup_pct))||Number(form.default_markup_pct)>99.9999||!/^([1-5])$/.test(String(form.customs_complexity))){setError(tx('invalidPricingFields'));return;}
  const body={name:form.name,risk_tier:form.risk_tier,fulfillment_model:form.fulfillment_model,default_markup_pct:String(form.default_markup_pct),customs_complexity:Number(form.customs_complexity),requires_business_verification:form.requires_business_verification,requires_manual_approval:form.requires_manual_approval,freight_options:form.freight_options,notes:form.notes};
  busy.current=true;setSaving(true);setError('');
  try{if(editLane)await adminUpdateLane(editLane.id,{...body,is_active:form.is_active});else await adminCreateLane({...body,code:form.code,origin_country:form.origin_country,destination_country:form.destination_country,description:form.description});
   toast.success(tx(editLane?'toastLaneUpdated':'toastLaneCreated'));setForm(null);read.reload();
  }catch(err){setError(err.response?.data?.error||err.response?.data?.message||err.message);}
  finally{busy.current=false;setSaving(false);}
 };
 return <div className={rootClass}>
  <Header title={tx('title')} subtitle={tx('subtitle')} actions={canEdit&&<button type="button" className="lx-btn-primary" disabled={!read.current||saving} onClick={()=>open()} data-track-private>{tx('newLane')}</button>}/>
  <div className="lx-policy-note">{tx('activeOnly')}</div>
  {read.current&&<div className="lx-kpi-grid"><Metric label={tx('active')} value={lanes.length}/><Metric label={tx('riskRestricted')} value={lanes.filter(l=>l.risk_tier==='restricted').length}/><Metric label={tx('manualApprovalRequired')} value={lanes.filter(l=>l.requires_manual_approval===true).length}/></div>}
  {form&&canEdit&&<form className="lx-card lx-policy-form" ref={formRef} onSubmit={save}>
   <h2>{tx(editLane?'formEditTitle':'formCreateTitle')}</h2>
   {error&&<p role="alert" className="lx-policy-note">{error}</p>}
   <div className="lx-policy-form-grid">
    {!editLane&&<Field label={tx('code')}><input className="lx-input" required value={form.code} maxLength={80} disabled={saving} onChange={e=>set('code',e.target.value.toLowerCase().replace(/\s/g,'_'))} data-track-private/></Field>}
    <Field label={tx('name')}><input className="lx-input" required maxLength={200} value={form.name} disabled={saving} onChange={e=>set('name',e.target.value)} data-track-private/></Field>
    {[['origin_country','originCountry'],['destination_country','destinationCountry']].map(([k,label])=><Field key={k} label={tx(label)}><input className="lx-input" maxLength={2} required disabled={saving||!!editLane} value={form[k]} onChange={e=>set(k,e.target.value.toUpperCase())} data-track-private/></Field>)}
    {[['risk_tier','riskTier',RISK,riskKey],['fulfillment_model','fulfillmentModel',FULFILL,fulKey]].map(([k,label,options,keys])=><Field key={k} label={tx(label)}><select className="lx-select" value={form[k]} disabled={saving} onChange={e=>set(k,e.target.value)} data-track-private>{options.map(opt=><option key={opt} value={opt}>{tx(keys[opt])}</option>)}</select></Field>)}
    <Field label={t('adminPricing.markupPctLabel')}><input className="lx-input" type="number" min="0" max="99.9999" step=".0001" required value={form.default_markup_pct} disabled={saving} onChange={e=>set('default_markup_pct',e.target.value)} data-track-private/></Field>
    <Field label={tx('customsComplexity')}><input className="lx-input" type="number" min="1" max="5" step="1" required value={form.customs_complexity} disabled={saving} onChange={e=>set('customs_complexity',e.target.value)} data-track-private/></Field>
   </div>
   <fieldset className="lx-policy-form"><legend>{tx('freightOptions')}</legend><div className="lx-btn-row">{[...new Set([...FREIGHT,...form.freight_options])].map(opt=><button type="button" className="lx-btn-secondary lx-policy-chip" key={opt} aria-pressed={form.freight_options.includes(opt)} disabled={saving} onClick={()=>set('freight_options',form.freight_options.includes(opt)?form.freight_options.filter(x=>x!==opt):[...form.freight_options,opt])} data-track-private>{freightKey[opt]?tx(freightKey[opt]):opt}</button>)}</div></fieldset>
   <div className="lx-policy-form-grid">{[['requires_business_verification','businessVerificationRequired'],['requires_manual_approval','manualApprovalRequired'],...(editLane?[['is_active','active']]:[])].map(([k,label])=><Check key={k} label={tx(label)} checked={form[k]} disabled={saving} onChange={e=>set(k,e.target.checked)}/>)}</div>
   <Field label={tx('notes')}><textarea className="lx-textarea" value={form.notes} disabled={saving} onChange={e=>set('notes',e.target.value)} data-track-private/></Field>
   <div className="lx-btn-row"><button type="submit" className="lx-btn-primary" disabled={saving||!read.current} data-track-private>{tx(saving?'saving':editLane?'updateLane':'createLane')}</button><button type="button" className="lx-btn-secondary" onClick={()=>setForm(null)} disabled={saving} data-track-private>{tx('cancel')}</button></div>
  </form>}
  <ReadState read={read}/>
  {read.current&&<RecordTable columns={[tx('thName'),tx('thRoute'),tx('thRisk'),tx('thMarkup'),tx('thCustoms'),tx('thFlags'),tx('thStatus'),tx('thPos'),...(canEdit?[tx('edit')]:[])]} rows={lanes} empty={tx('noActiveLanes')} render={l=>[
   <div><strong>{l.name}</strong><small className="lx-policy-sub">{l.code}</small></div>,<bdi>{l.origin_country} → {l.destination_country}</bdi>,<LogisticsStatusPill status={l.risk_tier} label={riskKey[l.risk_tier]?tx(riskKey[l.risk_tier]):l.risk_tier??'—'}/>,
   formatPercent(l.default_markup_pct,i18n.language),l.customs_complexity==null?'—':`${l.customs_complexity}/5`,
   <div>{l.requires_business_verification===true&&<small className="lx-policy-sub">{tx('businessVerificationRequired')}</small>}{l.requires_manual_approval===true&&<small className="lx-policy-sub">{tx('manualApprovalRequired')}</small>}{l.requires_business_verification!==true&&l.requires_manual_approval!==true?'—':null}</div>,
   <Status value={l.is_active} yes={tx('active')} no={tx('inactive')}/>,formatCount(l.active_po_count,i18n.language),
   ...(canEdit?[<button type="button" className="lx-btn-secondary" disabled={saving||!parseRoleArray(l.freight_options)||!RISK.includes(l.risk_tier)||!FULFILL.includes(l.fulfillment_model)||typeof l.requires_business_verification!=='boolean'||typeof l.requires_manual_approval!=='boolean'||typeof l.is_active!=='boolean'} onClick={()=>open(l)} data-track-private>{tx('edit')}</button>]:[])
  ]}/>}
 </div>;
}
