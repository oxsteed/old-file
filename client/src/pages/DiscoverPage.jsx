import { useEffect, useLayoutEffect, useState, useCallback, useMemo, useRef, lazy, Suspense } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Briefcase, Building2, Hammer, Map, Package, Search, User,
  ChevronRight, Sparkles, MapPin, LocateFixed, Bell, Clock3, RefreshCw,
} from 'lucide-react';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import api from '../api/axios';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { useAuth } from '../context/AuthContext';
import useAccessProjection from '../hooks/useAccessProjection';
import { buildPaletteIndex } from '../utils/paletteIndex';
import { useFeatureAccess } from '../components/featureAccess/FeatureAccessContext';
import { navLinkVisible } from '../utils/featureAccess';
import { isAdminRole, isPageHiddenCached, hasCachedHiddenPagePatterns, subscribeHiddenPagePatterns } from '../utils/pageVisibilityMatch';
import { searchItems } from '../utils/paletteSearch';
import { useRecentlyViewed } from '../hooks/useRecentlyViewed';
import {
  DISCOVER_TYPES, discoverCoordinates, discoverRadius, readDiscoverScope,
  discoverScopeParams, discoverApiParams, discoverHref, savedDiscoverScope,
  normalizeDiscoverQuery, safeDiscoverHref,
} from '../utils/discoverSearchScope';
import '../styles/ExploreExperience.css';
import '../styles/DiscoverExperience.css';

// Keep MapLibre off the route's initial path until the map is opened.
const AwsLocationMap = lazy(() => import('../components/AwsLocationMap'));

const MAX_RECENT = 8;
const PAGE_LIMIT = 20;
const RADII = [5,10,15,20,25,30,40,50,60,75,100,125,150];
const TYPE_KEYS = { helper:'discover.typeHelper', job:'discover.typeJob', business:'discover.typeBusiness', tool:'discover.typeTool', product:'discover.typeProduct' };
const TYPE_ICONS = { helper:User, job:Briefcase, business:Building2, tool:Hammer, product:Package };
const REASON_KEYS = { skill:'discover.match.skill', name:'discover.match.name', profile:'discover.match.profile', title:'discover.match.title', description:'discover.match.description', category:'discover.match.category' };
const ACTION_KEYS = { view:'discover.actionView', bid:'discover.actionBid', rent:'discover.actionRent' };
const SECONDARY = 'ox-explore-action ox-explore-action--secondary';
const PRIMARY = 'ox-explore-action ox-explore-action--primary';

