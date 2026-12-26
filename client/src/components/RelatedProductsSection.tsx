import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { marketplaceApi } from '../api/marketplaceApi';
import ProductCard from './ProductCard';
import '../styles/RelatedProductsSection.css';

interface RelatedProduct {id:string;name:string;price_cents?:number;currency?:string;product_image_url?:string;average_rating?:number;review_count?:number;category?:string;is_available?:boolean}
interface Props {productId:string;onAddToCart:(product:RelatedProduct,quantity:number)=>Promise<boolean>|void;onOpenDetail?:(product:RelatedProduct)=>void;disabled?:boolean;signedIn?:boolean}
export default function RelatedProductsSection({productId,onAddToCart,onOpenDetail,disabled=false,signedIn=true}:Props){
 const {t}=useTranslation();
 const read=async(fn:()=>Promise<any>)=>{const {data}=await fn();if(!Array.isArray(data?.data)||data.data.some((p:RelatedProduct)=>!p?.id||!p.name))throw Error('Unexpected related product response');return data.data as RelatedProduct[];};
 const related=useQuery({queryKey:['productExploreRelated',productId],queryFn:()=>read(()=>marketplaceApi.getRelatedProducts(productId)),retry:false});
 const frequent=useQuery({queryKey:['productExploreFrequent',productId],queryFn:()=>read(()=>marketplaceApi.getFrequentlyBoughtProducts(productId)),retry:false});
 return <div className="rps-container">{[[t('marketplace.relatedProducts'),related],[t('marketplace.frequentlyBoughtTogether'),frequent]].map(([title,query]:any)=><section key={title} className="rps-section ox-explore-panel">
  <h3 className="ox-explore-section-title">{title}</h3>
  {query.isPending?<p role="status" className="ox-products-muted">{t('common.loading')}</p>:query.isError?<div role="alert" className="ox-products-inline-state"><p>{t('common.errorLoading')}</p><button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>query.refetch()} data-track="ui.6c3a9e2d93.1">{t('common.retry')}</button></div>:!query.data.length?<p className="ox-products-muted">{t('productExplore.noRelatedProducts')}</p>:<div className="rps-product-grid">{query.data.map((p:RelatedProduct)=><ProductCard key={p.id} product={p} isRecommended={false} disabled={disabled} signedIn={signedIn} onAddToCart={onAddToCart} onViewDetails={()=>onOpenDetail?.(p)}/>)}</div>}
 </section>)}</div>;
}
