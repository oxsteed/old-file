/**
 * ToolRentalsBrowse
 *
 * Customer-facing browse/search page for OxSteed tool rentals.
 * Route: /tool-rentals
 *
 * Layout mirrors the Helper Discovery page (`/helpers`):
 *   - Hero with eyebrow + title + search + popular categories
 *   - Tile grid (browse-by-category)
 *   - Sub-type chip strip (shown when a tile is selected)
 *   - Mobile sticky filter bar (drawer-triggered)
 *   - Desktop sidebar FilterPanel + results column
 *   - Sort controls + active filter tags + card grid
 *   - Empty state with adjacent-category recovery suggestions
 *   - Card skeletons during initial load
 *   - Mobile filter drawer (slide-up)
 *
 *   Available in EN / ES / FR / HT via the `toolRentalsDir.*` namespace.
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Link, useNavigate, useParams, useSearchParams, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { SlidersHorizontal, X, ChevronDown, Sparkles, Wrench } from 'lucide-react';
import toast from 'react-hot-toast';
import api from '../api/axios';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import PageMeta from '../components/PageMeta';

import SearchBar from '../components/toolDirectory/SearchBar';
import SaveSearchButton from '../components/SaveSearchButton';
import FilterPanel from '../components/toolDirectory/FilterPanel';
import SortControls from '../components/toolDirectory/SortControls';
import ActiveFilterTags from '../components/toolDirectory/ActiveFilterTags';
import EmptyState from '../components/toolDirectory/EmptyState';
import ToolDirectoryCard from '../components/toolDirectory/ToolDirectoryCard';
import ToolCompareModal from '../components/toolDirectory/ToolCompareModal';
import ToolDetailModal from '../components/ToolDetailModal';

import {
  TOOL_TILES, TOOL_CATEGORIES, TOOL_SORT_OPTIONS,
  DEFAULT_TOOL_FILTERS,
  TOOL_COMPARE_MAX,
  countActiveToolFilters,
} from '../types/toolDirectory';
import { getToolTilesTranslated } from '../utils/toolRentalsTaxonomy';
import { getPublicSiteUrl } from '../utils/seoDescription';
import { toolRentalsApi } from '../api/toolRentals';
import './ToolRentalsBrowse.css';
import '../styles/ExploreExperience.css';
import '../styles/ExploreDirectory.css';
import '../styles/ExploreTools.css';
import DirectoryDrawer from '../components/explore/DirectoryDrawer';
import useToolDialog from '../components/toolDirectory/useToolDialog';
import useDirectoryPages from '../components/explore/useDirectoryPages';
import useAuth from '../hooks/useAuth';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { readNavigationState,saveNavigationState } from '../utils/navigationMemory';

const PAGE_SIZE = 30;

// ── Card skeleton ─────────────────────────────────────────────────────────────
const CardSkeleton = () => (
  <div className="bg-surf-gray-900 border border-line-gray-800 rounded-2xl overflow-hidden animate-pulse">
    <div className="h-40 bg-surf-gray-800" />
    <div className="px-4 pt-3 pb-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 space-y-2">
          <div className="h-4 bg-surf-gray-800 rounded w-3/4" />
          <div className="h-3 bg-surf-gray-800 rounded w-1/2" />
        </div>
        <div className="w-16 h-7 bg-surf-gray-800 rounded" />
      </div>
      <div className="flex gap-1.5">
        <div className="h-5 bg-surf-gray-800 rounded-full w-16" />
        <div className="h-5 bg-surf-gray-800 rounded-full w-20" />
      </div>
      <div className="h-3 bg-surf-gray-800 rounded w-full" />
      <div className="h-3 bg-surf-gray-800 rounded w-5/6" />
      <div className="flex gap-2 mt-2">
        <div className="h-8 bg-surf-gray-800 rounded-xl flex-1" />
        <div className="h-8 bg-surf-gray-800 rounded-xl flex-[2]" />
      </div>
    </div>
  </div>
);

// ── Mobile filter drawer ──────────────────────────────────────────────────────
// ── Tile grid ────────────────────────────────────────────────────────────────
const ToolTileGrid = ({ tiles, selectedId, onSelect }) => {
  const { t } = useTranslation();
  const [expanded,setExpanded]=useState(false);
  return (
    <section className="ox-directory-categories bg-surf-gray-900 border-b border-line-gray-800" aria-label={t('toolRentalsDir.browseByCategory')}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-widest mb-4">
          {t('toolRentalsDir.browseByCategory')}
        </p>
        <button type="button" className="ox-directory-category-toggle ox-explore-action ox-explore-action--secondary" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)} data-track="ui.654f39ee89.12">{t('toolRentalsDir.browseByCategory')} <ChevronDown size={16} aria-hidden="true"/></button>
        <div className={"ox-directory-tiles grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2 "+(expanded?"ox-directory-tiles-expanded":"")}>
          {tiles.map((tile) => {
            const active = selectedId === tile.id;
            return (
              <button
                key={tile.id}
                onClick={() => onSelect(active ? null : tile.id)}
                aria-pressed={active}
                title={tile.desc}
                className={`flex flex-col items-center gap-1.5 px-2 py-3 rounded-xl border text-center transition-all ${
                  active
                    ? 'bg-brand-500/20 border-brand-500 text-fg-brand shadow-sm shadow-brand-500/20'
                    : 'bg-surf-gray-800/60 border-line-gray-700 text-fg-gray-muted hover:bg-surf-gray-800 hover:border-line-gray-600 hover:text-fg-gray-strong'
                }`} data-track="ui.654f39ee89.3"
              >
                <span className="text-xl leading-none" aria-hidden="true">{tile.icon}</span>
                <span className="text-xs font-medium leading-tight">{tile.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
};

// ── Sub-type chips strip ─────────────────────────────────────────────────────
const SubTypeStrip = ({ tile, selectedSubTypes, onToggleSubType, onClearTile }) => {
  const { t } = useTranslation();
  const rawTile = TOOL_TILES.find((tt) => tt.id === tile.id);
  const englishSubTypes = rawTile?.subTypes ?? [];
  return (
    <div className="bg-surf-gray-950 border-b border-line-gray-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-center gap-3 flex-wrap">
        <span className="text-xs font-semibold text-fg-brand-muted whitespace-nowrap flex items-center gap-1.5">
          <span aria-hidden="true">{tile.icon}</span>
          {tile.label}
        </span>
        <span className="text-gray-700 text-xs" aria-hidden="true">-</span>
        <p className="text-xs text-fg-gray-muted">{t('toolRentalsDir.filterByType')}</p>
        <div className="flex flex-wrap gap-2">
          {englishSubTypes.map((stEn, idx) => {
            const displayLabel = tile.subTypes[idx] ?? stEn;
            const active = selectedSubTypes.includes(stEn);
            return (
              <button
                key={stEn}
                onClick={() => onToggleSubType(stEn)}
                aria-pressed={active}
                className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                  active
                    ? 'bg-solid-brand border-brand-500 text-on-solid'
                    : 'bg-surf-gray-800 border-line-gray-700 text-fg-gray-muted hover:border-gray-500 hover:text-fg-gray-strong'
                }`} data-track="ui.654f39ee89.4"
              >
                {displayLabel}
              </button>
            );
          })}
        </div>
        <button
          onClick={onClearTile}
          className="ml-auto text-xs text-fg-gray hover:text-fg-gray-muted flex items-center gap-1 transition-colors whitespace-nowrap"
          aria-label={t('toolRentalsDir.clearFilter')} data-track="ui.654f39ee89.5"
        >
          <X className="w-3 h-3" aria-hidden="true" />
          {t('toolRentalsDir.clearFilter')}
        </button>
      </div>
    </div>
  );
};

// ── Hero ────────────────────────────────────────────────────────────────────
const DirectoryHero = ({ searchValue, onSearch, onCategory,onTile, categoryChips, suggestTiles, filters }) => {
  const { t } = useTranslation();
  return (
    <div className="ox-explore-hero ox-directory-hero relative bg-surf-gray-900">
      {/* BG texture */}
      <div className="absolute inset-0 opacity-5" aria-hidden="true">
        <svg width="100%" height="100%">
          <defs>
            <pattern id="tools-hero-dots" width="32" height="32" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1.5" fill="white" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#tools-hero-dots)" />
        </svg>
      </div>
      <div className="absolute inset-y-0 left-0 w-1 bg-brand-500" aria-hidden="true" />

      <div className="ox-directory-hero-content relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
          <div className="max-w-2xl">
            <div className="flex items-center gap-2 mb-3">
              <Sparkles className="w-4 h-4 text-fg-brand-muted" aria-hidden="true" />
              <span className="text-xs font-semibold text-fg-brand-muted uppercase tracking-widest">
                {t('toolRentalsDir.heroEyebrow')}
              </span>
            </div>
            <h1 className="ox-explore-title ox-directory-title text-3xl sm:text-4xl font-bold text-fg-white leading-tight">
              {t('toolRentalsDir.heroTitle')}
            </h1>
            <p className="ox-explore-subtitle ox-directory-subtitle text-fg-gray-muted mt-2 text-base leading-relaxed">
              {t('toolRentalsDir.heroSubtitle')}
            </p>

            <div className="mt-6">
              <SearchBar
                value={searchValue}
                onChange={onSearch}
                onTile={onTile}
                onCategory={onCategory}
                placeholder={t('toolRentalsDir.heroSearchPlaceholder')}
                tiles={suggestTiles}
                categories={categoryChips}
              />
            </div>

            <div className="mt-3">
              <SaveSearchButton
                searchType="tool"
                query={searchValue}
                filters={filters}
                dark
              />
            </div>

          </div>

          {/* List Your Tool CTA */}
          <div className="lg:flex-shrink-0">
            <Link
              to="/profile/tool-rentals"
              className="ox-explore-action ox-explore-action--secondary inline-flex items-center gap-2"
            >
              <Wrench className="w-4 h-4" aria-hidden="true" />
              {t('toolRentalsDir.listYourTool')}
            </Link>
            <p className="text-xs text-fg-gray-muted mt-2 max-w-[200px]">
              {t('toolRentalsDir.listYourToolSubtitle')}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

