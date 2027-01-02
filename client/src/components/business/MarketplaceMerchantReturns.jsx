import {useSearchParams} from 'react-router-dom';
import React,{useCallback,useEffect,useState,useRef} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
import {useAuth} from '../../context/AuthContext';
import MarketplaceReturnReceiptForm from './MarketplaceReturnReceiptForm';

export default function MarketplaceMerchantReturns({businessId,canManage=false}){
 const {t}=useTranslation();const {user}=useAuth();const [search]=useSearchParams();const candidate=search.get('marketplaceReturn');const selected=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(candidate||'')?candidate:null;
 return <ReturnQueue key={String(businessId)+':'+String(user?.id||'none')+':'+String(selected||'list')} selected={selected} businessId={businessId} canManage={canManage} t={t}/>;
}
function ReturnQueue({businessId,canManage,t,selected}){
 const [rows,setRows]=useState(null),[detail,setDetail]=useState(null),[note,setNote]=useState(''),[error,setError]=useState(false),[busy,setBusy]=useState(false);
 const alive=useRef(true),locked=useRef(false);
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 const base='/businesses/'+businessId+'/marketplace-returns';
 const load=useCallback(async()=>{try{const r=await api.get(base);if(alive.current){setRows(r.data?.data||[]);setError(false);}}catch{if(alive.current)setError(true);}},[base]);
 const open=useCallback(async(id)=>{try{const r=await api.get(base+'/'+id);if(alive.current){setDetail(r.data.data);setNote('');setError(false);}}catch{if(alive.current)setError(true);}},[base]);
 useEffect(()=>{load();if(selected)open(selected);},[load,open,selected]);
 const action=async(path,body)=>{
   if(locked.current||!alive.current)return;
   locked.current=true;setBusy(true);setError(false);
   try{await api.post(base+'/'+detail.return.id+'/'+path,body);await Promise.all([load(),open(detail.return.id)]);}
   catch(e){if(alive.current)setError(true);throw e;}
   finally{locked.current=false;if(alive.current)setBusy(false);}
 };
 return <section className="space-y-3 border-t border-border pt-4">
   <h3 className="font-semibold">{t('marketplaceReturn.merchantQueue')}</h3>
   {error&&<p role="alert">{t('marketplaceReturn.receiptRejected')}</p>}
   {rows===null?<p>{t('marketplaceReturn.loading')}</p>:rows.length===0?<p>{t('marketplaceReturn.noReturns')}</p>:
     <ul>{rows.map(r=><li key={r.id}><button type="button" onClick={()=>open(r.id)} className="p-2 text-start w-full" data-track-private>
       #{r.order_id} · {t('lifePages.order.returnStatuses.'+r.status)} · {r.customer_first_name}
     </button></li>)}</ul>}
   <button type="button" onClick={load} data-track="ui.a9823b800a.2">{t('marketplaceReturn.refresh')}</button>
   {detail&&<div className="space-y-3 border border-border rounded-lg p-3" data-track-private>
     <p>{detail.return.reason}</p>
     <ul>{detail.lines.map(l=><li key={l.id}>{l.product_name} · {l.received_quantity}/{l.quantity}</li>)}</ul>
     {canManage&&detail.return.status==='requested'&&<>
       <textarea value={note} maxLength={1000} aria-label={t('marketplaceReturn.decisionNote')} onChange={e=>setNote(e.target.value)}/>
       <button type="button" disabled={busy} onClick={()=>action('decision',{decision:'approved',note}).catch(()=>{})}>{t('marketplaceReturn.approve')}</button>
       <button type="button" disabled={busy||!note.trim()} onClick={()=>action('decision',{decision:'declined',note}).catch(()=>{})}>{t('marketplaceReturn.decline')}</button>
     </>}
     {canManage&&detail.return.status==='return_shipped'&&<MarketplaceReturnReceiptForm key={detail.return.id} lines={detail.lines}
       disabled={busy} onSubmit={payload=>action('receive',payload)}/>}
     {detail.return.status==='received'&&<p>{t('marketplaceReturn.receivedAwaitingRefund')}</p>}
   </div>}
 </section>;
}
