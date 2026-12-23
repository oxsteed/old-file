import { readNavigationState, saveNavigationState } from '../utils/navigationMemory';
/**
 * HelpersDirectoryPage
 *
 * Customer-facing browse/search page for discovering OxSteed helpers.
 * Route: /helpers
 *
 * Layout:
 *   Desktop (lg+) - left sidebar with FilterPanel, right 3/4 with results grid
 *   Mobile        - FilterPanel in a slide-up drawer, triggered by a sticky bar
 */

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useNavigate, useSearchParams, useLocation, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { SlidersHorizontal, X, ChevronDown, Sparkles, MapPin } from 'lucide-react';

import Navbar from '../components/Navbar';
import Footer from '../components/Footer';

import SearchBar from '../components/helperDirectory/SearchBar';
import { businessProfilePath, helperProfilePath } from '../utils/profileUrls';
import JsonLd, { buildItemList } from '../components/JsonLd';
import SaveSearchButton from '../components/SaveSearchButton';
import FilterPanel from '../components/helperDirectory/FilterPanel';
import SortControls from '../components/helperDirectory/SortControls';
import ActiveFilterTags from '../components/helperDirectory/ActiveFilterTags';
import EmptyState from '../components/helperDirectory/EmptyState';
import HelperCard from '../components/helperDirectory/HelperCard';

import type { HelperCardData, DirectoryFilters, SortOption } from '../types/helperDirectory';
import { DEFAULT_FILTERS, countActiveFilters, SKILL_TILES, CATEGORIES } from '../types/helperDirectory';
import {
  getSkillTilesTranslated,
  translateJobCategory,
} from '../utils/jobsTaxonomy';
import { getPublicSiteUrl } from '../utils/seoDescription';
import { fetchHelpers } from '../api/helpers';
import api from '../api/axios';
import toast from 'react-hot-toast';
import PageMeta from '../components/PageMeta';

const PAGE_SIZE = 9;

// ── Filter + sort engine ──────────────────────────────────────────────────────

function applyFilters(helpers: HelperCardData[], f: DirectoryFilters): HelperCardData[] {
  return helpers.filter((h) => {
    // Text search: matches business name, owner name, bio, categories, skills
    if (f.query) {
      const q = f.query.toLowerCase();
      const searchable = [
        h.businessName,
        h.ownerName,
        h.shortBio,
        ...(h.categories || []),
        ...(h.skills || []),
        ...(h.licenses || []),
        ...(Array.isArray(h.topServices) ? h.topServices.map((s) => s.name) : []),
      ]
        .join(' ')
        .toLowerCase();
      if (!searchable.includes(q)) return false;
    }

    // Category (any-of)
    if (f.categories.length > 0) {
      if (!f.categories.some((cat) => (h.categories || []).includes(cat))) return false;
    }

    // Skills (all-of - every selected skill must exist on helper)
    if (f.skills.length > 0) {
      if (!f.skills.every((sk) => (h.skills || []).includes(sk))) return false;
    }

    // Licenses (any-of)
    if (f.licenses.length > 0) {
      if (!f.licenses.some((lic) => (h.licenses || []).includes(lic as any))) return false;
    }

    // Insurance (any-of)
    if (f.insurance.length > 0) {
      if (!f.insurance.some((ins) => (h.insurance || []).includes(ins as any))) return false;
    }

    // Rating
    if (f.minRating > 0 && h.rating < f.minRating) return false;

    // Price range (against startingPrice)
    if (f.priceRange) {
      const [min, max] = f.priceRange;
      if (h.startingPrice < min || h.startingPrice > max) return false;
    }

    // Distance (mock: we don't have real geo so skip if no zip)
    // In production this is computed server-side or via haversine
    if (f.maxDistance > 0 && h.distanceMiles !== undefined) {
      if (h.distanceMiles > f.maxDistance) return false;
    }

    // Quick toggles
    if (f.availableToday && !h.availableToday) return false;
    if (f.backgroundChecked && !h.backgroundChecked) return false;
    if (f.verified && !h.verified) return false;

    return true;
  });
}

function applySort(helpers: HelperCardData[], sort: SortOption, boostedCategory?: string): HelperCardData[] {
  const copy = [...helpers];

  const baseCompare = (a: HelperCardData, b: HelperCardData): number => {
    switch (sort) {
      case 'highest_rated':   return b.rating - a.rating || b.reviewCount - a.reviewCount;
      case 'most_reviews':    return b.reviewCount - a.reviewCount;
      case 'lowest_price':    return a.startingPrice - b.startingPrice;
      case 'fastest_response':return a.responseMinutes - b.responseMinutes;
      case 'newest':          return (new Date(b.memberSince || 0).getTime() || 0) - (new Date(a.memberSince || 0).getTime() || 0);
      case 'best_match':
      default: {
        // Blend rating × log(reviews) for Wilson-score-like ranking
        const scoreA = a.rating * Math.log1p(a.reviewCount);
        const scoreB = b.rating * Math.log1p(b.reviewCount);
        return scoreB - scoreA;
      }
    }
  };

  return copy.sort((a, b) => {
    // When a skill tile is selected, exact-category matches float to the top
    if (boostedCategory) {
      const aMatch = a.categories.includes(boostedCategory) ? 0 : 1;
      const bMatch = b.categories.includes(boostedCategory) ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
    }
    return baseCompare(a, b);
  });
}

