import { useTranslation } from 'react-i18next';

// Shared async honest state (D-2480, extended D-2970): a section that
// failed to load says so, in an alert region, with a retry that reruns
// the exact fetch. It never renders as an empty section, a false zero,
// or a loading state that never ends. Stale rows, when the caller has
// them, stay visible above or below this notice; the notice is the
// truth that they may be out of date.
export default function SectionLoadError({ onRetry, compact = false }) {
  const { t } = useTranslation();
  return (
    <div
      role="alert"
      className={`flex flex-wrap items-center gap-3 rounded-xl border border-line-red-500/55 bg-red-500/10 text-sm text-fg-red-muted ${compact ? 'px-3 py-2' : 'p-4'}`}
    >
      <span className="min-w-0 flex-1">{t('common.sectionLoadFailed')}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          data-track-private
          className="min-h-[44px] shrink-0 rounded-lg px-3 font-semibold underline hover:text-fg-red focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {t('common.retry')}
        </button>
      )}
    </div>
  );
}
