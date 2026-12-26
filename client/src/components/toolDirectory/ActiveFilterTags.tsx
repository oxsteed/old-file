import React from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ToolDirectoryFilters, ToolCondition } from '../../types/toolDirectory';
import {
  translateToolDirectoryCategory,
  translateToolDirectorySubType,
} from '../../utils/toolRentalsTaxonomy';

interface TagItem {
  key: string;
  label: string;
  onRemove: () => void;
}

interface ActiveFilterTagsProps {
  filters: ToolDirectoryFilters;
  onChange: (updated: Partial<ToolDirectoryFilters>) => void;
}

const Tag: React.FC<{ label: string; onRemove: () => void }> = ({ label, onRemove }) => {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center gap-1.5 ps-3 pe-1.5 py-1 bg-brand-500/28 text-fg-brand border border-brand-800/60 rounded-full text-xs font-medium">
      {label}
      <button
        onClick={onRemove}
        className="w-4 h-4 rounded-full bg-brand-500/28 hover:bg-surf-brand-700 flex items-center justify-center transition-colors flex-shrink-0"
        aria-label={t('toolRentalsDir.removeFilter', { label })} data-track="ui.7c1af35a10.1"
      >
        <X className="w-2.5 h-2.5" aria-hidden="true" />
      </button>
    </span>
  );
};

const ActiveFilterTags: React.FC<ActiveFilterTagsProps> = ({ filters, onChange }) => {
  const { t } = useTranslation();
  const tags: TagItem[] = [];

  if (filters.availableNow)
    tags.push({ key: 'availableNow', label: t('toolRentalsDir.availableNow'), onRemove: () => onChange({ availableNow: false }) });

  if (filters.deliveryAvailable)
    tags.push({ key: 'delivery', label: t('toolRentalsDir.deliveryAvailable'), onRemove: () => onChange({ deliveryAvailable: false }) });

  if (filters.requiresDeposit !== null) {
    const label = filters.requiresDeposit
      ? t('toolRentalsDir.depositRequired')
      : t('toolRentalsDir.noDeposit');
    tags.push({ key: 'deposit', label, onRemove: () => onChange({ requiresDeposit: null }) });
  }

  if (filters.city)
    tags.push({ key: 'city', label: t('toolRentalsDir.cityTag', { city: filters.city }), onRemove: () => onChange({ city: '' }) });

  if (filters.startDate && filters.endDate)
    tags.push({ key: 'dates', label: t('toolRentalsDir.dateRangeTag', { start: filters.startDate, end: filters.endDate }), onRemove: () => onChange({ startDate: '', endDate: '' }) });

  if (filters.capacityMin !== null && filters.capacityUnit)
    tags.push({ key: 'capacity', label: t('toolRentalsDir.capacityTag', { value: filters.capacityMin, unit: filters.capacityUnit }), onRemove: () => onChange({ capacityMin: null, capacityUnit: '' }) });
  else if (filters.capacityUnit)
    tags.push({ key: 'capacityUnit', label: t('toolRentalsDir.capacityUnitTag', { unit: filters.capacityUnit }), onRemove: () => onChange({ capacityUnit: '' }) });

  if (filters.weightMax !== null)
    tags.push({ key: 'weight', label: t('toolRentalsDir.weightTag', { value: filters.weightMax }), onRemove: () => onChange({ weightMax: null }) });
  if (filters.lengthMax !== null)
    tags.push({ key: 'length', label: t('toolRentalsDir.lengthTag', { value: filters.lengthMax }), onRemove: () => onChange({ lengthMax: null }) });
  if (filters.widthMax !== null)
    tags.push({ key: 'width', label: t('toolRentalsDir.widthTag', { value: filters.widthMax }), onRemove: () => onChange({ widthMax: null }) });
  if (filters.heightMax !== null)
    tags.push({ key: 'height', label: t('toolRentalsDir.heightTag', { value: filters.heightMax }), onRemove: () => onChange({ heightMax: null }) });

  if (filters.radius !== null && filters.lat !== null && filters.lng !== null)
    tags.push({ key: 'radius', label: t('toolRentalsDir.radiusMi', { miles: filters.radius }), onRemove: () => onChange({ radius: null, lat: null, lng: null }) });

  if (filters.priceRange) {
    const [min, max] = filters.priceRange;
    const label = max===null ? t('toolRentalsDir.priceRangeOpenTag',{min}) : min===null?t('toolRentalsDir.priceRangeMaxTag',{max}):t('toolRentalsDir.priceRangeTag',{min,max});
    tags.push({ key: 'price', label:filters.priceCurrency+' '+label, onRemove: () => onChange({ priceRange: null }) });
  }

  filters.categories.forEach((cat) =>
    tags.push({
      key: `cat-${cat}`,
      label: translateToolDirectoryCategory(t, cat),
      onRemove: () => onChange({ categories: filters.categories.filter((c) => c !== cat) }),
    }),
  );

  filters.subTypes.forEach((st) =>
    tags.push({
      key: `st-${st}`,
      label: translateToolDirectorySubType(t, st),
      onRemove: () => onChange({ subTypes: filters.subTypes.filter((s) => s !== st) }),
    }),
  );

  filters.conditions.forEach((cond) =>
    tags.push({
      key: `cond-${cond}`,
      label: t(`toolRentalsDir.condition.${cond}`),
      onRemove: () => onChange({ conditions: filters.conditions.filter((c) => c !== cond) }),
    }),
  );

  if (tags.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2" role="list" aria-label={t('toolRentalsDir.activeFiltersAria')}>
      {tags.map((tag) => (
        <div key={tag.key} role="listitem">
          <Tag label={tag.label} onRemove={tag.onRemove} />
        </div>
      ))}
    </div>
  );
};

export default ActiveFilterTags;