// ── Card skeleton ─────────────────────────────────────────────────────────────
const CardSkeleton: React.FC = () => (
  <div className="bg-surf-gray-900 border border-line-gray-800 rounded-2xl overflow-hidden animate-pulse">
    <div className="h-20 bg-surf-gray-800" />
    <div className="px-4 pt-2 pb-4 space-y-3">
      <div className="flex items-end justify-between -mt-6">
        <div className="w-16 h-16 rounded-2xl bg-surf-gray-700 border-4 border-line-gray-900" />
        <div className="w-20 h-6 bg-surf-gray-800 rounded" />
      </div>
      <div className="space-y-2">
        <div className="h-4 bg-surf-gray-800 rounded w-3/4" />
        <div className="h-3 bg-surf-gray-800 rounded w-1/2" />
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
const FilterDrawer: React.FC<{
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  activeCount: number;
}> = ({ open, onClose, children, activeCount }) => {
  const { t } = useTranslation();
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col" role="dialog" aria-modal="true" aria-label={t('helpersDir.filters')}>
      <div className="absolute inset-0 bg-black/70" onClick={onClose} aria-hidden="true" />
      <div className="relative mt-auto bg-surf-gray-950 rounded-t-2xl flex flex-col max-h-[90vh] shadow-2xl">
        {/* Handle */}
        <div className="flex justify-center pt-3 pb-1 flex-shrink-0">
          <div className="w-10 h-1 rounded-full bg-surf-gray-700" aria-hidden="true" />
        </div>
        {/* Drawer header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-line-gray-800 flex-shrink-0">
          <h2 className="font-semibold text-fg-white flex items-center gap-2">
            {t('helpersDir.filters')}
            {activeCount > 0 && (
              <span className="w-5 h-5 rounded-full bg-solid-brand text-on-solid text-xs flex items-center justify-center font-bold">
                {activeCount}
              </span>
            )}
          </h2>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-fg-gray-muted hover:text-fg-white hover:bg-surf-gray-800 transition-colors"
            aria-label={t('common.close')} data-track="ui.184cdf1d7c.1"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        <div className="overflow-y-auto flex-1 p-4">
          {children}
        </div>
        <div className="px-4 py-3 border-t border-line-gray-800 flex-shrink-0">
          <button
            onClick={onClose}
            className="w-full py-3 bg-solid-brand hover:bg-solid-brand-hover text-on-solid font-semibold rounded-xl transition-colors" data-track="ui.184cdf1d7c.2"
          >
            {t('helpersDir.showResults')}
          </button>
        </div>
      </div>
    </div>
  );
};

// ── Skill tile grid ───────────────────────────────────────────────────────────
const SkillTileGrid: React.FC<{
  tiles: ReturnType<typeof getSkillTilesTranslated>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}> = ({ tiles, selectedId, onSelect }) => {
  const { t } = useTranslation();
  return (
  <section className="bg-surf-gray-900 border-b border-line-gray-800" aria-label={t('helpersDir.browseBySkill')}>
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
      <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-widest mb-4">
        {t('helpersDir.browseBySkill')}
      </p>
      <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-10 gap-2">
        {tiles.map((tile) => {
          const active = selectedId === tile.id;
          return (
            <button
              key={tile.id}
              onClick={() => onSelect(active ? null : tile.id)}
              aria-pressed={active}
              title={tile.desc}
              className={`
                flex flex-col items-center gap-1.5 px-2 py-3 rounded-xl border text-center transition-all
                ${active
                  ? 'bg-brand-500/20 border-brand-500 text-fg-brand shadow-sm shadow-brand-500/20'
                  : 'bg-surf-gray-800/60 border-line-gray-700 text-fg-gray-muted hover:bg-surf-gray-800 hover:border-line-gray-600 hover:text-fg-gray-strong'
                }
              `} data-track="ui.184cdf1d7c.3"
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

// ── Sub-skill chips strip (shown when a skill tile is selected) ────────────────
const SubSkillStrip: React.FC<{
  tile: ReturnType<typeof getSkillTilesTranslated>[number];
  selectedSkills: string[];
  onToggleSkill: (skill: string) => void;
  onClearTile: () => void;
}> = ({ tile, selectedSkills, onToggleSkill, onClearTile }) => {
  const { t } = useTranslation();
  const rawTile = SKILL_TILES.find((tt) => tt.id === tile.id);
  const englishSubSkills = rawTile?.subSkills ?? [];
  return (
  <div className="bg-surf-gray-950 border-b border-line-gray-800">
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-center gap-3 flex-wrap">
      <span className="text-xs font-semibold text-fg-brand-muted whitespace-nowrap flex items-center gap-1.5">
        <span aria-hidden="true">{tile.icon}</span>
        {tile.label}
      </span>
      <span className="text-gray-700 text-xs" aria-hidden="true">-</span>
      <p className="text-xs text-fg-gray-muted">{t('helpersDir.filterByJob')}</p>
      <div className="flex flex-wrap gap-2">
        {englishSubSkills.map((skEn, idx) => {
          const displayLabel = tile.subSkills[idx] ?? skEn;
          const active = selectedSkills.includes(skEn);
          return (
            <button
              key={skEn}
              onClick={() => onToggleSkill(skEn)}
              aria-pressed={active}
              className={`
                px-2.5 py-1 rounded-full text-xs font-medium border transition-colors
                ${active
                  ? 'bg-solid-brand border-brand-500 text-on-solid'
                  : 'bg-surf-gray-800 border-line-gray-700 text-fg-gray-muted hover:border-gray-500 hover:text-fg-gray-strong'
                }
              `} data-track="ui.184cdf1d7c.4"
            >
              {displayLabel}
            </button>
          );
        })}
      </div>
      <button
        onClick={onClearTile}
        className="ml-auto text-xs text-fg-gray hover:text-fg-gray-muted flex items-center gap-1 transition-colors whitespace-nowrap"
        aria-label={t('helpersDir.clearFilter')} data-track="ui.184cdf1d7c.5"
      >
        <X className="w-3 h-3" aria-hidden="true" />
        {t('helpersDir.clearFilter')}
      </button>
    </div>
  </div>
  );
};

// ── Hero banner ───────────────────────────────────────────────────────────────
const DirectoryHero: React.FC<{
  searchValue: string;
  onSearch: (v: string) => void;
  categoryLabels: { key: string; label: string }[];
  tiles?: { id: string; label: string; icon?: React.ReactNode }[];
  entryPoint?: 'helpers' | 'direct';
  filters?: DirectoryFilters;
}> = ({
  searchValue,
  onSearch,
  categoryLabels,
  tiles,
  entryPoint = 'helpers',
  filters,
}) => {
  const { t } = useTranslation();
  const isDirect = entryPoint === 'direct';
  return (
  <div className="relative bg-surf-gray-900 border-b border-line-gray-800 overflow-hidden">
    {/* BG texture */}
    <div className="absolute inset-0 opacity-5" aria-hidden="true">
      <svg width="100%" height="100%">
        <defs>
          <pattern id="hero-dots" width="32" height="32" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1.5" fill="white" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#hero-dots)" />
      </svg>
    </div>
    <div className="absolute inset-y-0 left-0 w-1 bg-brand-500" aria-hidden="true" />

    <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14">
      <div className="max-w-2xl">
        <div className="flex items-center gap-2 mb-3">
          <Sparkles className="w-4 h-4 text-fg-brand-muted" aria-hidden="true" />
          <span className="text-xs font-semibold text-fg-brand-muted uppercase tracking-widest">
            {isDirect ? t('directCatalog.skillsDirectoryEyebrow', { defaultValue: 'OxSteed Direct' }) : t('helpersDir.heroEyebrow')}
          </span>
        </div>
        <h1 className="text-3xl sm:text-4xl font-bold text-fg-white leading-tight">
          {isDirect ? t('directCatalog.skillsDirectoryTitle', { defaultValue: 'Find the right skills and helpers' }) : t('helpersDir.heroTitle')}
        </h1>
        <p className="text-fg-gray-muted mt-2 text-base leading-relaxed">
          {isDirect ? t('directCatalog.skillsDirectorySubtitle', { defaultValue: 'Browse trusted helper skills connected to Direct work.' }) : t('helpersDir.heroSubtitle')}
        </p>

        {/* Hero search */}
        <div className="mt-6">
          <SearchBar
            value={searchValue}
            onChange={onSearch}
            placeholder={t('helpersDir.heroSearchPlaceholder')}
            tiles={tiles}
            categories={categoryLabels}
          />
        </div>

        <div className="mt-3">
          <SaveSearchButton
            searchType="helper"
            query={searchValue}
            filters={filters}
            dark
          />
        </div>

        {/* Popular categories */}
        <div className="mt-4 flex flex-wrap gap-2">
          {categoryLabels.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              onClick={() => onSearch(key)}
              className="min-h-[44px] px-3 py-1.5 bg-surf-gray-800 hover:bg-surf-gray-700 border border-line-gray-700 rounded-full text-xs text-fg-gray hover:text-fg-white transition-colors" data-track="ui.184cdf1d7c.6"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    </div>
  </div>
  );
};

// ── Derive initial filters + tile from URL params at component init time ───────
// Using window.location.search so this runs synchronously before first render,
// avoiding a double-load (one with defaults, one after reading params).
function getInitialState(): { filters: DirectoryFilters; tileId: string | null } {
  const params = new URLSearchParams(window.location.search);

  const filters = { ...DEFAULT_FILTERS };
  let tileId: string | null = null;

  const skillParam = params.get('skill');
  if (skillParam) {
    const tile = SKILL_TILES.find((t) => t.id === skillParam);
    if (tile) {
      tileId = tile.id;
      filters.categories = [tile.category];
    } else {
      // Slug doesn't match any tile (e.g. a DB-sourced skill that slipped through);
      // convert to a free-text query so the search intent is not silently dropped.
      filters.query = skillParam.replace(/-/g, ' ');
    }
  }

  const qParam = params.get('q');
  if (qParam) filters.query = qParam;

  // Written back by the shareable-URL effect below; read here so shared links
  // round-trip.
  const catsParam = params.get('categories');
  if (catsParam) {
    const cats = catsParam
      .split(',')
      .map((c) => c.trim())
      .filter((c) => (CATEGORIES as readonly string[]).includes(c));
    if (cats.length > 0) filters.categories = cats as DirectoryFilters['categories'];
  }

  const zipParam = params.get('zip');
  if (zipParam) filters.zipCode = zipParam.trim().slice(0, 12);
  const locationParam = params.get('location');
  if (locationParam) filters.locationText = locationParam.trim().slice(0, 120);

  const latParam  = params.get('lat');
  const lngParam  = params.get('lng');
  const radParam  = params.get('radius');
  if (latParam && lngParam) {
    const lat = parseFloat(latParam);
    const lng = parseFloat(lngParam);
    if (!isNaN(lat) && !isNaN(lng) && !(lat === 0 && lng === 0)) {
      filters.lat = lat;
      filters.lng = lng;
    }
  }
  if (radParam) {
    const r = parseFloat(radParam);
    if (!isNaN(r) && r > 0) filters.maxDistance = r;
  }

  if (params.get('availableToday') === 'true') filters.availableToday = true;

  // ── requiredSkillIds from job ──
  const skillIdsParam = params.get('requiredSkillIds');
  if (skillIdsParam) {
    const ids = skillIdsParam.split(',').map(id => parseInt(id, 10)).filter(Number.isInteger);
    filters.requiredSkillIds = ids;
  }

  return { filters, tileId };
}

// ── Merge businesses into helpers grid at fixed positions ─────────────────────
// Businesses are inserted at every 4th slot (positions 3, 7, 11…) so they
// appear naturally mixed alongside individual helpers on page 1.
function mergeGridItems(
  helpers: HelperCardData[],
  businesses: HelperCardData[],
): HelperCardData[] {
  if (businesses.length === 0) return helpers;
  const result = [...helpers];
  businesses.forEach((biz, i) => {
    const insertAt = Math.min(3 + i * 4, result.length);
    result.splice(insertAt, 0, biz);
  });
  return result;
}

// ── Main page ─────────────────────────────────────────────────────────────────
const HelpersDirectoryPage: React.FC<{ entryPoint?: 'helpers' | 'direct' }> = ({ entryPoint = 'helpers' }) => {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [, setSearchParams] = useSearchParams();
  const { search: rememberedSearch } = useLocation();
  // Parse URL params exactly once - destructure for both derived states.
  const [savedList] = useState(() => {const saved=readNavigationState('helpers:'+entryPoint);return saved && (!window.location.search || window.location.search===saved.search) ? saved : null;});
  const [{ filters: _initFilters, tileId: _initTileId }] = useState(() => {const defaults=getInitialState();return savedList && (!window.location.search || window.location.search===savedList.search) ? {filters:{...defaults.filters,...savedList.filters},tileId:savedList.tileId} : defaults;});
  const [filters, setFilters]           = useState<DirectoryFilters>(_initFilters);
  const [sort, setSort]                 = useState<SortOption>(savedList?.sort || 'best_match');
  const [helpers, setHelpers]           = useState<HelperCardData[]>([]);
  const [businesses, setBusinesses]     = useState<HelperCardData[]>([]);
  const [total, setTotal]               = useState(0);
  const [page, setPage]                 = useState(1);
  const [loadState, setLoadState]       = useState<'loading' | 'success' | 'error'>('loading');
  const [drawerOpen, setDrawerOpen]     = useState(false);
  const [selectedTileId, setSelectedTileId] = useState<string | null>(_initTileId);
  // Group 1, items 4-5: provider shortlist (saved helpers, server-backed)
  // and side-by-side comparison (local, up to 3 providers).
  const [savedByHelper, setSavedByHelper] = useState<Record<string, string>>({});
  // G1-A5: note capture at directory save time. Saving opens a small
  // dialog with an optional private note (the same note the dashboard
  // saved-helpers card edits); unsaving stays one tap.
  const [saveNoteTarget, setSaveNoteTarget] = useState<{ id: string; name: string } | null>(null);
  const [saveNoteDraft, setSaveNoteDraft] = useState('');
  const [saveNoteBusy, setSaveNoteBusy] = useState(false);
  const [saveNoteError, setSaveNoteError] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showComparison, setShowComparison] = useState(false);

  const loadSaved = useCallback(async () => {
    try {
      const r = await api.get('/life/saved-helpers');
      const rows = Array.isArray(r.data?.saved_helpers) ? r.data.saved_helpers : [];
      const map: Record<string, string> = {};
      for (const row of rows) {
        if (row.helper_id) map[String(row.helper_id)] = String(row.id);
      }
      setSavedByHelper(map);
    } catch {
      // Signed-out visitors browse without a shortlist; the save button
      // will prompt sign-in through the API's 401.
    }
  }, []);

  useEffect(() => { loadSaved(); }, [loadSaved]);

  const handleToggleSave = useCallback(async (helperId: string) => {
    const savedRowId = savedByHelper[helperId];
    if (!savedRowId) {
      const helper = [...helpers, ...businesses].find((h) => String(h.id) === String(helperId));
      setSaveNoteDraft('');
      setSaveNoteError(false);
      setSaveNoteTarget({ id: helperId, name: helper?.businessName || helper?.ownerName || '' });
      return;
    }
    try {
      await api.delete(`/life/saved-helpers/${savedRowId}`);
      await loadSaved();
    } catch {
      // Leave the shortlist as it was; the API error surfaces in the
      // global handler. No optimistic flip, so the button never lies.
    }
  }, [savedByHelper, loadSaved, helpers, businesses]);

  const confirmSaveHelper = useCallback(async () => {
    if (!saveNoteTarget || saveNoteBusy) return;
    setSaveNoteBusy(true);
    setSaveNoteError(false);
    try {
      const note = saveNoteDraft.trim();
      // No note key when the field is empty: the server leaves any
      // stored note untouched on a note-less save.
      await api.post('/life/saved-helpers', {
        helper_id: saveNoteTarget.id,
        ...(note ? { note } : {}),
      });
      setSaveNoteTarget(null);
      await loadSaved();
    } catch {
      // Keep the dialog open with the draft intact so the note is not
      // lost to a transient failure.
      setSaveNoteError(true);
    } finally {
      setSaveNoteBusy(false);
    }
  }, [saveNoteTarget, saveNoteBusy, saveNoteDraft, loadSaved]);

  // Group 1, item 7: the compare cap is 3 (D-28, unchanged). A fourth tap
  // used to be a silent no-op; it now says so instead of leaving the
  // button looking broken. One stable toast id so repeated taps replace
  // the toast instead of stacking it.
  const handleToggleCompare = useCallback((helperId: string) => {
    if (compareIds.includes(helperId)) {
      setCompareIds((prev) => prev.filter((x) => x !== helperId));
      return;
    }
    if (compareIds.length >= 3) {
      toast.error(t('helpersDir.compareLimit'), { id: 'compare-limit' });
      return;
    }
    setCompareIds((prev) => [...prev, helperId]);
  }, [compareIds, t]);

  useEffect(()=>{saveNavigationState('helpers:'+entryPoint,{filters,sort,page,tileId:selectedTileId,search:rememberedSearch});},[filters,sort,page,selectedTileId,entryPoint,rememberedSearch]);

  // Debounce filter/sort changes; skip debounce on first render for instant load
  const debounceRef  = useRef<ReturnType<typeof setTimeout> | null>(null);
  const initialSignature = useRef(JSON.stringify([filters,sort]));
  const loadSequence = useRef(0);

  const load = useCallback(async (f: DirectoryFilters, s: SortOption, p: number, append = false) => {
    const sequence=++loadSequence.current;
    setLoadState('loading');
    try {
      const res = await fetchHelpers(f, s, p, PAGE_SIZE, f.requiredSkillIds);
      if(sequence!==loadSequence.current)return;
      setHelpers((prev) => append ? [...prev, ...res.helpers] : res.helpers);
      // Businesses are only included on page 1 (first load / filter change)
      if (!append) setBusinesses(res.businesses ?? []);
      setTotal(res.total);
      setLoadState('success');
    } catch {
      if(sequence===loadSequence.current)setLoadState('error');
    }
  }, []);

  // Rebuild only the previously opened pages; results are freshly authorized.
  useEffect(() => {
    let active=true;
    const initial=JSON.stringify([filters,sort])===initialSignature.current;
    const run=async()=>{const target=initial?Math.min(5,Math.max(1,savedList?.page||1)):1;for(let p=1;p<=target&&active;p++){await load(filters,sort,p,p>1);if(active)setPage(p);}};
    debounceRef.current=setTimeout(run,initial?0:300);
    return()=>{active=false;loadSequence.current++;if(debounceRef.current)clearTimeout(debounceRef.current);};
  }, [filters,sort,load]);

  // Keep the URL shareable: mirror the main in-session filters (query,
  // skill tile / categories, location, availability) back into the query
  // string with replace:true, mirroring JobListPage. The job deep-link param
  // (requiredSkillIds) is preserved so shared links keep their context.
  useEffect(() => {
    const next = new URLSearchParams();
    if (filters.query) next.set('q', filters.query);
    if (selectedTileId) next.set('skill', selectedTileId);
    else if (filters.categories.length > 0) next.set('categories', filters.categories.join(','));
    if (filters.zipCode) next.set('zip', filters.zipCode);
    if (filters.locationText) next.set('location', filters.locationText);
    if (filters.lat != null && filters.lng != null) {
      next.set('lat', String(filters.lat));
      next.set('lng', String(filters.lng));
      if (filters.maxDistance > 0) next.set('radius', String(filters.maxDistance));
    }
    if (filters.availableToday) next.set('availableToday', 'true');
    if (filters.requiredSkillIds && filters.requiredSkillIds.length > 0) {
      next.set('requiredSkillIds', filters.requiredSkillIds.join(','));
    }
    setSearchParams(next, { replace: true });
  }, [
    filters.query,
    selectedTileId,
    filters.categories,
    filters.zipCode,
    filters.locationText,
    filters.lat,
    filters.lng,
    filters.maxDistance,
    filters.availableToday,
    filters.requiredSkillIds,
    setSearchParams,
  ]);

  const updateFilters = useCallback((partial: Partial<DirectoryFilters>) => {
    setFilters((prev) => ({ ...prev, ...partial }));
  }, []);

  const resetFilters = useCallback(() => {
    setFilters(DEFAULT_FILTERS);
    setSelectedTileId(null);
  }, []);

  const handleTileSelect = useCallback((tileId: string | null) => {
    if (!tileId) {
      setSelectedTileId(null);
      setFilters((f) => ({ ...f, categories: [], skills: [] }));
      return;
    }
    const tile = SKILL_TILES.find((t) => t.id === tileId);
    if (!tile) return;
    setSelectedTileId(tileId);
    setFilters((f) => ({ ...f, categories: [tile.category], skills: [] }));
  }, []);

  const handleSubSkillToggle = useCallback((skill: string) => {
    setFilters((f) => {
      const next = f.skills.includes(skill)
        ? f.skills.filter((s) => s !== skill)
        : [...f.skills, skill];
      return { ...f, skills: next };
    });
  }, []);

  const translatedTiles = useMemo(
    () => getSkillTilesTranslated(t),
    [t, i18n.language],
  );

  const categoryHeroChips = useMemo(
    () => CATEGORIES.slice(0, 8).map((cat) => ({
      key: cat,
      label: translateJobCategory(t, cat),
    })),
    [t, i18n.language],
  );

  const selectedTile = selectedTileId
    ? translatedTiles.find((tt) => tt.id === selectedTileId) ?? null
    : null;
  const boostedCategory = selectedTile?.category;

  // Client-side: float exact-category matches to the top, then mix in businesses
  const sortedHelpers = boostedCategory ? applySort(helpers, sort, boostedCategory) : helpers;

  // Filter businesses by active category/skill filters before merging.
  // FIX (Bugbot #4): when sub-skills are active, businesses (which the server returns
  // with skills: []) were always filtered out. Now businesses pass the skill filter
  // if they match the parent category - sub-skill chips are a refinement for helpers,
  // not a reason to hide entire businesses from the grid.
  const filteredBusinesses = (() => {
    const activeCategories = filters.categories ?? [];
    const activeSkills = filters.skills ?? [];
    if (activeCategories.length === 0 && activeSkills.length === 0) return businesses;
    return businesses.filter((biz) => {
      // Category gate: business must match at least one active category
      if (activeCategories.length > 0 && !biz.categories.some((c: string) => activeCategories.includes(c))) return false;
      // Sub-skill gate: skip for businesses since the server never populates biz.skills.
      // A business matching the parent category is considered relevant even when
      // sub-skill chips are active - the customer can still choose to contact them.
      return true;
    });
  })();

  const displayed = mergeGridItems(sortedHelpers, filteredBusinesses);
  const hasMore          = helpers.length < total;
  const activeFilterCount = countActiveFilters(filters);
  const isDirect = entryPoint === 'direct';

  const handleShowMore = useCallback(() => {
    const nextPage = page + 1;
    setPage(nextPage);
    load(filters, sort, nextPage, true);
  }, [filters, sort, page, load]);

  const handleMessage = useCallback((id: string) => {
    if (id.startsWith('biz_')) {
      navigate(businessProfilePath({ businessId: id.replace('biz_', '') }));
    } else {
      navigate(`/helpers/${id}`);
    }
  }, [navigate]);

  return (
    <div className="min-h-screen bg-surf-gray-950 text-fg-white">
      <PageMeta
        title={isDirect ? t('directCatalog.skillsDirectoryTitle', { defaultValue: 'Find the right skills and helpers' }) : t('helpersDir.heroTitle')}
        description={isDirect ? t('directCatalog.skillsDirectorySubtitle', { defaultValue: 'Browse trusted helper skills connected to Direct work.' }) : t('helpersDir.metaDescription')}
        url={`${getPublicSiteUrl()}/helpers`}
      />
      <Navbar />
      {/* SEO: ItemList of the helpers/businesses actually rendered on this
          page, using the same profile URLs the cards link to. */}
      <JsonLd data={buildItemList(displayed.map((helper: any) => {
        const path = helper.profileUrl ?? (helper.type === 'business'
          ? businessProfilePath({ businessId: helper.businessId ?? helper.id, profileSlug: helper.profileSlug || helper.profile_slug })
          : helperProfilePath({ id: helper.id, profileSlug: helper.profileSlug || helper.profile_slug }));
        const absolute = path.startsWith('http') ? path : `${getPublicSiteUrl()}${path}`;
        return { name: helper.businessName || helper.ownerName, url: absolute };
      }))} />

      {/* Hero + search */}
      <DirectoryHero
        entryPoint={entryPoint}
        searchValue={filters.query}
        onSearch={(q) => updateFilters({ query: q })}
        categoryLabels={categoryHeroChips}
        tiles={translatedTiles}
        filters={filters}
      />

      {/* Skill tile grid */}
      <SkillTileGrid tiles={translatedTiles} selectedId={selectedTileId} onSelect={handleTileSelect} />

      {/* Sub-skill chips - shown when a tile is selected */}
      {selectedTile && (
        <SubSkillStrip
          tile={selectedTile}
          selectedSkills={filters.skills}
          onToggleSkill={handleSubSkillToggle}
          onClearTile={() => handleTileSelect(null)}
        />
      )}

      {/* ZIP notice - shown when a skill is selected but no zip is entered */}
      {selectedTile && !filters.zipCode && (
        <div className="bg-surf-gray-900/60 border-b border-line-gray-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex items-center gap-2 text-xs text-fg-gray-muted">
            <MapPin className="w-3.5 h-3.5 text-fg-brand-muted flex-shrink-0" aria-hidden="true" />
            {t('helpersDir.addZipHint')}
          </div>
        </div>
      )}

      {/* Mobile filter bar */}
      <div className="lg:hidden sticky top-[3.75rem] z-20 min-w-0 bg-surf-gray-950/95 backdrop-blur border-b border-line-gray-800 px-4 py-2.5 flex items-center gap-3">
        <button
          onClick={() => setDrawerOpen(true)}
          className="flex min-h-[44px] shrink-0 items-center gap-2 px-4 py-2 rounded-xl bg-surf-gray-800 border border-line-gray-700 text-sm text-fg-gray-strong hover:bg-surf-gray-700 transition-colors"
          aria-label={
            activeFilterCount > 0
              ? t('helpersDir.openFiltersAria', {
                  details: t('helpersDir.openFiltersActiveDetails', { count: activeFilterCount }),
                })
              : t('helpersDir.openFiltersAria', { details: '' })
          } data-track="ui.184cdf1d7c.7"
        >
          <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
          {t('helpersDir.filters')}
          {activeFilterCount > 0 && (
            <span className="w-4 h-4 rounded-full bg-solid-brand text-on-solid text-xs flex items-center justify-center font-bold">
              {activeFilterCount}
            </span>
          )}
        </button>
        <div className="min-w-0 flex-1">
          <SortControls
            value={sort}
            onChange={setSort}
            resultCount={total}
          />
        </div>
      </div>

      {/* Page body */}
      <main
        className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8"
        id="main-content"
      >
        <div className="flex gap-8">

          {/* ── Desktop sidebar ──────────────────────────────── */}
          <aside
            className="hidden lg:block w-72 flex-shrink-0"
            aria-label={t('helpersDir.filterAsideAria')}
          >
            <div className="sticky top-6">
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
            <div className="hidden lg:flex flex-col gap-3">
              <SortControls
                value={sort}
                onChange={setSort}
                resultCount={total}
              />
              <ActiveFilterTags filters={filters} onChange={updateFilters} />
            </div>

            {/* Active tags - mobile */}
            <div className="lg:hidden">
              <ActiveFilterTags filters={filters} onChange={updateFilters} />
            </div>

            {/* Group 1, items 4-5: shortlist strip + side-by-side comparison */}
            {Object.keys(savedByHelper).length > 0 && (
              <div className="rounded-xl border border-rose-900/50 bg-rose-500/12 px-4 py-3 text-sm text-fg-rose-strong">
                {t('helpersDir.shortlistCount', { count: Object.keys(savedByHelper).length })}
                {' · '}
                <Link to="/dashboard" className="underline">
                  {t('helpersDir.viewShortlist')}
                </Link>
              </div>
            )}
            {compareIds.length > 0 && (
              <div className="rounded-xl border border-line-gray-800 bg-surf-gray-900/60 px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-sm font-medium text-fg-white">
                    {t('helpersDir.comparingCount', { count: compareIds.length })}
                  </span>
                  <button
                    type="button"
                    disabled={compareIds.length < 2}
                    onClick={() => setShowComparison((v) => !v)}
                    className="px-3 py-1.5 rounded-lg bg-solid-brand hover:bg-solid-brand-hover text-on-solid text-sm font-medium disabled:opacity-85" data-track="ui.184cdf1d7c.10"
                  >
                    {showComparison ? t('helpersDir.hideComparison') : t('helpersDir.showComparison')}
                  </button>
                  <button
                    type="button"
                    onClick={() => { setCompareIds([]); setShowComparison(false); }}
                    className="px-3 py-1.5 rounded-lg border border-line-gray-700 text-fg-gray text-sm hover:bg-surf-gray-800" data-track="ui.184cdf1d7c.11"
                  >
                    {t('helpersDir.clearComparison')}
                  </button>
                </div>
                {showComparison && compareIds.length >= 2 && (
                  <div className="overflow-x-auto mt-3">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-line-gray-800">
                          <th className="text-left p-2 font-semibold text-fg-gray-muted">{t('helpersDir.compareField')}</th>
                          {displayed.filter((h) => compareIds.includes(h.id)).map((h) => (
                            <th key={h.id} className="text-left p-2 font-semibold text-fg-white">
                              {h.businessName || h.ownerName}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-b border-line-gray-800">
                          <td className="p-2 text-fg-gray-muted">{t('helpersDir.compareRating')}</td>
                          {displayed.filter((h) => compareIds.includes(h.id)).map((h) => (
                            <td key={h.id} className="p-2">
                              {Number.isFinite(h.rating) ? Number(h.rating).toFixed(1) : '—'}
                            </td>
                          ))}
                        </tr>
                        <tr className="border-b border-line-gray-800">
                          <td className="p-2 text-fg-gray-muted">{t('helpersDir.compareJobs')}</td>
                          {displayed.filter((h) => compareIds.includes(h.id)).map((h) => (
                            <td key={h.id} className="p-2">{h.jobsCompleted ?? '—'}</td>
                          ))}
                        </tr>
                        <tr className="border-b border-line-gray-800">
                          <td className="p-2 text-fg-gray-muted">{t('helpersDir.comparePrice')}</td>
                          {displayed.filter((h) => compareIds.includes(h.id)).map((h) => (
                            <td key={h.id} className="p-2">{h.startingPrice != null ? `$${h.startingPrice}` : '—'}</td>
                          ))}
                        </tr>
                        <tr className="border-b border-line-gray-800">
                          <td className="p-2 text-fg-gray-muted">{t('helpersDir.compareServices')}</td>
                          {displayed.filter((h) => compareIds.includes(h.id)).map((h) => (
                            <td key={h.id} className="p-2">{(h.topServices || []).slice(0, 3).join(', ') || '—'}</td>
                          ))}
                        </tr>
                        <tr>
                          <td className="p-2 text-fg-gray-muted">{t('helpersDir.compareAvailable')}</td>
                          {displayed.filter((h) => compareIds.includes(h.id)).map((h) => (
                            <td key={h.id} className="p-2">{h.availableToday ? t('common.yes') : t('common.no')}</td>
                          ))}
                        </tr>
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Grid */}
            {loadState === 'loading' && displayed.length === 0 ? (
              <div
                className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5"
                aria-busy="true"
                aria-label={t('helpersDir.loadingHelpersAria')}
              >
                {Array.from({ length: PAGE_SIZE }).map((_, i) => (
                  <CardSkeleton key={i} />
                ))}
              </div>
            ) : loadState === 'error' ? (
              <div className="text-center py-16 text-fg-gray-muted">
                <p className="text-lg font-medium text-fg-white mb-2">{t('errors.generic')}</p>
                <p className="text-sm mb-4">{t('helpersDir.loadError')}</p>
                <button
                  onClick={() => load(filters, sort, 1)}
                  className="px-6 py-2.5 rounded-xl bg-solid-brand hover:bg-solid-brand-hover text-on-solid font-medium text-sm transition-colors" data-track="ui.184cdf1d7c.8"
                >
                  {t('common.retry')}
                </button>
              </div>
            ) : displayed.length === 0 ? (
              <EmptyState
                query={filters.query}
                hasFilters={activeFilterCount > 0}
                onReset={resetFilters}
                selectedCategory={selectedTile?.category}
                translatedTiles={translatedTiles}
                maxDistance={filters.maxDistance}
                onExpandRadius={() => updateFilters({ maxDistance: Math.min((filters.maxDistance || 25) * 2, 100) })}
              />
            ) : (
              <>
                <div
                  className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-5"
                  role="list"
                  aria-label={t('helpersDir.helpersFoundAria', { count: total })}
                >
                  {displayed.map((helper) => (
                    <div key={helper.id} role="listitem">
                      <HelperCard
                        helper={helper}
                        onMessage={handleMessage}
                        highlightCategory={boostedCategory}
                        saved={Boolean(savedByHelper[helper.id])}
                        onToggleSave={handleToggleSave}
                        comparing={compareIds.includes(helper.id)}
                        onToggleCompare={handleToggleCompare}
                      />
                    </div>
                  ))}
                </div>

                {/* Load more */}
                {hasMore && (
                  <div className="flex justify-center pt-4">
                    <button
                      onClick={handleShowMore}
                      disabled={loadState === 'loading'}
                      className="flex items-center gap-2 px-8 py-3 rounded-xl border border-line-gray-700 text-fg-gray hover:bg-surf-gray-800 hover:text-fg-white transition-colors text-sm font-medium disabled:opacity-85"
                      aria-label={t('helpersDir.loadMoreHelpersAria', {
                        count: total - displayed.length,
                      })} data-track="ui.184cdf1d7c.9"
                    >
                      {loadState === 'loading' ? t('common.loading') : t('helpersDir.showMore')}
                      <ChevronDown className="w-4 h-4" aria-hidden="true" />
                      <span className="text-fg-gray-muted text-xs">
                        {t('helpersDir.moreCount', { count: total - displayed.length })}
                      </span>
                    </button>
                  </div>
                )}

                {/* All loaded indicator */}
                {!hasMore && displayed.length > PAGE_SIZE && (
                  <p className="text-center text-xs text-fg-gray pt-2">
                    {t('helpersDir.allShown', { count: displayed.length })}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      </main>

      <Footer />

      {/* G1-A5: save-with-note dialog */}
      {saveNoteTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-labelledby="save-helper-note-title">
          <div className="w-full max-w-md rounded-2xl border border-line-gray-800 bg-surf-gray-900 p-5">
            <h2 id="save-helper-note-title" className="text-base font-semibold text-fg-white">
              {t('helpersDir.saveNoteTitle', { name: saveNoteTarget.name })}
            </h2>
            <p className="mt-1 text-sm text-fg-gray-muted">{t('helpersDir.saveNoteHelp')}</p>
            <label htmlFor="save-helper-note" className="mt-4 block text-sm font-medium text-fg-gray">
              {t('dashboard.home.savedHelperNoteLabel')}
            </label>
            <textarea
              id="save-helper-note"
              value={saveNoteDraft}
              onChange={(e) => setSaveNoteDraft(e.target.value)}
              maxLength={255}
              rows={3}
              autoFocus
              placeholder={t('dashboard.home.savedHelperNotePlaceholder')}
              className="mt-1 w-full rounded-lg border border-line-gray-700 bg-surf-gray-800 px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:border-brand-500 focus:outline-none resize-none"
            />
            {saveNoteError && (
              <p role="alert" className="mt-2 text-sm text-fg-red-muted">{t('helpersDir.saveNoteFailed')}</p>
            )}
            <div className="mt-4 flex flex-wrap justify-end gap-3">
              <button
                type="button"
                disabled={saveNoteBusy}
                onClick={() => setSaveNoteTarget(null)}
                className="px-4 py-2 rounded-lg border border-line-gray-700 text-fg-gray text-sm font-medium hover:bg-surf-gray-800 disabled:opacity-85"
                data-track="ui.184cdf1d7c.12"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={saveNoteBusy}
                onClick={confirmSaveHelper}
                className="px-4 py-2 rounded-lg bg-solid-brand hover:bg-solid-brand-hover text-on-solid text-sm font-medium disabled:opacity-85"
                data-track="ui.184cdf1d7c.13"
              >
                {saveNoteBusy ? t('common.saving') : t('helpersDir.saveHelperConfirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile filter drawer */}
      <FilterDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        activeCount={activeFilterCount}
      >
        <FilterPanel
          filters={filters}
          onChange={updateFilters}
          onReset={resetFilters}
        />
      </FilterDrawer>
    </div>
  );
};

export default HelpersDirectoryPage;

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * API INTEGRATION NOTES
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * 1. SEARCH & FILTER  GET /api/helpers?query=&categories=&skills=&licenses=
 *                     &insurance=&minRating=&minPrice=&maxPrice=&zip=
 *                     &maxDistance=&availableToday=&verified=&sort=&page=&limit=
 *    Replace: applyFilters() + applySort() with server response
 *    Server returns: { helpers: HelperCardData[], total: number, page: number }
 *
 * 2. PAGINATION        Use cursor-based or offset pagination from server.
 *    Replace: local slice with loading next page from API on "Show more" click.
 *    Add debounce (~300ms) to filter changes before firing API calls.
 *
 * 3. GEO DISTANCE      Server computes haversine distance from zip code centroid.
 *    Returns: distanceMiles on each HelperCardData.
 *    Client just displays it - no geo logic needed in the browser.
 *
 * 4. SKILLS / LICENSE / INSURANCE options: GET /api/helpers/filter-options
 *    Returns dynamic lists so new skills / licenses appear without frontend deploys.
 *
 * 5. SEARCH ANALYTICS  POST /api/analytics/search { query, filters, resultCount }
 *    Fire after each search to power relevance improvements.
 *
 * 6. POPULAR CATEGORIES  GET /api/helpers/popular-categories
 *    Returns top-N categories for the hero quick-filter buttons.
 * ─────────────────────────────────────────────────────────────────────────────
 */
