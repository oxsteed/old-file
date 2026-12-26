import { useState } from 'react';
import { ShoppingCart, Lightbulb, Star, Package } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import '../styles/ProductCard.css';
import { formatMoney } from '../shared/money.js';
import { marketplaceCategoryLabel } from '../utils/marketplaceCategories';
import { productAvailable,productPrice,productPriceLabel,exactProductMinor } from '../utils/productExploreMoney';

export default function ProductCard({product,isRecommended,onAddToCart,onViewDetails,disabled=false,signedIn=true}){
  const {t,i18n}=useTranslation();
  const [failedImage,setFailedImage]=useState(null);
  const amount=productPrice(product),price=productPriceLabel(product,i18n.resolvedLanguage||i18n.language);
  const rawRating=product.avg_rating??product.average_rating??product.rating;
  const rating=rawRating!=null&&Number.isFinite(Number(rawRating))&&Number(rawRating)>=0&&Number(rawRating)<=5?Number(rawRating):null;
  const count=exactProductMinor(product.rating_count??product.review_count);
  const available=productAvailable(product);
  const original=exactProductMinor(product.original_price_cents);
  const savings=amount&&original!==null&&original>amount.minor&&original>0;
  const savingsPercent=savings?Math.round((original-amount.minor)*100/original):0;
  const actionLabel=!available?t(product.is_available===false?'marketplace.outOfStock':'productExplore.availabilityUnknown'):!amount?t('productExplore.priceUnavailable'):!signedIn?t('productExplore.signInToAdd'):t('marketplace.addToCart');
  return <article className="pcard ox-explore-card">
    <button type="button" className="pcard-detail-button" onClick={onViewDetails} aria-label={t('productExplore.viewProduct',{name:product.name})} data-track="ui.68db003afa.1">
      <span className="pcard-image-wrapper">
        {product.product_image_url&&failedImage!==product.product_image_url?<img src={product.product_image_url} alt="" className="pcard-image" loading="lazy" decoding="async" onError={()=>setFailedImage(product.product_image_url)}/>:<span className="pcard-image-placeholder"><Package size={34} aria-hidden="true"/><span>{t('marketplace.noImage')}</span></span>}
        <span className="pcard-badges">
          {isRecommended&&<span className="pcard-badge pcard-badge-recommended"><Lightbulb size={13}/>{t('marketplace.recommendedForYou')}</span>}
          {savings&&<span className="pcard-badge pcard-badge-sale">{t('marketplace.save')} {savingsPercent}%</span>}
          {!available&&<span className="pcard-badge pcard-badge-out-of-stock">{t(product.is_available===false?'marketplace.outOfStock':'productExplore.availabilityUnknown')}</span>}
        </span>
      </span>
      <span className="pcard-content">
        {product.category&&<span className="pcard-category">{marketplaceCategoryLabel(t,product.category)}</span>}
        <span className="pcard-name" role="heading" aria-level={3}>{product.name}</span>
        {rating!==null&&count!==null&&count>0&&<span className="pcard-rating"><Star size={15} fill="currentColor" aria-hidden="true"/><span>{rating.toFixed(1)} · {t('productExplore.reviewCount',{count})}</span></span>}
        <span className="pcard-price"><bdi className="pcard-price-current">{price??t('productExplore.priceUnavailable')}</bdi>{savings&&<bdi className="pcard-price-original">{formatMoney(original,amount.currency,i18n.resolvedLanguage||i18n.language)}</bdi>}</span>
        {Array.isArray(product.skills)&&product.skills.length>0&&<span className="pcard-skills">{product.skills.slice(0,3).map(skill=><span key={skill.id} className="pcard-skill-badge">{skill.name}</span>)}{product.skills.length>3&&<span className="pcard-skill-badge">+{product.skills.length-3}</span>}</span>}
      </span>
    </button>
    <div className="pcard-actions">
      <button type="button" className="ox-explore-action ox-explore-action--primary pcard-btn-cart" onClick={()=>onAddToCart(product,1)} disabled={disabled||!available||!amount} aria-label={available&&amount&&signedIn?t('common:productCard.addToCartAriaLabel',{name:product.name}):actionLabel+': '+product.name} data-track="ui.68db003afa.2">
        <ShoppingCart size={16} aria-hidden="true"/>{actionLabel}
      </button>
    </div>
  </article>;
}
