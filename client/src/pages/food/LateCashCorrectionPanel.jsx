import React,{useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import api from '../../api/axios';
import {formatFoodMoney} from '../../api/food';
import {cashCorrectionIdentity} from './lateCashCorrection';

export default function LateCashCorrectionPanel({restaurantId,entry,online,onReview,onConfirm,review,result,busy,failed,onCancel}){
  const {t}=useTranslation();
  const key='food.pos.cashCorrection.';
  const [countReviewed,setCountReviewed]=useState(false);
  const [tenderVerified,setTenderVerified]=useState(false);
  const [history,setHistory]=useState(null);
  const [historyError,setHistoryError]=useState(false);
  const [historyLoading,setHistoryLoading]=useState(false);
  const [historyOffset,setHistoryOffset]=useState(0);
  const historyGeneration=useRef(0);
  useEffect(()=>{setCountReviewed(false);setTenderVerified(false);},[review]);
  useEffect(()=>{historyGeneration.current++;setHistory(null);setHistoryError(false);setHistoryLoading(false);setHistoryOffset(0);return()=>{historyGeneration.current++;};},[restaurantId]);
  const available=Boolean(cashCorrectionIdentity(entry));
  const money=(value,currency)=>formatFoodMoney(value,currency);
  const loadHistory=async (offset=0)=>{
    if(historyLoading)return;
    const generation=++historyGeneration.current;
    setHistoryLoading(true);setHistoryError(false);
    try{
      const {data}=await api.get(`/restaurants/${restaurantId}/pos/sync/cash-corrections?limit=25&offset=${offset}`);
      if(!Array.isArray(data?.corrections))throw Error('Missing correction history');
      if(generation===historyGeneration.current){setHistory(data.corrections);setHistoryOffset(offset);}
    }catch{if(generation===historyGeneration.current)setHistoryError(true);}
    finally{if(generation===historyGeneration.current)setHistoryLoading(false);}
  };
  const shown=review?.review;
  const details=(r)=><dl>
    <dt>{t(key+'order')}</dt><dd>{r.orderId}</dd>
    <dt>{t(key+'drawer')}</dt><dd>{r.shiftId}</dd>
    <dt>{t(key+'originalActor')}</dt><dd>{r.originalActorId}</dd>
    <dt>{t(key+'amount')}</dt><dd>{money(r.amountCents,r.currencyCode)}</dd>
    <dt>{t(key+'counted')}</dt><dd>{money(r.countedCents,r.currencyCode)}</dd>
    <dt>{t(key+'expected')}</dt><dd>{money(r.expectedCents,r.currencyCode)}</dd>
    <dt>{t(key+'overage')}</dt><dd>{money(r.overageCents,r.currencyCode)}</dd>
    <dt>{t(key+'priorCorrections')}</dt><dd>{money(r.priorCorrectionsCents,r.currencyCode)}</dd>
  </dl>;
  return <section className="fd-pos-sync-banner" aria-label={t(key+'title')} data-track-private>
    <h3>{t(key+'title')}</h3>
    <p>{t(key+'explanation')}</p>
    {entry&&<>{!available&&<p role="alert">{t(key+'legacyHeld')}</p>}
      <button type="button" disabled={!available||!online||busy||!navigator.locks?.request} onClick={()=>onReview?.(entry)}>{t(key+'review')}</button></>}
    {failed&&<p role="alert">{t(key+'unverified')}</p>}
    {shown&&<fieldset>
      <legend>{t(key+'review')}</legend>
      {details(shown)}
      <p>{t(key+'remaining',{amount:money(shown.remainingOverageCents,shown.currencyCode)})}</p>
      <p>{t(key+'reason')}</p>
      <label><input type="checkbox" checked={countReviewed} onChange={e=>setCountReviewed(e.target.checked)}/>{t(key+'attestCount')}</label>
      <label><input type="checkbox" checked={tenderVerified} onChange={e=>setTenderVerified(e.target.checked)}/>{t(key+'attestTender')}</label>
      <button type="button" disabled={!countReviewed||!tenderVerified||busy||!online} onClick={onConfirm}>{t(key+'confirm')}</button>
      <button type="button" disabled={busy} onClick={onCancel}>{t('common.cancel')}</button>
    </fieldset>}
    {result&&<p role="status">{t(key+'recorded',{correctionId:result.correctionId})}</p>}
    <button type="button" disabled={!online||historyLoading} onClick={()=>loadHistory(0)}>{t(key+'history')}</button>
    {historyError&&<p role="alert">{t(key+'historyError')}</p>}
    {history&&<div>
      {history.length===0&&<p>{t(key+'none')}</p>}
      {history.map(r=><details key={r.correctionId}>
        <summary>{t(key+'recorded',{correctionId:r.correctionId})} · {money(r.amountCents,r.currencyCode)}</summary>
        {details(r)}
        <p>{t(key+'manager')}: {r.managerId}</p>
        <p>{t(key+'payment')}: {r.paymentId}</p>
        <p>{t(key+'reason')}</p>
        <time dateTime={r.createdAt}>{new Date(r.createdAt).toLocaleString()}</time>
      </details>)}
      <button type="button" disabled={!online||historyLoading||historyOffset===0} onClick={()=>loadHistory(Math.max(0,historyOffset-25))}>{t(key+'previous')}</button>
      <button type="button" disabled={!online||historyLoading||history.length<25} onClick={()=>loadHistory(historyOffset+25)}>{t(key+'next')}</button>
    </div>}
  </section>;
}
