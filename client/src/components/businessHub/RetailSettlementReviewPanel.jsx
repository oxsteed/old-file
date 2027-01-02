import {useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../../api/authSessionEpoch';
import {useAuth} from '../../context/AuthContext';
import {retailSettlementReviewText,retailSettlementWorksheetText} from './retailSettlementReviewText';
const base='/credit-cashback/admin/retail-settlement-reviews',PAGE=20;
const stateIndex={pending_review:8,evidence_confirmed:9,rejected:10};
export default function RetailSettlementReviewPanel({admin=false,businessId=null,scopeKey}){
 const {user}=useAuth();const {i18n}=useTranslation();
 return <ReviewWorkspace key={JSON.stringify([user?.id,scopeKey,businessId,admin,currentAuthEpoch()])} admin={admin} businessId={businessId} locale={i18n.resolvedLanguage||i18n.language}/>;
}
function ReviewWorkspace({admin,businessId,locale}){
 const w=retailSettlementReviewText(locale),planText=retailSettlementWorksheetText(locale),epoch=useRef(currentAuthEpoch()).current,alive=useRef(true),seq=useRef(0),lock=useRef(false);
 const [data,setData]=useState(null),[offset,setOffset]=useState(0),[error,setError]=useState(false),[busy,setBusy]=useState(false);
 const [action,setAction]=useState(null),[confirmed,setConfirmed]=useState(false),[password,setPassword]=useState(''),[totp,setTotp]=useState('');
 const current=()=>alive.current&&isCurrentAuthEpoch(epoch);
 const endpoint=admin?base:`/businesses/${encodeURIComponent(businessId)}/retail-settlement-statement`;
 function clear(){setAction(null);setConfirmed(false);setPassword('');setTotp('');}
 async function load(at=offset){
  const mine=++seq.current;setData(null);clear();setError(false);
  try{const {data:x}=await api.get(endpoint,{params:{limit:PAGE,offset:at},_authEpoch:epoch});
   if(!current()||seq.current!==mine)return;if(!Array.isArray(x?.entries)||x.payoutEnabled!==false)throw Error('Invalid evidence');
   setOffset(at);setData(x);
  }catch{if(current()&&seq.current===mine)setError(true);}
 }
 useEffect(()=>{alive.current=true;load(0);return()=>{alive.current=false;seq.current++;};},[]);
 async function submit(){
  if(!current()||!admin||!data?.enabled||!action||!confirmed||!/^\d{6,8}$/.test(totp)||lock.current)return;
  lock.current=true;setBusy(true);setError(false);const body={confirm:true,evidenceHash:action.evidenceHash,currentPassword:password,totpCode:totp,...(action.decision?{decision:action.decision}:{})};
  clear();
  try{await api.post(base+'/'+encodeURIComponent(action.id)+'/'+(action.decision?'decide':'propose'),body,{_authEpoch:epoch});if(current())await load();}
  catch{if(current()){setError(true);setData(null);}}
  finally{lock.current=false;if(current())setBusy(false);}
 }
 const money=(x,currency='USD')=>{
  if(!/^\d+$/.test(String(x??''))||!/^[A-Z]{3}$/.test(currency))return '—';
  try{const f=new Intl.NumberFormat(locale,{style:'currency',currency}),digits=f.resolvedOptions().maximumFractionDigits;
   const cents=BigInt(x),scale=10n**BigInt(digits);
   const fraction=digits?new Intl.NumberFormat(locale,{useGrouping:false,minimumIntegerDigits:digits}).format(cents%scale):'';
   return f.formatToParts(cents/scale).map(p=>p.type==='fraction'?fraction:p.value).join('');
  }catch{return '—';}
 };
 return <section className="space-y-3 rounded-xl border border-line-gray-700 p-4" data-track-private>
   <h3 className="text-xl font-semibold">{w[0]}</h3><p>{w[1]}</p>
   <button type="button" disabled={busy} onClick={()=>load()} className="rounded border px-3 py-2">{w[14]}</button>
   {error&&<p role="alert" className="text-fg-red-muted">{w[13]}</p>}
   {data&&<>
   {admin&&!data.enabled&&<p role="status">{w[12]}</p>}
   {!data.entries.length&&<p>{w[17]}</p>}
   {data.entries.map(e=><article key={e.suborderId} className="rounded border border-line-gray-700 p-3 space-y-2">
     <p><strong>{e.businessName||e.businessId}</strong> · #{e.orderId}/{e.suborderId} · {money(e.grossMinor,e.currencyCode)}</p>
     {!e.reviewable&&<p role="status">{w[1]}</p>}
     {e.settlementWorksheet&&e.settlementWorksheet.state!=='disabled'&&e.settlementWorksheet.payoutEnabled===false&&e.settlementWorksheet.payableMinor===null&&<div className="border rounded p-3 space-y-2">
       <p className="font-medium">{planText[0]}</p>
       {typeof e.settlementWorksheet.basisDigest==='string'?<dl className="grid grid-cols-1 sm:grid-cols-2 gap-2">
         <div><dt>{planText[1]}</dt><dd>{e.settlementWorksheet.policyRevision}</dd></div>
         {['refundedMerchandiseMinor','modeledRetainedFeeMinor','modeledFeeReversalMinor','modeledReserveMinor','modeledNetAfterReserveMinor'].map((key,index)=><div key={key}><dt>{planText[index+2]}</dt><dd>{money(e.settlementWorksheet[key],e.currencyCode)}</dd></div>)}
         {['modeledReturnWindowEndsAt','modeledReserveWindowEndsAt'].map((key,index)=><div key={key}><dt>{planText[index+7]}</dt><dd>{e.settlementWorksheet[key]&&Number.isFinite(Date.parse(e.settlementWorksheet[key]))?new Date(e.settlementWorksheet[key]).toLocaleString(locale):'—'}</dd></div>)}
       </dl>:<p role="status">{planText[9]}</p>}
     </div>}
     {e.reviews.map(r=><div key={r.id} className="flex flex-wrap gap-2 items-center">
       <span>{w[stateIndex[r.state]]||w[11]} · {money(r.observedMerchandiseMinor,r.currencyCode)}{!r.current?' · '+w[11]:''}</span>
       {admin&&data.enabled&&r.state==='pending_review'&&<>
       {r.current&&<button type="button" disabled={busy} className="rounded border px-3 py-1" onClick={()=>{clear();setAction({id:r.id,evidenceHash:r.evidenceHash,decision:'confirm_evidence'});}}>{w[3]}</button>}
       <button type="button" disabled={busy} className="rounded border px-3 py-1" onClick={()=>{clear();setAction({id:r.id,evidenceHash:r.evidenceHash,decision:'reject'});}}>{w[4]}</button>
       </>}
     </div>)}
     {admin&&data.enabled&&e.reviewable&&!e.reviews.some(r=>r.current)&&<button type="button" disabled={busy} className="rounded border px-3 py-1" onClick={()=>{clear();setAction({id:e.suborderId,evidenceHash:e.evidenceHash});}}>{w[2]}</button>}
   </article>)}
   <div className="flex gap-3"><button type="button" disabled={busy||offset===0} onClick={()=>load(Math.max(0,offset-PAGE))}>{w[15]}</button>
   <button type="button" disabled={busy||data.entries.length<PAGE} onClick={()=>load(offset+PAGE)}>{w[16]}</button></div>
   </>}
   {action&&<fieldset disabled={busy} className="rounded border p-3 space-y-2">
     <legend>{action.decision?(action.decision==='reject'?w[4]:w[3]):w[2]} · #{action.id}</legend>
     <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{w[5]}</label>
     <label className="block">{w[6]}<input className="block w-full rounded border bg-surf-gray-700 p-2" type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
     <label className="block">{w[7]}<input className="block w-full rounded border bg-surf-gray-700 p-2" type="password" inputMode="numeric" maxLength={8} autoComplete="one-time-code" value={totp} onChange={e=>setTotp(e.target.value)}/></label>
     <button type="button" disabled={!confirmed||!/^\d{6,8}$/.test(totp)||busy} onClick={submit} className="rounded border px-3 py-2">{action.decision?(action.decision==='reject'?w[4]:w[3]):w[2]}</button>
   </fieldset>}
 </section>;
}
