import {retailStationCopy} from './logistics/hub/retailStationCopy';
import { lazy,Suspense,useEffect,useLayoutEffect,useMemo,useRef,useState } from 'react';
import { useNavigate,useSearchParams,Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { SlidersHorizontal,ShoppingCart,Package,Search,Loader,ChevronRight } from 'lucide-react';
import { useQuery,useInfiniteQuery } from '@tanstack/react-query';
import { useDebouncedCallback } from 'use-debounce';
import { toast } from 'sonner';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import PageMeta from '../components/PageMeta';
import ProductCard from '../components/ProductCard';
import ProductDetailModal from '../components/ProductDetailModal';
import ProductExploreDialog from '../components/ProductExploreDialog';
import { marketplaceApi,cartApi } from '../api/marketplaceApi';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import { SuggestDropdown } from '../components/SuggestDropdown';
import DiyKitPicker from '../components/DiyKitPicker';
import { marketplaceCategoryLabel } from '../utils/marketplaceCategories';
import { CURRENCY_EXPONENTS,normalizeCurrency,formatMoney } from '../shared/money.js';
import { exactProductMinor,productAvailable,productPrice,productPriceFilter,productPriceLabel,productQuantity,matchingProductPrice } from '../utils/productExploreMoney';
import '../styles/ExploreExperience.css';
import '../styles/ProductMarketplacePage.css';

const PAGE_SIZE=9;
const CATEGORY_ICONS={tools:'🔧',safety:'⛑️',hardware:'🔩',materials:'📦',power:'⚡','hand-tools':'🔨',measuring:'📐',fasteners:'🔗',paint:'🎨',lumber:'🪵'};
const SORT_OPTIONS={best_match:'marketplace.sort.bestMatch',price_asc:'marketplace.sort.lowestPrice',price_desc:'marketplace.sort.highestPrice',rating:'marketplace.sort.topRated',newest:'marketplace.sort.newest',in_carts:'marketplace.sort.mostPopular'};
const isPriceSort=sort=>sort==='price_asc'||sort==='price_desc';
const validId=value=>typeof value==='string'&&/^[0-9a-f-]{36}$/i.test(value);
const validCart=(cart,actor)=>!!cart&&validId(cart.id)&&String(cart.helper_id)===String(actor)&&cart.status==='draft'&&cart.is_template===false&&!!normalizeCurrency(cart.currency);
const scopedCartKey=actor=>actor?`oxs:lastCart:${actor}`:null;
const readCartHint=actor=>{try {const id=localStorage.getItem(scopedCartKey(actor));return validId(id)?id:'';}catch{return '';}};
const persistCartHint=(actor,id)=>{try{if(!actor)return;if(id)localStorage.setItem(scopedCartKey(actor),id);else localStorage.removeItem(scopedCartKey(actor));}catch{}};
const listArray=(payload,field)=>{if(!Array.isArray(payload?.[field]))throw Error('Unexpected list response');return payload[field];};
function normalizePage(payload,page){
  const products=listArray(payload,'data');
  const p=payload?.pagination;
  if(!p||p.page!==page||!Number.isSafeInteger(p.total)||p.total<0||typeof p.hasMore!=='boolean'||!Number.isSafeInteger(p.limit)||p.limit<1||(p.hasMore&&!products.length))throw Error('Unexpected product pagination');
  if(products.some(p=>!validId(p.id)||typeof p.name!=='string'||!p.name.trim()))throw Error('Unexpected product record');
  return {products,pagination:p};
}

function FilterPanel({category,categories,minPrice,maxPrice,currency,change,error,onClear,activeCount}){
 const {t}=useTranslation();
 return <div className="ox-products-filter-fields">
  <label><span>{t('marketplace.category')}</span><select className="ox-explore-control" value={category} onChange={e=>change({category:e.target.value})}><option value="">{t('marketplace.all')}</option>{categories.map(c=><option key={c} value={c}>{marketplaceCategoryLabel(t,c)}</option>)}</select></label>
  <label><span>{t('productExplore.currencyFilter')}</span><select className="ox-explore-control" aria-label={t('productExplore.currencyFilter')} value={currency} onChange={e=>change(e.target.value?{currency:e.target.value,minPrice:'',maxPrice:''}:{currency:'',minPrice:'',maxPrice:'',sortBy:'best_match'})}><option value="">{t('productExplore.allCurrencies')}</option>{Object.keys(CURRENCY_EXPONENTS).sort().map(c=><option key={c} value={c}>{c}</option>)}</select></label>
  <fieldset><legend>{t('marketplace.priceRange')}</legend><p className="ox-products-muted">{currency?t('productExplore.priceInCurrency',{currency}):t('productExplore.chooseCurrency')}</p>
   <label><span>{t('marketplace.minPrice')}</span><input className="ox-explore-control" inputMode="decimal" type="text" value={minPrice} placeholder="0" disabled={!currency} aria-invalid={!!error} onChange={e=>change({minPrice:e.target.value})}/></label>
   <label><span>{t('marketplace.maxPrice')}</span><input className="ox-explore-control" inputMode="decimal" type="text" value={maxPrice} placeholder={t('marketplace.anyPrice')} disabled={!currency} aria-invalid={!!error} onChange={e=>change({maxPrice:e.target.value})}/></label>
   {error&&<p role="alert" className="ox-products-error">{error}</p>}
  </fieldset>
  <button type="button" className="ox-explore-action ox-explore-action--tertiary" onClick={onClear} disabled={!activeCount} data-track="ui.038c715468.13">{t('marketplace.clearAll')}</button>
 </div>;
}
const CardSkeleton=()=> <div aria-hidden="true" className="ox-explore-card ox-products-skeleton"><div/><span/><span/><span/></div>;

const HubStationCheckout=lazy(()=>import('./logistics/hub/HubCommerce').then(m=>({default:m.HubStationCheckout})));
const HubCommerceDesk=lazy(()=>import('./logistics/hub/HubCommerce').then(m=>({default:m.HubCommerceDesk})));
const HubGroupCheckout=lazy(()=>import('./logistics/hub/HubCommerce').then(m=>({default:m.HubGroupCheckout})));
const HubBasketButton=lazy(()=>import('./logistics/hub/HubCommerce').then(m=>({default:m.HubBasketButton})));
// Recover an uncertain group request in the same browser session. Store
// only the exact confirmed request IDs/quantities/amount, never identity,
// credentials or product descriptions. The key and server are actor scoped.
const groupPendingKey=actor=>'oxsteed.hub.group.pending:'+actor;
const groupUuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
function readGroupPending(actor){
 if(!actor)return null;
 try{const v=JSON.parse(sessionStorage.getItem(groupPendingKey(actor))||'null');
  if(!v||!groupUuid(v.requestId)||v.confirmed!==true||v.currency!=='HTG'||v.splitMode!=='per_listing'||!Number.isSafeInteger(v.totalMinor)||v.totalMinor<=0||!(/^[a-f0-9]{64}$/.test(v.quoteFingerprint||''))||
  !Array.isArray(v.items)||v.items.length<2||v.items.length>12||!v.items.every(i=>groupUuid(i?.productId)&&groupUuid(i?.stationId)&&Number.isSafeInteger(i?.quantity)&&i.quantity>=1&&i.quantity<=10000))return null;
  return {requestId:v.requestId,items:v.items.map(i=>({productId:i.productId,stationId:i.stationId,quantity:i.quantity})),quoteFingerprint:v.quoteFingerprint,totalMinor:v.totalMinor,currency:'HTG',splitMode:'per_listing',confirmed:true};
 }catch{return null;}
}
function persistGroupPending(actor,value){if(!actor)return;try{if(value)sessionStorage.setItem(groupPendingKey(actor),JSON.stringify(value));else sessionStorage.removeItem(groupPendingKey(actor));}catch{/* same mounted page retains pending key in memory */}}

const operationalHub=import.meta.env.VITE_HUB_OPERATIONS==='true'&&import.meta.env.VITE_HUB_COMMERCE==='true'&&import.meta.env.VITE_HUB_TRIAL!=='true';
const HubTrial=import.meta.env.VITE_HUB_TRIAL==='true'&&import.meta.env.VITE_HUB_OPERATIONS!=='true'&&import.meta.env.VITE_HUB_COMMERCE!=='true'?lazy(()=>import('./logistics/hub/HubTrial')):null;
export default function ProductMarketplacePage(){
  const auth=useAuth(),actor=auth.user?.id||null;
  const scope=`${actor||'public'}:${Boolean(auth.hasHelperAccess)}`,ref=useRef(scope);
  ref.current=scope;
  return <ProductMarketplaceBody key={scope} user={auth.user} isHelper={!!auth.hasHelperAccess} isCurrent={()=>ref.current===scope}/>;
}

function ProductMarketplaceBody({user,isHelper,isCurrent}){
  const {t,i18n}=useTranslation(),locale=i18n.resolvedLanguage||i18n.language||'en';
  const navigate=useNavigate(),[params,setParams]=useSearchParams();
  const actor=user?.id||null,alive=useRef(true);
  useLayoutEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const current=()=>alive.current&&isCurrent();
  const searchQuery=params.get('search')||'';
  const category=params.get('category')||'';
  const minPrice=params.get('minPrice')||'',maxPrice=params.get('maxPrice')||'';
  const sortBy=Object.hasOwn(SORT_OPTIONS,params.get('sortBy'))?params.get('sortBy'):'best_match';
  const skillId=/^\d+$/.test(params.get('skillId')||'')&&Number(params.get('skillId'))>0?params.get('skillId'):'';
  const currency=normalizeCurrency(params.get('currency'))||((minPrice||maxPrice||isPriceSort(sortBy))?'USD':'');
  const trimmed=searchQuery.trim();
  const priceMin=productPriceFilter(minPrice,currency),priceMax=productPriceFilter(maxPrice,currency);
  const filterError=priceMin===undefined||priceMax===undefined||(priceMin!==null&&priceMax!==null&&priceMin>priceMax)?t('productExplore.invalidPriceRange'):null;
  const activeCount=[trimmed,category,minPrice,maxPrice,skillId,currency,sortBy!=='best_match'].filter(Boolean).length;
  const change=patch=>setParams(prev=>{const next=new URLSearchParams(prev);for(const [key,value]of Object.entries(patch)){if(value&&!(key==='sortBy'&&value==='best_match'))next.set(key,value);else next.delete(key);}return next;},{replace:true});
  const [draftSearch,setDraftSearch]=useState(searchQuery);
  const debounced=useDebouncedCallback(value=>change({search:value}),300);
  useEffect(()=>{setDraftSearch(searchQuery);},[searchQuery]);
  useEffect(()=>()=>debounced.cancel(),[debounced]);
  const [filtersOpen,setFiltersOpen]=useState(false);
  const [detailTrail,setDetailTrail]=useState([]);
  const [hubCheckout,setHubCheckout]=useState(null),[hubOrdersOpen,setHubOrdersOpen]=useState(()=>operationalHub&&params.get('hubOrders')==='1');
  const [hubBasket,setHubBasket]=useState([]),[hubGroupOpen,setHubGroupOpen]=useState(false),[hubPending,setHubPending]=useState(()=>readGroupPending(actor));
  const saveGroupPending=value=>{if(!alive.current||!isCurrent())return;persistGroupPending(actor,value);setHubPending(value);};
  const openGroup=()=>{if(!operationalHub||!actor||!isCurrent())return;setHubCheckout(null);setHubGroupOpen(true);setDetailTrail([]);};
  const addGroupItem=(product,quantity)=>{
   if(!operationalHub||!actor||!isCurrent())return;
   if(hubPending){openGroup();return;}
   const existing=hubBasket.find(i=>i.product.id===product.id);
   if(!existing&&hubBasket.length>=12){setActionError(t('productExplore.productUnavailable'));return;}
   if(existing&&Number(existing.quantity)+quantity>10000){setActionError(t('productExplore.productUnavailable'));return;}
   setHubBasket(items=>{const found=items.find(i=>i.product.id===product.id);if(found)return Number(found.quantity)+quantity<=10000?items.map(i=>i.product.id===product.id?{...i,quantity:Number(i.quantity)+quantity,product}:i):items;return items.length<12?[...items,{product,quantity,stationId:''}]:items;});
   setHubCheckout(null);setDetailTrail([]);
  };

  const detail=detailTrail.at(-1)||null;
  const [detailRevision,setDetailRevision]=useState(0);
  const [cartHint,setCartHint]=useState(()=>actor?readCartHint(actor):'');
  const [cartDialog,setCartDialog]=useState(null);
  const [cartName,setCartName]=useState('');
  const [cartChoice,setCartChoice]=useState('');
  const [cartError,setCartError]=useState('');
  const [actionError,setActionError]=useState('');
  const [busy,setBusy]=useState(false);
  const [uncertain,setUncertain]=useState('');
  const [createdCart,setCreatedCart]=useState(null);
  const lock=useRef(false);
  const createUncertain=useRef(false);

  const categoryRead=useQuery({queryKey:['productCategoriesExplore'],queryFn:async()=>listArray((await marketplaceApi.getCategories()).data,'categories').filter(c=>typeof c==='string'&&c.trim()),staleTime:5*60*1000,retry:false});
  const categories=useMemo(()=>Array.from(new Set([...(categoryRead.data||[]),...(category?[category]:[])])),[categoryRead.data,category]);
  const tiles=useMemo(()=>[...categories].sort((a,b)=>Number(!Object.hasOwn(CATEGORY_ICONS,a))-Number(!Object.hasOwn(CATEGORY_ICONS,b))).slice(0,12),[categories]);
  const skillRead=useQuery({queryKey:['productExploreSkills',actor],enabled:!!actor&&isHelper,queryFn:async()=>listArray((await api.get('/user-skills/me')).data,'skills').filter(s=>s.skill_id!=null),staleTime:5*60*1000,retry:false});
  const skills=actor&&isHelper&&!skillRead.isError?skillRead.data||[]:[];
  const canRecommend=!!actor&&isHelper&&!activeCount;
  const shortSearch=trimmed.length===1,searchPending=draftSearch.trim()!==trimmed;
  const enabled=!filterError&&!shortSearch&&!searchPending;
  const browseSort=sortBy==='best_match'?'in_carts':sortBy;
  const priceOptions={currency:currency||undefined,minPriceMinor:priceMin,maxPriceMinor:priceMax};
  // Browse is independent of optional skills/recommendations. Keep its
  // actor-scoped pages alive while personalized data is loading or fails.
  const result=useInfiniteQuery({
    queryKey:['productsExplore',actor||'guest',isHelper,trimmed,category,currency,priceMin,priceMax,skillId,sortBy],
    initialPageParam:1,enabled,staleTime:60*1000,retry:false,
    queryFn:async({pageParam})=>{
      const skillIds=skillId?[Number(skillId)]:[];
      const response=trimmed.length>=2?await marketplaceApi.searchProducts(trimmed,skillIds,null,null,pageParam,PAGE_SIZE,sortBy,category,priceOptions):await marketplaceApi.browseProducts({...priceOptions,category,skillIds,sortBy:browseSort,page:pageParam,limit:PAGE_SIZE});
      return normalizePage(response.data,pageParam);
    },
    getNextPageParam:last=>last.pagination.hasMore?last.pagination.page+1:undefined,
  });
  const recommendationSkills=[...new Set(skills.map(skill=>String(skill.skill_id)))].sort();
  const recommendationEnabled=enabled&&canRecommend&&recommendationSkills.length>0;
  const recommendationRead=useQuery({
    queryKey:['productExploreRecommendations',actor,recommendationSkills],
    enabled:recommendationEnabled,staleTime:60*1000,retry:false,
    queryFn:async()=>{
      const products=listArray((await marketplaceApi.getRecommendedProducts(PAGE_SIZE)).data,'data');
      if(products.some(p=>!validId(p.id)||typeof p.name!=='string'||!p.name.trim()))throw Error('Unexpected recommendations');
      return products;
    },
  });
  const recommended=recommendationEnabled&&recommendationRead.isSuccess&&recommendationRead.data.length>0;
  const products=enabled?Array.from(new Map((recommended?recommendationRead.data:result.data?.pages.flatMap(p=>p.products)||[]).map(p=>[p.id,p])).values()):[];
  const total=enabled?(recommended?products.length:result.data?.pages[0]?.pagination.total):null;
  const cartRead=useQuery({queryKey:['productExploreOwnedCarts',actor],enabled:!!actor,retry:false,staleTime:15*1000,queryFn:async()=>{
    const carts=listArray((await cartApi.getCarts()).data,'carts');
    if(carts.some(c=>String(c.helper_id)!==String(actor)))throw Error('Unexpected cart owner');
    return carts.filter(c=>validCart(c,actor));
  }});
  const knownCarts=actor&&!cartRead.isError?cartRead.data||[]:[];
  const activeCart=knownCarts.find(c=>c.id===cartHint)||null;
  const chooseCart=id=>{if(!current())return;setCartHint(id);persistCartHint(actor,id);};
  const clearAll=()=>{debounced.cancel();setDraftSearch('');setParams(new URLSearchParams(),{replace:true});};
  const chooseCategory=c=>change({category:category===c?'':c});
  const openDetail=product=>{setActionError('');setDetailTrail([product]);setDetailRevision(v=>v+1);};
  const backDetail=()=>{setActionError('');setDetailTrail(v=>v.slice(0,-1));setDetailRevision(v=>v+1);};
  const openRelated=product=>{setActionError('');setDetailTrail(v=>[...v,product]);setDetailRevision(v=>v+1);};
  const fail=(message,dialog=false)=>{if(current()){setActionError(message);if(dialog)setCartError(message);toast.error(message);}return false;};
  const setPending=(product,quantity,fromDetail=false)=>{
    if(!current())return;
    setCreatedCart(null);createUncertain.current=false;setCartChoice('');setCartName('');setCartError('');setCartDialog({product,quantity,fromDetail});setDetailTrail([]);
  };
  const onCartClose=()=>{if(lock.current)return;const pending=cartDialog;setCartDialog(null);setCartError('');if(pending?.fromDetail){openDetail(pending.product);}};
  const freshProduct=async(product,dialog=false)=>{
    let latest=(await marketplaceApi.getProduct(product.id)).data;
    if(latest?.business_variant_selection_required){
      const chosen=(latest.business_variants||[]).find(v=>v.variantId===product.selectedBusinessVariantId);
      if(!chosen||!chosen.unitPriceCents||!chosen.available){if(current()){openDetail(latest);setCartDialog(null);}return null;}
      latest={...latest,price_cents:chosen.unitPriceCents,selectedBusinessVariantId:chosen.variantId,selectedVariantLabel:chosen.variantLabel};
    }
    if(!current())return null;
    if(!latest||latest.id!==product.id||!productAvailable(latest)||!productPrice(latest)){fail(t('productExplore.productUnavailable'),dialog);return null;}
    if(!matchingProductPrice(product,latest)){
      fail(t('productExplore.priceChanged'),dialog);
      if(dialog)setCartDialog(p=>p?{...p,product:latest}:p);
      else{setDetailTrail([latest]);setDetailRevision(v=>v+1);}
      return null;
    }
    return latest;
  };
  const checkedCart=async id=>{
    if(!validId(id))throw Error('Invalid cart');
    const row=(await cartApi.getCart(id)).data;
    if(!current())return null;
    if(!validCart(row,actor)||row.id!==id)throw Error('Cart unavailable');
    return row;
  };
  const addChecked=async(cart,product,quantity,dialog=false)=>{
    const price=productPrice(product);
    if(!current()||!validCart(cart,actor)||!price||price.currency!==normalizeCurrency(cart.currency))return fail(t('productExplore.cartCurrencyMismatch'),dialog);
    if(uncertain===cart.id)return fail(t('productExplore.cartAddUncertain'),dialog);
    try{
      const row=(await cartApi.addItem(cart.id,product.id,quantity,undefined,product.selectedBusinessVariantId)).data;
      if(!current())return false;
      const writtenPrice=exactProductMinor(row?.unit_price_cents);
      if(!validId(row?.id)||row?.product_id!==product.id||(product.selectedBusinessVariantId&&row?.business_variant_id!==product.selectedBusinessVariantId)||Number(row?.quantity)!==quantity||writtenPrice===null){
        setUncertain(cart.id);return fail(t('productExplore.cartAddUncertain'),dialog);
      }
      chooseCart(cart.id);
      cartRead.refetch();
      if(writtenPrice!==price.minor)toast.info(t('productExplore.itemAddedUpdatedPrice',{price:formatMoney(writtenPrice,price.currency,locale)}));
      else toast.success(t('marketplace.itemAdded'));
      return true;
    }catch(err){
      if(!current())return false;
      if(!err?.response||err.response.status>=500){setUncertain(cart.id);return fail(t('productExplore.cartAddUncertain'),dialog);}
      if([403,404].includes(err.response.status)){chooseCart('');cartRead.refetch();}
      return fail(t('productExplore.cartAddFailed'),dialog);
    }
  };
  const addToCart=async(product,rawQty=1)=>{
    if(!actor){navigate('/login',{state:{from:'/products'}});return false;}
    const quantity=productQuantity(rawQty);
    if(!quantity||!product?.id||!productAvailable(product)||!productPrice(product))return fail(t('productExplore.productUnavailable'));
    if(lock.current)return false;
    lock.current=true;setBusy(true);setActionError('');
    try{
      const latest=await freshProduct(product);if(!latest||!current())return false;
      if(latest.source==='hub_wms'){if(!operationalHub)return fail(t('productExplore.productUnavailable'));setHubCheckout({product:latest,quantity});return false;}
      if(!activeCart||productPrice(latest).currency!=='USD'){setPending(latest,quantity,!!detail);return false;}
      let verified;
      try{verified=await checkedCart(activeCart.id);}catch{if(current()){chooseCart('');cartRead.refetch();setPending(latest,quantity,!!detail);setCartError(t('productExplore.cartUnavailable'));}return false;}
      if(!verified||!current())return false;
      if(productPrice(latest).currency!==normalizeCurrency(verified.currency)){setPending(latest,quantity,!!detail);setCartError(t('productExplore.cartCurrencyMismatch'));return false;}
      return await addChecked(verified,latest,quantity);
    }catch{return fail(t('productExplore.productUnavailable'));}
    finally{lock.current=false;if(current())setBusy(false);}
  };
  const openRetailStation=async(product,quantity)=>{
    if(!actor||!operationalHub||!product?.selectedBusinessVariantId||lock.current)return false;
    lock.current=true;setBusy(true);setActionError('');
    try{
      const response=await api.get('/logistics/hub-commerce/retail/'+encodeURIComponent(product.id)+'/options',{params:{variantId:product.selectedBusinessVariantId,quantity}});
      if(!current())return false;
      const option=response.data?.data;
      if(!option||option.retailSourceProductId!==product.id||option.retailVariantId!==product.selectedBusinessVariantId||option.quantity!==quantity||option.currency!=='HTG'||!validId(option.productId)||!Array.isArray(option.stations)||!option.stations.length)throw Error('Station option unavailable');
      setHubCheckout({product:{id:option.productId,name:option.productName},quantity,retailOption:option});return true;
    }catch{if(current())fail(retailStationCopy(locale).unavailable);return false;}
    finally{lock.current=false;if(current())setBusy(false);}
  };
  const submitCart=async(create=false)=>{
    if(!cartDialog||!actor||lock.current)return;
    const pending=cartDialog,selected=cartChoice||createdCart?.id;
    if(create&&(!cartName.trim()||cartName.trim().length>255))return fail(t('marketplace.cartNameRequired'),true);
    if(create&&createUncertain.current)return fail(t('productExplore.cartCreateUncertain'),true);
    if(create&&productPrice(pending.product)?.currency!=='USD')return fail(t('productExplore.newCartUsdOnly'),true);
    if(!create&&!selected)return fail(t('productExplore.chooseCart'),true);
    lock.current=true;setBusy(true);setCartError('');setActionError('');
    try{
      const latest=await freshProduct(pending.product,true);
      if(!latest||!current())return;
      let id=selected;
      if(create&&!createdCart){
        try{
          const created=(await cartApi.createCart(null,cartName.trim())).data;
          if(!current())return;
          if(!validId(created?.id)||String(created.helper_id)!==String(actor)||created.status!=='draft'){createUncertain.current=true;return fail(t('productExplore.cartCreateUncertain'),true);}
          id=created.id;setCreatedCart(created);setCartChoice(id);cartRead.refetch();
        }catch(err){
          if(!current())return;
          if(!err?.response||err.response.status>=500){createUncertain.current=true;cartRead.refetch();return fail(t('productExplore.cartCreateUncertain'),true);}
          return fail(t('common.errorCreating'),true);
        }
      }
      let verified;
      try{verified=await checkedCart(id);}catch{return fail(t('productExplore.cartUnavailable'),true);}
      if(!verified||!current())return;
      chooseCart(verified.id);
      if(await addChecked(verified,latest,pending.quantity,true)){if(current()){setCartDialog(null);setCreatedCart(null);setCartName('');setCartError('');}}
    }catch{return fail(t('productExplore.productUnavailable'),true);}
    finally{lock.current=false;if(current())setBusy(false);}
  };
  const filterProps={category,categories,minPrice,maxPrice,currency,change,error:filterError,onClear:clearAll,activeCount};
  const compatibleCarts=cartDialog?knownCarts.filter(c=>normalizeCurrency(c.currency)===productPrice(cartDialog.product)?.currency):[];

  return <>
    <PageMeta title={t('marketplace.title')} description={t('marketplace.description')} noIndex/>
    <Navbar/>
    <main id="main-content" tabIndex={-1} className="ox-products-page ox-explore-container">
      <header className="ox-explore-hero ox-products-hero">
        <div><h1 className="ox-explore-title">{t('marketplace.title')}</h1><p className="ox-explore-subtitle">{t('productExplore.subtitle')}</p></div>
        <div className="ox-products-hero-search"><Search size={20} aria-hidden="true"/><SuggestDropdown id="marketplace-search" items={categories.map(c=>({id:c,title:marketplaceCategoryLabel(t,c)}))} value={draftSearch} onQueryChange={q=>{setDraftSearch(q);debounced(q);}} onSelect={item=>{debounced.cancel();setDraftSearch('');change({search:'',category:String(item.id)});}} placeholder={t('marketplace.searchPlaceholder')} ariaLabel={t('marketplace.searchPlaceholder')} inputClassName="ox-explore-control"/></div>
        {actor&&<div className="ox-products-cart-summary">
          {activeCart?<Link className="ox-explore-action ox-explore-action--secondary" to={`/cart/${activeCart.id}`}><ShoppingCart size={18}/><span>{t('marketplace.myCart')}: {activeCart.name||t('marketplace.myCart')} · {activeCart.currency}</span><ChevronRight size={16}/></Link>:<span className="ox-products-muted">{cartRead.isPending?t('common.loading'):t('productExplore.noSelectedCart')}</span>}
          {activeCart&&<button type="button" className="ox-explore-action ox-explore-action--tertiary" disabled={busy} onClick={()=>chooseCart('')} data-track="ui.038c715468.19">{t('productExplore.changeCart')}</button>}
          {cartRead.isError&&<button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>cartRead.refetch()} data-track="ui.038c715468.20">{t('productExplore.cartReadFailed')} · {t('common.retry')}</button>}
        </div>}
      </header>
      {actor&&operationalHub&&<button data-track-private type="button" className="ox-explore-action" onClick={()=>setHubOrdersOpen(x=>!x)}>OxSteed Hub · HTG</button>}
      {actor&&operationalHub&&(hubBasket.length>0||hubPending)&&<Suspense fallback={null}><HubBasketButton count={hubBasket.length} pending={!!hubPending} onClick={openGroup}/></Suspense>}
      {actor&&HubTrial&&<details data-track-private><summary>OxSteed Hub · HTG</summary>
        <Suspense fallback={<p role="status">…</p>}><HubTrial shopOnly/></Suspense>
      </details>}
      <section className="ox-explore-panel ox-products-category-panel" aria-label={t('marketplace.browseByCategory')}>
        <h2 className="ox-explore-section-title">{t('marketplace.browseByCategory')}</h2>
        {categoryRead.isError?<div role="alert" className="ox-products-inline-state"><p>{t('productExplore.categoryLoadFailed')}</p><button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>categoryRead.refetch()} data-track="ui.038c715468.21">{t('common.retry')}</button></div>:categoryRead.isPending?<p role="status" className="ox-products-muted">{t('common.loading')}</p>:tiles.length? <div className="ox-products-categories">{tiles.map(c=><button key={c} type="button" className="ox-explore-filter ox-products-category" aria-pressed={category===c} onClick={()=>chooseCategory(c)} data-track="ui.038c715468.5">{CATEGORY_ICONS[c]?<span aria-hidden="true">{CATEGORY_ICONS[c]}</span>:<Package size={20}/>}<span>{marketplaceCategoryLabel(t,c)}</span></button>)}</div>:<p className="ox-products-muted">{t('productExplore.noCategories')}</p>}
      </section>
      {actor&&isHelper&&(skills.length>0||skillRead.isError)&&<section className="ox-explore-panel ox-products-skill-panel">
        <h2 className="ox-explore-section-title">{t('marketplace.browseBySkill')}</h2>
        {skillRead.isError?<div role="alert" className="ox-products-inline-state"><p>{t('productExplore.skillsLoadFailed')}</p><button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>skillRead.refetch()} data-track="ui.038c715468.22">{t('common.retry')}</button></div>:<><p className="ox-products-muted">{t(recommended?'marketplace.recommendedForYourSkills':'marketplace.pickASkillFilter')}</p><div className="ox-explore-toolbar">{skills.map(s=><button key={s.id||s.skill_id} type="button" className="ox-explore-filter" aria-pressed={String(s.skill_id)===skillId} onClick={()=>change({skillId:String(s.skill_id)===skillId?'':String(s.skill_id)})} data-track="ui.038c715468.8">{s.skill_name}</button>)}{skillId&&<button type="button" className="ox-explore-action ox-explore-action--tertiary" onClick={()=>change({skillId:''})} data-track="ui.038c715468.7">{t('marketplace.clearSkillFilter')}</button>}</div></>}
      </section>}
      <div className="ox-products-layout">
        <aside className="ox-explore-panel ox-products-sidebar" aria-label={t('marketplace.filters')}><h2 className="ox-explore-section-title">{t('marketplace.filters')}</h2><FilterPanel {...filterProps}/></aside>
        <section className="ox-products-results" aria-label={t('marketplace.browseProducts')}>
          <div className="ox-explore-panel ox-products-result-header">
            <div><h2 className="ox-explore-section-title">{t(recommended?'marketplace.recommendedForYou':'marketplace.browseProducts')}</h2><p className="ox-products-muted" aria-live="polite">{searchPending||(!recommended&&result.isPending&&enabled)?t('common.loading'):total!=null?t(recommended?'productExplore.recommendedCount':'productExplore.resultCount',{count:total}):t('productExplore.resultsUnavailable')}</p></div>
            <div className="ox-products-result-actions">
              <button type="button" className="ox-explore-action ox-explore-action--secondary ox-products-mobile-filter" onClick={()=>setFiltersOpen(true)} data-track="ui.038c715468.14"><SlidersHorizontal size={17}/>{t('marketplace.filters')}{activeCount? ` (${activeCount})`:''}</button>
              <label className="ox-products-sort"><span>{t('marketplace.sortBy')}</span><select value={sortBy} className="ox-explore-control" onChange={e=>change(isPriceSort(e.target.value)&&!currency?{sortBy:e.target.value,currency:'USD'}:{sortBy:e.target.value})}>{Object.entries(SORT_OPTIONS).map(([k,v])=><option key={k} value={k}>{t(k==='best_match'&&!trimmed?(recommended?'marketplace.recommendedForYou':'productExplore.defaultBrowseOrder'):v)}</option>)}</select></label>
            </div>
          </div>
          {!!activeCount&&<div className="ox-explore-toolbar ox-products-active" aria-label={t('marketplace.filters')}>
            {!!trimmed&&<button type="button" className="ox-explore-filter" aria-pressed="true" onClick={()=>{debounced.cancel();setDraftSearch('');change({search:''});}} data-track="ui.038c715468.23">{trimmed} ×</button>}
            {!!category&&<button type="button" className="ox-explore-filter" aria-pressed="true" onClick={()=>change({category:''})} data-track="ui.038c715468.24">{marketplaceCategoryLabel(t,category)} ×</button>}
            {!!currency&&<button type="button" className="ox-explore-filter" aria-pressed="true" onClick={()=>change({currency:'',minPrice:'',maxPrice:'',sortBy:isPriceSort(sortBy)?'best_match':sortBy})} data-track="ui.038c715468.25">{currency} ×</button>}
            {(minPrice||maxPrice)&&<button type="button" className="ox-explore-filter" aria-pressed="true" onClick={()=>change({minPrice:'',maxPrice:''})} data-track="ui.038c715468.26">{minPrice||'0'}–{maxPrice||t('marketplace.anyPrice')} {currency} ×</button>}
            {!!skillId&&<button type="button" className="ox-explore-filter" aria-pressed="true" onClick={()=>change({skillId:''})} data-track="ui.038c715468.27">{skills.find(s=>String(s.skill_id)===skillId)?.skill_name||t('marketplace.selectSkills')} ×</button>}
            <button type="button" className="ox-explore-action ox-explore-action--tertiary" onClick={clearAll} data-track="ui.038c715468.28">{t('marketplace.clearAll')}</button>
          </div>}
          <DiyKitPicker signedIn={!!actor}/>
          {recommendationEnabled&&recommendationRead.isError&&<div className="ox-explore-panel ox-products-inline-state" role="alert"><p>{t('marketplace.recommendedForYou')}: {t('marketplace.loadError')}</p><button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>recommendationRead.refetch()} data-track="ui.038c715468.33">{t('common.retry')}</button></div>}
          {recommendationEnabled&&recommendationRead.isPending&&<p role="status" className="ox-products-muted">{t('marketplace.recommendedForYou')}: {t('common.loading')}</p>}
          {actionError&&!cartDialog&&<div className="ox-explore-panel ox-products-error" role="alert">{actionError}{uncertain&&cartHint&&<Link className="ox-explore-action ox-explore-action--secondary" to={`/cart/${cartHint}`}>{t('marketplace.myCart')}</Link>}</div>}
          {!enabled&&!searchPending?<div className="ox-explore-state" role="status">{filterError||t('productExplore.searchTooShort')}</div>:searchPending||(!recommended&&result.isPending)?<div className="ox-products-grid" aria-busy="true" aria-label={t('common.loading')}>{Array.from({length:PAGE_SIZE},(_,i)=><CardSkeleton key={i}/>)}</div>:!recommended&&result.isError&&!products.length?<div className="ox-explore-state" role="alert"><p>{t('marketplace.loadError')}</p><button type="button" className="ox-explore-action ox-explore-action--primary" onClick={()=>result.refetch()} data-track="ui.038c715468.18">{t('common.retry')}</button></div>:!products.length?<div className="ox-explore-state"><Package size={42}/><h3 className="ox-explore-section-title">{t('marketplace.noProducts')}</h3><p>{t(activeCount?'marketplace.tryDifferentFilters':'marketplace.noProductsYet')}</p>{!!activeCount&&<button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={clearAll} data-track="ui.038c715468.29">{t('marketplace.clearAll')}</button>}</div>:<>
            {!recommended&&result.isError&&<div className="ox-explore-panel ox-products-inline-state" role="alert"><p>{t('productExplore.refreshFailed')}</p><button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>result.isFetchNextPageError?result.fetchNextPage():result.refetch()} data-track="ui.038c715468.17">{t('common.retry')}</button></div>}
            <div className="ox-products-grid" role="list">{products.map(p=><div role="listitem" key={p.id}><ProductCard product={p} isRecommended={recommended} signedIn={!!actor} disabled={busy||!!uncertain} onAddToCart={addToCart} onViewDetails={()=>openDetail(p)}/></div>)}</div>
            {!recommended&&result.hasNextPage&&<div className="ox-products-more"><button type="button" className="ox-explore-action ox-explore-action--secondary" disabled={result.isFetchingNextPage} onClick={()=>result.fetchNextPage()} data-track="ui.038c715468.30">{result.isFetchingNextPage?<><Loader size={18} className="animate-spin"/>{t('common.loading')}</>:t('productExplore.loadMore')}</button></div>}
          </>}
        </section>
      </div>
      {filtersOpen&&<ProductExploreDialog title={t('marketplace.filters')} drawer onClose={()=>setFiltersOpen(false)} footer={<button type="button" className="ox-explore-action ox-explore-action--primary" onClick={()=>setFiltersOpen(false)} data-track="ui.038c715468.4">{t('marketplace.showResults')}</button>}><FilterPanel {...filterProps}/></ProductExploreDialog>}
      {hubCheckout&&<ProductExploreDialog title={hubCheckout.product.name} onClose={()=>setHubCheckout(null)}><Suspense fallback={<p role="status">{t('common.loading')}</p>}><HubStationCheckout key={hubCheckout.product.id} {...hubCheckout} onAddToGroup={hubCheckout.retailOption?undefined:addGroupItem} onClose={()=>{setHubCheckout(null);setHubOrdersOpen(true);}}/></Suspense></ProductExploreDialog>}
      {actor&&operationalHub&&hubGroupOpen&&<ProductExploreDialog title={t('marketplace.myCart')+' · Hub (HTG)'} wide onClose={()=>setHubGroupOpen(false)}><Suspense fallback={<p role="status">{t('common.loading')}</p>}><HubGroupCheckout basket={hubBasket} onBasketChange={setHubBasket} pending={hubPending} onPending={saveGroupPending} onSaved={()=>{saveGroupPending(null);setHubBasket([]);setHubOrdersOpen(true);}} onClose={()=>{setHubGroupOpen(false);setHubOrdersOpen(true);}}/></Suspense></ProductExploreDialog>}
      {actor&&hubOrdersOpen&&<Suspense fallback={<p role="status">{t('common.loading')}</p>}><HubCommerceDesk key={params.get('hubOrder')||'all'} focusOrderId={params.get('hubOrder')||undefined}/></Suspense>}
      {detail&&!cartDialog&&!hubCheckout&&!hubGroupOpen&&<ProductDetailModal key={`${detail.id}:${detailRevision}`} product={detail} onClose={backDetail} onAddToCart={addToCart} onStationCheckout={operationalHub?openRetailStation:undefined} onOpenRelated={openRelated} signedIn={!!actor} actionBusy={busy} actionError={actionError} />}
      {cartDialog&&<ProductExploreDialog title={t('productExplore.addToShoppingCart')} busy={busy} onClose={onCartClose}>
        <div className="ox-explore-panel ox-products-pending"><strong>{cartDialog.product.name}</strong><span>{t('marketplace.quantity')}: {cartDialog.quantity} · <bdi>{productPriceLabel(cartDialog.product,locale)||t('productExplore.priceUnavailable')}</bdi></span></div>
        {cartError&&<p className="ox-products-error" role="alert">{cartError}</p>}
        {uncertain&&<Link className="ox-explore-action ox-explore-action--secondary" to={`/cart/${uncertain}`}>{t('marketplace.myCart')}</Link>}
        {cartRead.isPending&&<p role="status">{t('common.loading')}</p>}
        {cartRead.isError&&<div className="ox-products-inline-state" role="alert"><p>{t('productExplore.cartReadFailed')}</p><button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>cartRead.refetch()} data-track="ui.038c715468.31">{t('common.retry')}</button></div>}
        {productPrice(cartDialog.product)?.currency!=='USD'&&<p role="status">{t('productExplore.nonUsdDraftOnly')}</p>}
        {(compatibleCarts.length>0||createdCart)&&<div className="ox-products-cart-choice"><label>{t('productExplore.chooseCart')}<select className="ox-explore-control" aria-label={t('productExplore.chooseCart')} value={cartChoice} disabled={busy} onChange={e=>setCartChoice(e.target.value)}><option value="">{t('productExplore.chooseCart')}</option>{[...compatibleCarts,...(createdCart&&!compatibleCarts.some(c=>c.id===createdCart.id)?[createdCart]:[])].map(c=><option key={c.id} value={c.id}>{c.name||t('marketplace.myCart')} · {c.currency}</option>)}</select></label><button type="button" className="ox-explore-action ox-explore-action--primary" disabled={busy||!cartChoice||!!uncertain} onClick={()=>submitCart(false)} data-track="ui.038c715468.32">{t('marketplace.addToCart')}</button></div>}
        {!createdCart&&<div className="ox-products-cart-choice"><h3 className="ox-explore-section-title">{t('marketplace.createNewCart')}</h3>{productPrice(cartDialog.product)?.currency!=='USD'?<p>{t('productExplore.newCartUsdOnly')}</p>:<><label>{t('marketplace.cartName')}<input className="ox-explore-control" value={cartName} maxLength={255} placeholder={t('marketplace.cartNamePlaceholder')} disabled={busy} onChange={e=>setCartName(e.target.value)}/></label><button type="button" className="ox-explore-action ox-explore-action--primary" disabled={busy||!cartName.trim()||createUncertain.current||!!uncertain} onClick={()=>submitCart(true)} data-track="ui.038c715468.16">{busy?t('common.loading'):t('productExplore.createAndAdd')}</button></>}</div>}
        <button type="button" className="ox-explore-action ox-explore-action--secondary" disabled={busy} onClick={onCartClose} data-track="ui.038c715468.15">{t('common.cancel')}</button>
      </ProductExploreDialog>}
    </main>
    <Footer/>
  </>;
}