function recentKey(userId) { return `oxs:discoverRecent:${userId ? encodeURIComponent(String(userId)) : 'guest'}`; }
function readRecent(userId) {
  try {
    const arr = JSON.parse(localStorage.getItem(recentKey(userId)) || '[]');
    return Array.isArray(arr) ? arr.filter(x => typeof x === 'string').map(normalizeDiscoverQuery).filter(Boolean).slice(0,MAX_RECENT) : [];
  } catch { return []; }
}
function saveRecent(userId, query) {
  const next = [query,...readRecent(userId).filter(item=>item.toLowerCase()!==query.toLowerCase())].slice(0,MAX_RECENT);
  try { localStorage.setItem(recentKey(userId),JSON.stringify(next)); } catch { /* private mode/storage quota is not a failed search */ }
  return next;
}
function highlightText(text, terms) {
  const str = String(text || '');
  const safe = terms.filter(Boolean).slice(0,8).map(term=>String(term).replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
  if (!safe.length) return str;
  const pattern=new RegExp(`(${safe.join('|')})`,'gi');
  return str.split(pattern).filter(Boolean).map((part,i)=>terms.some(term=>part.toLowerCase()===term.toLowerCase())
    ? <mark key={i} className="discover-match">{part}</mark> : <span key={i}>{part}</span>);
}

function useLifetime() {
  const alive=useRef(false);
  const epoch=currentAuthEpoch();
  useLayoutEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  return useCallback(()=>alive.current && isCurrentAuthEpoch(epoch),[epoch]);
}

function radiusChoices(radius) { return [...new Set([...RADII,radius])].sort((a,b)=>a-b); }

function SearchWorkspace({ scope, onApply }) {
  const { t }=useTranslation();
  const current=useLifetime();
  const [query,setQuery]=useState(scope.q);
  const [location,setLocation]=useState(scope.city&&scope.state?`${scope.city}, ${scope.state}`:scope.location||scope.city||scope.state);
  const [locationCorrected,setLocationCorrected]=useState(!scope.invalid);
  const [coordinates,setCoordinates]=useState(scope.coordinates);
  const [cityState,setCityState]=useState({city:scope.city,state:scope.state});
  const [radius,setRadius]=useState(scope.radius);
  const [locating,setLocating]=useState(false);
  const [geoError,setGeoError]=useState(false);
  const geoRequest=useRef(0);
  const locationChanged=(value)=>{
    ++geoRequest.current;setLocating(false);setGeoError(false);
    setLocationCorrected(true);setLocation(value);setCoordinates(null);setCityState({city:'',state:''});
  };
  const locate=()=>{
    if(!navigator.geolocation){setGeoError(true);return;}
    const request=++geoRequest.current;
    setLocating(true);setGeoError(false);
    navigator.geolocation.getCurrentPosition(({coords})=>{
      if(!current()||request!==geoRequest.current)return;
      const next=discoverCoordinates(coords.latitude,coords.longitude);
      setLocating(false);
      if(!next){setGeoError(true);return;}
      setLocationCorrected(true);setCoordinates(next);setLocation('');setCityState({city:'',state:''});
    },()=>{
      if(current()&&request===geoRequest.current){setLocating(false);setGeoError(true);}
    },{timeout:10000,maximumAge:60000,enableHighAccuracy:false});
  };
  const apply=(type=scope.type)=>{
    if(!locationCorrected)return;
    ++geoRequest.current;setLocating(false);
    onApply({q:normalizeDiscoverQuery(query),type,radius,coordinates,city:cityState.city,state:cityState.state,location:location.trim().slice(0,120)});
  };
  return <header className="ox-explore-hero discover-hero">
    <div className="discover-kicker"><Search size={18} aria-hidden="true" />{t('discover.kicker')}</div>
    <h1 className="ox-explore-title">{t('discover.title')}</h1>
    <p className="ox-explore-subtitle">{t('discover.subtitle')}</p>
    <form onSubmit={event=>{event.preventDefault();apply();}} className="discover-search-form" data-track="ui.1fbc0342b4.9">
      <label className="discover-field"><span>{t('discover.searchLabel')}</span>
        <div className="discover-input-wrap"><Search size={19} aria-hidden="true"/><input type="search" className="ox-explore-control" aria-label={t('discover.searchLabel')} value={query} maxLength={200} onChange={event=>setQuery(event.target.value)} placeholder={t('discover.searchPlaceholder')}/></div>
      </label>
      <label className="discover-field"><span>{t('discover.locationLabel')}</span>
        <div className="discover-input-wrap"><MapPin size={19} aria-hidden="true"/><input type="text" className="ox-explore-control" aria-label={t('discover.locationLabel')} value={location} maxLength={120} onChange={event=>locationChanged(event.target.value)} placeholder={t(coordinates?'discover.selectedLocation':'discover.locationPlaceholder')}/></div>
      </label>
      <button className={PRIMARY} type="submit" disabled={!locationCorrected} data-track="ui.1fbc0342b4.10"><Search size={18} aria-hidden="true"/>{t('discover.searchButton')}</button>
      <div className="discover-location-actions">
        <button type="button" className={SECONDARY} disabled={locating} onClick={locate} data-track="ui.1fbc0342b4.11"><LocateFixed size={18} aria-hidden="true"/>{t(locating?'discover.locating':'discover.useLocation')}</button>
        {(coordinates||scope.invalid&&!locationCorrected||location)&&<button type="button" className={SECONDARY} onClick={()=>locationChanged('')} data-track="ui.1fbc0342b4.12">{t('discover.clearLocation')}</button>}
        {coordinates&&<label className="discover-field discover-radius"><span>{t('discover.searchRadius')}</span>
            <select aria-label={t('discover.searchRadius')} className="ox-explore-control" value={radius} onChange={event=>setRadius(Number(event.target.value))}>
              {radiusChoices(radius).map(value=><option key={value} value={value}>{t('discover.miles',{miles:value})}</option>)}
            </select>
          </label>}
        {geoError&&<p role="alert" className="discover-error-text">{t('discover.locationFailed')}</p>}
        {coordinates&&(!scope.coordinates||coordinates.lat!==scope.coordinates.lat||coordinates.lng!==scope.coordinates.lng||radius!==scope.radius)&&<p className="discover-muted discover-geo-note">{t('discover.radiusNote')}</p>}
      </div>
    </form>
    <div className="discover-filter-list" role="group" aria-label={t('discover.listingTypes')}>
      {[null,...DISCOVER_TYPES].map(type=>{
        const Icon=TYPE_ICONS[type]||Search;
        return <button type="button" className="ox-explore-filter" aria-pressed={type===scope.type} key={type||'all'} onClick={()=>apply(type)} disabled={!locationCorrected} data-track="ui.1fbc0342b4.13">
          <Icon size={17} aria-hidden="true"/>{type?t(TYPE_KEYS[type]):t('discover.allListings')}
        </button>;
      })}
    </div>
  </header>;
}

function freshnessLabel(t,r){
  if(r.freshnessKey==='today')return t('discover.fresh.today');
  if(r.freshnessKey==='yesterday')return t('discover.fresh.yesterday');
  if(r.freshnessKey==='days'&&r.freshnessDays!=null)return t('discover.fresh.daysAgo',{count:r.freshnessDays});
  if(r.freshnessKey==='weeks')return t('discover.fresh.thisMonth');
  if(r.freshnessKey==='older')return t('discover.fresh.older');
  return null;
}

function ListingCard({row:r,terms,canShowRelated,isAdmin,hasSearchGeo}){
  const {t}=useTranslation();
  const Icon=TYPE_ICONS[r.type]||Search;
  const href=safeDiscoverHref(r.url);
  const actionKey=ACTION_KEYS[r.primaryAction]||ACTION_KEYS.view;
  const freshness=freshnessLabel(t,r);
  const [imageFailed,setImageFailed]=useState(false);
  const imageSrc=typeof r.imageUrl==='string'&&(/^(https:\/\/|\/(?!\/))/.test(r.imageUrl))?r.imageUrl:null;
  const related=canShowRelated&&Array.isArray(r.related)?r.related.filter(rel=>rel?.type==='helper'&&safeDiscoverHref(rel.url)&&(isAdmin||!isPageHiddenCached(rel.url))):[];
  return <article className="ox-explore-card discover-listing-card">
    <div className="discover-card-top">
      <div className="discover-card-avatar" data-type={r.type}>
        {imageSrc&&!imageFailed?<img src={imageSrc} alt="" loading="lazy" onError={()=>setImageFailed(true)}/>:<Icon size={23} aria-hidden="true"/>}
      </div>
      <div className="discover-card-main">
        <div className="discover-badges">
          <span className="discover-badge" data-kind="type">{t(TYPE_KEYS[r.type]||'discover.typeOther')}</span>
          {r.verified&&<span className="discover-badge" data-kind="success">{t('discover.badgeVerified')}</span>}
          {r.backgroundChecked&&<span className="discover-badge" data-kind="success">{t('discover.badgeBg')}</span>}
          {r.availableToday&&<span className="discover-badge" data-kind="notice">{t('discover.badgeAvailable')}</span>}
        </div>
        <h3 dir="auto">{href?<Link to={href}>{highlightText(r.title,terms)}</Link>:highlightText(r.title,terms)}</h3>
        {r.subtitle&&<p dir="auto" className="discover-card-description">{highlightText(r.subtitle,terms)}</p>}
      </div>
    </div>
    <div className="discover-card-meta">
      {Number.isFinite(Number(r.rating))&&Number(r.rating)>0&&<span>★ {Number(r.rating).toFixed(1)}{r.reviewCount?` (${r.reviewCount})`:''}</span>}
      {r.meta&&<span>{r.meta}</span>}
      {hasSearchGeo&&discoverCoordinates(r.lat,r.lng)&&r.distanceMiles!=null&&Number.isFinite(Number(r.distanceMiles))&&Number(r.distanceMiles)>=0&&<span><MapPin size={15} aria-hidden="true"/>{t('discover.distanceAway',{miles:Math.round(Number(r.distanceMiles)*10)/10})}</span>}
      {r.priceHint&&!/^\$0(\.0+)?\b/.test(r.priceHint)&&<span>{r.priceHint}</span>}
      {freshness&&<span>{freshness}</span>}
    </div>
    {Array.isArray(r.matchReasons)&&r.matchReasons.length>0&&<p className="discover-match-reasons">{t('discover.matches')} {r.matchReasons.map(m=>t(REASON_KEYS[m]||'discover.match.other')).join(' · ')}</p>}
    {href&&<Link to={href} className={SECONDARY}>{t(actionKey)}<ChevronRight size={17} className="discover-directional" aria-hidden="true"/></Link>}
    {related.length>0&&<div className="discover-related"><p>{t('discover.relatedHelpers')}</p><div className="discover-chip-row">{related.map(rel=><Link key={rel.url} to={rel.url} className="ox-explore-filter">{rel.title}</Link>)}</div></div>}
  </article>;
}

function MapPanel({rows,scope}){
  const {t}=useTranslation();
  const [showMap,setShowMap]=useState(false);
  const places=useMemo(()=>rows.filter(row=>discoverCoordinates(row.lat,row.lng)&&safeDiscoverHref(row.url))
    .map(r=>({lat:r.lat,lng:r.lng,display_name:r.title,href:r.url,linkLabel:t('discover.actionView')})),[rows,t]);
  const center=useMemo(()=>scope.coordinates?[scope.coordinates.lat,scope.coordinates.lng]:
    places.length?[Number(places[0].lat),Number(places[0].lng)]:undefined,[scope.coordinates,places]);
  if(!rows.length)return null;
  if(!places.length)return <p className="discover-muted">{t('discover.mapEmpty')}</p>;
  return <section className="discover-map">
    <button type="button" onClick={()=>setShowMap(value=>!value)} aria-expanded={showMap} aria-controls="discover-map-panel" className={SECONDARY} data-track="ui.1fbc0342b4.4">
      <Map size={18} aria-hidden="true"/>{t(showMap?'discover.hideMap':'discover.showMap')}
    </button>
    {showMap&&<div id="discover-map-panel">
      <p className="discover-muted">{t('discover.mapScope',{mapped:places.length,shown:rows.length})}</p>
      <Suspense fallback={<p role="status">{t('common.loading')}</p>}>
        <AwsLocationMap center={center} zoom={scope.coordinates?10:5} places={places} radiusMiles={scope.coordinates?scope.radius:undefined}/>
      </Suspense>
    </div>}
  </section>;
}

function AlertPanel({user,scope,searchParams}){
  const {t}=useTranslation();
  const current=useLifetime();
  const [alertRadius,setAlertRadius]=useState(scope.radius);
  const [state,setState]=useState({status:'loading',rows:[]});
  const [busy,setBusy]=useState(null);
  const [notice,setNotice]=useState(null);
  const readGeneration=useRef(0);
  const lock=useRef(false);
  const loadAlerts=useCallback(async()=>{
    if(!user||!current())return;
    const generation=++readGeneration.current;
    setState({status:'loading',rows:[]});
    try{
      const {data}=await api.get('/discover/alerts');
      if(!current()||generation!==readGeneration.current)return;
      if(!Array.isArray(data?.alerts))throw new Error('Invalid alert list');
      setState({status:'ready',rows:data.alerts});
    }catch{
      if(current()&&generation===readGeneration.current)setState({status:'error',rows:[]});
    }
  },[user,current]);
  useEffect(()=>{loadAlerts();return()=>{++readGeneration.current;};},[loadAlerts]);
  const mutation=async(method,record)=>{
    if(!user||!current()||lock.current)return;
    if(method==='save'&&(!scope.q||scope.invalid))return;
    if(method==='remove'&&(state.status!=='ready'||!state.rows.some(row=>row.id===record.id)))return;
    lock.current=true;setBusy(method==='save'?'save':record.id);setNotice(null);
    try{
      if(method==='save'){
        await api.post('/discover/alerts',{query:scope.q,radius_miles:alertRadius,lat:scope.coordinates?.lat??null,lng:scope.coordinates?.lng??null});
      }else await api.delete(`/discover/alerts/${encodeURIComponent(record.id)}`);
      if(!current())return;
      setNotice({kind:'success',text:t(method==='save'?'discover.alertSaved':'discover.alertRemoved')});
      await loadAlerts();
    }catch{
      if(current())setNotice({kind:'error',text:t(method==='save'?'discover.alertFailed':'discover.alertRemoveFailed')});
    }finally{
      if(current()){lock.current=false;setBusy(null);}
    }
  };
  if(!user&&!scope.q)return null;
  return <aside id="discover-alerts" className="ox-explore-panel discover-alert-panel">
    <div className="discover-section-heading"><Bell size={20} aria-hidden="true"/><h2 className="ox-explore-section-title">{t('discover.alertHeading')}</h2></div>
    {!user&&scope.q?<><p className="discover-muted">{t('discover.signInToSave')}</p>
      <Link to={`/login?next=${encodeURIComponent(`/discover?${searchParams.toString()}`)}`} className={SECONDARY}>{t('nav.signIn')}</Link></>:<>
      {scope.q&&!scope.invalid&&<div className="discover-save-alert">
        <h3>{t('discover.saveAlertTitle')}</h3>
        <p className="discover-muted">{t('discover.alertDescription')}</p>
        <p className="discover-alert-scope">{scope.q} · {t(scope.coordinates?'discover.selectedLocation':'discover.anyLocation')}</p>
        {scope.coordinates&&<label className="discover-field"><span>{t('discover.alertRadius')}</span>
          <select aria-label={t('discover.alertRadius')} className="ox-explore-control" value={alertRadius} onChange={event=>setAlertRadius(Number(event.target.value))} disabled={busy!==null}>
            {radiusChoices(alertRadius).map(value=><option key={value} value={value}>{t('discover.miles',{miles:value})}</option>)}
          </select>
        </label>}
        {(scope.type||scope.city||scope.location)&&<p className="discover-notice">{t('discover.alertScopeNote')}</p>}
        <button type="button" onClick={()=>mutation('save')} disabled={busy!==null} className={SECONDARY} data-track="ui.1fbc0342b4.1">{t(busy==='save'?'common.saving':'discover.saveAlertBtn')}</button>
      </div>}
      {notice&&<p className={notice.kind==='error'?'discover-error-text':'discover-success-text'} role={notice.kind==='error'?'alert':'status'}>{notice.text}</p>}
      <h3>{t('discover.savedAlerts')}</h3>
      {state.status==='loading'&&<p role="status" className="discover-muted">{t('common.loading')}</p>}
      {state.status==='error'&&<div role="alert" className="discover-inline-error"><p>{t('discover.alertsLoadFailed')}</p><button type="button" onClick={loadAlerts} className={SECONDARY} data-track="ui.1fbc0342b4.14">{t('common.retry')}</button></div>}
      {state.status==='ready'&&!state.rows.length&&<p className="discover-muted">{t('discover.noAlerts')}</p>}
      {state.status==='ready'&&state.rows.length>0&&<ul className="discover-alert-list">
        {state.rows.map(alert=>{
          const saved=savedDiscoverScope(alert);
          return <li key={alert.id}>
            <div>{saved?<Link className="discover-alert-link" to={discoverHref(saved)}>{alert.query}<ChevronRight size={16} className="discover-directional" aria-hidden="true"/></Link>:<strong>{alert.query}</strong>}
              <p className="discover-muted">{saved?(saved.coordinates?t('discover.miles',{miles:saved.radius}):t('discover.anyLocation')):t('discover.invalidSavedLocation')}</p>
            </div>
            <button type="button" className={SECONDARY} disabled={busy!==null} onClick={()=>mutation('remove',alert)} data-track="ui.1fbc0342b4.2">{t('common.remove')}</button>
          </li>;
        })}
      </ul>}
    </>}
  </aside>;
}

function SearchResults({scope,user,featureAccess,projection,isAdmin,hiddenRevision,searchParams,onApply}){
  const {t}=useTranslation();
  const current=useLifetime();
  const requestGeneration=useRef(0);
  const lock=useRef(false);
  const [recent,setRecent]=useState(()=>readRecent(user?.id));
  const [rows,setRows]=useState([]);
  const [expandedTerms,setExpandedTerms]=useState([]);
  const [total,setTotal]=useState(null);
  const [offset,setOffset]=useState(0);
  const [hasMore,setHasMore]=useState(false);
  const [status,setStatus]=useState(scope.invalid?'invalid':'loading');
  const [appending,setAppending]=useState(false);
  const [appendError,setAppendError]=useState(false);
  const [retryToken,setRetryToken]=useState(0);
  const nearbyHelpers=useRecentlyViewed('helpers');
  const canShowRelated=featureAccess?.loading===false&&!featureAccess?.error&&featureAccess?.sectors?.helper?.allowed===true&&(isAdmin||hasCachedHiddenPagePatterns());
  const allowedRecent=canShowRelated?nearbyHelpers.filter(item=>typeof item.title==='string'&&item.title.trim()&&safeDiscoverHref(item.href)&&(isAdmin||!isPageHiddenCached(item.href))&&!rows.some(row=>row.type==='helper'&&String(row.id)===String(item.id))):[];
  const load=useCallback(async(nextOffset=0,append=false)=>{
    if(!current()||scope.invalid||lock.current)return;
    if(!scope.q&&scope.type==='product'){setStatus('ready');setRows([]);return;}
    lock.current=true;
    const generation=++requestGeneration.current;
    const valid=()=>current()&&generation===requestGeneration.current;
    if(append){setAppending(true);setAppendError(false);}else{setStatus('loading');setRows([]);setTotal(null);setHasMore(false);setExpandedTerms([]);}
    try{
      const params=discoverApiParams(scope);
      if(scope.q){params.limit=PAGE_LIMIT;params.offset=nextOffset;}
      const {data}=await api.get(scope.q?'/discover':'/discover/popular',{params});
      if(!valid())return;
      if(!Array.isArray(data?.results))throw new Error('Invalid listing results');
      if(scope.q&&(!Number.isSafeInteger(data.total)||data.total<0||!Array.isArray(data.expandedTerms)||typeof data.hasMore!=='boolean'))throw new Error('Invalid result page');
      const next=data.results;
      setRows(old=>{
        const base=append?old:[];
        const known=new Set(base.map(r=>`${r.type}:${r.id}`));
        const unique=[];
        for(const row of next){
          if(!row||row.id==null||typeof row.type!=='string')continue;
          const key=`${row.type}:${row.id}`;
          if(known.has(key))continue;
          known.add(key);unique.push(row);
        }
        return [...base,...unique];
      });
      if(scope.q){
        setTotal(data.total);setExpandedTerms([...new Set(data.expandedTerms.filter(term=>typeof term==='string'&&term.trim().toLowerCase()!==scope.q.toLowerCase()))]);setHasMore(data.hasMore);setOffset(nextOffset);
        if(!append)setRecent(saveRecent(user?.id,scope.q));
      }
      setStatus('ready');
    }catch{
      if(valid()){if(append)setAppendError(true);else setStatus('error');}
    }finally{
      if(valid()){setAppending(false);lock.current=false;}
    }
  },[scope,current,user?.id]);
  useEffect(()=>{load();return()=>{++requestGeneration.current;lock.current=false;};},[load,retryToken]);
  const pageMatches=useMemo(()=>{
    const query=scope.q.trim();
    if(!query)return [];
    const {pages,actions}=buildPaletteIndex(t,projection,{isAdmin,featureAccess});
    const entries=[...pages,...actions].filter((entry)=>entry.path !== '/discover');
    return searchItems(entries,query).slice(0,8);
  },[scope.q,t,projection,featureAccess,isAdmin,hiddenRevision]);
  const highlightTerms=useMemo(()=>[...new Set([scope.q,...expandedTerms].filter(Boolean))],[scope.q,expandedTerms]);
  const visibleRows=rows.filter(row=>safeDiscoverHref(row.url)&&(isAdmin||!isPageHiddenCached(row.url)));
  const hasLocality=!!(scope.city||scope.location);
  const widened=Math.min(150,scope.radius+25);
  const widen=()=>onApply({...scope,radius:widened});
  const clearRecent=()=>{try{localStorage.removeItem(recentKey(user?.id));}catch{/* best effort */}setRecent([]);};
  const canWiden=!!scope.coordinates&&scope.radius<150;
  const postJobHref=`/post-job?flow=quick${scope.q?`&q=${encodeURIComponent(scope.q.slice(0,300))}`:''}`;
  const shortcuts=<div className="discover-shortcuts">
    {navLinkVisible(postJobHref,featureAccess)&&(isAdmin||!isPageHiddenCached(postJobHref))&&<Link to={postJobHref} className={PRIMARY}>{t('discover.ctaPostJob')}</Link>}
    {navLinkVisible('/tool-rentals',featureAccess)&&(isAdmin||!isPageHiddenCached('/tool-rentals'))&&<Link to="/tool-rentals" className={SECONDARY}>{t('discover.ctaListTool')}</Link>}
    {navLinkVisible('/helpers',featureAccess)&&(isAdmin||!isPageHiddenCached('/helpers'))&&<Link to="/helpers" className={SECONDARY}>{t('discover.ctaBrowseHelpers')}</Link>}
  </div>;
  return <>
    {!scope.q&&!scope.invalid&&recent.length>0&&<section className="ox-explore-panel discover-recent">
      <div className="discover-section-heading"><Clock3 size={18} aria-hidden="true"/><h2 className="ox-explore-section-title">{t('discover.recentSearches')}</h2><button type="button" onClick={clearRecent} className={SECONDARY} data-track="ui.1fbc0342b4.15">{t('discover.clearRecent')}</button></div>
      <div className="discover-chip-row">{recent.map(term=><Link key={term} to={discoverHref({...scope,q:term})} className="ox-explore-filter">{term}</Link>)}</div>
    </section>}
    {!scope.q&&allowedRecent.length>0&&<section className="ox-explore-panel discover-recent">
      <h2 className="ox-explore-section-title">{t('recentlyViewed.title')}</h2>
      <div className="discover-chip-row">{allowedRecent.map(item=><Link key={item.id} to={item.href} className="ox-explore-filter">{item.title}</Link>)}</div>
    </section>}
    <div className="discover-content-grid">
      <section className="discover-results" aria-label={t('discover.searchResults')}>
        <div className="discover-results-header">
          <div>
            <h2 className="ox-explore-section-title">{scope.q?t('discover.resultsHeading',{query:scope.q}):t(scope.coordinates||hasLocality?'discover.popularInArea':'discover.popularListings')}</h2>
            <div className="discover-scope-label">
              {scope.type&&<span>{t(TYPE_KEYS[scope.type])}</span>}
              {scope.city&&scope.state?<span>{scope.city}, {scope.state}</span>:scope.location?<span>{scope.location}</span>:null}
              {scope.coordinates?<span>{t('discover.areaRadius',{miles:scope.radius})}</span>:!hasLocality&&<span>{t('discover.anyLocation')}</span>}
            </div>
          </div>
          <div className="discover-result-actions">
            {scope.q&&status==='ready'&&total!=null&&<p className="discover-result-count" role="status">{t('discover.resultCount',{shown:visibleRows.length,total})}</p>}
            {(user||scope.q)&&<a href="#discover-alerts" className={SECONDARY} data-track="ui.1fbc0342b4.16"><Bell size={17} aria-hidden="true"/>{t('discover.alertHeading')}</a>}
          </div>
        </div>
        {scope.coordinates&&<p className="discover-muted">{t('discover.radiusNote')}</p>}
        {hasLocality&&(!scope.type||scope.type==='product')&&<p className="discover-muted">{t('discover.productLocalityNote')}</p>}
        {status==='invalid'&&<div role="alert" className="ox-explore-state"><p>{t('discover.invalidLocation')}</p><p>{t('discover.editLocationHint')}</p></div>}
        {status==='loading'&&<div className="discover-loading" role="status"><p>{t('common.loading')}</p><div aria-hidden="true" className="discover-skeleton"/><div aria-hidden="true" className="discover-skeleton"/></div>}
        {status==='error'&&<div role="alert" className="ox-explore-state">
          <p>{t(scope.q?'discover.loadError':'discover.popularError')}</p>
          {scope.q?<button type="button" onClick={()=>setRetryToken(n=>n+1)} className={SECONDARY} data-track="ui.1fbc0342b4.8"><RefreshCw size={16} aria-hidden="true"/>{t('common.retry')}</button>
          :<button type="button" onClick={()=>setRetryToken(n=>n+1)} className={SECONDARY} data-track="ui.1fbc0342b4.7"><RefreshCw size={16} aria-hidden="true"/>{t('common.retry')}</button>}
        </div>}
        {status==='ready'&&scope.q&&expandedTerms.length>0&&<div className="discover-expanded"><span>{t('discover.expandedTerms')}</span>{expandedTerms.map(term=><span key={term} className="discover-badge">{term}</span>)}</div>}
        {status==='ready'&&visibleRows.length===0&&<div className="ox-explore-state discover-empty">
          <Search size={32} aria-hidden="true"/>
          <h3>{t(scope.q?'discover.noResults':scope.type==='product'?'discover.productPopularEmpty':'discover.popularEmpty')}</h3>
          <p>{t(scope.q?'discover.emptyHint':scope.type==='product'?'discover.productSearchHint':'discover.browseHint')}</p>
          {canWiden&&<button type="button" onClick={widen} className={SECONDARY} data-track="ui.1fbc0342b4.3">{t('discover.widenRadius',{next:widened})}</button>}
          {shortcuts}
        </div>}
        {status==='ready'&&visibleRows.length>0&&<>
          <MapPanel rows={visibleRows} scope={scope}/>
          <ul className="discover-card-grid">
            {visibleRows.map(row=><li key={`${row.type}:${row.id}`}><ListingCard row={row} terms={highlightTerms} canShowRelated={canShowRelated} isAdmin={isAdmin} hasSearchGeo={Boolean(scope.coordinates)}/></li>)}
          </ul>
          {appendError&&<div role="alert" className="discover-inline-error">{t('discover.moreFailed')}</div>}

          {canWiden&&<button type="button" onClick={widen} className={`${SECONDARY} discover-more`} data-track="ui.1fbc0342b4.5">{t('discover.widenRadius',{next:widened})}</button>}
          {!scope.q&&shortcuts}
        </>}
        {status==='ready'&&hasMore&&<button type="button" disabled={appending} onClick={()=>load(offset+PAGE_LIMIT,true)} className={`${SECONDARY} discover-more`} data-track="ui.1fbc0342b4.6">{t(appending?'common.loading':appendError?'common.retry':'discover.loadMore')}</button>}
        {scope.q&&pageMatches.length>0&&<section className="ox-explore-panel discover-pages">
          <h2 className="ox-explore-section-title">{t('discover.pagesActions')}</h2>
          <ul>{pageMatches.map(entry=><li key={entry.id}><Link to={entry.path}><Search size={18} aria-hidden="true"/><strong>{entry.label}</strong><ChevronRight className="discover-directional" size={18} aria-hidden="true"/></Link></li>)}</ul>
        </section>}
      </section>
      <AlertPanel user={user} scope={scope} searchParams={searchParams}/>
    </div>
  </>;
}

export default function DiscoverPage(){
  const {t}=useTranslation();
  const {user,initialized}=useAuth();
  const projection=useAccessProjection(user);
  const featureAccess=useFeatureAccess();
  const [searchParams,setSearchParams]=useSearchParams();
  const [hiddenRevision,setHiddenRevision]=useState(0);
  const [rerun,setRerun]=useState(0);
  useEffect(()=>subscribeHiddenPagePatterns(()=>setHiddenRevision(value=>value+1)),[]);
  const text=searchParams.toString();
  const scope=useMemo(()=>readDiscoverScope(new URLSearchParams(text)),[text]);
  const isAdmin=isAdminRole(user?.role);
  // The exact authenticated audience/preview and URL own result and alert
  // state. Remounting prevents even one frame of old-scope rows/buttons.
  const accessKey=JSON.stringify([user?.id??null,user?.role??null,currentAuthEpoch(),featureAccess?.previewAs??null,featureAccess?.loading??null,Boolean(featureAccess?.error),
    Object.entries(featureAccess?.sectors||{}).map(([k,v])=>[k,v?.allowed,v?.visible]),hiddenRevision]);
  const apply=useCallback(next=>{
    const params=new URLSearchParams(text);
    for(const key of ['q','radius','type','lat','lng','city','state','location'])params.delete(key);
    for(const [key,value] of discoverScopeParams(next))params.set(key,value);
    if(params.toString()===text)setRerun(value=>value+1);
    else setSearchParams(params);
  },[setSearchParams,text]);
  return <PageShell>
    <PageMeta title={t('discover.metaTitle')} description={t('discover.metaDesc')} noIndex/>
    <div className="ox-explore-container discover-experience">
      <SearchWorkspace key={JSON.stringify([user?.id??null,currentAuthEpoch(),text])} scope={scope} onApply={apply}/>
      {initialized===false?<p role="status">{t('common.loading')}</p>:<SearchResults key={`${accessKey}:${text}:${rerun}`} scope={scope} user={user} featureAccess={featureAccess} projection={projection} isAdmin={isAdmin} hiddenRevision={hiddenRevision} searchParams={searchParams} onApply={apply}/>}
    </div>
  </PageShell>;
}
