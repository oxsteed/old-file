import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, MapPin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import { directCatalogIcon } from '../components/DirectCatalogIcons';
import { DirectServiceCard, DirectToolCard, DirectSearch } from '../components/DirectCatalogCards';
import { DEFAULT_DIRECT_PROFILE, getDirectCatalog, loadDirectProfile } from '../api/direct';
import { directCatalogHref } from '../utils/directCatalogNavigation';
import { formatDirectCents } from '../utils/directCustomerExperience';
import '../styles/ExploreExperience.css';
import '../styles/DirectCatalog.css';

const SERVICE_PAGE_SIZE = 24;

function CatalogServices({ selected, locale, query }) {
  const { t } = useTranslation();
  const [items,setItems] = useState([]);
  const [offset,setOffset] = useState(0);
  const [hasMore,setHasMore] = useState(false);
  const [loading,setLoading] = useState(true);
  const [error,setError] = useState(false);
  const [attempt,setAttempt] = useState(0);
  const lock=useRef(false);
  useEffect(()=>{
    let active=true;
    lock.current=true;setLoading(true);setError(false);
    const timer=setTimeout(async()=>{
      try{
        const data=await getDirectCatalog(locale,{view:'services',categorySlug:selected.slug,search:query||undefined,limit:SERVICE_PAGE_SIZE,offset});
        if(!active)return;
        const category=data.catalog?.categories?.find(row=>row.slug===selected.slug);
        const rows=Array.isArray(category?.services)?category.services:[];
        setItems(previous=>offset===0?rows:[...new Map([...previous,...rows].map(row=>[row.id,row])).values()]);
        // A filtered empty page is not evidence that a configured category has
        // changed lifecycle. The current page alone is authoritative here.
        const total=data.catalog?.servicePagination?.total;
        setHasMore(Number.isSafeInteger(total)?offset+rows.length<total:rows.length===SERVICE_PAGE_SIZE);
      }catch{if(active)setError(true);}
      finally{if(active){lock.current=false;setLoading(false);}}
    },180);
    return()=>{active=false;clearTimeout(timer);};
  },[selected.slug,locale,query,offset,attempt]);
  return <div className="direct-results" aria-live="polite" aria-busy={loading}>
    {items.map(service=><DirectServiceCard key={service.id} service={service}/>)}
    {error?<div role="alert" className="ox-explore-state"><p>{t('directCatalog.loadError')}</p><button type="button" className="ox-explore-action ox-explore-action--primary" onClick={()=>{if(!lock.current){lock.current=true;setAttempt(n=>n+1);}}} data-track="ui.ceadfca363.4">{t('common.retry')}</button></div>:
      loading?<p role="status" className="ox-explore-state">{t('directCatalog.loadingServices')}</p>:
      !items.length?<p className="ox-explore-state">{t(query?'directCatalog.noServices':selected.lifecycleStatus==='paused'?'directCatalog.categoryPaused':selected.lifecycleStatus==='coming_soon'?'directCatalog.categoryComingSoon':'directCatalog.noServicesAvailable')}</p>:null}
    {!loading&&!error&&hasMore&&<button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={()=>{if(!lock.current){lock.current=true;setOffset(n=>n+SERVICE_PAGE_SIZE);}}} data-track="ui.ceadfca363.2">{t('common.loadMore')}</button>}
  </div>;
}
export function DirectCatalogPanels({ profile }) {
  const { t,i18n }=useTranslation();
  const [selectedCategory,setSelectedCategory]=useState('');
  const [categorySearch,setCategorySearch]=useState('');
  const [serviceSearch,setServiceSearch]=useState('');
  const [toolSearch,setToolSearch]=useState('');
  const categories=profile.catalog?.categories||[];
  const selected=categories.find(row=>row.id===selectedCategory)||categories[0];
  const selectedSlug=selected?.slug||'';
  const query=serviceSearch.trim();
  const visible=categories.filter(row=>row.name.toLocaleLowerCase().includes(categorySearch.trim().toLocaleLowerCase()));
  const tools=(profile.catalog?.tools||[]).filter(row=>!selectedSlug||row.categorySlug===selectedSlug).filter(row=>`${row.name} ${row.description}`.toLocaleLowerCase().includes(toolSearch.trim().toLocaleLowerCase()));
  return <div className="direct-catalog-experience direct-preview-grid">
    <section className="ox-explore-panel direct-catalog-card direct-category-panel">
      <h2 className="ox-explore-section-title">{t('directCatalog.skillCategories')}</h2>
      <DirectSearch value={categorySearch} onChange={setCategorySearch} placeholder={t('directCatalog.searchCategories')} label={t('directCatalog.searchCategoriesAria')}/>
      <div className="direct-catalog-scroll-region direct-category-list">{visible.map(category=>{const Icon=directCatalogIcon(category.iconKey);return <button type="button" key={category.id} aria-pressed={selected?.id===category.id} className="ox-explore-filter" onClick={()=>{setSelectedCategory(category.id);setServiceSearch('');setToolSearch('');}} data-track="ui.ceadfca363.1"><Icon size={20} aria-hidden="true"/><span>{category.name}</span>{category.lifecycleStatus==='coming_soon'&&<span className="direct-state" data-tone="notice">{t('directCatalog.comingSoon')}</span>}</button>})}{!visible.length&&<p className="ox-explore-state">{t('directCatalog.noCategories')}</p>}</div>
      <Link to={directCatalogHref('skills')} className="ox-explore-action ox-explore-action--tertiary direct-catalog-view-all">{t('directCatalog.viewAllCategories')}<ArrowRight className="direct-directional" size={16} aria-hidden="true"/></Link>
    </section>
    <section className="ox-explore-panel direct-catalog-card">
      <p className="direct-record-meta">{selected?.name||t('directCatalog.directServices')}</p>
      <h2 className="ox-explore-section-title">{t('directCatalog.availableServices')}</h2>
      <DirectSearch value={serviceSearch} onChange={setServiceSearch} label={t('directCatalog.searchServicesAria')} placeholder={t('directCatalog.searchServices',{category:selected?.name||t('directCatalog.directServices')})}/>
      <div className="direct-catalog-scroll-region">
        {selected?<CatalogServices key={JSON.stringify([selectedSlug,query,i18n.resolvedLanguage])} selected={selected} locale={i18n.resolvedLanguage} query={query}/>:<p className="ox-explore-state">{t('directCatalog.noServicesAvailable')}</p>}
      </div>
      <Link to={directCatalogHref('services',{categorySlug:selectedSlug,search:query})} className="ox-explore-action ox-explore-action--tertiary direct-catalog-view-all">{t('directCatalog.viewAllServices')}<ArrowRight size={16} className="direct-directional" aria-hidden="true"/></Link>
    </section>
    <section className="ox-explore-panel direct-catalog-card">
      <h2 className="ox-explore-section-title">{t('directCatalog.toolsEquipment')}</h2>
      <DirectSearch value={toolSearch} onChange={setToolSearch} label={t('directCatalog.searchToolsAria')} placeholder={t('directCatalog.searchTools')}/>
      <div className="direct-catalog-scroll-region direct-results">{tools.map(tool=><DirectToolCard key={tool.id} tool={tool} category={categories.find(c=>c.slug===tool.categorySlug)?.name}/>)}{!tools.length&&<p className="ox-explore-state">{t(toolSearch.trim()?'directCatalog.noTools':'directCatalog.toolsComingSoon')}</p>}</div>
      <Link to={directCatalogHref('tools',{categorySlug:selectedSlug,search:toolSearch})} className="ox-explore-action ox-explore-action--tertiary direct-catalog-view-all">{t('directCatalog.viewAllTools')}<ArrowRight size={16} className="direct-directional" aria-hidden="true"/></Link>
    </section>
  </div>;
}

