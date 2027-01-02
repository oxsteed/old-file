import {useCallback,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
import useWorkspaceResource from '../../hooks/useWorkspaceResource';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../../api/authSessionEpoch';
import {formatMoney} from '../../shared/money';
import {recurringRoyaltyCopy} from './recurringRoyaltyCopy';
const states={review_required:9,paid_current:10,awaiting_payment:11,ending:12,cancelled:13,refunded:14};
function Subscription({row,c,locale,epoch}){
 const [confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[outcome,setOutcome]=useState(null);
 const lock=useRef(false);
 const observation=outcome?.observed||row.lastObservation;
 const stamp=observation?.checkedAt?new Date(observation.checkedAt):null;
 const status=observation?c[states[observation.status]??3]:c[3];
 async function action(kind){
  if(lock.current||!isCurrentAuthEpoch(epoch)||kind==='cancel'&&(!confirm||outcome?.error))return;
  lock.current=true;setBusy(true);setOutcome(null);
  try{
   const response=await api.post('/api-products/'+row.apiProductId+'/recurring/'+kind,{subscriptionRowId:row.subscriptionRowId,orderItemId:row.orderItemId,...(kind==='cancel'?{confirmPeriodEnd:true}:{})},{_authEpoch:epoch});
   const result=response.data?.data;
   if(response.data?.success!==true||!result||result.entitlementGranted!==false||!(result.status in states)||kind==='cancel'&&result.cancelAtPeriodEnd!==true&&result.status!=='cancelled')throw Error();
   if(isCurrentAuthEpoch(epoch)){setOutcome({observed:result,cancelled:kind==='cancel'});setConfirm(false);}
  }catch{if(isCurrentAuthEpoch(epoch)){setOutcome({error:true});setConfirm(false);}}
  finally{lock.current=false;if(isCurrentAuthEpoch(epoch))setBusy(false);}
 }
 return <article className="border border-border rounded p-3 space-y-2" data-track-private>
  <p><bdi>#{row.orderItemId}</bdi> · {c[24]}: {formatMoney(row.monthlyMinor,row.currency,locale)}</p>
  <p>{c[2]} {status} {stamp&&Number.isFinite(stamp.getTime())&&<time dateTime={stamp.toISOString()}>{stamp.toLocaleString(locale)}</time>}</p>
  {outcome?.error&&<p role="alert">{c[8]}</p>}{outcome?.cancelled&&<p role="status">{c[7]}</p>}
  <button type="button" disabled={busy} onClick={()=>action('reconcile')} className="rounded border border-border px-3 py-2">{c[4]}</button>
  {!outcome?.cancelled&&observation?.status!=='cancelled'&&<div className="space-y-2"><label className="block"><input type="checkbox" checked={confirm} disabled={busy} onChange={e=>setConfirm(e.target.checked)}/> {c[6]}</label>
  <button type="button" disabled={busy||!confirm||outcome?.error} onClick={()=>action('cancel')} className="rounded border border-border px-3 py-2">{c[5]}</button></div>}
 </article>;
}
export default function RecurringBillingEvidence({orderId,scopeKey,enabled}){
 const {t,i18n}=useTranslation(),c=recurringRoyaltyCopy(i18n.language),epoch=currentAuthEpoch();
 const read=useCallback(async()=>{
  const response=await api.get('/api-products/orders/'+orderId+'/recurring',{_authEpoch:epoch});
  const payload=response.data?.data;
  if(!isCurrentAuthEpoch(epoch)||response.data?.success!==true||!payload||!Array.isArray(payload.items))throw Error();
  return payload;
 },[orderId,epoch]);
 const resource=useWorkspaceResource({scopeKey:JSON.stringify([scopeKey,epoch,orderId]),enabled:!!enabled&&!!orderId,read});
 if(!enabled||resource.status==='ready'&&(!resource.data.enabled||!resource.data.items.length))return null;
 return <section className="border border-border rounded-lg p-3 space-y-2" aria-label={c[0]} data-track-private>
  <h2>{c[0]}</h2><p>{c[1]}</p>
  {resource.status==='loading'&&<p role="status">{t('common.loading')}</p>}
  {['error','forbidden'].includes(resource.status)&&<p role="alert">{c[8]} <button type="button" onClick={resource.reload}>{t('common.retry')}</button></p>}
  {(resource.data?.items||[]).map(row=><Subscription key={row.subscriptionRowId+':'+epoch} row={row} c={c} locale={i18n.language||'en'} epoch={epoch}/>)}
 </section>;
}
