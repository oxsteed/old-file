import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import JsonLd, { buildItemList } from '../components/JsonLd';
import { directCatalogIcon } from '../components/DirectCatalogIcons';
import { DirectSearch, DirectServiceCard, DirectToolCard } from '../components/DirectCatalogCards';
import { getDirectCatalog } from '../api/direct';
import { directCatalogHref, DIRECT_CATALOG_VIEWS } from '../utils/directCatalogNavigation';
import { normalizedCatalogOffset } from '../utils/directCustomerExperience';
import '../styles/ExploreExperience.css';
import '../styles/DirectCatalog.css';

const PAGE_SIZE=24;
function CatalogDirectoryCard({children,className=''}) {
  return <section className={`direct-catalog-card ox-explore-panel ${className}`}>{children}</section>;
}
// Desktop retains scrollable bounded panels; on mobile content uses normal
// document scrolling and the affordance is shown only if this region scrolls.
function ScrollableResults({children,className=''}) {
  const {t}=useTranslation();
  const regionRef=useRef(null);
  const [canScrollDown,setCanScrollDown]=useState(false);
  const update=useCallback(()=>{const el=regionRef.current;if(el)setCanScrollDown(el.scrollHeight-el.scrollTop-el.clientHeight>24);},[]);
  useEffect(()=>{const el=regionRef.current;if(!el)return;update();el.addEventListener('scroll',update,{passive:true});window.addEventListener('resize',update);const observer=new ResizeObserver(update);observer.observe(el);return()=>{observer.disconnect();el.removeEventListener('scroll',update);window.removeEventListener('resize',update);};},[update]);
  useEffect(()=>{update();});
  return <div className={`direct-scroll-wrapper ${className}`}>
    <div ref={regionRef} className="direct-catalog-scroll-region">{children}</div>
    {canScrollDown&&<button type="button" onClick={()=>regionRef.current?.scrollBy({top:Math.max(regionRef.current.clientHeight*.75,240),behavior:'smooth'})} className="ox-explore-action ox-explore-action--secondary direct-scroll-more" aria-label={t('directCatalog.scrollForMore')} data-track="ui.dc5ed58bc1.1"><ChevronDown size={18} aria-hidden="true"/></button>}
  </div>;
}
function updateParams(setSearchParams,updates) {
  setSearchParams(current=>{const next=new URLSearchParams(current);Object.entries(updates).forEach(([key,value])=>{if(value==null||value==='')next.delete(key);else next.set(key,String(value));});return next;},{replace:true});
}
function DirectoryState({error,onRetry,children,track}) {
  const {t}=useTranslation();
  return <div className="ox-explore-state" role={error?'alert':'status'}>{children}{error&&<button type="button" className="ox-explore-action ox-explore-action--primary" onClick={onRetry} data-track={track}>{t('directCatalog.retry')}</button>}</div>;
}
export default function DirectCatalogDirectoryPage({view='services'}) {
  const {t,i18n}=useTranslation();
  const [searchParams,setSearchParams]=useSearchParams();
  const definition=DIRECT_CATALOG_VIEWS[view]||DIRECT_CATALOG_VIEWS.services;
  const isSkillsView=view==='skills';
  const category=isSkillsView?'':searchParams.get('category')||'';
  const search=searchParams.get('q')||'';
  const offset=isSkillsView?0:normalizedCatalogOffset(searchParams.get('offset'));
  const stableSearch=isSkillsView?'':search.trim();
  const scope=JSON.stringify([view,i18n.resolvedLanguage,category,stableSearch,offset]);
  const [result,setResult]=useState(null);
  const [taxonomy,setTaxonomy]=useState(null);
  const [retryCount,setRetryCount]=useState(0);
  const current=result?.scope===scope&&result?.attempt===retryCount?result:null;
  const catalog=current?.catalog;
  const loading=!current;
  const error=current?.error===true;
  const categoryRows=catalog?.categories|| (taxonomy?.locale===i18n.resolvedLanguage?taxonomy.categories:[]);
  const selectedCategory=categoryRows.find(item=>item.slug===category);
  const items=isSkillsView?[]:view==='tools'?catalog?.tools||[]:(catalog?.categories||[]).flatMap(item=>(item.services||[]).map(service=>({...service,categoryName:item.name})));
  const skillCategories=isSkillsView?(catalog?.categories||[]).filter(item=>item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())):[];
  const toolCounts=new Map();for(const tool of catalog?.tools||[])toolCounts.set(tool.categorySlug,(toolCounts.get(tool.categorySlug)||0)+1);
  const pagination=view==='tools'?catalog?.toolPagination:catalog?.servicePagination;
  const total=Number.isSafeInteger(pagination?.total)&&pagination.total>=0?pagination.total:null;
  const hasMore=!loading&&!error&&(total!=null?offset+items.length<total:items.length===PAGE_SIZE);
  const title=t(isSkillsView?'directCatalog.categoryDirectoryTitle':view==='tools'?'directCatalog.toolsDirectoryTitle':'directCatalog.servicesDirectoryTitle');
  const subtitle=t(isSkillsView?'directCatalog.categoryDirectorySubtitle':view==='tools'?'directCatalog.toolsDirectorySubtitle':'directCatalog.servicesDirectorySubtitle');
  useEffect(()=>{
    let active=true;
    const timer=setTimeout(async()=>{
      try{
        const data=await getDirectCatalog(i18n.resolvedLanguage,isSkillsView?{}:{view,category:category||undefined,search:stableSearch||undefined,limit:PAGE_SIZE,offset});
        if(!active)return;
        if(!data?.catalog||!Array.isArray(data.catalog.categories))throw new Error('Missing catalog');
        setTaxonomy({locale:i18n.resolvedLanguage,categories:data.catalog.categories});
        setResult({scope,attempt:retryCount,catalog:data.catalog});
      }catch{if(active)setResult({scope,attempt:retryCount,error:true});}
    },120);
    return()=>{active=false;clearTimeout(timer);};
  },[scope,retryCount]);
  const searchControl=<DirectSearch value={search} onChange={q=>updateParams(setSearchParams,{q,offset:null})} label={t(isSkillsView?'directCatalog.searchCategoriesAria':view==='tools'?'directCatalog.searchToolsAria':'directCatalog.searchServicesAria')} placeholder={t(isSkillsView?'directCatalog.searchCategories':view==='tools'?'directCatalog.searchTools':'directCatalog.searchServices',{category:selectedCategory?.name||t('directCatalog.directServices')})}/>;
  const retry=()=>setRetryCount(n=>n+1);
  return <PageShell>
    <PageMeta title={`${title} | OxSteed Direct`} description={subtitle} url={`${window.location.origin}${definition.path}`}/>
    {isSkillsView&&catalog&&<JsonLd data={buildItemList(skillCategories.map(item=>({name:item.name,url:`${window.location.origin}${directCatalogHref('services',{categorySlug:item.slug})}` })))}/>}
    <div className="direct-catalog-content direct-catalog-experience direct-directory ox-explore-container">
      <header className="direct-directory-header">
        <Link to="/direct" className="ox-explore-action ox-explore-action--tertiary"><ChevronLeft className="direct-directional" size={18} aria-hidden="true"/>{t('directCatalog.backToDirect')}</Link>
        <nav className="ox-explore-toolbar" aria-label={t('directCatalog.directoryNavigation')}>
          {[['skills','directCatalog.skillsTab'],['services','directCatalog.servicesTab'],['tools','directCatalog.toolsTab']].map(([key,label])=><Link key={key} to={directCatalogHref(key,{categorySlug:category})} aria-current={key===view?'page':undefined} className={`ox-explore-action ox-explore-action--${key===view?'primary':'secondary'}`}>{t(label)}</Link>)}
        </nav>
      </header>
      <section className="ox-explore-hero direct-catalog-hero"><p className="direct-kicker">OxSteed Direct</p><h1 className="ox-explore-title">{title}</h1><p className="ox-explore-subtitle">{subtitle}</p>{searchControl}</section>
      {isSkillsView?<CatalogDirectoryCard>
        <div className="direct-section-heading"><h2 className="ox-explore-section-title">{t('directCatalog.skillCategories')}</h2>{catalog&&<span className="direct-state">{t('directCatalog.listed',{count:skillCategories.length})}</span>}</div>
        <ScrollableResults>
          <div className="direct-skills-grid" aria-live="polite">
            {loading?<DirectoryState>{t('directCatalog.loadingDirectory')}</DirectoryState>:error?<DirectoryState error onRetry={retry} track="ui.dc5ed58bc1.2">{t('directCatalog.directoryLoadError')}</DirectoryState>:!skillCategories.length?<DirectoryState>{t('directCatalog.noSkillCategories')}</DirectoryState>:skillCategories.map(item=>{
              const Icon=directCatalogIcon(item.iconKey),comingSoon=item.lifecycleStatus==='coming_soon';
              const body=<><span className="direct-record-icon"><Icon size={22} aria-hidden="true"/></span><div><h3 className="direct-record-title">{item.name}</h3><p className="direct-record-meta">{t('directCatalog.categoryServiceCount',{count:item.visibleServiceCount??item.services.length})} · {t('directCatalog.categoryToolCount',{count:toolCounts.get(item.slug)||0})}</p>{comingSoon&&<span className="direct-state" data-tone="notice">{t('directCatalog.comingSoon')}</span>}</div>{!comingSoon&&<ChevronRight className="direct-directional" size={18} aria-hidden="true"/>}</>;
              return comingSoon?<article key={item.id} className="ox-explore-card direct-skill-tile">{body}</article>:<Link key={item.id} to={directCatalogHref('services',{categorySlug:item.slug})} className="ox-explore-card direct-skill-tile">{body}</Link>;
            })}
          </div>
        </ScrollableResults>
      </CatalogDirectoryCard>:<div className="direct-directory-grid">
        <CatalogDirectoryCard className="direct-category-panel">
          <h2 className="ox-explore-section-title">{t('directCatalog.skillCategories')}</h2>
          <ScrollableResults><div className="direct-category-list">
            <button type="button" aria-pressed={!category} className="ox-explore-filter" onClick={()=>updateParams(setSearchParams,{category:null,offset:null})} data-track="ui.dc5ed58bc1.3">{t('directCatalog.allCategories')}</button>
            {categoryRows.map(item=><button key={item.slug} type="button" aria-pressed={category===item.slug} className="ox-explore-filter" onClick={()=>updateParams(setSearchParams,{category:item.slug,offset:null})} data-track="ui.dc5ed58bc1.4">{item.name}</button>)}
          </div></ScrollableResults>
        </CatalogDirectoryCard>
        <CatalogDirectoryCard>
          <div className="direct-section-heading"><div><p className="direct-record-meta">{selectedCategory?.name||title}</p><h2 className="ox-explore-section-title">{t('directCatalog.directoryResults')}</h2></div>{total!=null&&<span className="direct-state">{t('directCatalog.listed',{count:total})}</span>}</div>
          <ScrollableResults><div className="direct-results" aria-live="polite" aria-busy={loading}>
            {loading?<DirectoryState>{t('directCatalog.loadingDirectory')}</DirectoryState>:error?<DirectoryState error onRetry={retry} track="ui.dc5ed58bc1.5">{t('directCatalog.directoryLoadError')}</DirectoryState>:!items.length?<DirectoryState>{t(view==='tools'?'directCatalog.noTools':selectedCategory?.lifecycleStatus==='coming_soon'&&!search?'directCatalog.categoryComingSoon':'directCatalog.noServices')}</DirectoryState>:items.map(item=>view==='tools'?<DirectToolCard key={item.id} tool={item} category={categoryRows.find(c=>c.slug===item.categorySlug)?.name}/>:<DirectServiceCard key={item.id} service={item}/>)}
          </div></ScrollableResults>
          {!loading&&!error&&(offset>0||hasMore)&&<div className="ox-explore-toolbar direct-record-actions">
            {offset>0&&<button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>updateParams(setSearchParams,{offset:Math.max(0,offset-PAGE_SIZE)||null})} data-track="ui.dc5ed58bc1.7">{t('common.previous')}</button>}
            {hasMore&&<button type="button" className="ox-explore-action ox-explore-action--primary" onClick={()=>updateParams(setSearchParams,{offset:offset+PAGE_SIZE})} data-track="ui.dc5ed58bc1.6">{t('common.next')}</button>}
          </div>}
          {view==='tools'&&<aside className="ox-explore-panel direct-rental-note"><p>{t('directCatalog.toolsDirectoryRentalNote')}</p><Link to="/tool-rentals" className="ox-explore-action ox-explore-action--tertiary">{t('directCatalog.browseToolRentals')}<ArrowRight size={16} className="direct-directional" aria-hidden="true"/></Link></aside>}
        </CatalogDirectoryCard>
      </div>}
    </div>
  </PageShell>;
}
