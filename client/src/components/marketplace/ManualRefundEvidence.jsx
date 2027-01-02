import {useState,useRef,useCallback} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
import useWorkspaceResource from '../../hooks/useWorkspaceResource';
import {formatMoney} from '../../shared/money';
import {manualRefundCopy} from './manualRefundCopy';
function ReceiptRow({row,orderId,onChanged,c,locale}){
 const [reference,setReference]=useState(''),[checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(false),lock=useRef(false);
 const status={awaiting_merchant_evidence:c[1],awaiting_payer_confirmation:c[2],receipt_confirmed:c[3]}[row.status]||row.status;
 const valid=Number.isSafeInteger(row.amountMinor)&&row.amountMinor>0&&row.currencyCode==='USD';
 async function submit(e){e.preventDefault();if(lock.current||!checked||!valid||(!row.canConfirm&&!row.canAttest))return;lock.current=true;setBusy(true);setError(false);try{
   const payload={amountMinor:row.amountMinor,currencyCode:row.currencyCode,...(row.canConfirm?{receiptConfirmed:true}:{receiptReference:reference.trim()})};
   const r=await api.post(`/orders/${orderId}/manual-refunds/${row.refundId}/${row.canConfirm?'confirm':'attest'}`,payload);
   if(r.data?.success!==true||!r.data?.data)throw Error();setReference('');setChecked(false);await onChanged?.();
 }catch{setError(true);}finally{lock.current=false;setBusy(false);}}
 return <article className="space-y-2 border border-border rounded p-3" data-track-private><p><strong>{status}</strong> · {valid?formatMoney(row.amountMinor,row.currencyCode,locale):'—'}</p>{error&&<p role="alert">{c[10]}</p>}
  {(row.canAttest||row.canConfirm)&&<form className="space-y-2" onSubmit={submit} data-track-private>
    {row.canAttest&&<label className="block">{c[5]}<input value={reference} maxLength={80} required className="block border border-border rounded p-2 w-full" onChange={e=>setReference(e.target.value)} autoComplete="off" data-track-private/></label>}
    <label className="block"><input type="checkbox" checked={checked} onChange={e=>setChecked(e.target.checked)} data-track-private/> {row.canConfirm?c[7]:c[6]}</label>
    <button type="submit" className="rounded bg-solid-orange text-on-solid px-3 py-2 disabled:opacity-85" disabled={busy||!checked||!valid||row.canAttest&&!reference.trim()} data-track-private>{row.canConfirm?c[9]:c[8]}</button>
  </form>}
 </article>;
}
export default function ManualRefundEvidence({orderId,scopeKey,enabled=true,onChanged}){
 const {i18n,t}=useTranslation(),c=manualRefundCopy(i18n.language);
 const read=useCallback(async()=>{const r=await api.get(`/orders/${orderId}/manual-refunds`);if(r.data?.success!==true||!Array.isArray(r.data.data))throw Error();return r.data.data;},[orderId]);
 const resource=useWorkspaceResource({scopeKey:`${scopeKey||''}:${orderId}`,enabled:enabled&&!!orderId,read});
 if(!enabled||resource.status==='ready'&&!resource.data?.length)return null;
 return <section className="space-y-2 border border-border rounded-lg p-3" data-track-private aria-label={c[0]}>
  <h2>{c[0]}</h2><p>{c[4]}</p>{resource.status==='loading'&&<p role="status">{t('common.loading')}</p>}
  {['error','forbidden'].includes(resource.status)&&<p role="alert">{c[10]} <button type="button" onClick={resource.reload} data-track-private>{t('common.retry')}</button></p>}
  {(resource.data||[]).map(row=><ReceiptRow key={row.refundId} row={row} orderId={orderId} c={c} locale={i18n.language} onChanged={async()=>{await resource.reload();await onChanged?.();}}/>)}
 </section>;
}
