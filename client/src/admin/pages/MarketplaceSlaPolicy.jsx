import {useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {Link} from 'react-router-dom';
import {useAuth} from '../../hooks/useAuth';
import api from '../../api/axios';
import {currentAuthEpoch,isCurrentAuthEpoch,assertCurrentAuthEpoch} from '../../api/authSessionEpoch';
import {collectAdminActionStepup} from '../lib/adminActionStepup';
const base='/support/marketplace-sla-policy';
const keys=['acceptance_minutes','shipment_minutes','return_review_minutes','refund_evidence_minutes'];
const blank=Object.fromEntries(keys.map(k=>[k,'']));
function Workspace({user}){
 const {t}=useTranslation(),epoch=currentAuthEpoch(),mounted=useRef(true),busyRef=useRef(false),pending=useRef(null);
 const [data,setData]=useState(null),[enabled,setEnabled]=useState(false),[values,setValues]=useState(blank),[confirmed,setConfirmed]=useState(false),[review,setReview]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(false),[ready,setReady]=useState(false);
 const current=()=>mounted.current&&isCurrentAuthEpoch(epoch);
 const refresh=async()=>{
  setReady(false);
  try{const r=await api.get(base,{_authEpoch:epoch});if(!current())return;
   if(!Array.isArray(r.data?.data?.records))throw Error();
   setData(r.data.data);const active=r.data.data.active;
   setEnabled(active?.enabled===true);setValues(Object.fromEntries(keys.map(k=>[k,active?.[k]==null?'':String(active[k])])));
   setConfirmed(false);setReview('');setError(false);setReady(true);
  }catch{if(current())setError(true);}
 };
 useEffect(()=>{mounted.current=true;refresh();return()=>{mounted.current=false;};},[]); // actor/epoch keyed wrapper
 const validValue=v=>v===''||/^\d+$/.test(v)&&Number(v)>=15&&Number(v)<=43200;
 const valid=!enabled||keys.every(k=>validValue(values[k]))&&keys.some(k=>values[k]!=='');
 const submit=async(kind,id)=>{
  if(!ready||busyRef.current||!current())return;
  const body=kind==='draft'?{enabled,...Object.fromEntries(keys.map(k=>[k,enabled&&values[k]!==''?Number(values[k]):null]))}:{confirmed:true};
  const path=kind==='draft'?base+'/drafts':base+'/drafts/'+id+'/approve';
  const signature=JSON.stringify([path,body]);if(pending.current?.signature!==signature)pending.current={signature,requestId:crypto.randomUUID()};
  busyRef.current=true;setBusy(true);setError(false);
  try{
   const scoped={post:(url,d,opt={})=>api.post(url,d,{...opt,_authEpoch:epoch})};
   const step=kind==='approve'?await collectAdminActionStepup(scoped,base+'/drafts/'+id+'/stepup-challenges',t):{};
   assertCurrentAuthEpoch(epoch);if(!current())return;
   const r=await scoped.post(path,{...body,requestId:pending.current.requestId,...step});
   if(!current())return;if(!r.data?.data?.id)throw Error();
   pending.current=null;await refresh();
  }catch{if(current())setError(true);}
  finally{busyRef.current=false;if(current())setBusy(false);}
 };
 const label=k=>t('marketplaceSla.'+k);
 return <section className="border border-border rounded-xl p-4 mb-6 space-y-3">
   <h2 className="font-semibold">{label('title')}</h2>
   <p>{label('description')}</p>
   <button type="button" disabled={busy} onClick={refresh}>{label('refresh')}</button>
   {error&&<p role="alert">{label('error')}</p>}
   {data&&<p role="status">{data.active?.enabled?label('active')+' v'+data.active.revision:label('disabled')}</p>}
   <fieldset disabled={!ready||busy} className="space-y-2">
    <form className="space-y-2" onSubmit={e=>{e.preventDefault();if(valid&&confirmed)submit('draft');}}>
     <label><input type="checkbox" checked={enabled} onChange={e=>{setEnabled(e.target.checked);setConfirmed(false);}}/> {label('enabled')}</label>
     {keys.map(k=><label key={k} className="block">{label(k)}
       <input className="block rounded border p-2" type="number" min="15" max="43200" step="1" disabled={!enabled} value={values[k]} onChange={e=>{setValues(p=>({...p,[k]:e.target.value}));setConfirmed(false);}}/>
     </label>)}
     <label className="block"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {label('confirm')}</label>
     <button type="submit" disabled={!valid||!confirmed}>{label('draft')}</button>
    </form>
    <h3 className="font-semibold">{label('history')}</h3>
    {(data?.records||[]).map((r,i)=><article key={r.id} className="border-t border-border py-2 space-y-1">
      <p>v{r.revision} · {r.approvedAt?label('reviewed'):label('draft')} · {r.enabled?label('enabled'):label('disabled')}</p>
      <dl>{keys.map(k=><div key={k}><dt>{label(k)}</dt><dd>{r[k]??label('disabled')}</dd></div>)}</dl>
      {!r.approvedAt&&i===0&&(r.createdBy===user.id?<p>{label('independent')}</p>:<>
       <label><input type="checkbox" checked={review===r.id} onChange={e=>setReview(e.target.checked?r.id:'')}/> {label('confirm')}</label>
       <button type="button" disabled={review!==r.id} onClick={()=>submit('approve',r.id)}>{label('approve')}</button>
      </>)}
    </article>)}
   </fieldset>
   {data?.obligations?.length>0&&<ul className="space-y-2">
    {data.obligations.map(o=><li key={o.id} className="border-t border-border py-2">
      <p>{label(o.stage+'_minutes')} · v{o.revision}</p>
      <p>{new Date(o.started_at).toLocaleString()} → {new Date(o.due_at).toLocaleString()} {o.resolved_at&&' · '+t('support.workspace.status.resolved')+' '+new Date(o.resolved_at).toLocaleString()}</p>
      <Link to={'/admin/orders?marketplaceOrder='+encodeURIComponent(o.order_id)}>#{o.order_id}</Link>
      {o.case_number&&<> · <Link to={'/admin/support/chat?ticket='+encodeURIComponent(o.support_case_id)}>{t('support.hub.caseNumber',{number:o.case_number,defaultValue:'#'+o.case_number})}</Link></>}
    </li>)}
   </ul>}
 </section>
}
export default function MarketplaceSlaPolicy(){
 const {user,loading,verificationUnavailable}=useAuth();
 return user?.id&&user.role==='super_admin'&&!loading&&!verificationUnavailable?<Workspace key={JSON.stringify([user.id,currentAuthEpoch()])} user={user}/>:null;
}
