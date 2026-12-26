import React, { useState,useId,useRef,useEffect } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  MapPin,
  DollarSign,
  RotateCcw,
  Layers,
  CheckCircle2,
  Truck,
  Wallet,
  Navigation,
  Calendar,
  Ruler,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ToolDirectoryFilters, ToolCondition, DistanceRadius } from '../../types/toolDirectory';
import {
  TOOL_CATEGORIES,
  TOOL_CONDITIONS,
  TOOL_CAPACITY_UNITS,
  TOOL_PRICE_PRESETS,
  TOOL_PRICE_CURRENCIES,
  DISTANCE_RADIUS_OPTIONS,
  countActiveToolFilters,
} from '../../types/toolDirectory';
import { translateToolDirectoryCategory } from '../../utils/toolRentalsTaxonomy';

interface FilterPanelProps {
  filters: ToolDirectoryFilters;
  onChange: (updated: Partial<ToolDirectoryFilters>) => void;
  onReset: () => void;
}

// ── Reusable collapsible section ──────────────────────────────────────────────
const FilterSection: React.FC<{
  title: string;
  icon: React.ElementType;
  children: React.ReactNode;
  defaultOpen?: boolean;
  badge?: number;
}> = ({ title, icon: Icon, children, defaultOpen = true, badge }) => {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="border-b border-line-gray-800 last:border-0">
      <button
        onClick={() => setOpen((p) => !p)}
        className="w-full flex items-center justify-between py-3.5 px-1 text-start group"
        aria-expanded={open} data-track="ui.5fb231fcea.1"
      >
        <span className="flex items-center gap-2 text-sm font-semibold text-fg-gray-strong group-hover:text-fg-white transition-colors">
          <Icon className="w-4 h-4 text-fg-gray-muted" aria-hidden="true" />
          {title}
          {badge && badge > 0 ? (
            <span className="w-4 h-4 rounded-full bg-solid-brand text-on-solid text-xs flex items-center justify-center font-bold">
              {badge}
            </span>
          ) : null}
        </span>
        {open ? (
          <ChevronUp className="w-4 h-4 text-fg-gray-muted" aria-hidden="true" />
        ) : (
          <ChevronDown className="w-4 h-4 text-fg-gray-muted" aria-hidden="true" />
        )}
      </button>
      {open && <div className="pb-4 space-y-1.5">{children}</div>}
    </div>
  );
};

// ── Checkbox row ──────────────────────────────────────────────────────────────
const CheckboxRow: React.FC<{
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}> = ({ label, checked, onChange }) => (
  <label className="flex items-center gap-2.5 cursor-pointer group">
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      className="w-4 h-4 rounded border-line-gray-600 bg-surf-gray-800 text-fg-brand-muted focus:ring-brand-500 focus:ring-offset-gray-900 cursor-pointer"
      aria-label={label} data-track="ui.5fb231fcea.2"
    />
    <span
      className={`text-sm flex-1 leading-snug group-hover:text-fg-white transition-colors ${
        checked ? 'text-fg-white' : 'text-fg-gray-muted'
      }`}
    >
      {label}
    </span>
  </label>
);