// ── URL → initial state ──────────────────────────────────────────────────────
function getInitialState() {
  const params = new URLSearchParams(window.location.search);
  const filters = { ...DEFAULT_TOOL_FILTERS };
  let tileId = null;

  const categoryParam = params.get('category');
  if (categoryParam) {
    const tile = TOOL_TILES.find((t) => t.id === categoryParam);
    if (tile) {
      tileId = tile.id;
      filters.categories = [tile.category];
    } else if(TOOL_CATEGORIES.includes(categoryParam)){
      filters.categories=[categoryParam];
    } else {
      filters.query = categoryParam.replace(/-/g, ' ');
    }
  }

  const qParam = params.get('q');
  if (qParam) filters.query = qParam;

  const cityParam = params.get('city');
  if (cityParam) filters.city = cityParam;

  const startParam = params.get('startDate');
  const endParam = params.get('endDate');
  if (startParam) filters.startDate = startParam;
  if (endParam) filters.endDate = endParam;

  const capacityMinParam = params.get('capacityMin');
  if (capacityMinParam !== null && Number.isFinite(Number(capacityMinParam))) {
    filters.capacityMin = Number(capacityMinParam);
  }
  const capacityUnitParam = params.get('capacityUnit');
  if (capacityUnitParam) filters.capacityUnit = capacityUnitParam;
  const weightMaxParam = params.get('weightMax');
  if (weightMaxParam !== null && Number.isFinite(Number(weightMaxParam))) filters.weightMax = Number(weightMaxParam);
  const lengthMaxParam = params.get('lengthMax');
  if (lengthMaxParam !== null && Number.isFinite(Number(lengthMaxParam))) filters.lengthMax = Number(lengthMaxParam);
  const widthMaxParam = params.get('widthMax');
  if (widthMaxParam !== null && Number.isFinite(Number(widthMaxParam))) filters.widthMax = Number(widthMaxParam);
  const heightMaxParam = params.get('heightMax');
  if (heightMaxParam !== null && Number.isFinite(Number(heightMaxParam))) filters.heightMax = Number(heightMaxParam);
  const radiusParam = params.get('radius');
  if (radiusParam !== null && Number.isFinite(Number(radiusParam))) filters.radius = Number(radiusParam);
  const latParam = params.get('lat');
  if (latParam !== null && latParam.trim()!=='' && Number.isFinite(Number(latParam)) && Math.abs(Number(latParam))<=90) filters.lat = Number(latParam);
  const lngParam = params.get('lng');
  if (lngParam !== null && lngParam.trim()!=='' && Number.isFinite(Number(lngParam)) && Math.abs(Number(lngParam))<=180) filters.lng = Number(lngParam);

  if(filters.lat==null||filters.lng==null||filters.radius==null||filters.radius<=0||filters.radius>500){filters.lat=null;filters.lng=null;filters.radius=null;}
  if (params.get('availableNow') === 'true') filters.availableNow = true;
  if (params.get('delivery') === 'true') filters.deliveryAvailable = true;

  return { filters, tileId };
}

