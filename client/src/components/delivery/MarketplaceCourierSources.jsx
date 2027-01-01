import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import {listMarketplaceCourierSources} from '../../api/delivery';
export default function MarketplaceCourierSources({businessId}){
 const {t}=useTranslation();
 const [state,setState]=useState({phase:'idle',rows:[]});
 const [attempt,setAttempt]=useState(0);
 useEffect(()=>{
   if(!attempt)return;
   let active=true;setState({phase:'loading',rows:[]});
   listMarketplaceCourierSources(businessId).then(r=>{
     if(!r?.success||!Array.isArray(r.sources))throw Error();
     if(active)setState({phase:'ready',rows:r.sources});
   }).catch(()=>{if(active)setState({phase:'error',rows:[]});});
   return ()=>{active=false;};
 },[businessId,attempt]);
 if(import.meta.env.VITE_DELIVERY_SOURCE_BINDINGS_ENABLED!=='true')return null;
 return <section className="bh-setup-banner" data-track-private>
   <div><h2>{t('delivery.customer.title')}</h2><p>{t('delivery.source.separatePayment')}</p></div>
   <button type="button" className="bh-btn" disabled={state.phase==='loading'} onClick={()=>setAttempt(n=>n+1)}>{t(state.phase==='loading'?'common.loading':'delivery.source.reviewOrders')}</button>
   {state.phase==='error'&&<p role="alert">{t('delivery.errors.load')}</p>}
   {state.phase==='ready'&&!state.rows.length&&<p>{t('delivery.source.noEligibleOrders')}</p>}
   {state.rows.map(row=><Link key={row.id} className="bh-btn" to={'/delivery?sourceType=marketplace_suborder&sourceId='+encodeURIComponent(row.id)+'&leg=dispatch'}>{t('delivery.source.sellerOrder')} #{row.id}</Link>)}
 </section>;
}
