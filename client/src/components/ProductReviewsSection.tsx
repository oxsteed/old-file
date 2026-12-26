import { useState,useEffect,useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Star,Flag,Loader } from 'lucide-react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { marketplaceApi } from '../api/marketplaceApi';
import { useAuth } from '../hooks/useAuth';
import ReviewReportModal from './ReviewReportModal';
import ProductExploreDialog from './ProductExploreDialog';
import '../styles/ProductReviewsSection.css';

interface Review {id:string;first_name?:string;last_name?:string;rating:number;review_text?:string;created_at?:string;is_verified_purchase?:boolean}
interface ProductReviewsSectionProps {productId:string;averageRating?:number;reviewCount?:number;onSubmitReview?:()=>void}
export default function ProductReviewsSection({productId,averageRating=0,reviewCount=0,onSubmitReview}:ProductReviewsSectionProps){
 const {t,i18n}=useTranslation();
 const {user,hasHelperAccess}=useAuth();
 const isHelper = Boolean(user && hasHelperAccess);
 const [showForm,setShowForm]=useState(false),[reportReviewId,setReportReviewId]=useState<string|null>(null);
 const [rating,setRating]=useState(5),[reviewText,setReviewText]=useState(''),[submitting,setSubmitting]=useState(false),[submitError,setSubmitError]=useState('');
 const lock=useRef(false),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const reviewsQuery=useInfiniteQuery({
  queryKey:['productExploreReviews',productId],initialPageParam:1,retry:false,
  queryFn:async({pageParam})=>{const {data}=await marketplaceApi.getProductReviews(productId,pageParam);const p=data?.pagination;if(!Array.isArray(data?.data)||p?.page!==pageParam||typeof p.hasMore!=='boolean'||(p.hasMore&&!data.data.length))throw Error('Unexpected review response');return {reviews:data.data as Review[],pagination:p};},
  getNextPageParam:last=>last.pagination.hasMore?last.pagination.page+1:undefined,
 });
 const reviews=Array.from(new Map((reviewsQuery.data?.pages.flatMap(p=>p.reviews)||[]).filter(r=>r?.id).map(r=>[r.id,r])).values());
 async function submit(){
  if(lock.current||!isHelper||!reviewText.trim()||reviewText.trim().length>500||!Number.isInteger(rating)||rating<1||rating>5)return;
  lock.current=true;setSubmitting(true);setSubmitError('');
  try{
   const response=await marketplaceApi.submitProductReview(productId,{rating,reviewText:reviewText.trim()});
   if(!mounted.current)return;
   if(!response.data?.review)throw Error('Review response unavailable');
   toast.success(t('marketplace.reviewSubmittedSuccess'));setShowForm(false);setReviewText('');setRating(5);reviewsQuery.refetch();onSubmitReview?.();
  }catch(err:any){if(mounted.current)setSubmitError(typeof err.response?.data?.error==='string'?err.response.data.error:t('common.errorUpdating'));}
  finally{lock.current=false;if(mounted.current)setSubmitting(false);}
 }
 const stars=(value:number)=>{const n=Number(value);return Number.isFinite(n)&&n>=1&&n<=5?<span className="prs-star-row" aria-label={t('productReviews.ratingStarsAria',{count:n})}>{[1,2,3,4,5].map(v=><Star key={v} size={16} fill={v<=Math.round(n)?'currentColor':'none'} aria-hidden="true"/>)}</span>:null;};
 const dateLabel=(value?:string)=>{if(!value)return '';const date=new Date(value);return Number.isFinite(date.getTime())?new Intl.DateTimeFormat(i18n.resolvedLanguage||i18n.language||'en',{dateStyle:'medium'}).format(date):'';};
 return <section className="prs-container ox-explore-panel">
  <header className="prs-summary"><div><h3 className="ox-explore-section-title">{t('marketplace.reviews')}</h3>{Number.isFinite(averageRating)&&averageRating>0&&reviewCount>0&&<p className="prs-rating-summary">{averageRating.toFixed(1)} {stars(averageRating)} · {t('productExplore.reviewCount',{count:reviewCount})}</p>}</div>{isHelper&&<button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>setShowForm(true)} data-track="ui.0f775110bb.1">{t('marketplace.leaveReview')}</button>}</header>
  <ReviewReportModal reviewId={reportReviewId} reviewType="product" isOpen={reportReviewId!==null} onClose={()=>setReportReviewId(null)}/>
  {showForm&&isHelper&&<ProductExploreDialog title={t('marketplace.leaveReview')} busy={submitting} onClose={()=>setShowForm(false)}><div className="prs-form-content">
    <fieldset><legend>{t('marketplace.rating')}</legend><div className="prs-rating-selector">{[1,2,3,4,5].map(n=><button type="button" key={n} aria-pressed={rating===n} aria-label={t('productReviews.ratingStarsAria',{count:n})} className="ox-explore-filter" disabled={submitting} onClick={()=>setRating(n)} data-track="ui.0f775110bb.3"><Star size={24} fill={rating>=n?'currentColor':'none'}/></button>)}</div></fieldset>
    <label>{t('marketplace.reviewText')}<textarea className="ox-explore-control prs-form-textarea" value={reviewText} placeholder={t('marketplace.reviewTextPlaceholder')} maxLength={500} rows={4} disabled={submitting} onChange={e=>setReviewText(e.target.value)}/></label><p className="ox-products-muted">{reviewText.length}/500</p>
    {submitError&&<p role="alert" className="ox-products-error">{submitError}</p>}
    <div className="ox-explore-toolbar"><button type="button" className="ox-explore-action ox-explore-action--secondary" disabled={submitting} onClick={()=>setShowForm(false)} data-track="ui.0f775110bb.4">{t('common.cancel')}</button><button type="button" className="ox-explore-action ox-explore-action--primary" disabled={submitting||!reviewText.trim()} onClick={submit} data-track="ui.0f775110bb.5">{submitting?t('common.submitting'):t('common.submit')}</button></div>
  </div></ProductExploreDialog>}
  {reviewsQuery.isPending?<p role="status" className="ox-products-muted">{t('common.loading')}</p>:<>
   {reviewsQuery.isError&&<div role="alert" className="ox-products-inline-state"><p>{t('productExplore.reviewLoadFailed')}</p><button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>reviewsQuery.isFetchNextPageError?reviewsQuery.fetchNextPage():reviewsQuery.refetch()} data-track="ui.0f775110bb.8">{t('common.retry')}</button></div>}
   {!reviewsQuery.isError&&!reviews.length&&<p className="ox-products-muted">{t('marketplace.noReviews')}</p>}
   {reviews.map(review=>{const name=[review.first_name,review.last_name].filter(Boolean).join(' ');return <article key={review.id} className="prs-review-item"><header><div><strong>{name||t('productExplore.reviewer')}</strong><p className="ox-products-muted">{dateLabel(review.created_at)}</p></div>{stars(review.rating)}</header>{review.review_text&&<p className="prs-review-text">{review.review_text}</p>}{review.is_verified_purchase===true&&<p className="ox-products-muted">{t('productExplore.verifiedPurchase')}</p>}<button type="button" className="ox-explore-action ox-explore-action--tertiary" onClick={()=>setReportReviewId(review.id)} data-track="ui.0f775110bb.6"><Flag size={14}/>{t('reviewReport.report')}</button></article>;})}
   {reviewsQuery.hasNextPage&&<button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>reviewsQuery.fetchNextPage()} disabled={reviewsQuery.isFetchingNextPage} data-track="ui.0f775110bb.7">{reviewsQuery.isFetchingNextPage?<><Loader size={16} className="animate-spin"/>{t('common.loading')}</>:t('common.loadMore')}</button>}
  </>}
 </section>;
}
