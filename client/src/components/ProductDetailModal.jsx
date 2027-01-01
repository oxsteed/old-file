import { useEffect,useRef,useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader,ExternalLink,ShoppingCart } from 'lucide-react';
import { marketplaceApi } from '../api/marketplaceApi';
import {retailStationCopy} from '../pages/logistics/hub/retailStationCopy';
import {chooseVariantText} from './variantPickerText';
import ProductExploreDialog from './ProductExploreDialog';
import ProductImageGallery from './ProductImageGallery';
import ProductReviewsSection from './ProductReviewsSection';
import RelatedProductsSection from './RelatedProductsSection';
import { marketplaceCategoryLabel } from '../utils/marketplaceCategories';
import { productAvailable,productPrice,productPriceLabel,productQuantity,exactProductMinor } from '../utils/productExploreMoney';
import '../styles/ProductDetailModal.css';

function safeExternalLink(url){
  try{const parsed=new URL(url);return ['https:','http:'].includes(parsed.protocol)&&!parsed.username&&!parsed.password?parsed.href:null;}catch{return null;}
}

export default function ProductDetailModal({product,onClose,onAddToCart,onStationCheckout,onOpenRelated,signedIn,actionBusy=false,actionError=''}){
  const {t,i18n}=useTranslation();
  const [full,setFull]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState(false),[revision,setRevision]=useState(0),[quantity,setQuantity]=useState('1');
  const [adding,setAdding]=useState(false),[reviewKey,setReviewKey]=useState(0);
  const [selectedVariant,setSelectedVariant]=useState('');
  const lock=useRef(false),mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  useEffect(()=>{
    let active=true;setLoading(true);setError(false);setFull(null);setSelectedVariant('');
    marketplaceApi.getProduct(product.id).then(({data})=>{
      if(!data||data.id!==product.id||typeof data.name!=='string'||!data.name.trim())throw Error('Product detail unavailable');
      if(active)setFull(data);
    }).catch(()=>{if(active)setError(true);}).finally(()=>{if(active)setLoading(false);});
    return()=>{active=false;};
  },[product.id,revision]);
  const actual=full?.id===product.id&&!loading&&!error?full:null;
  const options=Array.isArray(actual?.business_variants)?actual.business_variants:[];
  const variantRequired=actual?.business_variant_selection_required===true;
  const variant=options.find(v=>v.variantId===selectedVariant);
  const selectedProduct=variant?{...actual,price_cents:variant.unitPriceCents,selectedBusinessVariantId:variant.variantId,selectedVariantLabel:variant.variantLabel}:actual;
  const amount=productPrice(selectedProduct),qty=productQuantity(quantity);
  const available=productAvailable(actual)&&(!variantRequired||!!variant&&Number(variant.available)>0&&(!qty||qty<=Number(variant.available)));
  const loadingAction=adding||actionBusy;
  const stationCopy=retailStationCopy(i18n.resolvedLanguage||i18n.language);
  const stationOption=Boolean(signedIn&&onStationCheckout&&actual?.business_product_id&&actual.source!=='hub_wms'&&variantRequired);
  async function chooseStation(){if(!stationOption||!variant||!qty||lock.current||actionBusy)return;lock.current=true;setAdding(true);try{await onStationCheckout(selectedProduct,qty);}finally{lock.current=false;if(mounted.current)setAdding(false);}}
  async function add(){
    if(!actual||!amount||!available||!qty||lock.current||actionBusy)return;
    lock.current=true;setAdding(true);
    try{if(await onAddToCart(selectedProduct,qty)){if(mounted.current)onClose();}}
    finally{lock.current=false;if(mounted.current)setAdding(false);}
  }
  const rawRating=actual?.avg_rating??actual?.average_rating;
  const rating=rawRating!=null&&Number.isFinite(Number(rawRating))&&Number(rawRating)>=0&&Number(rawRating)<=5?Number(rawRating):null;
  const reviews=exactProductMinor(actual?.rating_count??actual?.review_count);
  const carts=exactProductMinor(actual?.in_carts_count);
  const affiliate=safeExternalLink(actual?.affiliate_url||actual?.external_url);
  return <ProductExploreDialog wide title={actual?.name||product.name||t('marketplace.productDetails')} onClose={onClose} busy={loadingAction} footer={actual&&<div className="pdm-cart-section">
    {variantRequired&&<label className="pdm-quantity-selector"><span>{t('products.variants')}</span><select className="ox-explore-control" aria-label={t('products.variants')} value={selectedVariant} disabled={loadingAction} onChange={e=>setSelectedVariant(e.target.value)} data-track-private><option value="">{chooseVariantText(i18n.resolvedLanguage||i18n.language)}</option>{options.map(v=><option key={v.variantId} value={v.variantId} disabled={!stationOption&&(!v.unitPriceCents||!v.available)}>{v.variantLabel} · {v.variantSku}</option>)}</select></label>}
    <label className="pdm-quantity-selector"><span>{t('marketplace.quantity')}</span><input type="text" inputMode="numeric" className="ox-explore-control pdm-quantity-input" value={quantity} aria-invalid={qty===null} disabled={loadingAction} onChange={e=>setQuantity(e.target.value)}/></label>
    <button type="button" className="ox-explore-action ox-explore-action--primary pdm-add-to-cart-btn" disabled={!available||!amount||!qty||loadingAction} onClick={add} data-track="ui.31e98355d6.5"><ShoppingCart size={18}/>{loadingAction?t('common.loading'):variantRequired&&!variant?chooseVariantText(i18n.resolvedLanguage||i18n.language):!available?t(actual.is_available===false?'marketplace.outOfStock':'productExplore.availabilityUnknown'):!amount?t('productExplore.priceUnavailable'):!signedIn?t('productExplore.signInToAdd'):t('marketplace.addToCart')}</button>
    {stationOption&&<button type="button" className="ox-explore-action ox-explore-action--secondary" disabled={!variant||!qty||loadingAction} onClick={chooseStation} data-track-private>{variant?stationCopy.title:stationCopy.variant}</button>}
    {!qty&&<p role="alert" className="ox-products-error">{t('productExplore.invalidQuantity')}</p>}
  </div>}>
    {loading?<div className="ox-explore-state pdm-loading" role="status"><Loader className="animate-spin"/><p>{t('common.loading')}</p></div>:error||!actual?<div className="ox-explore-state" role="alert"><p>{t('common.errorLoading')}</p><button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>setRevision(n=>n+1)} data-track="ui.31e98355d6.6">{t('common.retry')}</button></div>:<>
      <div className="pdm-content">
        <div className="pdm-image-section"><ProductImageGallery images={Array.isArray(actual.product_images)&&actual.product_images.length?actual.product_images:actual.product_image_url?[actual.product_image_url]:[]} productName={actual.name}/></div>
        <div className="pdm-details-section">
          {actual.category&&<p className="pdm-category">{marketplaceCategoryLabel(t,actual.category)}</p>}
          <p className="pdm-price"><bdi>{productPriceLabel(selectedProduct,i18n.resolvedLanguage||i18n.language)??t('productExplore.priceUnavailable')}</bdi></p>
          <p className="pdm-availability" data-tone={available?'available':'unknown'}>{t(available?'productExplore.available':actual.is_available===false?'marketplace.outOfStock':'productExplore.availabilityUnknown')}</p>
          {rating!==null&&reviews!==null&&reviews>0&&<p className="pdm-muted">★ {rating.toFixed(1)} · {t('productExplore.reviewCount',{count:reviews})}</p>}
          {carts!==null&&carts>0&&<p className="pdm-muted">{t('marketplace.addedToCarts',{count:carts})}</p>}
          {actual.description&&<p className="pdm-description">{actual.description}</p>}
          {Array.isArray(actual.skills)&&actual.skills.length>0&&<section><h3 className="ox-explore-section-title">{t('marketplace.skills')}</h3><div className="ox-explore-toolbar">{actual.skills.map(skill=><span key={skill.id} className="pdm-skill">{skill.name}</span>)}</div></section>}
          {(actual.sku||actual.upc||actual.source)&&<section><h3 className="ox-explore-section-title">{t('marketplace.productDetails')}</h3><dl className="pdm-details-grid">{[['sku',actual.sku],['upc',actual.upc],['source',actual.source==='internal'?'OxSteed':actual.source]].filter(([,value])=>value).map(([key,value])=><div key={key}><dt>{t('marketplace.'+key)}</dt><dd>{value}</dd></div>)}</dl></section>}
          {affiliate&&<div className="pdm-affiliate-section ox-explore-panel"><a href={affiliate} target="_blank" rel="noopener noreferrer sponsored" className="ox-explore-action ox-explore-action--secondary" data-track="ui.31e98355d6.4"><ExternalLink size={16}/>{t('marketplace.affiliateLink')}</a><strong>{t('marketplace.paidLink')}</strong><p>{t('marketplace.affiliateDisclosure')}</p></div>}
        </div>
      </div>
      {actionError&&<p role="alert" className="ox-products-error">{actionError}</p>}
      <RelatedProductsSection key={actual.id} productId={actual.id} onAddToCart={onAddToCart} onOpenDetail={onOpenRelated} disabled={loadingAction} signedIn={signedIn}/>
      <ProductReviewsSection key={`${actual.id}:${reviewKey}`} productId={actual.id} averageRating={rating??0} reviewCount={reviews??0} onSubmitReview={()=>{setReviewKey(v=>v+1);setRevision(v=>v+1);}}/>
    </>}
  </ProductExploreDialog>;
}
