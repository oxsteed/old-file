import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {useTranslation} from 'react-i18next';
import {shareApi} from '../api/marketplaceApi';
import approvedMaterialsText from '../utils/approvedMaterialsText';

export default function ApprovedJobMaterials({jobId}){
 const {t,i18n}=useTranslation(),text=approvedMaterialsText(i18n.resolvedLanguage||i18n.language);
 const [rows,setRows]=useState(null),[error,setError]=useState(false),[retry,setRetry]=useState(0);
 useEffect(()=>{let active=true;setRows(null);setError(false);
  const load=()=>shareApi.getJobMaterialOrders(jobId).then(result=>{if(active){if(!Array.isArray(result.data?.materials))throw Error();setRows(result.data.materials);setError(false);}}).catch(()=>{if(active){setRows(null);setError(true);}});
  load();const timer=setInterval(()=>{if(document.visibilityState==='visible')load();},30000);
  return()=>{active=false;clearInterval(timer);};
 },[jobId,retry]);
 if(!error&&(!rows||!rows.length))return null;
 return <section className="jdp-card" data-track-private aria-label={text.title}>
  <h3 className="jdp-sidebar-title">{text.title}</h3>
  {error?<p role="alert">{text.unavailable} <button type="button" className="jdp-btn-ghost" onClick={()=>setRetry(n=>n+1)}>{t('common.retry')}</button></p>:rows.map(row=><div key={row.id}>
   <p>{text.payer}: {t(row.payerRole==='customer'?'common.customer':'common.helper')}</p>
   <p>{t('common.status')}: {row.status&&['pending','paid','processing','completed','cancelled','refunded'].includes(row.status)?t(`lifePages.order.statuses.${row.status}`):t('marketplace.approvalPending')}</p>
   {row.ordered>0&&<p>{text.remaining}: {Math.max(0,row.ordered-row.fulfilled)}</p>}
   {row.delayed&&<p role="status">{text.delayed}</p>}
   {row.status&&!row.deliveredAt&&<p>{text.arrival}</p>}
   {row.orderId&&<Link className="jdp-btn-ghost" to={`/marketplace/orders/${encodeURIComponent(row.orderId)}`}>{t('checkout.viewOrder')}</Link>}
  </div>)}
 </section>;
}
