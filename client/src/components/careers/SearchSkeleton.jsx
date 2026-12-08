import { useTranslation } from 'react-i18next';

/** Placeholder rows shown while the first page of results loads. */
export default function SearchSkeleton({ rows = 3 }) {
  const { t } = useTranslation();
  return (
    <div className="ox-skeleton" role="status" aria-busy="true" aria-label={t('careers.hub.loading')}>
      {Array.from({ length: rows }, (_, i) => (
        <div className="ox-skeleton-row" key={i} aria-hidden="true">
          <span className="ox-skeleton-tile" />
          <span className="ox-skeleton-lines"><i /><i /></span>
        </div>
      ))}
    </div>
  );
}
