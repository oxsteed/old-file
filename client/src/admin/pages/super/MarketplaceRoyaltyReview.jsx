import {useState} from 'react';
import {useTranslation} from 'react-i18next';
import adminApi from '../../../lib/adminApi';
import {useAbortableFetch} from '../../lib/useAbortableFetch';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../../../api/authSessionEpoch';
import {recurringRoyaltyCopy} from '../../../components/marketplace/recurringRoyaltyCopy';
export default function MarketplaceRoyaltyReview(){
 const {t,i18n}=useTranslation(),c=recurringRoyaltyCopy(i18n.language),epoch=currentAuthEpoch();
 const [page,setPage]=useState(0),limit=50;
 const scope=JSON.stringify([epoch,page]);
 const data=useAbortableFetch(async signal=>{
  const response=await adminApi.get('/admin/super/marketplace-franchise-royalty-reconciliation',{params:{limit,offset:page*limit},signal,_authEpoch:epoch});
  if(!isCurrentAuthEpoch(epoch)||!Array.isArray(response.data?.items)||response.data?.reversalEnabled!==false)throw Error();
  return {scope,items:response.data.items};
 },[page,epoch]);
 const ready=!data.loading&&!data.error&&data.data?.scope===scope&&isCurrentAuthEpoch(epoch);
 const minor=value=>value!=null&&/^\d+$/.test(String(value))?new Intl.NumberFormat(i18n.language||'en').format(BigInt(value))+' USD ¢':c[21];
 return <section className="frhq-panel" data-track-private aria-label={c[15]}>
  <h2>{c[15]}</h2><p>{c[16]}</p>
  <button type="button" className="frhq-secondary" disabled={data.loading} onClick={data.reload}>{t('common.refresh')}</button>
  {data.loading&&<p role="status">{t('common.loading')}</p>}
  {data.error&&<p role="alert">{t('adminFranchiseSectionUnavailable')}</p>}
  {ready&&<><div className="space-y-3">{data.data.items.length===0?<p>{t('adminFranchiseRoyaltyFailures.noEntries')}</p>:data.data.items.map(row=><article key={row.order_id} className="border border-border rounded p-3">
   <p><bdi>#{row.order_id}</bdi> · {c[9]}</p><dl>
    {[[17,minor(row.royalty_minor)],[18,minor(row.marketing_minor)],[22,minor(row.refunded_card_minor)],[19,minor(row.observed_allocated_merchandise_minor)],[23,row.settled_refund_count],[20,row.unallocated_refund_count]].map(([key,value])=><div key={key}><dt>{c[key]}</dt><dd>{value??c[21]}</dd></div>)}
   </dl></article>)}</div>
   <button type="button" className="frhq-secondary" disabled={page===0} onClick={()=>setPage(v=>v-1)}>{t('adminFranchiseRoyaltyFailures.previous')}</button>
   <button type="button" className="frhq-secondary" disabled={data.data.items.length<limit} onClick={()=>setPage(v=>v+1)}>{t('adminFranchiseRoyaltyFailures.next')}</button></>}
 </section>;
}
