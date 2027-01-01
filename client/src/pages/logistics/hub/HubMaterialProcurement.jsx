import {useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {useAuth} from '../../../hooks/useAuth';
import api from '../../../api/axios';
import HubSupplierMaterials from './HubSupplierMaterials';
import {materialLabels} from './hubMaterialText';
const base='/logistics/hub-materials';
const ref=id=>String(id||'').slice(0,8).toUpperCase();
const amount=value=>{const n=BigInt(value);return 'HTG '+String(n/100n)+'.'+String(n%100n).padStart(2,'0');};
export default function HubMaterialProcurement({site,mode,onChanged}){
 const {user}=useAuth(),{i18n}=useTranslation(),t=materialLabels(i18n.resolvedLanguage||i18n.language);
 return user?.id&&site&&['merchant','operator'].includes(mode)?<><Workspace key={user.id+':'+site+':'+mode} {...{site,mode,t,onChanged}}/><HubSupplierMaterials {...{site,mode,onChanged}}/></>:null;
}
function Workspace({site,mode,t,onChanged}){
 const merchant=mode==='merchant',path=base+'/'+site;
 const [data,setData]=useState(null),[orders,setOrders]=useState([]),[selected,setSelected]=useState(''),
   [asn,setAsn]=useState(''),[error,setError]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState(false);
 const epoch=useRef(0),lock=useRef(false),abortRef=useRef(null);
 const read=async()=>{
  const n=++epoch.current;abortRef.current?.abort();const abort=new AbortController();abortRef.current=abort;
  setError(false);setBusy(true);setData(null);setOrders([]);setSelected('');setAsn('');
  try{
   const [s,o]=await Promise.all([api.get(path+'/sources',{params:{mode},signal:abort.signal}),merchant?api.get(path+'/eligible-orders',{signal:abort.signal}):Promise.resolve(null)]);
   if(n!==epoch.current||abort.signal.aborted)return;
   if(!Array.isArray(s.data?.data?.sources)||(merchant&&!Array.isArray(o.data?.data?.orders)))throw Error('invalid response');
   setData(s.data.data.sources);setOrders(o?.data?.data?.orders||[]);
  }catch{if(n===epoch.current&&!abort.signal.aborted)setError(true);}
  finally{if(n===epoch.current&&!abort.signal.aborted)setBusy(false);}
 };
 useEffect(()=>{read();return()=>{epoch.current+=1;abortRef.current?.abort();lock.current=false;};},[path,mode]);
 async function run(route,body,form){
  if(lock.current||busy||error)return;
  lock.current=true;const n=++epoch.current;setBusy(true);setError(false);setNotice(false);
  try{
   const r=await api.post(path+route,body);if(n!==epoch.current)return;
   if(!r.data?.data?.orderId)throw Error('invalid response');
   form?.reset();setNotice(true);onChanged?.();await read();
  }catch{if(n===epoch.current)setError(true);}
  finally{lock.current=false;if(n===epoch.current)setBusy(false);}
 }
 const order=orders.find(o=>o.orderId===selected),target=order?.eligibleAsns?.find(a=>a.asn_id===asn);
 return <section data-track-private aria-label={t.title}>
  <h3>{t.title}</h3><p>{t.intro}</p>
  <button type="button" disabled={busy} onClick={read} data-track-private>{t.refresh}</button>
  {error&&<p role="alert">{t.error}</p>}{busy&&<p role="status">{t.loading}</p>}{notice&&<p role="status">{t.saved}</p>}
  {merchant&&data&&!error&&<>
   <h4>{t.eligible}</h4>
   {!orders.length&&<p>{t.emptyOrders}</p>}
   {!!orders.length&&<form className="hub-command" onSubmit={e=>{
    e.preventDefault();if(!order||!target||!e.currentTarget.elements.confirmed.checked)return;
    run('/bind',{orderId:order.orderId,asnId:target.asn_id,skuId:target.sku_id,acceptedMinor:order.materialMinor,confirmed:true},e.currentTarget);
   }} data-track-private>
    <label>{t.purchase}<select value={selected} onChange={e=>{setSelected(e.target.value);setAsn('');}} required disabled={busy}><option value="">—</option>{orders.map(o=><option key={o.orderId} value={o.orderId}>{[o.productName,o.supplierName,ref(o.orderId)].filter(Boolean).join(' · ')} · {o.quantity} EA · {amount(o.materialMinor)}</option>)}</select></label>
    {order&&<>
      <p>{t.paidCost}: <bdi>{amount(order.materialMinor)}</bdi> · {t.lot}: <bdi>{order.lot}</bdi> · {t.quantity}: <bdi>{order.quantity} EA</bdi></p>
      {!order.eligibleAsns?.length&&<p>{t.noAsn}</p>}
      <label>{t.asn}<select required value={asn} disabled={busy||!order.eligibleAsns?.length} onChange={e=>setAsn(e.target.value)}><option value="">—</option>{order.eligibleAsns?.map(a=><option key={a.asn_id} value={a.asn_id}>{a.code} · {a.barcode}</option>)}</select></label>
      <label><input key={selected+asn} type="checkbox" name="confirmed" required disabled={busy||!target} data-track-private/> {t.bindConfirm}</label>
    </>}
    <button type="submit" disabled={busy||!order||!target} data-track-private>{t.bind}</button>
   </form>}
  </>}
  {data&&!error&&<>
   <h4>{t.sources}</h4>
   {!data.length&&<p>{t.emptySources}</p>}
   {data.map(s=><article key={s.orderId}>
    <header><strong><bdi>{ref(s.orderId)} · {s.lot||'—'}</bdi></strong><span>{t[s.state]}</span>{merchant&&s.state!=='source_unverified'&&<bdi>{amount(s.materialMinor)}</bdi>}</header>
    <p>{t.asn}: <bdi>{ref(s.asnId)}</bdi> · {t.quantity}: <bdi>{s.quantity} EA</bdi></p>
    {s.lineId&&<p>{t.receipt}: <bdi>{ref(s.lineId)}</bdi></p>}
    {!merchant&&s.state==='awaiting_receipt'&&(
     s.eligibleReceipt?<form className="hub-command" onSubmit={e=>{
      e.preventDefault();const f=e.currentTarget,code=f.elements.packageCode.value;if(!f.elements.confirmed.checked)return;
      run('/allocate',{orderId:s.orderId,lineId:s.eligibleReceipt.line_id,packageCode:code,confirmed:true},f);
     }} data-track-private>
      <p>{t.receipt}: <bdi>{s.eligibleReceipt.lpn_code} · {s.eligibleReceipt.quantity} EA · {s.eligibleReceipt.lot}</bdi></p>
      <label>{t.package}<input name="packageCode" required maxLength={160} autoComplete="off" spellCheck={false} disabled={busy}/></label>
      <label><input type="checkbox" name="confirmed" required disabled={busy} data-track-private/> {t.allocateConfirm}</label>
      <button type="submit" disabled={busy} data-track-private>{t.allocate}</button>
     </form>:<p>{t.awaitReceipt}</p>
    )}
   </article>)}
  </>}
 </section>;
}
