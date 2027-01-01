import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatMoney } from '../shared/money';
import api from '../api/axios';
import note from './marketplaceCourierEstimateText';

// This optional estimate is deliberately outside the payment state machine.
// It cannot set a shipping fee, create a payment, or book/dispatch a courier.
export default function MarketplaceCourierEstimate({cartId,shippingAddress}) {
  const {t,i18n}=useTranslation();
  const [packageType,setPackageType]=useState('small');
  const [weight,setWeight]=useState('');
  const [serviceLevel,setServiceLevel]=useState('standard');
  const [result,setResult]=useState(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState(false);
  const flight=useRef(null);
  useEffect(()=>()=>flight.current?.abort(),[]);
  function edit(setter,value) {
    flight.current?.abort();
    flight.current=null;
    setter(value);setResult(null);setError(false);setLoading(false);
  }
  async function estimate(){
    if(flight.current||!Number.isFinite(Number(weight))||Number(weight)<=0)return;
    const controller=new AbortController();
    flight.current=controller;
    setLoading(true);setResult(null);setError(false);
    try {
      const response=await api.post(`/carts/${encodeURIComponent(cartId)}/courier-estimate`,{shippingAddress,packageType,weightLbs:Number(weight),serviceLevel},{signal:controller.signal});
      const data=response.data?.data;
      if(response.data?.success!==true||data?.mode!=='estimate_only'||data.bookable!==false||data.charged!==false||
          data.separateSellerBooking!==true||data.currency!=='USD'||!Number.isSafeInteger(data.amountCents)||data.amountCents<=0||
          data.packageType!==packageType||data.weightLbs!==Number(weight)||data.serviceLevel!==serviceLevel)throw new Error('Invalid estimate');
      if(flight.current===controller&&!controller.signal.aborted)setResult(data);
    }catch{
      if(flight.current===controller&&!controller.signal.aborted)setError(true);
    }finally{
      if(flight.current===controller&&!controller.signal.aborted){flight.current=null;setLoading(false);}
    }
  }
  const explanation=note[(i18n.resolvedLanguage||i18n.language||'en').split('-')[0]]||note.en;
  return <section className="ox-checkout__panel" aria-label={t('delivery.estimate.title')}>
    <h3>{t('delivery.estimate.title')}</h3>
    <p className="ox-checkout__muted">{explanation}</p>
    <div className="ox-checkout__fields">
      <label className="ox-checkout__field">
        <span>{t('delivery.estimate.itemSize')}</span>
        <select value={packageType} onChange={e=>edit(setPackageType,e.target.value)}>
          {['small','medium','large','oversized'].map(size=><option key={size} value={size}>{t('delivery.packageTypes.'+size).split(/[·・]/u)[0].trim()}</option>)}
        </select>
      </label>
      <label className="ox-checkout__field">
        <span>{t('delivery.customer.weight')}</span>
        <input inputMode="decimal" type="number" min="0.01" max="10000" step="0.01" value={weight} onChange={e=>edit(setWeight,e.target.value)}/>
      </label>
      <label className="ox-checkout__field">
        <span>{t('delivery.customer.serviceLevel')}</span>
        <select value={serviceLevel} onChange={e=>edit(setServiceLevel,e.target.value)}>
          {['standard','same_day','rush'].map(level=><option key={level} value={level}>{t('delivery.serviceLevels.'+level)}</option>)}
        </select>
      </label>
    </div>
    <button className="ox-checkout__ghost" type="button" disabled={loading||!(Number(weight)>0&&Number(weight)<=10000)} onClick={estimate} data-track-private>{t(loading?'common.loading':'delivery.estimate.get')}</button>
    {error&&<p role="alert">{t('delivery.estimate.unavailable')}</p>}
    {result&&<p role="status">{t('delivery.estimate.priceRangeLabel')}: <strong>{formatMoney(result.amountCents,'USD',i18n.language)}</strong></p>}
  </section>;
}