// G11R-A8: conditions, delivery and deposit are server filters now
// (browse ?conditions=&deliveryAvailable=&requiresDeposit=), like
// sub-types before them, so matches below the loaded page are not
// hidden and counts are honest. No client-side re-filtering remains.

function DetailReadDialog({failed,onRetry,onClose}){
  const {t}=useTranslation();const panel=useRef(null);const viewport=useToolDialog(true,onClose,panel);
  return <div className="tool-modal-overlay ox-tools-dialog" style={viewport||undefined} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div ref={panel} tabIndex={-1} className="ox-tools-detail-state ox-explore-panel" role="dialog" aria-modal="true" aria-label={t('toolRentalsDir.toolDetails')}>
      {failed?<><p role="alert">{t('toolRentalsDir.detailUnavailable')}</p><button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={onRetry} data-track="ui.654f39ee89.13">{t('common.retry')}</button></>:<p role="status">{t('common.loading')}</p>}
      <button type="button" className="ox-explore-action ox-explore-action--secondary" onClick={onClose} data-track="ui.654f39ee89.14">{t('common.close')}</button>
    </div>
  </div>;
}

// ── Main page ───────────────────────────────────────────────────────────────
const ToolRentalsBrowse = () => {
  const {user}=useAuth();
  return <ToolDirectory key={JSON.stringify([user?.id,currentAuthEpoch()])} actor={user?.id||'guest'}/>;
};
const ToolDirectory = ({actor}) => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { toolId: routeToolId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();

  const {search:locationSearch}=useLocation();
  const epoch=useRef(currentAuthEpoch()).current;
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;}},[]);
  const isCurrent=useCallback(()=>alive.current&&isCurrentAuthEpoch(epoch),[epoch]);
  const [savedList]=useState(()=>{const row=readNavigationState('tools');return row && (!window.location.search || window.location.search===row.search) ? row:null;});
  const [{filters:_initFilters,tileId:_initTileId}]=useState(()=>{const defaults=getInitialState();if(!savedList)return defaults;const prior={...defaults.filters,...savedList.filters};if(!savedList.rangeV2&&prior.priceRange?.[1]===9999)prior.priceRange=[prior.priceRange[0],null];prior.categories=prior.categories.slice(0,1);return {filters:prior,tileId:savedList.tileId};});
  const [filters,setFilters]=useState(_initFilters);
  const [sort,setSort]=useState(TOOL_SORT_OPTIONS.includes(savedList?.sort)?savedList.sort:'newest');
  const [drawerOpen,setDrawerOpen]=useState(false);
  const [selectedTileId,setSelectedTileId]=useState(_initTileId);
  const [detail,setDetail]=useState(null);
  const [detailRetry,setDetailRetry]=useState(0);
  const requestedTool=routeToolId||searchParams.get('openTool')||null;
  const selectedTool=detail?.id===requestedTool&&detail.state==='ready'?detail.tool:null;
  const isModalOpen=Boolean(selectedTool);

  // 565: compare selection (up to TOOL_COMPARE_MAX), persisted so a
  // refresh keeps the selection.
  const [compareIds, setCompareIds] = useState(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('toolRentals.compare:'+actor) || '[]');
      return Array.isArray(parsed)
        ? parsed.filter((n) => Number.isInteger(n)).slice(0, TOOL_COMPARE_MAX)
        : [];
    } catch {
      return [];
    }
  });
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareTools, setCompareTools] = useState([]);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError,setCompareError]=useState(false);
  const compareSequence=useRef(0);

  useEffect(() => {
    try {
      localStorage.setItem('toolRentals.compare:'+actor, JSON.stringify(compareIds));
    } catch {
      /* storage unavailable: selection lives for this visit only */
    }
  }, [compareIds,actor]);

  const toggleCompare = useCallback((tool) => {
    setCompareIds((prev) => {
      if (prev.includes(tool.id)) return prev.filter((id) => id !== tool.id);
      if (prev.length >= TOOL_COMPARE_MAX) {
        toast.error(t('toolRentalsDir.compareLimit'));
        return prev;
      }
      return [...prev, tool.id];
    });
  }, [t]);

  const openCompare = useCallback(async () => {
    const sequence=++compareSequence.current;
    setCompareOpen(true);setCompareLoading(true);setCompareError(false);setCompareTools([]);
    try {
      // Always fetch all selected IDs against current public visibility.
      const fetched=await toolRentalsApi.browseTools({ids:compareIds.join(',')});
      if(!isCurrent()||sequence!==compareSequence.current)return;
      const ordered=compareIds.map(id=>fetched.find(x=>String(x.id)===String(id))).filter(Boolean);
      if(ordered.length!==compareIds.length){setCompareIds(ordered.map(x=>x.id));toast.error(t('toolRentalsDir.compareNotAvailable'));}
      setCompareTools(ordered);
    }catch{
      if(isCurrent()&&sequence===compareSequence.current)setCompareError(true);
    }finally{if(isCurrent()&&sequence===compareSequence.current)setCompareLoading(false);}
  },[compareIds,t,isCurrent]);
  const closeCompare=useCallback(()=>{compareSequence.current++;setCompareOpen(false);},[]);
  const invoiceId=searchParams.get('rentalInvoiceId');
  useEffect(()=>{
    if(!invoiceId)return;
    let active=true;
    api.get('/tool-rentals/invoices/'+encodeURIComponent(invoiceId)).then(({data})=>{
      if(active&&isCurrent())toast.success(t('toolRentals.invoiceDeepLink',{number:data?.invoice_number||invoiceId}));
    }).catch(()=>{if(active&&isCurrent())toast.error(t('toolRentals.invoiceDeepLinkMissing'));})
    .finally(()=>{if(active&&isCurrent())setSearchParams(previous=>{const next=new URLSearchParams(previous);next.delete('rentalInvoiceId');return next;},{replace:true});});
    return()=>{active=false;};
  },[invoiceId,isCurrent,setSearchParams,t]);

  const invalidDate=Boolean((filters.startDate||filters.endDate)&&(!filters.startDate||!filters.endDate||filters.endDate<=filters.startDate||filters.startDate<new Date().toISOString().slice(0,10)));
  const invalidCapacity=filters.capacityMin!==null&&!filters.capacityUnit;
  const invalidPrice=filters.priceRange&&(filters.priceRange.some(v=>v!==null&&(!Number.isFinite(v)||v<0))||(filters.priceRange[0]!==null&&filters.priceRange[1]!==null&&filters.priceRange[1]<filters.priceRange[0]));
  const invalidLocation=Boolean((filters.radius!==null||filters.lat!==null||filters.lng!==null)&&(!(Number.isFinite(filters.lat)&&Math.abs(filters.lat)<=90&&Number.isFinite(filters.lng)&&Math.abs(filters.lng)<=180&&Number.isFinite(filters.radius)&&filters.radius>0&&filters.radius<=500)));
  const invalidFilters=invalidDate||invalidCapacity||Boolean(invalidPrice)||invalidLocation;
  const scope=JSON.stringify([filters,sort,actor,epoch]);
  const request=useCallback(async(page)=>{
    if(invalidFilters)return {rows:[],limit:PAGE_SIZE,total:null,hasMore:false};
    const f=filters,s=sort,offset=(page-1)*PAGE_SIZE;
      const hasLocation = f.lat !== null && f.lng !== null && f.radius !== null;
      const params = {
        // 564: a distance sort needs a location; without one, fall back to
        // newest instead of sending a sort the server 400s.
        sort: s === 'distance' && !hasLocation ? 'newest' : s,
        limit: PAGE_SIZE,
        offset,
        name: f.query || undefined,
        city: f.city || undefined,
        category: f.categories[0] || undefined,
        priceMin: f.priceRange?.[0] ?? undefined,
        priceMax: f.priceRange?.[1] ?? undefined,
        currency: f.priceRange ? f.priceCurrency : undefined,
        // G11-A18: sub-types are matched server-side (browse ?subTypes=)
        // so a match below the loaded page is not hidden. The client
        // filter no longer re-checks them.
        subTypes: f.subTypes.length ? f.subTypes.join(',') : undefined,
        conditions: f.conditions.length ? f.conditions.join(',') : undefined,
        availableNow: f.availableNow ? true : undefined,
        deliveryAvailable: f.deliveryAvailable ? true : undefined,
        requiresDeposit: f.requiresDeposit !== null ? f.requiresDeposit : undefined,
        // 562: only send a complete, valid range; a half-filled or
        // inverted range is ignored client-side (the server 400s it too).
        startDate: f.startDate && f.endDate && f.endDate > f.startDate ? f.startDate : undefined,
        endDate: f.startDate && f.endDate && f.endDate > f.startDate ? f.endDate : undefined,
        // 563: a minimum capacity needs its unit to mean anything; without
        // the unit the server 400s, so only send a complete pair.
        capacityMin: f.capacityMin !== null && f.capacityUnit ? f.capacityMin : undefined,
        capacityUnit: f.capacityUnit || undefined,
        weightMax: f.weightMax !== null ? f.weightMax : undefined,
        lengthMax: f.lengthMax !== null ? f.lengthMax : undefined,
        widthMax: f.widthMax !== null ? f.widthMax : undefined,
        heightMax: f.heightMax !== null ? f.heightMax : undefined,
        // 564: the radius is only sent together with a location; the
        // server 400s a partial distance filter.
        radius: hasLocation ? f.radius : undefined,
        lat: hasLocation ? f.lat : undefined,
        lng: hasLocation ? f.lng : undefined,
      };
    const fetched=await toolRentalsApi.browseTools(params);
    return {rows:fetched,limit:PAGE_SIZE,total:null,hasMore:fetched.length===PAGE_SIZE};
  },[filters,sort,invalidFilters]);
  const directory=useDirectoryPages(scope,request,Math.min(5,Math.max(1,savedList?.page||1)));
  const {rows:tools,page,state:loadState,hasMore}=directory;
  useEffect(()=>{saveNavigationState('tools',{filters,sort,page,rangeV2:true,tileId:selectedTileId,search:locationSearch});},[filters,sort,page,selectedTileId,locationSearch]);

  // All listing details, including a card click, pass the same currently
  // authorized public-detail read (browse does not return overdue status).
  useEffect(()=>{
    if(!requestedTool){setDetail(null);return;}
    const id=String(requestedTool);
    if(!/^\d+$/.test(id)||!Number.isSafeInteger(Number(id))||Number(id)<1){setDetail({id:requestedTool,state:'error'});return;}
    let active=true;setDetail({id:requestedTool,state:'loading'});
    toolRentalsApi.getPublicTool(Number(id)).then(tool=>{
      if(!active||!isCurrent())return;
      if(!tool||String(tool.id)!==String(Number(id))){setDetail({id:requestedTool,state:'error'});return;}
      setDetail({id:requestedTool,state:'ready',tool});
    }).catch(()=>{if(active&&isCurrent())setDetail({id:requestedTool,state:'error'});});
    return()=>{active=false;};
  },[requestedTool,detailRetry,isCurrent]);

  const updateFilters = useCallback((partial) => {
    setFilters(prev=>({...prev,...partial,...(partial.categories!==undefined && !partial.categories.includes(prev.categories[0])?{subTypes:[]}: {})}));
    if(partial.categories!==undefined)setSelectedTileId(id=>TOOL_TILES.find(x=>x.id===id)?.category===partial.categories[0]?id:null);
    if(partial.lat===null||partial.lng===null||partial.radius===null)setSort(prev=>prev==='distance'?'newest':prev);
  }, []);

  const resetFilters = useCallback(() => {
    setFilters(DEFAULT_TOOL_FILTERS);
    setSelectedTileId(null);setSort('newest');
  }, []);

  const handleTileSelect = useCallback((tileId) => {
    if (!tileId) {
      setSelectedTileId(null);
      setFilters((f) => ({ ...f, categories: [], subTypes: [] }));
      return;
    }
    const tile = TOOL_TILES.find((t) => t.id === tileId);
    if (!tile) return;
    setSelectedTileId(tileId);
    setFilters((f) => ({ ...f, categories: [tile.category], subTypes: [] }));
  }, []);

  const handleSubTypeToggle = useCallback((subType) => {
    setFilters((f) => {
      const next = f.subTypes.includes(subType)
        ? f.subTypes.filter((s) => s !== subType)
        : [...f.subTypes, subType];
      return { ...f, subTypes: next };
    });
  }, []);

  const translatedTiles = useMemo(() => getToolTilesTranslated(t), [t, i18n.language]);

  const categoryHeroChips = useMemo(
    () => TOOL_TILES.slice(0, 8).map((tile) => ({
      key: tile.category,
      label: translatedTiles.find((tt) => tt.id === tile.id)?.label ?? tile.label,
    })),
    [translatedTiles],
  );

  const selectedTile = selectedTileId
    ? translatedTiles.find((tt) => tt.id === selectedTileId) ?? null
    : null;
  const boostedCategory = selectedTile?.category;

  const displayed=tools;
  const totalShown=displayed.length;
  const activeFilterCount=countActiveToolFilters(filters);
  const handleShowMore=directory.showMore;
  const detailTrigger=useRef(null);
  const handleViewDetails=useCallback(tool=>{
    detailTrigger.current=document.activeElement;
    const next=new URLSearchParams(searchParams);next.set('openTool',String(tool.id));
    navigate({pathname:'/tool-rentals',search:next.toString()},{replace:false});
  },[navigate,searchParams]);
  const handleCloseModal=useCallback(()=>{
    const next=new URLSearchParams(searchParams);next.delete('openTool');
    navigate({pathname:'/tool-rentals',search:next.toString()},{replace:true});
    const trigger=detailTrigger.current;requestAnimationFrame(()=>{if(trigger?.isConnected)trigger.focus();else document.querySelector('#tools-search')?.focus();});
  },[navigate,searchParams]);
  useEffect(()=>{
    const next=new URLSearchParams(searchParams);
    const fields={q:filters.query,category:selectedTileId||filters.categories[0],city:filters.city,startDate:filters.startDate,endDate:filters.endDate,capacityMin:filters.capacityMin,capacityUnit:filters.capacityUnit,weightMax:filters.weightMax,lengthMax:filters.lengthMax,widthMax:filters.widthMax,heightMax:filters.heightMax,lat:filters.lat,lng:filters.lng,radius:filters.radius,availableNow:filters.availableNow?'true':null,delivery:filters.deliveryAvailable?'true':null};
    Object.entries(fields).forEach(([key,value])=>{if(value===null||value===undefined||value==='')next.delete(key);else next.set(key,String(value));});
    if(next.toString()!==searchParams.toString())setSearchParams(next,{replace:true});
  },[filters,selectedTileId,searchParams,setSearchParams]);

  const handleMessageOwner = useCallback((userId) => {
    handleCloseModal();
    navigate(`/messages?userId=${userId}`);
  }, [handleCloseModal, navigate]);

  const handleViewProfile = useCallback((userId) => {
    handleCloseModal();
    navigate(`/helpers/${userId}`);
  }, [handleCloseModal, navigate]);

  const toolPublicUrl = routeToolId
    ? `${getPublicSiteUrl()}/tool-rentals/${routeToolId}`
    : `${getPublicSiteUrl()}/tool-rentals`;
  const toolMetaDescription = selectedTool?.description
    || (selectedTool
      ? t('toolRentalsDir.metaDescription')
      : t('toolRentalsDir.metaDescription'));

  return (
    <div className="min-h-screen bg-surf-gray-950 text-fg-white">
      <PageMeta
        title={selectedTool && routeToolId ? `${selectedTool.name} | OxSteed Tool Rentals` : t('toolRentalsDir.heroTitle')}
        description={toolMetaDescription}
        url={toolPublicUrl}
        noIndex={!routeToolId || Boolean(routeToolId && !selectedTool)}
      />
      <Navbar />

      <div className="ox-directory ox-tools-directory ox-explore-container">
      {/* Hero */}
      <DirectoryHero
        searchValue={filters.query}
        onSearch={(q) => updateFilters({ query: q })}
        onTile={handleTileSelect}
        onCategory={category=>{setSelectedTileId(null);updateFilters({categories:[category],subTypes:[]});}}
        categoryChips={categoryHeroChips}
        suggestTiles={translatedTiles}
        filters={filters}
      />

      {/* Tile grid */}
      <ToolTileGrid tiles={translatedTiles} selectedId={selectedTileId} onSelect={handleTileSelect} />

      {/* Sub-type strip */}
      {selectedTile && (
        <SubTypeStrip
          tile={selectedTile}
          selectedSubTypes={filters.subTypes}
          onToggleSubType={handleSubTypeToggle}
          onClearTile={() => handleTileSelect(null)}
        />
      )}

      {/* Mobile filter bar */}
      <div className="ox-directory-mobile-tools lg:hidden min-w-0 flex items-center gap-3">
        <button
          onClick={() => setDrawerOpen(true)}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-surf-gray-800 border border-line-gray-700 text-sm text-fg-gray-strong hover:bg-surf-gray-700 transition-colors"
          aria-label={
            activeFilterCount > 0
              ? t('toolRentalsDir.openFiltersAria', {
                  details: t('toolRentalsDir.openFiltersActiveDetails', { count: activeFilterCount }),
                })
              : t('toolRentalsDir.openFiltersAria', { details: '' })
          } data-track="ui.654f39ee89.7"
        >
          <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
          {t('toolRentalsDir.filters')}
          {activeFilterCount > 0 && (
            <span className="w-4 h-4 rounded-full bg-solid-brand text-on-solid text-xs flex items-center justify-center font-bold">
              {activeFilterCount}
            </span>
          )}
        </button>
        <div className="flex-1">
          <SortControls
            value={sort}
            onChange={setSort}
            resultCount={loadState==='loading'||loadState==='error'||invalidFilters?null:totalShown}
            hasGeo={filters.lat!=null&&filters.lng!=null&&filters.radius!=null}
          />
        </div>
      </div>

      {/* Page body */}
      <main
        className="ox-directory-results max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8"
        id="main-content"
      >
        <div className="flex gap-8">

          {/* ── Desktop sidebar ──────────────────────────────── */}
          <aside
            className="hidden lg:block w-72 flex-shrink-0"
            aria-label={t('toolRentalsDir.filterAsideAria')}
          >
            <div className="ox-explore-panel ox-directory-filters">
              <FilterPanel
                filters={filters}
                onChange={updateFilters}
                onReset={resetFilters}
              />
            </div>
          </aside>

          {/* ── Results column ───────────────────────────────── */}
          <div className="flex-1 min-w-0 space-y-5">

            {/* Sort + active tags - desktop */}
            <div className="ox-explore-panel ox-directory-toolbar hidden lg:flex flex-col gap-3">
              <SortControls
                value={sort}
                onChange={setSort}
                resultCount={loadState==='loading'||loadState==='error'||invalidFilters?null:totalShown}
            hasGeo={filters.lat!=null&&filters.lng!=null&&filters.radius!=null}
              />
              <ActiveFilterTags filters={filters} onChange={updateFilters} />
            </div>

            {/* Active tags - mobile */}
            <div className="lg:hidden">
              <ActiveFilterTags filters={filters} onChange={updateFilters} />
            </div>

            {/* Grid */}
            {invalidFilters ? <div className="ox-explore-state" role="status">{t('toolRentalsDir.completeFilters')}</div> : loadState === 'loading' ? (
              <div
                className="ox-directory-grid grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5"
                aria-busy="true"
                aria-label={t('toolRentalsDir.loadingToolsAria')}
              >
                {Array.from({ length: 6 }).map((_, i) => (
                  <CardSkeleton key={i} />
                ))}
              </div>
            ) : loadState === 'error' ? (
              <div className="flex flex-col items-center justify-center gap-5 py-16 px-6 text-center">
                <div className="w-16 h-16 rounded-full bg-rose-500/12 border border-rose-800/40 flex items-center justify-center">
                  <Wrench className="w-7 h-7 text-fg-rose-muted" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-lg font-semibold text-fg-white mb-1">{t('errors.generic')}</p>
                  <p className="text-sm text-fg-gray-muted max-w-sm leading-relaxed">{t('toolRentalsDir.loadError')}</p>
                </div>
                <button
                  onClick={directory.reload}
                  className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-solid-brand hover:bg-solid-brand-hover text-on-solid font-semibold text-sm transition-colors shadow shadow-brand-500/20" data-track="ui.654f39ee89.8"
                >
                  {t('common.retry')}
                </button>
                <Link
                  to="/profile/tool-rentals"
                  className="text-xs text-fg-brand-muted hover:text-fg-brand transition-colors"
                >
                  {t('toolRentalsDir.listToolCta')}
                </Link>
              </div>
            ) : displayed.length === 0 ? (
              <EmptyState
                query={filters.query}
                hasFilters={activeFilterCount > 0}
                onReset={resetFilters}
                selectedCategory={selectedTile?.category}
                translatedTiles={translatedTiles}
              />
            ) : (
              <>
                <div
                  className="ox-directory-grid grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5"
                  role="list"
                  aria-label={t('toolRentalsDir.toolsFoundAria', { count: totalShown })}
                >
                  {displayed.map((tool) => (
                    <div key={tool.id} role="listitem">
                      <ToolDirectoryCard
                        tool={tool}
                        availableTodayConfirmed={filters.availableNow&&['success','appending','append-error'].includes(loadState)}
                        onViewDetails={handleViewDetails}
                        onMessage={handleMessageOwner}
                        highlightCategory={boostedCategory}
                        compareSelected={compareIds.includes(tool.id)}
                        compareDisabled={!compareIds.includes(tool.id) && compareIds.length >= TOOL_COMPARE_MAX}
                        onToggleCompare={toggleCompare}
                      />
                    </div>
                  ))}
                </div>

                {loadState==='append-error'&&<p role="alert">{t('toolRentalsDir.loadError')}</p>}
                {/* Load more */}
                {hasMore && (
                  <div className="flex justify-center pt-4">
                    <button
                      onClick={handleShowMore}
                      disabled={loadState === 'appending'}
                      className="flex items-center gap-2 px-8 py-3 rounded-xl border border-line-gray-700 text-fg-gray hover:bg-surf-gray-800 hover:text-fg-white transition-colors text-sm font-medium disabled:opacity-85"
                      aria-label={loadState==='append-error'?t('common.retry'):t('toolRentalsDir.loadMoreToolsAria')} data-track="ui.654f39ee89.9"
                    >
                      {loadState === 'appending' ? t('common.loading') : loadState==='append-error'?t('common.retry'):t('toolRentalsDir.showMore')}
                      <ChevronDown className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                )}

                {!hasMore && totalShown > PAGE_SIZE && (
                  <p className="text-center text-xs text-fg-gray pt-2">
                    {t('toolRentalsDir.allShown', { count: totalShown })}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </main>

      </div>
      <Footer />

      {/* Mobile filter drawer */}
      <DirectoryDrawer namespace="toolRentalsDir"
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        activeCount={activeFilterCount}
      >
        <FilterPanel
          filters={filters}
          onChange={updateFilters}
          onReset={resetFilters}
        />
      </DirectoryDrawer>

      {/* Compare bar (565) */}
      {compareIds.length > 0 && (
        <div className="fixed bottom-4 inset-x-0 z-40 flex justify-center px-4 pointer-events-none">
          <div className="ox-tools-compare-bar pointer-events-auto flex items-center gap-3 bg-surf-gray-900 border border-line-gray-700 rounded-2xl shadow-2xl px-4 py-3">
            <span className="text-sm text-fg-gray-strong">
              {t('toolRentalsDir.compareBar', { count: compareIds.length })}
            </span>
            <button
              onClick={openCompare}
              disabled={compareIds.length < 2}
              className="px-4 py-2 rounded-xl bg-solid-brand hover:bg-solid-brand-hover text-on-solid text-sm font-semibold transition-colors disabled:opacity-85" data-track="ui.654f39ee89.10"
            >
              {t('toolRentalsDir.compare')}
            </button>
            <button
              onClick={() => setCompareIds([])}
              className="px-3 py-2 rounded-xl border border-line-gray-700 text-fg-gray text-sm hover:bg-surf-gray-800 transition-colors" data-track="ui.654f39ee89.11"
            >
              {t('toolRentalsDir.compareClear')}
            </button>
          </div>
        </div>
      )}

      {requestedTool&&!selectedTool&&<DetailReadDialog failed={detail?.id===requestedTool&&detail.state==='error'} onRetry={()=>setDetailRetry(n=>n+1)} onClose={handleCloseModal}/>}
      {/* Tool Detail Modal */}
      {selectedTool && (
        <ToolDetailModal
          key={selectedTool.id}
          tool={selectedTool}
          initialStart={invalidDate?undefined:filters.startDate}
          initialEnd={invalidDate?undefined:filters.endDate}
          isOpen={isModalOpen}
          onClose={handleCloseModal}
          onMessage={handleMessageOwner}
          onViewProfile={handleViewProfile}
        />
      )}

      {/* Compare modal (565) */}
      {compareOpen && (
        <ToolCompareModal
          tools={compareTools}
          loading={compareLoading}
          error={compareError}
          onRetry={openCompare}
          onClose={closeCompare}
          onRemove={(toolId) => {
            setCompareIds((prev) => prev.filter((id) => id !== toolId));
            setCompareTools((prev) => prev.filter((x) => x.id !== toolId));
          }}
          onViewDetails={(tool) => {
            closeCompare();
            handleViewDetails(tool);
          }}
        />
      )}
    </div>
  );
};

export default ToolRentalsBrowse;