export function DirectCatalogContent({profile,embedded=false}) {
  const {t,i18n}=useTranslation();
  const areas=profile.serviceAreas||[];
  const minimum=profile.minimumPriceCents!=null?formatDirectCents(profile.minimumPriceCents,'USD',i18n.resolvedLanguage):null;
  const Root='div'; // PageShell supplies the single main landmark.
  return <Root className={`direct-catalog-experience direct-catalog-content ${embedded?'':'ox-explore-container'}`} aria-labelledby="direct-catalog-title">
    <section className="ox-explore-hero direct-catalog-hero">
      <p className="direct-kicker">{profile.companyName||'OxSteed Direct'}</p>
      <h1 id="direct-catalog-title" className="ox-explore-title">{profile.headline||t('directCatalog.heroFallback')}</h1>
      <p className="ox-explore-subtitle">{profile.publicNote||t('directCatalog.heroCopyFallback')}</p>
      <div className="direct-record-details">{minimum&&minimum!=='—'&&<span className="direct-state">{t('directCatalog.minimum',{amount:minimum})}</span>}{profile.availabilityText&&<span>{profile.availabilityText}</span>}</div>
      <nav className="direct-catalog-subnav ox-explore-toolbar" aria-label={t('directCatalog.navigation')}>
        <Link to="/direct/request-quote" className="ox-explore-action ox-explore-action--primary">{t('homePage.company.requestQuote')}</Link>
        <Link to="/direct/view-quote" className="ox-explore-action ox-explore-action--secondary">{t('homePage.company.viewQuote')}</Link>
        <Link to="/direct/service-area" reloadDocument className="ox-explore-action ox-explore-action--tertiary">{t('homePage.company.checkServiceArea')}</Link>
      </nav>
    </section>
    <DirectCatalogPanels profile={profile}/>
    <section className="direct-catalog-coverage ox-explore-panel">
      <h2 className="ox-explore-section-title direct-icon-title"><MapPin size={22} aria-hidden="true"/>{t('directCatalog.serviceCoverage')}</h2>
      {profile.baseCity&&<p className="ox-explore-subtitle">{t('directCatalog.coverageCopy',{city:profile.baseCity})}</p>}
      <div className="ox-explore-toolbar">{areas.map(area=><span key={area} className="direct-state">{area}</span>)}{!areas.length&&<span className="direct-record-meta">{t('directCatalog.coverageConfiguring')}</span>}</div>
      <Link to="/direct/service-area" reloadDocument className="ox-explore-action ox-explore-action--secondary">{t('directCatalog.checkLocation')}</Link>
    </section>
  </Root>;
}
function CatalogState({error,onRetry}) {
  const {t}=useTranslation();
  return <div className="ox-explore-container direct-catalog-experience"><div className="ox-explore-state" role={error?'alert':'status'}><p>{t(error?'directCatalog.loadError':'directCatalog.loading')}</p>{error&&<button type="button" className="ox-explore-action ox-explore-action--primary" onClick={onRetry} data-track="ui.ceadfca363.3">{t('directCatalog.retry')}</button>}</div></div>;
}
export default function DirectCatalogLanding({embedded=false}) {
  const {i18n}=useTranslation();
  const [profile,setProfile]=useState(DEFAULT_DIRECT_PROFILE);
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState(null);
  const [reloadToken,setReloadToken]=useState(0);
  useEffect(()=>{let active=true;setLoading(true);loadDirectProfile(i18n.resolvedLanguage).then(result=>{if(active){setProfile(result.profile);setError(result.error);setLoading(false);}}).catch(err=>{if(active){setError(err);setLoading(false);}});return()=>{active=false;};},[i18n.resolvedLanguage,reloadToken]);
  const content=loading ? (
    <CatalogState/>
  ) : error ? (
    <CatalogState error={error} onRetry={()=>setReloadToken(value=>value+1)}/>
  ) : (
    <DirectCatalogContent profile={profile} embedded={embedded}/>
  );
  if(embedded)return content;
  return <PageShell><PageMeta title="OxSteed Direct" description={profile.publicNote||profile.headline} url={`${window.location.origin}/direct`}/>{content}</PageShell>;
}
