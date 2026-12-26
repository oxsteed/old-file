import React,{useRef,useState} from 'react';
import { useTranslation } from 'react-i18next';
import { adminUpdateMarkupRule,adminUpdateFeeRule } from '../../../api/logistics';
import axios from '../../../api/axios';
import toast from 'react-hot-toast';
import LogisticsModal from '../../../components/logistics/LogisticsModal';
import { Check,Field,Header,Metric,RecordTable,ReadState,ScopedAdminPage,Status,expectRecords,formatPercent,formatUSD,rootClass,usePolicyRead } from './LogisticsAdminRecords';
const NS='adminPricing';
export default function PricingAdmin(){return <ScopedAdminPage component={PricingBody}/>;}
function PricingBody({user}){
 const {t,i18n}=useTranslation(),tx=k=>t(`${NS}.${k}`),lang=i18n.language;
 const canEdit=user?.role==='super_admin';
 const markup=usePolicyRead(async signal=>expectRecords((await axios.get('/admin/logistics/markup-rules',{signal})).data.data));
 const fees=usePolicyRead(async signal=>expectRecords((await axios.get('/admin/logistics/fee-rules',{signal})).data.data));
 const [tab,setTab]=useState('markup'),[editing,setEditing]=useState(null),[form,setForm]=useState({}),[error,setError]=useState(''),[saving,setSaving]=useState(false);
 const busy=useRef(false);
 const current=tab==='markup'?markup:fees, data=current.value||[];
 const open=(rule,type)=>{
  if(!canEdit||!current.current||busy.current)return;
  setEditing({id:rule.id,type,rule});setError('');
  setForm(type==='markup'?{markup_pct:rule.markup_pct??'',priority:rule.priority,description:rule.description,is_active:rule.is_active}:{amount_cents:rule.amount_cents??'',pct_of_product:rule.pct_of_product??'',is_active:rule.is_active});
 };
 const set=(k,v)=>setForm(f=>({...f,[k]:v}));
 const validRate=v=>v===''||(/^(?:\d+(?:\.\d{1,4})?|\.\d{1,4})$/.test(String(v))&&Number(v)<=99.9999);
 const validCents=v=>v===''||(/^\d+$/.test(String(v))&&Number(v)<=2147483647);
 const save=async e=>{
  e.preventDefault();if(!canEdit||!editing||!current.current||busy.current)return;
  if(editing.type==='markup'?!validRate(form.markup_pct):!validRate(form.pct_of_product)||!validCents(form.amount_cents)){setError(tx('invalidAmounts'));return;}
  busy.current=true;setSaving(true);setError('');
  try{
   if(editing.type==='markup'){await adminUpdateMarkupRule(editing.id,form);toast.success(tx('markupUpdatedToast'));markup.reload();}
   else{await adminUpdateFeeRule(editing.id,form);toast.success(tx('feeUpdatedToast'));fees.reload();}
   setEditing(null);
  }catch(err){setError(err.response?.data?.error||err.response?.data?.message||err.message);}
  finally{busy.current=false;setSaving(false);}
 };
 const status=r=><Status value={r.is_active} yes={tx('activeLabel')} no={t('adminLogisticsLanes.inactive')}/>;
 const edit=(r,type)=><button type="button" className="lx-btn-secondary" disabled={saving||typeof r.is_active!=='boolean'} onClick={()=>open(r,type)} data-track-private>{tx('edit')}</button>;
 const scope=r=><div><strong>{r.scope??'—'}</strong><small className="lx-policy-sub">{[r.scope_id!=null?`#${r.scope_id}`:null,r.category].filter(Boolean).join(' · ')||'—'}</small></div>;
 return <div className={rootClass}>
  <Header title={tx('title')} subtitle={tx('subtitle')}/>
  <div className="lx-policy-note"><strong>{tx('stackOrderLabel')}</strong> {tx('stackOrder')}</div>
  <div className="lx-kpi-grid"><Metric label={tx('tabMarkup')} value={markup.current?markup.value.length:null} detail={markup.error?t('logistics.workspace.dataError.title'):null}/><Metric label={tx('tabFees')} value={fees.current?fees.value.length:null} detail={fees.error?t('logistics.workspace.dataError.title'):null}/></div>
  <div className="lx-btn-row" role="group" aria-label={tx('title')}>{[['markup','tabMarkup'],['fees','tabFees']].map(([key,label])=><button key={key} type="button" className="lx-btn-secondary lx-policy-chip" aria-pressed={tab===key} onClick={()=>setTab(key)} disabled={saving} data-track-private>{tx(label)}</button>)}</div>
  <ReadState read={current}/>
  {current.current&&(tab==='markup'?<RecordTable columns={[tx('thScope'),tx('thMarkupPct'),tx('fixedUsd'),tx('thPriority'),tx('thActive'),...(canEdit?[tx('edit')]:[])]} rows={data} empty={tx('emptyMarkup')} render={r=>[scope(r),<strong>{formatPercent(r.markup_pct,lang)}</strong>,formatUSD(r.markup_fixed_cents,lang,true),r.priority??'—',status(r),...(canEdit?[edit(r,'markup')]:[])]}/>:<RecordTable columns={[tx('thFeeType'),tx('thScope'),tx('thPctOfProduct'),tx('fixedUsd'),tx('maxUsd'),tx('thActive'),...(canEdit?[tx('edit')]:[])]} rows={data} empty={tx('emptyFees')} render={r=>[<strong>{r.fee_type?.replace(/_/g,' ')??'—'}</strong>,scope(r),formatPercent(r.pct_of_product,lang),formatUSD(r.amount_cents,lang,true),formatUSD(r.max_cents,lang,true),status(r),...(canEdit?[edit(r,'fee')]:[])]}/>)}
  <LogisticsModal open={!!editing&&canEdit} title={editing?.type==='fee'?tx('editFeeTitle'):tx('editMarkupTitle')} dismissable={!saving} onClose={()=>{if(!busy.current)setEditing(null);}}>
   {editing&&<form className="logistics-experience logistics-operator logistics-admin-experience lx-policy-admin lx-policy-form" onSubmit={save}>
    <div className="lx-policy-note"><strong>{editing.rule.fee_type??editing.rule.scope}</strong><div>{editing.rule.category??''} {editing.rule.scope_id!=null?`#${editing.rule.scope_id}`:''}</div></div>
    {error&&<p role="alert" className="lx-policy-note">{error}</p>}
    {editing.type==='markup'?<Field label={tx('markupPctLabel')}><input type="number" min="0" max="99.9999" step=".0001" className="lx-input" value={form.markup_pct} disabled={saving} onChange={e=>set('markup_pct',e.target.value)} data-track-private/></Field>:<>
     <Field label={tx('pctOfProductLabel')}><input type="number" min="0" max="99.9999" step=".0001" className="lx-input" value={form.pct_of_product} disabled={saving} onChange={e=>set('pct_of_product',e.target.value)} data-track-private/></Field>
     <Field label={tx('fixedUsdCents')}><input type="number" min="0" max="2147483647" step="1" className="lx-input" value={form.amount_cents} disabled={saving} onChange={e=>set('amount_cents',e.target.value)} data-track-private/><small className="lx-policy-sub">{formatUSD(form.amount_cents,lang,true)}</small></Field>
    </>}
    <Check label={tx('activeLabel')} checked={form.is_active===true} disabled={saving} onChange={e=>set('is_active',e.target.checked)}/>
    <div className="lx-btn-row"><button type="submit" className="lx-btn-primary" disabled={saving||!current.current} data-track-private>{saving?t('adminLogisticsLanes.saving'):t('common.save')}</button><button type="button" className="lx-btn-secondary" disabled={saving} onClick={()=>setEditing(null)} data-track-private>{t('common.cancel')}</button></div>
   </form>}
  </LogisticsModal>
 </div>;
}
