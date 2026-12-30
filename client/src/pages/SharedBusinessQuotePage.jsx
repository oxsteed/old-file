import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import { formatCents, formatDate } from '../lib/format';
import '../components/HelperWorkPanel.css';
export default function SharedBusinessQuotePage(){
 const {token}=useParams();return <Quote key={token} token={token}/>;
}
function Quote({token}){
 const {t,i18n}=useTranslation(),tr=key=>t(`businessStandards.${key}`);
 const [quote,setQuote]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[reload,setReload]=useState(0);
 const [responderName,setResponderName]=useState('');
 useEffect(()=>{let active=true;setError('');api.get(`/businesses/quotes/view/${encodeURIComponent(token)}`).then(({data})=>{if(active){setQuote(data);setResponderName(data.client_name||'');}}).catch(()=>{if(active){setQuote(null);setError('quoteError');}});return()=>{active=false;};},[token,reload]);
 useEffect(()=>{
  if(quote?.status!=='sent'||!quote.response_eligibility_expires_at)return;
  const expiry=new Date(quote.response_eligibility_expires_at).getTime();
  if(!Number.isFinite(expiry))return;
  const refresh=()=>{if(Date.now()>=expiry){setQuote(old=>old?.status==='sent'?{...old,status:'expired',response_eligible:false}:old);setReload(value=>value+1);}};
  const timer=setInterval(refresh,30000);
  refresh();
  document.addEventListener('visibilitychange',refresh);
  return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',refresh);};
 },[quote?.status,quote?.response_eligibility_expires_at]);
 async function respond(response){if(busy)return;if(!responderName.trim()){setError('responderNameRequired');return;}setBusy(true);setError('');try{const {data}=await api.post(`/businesses/quotes/view/${encodeURIComponent(token)}/respond`,{response,responderName:responderName.trim()});setQuote(old=>({...old,...data,response_eligible:false}));}catch(err){if(err?.response?.data?.code==='quote_expired'){setQuote(old=>({...old,status:'expired',response_eligible:false}));}else{setError('respondError');}}finally{setBusy(false);}}
 // LB-3 / N-3: the route wraps this page in PageShell (logo, nav, footer and the
 // single <main>); the issuing business is named at the top of the quote.
 return <div className="helper-work" data-track-private>{quote?.business_name&&<p className="helper-work__issuer">{quote.business_logo_url&&/^https?:\/\//i.test(quote.business_logo_url)&&<img src={quote.business_logo_url} alt="" width="32" height="32"/>}<strong>{quote.business_name}</strong></p>}<h1>{quote?.title||tr('quoteTitle')}</h1>{error&&<p role="alert">{tr(error)}</p>}
  {!quote&&!error&&<p role="status">{tr('loading')}</p>}
  {quote&&<><p>{quote.client_name}</p><p>{t(`businessQuotes.status.${quote.status}`)}</p>
   <ul>{(quote.line_items||[]).map((row,index)=><li key={index}>{row.description} × {row.quantity} · {quote.currency_code?formatCents(Math.round(Number(row.quantity)*Number(row.unit_price_cents??Number(row.unit_price)*100)),{locale:i18n.language,currency:quote.currency_code}):t('businessHub.financialAmountUnavailable')}</li>)}</ul>
   <p>{t('businessQuotes.total')}: {quote.currency_code?formatCents(quote.total_cents,{locale:i18n.language,currency:quote.currency_code}):t('businessHub.financialAmountUnavailable')}</p>
   {quote.valid_until&&<p>{tr('validUntil')}: {formatDate(quote.valid_until)}</p>}
   <h2>{tr('terms')}</h2><p className="helper-work__text">{quote.standard_terms||tr('noTerms')}</p>
   {quote.status==='expired'&&<p role="status">{tr('quoteExpired')}</p>}
   {quote.status==='sent'&&quote.response_eligible!==false&&<><label>{tr('responderNameLabel')}<input type="text" value={responderName} onChange={(event)=>setResponderName(event.target.value)} placeholder={tr('responderNamePlaceholder')} maxLength={200} /></label><p>{tr('consent')}</p><button type="button" disabled={busy||!quote.currency_code} onClick={()=>respond('approved')}>{tr('accept')}</button><button type="button" disabled={busy} onClick={()=>respond('declined')}>{tr('decline')}</button></>}
  </>}
  <button type="button" disabled={busy} onClick={()=>setReload(value=>value+1)}>{tr('reloadQuote')}</button>
 </div>;
}