// ── Main FilterPanel ──────────────────────────────────────────────────────────
const FilterPanel: React.FC<FilterPanelProps> = ({ filters, onChange, onReset }) => {
  const { t } = useTranslation();
  const activeCount = countActiveToolFilters(filters);
  const [locationError, setLocationError] = useState(false);
  const [locationLoading,setLocationLoading]=useState(false);
  const geoSequence=useRef(0);const categoryGroup=useId();
  useEffect(()=>{setLocationLoading(false);return()=>{geoSequence.current++;};},[filters.lat,filters.lng,filters.radius]);

  const toggleArrayItem = <T extends string>(
    arr: T[],
    item: T,
    key: keyof ToolDirectoryFilters,
  ) => {
    const next = arr.includes(item) ? arr.filter((v) => v !== item) : [...arr, item];
    onChange({ [key]: next } as Partial<ToolDirectoryFilters>);
  };

  return (
    <div className="bg-surf-gray-900 border border-line-gray-800 rounded-2xl overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3.5 border-b border-line-gray-800">
        <h2 className="text-sm font-semibold text-fg-white flex items-center gap-2">
          {t('toolRentalsDir.filters')}
          {activeCount > 0 && (
            <span className="px-1.5 py-0.5 bg-solid-brand text-on-solid text-xs rounded-full font-bold">
              {activeCount}
            </span>
          )}
        </h2>
        {activeCount > 0 && (
          <button
            onClick={()=>{geoSequence.current++;setLocationLoading(false);setLocationError(false);onReset();}}
            className="flex items-center gap-1 text-xs text-fg-brand-muted hover:text-fg-brand transition-colors"
            aria-label={t('toolRentalsDir.resetAll')} data-track="ui.5fb231fcea.3"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            {t('toolRentalsDir.resetAll')}
          </button>
        )}
      </div>

      <div className="px-4 py-2">

        {/* ── Quick toggles ─────────────────────────────────── */}
        <div className="py-3 border-b border-line-gray-800 space-y-2">
          <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-wider mb-2">{t('toolRentalsDir.quickFilters')}</p>
          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-sm text-fg-gray flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true" />
              {t('toolRentalsDir.availableNow')}
            </span>
            <button
              role="switch" aria-label={t('toolRentalsDir.availableNow')}
              aria-checked={filters.availableNow}
              onClick={() => onChange({ availableNow: !filters.availableNow })}
              className={`relative w-9 h-5 rounded-full transition-colors ${
                filters.availableNow ? 'bg-brand-500' : 'bg-surf-gray-700'
              }`} data-track="ui.5fb231fcea.4"
            >
              <span
                className={`absolute top-0.5 start-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                  filters.availableNow ? 'translate-x-4 rtl:-translate-x-4' : ''
                }`}
              />
            </button>
          </label>
          <label className="flex items-center justify-between cursor-pointer">
            <span className="text-sm text-fg-gray flex items-center gap-2">
              <Truck className="w-3.5 h-3.5 text-fg-sky-muted" aria-hidden="true" />
              {t('toolRentalsDir.deliveryAvailable')}
            </span>
            <button
              role="switch" aria-label={t('toolRentalsDir.deliveryAvailable')}
              aria-checked={filters.deliveryAvailable}
              onClick={() => onChange({ deliveryAvailable: !filters.deliveryAvailable })}
              className={`relative w-9 h-5 rounded-full transition-colors ${
                filters.deliveryAvailable ? 'bg-brand-500' : 'bg-surf-gray-700'
              }`} data-track="ui.5fb231fcea.5"
            >
              <span
                className={`absolute top-0.5 start-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                  filters.deliveryAvailable ? 'translate-x-4 rtl:-translate-x-4' : ''
                }`}
              />
            </button>
          </label>
        </div>

        {/* ── Rental dates (562) ────────────────────────────────── */}
        <FilterSection title={t('toolRentalsDir.rentalDates')} icon={Calendar}>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor={categoryGroup+"-tool-start-date"} className="text-xs text-fg-gray-muted mb-1.5 block">
                {t('toolRentalsDir.startDateLabel')}
              </label>
              <input
                id={categoryGroup+"-tool-start-date"}
                type="date"
                value={filters.startDate}
                onChange={(e) => onChange({ startDate: e.target.value })}
                className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-xl px-3 py-2 text-sm text-fg-white focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>
            <div>
              <label htmlFor={categoryGroup+"-tool-end-date"} className="text-xs text-fg-gray-muted mb-1.5 block">
                {t('toolRentalsDir.endDateLabel')}
              </label>
              <input
                id={categoryGroup+"-tool-end-date"}
                type="date"
                value={filters.endDate}
                min={filters.startDate || undefined}
                onChange={(e) => onChange({ endDate: e.target.value })}
                className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-xl px-3 py-2 text-sm text-fg-white focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>
          </div>
          {filters.startDate && filters.endDate && filters.endDate <= filters.startDate && (
            <p className="text-xs text-fg-rose-muted mt-1.5">{t('toolRentalsDir.dateInvalid')}</p>
          )}
          {(filters.startDate || filters.endDate) && !(filters.startDate && filters.endDate) && (
            <p className="text-xs text-fg-gray mt-1.5">{t('toolRentalsDir.dateBothRequired')}</p>
          )}
        </FilterSection>

        {/* ── Capacity & size (563) ───────────────────────────── */}
        <FilterSection title={t('toolRentalsDir.capacitySize')} icon={Ruler} defaultOpen={false}>
          <div className="space-y-3">
            <div className="flex gap-2">
              <div className="flex-1">
                <label htmlFor={categoryGroup+"-tool-capacity-min"} className="text-xs text-fg-gray-muted mb-1.5 block">
                  {t('toolRentalsDir.capacityMinLabel')}
                </label>
                <input
                  id={categoryGroup+"-tool-capacity-min"}
                  type="number"
                  min={0}
                  value={filters.capacityMin ?? ''}
                  onChange={(e) => onChange({ capacityMin: e.target.value === '' ? null : Number(e.target.value) })}
                  placeholder="0"
                  className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-xl px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:ring-1 focus:ring-brand-500"
                />
              </div>
              <div className="flex-1">
                <label htmlFor={categoryGroup+"-tool-capacity-unit"} className="text-xs text-fg-gray-muted mb-1.5 block">
                  {t('toolRentalsDir.capacityUnitLabel')}
                </label>
                <select
                  id={categoryGroup+"-tool-capacity-unit"}
                  value={filters.capacityUnit}
                  onChange={(e) => onChange({ capacityUnit: e.target.value })}
                  className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-xl px-3 py-2 text-sm text-fg-white focus:outline-none focus:ring-1 focus:ring-brand-500"
                >
                  <option value="">{t('toolRentalsDir.capacityAnyUnit')}</option>
                  {TOOL_CAPACITY_UNITS.map((u) => (
                    <option key={u} value={u}>{u}</option>
                  ))}
                </select>
              </div>
            </div>
            {filters.capacityMin !== null && !filters.capacityUnit && (
              <p className="text-xs text-fg-amber-muted">{t('toolRentalsDir.capacityUnitRequired')}</p>
            )}
            <div>
              <label htmlFor={categoryGroup+"-tool-weight-max"} className="text-xs text-fg-gray-muted mb-1.5 block">
                {t('toolRentalsDir.weightMaxLabel')}
              </label>
              <input
                id={categoryGroup+"-tool-weight-max"}
                type="number"
                min={0}
                value={filters.weightMax ?? ''}
                onChange={(e) => onChange({ weightMax: e.target.value === '' ? null : Number(e.target.value) })}
                placeholder="0"
                className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-xl px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              {([
                { key: 'lengthMax', label: t('toolRentalsDir.lengthMaxLabel') },
                { key: 'widthMax', label: t('toolRentalsDir.widthMaxLabel') },
                { key: 'heightMax', label: t('toolRentalsDir.heightMaxLabel') },
              ] as const).map(({ key, label }) => (
                <div key={key}>
                  <label htmlFor={`tool-${key}`} className="text-xs text-fg-gray-muted mb-1.5 block">
                    {label}
                  </label>
                  <input
                    id={`tool-${key}`}
                    type="number"
                    min={0}
                    value={filters[key] ?? ''}
                    onChange={(e) => onChange({ [key]: e.target.value === '' ? null : Number(e.target.value) } as Partial<ToolDirectoryFilters>)}
                    placeholder="0"
                    className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-xl px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:ring-1 focus:ring-brand-500"
                  />
                </div>
              ))}
            </div>
          </div>
        </FilterSection>

        {/* ── Location ──────────────────────────────────────── */}
        <FilterSection title={t('toolRentalsDir.location')} icon={MapPin}>
          <div className="space-y-3">
            <div>
              <label htmlFor={categoryGroup+"-tool-city-filter"} className="text-xs text-fg-gray-muted mb-1.5 block">
                {t('toolRentalsDir.city')}
              </label>
              <input
                id={categoryGroup+"-tool-city-filter"}
                type="text"
                value={filters.city}
                onChange={(e) => onChange({ city: e.target.value })}
                placeholder={t('toolRentalsDir.cityPlaceholder')}
                className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-xl px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:ring-1 focus:ring-brand-500"
              />
            </div>
            {/* Distance radius */}
            <div>
              <label className="text-xs text-fg-gray-muted mb-1.5 flex items-center gap-1">
                <Navigation className="w-3 h-3" aria-hidden="true" />
                {t('toolRentalsDir.radius')}
              </label>
              <div className="flex flex-wrap gap-1.5">
                <button
                  onClick={() => onChange({ radius: null })}
                  className={`px-2.5 py-1 rounded-xl text-xs font-medium transition-colors ${
                    filters.radius === null
                      ? 'bg-solid-brand text-on-solid'
                      : 'bg-surf-gray-800 text-fg-gray-muted hover:bg-surf-gray-700 border border-line-gray-700'
                  }`}
                  aria-pressed={filters.radius === null} data-track="ui.5fb231fcea.6"
                >
                  {t('toolRentalsDir.radiusAny')}
                </button>
                {DISTANCE_RADIUS_OPTIONS.map((r) => (
                  <button
                    key={r}
                    onClick={() => onChange({ radius: r as DistanceRadius })}
                    className={`px-2.5 py-1 rounded-xl text-xs font-medium transition-colors ${
                      filters.radius === r
                        ? 'bg-solid-brand text-on-solid'
                        : 'bg-surf-gray-800 text-fg-gray-muted hover:bg-surf-gray-700 border border-line-gray-700'
                    }`}
                    aria-pressed={filters.radius === r} data-track="ui.5fb231fcea.7"
                  >
                    {t('toolRentalsDir.radiusMi', { miles: r })}
                  </button>
                ))}
              </div>
              {filters.radius !== null && (
                <p className="text-xs text-fg-gray mt-1.5">{t('toolRentalsDir.radiusNote')}</p>
              )}
              {/* 564: the renter's point for the distance filter. The radius
                  buttons above were dead UI until now: the radius is only
                  sent to the server together with lat/lng. */}
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    if (!navigator.geolocation) {
                      setLocationError(true);
                      return;
                    }
                    const generation=++geoSequence.current;setLocationLoading(true);setLocationError(false);
                    navigator.geolocation.getCurrentPosition(
                      (pos) => {
                        if(generation!==geoSequence.current)return;setLocationLoading(false);setLocationError(false);
                        onChange({ lat: pos.coords.latitude, lng: pos.coords.longitude,radius:filters.radius??25 });
                      },
                      () => {if(generation===geoSequence.current){setLocationLoading(false);setLocationError(true);}},
                      { timeout: 10000 },
                    );
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium bg-surf-gray-800 text-fg-gray hover:bg-surf-gray-700 border border-line-gray-700 transition-colors" disabled={locationLoading} data-track="ui.5fb231fcea.10"
                >
                  <Navigation className="w-3 h-3" aria-hidden="true" />
                  {t('toolRentalsDir.useMyLocation')}
                </button>
                {(filters.lat !== null || filters.lng !== null) && (
                  <button
                    onClick={() => onChange({ lat: null, lng: null })}
                    className="px-2.5 py-1.5 rounded-xl text-xs font-medium bg-surf-gray-800 text-fg-gray-muted hover:bg-surf-gray-700 border border-line-gray-700 transition-colors" data-track="ui.5fb231fcea.11"
                  >
                    {t('toolRentalsDir.clearLocation')}
                  </button>
                )}
              </div>
              {filters.lat !== null && filters.lng !== null && (
                <p className="text-xs text-fg-gray-muted mt-1.5">
                  {t('toolRentalsDir.locationSet', { lat: filters.lat.toFixed(4), lng: filters.lng.toFixed(4) })}
                </p>
              )}
              {locationError && (
                <p className="text-xs text-fg-amber-muted mt-1.5">{t('toolRentalsDir.locationUnavailable')}</p>
              )}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor={categoryGroup+"-tool-lat-filter"} className="text-xs text-fg-gray-muted mb-1.5 block">
                    {t('toolRentalsDir.locationLatShort')}
                  </label>
                  <input
                    id={categoryGroup+"-tool-lat-filter"}
                    type="number"
                    step="any"
                    min={-90}
                    max={90}
                    value={filters.lat ?? ''}
                    onChange={(e) => onChange({ lat: e.target.value === '' ? null : Number(e.target.value) })}
                    placeholder="30.27"
                    className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-xl px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:ring-1 focus:ring-brand-500"
                  />
                </div>
                <div>
                  <label htmlFor={categoryGroup+"-tool-lng-filter"} className="text-xs text-fg-gray-muted mb-1.5 block">
                    {t('toolRentalsDir.locationLngShort')}
                  </label>
                  <input
                    id={categoryGroup+"-tool-lng-filter"}
                    type="number"
                    step="any"
                    min={-180}
                    max={180}
                    value={filters.lng ?? ''}
                    onChange={(e) => onChange({ lng: e.target.value === '' ? null : Number(e.target.value) })}
                    placeholder="-97.74"
                    className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-xl px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:ring-1 focus:ring-brand-500"
                  />
                </div>
              </div>
            </div>
          </div>
        </FilterSection>

        {/* ── Category ──────────────────────────────────────── */}
        <FilterSection
          title={t('toolRentalsDir.category')}
          icon={Layers}
          badge={filters.categories.length}
        >
          <div className="space-y-1.5 max-h-72 overflow-y-auto pe-1">
            <label className="flex items-center gap-2.5 cursor-pointer group">
              <input type="radio" name={categoryGroup} checked={filters.categories.length===0} onChange={()=>onChange({categories:[],subTypes:[]})} data-track="ui.5fb231fcea.2"/>
              <span className="text-sm">{t('common.all')}</span>
            </label>
            {TOOL_CATEGORIES.map(cat=>(
              <label key={cat} className="flex items-center gap-2.5 cursor-pointer group">
                <input type="radio" name={categoryGroup} checked={filters.categories[0]===cat} onChange={()=>onChange({categories:[cat],subTypes:[]})} data-track="ui.5fb231fcea.2"/>
                <span className="text-sm">{translateToolDirectoryCategory(t,cat)}</span>
              </label>
            ))}
          </div>
        </FilterSection>

        {/* ── Condition ─────────────────────────────────────── */}
        <FilterSection
          title={t('toolRentalsDir.conditionLabel')}
          icon={CheckCircle2}
          defaultOpen={false}
          badge={filters.conditions.length}
        >
          <div className="space-y-1.5">
            {TOOL_CONDITIONS.map((cond) => (
              <CheckboxRow
                key={cond}
                label={t(`toolRentalsDir.condition.${cond}`)}
                checked={filters.conditions.includes(cond as ToolCondition)}
                onChange={() => toggleArrayItem(filters.conditions as ToolCondition[], cond as ToolCondition, 'conditions')}
              />
            ))}
          </div>
        </FilterSection>

        {/* ── Deposit ───────────────────────────────────────── */}
        <FilterSection title={t('toolRentalsDir.depositTitle')} icon={Wallet} defaultOpen={false}>
          <div className="flex flex-wrap gap-2">
            {([
              { value: null, key: 'depositAny' },
              { value: false, key: 'noDeposit' },
              { value: true, key: 'depositRequired' },
            ] as const).map((opt) => (
              <button
                key={String(opt.value)}
                onClick={() => onChange({ requiresDeposit: opt.value })}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium transition-colors ${
                  filters.requiresDeposit === opt.value
                    ? 'bg-solid-brand text-on-solid'
                    : 'bg-surf-gray-800 text-fg-gray-muted hover:bg-surf-gray-700 border border-line-gray-700'
                }`}
                aria-pressed={filters.requiresDeposit === opt.value} data-track="ui.5fb231fcea.8"
              >
                {t(`toolRentalsDir.${opt.key}`)}
              </button>
            ))}
          </div>
        </FilterSection>

        {/* ── Price range ───────────────────────────────────── */}
        <FilterSection title={t('toolRentalsDir.pricePerDay')} icon={DollarSign}>
          <div className="space-y-3">
            <label className="text-xs text-fg-gray-muted block">
              {t('toolRentalsDir.priceCurrency')}
              <select
                value={filters.priceCurrency}
                onChange={(e) => onChange({ priceCurrency: e.target.value })}
                className="mt-1 w-full bg-surf-gray-800 border border-line-gray-700 rounded-xl px-3 py-2 text-sm text-fg-white focus:outline-none focus:ring-1 focus:ring-brand-500"
                data-track="ui.tool-price-currency"
              >
                {TOOL_PRICE_CURRENCIES.map((code) => (
                  <option key={code} value={code}>{code}</option>
                ))}
              </select>
            </label>
            <div className="flex gap-2 items-center">
              <div className="flex-1">
                <label className="text-xs text-fg-gray-muted block mb-1">{t('toolRentalsDir.priceMin')}</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  aria-label={t('toolRentalsDir.priceMin')} value={filters.priceRange?.[0] ?? ''}
                  onChange={(e) => {
                    const min=e.target.value===''?null:Number(e.target.value);
                    const max=filters.priceRange?.[1]??null;
                    onChange({priceRange:min===null&&max===null?null:[min,max]});
                  }}
                  placeholder="0"
                  className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-xl px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:ring-1 focus:ring-brand-500"
                />
              </div>
              <span className="text-fg-gray mt-5">-</span>
              <div className="flex-1">
                <label className="text-xs text-fg-gray-muted block mb-1">{t('toolRentalsDir.priceMax')}</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  aria-label={t('toolRentalsDir.priceMax')} value={filters.priceRange?.[1] ?? ''}
                  onChange={(e) => {
                    const max=e.target.value===''?null:Number(e.target.value);
                    const min=filters.priceRange?.[0]??null;
                    onChange({priceRange:min===null&&max===null?null:[min,max]});
                  }}
                  placeholder={t('toolRentalsDir.priceAny')}
                  className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-xl px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:outline-none focus:ring-1 focus:ring-brand-500"
                />
              </div>
            </div>
            {/* Quick presets */}
            <div className="flex flex-wrap gap-1.5">
              {TOOL_PRICE_PRESETS.map(({ key, range }) => (
                <button
                  key={key}
                  onClick={() => onChange({ priceRange: range })}
                  className="px-2.5 py-1 rounded-lg text-xs bg-surf-gray-800 text-fg-gray-muted hover:bg-surf-gray-700 border border-line-gray-700 transition-colors" data-track="ui.5fb231fcea.9"
                >
                  {t(`toolRentalsDir.${key}`)}
                </button>
              ))}
            </div>
          </div>
        </FilterSection>

      </div>
    </div>
  );
};

export default FilterPanel;
