import React from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { DirectoryFilters } from '../../types/helperDirectory';
import {
  translateJobCategory,
  translateJobSkill,
  translateJobLicense,
  translateJobInsurance,
} from '../../utils/jobsTaxonomy';

interface TagItem {
  key: string;
  label: string;
  onRemove: () => void;
}

interface ActiveFilterTagsProps {
  filters: DirectoryFilters;
  onChange: (updated: Partial<DirectoryFilters>) => void;
}

const Tag: React.FC<{ label: string; onRemove: () => void }> = ({ label, onRemove }) => {
  const { t } = useTranslation();
  return (
    <span className="inline-flex min-h-[40px] items-center gap-1.5 ps-3 pe-0.5 py-0.5 bg-brand-500/28 text-fg-brand border border-brand-800/60 rounded-full text-xs font-medium">
      {label}
      <button
        onClick={onRemove}
        className="w-9 h-9 rounded-full bg-brand-500/28 hover:bg-surf-brand-700 flex items-center justify-center transition-colors flex-shrink-0"
        aria-label={t('helpersDir.removeFilter', { label })} data-track="ui.56c39d4d32.1"
      >
        <X className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </span>
  );
};

const ActiveFilterTags: React.FC<ActiveFilterTagsProps> = ({ filters, onChange }) => {
  const { t } = useTranslation();
  const tags: TagItem[] = [];

  if (filters.availableToday)
    tags.push({ key: 'availableToday', label: t('helpersDir.availableToday'), onRemove: () => onChange({ availableToday: false }) });

  if (filters.backgroundChecked)
    tags.push({ key: 'bgCheck', label: t('helpersDir.backgroundChecked'), onRemove: () => onChange({ backgroundChecked: false }) });

  if (filters.verified)
    tags.push({ key: 'verified', label: t('helpersDir.oxsteedVerified'), onRemove: () => onChange({ verified: false }) });

  if (filters.minRating > 0)
    tags.push({ key: 'rating', label: t('helpersDir.starsMin', { count: filters.minRating }), onRemove: () => onChange({ minRating: 0 }) });

  if (filters.lat != null && filters.lng != null && filters.maxDistance > 0)
    tags.push({ key: 'distance', label: t('helpersDir.withinMiles', { miles: filters.maxDistance }), onRemove: () => onChange({ lat: null, lng: null, maxDistance: 60 }) });

  if (filters.locationText) tags.push({ key: 'location', label: filters.locationText, onRemove: () => onChange({ locationText: '' }) });
  if (filters.priceRange) {
    const [min, max] = filters.priceRange;
    const label = max >= 9999
      ? t('helpersDir.priceRangeOpenTag', { min })
      : t('helpersDir.priceRangeTag', { min, max });
    tags.push({ key: 'price', label, onRemove: () => onChange({ priceRange: null }) });
  }

  filters.categories.forEach((cat) =>
    tags.push({
      key: `cat-${cat}`,
      label: translateJobCategory(t, cat),
      onRemove: () => onChange({ categories: filters.categories.filter((c) => c !== cat) }),
    }),
  );

  filters.skills.forEach((sk) =>
    tags.push({
      key: `sk-${sk}`,
      label: translateJobSkill(t, sk),
      onRemove: () => onChange({ skills: filters.skills.filter((s) => s !== sk) }),
    }),
  );

  filters.licenses.forEach((lic) =>
    tags.push({
      key: `lic-${lic}`,
      label: translateJobLicense(t, lic),
      onRemove: () => onChange({ licenses: filters.licenses.filter((l) => l !== lic) }),
    }),
  );

  filters.insurance.forEach((ins) =>
    tags.push({
      key: `ins-${ins}`,
      label: translateJobInsurance(t, ins),
      onRemove: () => onChange({ insurance: filters.insurance.filter((i) => i !== ins) }),
    }),
  );

  if (tags.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-2" role="list" aria-label={t('helpersDir.activeFiltersAria')}>
      {tags.map((tag) => (
        <div key={tag.key} role="listitem">
          <Tag label={tag.label} onRemove={tag.onRemove} />
        </div>
      ))}
    </div>
  );
};

export default ActiveFilterTags;
