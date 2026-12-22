import { useTranslation } from 'react-i18next';

// Shared known-layout skeletons (D-2726, 2026-12-22). Surfaces whose
// layout is known show the shape of what is loading; unknown-layout
// route/auth waits use the animated logo (PageLoadingState) instead.
// Token colors via .ox-skeleton in index.css (light/dark + reduced
// motion), logical properties only so RTL mirrors correctly.
export function SkeletonBlock({ className = '' }) {
  return <div className={`ox-skeleton ${className}`} aria-hidden="true" />;
}

export function SkeletonText({ lines = 3, className = '' }) {
  return (
    <div className={className} aria-hidden="true">
      {Array.from({ length: Math.max(lines, 1) }, (_, index) => (
        <SkeletonBlock
          key={index}
          className={index === lines - 1 ? 'ox-skeleton-line ox-skeleton-line--last' : 'ox-skeleton-line'}
        />
      ))}
    </div>
  );
}

export function SkeletonCard({ className = '' }) {
  return (
    <div className={className} aria-hidden="true">
      <SkeletonBlock className="h-40" />
      <SkeletonText lines={2} className="mt-4" />
    </div>
  );
}

export function SkeletonList({ count = 5, className = '' }) {
  const { t } = useTranslation('common');
  return (
    <div className={className} role="status" aria-busy="true" aria-label={t('actions.loading')}>
      {Array.from({ length: Math.max(count, 1) }, (_, index) => (
        <div key={index} className="flex items-center gap-3 py-3" aria-hidden="true">
          <SkeletonBlock className="ox-skeleton-avatar" />
          <div className="min-w-0 flex-1">
            <SkeletonBlock className="ox-skeleton-line ox-skeleton-line--name" />
            <SkeletonBlock className="ox-skeleton-line ox-skeleton-line--preview" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function SkeletonTable({ rows = 6, className = '' }) {
  const { t } = useTranslation('common');
  return (
    <div className={className} role="status" aria-busy="true" aria-label={t('actions.loading')}>
      <SkeletonBlock className="h-10" aria-hidden="true" />
      {Array.from({ length: Math.max(rows, 1) }, (_, index) => (
        <SkeletonBlock key={index} className="mt-2 h-12" aria-hidden="true" />
      ))}
    </div>
  );
}
