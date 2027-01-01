import {useEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {getDeliveryCreditReadiness,deliveryMoney} from '../../api/delivery';
import notes from './deliveryCreditReadinessText';

// Readiness is informational: never submit a payment or use the source
// goods' tender to finance a courier. This panel cannot enable a pay action.
export default function DeliveryCreditReadiness({jobId,expectedAmount}) {
 const {t,i18n}=useTranslation();
 const [state,setState]=useState(null);
 const [busy,setBusy]=useState(false);
 const pending=useRef(null);
 useEffect(()=>()=>pending.current?.abort(),[]);
 const note=notes[(i18n.resolvedLanguage||i18n.language||'en').split('-')[0]]||notes.en;
 async function check(){
   if(pending.current)return;
   const request=new AbortController();
   pending.current=request;setBusy(true);setState(null);
   try{
     const response=await getDeliveryCreditReadiness(jobId,request.signal);
     const result=response?.readiness;
     if(response?.success!==true||result?.mode!=='readiness_only'||result.available!==false||
       result.charged!==false||result.authorizationAllowed!==false||result.paymentMethod!=='credit'||
       (result.amountCents!=null&&(result.currency!=='USD'||result.amountCents!==Number(expectedAmount))))throw new Error('Readiness changed');
     if(pending.current===request&&!request.signal.aborted)setState(result);
   }catch{
     if(pending.current===request&&!request.signal.aborted)setState({failed:true});
   }finally{
     if(pending.current===request&&!request.signal.aborted){pending.current=null;setBusy(false);}
   }
 }
 return <div className="delivery-card" aria-label={t('paymentRail.rails.credit.title')}>
   <strong>{t('paymentRail.rails.credit.title')}</strong>
   <p>{note}</p>
   <button type="button" className="delivery-button delivery-button--secondary" onClick={check} disabled={busy} data-track-private>{t(busy?'common.loading':'helperProfile.messenger.availabilityToggle')}</button>
   {state&&(state.failed?<p role="alert">{t('delivery.errors.payment')}</p>:<p role="status">
     {t('checkout.creditTenderUnavailable')}
     {state.amountCents!=null&&<> · {deliveryMoney(state.amountCents,i18n.language,'USD')}</>}
   </p>)}
 </div>;
}
